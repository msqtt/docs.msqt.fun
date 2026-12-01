import { connect, sleep } from './cdp.mjs';
import fs from 'node:fs';

const FILE = '/Users/XPENG/project/md/示例文档.md';
const URL = 'http://127.0.0.1:8787/md/Users/XPENG/project/md/%E7%A4%BA%E4%BE%8B%E6%96%87%E6%A1%A3.md';
const original = fs.readFileSync(FILE, 'utf8');
const R = {};
process.on('unhandledRejection', (e) => {
  console.log('PARTIAL', JSON.stringify(R, null, 1));
  fs.writeFileSync(FILE, original);
  console.error(e);
  process.exit(1);
});
const p = await connect();
await p.viewport(1440, 900);
await p.goto(URL);
await p.waitFor(`document.querySelectorAll('.diagram-body svg').length >= 4`, 20000);

// 1. 进入编辑模式并修改
await p.key('e', { code: 'KeyE', modifiers: 2 }); // Ctrl+E
await sleep(300);
R.editVisible = await p.eval(`!document.querySelector('#edit-pane').hidden && document.querySelector('#read-pane').hidden`);
await p.eval(`(() => { const ed = document.querySelector('#editor'); ed.focus(); ed.setSelectionRange(ed.value.length, ed.value.length); })()`);
await p.send('Input.insertText', { text: '\n\n<!-- XPMD-TEST-MARKER -->\n' });
await sleep(300);
R.dirtyTitle = await p.eval(`document.querySelector('#title-text').textContent.startsWith('●')`);
R.saveEnabled = await p.eval(`!document.querySelector('#tb-save').disabled`);
R.taskListClass = await p.eval(`document.querySelectorAll('#reader li.task-list-item').length`);

// 2. Ctrl+S 保存 → 磁盘校验
await p.key('s', { code: 'KeyS', modifiers: 2 });
await sleep(700);
R.diskHasMarker = fs.readFileSync(FILE, 'utf8').includes('XPMD-TEST-MARKER');
R.cleanTitle = await p.eval(`!document.querySelector('#title-text').textContent.startsWith('●')`);
R.balloon = await p.eval(`document.querySelectorAll('#balloon-root .balloon').length > 0`);
R.savedState = await p.eval(`document.querySelector('#st-state').textContent`);

// 3. 外部修改 → 冲突检测 → 覆盖
await sleep(1700); // 确保磁盘 mtime 与上次保存间隔 > 1.5s 容差
fs.writeFileSync(FILE, original + '\n\n外部修改\n');
await sleep(200);
await p.eval(`(() => { const ed = document.querySelector('#editor'); ed.focus(); ed.setSelectionRange(ed.value.length, ed.value.length); })()`);
await p.send('Input.insertText', { text: '\n冲突测试\n' });
await sleep(200);
await p.key('s', { code: 'KeyS', modifiers: 2 });
await sleep(600);
R.conflictDialog = await p.eval(`!!document.querySelector('.dialog .dlg-text')?.textContent.includes('其他程序修改')`);
await p.shot('/tmp/xpmd-4-conflict.png');
await p.clickSel('.dialog button[data-id="overwrite"]');
await sleep(700);
R.overwriteOk = fs.readFileSync(FILE, 'utf8').includes('冲突测试');

// 4. 分屏模式
await p.key('e', { code: 'KeyE', modifiers: 2 }); // edit -> split
await sleep(300);
R.splitBoth = await p.eval(`!document.querySelector('#edit-pane').hidden && !document.querySelector('#read-pane').hidden`);
await p.eval(`(() => { const ed = document.querySelector('#editor'); ed.focus(); ed.setSelectionRange(0, 0); })()`);
await p.send('Input.insertText', { text: '# 分屏实时预览标题\n\n' });
await sleep(900);
R.splitPreview = await p.eval(`document.querySelector('#reader h1')?.textContent.includes('分屏实时预览标题')`);
await p.shot('/tmp/xpmd-5-split.png');
await p.key('e', { code: 'KeyE', modifiers: 2 }); // split -> read
await sleep(400);

// 5. 查找
await p.key('f', { code: 'KeyF', modifiers: 2 });
await sleep(200);
await p.clickSel('#find-input');
await p.type('保存');
await sleep(500);
R.findCount = await p.eval(`document.querySelector('#find-count').textContent`);
R.findMarks = await p.eval(`document.querySelectorAll('#reader mark.find-hit').length`);
await p.clickSel('#find-next');
await sleep(300);
R.findNext = await p.eval(`document.querySelector('#find-count').textContent`);
await p.shot('/tmp/xpmd-6-find.png');
await p.key('Escape', { code: 'Escape' });
await sleep(200);
R.findClosed = await p.eval(`document.querySelector('#findbar').hidden`);

// 6. 图表查看器
await p.eval(`document.querySelector('#read-pane').scrollTo({top: 700})`);
await sleep(300);
await p.clickSel('.diagram-window .dt-zoom');
await sleep(400);
R.lightboxOpen = await p.eval(`!document.querySelector('#lightbox').hidden`);
await p.clickSel('#lb-in');
await p.clickSel('#lb-in');
await sleep(200);
R.lbZoom = await p.eval(`document.querySelector('#lb-zoom-label').textContent`);
await p.shot('/tmp/xpmd-7-lightbox.png');
await p.key('Escape', { code: 'Escape' });
await sleep(200);
R.lightboxClosed = await p.eval(`document.querySelector('#lightbox').hidden`);

// 7. 主题切换
await p.eval(`(() => { const s = document.querySelector('#theme-select'); s.value = 'olive'; s.dispatchEvent(new Event('change')); })()`);
await sleep(300);
await p.shot('/tmp/xpmd-8-olive.png');
R.oliveApplied = await p.eval(`document.body.dataset.theme === 'olive'`);
await p.eval(`(() => { const s = document.querySelector('#theme-select'); s.value = 'silver'; s.dispatchEvent(new Event('change')); })()`);
await sleep(300);
await p.shot('/tmp/xpmd-9-silver.png');
await p.eval(`(() => { const s = document.querySelector('#theme-select'); s.value = 'blue'; s.dispatchEvent(new Event('change')); })()`);

// 还原磁盘文件
fs.writeFileSync(FILE, original);
console.log('RESULT', JSON.stringify(R, null, 1));
console.log('ERRORS', JSON.stringify(p.errors(), null, 1));
await p.close();