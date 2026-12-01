import { connect, sleep } from './cdp.mjs';

const URL_DOC = 'http://127.0.0.1:8787/md/Users/XPENG/project/network/tag-scripts/RULES.md';
const p = await connect();
const R = {};

await p.viewport(1440, 900);
await p.goto(URL_DOC);
await p.waitFor(`document.querySelector('#reader').textContent.length > 200`, 15000);
await sleep(1200);

R.deeplink = await p.eval(`(() => {
  const w = document.querySelector('#app-window'); const r = w.getBoundingClientRect();
  return {
    maximized: w.classList.contains('maximized'),
    aria: document.querySelector('#btn-max').getAttribute('aria-label'),
    fillsViewport: r.x === 0 && r.y === 0 && Math.abs(r.width - innerWidth) < 2 && Math.abs(r.height - (innerHeight - 36)) < 2,
    title: document.querySelector('#title-text').textContent,
    readerChars: document.querySelector('#reader').textContent.length
  };
})()`);
await p.shot('/tmp/xpmd-max-1-deeplink.png');

await p.clickSel('#btn-max');
await sleep(400);
R.restored = await p.eval(`(() => {
  const w = document.querySelector('#app-window'); const r = w.getBoundingClientRect();
  return { maximized: w.classList.contains('maximized'), aria: document.querySelector('#btn-max').getAttribute('aria-label'), smaller: r.width < innerWidth - 40 };
})()`);

await p.clickSel('#btn-max');
await sleep(300);
R.remaximized = await p.eval(`document.querySelector('#app-window').classList.contains('maximized')`);

// 窗口最大化后拖拽标题栏不应移动窗口
const before = await p.eval(`(() => { const r = document.querySelector('#app-window').getBoundingClientRect(); return { x: r.x, y: r.y }; })()`);
await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 600, y: 12, button: 'left', clickCount: 1 });
await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 60, button: 'left', buttons: 1 });
await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 700, y: 60, button: 'left', clickCount: 1 });
await sleep(300);
R.dragIgnoredWhenMax = await p.eval(`(() => { const r = document.querySelector('#app-window').getBoundingClientRect(); return r.x === ${before.x} && r.y === ${before.y}; })()`);

// 最大化状态下调整浏览器尺寸，窗口应跟随视口
await p.viewport(1100, 700);
await sleep(400);
R.resizeFollows = await p.eval(`(() => { const r = document.querySelector('#app-window').getBoundingClientRect(); return Math.abs(r.width - innerWidth) < 2 && Math.abs(r.height - (innerHeight - 36)) < 2; })()`);
await p.viewport(1440, 900);
await sleep(300);

// 欢迎页（无深链）不强制最大化
await p.goto('http://127.0.0.1:8787/');
await sleep(700);
R.welcomeNotMax = await p.eval(`!document.querySelector('#app-window').classList.contains('maximized')`);

// 移动端深链：CSS 已全幅，按钮状态不报错
await p.viewport(390, 844, true);
await p.goto(URL_DOC);
await p.waitFor(`document.querySelector('#reader').textContent.length > 200`, 15000);
await sleep(800);
R.mobileFullBleed = await p.eval(`(() => { const r = document.querySelector('#app-window').getBoundingClientRect(); return r.width >= innerWidth - 2 && r.height >= innerHeight - 40; })()`);
R.mobileNoHOverflow = await p.eval(`document.documentElement.scrollWidth <= innerWidth + 1`);
await p.shot('/tmp/xpmd-max-2-mobile.png');

console.log('RESULT', JSON.stringify(R, null, 1));
console.log('ERRORS', JSON.stringify(p.errors()));
await p.close();
const fails = Object.entries(R).filter(([k, v]) => {
  if (k === 'deeplink') return !(v.maximized && v.aria === 'Restore' && v.fillsViewport && v.readerChars > 200);
  if (k === 'restored') return !(v.maximized === false && v.aria === 'Maximize' && v.smaller);
  return v !== true;
});
if (fails.length) { console.log('FAIL', JSON.stringify(fails)); process.exit(1); }
console.log('ALL PASS');