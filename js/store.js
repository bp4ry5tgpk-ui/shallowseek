/* ============================================================
   store.js — settings (localStorage) + conversations (IndexedDB)
   ============================================================ */

import { DEFAULT_PERSONA } from './persona.js?v=14';

const SETTINGS_KEY = 'flash.settings';
const DB_NAME = 'flash';
const DB_VERSION = 1;

export const DEFAULT_SETTINGS = {
  apiKey: '',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  system: DEFAULT_PERSONA,
  personaSeeded: true,
  theme: 'wechat',
  chatThemeMigrated: true,
  fontSize: 17,
  enterSend: false,
  think: false,
  web: false,
  crossChat: true,
  effort: 'high',
};

export function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {};
    const merged = { ...DEFAULT_SETTINGS, ...raw };
    if (!raw.personaSeeded) {
      if (!merged.system || !String(merged.system).trim()) {
        merged.system = DEFAULT_PERSONA;
      }
      merged.personaSeeded = true;
    }
    if (!raw.chatThemeMigrated) {
      merged.theme = 'wechat';
      merged.chatThemeMigrated = true;
    }
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS, personaSeeded: true, chatThemeMigrated: true };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    return true;
  } catch (err) {
    // Quota or private mode: the app still works for this session.
    console.warn('settings not persisted', err);
    return false;
  }
}

export function applyTheme(settings) {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const theme = settings.theme || 'wechat';
  let resolved = 'wechat';
  if (theme === 'dark') resolved = 'dark';
  else if (theme === 'light') resolved = 'light';
  else if (theme === 'system') resolved = prefersDark ? 'dark' : 'light';
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.setProperty('--reading-size', settings.fontSize + 'px');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', resolved === 'dark' ? '#0a0a0b' : resolved === 'wechat' ? '#ededed' : '#fbfbfa');
  }
  const statusMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
  if (statusMeta) statusMeta.setAttribute('content', resolved === 'dark' ? 'black-translucent' : 'default');
}

/* ------------------------------------------------------------ storage */

let dbPromise = null;
let memoryMode = false;
const memory = { meta: new Map(), bodies: new Map() };

export function isMemoryMode() {
  return memoryMode;
}

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    let req;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('conversations')) {
        db.createObjectStore('conversations', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('bodies')) {
        db.createObjectStore('bodies', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  }).catch((err) => {
    console.warn('IndexedDB unavailable, falling back to memory', err);
    memoryMode = true;
    return null;
  });
  return dbPromise;
}

function tx(db, stores, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let out;
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('aborted'));
    try {
      out = fn(t);
    } catch (err) {
      reject(err);
    }
  });
}

function reqDone(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function initStorage() {
  await openDB();
  // Ask the OS not to evict our data when space runs low (best effort).
  try {
    if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
  } catch { /* ignore */ }
}

export async function listConversations() {
  const db = await openDB();
  if (!db) {
    return [...memory.meta.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }
  const rows = await tx(db, ['conversations'], 'readonly', (t) => {
    const store = t.objectStore('conversations');
    return reqDone(store.getAll());
  });
  return (rows || []).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function loadMessages(id) {
  const db = await openDB();
  if (!db) return memory.bodies.get(id) || [];
  const row = await tx(db, ['bodies'], 'readonly', (t) =>
    reqDone(t.objectStore('bodies').get(id))
  );
  return row ? row.messages : [];
}

export async function saveConversation(meta, messages) {
  const db = await openDB();
  const record = { ...meta, updatedAt: meta.updatedAt || Date.now() };
  if (!db) {
    memory.meta.set(record.id, record);
    memory.bodies.set(record.id, messages);
    return record;
  }
  await tx(db, ['conversations', 'bodies'], 'readwrite', (t) => {
    t.objectStore('conversations').put(record);
    t.objectStore('bodies').put({ id: record.id, messages });
  });
  return record;
}

export async function touchConversation(id, patch) {
  const db = await openDB();
  if (!db) {
    const cur = memory.meta.get(id);
    if (cur) memory.meta.set(id, { ...cur, ...patch });
    return;
  }
  await tx(db, ['conversations'], 'readwrite', (t) => {
    const store = t.objectStore('conversations');
    const req = store.get(id);
    req.onsuccess = () => {
      const row = req.result;
      if (row) store.put({ ...row, ...patch });
    };
  });
}

export async function deleteConversation(id) {
  const db = await openDB();
  if (!db) {
    memory.meta.delete(id);
    memory.bodies.delete(id);
    return;
  }
  await tx(db, ['conversations', 'bodies'], 'readwrite', (t) => {
    t.objectStore('conversations').delete(id);
    t.objectStore('bodies').delete(id);
  });
}

export async function clearAllConversations() {
  const db = await openDB();
  if (!db) {
    memory.meta.clear();
    memory.bodies.clear();
    return;
  }
  await tx(db, ['conversations', 'bodies'], 'readwrite', (t) => {
    t.objectStore('conversations').clear();
    t.objectStore('bodies').clear();
  });
}

export async function estimateUsage() {
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const { usage } = await navigator.storage.estimate();
      return usage || 0;
    }
  } catch { /* ignore */ }
  return 0;
}
