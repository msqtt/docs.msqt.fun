import { connect, sleep } from './cdp.mjs';

const DEMO = 'http://127.0.0.1:8787/md/Users/XPENG/project/md/%E7%A4%BA%E4%BE%8B%E6%96%87%E6%A1%A3.md';
const R = {};
process.on('unhandledRejection', (e) => { console.log('PARTIAL', JSON.stringify(R, null, 1)); console.error(e); process.exit(1); });
const p = await connect();
await p.viewport(1440, 900);

// 1. 欢迎页
await p.goto('http://127.0.0.1:8787/');
await sleep(600);
R.welcome = await p.eval(`!!document.querySelector('.welcome-hero') && !!document.querySelector('#w-open')`);
await p.shot('/tmp/xpmd-10-welcome.png');

// 2. 打开对话框 + 浏览 + 双击打开
await p.clickSel('#w-open');
await sleep(600);
R.browseRows = await p.eval(`document.querySelectorAll('.browse-row').length`);
await p.shot('/tmp/xpmd-11-opendialog.png');
async function dblRow(text) {
  const box = await p.eval(`(() => { const rows = [...document.querySelectorAll('.browse-row')]; const r = rows.find(x => (x.querySelector('span')?.textContent || '') === ${JSON.stringify(text)}) || rows.find(x => x.textContent.includes(${JSON.stringify(text)})); if (!r) return null; r.scrollIntoView({ block: 'center' }); const b = r.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
  if (!box) throw new Error('browse row not found: ' + text);
  await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  await sleep(60);
  await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 2 });
  await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 2 });
  await sleep(500);
}
await dblRow('project');
await dblRow('md');
R.browsedIntoDir = await p.eval(`document.querySelector('#browse-path').textContent.endsWith('/project/md')`);
await dblRow('示例文档.md');
await sleep(1200);
R.openedViaBrowse = await p.eval(`document.querySelector('#address').value.includes('示例文档.md')`);
R.taskListClass = await p.eval(`document.querySelectorAll('#reader li.task-list-item').length`);

// 3. 菜单
await p.clickSel('.menu-btn[data-menu="view"]');
await sleep(250);
R.menuItems = await p.eval(`document.querySelectorAll('.menu-dropdown .menu-item').length`);
await p.shot('/tmp/xpmd-12-menu.png');
await p.key('Escape', { code: 'Escape' });
await sleep(150);

// 4. 窗口管理
await p.clickSel('#btn-min');
await sleep(250);
R.minimized = await p.eval(`document.querySelector('#app-window').hidden`);
await p.clickSel('#task-app');
await sleep(250);
R.restored = await p.eval(`!document.querySelector('#app-window').hidden`);
await p.clickSel('#btn-max');
await sleep(250);
R.maximized = await p.eval(`document.querySelector('#app-window').offsetWidth === innerWidth`);
await p.clickSel('#btn-max');
await sleep(250);
const before = await p.eval(`(() => { const w = document.querySelector('#app-window'); return { l: w.offsetLeft, t: w.offsetTop }; })()`);
const tb = await p.eval(`(() => { const b = document.querySelector('#title-bar').getBoundingClientRect(); return { x: b.x + 200, y: b.y + 10 }; })()`);
await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: tb.x, y: tb.y, button: 'left', clickCount: 1 });
await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: tb.x + 60, y: tb.y + 40, button: 'left', buttons: 1 });
await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tb.x + 60, y: tb.y + 40, button: 'left' });
await sleep(250);
const after = await p.eval(`(() => { const w = document.querySelector('#app-window'); return { l: w.offsetLeft, t: w.offsetTop }; })()`);
R.dragMoved = Math.abs(after.l - before.l - 60) < 4 && Math.abs(after.t - before.t - 40) < 4;
await p.clickSel('#btn-close');
await sleep(250);
R.closed = await p.eval(`document.querySelector('#app-window').hidden && document.querySelector('#task-app').hidden`);
await p.clickSel('#start-button');
await sleep(300);
await p.shot('/tmp/xpmd-13-startmenu.png');
await p.clickSel('#start-menu [data-act="restore"]');
await sleep(300);
R.reopened = await p.eval(`!document.querySelector('#app-window').hidden`);

// 5. 错误路径
await p.goto('http://127.0.0.1:8787/md/Users/XPENG/project/md/nope.md');
await sleep(800);
R.errorDialog = await p.eval(`document.querySelector('.dialog .dlg-text')?.textContent.includes('找不到文件')`);
await p.shot('/tmp/xpmd-14-error.png');
await p.clickSel('.dialog button[data-id="open"]');
await sleep(500);
R.errorToOpen = await p.eval(`!!document.querySelector('#browse-list')`);
await p.clickSel('.dialog button[data-id="cancel"]');
await sleep(200);

// 6. 字号
await p.goto(DEMO);
await p.waitFor(`document.querySelectorAll('.diagram-body svg').length >= 4`, 20000);
await p.key('=', { code: 'Equal', modifiers: 2 });
await sleep(200);
R.fontStep = await p.eval(`getComputedStyle(document.querySelector('#reader')).fontSize`);

// 7. 移动端
await p.viewport(390, 844, true);
await p.goto(DEMO);
await p.waitFor(`document.querySelectorAll('.diagram-body svg').length >= 4`, 20000);
await sleep(500);
R.mobileSidebarHidden = await p.eval(`getComputedStyle(document.querySelector('#sidebar')).transform !== 'none'`);
R.mobileNoHOverflow = await p.eval(`document.documentElement.scrollWidth <= innerWidth + 1`);
await p.shot('/tmp/xpmd-15-mobile.png');
await p.clickSel('#tb-toc');
await sleep(400);
R.mobileSidebarOpen = await p.eval(`document.body.classList.contains('sidebar-visible')`);
await p.shot('/tmp/xpmd-16-mobile-sidebar.png');
await p.clickSel('#tb-toc');
await sleep(300);
await p.eval(`document.querySelector('#mode-tabs button[data-mode="split"]').click()`);
await sleep(600);
R.mobileSplitStacked = await p.eval(`getComputedStyle(document.querySelector('#content')).flexDirection === 'column'`);
await p.shot('/tmp/xpmd-17-mobile-split.png');
await p.key('o', { code: 'KeyO', modifiers: 2 });
await sleep(600);
R.mobileDialogFits = await p.eval(`(() => { const d = document.querySelector('.dialog'); if (!d) return false; const b = d.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth; })()`);
await p.shot('/tmp/xpmd-18-mobile-dialog.png');

console.log('RESULT', JSON.stringify(R, null, 1));
console.log('ERRORS', JSON.stringify(p.errors().filter((e) => !e.includes('409')), null, 1));
await p.close();