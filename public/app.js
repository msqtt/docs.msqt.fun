'use strict';

/* ================= 工具 ================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id, cls = 'ic') => `<svg class="${cls}" viewBox="0 0 ${id === 'i-info' || id === 'i-error' || id === 'i-warn' || id === 'i-question' ? '32 32' : '16 16'}"><use href="#${id}"/></svg>`;
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const isMobile = () => matchMedia('(max-width: 860px)').matches;
const pad2 = (n) => String(n).padStart(2, '0');

const state = {
  path: null, name: '', dir: '', content: '', mtime: 0,
  dirty: false, mode: 'read',
  home: '', cwd: '',
  find: { open: false, query: '', marks: [], index: 0, editMatches: [], editIndex: 0 },
  browseDir: '',
  maximized: false, minimized: false, closed: false,
  prevGeom: null,
  diagramSeq: 0,
  fsa: null
};

const store = {
  get(k, d) { try { const v = localStorage.getItem('xpmd.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('xpmd.' + k, JSON.stringify(v)); } catch { /* ignore */ } }
};

/* ================= API ================= */
const BASE = location.pathname.match(/^\/docs\.msqt\.fun\//) ? '/docs.msqt.fun/' : '/';
let STATIC = location.hostname.endsWith('github.io');
const siteUrl = (p) => BASE + String(p).replace(/^\//, '');

async function staticApi(url, opts) {
  const u = new URL(url, 'http://x');
  const method = (opts && opts.method) || 'GET';
  if (u.pathname === '/api/meta') {
    return { status: 200, data: { ok: true, home: '/', cwd: BASE, platform: 'web', sep: '/' } };
  }
  if (u.pathname === '/api/list') {
    return { status: 200, data: { ok: false, error: 'static', message: 'GitHub Pages 静态部署不支持浏览服务器目录' } };
  }
  if (u.pathname === '/api/file' && method !== 'GET') {
    return { status: 403, data: { ok: false, error: 'readonly', message: 'GitHub Pages 为只读静态部署，无法写回磁盘。请用「导出 HTML」保存内容。' } };
  }
  if (u.pathname === '/api/file') {
    const p = u.searchParams.get('path') || '';
    try {
      const res = await fetch(siteUrl(p));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const content = await res.text();
      const name = p.split('/').pop() || p;
      return { status: 200, data: { ok: true, path: p, name, dir: p.slice(0, p.length - name.length) || '/', content, mtime: 0, size: content.length } };
    } catch {
      return { status: 404, data: { ok: false, error: 'notfound', message: '静态部署只能打开仓库内的文件，无法读取本地磁盘路径。请把文件放入仓库，或用本地服务打开。' } };
    }
  }
  return { status: 404, data: { ok: false, error: 'notfound', message: '静态部署不支持该接口' } };
}

async function api(url, opts) {
  if (STATIC) return staticApi(url, opts);
  const res = await fetch(url, opts);
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  return { status: res.status, data };
}

function normalizePath(p) {
  if (typeof p !== 'string') return null;
  p = p.trim();
  if (!p) return null;
  if (p === '~') return state.home || p;
  if (p.startsWith('~/')) p = (state.home || '') + p.slice(1);
  p = p.replace(/\/{2,}/g, '/');
  if (!p.startsWith('/')) p = '/' + p;
  return p;
}

function urlFor(path) {
  return BASE + 'md' + path.split('/').map(encodeURIComponent).join('/');
}

function pathFromLocation() {
  const u = new URL(location.href);
  const q = u.searchParams.get('path');
  if (q) return normalizePath(q);
  const pn = u.pathname.slice(BASE.length);
  if (pn.startsWith('md/')) return normalizePath(decodeURIComponent(pn.slice(3)));
  const m = pn.match(/^sheets\/(.+\.md)$/i);
  if (m) return normalizePath(decodeURIComponent(m[1]));
  return null;
}

function resolveRelative(href) {
  if (!href) return href;
  if (/^(https?:|data:|mailto:|#|\/\/)/i.test(href)) return href;
  const base = state.dir || state.cwd || '/';
  if (href.startsWith('/')) return href;
  const parts = (base + '/' + href).split('/');
  const out = [];
  for (const seg of parts) {
    if (seg === '.' || seg === '') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return '/' + out.join('/');
}

/* ================= Markdown 渲染 ================= */
marked.setOptions({ gfm: true, breaks: false });

const MERMAID_THEME = {
  theme: 'base',
  themeVariables: {
    fontFamily: 'Tahoma, "PingFang SC", "Microsoft YaHei", sans-serif',
    fontSize: '14px',
    background: '#ffffff',
    primaryColor: '#ece9d8',
    primaryBorderColor: '#003c74',
    primaryTextColor: '#000000',
    secondaryColor: '#d6e5f5',
    tertiaryColor: '#f5f4ea',
    mainBkg: '#ece9d8',
    nodeBorder: '#003c74',
    lineColor: '#316ac5',
    textColor: '#000000',
    clusterBkg: '#f0f4fb',
    clusterBorder: '#7da2ce',
    titleColor: '#003399',
    edgeLabelBackground: '#ffffff',
    nodeTextColor: '#000000',
    actorBkg: '#ece9d8',
    actorBorder: '#003c74',
    actorTextColor: '#000000',
    actorLineColor: '#316ac5',
    signalColor: '#316ac5',
    signalTextColor: '#000000',
    labelBoxBkgColor: '#ece9d8',
    labelBoxBorderColor: '#003c74',
    labelTextColor: '#000000',
    loopTextColor: '#003399',
    noteBkgColor: '#ffffe1',
    noteBorderColor: '#aca899',
    noteTextColor: '#000000',
    activationBkgColor: '#d6e5f5',
    activationBorderColor: '#003c74',
    sequenceNumberColor: '#ffffff',
    sectionBkgColor: '#d6e5f5',
    altSectionBkgColor: '#f5f4ea',
    sectionBkgColor2: '#e8f0fb',
    excludeBkgColor: '#eeeeee',
    taskBkgColor: '#316ac5',
    taskBorderColor: '#003c74',
    taskTextColor: '#ffffff',
    taskTextLightColor: '#ffffff',
    taskTextOutsideColor: '#000000',
    taskTextClickableColor: '#1c56c9',
    activeTaskBkgColor: '#7db53f',
    activeTaskBorderColor: '#3f6d1f',
    doneTaskBkgColor: '#a9c97f',
    doneTaskBorderColor: '#5d8f2a',
    critBkgColor: '#c0392b',
    critBorderColor: '#7d1a10',
    gridColor: '#d4d0c8',
    todayLineColor: '#f5a623',
    pie1: '#316ac5', pie2: '#7db53f', pie3: '#f5a623', pie4: '#c0392b',
    pie5: '#8e44ad', pie6: '#16a085', pie7: '#e67e22', pie8: '#2c3e50',
    pie9: '#d81b60', pie10: '#00acc1', pie11: '#9e9d24', pie12: '#5d4037',
    pieTitleTextColor: '#003399',
    pieSectionTextColor: '#ffffff',
    pieLegendTextColor: '#000000',
    pieStrokeColor: '#ffffff',
    pieOuterStrokeColor: '#003c74',
    classText: '#000000',
    labelBackgroundColor: '#ffffe1'
  },
  flowchart: { htmlLabels: true, curve: 'basis', padding: 12, nodeSpacing: 42, rankSpacing: 46 },
  sequence: { actorMargin: 46, boxMargin: 8, noteMargin: 8, messageMargin: 34, mirrorActors: false },
  gantt: { barHeight: 20, barGap: 5, topPadding: 44, leftPadding: 90, gridLineStartPadding: 24 },
  pie: { textPosition: 0.72 },
  suppressErrorRendering: true
};
mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', ...MERMAID_THEME });

const DIAGRAM_LABELS = {
  flowchart: '流程图', graph: '流程图', sequenceDiagram: '时序图', classDiagram: '类图',
  stateDiagram: '状态图', 'stateDiagram-v2': '状态图', erDiagram: 'ER 图', gantt: '甘特图',
  pie: '饼图', journey: '旅程图', gitGraph: 'Git 图', quadrantChart: '象限图', mindmap: '思维导图', timeline: '时间线'
};

function slugify(text, used) {
  let s = text.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\w\u4e00-\u9fff\-]/g, '');
  if (!s) s = 'section';
  let id = s, i = 1;
  while (used.has(id)) id = `${s}-${++i}`;
  used.add(id);
  return id;
}

async function renderContent(content, { preserveScroll = false } = {}) {
  const reader = $('#reader');
  const pane = $('#read-pane');
  const scrollRatio = preserveScroll && pane.scrollHeight > pane.clientHeight
    ? pane.scrollTop / (pane.scrollHeight - pane.clientHeight) : 0;

  const rawHtml = marked.parse(content || '');
  reader.innerHTML = DOMPurify.sanitize(rawHtml, { ADD_ATTR: ['target', 'loading', 'data-lang'] });

  const usedIds = new Set();
  $$('h1,h2,h3,h4,h5,h6', reader).forEach((h) => { h.id = slugify(h.textContent, usedIds); });

  $$('li > input[type="checkbox"]', reader).forEach((cb) => {
    const li = cb.parentElement;
    li.classList.add('task-list-item');
    // XP.css 的复选框外观画在 input+label 上，markdown 只产出裸 input
    const label = document.createElement('label');
    while (cb.nextSibling) label.appendChild(cb.nextSibling);
    li.appendChild(label);
  });

  // 代码块 → 迷你 XP 窗口 + 高亮
  $$('pre > code', reader).forEach((codeEl) => {
    const pre = codeEl.parentElement;
    if (pre.closest('.diagram-window') || pre.closest('.code-window')) return;
    const langMatch = (codeEl.className || '').match(/language-([\w+-]+)/);
    const lang = langMatch ? langMatch[1] : '';
    if (lang === 'mermaid') return; // mermaid 单独处理
    const text = codeEl.textContent;
    let highlighted;
    try {
      highlighted = lang && hljs.getLanguage(lang)
        ? hljs.highlight(text, { language: lang }).value
        : hljs.highlightAuto(text, ['js', 'ts', 'python', 'java', 'go', 'bash', 'json', 'yaml', 'sql', 'html', 'css', 'c', 'cpp', 'rust', 'markdown']).value;
    } catch { highlighted = esc(text); }
    const win = document.createElement('div');
    win.className = 'code-window';
    win.innerHTML =
      `<div class="code-title"><span class="code-lang">${esc(lang || 'text')}</span>` +
      `<button class="code-copy" type="button">${icon('i-copy')}复制</button></div>` +
      `<pre><code class="hljs">${highlighted}</code></pre>`;
    pre.replaceWith(win);
    $('.code-copy', win).addEventListener('click', async () => {
      await copyText(text);
      showBalloon('已复制', '代码已复制到剪贴板', 'i-info', 1800);
    });
  });

  // 图片 → XP 相框 + 本地资源代理
  $$('img', reader).forEach((img) => {
    const src = img.getAttribute('src') || '';
    if (!/^(https?:|data:|\/\/)/i.test(src)) {
      img.src = STATIC ? siteUrl(resolveRelative(src)) : '/api/raw?path=' + encodeURIComponent(resolveRelative(src));
    }
    img.classList.add('xp-img');
    img.loading = 'lazy';
    img.addEventListener('error', () => {
      const box = document.createElement('span');
      box.className = 'img-broken';
      box.innerHTML = `${icon('i-error')}<span>图片无法加载：${esc(src)}</span>`;
      img.replaceWith(box);
    }, { once: true });
    const title = img.getAttribute('title');
    if (title && img.parentElement.tagName !== 'FIGURE') {
      const fig = document.createElement('figure');
      img.replaceWith(fig);
      fig.appendChild(img);
      const cap = document.createElement('figcaption');
      cap.textContent = title;
      fig.appendChild(cap);
    }
  });

  // 链接：本地 md 跳转 / 锚点 / 外部
  $$('a[href]', reader).forEach((a) => {
    const href = a.getAttribute('href');
    if (href.startsWith('#')) {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        const target = reader.querySelector('#' + CSS.escape(href.slice(1)));
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return;
    }
    if (/^(https?:|mailto:|\/\/)/i.test(href)) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      return;
    }
    const resolved = resolveRelative(href.split('#')[0]);
    if (/\.(md|markdown|txt)$/i.test(resolved)) {
      a.href = urlFor(resolved);
      a.addEventListener('click', (e) => {
        e.preventDefault();
        openFile(resolved);
      });
    } else {
      a.href = STATIC ? siteUrl(resolved) : '/api/raw?path=' + encodeURIComponent(resolved);
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
  });

  // mermaid 图表
  await renderMermaidBlocks(reader);

  buildToc(reader);
  updateStats();
  wireReaderInteractions();

  if (preserveScroll && pane.scrollHeight > pane.clientHeight) {
    pane.scrollTop = scrollRatio * (pane.scrollHeight - pane.clientHeight);
  }
  if (state.find.open && state.find.query) applyFind();
  updateScrollProgress();
}

async function renderMermaidBlocks(reader) {
  const codes = $$('pre > code.language-mermaid', reader);
  for (const codeEl of codes) {
    const pre = codeEl.parentElement;
    if (pre.closest('.diagram-window')) continue;
    const src = codeEl.textContent.trim();
    const firstWord = (src.split('\n')[0] || '').trim().split(/[\s{]/)[0];
    const label = DIAGRAM_LABELS[firstWord] || '图表';
    const seq = ++state.diagramSeq;

    const win = document.createElement('div');
    win.className = 'diagram-window';
    win.innerHTML =
      `<div class="diagram-title">` +
      `<span class="dt-label">Mermaid · ${esc(label)}</span>` +
      `<button type="button" class="dt-zoom" title="放大查看">${icon('i-zoom')}放大</button>` +
      `<button type="button" class="dt-dl" title="下载 SVG">${icon('i-download')}SVG</button>` +
      `</div><div class="diagram-body"></div>`;
    const body = $('.diagram-body', win);
    pre.replaceWith(win);

    const holder = document.createElement('pre');
    holder.className = 'mermaid';
    holder.textContent = src;
    body.appendChild(holder);
    try {
      await mermaid.run({ nodes: [holder] });
      const svg = $('svg', holder);
      if (!svg) throw new Error('未生成 SVG');
      holder.replaceWith(svg);
      svg.removeAttribute('height');
      svg.style.maxWidth = '100%';
      $('.dt-zoom', win).addEventListener('click', () => openLightbox(svg, src, label));
      $('.dt-dl', win).addEventListener('click', () => downloadSvg(svg, `${state.name || 'diagram'}-${seq}.svg`));
    } catch (err) {
      $$('body > [id^="dmermaid"], body > svg[id^="mermaid"]').forEach((n) => n.remove());
      body.innerHTML =
        `<div class="diagram-error"><strong>图表渲染失败</strong>：${esc(err && err.message || err)}` +
        `<pre>${esc(src)}</pre></div>`;
      $('.dt-zoom', win).disabled = true;
      $('.dt-dl', win).disabled = true;
    }
  }
}

function wireReaderInteractions() {
  // 阅读进度 & 目录高亮
  updateScrollProgress();
}

/* ================= 目录 / 统计 ================= */
let headings = [];
function buildToc(reader) {
  headings = $$('h1,h2,h3,h4', reader);
  const toc = $('#toc');
  if (!headings.length) {
    toc.innerHTML = '<li class="toc-empty">（无标题）</li>';
    return;
  }
  toc.innerHTML = headings.map((h) =>
    `<li><a href="#${esc(h.id)}" class="toc-h${h.tagName[1]}" data-id="${esc(h.id)}" title="${esc(h.textContent)}">${esc(h.textContent)}</a></li>`
  ).join('');
  $$('#toc a').forEach((a) => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      const target = document.getElementById(a.dataset.id);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (isMobile()) document.body.classList.remove('sidebar-visible');
    });
  });
  updateTocActive();
}

function updateTocActive() {
  if (!headings.length) return;
  const pane = $('#read-pane');
  const top = pane.scrollTop + 30;
  let current = headings[0];
  for (const h of headings) {
    if (h.offsetTop <= top) current = h;
    else break;
  }
  $$('#toc a').forEach((a) => a.classList.toggle('active', a.dataset.id === current.id));
}

function countWords(text) {
  const cjk = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g) || []).length;
  const latin = (text.replace(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;
  return cjk + latin;
}

function updateStats() {
  const text = state.mode === 'read' ? state.content : $('#editor').value;
  $('#st-words').textContent = countWords(text) + ' 字';
  updateEditorPos();
}

function updateEditorPos() {
  const el = $('#st-pos');
  if (state.mode === 'read' || !state.content && !state.path) { el.textContent = '阅读模式'; return; }
  const ed = $('#editor');
  const pos = ed.selectionStart || 0;
  const before = ed.value.slice(0, pos);
  const line = before.split('\n').length;
  const col = pos - before.lastIndexOf('\n');
  el.textContent = `行 ${line}, 列 ${col}`;
}

function updateScrollProgress() {
  const pane = state.mode === 'edit' ? $('#editor') : $('#read-pane');
  const max = pane.scrollHeight - pane.clientHeight;
  const pct = max > 0 ? Math.round((pane.scrollTop / max) * 100) : 0;
  $('#st-progress-text').textContent = pct + '%';
  $('#read-progress-bar i').style.width = pct + '%';
  updateTocActive();
}

/* ================= 文件操作 ================= */
function setDirty(d) {
  state.dirty = d;
  $('#tb-save').disabled = !(state.path || state.content) || !d;
  updateTitles();
  $('#st-state').textContent = d ? '已修改' : (state.path ? '就绪' : '未保存的文档');
}

function updateTitles() {
  const base = state.name || '欢迎使用 文';
  const title = `${state.dirty ? '● ' : ''}${base} - 文`;
  $('#title-text').textContent = title;
  document.title = title;
  $('#task-app-label').textContent = (state.dirty ? '● ' : '') + base;
}

function showLoading(text) {
  $('#loading-text').textContent = text;
  $('#loading').hidden = false;
}
function hideLoading() { $('#loading').hidden = true; }

function pushRecent(path, name) {
  let recent = store.get('recent', []);
  recent = recent.filter((r) => r.path !== path);
  recent.unshift({ path, name, ts: Date.now() });
  store.set('recent', recent.slice(0, 12));
}

async function openFile(rawPath, { push = true } = {}) {
  if (typeof rawPath === 'string' && !rawPath.trim().startsWith('/') && !rawPath.trim().startsWith('~') && state.dir) {
    rawPath = resolveRelative(rawPath.trim());
  }
  const p = normalizePath(rawPath);
  if (!p) return;
  showWindow();
  showLoading(`正在打开 ${p} …`);
  $('#st-state').textContent = '正在打开…';
  let res;
  try {
    res = await api('/api/file?path=' + encodeURIComponent(p));
  } catch {
    hideLoading();
    showDialog({ title: '网络错误', icon: 'i-error', html: '<p>无法连接到本地服务，请确认 server.js 正在运行。</p>', buttons: [{ id: 'ok', label: '确定', primary: true }] });
    return;
  }
  hideLoading();
  if (!res.data || !res.data.ok) {
    if (STATIC && window.FSA && FSA.supported() && res.data && res.data.error === 'notfound') {
      await openViaFSA(p, { push });
      return;
    }
    const msg = (res.data && res.data.message) || `打开失败（HTTP ${res.status}）`;
    $('#st-state').textContent = '打开失败';
    showDialog({
      title: '无法打开文件', icon: 'i-error',
      html: `<p>${esc(msg)}</p><p style="color:#777">请检查路径是否正确，且文件为 Markdown / 文本格式。</p>`,
      buttons: [{ id: 'open', label: '打开其他文件…' }, { id: 'ok', label: '确定', primary: true }]
    }).then((r) => { if (r === 'open') showOpenDialog(); });
    return;
  }
  await applyOpened(res.data, { push, fsa: null });
}

async function applyOpened(d, { push = true, fsa = null } = {}) {
  state.path = d.path; state.name = d.name; state.dir = d.dir;
  state.content = d.content; state.mtime = d.mtime;
  state.fsa = fsa;
  $('#editor').value = d.content;
  $('#address').value = d.path;
  setDirty(false);
  $('#st-state').textContent = '就绪';
  $('#st-enc').textContent = 'UTF-8';
  await renderContent(d.content);
  $('#read-pane').scrollTop = 0;
  if (fsa) loadLocalTree(); else loadFileTree(d.dir);
  pushRecent(d.path, d.name);
  if (push) history.pushState({ path: d.path }, '', urlFor(d.path));
  updateModeUI();
}

// 静态部署下经 File System Access 打开本地文件：匹配已授权 handle → 授权 → 读取。
async function openViaFSA(absPath, { push = true } = {}) {
  const hit = await FSA.resolvePath(absPath);
  if (!hit) {
    $('#st-state').textContent = '打开失败';
    const r = await showDialog({
      title: '无法打开本地文件', icon: 'i-warn',
      html: `<p>该路径不在任何已授权的本地目录中。</p><p style="color:#777">浏览器无法凭路径直接读取磁盘。请先「授权本地目录」或「打开本地文件」选择一次，之后即可用深链打开其下文件。</p>`,
      buttons: [{ id: 'file', label: '打开本地文件…' }, { id: 'dir', label: '授权本地目录…' }, { id: 'cancel', label: '取消', primary: true }]
    });
    if (r === 'file') pickLocalFile();
    else if (r === 'dir') grantLocalDir();
    return false;
  }
  let granted = await FSA.query(hit.fileHandle);
  if (!granted) {
    const r = await showDialog({
      title: '需要授权访问本地文件', icon: 'i-question',
      html: `<p>本站请求打开并保存本地文件：</p><p style="font-family:monospace;word-break:break-all">${esc(hit.relPath)}</p><p style="color:#777">点击后浏览器会询问是否授权。</p>`,
      buttons: [{ id: 'grant', label: '授权并打开', primary: true }, { id: 'cancel', label: '取消' }]
    });
    if (r !== 'grant') { $('#st-state').textContent = '已取消'; return false; }
    granted = await FSA.request(hit.fileHandle);
    if (!granted) { showBalloon('授权被拒绝', '无法打开该本地文件', 'i-warn'); $('#st-state').textContent = '打开失败'; return false; }
  }
  let data;
  try { data = await FSA.read(hit.fileHandle); }
  catch { showBalloon('读取失败', '无法读取该本地文件', 'i-error'); $('#st-state').textContent = '打开失败'; return false; }
  const dir = absPath.slice(0, absPath.length - data.name.length) || '/';
  await applyOpened(
    { path: absPath, name: data.name, dir, content: data.content, mtime: data.lastModified },
    { push, fsa: { fileHandle: hit.fileHandle, dirHandle: hit.dirHandle, relPath: hit.relPath } }
  );
  return true;
}

async function pickLocalFile() {
  if (!(window.FSA && FSA.supported())) return;
  let handle;
  try { handle = await FSA.pickFile(); }
  catch { return; }
  showWindow();
  let data;
  try { data = await FSA.read(handle); }
  catch { showBalloon('读取失败', '无法读取该文件', 'i-error'); return; }
  await applyOpened(
    { path: '/' + data.name, name: data.name, dir: '/', content: data.content, mtime: data.lastModified },
    { push: false, fsa: { fileHandle: handle, dirHandle: null, relPath: data.name } }
  );
  showBalloon('已打开本地文件', `${data.name} — Ctrl+S 保存回原文件`, 'i-info', 3200);
}

async function grantLocalDir() {
  if (!(window.FSA && FSA.supported())) return;
  let handle;
  try { handle = await FSA.pickDirectory(); }
  catch { return; }
  showWindow();
  loadLocalTree();
  showBalloon('已授权目录', `${handle.name} — 现在可用深链打开其下文件`, 'i-info', 3600);
}

async function saveFile({ force = false, saveAsPath = null } = {}) {
  const content = state.mode === 'read' ? state.content : $('#editor').value;
  if (STATIC && state.fsa && state.fsa.fileHandle && !saveAsPath) {
    $('#st-state').textContent = '正在保存…';
    try {
      let ok = await FSA.query(state.fsa.fileHandle);
      if (!ok) ok = await FSA.request(state.fsa.fileHandle);
      if (!ok) { showBalloon('未授权', '无法写回本地文件', 'i-warn'); $('#st-state').textContent = '保存失败'; return; }
      await FSA.write(state.fsa.fileHandle, content);
      const f = await state.fsa.fileHandle.getFile();
      state.mtime = f.lastModified; state.content = content;
      setDirty(false);
      const t = new Date();
      $('#st-state').textContent = `已保存 ${pad2(t.getHours())}:${pad2(t.getMinutes())}:${pad2(t.getSeconds())}`;
      showBalloon('已保存', `${state.name} 已写回本地文件`, 'i-info', 2600);
    } catch {
      $('#st-state').textContent = '保存失败';
      showDialog({ title: '保存失败', icon: 'i-error', html: '<p>无法写回本地文件。</p>', buttons: [{ id: 'ok', label: '确定', primary: true }] });
    }
    return;
  }
  const target = saveAsPath || state.path;
  if (!target) { showSaveAsDialog(); return; }
  $('#st-state').textContent = '正在保存…';
  let res;
  try {
    res = await api('/api/file', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: target, content, baseMtime: force || saveAsPath ? undefined : state.mtime })
    });
  } catch {
    $('#st-state').textContent = '保存失败';
    showDialog({ title: '保存失败', icon: 'i-error', html: '<p>无法连接到本地服务。</p>', buttons: [{ id: 'ok', label: '确定', primary: true }] });
    return;
  }
  if (res.status === 409 && res.data && res.data.error === 'conflict') {
    const r = await showDialog({
      title: '文件已变更', icon: 'i-warn',
      html: '<p>该文件在你打开之后被其他程序修改过。</p><p>要覆盖磁盘上的版本吗？</p>',
      buttons: [{ id: 'cancel', label: '取消' }, { id: 'overwrite', label: '覆盖保存', primary: true }]
    });
    if (r === 'overwrite') return saveFile({ force: true });
    $('#st-state').textContent = '已取消保存';
    return;
  }
  if (!res.data || !res.data.ok) {
    $('#st-state').textContent = '保存失败';
    showDialog({ title: '保存失败', icon: 'i-error', html: `<p>${esc((res.data && res.data.message) || '未知错误')}</p>`, buttons: [{ id: 'ok', label: '确定', primary: true }] });
    return;
  }
  state.mtime = res.data.mtime;
  state.content = content;
  if (saveAsPath) {
    state.path = res.data.path;
    state.name = state.path.split('/').pop();
    state.dir = state.path.slice(0, state.path.lastIndexOf('/')) || '/';
    $('#address').value = state.path;
    history.pushState({ path: state.path }, '', urlFor(state.path));
    loadFileTree(state.dir);
    pushRecent(state.path, state.name);
  }
  setDirty(false);
  const t = new Date();
  $('#st-state').textContent = `已保存 ${pad2(t.getHours())}:${pad2(t.getMinutes())}:${pad2(t.getSeconds())}`;
  showBalloon('已保存', `${state.name} 已写回磁盘`, 'i-info', 2600);
}

function showSaveAsDialog() {
  if (STATIC && window.FSA && FSA.supported()) { saveAsLocal(); return; }
  const def = state.path || (state.dir || state.home || '') + '/未命名.md';
  let chosen = def;
  showDialog({
    title: '另存为', icon: 'i-save', wide: false,
    html: `<div class="dlg-field"><label>保存到：</label><input type="text" id="saveas-input" value="${esc(def)}" spellcheck="false"></div>
           <p style="color:#777;margin:4px 0 0">输入本地绝对路径（仅限 .md / .markdown / .txt）。</p>`,
    buttons: [{ id: 'cancel', label: '取消' }, { id: 'save', label: '保存', primary: true }],
    onOpen(dlg) {
      const inp = $('#saveas-input', dlg);
      inp.focus(); inp.select();
      dlg.addEventListener('click', (e) => {
        if (e.target.closest('button[data-id="save"]')) chosen = inp.value;
      }, true);
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { chosen = inp.value; $('[data-id="save"]', dlg).click(); }
      });
    }
  }).then((r) => {
    if (r !== 'save') return;
    const p = normalizePath(chosen);
    if (p) saveFile({ saveAsPath: p });
  });
}

async function saveAsLocal() {
  const content = state.mode === 'read' ? state.content : $('#editor').value;
  let handle;
  try { handle = await FSA.pickSaveFile(state.name || '未命名.md'); }
  catch { return; }
  try {
    await FSA.write(handle, content);
    await FSA.saveGrant(handle, 'file');
    const f = await handle.getFile();
    state.fsa = { fileHandle: handle, dirHandle: null, relPath: handle.name };
    state.path = '/' + handle.name; state.name = handle.name; state.dir = '/';
    state.content = content; state.mtime = f.lastModified;
    $('#address').value = state.path;
    setDirty(false);
    showBalloon('已另存为', `${handle.name} 已保存到本地`, 'i-info', 2600);
  } catch {
    showDialog({ title: '保存失败', icon: 'i-error', html: '<p>无法写入本地文件。</p>', buttons: [{ id: 'ok', label: '确定', primary: true }] });
  }
}

/* ================= 模式切换 ================= */
function setMode(mode) {
  if ((mode === 'edit' || mode === 'split') && !state.path && !state.content) mode = 'read';
  state.mode = mode;
  if (mode !== 'read') {
    $('#editor').value = state.content;
  } else if (state.dirty || $('#editor').value !== state.content) {
    state.content = $('#editor').value;
  }
  updateModeUI();
  if (mode !== 'edit') renderContent(state.content, { preserveScroll: true });
  updateStats();
  if (state.find.open && state.find.query) applyFind();
  if (mode !== 'read') setTimeout(() => $('#editor').focus(), 30);
}

function updateModeUI() {
  const content = $('#content');
  content.classList.toggle('split', state.mode === 'split');
  $('#read-pane').hidden = state.mode === 'edit';
  $('#edit-pane').hidden = state.mode === 'read';
  $$('#mode-tabs button').forEach((b) => {
    b.setAttribute('aria-selected', String(b.dataset.mode === state.mode));
    b.disabled = (b.dataset.mode !== 'read' && !state.path && !state.content);
  });
  updateEditorPos();
}

const previewDebounced = debounce(() => {
  if (state.mode === 'split') {
    state.content = $('#editor').value;
    renderContent(state.content, { preserveScroll: true });
  }
}, 450);

/* ================= 查找 ================= */
function toggleFind(force) {
  const open = force !== undefined ? force : !state.find.open;
  state.find.open = open;
  $('#findbar').hidden = !open;
  $('#tb-find').classList.toggle('pressed', open);
  if (open) {
    $('#find-input').focus();
    $('#find-input').select();
    if (state.find.query) applyFind();
  } else {
    clearFindMarks();
    $('#find-count').textContent = '0 / 0';
  }
}

function clearFindMarks() {
  $$('#reader mark.find-hit, #reader mark.find-current').forEach((m) => {
    const parent = m.parentNode;
    parent.replaceChild(document.createTextNode(m.textContent), m);
    parent.normalize();
  });
  state.find.marks = [];
  state.find.index = 0;
}

function applyFind() {
  const q = $('#find-input').value;
  state.find.query = q;
  clearFindMarks();
  state.find.editMatches = [];
  if (!q) { $('#find-count').textContent = '0 / 0'; return; }

  if (state.mode === 'edit') {
    const text = $('#editor').value;
    const lower = text.toLowerCase(), ql = q.toLowerCase();
    let i = lower.indexOf(ql);
    while (i !== -1) { state.find.editMatches.push(i); i = lower.indexOf(ql, i + Math.max(1, ql.length)); }
    state.find.editIndex = 0;
    highlightEditMatch();
    return;
  }

  const reader = $('#reader');
  const walker = document.createTreeWalker(reader, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      if (!n.nodeValue.toLowerCase().includes(q.toLowerCase())) return NodeFilter.FILTER_REJECT;
      if (n.parentElement.closest('svg, script, style, .diagram-error')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  const ql = q.toLowerCase();
  for (const node of nodes) {
    const text = node.nodeValue;
    const lower = text.toLowerCase();
    const frag = document.createDocumentFragment();
    let last = 0, i = lower.indexOf(ql);
    while (i !== -1) {
      frag.appendChild(document.createTextNode(text.slice(last, i)));
      const mark = document.createElement('mark');
      mark.className = 'find-hit';
      mark.textContent = text.slice(i, i + q.length);
      frag.appendChild(mark);
      state.find.marks.push(mark);
      last = i + q.length;
      i = lower.indexOf(ql, last);
    }
    frag.appendChild(document.createTextNode(text.slice(last)));
    node.parentNode.replaceChild(frag, node);
  }
  state.find.index = 0;
  if (state.find.marks.length) focusMark(0);
  else $('#find-count').textContent = '0 / 0';
}

function focusMark(i) {
  const marks = state.find.marks;
  if (!marks.length) { $('#find-count').textContent = '0 / 0'; return; }
  state.find.index = ((i % marks.length) + marks.length) % marks.length;
  marks.forEach((m, j) => m.classList.toggle('find-current', j === state.find.index));
  marks[state.find.index].scrollIntoView({ block: 'center', behavior: 'smooth' });
  $('#find-count').textContent = `${state.find.index + 1} / ${marks.length}`;
}

function highlightEditMatch() {
  const ms = state.find.editMatches;
  const ed = $('#editor');
  if (!ms.length) { $('#find-count').textContent = '0 / 0'; return; }
  state.find.editIndex = ((state.find.editIndex % ms.length) + ms.length) % ms.length;
  const start = ms[state.find.editIndex];
  ed.focus();
  ed.setSelectionRange(start, start + state.find.query.length);
  const line = ed.value.slice(0, start).split('\n').length;
  ed.scrollTop = Math.max(0, (line - 4) * 22);
  $('#find-count').textContent = `${state.find.editIndex + 1} / ${ms.length}`;
}

function findStep(dir) {
  if (state.mode === 'edit') {
    if (!state.find.editMatches.length) applyFind();
    state.find.editIndex += dir;
    highlightEditMatch();
  } else {
    if (!state.find.marks.length) applyFind();
    focusMark(state.find.index + dir);
  }
}

/* ================= 文件树 ================= */
const dirCache = new Map();
async function fetchDir(dir) {
  if (dirCache.has(dir)) return dirCache.get(dir);
  const res = await api('/api/list?dir=' + encodeURIComponent(dir));
  const data = res.data && res.data.ok ? res.data : null;
  if (data) dirCache.set(dir, data);
  return data;
}

async function loadFileTree(dir) {
  const tree = $('#filetree');
  tree.innerHTML = '<li class="ft-loading">加载中…</li>';
  const data = await fetchDir(dir);
  $('#files-panel .side-title').innerHTML = `${icon('i-folder')}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(dir.split('/').pop() || dir)}</span>`;
  if (!data) { tree.innerHTML = '<li class="ft-loading">无法读取目录</li>'; return; }
  tree.innerHTML = '';
  if (data.parent) tree.appendChild(fileTreeRow({ name: '..', type: 'dir', path: data.parent }, true));
  for (const e of data.entries) tree.appendChild(fileTreeRow(e));
}

function fileTreeRow(entry, isUp = false) {
  const li = document.createElement('li');
  const row = document.createElement('div');
  row.className = 'ft-row' + (entry.path === state.path ? ' current' : '');
  row.title = entry.path;
  row.innerHTML = entry.type === 'dir'
    ? `<span class="ft-caret">▶</span>${icon(isUp ? 'i-up' : 'i-folder')}<span class="ft-name">${esc(entry.name)}</span>`
    : `<span class="ft-caret"></span>${icon('i-file')}<span class="ft-name">${esc(entry.name)}</span>`;
  li.appendChild(row);
  if (entry.type === 'dir' && !isUp) {
    const children = document.createElement('ul');
    children.className = 'ft-children';
    children.hidden = true;
    li.appendChild(children);
    let loaded = false;
    row.addEventListener('click', async () => {
      const open = children.hidden;
      children.hidden = !open;
      $('.ft-caret', row).textContent = open ? '▼' : '▶';
      row.querySelector('use').setAttribute('href', open ? '#i-folder-open' : '#i-folder');
      if (open && !loaded) {
        loaded = true;
        children.innerHTML = '<li class="ft-loading">加载中…</li>';
        const data = await fetchDir(entry.path);
        children.innerHTML = '';
        if (!data) { children.innerHTML = '<li class="ft-loading">无法读取</li>'; return; }
        if (!data.entries.length) children.innerHTML = '<li class="ft-loading">（空）</li>';
        for (const e of data.entries) children.appendChild(fileTreeRow(e));
      }
    });
  } else {
    row.addEventListener('click', () => {
      if (entry.type === 'dir') loadFileTree(entry.path);
      else openFile(entry.path);
    });
  }
  return li;
}

/* ================= 本地授权目录树（FSA） ================= */
async function loadLocalTree() {
  const tree = $('#filetree');
  const grants = FSA.listGrants();
  $('#files-panel .side-title').innerHTML = `${icon('i-folder')}<span>本地文件</span>`;
  tree.innerHTML = '';
  if (!grants.length) {
    tree.innerHTML = '<li class="ft-loading">尚未授权本地目录<br>用菜单「授权本地目录…」</li>';
    return;
  }
  for (const g of grants) {
    if (g.kind === 'dir') tree.appendChild(localDirRow(g.handle, g.name));
    else tree.appendChild(localFileRow(g.handle, '/' + g.name, g.name));
  }
}

function localFileRow(handle, displayPath, label) {
  const li = document.createElement('li');
  const row = document.createElement('div');
  row.className = 'ft-row';
  row.title = displayPath;
  row.innerHTML = `<span class="ft-caret"></span>${icon('i-file')}<span class="ft-name">${esc(label || handle.name)}</span>`;
  row.addEventListener('click', () => openLocalHandle(handle, displayPath));
  li.appendChild(row);
  return li;
}

function localDirRow(dirHandle, label) {
  const li = document.createElement('li');
  const row = document.createElement('div');
  row.className = 'ft-row';
  row.title = label;
  row.innerHTML = `<span class="ft-caret">▶</span>${icon('i-folder')}<span class="ft-name">${esc(label)}</span>`;
  li.appendChild(row);
  const children = document.createElement('ul');
  children.className = 'ft-children';
  children.hidden = true;
  li.appendChild(children);
  let loaded = false;
  row.addEventListener('click', async () => {
    const open = children.hidden;
    children.hidden = !open;
    $('.ft-caret', row).textContent = open ? '▼' : '▶';
    row.querySelector('use').setAttribute('href', open ? '#i-folder-open' : '#i-folder');
    if (open && !loaded) {
      loaded = true;
      children.innerHTML = '<li class="ft-loading">加载中…</li>';
      let entries;
      try { entries = await FSA.listDir(dirHandle); }
      catch { children.innerHTML = '<li class="ft-loading">无法读取（需授权）</li>'; return; }
      children.innerHTML = '';
      if (!entries.length) children.innerHTML = '<li class="ft-loading">（空）</li>';
      for (const e of entries) {
        if (e.kind === 'dir') children.appendChild(localDirRow(e.handle, e.name));
        else if (/\.(md|markdown|txt)$/i.test(e.name)) children.appendChild(localFileRow(e.handle, e.name, e.name));
      }
    }
  });
  return li;
}

async function openLocalHandle(handle, displayPath) {
  let granted = await FSA.query(handle);
  if (!granted) {
    const r = await showDialog({
      title: '需要授权访问本地文件', icon: 'i-question',
      html: `<p>本站请求打开并保存本地文件：</p><p style="font-family:monospace;word-break:break-all">${esc(handle.name)}</p>`,
      buttons: [{ id: 'grant', label: '授权并打开', primary: true }, { id: 'cancel', label: '取消' }]
    });
    if (r !== 'grant') return;
    granted = await FSA.request(handle);
    if (!granted) { showBalloon('授权被拒绝', '无法打开该文件', 'i-warn'); return; }
  }
  let data;
  try { data = await FSA.read(handle); }
  catch { showBalloon('读取失败', '无法读取该文件', 'i-error'); return; }
  const path = displayPath && displayPath.startsWith('/') ? displayPath : '/' + handle.name;
  await applyOpened(
    { path, name: data.name, dir: path.slice(0, path.length - data.name.length) || '/', content: data.content, mtime: data.lastModified },
    { push: false, fsa: { fileHandle: handle, dirHandle: null, relPath: handle.name } }
  );
}

/* ================= 对话框 / 气泡 ================= */
const dialogStack = [];
function showDialog({ title, icon: ic = 'i-info', html, buttons, onOpen }) {
  return new Promise((resolve) => {
    const root = $('#modal-root');
    const scrim = document.createElement('div');
    scrim.className = 'modal-scrim';
    const dlg = document.createElement('div');
    dlg.className = 'window dialog';
    const btnHtml = buttons.map((b) =>
      `<button type="button" data-id="${esc(b.id)}" ${b.primary ? 'class="default"' : ''}>${esc(b.label)}</button>`).join('');
    dlg.innerHTML =
      `<div class="title-bar"><div class="title-bar-text">${esc(title)}</div>` +
      `<div class="title-bar-controls"><button aria-label="Close" data-id="__close" title="关闭"></button></div></div>` +
      `<div class="window-body"><div class="dlg-content">${icon(ic, 'dlg-icon')}<div class="dlg-text">${html}</div></div>` +
      `<div class="dlg-buttons">${btnHtml}</div></div>`;
    root.append(scrim, dlg);
    const entry = { scrim, dlg, resolve };
    dialogStack.push(entry);

    const close = (id) => {
      const idx = dialogStack.indexOf(entry);
      if (idx === -1) return;
      dialogStack.splice(idx, 1);
      scrim.remove(); dlg.remove();
      resolve(id);
    };
    dlg.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-id]');
      if (btn) close(btn.dataset.id === '__close' ? 'cancel' : btn.dataset.id);
    });
    scrim.addEventListener('click', () => close('cancel'));
    const primary = $('button.default', dlg) || $('button', dlg);
    if (primary) primary.focus();
    if (onOpen) onOpen(dlg);
  });
}

function showBalloon(title, text, ic = 'i-info', timeout = 3200) {
  const root = $('#balloon-root');
  while (root.children.length >= 3) root.firstChild.remove();
  const b = document.createElement('div');
  b.className = 'balloon';
  b.innerHTML =
    `<div class="balloon-title">${icon(ic)}<span>${esc(title)}</span></div>` +
    `<div class="balloon-text">${esc(text)}</div>` +
    `<button class="balloon-close" title="关闭">✕</button>`;
  root.appendChild(b);
  const remove = () => { b.classList.add('out'); setTimeout(() => b.remove(), 260); };
  $('.balloon-close', b).addEventListener('click', remove);
  setTimeout(remove, timeout);
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    document.execCommand('copy'); ta.remove();
  }
}

function downloadSvg(svg, filename) {
  const clone = svg.cloneNode(true);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const blob = new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' });
  downloadBlob(blob, filename);
}

function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ================= 打开对话框（含浏览） ================= */
async function showOpenDialog() {
  state.browseDir = state.dir || state.home || '/';
  const recent = store.get('recent', []);
  const recentHtml = recent.length
    ? recent.map((r) => `<div class="recent-item" data-path="${esc(r.path)}" title="${esc(r.path)}">${icon('i-file')}<span>${esc(r.name)}</span><span style="color:#999;margin-left:auto;flex-shrink:0;max-width:46%;overflow:hidden;text-overflow:ellipsis">${esc(r.path)}</span></div>`).join('')
    : '<div class="recent-empty">还没有打开过文件</div>';
  let picked = state.path || '';

  const dlgPromise = showDialog({
    title: '打开文件', icon: 'i-open',
    html:
      `<div class="dlg-field"><label>路径(<u>P</u>)：</label><input type="text" id="open-path" spellcheck="false" placeholder="/Users/you/notes/README.md" value="${esc(state.path || '')}"></div>` +
      `<p class="browse-path" id="browse-path"></p><div class="browse-list" id="browse-list"></div>` +
      `<div class="recent-title">最近打开</div><div class="recent-list">${recentHtml}</div>`,
    buttons: [{ id: 'cancel', label: '取消' }, { id: 'open', label: '打开', primary: true }],
    onOpen(dlg) {
      dlg.classList.add('dialog-open');
      const inp = $('#open-path', dlg);
      inp.focus(); inp.select();
      dlg.addEventListener('click', (e) => {
        picked = inp.value;
        const ri = e.target.closest('.recent-item');
        if (ri) picked = ri.dataset.path;
      }, true);
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { picked = inp.value; $('[data-id="open"]', dlg).click(); }
      });
      $$('.recent-item', dlg).forEach((r) => {
        r.addEventListener('click', () => { inp.value = r.dataset.path; });
        r.addEventListener('dblclick', () => { picked = r.dataset.path; closeTopDialog('open'); });
      });
      renderBrowse(dlg, (path) => { picked = path; });
    }
  });
  dlgPromise.then((r) => {
    if (r === 'open' && picked.trim()) openFile(picked);
  });
}

function closeTopDialog(id) {
  const top = dialogStack[dialogStack.length - 1];
  if (top) { top.scrim.remove(); top.dlg.remove(); dialogStack.pop(); top.resolve(id); }
}

async function renderBrowse(dlg, onPick) {
  const list = $('#browse-list', dlg);
  const pathLabel = $('#browse-path', dlg);
  if (!list) return;
  pathLabel.textContent = state.browseDir;
  list.innerHTML = '<div class="ft-loading">加载中…</div>';
  const data = await fetchDir(state.browseDir);
  if (!$('#browse-list', dlg)) return;
  list.innerHTML = '';
  if (!data) { list.innerHTML = '<div class="ft-loading">无法读取该目录</div>'; return; }
  const mkRow = (entry, isUp) => {
    const row = document.createElement('div');
    row.className = 'browse-row';
    row.dataset.path = entry.path;
    row.dataset.type = entry.type;
    row.innerHTML = `${icon(isUp ? 'i-up' : entry.type === 'dir' ? 'i-folder' : 'i-file')}<span>${esc(entry.name)}</span>`;
    row.addEventListener('click', () => {
      $$('.browse-row', list).forEach((r) => r.classList.remove('selected'));
      row.classList.add('selected');
      $('#open-path', dlg).value = entry.path;
    });
    row.addEventListener('dblclick', () => {
      if (entry.type === 'dir') { state.browseDir = entry.path; dirCache.delete(entry.path); renderBrowse(dlg, onPick); }
      else { $('#open-path', dlg).value = entry.path; if (onPick) onPick(entry.path); closeTopDialog('open'); }
    });
    return row;
  };
  if (data.parent) list.appendChild(mkRow({ name: '..（上级目录）', type: 'dir', path: data.parent }, true));
  for (const e of data.entries) list.appendChild(mkRow(e));
  if (!data.entries.length && !data.parent) list.innerHTML = '<div class="ft-loading">（空目录）</div>';
}

/* ================= 图表查看器 ================= */
const lb = { scale: 1, x: 0, y: 0, svg: null, src: '', pointers: new Map(), pinchDist: 0 };

function openLightbox(svg, src, label) {
  lb.svg = svg.cloneNode(true);
  lb.src = src;
  const vb = svg.viewBox && svg.viewBox.baseVal;
  const w = (vb && vb.width) || parseFloat(svg.getAttribute('width')) || 600;
  const h = (vb && vb.height) || parseFloat(svg.getAttribute('height')) || 400;
  lb.svg.setAttribute('width', w);
  lb.svg.setAttribute('height', h);
  lb.svg.style.maxWidth = 'none';
  $('#lb-canvas').innerHTML = '';
  $('#lb-canvas').appendChild(lb.svg);
  $('#lb-title').textContent = `图表查看器 — ${label}`;
  $('#lightbox').hidden = false;
  requestAnimationFrame(() => lbFit());
}

function lbApply() {
  $('#lb-canvas').style.transform = `translate(${lb.x}px, ${lb.y}px) scale(${lb.scale})`;
  $('#lb-zoom-label').textContent = Math.round(lb.scale * 100) + '%';
}

function lbFit() {
  const stage = $('#lb-stage');
  const svg = $('#lb-canvas svg');
  if (!svg) return;
  const w = parseFloat(svg.getAttribute('width')) || 600;
  const h = parseFloat(svg.getAttribute('height')) || 400;
  const s = Math.min((stage.clientWidth - 24) / w, (stage.clientHeight - 24) / h, 3);
  lb.scale = Math.max(0.05, s);
  lb.x = (stage.clientWidth - w * lb.scale) / 2;
  lb.y = (stage.clientHeight - h * lb.scale) / 2;
  lbApply();
}

function lbZoomAt(factor, cx, cy) {
  const stage = $('#lb-stage');
  const rect = stage.getBoundingClientRect();
  const px = cx !== undefined ? cx - rect.left : stage.clientWidth / 2;
  const py = cy !== undefined ? cy - rect.top : stage.clientHeight / 2;
  const next = Math.min(12, Math.max(0.05, lb.scale * factor));
  lb.x = px - (px - lb.x) * (next / lb.scale);
  lb.y = py - (py - lb.y) * (next / lb.scale);
  lb.scale = next;
  lbApply();
}

function closeLightbox() { $('#lightbox').hidden = true; lb.pointers.clear(); }

/* ================= 菜单 / 开始菜单 ================= */
const MENUS = {
  file: [
    { label: '打开…', key: 'Ctrl+O', action: () => showOpenDialog() },
    { label: '打开本地文件…', action: () => pickLocalFile(), enabled: () => STATIC && window.FSA && FSA.supported() },
    { label: '授权本地目录…', action: () => grantLocalDir(), enabled: () => STATIC && window.FSA && FSA.supported() },
    { label: '保存', key: 'Ctrl+S', action: () => saveFile(), enabled: () => state.dirty && !!state.path },
    { label: '另存为…', action: () => showSaveAsDialog(), enabled: () => !!state.content },
    'sep',
    { label: '导出 HTML', action: exportHtml, enabled: () => !!state.content },
    { label: '打印…', key: 'Ctrl+P', action: () => window.print(), enabled: () => !!state.content },
    'sep',
    { label: '关闭文档', action: closeWindow }
  ],
  edit: [
    { label: '阅读模式', check: () => state.mode === 'read', action: () => setMode('read') },
    { label: '编辑模式', key: 'Ctrl+E', check: () => state.mode === 'edit', action: () => setMode('edit') },
    { label: '分屏模式', check: () => state.mode === 'split', action: () => setMode('split') },
    'sep',
    { label: '查找…', key: 'Ctrl+F', action: () => toggleFind(true) },
    { label: '全选', key: 'Ctrl+A', action: () => { if (state.mode !== 'read') { $('#editor').focus(); $('#editor').select(); } }, enabled: () => state.mode !== 'read' }
  ],
  view: [
    { label: '目录栏', check: () => document.body.classList.contains('sidebar-visible'), action: toggleSidebar },
    'sep',
    { label: '增大字号', key: 'Ctrl+=', action: () => stepFontSize(1) },
    { label: '减小字号', key: 'Ctrl+-', action: () => stepFontSize(-1) },
    { label: '重置字号', action: () => setFontSize(14) },
    'sep',
    { label: 'Luna 蓝', check: () => document.body.dataset.theme === 'blue', action: () => setTheme('blue') },
    { label: '橄榄绿', check: () => document.body.dataset.theme === 'olive', action: () => setTheme('olive') },
    { label: '银色', check: () => document.body.dataset.theme === 'silver', action: () => setTheme('silver') },
    'sep',
    { label: '切换全屏', action: toggleFullscreen }
  ],
  help: [
    { label: '键盘快捷键', action: showShortcuts },
    { label: '打开示例文档', action: openDemo },
    'sep',
    { label: '关于 文', action: showAbout }
  ]
};

let openMenuName = null;
function buildMenu(name) {
  const bar = $('#menubar');
  $('.menu-dropdown', bar)?.remove();
  const btn = $(`.menu-btn[data-menu="${name}"]`, bar);
  const dd = document.createElement('div');
  dd.className = 'menu-dropdown';
  dd.style.left = btn.offsetLeft + 'px';
  for (const item of MENUS[name]) {
    if (item === 'sep') { dd.appendChild(Object.assign(document.createElement('div'), { className: 'menu-sep' })); continue; }
    const div = document.createElement('div');
    const enabled = item.enabled ? item.enabled() : true;
    div.className = 'menu-item' + (enabled ? '' : ' disabled');
    const check = item.check ? (item.check() ? '✓' : '') : '';
    div.innerHTML = `<span class="mi-check">${check}</span><span class="mi-label">${esc(item.label)}</span>${item.key ? `<span class="mi-key">${esc(item.key)}</span>` : ''}`;
    if (enabled) div.addEventListener('click', () => { closeMenus(); item.action(); });
    dd.appendChild(div);
  }
  bar.appendChild(dd);
  $$('.menu-btn', bar).forEach((b) => b.classList.toggle('open', b.dataset.menu === name));
  openMenuName = name;
}

function closeMenus() {
  $('.menu-dropdown', $('#menubar'))?.remove();
  $$('.menu-btn').forEach((b) => b.classList.remove('open'));
  openMenuName = null;
}

function buildStartMenu() {
  const sm = $('#start-menu');
  const recent = store.get('recent', []).slice(0, 5);
  const recentItems = recent.map((r) =>
    `<div class="sm-item" data-open="${esc(r.path)}">${icon('i-file')}<div class="sm-txt"><div class="sm-name">${esc(r.name)}</div><div class="sm-sub">${esc(r.path)}</div></div></div>`).join('');
  sm.innerHTML =
    `<div class="sm-header">${icon('i-app', 'sm-avatar')}<span>文</span></div>` +
    `<div class="sm-columns"><div class="sm-left">` +
    `<div class="sm-item" data-act="restore">${icon('i-app')}<div class="sm-txt"><div class="sm-name">阅读器窗口</div><div class="sm-sub">回到当前文档</div></div></div>` +
    `<div class="sm-item" data-act="open">${icon('i-open')}<div class="sm-txt"><div class="sm-name">打开文件…</div><div class="sm-sub">浏览本地目录</div></div></div>` +
    ((STATIC && window.FSA && FSA.supported()) ?
      `<div class="sm-item" data-act="open-local">${icon('i-open')}<div class="sm-txt"><div class="sm-name">打开本地文件…</div><div class="sm-sub">浏览器选择文件</div></div></div>` +
      `<div class="sm-item" data-act="grant-dir">${icon('i-folder')}<div class="sm-txt"><div class="sm-name">授权本地目录…</div><div class="sm-sub">授权后可深链打开</div></div></div>` : '') +
    `<div class="sm-item" data-act="demo">${icon('i-file')}<div class="sm-txt"><div class="sm-name">示例文档</div><div class="sm-sub">功能演示与测试</div></div></div>` +
    (recentItems ? `<div class="sm-sep"></div>${recentItems}` : '') +
    `</div><div class="sm-right">` +
    `<div class="sm-item" data-act="export">${icon('i-download')}<div class="sm-txt"><div class="sm-name">导出 HTML</div></div></div>` +
    `<div class="sm-item" data-act="print">${icon('i-copy')}<div class="sm-txt"><div class="sm-name">打印…</div></div></div>` +
    `<div class="sm-item" data-act="keys">${icon('i-info')}<div class="sm-txt"><div class="sm-name">快捷键</div></div></div>` +
    `<div class="sm-sep"></div>` +
    `<div class="sm-item" data-act="about">${icon('i-app')}<div class="sm-txt"><div class="sm-name">关于</div></div></div>` +
    `</div></div>` +
    `<div class="sm-footer"><button type="button" data-act="close">${icon('i-close')}关闭文档</button></div>`;
}

function toggleStartMenu(force) {
  const sm = $('#start-menu');
  const open = force !== undefined ? force : sm.hidden;
  if (open) buildStartMenu();
  sm.hidden = !open;
  $('#start-button').classList.toggle('open', open);
}

/* ================= 窗口管理 ================= */
function defaultGeometry() {
  const w = Math.min(1180, innerWidth - 40);
  const h = innerHeight - 36 - 34;
  return { left: Math.max(0, (innerWidth - w) / 2), top: Math.max(8, (innerHeight - 36 - h) / 2), width: w, height: h };
}

function applyGeometry(g) {
  const win = $('#app-window');
  win.style.left = g.left + 'px';
  win.style.top = g.top + 'px';
  win.style.width = g.width + 'px';
  win.style.height = g.height + 'px';
}

function showWindow() {
  const win = $('#app-window');
  if (win.hidden) {
    win.hidden = false;
    if (!win.style.width) applyGeometry(defaultGeometry());
  }
  state.closed = false;
  state.minimized = false;
  $('#task-app').hidden = false;
  $('#task-app').classList.add('active');
}

function closeWindow() {
  $('#app-window').hidden = true;
  $('#task-app').hidden = true;
  state.closed = true;
  toggleStartMenu(false);
  closeMenus();
}

function toggleMinimize() {
  const win = $('#app-window');
  if (state.minimized) { showWindow(); return; }
  win.hidden = true;
  state.minimized = true;
  $('#task-app').classList.remove('active');
}

function toggleMaximize() {
  if (isMobile()) return;
  const win = $('#app-window');
  const btn = $('#btn-max');
  if (!state.maximized) {
    state.prevGeom = { left: win.offsetLeft, top: win.offsetTop, width: win.offsetWidth, height: win.offsetHeight };
    applyGeometry({ left: 0, top: 0, width: innerWidth, height: innerHeight - 36 });
    state.maximized = true;
    win.classList.add('maximized');
    btn.setAttribute('aria-label', 'Restore');
    btn.title = '还原';
  } else {
    applyGeometry(state.prevGeom || defaultGeometry());
    state.maximized = false;
    win.classList.remove('maximized');
    btn.setAttribute('aria-label', 'Maximize');
    btn.title = '最大化';
  }
}

function toggleSidebar() {
  document.body.classList.toggle('sidebar-visible');
  $('#tb-toc').classList.toggle('pressed', document.body.classList.contains('sidebar-visible'));
  store.set('sidebar', document.body.classList.contains('sidebar-visible'));
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}

/* ================= 主题 / 字号 ================= */
function setTheme(t) {
  document.body.dataset.theme = t;
  $('#theme-select').value = t;
  store.set('theme', t);
}

const FONT_STEPS = [12, 13, 14, 15, 16, 18, 20];
function setFontSize(px) {
  document.documentElement.style.setProperty('--reader-fs', px + 'px');
  $('#font-size').value = String(px);
  store.set('fontSize', px);
}
function stepFontSize(dir) {
  const cur = FONT_STEPS.indexOf(Number($('#font-size').value));
  const next = Math.min(FONT_STEPS.length - 1, Math.max(0, (cur === -1 ? 2 : cur) + dir));
  setFontSize(FONT_STEPS[next]);
}

/* ================= 导出 / 帮助 ================= */
async function exportHtml() {
  if (!state.content) return;
  let css = '';
  try { css = await (await fetch(BASE + 'style.css')).text(); } catch { css = ''; }
  const html =
    `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>${esc(state.name || 'Markdown')}</title>` +
    `<style>${css}\nbody{overflow:visible;background:#fff}#desktop{position:static;background:none}` +
    `.markdown-body{max-width:880px;margin:0 auto;padding:28px 20px}</style></head>` +
    `<body><article class="markdown-body">${$('#reader').innerHTML}</article></body></html>`;
  downloadBlob(new Blob([html], { type: 'text/html' }), (state.name || 'document').replace(/\.(md|markdown|txt)$/i, '') + '.html');
  showBalloon('已导出', 'HTML 文件已开始下载（含图表与样式）', 'i-info');
}

function showShortcuts() {
  showDialog({
    title: '键盘快捷键', icon: 'i-info',
    html: `<table style="border-collapse:collapse;width:100%;font-size:12px">
      ${[['Ctrl + O', '打开文件'], ['Ctrl + S', '保存'], ['Ctrl + E', '循环切换 阅读 → 编辑 → 分屏'], ['Ctrl + F', '查找'], ['Ctrl + = / - / 0', '增大 / 减小 / 重置字号'], ['Alt + F / E / V / H', '打开菜单'], ['Esc', '关闭菜单 / 对话框 / 查找'], ['双击标题栏', '最大化 / 还原窗口']]
        .map(([k, v]) => `<tr><td style="padding:3px 10px 3px 0;white-space:nowrap"><code style="background:#f5f4ea;border:1px solid #dcd8c8;padding:1px 5px;border-radius:2px">${k}</code></td><td style="padding:3px 0">${v}</td></tr>`).join('')}
    </table>`,
    buttons: [{ id: 'ok', label: '确定', primary: true }]
  });
}

function showAbout() {
  showDialog({
    title: '关于 文', icon: 'i-app',
    html: `<p><strong>文</strong> v1.0</p>
      <p>基于 <strong>XP.css</strong> 的本地 Markdown 阅读 / 编辑工具。</p>
      <p>渲染：marked · DOMPurify · highlight.js · mermaid<br>服务端：Node.js（无第三方依赖）</p>
      <p style="color:#777">通过 /md/{'{'}本地文件路径{'}'} 直接打开磁盘上的文档。</p>`,
    buttons: [{ id: 'ok', label: '确定', primary: true }]
  });
}

function openDemo() {
  openFile((state.cwd || '') + '/示例文档.md');
}

/* ================= 欢迎页 ================= */
function showWelcome() {
  state.path = null; state.name = ''; state.dir = ''; state.content = ''; state.dirty = false;
  $('#address').value = '';
  $('#editor').value = '';
  setDirty(false);
  $('#st-state').textContent = '就绪';
  const recent = store.get('recent', []);
  const recentHtml = recent.length
    ? `<div class="welcome-recent">${recent.slice(0, 8).map((r) => `<div class="recent-item" data-path="${esc(r.path)}" title="${esc(r.path)}">${icon('i-file')}<span>${esc(r.name)}</span><span style="color:#999;margin-left:auto;flex-shrink:0;max-width:50%;overflow:hidden;text-overflow:ellipsis">${esc(r.path)}</span></div>`).join('')}</div>`
    : '<p style="color:#999;font-style:italic">还没有打开过文件。</p>';
  $('#reader').innerHTML = `
    <div class="welcome-hero">${icon('i-app', '')}<div><h1>文</h1><p>像 Windows XP 一样阅读你的本地 Markdown 文档</p></div></div>
    <p>在地址栏输入本地文件的<strong>绝对路径</strong>即可直接打开，例如：</p>
    <code class="url-demo">open https://md.msqt.fun/md/Users/you/notes/README.md</code>
    <div class="welcome-actions">
      <button type="button" id="w-demo">${icon('i-file')}打开示例文档</button>
      <button type="button" id="w-open">${icon('i-open')}打开文件…</button>
    </div>
    <h2>最近打开</h2>${recentHtml}
    <h2>功能一览</h2>
    <ul>
      <li><strong>阅读模式（默认）</strong>：GFM 表格、任务列表、代码高亮、Mermaid 图表（XP 配色）</li>
      <li><strong>编辑模式</strong>：Ctrl+E 切换，Ctrl+S 原子写回磁盘，带外部修改冲突检测</li>
      <li><strong>目录栏</strong>：文档大纲 + 所在文件夹浏览</li>
      <li><strong>图表查看器</strong>：点击图表上的「放大」可缩放 / 拖动 / 下载 SVG</li>
      <li>支持拖放 .md 文件到窗口、导出 HTML、打印、三套 XP 主题</li>
    </ul>`;
  $('#w-demo').addEventListener('click', openDemo);
  $('#w-open').addEventListener('click', () => showOpenDialog());
  $$('#reader .recent-item').forEach((r) => r.addEventListener('click', () => openFile(r.dataset.path)));
  $('#toc').innerHTML = '<li class="toc-empty">（无标题）</li>';
  $('#filetree').innerHTML = '<li class="ft-loading">打开文件后显示</li>';
  $('#st-words').textContent = '0 字';
  updateTitles();
  updateModeUI();
  showWindow();
}

/* ================= 事件绑定 ================= */
function bindEvents() {
  // 工具栏
  $('#tb-open').addEventListener('click', () => showOpenDialog());
  $('#tb-save').addEventListener('click', () => saveFile());
  $('#tb-toc').addEventListener('click', toggleSidebar);
  $('#tb-find').addEventListener('click', () => toggleFind());
  $('#btn-go').addEventListener('click', () => { const v = $('#address').value.trim(); if (v) openFile(v); });
  $('#address').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const v = e.target.value.trim(); if (v) openFile(v); } });
  $$('#mode-tabs button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  $('#font-size').addEventListener('change', (e) => setFontSize(Number(e.target.value)));
  $('#theme-select').addEventListener('change', (e) => setTheme(e.target.value));

  // 编辑器
  const ed = $('#editor');
  ed.addEventListener('input', () => {
    if (!state.dirty) setDirty(true);
    else updateTitles();
    updateStats();
    previewDebounced();
  });
  ed.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const s = ed.selectionStart, epos = ed.selectionEnd;
      ed.setRangeText('  ', s, epos, 'end');
      ed.dispatchEvent(new Event('input'));
    }
  });
  ['keyup', 'click', 'select'].forEach((ev) => ed.addEventListener(ev, updateEditorPos));
  ed.addEventListener('scroll', () => { if (state.mode === 'edit') updateScrollProgress(); });

  // 查找
  $('#find-input').addEventListener('input', debounce(applyFind, 180));
  $('#find-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
    if (e.key === 'Escape') toggleFind(false);
  });
  $('#find-prev').addEventListener('click', () => findStep(-1));
  $('#find-next').addEventListener('click', () => findStep(1));
  $('#find-close').addEventListener('click', () => toggleFind(false));

  // 阅读滚动
  $('#read-pane').addEventListener('scroll', () => { if (state.mode !== 'edit') updateScrollProgress(); }, { passive: true });

  // 菜单栏
  $$('.menu-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (openMenuName === btn.dataset.menu) closeMenus();
      else buildMenu(btn.dataset.menu);
    });
    btn.addEventListener('mouseenter', () => { if (openMenuName && openMenuName !== btn.dataset.menu) buildMenu(btn.dataset.menu); });
  });

  // 窗口控制
  $('#btn-min').addEventListener('click', toggleMinimize);
  $('#btn-max').addEventListener('click', toggleMaximize);
  $('#btn-close').addEventListener('click', closeWindow);
  $('#task-app').addEventListener('click', () => { if (state.minimized || $('#app-window').hidden) showWindow(); else toggleMinimize(); });
  $('#title-bar').addEventListener('dblclick', (e) => { if (!e.target.closest('button')) toggleMaximize(); });

  // 标题栏拖动
  const win = $('#app-window');
  let drag = null;
  $('#title-bar').addEventListener('pointerdown', (e) => {
    if (e.target.closest('button') || state.maximized || isMobile()) return;
    drag = { x: e.clientX, y: e.clientY, left: win.offsetLeft, top: win.offsetTop };
    win.classList.add('dragging');
    e.target.setPointerCapture?.(e.pointerId);
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const g = {
      left: Math.min(Math.max(0, drag.left + e.clientX - drag.x), innerWidth - 80),
      top: Math.min(Math.max(0, drag.top + e.clientY - drag.y), innerHeight - 60),
      width: win.offsetWidth, height: win.offsetHeight
    };
    applyGeometry(g);
  });
  window.addEventListener('pointerup', () => { drag = null; win.classList.remove('dragging'); });

  // 调整大小
  let resize = null;
  $('#resize-grip').addEventListener('pointerdown', (e) => {
    if (state.maximized || isMobile()) return;
    resize = { x: e.clientX, y: e.clientY, w: win.offsetWidth, h: win.offsetHeight };
    e.target.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  });
  window.addEventListener('pointermove', (e) => {
    if (!resize) return;
    applyGeometry({
      left: win.offsetLeft, top: win.offsetTop,
      width: Math.max(320, Math.min(resize.w + e.clientX - resize.x, innerWidth - win.offsetLeft)),
      height: Math.max(220, Math.min(resize.h + e.clientY - resize.y, innerHeight - 36 - win.offsetTop))
    });
  });
  window.addEventListener('pointerup', () => { resize = null; });

  // 开始菜单 / 任务栏
  $('#start-button').addEventListener('click', (e) => { e.stopPropagation(); toggleStartMenu(); });
  $('#start-menu').addEventListener('click', (e) => {
    const item = e.target.closest('[data-act], [data-open]');
    if (!item) return;
    toggleStartMenu(false);
    if (item.dataset.open) { openFile(item.dataset.open); return; }
    const act = item.dataset.act;
    if (act === 'restore') showWindow();
    else if (act === 'open') { showWindow(); showOpenDialog(); }
    else if (act === 'open-local') { showWindow(); pickLocalFile(); }
    else if (act === 'grant-dir') { showWindow(); grantLocalDir(); }
    else if (act === 'demo') openDemo();
    else if (act === 'export') exportHtml();
    else if (act === 'print') window.print();
    else if (act === 'keys') showShortcuts();
    else if (act === 'about') showAbout();
    else if (act === 'close') closeWindow();
  });
  $('#tray-keys').addEventListener('click', showShortcuts);

  // 桌面图标
  $$('.desktop-icon').forEach((ic) => {
    ic.addEventListener('click', () => {
      $$('.desktop-icon').forEach((o) => o.classList.remove('selected'));
      ic.classList.add('selected');
    });
    ic.addEventListener('dblclick', () => {
      const act = ic.dataset.action;
      if (act === 'open') { showWindow(); showOpenDialog(); }
      else if (act === 'demo') openDemo();
      else if (act === 'about') showAbout();
    });
    ic.addEventListener('keydown', (e) => { if (e.key === 'Enter') ic.dispatchEvent(new MouseEvent('dblclick')); });
  });

  // 全局点击关闭浮层
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#menubar')) closeMenus();
    if (!e.target.closest('#start-menu') && !e.target.closest('#start-button')) toggleStartMenu(false);
    if (!e.target.closest('.desktop-icon')) $$('.desktop-icon').forEach((o) => o.classList.remove('selected'));
  });

  // 图表查看器
  $('#lb-close').addEventListener('click', closeLightbox);
  $('#lightbox').addEventListener('click', (e) => { if (e.target === $('#lightbox')) closeLightbox(); });
  $('#lb-in').addEventListener('click', () => lbZoomAt(1.25));
  $('#lb-out').addEventListener('click', () => lbZoomAt(0.8));
  $('#lb-fit').addEventListener('click', lbFit);
  $('#lb-reset').addEventListener('click', () => { lb.scale = 1; lbFit(); lb.scale = 1; lb.x = Math.max(0, ($('#lb-stage').clientWidth - parseFloat($('#lb-canvas svg').getAttribute('width'))) / 2); lb.y = 12; lbApply(); });
  $('#lb-download').addEventListener('click', () => { if (lb.svg) downloadSvg(lb.svg, (state.name || 'diagram') + '.svg'); });
  $('#lb-copy').addEventListener('click', async () => { await copyText(lb.src); showBalloon('已复制', 'Mermaid 源码已复制', 'i-info', 1800); });
  const stage = $('#lb-stage');
  stage.addEventListener('wheel', (e) => { e.preventDefault(); lbZoomAt(e.deltaY < 0 ? 1.12 : 0.89, e.clientX, e.clientY); }, { passive: false });
  stage.addEventListener('pointerdown', (e) => {
    stage.setPointerCapture(e.pointerId);
    lb.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (lb.pointers.size === 1) { lb.panStart = { x: e.clientX, y: e.clientY, ox: lb.x, oy: lb.y }; stage.classList.add('dragging'); }
    if (lb.pointers.size === 2) {
      const [a, b] = [...lb.pointers.values()];
      lb.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
  });
  stage.addEventListener('pointermove', (e) => {
    if (!lb.pointers.has(e.pointerId)) return;
    lb.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (lb.pointers.size === 2) {
      const [a, b] = [...lb.pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (lb.pinchDist > 0) lbZoomAt(dist / lb.pinchDist, (a.x + b.x) / 2, (a.y + b.y) / 2);
      lb.pinchDist = dist;
    } else if (lb.panStart) {
      lb.x = lb.panStart.ox + e.clientX - lb.panStart.x;
      lb.y = lb.panStart.oy + e.clientY - lb.panStart.y;
      lbApply();
    }
  });
  const endPointer = (e) => {
    lb.pointers.delete(e.pointerId);
    if (lb.pointers.size < 2) lb.pinchDist = 0;
    if (lb.pointers.size === 0) { lb.panStart = null; stage.classList.remove('dragging'); }
  };
  stage.addEventListener('pointerup', endPointer);
  stage.addEventListener('pointercancel', endPointer);

  // 拖放文件
  win.addEventListener('dragover', (e) => { e.preventDefault(); });
  win.addEventListener('drop', async (e) => {
    e.preventDefault();
    const item = e.dataTransfer.items && e.dataTransfer.items[0];
    // getAsFileSystemHandle 必须在事件同步阶段调用（DataTransferItem 仅事件期间有效）
    const handlePromise = (item && typeof item.getAsFileSystemHandle === 'function') ? item.getAsFileSystemHandle() : null;
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    if (!/\.(md|markdown|txt)$/i.test(file.name)) {
      showBalloon('不支持的文件', '请拖入 .md / .markdown / .txt 文件', 'i-warn');
      return;
    }
    let handle = null;
    if (handlePromise) { try { const h = await handlePromise; if (h && h.kind === 'file') handle = h; } catch { /* ignore */ } }
    if (STATIC && handle && window.FSA && FSA.supported()) {
      try {
        await FSA.saveGrant(handle, 'file');
        const data = await FSA.read(handle);
        showWindow();
        await applyOpened(
          { path: '/' + data.name, name: data.name, dir: '/', content: data.content, mtime: data.lastModified },
          { push: false, fsa: { fileHandle: handle, dirHandle: null, relPath: data.name } }
        );
        showBalloon('已载入拖放文件', `${data.name} — Ctrl+S 保存回原文件`, 'i-info', 4000);
        return;
      } catch { /* 退回 FileReader 只读模式 */ }
    }
    const reader = new FileReader();
    reader.onload = () => {
      state.path = null;
      state.name = file.name;
      state.dir = '';
      state.content = String(reader.result);
      state.fsa = null;
      $('#editor').value = state.content;
      $('#address').value = '';
      showWindow();
      renderContent(state.content).then(() => {
        setDirty(true);
        $('#st-state').textContent = '未保存的文档';
        showBalloon('已载入拖放文件', `${file.name} — 按 Ctrl+S 另存为到磁盘`, 'i-info', 4000);
      });
    };
    reader.readAsText(file);
  });

  // 快捷键
  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    if (e.key === 'Escape') {
      if (!$('#lightbox').hidden) { closeLightbox(); return; }
      if (dialogStack.length) { closeTopDialog('cancel'); return; }
      if (!$('#start-menu').hidden) { toggleStartMenu(false); return; }
      if (openMenuName) { closeMenus(); return; }
      if (state.find.open) { toggleFind(false); return; }
      return;
    }
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); if (state.dirty || !state.path) saveFile(); return; }
    if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); showWindow(); showOpenDialog(); return; }
    if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); showWindow(); toggleFind(true); return; }
    if (mod && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      setMode(state.mode === 'read' ? 'edit' : state.mode === 'edit' ? 'split' : 'read');
      return;
    }
    if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); stepFontSize(1); return; }
    if (mod && e.key === '-') { e.preventDefault(); stepFontSize(-1); return; }
    if (mod && e.key === '0') { e.preventDefault(); setFontSize(14); return; }
    if (e.altKey && !typing && ['f', 'e', 'v', 'h'].includes(e.key.toLowerCase())) {
      e.preventDefault();
      buildMenu({ f: 'file', e: 'edit', v: 'view', h: 'help' }[e.key.toLowerCase()]);
      return;
    }
  });

  // 历史导航
  window.addEventListener('popstate', () => {
    const p = pathFromLocation();
    if (p) openFile(p, { push: false });
    else showWelcome();
  });

  // 视口变化
  window.addEventListener('resize', () => {
    if (isMobile()) return;
    const win = $('#app-window');
    if (state.maximized) { applyGeometry({ left: 0, top: 0, width: innerWidth, height: innerHeight - 36 }); return; }
    if (win.hidden) return;
    applyGeometry({
      left: Math.min(win.offsetLeft, Math.max(0, innerWidth - 80)),
      top: Math.min(win.offsetTop, Math.max(0, innerHeight - 60)),
      width: Math.min(win.offsetWidth, innerWidth),
      height: Math.min(win.offsetHeight, innerHeight - 36)
    });
  });

  window.addEventListener('beforeunload', (e) => {
    if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
  });
}

/* ================= 时钟 ================= */
function tickClock() {
  const d = new Date();
  $('#tray-clock').textContent = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  $('#tray-clock').title = d.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
}

/* ================= 启动 ================= */
async function boot() {
  setTheme(store.get('theme', 'blue'));
  setFontSize(store.get('fontSize', 14));
  if (!isMobile() && store.get('sidebar', true)) document.body.classList.add('sidebar-visible');
  $('#tb-toc').classList.toggle('pressed', document.body.classList.contains('sidebar-visible'));

  bindEvents();
  tickClock();
  setInterval(tickClock, 1000);

  try {
    const meta = await api('/api/meta');
    if (meta.data && meta.data.ok) { state.home = meta.data.home; state.cwd = meta.data.cwd; }
    else STATIC = true;
  } catch { /* 服务异常时仍可显示界面 */ }

  if (STATIC && window.FSA && FSA.supported()) await FSA.init();

  const p = pathFromLocation();
  if (p) {
    // 通过 /md/{path} 深链进入时，阅读窗口默认最大化
    if (!state.maximized) toggleMaximize();
    await openFile(p, { push: false });
  } else showWelcome();
}

boot();