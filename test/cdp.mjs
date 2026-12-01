import fs from 'node:fs';

const BASE = 'http://127.0.0.1:9333';

export async function connect() {
  const res = await fetch(BASE + '/json/new?about:blank', { method: 'PUT' });
  const target = await res.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    else if (msg.method) events.push(msg);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, (msg) => msg.error ? reject(new Error(method + ': ' + JSON.stringify(msg.error))) : resolve(msg.result));
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');

  const api = {
    send, events, targetId: target.id,
    async goto(url, { wait = true } = {}) {
      const loaded = new Promise((r) => {
        const h = (ev) => {
          const m = JSON.parse(ev.data);
          if (m.method === 'Page.loadEventFired') { ws.removeEventListener('message', h); r(); }
        };
        ws.addEventListener('message', h);
        setTimeout(r, 15000);
      });
      await send('Page.navigate', { url });
      if (wait) await loaded;
    },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error('EVAL: ' + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    },
    async waitFor(expression, timeout = 12000, step = 200) {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        if (await api.eval(expression)) return true;
        await new Promise((r) => setTimeout(r, step));
      }
      return false;
    },
    async shot(file) {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
      return file;
    },
    async viewport(w, h, mobile = false) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
    },
    async click(x, y) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    },
    async clickSel(selector, { dbl = false } = {}) {
      const box = await api.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; })()`);
      if (!box || box.w === 0) throw new Error('clickSel: not visible/found: ' + selector);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: dbl ? 2 : 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: dbl ? 2 : 1 });
      return box;
    },
    async type(text) {
      for (const ch of text) {
        await send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch, key: ch });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
      }
    },
    async key(key, { code, modifiers = 0, text } = {}) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: code || key, modifiers, text });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: code || key, modifiers });
    },
    errors() {
      return events.filter((e) =>
        e.method === 'Runtime.exceptionThrown' ||
        (e.method === 'Log.entryAdded' && e.params.entry.level === 'error')
      ).map((e) => e.method === 'Runtime.exceptionThrown'
        ? (e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text)
        : e.params.entry.text);
    },
    console() {
      return events.filter((e) => e.method === 'Runtime.consoleAPICalled')
        .map((e) => e.params.type + ': ' + e.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    },
    async close() {
      ws.close();
      await fetch(BASE + '/json/close/' + target.id).catch(() => {});
    }
  };
  return api;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));