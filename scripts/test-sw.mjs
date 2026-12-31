// RepoKin service-worker test harness.
// Loads src/background/service-worker.js in a Node VM with a mocked chrome.*
// surface, then exercises the message handlers.
//
//   node scripts/test-sw.mjs           # offline tests only (mocked fetch)
//   node scripts/test-sw.mjs --live    # + live GitHub API round-trips
//
// Exit code 0 = all passed.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LIVE = process.argv.includes('--live');

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(`  ok  ${name}`);
  } else {
    failed++;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

// ---------------------------------------------------------------- chrome mock

function makeStorageArea(map) {
  return {
    async get(keys) {
      const out = {};
      const list = keys == null ? [...map.keys()] : Array.isArray(keys) ? keys : [keys];
      for (const k of list) if (map.has(k)) out[k] = structuredClone(map.get(k));
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) map.set(k, structuredClone(v));
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) map.delete(k);
    },
    async clear() { map.clear(); }
  };
}

function buildContext(fetchImpl) {
  const local = new Map();
  const session = new Map();
  const messageListeners = [];
  const chrome = {
    storage: {
      local: makeStorageArea(local),
      session: makeStorageArea(session),
      onChanged: { addListener() {} }
    },
    runtime: {
      onInstalled: { addListener() {} },
      onMessage: { addListener(fn) { messageListeners.push(fn); } },
      getManifest: () => ({ version: 'test' })
    },
    commands: { onCommand: { addListener() {} } },
    tabs: { query: async () => [], sendMessage: async () => {}, create: async () => {} }
  };
  const ctx = {
    chrome,
    importScripts(file) {
      vm.runInContext(readFileSync(join(ROOT, 'src/background', file), 'utf8'), ctx, { filename: file });
    },
    fetch: fetchImpl,
    console,
    AbortSignal,
    TextEncoder, TextDecoder, atob,
    URL,
    setTimeout,
    clearTimeout,
    structuredClone
  };
  vm.createContext(ctx);
  const code = readFileSync(join(ROOT, 'src/background/service-worker.js'), 'utf8');
  vm.runInContext(code, ctx);

  function send(msg) {
    return new Promise((resolve) => {
      const keepOpen = messageListeners[0](msg, {}, resolve);
      if (keepOpen !== true) resolve(undefined);
    });
  }
  return { ctx, send, local, session };
}

// ---------------------------------------------------------------- fetch fakes

function fakeResponse({ status = 200, body = {}, rate = { limit: 60, remaining: 55, reset: 1700000000 } }) {
  const headers = new Map([
    ['x-ratelimit-limit', String(rate.limit)],
    ['x-ratelimit-remaining', String(rate.remaining)],
    ['x-ratelimit-reset', String(rate.reset)]
  ]);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => headers.get(k.toLowerCase()) ?? null },
    json: async () => body
  };
}

const SAMPLE_REPO = {
  full_name: 'acme/rocket',
  html_url: 'https://github.com/acme/rocket',
  description: 'A rocket engine simulator',
  language: 'TypeScript',
  topics: ['simulation', 'physics', 'rockets'],
  stargazers_count: 1200,
  forks_count: 100,
  open_issues_count: 12,
  created_at: '2020-01-01T00:00:00Z',
  pushed_at: '2026-08-01T00:00:00Z',
  size: 2048,
  license: { spdx_id: 'MIT' },
  default_branch: 'main',
  clone_url: 'https://github.com/acme/rocket.git',
  ssh_url: 'git@github.com:acme/rocket.git',
  owner: { avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' },
  archived: false
};

function searchItem(name, { topics = [], stars = 10, language = 'TypeScript' } = {}) {
  return {
    full_name: name,
    html_url: `https://github.com/${name}`,
    description: `${name} description`,
    language,
    topics,
    stargazers_count: stars,
    owner: { avatar_url: 'https://avatars.githubusercontent.com/u/2?v=4' },
    pushed_at: '2026-07-01T00:00:00Z'
  };
}

// ---------------------------------------------------------------- offline tests

async function offlineTests() {
  console.log('\n== offline: query building & ranking ==');
  {
    const { ctx } = buildContext(async () => fakeResponse({}));
    const qTopics = ctx.buildQueries({
      full_name: 'a/b', topics: ['react', 'hooks', 'state'], language: 'TypeScript', description: ''
    });
    check('topic pair query first', qTopics[0] === 'topic:react topic:hooks archived:false', qTopics[0]);
    check('single topic + language second', qTopics[1] === 'topic:react language:"TypeScript" archived:false', qTopics[1]);

    const qKeywords = ctx.buildQueries({
      full_name: 'x/markdown-editor', topics: [], language: 'TypeScript',
      description: 'A collaborative markdown editor'
    });
    check('keyword fallback used when no topics',
      qKeywords.length === 1 && qKeywords[0].includes('markdown') && qKeywords[0].includes('in:name,description'),
      JSON.stringify(qKeywords));

    const meta = { topics: ['simulation', 'physics'], language: 'TypeScript' };
    const peer = { topics: ['simulation', 'physics'], language: 'TypeScript', stargazers_count: 50 };
    const famous = { topics: [], language: 'TypeScript', stargazers_count: 500000 };
    check('shared topics outrank raw stars',
      ctx.relevanceScore(meta, peer) > ctx.relevanceScore(meta, famous),
      `peer=${ctx.relevanceScore(meta, peer).toFixed(2)} famous=${ctx.relevanceScore(meta, famous).toFixed(2)}`);
  }

  console.log('\n== offline: full intel flow (mocked API) ==');
  {
    let fetchCount = 0;
    const { send } = buildContext(async (url) => {
      fetchCount++;
      if (url.includes('/repos/')) return fakeResponse({ body: SAMPLE_REPO });
      return fakeResponse({
        body: {
          total_count: 3,
          items: [
            searchItem('acme/rocket', { topics: ['simulation'], stars: 999 }), // self — must be filtered
            searchItem('space/burn', { topics: ['simulation', 'physics'], stars: 40 }),
            searchItem('mega/famous', { topics: [], stars: 900000 })
          ]
        }
      });
    });

    const r = await send({ type: 'GET_REPO_INTEL', owner: 'acme', repo: 'rocket' });
    check('intel ok', r && r.ok === true, JSON.stringify(r).slice(0, 120));
    check('meta slimmed', r.meta.full_name === 'acme/rocket' && r.meta.license === 'MIT');
    check('self excluded from similar', !r.similar.some((s) => s.full_name === 'acme/rocket'));
    check('topical peer ranked above famous repo',
      r.similar[0] && r.similar[0].full_name === 'space/burn',
      r.similar.map((s) => s.full_name).join(','));
    check('similar items carry topics', Array.isArray(r.similar[0].topics));
    check('response exposes hasToken/rate/settings',
      r.hasToken === false && r.rate && r.settings && r.settings.showSimilar === true);

    const countAfterFirst = fetchCount;
    const r2 = await send({ type: 'GET_REPO_INTEL', owner: 'acme', repo: 'rocket' });
    check('second call served from cache (no new fetches)',
      r2.ok && fetchCount === countAfterFirst, `fetches ${countAfterFirst} -> ${fetchCount}`);

    const b1 = await send({ type: 'TOGGLE_BOOKMARK', repo: r.meta });
    const b2 = await send({ type: 'TOGGLE_BOOKMARK', repo: { full_name: 'acme/rocket' } });
    check('bookmark toggles on then off', b1.bookmarked === true && b2.bookmarked === false);

    const rc = await send({ type: 'CLEAR_CACHE' });
    check('clear cache ok', rc.ok === true);
    await send({ type: 'GET_REPO_INTEL', owner: 'acme', repo: 'rocket' });
    check('after clear, fetches happen again', fetchCount > countAfterFirst);
  }

  console.log('\n== offline: error paths ==');
  {
    const { send } = buildContext(async () =>
      fakeResponse({ status: 403, rate: { limit: 60, remaining: 0, reset: 1700000000 } }));
    const r = await send({ type: 'GET_REPO_INTEL', owner: 'a', repo: 'b' });
    check('meta rate-limit surfaces error', r.ok === false && r.error === 'rate_limit' && r.resetAt > 0);
  }
  {
    // Meta succeeds, search rate-limited → partial success.
    const { send } = buildContext(async (url) => {
      if (url.includes('/repos/')) return fakeResponse({ body: SAMPLE_REPO });
      return fakeResponse({ status: 403, rate: { limit: 30, remaining: 0, reset: 1700000000 } });
    });
    const r = await send({ type: 'GET_REPO_INTEL', owner: 'acme', repo: 'rocket' });
    check('search rate-limit is partial (meta still returned)',
      r.ok === true && r.meta.full_name === 'acme/rocket' && r.similarError === 'rate_limit');
  }
  {
    const { send } = buildContext(async () => fakeResponse({ status: 404 }));
    const r = await send({ type: 'GET_REPO_INTEL', owner: 'no', repo: 'pe' });
    check('404 → not_found', r.ok === false && r.error === 'not_found');
  }
  {
    const { send } = buildContext(async () => {
      const e = new Error('timed out');
      e.name = 'TimeoutError';
      throw e;
    });
    const r = await send({ type: 'GET_REPO_INTEL', owner: 'slow', repo: 'api' });
    check('timeout → timeout error', r.ok === false && r.error === 'timeout');
  }
  {
    const { send } = buildContext(async () => fakeResponse({ status: 401 }));
    const r = await send({ type: 'TEST_TOKEN', token: 'bad' });
    check('401 → bad_token', r.ok === false && r.error === 'bad_token');
  }

  console.log('\n== offline: topic ranking quality ==');
  {
    const { ctx } = buildContext(async () => fakeResponse({}));
    const ranked = ctx.rankTopics({
      full_name: 'pmndrs/zustand',
      description: 'Bear necessities for state management in React',
      topics: ['hacktoberfest', 'hooks', 'react', 'state-management']
    });
    check('generic topics (hacktoberfest) excluded', !ranked.includes('hacktoberfest'), ranked.join(','));
    check('description-echoed topic ranked first', ranked[0] === 'state-management', ranked.join(','));

    const ranked2 = ctx.rankTopics({
      full_name: 'pmndrs/zustand',
      description: 'Bear necessities for state management in React',
      topics: ['react-context', 'react', 'state-management']
    });
    check('full match outranks partial compound match',
      ranked2.indexOf('react') < ranked2.indexOf('react-context'), ranked2.join(','));
  }

  console.log('\n== offline: personalization engine ==');
  {
    let fetchCount = 0;
    const { send } = buildContext(async (url) => {
      fetchCount++;
      if (url.includes('/repos/')) return fakeResponse({ body: SAMPLE_REPO });
      return fakeResponse({
        body: {
          total_count: 3,
          items: [
            searchItem('space/burn', { topics: ['simulation', 'physics'], stars: 500 }),
            searchItem('orbit/calc', { topics: ['simulation'], stars: 480, language: 'Rust' }),
            searchItem('games/arcade', { topics: ['gamedev'], stars: 490 })
          ]
        }
      });
    });

    const r1 = await send({ type: 'GET_REPO_INTEL', owner: 'acme', repo: 'rocket' });
    const order1 = r1.similar.map((s) => s.full_name);
    check('baseline ranking by relevance', order1[0] === 'space/burn', order1.join(','));

    // Like a Rust repo → its language/topics gain weight.
    const rustItem = r1.similar.find((s) => s.full_name === 'orbit/calc');
    await send({ type: 'PREF_FEEDBACK', action: 'like', repo: rustItem });
    const r2 = await send({ type: 'GET_REPO_INTEL', owner: 'acme', repo: 'rocket' });
    check('liked repo flagged', r2.similar.find((s) => s.full_name === 'orbit/calc').liked === true);

    // Repeated "More of #gamedev" should lift the gamedev repo (weights are
    // capped, so one click nudges and repetition escalates).
    await send({ type: 'PREF_FEEDBACK', action: 'more_topic', topic: 'gamedev' });
    await send({ type: 'PREF_FEEDBACK', action: 'more_topic', topic: 'gamedev' });
    await send({ type: 'PREF_FEEDBACK', action: 'more_topic', topic: 'gamedev' });
    const r3 = await send({ type: 'GET_REPO_INTEL', owner: 'acme', repo: 'rocket' });
    const gamedevRank = r3.similar.findIndex((s) => s.full_name === 'games/arcade');
    const before = order1.indexOf('games/arcade');
    check('"more of topic" lifts matching repos', gamedevRank < before,
      `${before} -> ${gamedevRank}: ${r3.similar.map((s) => s.full_name).join(',')}`);

    // Dislike hides instantly from cached pool (no new fetch).
    const fetchesBefore = fetchCount;
    await send({ type: 'PREF_FEEDBACK', action: 'dislike', repo: { full_name: 'space/burn', topics: ['simulation'] } });
    const r4 = await send({ type: 'GET_REPO_INTEL', owner: 'acme', repo: 'rocket' });
    check('disliked repo hidden from similar', !r4.similar.some((s) => s.full_name === 'space/burn'));
    check('hide applied with zero extra API calls', fetchCount === fetchesBefore);

    await send({ type: 'PREF_FEEDBACK', action: 'undo_hide', repo: { full_name: 'space/burn', topics: ['simulation'] } });
    const r5 = await send({ type: 'GET_REPO_INTEL', owner: 'acme', repo: 'rocket' });
    check('undo restores hidden repo', r5.similar.some((s) => s.full_name === 'space/burn'));

    // Notes.
    const n1 = await send({ type: 'SAVE_NOTE', full_name: 'acme/rocket', text: '  check the fuel model  ' });
    const r6 = await send({ type: 'GET_REPO_INTEL', owner: 'acme', repo: 'rocket' });
    check('note saved and returned in intel', n1.hasNote === true && r6.note === 'check the fuel model');
    const n2 = await send({ type: 'SAVE_NOTE', full_name: 'acme/rocket', text: '' });
    const r7 = await send({ type: 'GET_REPO_INTEL', owner: 'acme', repo: 'rocket' });
    check('empty note deletes', n2.hasNote === false && r7.note === '');

    // Reset wipes the profile.
    await send({ type: 'RESET_PREFS' });
    const p = await send({ type: 'GET_PREFS' });
    check('reset clears profile',
      Object.keys(p.prefs.topics).length === 0 && Object.keys(p.prefs.hiddenRepos).length === 0);
  }

  console.log('\n== offline: privacy-first data portability ==');
  {
    const { send, local } = buildContext(async () => fakeResponse({}));
    local.set('settings', {
      token: 'github_pat_secret', showSimilar: false, showStats: true,
      showClone: true, showOpenIn: false, showHovercards: true, personalize: true
    });
    local.set('bookmarks', [{
      full_name: 'acme/rocket', html_url: 'https://github.com/acme/rocket',
      description: 'A rocket engine simulator', language: 'TypeScript',
      stargazers_count: 1200, addedAt: 1700000000000
    }]);
    local.set('recent', []);
    local.set('notes', { 'acme/rocket': { text: 'Review later', updatedAt: 1700000000000 } });
    local.set('prefs', {
      topics: { simulation: 2 }, languages: {}, owners: {},
      likedRepos: {}, hiddenRepos: {}
    });
    local.set('meta:acme/rocket', { t: Date.now(), v: SAMPLE_REPO });

    const exported = await send({ type: 'EXPORT_DATA' });
    check('export includes portable user data',
      exported.ok && exported.exportData.app === 'RepoKin' &&
      exported.exportData.data.bookmarks[0].full_name === 'acme/rocket');
    check('export excludes token and API cache',
      exported.ok && !('token' in exported.exportData.data.settings) &&
      !JSON.stringify(exported.exportData).includes('github_pat_secret') &&
      !JSON.stringify(exported.exportData).includes('meta:acme/rocket'));

    const imported = await send({
      type: 'IMPORT_DATA',
      importData: {
        app: 'OctoLens', schemaVersion: 1, exportedAt: '2026-08-11T00:00:00.000Z',
        data: {
          bookmarks: [{
            full_name: 'space/burn', html_url: 'javascript:alert(1)',
            description: 'Orbital simulator', language: 'Rust',
            stargazers_count: Number.MAX_VALUE, addedAt: Number.MAX_VALUE
          }],
          recent: [],
          notes: { 'space/burn': { text: '  Useful model  ', updatedAt: 1700000000001 } },
          prefs: {
            topics: { orbital: 99 }, languages: {}, owners: {},
            likedRepos: {}, hiddenRepos: {}
          },
          settings: {
            showSimilar: true, showStats: false, showClone: true,
            showOpenIn: true, showHovercards: false, personalize: true,
            token: 'attacker-token'
          }
        }
      }
    });
    check('valid import is accepted and normalized',
      imported.ok && local.get('bookmarks')[0].html_url === 'https://github.com/space/burn' &&
      local.get('bookmarks')[0].stargazers_count === Number.MAX_SAFE_INTEGER &&
      local.get('bookmarks')[0].addedAt === Number.MAX_SAFE_INTEGER &&
      local.get('notes')['space/burn'].text === 'Useful model' &&
      local.get('prefs').topics.orbital === 5);
    check('import preserves the existing token',
      local.get('settings').token === 'github_pat_secret');

    const invalid = await send({
      type: 'IMPORT_DATA',
      importData: { app: 'RepoKin', schemaVersion: 99, data: {} }
    });
    check('unknown import schema is rejected without changing data',
      invalid.ok === false && invalid.error === 'invalid_import' &&
      local.get('bookmarks')[0].full_name === 'space/burn');
  }

console.log('\n== offline: contextual discovery ==');
  {
    const { ctx } = buildContext(async () => fakeResponse({}));
    const now = Date.UTC(2026, 7, 1);
    const prefs = await ctx.getPrefs();
    const rank = (meta, rows, mode, personal = false) => ctx.rankSimilar(meta, rows, prefs, personal, mode, now);
    const extension = {
      ...SAMPLE_REPO, description: 'Recommendations for GitHub',
      topics: ['recommendations', 'chrome-extension', 'browser-extension', 'github']
    };
    check('both retrieval paths respect an explicitly named extension host',
      ctx.buildQueries(extension).length === 2 && ctx.buildQueries(extension).every(q => q.includes('github')));
    const hostMatch = searchItem('dev/github-helper', { topics: ['browser-extension'] });
    const otherHost = searchItem('dev/youtube', { topics: ['chrome-extension', 'browser-extension', 'recommendations'] });
    check('host evidence beats generic extension tags', rank(extension, [hostMatch, otherHost])[0].full_name === hostMatch.full_name);
    check('a platform topic alone cannot force a host-specific search',
      !ctx.extensionContext({ ...extension, description: 'Browser recommendations' }));
    const peers = Array.from({ length: 7 }, (_, i) =>
      searchItem('big/project' + i, { topics: ['simulation'], stars: 999999 }));
    const tiny = { ...searchItem('small/rocket', { topics: SAMPLE_REPO.topics, stars: 1 }),
      description: 'Rocket engine simulator' };
    const ranked = rank(SAMPLE_REPO, [...peers, tiny]);
    check('a one-star match survives seven popular partial matches', ranked[0].full_name === tiny.full_name);
    check('stars contribute at most four points', ranked.every(r => r.match.points.stars <= 4));
    check('explanation adds up to the displayed score', ranked.every(r =>
      Math.abs(Object.values(r.match.points).reduce((a, b) => a + b, 0) - r.match.score) < 0.001));
    check('ties resolve consistently regardless of input order',
      rank(SAMPLE_REPO, peers).map(r => r.full_name).join() ===
      rank(SAMPLE_REPO, peers.slice().reverse()).map(r => r.full_name).join());
    const rare = searchItem('other/motor', { topics: ['physics'] });
    check('rare shared topics carry more evidence than ubiquitous ones',
      rank(SAMPLE_REPO, peers.concat(rare))[0].full_name === rare.full_name);
    const text = rank({ full_name: 'dev/alpha', description: 'C++ réseau distribué', topics: [] },
      [{ ...tiny, topics: [], description: 'C++ réseau distribué' }, peers[0]]);
    check('tagless matching supports Unicode and C++',
      text[0].match.terms.includes('réseau') && text[0].match.terms.includes('c++'));
    check('whole word topic matching avoids substrings', ctx.rankTopics({
      description: 'Django code', topics: ['go', 'code']
    })[0] === 'code');
    const old = { ...tiny, pushed_at: '2017-01-01' };
    const fresh = { ...tiny, full_name: 'other/rocket', language: 'Go', pushed_at: '2026-08-01' };
    check('active mode can promote a recent cross-language peer',
      rank(SAMPLE_REPO, [old, fresh])[0].full_name === old.full_name &&
      rank(SAMPLE_REPO, [old, fresh], 'active')[0].full_name === fresh.full_name);
    check('unknown and future dates get no activity bonus',
      rank(SAMPLE_REPO, [{ ...old, pushed_at: 'invalid' }, { ...fresh, pushed_at: '2099-01-01' }])
        .every(r => r.match.points.activity === 0));
    const family = [tiny, { ...tiny, full_name: 'small/rocket2' },
      { ...tiny, full_name: 'other/engine', description: 'Orbital dynamics', language: 'Rust' }];
    // The Rust peer shares the same topics but has a distinct description and owner.
    const simple = { ...SAMPLE_REPO, full_name: 'demo/base', description: '' };
    check('explore penalizes repetition and promotes a different owner',
      rank(simple, family, 'explore')[1].full_name === 'other/engine' &&
      rank(simple, family, 'best')[1].full_name !== 'other/engine');
    prefs.topics = { simulation: 5, rockets: 5, physics: 5 };
    check('personalization saturates and can be disabled',
      rank(simple, family, 'best', true)[0].match.points.preference <= 19 &&
      rank(simple, family, 'best', false).every(i => i.match.points.preference === 0));
    check('outbound queries never depend on learned interests',
      ctx.buildQueries(SAMPLE_REPO, { topics: { rockets: 5 } }).join() === ctx.buildQueries(SAMPLE_REPO).join());
  }
  {
    let calls = 0;
    const request = { type: 'GET_REPO_INTEL', owner: 'acme', repo: 'rocket' };
    const peer = searchItem('space/burn', { topics: ['physics'] });
    const { send, local } = buildContext(async url => {
      calls++;
      if (url.includes('/repos/')) return fakeResponse({ body: SAMPLE_REPO });
      return fakeResponse({ body: { items: [
        peer, { ...peer, full_name: 'SPACE/Burn' },
        ...['fork', 'archived', 'disabled', 'private'].map(flag =>
          ({ ...peer, full_name: 'bad/' + flag, [flag]: true }))
      ] } });
    });
    local.set('settings', { showSimilar: false, personalize: false });
    const off = await send(request);
    check('disabled recommendations skip search entirely', off.similar.length === 0 && calls === 1);
    await send({ type: 'PREF_FEEDBACK', action: 'click', repo: peer });
    check('disabled personalization skips implicit click learning', !local.has('prefs'));
    local.set('settings', { showSimilar: true });
    const on = await send(request);
    check('two searches merge, deduplicate and exclude ineligible repositories',
      calls === 3 && on.similar.length === 1 && on.similar[0].ranks.join() === '1,1');
    check('reciprocal rank fusion caps double first place at five points', on.similar[0].match.points.search === 5);
    const raw = local.get('pool4:acme/rocket').v.items[0];
    check('pool has no personalized scores, explanations or like flags', !raw.match && !('liked' in raw));
    const visited = local.get('recent')[0].visitedAt;
    await Promise.all(['like', 'like', 'more_language'].map(action =>
      send({ type: 'PREF_FEEDBACK', repo: peer, action, language: 'Rust' })));
    const profile = (await send({ type: 'GET_PREFS' })).prefs;
    check('concurrent feedback is serialized and repeated likes are idempotent',
      profile.topics.physics === 1 && profile.languages.Rust === 1.5);
    const again = await send({ ...request, cachedOnly: true, mode: 'explore' });
    check('local rerank does not fetch or rewrite history', again.similar[0].liked &&
      calls === 3 && local.get('recent')[0].visitedAt === visited);
    await send({ type: 'CLEAR_CACHE' });
    const missing = await send({ ...request, cachedOnly: true });
    check('expired local rerank never silently spends API budget', missing.error === 'cache_miss' && calls === 3);
  }
  {
    let searches = 0;
    const { send, local } = buildContext(async url => {
      if (url.includes('/repos/')) return fakeResponse({ body: SAMPLE_REPO });
      if (++searches === 1) return fakeResponse({ body: { items: [searchItem('space/burn')] } });
      return fakeResponse({ status: 429, rate: { limit: 10, remaining: 0, reset: Date.now() / 1000 + 120 } });
    });
    const req = { type: 'GET_REPO_INTEL', owner: 'acme', repo: 'rocket' };
    const partial = await send(req);
    check('rate limit on query two retains results and marks partial data',
      partial.ok && !partial.similarError && partial.partial === 'rate_limit' && partial.similar.length === 1);
    check('partial caches retry sooner than full results', local.get('pool4:acme/rocket').ttl === 300000);
    await send({ ...req, refresh: true });
    check('known exhausted budget suppresses further searches', searches === 2);
  }
  {
    let calls = 0;
    const { send, local } = buildContext(async () => {
      calls++;
      return fakeResponse({ body: { ...SAMPLE_REPO, private: true } });
    });
    const privateRepo = await send({ type: 'GET_REPO_INTEL', owner: 'acme', repo: 'rocket' });
    check('non-public metadata never seeds discovery or history', privateRepo.error === 'not_found' &&
      calls === 1 && !local.has('recent') && !local.has('meta2:acme/rocket'));
  }

  console.log('\n== offline: request coalescing ==');
  {
    let fetchCount = 0;
    const { send } = buildContext(async (url) => {
      fetchCount++;
      await new Promise((r) => setTimeout(r, 30));
      if (url.includes('/repos/')) return fakeResponse({ body: SAMPLE_REPO });
      return fakeResponse({ body: { total_count: 0, items: [] } });
    });
    const [m1, m2, m3] = await Promise.all([
      send({ type: 'GET_REPO_META', owner: 'acme', repo: 'rocket' }),
      send({ type: 'GET_REPO_META', owner: 'acme', repo: 'rocket' }),
      send({ type: 'GET_REPO_META', owner: 'acme', repo: 'rocket' })
    ]);
    check('3 concurrent meta requests → 1 fetch',
      fetchCount === 1 && m1.ok && m2.ok && m3.ok, `fetches=${fetchCount}`);
  }
}

// ---------------------------------------------------------------- live tests

async function liveTests() {
  console.log('\n== live: GitHub API round-trip ==');
  let fetchCount = 0;
  const counting = (...args) => { fetchCount++; return fetch(...args); };
  const { send } = buildContext(counting);

  const r = await send({ type: 'GET_REPO_INTEL', owner: 'pmndrs', repo: 'zustand' });
  check('live intel ok', r && r.ok === true, r && r.error);
  if (r && r.ok) {
    check('live meta correct', r.meta.full_name.toLowerCase() === 'pmndrs/zustand');
    check('live similar found', Array.isArray(r.similar) && r.similar.length >= 3,
      `got ${r.similar.length}`);
    check('live similar excludes self',
      !r.similar.some((s) => s.full_name.toLowerCase() === 'pmndrs/zustand'));
    console.log('      similar → ' + r.similar.map((s) => s.full_name).join(', '));
  }

  const before = fetchCount;
  const r2 = await send({ type: 'GET_REPO_INTEL', owner: 'pmndrs', repo: 'zustand' });
  check('live second call cached', r2.ok && fetchCount === before);

  const s = await send({ type: 'SEARCH_REPOS', q: 'zustand' });
  check('live search ok', s.ok && s.items.length > 0 && s.total > 0, s.error);
  check('live search finds zustand',
    s.items?.some((i) => i.full_name.toLowerCase() === 'pmndrs/zustand'),
    s.error || s.items?.map((i) => i.full_name).join(', '));

  const t = await send({ type: 'TEST_TOKEN', token: '' });
  check('live rate_limit endpoint ok', t.ok === true && t.core > 0, JSON.stringify(t));
}

// ---------------------------------------------------------------- run

async function researchTests() {
  console.log('\n== research + ranking ==');
  let calls=0,stars=100;
  const file=text=>({encoding:'base64',content:Buffer.from(text).toString('base64')});
  const date=days=>new Date(Date.now()-days*86400000).toISOString();
  const {ctx,send,local}=buildContext(async url=>{
    calls++;
    const p=new URL(url).pathname.replace('/repos/acme/rocket','');
    const routes={
      '':{...SAMPLE_REPO,stargazers_count:stars,pushed_at:date(1)},
      '/readme':file('# Quick start\nnpm install rocket\n## Usage\nLinux and Windows\n## Usage\n'),
      '/git/trees/main':{tree:['package.json','Dockerfile','src/app.js'].map(path=>({type:'blob',path}))},
      '/contents/package.json':file('{"dependencies":{"react":"19.0.0"}}'),
      '/commits':[1,6,16,59,65].map(n=>({author:{login:'a'},commit:{committer:{date:date(n)}}})),
      '/contributors':[{login:'a',contributions:60},{login:'b',contributions:40},{login:'bot',type:'Bot',contributions:100}],
      '/releases':[1,8,15].map(n=>({tag_name:'v'+n,body:'Breaking changes',published_at:date(n)})),
      '/issues':[{number:7,comments:1,user:{login:'a'},created_at:date(6),closed_at:date(3)},{pull_request:{}}],
      '/issues/7/comments':[{user:{login:'b'},created_at:date(5)}],
      '/branches':[{name:'main'}]
    };
    return fakeResponse({body:routes[p]||[],status:p in routes?200:404});
  });
  const R=vm.runInContext('Research',ctx);
  const id='acme/rocket';
  const run=()=>send({type:'ANALYZE',id});
  const [a,b]=await Promise.all([run(),run()]);
  check('one scan per concurrent project',a.ok && b.ok && calls===10,JSON.stringify([a.error,calls]));
  const r=a.report;
  await run();
  check('analysis reads the cache',calls===10);
  check('commit momentum compares equal windows',r.recent===3 && r.previous===1 && r.scores.momentum>50);
  check('issue samples exclude PRs',r.issues===1 && Math.round(r.resolution)===3 && Math.round(r.replies[0])===24);
  check('release cadence & breaking note',Math.round(r.cadence)===7 && r.releases[0].breaking);
  check('contributor concentration excludes bots',r.half===1 && r.concentration===60 && r.scores.community===48);
  check('file discovery detects direct packages and containers',r.deps[0]==='react' && r.docker.length===1 && r.platforms.length===2);
  check('README duplicate anchors & command extraction',r.docs.headings[2].id==='usage-1' && r.docs.commands.length===1);
  check('partial samples are unknown',R.inspect({},{commits:Array(100).fill({commit:{committer:{date:date(1)}}})}).health===null);
  check('inactive archives never earn positive health',R.inspect({archived:true},{}).health===0);
  const cmp=R.compare([{meta:{full_name:'a/a'},scores:{maintenance:50,docs:0,issues:10}},
    {meta:{full_name:'b/b'},scores:{maintenance:0,docs:90}}]);
  check('weighted comparison uses common evidence',cmp.keys.length===2 && cmp.rows[0].id==='a/a');
  check('sensitivity identifies a changed winner',cmp.changes.some(c=>c.winner==='b/b'));
  check('empty weights give no scores',R.compare([r],{}).rows[0].score===null);
  check('graph overlaps are explainable',R.graph([{people:['a'],deps:['react']},{deps:['react'],people:['a']}])[0].strength===5);
  check('CSV protects formula cells',R.csv([['=5','a"b']])==='"\'=5","a""b"');
  const edit=(action,extra={})=>send({type:'RESEARCH_EDIT',id,action,...extra});
  await Promise.all([edit('collection',{label:'Rockets'}),edit('session',{label:'Shortlist',ids:[id,'../bad']}),
    edit('annotation',{path:'/acme/rocket/blob/main/app.js#L3',text:'Note',quote:'Source'}),edit('watch')]);
  const saved=()=>local.get('researchData');
  check('concurrent research edits survive serialization',saved().sessions[0].ids.length===1 && saved().collections.Rockets[0]===id && saved().annotations.length===1);
  check('annotations scoped to repository',!(await edit('annotation',{path:'//other.example/acme/rocket',text:'no'})).ok);
  check('invalid slugs are rejected',!(await send({type:'ANALYZE',id:'acme/..'})).ok);
  await send({type:'CHECK_WATCH',id}); stars+=10;
  await send({type:'CHECK_WATCH',id});
  check('watch detects change after baseline',saved().alerts[0].text.includes('+10 stars'));
  const {exportData}=await send({type:'EXPORT_DATA'});
  check('v2 backup excludes evidence and private settings',exportData.schemaVersion===2 && !exportData.data.research.evidence && !exportData.data.settings.token);
  check('RepoKin accepts OctoLens v2 backups',(await send({type:'IMPORT_DATA',importData:{...exportData,app:'OctoLens'}})).ok);
  check('unexpected application names rejected',!(await send({type:'IMPORT_DATA',importData:{...exportData,app:'Other'}})).ok);
  const restored=await send({type:'IMPORT_DATA',importData:exportData});
  check('v2 restores research & resets watch baseline',restored.ok && !saved().watch[id].baseline && saved().annotations[0].text==='Note');
  const candidate={...SAMPLE_REPO,full_name:'a/peer',description:'rocket engine simulation for spacecraft self hosted via docker',pushed_at:date(1)};
  const state={evidence:{[id]:{people:['a'],deps:['react']},'a/peer':{people:['a'],deps:['react']}},
    history:{'a/peer':[{at:Date.now()-2*86400000,stars:100}]},arms:{}};
  const prefs=await ctx.getPrefs();
  const rank=mode=>ctx.rankSimilar(SAMPLE_REPO,[candidate,{...candidate,full_name:'b/peer'}],prefs,true,mode,Date.now(),state);
  check('all 11 modes return finite scores',Object.keys(R.modes).length===11 && Object.keys(R.modes).every(mode=>rank(mode).every(x=>Number.isFinite(x.match.score))));
  const points=rank('rising')[0].match.points;
  check('collaborative, semantic, package & growth signals',points.collaborative===10 && points.semantic>0 && points.dependencies>0 && points.growth>0);
  check('near duplicates downranked',rank('best')[1].match.points.duplicate<0);
  check('self-hosting intent and UCB exploration apply',rank('hosted')[0].match.points.hosted>0 && rank('explore')[0].match.points.exploration>0);
  await send({type:'EXPOSURE',items:[candidate]});
  await send({type:'PREF_FEEDBACK',action:'like',repo:candidate});
  check('feedback updates exploration arm',Object.values(saved().arms).some(x=>x.reward>0 && x.seen===1));
}

await offlineTests();
await researchTests();
if (LIVE) await liveTests();
else console.log('\n(skipping live tests — pass --live to include them)');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
