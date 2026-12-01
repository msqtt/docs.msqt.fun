'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const isTouch = matchMedia('(pointer: coarse)').matches;
  const isMobile = () => innerWidth <= 768 || isTouch;
  const LS_KEY = 'xp-sheets:v1';
  const E = Engine;

  /* ================= 状态 ================= */
  let wb, computed, active = 0;
  let anchor = { r: 0, c: 0 };
  let focusPt = { r: 0, c: 0 };
  let sel = { r0: 0, c0: 0, r1: 0, c1: 0 };
  let editing = null;               // {r,c,src:'cell'|'bar'}
  let clip = null;                  // {matrix,w,h,cut,sheet,r0,c0,tsv}
  let undoStack = [], redoStack = [];
  let zoom = 1, showFormulas = false, showGridlines = true;
  let paneVisible = !isMobile();
  let tds = [], thCols = [], thRows = [];
  let saveTimer = null, toastTimer = null;
  let menuOpen = null;
  let confirmResolve = null;
  let colorTarget = null;
  let lastCutMark = null;

  const sheet = () => wb.sheets[active];
  const rn = (r, c) => E.refName(r, c);
  function focusGrid() {
    if (isMobile()) $('gridWrap').focus({ preventScroll: true });
    else $('gridInput').focus({ preventScroll: true });
  }
  const rowH = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--row-h')) || 22;
  const colW = c => (sheet().widths[c] || 80) * zoom;
  const cellRaw = (r, c, s = sheet()) => s.cells[rn(r, c)]?.v ?? '';
  const cellFmt = (r, c, s = sheet()) => s.cells[rn(r, c)]?.f || {};
  const val = (r, c) => computed.sheets[active].get(r, c);

  /* ================= 工作簿 ================= */
  function newSheet(name) {
    return { name, cells: {}, rows: 100, cols: 26, widths: {} };
  }
  function seedWorkbook() {
    const s1 = newSheet('销售数据');
    const head = ['月份', '产品', '地区', '数量', '单价', '销售额', '成本', '利润'];
    head.forEach((h, c) => s1.cells[rn(0, c)] = { v: h, f: { b: 1, bg: '#dce6f1', al: 'center' } });
    const rows = [
      ['1月', '键盘', '华东', 120, 199, 14400], ['1月', '鼠标', '华北', 260, 89, 12300],
      ['2月', '显示器', '华南', 45, 1299, 41200], ['2月', '耳机', '华东', 180, 299, 33600],
      ['3月', '键盘', '华北', 150, 199, 18100], ['3月', '显示器', '华东', 60, 1299, 55400],
      ['4月', '鼠标', '华南', 320, 89, 15200], ['4月', '耳机', '华北', 140, 299, 26100],
      ['5月', '键盘', '华南', 200, 199, 24300], ['5月', '显示器', '华北', 38, 1299, 35100],
      ['6月', '鼠标', '华东', 410, 89, 19800], ['6月', '耳机', '华南', 230, 299, 42900],
    ];
    rows.forEach((row, i) => {
      const r = i + 1;
      s1.cells[rn(r, 0)] = { v: row[0] }; s1.cells[rn(r, 1)] = { v: row[1] }; s1.cells[rn(r, 2)] = { v: row[2] };
      s1.cells[rn(r, 3)] = { v: String(row[3]) }; s1.cells[rn(r, 4)] = { v: String(row[4]), f: { fmt: 'cny' } };
      s1.cells[rn(r, 5)] = { v: `=D${r + 1}*E${r + 1}`, f: { fmt: 'cny' } };
      s1.cells[rn(r, 6)] = { v: String(row[5]), f: { fmt: 'cny' } };
      s1.cells[rn(r, 7)] = { v: `=F${r + 1}-G${r + 1}`, f: { fmt: 'cny' } };
    });
    s1.cells['A14'] = { v: '合计', f: { b: 1 } };
    [['D', 'sum'], ['F', 'sum'], ['G', 'sum'], ['H', 'sum']].forEach(([col]) => {
      s1.cells[col + '14'] = { v: `=SUM(${col}2:${col}13)`, f: { b: 1, fmt: col === 'D' ? 'int' : 'cny', bg: '#f2f2dc' } };
    });
    s1.widths = { 0: 64, 1: 80, 2: 64, 3: 64, 4: 90, 5: 110, 6: 110, 7: 110 };

    const s2 = newSheet('汇总分析');
    s2.cells['A1'] = { v: '指标', f: { b: 1, bg: '#dce6f1' } };
    s2.cells['B1'] = { v: '数值', f: { b: 1, bg: '#dce6f1' } };
    const metrics = [
      ['总销售额', '=SUM(销售数据!F2:F13)', 'cny'],
      ['总利润', '=SUM(销售数据!H2:H13)', 'cny'],
      ['平均单笔销售额', '=AVERAGE(销售数据!F2:F13)', 'cny'],
      ['最大单笔销售额', '=MAX(销售数据!F2:F13)', 'cny'],
      ['订单笔数', '=COUNT(销售数据!D2:D13)', 'int'],
      ['整体利润率', '=B3/B2', 'pct2'],
      ['华东销售额', '=SUMIF(销售数据!C2:C13,"华东",销售数据!F2:F13)', 'cny'],
      ['键盘总销量', '=SUMIF(销售数据!B2:B13,"键盘",销售数据!D2:D13)', 'int'],
      ['显示器销售额', '=SUMIF(销售数据!B2:B13,"显示器",销售数据!F2:F13)', 'cny'],
      ['销售额标准差', '=STDEV(销售数据!F2:F13)', 'num'],
    ];
    metrics.forEach(([name, formula, fmt], i) => {
      const r = i + 1;
      s2.cells[rn(r, 0)] = { v: name };
      s2.cells[rn(r, 1)] = { v: formula, f: { fmt } };
    });
    s2.widths = { 0: 150, 1: 140 };
    return { name: '工作簿1', sheets: [s1, s2], active: 0 };
  }
  function validWorkbook(w) {
    return w && Array.isArray(w.sheets) && w.sheets.length &&
      w.sheets.every(s => s && typeof s.name === 'string' && s.cells && typeof s.cells === 'object');
  }
  function normalizeWorkbook(w) {
    w.sheets.forEach(s => {
      s.rows = Math.max(20, s.rows || 100); s.cols = Math.max(8, s.cols || 26);
      s.widths = s.widths || {};
      for (const k of Object.keys(s.cells)) {
        const c = s.cells[k];
        if (!c || (c.v === undefined && !c.f)) { delete s.cells[k]; continue; }
        c.v = String(c.v ?? '');
      }
    });
    w.name = w.name || '工作簿1';
    return w;
  }
  function load() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) { const w = JSON.parse(raw); if (validWorkbook(w)) return normalizeWorkbook(w); }
    } catch (e) { /* 损坏数据回退到示例 */ }
    return seedWorkbook();
  }
  function save(manual) {
    try {
      wb.active = active;
      localStorage.setItem(LS_KEY, JSON.stringify(wb));
      const t = new Date();
      $('saveState').textContent = `已保存 ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}`;
      if (manual) toast('工作簿已保存到浏览器本地存储');
    } catch (e) {
      $('saveState').textContent = '保存失败（空间不足）';
      if (manual) toast('保存失败：浏览器存储空间不足');
    }
  }
  function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(() => save(false), 500); }

  /* ================= 撤销 / 重做 ================= */
  function pushUndo() {
    undoStack.push(JSON.stringify({ sheets: wb.sheets, active, name: wb.name }));
    if (undoStack.length > 100) undoStack.shift();
    redoStack.length = 0;
  }
  function restoreSnapshot(json) {
    const s = JSON.parse(json);
    wb.sheets = s.sheets; wb.name = s.name;
    active = Math.min(s.active, wb.sheets.length - 1);
    afterStructuralChange();
  }
  function undo() {
    if (!undoStack.length) return;
    redoStack.push(JSON.stringify({ sheets: wb.sheets, active, name: wb.name }));
    restoreSnapshot(undoStack.pop());
    setStatus('已撤销');
  }
  function redo() {
    if (!redoStack.length) return;
    undoStack.push(JSON.stringify({ sheets: wb.sheets, active, name: wb.name }));
    restoreSnapshot(redoStack.pop());
    setStatus('已重做');
  }
  function mutate(fn) { pushUndo(); fn(); afterChange(); }

  /* ================= 计算与渲染 ================= */
  function recompute() { computed = E.computeWorkbook(wb); }
  function afterChange() { recompute(); renderValues(); updateSelectionUI(); updateToolbar(); scheduleSave(); }
  function afterStructuralChange() { recompute(); renderGrid(); renderTabs(); updateSelectionUI(); updateToolbar(); updateTitle(); scheduleSave(); }

  function renderGrid() {
    const s = sheet();
    const table = $('grid');
    table.classList.toggle('no-lines', !showGridlines);
    let html = '<colgroup><col style="width:' + (isMobile() ? 38 : 42) * zoom + 'px">';
    for (let c = 0; c < s.cols; c++) html += `<col style="width:${colW(c)}px">`;
    html += '</colgroup><thead><tr><th class="corner" data-corner="1"></th>';
    for (let c = 0; c < s.cols; c++) html += `<th data-c="${c}">${E.colName(c)}<div class="col-resize" data-c="${c}"></div></th>`;
    html += '</tr></thead><tbody>';
    for (let r = 0; r < s.rows; r++) {
      html += `<tr><th data-r="${r}">${r + 1}</th>`;
      for (let c = 0; c < s.cols; c++) html += `<td data-r="${r}" data-c="${c}"></td>`;
      html += '</tr>';
    }
    html += '</tbody>';
    table.innerHTML = html;
    tds = [];
    const bodyRows = table.tBodies[0].rows;
    for (let r = 0; r < s.rows; r++) {
      tds[r] = [];
      for (let c = 0; c < s.cols; c++) tds[r][c] = bodyRows[r].cells[c + 1];
    }
    thCols = [...table.tHead.rows[0].cells].slice(1);
    thRows = [...bodyRows].map(tr => tr.cells[0]);
    renderValues();
  }

  function renderValues() {
    const s = sheet();
    for (let r = 0; r < s.rows; r++) for (let c = 0; c < s.cols; c++) {
      const td = tds[r]?.[c]; if (!td) continue;
      const raw = cellRaw(r, c), f = cellFmt(r, c);
      const isFormula = typeof raw === 'string' && raw.startsWith('=');
      let text, v = null;
      if (showFormulas && isFormula) { text = raw; td.className = 'formula-view'; }
      else {
        v = val(r, c);
        text = E.formatValue(v, f.fmt);
        td.className = '';
        if (E.isErr(v)) td.classList.add('err');
        else if (typeof v === 'number') td.classList.add('num');
      }
      td.textContent = text;
      td.style.fontWeight = f.b ? 'bold' : '';
      td.style.fontStyle = f.i ? 'italic' : '';
      td.style.textDecoration = f.u ? 'underline' : '';
      td.style.color = f.color || '';
      td.style.background = f.bg || '';
      if (f.al) td.style.textAlign = f.al;
      else td.style.textAlign = '';
      td.title = isFormula && !showFormulas ? raw : '';
    }
    updateSelectionUI();
  }

  function updateSelectionUI() {
    const s = sheet();
    const { r0, c0, r1, c1 } = sel;
    for (let r = 0; r < s.rows; r++) for (let c = 0; c < s.cols; c++) {
      const td = tds[r]?.[c]; if (!td) continue;
      const inSel = r >= r0 && r <= r1 && c >= c0 && c <= c1;
      td.classList.toggle('sel', inSel && !(r === anchor.r && c === anchor.c));
      td.classList.toggle('anchor', r === anchor.r && c === anchor.c);
      if (inSel && cellFmt(r, c).bg) td.style.background = cellFmt(r, c).bg;
    }
    thCols.forEach((th, c) => th.classList.toggle('hl', c >= c0 && c <= c1));
    thRows.forEach((th, r) => th.classList.toggle('hl', r >= r0 && r <= r1));
    $('nameBox').value = r0 === r1 && c0 === c1 ? rn(anchor.r, anchor.c) : `${rn(r0, c0)}:${rn(r1, c1)}`;
    if (!editing) $('formulaInput').value = cellRaw(anchor.r, anchor.c);
    positionFillHandle();
    updateStats();
    markCut();
  }

  function positionFillHandle() {
    const td = tds[sel.r1]?.[sel.c1];
    const h = $('fillHandle');
    if (!td) { h.style.display = 'none'; return; }
    h.style.display = 'block';
    const size = isMobile() ? 20 : 8;
    h.style.left = td.offsetLeft + td.offsetWidth - size / 2 - 1 + 'px';
    h.style.top = td.offsetTop + td.offsetHeight - size / 2 - 1 + 'px';
  }

  function markCut() {
    document.querySelectorAll('td.cut-src').forEach(td => td.classList.remove('cut-src'));
    if (clip?.cut && clip.sheet === active) {
      for (let r = clip.r0; r < clip.r0 + clip.h; r++) for (let c = clip.c0; c < clip.c0 + clip.w; c++)
        tds[r]?.[c]?.classList.add('cut-src');
    }
  }

  function scrollIntoView(r, c) {
    const td = tds[r]?.[c]; if (!td) return;
    const wrap = $('gridWrap');
    const hh = 26 * zoom, rw = (isMobile() ? 38 : 42) * zoom;
    const top = td.offsetTop, left = td.offsetLeft;
    if (top - hh < wrap.scrollTop) wrap.scrollTop = top - hh;
    else if (top + rowH() > wrap.scrollTop + wrap.clientHeight) wrap.scrollTop = top + rowH() - wrap.clientHeight;
    if (left - rw < wrap.scrollLeft) wrap.scrollLeft = left - rw;
    else if (left + td.offsetWidth > wrap.scrollLeft + wrap.clientWidth) wrap.scrollLeft = left + td.offsetWidth - wrap.clientWidth;
  }

  /* ================= 选区 ================= */
  function normSel(a, b) { return { r0: Math.min(a.r, b.r), c0: Math.min(a.c, b.c), r1: Math.max(a.r, b.r), c1: Math.max(a.c, b.c) }; }
  function setSel(r, c, extend) {
    if (extend) { focusPt = { r, c }; }
    else { anchor = { r, c }; focusPt = { r, c }; }
    sel = normSel(anchor, focusPt);
    updateSelectionUI();
  }
  function selectRect(r0, c0, r1, c1) {
    anchor = { r: r0, c: c0 };
    focusPt = { r: r1, c: c1 };
    sel = normSel(anchor, focusPt);
    updateSelectionUI();
  }
  function moveSel(dr, dc, extend) {
    const s = sheet();
    const base = extend ? focusPt : anchor;
    const r = Math.max(0, Math.min(s.rows - 1, base.r + dr));
    const c = Math.max(0, Math.min(s.cols - 1, base.c + dc));
    if (extend) { focusPt = { r, c }; }
    else { anchor = { r, c }; focusPt = { r, c }; }
    sel = normSel(anchor, focusPt);
    updateSelectionUI(); scrollIntoView(r, c);
  }

  /* ================= 编辑 ================= */
  function startEdit(r, c, initial, src) {
    if (editing) commitEdit(null);
    editing = { r, c, src: src || (isMobile() ? 'bar' : 'cell') };
    const raw = initial !== undefined ? initial : cellRaw(r, c);
    $('formulaBar').classList.add('editing');
    $('formulaInput').value = raw;
    if (editing.src === 'cell') {
      const td = tds[r][c], ed = $('cellEditor');
      ed.hidden = false;
      ed.style.left = td.offsetLeft + 'px';
      ed.style.top = td.offsetTop + 'px';
      ed.style.width = Math.max(td.offsetWidth, 120) + 'px';
      ed.style.height = td.offsetHeight + 'px';
      ed.value = raw;
      ed.focus();
      ed.setSelectionRange(ed.value.length, ed.value.length);
    } else {
      $('cellEditor').hidden = true;
      $('formulaInput').focus();
      const fi = $('formulaInput');
      fi.setSelectionRange(fi.value.length, fi.value.length);
    }
    acUpdate();
    updateToolbar();
  }
  function editorValue() {
    return editing?.src === 'cell' ? $('cellEditor').value : $('formulaInput').value;
  }
  function commitEdit(move) {
    if (!editing) return;
    const { r, c } = editing;
    const v = editorValue();
    const old = cellRaw(r, c);
    editing = null;
    acHide(); $('fnHint').hidden = true;
    $('cellEditor').hidden = true;
    $('formulaBar').classList.remove('editing');
    if (v !== old) mutate(() => setRaw(r, c, v));
    else { $('formulaInput').value = cellRaw(anchor.r, anchor.c); }
    if (move === 'down') moveSel(1, 0, false);
    else if (move === 'right') moveSel(0, 1, false);
    else if (move === 'up') moveSel(-1, 0, false);
    else updateSelectionUI();
    $('gridWrap').focus({ preventScroll: true });
  }
  function cancelEdit() {
    if (!editing) return;
    editing = null;
    acHide(); $('fnHint').hidden = true;
    $('cellEditor').hidden = true;
    $('formulaBar').classList.remove('editing');
    $('formulaInput').value = cellRaw(anchor.r, anchor.c);
    $('gridWrap').focus({ preventScroll: true });
  }
  function setRaw(r, c, v, s = sheet()) {
    const key = rn(r, c);
    if (v === '' || v == null) {
      if (s.cells[key]?.f && Object.keys(s.cells[key].f).length) s.cells[key] = { v: '', f: s.cells[key].f };
      else delete s.cells[key];
    } else {
      s.cells[key] = { ...(s.cells[key] || {}), v: String(v) };
    }
  }
  function insertRefIntoEditor(ref) {
    const input = editing.src === 'cell' ? $('cellEditor') : $('formulaInput');
    const pos = input.selectionStart ?? input.value.length;
    const v = input.value;
    const before = v.slice(0, pos), after = v.slice(pos);
    const needOp = before !== '' && !/[=+\-*/^&(,:<>]$/.test(before.trim());
    const ins = (needOp ? '+' : '') + ref;
    input.value = before + ins + after;
    const np = pos + ins.length;
    input.setSelectionRange(np, np);
    input.focus();
    syncEditors(input);
  }
  function syncEditors(from) {
    if (!editing) return;
    if (from === $('cellEditor')) $('formulaInput').value = from.value;
    else if (editing.src === 'cell') $('cellEditor').value = from.value;
  }

  /* ================= 公式补全与用法提示 ================= */
  const FN_NAMES = Object.keys(E.FN_META).sort();
  let acItems = [], acIdx = 0, acToken = null;
  const activeInput = () => editing ? (editing.src === 'cell' ? $('cellEditor') : $('formulaInput')) : null;
  function acHide() { $('fnSuggest').hidden = true; acItems = []; acToken = null; }
  function acPlace(el, inp, above) {
    const r = inp.getBoundingClientRect();
    el.hidden = false;
    const w = Math.min(Math.max(r.width, 280), innerWidth - 16);
    el.style.width = w + 'px';
    el.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
    const h = el.offsetHeight;
    let top = above ? r.top - h - 4 : r.bottom + 4;
    if (top + h > innerHeight - 8) top = r.top - h - 4;
    if (top < 8) top = Math.min(r.bottom + 4, innerHeight - h - 8);
    el.style.top = Math.max(8, top) + 'px';
  }
  function fnCallBefore(before) {
    let depth = 0, commas = 0, i = before.length - 1;
    for (; i >= 0; i--) {
      const ch = before[i];
      if (ch === ')') depth++;
      else if (ch === '(') { if (!depth) break; depth--; }
      else if (ch === ',' && !depth) commas++;
    }
    if (i < 1) return null;
    const nm = /([A-Za-z_][A-Za-z0-9_.]*)\s*$/.exec(before.slice(0, i));
    if (!nm) return null;
    const meta = E.FN_META[nm[1].toUpperCase()];
    return meta ? { name: nm[1].toUpperCase(), meta, arg: commas } : null;
  }
  function acUpdate() {
    const inp = activeInput();
    if (!inp) { acHide(); $('fnHint').hidden = true; return; }
    const v = inp.value, caret = inp.selectionStart || 0;
    if (!v.startsWith('=')) { acHide(); $('fnHint').hidden = true; return; }
    const before = v.slice(0, caret);
    const tm = /([A-Za-z_][A-Za-z0-9_.]*)$/.exec(before);
    const prevCh = tm ? before[before.length - tm[1].length - 1] : before[before.length - 1];
    if (tm && (prevCh === undefined || '=(),+-*/^&<>: '.includes(prevCh))) {
      const tok = tm[1].toUpperCase();
      acItems = FN_NAMES.filter(n => n.startsWith(tok) && n !== tok).slice(0, 9);
      if (acToken !== tm[1]) acIdx = 0;
      acToken = tm[1];
      if (acIdx >= acItems.length) acIdx = 0;
    } else { acItems = []; acToken = null; }
    const box = $('fnSuggest');
    if (acItems.length) {
      box.innerHTML = '';
      acItems.forEach((n, i) => {
        const row = document.createElement('div');
        row.className = 'row' + (i === acIdx ? ' active' : '');
        const b = document.createElement('b'); b.textContent = n;
        const sp = document.createElement('span'); sp.className = 'sig'; sp.textContent = E.FN_META[n][0];
        row.append(b, sp);
        row.addEventListener('pointerdown', ev => { ev.preventDefault(); acAccept(i); });
        box.appendChild(row);
      });
      acPlace(box, inp, false);
    } else box.hidden = true;
    const call = fnCallBefore(before);
    const hint = $('fnHint');
    if (call) {
      const params = call.meta[0].slice(call.meta[0].indexOf('(') + 1, -1).split(',').map(x => x.trim());
      const cur = Math.min(call.arg, params.length - 1);
      hint.innerHTML = '';
      const t = document.createElement('div');
      const nb = document.createElement('b'); nb.textContent = call.name + ' ';
      t.appendChild(nb);
      params.forEach((p, i) => {
        const sp = document.createElement('span');
        if (i === cur) sp.className = 'cur';
        sp.textContent = p;
        t.appendChild(sp);
        if (i < params.length - 1) t.appendChild(document.createTextNode(', '));
      });
      const d = document.createElement('div'); d.className = 'desc'; d.textContent = call.meta[1];
      hint.append(t, d);
      acPlace(hint, inp, true);
    } else hint.hidden = true;
  }
  function acAccept(i) {
    const inp = activeInput();
    if (!inp || !acToken || !acItems.length) return;
    const name = acItems[i == null ? acIdx : i];
    const caret = inp.selectionStart || 0;
    const start = caret - acToken.length;
    inp.value = inp.value.slice(0, start) + name + '(' + inp.value.slice(caret);
    const pos = start + name.length + 1;
    inp.focus();
    inp.setSelectionRange(pos, pos);
    syncEditors(inp);
    acUpdate();
  }
  function acKey(e) {
    if (!$('fnSuggest').hidden && acItems.length) {
      if (e.key === 'ArrowDown') { acIdx = (acIdx + 1) % acItems.length; acUpdate(); e.preventDefault(); e.stopPropagation(); return true; }
      if (e.key === 'ArrowUp') { acIdx = (acIdx + acItems.length - 1) % acItems.length; acUpdate(); e.preventDefault(); e.stopPropagation(); return true; }
      if (e.key === 'Tab' || e.key === 'Enter') { acAccept(); e.preventDefault(); e.stopPropagation(); return true; }
      if (e.key === 'Escape') { acHide(); e.preventDefault(); e.stopPropagation(); return true; }
    }
    return false;
  }

  /* ================= 剪贴板 ================= */
  function selMatrix(raw) {
    const m = [];
    for (let r = sel.r0; r <= sel.r1; r++) {
      const row = [];
      for (let c = sel.c0; c <= sel.c1; c++) row.push(raw ? cellRaw(r, c) : val(r, c));
      m.push(row);
    }
    return m;
  }
  function matrixToTSV(m) {
    return m.map(row => row.map(v => {
      const s = E.isErr(v) ? v.err : (v === '' || v == null ? '' : String(typeof v === 'number' ? E.fmtGeneral(v) : v));
      return /[\t\n"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join('\t')).join('\n');
  }
  function copySel(cut) {
    const rawM = selMatrix(true);
    const tsv = matrixToTSV(selMatrix(false));
    clip = { matrix: rawM, w: sel.c1 - sel.c0 + 1, h: sel.r1 - sel.r0 + 1, cut, sheet: active, r0: sel.r0, c0: sel.c0, tsv, fmts: [] };
    for (let r = sel.r0; r <= sel.r1; r++) { const row = []; for (let c = sel.c0; c <= sel.c1; c++) row.push(cellFmt(r, c)); clip.fmts.push(row); }
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(tsv).catch(() => {});
    setStatus(cut ? '已剪切 ' + $('nameBox').value : '已复制 ' + $('nameBox').value);
    markCut();
  }
  function parseTSV(text) {
    const rows = []; let row = [], cur = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
        else cur += ch;
      } else if (ch === '"' && cur === '') inQ = true;
      else if (ch === '\t') { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); rows.push(row); row = []; cur = '';
      } else cur += ch;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    while (rows.length && rows[rows.length - 1].every(v => v === '')) rows.pop();
    return rows;
  }
  async function paste() {
    let matrix = null, fmts = null, fromInternal = false;
    let sysText = null;
    try { sysText = await navigator.clipboard.readText(); } catch (e) { /* 无权限时用内部剪贴板 */ }
    if (clip && (sysText == null || sysText === clip.tsv || sysText === '')) {
      matrix = clip.matrix; fmts = clip.fmts; fromInternal = true;
    } else if (sysText) {
      matrix = parseTSV(sysText);
    }
    if (!matrix || !matrix.length) { setStatus('剪贴板为空'); return; }
    const dr = anchor.r - (fromInternal ? clip.r0 : 0);
    const dc = anchor.c - (fromInternal ? clip.c0 : 0);
    const cutInfo = fromInternal && clip.cut ? { ...clip } : null;
    mutate(() => {
      const s = sheet();
      matrix.forEach((row, i) => row.forEach((v, j) => {
        const r = anchor.r + i, c = anchor.c + j;
        if (r >= s.rows || c >= s.cols) return;
        let raw = v;
        if (typeof raw === 'string' && raw.startsWith('=') && (dr || dc)) raw = E.adjustFormula(raw, dr, dc);
        setRaw(r, c, raw);
        if (fmts?.[i]?.[j] && Object.keys(fmts[i][j]).length) s.cells[rn(r, c)] = { ...(s.cells[rn(r, c)] || { v: '' }), f: { ...fmts[i][j] } };
      }));
      if (cutInfo && cutInfo.sheet === active) {
        for (let r = cutInfo.r0; r < cutInfo.r0 + cutInfo.h; r++)
          for (let c = cutInfo.c0; c < cutInfo.c0 + cutInfo.w; c++) {
            const overlap = r >= anchor.r && r < anchor.r + matrix.length && c >= anchor.c && c < anchor.c + (matrix[0]?.length || 0);
            if (!overlap) setRaw(r, c, '');
          }
      }
    });
    if (cutInfo) { clip = null; markCut(); }
    selectRect(anchor.r, anchor.c, anchor.r + matrix.length - 1, anchor.c + (matrix[0]?.length || 1) - 1);
    setStatus('已粘贴');
  }
  function clearSel() {
    mutate(() => {
      for (let r = sel.r0; r <= sel.r1; r++) for (let c = sel.c0; c <= sel.c1; c++) setRaw(r, c, '');
    });
    setStatus('已清除内容');
  }

  /* ================= 填充 ================= */
  function fillFrom(srcRect, dstRect) {
    mutate(() => {
      const s = sheet();
      const sw = srcRect.c1 - srcRect.c0 + 1, sh = srcRect.r1 - srcRect.r0 + 1;
      for (let r = dstRect.r0; r <= dstRect.r1; r++) for (let c = dstRect.c0; c <= dstRect.c1; c++) {
        if (r >= srcRect.r0 && r <= srcRect.r1 && c >= srcRect.c0 && c <= srcRect.c1) continue;
        const sr = srcRect.r0 + ((r - srcRect.r0) % sh + sh) % sh;
        const sc = srcRect.c0 + ((c - srcRect.c0) % sw + sw) % sw;
        let raw = cellRaw(sr, sc);
        if (typeof raw === 'string' && raw.startsWith('=')) raw = E.adjustFormula(raw, r - sr, c - sc);
        setRaw(r, c, raw);
        const f = cellFmt(sr, sc);
        if (Object.keys(f).length) s.cells[rn(r, c)] = { ...(s.cells[rn(r, c)] || { v: '' }), f: { ...f } };
      }
    });
  }

  /* ================= 格式 ================= */
  function applyFmt(patch, toggleKey) {
    mutate(() => {
      const s = sheet();
      const base = cellFmt(anchor.r, anchor.c);
      const turnOff = toggleKey && base[toggleKey];
      for (let r = sel.r0; r <= sel.r1; r++) for (let c = sel.c0; c <= sel.c1; c++) {
        const key = rn(r, c);
        const cur = s.cells[key] || { v: '' };
        const f = { ...(cur.f || {}) };
        if (turnOff) delete f[toggleKey];
        else Object.assign(f, patch);
        if (patch.al || patch.fmt) for (const k of ['al', 'fmt']) if (!(k in patch)) delete f[k];
        s.cells[key] = { ...cur, f };
        if (s.cells[key].v === '' && !Object.keys(f).length) delete s.cells[key];
      }
    });
  }
  function setNumberFmt(fmt) {
    mutate(() => {
      const s = sheet();
      for (let r = sel.r0; r <= sel.r1; r++) for (let c = sel.c0; c <= sel.c1; c++) {
        const key = rn(r, c), cur = s.cells[key] || { v: '' };
        const f = { ...(cur.f || {}) };
        if (fmt === 'general') delete f.fmt; else f.fmt = fmt;
        s.cells[key] = { ...cur, f };
        if (s.cells[key].v === '' && !Object.keys(f).length) delete s.cells[key];
      }
    });
  }

  /* ================= 统计 ================= */
  function selValues() {
    const out = [];
    for (let r = sel.r0; r <= sel.r1; r++) for (let c = sel.c0; c <= sel.c1; c++) out.push(val(r, c));
    return out;
  }
  function updateStats() {
    const vs = selValues();
    const nonEmpty = vs.filter(v => v !== '' && v != null);
    const nums = vs.filter(v => typeof v === 'number' && isFinite(v));
    const n = nums.length;
    const sum = nums.reduce((a, b) => a + b, 0);
    const avg = n ? sum / n : null;
    const sorted = [...nums].sort((a, b) => a - b);
    const med = n ? (n % 2 ? sorted[n >> 1] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2) : null;
    const std = n > 1 ? Math.sqrt(nums.reduce((s, x) => s + (x - avg) ** 2, 0) / (n - 1)) : null;
    const f = x => x == null ? '—' : E.fmtGeneral(Math.round(x * 1e6) / 1e6);
    $('stRange').textContent = $('nameBox').value;
    $('stCount').textContent = nonEmpty.length;
    $('stNum').textContent = n;
    $('stSum').textContent = f(n ? sum : null);
    $('stAvg').textContent = f(avg);
    $('stMin').textContent = f(n ? sorted[0] : null);
    $('stMax').textContent = f(n ? sorted[n - 1] : null);
    $('stMed').textContent = f(med);
    $('stStd').textContent = f(std);
    $('selStats').textContent = n ? `求和=${f(sum)}  平均=${f(avg)}  计数=${nonEmpty.length}` : `计数=${nonEmpty.length}`;
  }

  /* ================= 排序 / 查找 ================= */
  function usedRange(s = sheet()) {
    let r1 = 0, c1 = 0;
    for (const key of Object.keys(s.cells)) {
      const p = E.parseRef(key);
      if (p && s.cells[key].v !== '') { r1 = Math.max(r1, p.r); c1 = Math.max(c1, p.c); }
    }
    return { r0: 0, c0: 0, r1, c1 };
  }
  function sortRange(rect, keyCol, dir, hasHeader) {
    const start = hasHeader ? rect.r0 + 1 : rect.r0;
    if (start > rect.r1) return;
    mutate(() => {
      const s = sheet();
      const rows = [];
      for (let r = start; r <= rect.r1; r++) {
        const cells = [];
        for (let c = rect.c0; c <= rect.c1; c++) cells.push(s.cells[rn(r, c)] || null);
        rows.push({ cells, key: val(r, keyCol) });
      }
      rows.sort((a, b) => {
        const x = a.key, y = b.key;
        const xn = typeof x === 'number', yn = typeof y === 'number';
        let cmp;
        if (xn && yn) cmp = x - y;
        else if (x === '' || x == null) cmp = 1;
        else if (y === '' || y == null) cmp = -1;
        else cmp = String(x).localeCompare(String(y), 'zh-CN');
        return dir === 'desc' ? -cmp : cmp;
      });
      rows.forEach((row, i) => {
        const r = start + i;
        for (let c = rect.c0; c <= rect.c1; c++) {
          const cell = row.cells[c - rect.c0];
          if (cell) s.cells[rn(r, c)] = cell; else delete s.cells[rn(r, c)];
        }
      });
    });
    setStatus(`已按 ${E.colName(keyCol)} 列${dir === 'desc' ? '降序' : '升序'}排序`);
  }
  function quickSort(dir) {
    let rect = { ...sel };
    if (rect.r0 === rect.r1 && rect.c0 === rect.c1) {
      const u = usedRange();
      rect = { r0: 0, c0: 0, r1: u.r1, c1: u.c1 };
      while (rect.r1 > rect.r0 && typeof cellRaw(rect.r1, anchor.c) === 'string' && cellRaw(rect.r1, anchor.c).startsWith('=')) rect.r1--;
    }
    const hasHeader = typeof val(rect.r0, rect.c0) === 'string' && isNaN(Number(val(rect.r0, rect.c0)));
    sortRange(rect, anchor.c >= rect.c0 && anchor.c <= rect.c1 ? anchor.c : rect.c0, dir, hasHeader);
    selectRect(rect.r0, rect.c0, rect.r1, rect.c1);
  }
  function findNext(from) {
    const q = $('findWhat').value;
    if (!q) return null;
    const cs = $('findCase').checked;
    const needle = cs ? q : q.toLowerCase();
    const s = sheet();
    const start = from || { r: anchor.r, c: anchor.c + 1 };
    for (let i = 0; i < s.rows * s.cols; i++) {
      const r = (start.r + Math.floor((start.c + i) / s.cols)) % s.rows;
      const c = (start.c + i) % s.cols;
      const raw = cellRaw(r, c);
      const hay = cs ? raw : raw.toLowerCase();
      const disp = E.formatValue(val(r, c), cellFmt(r, c).fmt);
      if (hay.includes(needle) || (cs ? disp : disp.toLowerCase()).includes(needle)) {
        selectRect(r, c, r, c); scrollIntoView(r, c);
        $('findMsg').textContent = `找到：${rn(r, c)}`;
        return { r, c };
      }
    }
    $('findMsg').textContent = '未找到匹配项';
    return null;
  }
  function replaceOne() {
    const q = $('findWhat').value; if (!q) return;
    const cs = $('findCase').checked;
    const raw = cellRaw(anchor.r, anchor.c);
    const hay = cs ? raw : raw.toLowerCase();
    if (hay.includes(cs ? q : q.toLowerCase())) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), cs ? '' : 'i');
      mutate(() => setRaw(anchor.r, anchor.c, raw.replace(rx, $('replaceWith').value)));
      $('findMsg').textContent = `已替换 ${rn(anchor.r, anchor.c)}`;
    }
    findNext({ r: anchor.r, c: anchor.c + 1 });
  }
  function replaceAll() {
    const q = $('findWhat').value; if (!q) return;
    const cs = $('findCase').checked;
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), cs ? 'g' : 'gi');
    let count = 0;
    mutate(() => {
      const s = sheet();
      for (const key of Object.keys(s.cells)) {
        const v = s.cells[key].v;
        if (typeof v === 'string' && rx.test(v)) { rx.lastIndex = 0; s.cells[key].v = v.replace(rx, $('replaceWith').value); count++; }
        rx.lastIndex = 0;
      }
    });
    $('findMsg').textContent = `已替换 ${count} 处`;
  }

  /* ================= 行列操作 ================= */
  function shiftCrossRefs(formula, sheetName, axis, index, delta) {
    return formula.replace(/('(?:[^']|'')+'|[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)!(\$?[A-Za-z]{1,3}\$?[1-9][0-9]*)/g, (m, sn, ref) => {
      const name = sn.replace(/^'|'$/g, '');
      if (name.toLowerCase() !== sheetName.toLowerCase()) return m;
      const shifted = E.shiftFormula('=' + ref, axis, index, delta).slice(1);
      return sn + '!' + shifted;
    });
  }
  function insertRowCol(axis, index) {
    mutate(() => {
      const s = sheet();
      const cells = {};
      for (const [key, cell] of Object.entries(s.cells)) {
        const p = E.parseRef(key);
        let raw = cell.v;
        if (typeof raw === 'string' && raw.startsWith('=')) raw = E.shiftFormula(raw, axis, index, 1);
        const np = { ...p };
        if (axis === 'row' && p.r >= index) np.r++;
        if (axis === 'col' && p.c >= index) np.c++;
        cells[rn(np.r, np.c)] = { ...cell, v: raw };
      }
      s.cells = cells;
      if (axis === 'row') { s.rows++; const w = {}; for (const [k, v] of Object.entries(s.widths)) w[k] = v; s.widths = w; }
      else {
        s.cols++;
        const w = {};
        for (const [k, v] of Object.entries(s.widths)) { const ki = +k; w[ki >= index ? ki + 1 : ki] = v; }
        s.widths = w;
      }
      wb.sheets.forEach((os, i) => {
        if (i === active) return;
        for (const cell of Object.values(os.cells)) {
          if (typeof cell.v === 'string' && cell.v.startsWith('=')) cell.v = shiftCrossRefs(cell.v, s.name, axis, index, 1);
        }
      });
    });
    afterStructuralChange();
  }
  function deleteRowCol(axis, index) {
    mutate(() => {
      const s = sheet();
      const cells = {};
      for (const [key, cell] of Object.entries(s.cells)) {
        const p = E.parseRef(key);
        if ((axis === 'row' && p.r === index) || (axis === 'col' && p.c === index)) continue;
        let raw = cell.v;
        if (typeof raw === 'string' && raw.startsWith('=')) raw = E.shiftFormula(raw, axis, index, -1);
        const np = { ...p };
        if (axis === 'row' && p.r > index) np.r--;
        if (axis === 'col' && p.c > index) np.c--;
        cells[rn(np.r, np.c)] = { ...cell, v: raw };
      }
      s.cells = cells;
      if (axis === 'row') s.rows = Math.max(20, s.rows - 1);
      else {
        s.cols = Math.max(8, s.cols - 1);
        const w = {};
        for (const [k, v] of Object.entries(s.widths)) { const ki = +k; if (ki !== index) w[ki > index ? ki - 1 : ki] = v; }
        s.widths = w;
      }
      wb.sheets.forEach((os, i) => {
        if (i === active) return;
        for (const cell of Object.values(os.cells)) {
          if (typeof cell.v === 'string' && cell.v.startsWith('=')) cell.v = shiftCrossRefs(cell.v, s.name, axis, index, -1);
        }
      });
    });
    afterStructuralChange();
  }

  /* ================= 工作表 ================= */
  function renderTabs() {
    const tabs = $('sheetTabs');
    tabs.innerHTML = '';
    wb.sheets.forEach((s, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.role = 'tab';
      b.textContent = s.name;
      b.setAttribute('aria-selected', i === active ? 'true' : 'false');
      b.dataset.idx = i;
      b.addEventListener('click', () => switchSheet(i));
      b.addEventListener('dblclick', () => renameSheet(i, b));
      b.addEventListener('contextmenu', e => {
        e.preventDefault();
        showCtx(e.clientX, e.clientY, [
          { label: '重命名', act: () => renameSheet(i, b) },
          { label: '删除工作表', act: () => deleteSheet(i) },
        ]);
      });
      tabs.appendChild(b);
    });
  }
  function switchSheet(i) {
    if (editing) commitEdit(null);
    active = i;
    anchor = { r: 0, c: 0 }; focusPt = { r: 0, c: 0 }; sel = { r0: 0, c0: 0, r1: 0, c1: 0 };
    recompute(); renderGrid(); updateTabSelection(); updateSelectionUI(); updateToolbar(); scheduleSave();
    $('gridWrap').scrollTop = 0; $('gridWrap').scrollLeft = 0;
  }
  function updateTabSelection() {
    [...$('sheetTabs').children].forEach((b, idx) => {
      if (b.tagName === 'BUTTON') b.setAttribute('aria-selected', idx === active ? 'true' : 'false');
    });
  }
  function addSheet() {
    mutate(() => {
      let n = wb.sheets.length + 1;
      while (wb.sheets.some(s => s.name === 'Sheet' + n)) n++;
      wb.sheets.push(newSheet('Sheet' + n));
    });
    renderTabs();
    switchSheet(wb.sheets.length - 1);
  }
  function renameSheet(i, btn) {
    const input = document.createElement('input');
    input.type = 'text'; input.value = wb.sheets[i].name;
    btn.replaceWith(input);
    input.focus(); input.select();
    const done = ok => {
      const name = input.value.trim();
      if (ok && name && !wb.sheets.some((s, j) => j !== i && s.name === name)) {
        mutate(() => {
          const old = wb.sheets[i].name;
          wb.sheets[i].name = name;
          wb.sheets.forEach((s, j) => {
            if (j === i) return;
            for (const cell of Object.values(s.cells)) {
              if (typeof cell.v === 'string' && cell.v.startsWith('='))
                cell.v = cell.v.replace(new RegExp('(' + old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')!', 'g'), name + '!');
            }
          });
        });
      } else if (ok && name) toast('工作表名称重复或无效');
      renderTabs(); updateTitle();
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); e.stopPropagation(); });
    input.addEventListener('blur', () => done(true));
  }
  async function deleteSheet(i) {
    if (wb.sheets.length === 1) { toast('至少保留一个工作表'); return; }
    const ok = await confirmBox(`确定删除工作表“${wb.sheets[i].name}”吗？此操作可撤销。`, '删除工作表');
    if (!ok) return;
    mutate(() => { wb.sheets.splice(i, 1); active = Math.min(active, wb.sheets.length - 1); });
    afterStructuralChange();
  }
  function updateTitle() {
    const t = `${wb.name} - XP 表格`;
    $('wbTitle').textContent = t;
    $('taskBtnLabel').textContent = t;
    document.title = t;
  }

  /* ================= 导入 / 导出 ================= */
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function csvEscape(v) {
    const s = E.isErr(v) ? v.err : (v === '' || v == null ? '' : String(typeof v === 'number' ? E.fmtGeneral(v) : v));
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function csvText() {
    const u = usedRange();
    const lines = [];
    for (let r = 0; r <= u.r1; r++) {
      const row = [];
      for (let c = 0; c <= u.c1; c++) row.push(csvEscape(val(r, c)));
      lines.push(row.join(','));
    }
    return '﻿' + lines.join('\r\n');
  }
  function exportCSV() {
    download(new Blob([csvText()], { type: 'text/csv;charset=utf-8' }), sheet().name + '.csv');
    setStatus('已导出 CSV'); toast('CSV 已导出（当前工作表）');
  }
  function buildXLSXBuf() {
    const out = XLSX.utils.book_new();
    wb.sheets.forEach((s, si) => {
      const ws = {};
      let maxR = 0, maxC = 0;
      for (const [key, cell] of Object.entries(s.cells)) {
        const p = E.parseRef(key); if (!p || cell.v === '') continue;
        maxR = Math.max(maxR, p.r); maxC = Math.max(maxC, p.c);
        const cv = computed.sheets[si].get(p.r, p.c);
        const raw = cell.v;
        if (typeof raw === 'string' && raw.startsWith('=')) {
          ws[key] = typeof cv === 'number' ? { t: 'n', v: cv, f: raw.slice(1) } : { t: 's', v: E.formatValue(cv), f: raw.slice(1) };
        } else if (typeof cv === 'number') ws[key] = { t: 'n', v: cv };
        else if (typeof cv === 'boolean') ws[key] = { t: 'b', v: cv };
        else ws[key] = { t: 's', v: String(cv) };
      }
      ws['!ref'] = `A1:${rn(Math.max(maxR, 0), Math.max(maxC, 0))}`;
      ws['!cols'] = Array.from({ length: maxC + 1 }, (_, c) => ({ wpx: s.widths[c] || 80 }));
      XLSX.utils.book_append_sheet(out, ws, s.name.slice(0, 31));
    });
    return XLSX.write(out, { bookType: 'xlsx', type: 'array' });
  }
  function exportXLSX() {
    download(new Blob([buildXLSXBuf()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), wb.name + '.xlsx');
    setStatus('已导出 XLSX'); toast('XLSX 已导出（含公式）');
  }
  function exportJSON() {
    wb.active = active;
    download(new Blob([JSON.stringify({ app: 'xp-sheets', version: 1, workbook: wb }, null, 1)], { type: 'application/json' }), wb.name + '.xp.json');
    toast('JSON 备份已导出');
  }
  function parseCSV(text) {
    const rows = []; let row = [], cur = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
        else cur += ch;
      } else if (ch === '"' && cur === '') inQ = true;
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); rows.push(row); row = []; cur = '';
      } else cur += ch;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    while (rows.length && rows[rows.length - 1].every(v => v === '')) rows.pop();
    return rows;
  }
  function matrixToSheet(name, matrix) {
    const s = newSheet(name);
    s.rows = Math.max(100, matrix.length + 10);
    s.cols = Math.max(26, ...matrix.map(r => r.length)) ;
    matrix.forEach((row, r) => row.forEach((v, c) => { if (v !== '') s.cells[rn(r, c)] = { v: String(v) }; }));
    return s;
  }
  function workbookFromXLSX(buf, base) {
    const book = XLSX.read(buf, { type: 'array' });
    const w = { name: base, sheets: [], active: 0 };
    book.SheetNames.forEach(name => {
      const ws = book.Sheets[name];
      const s = newSheet(name);
      if (ws['!ref']) {
        const range = XLSX.utils.decode_range(ws['!ref']);
        s.rows = Math.max(100, range.e.r + 11);
        s.cols = Math.max(26, range.e.c + 6);
        for (let r = range.s.r; r <= range.e.r; r++) for (let c = range.s.c; c <= range.e.c; c++) {
          const cell = ws[rn(r, c)];
          if (!cell) continue;
          let v;
          if (cell.f) v = '=' + cell.f;
          else if (cell.t === 'd') v = new Date(cell.v).toISOString().slice(0, 10);
          else v = cell.v;
          if (v !== undefined && v !== '') s.cells[rn(r, c)] = { v: String(v) };
        }
      }
      w.sheets.push(s);
    });
    if (!w.sheets.length) throw new Error('empty');
    return w;
  }
  async function importFile(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    const base = file.name.replace(/\.[^.]+$/, '');
    try {
      if (ext === 'json') {
        const data = JSON.parse(await file.text());
        const w = data.workbook || data;
        if (!validWorkbook(w)) throw new Error('bad');
        pushUndo();
        wb = normalizeWorkbook(w);
        active = Math.min(w.active || 0, wb.sheets.length - 1);
        afterStructuralChange();
        toast(`已导入工作簿“${wb.name}”`);
      } else if (ext === 'xlsx' || ext === 'xls') {
        pushUndo();
        wb = workbookFromXLSX(await file.arrayBuffer(), base);
        active = 0;
        afterStructuralChange();
        toast(`已导入 XLSX：${wb.sheets.length} 个工作表`);
      } else {
        let text = await file.text();
        if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
        const matrix = ext === 'tsv' || (text.split('\n')[0].includes('\t') && !text.split('\n')[0].includes(',')) ? parseTSV(text) : parseCSV(text);
        if (!matrix.length) throw new Error('empty');
        pushUndo();
        let name = base, n = 1;
        while (wb.sheets.some(s => s.name === name)) name = base + '_' + (++n);
        wb.sheets.push(matrixToSheet(name.slice(0, 31), matrix));
        active = wb.sheets.length - 1;
        afterStructuralChange();
        toast(`已导入“${name}”（${matrix.length} 行）`);
      }
      save(false);
    } catch (e) {
      toast('导入失败：文件格式无法识别');
    }
    $('fileInput').value = '';
  }
  async function newWorkbook() {
    const ok = await confirmBox('新建将清空当前工作簿（已自动保存的内容会被覆盖）。确定新建吗？', '新建工作簿');
    if (!ok) return;
    pushUndo();
    wb = { name: '工作簿1', sheets: [newSheet('Sheet1')], active: 0 };
    active = 0; anchor = { r: 0, c: 0 }; sel = { r0: 0, c0: 0, r1: 0, c1: 0 };
    afterStructuralChange(); save(false);
    toast('已新建空白工作簿');
  }

  /* ================= 服务器文件（/sheets/{path} 深链） ================= */
  const BASE = location.pathname.match(/^\/docs\.msqt\.fun\//) ? '/docs.msqt.fun/' : '/';
  let STATIC = location.hostname.endsWith('github.io');
  let serverFile = null;
  let svDir = null, svParent = null, svSel = null;
  function svApplyStaticUI() {
    document.querySelectorAll('[data-act="open-server"], [data-act="save-server"]').forEach(li => { li.style.display = 'none'; });
  }
  function svNormalize(p) {
    if (typeof p !== 'string') return null;
    p = p.trim();
    if (!p) return null;
    p = p.replace(/\/{2,}/g, '/');
    if (!p.startsWith('/')) p = '/' + p;
    return p;
  }
  function svUrlFor(p) {
    return BASE + 'sheets' + p.split('/').map(encodeURIComponent).join('/');
  }
  function b64ToBytes(b64) {
    const bin = atob(b64);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  function bytesToB64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  async function openServerPath(raw) {
    const p = svNormalize(raw);
    if (!p) { toast('缺少有效的文件路径'); return false; }
    setStatus('正在打开服务器文件…');
    let data = null;
    if (!STATIC) {
      try {
        const res = await fetch('/api/sheet?path=' + encodeURIComponent(p));
        const j = await res.json().catch(() => null);
        if (j && j.ok) data = j;
        else if (j && !j.ok) { setStatus('打开失败'); toast('打开失败：' + (j.message || '未知错误')); return false; }
        else STATIC = true;
      } catch { STATIC = true; }
    }
    if (STATIC) {
      svApplyStaticUI();
      try {
        const res = await fetch(BASE + p.replace(/^\//, ''));
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const buf = new Uint8Array(await res.arrayBuffer());
        const name = p.split('/').pop() || p;
        data = { ok: true, path: p, name, ext: '.' + name.split('.').pop().toLowerCase(), base64: bytesToB64(buf), mtime: 0 };
      } catch (e) {
        setStatus('打开失败');
        toast('静态部署只能打开仓库内的文件，无法读取本地磁盘路径');
        return false;
      }
    }
    if (!data) { setStatus('打开失败'); toast('打开失败'); return false; }
    try {
      const base = data.name.replace(/\.[^.]+$/, '');
      const bytes = b64ToBytes(data.base64);
      pushUndo();
      if (data.ext === '.xlsx' || data.ext === '.xls') {
        wb = workbookFromXLSX(bytes.buffer, base);
      } else {
        let text = new TextDecoder('utf-8').decode(bytes);
        if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
        const matrix = data.ext === '.tsv' || (text.split('\n')[0].includes('\t') && !text.split('\n')[0].includes(',')) ? parseTSV(text) : parseCSV(text);
        wb = { name: base, sheets: [matrixToSheet(base.slice(0, 31) || 'Sheet1', matrix)], active: 0 };
      }
      active = 0; anchor = { r: 0, c: 0 }; sel = { r0: 0, c0: 0, r1: 0, c1: 0 };
      serverFile = { path: data.path, name: data.name, ext: data.ext, mtime: data.mtime };
      afterStructuralChange();
      history.replaceState(null, '', svUrlFor(data.path));
      setStatus(`已打开 ${data.path}`);
      toast(`已打开“${data.name}”`);
      save(false);
      return true;
    } catch (e) {
      setStatus('打开失败'); toast('打开失败：文件格式无法识别'); return false;
    }
  }
  function tsvText() {
    const u = usedRange();
    const lines = [];
    for (let r = 0; r <= u.r1; r++) {
      const row = [];
      for (let c = 0; c <= u.c1; c++) {
        const v = val(r, c);
        row.push(String(E.isErr(v) ? v.err : (v === '' || v == null ? '' : v)).replace(/[\t\r\n]+/g, ' '));
      }
      lines.push(row.join('\t'));
    }
    return lines.join('\r\n');
  }
  async function saveServer() {
    if (!serverFile) { save(true); return; }
    if (STATIC) {
      save(false);
      toast('GitHub Pages 为只读静态部署：已保存到浏览器，写回磁盘请用导出或本地服务');
      return;
    }
    const ext = serverFile.ext;
    let bytes;
    if (ext === '.csv') bytes = new TextEncoder().encode(csvText());
    else if (ext === '.tsv') bytes = new TextEncoder().encode(tsvText());
    else bytes = new Uint8Array(buildXLSXBuf());
    const body = { path: serverFile.path, base64: bytesToB64(bytes), baseMtime: serverFile.mtime };
    setStatus('正在保存到磁盘…');
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const res = await fetch('/api/sheet', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const data = await res.json();
        if (data.ok) {
          serverFile.mtime = data.mtime;
          setStatus(`已保存到 ${serverFile.path}`);
          toast('已保存到磁盘');
          return;
        }
        if (data.error === 'conflict' && attempt === 0) {
          const ok = await confirmBox('文件在磁盘上已被其他程序修改。要用当前内容覆盖吗？', '保存冲突');
          if (ok) { delete body.baseMtime; continue; }
        }
        setStatus('保存失败'); toast('保存失败：' + (data.message || '未知错误'));
        return;
      }
    } catch (e) {
      setStatus('保存失败'); toast('保存失败：' + e.message);
    }
  }
  async function svBrowse(dir) {
    let data;
    try {
      const res = await fetch('/api/list?kind=sheet&dir=' + encodeURIComponent(dir || ''));
      data = await res.json();
    } catch (e) { data = { ok: false, message: e.message }; }
    if (!data.ok) { $('svMsg').textContent = data.message || '无法读取目录'; return; }
    svDir = data.dir; svParent = data.parent; svSel = null;
    $('svPath').value = data.dir;
    $('svUp').disabled = !data.parent;
    const list = $('svList');
    list.innerHTML = '';
    data.entries.forEach(en => {
      const row = document.createElement('div');
      row.className = 'sv-row' + (en.type === 'dir' ? ' dir' : '');
      row.textContent = (en.type === 'dir' ? '📁 ' : '📄 ') + en.name;
      row.addEventListener('click', () => {
        if (en.type === 'dir') { svBrowse(en.path); return; }
        svSel = en.path;
        list.querySelectorAll('.sv-row').forEach(r => r.classList.remove('sel'));
        row.classList.add('sel');
        $('svMsg').textContent = en.path;
      });
      row.addEventListener('dblclick', () => { if (en.type === 'file') svOpen(en.path); });
      list.appendChild(row);
    });
    $('svMsg').textContent = `${data.entries.length} 项 · 单击选中，双击打开`;
  }
  async function svOpen(p) {
    if (await openServerPath(p)) closeDialog('serverDialog');
  }
  function openServerDialog() {
    const start = serverFile ? serverFile.path.replace(/\/[^/]+$/, '') : null;
    openDialog('serverDialog');
    svBrowse(start);
    setTimeout(() => $('svPath').focus(), 40);
  }

  /* ================= 对话框 / 菜单 / 提示 ================= */
  function openDialog(id) {
    closeMenus();
    $('scrim').hidden = false;
    $(id).hidden = false;
    const d = $(id);
    d.style.left = '50%'; d.style.top = '44%'; d.style.transform = 'translate(-50%,-50%)';
    const focusable = d.querySelector('input[type=text], select, button.default');
    if (focusable) setTimeout(() => focusable.focus(), 30);
  }
  function closeDialog(id) {
    $(id).hidden = true;
    if (![...document.querySelectorAll('.dialog')].some(d => !d.hidden)) $('scrim').hidden = true;
    $('gridWrap').focus({ preventScroll: true });
  }
  function closeAllDialogs() {
    document.querySelectorAll('.dialog').forEach(d => d.hidden = true);
    $('scrim').hidden = true;
  }
  function confirmBox(msg, title) {
    $('confirmMsg').textContent = msg;
    $('confirmTitle').textContent = title || '确认';
    openDialog('confirmDialog');
    return new Promise(res => { confirmResolve = res; });
  }
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }
  function setStatus(msg) { $('statusMsg').textContent = msg; }
  function closeMenus() {
    document.querySelectorAll('.menu.open').forEach(m => m.classList.remove('open'));
    menuOpen = null;
  }
  /* fixed 定位 escapes 菜单栏 overflow 裁剪；贴近视口边缘时翻转/收拢 */
  function openMenu(menu) {
    closeMenus();
    menu.classList.add('open');
    menuOpen = menu;
    const pop = menu.querySelector('.menu-pop');
    const r = menu.querySelector('.menu-title').getBoundingClientRect();
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    const x = Math.max(2, Math.min(r.left, vw - pw - 2));
    let y = r.bottom + 1;
    if (y + ph > vh - 2) y = Math.max(2, r.top - ph - 1);
    pop.style.left = x + 'px';
    pop.style.top = y + 'px';
  }
  function showCtx(x, y, items) {
    const m = $('ctxMenu');
    m.innerHTML = '';
    items.forEach(it => {
      const li = document.createElement('li');
      if (it.sep) { li.className = 'sep'; }
      else {
        li.innerHTML = `<span>${it.label}</span>` + (it.sc ? `<span class="sc">${it.sc}</span>` : '');
        li.addEventListener('click', () => { m.hidden = true; it.act(); });
      }
      m.appendChild(li);
    });
    m.hidden = false;
    const w = m.offsetWidth, h = m.offsetHeight;
    m.style.left = Math.min(x, innerWidth - w - 4) + 'px';
    m.style.top = Math.min(y, innerHeight - h - 4) + 'px';
  }

  /* ================= 图表 ================= */
  function chartData() {
    const m = [];
    for (let r = sel.r0; r <= sel.r1; r++) { const row = []; for (let c = sel.c0; c <= sel.c1; c++) row.push(val(r, c)); m.push(row); }
    return ChartXP.extract(m);
  }
  function renderChart() {
    const type = document.querySelector('input[name=chartType]:checked').value;
    const { labels, series } = chartData();
    $('chartRangeLabel').textContent = `${sheet().name}!${$('nameBox').value}`;
    ChartXP.draw($('chartCanvas'), { type, title: $('chartTitle').value, labels, series });
  }
  function openChart() {
    if (sel.r0 === sel.r1 && sel.c0 === sel.c1) {
      const u = usedRange();
      selectRect(0, 0, Math.min(u.r1, 30), Math.min(u.c1, 8));
    }
    openDialog('chartDialog');
    renderChart();
  }

  /* ================= 数据透视表 ================= */
  const AGG_CN = { sum: '求和', count: '计数', avg: '平均值', max: '最大值', min: '最小值' };
  function pvSrcIdx() { return Math.max(0, wb.sheets.findIndex(s => s.name === $('pvSheet').value)); }
  function pvParseRange() {
    const m = /^([A-Z]+[0-9]+):([A-Z]+[0-9]+)$/i.exec($('pvRange').value.trim());
    if (!m) return null;
    const a = E.parseRef(m[1].toUpperCase()), b = E.parseRef(m[2].toUpperCase());
    if (!a || !b) return null;
    return { r0: Math.min(a.r, b.r), c0: Math.min(a.c, b.c), r1: Math.max(a.r, b.r), c1: Math.max(a.c, b.c) };
  }
  function pvFields() {
    const rect = pvParseRange();
    if (!rect) return null;
    const si = pvSrcIdx();
    const get = computed.sheets[si].get;
    const fields = [];
    for (let c = rect.c0; c <= rect.c1; c++) {
      const h = get(rect.r0, c);
      fields.push({ c, name: typeof h === 'string' && h !== '' ? h : E.colName(c) + ' 列' });
    }
    return { rect, fields, get, s: wb.sheets[si] };
  }
  function pvSel(id) { return [...$(id).selectedOptions].map(o => +o.value); }
  function pvFillFields(keep) {
    const f = pvFields();
    const prev = keep ? { row: pvSel('pvRow'), col: pvSel('pvCol'), val: pvSel('pvVal') } : null;
    ['pvRow', 'pvCol', 'pvVal'].forEach(id => { $(id).innerHTML = ''; });
    if (!f) return;
    f.fields.forEach(fd => {
      ['pvRow', 'pvCol', 'pvVal'].forEach(id => {
        const o = document.createElement('option');
        o.value = fd.c; o.textContent = fd.name;
        $(id).appendChild(o);
      });
    });
    const setSel = (id, vals) => { [...$(id).options].forEach(o => { o.selected = vals.includes(+o.value); }); };
    if (prev) {
      setSel('pvRow', prev.row);
      setSel('pvCol', prev.col);
      setSel('pvVal', prev.val);
    } else {
      setSel('pvRow', [f.rect.c0]);
      let vc = f.rect.c0;
      for (let c = f.rect.c0; c <= f.rect.c1; c++) if (typeof f.get(f.rect.r0 + 1, c) === 'number') { vc = c; break; }
      setSel('pvVal', [vc]);
      setSel('pvCol', []);
    }
    if (!pvSel('pvRow').length) setSel('pvRow', [f.rect.c0]);
    if (!pvSel('pvVal').length) setSel('pvVal', [f.rect.c0]);
  }
  function pvDef() {
    const f = pvFields();
    if (!f || f.rect.r1 <= f.rect.r0) return null;
    const { rect } = f;
    const rows = pvSel('pvRow'), cols = pvSel('pvCol'), vals = pvSel('pvVal');
    const inR = c => c >= rect.c0 && c <= rect.c1;
    if (!rows.length || !vals.length || !rows.every(inR) || !vals.every(inR) || !cols.every(inR)) return null;
    return { src: f.s.name, r0: rect.r0, c0: rect.c0, r1: rect.r1, c1: rect.c1, rows, cols, vals, agg: $('pvAgg').value, totals: $('pvTotals').checked };
  }
  /* 兼容旧版单字段透视定义 */
  function pvNorm(def) {
    if (def.rows) return def;
    return Object.assign({}, def, { rows: [def.row], cols: def.col === -1 || def.col == null ? [] : [def.col], vals: [def.val] });
  }
  function buildPivot(def0) {
    const def = pvNorm(def0);
    const si = wb.sheets.findIndex(s => s.name === def.src);
    if (si < 0) return null;
    const get = computed.sheets[si].get;
    const cmp = (x, y) => {
      const xn = typeof x === 'number', yn = typeof y === 'number';
      if (xn && yn) return x - y;
      if (x === '' || x == null) return 1;
      if (y === '' || y == null) return -1;
      return String(x).localeCompare(String(y), 'zh-CN');
    };
    const cmpTuple = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const c = cmp(a[i], b[i]); if (c) return c; } return 0; };
    const fieldName = c => { const h = get(def.r0, c); return typeof h === 'string' && h !== '' ? h : E.colName(c) + ' 列'; };
    const keyOf = v => v === '' || v == null ? '（空白）' : (typeof v === 'number' ? v : String(v));
    const rmap = new Map(), cset = new Set();
    let n = 0;
    for (let r = def.r0 + 1; r <= def.r1; r++) {
      const rt = def.rows.map(c => keyOf(get(r, c)));
      const ct = def.cols.map(c => keyOf(get(r, c)));
      n++;
      const rk = JSON.stringify(rt);
      const ck = def.cols.length ? ct.join(' / ') : '_';
      if (def.cols.length) cset.add(ck);
      if (!rmap.has(rk)) rmap.set(rk, { tuple: rt, vals: new Map() });
      const rowM = rmap.get(rk).vals;
      let arr = rowM.get(ck);
      if (!arr) { arr = def.vals.map(() => ({ sum: 0, cnt: 0, nonEmpty: 0, min: Infinity, max: -Infinity })); rowM.set(ck, arr); }
      def.vals.forEach((vc, vi) => {
        const v = get(r, vc), a = arr[vi];
        if (v !== '' && v != null) a.nonEmpty++;
        if (typeof v === 'number') { a.sum += v; a.cnt++; a.min = Math.min(a.min, v); a.max = Math.max(a.max, v); }
      });
    }
    const rowKeys = [...rmap.keys()].sort((a, b) => cmpTuple(JSON.parse(a), JSON.parse(b)));
    const colKeys = def.cols.length ? [...cset].sort(cmp) : [];
    const pick = (a, vi) => {
      if (!a) return null;
      if (def.agg === 'count') return a.nonEmpty;
      if (!a.cnt) return null;
      if (def.agg === 'avg') return a.sum / a.cnt;
      if (def.agg === 'max') return a.max;
      if (def.agg === 'min') return a.min;
      return a.sum;
    };
    const combine = list => {
      const t = def.vals.map(() => ({ sum: 0, cnt: 0, nonEmpty: 0, min: Infinity, max: -Infinity }));
      list.forEach(arr => { if (!arr) return; arr.forEach((a, vi) => { const x = t[vi]; x.sum += a.sum; x.cnt += a.cnt; x.nonEmpty += a.nonEmpty; x.min = Math.min(x.min, a.min); x.max = Math.max(x.max, a.max); }); });
      return t.some(x => x.cnt || x.nonEmpty) ? t : null;
    };
    const hasCol = def.cols.length > 0;
    const multiVal = def.vals.length > 1;
    const cellsFor = arr => (arr || def.vals.map(() => null)).map((a, vi) => pick(a, vi));
    const head = [
      ...def.rows.map(fieldName),
      ...(hasCol ? colKeys.flatMap(ck => def.vals.map(vc => multiVal ? ck + ' · ' + fieldName(vc) : ck)) : def.vals.map(vc => AGG_CN[def.agg] + '项:' + fieldName(vc))),
      ...(def.totals && !multiVal ? ['总计'] : []),
    ];
    const rows = rowKeys.map(rk => {
      const e = rmap.get(rk);
      const vals = hasCol ? colKeys.flatMap(ck => cellsFor(e.vals.get(ck))) : cellsFor(e.vals.get('_'));
      const tot = def.totals && !multiVal ? [pick(combine([...e.vals.values()]), 0)] : [];
      return [...e.tuple, ...vals, ...tot];
    });
    if (def.totals && rowKeys.length) {
      const allArr = combine(rowKeys.flatMap(rk => [...rmap.get(rk).vals.values()]));
      const vals = hasCol ? colKeys.flatMap(ck => cellsFor(combine(rowKeys.map(rk => rmap.get(rk).vals.get(ck))))) : cellsFor(allArr);
      rows.push(['总计', ...def.rows.slice(1).map(() => ''), ...vals, ...(hasCol && !multiVal ? [pick(allArr, 0)] : [])]);
    }
    return { head, rows, n, hasCol, multiVal, rowCount: def.rows.length, rowName: def.rows.map(fieldName).join('/') };
  }
  function pvFmt(def0) {
    const def = pvNorm(def0);
    if (def.agg === 'count') return 'int';
    if (def.agg === 'avg') return 'num';
    const s = wb.sheets.find(x => x.name === def.src);
    if (s) for (const vc of def.vals) for (let r = def.r0 + 1; r <= def.r1; r++) { const f = s.cells[rn(r, vc)]?.f; if (f?.fmt) return f.fmt; }
    return 'num';
  }
  function pvUpdate() {
    const table = $('pvPreview');
    table.innerHTML = '';
    const def = pvDef();
    const p = def && buildPivot(def);
    if (!p || !p.rows.length) {
      $('pvMsg').textContent = def ? '区域内没有可汇总的记录' : '请输入含标题行的有效区域，如 A1:H14';
      $('pvOk').disabled = true;
      return;
    }
    $('pvOk').disabled = false;
    const fmt = pvFmt(def);
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    p.head.forEach(h => { const th = document.createElement('th'); th.textContent = h; hr.appendChild(th); });
    thead.appendChild(hr); table.appendChild(thead);
    const tb = document.createElement('tbody');
    p.rows.slice(0, 40).forEach((row, ri) => {
      const tr = document.createElement('tr');
      if (def.totals && ri === p.rows.length - 1) tr.className = 'total';
      row.forEach((v, ci) => {
        const td = document.createElement('td');
        if (ci < p.rowCount) td.textContent = String(v);
        else { td.className = 'num'; td.textContent = v == null ? '—' : E.formatValue(v, fmt); }
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    table.appendChild(tb);
    $('pvMsg').textContent = `${p.n} 条记录 · ${p.rows.length} 行 × ${p.head.length} 列` + (p.rows.length > 40 ? '（预览仅显示前 40 行）' : '');
  }
  function pvResetRange() {
    const si = pvSrcIdx();
    const u = usedRange(wb.sheets[si]);
    const get = computed.sheets[si].get;
    /* 默认区域排除末尾的合计行，避免总计被重复汇总 */
    while (u.r1 > u.r0 && /^(合计|总计|总和|total)$/i.test(String(get(u.r1, 0)).trim())) u.r1--;
    $('pvRange').value = `${rn(u.r0, u.c0)}:${rn(u.r1, u.c1)}`;
    pvFillFields(false);
  }
  function openPivot() {
    const ss = $('pvSheet');
    ss.innerHTML = '';
    wb.sheets.forEach(s => { const o = document.createElement('option'); o.value = s.name; o.textContent = s.name; ss.appendChild(o); });
    ss.value = sheet().name;
    pvResetRange();
    openDialog('pivotDialog');
    pvUpdate();
  }
  function pvWrite(s, p, fmt) {
    s.cells = {};
    p.head.forEach((h, c) => { s.cells[rn(0, c)] = { v: String(h), f: { b: 1, bg: '#dce6f1', al: 'center' } }; });
    p.rows.forEach((row, ri) => {
      const isTotal = row[0] === '总计';
      row.forEach((v, ci) => {
        const f = {};
        if (ci < p.rowCount) { f.b = 1; if (isTotal) f.bg = '#f2f2dc'; }
        else {
          f.fmt = fmt;
          const totalCol = p.hasCol && !p.multiVal && ci === row.length - 1;
          if (isTotal || totalCol) { f.b = 1; f.bg = '#f2f2dc'; }
        }
        s.cells[rn(ri + 1, ci)] = { v: v == null ? '' : String(v), f };
      });
    });
    s.widths = {};
    for (let c = 0; c < p.head.length; c++) s.widths[c] = c < p.rowCount ? 110 : 116;
    s.rows = Math.max(s.rows, p.rows.length + 2);
    s.cols = Math.max(s.cols, p.head.length + 1);
  }
  function createPivot() {
    const def = pvDef();
    const p = def && buildPivot(def);
    if (!p || !p.rows.length) { toast('请检查数据区域与字段设置'); return; }
    const fmt = pvFmt(def);
    let name = '';
    mutate(() => {
      let i = 1;
      while (wb.sheets.some(s => s.name === '透视' + i)) i++;
      name = '透视' + i;
      const s = newSheet(name);
      pvWrite(s, p, fmt);
      s.pivot = def;
      wb.sheets.push(s);
    });
    closeDialog('pivotDialog');
    renderTabs();
    switchSheet(wb.sheets.length - 1);
    setStatus(`已生成透视表“${name}”：${p.n} 条记录按${p.rowName}汇总`);
    toast(`透视表“${name}”已生成`);
  }
  function refreshPivot() {
    const s = sheet();
    if (!s.pivot) { toast('当前工作表不是透视表，请先通过“数据 → 数据透视表”生成'); return; }
    const def = s.pivot;
    if (!wb.sheets.some(x => x.name === def.src)) { toast(`源工作表“${def.src}”已不存在`); return; }
    const p = buildPivot(def);
    if (!p) { toast('刷新透视表失败'); return; }
    mutate(() => { pvWrite(s, p, pvFmt(def)); });
    afterStructuralChange();
    setStatus(`透视表“${s.name}”已刷新（${p.n} 条记录）`);
    toast('透视表已刷新');
  }

  /* ================= 函数助手 ================= */
  const FN_DESC = Object.fromEntries(Object.entries(E.FN_META).map(([k, m]) => [k, m[0] + " " + m[1]]));

  const FN_CN = { SUM: '求和', AVERAGE: '平均', MIN: '最小', MAX: '最大', COUNT: '计数', MEDIAN: '中位数', STDEV: '标准差', ROUND: '四舍五入', IF: '条件', SUMIF: '条件求和', COUNTIF: '条件计数', VLOOKUP: '查找', CONCATENATE: '连接文本', TODAY: '今天' };
  function fillFnList(filter) {
    const list = $('fnList');
    list.innerHTML = '';
    const q = (filter || '').toLowerCase();
    Object.keys(E.FN_META).sort().forEach(name => {
      const desc = FN_DESC[name] || name;
      if (q && !name.toLowerCase().includes(q) && !desc.toLowerCase().includes(q) && !(FN_CN[name] || '').includes(q)) return;
      const opt = document.createElement('option');
      opt.value = name; opt.textContent = name;
      list.appendChild(opt);
    });
    if (list.options.length) { list.selectedIndex = 0; $('fnDesc').textContent = FN_DESC[list.value] || ''; }
    else $('fnDesc').textContent = '无匹配函数';
  }

  /* ================= 颜色 ================= */
  const COLORS = ['#000000', '#434343', '#666666', '#999999', '#b7b7b7', '#cccccc', '#efefef', '#ffffff',
    '#980000', '#ff0000', '#ff9900', '#ffff00', '#00ff00', '#00ffff', '#4a86e8', '#0000ff',
    '#9900ff', '#ff00ff', '#f4cccc', '#fce5cd', '#fff2cc', '#d9ead3', '#d0e0e3', '#cfe2f3', '#d9d2e9', '#ead1dc',
    '#ea9999', '#f9cb9c', '#ffe599', '#b6d7a8', '#a2c4c9', '#9fc5e8', '#b4a7d6', '#d5a6bd',
    '#e06666', '#f6b26b', '#ffd966', '#93c47d', '#76a5af', '#6fa8dc', '#8e7cc3', '#c27ba0'];
  function openColor(target) {
    colorTarget = target;
    $('colorTitle').textContent = target === 'color' ? '字体颜色' : '填充颜色';
    const grid = $('colorGrid');
    grid.innerHTML = '';
    COLORS.forEach(c => {
      const b = document.createElement('button');
      b.type = 'button'; b.style.background = c; b.title = c;
      b.addEventListener('click', () => {
        closeDialog('colorDialog');
        applyFmt(target === 'color' ? { color: c } : { bg: c });
        updateSwatches();
      });
      grid.appendChild(b);
    });
    openDialog('colorDialog');
  }
  function updateSwatches() {
    const f = cellFmt(anchor.r, anchor.c);
    $('swText').style.background = f.color || '#000';
    $('swFill').style.background = f.bg || '#ffff00';
    $('tbTextBar').setAttribute('fill', f.color || '#d40000');
    $('tbFillBar').setAttribute('fill', f.bg || '#ffff00');
  }

  /* ================= 工具栏状态 ================= */
  function updateToolbar() {
    const f = cellFmt(anchor.r, anchor.c);
    document.querySelectorAll('[data-act=bold]').forEach(b => b.classList.toggle('on', !!f.b));
    document.querySelectorAll('[data-act=italic]').forEach(b => b.classList.toggle('on', !!f.i));
    document.querySelectorAll('[data-act=underline]').forEach(b => b.classList.toggle('on', !!f.u));
    ['left', 'center', 'right'].forEach(al => document.querySelectorAll(`[data-act=align-${al}]`).forEach(b => b.classList.toggle('on', f.al === al)));
    $('fmtSelect').value = f.fmt || 'general';
    document.querySelector('[data-menu=view] [data-act=toggle-pane]').classList.toggle('checked', paneVisible);
    document.querySelector('[data-menu=view] [data-act=toggle-gridlines]').classList.toggle('checked', showGridlines);
    document.querySelector('[data-menu=view] [data-act=toggle-formulas]').classList.toggle('checked', showFormulas);
    const fm = document.querySelector('[data-menu=format]');
    fm.querySelectorAll('.fmt-item').forEach(li => li.classList.toggle('checked', li.dataset.act === 'fmt-' + (f.fmt || 'general')));
    ['bold', 'italic', 'underline'].forEach(k => fm.querySelector(`[data-act=${k}]`).classList.toggle('checked', !!f[k]));
    ['left', 'center', 'right'].forEach(al => fm.querySelector(`[data-act=align-${al}]`).classList.toggle('checked', f.al === al));
    document.querySelector('[data-act=undo]').disabled = !undoStack.length;
    document.querySelector('[data-act=redo]').disabled = !redoStack.length;
    document.querySelectorAll('.tb[data-act=toggle-pane]').forEach(b => b.classList.toggle('on', paneVisible));
    updateSwatches();
  }
  function setPane(v) {
    paneVisible = v;
    $('taskPane').classList.toggle('hidden', !v);
    updateToolbar();
    positionFillHandle();
  }
  function setZoom(z) {
    zoom = Math.max(.5, Math.min(2, Math.round(z * 10) / 10));
    document.documentElement.style.setProperty('--zoom', zoom);
    document.documentElement.style.setProperty('--row-h', (isMobile() ? 30 : 22) * zoom + 'px');
    $('zoomPct').textContent = Math.round(zoom * 100) + '%';
    renderGrid();
  }

  /* ================= 动作分发 ================= */
  function quickFormula(fnName) {
    const range = `${rn(sel.r0, sel.c0)}:${rn(sel.r1, sel.c1)}`;
    const single = sel.r0 === sel.r1 && sel.c0 === sel.c1;
    let target;
    if (single) target = { r: sel.r0, c: sel.c0 };
    else if (sel.r1 - sel.r0 >= sel.c1 - sel.c0) target = { r: sel.r1 + 1, c: sel.c0 };
    else target = { r: sel.r0, c: sel.c1 + 1 };
    if (target.r >= sheet().rows || target.c >= sheet().cols) { toast('下方没有空位，请先插入行/列'); return; }
    const formula = single ? `=${fnName}(${rn(sel.r0, sel.c0)})` : `=${fnName}(${range})`;
    mutate(() => setRaw(target.r, target.c, formula));
    selectRect(target.r, target.c, target.r, target.c);
    scrollIntoView(target.r, target.c);
    setStatus(`已写入 ${formula}`);
  }
  function dispatch(act) {
    switch (act) {
      case 'new': newWorkbook(); break;
      case 'import': $('fileInput').click(); break;
      case 'open-server': openServerDialog(); break;
      case 'save': serverFile ? saveServer() : save(true); break;
      case 'save-server': saveServer(); break;
      case 'export-csv': exportCSV(); break;
      case 'export-xlsx': exportXLSX(); break;
      case 'export-json': exportJSON(); break;
      case 'close': closeApp(); break;
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'cut': copySel(true); break;
      case 'copy': copySel(false); break;
      case 'paste': paste(); break;
      case 'clear': clearSel(); break;
      case 'select-all': selectRect(0, 0, sheet().rows - 1, sheet().cols - 1); break;
      case 'find': openDialog('findDialog'); setTimeout(() => $('findWhat').focus(), 40); break;
      case 'replace': openDialog('findDialog'); setTimeout(() => $('findWhat').focus(), 40); break;
      case 'toggle-pane': setPane(!paneVisible); break;
      case 'toggle-gridlines': showGridlines = !showGridlines; renderGrid(); updateToolbar(); break;
      case 'toggle-formulas': showFormulas = !showFormulas; renderValues(); updateToolbar(); break;
      case 'zoom-in': setZoom(zoom + .1); break;
      case 'zoom-out': setZoom(zoom - .1); break;
      case 'zoom-reset': setZoom(1); break;
      case 'fn-dialog': fillFnList(''); openDialog('fnDialog'); break;
      case 'chart': openChart(); break;
      case 'insert-row': insertRowCol('row', sel.r0); break;
      case 'insert-col': insertRowCol('col', sel.c0); break;
      case 'insert-sheet': addSheet(); break;
      case 'delete-row': deleteRowCol('row', sel.r0); break;
      case 'delete-col': deleteRowCol('col', sel.c0); break;
      case 'bold': applyFmt({ b: 1 }, 'b'); break;
      case 'italic': applyFmt({ i: 1 }, 'i'); break;
      case 'underline': applyFmt({ u: 1 }, 'u'); break;
      case 'align-left': applyFmt({ al: 'left' }); break;
      case 'align-center': applyFmt({ al: 'center' }); break;
      case 'align-right': applyFmt({ al: 'right' }); break;
      case 'fmt-general': setNumberFmt('general'); break;
      case 'fmt-num': setNumberFmt('num'); break;
      case 'fmt-int': setNumberFmt('int'); break;
      case 'fmt-pct': setNumberFmt('pct'); break;
      case 'fmt-cny': setNumberFmt('cny'); break;
      case 'fmt-sci': setNumberFmt('sci'); break;
      case 'color-text': openColor('color'); break;
      case 'color-fill': openColor('bg'); break;
      case 'autosum': quickFormula('SUM'); break;
      case 'sort-asc': quickSort('asc'); break;
      case 'sort-desc': quickSort('desc'); break;
      case 'sort-dialog': openSortDialog(); break;
      case 'pivot': openPivot(); break;
      case 'pivot-refresh': refreshPivot(); break;
      case 'shortcuts': openDialog('shortcutsDialog'); break;
      case 'about': openDialog('aboutDialog'); break;
    }
  }
  function openSortDialog() {
    let rect = { ...sel };
    if (rect.r0 === rect.r1 && rect.c0 === rect.c1) { const u = usedRange(); rect = { r0: 0, c0: 0, r1: u.r1, c1: u.c1 }; }
    $('sortRange').value = `${rn(rect.r0, rect.c0)}:${rn(rect.r1, rect.c1)}`;
    const key = $('sortKey');
    key.innerHTML = '';
    for (let c = rect.c0; c <= rect.c1; c++) {
      const opt = document.createElement('option');
      opt.value = c;
      const head = val(rect.r0, c);
      opt.textContent = `${E.colName(c)} 列` + (typeof head === 'string' && head ? `（${head}）` : '');
      key.appendChild(opt);
    }
    key.value = anchor.c >= rect.c0 && anchor.c <= rect.c1 ? anchor.c : rect.c0;
    $('sortDialog').dataset.rect = JSON.stringify(rect);
    openDialog('sortDialog');
  }

  /* ================= 窗口管理 ================= */
  function closeApp() {
    save(false);
    $('appWindow').classList.add('minimized');
    $('taskBtn').classList.remove('active');
    toast('窗口已关闭，数据已保存。点击任务栏可重新打开');
  }
  function restoreApp() {
    $('appWindow').classList.remove('minimized');
    $('taskBtn').classList.add('active');
    positionFillHandle();
  }

  /* ================= 事件绑定 ================= */
  function bind() {
    /* 菜单 */
    document.querySelectorAll('.menu-title').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const menu = btn.parentElement;
        const wasOpen = menu.classList.contains('open');
        if (wasOpen) closeMenus(); else openMenu(menu);
      });
      btn.addEventListener('mouseenter', () => {
        if (menuOpen && menuOpen !== btn.parentElement) openMenu(btn.parentElement);
      });
    });
    document.querySelectorAll('.menu-pop li[data-act]').forEach(li => {
      li.addEventListener('click', () => { closeMenus(); dispatch(li.dataset.act); });
    });
    document.addEventListener('click', e => {
      if (!e.target.closest('.menu')) closeMenus();
      if (!e.target.closest('#ctxMenu')) $('ctxMenu').hidden = true;
      if (!e.target.closest('#startMenu') && !e.target.closest('#startBtn')) $('startMenu').hidden = true;
    });
    window.addEventListener('resize', closeMenus);
    $('gridWrap').addEventListener('scroll', closeMenus);
    $('menuBar').addEventListener('scroll', closeMenus);

    /* 工具栏 */
    document.querySelectorAll('.tb[data-act], .pane-wide[data-act]').forEach(b => b.addEventListener('click', () => dispatch(b.dataset.act)));
    $('fmtSelect').addEventListener('change', () => setNumberFmt($('fmtSelect').value));
    $('textColor').addEventListener('input', () => { applyFmt({ color: $('textColor').value }); });
    $('fillColor').addEventListener('input', () => { applyFmt({ bg: $('fillColor').value }); });
    document.querySelectorAll('[data-quick]').forEach(b => b.addEventListener('click', () => quickFormula(b.dataset.quick)));
    $('paneClose').addEventListener('click', () => setPane(false));
    document.querySelectorAll('.pane-title[data-collapse]').forEach(t => t.addEventListener('click', () => t.parentElement.classList.toggle('collapsed')));

    /* 公式栏 */
    $('nameBox').addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        const v = $('nameBox').value.trim().toUpperCase();
        const parts = v.split(':');
        const a = E.parseRef(parts[0]);
        const b = parts[1] ? E.parseRef(parts[1]) : a;
        if (a && b) {
          selectRect(Math.min(a.r, b.r), Math.min(a.c, b.c), Math.max(a.r, b.r), Math.max(a.c, b.c));
          scrollIntoView(a.r, a.c);
          $('gridWrap').focus();
        } else toast('无效的地址');
        e.preventDefault();
      }
      if (e.key === 'Escape') { $('nameBox').value = rn(anchor.r, anchor.c); $('gridWrap').focus(); }
      e.stopPropagation();
    });
    $('formulaInput').addEventListener('focus', () => {
      if (!editing) startEdit(anchor.r, anchor.c, undefined, 'bar');
    });
    $('formulaInput').addEventListener('input', () => { syncEditors($('formulaInput')); acUpdate(); });
    $('formulaInput').addEventListener('keydown', e => {
      if (acKey(e)) return;
      if (e.key === 'Enter') { commitEdit(e.shiftKey ? 'up' : 'down'); e.preventDefault(); }
      else if (e.key === 'Tab') { commitEdit('right'); e.preventDefault(); }
      else if (e.key === 'Escape') { cancelEdit(); e.preventDefault(); }
      e.stopPropagation();
    });
    $('fbOk').addEventListener('click', () => commitEdit(null));
    $('fbCancel').addEventListener('click', cancelEdit);
    $('cellEditor').addEventListener('input', () => { syncEditors($('cellEditor')); acUpdate(); });
    $('cellEditor').addEventListener('keydown', e => {
      if (acKey(e)) return;
      if (e.key === 'Enter') { commitEdit(e.shiftKey ? 'up' : 'down'); e.preventDefault(); }
      else if (e.key === 'Tab') { commitEdit('right'); e.preventDefault(); }
      else if (e.key === 'Escape') { cancelEdit(); e.preventDefault(); }
      e.stopPropagation();
    });

    /* 网格指针事件 */
    const wrap = $('gridWrap');
    wrap.tabIndex = 0;
    let dragSel = null, dragResize = null, dragFill = null;

    wrap.addEventListener('pointerdown', e => {
      const resize = e.target.closest('.col-resize');
      if (resize) {
        dragResize = { c: +resize.dataset.c, x: e.clientX, w: sheet().widths[+resize.dataset.c] || 80 };
        try { resize.setPointerCapture(e.pointerId); } catch (_) {}
        e.preventDefault();
        return;
      }
      const td = e.target.closest('td');
      const th = e.target.closest('th');
      if (td) {
        const r = +td.dataset.r, c = +td.dataset.c;
        if (editing && editorValue().startsWith('=') && !(editing.r === r && editing.c === c)) {
          insertRefIntoEditor(rn(r, c));
          e.preventDefault();
          return;
        }
        if (editing) commitEdit(null);
        if (e.shiftKey) {
          sel = normSel(anchor, { r, c });
          updateSelectionUI();
        } else if (e.pointerType === 'touch' && sel.r0 === sel.r1 && sel.c0 === sel.c1 && anchor.r === r && anchor.c === c) {
          setSel(r, c, false);
          startEdit(r, c);
        } else {
          setSel(r, c, false);
          if (e.pointerType === 'mouse') dragSel = { type: 'cell' };
        }
        scrollIntoView(r, c);
        if (e.pointerType === 'mouse') focusGrid();
        e.preventDefault();
        return;
      }
      if (th) {
        if (editing) commitEdit(null);
        if (th.dataset.corner) { selectRect(0, 0, sheet().rows - 1, sheet().cols - 1); }
        else if (th.dataset.c !== undefined) {
          const c = +th.dataset.c;
          selectRect(0, c, sheet().rows - 1, c);
          if (e.pointerType === 'mouse') dragSel = { type: 'col', c };
        } else if (th.dataset.r !== undefined) {
          const r = +th.dataset.r;
          selectRect(r, 0, r, sheet().cols - 1);
          if (e.pointerType === 'mouse') dragSel = { type: 'row', r };
        }
        e.preventDefault();
      }
    });
    wrap.addEventListener('pointermove', e => {
      if (dragResize) {
        const w = Math.max(30, dragResize.w + (e.clientX - dragResize.x) / zoom);
        sheet().widths[dragResize.c] = Math.round(w);
        const col = $('grid').tHead ? $('grid').querySelector('colgroup').children[dragResize.c + 1] : null;
        if (col) col.style.width = w * zoom + 'px';
        positionFillHandle();
        return;
      }
      if (dragSel && e.buttons) {
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const td = el?.closest?.('td');
        if (td) {
          const r = +td.dataset.r, c = +td.dataset.c;
          if (dragSel.type === 'cell') sel = normSel(anchor, { r, c });
          else if (dragSel.type === 'col') selectRect(0, Math.min(dragSel.c, c), sheet().rows - 1, Math.max(dragSel.c, c));
          else selectRect(Math.min(dragSel.r, r), 0, Math.max(dragSel.r, r), sheet().cols - 1);
          updateSelectionUI();
        }
      }
    });
    const endDrag = () => {
      if (dragResize) { scheduleSave(); dragResize = null; }
      dragSel = null;
    };
    wrap.addEventListener('pointerup', endDrag);
    wrap.addEventListener('pointercancel', endDrag);
    wrap.addEventListener('dblclick', e => {
      const td = e.target.closest('td');
      if (td) startEdit(+td.dataset.r, +td.dataset.c);
    });
    wrap.addEventListener('contextmenu', e => {
      e.preventDefault();
      const td = e.target.closest('td');
      if (td) {
        const r = +td.dataset.r, c = +td.dataset.c;
        if (!(r >= sel.r0 && r <= sel.r1 && c >= sel.c0 && c <= sel.c1)) setSel(r, c, false);
      }
      showCtx(e.clientX, e.clientY, [
        { label: '剪切', sc: 'Ctrl+X', act: () => copySel(true) },
        { label: '复制', sc: 'Ctrl+C', act: () => copySel(false) },
        { label: '粘贴', sc: 'Ctrl+V', act: paste },
        { label: '清除内容', sc: 'Del', act: clearSel },
        { sep: true },
        { label: '在上方插入行', act: () => insertRowCol('row', sel.r0) },
        { label: '在左侧插入列', act: () => insertRowCol('col', sel.c0) },
        { label: '删除当前行', act: () => deleteRowCol('row', sel.r0) },
        { label: '删除当前列', act: () => deleteRowCol('col', sel.c0) },
        { sep: true },
        { label: '图表向导…', act: openChart },
      ]);
    });
    wrap.addEventListener('scroll', () => { positionFillHandle(); if (editing?.src === 'cell') cancelEdit(); });

    /* 填充手柄 */
    const fh = $('fillHandle');
    fh.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation();
      try { fh.setPointerCapture(e.pointerId); } catch (_) {}
      dragFill = { src: { ...sel }, mode: isTouch ? 'extend' : 'fill', dst: { ...sel } };
    });
    fh.addEventListener('pointermove', e => {
      if (!dragFill) return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const td = el?.closest?.('td');
      if (!td) return;
      const r = +td.dataset.r, c = +td.dataset.c;
      const s = dragFill.src;
      if (dragFill.mode === 'extend') {
        dragFill.dst = normSel({ r: s.r0, c: s.c0 }, { r, c });
        sel = dragFill.dst; anchor = { r: s.r0, c: s.c0 }; focusPt = { r: dragFill.dst.r1, c: dragFill.dst.c1 };
        updateSelectionUI();
      } else {
        const dr = r - s.r1, dc = c - s.c1;
        if (Math.abs(dr) >= Math.abs(dc)) dragFill.dst = dr >= 0 ? { ...s, r1: r } : { ...s, r0: r };
        else dragFill.dst = dc >= 0 ? { ...s, c1: c } : { ...s, c0: c };
        document.querySelectorAll('td.fill-preview').forEach(td2 => td2.classList.remove('fill-preview'));
        for (let rr = dragFill.dst.r0; rr <= dragFill.dst.r1; rr++)
          for (let cc = dragFill.dst.c0; cc <= dragFill.dst.c1; cc++)
            if (!(rr >= s.r0 && rr <= s.r1 && cc >= s.c0 && cc <= s.c1)) tds[rr]?.[cc]?.classList.add('fill-preview');
      }
    });
    const endFill = () => {
      if (!dragFill) return;
      document.querySelectorAll('td.fill-preview').forEach(td => td.classList.remove('fill-preview'));
      if (dragFill.mode === 'fill') {
        const d = dragFill.dst, s = dragFill.src;
        if (d.r0 !== s.r0 || d.r1 !== s.r1 || d.c0 !== s.c0 || d.c1 !== s.c1) {
          fillFrom(s, d);
          selectRect(d.r0, d.c0, d.r1, d.c1);
          setStatus('已填充');
        }
      }
      dragFill = null;
      positionFillHandle();
    };
    fh.addEventListener('pointerup', endFill);
    fh.addEventListener('pointercancel', endFill);

    /* 键盘 */
    document.addEventListener('keydown', e => {
      const dlg = [...document.querySelectorAll('.dialog')].find(d => !d.hidden);
      if (dlg) {
        if (e.key === 'Escape') {
          if (dlg.id === 'confirmDialog' && confirmResolve) { confirmResolve(false); confirmResolve = null; }
          closeDialog(dlg.id);
          e.preventDefault();
        }
        return;
      }
      if (editing) return;
      const ae = document.activeElement;
      const tag = ae?.tagName;
      if ((tag === 'INPUT' && ae.id !== 'gridInput') || tag === 'SELECT' || tag === 'TEXTAREA') return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key;
      if (ctrl) {
        const map = { z: 'undo', y: 'redo', c: 'copy', x: 'cut', v: 'paste', b: 'bold', i: 'italic', u: 'underline', f: 'find', h: 'replace', s: 'save', o: 'import', n: 'new', a: 'select-all', '`': 'toggle-formulas', '=': 'zoom-in', '+': 'zoom-in', '-': 'zoom-out', '0': 'zoom-reset' };
        const act = map[k.toLowerCase()];
        if (act) { e.preventDefault(); dispatch(act); return; }
        return;
      }
      switch (k) {
        case 'ArrowUp': moveSel(-1, 0, e.shiftKey); e.preventDefault(); break;
        case 'ArrowDown': moveSel(1, 0, e.shiftKey); e.preventDefault(); break;
        case 'ArrowLeft': moveSel(0, -1, e.shiftKey); e.preventDefault(); break;
        case 'ArrowRight': moveSel(0, 1, e.shiftKey); e.preventDefault(); break;
        case 'Tab': moveSel(0, e.shiftKey ? -1 : 1, false); e.preventDefault(); break;
        case 'Enter': startEdit(anchor.r, anchor.c); e.preventDefault(); break;
        case 'F2': startEdit(anchor.r, anchor.c); e.preventDefault(); break;
        case 'Delete': case 'Backspace': clearSel(); e.preventDefault(); break;
        case 'Escape': if (clip?.cut) { clip = null; markCut(); } closeMenus(); break;
        case 'Home': setSel(anchor.r, 0, e.shiftKey); e.preventDefault(); break;
        case 'PageDown': moveSel(20, 0, e.shiftKey); e.preventDefault(); break;
        case 'PageUp': moveSel(-20, 0, e.shiftKey); e.preventDefault(); break;
        default:
          if (k.length === 1 && !e.altKey) { startEdit(anchor.r, anchor.c, k); e.preventDefault(); }
      }
    });
    document.addEventListener('copy', e => {
      if (editing || (document.activeElement?.tagName === 'INPUT' && document.activeElement.id !== 'gridInput')) return;
      copySel(false); e.preventDefault();
    });
    document.addEventListener('cut', e => {
      if (editing || (document.activeElement?.tagName === 'INPUT' && document.activeElement.id !== 'gridInput')) return;
      copySel(true); e.preventDefault();
    });
    document.addEventListener('paste', e => {
      if (editing || (document.activeElement?.tagName === 'INPUT' && document.activeElement.id !== 'gridInput')) return;
      e.preventDefault(); paste();
    });
    const grabGridText = () => {
      const gi = $('gridInput');
      if (!editing && gi.value) {
        const v = gi.value;
        gi.value = '';
        startEdit(anchor.r, anchor.c, v);
      }
    };
    $('gridInput').addEventListener('input', e => { if (!e.isComposing) grabGridText(); });
    $('gridInput').addEventListener('compositionend', grabGridText);

    /* 工作表 / 状态栏 */
    $('addSheet').addEventListener('click', addSheet);
    $('zoomIn').addEventListener('click', () => setZoom(zoom + .1));
    $('zoomOut').addEventListener('click', () => setZoom(zoom - .1));

    /* 对话框 */
    document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => {
      const dlg = b.closest('.dialog');
      if (dlg.id === 'confirmDialog' && confirmResolve) { confirmResolve(false); confirmResolve = null; }
      closeDialog(dlg.id);
    }));
    $('confirmOk').addEventListener('click', () => { closeDialog('confirmDialog'); if (confirmResolve) { confirmResolve(true); confirmResolve = null; } });
    $('confirmCancel').addEventListener('click', () => { closeDialog('confirmDialog'); if (confirmResolve) { confirmResolve(false); confirmResolve = null; } });
    $('scrim').addEventListener('click', () => {
      const dlg = [...document.querySelectorAll('.dialog')].find(d => !d.hidden);
      if (dlg && dlg.id !== 'confirmDialog') closeDialog(dlg.id);
    });
    document.querySelectorAll('input[name=chartType]').forEach(r => r.addEventListener('change', renderChart));
    $('chartTitle').addEventListener('input', renderChart);
    $('chartExport').addEventListener('click', () => {
      $('chartCanvas').toBlob(blob => { download(blob, ($('chartTitle').value || '图表') + '.png'); toast('图表 PNG 已导出'); });
    });
    $('sortOk').addEventListener('click', () => {
      const rect = JSON.parse($('sortDialog').dataset.rect);
      const dir = document.querySelector('input[name=sortDir]:checked').value;
      sortRange(rect, +$('sortKey').value, dir, $('sortHeader').checked);
      closeDialog('sortDialog');
      selectRect(rect.r0, rect.c0, rect.r1, rect.c1);
    });
    $('findNext').addEventListener('click', () => findNext(null));
    $('svUp').addEventListener('click', () => { if (svParent) svBrowse(svParent); });
    $('svGo').addEventListener('click', () => svBrowse($('svPath').value));
    $('svOpen').addEventListener('click', () => svOpen(svSel || $('svPath').value));
    $('svPath').addEventListener('keydown', e => { if (e.key === 'Enter') { svBrowse($('svPath').value); e.preventDefault(); } e.stopPropagation(); });
    $('pvSheet').addEventListener('change', () => { pvResetRange(); pvUpdate(); });
    $('pvRange').addEventListener('change', () => { pvFillFields(true); pvUpdate(); });
    ['pvRow', 'pvCol', 'pvVal', 'pvAgg'].forEach(id => $(id).addEventListener('change', pvUpdate));
    document.querySelectorAll('[data-pvmove]').forEach(b => b.addEventListener('click', () => {
      const [id, d] = b.dataset.pvmove.split(':');
      const sel = $(id);
      const opts = [...sel.options];
      if (+d < 0) {
        for (let i = 1; i < opts.length; i++) if (opts[i].selected && !opts[i - 1].selected) { sel.insertBefore(opts[i], opts[i - 1]); [opts[i - 1], opts[i]] = [opts[i], opts[i - 1]]; }
      } else {
        for (let i = opts.length - 2; i >= 0; i--) if (opts[i].selected && !opts[i + 1].selected) { sel.insertBefore(opts[i + 1], opts[i]); [opts[i], opts[i + 1]] = [opts[i + 1], opts[i]]; }
      }
      pvUpdate();
    }));
    $('pvTotals').addEventListener('change', pvUpdate);
    $('pvOk').addEventListener('click', createPivot);
    $('findWhat').addEventListener('keydown', e => { if (e.key === 'Enter') { findNext(null); e.preventDefault(); } e.stopPropagation(); });
    $('replaceOne').addEventListener('click', replaceOne);
    $('replaceAll').addEventListener('click', replaceAll);
    $('fnSearch').addEventListener('input', () => fillFnList($('fnSearch').value));
    $('fnList').addEventListener('change', () => { $('fnDesc').textContent = FN_DESC[$('fnList').value] || ''; });
    $('fnList').addEventListener('dblclick', () => $('fnInsert').click());
    $('fnInsert').addEventListener('click', () => {
      const name = $('fnList').value;
      if (!name) return;
      closeDialog('fnDialog');
      startEdit(anchor.r, anchor.c, '=' + name + '(', isMobile() ? 'bar' : 'cell');
    });
    $('colorNone').addEventListener('click', () => {
      closeDialog('colorDialog');
      mutate(() => {
        const s = sheet();
        for (let r = sel.r0; r <= sel.r1; r++) for (let c = sel.c0; c <= sel.c1; c++) {
          const cell = s.cells[rn(r, c)];
          if (cell?.f) { delete cell.f[colorTarget]; if (!Object.keys(cell.f).length && cell.v === '') delete s.cells[rn(r, c)]; }
        }
      });
    });
    $('fileInput').addEventListener('change', () => { if ($('fileInput').files[0]) importFile($('fileInput').files[0]); });

    /* 对话框拖动 */
    document.querySelectorAll('.dialog .title-bar').forEach(tb => {
      let drag = null;
      tb.addEventListener('pointerdown', e => {
        if (e.target.closest('button')) return;
        const dlg = tb.closest('.dialog');
        const rect = dlg.getBoundingClientRect();
        drag = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
        dlg.style.transform = 'none';
        dlg.style.left = rect.left + 'px'; dlg.style.top = rect.top + 'px';
        try { tb.setPointerCapture(e.pointerId); } catch (_) {}
        e.preventDefault();
      });
      tb.addEventListener('pointermove', e => {
        if (!drag) return;
        const dlg = tb.closest('.dialog');
        dlg.style.left = Math.max(0, Math.min(innerWidth - 60, e.clientX - drag.dx)) + 'px';
        dlg.style.top = Math.max(0, Math.min(innerHeight - 40, e.clientY - drag.dy)) + 'px';
      });
      tb.addEventListener('pointerup', () => drag = null);
    });

    /* 窗口 / 任务栏 */
    $('btnMin').addEventListener('click', closeApp);
    $('btnMax').addEventListener('click', () => { $('appWindow').classList.toggle('windowed'); positionFillHandle(); });
    $('btnClose').addEventListener('click', closeApp);
    $('taskBtn').addEventListener('click', () => {
      if ($('appWindow').classList.contains('minimized')) restoreApp();
      else closeApp();
    });
    $('startBtn').addEventListener('click', e => { e.stopPropagation(); $('startMenu').hidden = !$('startMenu').hidden; });
    document.querySelectorAll('#startMenu li').forEach(li => li.addEventListener('click', () => { $('startMenu').hidden = true; restoreApp(); dispatch(li.dataset.act); }));
    let winDrag = null;
    $('titleBar').addEventListener('pointerdown', e => {
      if (e.target.closest('button') || !$('appWindow').classList.contains('windowed')) return;
      const rect = $('appWindow').getBoundingClientRect();
      winDrag = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
      try { $('titleBar').setPointerCapture(e.pointerId); } catch (_) {}
    });
    $('titleBar').addEventListener('pointermove', e => {
      if (!winDrag) return;
      const w = $('appWindow');
      w.style.left = e.clientX - winDrag.dx + 'px';
      w.style.top = e.clientY - winDrag.dy + 'px';
      w.style.transform = 'none';
    });
    $('titleBar').addEventListener('pointerup', () => winDrag = null);

    /* 时钟 / 生命周期 */
    const tick = () => {
      const t = new Date();
      $('clock').textContent = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    };
    tick(); setInterval(tick, 10000);
    window.addEventListener('beforeunload', () => save(false));
    document.addEventListener('visibilitychange', () => { if (document.hidden) save(false); });
    window.addEventListener('resize', () => { positionFillHandle(); if (editing?.src === 'cell') cancelEdit(); });
  }

  /* ================= 启动 ================= */
  wb = load();
  active = Math.min(wb.active || 0, wb.sheets.length - 1);
  recompute();
  bind();
  renderGrid();
  renderTabs();
  updateTitle();
  setPane(paneVisible);
  updateToolbar();
  updateSelectionUI();
  $('gridWrap').focus({ preventScroll: true });
  if (localStorage.getItem(LS_KEY)) setStatus('已从浏览器恢复上次的工作簿');
  else setStatus('就绪 · 示例数据已载入');
  save(false);
  if (STATIC) svApplyStaticUI();
  const svQ = new URLSearchParams(location.search).get('path');
  const svM = location.pathname.slice(BASE.length).match(/^sheets\/(.+\.(?:csv|tsv|xlsx|xls))$/i);
  const svInit = svQ || (svM && decodeURIComponent(svM[1]));
  if (svInit) openServerPath(svInit);
  if (isMobile()) setTimeout(() => toast('点按选择单元格，再点一次开始编辑；拖动右下角蓝色手柄可扩展选区'), 600);
})();