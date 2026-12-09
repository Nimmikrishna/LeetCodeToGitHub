const $ = (s) => document.querySelector(s);
const DEF = { token: '', login: '', avatar: '', repo: '', branch: '', folder: '', enabled: true, history: [], debug: [] };
const store = chrome.storage.local;
const GH = 'https://api.github.com';
const headers = (t) => ({ Authorization: 'Bearer ' + t, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' });
let reposLoaded = false;

async function lcSignedIn() {
  try { return !!(await chrome.cookies.get({ url: 'https://leetcode.com', name: 'LEETCODE_SESSION' })); }
  catch { return false; }
}

function setNode(id, cls, text) {
  $(id).className = 'node ' + cls;
  $(id + ' small').textContent = text;
}

async function render() {
  const c = await store.get(DEF);
  const lc = await lcSignedIn();
  const ghOk = !!(c.token && c.login);

  $('#enabled').checked = c.enabled;
  setNode('#n-lc', lc ? 'ok' : 'warn', lc ? 'Signed in' : 'Not signed in');
  setNode('#n-gh', ghOk && c.repo ? 'ok' : ghOk ? 'warn' : '', ghOk ? (c.repo ? c.repo : '@' + c.login + ', pick a repo') : 'Not connected');
  $('#wire').classList.toggle('live', lc && ghOk && !!c.repo);

  $('#lc-help').hidden = lc;
  $('#gh-connect').hidden = ghOk;
  $('#gh-ready').hidden = !ghOk;

  if (ghOk) {
    $('#login').textContent = '@' + c.login;
    if (c.avatar) $('#avatar').src = c.avatar;
    $('#folder').value = c.folder;
    $('#branch').value = c.branch;
    updatePreview(c.folder);
    if (!reposLoaded) { reposLoaded = true; loadRepos(c); }
  }
  renderHistory(c.history);
  renderDebug(c.debug);
}

function updatePreview(folder) {
  const f = (folder || '').replace(/^\/+|\/+$/g, '');
  $('#preview').textContent = (f ? f + '/' : '') + 'easy/MergeSortedArray.py';
}

async function loadRepos(c) {
  const sel = $('#repo');
  sel.innerHTML = '<option>Loading…</option>';
  $('#repo-err').textContent = '';
  try {
    const r = await fetch(`${GH}/user/repos?per_page=100&sort=pushed`, { headers: headers(c.token) });
    if (r.status === 401) throw new Error('GitHub rejected the token. Disconnect and connect again.');
    if (!r.ok) throw new Error('Could not load repositories (' + r.status + ').');
    let repos = await r.json();
    const writable = repos.filter((x) => x.permissions?.push);
    if (writable.length) repos = writable;
    if (!repos.length) throw new Error('This token cannot see any repository. Give it access to the repo you want to use.');
    sel.innerHTML = '';
    if (!c.repo) sel.add(new Option('Choose a repository', ''));
    for (const x of repos) {
      const o = new Option(x.full_name, x.full_name, false, x.full_name === c.repo);
      o.dataset.branch = x.default_branch;
      sel.add(o);
    }
  } catch (e) {
    sel.innerHTML = '';
    $('#repo-err').textContent = e.message;
  }
}

function ago(t) {
  const s = Math.round((t - Date.now()) / 1000), f = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (Math.abs(s) < 60) return f.format(s, 'second');
  if (Math.abs(s) < 3600) return f.format(Math.round(s / 60), 'minute');
  if (Math.abs(s) < 86400) return f.format(Math.round(s / 3600), 'hour');
  return f.format(Math.round(s / 86400), 'day');
}

function renderHistory(h) {
  const ul = $('#list');
  ul.innerHTML = '';
  $('#recent').hidden = !h.length;
  for (const e of h.slice(0, 5)) {
    const li = document.createElement('li');
    if (!e.ok) li.className = 'bad';
    const dot = document.createElement('i');
    const code = document.createElement('code');
    code.textContent = e.path;
    code.title = e.path;
    let name = code;
    if (e.url) { name = document.createElement('a'); name.href = e.url; name.target = '_blank'; name.rel = 'noreferrer'; name.append(code); }
    const t = document.createElement('small');
    t.textContent = ago(e.at);
    li.append(dot, name, t);
    if (!e.ok) { const m = document.createElement('div'); m.className = 'msg'; m.textContent = e.error; li.append(m); }
    ul.append(li);
  }
}

$('#enabled').addEventListener('change', (e) => store.set({ enabled: e.target.checked }));
$('#open-lc').addEventListener('click', () => chrome.tabs.create({ url: 'https://leetcode.com/accounts/login/' }));

$('#connect').addEventListener('click', async () => {
  const token = $('#token').value.trim();
  const btn = $('#connect'), err = $('#gh-err');
  err.textContent = '';
  if (!token) { err.textContent = 'Paste your GitHub token first.'; return; }
  btn.disabled = true; btn.textContent = 'Connecting…';
  try {
    const r = await fetch(GH + '/user', { headers: headers(token) });
    if (!r.ok) throw new Error(r.status === 401 ? 'GitHub rejected this token. Check that it is copied in full and has not expired.' : 'GitHub returned ' + r.status + '.');
    const u = await r.json();
    await store.set({ token, login: u.login, avatar: u.avatar_url, repo: '', branch: '' });
    $('#token').value = '';
    reposLoaded = false;
    await render();
  } catch (e) {
    err.textContent = e.message.includes('Failed to fetch') ? 'Could not reach GitHub. Check your connection.' : e.message;
  } finally { btn.disabled = false; btn.textContent = 'Connect'; }
});

$('#token').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#connect').click(); });

$('#disconnect').addEventListener('click', async () => {
  await store.set({ token: '', login: '', avatar: '', repo: '', branch: '' });
  reposLoaded = false;
  render();
});

$('#repo').addEventListener('change', async (e) => {
  const o = e.target.selectedOptions[0];
  if (!o || !o.value) return;
  await store.set({ repo: o.value, branch: '' });
  $('#branch').value = '';
  $('#branch').placeholder = o.dataset.branch ? o.dataset.branch + ' (default)' : 'repo default';
  render();
});

$('#folder').addEventListener('input', (e) => updatePreview(e.target.value));
$('#folder').addEventListener('change', (e) => store.set({ folder: e.target.value.trim().replace(/^\/+|\/+$/g, '') }));
$('#branch').addEventListener('change', (e) => store.set({ branch: e.target.value.trim() }));

function renderDebug(d) {
  const ul = $('#dbg');
  ul.innerHTML = '';
  if (!d.length) { const li = document.createElement('li'); li.textContent = 'Nothing yet. Open a LeetCode problem page and reload it if it was already open.'; ul.append(li); return; }
  for (const e of d) {
    const li = document.createElement('li'), t = document.createElement('time'), sp = document.createElement('span'), em = document.createElement('em');
    t.textContent = new Date(e.t).toLocaleTimeString([], { hour12: false });
    em.textContent = e.stage;
    sp.append(em, e.detail ? ' ' + e.detail : '');
    li.append(t, sp);
    ul.append(li);
  }
}
$('#copy').addEventListener('click', async () => {
  const { debug } = await store.get({ debug: [] });
  await navigator.clipboard.writeText(debug.slice().reverse().map((e) => `${new Date(e.t).toISOString()} ${e.stage} ${e.detail}`).join('\n'));
  $('#copy').textContent = 'Copied';
  setTimeout(() => ($('#copy').textContent = 'Copy log'), 1500);
});
$('#clear').addEventListener('click', () => store.set({ debug: [] }));

$('#check').addEventListener('click', async () => {
  const c = await store.get(DEF), out = $('#check-out');
  out.className = 'muted';
  if (!c.repo) { out.textContent = 'Pick a repository first.'; return; }
  out.textContent = 'Checking…';
  try {
    const r = await fetch(`${GH}/repos/${c.repo}`, { headers: headers(c.token) });
    if (!r.ok) throw new Error(r.status === 401 ? 'Token rejected. Reconnect.' : r.status === 404 ? 'Token cannot see this repo.' : 'GitHub returned ' + r.status);
    const j = await r.json();
    if (!j.permissions?.push) throw new Error('Read-only. Set Contents to Read and write on the token.');
    const b = c.branch || j.default_branch;
    const br = await fetch(`${GH}/repos/${c.repo}/branches/${encodeURIComponent(b)}`, { headers: headers(c.token) });
    if (br.status === 404 && j.size > 0) throw new Error(`Branch "${b}" does not exist.`);
    out.className = 'good'; out.textContent = `Can push to ${j.full_name} (${b}).`;
  } catch (e) { out.className = 'bad'; out.textContent = e.message; }
});

chrome.storage.onChanged.addListener((ch) => {
  if (ch.history) renderHistory(ch.history.newValue || []);
  if (ch.debug) renderDebug(ch.debug.newValue || []);
});
render();
