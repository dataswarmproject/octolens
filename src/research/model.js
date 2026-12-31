// Shared between the worker and extension pages. All inputs are plain records.
const Research = (() => {
  const day = 86400000;
  const clamp = x => Math.max(0, Math.min(100, Math.round(x)));
  const mean = xs => xs.reduce((a,b) => a+b,0) / xs.length;
  const median = xs => {
    const a = [...xs].sort((x,y) => x-y);
    return a.length ? (a[Math.floor(a.length/2)] + a[Math.floor((a.length-1)/2)]) / 2 : null;
  };
  const age = (date, now) => Math.max(0,(now-Date.parse(date))/day);
  const modes = {
    best:'Best match', active:'Active', explore:'Explore', alternatives:'Alternatives',
    gems:'Hidden gems', rising:'Rising', production:'Production candidates',
    complements:'Complementary', learning:'Learning', light:'Lightweight', hosted:'Self-hosted'
  };
  const criteria = {
    maintenance:'Maintenance', community:'Contributor diversity', issues:'Issue resolution',
    releases:'Release cadence', docs:'Documentation', momentum:'Commit momentum', footprint:'Small footprint'
  };
  const defaults = {maintenance:30,community:15,issues:15,releases:15,docs:15,momentum:5,footprint:5};
  const important = /(^|\/)(readme[^/]*|license[^/]*|contributing[^/]*|changelog[^/]*|dockerfile[^/]*|(?:docker-)?compose\.ya?ml|\.github\/workflows\/.*\.ya?ml|package\.json|pyproject\.toml|requirements[^/]*\.txt|cargo\.toml|go\.mod|composer\.json|gemfile|pom\.xml|build\.gradle(?:\.kts)?|[^/]*\.csproj|manifest\.json|tsconfig\.json|makefile)$/i;
  const manifests = /^(package\.json|pyproject\.toml|requirements\.txt|cargo\.toml|go\.mod|composer\.json|gemfile|pom\.xml|build\.gradle(?:\.kts)?)$/i;
  function dependencies(name, text) {
    const deps = [];
    if (/\.json$/i.test(name)) {
      const data = JSON.parse(text);
      for (const group of ['dependencies','optionalDependencies','peerDependencies','require']) {
        deps.push(...Object.keys(data[group] || {}));
      }
    } else {
      let section = '';
      for (let line of text.split('\n')) {
        line = line.trim();
        if (line.startsWith('[')) section = line;
        let match;
        if (name === 'go.mod') match = line.match(/^(?:require\s+)?([\w.-]+\/\S+)\s+v\d/);
        else if (/requirements/.test(name)) match = line.match(/^([\w.-]+)/);
        else if (/toml/.test(name) && /dependencies/.test(section)) match = line.match(/^([\w.-]+)\s*=/);
        else if (/pyproject/.test(name)) match = line.match(/^["']([\w.-]+)/);
        else if (/Gemfile/i.test(name)) match = line.match(/^gem\s+['"]([^'"]+)/);
        else if (/pom/.test(name)) match = line.match(/<artifactId>([^<]+)/);
        else if (/gradle/.test(name)) match = line.match(/(?:implementation|api)\s*\(?['"]([^'"]+)/);
        if (match) deps.push(match[1]);
      }
    }
    return [...new Set(deps.map(x=>x.toLowerCase()))].slice(0,250);
  }
  function readmeInfo(text, paths) {
    const headings = [];
    const commands = [];
    let fence = false;
    const slugs = new Map();
    for (const line of text.split('\n')) {
      if (/^\s*(?:~~~|```)/.test(line)) { fence = !fence; continue; }
      const h = !fence && line.match(/^(#{1,6})\s+(.+)/);
      if (h) {
        const title = h[2].replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/[*`]/g,'').trim();
        const id = title.toLowerCase().replace(/[^\p{L}\p{N}\p{M}_ -]/gu,'').replace(/ /g,'-');
        const n = slugs.get(id) || 0;
        slugs.set(id,n+1);
        headings.push({title:title.slice(0,130),level:h[1].length,id:id+(n?'-'+n:'')});
      }
      const cmd = line.trim().replace(/^\$\s+/,'');
      if (/^(?:(?:npm|pnpm|bun|yarn)\s+(?:i|install|add|ci)|pip3? install|uv add|cargo (?:add|install)|go (?:get|install)|brew install|docker (?:pull|compose)|composer require)\b/.test(cmd)) commands.push(cmd.slice(0,300));
    }
    const checklist = {
      'Getting started':/install|getting started|quick.?start|setup/i.test(text),
      'Examples':/examples?|usage|tutorial/i.test(text),
      'API reference':/\bapi\b|reference|documentation/i.test(text),
      'Contributing':/contribut/i.test(text) || paths.some(p=>/contributing/i.test(p)),
      'Headings':headings.length>=3
    };
    return { headings:headings.slice(0,70), commands:[...new Set(commands)].slice(0,16), checklist,
      excerpt:text.slice(0,3000), score:Object.values(checklist).filter(Boolean).length*20 };
  }
  function inspect(meta, raw, now=Date.now()) {
    const paths = raw.paths || [];
    const docs = typeof raw.readme === 'string' ? readmeInfo(raw.readme,paths) : null;
    const signals = [raw.readme || '',meta.description, ...paths.filter(p=>important.test(p))].join('\n');
    const platforms = Object.entries({Linux:/\b(linux|ubuntu|debian)\b/i,Windows:/\b(windows|win32|win64)\b/i,
      macOS:/\b(macOS|darwin|os x)\b/i,Android:/\bandroid\b/i,iOS:/\bios\b/i}).filter(([,re])=>re.test(signals)).map(([os])=>os);
    const contributors = (raw.contributors || []).filter(x=>x.type!=='Bot' && x.login && x.contributions>0);
    const total = contributors.reduce((sum,x)=>sum+x.contributions,0);
    const shares = contributors.map(x=>x.contributions/total).sort((a,b)=>b-a);
    let cum = 0;
    const half = shares.findIndex(x=>(cum+=x)>=0.5)+1;
    const dates = (raw.commits || []).map(c=>age(c.commit?.committer?.date,now)).filter(Number.isFinite);
    const recent = dates.filter(d=>d<30).length;
    const previous = dates.filter(d=>d>=30 && d<60).length;
    const complete = !!raw.commits && (raw.commits.length<100 || dates.some(d=>d>=60));
    const weeks = Array.from({length:12},(_,i)=>{
      const lo=(11-i)*7;
      if (!raw.commits || (raw.commits.length>=100 && Math.max(...dates)<lo+7)) return null;
      return dates.filter(d=>d>=lo && d<lo+7).length;
    });
    const momentum = complete && recent+previous>0 ? clamp(50+50*(recent-previous)/(recent+previous+4)) : null;
    const issues = (raw.issues || []).filter(i=>!i.pull_request);
    const closed = issues.filter(i=>i.closed_at);
    const releases = (raw.releases || []).filter(r=>!r.draft && r.published_at).sort((a,b)=>Date.parse(b.published_at)-Date.parse(a.published_at));
    const stable = releases.filter(r=>!r.prerelease);
    const intervals = stable.slice(1).map((r,i)=>age(r.published_at,Date.parse(stable[i].published_at)));
    const cadence = median(intervals);
    const dispersion = cadence == null ? null : median(intervals.map(n=>Math.abs(n-cadence)));
    const last = age(meta.pushed_at,now);
    const scores = {
      maintenance: meta.archived ? 0 : Number.isFinite(last) ? clamp(100*2**(-last/120)) : null,
      community:total ? clamp(100*(1-shares.reduce((s,x)=>s+x*x,0))) : null,
      issues:issues.length ? clamp(100*(closed.length+1)/(issues.length+2)) : null,
      releases:cadence == null ? null : clamp(100*2**(-age(stable[0].published_at,now)/180)/(1+dispersion/Math.max(1,cadence))),
      docs:docs?.score ?? null, momentum,
      footprint:Number.isFinite(meta.size) ? clamp(100/(1+meta.size/25000)) : null
    };
    const available = Object.keys(scores).filter(k=>scores[k]!=null && k!=='footprint');
    const health = meta.archived ? 0 : available.length<2 ? null : weighted(scores,defaults,available);
    const risk = meta.archived ? 'Archived' : !Number.isFinite(last) ? 'Unknown' :
      last>=365 || (last>180 && shares[0]>.8) ? 'High' : last>90 || shares[0]>.85 ? 'Elevated' : 'Low';
    const maturity = meta.archived ? 'Archived' : health==null ? 'Unknown' :
      age(meta.created_at,now)>730 && stable.length>=3 && health>=70 ? 'Mature' :
      age(meta.created_at,now)>365 && stable.length>=2 ? 'Established' :
      stable.length || contributors.length>2 ? 'Emerging' : 'Experimental';
    return {
      meta, time:now, health, scores, coverage:available.length, risk, maturity, platforms,
      docker:paths.filter(p=>/(^|\/)(dockerfile[^/]*|(?:docker-)?compose\.ya?ml)$/i.test(p)).slice(0,12),
      docs, weeks, recent, previous, complete, activeAuthors:raw.commits ? new Set(raw.commits.filter(c=>age(c.commit?.committer?.date,now)<90 && c.author?.type!=='Bot').map(c=>c.author?.login).filter(Boolean)).size : null,
      people:contributors.map(x=>x.login), concentration:total ? clamp(100*shares[0]) : null,half,
      issues:issues.length, closed:closed.length,
      resolution:median(closed.map(i=>age(i.created_at,Date.parse(i.closed_at))).filter(Number.isFinite)),
      cadence, dispersion, replies:raw.replies || [], releases:releases.map(r=>({
        tag:r.tag_name, time:r.published_at, preview:!!r.prerelease,
        breaking:/breaking (?:change|release)|incompatible|backwards? incompatib/i.test(r.body || '')
      })), deps:raw.deps || [], manifests:raw.manifests || [], branches:raw.branches || [],
      paths, truncated:!!raw.truncated, errors:raw.errors || []
    };
  }
  function weighted(scores,weights,keys) {
    const sum = keys.reduce((n,k)=>n+weights[k],0);
    return sum ? Math.round(keys.reduce((n,k)=>n+weights[k]*scores[k],0)/sum*10)/10 : null;
  }
  // Compare only shared evidence so missing metrics confer no advantage.
  function compare(reports, weights=defaults) {
    const keys = Object.keys(defaults).filter(k=>weights[k]>0 && reports.every(r=>Number.isFinite(r.scores[k])));
    const rank = w => reports.map(r=>({id:r.meta.full_name,score:weighted(r.scores,w,keys)}))
      .sort((a,b)=>b.score-a.score || a.id.localeCompare(b.id));
    const rows = rank(weights);
    const changes = [];
    if (reports.length>1 && keys.length) for (const key of keys) for (const factor of [0.75,1.25]) {
      const alt=rank({...weights,[key]:weights[key]*factor});
      if (alt[0].id!==rows[0].id || alt[0].score===alt[1].score) changes.push({key,factor,winner:alt[0].id,tie:alt[0].score===alt[1].score});
    }
    return {keys,rows,changes};
  }
  function connections(a,b) {
    const shared = (x=[],y=[]) => [...new Set(x)].filter(v=>y.includes(v));
    return {topics:shared(a.topics,b.topics),deps:shared(a.deps,b.deps),people:shared(a.people,b.people)};
  }
  function graph(items) {
    const edges=[];
    items.forEach((a,i)=>items.slice(i+1).forEach((b,j)=>{
      const reasons=connections(a,b);
      const strength=reasons.topics.length+2*reasons.deps.length+3*reasons.people.length;
      if (strength) edges.push({a:i,b:i+j+1,strength,reasons});
    }));
    return edges.sort((a,b)=>b.strength-a.strength);
  }
  function csv(rows) {
    return rows.map(row=>row.map(x=>{
      const value=String(x??'');
      const safe=/^[\s]*[=+@-]/.test(value)?"'"+value:value;
      return '"'+safe.replace(/"/g,'""')+'"';
    }).join(',')).join('\r\n');
  }
  return { modes,criteria,defaults,important,manifests,dependencies,inspect,compare,connections,graph,csv,age,median };
})();
