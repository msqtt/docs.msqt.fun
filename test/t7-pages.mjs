import path from 'node:path';
import { connect, sleep } from './cdp.mjs';

const BASE = 'http://127.0.0.1:8788/docs.msqt.fun';
let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' | ' + extra : ''));
  if (!cond) failures++;
}

const p = await connect();
await p.send('Network.enable');
await p.viewport(1440, 900);

/* 1. /sheets/{path} CSV 深链（404 重定向 → 静态读取仓库文件） */
await p.goto(BASE + '/sheets/test/fixtures/sales.csv');
let ok = await p.waitFor(`document.querySelector('td[data-r="1"][data-c="3"]')?.textContent === '24000'`, 15000);
check('pages csv: D2=24000', ok);
const u1raw = await p.eval(`location.pathname + location.search`);
const u1 = u1raw.replace(/^\/docs\.msqt\.fun/, '');
check('pages csv: URL 保持 /sheets/{path}', u1 === '/sheets/test/fixtures/sales.csv', u1raw);
const hidden = await p.waitFor(`[...document.querySelectorAll('[data-act="open-server"],[data-act="save-server"]')].every(li => li.style.display === 'none')`, 8000);
check('pages: 服务器菜单项已隐藏', hidden);
await p.shot('/tmp/xppages-1-csv.png');

/* 2. XLSX 深链 + 公式 */
await p.goto(BASE + '/sheets/test/fixtures/sales.xlsx');
ok = await p.waitFor(`document.querySelector('td[data-r="1"][data-c="4"]')?.textContent === '130000'`, 15000);
check('pages xlsx: E2=130000', ok);
const tabs = await p.eval(`[...document.querySelectorAll('#sheetTabs button')].map(b => b.textContent).join(',')`);
check('pages xlsx: 双工作表', tabs === '销售,月度', tabs);

/* 3. Ctrl+S 静态模式 → 保存到浏览器提示 */
await p.key('s', { code: 'KeyS', modifiers: 2 });
ok = await p.waitFor(`!document.querySelector('#toast').hidden && document.querySelector('#toast').textContent.includes('静态')`, 6000);
check('pages: Ctrl+S 提示只读并保存浏览器', ok);

/* 4. /md/ 深链回归（静态读取仓库 markdown） */
await p.goto(BASE + '/md/' + encodeURIComponent('示例文档.md'));
ok = await p.waitFor(`document.querySelector('#reader') && document.querySelector('#reader').textContent.length > 100`, 20000);
check('pages md: 阅读器渲染', ok);
const mdT = await p.eval(`document.querySelector('#title-text')?.textContent || document.title`);
check('pages md: 标题', mdT.includes('示例文档'), mdT);
await p.shot('/tmp/xppages-2-md.png');

/* 4b. /sheets/{path}.md 别名 → docs 阅读器 */
await p.goto(BASE + '/sheets/' + encodeURIComponent('示例文档.md'));
ok = await p.waitFor(`document.querySelector('#reader') && document.querySelector('#reader').textContent.length > 100`, 20000);
check('pages md: /sheets/*.md 别名', ok);

/* 5. 站点首页 */
await p.goto(BASE + '/');
ok = await p.waitFor(`document.querySelector('#app-window') || document.querySelector('#desktop')`, 10000);
check('pages: 首页加载', ok);

/* 6. sheets 独立入口 */
await p.goto(BASE + '/sheets/');
ok = await p.waitFor(`document.querySelector('#gridWrap') && document.querySelectorAll('#sheetTabs button').length >= 1`, 10000);
check('pages: sheets 独立入口', ok);

/* 7. 移动端深链 */
await p.viewport(393, 851, true);
await p.goto(BASE + '/sheets/test/fixtures/sales.csv');
ok = await p.waitFor(`document.querySelector('td[data-r="1"][data-c="3"]')?.textContent === '24000'`, 15000);
check('pages mobile: csv 打开', ok);
await p.shot('/tmp/xppages-3-mobile.png');

const errs = p.errors().filter(e => !e.includes('favicon') && !e.includes('404'));
check('无页面脚本错误', errs.length === 0, JSON.stringify(errs.slice(0, 5)));
const bad = p.events
  .filter(e => e.method === 'Network.responseReceived' && e.params.response.status >= 400)
  .map(e => e.params.response.url)
  .filter(u => !u.includes('/api/') && !u.includes('/md/') && !/\.(csv|tsv|xlsx|xls|md)$/i.test(u));
check('无意外资源 404', bad.length === 0, JSON.stringify(bad.slice(0, 5)));
await p.close();
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);