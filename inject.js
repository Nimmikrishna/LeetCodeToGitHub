// Runs in the PAGE's JS world so it can observe LeetCode's own network calls.
// It only reads (clones) responses; it never modifies requests or responses.
(() => {
  if (window.__lc2ghHook) return;
  window.__lc2ghHook = true;

  const SUBMIT = /^\/problems\/([^/]+)\/submit\/?$/;
  const CHECK = /^\/submissions\/detail\/(\d+)\/check\/?$/;
  const INTERESTING = /\/(submit|check)\/?(\?|$)/;
  const GRAPHQL = /\/graphql\/?(\?|$)/;
  const seen = new Set();
  const post = (d) => window.postMessage({ __lc2gh: true, ...d }, location.origin);
  const wants = (url, body) => INTERESTING.test(url) || (GRAPHQL.test(url) && body.includes('submissionDetails'));

  async function route(url, method, bodyP, getJson) {
    let path;
    try { path = new URL(url, location.href).pathname; } catch { return; }

    const sm = SUBMIT.exec(path);
    if (sm && method === 'POST') {
      const [raw, data] = await Promise.all([bodyP, getJson()]);
      let body = {};
      try { body = JSON.parse(raw); } catch {}
      if (data && data.submission_id) {
        post({ kind: 'submitted', slug: sm[1], submissionId: String(data.submission_id), code: body.typed_code, lang: body.lang });
      } else {
        post({ kind: 'trace', note: 'submit reply had no submission_id: ' + JSON.stringify(data).slice(0, 120) });
      }
      return;
    }

    const cm = CHECK.exec(path);
    if (cm) {
      const d = await getJson();
      if (d && d.state === 'SUCCESS' && !seen.has(cm[1])) {
        seen.add(cm[1]);
        post({
          kind: 'result', submissionId: cm[1],
          accepted: d.status_code === 10 || d.status_msg === 'Accepted',
          status: d.status_msg, runtime: d.status_runtime, memory: d.status_memory,
        });
      }
      return;
    }

    if (GRAPHQL.test(path)) { // newer UI may report results through GraphQL instead
      const [raw, data] = await Promise.all([bodyP, getJson()]);
      const sd = data && data.data && data.data.submissionDetails;
      if (!sd || !sd.statusCode) return;
      let vars = {};
      try { vars = JSON.parse(raw).variables || {}; } catch {}
      const id = String(vars.submissionId ?? sd.id ?? '');
      if (!id || seen.has(id)) return;
      seen.add(id);
      post({
        kind: 'result', submissionId: id, accepted: sd.statusCode === 10, status: sd.statusDisplay,
        runtime: sd.runtimeDisplay, memory: sd.memoryDisplay, code: sd.code,
        lang: sd.lang && sd.lang.name, slug: sd.question && sd.question.titleSlug, timestamp: sd.timestamp,
      });
    }
  }

  const nativeFetch = window.fetch;
  window.fetch = function (input, init) {
    let url = '', method = 'GET', bodyStr = '', bodyP = Promise.resolve('');
    try {
      url = typeof input === 'string' ? input : (input.url || String(input));
      method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      if (init && typeof init.body === 'string') bodyStr = init.body;
      if (wants(url, bodyStr)) {
        if (bodyStr) bodyP = Promise.resolve(bodyStr);
        else if (input instanceof Request && method === 'POST') bodyP = input.clone().text().catch(() => '');
      }
    } catch {}
    const p = nativeFetch.apply(this, arguments);
    if (wants(url, bodyStr)) {
      p.then((r) => {
        try { const c = r.clone(); route(url, method, bodyP, () => c.json().catch(() => null)); } catch {}
      }, () => {});
    }
    return p;
  };

  const X = XMLHttpRequest.prototype, nOpen = X.open, nSend = X.send;
  X.open = function (m, u) { this.__m = m; this.__u = String(u); return nOpen.apply(this, arguments); };
  X.send = function (b) {
    const bs = typeof b === 'string' ? b : '';
    if (wants(this.__u || '', bs)) {
      this.addEventListener('load', () => {
        route(this.__u, String(this.__m).toUpperCase(), Promise.resolve(bs), async () => {
          try { return JSON.parse(this.responseText); } catch { return null; }
        });
      });
    }
    return nSend.apply(this, arguments);
  };
})();
