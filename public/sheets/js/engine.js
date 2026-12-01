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

  /* ---------- 日期工具（日期以 YYYY-MM-DD 字符串表示，兼容 Excel 序列号输入） ---------- */
  const DAY_MS = 86400000;
  const p2 = n => String(n).padStart(2, '0');
  function dParse(v) {
    if (isErr(v)) return null;
    if (typeof v === 'number') return new Date(Math.round((v - 25569) * DAY_MS));
    const s = String(v).trim();
    const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    const t = Date.parse(s);
    return isNaN(t) ? null : new Date(t);
  }
  const dFmt = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  const dUTC = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  function dNeed(v) { const d = dParse(v); return d || ERR('#VALUE!'); }
  function textFormat(v, f) {
    const s = String(f).trim();
    if (/^0\.0+E\+0$/i.test(s)) { const n = toNum(v); return isErr(n) ? n : n.toExponential(2); }
    if (/[ydhs]/i.test(s) && !/^[0#.,]/.test(s)) {
      const d = dParse(v); if (!d) return ERR('#VALUE!');
      return s.replace(/yyyy/g, d.getFullYear()).replace(/yy/g, p2(d.getFullYear() % 100))
        .replace(/mm/g, p2(d.getMonth() + 1)).replace(/dd/g, p2(d.getDate()))
        .replace(/hh/g, p2(d.getHours())).replace(/ss/g, p2(d.getSeconds()))
        .replace(/m/g, d.getMonth() + 1).replace(/d/g, d.getDate()).replace(/h/g, d.getHours());
    }
    const n = toNum(v); if (isErr(n)) return n;
    const pct = /%$/.test(s);
    const x = pct ? n * 100 : n;
    const decM = /\.0+/.exec(s);
    const dec = decM ? decM[0].length - 1 : 0;
    let out = /#,##/.test(s) ? thousands(x, dec) : x.toFixed(dec);
    const cur = /^[¥$€]/.exec(s);
    if (cur) out = cur[0] + out;
    return pct ? out + '%' : out;
  }

  /* ---------- 函数库 ---------- */
  let cellAccess = () => ERR('#REF!');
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
    /* 逻辑 */
    XOR: a => { const e = firstErr(a); if (e) return e; const vs = flat(a).filter(v => v !== '' && v != null).map(toBool); const er = vs.find(isErr); if (er) return er; return vs.filter(Boolean).length % 2 === 1; },
    ISBLANK: a => a[0] === '' || a[0] == null,
    ISNUMBER: a => typeof a[0] === 'number',
    ISTEXT: a => typeof a[0] === 'string',
    ISLOGICAL: a => typeof a[0] === 'boolean',
    ISERROR: a => isErr(a[0]),
    ISERR: a => isErr(a[0]) && a[0].err !== '#N/A',
    ISNA: a => isErr(a[0]) && a[0].err === '#N/A',
    NA: () => ERR('#N/A'),
    N: a => { const v = a[0]; return typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : 0; },
    /* 数学 */
    CEILING: a => { const x = toNum(a[0]), s = toNum(a[1] ?? 1); if (isErr(x)) return x; if (isErr(s)) return s; return s === 0 ? 0 : Math.ceil(x / s) * s; },
    FLOOR: a => { const x = toNum(a[0]), s = toNum(a[1] ?? 1); if (isErr(x)) return x; if (isErr(s)) return s; return s === 0 ? 0 : Math.floor(x / s) * s; },
    MROUND: a => { const x = toNum(a[0]), s = toNum(a[1]); if (isErr(x)) return x; if (isErr(s)) return s; return s === 0 ? 0 : Math.round(x / s) * s; },
    SIGN: a => { const x = toNum(a[0]); return isErr(x) ? x : Math.sign(x); },
    TRUNC: a => { const x = toNum(a[0]), d = toNum(a[1] ?? 0); if (isErr(x)) return x; const p = 10 ** Math.trunc(isErr(d) ? 0 : d); return Math.trunc(x * p) / p; },
    QUOTIENT: a => { const x = toNum(a[0]), y = toNum(a[1]); if (isErr(x)) return x; if (isErr(y)) return y; return y === 0 ? ERR('#DIV/0!') : Math.trunc(x / y); },
    EVEN: a => { const x = toNum(a[0]); return isErr(x) ? x : Math.sign(x) * Math.ceil(Math.abs(x) / 2) * 2; },
    ODD: a => { const x = toNum(a[0]); return isErr(x) ? x : (x < 0 ? -1 : 1) * (Math.ceil((Math.abs(x) - 1) / 2) * 2 + 1); },
    FACT: a => { const n = toNum(a[0]); if (isErr(n)) return n; if (n < 0 || n > 170) return ERR('#NUM!'); let r = 1; for (let i = 2; i <= Math.trunc(n); i++) r *= i; return r; },
    GCD: a => { const n = nums(a); if (isErr(n)) return n; const g2 = (x, y) => { x = Math.abs(Math.trunc(x)); y = Math.abs(Math.trunc(y)); while (y) { const t = y; y = x % y; x = t; } return x; }; return n.length ? n.reduce(g2) : 0; },
    LCM: a => { const n = nums(a); if (isErr(n)) return n; const g2 = (x, y) => { x = Math.abs(Math.trunc(x)); y = Math.abs(Math.trunc(y)); while (y) { const t = y; y = x % y; x = t; } return x; }; return n.length ? n.reduce((x, y) => Math.abs(Math.trunc(x) * Math.trunc(y)) / (g2(x, y) || 1)) : 0; },
    COMBIN: a => { const n = toNum(a[0]), k = toNum(a[1]); if (isErr(n)) return n; if (isErr(k)) return k; if (k < 0 || n < k) return ERR('#NUM!'); const f = F.FACT([n]), g = F.FACT([k]), h = F.FACT([n - k]); return isErr(f) ? f : isErr(g) ? g : isErr(h) ? h : f / (g * h); },
    SUMSQ: a => { const n = nums(a); if (isErr(n)) return n; return n.reduce((s, x) => s + x * x, 0); },
    SUMPRODUCT: a => {
      const arrs = a.map(x => isRange(x) ? flat([x]) : [x]);
      const len = Math.max(...arrs.map(x => x.length));
      let s = 0;
      for (let i = 0; i < len; i++) { let p = 1; for (const ar of arrs) { const v = ar[i]; p *= typeof v === 'number' ? v : 0; } s += p; }
      return s;
    },
    DEGREES: a => { const x = toNum(a[0]); return isErr(x) ? x : x * 180 / Math.PI; },
    RADIANS: a => { const x = toNum(a[0]); return isErr(x) ? x : x * Math.PI / 180; },
    ASIN: a => { const x = toNum(a[0]); if (isErr(x)) return x; return Math.abs(x) > 1 ? ERR('#NUM!') : Math.asin(x); },
    ACOS: a => { const x = toNum(a[0]); if (isErr(x)) return x; return Math.abs(x) > 1 ? ERR('#NUM!') : Math.acos(x); },
    ATAN: a => { const x = toNum(a[0]); return isErr(x) ? x : Math.atan(x); },
    ATAN2: a => { const x = toNum(a[0]), y = toNum(a[1]); if (isErr(x)) return x; if (isErr(y)) return y; return x === 0 && y === 0 ? ERR('#DIV/0!') : Math.atan2(y, x); },
    SINH: a => { const x = toNum(a[0]); return isErr(x) ? x : Math.sinh(x); },
    COSH: a => { const x = toNum(a[0]); return isErr(x) ? x : Math.cosh(x); },
    TANH: a => { const x = toNum(a[0]); return isErr(x) ? x : Math.tanh(x); },
    LOG2: a => F.LOG([a[0], 2]),
    /* 统计 */
    LARGE: a => { const n = nums([a[0]]); if (isErr(n)) return n; const k = toNum(a[1]); if (isErr(k)) return k; if (k < 1 || k > n.length) return ERR('#NUM!'); return n.sort((x, y) => y - x)[Math.trunc(k) - 1]; },
    SMALL: a => { const n = nums([a[0]]); if (isErr(n)) return n; const k = toNum(a[1]); if (isErr(k)) return k; if (k < 1 || k > n.length) return ERR('#NUM!'); return n.sort((x, y) => x - y)[Math.trunc(k) - 1]; },
    PERCENTILE: a => {
      const n = nums([a[0]]); if (isErr(n)) return n;
      const k = toNum(a[1]); if (isErr(k)) return k;
      if (!n.length || k < 0 || k > 1) return ERR('#NUM!');
      n.sort((x, y) => x - y);
      const pos = k * (n.length - 1), lo = Math.floor(pos);
      return n[lo] + (n[Math.min(lo + 1, n.length - 1)] - n[lo]) * (pos - lo);
    },
    QUARTILE: a => { const q = toNum(a[1]); if (isErr(q)) return q; if (q < 0 || q > 4) return ERR('#NUM!'); return F.PERCENTILE([a[0], q / 4]); },
    MODE: a => { const n = nums(a); if (isErr(n)) return n; const cnt = new Map(); n.forEach(x => cnt.set(x, (cnt.get(x) || 0) + 1)); let best = null, bc = 1; for (const [v, c] of cnt) if (c > bc) { bc = c; best = v; } return best === null ? ERR('#N/A') : best; },
    RANK: a => { const x = toNum(a[0]); if (isErr(x)) return x; const n = nums([a[1]]); if (isErr(n)) return n; const ord = a[2] !== undefined ? toNum(a[2]) : 0; if (isErr(ord)) return ord; return 1 + n.filter(v => ord ? v < x : v > x).length; },
    GEOMEAN: a => { const n = nums(a); if (isErr(n)) return n; if (!n.length || n.some(x => x <= 0)) return ERR('#NUM!'); return Math.exp(n.reduce((s, x) => s + Math.log(x), 0) / n.length); },
    HARMEAN: a => { const n = nums(a); if (isErr(n)) return n; if (!n.length || n.some(x => x <= 0)) return ERR('#NUM!'); return n.length / n.reduce((s, x) => s + 1 / x, 0); },
    AVEDEV: a => { const n = nums(a); if (isErr(n)) return n; if (!n.length) return ERR('#NUM!'); const m = n.reduce((s, x) => s + x, 0) / n.length; return n.reduce((s, x) => s + Math.abs(x - m), 0) / n.length; },
    CORREL: a => {
      const x = nums([a[0]]), y = nums([a[1]]);
      if (isErr(x)) return x; if (isErr(y)) return y;
      if (x.length !== y.length || x.length < 2) return ERR('#N/A');
      const mx = x.reduce((s, v) => s + v, 0) / x.length, my = y.reduce((s, v) => s + v, 0) / y.length;
      let sxy = 0, sxx = 0, syy = 0;
      for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
      return sxx && syy ? sxy / Math.sqrt(sxx * syy) : ERR('#DIV/0!');
    },
    SLOPE: a => {
      const y = nums([a[0]]), x = nums([a[1]]);
      if (isErr(y)) return y; if (isErr(x)) return x;
      if (x.length !== y.length || x.length < 2) return ERR('#N/A');
      const mx = x.reduce((s, v) => s + v, 0) / x.length, my = y.reduce((s, v) => s + v, 0) / y.length;
      let sxy = 0, sxx = 0;
      for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; }
      return sxx ? sxy / sxx : ERR('#DIV/0!');
    },
    INTERCEPT: a => {
      const y = nums([a[0]]), x = nums([a[1]]);
      if (isErr(y)) return y; if (isErr(x)) return x;
      if (x.length !== y.length || x.length < 2) return ERR('#N/A');
      const b = F.SLOPE([a[0], a[1]]); if (isErr(b)) return b;
      const mx = x.reduce((s, v) => s + v, 0) / x.length, my = y.reduce((s, v) => s + v, 0) / y.length;
      return my - b * mx;
    },
    FORECAST: a => {
      const x = toNum(a[0]); if (isErr(x)) return x;
      const b = F.SLOPE([a[1], a[2]]); if (isErr(b)) return b;
      const c = F.INTERCEPT([a[1], a[2]]); if (isErr(c)) return c;
      return c + b * x;
    },
    COUNTIFS: a => {
      if (!a.length || a.length % 2) return ERR('#VALUE!');
      const groups = [];
      for (let i = 0; i < a.length; i += 2) { if (!isRange(a[i])) return ERR('#VALUE!'); groups.push(flat([a[i]])); }
      let n = 0;
      for (let i = 0; i < groups[0].length; i++) if (groups.every((g, gi) => matchCriteria(g[i], a[gi * 2 + 1]))) n++;
      return n;
    },
    SUMIFS: a => {
      if (!isRange(a[0]) || (a.length - 1) % 2) return ERR('#VALUE!');
      const sum = flat([a[0]]), groups = [];
      for (let i = 1; i < a.length; i += 2) { if (!isRange(a[i])) return ERR('#VALUE!'); groups.push({ cells: flat([a[i]]), crit: a[i + 1] }); }
      let s = 0;
      for (let i = 0; i < sum.length; i++) if (groups.every(g => matchCriteria(g.cells[i], g.crit))) { const v = sum[i]; if (typeof v === 'number') s += v; }
      return s;
    },
    AVERAGEIFS: a => {
      if (!isRange(a[0]) || (a.length - 1) % 2) return ERR('#VALUE!');
      const sum = flat([a[0]]), groups = [];
      for (let i = 1; i < a.length; i += 2) { if (!isRange(a[i])) return ERR('#VALUE!'); groups.push({ cells: flat([a[i]]), crit: a[i + 1] }); }
      let s = 0, n = 0;
      for (let i = 0; i < sum.length; i++) if (groups.every(g => matchCriteria(g.cells[i], g.crit))) { const v = sum[i]; if (typeof v === 'number') { s += v; n++; } }
      return n ? s / n : ERR('#DIV/0!');
    },
    /* 文本 */
    TEXT: a => { const v = a[0], f = toStr(a[1]); if (isErr(v)) return v; if (isErr(f)) return f; return textFormat(v, f); },
    VALUE: a => { const s = toStr(a[0]); if (isErr(s)) return s; const t = s.replace(/[¥$€,]/g, '').trim(); const n = Number(t); return t !== '' && !isNaN(n) ? n : ERR('#VALUE!'); },
    SEARCH: a => { const f = toStr(a[0]), s = toStr(a[1]); if (isErr(f)) return f; if (isErr(s)) return s; const st = toNum(a[2] ?? 1); const i = s.toLowerCase().indexOf(f.toLowerCase(), Math.max(0, (isErr(st) ? 1 : st) - 1)); return i < 0 ? ERR('#VALUE!') : i + 1; },
    REPLACE: a => { const s = toStr(a[0]), st = toNum(a[1]), n = toNum(a[2]), nw = toStr(a[3]); if (isErr(s)) return s; if (isErr(st)) return st; if (isErr(n)) return n; if (isErr(nw)) return nw; return s.slice(0, Math.max(0, st - 1)) + nw + s.slice(Math.max(0, st - 1) + Math.max(0, n)); },
    EXACT: a => { const x = toStr(a[0]), y = toStr(a[1]); if (isErr(x)) return x; if (isErr(y)) return y; return x === y; },
    PROPER: a => { const s = toStr(a[0]); return isErr(s) ? s : s.replace(/\w\S*/g, t => t[0].toUpperCase() + t.slice(1).toLowerCase()); },
    CLEAN: a => { const s = toStr(a[0]); return isErr(s) ? s : s.replace(/[\x00-\x1f]/g, ''); },
    CHAR: a => { const n = toNum(a[0]); if (isErr(n)) return n; return n < 1 || n > 65535 ? ERR('#VALUE!') : String.fromCharCode(Math.trunc(n)); },
    CODE: a => { const s = toStr(a[0]); return isErr(s) ? s : s.length ? s.charCodeAt(0) : ERR('#VALUE!'); },
    TEXTJOIN: a => {
      const sep = toStr(a[0]); if (isErr(sep)) return sep;
      const skip = toBool(a[1]); if (isErr(skip)) return skip;
      const vals = flat(a.slice(2));
      const er = vals.find(isErr); if (er) return er;
      return vals.map(toStr).filter(x => !skip || x !== '').join(sep);
    },
    FIXED: a => { const x = toNum(a[0]), d = toNum(a[1] ?? 2); if (isErr(x)) return x; const noC = a[2] !== undefined ? toBool(a[2]) : false; const dec = Math.trunc(isErr(d) ? 2 : d); return noC ? x.toFixed(dec) : thousands(x, dec); },
    /* 查找引用 */
    HLOOKUP: a => {
      if (!isRange(a[1])) return ERR('#VALUE!');
      const key = a[0], rows = a[1].range, ri = toNum(a[2]);
      if (isErr(ri)) return ri;
      const approx = a[3] !== undefined ? toBool(a[3]) : true;
      if (isErr(approx)) return approx;
      if (ri < 1 || ri > rows.length) return ERR('#REF!');
      const head = rows[0] || [];
      if (!approx) {
        for (let c = 0; c < head.length; c++) if (matchCriteria(head[c], key)) return rows[ri - 1][c];
        return ERR('#N/A');
      }
      let best = -1;
      for (let c = 0; c < head.length; c++) {
        const v = head[c];
        const le = typeof key === 'number' && typeof v === 'number' ? v <= key : toStr(v).toLowerCase() <= toStr(key).toLowerCase();
        if (le) best = c; else break;
      }
      return best < 0 ? ERR('#N/A') : rows[ri - 1][best];
    },
    XLOOKUP: a => {
      if (!isRange(a[1]) || !isRange(a[2])) return ERR('#VALUE!');
      const look = flat([a[1]]), ret = flat([a[2]]);
      const i = look.findIndex(v => matchCriteria(v, a[0]));
      if (i < 0) return a[3] !== undefined ? a[3] : ERR('#N/A');
      return ret[i];
    },
    OFFSET: a => {
      if (!isRange(a[0])) return ERR('#VALUE!');
      const dr = toNum(a[1]), dc = toNum(a[2]);
      if (isErr(dr)) return dr; if (isErr(dc)) return dc;
      const h = a[3] !== undefined ? toNum(a[3]) : a[0].range.length;
      const w = a[4] !== undefined ? toNum(a[4]) : (a[0].range[0] || []).length;
      if (isErr(h)) return h; if (isErr(w)) return w;
      if (h < 1 || w < 1) return ERR('#REF!');
      const r0 = a[0].r0 + Math.trunc(dr), c0 = a[0].c0 + Math.trunc(dc);
      if (r0 < 0 || c0 < 0) return ERR('#REF!');
      return { range: Array.from({ length: Math.trunc(h) }, (_, r) => Array.from({ length: Math.trunc(w) }, (_, c) => cellAccess(a[0].si, r0 + r, c0 + c))), r0, c0, si: a[0].si };
    },
    TRANSPOSE: a => {
      if (!isRange(a[0])) return ERR('#VALUE!');
      const rows = a[0].range;
      const out = (rows[0] || []).map((_, c) => rows.map(row => row[c]));
      return { range: out, r0: a[0].c0, c0: a[0].r0, si: a[0].si };
    },
    ROW: a => isRange(a[0]) ? a[0].r0 + 1 : ERR('#VALUE!'),
    COLUMN: a => isRange(a[0]) ? a[0].c0 + 1 : ERR('#VALUE!'),
    /* 日期时间 */
    DATE: a => { const y = toNum(a[0]), m = toNum(a[1]), d = toNum(a[2]); if (isErr(y)) return y; if (isErr(m)) return m; if (isErr(d)) return d; return dFmt(new Date(Math.trunc(y), Math.trunc(m) - 1, Math.trunc(d))); },
    YEAR: a => { const d = dNeed(a[0]); return isErr(d) ? d : d.getFullYear(); },
    MONTH: a => { const d = dNeed(a[0]); return isErr(d) ? d : d.getMonth() + 1; },
    DAY: a => { const d = dNeed(a[0]); return isErr(d) ? d : d.getDate(); },
    HOUR: a => { const d = dNeed(a[0]); return isErr(d) ? d : d.getHours(); },
    MINUTE: a => { const d = dNeed(a[0]); return isErr(d) ? d : d.getMinutes(); },
    SECOND: a => { const d = dNeed(a[0]); return isErr(d) ? d : d.getSeconds(); },
    WEEKDAY: a => { const d = dNeed(a[0]); if (isErr(d)) return d; const t = a[1] !== undefined ? toNum(a[1]) : 1; if (isErr(t)) return t; const w = d.getDay(); return t === 2 ? (w + 6) % 7 + 1 : t === 3 ? (w + 6) % 7 : w + 1; },
    DAYS: a => { const e = dNeed(a[0]), s = dNeed(a[1]); if (isErr(e)) return e; if (isErr(s)) return s; return Math.round((dUTC(e) - dUTC(s)) / DAY_MS); },
    DATEDIF: a => {
      const s = dNeed(a[0]), e = dNeed(a[1]);
      if (isErr(s)) return s; if (isErr(e)) return e;
      if (e < s) return ERR('#NUM!');
      const u = toStr(a[2]).toLowerCase();
      let y = e.getFullYear() - s.getFullYear(), m = e.getMonth() - s.getMonth(), d = e.getDate() - s.getDate();
      if (d < 0) { m--; d += new Date(e.getFullYear(), e.getMonth(), 0).getDate(); }
      if (m < 0) { y--; m += 12; }
      switch (u) {
        case 'y': return y;
        case 'm': return y * 12 + m;
        case 'd': return Math.round((dUTC(e) - dUTC(s)) / DAY_MS);
        case 'ym': return m;
        case 'yd': { const e2 = new Date(s.getFullYear(), e.getMonth(), e.getDate()); if (e2 < s) e2.setFullYear(s.getFullYear() + 1); return Math.round((dUTC(e2) - dUTC(s)) / DAY_MS); }
        case 'md': return d;
        default: return ERR('#NUM!');
      }
    },
    EDATE: a => { const d = dNeed(a[0]), m = toNum(a[1]); if (isErr(d)) return d; if (isErr(m)) return m; const t = new Date(d.getFullYear(), d.getMonth() + Math.trunc(m), 1); const day = Math.min(d.getDate(), new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate()); return dFmt(new Date(t.getFullYear(), t.getMonth(), day)); },
    EOMONTH: a => { const d = dNeed(a[0]), m = toNum(a[1]); if (isErr(d)) return d; if (isErr(m)) return m; return dFmt(new Date(d.getFullYear(), d.getMonth() + Math.trunc(m) + 1, 0)); },
    DATEVALUE: a => { const d = dNeed(a[0]); return isErr(d) ? d : dFmt(d); },
    TIME: a => { const h = toNum(a[0]), m = toNum(a[1]), s = toNum(a[2]); if (isErr(h)) return h; if (isErr(m)) return m; if (isErr(s)) return s; return p2(Math.trunc(h) % 24) + ':' + p2(Math.trunc(m)) + ':' + p2(Math.trunc(s)); },
    /* 财务 */
    PMT: a => { const r = toNum(a[0]), n = toNum(a[1]), pv = toNum(a[2]); if (isErr(r)) return r; if (isErr(n)) return n; if (isErr(pv)) return pv; if (!n) return ERR('#NUM!'); return r === 0 ? -pv / n : -(pv * r) / (1 - (1 + r) ** -n); },
    FV: a => { const r = toNum(a[0]), n = toNum(a[1]), pmt = toNum(a[2]), pv = toNum(a[3] ?? 0); if (isErr(r)) return r; if (isErr(n)) return n; if (isErr(pmt)) return pmt; if (isErr(pv)) return pv; return r === 0 ? -(pv + pmt * n) : -(pv * (1 + r) ** n + pmt * (((1 + r) ** n - 1) / r)); },
    PV: a => { const r = toNum(a[0]), n = toNum(a[1]), pmt = toNum(a[2]); if (isErr(r)) return r; if (isErr(n)) return n; if (isErr(pmt)) return pmt; return r === 0 ? -pmt * n : -pmt * (1 - (1 + r) ** -n) / r; },
    NPV: a => { const r = toNum(a[0]); if (isErr(r)) return r; const n = nums(a.slice(1)); if (isErr(n)) return n; return n.reduce((s, x, i) => s + x / (1 + r) ** (i + 1), 0); },
  };

  /* ---------- 函数元数据（补全 / 用法提示 / 函数向导共用） ---------- */
  const FN_META = {
    SUM: ['SUM(数1, [数2], …)', '求和', '数学'],
    PRODUCT: ['PRODUCT(数1, [数2], …)', '乘积', '数学'],
    AVERAGE: ['AVERAGE(数1, [数2], …)', '算术平均值', '统计'],
    MIN: ['MIN(数1, [数2], …)', '最小值', '统计'],
    MAX: ['MAX(数1, [数2], …)', '最大值', '统计'],
    COUNT: ['COUNT(值1, [值2], …)', '数值单元格个数', '统计'],
    COUNTA: ['COUNTA(值1, [值2], …)', '非空单元格个数', '统计'],
    COUNTBLANK: ['COUNTBLANK(区域)', '空单元格个数', '统计'],
    MEDIAN: ['MEDIAN(数1, [数2], …)', '中位数', '统计'],
    STDEV: ['STDEV(数1, [数2], …)', '样本标准差', '统计'],
    STDEVP: ['STDEVP(数1, [数2], …)', '总体标准差', '统计'],
    VAR: ['VAR(数1, [数2], …)', '样本方差', '统计'],
    VARP: ['VARP(数1, [数2], …)', '总体方差', '统计'],
    LARGE: ['LARGE(区域, k)', '第 k 个最大值', '统计'],
    SMALL: ['SMALL(区域, k)', '第 k 个最小值', '统计'],
    PERCENTILE: ['PERCENTILE(区域, k)', '第 k 百分位数（0~1）', '统计'],
    QUARTILE: ['QUARTILE(区域,  quart)', '四分位数（0~4）', '统计'],
    MODE: ['MODE(数1, [数2], …)', '出现次数最多的值', '统计'],
    RANK: ['RANK(数, 区域, [顺序])', '排名；顺序 0 降序（默认）、1 升序', '统计'],
    GEOMEAN: ['GEOMEAN(数1, [数2], …)', '几何平均值', '统计'],
    HARMEAN: ['HARMEAN(数1, [数2], …)', '调和平均值', '统计'],
    AVEDEV: ['AVEDEV(数1, [数2], …)', '平均绝对偏差', '统计'],
    CORREL: ['CORREL(区域1, 区域2)', '相关系数', '统计'],
    SLOPE: ['SLOPE(y区域, x区域)', '线性回归斜率', '统计'],
    INTERCEPT: ['INTERCEPT(y区域, x区域)', '线性回归截距', '统计'],
    FORECAST: ['FORECAST(x, y区域, x区域)', '按线性回归预测 y 值', '统计'],
    COUNTIF: ['COUNTIF(区域, 条件)', '条件计数；条件如 ">100"、"华东"、"*鼠*"', '统计'],
    COUNTIFS: ['COUNTIFS(区域1, 条件1, [区域2, 条件2], …)', '多条件计数', '统计'],
    SUMIF: ['SUMIF(区域, 条件, [求和区域])', '条件求和', '数学'],
    SUMIFS: ['SUMIFS(求和区域, 区域1, 条件1, …)', '多条件求和', '数学'],
    AVERAGEIF: ['AVERAGEIF(区域, 条件, [均值区域])', '条件平均', '统计'],
    AVERAGEIFS: ['AVERAGEIFS(均值区域, 区域1, 条件1, …)', '多条件平均', '统计'],
    ROUND: ['ROUND(数, 位数)', '四舍五入', '数学'],
    ROUNDUP: ['ROUNDUP(数, 位数)', '向上舍入', '数学'],
    ROUNDDOWN: ['ROUNDDOWN(数, 位数)', '向下舍入', '数学'],
    CEILING: ['CEILING(数, 基数)', '向上舍入到基数倍数', '数学'],
    FLOOR: ['FLOOR(数, 基数)', '向下舍入到基数倍数', '数学'],
    MROUND: ['MROUND(数, 基数)', '四舍五入到基数倍数', '数学'],
    INT: ['INT(数)', '向下取整', '数学'],
    TRUNC: ['TRUNC(数, [位数])', '截断小数', '数学'],
    ABS: ['ABS(数)', '绝对值', '数学'],
    SIGN: ['SIGN(数)', '符号：1 / 0 / -1', '数学'],
    SQRT: ['SQRT(数)', '平方根', '数学'],
    POWER: ['POWER(底, 指数)', '幂', '数学'],
    MOD: ['MOD(被除数, 除数)', '余数', '数学'],
    QUOTIENT: ['QUOTIENT(被除数, 除数)', '商的整数部分', '数学'],
    EVEN: ['EVEN(数)', '向上舍入到偶数', '数学'],
    ODD: ['ODD(数)', '向上舍入到奇数', '数学'],
    FACT: ['FACT(数)', '阶乘', '数学'],
    GCD: ['GCD(数1, [数2], …)', '最大公约数', '数学'],
    LCM: ['LCM(数1, [数2], …)', '最小公倍数', '数学'],
    COMBIN: ['COMBIN(总数, 选取数)', '组合数', '数学'],
    SUMSQ: ['SUMSQ(数1, [数2], …)', '平方和', '数学'],
    SUMPRODUCT: ['SUMPRODUCT(区域1, [区域2], …)', '对应元素乘积之和', '数学'],
    EXP: ['EXP(数)', 'e 的幂', '数学'],
    LN: ['LN(数)', '自然对数', '数学'],
    LOG: ['LOG(数, [底])', '对数（默认底 10）', '数学'],
    LOG10: ['LOG10(数)', '常用对数', '数学'],
    LOG2: ['LOG2(数)', '以 2 为底对数', '数学'],
    SIN: ['SIN(弧度)', '正弦', '数学'],
    COS: ['COS(弧度)', '余弦', '数学'],
    TAN: ['TAN(弧度)', '正切', '数学'],
    ASIN: ['ASIN(数)', '反正弦（弧度）', '数学'],
    ACOS: ['ACOS(数)', '反余弦（弧度）', '数学'],
    ATAN: ['ATAN(数)', '反正切（弧度）', '数学'],
    ATAN2: ['ATAN2(x, y)', '坐标方位角（弧度）', '数学'],
    SINH: ['SINH(数)', '双曲正弦', '数学'],
    COSH: ['COSH(数)', '双曲余弦', '数学'],
    TANH: ['TANH(数)', '双曲正切', '数学'],
    DEGREES: ['DEGREES(弧度)', '弧度转角度', '数学'],
    RADIANS: ['RADIANS(角度)', '角度转弧度', '数学'],
    PI: ['PI()', '圆周率', '数学'],
    RAND: ['RAND()', '0~1 随机数', '数学'],
    RANDBETWEEN: ['RANDBETWEEN(下界, 上界)', '随机整数', '数学'],
    IF: ['IF(条件, 真值, [假值])', '条件判断', '逻辑'],
    IFERROR: ['IFERROR(值, 出错时的值)', '任意错误兜底', '逻辑'],
    IFNA: ['IFNA(值, 出错时的值)', '仅 #N/A 兜底', '逻辑'],
    IFS: ['IFS(条件1, 值1, [条件2, 值2], …)', '多条件依次判断', '逻辑'],
    SWITCH: ['SWITCH(表达式, 值1, 结果1, …, [默认])', '按匹配值分支', '逻辑'],
    AND: ['AND(逻辑1, [逻辑2], …)', '全部为真', '逻辑'],
    OR: ['OR(逻辑1, [逻辑2], …)', '任一为真', '逻辑'],
    XOR: ['XOR(逻辑1, [逻辑2], …)', '奇数个为真', '逻辑'],
    NOT: ['NOT(逻辑值)', '取反', '逻辑'],
    TRUE: ['TRUE()', '逻辑真', '逻辑'],
    FALSE: ['FALSE()', '逻辑假', '逻辑'],
    ISBLANK: ['ISBLANK(值)', '是否为空', '信息'],
    ISNUMBER: ['ISNUMBER(值)', '是否数值', '信息'],
    ISTEXT: ['ISTEXT(值)', '是否文本', '信息'],
    ISLOGICAL: ['ISLOGICAL(值)', '是否逻辑值', '信息'],
    ISERROR: ['ISERROR(值)', '是否任意错误', '信息'],
    ISERR: ['ISERR(值)', '是否除 #N/A 外的错误', '信息'],
    ISNA: ['ISNA(值)', '是否 #N/A', '信息'],
    NA: ['NA()', '返回 #N/A', '信息'],
    N: ['N(值)', '转为数值', '信息'],
    CONCATENATE: ['CONCATENATE(文本1, [文本2], …)', '连接文本', '文本'],
    CONCAT: ['CONCAT(文本1, [文本2], …)', '连接文本', '文本'],
    TEXTJOIN: ['TEXTJOIN(分隔符, 忽略空, 文本1, …)', '按分隔符连接文本', '文本'],
    LEN: ['LEN(文本)', '字符长度', '文本'],
    LEFT: ['LEFT(文本, [n])', '左侧子串', '文本'],
    RIGHT: ['RIGHT(文本, [n])', '右侧子串', '文本'],
    MID: ['MID(文本, 起点, n)', '中间子串', '文本'],
    UPPER: ['UPPER(文本)', '转大写', '文本'],
    LOWER: ['LOWER(文本)', '转小写', '文本'],
    PROPER: ['PROPER(文本)', '单词首字母大写', '文本'],
    TRIM: ['TRIM(文本)', '去多余空格', '文本'],
    CLEAN: ['CLEAN(文本)', '去控制字符', '文本'],
    REPT: ['REPT(文本, n)', '重复文本', '文本'],
    FIND: ['FIND(子串, 文本, [起点])', '区分大小写查找位置', '文本'],
    SEARCH: ['SEARCH(子串, 文本, [起点])', '不区分大小写查找位置', '文本'],
    SUBSTITUTE: ['SUBSTITUTE(文本, 旧, 新)', '替换子串', '文本'],
    REPLACE: ['REPLACE(文本, 起点, n, 新)', '按位置替换', '文本'],
    EXACT: ['EXACT(文本1, 文本2)', '区分大小写比较', '文本'],
    CHAR: ['CHAR(码)', '码转字符', '文本'],
    CODE: ['CODE(文本)', '首字符编码', '文本'],
    TEXT: ['TEXT(值, 格式)', '按格式转文本：0.00、#,##0、0%、yyyy-mm-dd', '文本'],
    VALUE: ['VALUE(文本)', '文本转数值', '文本'],
    FIXED: ['FIXED(数, [位数], [无千分位])', '舍入为千分位文本', '文本'],
    VLOOKUP: ['VLOOKUP(查找值, 区域, 列号, [近似])', '纵向查找；近似 FALSE 为精确', '查找'],
    HLOOKUP: ['HLOOKUP(查找值, 区域, 行号, [近似])', '横向查找', '查找'],
    XLOOKUP: ['XLOOKUP(查找值, 查找区域, 返回区域, [未找到值])', '精确查找并返回对应值', '查找'],
    MATCH: ['MATCH(查找值, 区域, [类型])', '位置；类型 0 精确', '查找'],
    INDEX: ['INDEX(区域, 行, [列])', '按位置取值', '查找'],
    CHOOSE: ['CHOOSE(序号, 值1, [值2], …)', '按序号选择', '查找'],
    OFFSET: ['OFFSET(基点, 行移, 列移, [高], [宽])', '偏移引用区域', '查找'],
    TRANSPOSE: ['TRANSPOSE(区域)', '转置区域', '查找'],
    ROW: ['ROW(区域)', '区域首行行号', '查找'],
    COLUMN: ['COLUMN(区域)', '区域首列列号', '查找'],
    ROWS: ['ROWS(区域)', '行数', '查找'],
    COLUMNS: ['COLUMNS(区域)', '列数', '查找'],
    TODAY: ['TODAY()', '今天日期（YYYY-MM-DD）', '日期'],
    NOW: ['NOW()', '当前日期时间', '日期'],
    DATE: ['DATE(年, 月, 日)', '组合日期', '日期'],
    DATEVALUE: ['DATEVALUE(文本)', '文本转日期', '日期'],
    YEAR: ['YEAR(日期)', '年', '日期'],
    MONTH: ['MONTH(日期)', '月', '日期'],
    DAY: ['DAY(日期)', '日', '日期'],
    HOUR: ['HOUR(时间)', '时', '日期'],
    MINUTE: ['MINUTE(时间)', '分', '日期'],
    SECOND: ['SECOND(时间)', '秒', '日期'],
    TIME: ['TIME(时, 分, 秒)', '组合时间', '日期'],
    WEEKDAY: ['WEEKDAY(日期, [类型])', '星期；类型 1 周日=1（默认）', '日期'],
    DAYS: ['DAYS(结束, 开始)', '相差天数', '日期'],
    DATEDIF: ['DATEDIF(开始, 结束, 单位)', '间隔：y/m/d/ym/yd/md', '日期'],
    EDATE: ['EDATE(日期, 月数)', '偏移整月后的日期', '日期'],
    EOMONTH: ['EOMONTH(日期, 月数)', '偏移整月后的月末', '日期'],
    PMT: ['PMT(利率, 期数, 现值)', '等额本息每期付款', '财务'],
    FV: ['FV(利率, 期数, 每期付款, [现值])', '终值', '财务'],
    PV: ['PV(利率, 期数, 每期付款)', '现值', '财务'],
    NPV: ['NPV(利率, 现金流1, [现金流2], …)', '净现值', '财务'],
  };

  /* ---------- 求值 ---------- */
  function computeWorkbook(wb) {
    const cache = new Map();
    const visiting = new Set();
    cellAccess = (si, r, c) => cellValue(si, r, c);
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
      return { range: rows, r0, c0, si: target };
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
          if (n.name === 'IFNA') {
            const v = evalNode(n.args[0], si);
            return isErr(v) && v.err === '#N/A' ? (n.args[1] !== undefined ? evalNode(n.args[1], si) : '') : v;
          }
          if (n.name === 'IFS') {
            for (let i = 0; i + 1 < n.args.length; i += 2) {
              const c = toBool(evalNode(n.args[i], si));
              if (isErr(c)) return c;
              if (c) return evalNode(n.args[i + 1], si);
            }
            return ERR('#N/A');
          }
          if (n.name === 'SWITCH') {
            const v = evalNode(n.args[0], si);
            if (isErr(v)) return v;
            for (let i = 1; i + 1 < n.args.length; i += 2) {
              const c = evalNode(n.args[i], si);
              if (isErr(c)) return c;
              const eq = typeof v === 'number' && typeof c === 'number' ? v === c : toStr(v) === toStr(c);
              if (eq) return evalNode(n.args[i + 1], si);
            }
            return n.args.length % 2 === 0 ? evalNode(n.args[n.args.length - 1], si) : ERR('#N/A');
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

  return { colName, colIndex, refName, parseRef, computeWorkbook, formatValue, fmtGeneral, adjustFormula, shiftFormula, isErr, isRange, ERR, F, FN_META };
})();
if (typeof module !== 'undefined') module.exports = Engine;