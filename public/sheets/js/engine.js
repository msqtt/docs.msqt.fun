'use strict';
/* XP 表格公式引擎：解析、求值、引用调整 */
const Engine = (() => {

  const ERR = code => ({ err: code });
  const isErr = v => v && typeof v === 'object' && 'err' in v;
  const isRange = v => v && typeof v === 'object' && 'range' in v;

  function colName(n) {
    let s = ''; n++;
    while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }
  function colIndex(s) {
    let n = 0;
    for (const ch of s.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  }
  const refName = (r, c) => colName(c) + (r + 1);
  function parseRef(s) {
    const m = /^\$?([A-Za-z]{1,3})\$?([1-9][0-9]*)$/.exec(s);
    return m ? { r: +m[2] - 1, c: colIndex(m[1]) } : null;
  }

  /* ---------- 词法 ---------- */
  function tokenize(src) {
    const toks = []; let i = 0;
    const ops = ['<=', '>=', '<>', '+', '-', '*', '/', '^', '&', '=', '<', '>', ',', '(', ')', ':', '!', '%'];
    while (i < src.length) {
      const ch = src[i];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }
      if (ch === '"') {
        let s = ''; i++;
        while (i < src.length) {
          if (src[i] === '"') { if (src[i + 1] === '"') { s += '"'; i += 2; } else { i++; break; } }
          else s += src[i++];
        }
        toks.push({ t: 'str', v: s }); continue;
      }
      if (ch === '#') {
        const m = /^#(DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|NULL!|CYCLE!)/i.exec(src.slice(i));
        if (m) { toks.push({ t: 'err', v: '#' + m[1].toUpperCase() }); i += m[0].length; continue; }
        throw ERR('#ERROR!');
      }
      const num = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      if (num) { toks.push({ t: 'num', v: parseFloat(num[0]) }); i += num[0].length; continue; }
      const ref = /^\$?[A-Za-z]{1,3}\$?[1-9][0-9]*(?![0-9(])/.exec(src.slice(i));
      if (ref && !/^(TRUE|FALSE)$/i.test(ref[0])) { toks.push({ t: 'ref', v: ref[0] }); i += ref[0].length; continue; }
      const id = /^[A-Za-z_\u0080-\uffff][A-Za-z0-9_.\u0080-\uffff]*/.exec(src.slice(i));
      if (id) { toks.push({ t: 'ident', v: id[0] }); i += id[0].length; continue; }
      const op = ops.find(o => src.startsWith(o, i));
      if (op) { toks.push({ t: 'op', v: op }); i += op.length; continue; }
      throw ERR('#ERROR!');
    }
    return toks;
  }

  /* ---------- 语法（递归下降） ---------- */
  function parse(src) {
    const toks = tokenize(src); let p = 0;
    const peek = () => toks[p];
    const eat = v => { const t = toks[p]; if (!t || (v && t.v !== v)) throw ERR('#ERROR!'); p++; return t; };
    const isOp = v => peek() && peek().t === 'op' && peek().v === v;

    function expr() { return compare(); }
    function compare() {
      let l = concat();
      while (peek() && peek().t === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(peek().v)) {
        const op = eat().v; l = { k: 'bin', op, l, r: concat() };
      }
      return l;
    }
    function concat() {
      let l = add();
      while (isOp('&')) { eat(); l = { k: 'bin', op: '&', l, r: add() }; }
      return l;
    }
    function add() {
      let l = mul();
      while (isOp('+') || isOp('-')) { const op = eat().v; l = { k: 'bin', op, l, r: mul() }; }
      return l;
    }
    function mul() {
      let l = pow();
      while (isOp('*') || isOp('/')) { const op = eat().v; l = { k: 'bin', op, l, r: pow() }; }
      return l;
    }
    function pow() {
      let l = unary();
      while (isOp('^')) { eat(); l = { k: 'bin', op: '^', l, r: unary() }; }
      return l;
    }
    function unary() {
      if (isOp('-')) { eat(); return { k: 'neg', e: unary() }; }
      if (isOp('+')) { eat(); return unary(); }
      let e = primary();
      while (isOp('%')) { eat(); e = { k: 'pct', e }; }
      return e;
    }
    function primary() {
      const t = peek();
      if (!t) throw ERR('#ERROR!');
      if (t.t === 'num') { eat(); return { k: 'lit', v: t.v }; }
      if (t.t === 'str') { eat(); return { k: 'lit', v: t.v }; }
      if (t.t === 'err') { eat(); return { k: 'lit', v: ERR(t.v) }; }
      if (t.t === 'op' && t.v === '(') { eat(); const e = expr(); eat(')'); return e; }
      if (t.t === 'ref') {
        eat();
        const a = parseRef(t.v);
        if (isOp(':')) { eat(); const t2 = eat(); const b = parseRef(t2.v); if (!b) throw ERR('#REF!'); return { k: 'range', a, b, sheet: null }; }
        return { k: 'ref', r: a.r, c: a.c, sheet: null };
      }
      if (t.t === 'ident') {
        eat();
        const up = t.v.toUpperCase();
        if (isOp('(')) {
          eat();
          const args = [];
          if (!isOp(')')) { args.push(expr()); while (isOp(',')) { eat(); args.push(expr()); } }
          eat(')');
          return { k: 'fn', name: up, args };
        }
        if (isOp('!')) {
          eat();
          const t2 = eat();
          if (t2.t !== 'ref') throw ERR('#REF!');
          const a = parseRef(t2.v);
          if (isOp(':')) { eat(); const t3 = eat(); const b = parseRef(t3.v); return { k: 'range', a, b, sheet: t.v }; }
          return { k: 'ref', r: a.r, c: a.c, sheet: t.v };
        }
        if (up === 'TRUE') return { k: 'lit', v: true };
        if (up === 'FALSE') return { k: 'lit', v: false };
        throw ERR('#NAME?');
      }
      throw ERR('#ERROR!');
    }
    const ast = expr();
    if (p < toks.length) throw ERR('#ERROR!');
    return ast;
  }

  /* ---------- 类型转换 ---------- */
  function toNum(v) {
    if (isErr(v)) return v;
    if (isRange(v)) return ERR('#VALUE!');
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    const n = Number(String(v).trim().replace(/,/g, ''));
    if (String(v).trim() !== '' && !isNaN(n)) return n;
    return ERR('#VALUE!');
  }
  function toStr(v) {
    if (isErr(v)) return v.err;
    if (isRange(v)) return ERR('#VALUE!');
    if (v === null || v === undefined) return '';
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (typeof v === 'number') return fmtGeneral(v);
    return String(v);
  }
  function toBool(v) {
    if (isErr(v)) return v;
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    if (v === '' || v == null) return false;
    if (/^(true|false)$/i.test(String(v))) return /^true$/i.test(String(v));
    return ERR('#VALUE!');
  }
  function fmtGeneral(n) {
    if (!isFinite(n)) return n > 0 ? '∞' : '-∞';
    if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
    let s = n.toPrecision(10);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    if (s.includes('e')) s = String(Number(s));
    return s;
  }

  function flat(args) {
    const out = [];
    for (const a of args) {
      if (isRange(a)) { for (const row of a.range) for (const v of row) out.push(v); }
      else out.push(a);
    }
    return out;
  }
  function nums(args) {
    const out = [];
    for (const v of flat(args)) {
      if (isErr(v)) return v;
      if (typeof v === 'number') out.push(v);
      else if (typeof v === 'boolean') out.push(v ? 1 : 0);
      else if (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v))) out.push(Number(v));
    }
    return out;
  }
  const firstErr = args => { for (const a of flat(args)) if (isErr(a)) return a; return null; };

  function matchCriteria(v, crit) {
    if (isErr(crit)) return false;
    let op = '=', target = crit;
    if (typeof crit === 'string') {
      const m = /^(<=|>=|<>|<|>|=)(.*)$/.exec(crit);
      if (m) { op = m[1]; target = m[2]; const n = Number(target); if (target !== '' && !isNaN(n)) target = n; }
    }
    const bothNum = typeof v === 'number' && typeof target === 'number';
    let cmp;
    if (bothNum) cmp = v < target ? -1 : v > target ? 1 : 0;
    else {
      const a = toStr(v).toLowerCase(), b = toStr(target).toLowerCase();
      if (op === '=' && typeof target === 'string' && /[*?]/.test(target)) {
        const rx = new RegExp('^' + target.toLowerCase().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
        return rx.test(a);
      }
      cmp = a < b ? -1 : a > b ? 1 : 0;
    }
    switch (op) {
      case '=': return cmp === 0;
      case '<>': return cmp !== 0;
      case '<': return cmp < 0;
      case '>': return cmp > 0;
      case '<=': return cmp <= 0;
      case '>=': return cmp >= 0;
    }
    return false;
  }

  /* ---------- 函数库 ---------- */
  const F = {
    SUM: a => { const e = firstErr(a); if (e) return e; const n = nums(a); return isErr(n) ? n : n.reduce((s, x) => s + x, 0); },
    PRODUCT: a => { const n = nums(a); if (isErr(n)) return n; return n.length ? n.reduce((s, x) => s * x, 1) : 0; },
    AVERAGE: a => { const n = nums(a); if (isErr(n)) return n; return n.length ? n.reduce((s, x) => s + x, 0) / n.length : ERR('#DIV/0!'); },
    MIN: a => { const n = nums(a); if (isErr(n)) return n; return n.length ? Math.min(...n) : 0; },
    MAX: a => { const n = nums(a); if (isErr(n)) return n; return n.length ? Math.max(...n) : 0; },
    COUNT: a => { const e = firstErr(a); if (e) return e; return flat(a).filter(v => typeof v === 'number').length; },
    COUNTA: a => flat(a).filter(v => v !== '' && v != null).length,
    COUNTBLANK: a => flat(a).filter(v => v === '' || v == null).length,
    MEDIAN: a => {
      const n = nums(a); if (isErr(n)) return n;
      if (!n.length) return ERR('#NUM!');
      n.sort((x, y) => x - y);
      const m = n.length >> 1;
      return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2;
    },
    STDEV: a => { const n = nums(a); if (isErr(n)) return n; if (n.length < 2) return ERR('#DIV/0!'); const m = n.reduce((s, x) => s + x, 0) / n.length; return Math.sqrt(n.reduce((s, x) => s + (x - m) ** 2, 0) / (n.length - 1)); },
    STDEVP: a => { const n = nums(a); if (isErr(n)) return n; if (!n.length) return ERR('#DIV/0!'); const m = n.reduce((s, x) => s + x, 0) / n.length; return Math.sqrt(n.reduce((s, x) => s + (x - m) ** 2, 0) / n.length); },
    VAR: a => { const n = nums(a); if (isErr(n)) return n; if (n.length < 2) return ERR('#DIV/0!'); const m = n.reduce((s, x) => s + x, 0) / n.length; return n.reduce((s, x) => s + (x - m) ** 2, 0) / (n.length - 1); },
    VARP: a => { const n = nums(a); if (isErr(n)) return n; if (!n.length) return ERR('#DIV/0!'); const m = n.reduce((s, x) => s + x, 0) / n.length; return n.reduce((s, x) => s + (x - m) ** 2, 0) / n.length; },
    ROUND: a => { const x = toNum(a[0]), d = toNum(a[1] ?? 0); if (isErr(x)) return x; if (isErr(d)) return d; const p = 10 ** Math.trunc(d); return Math.round((x + Number.EPSILON * Math.abs(x)) * p) / p; },
    ROUNDUP: a => { const x = toNum(a[0]), d = toNum(a[1] ?? 0); if (isErr(x)) return x; const p = 10 ** Math.trunc(isErr(d) ? 0 : d); return Math.sign(x) * Math.ceil(Math.abs(x) * p) / p; },
    ROUNDDOWN: a => { const x = toNum(a[0]), d = toNum(a[1] ?? 0); if (isErr(x)) return x; const p = 10 ** Math.trunc(isErr(d) ? 0 : d); return Math.sign(x) * Math.floor(Math.abs(x) * p) / p; },
    INT: a => { const x = toNum(a[0]); return isErr(x) ? x : Math.floor(x); },
    ABS: a => { const x = toNum(a[0]); return isErr(x) ? x : Math.abs(x); },
    SQRT: a => { const x = toNum(a[0]); if (isErr(x)) return x; return x < 0 ? ERR('#NUM!') : Math.sqrt(x); },
    POWER: a => { const x = toNum(a[0]), y = toNum(a[1]); if (isErr(x)) return x; if (isErr(y)) return y; const r = x ** y; return isNaN(r) ? ERR('#NUM!') : r; },
    MOD: a => { const x = toNum(a[0]), y = toNum(a[1]); if (isErr(x)) return x; if (isErr(y)) return y; return y === 0 ? ERR('#DIV/0!') : x - y * Math.floor(x / y); },
    EXP: a => { const x = toNum(a[0]); return isErr(x) ? x : Math.exp(x); },
    LN: a => { const x = toNum(a[0]); if (isErr(x)) return x; return x <= 0 ? ERR('#NUM!') : Math.log(x); },
    LOG: a => { const x = toNum(a[0]), b = toNum(a[1] ?? 10); if (isErr(x)) return x; if (isErr(b)) return b; return x <= 0 || b <= 0 ? ERR('#NUM!') : Math.log(x) / Math.log(b); },
    LOG10: a => F.LOG([a[0], 10]),
    SIN: a => { const x = toNum(a[0]); return isErr(x) ? x : Math.sin(x); },
    COS: a => { const x = toNum(a[0]); return isErr(x) ? x : Math.cos(x); },
    TAN: a => { const x = toNum(a[0]); return isErr(x) ? x : Math.tan(x); },
    PI: () => Math.PI,
    RAND: () => Math.random(),
    RANDBETWEEN: a => { const lo = toNum(a[0]), hi = toNum(a[1]); if (isErr(lo)) return lo; if (isErr(hi)) return hi; return Math.floor(lo + Math.random() * (Math.floor(hi) - Math.ceil(lo) + 1)); },
    AND: a => { const e = firstErr(a); if (e) return e; const vs = flat(a).filter(v => v !== '' && v != null).map(toBool); const er = vs.find(isErr); if (er) return er; return vs.every(Boolean); },
    OR: a => { const e = firstErr(a); if (e) return e; const vs = flat(a).filter(v => v !== '' && v != null).map(toBool); const er = vs.find(isErr); if (er) return er; return vs.some(Boolean); },
    NOT: a => { const b = toBool(a[0]); return isErr(b) ? b : !b; },
    TRUE: () => true,
    FALSE: () => false,
    CONCATENATE: a => { const e = firstErr(a); if (e) return e; return flat(a).map(toStr).join(''); },
    CONCAT: a => F.CONCATENATE(a),
    LEN: a => { const s = toStr(a[0]); return isErr(s) ? s : s.length; },
    LEFT: a => { const s = toStr(a[0]); if (isErr(s)) return s; const n = toNum(a[1] ?? 1); return isErr(n) ? n : s.slice(0, Math.max(0, n)); },
    RIGHT: a => { const s = toStr(a[0]); if (isErr(s)) return s; const n = toNum(a[1] ?? 1); return isErr(n) ? n : n <= 0 ? '' : s.slice(-n); },
    MID: a => { const s = toStr(a[0]); if (isErr(s)) return s; const st = toNum(a[1]), n = toNum(a[2]); if (isErr(st)) return st; if (isErr(n)) return n; return s.substr(Math.max(0, st - 1), Math.max(0, n)); },
    UPPER: a => { const s = toStr(a[0]); return isErr(s) ? s : s.toUpperCase(); },
    LOWER: a => { const s = toStr(a[0]); return isErr(s) ? s : s.toLowerCase(); },
    TRIM: a => { const s = toStr(a[0]); return isErr(s) ? s : s.trim().replace(/\s+/g, ' '); },
    REPT: a => { const s = toStr(a[0]); if (isErr(s)) return s; const n = toNum(a[1]); if (isErr(n)) return n; return n < 0 || n > 1e5 ? ERR('#VALUE!') : s.repeat(Math.trunc(n)); },
    FIND: a => { const f = toStr(a[0]), s = toStr(a[1]); if (isErr(f)) return f; if (isErr(s)) return s; const st = toNum(a[2] ?? 1); const i = s.indexOf(f, Math.max(0, (isErr(st) ? 1 : st) - 1)); return i < 0 ? ERR('#VALUE!') : i + 1; },
    SUBSTITUTE: a => { const s = toStr(a[0]), o = toStr(a[1]), n = toStr(a[2]); if (isErr(s)) return s; if (isErr(o)) return o; if (isErr(n)) return n; return s.split(o).join(n); },
    SUMIF: a => {
      if (!isRange(a[0])) return ERR('#VALUE!');
      const cells = flat([a[0]]);
      const sumCells = a[2] !== undefined ? flat([a[2]]) : cells;
      let s = 0;
      cells.forEach((v, i) => { if (matchCriteria(v, a[1])) { const x = sumCells[i]; if (typeof x === 'number') s += x; } });
      return s;
    },
    COUNTIF: a => { if (!isRange(a[0])) return ERR('#VALUE!'); return flat([a[0]]).filter(v => matchCriteria(v, a[1])).length; },
    AVERAGEIF: a => {
      if (!isRange(a[0])) return ERR('#VALUE!');
      const cells = flat([a[0]]);
      const avgCells = a[2] !== undefined ? flat([a[2]]) : cells;
      let s = 0, n = 0;
      cells.forEach((v, i) => { if (matchCriteria(v, a[1])) { const x = avgCells[i]; if (typeof x === 'number') { s += x; n++; } } });
      return n ? s / n : ERR('#DIV/0!');
    },
    VLOOKUP: a => {
      if (!isRange(a[1])) return ERR('#VALUE!');
      const key = a[0], rows = a[1].range, ci = toNum(a[2]);
      if (isErr(ci)) return ci;
      const approx = a[3] !== undefined ? toBool(a[3]) : true;
      if (isErr(approx)) return approx;
      if (ci < 1 || ci > (rows[0] || []).length) return ERR('#REF!');
      if (!approx) {
        for (const row of rows) if (matchCriteria(row[0], key)) return row[ci - 1];
        return ERR('#N/A');
      }
      let best = null;
      for (const row of rows) {
        const v = row[0];
        const le = typeof key === 'number' && typeof v === 'number' ? v <= key : toStr(v).toLowerCase() <= toStr(key).toLowerCase();
        if (le) best = row; else break;
      }
      return best ? best[ci - 1] : ERR('#N/A');
    },
    MATCH: a => {
      if (!isRange(a[1])) return ERR('#VALUE!');
      const cells = flat([a[1]]), key = a[0];
      const type = a[2] !== undefined ? toNum(a[2]) : 1;
      if (type === 0) { const i = cells.findIndex(v => matchCriteria(v, key)); return i < 0 ? ERR('#N/A') : i + 1; }
      if (type === 1) { let best = -1; cells.forEach((v, i) => { const le = typeof key === 'number' && typeof v === 'number' ? v <= key : toStr(v).toLowerCase() <= toStr(key).toLowerCase(); if (le) best = i; }); return best < 0 ? ERR('#N/A') : best + 1; }
      let best = -1; cells.forEach((v, i) => { const ge = typeof key === 'number' && typeof v === 'number' ? v >= key : toStr(v).toLowerCase() >= toStr(key).toLowerCase(); if (ge) best = i; });
      return best < 0 ? ERR('#N/A') : best + 1;
    },
    INDEX: a => {
      if (!isRange(a[0])) return ERR('#VALUE!');
      const rows = a[0].range, r = toNum(a[1]), c = toNum(a[2] ?? 1);
      if (isErr(r)) return r; if (isErr(c)) return c;
      if (r < 1 || r > rows.length || c < 1 || c > (rows[0] || []).length) return ERR('#REF!');
      return rows[r - 1][c - 1];
    },
    CHOOSE: a => { const i = toNum(a[0]); if (isErr(i)) return i; return i >= 1 && i < a.length ? a[Math.trunc(i)] : ERR('#VALUE!'); },
    ROWS: a => isRange(a[0]) ? a[0].range.length : 1,
    COLUMNS: a => isRange(a[0]) ? (a[0].range[0] || []).length : 1,
    TODAY: () => new Date().toLocaleDateString('sv-SE'),
    NOW: () => new Date().toLocaleString('sv-SE'),
  };

  /* ---------- 求值 ---------- */
  function computeWorkbook(wb) {
    const cache = new Map();
    const visiting = new Set();
    const sheetIdx = name => wb.sheets.findIndex(s => s.name.toLowerCase() === String(name).toLowerCase());

    function cellValue(si, r, c) {
      if (si < 0 || r < 0 || c < 0) return ERR('#REF!');
      const key = si + ':' + refName(r, c);
      if (cache.has(key)) return cache.get(key);
      if (visiting.has(key)) return ERR('#CYCLE!');
      const sheet = wb.sheets[si];
      const raw = sheet.cells[refName(r, c)]?.v;
      let val;
      if (raw === undefined || raw === '') val = '';
      else if (typeof raw === 'string' && raw.startsWith('=')) {
        visiting.add(key);
        try { val = evalNode(parse(raw.slice(1)), si); }
        catch (e) { val = isErr(e) ? e : ERR('#ERROR!'); }
        visiting.delete(key);
        if (isRange(val)) val = val.range[0]?.[0] ?? '';
      } else {
        const t = raw.trim();
        if (t !== '' && /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(t)) val = parseFloat(t);
        else if (/^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(t)) val = parseFloat(t.replace(/,/g, ''));
        else if (/^-?\d+(?:\.\d+)?%$/.test(t)) val = parseFloat(t) / 100;
        else val = raw;
      }
      cache.set(key, val);
      return val;
    }

    function rangeValue(si, a, b, sheetName) {
      let target = si;
      if (sheetName) { target = sheetIdx(sheetName.replace(/^'(.*)'$/, '$1')); if (target < 0) return ERR('#REF!'); }
      const r0 = Math.min(a.r, b.r), r1 = Math.max(a.r, b.r);
      const c0 = Math.min(a.c, b.c), c1 = Math.max(a.c, b.c);
      if ((r1 - r0 + 1) * (c1 - c0 + 1) > 100000) return ERR('#NUM!');
      const rows = [];
      for (let r = r0; r <= r1; r++) {
        const row = [];
        for (let c = c0; c <= c1; c++) row.push(cellValue(target, r, c));
        rows.push(row);
      }
      return { range: rows };
    }

    function evalNode(n, si) {
      switch (n.k) {
        case 'lit': return n.v;
        case 'ref': {
          let target = si;
          if (n.sheet) { target = sheetIdx(n.sheet.replace(/^'(.*)'$/, '$1')); if (target < 0) return ERR('#REF!'); }
          return cellValue(target, n.r, n.c);
        }
        case 'range': return rangeValue(si, n.a, n.b, n.sheet);
        case 'neg': { const v = toNum(evalNode(n.e, si)); return isErr(v) ? v : -v; }
        case 'pct': { const v = toNum(evalNode(n.e, si)); return isErr(v) ? v : v / 100; }
        case 'bin': {
          const l = evalNode(n.l, si), r = evalNode(n.r, si);
          if (isErr(l)) return l; if (isErr(r)) return r;
          if (n.op === '&') { const a = toStr(l), b = toStr(r); return isErr(a) ? a : isErr(b) ? b : a + b; }
          if (['=', '<>', '<', '>', '<=', '>='].includes(n.op)) {
            let cmp;
            const ln = typeof l === 'number', rn = typeof r === 'number';
            if (ln && rn) cmp = l < r ? -1 : l > r ? 1 : 0;
            else if (typeof l === 'boolean' || typeof r === 'boolean') { const a = toBool(l), b = toBool(r); if (isErr(a)) return a; if (isErr(b)) return b; cmp = (a ? 1 : 0) - (b ? 1 : 0); }
            else { const a = toStr(l).toLowerCase(), b = toStr(r).toLowerCase(); cmp = a < b ? -1 : a > b ? 1 : 0; }
            switch (n.op) { case '=': return cmp === 0; case '<>': return cmp !== 0; case '<': return cmp < 0; case '>': return cmp > 0; case '<=': return cmp <= 0; case '>=': return cmp >= 0; }
          }
          const a = toNum(l), b = toNum(r);
          if (isErr(a)) return a; if (isErr(b)) return b;
          switch (n.op) {
            case '+': return a + b;
            case '-': return a - b;
            case '*': return a * b;
            case '/': return b === 0 ? ERR('#DIV/0!') : a / b;
            case '^': { const v = a ** b; return isNaN(v) ? ERR('#NUM!') : v; }
          }
          return ERR('#ERROR!');
        }
        case 'fn': {
          if (n.name === 'IF') {
            const c = toBool(evalNode(n.args[0], si));
            if (isErr(c)) return c;
            if (c) return n.args[1] !== undefined ? evalNode(n.args[1], si) : true;
            return n.args[2] !== undefined ? evalNode(n.args[2], si) : false;
          }
          if (n.name === 'IFERROR') {
            const v = evalNode(n.args[0], si);
            return isErr(v) ? (n.args[1] !== undefined ? evalNode(n.args[1], si) : '') : v;
          }
          const fn = F[n.name];
          if (!fn) return ERR('#NAME?');
          const args = n.args.map(a => evalNode(a, si));
          try { return fn(args); } catch (e) { return isErr(e) ? e : ERR('#VALUE!'); }
        }
      }
      return ERR('#ERROR!');
    }

    return { cellValue, sheets: wb.sheets.map((s, i) => ({ get: (r, c) => cellValue(i, r, c) })) };
  }

  /* ---------- 显示格式 ---------- */
  function thousands(n, dec) {
    const fixed = Math.abs(n).toFixed(dec);
    const [ip, dp] = fixed.split('.');
    const grouped = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (n < 0 ? '-' : '') + grouped + (dp ? '.' + dp : '');
  }
  function formatValue(v, fmt) {
    if (isErr(v)) return v.err;
    if (v === '' || v == null) return '';
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (typeof v !== 'number') return String(v);
    switch (fmt) {
      case 'num': return thousands(v, 2);
      case 'int': return thousands(v, 0);
      case 'pct': return fmtGeneral(v * 100) + '%';
      case 'pct2': return (v * 100).toFixed(2) + '%';
      case 'cny': return '¥' + thousands(v, 2);
      case 'sci': return v.toExponential(2);
      default: return fmtGeneral(v);
    }
  }

  /* ---------- 引用调整（填充/复制/插入行列） ---------- */
  function mapRefs(formula, fn) {
    let out = '', i = 0;
    while (i < formula.length) {
      const ch = formula[i];
      if (ch === '"' || ch === "'") {
        const q = ch; out += ch; i++;
        while (i < formula.length) { out += formula[i]; if (formula[i] === q) { i++; break; } i++; }
        continue;
      }
      const m = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9][0-9]*)(?![0-9(])/.exec(formula.slice(i));
      const prev = formula[i - 1] || '';
      if (m && !/[A-Za-z0-9_.\u0080-\uffff]/.test(prev)) {
        out += fn(m[1], m[2], m[3], +m[4]);
        i += m[0].length;
        continue;
      }
      out += ch; i++;
    }
    return out;
  }
  function adjustFormula(formula, dr, dc) {
    return '=' + mapRefs(formula.slice(1), (d1, col, d2, row) => {
      const c = d1 ? col : colName(Math.max(0, colIndex(col) + dc));
      const r = d2 ? row : Math.max(1, row + dr);
      return d1 + c + d2 + r;
    });
  }
  function shiftFormula(formula, axis, index, delta) {
    return '=' + mapRefs(formula.slice(1), (d1, col, d2, row) => {
      let ci = colIndex(col), ri = row - 1, dead = false;
      if (axis === 'row') {
        if (ri >= index) { if (delta < 0 && ri < index - delta) dead = true; else ri += delta; }
      } else {
        if (ci >= index) { if (delta < 0 && ci < index - delta) dead = true; else ci += delta; }
      }
      if (dead || ri < 0 || ci < 0) return '#REF!';
      return d1 + colName(ci) + d2 + (ri + 1);
    });
  }

  return { colName, colIndex, refName, parseRef, computeWorkbook, formatValue, fmtGeneral, adjustFormula, shiftFormula, isErr, isRange, ERR, F };
})();
if (typeof module !== 'undefined') module.exports = Engine;