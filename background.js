const EXT = {
  python3: 'py', python: 'py', pythondata: 'py', cpp: 'cpp', java: 'java', c: 'c', csharp: 'cs',
  javascript: 'js', typescript: 'ts', php: 'php', swift: 'swift', kotlin: 'kt', dart: 'dart',
  golang: 'go', ruby: 'rb', scala: 'scala', rust: 'rs', racket: 'rkt', erlang: 'erl', elixir: 'ex',
  mysql: 'sql', mssql: 'sql', oraclesql: 'sql', postgresql: 'sql', bash: 'sh',
};
const DEF = { token: '', login: '', repo: '', branch: '', folder: '', enabled: true };

let cfg = null;
const getCfg = async () => (cfg ||= await chrome.storage.local.get(DEF));
chrome.storage.onChanged.addListener((ch) => { if (Object.keys(ch).some((k) => k in DEF)) cfg = null; });

// ---------- path + GitHub ----------
const pascal = (t) =>
  t.replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1)).join('') || 'Untitled';

function pathFor(c, slug, lang, meta) {
  const title = meta?.title || slug.replace(/-/g, ' ');
  const diff = (meta?.difficulty || 'unknown').toLowerCase();
  const ext = EXT[lang] || lang || 'txt';
  return [c.folder.replace(/^\/+|\/+$/g, ''), diff, `${pascal(title)}.${ext}`].filter(Boolean).join('/');
}

const gh = (c, path, opt = {}) =>
  fetch('https://api.github.com' + path, {
    ...opt,
    headers: {
      Authorization: 'Bearer ' + c.token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(opt.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });

const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const b64 = (s) => {
  const b = new TextEncoder().encode(s);
  let t = '';
  for (let i = 0; i < b.length; i += 0x8000) t += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(t);
};

const lookups = new Map(); // key -> Promise<existing file JSON | null>
const keyOf = (c, path) => `${c.repo}@${c.branch}:${path}`;
function lookup(c, path) {
  const k = keyOf(c, path);
  if (!lookups.has(k)) {
    const ref = c.branch ? `?ref=${encodeURIComponent(c.branch)}` : '';
    lookups.set(k, gh(c, `/repos/${c.repo}/contents/${enc(path)}${ref}`)
      .then((r) => (r.status === 200 ? r.json() : null)).catch(() => null));
  }
  return lookups.get(k);
}

async function explain(r) {
  if (r.status === 401) return 'GitHub rejected the token. Reconnect in the extension popup.';
  let m = ''; try { m = (await r.json()).message || ''; } catch {}
  if (r.status === 403 || r.status === 404)
    return `GitHub can't write to this repo (${r.status}). The token needs Contents: Read and write on it. ${m}`.trim();
  return `GitHub error ${r.status}. ${m}`.trim();
}

async function push(c, path, code, msgFn) {
  const content = b64(code.endsWith('\n') ? code : code + '\n');
  for (let attempt = 0; attempt < 2; attempt++) {
    const ex = await lookup(c, path);
    if (ex?.content && ex.content.replace(/\s/g, '') === content) return { status: 'unchanged', url: ex.html_url };
    const body = { message: msgFn(!!ex), content, ...(c.branch ? { branch: c.branch } : {}), ...(ex ? { sha: ex.sha } : {}) };
    const r = await gh(c, `/repos/${c.repo}/contents/${enc(path)}`, { method: 'PUT', body: JSON.stringify(body) });
    lookups.delete(keyOf(c, path));
    if (r.ok) return { status: ex ? 'updated' : 'created', url: (await r.json()).content?.html_url };
    if ((r.status === 409 || r.status === 422) && attempt === 0) continue; // stale sha: refetch once
    throw new Error(await explain(r));
  }
}

// ---------- toolbar icon feedback ----------
function draw(g, s, state) {
  g.clearRect(0, 0, s, s);
  g.fillStyle = '#12151c'; g.beginPath(); g.roundRect(0, 0, s, s, s * 0.22); g.fill();
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.strokeStyle = '#ffa116'; g.lineWidth = s * 0.09;
  g.beginPath(); g.moveTo(s * .30, s * .30); g.lineTo(s * .52, s * .50); g.lineTo(s * .30, s * .70); g.stroke();
  g.strokeStyle = '#e8eaf0'; g.lineWidth = s * 0.08;
  g.beginPath(); g.moveTo(s * .56, s * .72); g.lineTo(s * .74, s * .72); g.stroke();
  if (!state) return;
  const cx = s * .68, cy = s * .68;
  g.fillStyle = '#12151c'; g.beginPath(); g.arc(cx, cy, s * .36, 0, 7); g.fill();
  g.fillStyle = { work: '#3b82f6', ok: '#1fa971', err: '#e5484d', warn: '#f59e0b' }[state];
  g.beginPath(); g.arc(cx, cy, s * .31, 0, 7); g.fill();
  g.strokeStyle = g.fillStyle = '#fff'; g.lineWidth = s * 0.07;
  g.beginPath();
  if (state === 'ok') { g.moveTo(cx - .15 * s, cy); g.lineTo(cx - .04 * s, cy + .11 * s); g.lineTo(cx + .16 * s, cy - .10 * s); }
  else if (state === 'work') {
    g.moveTo(cx, cy + .15 * s); g.lineTo(cx, cy - .14 * s);
    g.moveTo(cx - .12 * s, cy - .02 * s); g.lineTo(cx, cy - .14 * s); g.lineTo(cx + .12 * s, cy - .02 * s);
  } else { g.moveTo(cx, cy - .15 * s); g.lineTo(cx, cy + .03 * s); }
  g.stroke();
  if (state === 'err' || state === 'warn') { g.beginPath(); g.arc(cx, cy + .14 * s, .04 * s, 0, 7); g.fill(); }
}
const iconCache = {};
function icons(state) {
  return (iconCache[state || 'base'] ||= Object.fromEntries([16, 32].map((s) => {
    const c = new OffscreenCanvas(s, s), g = c.getContext('2d');
    draw(g, s, state);
    return [s, g.getImageData(0, 0, s, s)];
  })));
}

const BADGE = { work: ['…', '#3b82f6'], ok: ['✓', '#1fa971'], err: ['!', '#e5484d'], warn: ['!', '#f59e0b'] };
const timers = new Map();
function flash(tabId, state, title, ms = 0) {
  if (tabId == null) return;
  clearTimeout(timers.get(tabId));
  chrome.action.setIcon({ tabId, imageData: icons(state) });
  chrome.action.setBadgeText({ tabId, text: BADGE[state][0] });
  chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE[state][1] });
  chrome.action.setTitle({ tabId, title });
  if (ms) timers.set(tabId, setTimeout(() => {
    chrome.action.setIcon({ tabId, imageData: icons(null) });
    chrome.action.setBadgeText({ tabId, text: '' });
    chrome.action.setTitle({ tabId, title: 'LeetCode to GitHub Sync' });
  }, ms));
}

// ---------- diagnostics ----------
let dbgChain = Promise.resolve();
const dbg = (stage, detail = '') => (dbgChain = dbgChain.then(async () => {
  const { debug = [] } = await chrome.storage.local.get({ debug: [] });
  debug.unshift({ t: Date.now(), stage, detail: String(detail).slice(0, 200) });
  await chrome.storage.local.set({ debug: debug.slice(0, 40) });
}).catch(() => {}));

// ---------- messages ----------
async function record(entry) {
  const { history = [] } = await chrome.storage.local.get({ history: [] });
  await chrome.storage.local.set({ history: [{ ...entry, at: Date.now() }, ...history].slice(0, 10) });
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  const tabId = sender.tab?.id;

  if (m.type === 'log') { dbg('page ' + m.stage, m.detail); return; }

  if (m.type === 'prepare') {
    getCfg().then((c) => { if (c.enabled && c.token && c.repo) lookup(c, pathFor(c, m.slug, m.lang, m.meta)); });
    return;
  }

  if (m.type === 'accepted') {
    (async () => {
      const c = await getCfg();
      dbg('background got accepted', `${m.slug}; enabled=${c.enabled} token=${!!c.token} repo=${c.repo || 'none'}`);
      if (!c.enabled) return { status: 'off' };
      if (!c.token || !c.repo) {
        flash(tabId, 'warn', 'Accepted, but GitHub is not set up. Open the popup.', 6000);
        return { status: 'setup' };
      }
      flash(tabId, 'work', 'Accepted. Pushing to GitHub…');
      const path = pathFor(c, m.slug, m.lang, m.meta);
      const title = m.meta?.title || m.slug;
      const stats = [m.runtime, m.memory].filter(Boolean).join(', ');
      const message = (exists) => `${exists ? 'Update' : 'Add'} ${title}${m.meta?.difficulty ? ` [${m.meta.difficulty}]` : ''}${stats ? ` - ${stats}` : ''}`;
      try {
        const r = await push(c, path, m.code, message);
        dbg('github', `${r.status} ${path}`);
        flash(tabId, 'ok', `${r.status === 'unchanged' ? 'Up to date' : 'Pushed'}: ${path}`, 4000);
        await record({ ok: true, path, url: r.url, status: r.status });
        return { ...r, path };
      } catch (e) {
        dbg('github error', e.message);
        flash(tabId, 'err', e.message, 8000);
        await record({ ok: false, path, error: e.message });
        return { status: 'error', error: e.message, path };
      }
    })().then(reply);
    return true; // async reply
  }
});
