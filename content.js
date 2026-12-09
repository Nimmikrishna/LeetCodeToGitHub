// Isolated world: relays page events to the background worker, fetches problem metadata,
// and runs a backup poller in case the page's own result call is not observed.
const pending = new Map();   // submissionId -> { slug, code, lang, metaP }
const done = new Set();
const metaCache = new Map(); // slug -> Promise<{title, difficulty}|null>

const csrf = () => (document.cookie.match(/(?:^|; )csrftoken=([^;]+)/) || [])[1] || '';
const slugFromPath = () => (location.pathname.match(/^\/problems\/([^/]+)/) || [])[1];
const gqlHeaders = () => ({ 'content-type': 'application/json', 'x-csrftoken': csrf() });

function send(msg, cb) {
  try { chrome.runtime.sendMessage(msg, cb ? (r) => { void chrome.runtime.lastError; cb(r); } : undefined); } catch {}
}
const log = (stage, detail = '') => { console.debug('[LC2GH]', stage, detail); send({ type: 'log', stage, detail: String(detail) }); };

function getMeta(slug) {
  if (!metaCache.has(slug)) {
    const p = fetch('/graphql', {
      method: 'POST', credentials: 'same-origin', headers: gqlHeaders(),
      body: JSON.stringify({ query: 'query q($s:String!){question(titleSlug:$s){title difficulty}}', variables: { s: slug } }),
    })
      .then((r) => r.json())
      .then((j) => j.data.question)
      .catch(() => null)
      .then((q) => { if (!q) { metaCache.delete(slug); log('meta', 'could not load title/difficulty for ' + slug); } return q; });
    metaCache.set(slug, p);
  }
  return metaCache.get(slug);
}

{ const s = slugFromPath(); if (s) { getMeta(s); log('ready', s); } }

function onResult(r) {
  const id = r.submissionId;
  if (done.has(id)) return;
  let s = pending.get(id);
  if (!s) {
    // Result seen without a tracked submit: accept only if it is brand new and carries the code.
    const fresh = r.timestamp && Date.now() / 1000 - r.timestamp < 90;
    if (r.code && r.slug && fresh) s = { slug: r.slug, code: r.code, lang: r.lang, metaP: getMeta(r.slug) };
    else return;
  }
  done.add(id);
  pending.delete(id);
  if (!r.accepted) { log('result', r.status || 'not accepted'); return; }
  log('accepted', s.slug);
  s.metaP.then((meta) =>
    send(
      { type: 'accepted', slug: s.slug, code: s.code, lang: s.lang, meta, runtime: r.runtime, memory: r.memory },
      (res) => { log('push', res ? res.status + (res.error ? ': ' + res.error : '') : 'no reply from background'); res && toast(res); }
    )
  );
}

// Backup: if the page's own result call isn't observed, poll LeetCode ourselves.
async function pollStatus(id) {
  try {
    const r = await fetch(`/submissions/detail/${id}/check/`, { credentials: 'same-origin', headers: { 'x-csrftoken': csrf() } });
    const d = await r.json();
    if (d && d.state) {
      return d.state === 'SUCCESS'
        ? { submissionId: id, accepted: d.status_code === 10 || d.status_msg === 'Accepted', status: d.status_msg, runtime: d.status_runtime, memory: d.status_memory }
        : null;
    }
  } catch {}
  try {
    const r = await fetch('/graphql', {
      method: 'POST', credentials: 'same-origin', headers: gqlHeaders(),
      body: JSON.stringify({ query: 'query s($id:Int!){submissionDetails(submissionId:$id){statusCode statusDisplay runtimeDisplay memoryDisplay}}', variables: { id: Number(id) } }),
    });
    const sd = (await r.json()).data.submissionDetails;
    if (sd && [10, 11, 12, 13, 14, 15, 16, 20, 21].includes(sd.statusCode))
      return { submissionId: id, accepted: sd.statusCode === 10, status: sd.statusDisplay, runtime: sd.runtimeDisplay, memory: sd.memoryDisplay };
  } catch {}
  return null;
}

function startBackupPoll(id) {
  let tries = 0, busy = false;
  const t = setInterval(async () => {
    if (!pending.has(id)) return clearInterval(t);
    if (++tries > 90) { clearInterval(t); pending.delete(id); log('timeout', 'no verdict for submission ' + id); return; }
    if (tries < 4 || busy) return; // give the page's own polling a ~2s head start
    busy = true;
    const r = await pollStatus(id);
    busy = false;
    if (r) { clearInterval(t); onResult(r); }
  }, 500);
}

window.addEventListener('message', (e) => {
  if (e.source !== window || !e.data || !e.data.__lc2gh) return;
  const d = e.data;

  if (d.kind === 'trace') log('net', d.note);

  if (d.kind === 'submitted') {
    log('submitted', `${d.slug} (${d.lang || '?'}), ${d.code ? d.code.length + ' chars' : 'NO CODE'}`);
    if (!d.code) return;
    const metaP = getMeta(d.slug);
    pending.set(d.submissionId, { slug: d.slug, code: d.code, lang: d.lang, metaP });
    startBackupPoll(d.submissionId);
    metaP.then((meta) => send({ type: 'prepare', slug: d.slug, lang: d.lang, meta })); // pre-check target file
  }

  if (d.kind === 'result') onResult(d);
});

function toast(res) {
  const texts = {
    created: ['ok', 'Pushed to GitHub'],
    updated: ['ok', 'Updated on GitHub'],
    unchanged: ['ok', 'Already up to date on GitHub'],
    error: ['err', 'Push failed'],
    setup: ['warn', 'Finish GitHub setup in the extension popup'],
  };
  const t = texts[res.status];
  if (!t) return;
  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;left:16px;bottom:16px';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    .t{font:13px/1.35 system-ui,sans-serif;color:#fff;background:#12151c;border-left:4px solid var(--c);
       padding:10px 14px;border-radius:6px;box-shadow:0 6px 24px rgba(0,0,0,.35);max-width:340px;animation:i .18s ease-out}
    .ok{--c:#1fa971}.err{--c:#e5484d}.warn{--c:#f59e0b}
    b{display:block;font-weight:600}
    code{font:12px ui-monospace,Menlo,monospace;color:#b8bfd0;word-break:break-all}
    @keyframes i{from{opacity:0;transform:translateY(6px)}}
    @media (prefers-reduced-motion:reduce){.t{animation:none}}
  </style><div class="t ${t[0]}"><b></b><code></code></div>`;
  root.querySelector('b').textContent = t[1];
  root.querySelector('code').textContent = res.status === 'error' ? res.error : (res.path || '');
  document.documentElement.appendChild(host);
  setTimeout(() => host.remove(), res.status === 'error' ? 7000 : 3500);
}
