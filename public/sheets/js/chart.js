'use strict';
/* 图表向导：canvas 绘制柱形 / 折线 / 饼图 */
const ChartXP = (() => {
  const PALETTE = ['#3a6ea5', '#e8a33d', '#4c9a4c', '#c0504d', '#8064a2', '#4bacc6', '#d4708f', '#7f7f7f'];

  function draw(canvas, opts) {
    const { type, title, labels, series } = opts;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = 560, H = 320;
    canvas.width = W * dpr; canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#123a6a';
    ctx.font = 'bold 14px Tahoma, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title || '图表', W / 2, 22);

    if (!series.length || !labels.length) {
      ctx.fillStyle = '#8899aa'; ctx.font = '12px Tahoma, sans-serif';
      ctx.fillText('请先在工作表中选择包含数据的区域', W / 2, H / 2);
      return;
    }
    if (type === 'pie') drawPie(ctx, W, H, labels, series);
    else drawAxis(ctx, W, H, type, labels, series);
  }

  function niceMax(v) {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const d = v / p;
    const m = d <= 1 ? 1 : d <= 2 ? 2 : d <= 2.5 ? 2.5 : d <= 5 ? 5 : 10;
    return m * p;
  }
  const fmt = n => Math.abs(n) >= 10000 ? (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1) + 'k' : (Number.isInteger(n) ? String(n) : n.toFixed(1));

  function drawAxis(ctx, W, H, type, labels, series) {
    const short = labels.map(lb => { const t = String(lb); return t.length > 8 ? t.slice(0, 7) + '…' : t; });
    ctx.font = '10px Tahoma, sans-serif';
    const maxLW = short.reduce((a, t) => Math.max(a, ctx.measureText(t).width), 0);
    const rotate = maxLW > (W - 66) / labels.length - 4;
    const L = 52, R = 14, T = 36, B = rotate ? 62 : 44;
    const pw = W - L - R, ph = H - T - B;
    let max = 0, min = 0;
    series.forEach(s => s.values.forEach(v => { if (v > max) max = v; if (v < min) min = v; }));
    max = niceMax(max || 1); min = min < 0 ? -niceMax(-min) : 0;
    const y = v => T + ph - ((v - min) / (max - min)) * ph;

    ctx.strokeStyle = '#d8d4c8'; ctx.fillStyle = '#5a6a88';
    ctx.font = '10px Tahoma, sans-serif'; ctx.textAlign = 'right'; ctx.lineWidth = 1;
    const steps = 5;
    for (let i = 0; i <= steps; i++) {
      const v = min + (max - min) * i / steps, yy = Math.round(y(v)) + .5;
      ctx.beginPath(); ctx.moveTo(L, yy); ctx.lineTo(W - R, yy); ctx.stroke();
      ctx.fillText(fmt(v), L - 6, yy + 3);
    }
    ctx.strokeStyle = '#8899aa';
    ctx.beginPath(); ctx.moveTo(L + .5, T); ctx.lineTo(L + .5, T + ph); ctx.lineTo(W - R, T + ph); ctx.stroke();
    if (min < 0) { ctx.strokeStyle = '#8899aa'; ctx.beginPath(); ctx.moveTo(L, Math.round(y(0)) + .5); ctx.lineTo(W - R, Math.round(y(0)) + .5); ctx.stroke(); }

    const n = labels.length;
    const slot = pw / n;
    ctx.fillStyle = '#333';
    short.forEach((t, i) => {
      const x = L + slot * (i + .5);
      if (rotate) {
        ctx.save(); ctx.translate(x + 3, T + ph + 8); ctx.rotate(-Math.PI / 5);
        ctx.textAlign = 'right'; ctx.fillText(t, 0, 0); ctx.restore();
      } else {
        ctx.textAlign = 'center'; ctx.fillText(t, x, T + ph + 14);
      }
    });
    ctx.textAlign = 'center';

    if (type === 'bar') {
      const groupW = slot * .72, bw = groupW / series.length;
      series.forEach((s, si) => {
        s.values.forEach((v, i) => {
          if (v == null || isNaN(v)) return;
          const x = L + slot * i + (slot - groupW) / 2 + bw * si;
          const y0 = y(Math.max(0, v)), y1 = y(Math.min(0, v));
          const h = Math.max(1, y1 - y0);
          const g = ctx.createLinearGradient(x, 0, x + bw, 0);
          g.addColorStop(0, s.color); g.addColorStop(1, shade(s.color, -22));
          ctx.fillStyle = g;
          ctx.fillRect(x, y0, bw - 1.5, h);
          ctx.strokeStyle = shade(s.color, -40); ctx.lineWidth = .8;
          ctx.strokeRect(x + .4, y0 + .4, bw - 2.3, h - .8);
        });
      });
      if (n * series.length <= 24) {
        ctx.fillStyle = '#333'; ctx.font = '9px Tahoma, sans-serif';
        series.forEach((s, si) => s.values.forEach((v, i) => {
          if (v == null || isNaN(v)) return;
          const x = L + slot * i + (slot - groupW) / 2 + bw * si + (bw - 1.5) / 2;
          ctx.fillText(fmt(v), x, y(Math.max(0, v)) - 3);
        }));
      }
    } else {
      series.forEach(s => {
        ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.beginPath();
        let started = false;
        s.values.forEach((v, i) => {
          if (v == null || isNaN(v)) return;
          const x = L + slot * (i + .5), yy = y(v);
          if (!started) { ctx.moveTo(x, yy); started = true; } else ctx.lineTo(x, yy);
        });
        ctx.stroke();
        s.values.forEach((v, i) => {
          if (v == null || isNaN(v)) return;
          const x = L + slot * (i + .5), yy = y(v);
          ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, yy, 3.2, 0, 7); ctx.fill();
          ctx.strokeStyle = s.color; ctx.lineWidth = 1.6; ctx.stroke();
        });
      });
    }
    legend(ctx, W, H, series);
  }

  function drawPie(ctx, W, H, labels, series) {
    const s = series[0];
    const vals = s.values.map(v => (typeof v === 'number' && v > 0 ? v : 0));
    const total = vals.reduce((a, b) => a + b, 0);
    const cx = W * .38, cy = (H + 26) / 2, r = Math.min(W * .3, H * .34);
    if (!total) {
      ctx.fillStyle = '#8899aa'; ctx.font = '12px Tahoma, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('饼图需要正数数据', W / 2, H / 2); return;
    }
    let a = -Math.PI / 2;
    vals.forEach((v, i) => {
      if (!v) return;
      const a2 = a + (v / total) * Math.PI * 2;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, r, a, a2); ctx.closePath();
      ctx.fillStyle = PALETTE[i % PALETTE.length]; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
      const mid = (a + a2) / 2, pct = v / total;
      if (pct > .04) {
        const lx = cx + Math.cos(mid) * r * .68, ly = cy + Math.sin(mid) * r * .68;
        ctx.fillStyle = '#fff'; ctx.font = 'bold 10px Tahoma, sans-serif'; ctx.textAlign = 'center';
        ctx.fillText((pct * 100).toFixed(1) + '%', lx, ly + 3);
      }
      a = a2;
    });
    ctx.font = '10px Tahoma, sans-serif'; ctx.textAlign = 'left';
    const lx = W * .72; let ly = 48;
    labels.forEach((lb, i) => {
      if (ly > H - 12) return;
      ctx.fillStyle = PALETTE[i % PALETTE.length]; ctx.fillRect(lx, ly - 8, 10, 10);
      ctx.strokeStyle = '#888'; ctx.lineWidth = .6; ctx.strokeRect(lx, ly - 8, 10, 10);
      ctx.fillStyle = '#333';
      const t = String(lb); ctx.fillText(t.length > 12 ? t.slice(0, 11) + '…' : t, lx + 15, ly);
      ly += 16;
    });
  }

  function legend(ctx, W, H, series) {
    if (series.length < 2) return;
    ctx.font = '10px Tahoma, sans-serif'; ctx.textAlign = 'left';
    let x = 52; const y = H - 10;
    series.forEach(s => {
      const name = s.name.length > 10 ? s.name.slice(0, 9) + '…' : s.name;
      const w = ctx.measureText(name).width + 24;
      if (x + w > W - 8) return;
      ctx.fillStyle = s.color; ctx.fillRect(x, y - 8, 10, 10);
      ctx.strokeStyle = '#888'; ctx.lineWidth = .6; ctx.strokeRect(x, y - 8, 10, 10);
      ctx.fillStyle = '#333'; ctx.fillText(name, x + 14, y);
      x += w;
    });
  }

  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const r = Math.max(0, Math.min(255, (n >> 16) + amt));
    const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
    const b = Math.max(0, Math.min(255, (n & 255) + amt));
    return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0');
  }

  /* 从选区矩阵提取 labels + series：首列若为文本则作标签，首行若为文本则作系列名 */
  function extract(matrix) {
    if (!matrix.length) return { labels: [], series: [] };
    const firstColText = matrix.some(row => typeof row[0] === 'string' && row[0] !== '' && isNaN(Number(row[0])));
    const firstRowText = matrix[0].some(v => typeof v === 'string' && v !== '' && isNaN(Number(v)));
    let m = matrix.map(r => r.slice());
    let labels = null, names = null;
    if (firstColText) { labels = m.map(r => r[0]); m = m.map(r => r.slice(1)); }
    if (firstRowText && m.length > 1) { names = m[0]; m = m.slice(1); if (labels) labels = labels.slice(1); }
    if (!m.length || !m[0].length) return { labels: [], series: [] };
    if (!labels) labels = m.map((_, i) => '项 ' + (i + 1));
    const cols = m[0].length;
    const series = [];
    for (let c = 0; c < cols; c++) {
      const values = m.map(r => typeof r[c] === 'number' ? r[c] : (r[c] !== '' && r[c] != null && !isNaN(Number(r[c])) ? Number(r[c]) : null));
      if (values.every(v => v == null)) continue;
      series.push({ name: names && names[c] != null && names[c] !== '' ? String(names[c]) : '系列 ' + (c + 1), values, color: PALETTE[series.length % PALETTE.length] });
    }
    return { labels, series };
  }

  return { draw, extract, PALETTE };
})();
if (typeof module !== 'undefined') module.exports = ChartXP;