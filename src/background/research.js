// On-demand public repository analysis. Keep source code, issue text and raw
// commit records out of persistent storage. Reports cache only derived evidence.
const scans = new Map();
const reportKey = id=>'report:'+id.toLowerCase();
const researchPage = 'src/research/index.html';
const watchAlarm = 'octolens-watch';
const workspaceKey = 'researchData';

function decodeFile(data) {
  if (data.encoding!=='base64' || !data.content || data.size>750000) throw {code:'unsupported_file'};
  return new TextDecoder().decode(Uint8Array.from(atob(data.content),c=>c.charCodeAt(0)));
}

async function fetchReport(id,refresh) {
  if (!isRepoName(id)) throw {code:'bad_request'};
  const key=reportKey(id);
  if (!refresh) {
    const existing=await cacheGet(key);
    if (existing) return existing;
  }
  const {token}=await getSettings();
  const base='/repos/'+id;
  const meta=slimRepo(await ghFetch(base,token));
  const raw={errors:[],replies:[],manifests:[],deps:[]};
  let blocked=false;
  async function read(label, path, transform=x=>x) {
    const {rateInfo={}}=await chrome.storage.session.get('rateInfo');
    const core=rateInfo.core;
    if (blocked || (core?.authenticated===!!token && core.resetAt>Date.now() &&
        core.remaining>=0 && core.remaining<=(token?1:4))) {
      raw.errors.push(label+' · request budget reserved');
      return;
    }
    try { return transform(await ghFetch(base+path,token)); }
    catch (err) {
      if (['rate_limit','http_403','http_429','bad_token'].includes(err.code)) blocked=true;
      raw.errors.push(label+' · '+(err.code || 'unreadable'));
    }
  }
  raw.commits=await read('Commits','/commits?per_page=100');
  raw.contributors=await read('Contributors','/contributors?per_page=50');
  raw.releases=await read('Releases','/releases?per_page=20');
  raw.issues=await read('Issues','/issues?state=all&sort=created&direction=desc&per_page=50');
  raw.readme=await read('README','/readme',decodeFile);
  const tree=await read('Files','/git/trees/'+encodeURIComponent(meta.default_branch)+'?recursive=1');
  if (tree?.tree) {
    const paths=tree.tree.filter(e=>e.type==='blob').map(e=>e.path);
    raw.truncated=tree.truncated || paths.length>5000;
    raw.paths=paths.sort((a,b)=>Number(Research.important.test(b))-Number(Research.important.test(a))).slice(0,5000);
    for (const path of paths.filter(p=>Research.manifests.test(p)).slice(0,2)) {
      const deps=await read(path,'/contents/'+encodeURIComponent(path),data=>Research.dependencies(path,decodeFile(data)));
      if (deps) { raw.manifests.push(path); raw.deps.push(...deps); }
    }
    raw.deps=[...new Set(raw.deps)];
  }
  raw.branches=await read('Branches','/branches?per_page=50',list=>list.map(x=>x.name));
  for (const issue of (raw.issues||[]).filter(x=>!x.pull_request && x.comments && Number.isInteger(x.number)).slice(0,3)) {
    const replies=await read('Issue #'+issue.number,'/issues/'+issue.number+'/comments?per_page=30');
    const first=replies?.find(c=>c.user?.login!==issue.user?.login && c.user?.type!=='Bot');
    if (first) raw.replies.push((Date.parse(first.created_at)-Date.parse(issue.created_at))/3600000);
  }
  const report=Research.inspect(meta,raw);
  while (report.paths.length>100 && JSON.stringify(report.paths).length>350000) {
    report.paths.length=Math.floor(report.paths.length*.75);
    report.truncated=true;
  }
  await cacheSet(key,report,raw.errors.length ? 3600000 : CACHE_TTL_MS);
  await cacheSet('meta2:'+id.toLowerCase(),meta);
  await rememberReport(report);
  return report;
}

function analyzeRepo({id,refresh}) {
  if (!isRepoName(id)) throw {code:'bad_request'};
  const key=id.toLowerCase();
  if (!scans.has(key)) scans.set(key,fetchReport(id,refresh).finally(()=>scans.delete(key)));
  return scans.get(key);
}

// Serialize updates to preserve concurrent edits in other tabs.
let researchQueue=Promise.resolve();
function updateResearch(fn) {
  const task=researchQueue.then(async()=>{
    const store=await chrome.storage.local.get(workspaceKey);
    const data=store[workspaceKey] || {};
    const result=await fn(data);
    await chrome.storage.local.set({[workspaceKey]:data});
    return result;
  });
  researchQueue=task.catch(()=>{});
  return task;
}

function snapshot(data,meta) {
  const key=meta.full_name.toLowerCase();
  data.history ??= {};
  const list=data.history[key]||[];
  const entry={at:Date.now(),stars:meta.stargazers_count,forks:meta.forks_count,
    issues:meta.open_issues_count,push:meta.pushed_at,archived:meta.archived};
  if (entry.at-list.at(-1)?.at<3600000) list.pop();
  data.history[key]=[...list,entry].slice(-30);
  const keys=Object.keys(data.history).filter(k=>!data.watch?.[k]).sort((a,b)=>data.history[a].at(-1).at-data.history[b].at(-1).at);
  for (const k of keys.slice(0,-60)) delete data.history[k];
}

function rememberReport(r) {
  return updateResearch(data=>{
    data.evidence ??= {};
    const id=r.meta.full_name.toLowerCase();
    delete data.evidence[id];
    data.evidence[id]={time:r.time,people:r.people.slice(0,30),deps:r.deps.slice(0,60),
      topics:r.meta.topics,health:r.health,docs:r.scores.docs,momentum:r.scores.momentum,
      docker:!!r.docker.length, release:r.releases[0]?.tag || '', language:r.meta.language};
    for (const k of Object.keys(data.evidence).slice(0,-60)) delete data.evidence[k];
    snapshot(data,r.meta);
  });
}

function validPath(id,path) {
  if (typeof path!=='string' || path.length>1000 || !path.startsWith('/')) return false;
  if (path.startsWith('//') || path.includes('\\')) return false;
  const u=new URL(path,'https://github.com');
  return u.origin==='https://github.com' && !u.search &&
    ('/'+u.pathname.split('/').slice(1,3).join('/')).toLowerCase()==='/'+id.toLowerCase();
}

async function editResearch(msg) {
  const id=String(msg.id||'').toLowerCase();
  const label=safeString(msg.label,60);
  if (!isRepoName(id)) throw {code:'bad_request'};
  return updateResearch(data=>{
    const {action}=msg;
    if (action==='collection' || action==='removeCollection') {
      if (!isSafePreferenceKey(label)) throw {code:'bad_label'};
      data.collections ??= {};
      const current=Object.hasOwn(data.collections,label)?data.collections[label]:[];
      const next=current.filter(x=>x!==id);
      if (action==='collection') next.push(id);
      if (next.length>100 || (!current.length && Object.keys(data.collections).length>=40)) throw {code:'collection_limit'};
      if (next.length) data.collections[label]=next;
      else delete data.collections[label];
    } else if (action==='annotation') {
      if (!validPath(id,msg.path) || !safeString(msg.text,1000)) throw {code:'bad_annotation'};
      data.annotations ??= [];
      if (data.annotations.length>=200) throw {code:'annotation_limit'};
      data.annotations.unshift({id,path:msg.path,text:safeString(msg.text,1000),quote:safeString(msg.quote,400),at:Date.now()});
    } else if (action==='removeAnnotation') {
      data.annotations=(data.annotations||[]).filter(a=>a.at!==msg.at || a.id!==id);
    } else if (action==='watch') {
      data.watch ??= {};
      if (data.watch[id]) delete data.watch[id];
      else {
        if (Object.keys(data.watch).length>=20) throw {code:'watch_limit'};
        data.watch[id]={since:Date.now(),last:0};
      }
    } else if (action==='session') {
      data.sessions ??= [];
      if (!label || !Array.isArray(msg.ids)) throw {code:'bad_request'};
      data.sessions.unshift({label,id,ids:msg.ids.filter(isRepoName).slice(0,6),at:Date.now()});
      data.sessions.length=Math.min(30,data.sessions.length);
    } else if (action==='removeSession') {
      data.sessions=(data.sessions||[]).filter(x=>x.at!==msg.at);
    } else if (action==='clearAlerts') {
      data.alerts=[];
    } else throw {code:'bad_action'};
  });
}

async function checkWatch(only) {
  const {researchData={}}=await chrome.storage.local.get(workspaceKey);
  const watch=researchData.watch||{};
  const id=only || Object.keys(watch).sort((a,b)=>watch[a].last-watch[b].last)[0];
  if (!id || !watch[id] || !isRepoName(id)) return;
  if (!only && Date.now()-watch[id].last<86400000) return;
  const {rateInfo={}}=await chrome.storage.session.get('rateInfo');
  if (!only && rateInfo.core?.remaining<12 && rateInfo.core.resetAt>Date.now()) return;
  const {token}=await getSettings();
  let meta;
  try { meta=slimRepo(await ghFetch('/repos/'+id,token)); }
  finally {
    await updateResearch(data=>{
      if (!data.watch?.[id]) return;
      const item=data.watch[id];
      item.last=Date.now();
      item.failed=!meta;
      if (!meta) return;
      const before=item.baseline;
      snapshot(data,meta);
      const changes=[];
      if (before) {
        if (before.push!==meta.pushed_at) changes.push('New push');
        if (before.archived!==meta.archived) changes.push(meta.archived?'Archived':'Reactivated');
        const stars=meta.stargazers_count-before.stars;
        if (stars) changes.push((stars>0?'+':'')+stars+' stars');
        const issues=meta.open_issues_count-before.issues;
        if (issues) changes.push((issues>0?'+':'')+issues+' open issues/PRs');
      }
      item.baseline={push:meta.pushed_at,archived:meta.archived,stars:meta.stargazers_count,issues:meta.open_issues_count};
      if (changes.length) data.alerts=[{id,at:item.last,text:changes.join(' · ')},...(data.alerts||[])].slice(0,100);
    });
  }
}
if (chrome.alarms) {
  chrome.alarms.onAlarm.addListener(alarm=>{
    if (alarm.name===watchAlarm) void checkWatch().catch(()=>{});
  });
  chrome.alarms.get(watchAlarm).then(a=>{ if (!a) chrome.alarms.create(watchAlarm,{periodInMinutes:60}); });
}

async function openResearch(msg,sender) {
  const id=isRepoName(msg.id)?msg.id.toLowerCase():'';
  const ids=Array.isArray(msg.ids)?msg.ids.filter(isRepoName).slice(0,6):[];
  const payload={id,view:msg.view,ids:ids.length?ids:[id],at:Date.now(),theme:msg.theme,
    quote:safeString(msg.quote,400),path:id && validPath(id,msg.path)?msg.path:''};
  const tab=sender.tab;
  if (tab?.id && chrome.sidePanel?.open) {
    const opening=chrome.sidePanel.open({windowId:tab.windowId}).then(()=>true,()=>false);
    await chrome.storage.session.set({['researchTab:'+tab.windowId]:payload});
    if (await opening) return;
  }
  // Avoid storing selected text and file paths in browser history.
  const ticket='launch-'+crypto.randomUUID();
  await chrome.storage.session.set({[ticket]:payload});
  await chrome.tabs.create({url:chrome.runtime.getURL(researchPage)+'#'+ticket});
}
function portableResearch(value={}) {
  if (!isRecord(value)) throw {code:'invalid_import'};
  const out={collections:{},watch:{},annotations:[],sessions:[]};
  const ids=items=>[...new Set((Array.isArray(items)?items:[]).filter(isRepoName).map(x=>x.toLowerCase()))];
  for (const [label,items] of Object.entries(value.collections||{}).slice(0,40)) {
    if (isSafePreferenceKey(label)) out.collections[label]=ids(items).slice(0,100);
  }
  for (const id of ids(Object.keys(value.watch||{})).slice(0,20)) out.watch[id]={since:Date.now(),last:0};
  if (Array.isArray(value.annotations)) for (const a of value.annotations.slice(0,200)) {
    if (!isRepoName(a?.id)|| !validPath(a.id,a.path)) continue;
    out.annotations.push({id:a.id.toLowerCase(),text:safeString(a.text,1000),quote:safeString(a.quote,400),path:a.path,at:safeTimestamp(a.at)});
  }
  if (Array.isArray(value.sessions)) for (const s of value.sessions.slice(0,30)) {
    if (isRepoName(s?.id)) out.sessions.push({id:s.id,label:safeString(s.label,60),at:safeTimestamp(s.at),ids:ids(s.ids).slice(0,6)});
  }
  return out;
}
function observeArms(repos,reward=0) {
  return updateResearch(data=>{
    data.arms ??= {};
    for (const repo of repos.slice(0,6)) {
      if (!isRepoName(repo?.full_name)) continue;
      const key=armFor(repo);
      const arm=data.arms[key] || {seen:0,reward:0};
      if (!reward) arm.seen++;
      arm.reward=Math.max(-arm.seen,Math.min(arm.seen,arm.reward+reward));
      if (arm.seen>500) { arm.seen=Math.round(arm.seen/2); arm.reward/=2; }
      delete data.arms[key];
      data.arms[key]=arm;
    }
    for (const k of Object.keys(data.arms).slice(0,-200)) delete data.arms[k];
  });
}
