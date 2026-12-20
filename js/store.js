// Persistent key-value store for downloaded market data.
//  - Browser: IndexedDB. It holds hundreds of MB, unlike localStorage's ~5 MB,
//    which overflowed with 100 coins of price history.
//  - Node (Telegram script): globalThis.__kvStore if provided (a file-backed Map,
//    see telegram/common.mjs), otherwise memory.

const mem = new Map();
const nodeStore = () => globalThis.__kvStore ?? mem;
let dbPromise = null;

function db() {
  if (!globalThis.indexedDB) return null;
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("cryptoinvestor", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("kv");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction("kv", mode);
    const req = fn(t.objectStore("kv"));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export async function get(key) {
  if (!db()) return nodeStore().get(key) ?? null;
  try { return (await run("readonly", (s) => s.get(key))) ?? null; } catch { return null; }
}

export async function set(key, value) {
  if (!db()) { nodeStore().set(key, value); return; }
  try { await run("readwrite", (s) => s.put(value, key)); } catch { /* private mode / quota: carry on uncached */ }
}

export async function del(key) {
  if (!db()) { nodeStore().delete(key); return; }
  try { await run("readwrite", (s) => s.delete(key)); } catch { /* ignore */ }
}
