import { connect, sleep } from './cdp.mjs';

const URL = 'http://127.0.0.1:8787/md/Users/XPENG/project/md/%E7%A4%BA%E4%BE%8B%E6%96%87%E6%A1%A3.md';
const p = await connect();
await p.viewport(1440, 900);
await p.goto(URL);

const ok = await p.waitFor(`document.querySelectorAll('.diagram-body svg').length >= 4`, 20000);
await sleep(800);

const stats = await p.eval(`(() => ({
  title: document.title,
  titleBar: document.querySelector('#title-text').textContent,
  address: document.querySelector('#address').value,
  diagrams: document.querySelectorAll('.diagram-body svg').length,
  diagramErrors: document.querySelectorAll('.diagram-error').length,
  codeWindows: document.querySelectorAll('.code-window').length,
  tocItems: document.querySelectorAll('#toc a').length,
  fileTreeRows: document.querySelectorAll('#filetree .ft-row').length,
  tables: document.querySelectorAll('#reader table').length,
  images: document.querySelectorAll('#reader img.xp-img').length,
  checkboxes: document.querySelectorAll('#reader input[type=checkbox]').length,
  hljs: document.querySelectorAll('#reader .hljs-keyword').length,
  words: document.querySelector('#st-words').textContent,
  state: document.querySelector('#st-state').textContent,
  windowVisible: !document.querySelector('#app-window').hidden,
  taskbar: !!document.querySelector('#task-app') && !document.querySelector('#task-app').hidden,
  clock: document.querySelector('#tray-clock').textContent,
  bodyTheme: document.body.dataset.theme,
  mermaidNodeFill: (() => { const n = document.querySelector('.diagram-body svg .node rect, .diagram-body svg .node polygon'); return n ? getComputedStyle(n).fill : null; })(),
  scrollHeight: document.querySelector('#read-pane').scrollHeight
}))()`);
console.log('STATS', JSON.stringify(stats, null, 1));
console.log('ERRORS', JSON.stringify(p.errors(), null, 1));
console.log('CONSOLE', JSON.stringify(p.console().slice(0, 10), null, 1));

await p.shot('/tmp/xpmd-1-top.png');
await p.eval(`document.querySelector('#read-pane').scrollTo({top: 900})`);
await sleep(400);
await p.shot('/tmp/xpmd-2-diagrams.png');
await p.eval(`document.querySelector('#read-pane').scrollTo({top: document.querySelector('#read-pane').scrollHeight})`);
await sleep(400);
await p.shot('/tmp/xpmd-3-bottom.png');
console.log('WAIT-OK', ok);
await p.close();