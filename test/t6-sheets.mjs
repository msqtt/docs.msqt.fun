import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, sleep } from './cdp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'test', 'fixtures');
const BASE = 'http://127.0.0.1:8787';
const urlFor = (p) => BASE + '/sheets' + p.split('/').map(encodeURIComponent).join('/');
const mdUrlFor = (p) => BASE + '/md' + p.split('/').map(encodeURIComponent).join('/');

let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' | ' + extra : ''));
  if (!cond) failures++;
}

const p = await connect();
await p.viewport(1440, 900);

/* 1. CSV 深链打开 */
await p.goto(urlFor(path.join(FIX, 'sales.csv')));
let ok = await p.waitFor(`document.querySelector('td[data-r="1"][data-c="3"]')?.textContent === '24000'`);
check('csv: D2=24000', ok);
const csvStats = await p.eval(`(() => ({
  title: document.title,
  a2: document.querySelector('td[data-r="1"][data-c="0"]')?.textContent,
  status: document.querySelector('#statusMsg').textContent,
  tabs: document.querySelectorAll('#sheetTabs button').length,
  url: location.pathname,
  search: location.search
}))()`);
check('csv: 标题含文件名', csvStats.title.includes('sales'), csvStats.title);
check('csv: URL 为 /sheets/{path} 无查询串', csvStats.url.startsWith('/sheets/') && csvStats.url.endsWith('sales.csv') && csvStats.search === '', csvStats.url + csvStats.search);
check('csv: A2=华东', csvStats.a2 === '华东', csvStats.a2);
check('csv: 状态显示已打开', csvStats.status.includes('已打开'), csvStats.status);
check('csv: 单工作表', csvStats.tabs === 1, String(csvStats.tabs));
await p.shot('/tmp/xpsheets-1-csv.png');

/* 2. XLSX 深链打开（多表 + 公式） */
await p.goto(urlFor(path.join(FIX, 'sales.xlsx')));
ok = await p.waitFor(`document.querySelector('td[data-r="1"][data-c="4"]')?.textContent === '130000'`);
check('xlsx: E2=SUM(D2:D4)=130000', ok);
const xStats = await p.eval(`(() => ({
  tabs: [...document.querySelectorAll('#sheetTabs button')].map(b => b.textContent),
  title: document.title
}))()`);
check('xlsx: 两个工作表', xStats.tabs.join(',') === '销售,月度', xStats.tabs.join(','));
await p.clickSel('#sheetTabs [data-idx="1"]');
ok = await p.waitFor(`document.querySelector('td[data-r="2"][data-c="1"]')?.textContent === '6500'`);
check('xlsx: 切换月度表 B3=6500', ok);
await p.shot('/tmp/xpsheets-2-xlsx.png');

/* 3. 编辑后 Ctrl+S 保存回磁盘 */
const tmpCsv = '/tmp/xpsheets-save-test.csv';
fs.copyFileSync(path.join(FIX, 'sales.csv'), tmpCsv);
await p.goto(urlFor(tmpCsv));
await p.waitFor(`document.querySelector('td[data-r="1"][data-c="2"]')?.textContent === '120'`);
await p.clickSel('td[data-r="1"][data-c="2"]');
await p.type('150');
await p.key('Enter', { code: 'Enter' });
await sleep(300);
await p.key('s', { code: 'KeyS', modifiers: 2 });
ok = await p.waitFor(`document.querySelector('#statusMsg').textContent.includes('已保存到')`);
check('save: 状态显示已保存到磁盘', ok);
await sleep(400);
const disk = fs.readFileSync(tmpCsv, 'utf8');
check('save: 磁盘文件已更新 150', disk.includes('150') && !disk.includes(',120,'), disk.split('\n')[1]);
check('save: BOM 与结构保留', disk.charCodeAt(0) === 0xfeff && disk.split('\n').length >= 5);
await p.shot('/tmp/xpsheets-3-saved.png');

/* 4. 服务器文件对话框浏览打开 */
await p.clickSel('.menu[data-menu="file"] .menu-title');
await sleep(200);
await p.clickSel('li[data-act="open-server"]');
await p.waitFor(`!document.querySelector('#serverDialog').hidden`);
await p.eval(`(() => { const i = document.querySelector('#svPath'); i.value = ${JSON.stringify(FIX)}; i.dispatchEvent(new Event('input')); })()`);
await p.clickSel('#svGo');
let ok2 = await p.waitFor(`[...document.querySelectorAll('#svList .sv-row')].some(r => r.textContent.includes('sales.xlsx'))`);
check('dialog: 列出 fixtures 目录', ok2);
const rows = await p.eval(`[...document.querySelectorAll('#svList .sv-row')].map(r => r.textContent)`);
check('dialog: 含 sales.xlsx', rows.some(r => r.includes('sales.xlsx')), rows.join(' | '));
await p.eval(`(() => { const r = [...document.querySelectorAll('#svList .sv-row')].find(x => x.textContent.includes('sales.xlsx')); r.click(); })()`);
await p.clickSel('#svOpen');
ok = await p.waitFor(`document.title.includes('sales') && document.querySelectorAll('#sheetTabs button').length === 2`);
check('dialog: 打开 sales.xlsx', ok);
check('dialog: URL 已更新', await p.eval(`location.pathname.includes('sales.xlsx')`));
await p.shot('/tmp/xpsheets-4-dialog.png');

/* 5. docs /md/ 回归 */
await p.goto(mdUrlFor(path.join(ROOT, '示例文档.md')));
ok = await p.waitFor(`document.querySelector('#reader') && document.querySelector('#reader').textContent.length > 100`, 20000);
check('md: 阅读器仍正常渲染', ok);
const mdTitle = await p.eval(`document.querySelector('#title-text')?.textContent || document.title`);
check('md: 标题含示例文档', mdTitle.includes('示例文档'), mdTitle);
await p.shot('/tmp/xpsheets-5-md.png');

/* 5b. /sheets/{path}.md 别名 → docs 阅读器 */
await p.goto(BASE + '/sheets' + path.join(ROOT, '示例文档.md').split('/').map(encodeURIComponent).join('/'));
ok = await p.waitFor(`document.querySelector('#reader') && document.querySelector('#reader').textContent.length > 100`, 20000);
check('md: /sheets/*.md 别名打开阅读器', ok);

/* 6. 移动端 CSV 深链 */
await p.viewport(393, 851, true);
await p.goto(urlFor(path.join(FIX, 'sales.csv')));
ok = await p.waitFor(`document.querySelector('td[data-r="1"][data-c="3"]')?.textContent === '24000'`);
check('mobile: csv 打开正常', ok);
const mStats = await p.eval(`(() => { const w = document.querySelector('#appWindow').getBoundingClientRect(); return { right: w.right, inner: innerWidth }; })()`);
check('mobile: 窗口不超出视口', mStats.right <= mStats.inner + 1, JSON.stringify(mStats));
await p.shot('/tmp/xpsheets-6-mobile.png');

const errs = p.errors();
check('无页面错误', errs.length === 0, JSON.stringify(errs.slice(0, 5)));
await p.close();
fs.unlinkSync(tmpCsv);
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);