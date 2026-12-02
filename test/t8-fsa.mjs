// fsa.js 核心逻辑单元测试（Node，无需浏览器）：路径匹配 / 读写 / 授权内存镜像。
// 真实 picker/授权弹窗无法自动化，见手动验证清单。
import assert from 'node:assert';

globalThis.window = {
  showOpenFilePicker: async () => { throw new Error('not used'); },
  showDirectoryPicker: async () => { throw new Error('not used'); }
  // 不提供 indexedDB → 持久化降级为内存，grants 仍可用
};
await import('../public/fsa.js');
const FSA = globalThis.window.FSA;

let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' | ' + extra : ''));
  if (!cond) failures++;
}

function mockFile(name, content) {
  return {
    kind: 'file', name, _content: content, _mtime: 1000,
    async getFile() { return { name, lastModified: this._mtime, text: async () => this._content }; },
    async createWritable() { const s = this; return { async write(t) { s._content = t; s._mtime = 2000; }, async close() {} }; },
    async queryPermission() { return 'granted'; },
    async requestPermission() { return 'granted'; }
  };
}
function mockDir(name, children) {
  const notFound = () => { const e = new Error('NotFoundError'); e.name = 'NotFoundError'; throw e; };
  return {
    kind: 'directory', name, _children: children,
    async getDirectoryHandle(n) { const h = children[n]; return h && h.kind === 'directory' ? h : notFound(); },
    async getFileHandle(n) { const h = children[n]; return h && h.kind === 'file' ? h : notFound(); },
    async *values() { for (const k of Object.keys(children)) yield children[k]; },
    async queryPermission() { return 'granted'; },
    async requestPermission() { return 'granted'; }
  };
}

const foo = mockFile('foo.md', '# Foo');
const bar = mockFile('bar.md', '# Bar');
const sub = mockDir('sub', { 'bar.md': bar });
const notes = mockDir('notes', { 'foo.md': foo, sub });

check('supported()', FSA.supported() === true);

await FSA.saveGrant(notes, 'dir');
check('listGrants 含 notes', FSA.listGrants().some(g => g.name === 'notes' && g.kind === 'dir'));

// 目录名出现在路径中段
let hit = await FSA.resolvePath('/Users/you/notes/foo.md');
check('resolvePath 中段目录名匹配', !!hit && hit.fileHandle === foo && hit.relPath === 'foo.md', hit && hit.relPath);

// 多级相对路径
hit = await FSA.resolvePath('/Users/you/notes/sub/bar.md');
check('resolvePath 多级 walk', !!hit && hit.fileHandle === bar && hit.relPath === 'sub/bar.md', hit && hit.relPath);

// 目录名靠前也能匹配
hit = await FSA.resolvePath('/notes/foo.md');
check('resolvePath 目录名在首段', !!hit && hit.fileHandle === foo);

// 不存在文件
hit = await FSA.resolvePath('/Users/you/notes/missing.md');
check('resolvePath 不存在文件 → null', hit === null);

// 完全无匹配
hit = await FSA.resolvePath('/totally/unknown.md');
check('resolvePath 无授权匹配 → null', hit === null);

// 文件授权按名匹配
await FSA.saveGrant(foo, 'file');
hit = await FSA.resolvePath('/any/path/foo.md');
check('resolvePath 文件授权按名匹配', !!hit && hit.fileHandle === foo);

// 空路径
check('resolvePath 空 → null', (await FSA.resolvePath('')) === null);

// read / write
const data = await FSA.read(foo);
check('read 内容', data.content === '# Foo' && data.name === 'foo.md');
await FSA.write(foo, '# Changed');
check('write 回写', (await FSA.read(foo)).content === '# Changed');

// listDir 排序（目录优先）
const entries = await FSA.listDir(notes);
check('listDir 目录优先', entries[0].kind === 'dir' && entries[0].name === 'sub', JSON.stringify(entries.map(e => e.name)));

// query 权限
check('query 已授权', (await FSA.query(foo)) === true);

// removeGrant
await FSA.removeGrant('file:foo.md');
check('removeGrant 生效', !FSA.listGrants().some(g => g.id === 'file:foo.md'));

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);