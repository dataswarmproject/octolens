// Topics that say nothing about what a repo actually is. Using them in
// queries (or counting them as overlap) produces junk matches.
const GENERIC_TOPICS = new Set([
  'good-first-issue', 'help-wanted', 'beginner-friendly', 'first-timers-only',
  'up-for-grabs', 'open-source', 'opensource', 'oss', 'community', 'free',
  'awesome', 'awesome-list', 'resources', 'education', 'tutorial', 'examples'
]);

function isGenericTopic(t) {
  const low = t.toLowerCase();
  return GENERIC_TOPICS.has(low) || low.startsWith('hacktoberfest');
}

// Pure, deterministic retrieval and ranking helpers. No storage or network calls.
const STOP_WORDS = new Set((
  'the and are for with from into that this you your our app tool tools library framework ' +
  'plugin awesome simple fast lightweight modern open source based using made built repo ' +
  'repository project about all can use how out one new has not more best free ' +
  'easy like any just its also have than without provides supports'
).split(' '));

function tokens(text) {
  return (String(text || '').normalize('NFKC')
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').toLowerCase()
    .match(/[\p{L}\p{N}]+(?:\+\+|#)?/gu) || [])
    .filter(w => w.length >= 2 && w.length <= 40 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
}

function topicSet(repo) {
  return new Set((repo.topics || []).map(t => t.toLowerCase()).filter(t => !isGenericTopic(t)));
}

function nameTokens(repo) {
  return tokens(repo.full_name?.split('/')[1]);
}

// Only repository context can influence outbound queries. Match whole terms,
// so e.g. "go" in "django" cannot promote an unrelated topic.
function rankTopics(meta) {
  const text = new Set([...nameTokens(meta), ...tokens(meta.description)]);
  return [...topicSet(meta)].map(topic => {
    const parts = topic.split('-');
    const coverage = parts.filter(w => text.has(w)).length / parts.length;
    return { topic, score: 3 * coverage + Math.min(3, parts.length) * 0.5 };
  }).sort((a, b) => b.score - a.score).map(row => row.topic);
}

// Extension metadata often describes a container (Chrome, MV3) and a host
// product. Prefer the host only when both a topic and the copy support it.
const HOST_PRODUCTS = new Set([
  'github', 'gitlab', 'bitbucket', 'youtube', 'reddit', 'twitch', 'jira',
  'notion', 'gmail', 'twitter', 'linkedin', 'spotify', 'discord', 'slack',
  'stackoverflow', 'wikipedia', 'figma', 'facebook', 'instagram', 'netflix'
]);

function productWords(meta) {
  // Preserve brand spellings such as GitHub and YouTube through case folding.
  const copy = (meta.full_name?.split('/')[1] || '') + ' ' + (meta.description || '');
  return tokens(copy.toLowerCase());
}

function extensionContext(meta) {
  const topics = topicSet(meta);
  const formats = ['chrome-extension', 'browser-extension', 'firefox-extension', 'webextension']
    .filter(t => topics.has(t));
  if (!formats.length) return null;
  const host = productWords(meta)
    .find(t => HOST_PRODUCTS.has(t) && topics.has(t));
  return host ? { host, formats } : null;
}

function buildQueries(meta) {
  const context = extensionContext(meta);
  if (context) {
    const { host, formats } = context;
    return [
      'topic:' + host + ' topic:' + formats[0] + ' archived:false',
      host + ' in:name,description topic:' + (formats[1] || formats[0]) + ' archived:false'
    ];
  }
  const topics = rankTopics(meta);
  const lang = meta.language ? ' language:"' + meta.language + '"' : '';
  const queries = [];
  if (topics.length > 1) queries.push('topic:' + topics[0] + ' topic:' + topics[1] + ' archived:false');
  if (topics.length) queries.push('topic:' + topics[0] + lang + ' archived:false');
  const name = nameTokens(meta);
  const desc = tokens(meta.description);
  // Prefer a repeated term, then the first descriptive terms over an opaque brand.
  const words = [...new Set([...name.filter(w => desc.includes(w)), ...desc, ...name])];
  if (words.length) queries.push(words.slice(0, 2).join(' ') + lang + ' in:name,description archived:false');
  return queries;
}

function features(repo) {
  const terms = new Map();
  const add = (word, weight) => terms.set(word, (terms.get(word) || 0) + weight);
  nameTokens(repo).forEach(w => add(w, 2));
  tokens(repo.description).forEach(w => add(w, 1));
  const topics = topicSet(repo);
  return {
    repo, topics, terms, words: new Set(terms.keys()),
    length: [...terms.values()].reduce((a, b) => a + b, 0),
    owner: ownerOf(repo.full_name)
  };
}

// Estimate specificity within this search, not across all of GitHub.
// Smoothing keeps a topic useful even if every result shares it.
function specificity(docs, field) {
  const frequencies = new Map();
  for (const doc of docs) {
    for (const term of doc[field]) frequencies.set(term, (frequencies.get(term) || 0) + 1);
  }
  return term => 1 + Math.log((1 + docs.length) / (1 + (frequencies.get(term) || 0)));
}

function buildScorer(meta, docs, now) {
  const source = features(meta);
  const host = extensionContext(meta)?.host;
  const topicWeight = specificity(docs, 'topics');
  const idf = specificity(docs, 'words');
  const avgLength = docs.reduce((n, d) => n + d.length, 0) / docs.length || 1;
  const totalTopic = [...source.topics].reduce((n, t) => n + topicWeight(t), 0);
  const termWeight = w => idf(w) * Math.min(2, source.terms.get(w));
  const totalText = [...source.words].reduce((n, w) => n + termWeight(w), 0);

  return doc => {
    const item = doc.repo;
    const topics = [...doc.topics].filter(t => source.topics.has(t))
      .sort((a, b) => topicWeight(b) - topicWeight(a));
    const terms = [...doc.words].filter(w => source.words.has(w))
      .sort((a, b) => termWeight(b) - termWeight(a));
    const coverage = topics.reduce((n, t) => n + topicWeight(t), 0) / (totalTopic || 1);
    const precision = topics.length / (doc.topics.size || 1);
    // BM25 term saturation with document length normalization. Normalize by
    // weighted query mass and cap the result for short, repetitive names.
    const k = 1.2 * (0.35 + 0.65 * doc.length / avgLength);
    const evidence = terms.reduce((sum, w) => {
      const tf = doc.terms.get(w);
      return sum + termWeight(w) * 2.2 * tf / (tf + k);
    }, 0);
    const text = Math.min(1, evidence / (totalText || 1));
    const ageDays = (now - Date.parse(item.pushed_at)) / 86400000;
    const activity = Number.isFinite(ageDays) && ageDays >= 0 ? 2 ** (-ageDays / 180) : 0;
    // Normalized reciprocal rank fusion across the two retrieval lists.
    const fusion = (item.ranks || []).reduce((sum, rank) => sum + 11 / (10 + rank), 0) / 2;
    const points = {
      topics: (totalText ? 44 : 74) * coverage * (0.75 + 0.25 * precision),
      text: (totalTopic ? 30 : 74) * text,
      language: meta.language && meta.language === item.language ? 7 : 0,
      search: 5 * fusion,
      stars: Math.min(4, Math.log10(1 + Math.max(0, item.stargazers_count || 0))),
      activity: 5 * activity
    };
    if (host) {
      const mentionsHost = doc.topics.has(host) || productWords(item).includes(host);
      points.host = mentionsHost ? 12 : -12;
    }
    return { topics, terms, points };
  };
}

function sumPoints(points) {
  return Object.values(points).reduce((a, b) => a + b, 0);
}

function relevanceScore(meta, item) {
  const doc = features(item);
  return sumPoints(buildScorer(meta, [doc], Date.now())(doc).points);
}

function jaccard(a, b) {
  let common = 0;
  for (const x of a) if (b.has(x)) common++;
  return common / (a.size + b.size - common || 1);
}

function similarity(a, b) {
  return 0.45 * jaccard(a.topics, b.topics) + 0.35 * jaccard(a.words, b.words) +
    (a.owner === b.owner ? 0.2 : 0);
}

// Greedy maximal marginal relevance. Maintain each remaining candidate's
// closest selected neighbour so each pair is evaluated at most once.
function rankSimilar(meta, candidates, prefs, personalize, mode = 'best', now = Date.now(), state = {}) {
  const docs = candidates.map(features);
  const source = features(meta);
  const vectors = semanticIndex(source,docs);
  const score = buildScorer(meta, docs, now);
  const remaining = [];
  for (const doc of docs) {
    const key = doc.repo.full_name.toLowerCase();
    if (Object.hasOwn(prefs.hiddenRepos, key)) continue;
    const match = score(doc);
    Object.assign(match.points, advancedPoints(doc,source,vectors.get(doc),mode,state,now));
    if (mode === 'active') match.points.activity *= 5;
    const personal = personalize ? personalScore(prefs, doc.repo) : 0;
    match.points.preference = 19 * Math.tanh(personal / 3);
    const base = sumPoints(match.points);
    remaining.push({ doc, key, match, base, score: base, nearest: 0 });
  }
  const result = [];
  const diversity = mode === 'explore' ? 32 : 6;
  while (remaining.length) {
    let best = 0;
    remaining.forEach((row, i) => {
      if (row.score > remaining[best].score ||
          (row.score === remaining[best].score && row.key < remaining[best].key)) best = i;
    });
    const [winner] = remaining.splice(best, 1);
    const { doc, key, match } = winner;
    match.points.diversity = -diversity * winner.nearest;
    if (winner.duplicate) {
      match.duplicate = winner.duplicate;
      match.points.duplicate = -26;
    }
    for (const k of Object.keys(match.points)) match.points[k] = Math.round(match.points[k] * 10) / 10;
    match.score = Math.round(sumPoints(match.points) * 10) / 10;
    result.push({ ...doc.repo, liked: Object.hasOwn(prefs.likedRepos, key), match });
    for (const row of remaining) {
      row.nearest = Math.max(row.nearest, similarity(row.doc, doc));
      const sameName = doc.repo.full_name.split('/')[1].toLowerCase() === row.key.split('/')[1];
      if (!row.duplicate && row.doc.words.size>=4 && jaccard(row.doc.words,doc.words)>.85 &&
          (sameName || jaccard(row.doc.topics,doc.topics)>.7)) row.duplicate = doc.repo.full_name;
      row.score = row.base - diversity * row.nearest - (row.duplicate ? 26 : 0);
    }
  }
  return result;
}
// Sparse semantic embeddings. Concepts share coordinates across different
// vocabularies. Corpus co-occurrence adds softer, context-specific features.
const CONCEPTS = [
  'database databases datastore storage persistence sql sqlite postgres postgresql mysql db',
  'search retrieval index indexing fulltext elasticsearch finder',
  'monitoring telemetry observability metrics logging tracing logs',
  'authentication authorization auth oauth login identity sso',
  'calendar scheduling appointments scheduler booking',
  'visualization plotting graph graphs chart charts charting dashboard',
  'messaging chat messenger communication realtime conversation',
  'editor editing markdown wysiwyg richtext texteditor',
  'inference transformers llm llms machinelearning ai ml neural gpt',
  'extension addon plugin addin webextension extensions',
  'caching cache redis memcached', 'cluster orchestration kubernetes k8s containers docker',
  'tests testing unittest assertions mocks mocking', 'docs documentation tutorial examples guide',
  'selfhosted onpremise selfhosting', 'recommendation recommendations discovery suggestions recommender',
  'analytics analysis reporting insights', 'build bundler compiler bundling transpiler',
  'images image pictures photos photography', 'encryption encrypted privacy private',
  'offline localfirst local desktop', 'dependencies dependency packages package registry',
  'workflow workflows automation pipelines ci cd actions', 'geospatial maps mapping gis location',
  'audio voice speech sound music', 'backup restore backups recovery',
  'finance accounting ledger bookkeeping', 'streaming events queue kafka pubsub broker',
  'orm sqlalchemy prisma drizzle sequelize', 'cli terminal shell commandline console'
].map(line=>new Set(line.split(' ')));

function embedRepository(repo) {
  const copy=[repo.description,repo.full_name?.split('/')[1],...(repo.topics||[])].join(' ').toLowerCase();
  const words=new Set([...tokens(copy), ...tokens(copy.replace(/-/g,''))]);
  const vector=new Map();
  CONCEPTS.forEach((group,i)=>{
    if ([...group].some(w=>words.has(w))) vector.set('concept:'+i,2);
  });
  for (const w of words) vector.set('word:'+w,1);
  return vector;
}

function cosine(a,b) {
  let sum=0, ax=0, bx=0;
  for (const [k,x] of a) { sum+=x*(b.get(k)||0); ax+=x*x; }
  for (const x of b.values()) bx+=x*x;
  return sum/Math.sqrt(ax*bx||1);
}

function semanticIndex(source,docs) {
  const vectors=[source,...docs].map(d=>embedRepository(d.repo));
  const freq=new Map();
  for (const v of vectors) for (const k of v.keys()) freq.set(k,(freq.get(k)||0)+1);
  const normalized=vectors.map(v=>{
    const out=new Map();
    for (const [k,x] of v) out.set(k,x*(1+Math.log(vectors.length/freq.get(k))));
    return out;
  });
  const embeddings=normalized.map(v=>{
    const projected=new Map(v);
    normalized.forEach((other,i)=>{
      if (other!==v) projected.set('context:'+i,cosine(v,other)*2);
    });
    return projected;
  });
  return new Map(docs.map((doc,i)=>[doc,cosine(embeddings[0],embeddings[i+1])]));
}

function armFor(repo) {
  return 'topic:'+(rankTopics(repo)[0]||repo.language||'other').toLowerCase();
}
function explorationValue(repo,arms) {
  const arm=arms[armFor(repo)]||{seen:0,reward:0};
  const total=Object.values(arms).reduce((n,x)=>n+x.seen,0);
  const upper=Math.sqrt(2*Math.log(total+2)/(arm.seen+1));
  return Math.min(5,Math.max(-3,3*(arm.reward/(arm.seen+2)+upper-1)));
}

function advancedPoints(doc,source,semantic,mode,state,now) {
  const repo=doc.repo, id=repo.full_name.toLowerCase();
  const evidence=state.evidence?.[id]||{};
  const seed=state.evidence?.[source.repo.full_name.toLowerCase()]||{};
  const graph=Research.connections(seed,evidence);
  const copy=[repo.description,...repo.topics||[]].join(' ').toLowerCase();
  const result={semantic:semantic*(mode==='alternatives'?27:9)};
  // Item-item collaborative filtering on the public contributor/repo matrix.
  const contributors=new Set(evidence.people);
  if (contributors.size && seed.people?.length) {
    result.collaborative=10*graph.people.length/Math.sqrt(contributors.size*seed.people.length);
  }
  if (graph.deps.length) result.dependencies=Math.min(7,graph.deps.length*1.4);
  const days=Research.age(repo.pushed_at,now);
  const recency=Number.isFinite(days)?2**(-days/120):0;
  const stars=repo.stargazers_count||0;
  const ageDays=Research.age(repo.created_at,now);
  const history=state.history?.[id]||[];
  const past=history.find(item=>now-item.at>86400000);
  if (past) result.growth=Math.max(-5,Math.min(7,(stars-past.stars)*7/((now-past.at)/86400000)));
  if (mode==='explore' && state.arms) result.exploration=explorationValue(repo,state.arms);
  if (mode==='gems') result.gems=18*recency/(1+stars/500);
  if (mode==='rising') {
    if (evidence.momentum!=null) result.momentum=0.35*(evidence.momentum-50);
    else if (Number.isFinite(ageDays)) result.velocity=recency*Math.min(16,Math.log2(1+stars/Math.max(14,ageDays))*4);
    if (past) result.growth*=3;
  }
  if (mode==='production') {
    result.readiness=recency*7+(repo.license?3:0)+(evidence.health!=null?(evidence.health-50)/3:0);
  }
  if (mode==='learning') result.learning=(/tutorial|guide|example|education|learn|course|handbook/.test(copy)?22:0)+(evidence.docs||0)/10;
  if (mode==='hosted') result.hosted=/self[- ]?host|on[- ]prem|docker.compose/.test(copy)?30:evidence.docker?12:0;
  if (mode==='light' && repo.size!=null) result.light=14/(1+repo.size/5000)+(evidence.deps?.length?6/(1+evidence.deps.length/10):0);
  if (mode==='complements') {
    const sourceName=source.repo.full_name.split('/')[1].toLowerCase();
    result.complements=(evidence.deps?.includes(sourceName)||seed.deps?.includes(id.split('/')[1])?22:0)+
      (/plugin|client|adapter|integration|connector|middleware|sdk|extension|bindings/.test(copy)?12:0)+
      (sourceName.length>2 && copy.includes(sourceName)?10:0);
  }
  return result;
}
