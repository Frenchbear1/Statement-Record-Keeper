export const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const installed = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
interface Ask extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }
let ask: Ask | null = null; const waiting = new Set<() => void>();
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); ask = e as Ask; waiting.forEach((f) => f()); });
export const canInstall = () => !!ask;
export const onInstallable = (f: () => void) => { waiting.add(f); return () => waiting.delete(f); };
export async function install(): Promise<boolean> { if (!ask) return false; await ask.prompt(); const r = await ask.userChoice; ask = null; return r.outcome === "accepted"; }

/** A small drawer on this phone. */
const db = new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open("backbone-clock", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const run = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest | void): Promise<T> => { const d = await db; return new Promise((ok, no) => { const t = d.transaction("kv", mode), r = f(t.objectStore("kv")); t.oncomplete = () => ok((r ? r.result : undefined) as T); t.onerror = t.onabort = () => no(t.error); }); };
export const keep = { get: <T>(k: string) => run<T | undefined>("readonly", (s) => s.get(k)), set: (all: Record<string, unknown>) => run<void>("readwrite", (s) => { for (const [k, v] of Object.entries(all)) if (v === undefined) s.delete(k); else s.put(v, k); }) };
