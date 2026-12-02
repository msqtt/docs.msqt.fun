// 复刻 GitHub Pages 的本地静态服务：组装 dist（同 pages.yml）+ 404.html 深链回退。
// 用法: node test/serve-pages.mjs  （默认 127.0.0.1:8788，base /docs.msqt.fun）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const repo = path.resolve(import.meta.dirname, '..');
const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'xpmd-pages-'));
fs.cpSync(path.join(repo, 'public'), dist, { recursive: true });
for (const f of ['404.html', '.nojekyll', 'CNAME', '示例文档.md']) {
  fs.copyFileSync(path.join(repo, f), path.join(dist, f));
}
fs.mkdirSync(path.join(dist, 'test/fixtures'), { recursive: true });
for (const f of ['sales.csv', 'sales.xlsx']) {
  fs.copyFileSync(path.join(repo, 'test/fixtures', f), path.join(dist, 'test/fixtures', f));
}

const base = process.env.BASE || '/docs.msqt.fun';
const port = Number(process.env.PORT || 8788);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json',
  '.csv': 'text/csv; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon'
};

http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (base !== '/' && p.startsWith(base)) p = p.slice(base.length) || '/';
  let file = path.join(dist, p);
  if (!file.startsWith(dist)) { res.writeHead(403); return res.end('forbidden'); }
  try { if (fs.statSync(file).isDirectory()) file = path.join(file, 'index.html'); } catch { /* fallthrough */ }
  fs.readFile(file, (err, buf) => {
    if (err) {
      fs.readFile(path.join(dist, '404.html'), (e2, b2) => {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(e2 ? 'Not found' : b2);
      });
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(buf);
  });
}).listen(port, '127.0.0.1', () => console.log(`pages static on http://127.0.0.1:${port}${base} (dist=${dist})`));