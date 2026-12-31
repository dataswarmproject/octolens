// RepoKin service worker: GitHub API access, caching, bookmarks, settings.
// All state lives in chrome.storage — the worker itself is ephemeral.

importScripts('../research/model.js');
importScripts('ranking.js');
importScripts('research.js');

const API = 'https://api.github.com';
const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12h
const MAX_CACHE_ENTRIES = 300;
const MAX_BOOKMARKS = 200;
const MAX_NOTES = 200;
const MAX_SEARCHES_PER_REQUEST = 2;
const MAX_IMPORT_BYTES = 4_000_000;
const DATA_SCHEMA_VERSION = 2;

const MAX_RECENT = 50;

const DEFAULT_SETTINGS = {
  token: '',
  showSimilar: true,
  showStats: true,
  showClone: true,
  showOpenIn: true,
  showHovercards: true,
  personalize: true
};

// How many merged search candidates to keep per repo. The pool is cached
// raw and re-ranked with the user's current preferences on every render,
// so feedback changes results instantly without extra API calls.
const CANDIDATE_POOL = 32;

const HOMEPAGE = 'https://github.com/dataswarmproject/octolens';

chrome.runtime.onInstalled.addListener(async (details) => {
  const { settings } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, ...settings } });
  if (details.reason === 'install') {
    await chrome.tabs.create({ url: `${HOMEPAGE}#readme` });
  }
});

// Keyboard shortcut (Alt+Shift+O by default): collapse/expand the strip.
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-strip') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_STRIP' });
  } catch { /* no content script in this tab */ }
});

// Coalesce concurrent identical GETs (e.g. strip + hovercard both asking for
// the same repo). In-memory only — request-scoped dedup, not persistence.
const inflight = new Map();

// ---------------------------------------------------------------- settings

async function getSettings() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...settings };
}

// ---------------------------------------------------------------- cache
// Each entry is stored under its own key ({ t: timestamp, v: value });
// 'cacheIndex' tracks keys so old entries can be evicted.

async function cacheGet(key) {
  const wrapped = (await chrome.storage.local.get(key))[key];
  if (!wrapped || typeof wrapped.t !== 'number') return null;
  if (Date.now() - wrapped.t > (wrapped.ttl ?? CACHE_TTL_MS)) {
    await chrome.storage.local.remove(key);
    return null;
  }
  return wrapped.v;
}

// Serialize index mutations across tabs. Evict before writing to leave room
// for the user's library and avoid turning successful searches into errors.
let cacheQueue = Promise.resolve();
function cacheSet(key, value, ttl = CACHE_TTL_MS) {
  cacheQueue = cacheQueue.then(async () => {
    const t = Date.now();
    const entry = { t, ttl, v: value };
    const bytes = new TextEncoder().encode(JSON.stringify(entry)).length + key.length;
    const { cacheIndex = [] } = await chrome.storage.local.get('cacheIndex');
    const index = cacheIndex.filter(e => e.k !== key);
    let total = index.reduce((sum, e) => sum + (e.bytes || 16384), bytes);
    const evicted = [];
    while (index.length && (index.length >= MAX_CACHE_ENTRIES || total > 3 * 1024 * 1024)) {
      const old = index.shift();
      total -= old.bytes || 16384;
      evicted.push(old.k);
    }
    if (evicted.length) await chrome.storage.local.remove(evicted);
    index.push({ k: key, t, bytes });
    await chrome.storage.local.set({ [key]: entry, cacheIndex: index });
  }).catch(() => { /* storage full: serve this request uncached */ });
  return cacheQueue;
}

function clearCache() {
  const task = cacheQueue.then(async () => {
    const { cacheIndex = [] } = await chrome.storage.local.get('cacheIndex');
    await chrome.storage.local.remove([...cacheIndex.map(e => e.k), 'cacheIndex']);
  });
  cacheQueue = task.catch(() => {});
  return task;
}

// ---------------------------------------------------------------- data portability
// Backups deliberately exclude credentials, API responses and UI-only state.
// Imported data is untrusted: every field is rebuilt from an allowlist before
// it reaches storage, and repository URLs are derived from validated slugs.

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function safeString(value, maxLength) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function safeNonNegativeInteger(value) {
  return Number.isFinite(value) && value >= 0
    ? Math.min(Number.MAX_SAFE_INTEGER, Math.floor(value))
    : 0;
}

function safeTimestamp(value) {
  return safeNonNegativeInteger(value);
}

function isRepoName(value) {
  return typeof value === 'string' && !/\/\.{1,2}$/.test(value) &&
    /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/.test(value);
}

function sanitizeRepoList(value, limit, timestampField) {
  if (!Array.isArray(value)) throw { code: 'invalid_import' };
  const repos = [];
  const seen = new Set();
  for (const item of value) {
    if (!isRecord(item)) continue;
    const fullName = safeString(item.full_name, 140);
    const id = fullName.toLowerCase();
    if (!isRepoName(fullName) || seen.has(id)) continue;
    seen.add(id);
    repos.push({
      full_name: fullName,
      html_url: `https://github.com/${fullName}`,
      description: safeString(item.description, 500),
      topics: Array.isArray(item.topics) ? item.topics.map(t=>safeString(t,60)).filter(Boolean).slice(0,20) : [],
      language: safeString(item.language, 100),
      stargazers_count: safeNonNegativeInteger(item.stargazers_count),
      [timestampField]: safeTimestamp(item[timestampField])
    });
    if (repos.length >= limit) break;
  }
  return repos;
}

function sanitizeNotes(value) {
  if (!isRecord(value)) throw { code: 'invalid_import' };
  const notes = {};
  for (const [fullName, note] of Object.entries(value)) {
    if (Object.keys(notes).length >= MAX_NOTES) break;
    if (!isRepoName(fullName) || !isRecord(note)) continue;
    const text = safeString(note.text, 2000);
    if (!text) continue;
    notes[fullName.toLowerCase()] = {
      text,
      updatedAt: safeTimestamp(note.updatedAt)
    };
  }
  return notes;
}

function isSafePreferenceKey(key) {
  return typeof key === 'string' && key.length > 0 && key.length <= 100 &&
    !/[\u0000-\u001f\u007f]/.test(key) &&
    !['__proto__', 'constructor', 'prototype'].includes(key);
}

function sanitizeWeights(value) {
  if (!isRecord(value)) throw { code: 'invalid_import' };
  const weights = {};
  for (const [key, weight] of Object.entries(value)) {
    if (Object.keys(weights).length >= 200) break;
    if (!isSafePreferenceKey(key) || !Number.isFinite(weight)) continue;
    const clamped = Math.max(-MAX_WEIGHT, Math.min(MAX_WEIGHT, weight));
    if (clamped !== 0) weights[key] = Math.round(clamped * 100) / 100;
  }
  return weights;
}

function sanitizeRepoSignals(value) {
  if (!isRecord(value)) throw { code: 'invalid_import' };
  const signals = {};
  for (const [fullName, timestamp] of Object.entries(value)) {
    if (Object.keys(signals).length >= MAX_BOOKMARKS) break;
    if (isRepoName(fullName)) signals[fullName.toLowerCase()] = safeTimestamp(timestamp);
  }
  return signals;
}

function sanitizePrefs(value) {
  if (!isRecord(value)) throw { code: 'invalid_import' };
  return {
    topics: sanitizeWeights(value.topics),
    languages: sanitizeWeights(value.languages),
    owners: sanitizeWeights(value.owners),
    likedRepos: sanitizeRepoSignals(value.likedRepos),
    hiddenRepos: sanitizeRepoSignals(value.hiddenRepos)
  };
}

function portableSettings(value) {
  if (!isRecord(value)) throw { code: 'invalid_import' };
  const settings = {};
  for (const key of [
    'showSimilar', 'showStats', 'showClone',
    'showOpenIn', 'showHovercards', 'personalize'
  ]) {
    settings[key] = typeof value[key] === 'boolean' ? value[key] : DEFAULT_SETTINGS[key];
  }
  return settings;
}

function portableWeights(value) {
  const out={...Research.defaults};
  for(const key of Object.keys(out)) if(Number.isFinite(value?.[key])) out[key]=Math.max(0,Math.min(50,value[key]));
  return out;
}
async function exportData() {
  const stored = await chrome.storage.local.get([
    'bookmarks', 'recent', 'notes', 'prefs', 'settings', 'researchData', 'comparisonWeights'
  ]);
  return {
    ok: true,
    exportData: {
      app: 'RepoKin',
      schemaVersion: DATA_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      data: {
        bookmarks: stored.bookmarks || [],
        recent: stored.recent || [],
        notes: stored.notes || {},
        prefs: stored.prefs || {
          topics: {}, languages: {}, owners: {}, likedRepos: {}, hiddenRepos: {}
        },
        research: portableResearch(stored.researchData),
        comparisonWeights: portableWeights(stored.comparisonWeights),
        settings: portableSettings(stored.settings || {})
      }
    }
  };
}

async function importData(importDocument) {
  let serialized;
  try {
    serialized = JSON.stringify(importDocument);
  } catch {
    throw { code: 'invalid_import' };
  }
  if (!serialized || serialized.length > MAX_IMPORT_BYTES ||
      !isRecord(importDocument) || !['RepoKin', 'OctoLens'].includes(importDocument.app) ||
      ![1, DATA_SCHEMA_VERSION].includes(importDocument.schemaVersion) ||
      !isRecord(importDocument.data)) {
    throw { code: 'invalid_import' };
  }

  const data = importDocument.data;
  const sanitized = {
    bookmarks: sanitizeRepoList(data.bookmarks, MAX_BOOKMARKS, 'addedAt'),
    recent: sanitizeRepoList(data.recent, MAX_RECENT, 'visitedAt'),
    notes: sanitizeNotes(data.notes),
    prefs: sanitizePrefs(data.prefs),
    settings: portableSettings(data.settings)
  };
  if (importDocument.schemaVersion===2) {
    sanitized.researchData=portableResearch(data.research);
    sanitized.comparisonWeights=portableWeights(data.comparisonWeights);
  }
  const currentSettings = await getSettings();
  sanitized.settings.token = currentSettings.token;
  await chrome.storage.local.set(sanitized);
  return {
    ok: true,
    counts: {
      bookmarks: sanitized.bookmarks.length,
      recent: sanitized.recent.length,
      notes: Object.keys(sanitized.notes).length
    }
  };
}

// ---------------------------------------------------------------- GitHub API

function ghFetch(path, token) {
  const key = JSON.stringify([token, path]);
  if (inflight.has(key)) return inflight.get(key);
  const p = ghFetchRaw(path, token).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function ghFetchRaw(path, token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let res;
  try {
    res = await fetch(API + path, { headers, signal: AbortSignal.timeout(10000) });
  } catch (e) {
    if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw { code: 'timeout' };
    throw { code: 'network' };
  }

  // Record rate-limit state so the popup can display it.
  const rate = {
    limit: Number(res.headers.get('x-ratelimit-limit') ?? -1),
    remaining: Number(res.headers.get('x-ratelimit-remaining') ?? -1),
    resetAt: Number(res.headers.get('x-ratelimit-reset') ?? 0) * 1000
  };
  if (rate.limit > 0) {
    const bucket = path.startsWith('/search') ? 'search' : 'core';
    const { rateInfo = {} } = await chrome.storage.session.get('rateInfo');
    rateInfo[bucket] = { ...rate, authenticated: !!token };
    await chrome.storage.session.set({ rateInfo });
  }

  if ((res.status === 403 || res.status === 429) && rate.remaining === 0) {
    throw { code: 'rate_limit', resetAt: rate.resetAt };
  }
  if (res.status === 401) throw { code: 'bad_token' };
  if (res.status === 404) throw { code: 'not_found' };
  if (!res.ok) throw { code: `http_${res.status}` };
  return res.json();
}

function slimRepo(r) {
  if (r.private || r.visibility === 'internal') throw { code: 'not_found' };
  return {
    full_name: r.full_name,
    html_url: r.html_url,
    description: r.description || '',
    language: r.language || '',
    topics: r.topics || [],
    stargazers_count: r.stargazers_count || 0,
    forks_count: r.forks_count || 0,
    open_issues_count: r.open_issues_count || 0,
    created_at: r.created_at,
    pushed_at: r.pushed_at,
    size: r.size || 0,
    license:
      r.license && r.license.spdx_id && r.license.spdx_id !== 'NOASSERTION'
        ? r.license.spdx_id
        : (r.license ? r.license.name : null),
    default_branch: r.default_branch || 'main',
    clone_url: r.clone_url,
    ssh_url: r.ssh_url,
    owner_avatar: r.owner ? r.owner.avatar_url : '',
    archived: !!r.archived
  };
}

function slimSearchItem(r) {
  return {
    full_name: r.full_name,
    html_url: r.html_url,
    description: r.description || '',
    language: r.language || '',
    topics: r.topics || [],
    stargazers_count: r.stargazers_count || 0,
    owner_avatar: r.owner ? r.owner.avatar_url : '',
    pushed_at: r.pushed_at,
    created_at: r.created_at,
    size: r.size ?? null,
    forks_count: r.forks_count || 0,
    license: r.license?.spdx_id === 'NOASSERTION' ? null : r.license?.spdx_id || null
  };
}

// ---------------------------------------------------------------- similar repos

// Keep search positions, never the user's preferences, in the cached pool.
async function findSimilarCandidates(meta, token) {
  const self = meta.full_name.toLowerCase();
  const found = new Map();
  const queries = buildQueries(meta);
  const keywordsOnly = !topicSet(meta).size;
  if (queries.length && meta.language && keywordsOnly) {
    queries.push(queries[0].replace(' language:"' + meta.language + '"', ''));
  }
  let partial = null;
  let resetAt = null;
  for (const q of queries.slice(0, MAX_SEARCHES_PER_REQUEST)) {
    if (keywordsOnly && found.size >= 6) break;
    const { rateInfo = {} } = await chrome.storage.session.get('rateInfo');
    const budget = rateInfo.search;
    if (budget?.remaining === 0 && budget.authenticated === !!token && budget.resetAt > Date.now()) {
      partial = 'rate_limit';
      resetAt = budget.resetAt;
      break;
    }
    try {
      const data = await ghFetch(
        '/search/repositories?q=' + encodeURIComponent(q) + '&per_page=' + CANDIDATE_POOL / 2, token
      );
      if (data.incomplete_results) partial = 'incomplete';
      const seen = new Set();
      for (const [i, item] of (data.items || []).slice(0, CANDIDATE_POOL / 2).entries()) {
        if (!isRepoName(item.full_name) || item.private || item.visibility === 'internal' ||
            item.archived || item.disabled || item.fork) continue;
        const key = item.full_name.toLowerCase();
        if (key === self || seen.has(key)) continue;
        if (!found.has(key)) found.set(key, { ...slimSearchItem(item), ranks: [] });
        found.get(key).ranks.push(i + 1);
        seen.add(key);
      }
    } catch (e) {
      partial = e?.code || 'unknown';
      resetAt = e?.resetAt || null;
      if (['rate_limit', 'bad_token', 'http_403', 'http_429'].includes(partial)) break;
    }
  }
  return { items: [...found.values()], partial, resetAt };
}

// ---------------------------------------------------------------- preference profile
// All personalization is local. Weights are capped so no single signal can
// dominate forever, and generic topics never enter the profile.

const MAX_WEIGHT = 5;

async function getPrefs() {
  const { prefs = {} } = await chrome.storage.local.get('prefs');
  return {
    topics: {}, languages: {}, owners: {},
    likedRepos: {}, hiddenRepos: {},
    ...prefs
  };
}

function bump(map, key, delta) {
  if (!isSafePreferenceKey(key)) return;
  const next = (Object.hasOwn(map, key) ? map[key] : 0) + delta;
  const clamped = Math.max(-MAX_WEIGHT, Math.min(MAX_WEIGHT, next));
  if (Math.abs(clamped) < 0.05) delete map[key];
  else map[key] = Math.round(clamped * 100) / 100;
}

function ownerOf(fullName) {
  return String(fullName || '').split('/')[0].toLowerCase();
}

function repoTopicsFor(repo) {
  return [...topicSet(repo)].slice(0, 6);
}

function personalScore(prefs, item) {
  const weight = (map, k) => Object.hasOwn(map, k) ? map[k] : 0;
  let s = 0;
  for (const t of repoTopicsFor(item)) s += weight(prefs.topics, t);
  if (item.language) s += weight(prefs.languages, item.language) * 0.6;
  s += weight(prefs.owners, ownerOf(item.full_name)) * 0.7;
  if (prefs.likedRepos[String(item.full_name).toLowerCase()]) s += 0.5;
  return s;
}

let feedbackQueue = Promise.resolve();
function prefFeedback(msg) {
  const task = feedbackQueue.then(() => applyFeedback(msg));
  feedbackQueue = task.catch(() => {});
  return task;
}

async function applyFeedback(msg) {
  if (['click', 'bookmark'].includes(msg.action) && !(await getSettings()).personalize) {
    return { ok: true };
  }
  const prefs = await getPrefs();
  const repo = msg.repo || {};
  const key = String(repo.full_name || msg.full_name || '').toLowerCase();
  const topics = repoTopicsFor(repo);

  switch (msg.action) {
    case 'like':
      if (!key || prefs.likedRepos[key]) break;
      prefs.likedRepos[key] = Date.now();
      delete prefs.hiddenRepos[key];
      topics.forEach((t) => bump(prefs.topics, t, 1));
      bump(prefs.languages, repo.language, 0.5);
      bump(prefs.owners, ownerOf(key), 0.75);
      break;
    case 'unlike':
      if (!prefs.likedRepos[key]) break;
      delete prefs.likedRepos[key];
      topics.forEach((t) => bump(prefs.topics, t, -1));
      bump(prefs.languages, repo.language, -0.5);
      bump(prefs.owners, ownerOf(key), -0.75);
      break;
    case 'dislike':
      if (!key || prefs.hiddenRepos[key]) break;
      prefs.hiddenRepos[key] = Date.now();
      delete prefs.likedRepos[key];
      topics.forEach((t) => bump(prefs.topics, t, -0.5));
      break;
    case 'undo_hide':
      if (!prefs.hiddenRepos[key]) break;
      delete prefs.hiddenRepos[key];
      topics.forEach((t) => bump(prefs.topics, t, 0.5));
      break;
    case 'more_like_repo':
      topics.forEach((t) => bump(prefs.topics, t, 1.5));
      bump(prefs.languages, repo.language, 1);
      bump(prefs.owners, ownerOf(key), 1);
      break;
    case 'more_topic':
      if (!isGenericTopic(String(msg.topic))) bump(prefs.topics, String(msg.topic || '').toLowerCase(), 2);
      break;
    case 'more_language':
      bump(prefs.languages, msg.language, 1.5);
      break;
    case 'more_owner':
      bump(prefs.owners, String(msg.owner || '').toLowerCase(), 1.5);
      break;
    case 'click':
      topics.forEach((t) => bump(prefs.topics, t, 0.2));
      bump(prefs.languages, repo.language, 0.1);
      break;
    case 'bookmark':
      topics.forEach((t) => bump(prefs.topics, t, 1));
      bump(prefs.owners, ownerOf(key), 0.5);
      break;
    default:
      return { ok: false, error: 'bad_action' };
  }

  await chrome.storage.local.set({ prefs });
  const rewards={like:1,unlike:-1,dislike:-1,undo_hide:1,click:0.35,bookmark:1};
  if (key && rewards[msg.action] && (await getSettings()).personalize) await observeArms([repo],rewards[msg.action]);
  return { ok: true };
}

// ---------------------------------------------------------------- private notes

async function saveNote({ full_name, text }) {
  if (!full_name) return { ok: false, error: 'bad_request' };
  const { notes = {} } = await chrome.storage.local.get('notes');
  const key = full_name.toLowerCase();
  const trimmed = (text || '').trim();
  if (!trimmed) delete notes[key];
  else notes[key] = { text: trimmed.slice(0, 2000), updatedAt: Date.now() };
  await chrome.storage.local.set({ notes });
  return { ok: true, hasNote: !!notes[key] };
}

// ---------------------------------------------------------------- bookmarks

async function toggleBookmark(repo) {
  if (!repo || !repo.full_name) return { ok: false, error: 'bad_request' };
  const { bookmarks = [] } = await chrome.storage.local.get('bookmarks');
  const id = repo.full_name.toLowerCase();
  const existing = bookmarks.findIndex((b) => b.full_name.toLowerCase() === id);
  let bookmarked;
  if (existing >= 0) {
    bookmarks.splice(existing, 1);
    bookmarked = false;
  } else {
    bookmarks.unshift({
      full_name: repo.full_name,
      html_url: repo.html_url || `https://github.com/${repo.full_name}`,
      description: repo.description || '',
      language: repo.language || '',
      topics: repo.topics || [],
      stargazers_count: repo.stargazers_count || 0,
      addedAt: Date.now()
    });
    if (bookmarks.length > MAX_BOOKMARKS) bookmarks.pop();
    bookmarked = true;
    // Bookmarking is a strong interest signal.
    await prefFeedback({ action: 'bookmark', repo });
  }
  await chrome.storage.local.set({ bookmarks });
  return { ok: true, bookmarked };
}

// ---------------------------------------------------------------- recent history

async function addVisit(meta) {
  const { recent = [] } = await chrome.storage.local.get('recent');
  const id = meta.full_name.toLowerCase();
  const filtered = recent.filter((r) => r.full_name.toLowerCase() !== id);
  filtered.unshift({
    full_name: meta.full_name,
    html_url: meta.html_url,
    description: meta.description || '',
    language: meta.language || '',
    topics: meta.topics || [],
    stargazers_count: meta.stargazers_count || 0,
    visitedAt: Date.now()
  });
  await chrome.storage.local.set({ recent: filtered.slice(0, MAX_RECENT) });
}

// ---------------------------------------------------------------- handlers

// Lightweight meta lookup used by hovercards. Never spends the last few
// unauthenticated requests — hover previews are a nice-to-have.
async function getRepoMeta({ owner, repo }) {
  const id = `${owner}/${repo}`.toLowerCase();
  const key = `meta2:${id}`;
  let meta = await cacheGet(key);
  if (!meta) {
    const settings = await getSettings();
    if (!settings.token) {
      const { rateInfo = {} } = await chrome.storage.session.get('rateInfo');
      const core = rateInfo.core;
      if (core && core.remaining >= 0 && core.remaining < 10 && Date.now() < core.resetAt) {
        return { ok: false, error: 'rate_low' };
      }
    }
    meta = slimRepo(
      await ghFetch(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        settings.token
      )
    );
    await cacheSet(key, meta);
  }
  return { ok: true, meta };
}

async function searchRepos(q) {
  const query = (q || '').trim();
  if (!query) return { ok: true, items: [], total: 0 };
  const settings = await getSettings();
  const data = await ghFetch(
    `/search/repositories?q=${encodeURIComponent(query)}&per_page=8`,
    settings.token
  );
  return {
    ok: true,
    items: (data.items || []).filter(r => !r.private && r.visibility !== 'internal').map(slimSearchItem),
    total: data.total_count || 0
  };
}

async function getRepoIntel({ owner, repo, refresh, mode, cachedOnly }) {
  const settings = await getSettings();
  const id = `${owner}/${repo}`.toLowerCase();
  const metaKey = `meta2:${id}`;
  const simKey = `pool4:${id}`;

  let meta = refresh ? null : await cacheGet(metaKey);
  if (!meta && cachedOnly) return { ok: false, error: 'cache_miss' };
  if (!meta) {
    meta = slimRepo(
      await ghFetch(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        settings.token
      )
    );
    await cacheSet(metaKey, meta);
  }

  let pool = null;
  if (settings.showSimilar) {
    pool = refresh ? null : await cacheGet(simKey);
    if (!pool && cachedOnly) return { ok: false, error: 'cache_miss' };
    if (!pool) {
      pool = await findSimilarCandidates(meta, settings.token);
      if (!pool.partial || pool.items.length) {
        await cacheSet(simKey, pool, pool.partial ? 5 * 60 * 1000 : CACHE_TTL_MS);
      }
    }
  }
  const {researchData={}}=await chrome.storage.local.get('researchData');
  const context={evidence:researchData.evidence,history:researchData.history,
    arms:settings.personalize ? researchData.arms || {} : null};
  const similar = pool ? rankSimilar(meta, pool.items, await getPrefs(), settings.personalize, mode, Date.now(), context) : [];
  for (const item of similar) {
    const history=context.history?.[item.full_name.toLowerCase()];
    if (history?.length>1) item.starHistory=history.slice(-12).map(h=>h.stars);
  }
  const similarError = pool?.items.length ? null : pool?.partial || null;
  const partial = pool?.items.length ? pool.partial : null;
  const resetAt = pool?.resetAt || null;
  if (cachedOnly) return { ok: true, similar, similarError, partial, resetAt };

  const { bookmarks = [] } = await chrome.storage.local.get('bookmarks');
  const bookmarked = bookmarks.some(
    (b) => b.full_name.toLowerCase() === id
  );

  const { notes = {} } = await chrome.storage.local.get('notes');

  await addVisit(meta);
  if (settings.personalize && (!researchData.history?.[id] || refresh ||
      Date.now()-researchData.history[id].at(-1).at>CACHE_TTL_MS)) await updateResearch(data=>snapshot(data,meta));

  const { rateInfo = {} } = await chrome.storage.session.get('rateInfo');

  return {
    ok: true,
    meta,
    similar,
    similarError,
    partial,
    resetAt,
    bookmarked,
    note: notes[id] ? notes[id].text : '',
    hasToken: !!settings.token,
    rate: rateInfo,
    settings: {
      showSimilar: settings.showSimilar,
      showStats: settings.showStats,
      showClone: settings.showClone,
      showOpenIn: settings.showOpenIn
    }
  };
}

async function testToken(token) {
  const data = await ghFetch('/rate_limit', token);
  return {
    ok: true,
    core: data.resources.core.limit,
    search: data.resources.search.limit
  };
}

async function handleMessage(msg,sender) {
  switch (msg && msg.type) {
    case 'OPEN_RESEARCH':
      await openResearch(msg,sender);
      return {ok:true};
    case 'ANALYZE':
      return {ok:true,report:await analyzeRepo(msg)};
    case 'RESEARCH_EDIT':
      await editResearch(msg);
      return {ok:true};
    case 'CHECK_WATCH':
      await checkWatch(msg.id);
      return {ok:true};
    case 'EXPOSURE':
      if ((await getSettings()).personalize) await observeArms(msg.items);
      return {ok:true};
    case 'GET_REPO_INTEL':
      return getRepoIntel(msg);
    case 'GET_REPO_META':
      return getRepoMeta(msg);
    case 'SEARCH_REPOS':
      return searchRepos(msg.q);
    case 'TOGGLE_BOOKMARK':
      return toggleBookmark(msg.repo);
    case 'PREF_FEEDBACK':
      return prefFeedback(msg);
    case 'SAVE_NOTE':
      return saveNote(msg);
    case 'GET_PREFS': {
      const prefs = await getPrefs();
      return { ok: true, prefs };
    }
    case 'RESET_PREFS':
      await updateResearch(data=>{delete data.arms;});
      await chrome.storage.local.set({
        prefs: { topics: {}, languages: {}, owners: {}, likedRepos: {}, hiddenRepos: {} }
      });
      return { ok: true };
    case 'UNHIDE_ALL': {
      const prefs = await getPrefs();
      prefs.hiddenRepos = {};
      await chrome.storage.local.set({ prefs });
      return { ok: true };
    }
    case 'TEST_TOKEN':
      return testToken(msg.token);
    case 'CLEAR_CACHE':
      await clearCache();
      return { ok: true };
    case 'EXPORT_DATA':
      return exportData();
    case 'IMPORT_DATA':
      return importData(msg.importData);
    case 'GET_RATE': {
      const { rateInfo = {} } = await chrome.storage.session.get('rateInfo');
      return { ok: true, rate: rateInfo };
    }
    default:
      return { ok: false, error: 'unknown_message' };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      sendResponse(await handleMessage(msg,sender));
    } catch (e) {
      sendResponse({
        ok: false,
        error: (e && e.code) || 'unknown',
        resetAt: (e && e.resetAt) || null
      });
    }
  })();
  return true; // keep the channel open for the async response
});
