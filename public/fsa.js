'use strict';

/* 本地文件桥：File System Access API。
   仅在静态部署（STATIC）下启用，让浏览器打开/保存用户授权过的本地文件。
   授权（handle）持久化到 IndexedDB，深链按"授权目录名 + 相对路径"匹配。 */
(function () {
  const DB_NAME = 'xpmd-fsa';
  const STORE = 'handles';
  const grants = []; // 内存镜像：{id, kind, name, handle}
  let dbPromise = null;

  const supported = () =>
    typeof window.showOpenFilePicker === 'function' &&
    typeof window.showDirectoryPicker === 'function';

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      if (!window.indexedDB) return resolve(null);
      let req;
      try { req = indexedDB.open(DB_NAME, 1); } catch { return resolve(null); }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    });
    return dbPromise;
  }

  async function init() {
    const db = await openDb();
    if (!db) return;
    try {
      const all = await new Promise((resolve) => {
        const tx = db.transaction(STORE, 'readonly');
        const rq = tx.objectStore(STORE).getAll();
        rq.onsuccess = () => resolve(rq.result || []);
        rq.onerror = () => resolve([]);
      });
      for (const rec of all) {
        if (rec && rec.handle && !grants.some((g) => g.id === rec.id)) grants.push(rec);
      }
    } catch { /* 忽略持久化读取失败 */ }
  }

  async function persist(rec) {
    const db = await openDb();
    if (!db) return;
    try {
      await new Promise((resolve) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(rec);
        tx.oncomplete = resolve;
        tx.onerror = resolve;
        tx.onabort = resolve;
      });
    } catch { /* 忽略持久化写入失败 */ }
  }

  async function saveGrant(handle, kind) {
    const id = kind + ':' + handle.name;
    const rec = { id, kind, name: handle.name, handle };
    const idx = grants.findIndex((g) => g.id === id);
    if (idx >= 0) grants[idx] = rec; else grants.push(rec);
    await persist(rec);
    return rec;
  }

  async function removeGrant(id) {
    const idx = grants.findIndex((g) => g.id === id);
    if (idx >= 0) grants.splice(idx, 1);
    const db = await openDb();
    if (!db) return;
    try {
      await new Promise((resolve) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(id);
        tx.oncomplete = resolve; tx.onerror = resolve; tx.onabort = resolve;
      });
    } catch { /* ignore */ }
  }

  const listGrants = () => grants.slice();

  async function pickFile() {
    const [handle] = await window.showOpenFilePicker({
      multiple: false,
      types: [{
        description: 'Markdown / 文本',
        accept: { 'text/markdown': ['.md', '.markdown'], 'text/plain': ['.txt'] }
      }]
    });
    await saveGrant(handle, 'file');
    return handle;
  }

  async function pickDirectory() {
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
    await saveGrant(handle, 'dir');
    return handle;
  }

  async function pickSaveFile(suggestedName) {
    return window.showSaveFilePicker({
      suggestedName: suggestedName || '未命名.md',
      types: [{
        description: 'Markdown / 文本',
        accept: { 'text/markdown': ['.md', '.markdown'], 'text/plain': ['.txt'] }
      }]
    });
  }

  // 不弹窗，可在无用户手势时调用。返回是否已授权。
  async function query(handle, mode = 'readwrite') {
    try {
      if (typeof handle.queryPermission !== 'function') return true;
      return (await handle.queryPermission({ mode })) === 'granted';
    } catch { return false; }
  }

  // 必须在用户手势内调用。
  async function request(handle, mode = 'readwrite') {
    try {
      if (typeof handle.requestPermission !== 'function') return true;
      return (await handle.requestPermission({ mode })) === 'granted';
    } catch { return false; }
  }

  async function read(fileHandle) {
    const file = await fileHandle.getFile();
    return { content: await file.text(), name: fileHandle.name, lastModified: file.lastModified };
  }

  async function write(fileHandle, text) {
    const w = await fileHandle.createWritable();
    await w.write(text);
    await w.close();
  }

  async function listDir(dirHandle) {
    const out = [];
    for await (const h of dirHandle.values()) out.push({ name: h.name, kind: h.kind === 'directory' ? 'dir' : 'file', handle: h });
    out.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1));
    return out;
  }

  // 在授权目录内按相对段逐级走，返回文件 handle；不存在返回 null。
  async function resolveInDir(dirHandle, segs) {
    if (!segs.length) return null;
    let cur = dirHandle;
    try {
      for (let i = 0; i < segs.length - 1; i++) {
        cur = await cur.getDirectoryHandle(segs[i], { create: false });
      }
      return await cur.getFileHandle(segs[segs.length - 1], { create: false });
    } catch { return null; }
  }

  // 把 URL 绝对路径匹配到已授权 handle。取最 specific（消耗前缀段最多）的命中。
  async function resolvePath(absPath) {
    const segs = String(absPath || '').replace(/^\/+/, '').split('/').filter(Boolean);
    if (!segs.length) return null;
    const last = segs[segs.length - 1];
    let best = null;
    for (const g of grants) {
      if (g.kind === 'dir') {
        // 目录名可能出现在路径多处，取最靠后的匹配（最 specific）
        for (let i = segs.length - 2; i >= 0; i--) {
          if (segs[i] !== g.name) continue;
          const rel = segs.slice(i + 1);
          const fh = await resolveInDir(g.handle, rel);
          if (fh) {
            const depth = i + 1;
            if (!best || depth > best.depth) {
              best = { depth, fileHandle: fh, dirHandle: g.handle, relPath: rel.join('/'), grantId: g.id };
            }
          }
          break; // 该授权只尝试最靠后的一处匹配
        }
      } else if (g.kind === 'file' && g.name === last) {
        const depth = segs.length;
        if (!best || depth > best.depth) {
          best = { depth, fileHandle: g.handle, dirHandle: null, relPath: g.name, grantId: g.id };
        }
      }
    }
    return best;
  }

  window.FSA = {
    supported, init, saveGrant, removeGrant, listGrants,
    pickFile, pickDirectory, pickSaveFile,
    query, request, read, write, listDir, resolveInDir, resolvePath
  };
})();