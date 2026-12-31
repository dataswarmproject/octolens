'use strict';
const $=s=>document.querySelector(s);
const main=$('main');
const views={overview:'Overview',files:'Files',compare:'Compare',library:'Library',graph:'Graph',watch:'Watchlist',ask:'Ask'};
const valid=s=>typeof s==='string' && /^[\da-z][\da-z-]{0,38}\/(?!\.{1,2}$)[\w.-]{1,100}$/i.test(s);
const lower=s=>String(s||'').trim().toLowerCase();
const unique=items=>[...new Set(items.map(lower).filter(valid))];
const github='https://github.com/';
const num=n=>n==null?'—':n.toLocaleString(undefined,{maximumFractionDigits:1});
const date=t=>t?new Date(t).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}):'—';
const days=n=>n==null?'—':num(n)+' days';
const dom=(tag,cls,...children)=>{
  const e=document.createElement(tag);
  if(cls) e.className=cls;
  e.append(...children.filter(v=>v!=null));
  return e;
};
const row=(...children)=>dom('div','row',...children);
const stack=(...children)=>dom('div','stack',...children);
const pair=(...children)=>dom('div','pair',...children);
const hint=t=>dom('p','muted',t);
const bold=t=>dom('strong','',t);
const title=t=>dom('h1','',t);
const tag=t=>dom('span','tag',t);
const box=(t,...items)=>dom('section','box',dom('h2','',t),...items);
const more=(t,...items)=>dom('details','',dom('summary','',t),...items);
const link=(t,url)=>Object.assign(dom('a','',t),{href:url,target:'_blank',rel:'noopener noreferrer'});
const field=(label,value='',type='input')=>{
  const el=Object.assign(dom(type),{placeholder:label,value});
  el.setAttribute('aria-label',label);
  return el;
};
function status(t='') {
  $('#status').hidden=!t;
  $('#status').textContent=t;
}
async function run(task,button) {
  if(button) button.disabled=true;
  status();
  try { await task(); }
  catch(e){ status(e.message||'Operation failed. Try again.'); }
  finally { if(button) button.disabled=false; }
}
function btn(label,fn,cls='') {
  const el=dom('button',cls,label);
  el.type='button';
  el.onclick=()=>run(fn,el);
  return el;
}
function form(input,label,fn) {
  const b=dom('button','',label);
  const f=dom('form','row',input,b);
  f.onsubmit=e=>{e.preventDefault();void run(()=>fn(input.value.trim()),b);};
  return f;
}
async function send(type,opt={}) {
  const res=await chrome.runtime.sendMessage({type,...opt});
  if(!res?.ok) {
    const errors={rate_limit:'GitHub request limit reached. Try later.',rate_low:'GitHub requests are running low. Try later.',
      not_found:'Public repository unavailable.',bad_token:'Check the GitHub token in settings.',network:'Could not reach GitHub.'};
    throw Error(errors[res?.error]||'Could not complete request ('+(res?.error||'offline')+').');
  }
  return res;
}
let id='',ids=[],view='library',quote='',path='',store={},data={},records={},reports={},rev=0,sessionKey;
let weights={...Research.defaults};
const normalize=raw=>lower(raw).replace(/^https:\/\/github\.com\//,'').replace(/\/$/,'');
function select(raw,next='overview') {
  const key=normalize(raw);
  if(!valid(key)) throw Error('Enter a GitHub repository in owner/name format.');
  id=key;
  path=quote='';
  if(!ids.length || ids.length===1) ids=[id];
  return render(next);
}
const jump=(key,text=key)=>btn(text,()=>select(key),'link');
function add(raw) {
  const key=normalize(raw);
  if(!valid(key)) throw Error('Enter a repository in owner/name format.');
  const next=unique([...ids,key]);
  if(next.length>6) throw Error('Choose up to six repositories. Remove one to add another.');
  ids=next;
  return render('compare');
}
async function edit(action,extra={}) {
  await send('RESEARCH_EDIT',{id,action,...extra});
  await render();
}
async function watch(key) {
  const adding=!data.watch?.[key];
  await send('RESEARCH_EDIT',{id:key,action:'watch'});
  try { if(adding) await send('CHECK_WATCH',{id:key}); }
  finally {await render();}
}
function download(name,content,type='text/plain') {
  const url=URL.createObjectURL(new Blob([content],{type}));
  Object.assign(dom('a'),{download:'octolens-'+name,href:url}).click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function metrics(pairs) {
  return dom('div','metrics',...pairs.map(([label,value])=>dom('div','',hint(label),dom('span','count',value))));
}
const list=items=>dom('div','list',...items);
function spark(values,label) {
  const max=Math.max(1,...values);
  const bars=dom('div','spark',...values.map((n,i)=>{
    const bar=dom('i',n==null?'empty':'');
    bar.style.height=(100*n/max)+'%';
    bar.title=(values.length-i-1)+' intervals ago · '+(n??'incomplete');
    return bar;
  }));
  bars.role='img';
  bars.setAttribute('aria-label',label+' · '+values.map(num).join(', '));
  return bars;
}
const cost='Each analysis uses up to 13 GitHub API requests. Results are cached on this device.';
const busy=new Set();
async function analyze(key) {
  if(busy.has(key)) return;
  busy.add(key);
  const token=rev;
  status('Analyzing '+key+'…');
  try {
    const {report}=await send('ANALYZE',{id:key,refresh:true});
    reports[key]=report;
    if(token===rev || ids.includes(key) && view==='compare' || key===id && ['overview','files'].includes(view)) await render();
  } finally {busy.delete(key);}
}
const scanButton=(key,label='Analyze')=>btn(label,()=>analyze(key),reports[key]?'':'primary');
async function overview(r,token) {
  const key=id;
  const head=stack(title(link(key,github+key)));
  main.append(head);
  let m=r?.meta||records[id];
  if(!r) {
    const [owner,repo]=key.split('/');
    status('Loading repository…');
    try { m=(await send('GET_REPO_META',{owner,repo})).meta;status(); }
    catch(e){ if(token===rev) status(e.message); }
    if(token!==rev) return;
  }
  if(m) {
    head.append(dom('p','',m.description),row(tag(m.language||'Unspecified'),hint([num(m.stargazers_count)+' stars',num(m.forks_count)+' forks',m.license].filter(Boolean).join(' · '))));
    const saved=store.bookmarks.some(b=>lower(b.full_name)===key);
    head.append(row(btn(saved?'Unsave':'Save',async()=>{await send('TOGGLE_BOOKMARK',{repo:m});await render();}),
      btn(data.watch?.[key]?'Unwatch':'Watch',()=>watch(key)),btn('Compare',()=>add(key)),btn('Annotate',()=>render('annotation'))));
  }
  if(!r) {
    main.append(box('Repository health',stack('Check maintenance, releases, contributors and documentation. Browse files and dependencies in the Files tab.',hint(cost),row(scanButton(key)))));
    return;
  }
  const h=data.history?.[key]||[];
  main.append(box('Repository health',metrics([['Health / 100',num(r.health)],['Signals',r.coverage+' of 6'],['Maturity',r.maturity],['Inactivity risk',r.risk]]),
    pair(hint((Date.now()-r.time>(r.errors.length?1:12)*3600000?'Older snapshot · ':'Analyzed ')+new Date(r.time).toLocaleString()),scanButton(key,'Refresh')),
    hint('Heuristic estimates from public samples. Risk reflects archival, push age and contributor concentration. A dash means insufficient data.')));
  if(r.errors.length) main.append(more('Partial analysis · '+r.errors.length+' gaps',...r.errors.map(hint)));
  main.append(box('Activity',stack(pair(bold('Weekly commits'),hint('Last 12 weeks')),spark(r.weeks,'Commits'),
    hint(r.complete?r.recent+' in the past 30 days · '+r.previous+' in the preceding 30':'The latest 100 commits do not cover both months. Gray bars indicate missing weeks.'),
    hint('Last push '+date(m.pushed_at)+' · '+num(r.activeAuthors)+' linked authors in the 90-day sample')),
    h.length>1?stack(bold('Star history'),spark(h.map(x=>x.stars),'Stars'),hint(date(h[0].at)+' – '+date(h.at(-1).at)+' · '+num(h.at(-1).stars-h[0].stars)+' net stars')):hint('Watch this project to build a local star history.')),
    box('Contributors & issues',metrics([['Top contributor',r.concentration==null?'—':r.concentration+'%'],['People behind 50%',r.half||'—'],['Closed in sample',r.issues?r.closed+' / '+r.issues:'—'],['Median close',days(r.resolution)]]),
      hint('Up to 50 contributors and 50 recent issues before excluding pull requests. '+(r.replies.length?'Median first external response '+num(Research.median(r.replies))+' h across '+r.replies.length+' issues.':'No sampled response times.'))),
    box('Releases',stack(pair('Median gap',bold(days(r.cadence))),pair('Median absolute deviation',bold(days(r.dispersion))),hint('Stable releases in the latest 20. Breaking changes are flagged from release note keywords.')),
      ...r.releases.slice(0,5).map(x=>pair(link(x.tag,github+key+'/releases/tag/'+encodeURIComponent(x.tag)),row(x.preview?tag('Preview'):null,x.breaking?tag('Possible breaking change'):null,hint(date(x.time)))))),
    box('Evidence',...Object.entries(r.scores).map(([k,v])=>pair(Research.criteria[k],bold(num(v)))),
      hint('Health averages available scores with default weights, excluding footprint. Archives score zero. Documentation measures section coverage.')),
    row(btn('Browse files',()=>render('files')),btn('Export report',()=>exportReport([r],'md')),btn('Print',()=>window.print())));
}
function files(r) {
  main.append(title('Files & setup'),link(id,github+id));
  if(!r) { main.append(hint(cost),row(scanButton(id)));return; }
  if(r.errors.length) main.append(more('Partial analysis',...r.errors.map(hint),row(scanButton(id,'Retry'))));
  const base=github+id;
  const file=p=>link(p,base+'/blob/'+encodeURIComponent(r.meta.default_branch)+'/'+p.split('/').map(encodeURIComponent).join('/'));
  const search=field('Find a file or folder');
  const results=dom('div','scroller');
  let keyOnly=false;
  const toggle=btn('Key files',()=>{ keyOnly=!keyOnly; toggle.textContent=keyOnly?'All files':'Key files'; filter(); });
  const filter=()=>{
    const matches=r.paths.filter(p=>lower(p).includes(lower(search.value)) && (!keyOnly||Research.important.test(p)));
    const show=n=>results.replaceChildren(...matches.slice(0,n).map(p=>dom('div','entry',file(p))),
      matches.length>n?btn('Show more',()=>show(n+100)):hint(matches.length+' matching files'));
    show(50);
  };
  search.oninput=filter;filter();
  main.append(box('Repository tree',row(search,toggle),results,hint((r.truncated?'Partial tree · ':'')+num(r.paths.length)+' files indexed · '+num(r.meta.size/1024)+' MB repository estimate. Download size can differ.')),
    box('Environment',hint('Platform mentions · '+(r.platforms.join(', ')||'None found')+'. Verify support in the docs.'),...r.docker.map(p=>row(file(p))),
      row(...r.manifests.map(file)),hint('Direct dependencies from up to two root manifests'),dom('code','',r.deps.join(', ')||'No packages detected.')));
  if(r.docs) {
    const d=r.docs;
    main.append(box('Installation',hint('Review commands from the README before using them.'),...d.commands.map(c=>pair(dom('code','',c),btn('Copy',async()=>{await navigator.clipboard.writeText(c);status('Command copied.');}))),!d.commands.length?hint('No recognized install commands.'):dom('div','muted',d.commands.length+' commands found')),
      more('README · '+d.headings.length+' headings',hint(Object.entries(d.checklist).filter(([,v])=>v).map(([k])=>k).join(' · ')||'No common sections found'),
        ...d.headings.map(h=>{const line=row(link(h.title,base+'#'+encodeURIComponent(h.id)));line.style.paddingLeft=(h.level*10)+'px';return line;})));
  }
  const refs=dom('datalist');refs.id='refs';
  refs.replaceChildren(...[...new Set([...r.branches,...r.releases.map(x=>x.tag)])].map(x=>new Option(x,x)));
  const a=field('Base branch or tag',r.releases[0]?.tag||''), b=field('Head branch or tag',r.meta.default_branch);
  for(const el of [a,b]) el.setAttribute('list','refs');
  const go=link('Compare on GitHub ↗','');
  const update=()=>{go.hidden=!a.value.trim()||!b.value.trim()||a.value===b.value;go.href=base+'/compare/'+encodeURIComponent(a.value.trim())+'...'+encodeURIComponent(b.value.trim());};
  a.oninput=b.oninput=update;update();
  main.append(box('Compare branches or releases',stack(refs,a,b,go)));
}
function exportReport(items,format) {
  const {rows,keys,changes}=Research.compare(items,weights);
  const table=[['Repository','Weighted score','Health','Coverage','Maturity','Inactivity risk','Stars','License','Last push','Top contributor %','Latest release','Analyzed',...Object.values(Research.criteria)]];
  for(const x of rows) {
    const r=items.find(r=>x.id===r.meta.full_name);
    table.push([x.id,x.score,r.health,r.coverage+'/6',r.maturity,r.risk,r.meta.stargazers_count,r.meta.license,r.meta.pushed_at,
      r.concentration,r.releases[0]?.tag,new Date(r.time).toISOString(),...Object.keys(Research.criteria).map(k=>r.scores[k])]);
  }
  if(format==='csv') return download('comparison.csv',Research.csv(table),'text/csv');
  if(format==='json') return download('comparison.json',JSON.stringify({weights,keys,rows,changes,items},null,2),'application/json');
  const escape=x=>String(x??'—').replace(/[|\r\n<>[\]]/g,' ');
  const md=['# OctoLens research report','', 'Weighted scores use shared evidence only. Health excludes footprint. Signals are sampled estimates.',
    '', 'Weights used · '+(keys.map(k=>Research.criteria[k]+' '+weights[k]).join(', ')||'None'),'',table[0],table[0].map(()=>'---'),...table.slice(1)].map(line=>Array.isArray(line)?'| '+line.map(escape).join(' | ')+' |':line);
  for(const r of items) md.push('','## ['+r.meta.full_name+']('+github+r.meta.full_name+')','',
    '- Contributors sampled · '+r.people.length,'- Median time to close · '+days(r.resolution),'- Median release interval · '+days(r.cadence),
    '- Possible breaking releases · '+(r.releases.filter(x=>x.breaking).map(x=>escape(x.tag)).join(', ')||'None flagged'),
    '- Dependencies detected · '+(r.deps.map(escape).join(', ')||'None'),'- Missing data · '+(r.errors.map(escape).join(', ')||'No request errors'));
  download('report.md',md.join('\n'),'text/markdown');
}
function comparison() {
  const input=field('owner/repository');
  input.setAttribute('list','repos');
  const items=ids.map(k=>reports[k]).filter(Boolean);
  main.append(pair(title('Compare repositories'),tag(ids.length+' of 6')),
    box('Selected projects',...ids.map(k=>stack(pair(jump(k),btn('Remove',()=>{ids=ids.filter(x=>x!==k);return render();},'link')),
      pair(hint(reports[k]?date(reports[k].time)+' · '+reports[k].coverage+'/6 signals':'No analysis yet'),scanButton(k,reports[k]?'Refresh':'Analyze')))),form(input,'Add',add),hint(cost)));
  const label=field('Name this session');
  if(ids.length) main.append(form(label,'Save session',async label=>{
    if(!label) throw Error('Give the session a name.');
    await edit('session',{label,ids,id:ids[0]});status('Saved to Library.');
  }));
  if(items.length<2 || items.length!==ids.length) {
    main.append(hint('Select and analyze at least two projects. Results appear once every selection has a report.'));
    return;
  }
  const results=stack(),controls=more('Adjust weights');
  const update=()=>{
    const {rows,keys,changes}=Research.compare(items,weights);
    const table=dom('table');
    const sorted=rows.map(x=>items.find(r=>r.meta.full_name===x.id));
    const line=(name,values,header=false)=>dom('tr','',dom('th','',name),...values.map(v=>dom(header?'th':'td','',v??'—')));
    table.append(line('Project',rows.map(x=>jump(x.id)),true),line('Weighted score',rows.map(x=>bold(num(x.score)))),
      ...Object.entries(Research.criteria).map(([key,label])=>line(label+(keys.includes(key)?'':' *'),sorted.map(r=>num(r.scores[key])))),
      ...Object.entries({'Health':r=>r.health,'Coverage':r=>r.coverage+'/6','Risk':r=>r.risk,'Stars':r=>num(r.meta.stargazers_count),
        'License':r=>r.meta.license,'Repo MB':r=>num(r.meta.size/1024),'Latest release':r=>r.releases[0]?.tag,'Last push':r=>date(r.meta.pushed_at),
        'Median close':r=>days(r.resolution),'Top contributor':r=>r.concentration==null?null:r.concentration+'%'}).map(([label,get])=>line(label,sorted.map(get))));
    const tied=rows[0].score===rows[1].score;
    results.replaceChildren(box(!keys.length?'No shared weighted criteria':tied?'Tied for first':rows[0].id+' leads · '+num(rows[0].score)+'/100',
      dom('div','scroller',table),hint('* Excluded from scoring because data is missing or its weight is zero.')),
      box('Sensitivity',hint(!keys.length?'Enable a criterion shared by every project.':tied?'The top results are tied.':changes.length?'The lead changes or becomes a tie under these individual weight adjustments.':'The leader holds when each weight varies by ±25%.'),
        ...changes.map(x=>pair(Research.criteria[x.key]+(x.factor>1?' +25%':' −25%'),x.tie?'Tie':x.winner))));
  };
  for(const [key,name] of Object.entries(Research.criteria)) {
    const slider=Object.assign(field(name),{type:'range',min:0,max:50,value:weights[key]});
    const output=bold(weights[key]);
    slider.oninput=()=>{weights[key]=Number(slider.value);output.textContent=slider.value;update();};
    slider.onchange=()=>chrome.storage.local.set({comparisonWeights:weights});
    controls.append(pair(name,row(slider,output)));
  }
  controls.append(row(btn('Reset weights',async()=>{weights={...Research.defaults};await chrome.storage.local.remove('comparisonWeights');await render();})));
  update();
  main.append(controls,results,row(...['md','csv','json'].map(f=>btn(f==='md'?'Markdown':f.toUpperCase(),()=>exportReport(items,f))),btn('Print',()=>window.print())));
}
function annotations(key) {
  return (data.annotations||[]).filter(x=>!key||x.id===key).map(a=>stack(
    link(a.path,'https://github.com'+a.path),a.quote?dom('blockquote','',a.quote):null,dom('p','',a.text),
    pair(hint(date(a.at)),btn('Delete annotation',()=>edit('removeAnnotation',{id:a.id,at:a.at}),'link'))));
}
function annotate() {
  const target=path||'/'+id+'#readme';
  const text=field('Add a private annotation','','textarea');text.maxLength=1000;
  main.append(title('Annotate selection'),box('Location',stack(link(target,'https://github.com'+target),quote?dom('blockquote','',quote):hint('Select code or README text on GitHub and press Alt+Shift+K to attach a quote.'),text,
    row(btn('Save annotation',async()=>{
      if(!text.value.trim()) throw Error('Enter an annotation.');
      await send('RESEARCH_EDIT',{action:'annotation',id,path:target,quote,text:text.value});
      quote=path='';await render('library');status('Annotation saved on this device.');
    },'primary')))),...annotations(id));
}
const notes=key=>Object.entries(store.notes).find(([k])=>lower(k)===key)?.[1]?.text||'';
function catalogue() {
  return unique([...Object.keys(records),...Object.keys(data.evidence||{}),...Object.keys(store.notes),
    ...Object.values(data.collections||{}).flat(),...(data.annotations||[]).map(a=>a.id),...Object.keys(data.watch||{}),id]);
}
function info(key) {
  const r=records[key]||{};
  const e=data.evidence?.[key]||{};
  return {id:key,language:r.language||e.language,topics:r.topics||e.topics||[],description:r.description||'',...e};
}
function library() {
  const keys=catalogue();
  const saved=unique(store.bookmarks.map(b=>b.full_name));
  const search=field('Search projects, packages, quotes and notes');
  const group=dom('select');group.setAttribute('aria-label','Filter library');
  const groups=new Map([['All projects',keys],['Bookmarks',saved],['Recent',unique(store.recent.map(x=>x.full_name))],
    ['Analyzed',Object.keys(data.evidence||{})],['With notes',keys.filter(k=>notes(k)||annotationsFor(k).length)],['With Docker',keys.filter(k=>info(k).docker)]]);
  function annotationsFor(k){return (data.annotations||[]).filter(a=>a.id===k);}
  const addGroup=(name,k)=>{ if(!groups.has(name)) groups.set(name,[]);groups.get(name).push(k); };
  for(const k of keys) {
    const m=info(k);
    if(m.language) addGroup('Language · '+m.language,k);
    for(const topic of m.topics) addGroup('Topic · '+topic,k);
  }
  for(const [label,members] of Object.entries(data.collections||{})) groups.set('Collection · '+label,members);
  for(const [name,members] of groups) group.add(new Option(name+' ('+members.length+')',name));
  const results=list([]);
  const filtered=()=>groups.get(group.value).filter(k=>{
    const m=info(k);
    return lower([k,m.language,m.topics,m.description,m.deps,notes(k),...annotationsFor(k).flatMap(a=>[a.text,a.path,a.quote])].join(' ')).includes(lower(search.value));
  });
  const show=()=>{
    const matches=filtered();
    const collection=group.value.startsWith('Collection · ')?group.value.slice(13):'';
    results.replaceChildren(...matches.map(k=>dom('div','entry',pair(jump(k),btn('Compare',()=>add(k),'link')),
      hint([info(k).language,info(k).description].filter(Boolean).join(' · ')),notes(k)?dom('blockquote','',notes(k)):null,
      collection?btn('Remove from collection',()=>edit('removeCollection',{id:k,label:collection}),'link'):null,
      annotationsFor(k).length?more('Annotations · '+annotationsFor(k).length,...annotations(k)):null)));
    if(!matches.length) results.append(dom('div','entry','No projects match this filter. Open a repository above or use Ask to find one.'));
  };
  search.oninput=group.onchange=show;show();
  main.append(pair(title('Research library'),btn('Find projects',()=>render('ask'))));
  if(!id && keys.length) main.append(hint('Open a project to add it to a collection or annotate it.'));
  if(id) {
    const label=field('New or existing collection');label.maxLength=60;
    const options=dom('datalist');options.id='collections';
    Object.keys(data.collections||{}).forEach(t=>options.append(new Option(t,t)));label.setAttribute('list','collections');
    const text=field('Private note',notes(id),'textarea');text.maxLength=2000;
    main.append(more('Organize '+id,stack(options,form(label,'Add',async label=>{await edit('collection',{label});status('Added to '+label+'.');}),
      text,row(btn('Save note',async()=>{await send('SAVE_NOTE',{full_name:id,text:text.value});await render();status('Note saved.');}),btn('Annotate',()=>render('annotation'))))));
  }
  if(data.sessions?.length) main.append(box('Saved sessions',...data.sessions.map(s=>stack(pair(btn(s.label,()=>load({id:s.id,ids:s.ids,view:'compare'}),'link'),btn('Delete',()=>edit('removeSession',{id:s.id,at:s.at}),'link')),hint(s.ids.join(' · '))))));
  const duplicates=[];
  for(const [i,a] of saved.entries()) for(const b of saved.slice(i+1)) {
    if(a.split('/')[1]===b.split('/')[1] || (info(a).description.length>35 && lower(info(a).description)===lower(info(b).description))) duplicates.push(row(jump(a),'·',jump(b)));
  }
  if(duplicates.length) main.append(more('Possible duplicate bookmarks · '+duplicates.length,...duplicates));
  main.append(box('Projects',stack(search,group),results),row(btn('Export list as CSV',()=>download('library.csv',Research.csv([['Repository','Language','Description','Note'],...filtered().map(k=>[k,info(k).language,info(k).description,notes(k)])]),'text/csv')),
    btn('Export Markdown',()=>download('library.md',filtered().map(k=>'- ['+k+']('+github+k+')').join('\n'),'text/markdown'))),hint('Language and topic groups update automatically. Export a full JSON backup from the OctoLens popup.'));
}
function watchlist() {
  main.append(title('Watchlist'),hint('OctoLens checks one due repository each hour while the browser runs. Each project is checked at most daily unless you refresh it.'));
  if(id) main.append(pair(jump(id),btn(data.watch?.[id]?'Unwatch':'Watch',()=>watch(id))));
  const projects=Object.entries(data.watch||{});
  if(!projects.length) main.append(hint('Open a project and choose Watch to track changes locally.'));
  for(const [key,w] of projects) {
    const h=data.history?.[key]||[];
    main.append(box(key,pair(hint(w.failed?'Refresh failed':w.last?'Checked '+new Date(w.last).toLocaleString():'Waiting for first check'),row(btn('Check',async()=>{await send('CHECK_WATCH',{id:key});await render();}),btn('Unwatch',()=>watch(key)))),
      stack(jump(key,'View project'),hint(w.baseline?num(w.baseline.stars)+' stars · '+num(w.baseline.issues)+' open issues/PRs':'No baseline yet'),h.length>1?spark(h.map(v=>v.stars),'Stars'):null)));
  }
  if(data.alerts?.length) main.append(box('Changes',...data.alerts.map(x=>stack(pair(jump(x.id),hint(date(x.at))),x.text)),row(btn('Clear history of changes',()=>edit('clearAlerts',{id:data.alerts[0].id})))));
}
function graph() {
  const items=catalogue().map(info);
  const edges=Research.graph(items);
  main.append(title('Knowledge graph'),hint('Connections use shared topics, direct packages and contributors. Analyze a project to add package and contributor evidence.'));
  if(!edges.length) {main.append(hint('No shared signals yet. Save or analyze related projects first.'),row(btn('Browse library',()=>render('library'))));return;}
  const svg=(tag,props)=>{
    const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [key,value] of Object.entries(props)) el.setAttribute(key,value);
    return el;
  };
  const chooser=dom('select');chooser.setAttribute('aria-label','Center graph on project');
  const connected=[...new Set(edges.flatMap(x=>[x.a,x.b]))];
  for(const i of connected) chooser.add(new Option(items[i].id,i));
  const start=connected.find(i=>items[i].id===id);
  if(start!=null) chooser.value=start;
  const canvas=stack();
  const draw=()=>{
    const center=Number(chooser.value);
    const links=edges.filter(e=>e.a===center||e.b===center).slice(0,8);
    const root=svg('svg',{viewBox:'0 0 340 270','aria-label':'Top connections for '+items[center].id});
    function node(i,x,y,active=false) {
      const key=items[i].id;
      const g=svg('g',{tabindex:0,role:'button','aria-label':'Open '+key});
      g.onclick=()=>run(()=>select(key));
      g.onkeydown=e=>{if(e.key==='Enter') g.onclick();};
      const label=svg('text',{x,y:y+22,'text-anchor':'middle','paint-order':'stroke',stroke:'var(--bg)','stroke-width':4});
      label.textContent=key.split('/')[1].slice(0,14);
      g.append(svg('circle',{cx:x,cy:y,r:active?10:6,fill:active?'var(--accent)':'var(--green)'}),label);
      root.append(g);
    }
    const entries=links.map((e,i)=>{
      const other=e.a===center?e.b:e.a;
      const t=2*Math.PI*i/links.length-Math.PI/2;
      const x=170+118*Math.cos(t),y=128+103*Math.sin(t);
      root.prepend(svg('line',{x1:170,y1:128,x2:x,y2:y,stroke:'var(--line)','stroke-width':Math.min(6,1+Math.sqrt(e.strength))}));
      node(other,x,y);
      return stack(jump(items[other].id),...Object.entries(e.reasons).filter(([,v])=>v.length).map(([k,v])=>hint(({topics:'Topics',deps:'Packages',people:'Contributors'})[k]+' · '+v.slice(0,10).join(', '))));
    });
    node(center,170,128,true);
    canvas.replaceChildren(root,hint('Thicker lines indicate more shared signals. Select a node to open its report.'),box('Strongest connections',...entries));
  };
  chooser.onchange=draw;draw();
  main.append(row(chooser),canvas);
}
async function render(next=view) {
  const token=++rev;
  view=Object.hasOwn(views,next)||next==='annotation'?next:'overview';
  if(!id && ['overview','files','annotation'].includes(view)) view='library';
  status();
  $('#repo').value=id;
  $('#expand').href=location.pathname+'#'+encodeURIComponent(JSON.stringify({id,ids,theme:document.documentElement.dataset.theme,view:view==='annotation'?'library':view}));
  $('nav').replaceChildren(...Object.entries(views).map(([k,label])=>{
    const b=btn(label,()=>{if(k==='compare' && !ids.length && id) ids=[id];if(!id && ['overview','files'].includes(k)){ $('#repo').focus();status('Open a repository above.');return;}return render(k);});
    if(k===view) b.setAttribute('aria-current','page');
    return b;
  }));
  const keys=unique([id,...ids]);
  const saved=await chrome.storage.local.get(['researchData','bookmarks','recent','notes','comparisonWeights',...keys.map(k=>'report:'+k)]);
  if(token!==rev) return;
  store={bookmarks:[],recent:[],notes:{},...saved};
  data=saved.researchData||{};
  for(const k of Object.keys(weights)) {
    const n=saved.comparisonWeights?.[k];
    if(Number.isFinite(n) && n>=0 && n<=50) weights[k]=n;
  }
  records=Object.fromEntries([...store.recent,...store.bookmarks].map(x=>[lower(x.full_name),x]));
  for(const k of keys) {
    const cached=saved['report:'+k];
    if(cached?.v) reports[k]=cached.v;
    else if(!ids.includes(k)) delete reports[k];
  }
  for(const k of Object.keys(reports)) if(!keys.includes(k)) delete reports[k];
  $('#repos').replaceChildren(...catalogue().map(k=>new Option(k,k)));
  main.replaceChildren();
  if(view==='overview') await overview(reports[id],token);
  else if(view==='files') files(reports[id]);
  else if(view==='compare') comparison();
  else if(view==='library') library();
  else if(view==='annotation') annotate();
  else if(view==='graph') graph();
  else if(view==='watch') watchlist();
  else if(view==='ask') assistant();
}
function load(p={}) {
  if(['dark','light'].includes(p.theme)) document.documentElement.dataset.theme=p.theme;
  id=valid(p.id)?lower(p.id):'';
  ids=unique(Array.isArray(p.ids)?p.ids:[]).slice(0,6);
  if(!ids.length && id) ids=[id];
  path=typeof p.path==='string' && lower(p.path).split(/[#/]/).slice(1,3).join('/')===id && !p.path.includes('\\') && p.path.startsWith('/')?p.path:'';
  quote=path?String(p.quote||'').slice(0,400):'';
  return render(p.view||'overview');
}
$('#jump').onsubmit=e=>{ e.preventDefault();void run(()=>select($('#repo').value)); };
window.addEventListener('DOMContentLoaded',()=>run(async()=>{
  if(location.hash) {
    $('#expand').hidden=true;
    if(location.hash.startsWith('#launch-')) {
      const ticket=location.hash.slice(1);
      const pending=(await chrome.storage.session.get(ticket))[ticket];
      await chrome.storage.session.remove(ticket);
      if(!pending) return load();
      history.replaceState(null,'','#'+encodeURIComponent(JSON.stringify({id:pending.id,ids:pending.ids,view:pending.view==='annotation'?'library':pending.view,theme:pending.theme})));
      return load(pending);
    }
    return load(location.hash==='#library'?{view:'library'}:JSON.parse(decodeURIComponent(location.hash.slice(1))));
  }
  sessionKey='researchTab:'+(await chrome.windows.getCurrent()).id;
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='session' && changes[sessionKey]?.newValue) void run(()=>load(changes[sessionKey].newValue));
  });
  const initial=(await chrome.storage.session.get(sessionKey))[sessionKey];
  if(!rev) await load(initial);
}));
