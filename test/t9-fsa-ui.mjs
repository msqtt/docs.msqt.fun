// FSA 集成的浏览器冒烟测试（CDP + mock handle，headless 可跑）。
// 覆盖：STATIC 检测、菜单项、深链打开、保存回写、未授权对话框、授权卡片。
// 真实原生 picker 无法自动化，见手动验证清单。
import { connect } from './cdp.mjs';

const BASE = 'http://127.0.0.1:8788/docs.msqt.fun';
let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' | ' + extra : ''));
  if (!cond) failures++;
}

const p = await connect();
await p.viewport(1440, 900);
await p.goto(BASE + '/');
await p.waitFor(`document.querySelector('#app-window') || document.querySelector('#desktop')`, 10000);

check('STATIC 模式', await p.eval(`STATIC === true`));
check('FSA.supported()', await p.eval(`window.FSA && FSA.supported()`));

// 文件菜单含本地项
await p.eval(`buildMenu('file')`);
let labels = await p.eval(`[...document.querySelectorAll('.menu-dropdown .mi-label')].map(e=>e.textContent).join('|')`);
check('文件菜单: 打开本地文件…', labels.includes('打开本地文件'), labels);
check('文件菜单: 授权本地目录…', labels.includes('授权本地目录'));
await p.eval(`closeMenus()`);

// 开始菜单含本地项
await p.eval(`buildStartMenu()`);
const acts = await p.eval(`[...document.querySelectorAll('#start-menu [data-act]')].map(e=>e.dataset.act).join('|')`);
check('开始菜单: open-local/grant-dir', acts.includes('open-local') && acts.includes('grant-dir'), acts);

// 注入 mock 目录授权（权限已授予）
await p.eval(`(async()=>{
  const file={kind:'file',name:'foo.md',_c:'# Hello FSA',_m:1,
    async getFile(){return{name:'foo.md',lastModified:this._m,text:async()=>this._c}},
    async createWritable(){const s=this;return{async write(t){s._c=t;s._m=2},async close(){}}},
    async queryPermission(){return'granted'},async requestPermission(){return'granted'}};
  const dir={kind:'directory',name:'notes',
    async getFileHandle(n){if(n==='foo.md')return file;throw new Error('nf')},
    async getDirectoryHandle(){throw new Error('nf')},
    async *values(){yield file},
    async queryPermission(){return'granted'},async requestPermission(){return'granted'}};
  window.__mockFile=file;
  await FSA.saveGrant(dir,'dir');
})()`);

// 深链打开（仓库无此文件 → FSA 匹配 → 渲染）
await p.eval(`openFile('/Users/you/notes/foo.md'); 'started'`);
let ok = await p.waitFor(`document.querySelector('#reader')?.textContent.includes('Hello FSA')`, 8000);
check('深链经 FSA 打开渲染', ok);
check('state.fsa 已设置', await p.eval(`!!(state.fsa && state.fsa.fileHandle)`));

// 保存回写 mock 文件
await p.eval(`state.content='# Saved Back'; state.dirty=true; saveFile(); 'started'`);
const saved = await p.eval(`window.__mockFile._c`);
check('Ctrl+S 写回本地文件', saved === '# Saved Back', saved);

// 未授权路径 → 对话框
await p.eval(`openFile('/no/such/place/x.md'); 'started'`);
ok = await p.waitFor(`[...document.querySelectorAll('.dialog .title-bar-text')].some(t=>t.textContent.includes('无法打开本地文件'))`, 6000);
check('未匹配路径弹「无法打开本地文件」', ok);
await p.eval(`closeTopDialog('cancel')`);

// 需授权（queryPermission=prompt）→ 授权卡片
await p.eval(`(async()=>{
  const file={kind:'file',name:'secret.md',_c:'# Secret',_m:1,
    async getFile(){return{name:'secret.md',lastModified:1,text:async()=>this._c}},
    async createWritable(){const s=this;return{async write(t){s._c=t},async close(){}}},
    async queryPermission(){return'prompt'},async requestPermission(){return'granted'}};
  const dir={kind:'directory',name:'locked',
    async getFileHandle(n){if(n==='secret.md')return file;throw new Error('nf')},
    async getDirectoryHandle(){throw new Error('nf')},async *values(){yield file},
    async queryPermission(){return'prompt'},async requestPermission(){return'granted'}};
  await FSA.saveGrant(dir,'dir');
})()`);
await p.eval(`openFile('/x/locked/secret.md'); 'started'`);
ok = await p.waitFor(`[...document.querySelectorAll('.dialog .title-bar-text')].some(t=>t.textContent.includes('需要授权访问本地文件'))`, 6000);
check('未授权弹「需要授权访问本地文件」卡片', ok);
// 点击「授权并打开」→ 渲染
await p.eval(`[...document.querySelectorAll('.dialog button')].find(b=>b.textContent.includes('授权并打开'))?.click()`);
ok = await p.waitFor(`document.querySelector('#reader')?.textContent.includes('Secret')`, 6000);
check('授权后打开渲染', ok);

const errs = p.errors().filter(e => !e.includes('favicon') && !e.includes('404'));
check('无页面脚本错误', errs.length === 0, JSON.stringify(errs.slice(0, 5)));
await p.close();
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);