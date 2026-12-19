/* ============================================================
   app.js — shallowseek UI
   ============================================================ */

import {
  loadSettings, saveSettings, applyTheme, initStorage,
  listConversations, loadMessages, saveConversation,
  deleteConversation, clearAllConversations, estimateUsage,
  touchConversation, isMemoryMode,
} from './store.js?v=14';
import { renderMarkdown, escapeHtml, conversationToMarkdown } from './markdown.js?v=14';
import { chatStream, transcribe, toApiMessages, ApiError } from './api.js?v=14';
import { VoiceRecorder } from './asr.js?v=14';
import { buildChatArchive } from './archive.js?v=14';
import {
  isIOSDevice, isStandaloneIOS, resolveAppHeight, keyboardLikelyOpen,
} from './viewport.js?v=14';

const APP_VERSION = 'v14';
const IS_IOS = isIOSDevice();
const STANDALONE_IOS = isStandaloneIOS();

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const ICONS = {
  copy: '<svg viewBox="0 0 24 24"><use href="#i-copy"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><use href="#i-refresh"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><use href="#i-edit"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><use href="#i-trash"/></svg>',
  more: '<svg viewBox="0 0 24 24"><use href="#i-more"/></svg>',
  alert: '<svg viewBox="0 0 24 24"><use href="#i-alert"/></svg>',
  link: '<svg viewBox="0 0 24 24"><use href="#i-link"/></svg>',
  x: '<svg viewBox="0 0 24 24"><use href="#i-x"/></svg>',
  spark: '<svg viewBox="0 0 24 24"><use href="#i-spark"/></svg>',
};

const el = {};
const state = {
  settings: loadSettings(),
  list: [],
  conv: null,
  streaming: false,
  abort: null,
  attachments: [],
  live: null,
  liveRaf: 0,
  liveTimer: 0,
  recorder: null,
  recTimer: 0,
  transcribing: false,
  recStarting: false,
  recConvId: '',
  menu: null,
  stick: true,
  openToken: 0,
  listToken: 0,
  memoryOnly: false,
  exportJson: null,
  archiveCache: { key: '', text: '' },
  removedIds: new Set(),
  drafts: new Map(),
};

const mqNarrow = window.matchMedia('(max-width: 900px)');

/* ------------------------------------------------------------ utils */

const uid = () =>
  (crypto.randomUUID && crypto.randomUUID()) ||
  'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const safeLS = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* ignore */ } },
};

const DRAFTS_KEY = 'flash.drafts';

function isWebUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url);
}

function isInsecureBase(value) {
  try {
    const raw = /^https?:\/\//i.test(value || '') ? value : 'https://' + (value || '');
    const u = new URL(raw);
    if (u.protocol !== 'http:') return false;
    return !['localhost', '127.0.0.1', '::1', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

function toast(message, ms = 2200) {
  el.toast.textContent = message;
  el.toast.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.toast.hidden = true; }, ms);
}

function nearBottom() {
  const t = el.thread;
  return t.scrollHeight - t.scrollTop - t.clientHeight < 110;
}

function scrollToBottom(smooth = false) {
  el.thread.scrollTo({ top: el.thread.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
}

function formatNumber(n) {
  return n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n);
}

function timeAgo(ts) {
  const diff = Date.now() - ts;
  if (diff < 60e3) return '刚刚';
  if (diff < 3600e3) return Math.floor(diff / 60e3) + ' 分钟前';
  if (diff < 86400e3) return Math.floor(diff / 3600e3) + ' 小时前';
  return Math.floor(diff / 86400e3) + ' 天前';
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function download(name, text, mime = 'text/plain') {
  const blob = new Blob([text], { type: mime + ';charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Save a text file. On iPad the Web Share sheet is far more reliable than <a download>. */
async function saveText(name, text, mime) {
  try {
    if (typeof File !== 'undefined' && navigator.canShare) {
      const blob = new Blob([text], { type: mime + ';charset=utf-8' });
      const file = new File([blob], name, { type: mime });
      if (navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: name });
          return 'shared';
        } catch (err) {
          if (err && err.name === 'AbortError') return 'canceled';
          // any other failure: fall back to the download path
        }
      }
    }
  } catch { /* fall through */ }
  download(name, text, mime);
  return 'downloaded';
}

/* ------------------------------------------------------------ boot */

function cacheEls() {
  const ids = [
    'app', 'sidebar', 'scrim', 'main', 'thread', 'convList', 'convTitle',
    'newChatBtn', 'newChatTop', 'menuBtn', 'sidebarClose', 'settingsBtn',
    'settingsDlg', 'settingsClose', 'settingsDone', 'setKey', 'setModel',
    'setBase', 'setSystem', 'setFont', 'fontOut', 'themeSeg', 'effortSeg', 'setEnterSend',
    'setThink', 'setWeb', 'setCross', 'toggleKey', 'searchInput', 'input', 'sendBtn',
    'micBtn', 'photoBtn', 'thinkChip', 'webChip', 'attachRow', 'composer',
    'scrollPill', 'topbar', 'offlineBar', 'toast', 'exportBtn', 'exportAllBtn',
    'clearAllBtn', 'usageHint', 'saveNote', 'promptDlg', 'promptTitle',
    'importAllBtn',
    'promptInput', 'confirmDlg', 'confirmTitle', 'confirmText', 'confirmOk',
    'recorder', 'recTime', 'recLabel', 'recCancel', 'recStop', 'composerHint',
    'sideMeta', 'composerWrap',
  ];
  for (const id of ids) el[id] = document.getElementById(id);
  el.fileInput = document.createElement('input');
  el.fileInput.type = 'file';
  el.fileInput.accept = 'image/*';
  el.fileInput.multiple = true;
  el.fileInput.className = 'sr-only-input';
  document.body.append(el.fileInput);

  el.backupInput = document.createElement('input');
  el.backupInput.id = 'backupInput';
  el.backupInput.type = 'file';
  el.backupInput.accept = '.json,application/json';
  el.backupInput.className = 'sr-only-input';
  document.body.append(el.backupInput);
}

async function boot() {
  if (!window.HTMLDialogElement || typeof window.HTMLDialogElement.prototype.showModal !== 'function') {
    document.body.insertAdjacentHTML(
      'afterbegin',
      '<div style="position:fixed;inset:0;z-index:9999;display:grid;place-items:center;background:#0a0a0b;color:#ececef;font:15px -apple-system,sans-serif;padding:32px;text-align:center;line-height:1.7">这个应用需要 iPadOS 15.4 及以上版本（推荐 16.2+）。<br>请先升级系统再打开。</div>'
    );
    return;
  }
  cacheEls();
  applyTheme(state.settings);
  bindEvents();
  syncViewport();
  fillSettingsForm();
  await initStorage();
  state.memoryOnly = isMemoryMode();
  loadDrafts();
  await refreshList();

  const lastId = safeLS.get('flash.last');
  const target = state.list.find((c) => c.id === lastId) || state.list[0];
  if (target) {
    try {
      await openConversation(target.id, { silent: true });
    } catch (err) {
      console.warn(err);
      startNewChat({ focus: false });
    }
  } else {
    startNewChat({ focus: false, restoreDraft: true });
  }

  registerServiceWorker();
  updateOffline();

  if (!state.settings.apiKey) {
    openSettings({ firstRun: true });
  }
}

/* ------------------------------------------------------------ sidebar */

function groupOf(ts) {
  const now = new Date();
  const d = new Date(ts);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= startOfToday) return '今天';
  if (ts >= startOfToday - 86400e3) return '昨天';
  if (ts >= startOfToday - 7 * 86400e3) return '7 天内';
  const sameYear = d.getFullYear() === now.getFullYear();
  return sameYear ? `${d.getMonth() + 1} 月` : `${d.getFullYear()} 年`;
}

function renderSidebar() {
  const query = (el.searchInput.value || '').trim().toLowerCase();
  const rows = state.list.filter(
    (c) => !query || (c.title || '').toLowerCase().includes(query)
  );

  el.convList.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement('div');
    empty.className = 'conv-empty';
    empty.textContent = query ? '没有匹配的对话' : '还没有对话';
    el.convList.append(empty);
  } else {
    let lastGroup = '';
    for (const meta of rows) {
      const group = groupOf(meta.updatedAt);
      if (group !== lastGroup) {
        const label = document.createElement('div');
        label.className = 'conv-group__label';
        label.textContent = group;
        el.convList.append(label);
        lastGroup = group;
      }
      el.convList.append(convItemEl(meta));
    }
  }

  const count = state.list.length;
  el.sideMeta.textContent = count ? `${count} 个对话` : '';
}

function convItemEl(meta) {
  const item = document.createElement('div');
  item.className = 'conv-item' + (state.conv && state.conv.id === meta.id ? ' is-active' : '');
  item.dataset.id = meta.id;
  item.setAttribute('role', 'button');
  item.tabIndex = 0;

  const title = document.createElement('span');
  title.className = 'conv-item__title';
  title.textContent = meta.title || '新对话';

  const more = document.createElement('button');
  more.className = 'conv-item__more';
  more.setAttribute('aria-label', '更多');
  more.innerHTML = ICONS.more;

  item.append(title, more);

  item.addEventListener('click', (event) => {
    if (event.target.closest('.conv-item__more')) {
      event.stopPropagation();
      openConvMenu(meta, more);
      return;
    }
    openConversation(meta.id);
    if (mqNarrow.matches) closeSidebar();
  });
  item.addEventListener('keydown', (event) => {
    if (event.target !== item) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openConversation(meta.id);
    }
  });
  return item;
}

function openConvMenu(meta, anchor) {
  closeConvMenu();
  const menu = document.createElement('div');
  menu.className = 'ctx-menu';
  menu.innerHTML = `
    <button data-act="rename">${ICONS.edit}<span>重命名</span></button>
    <button data-act="export">${ICONS.copy}<span>导出 Markdown</span></button>
    <button data-act="delete" class="is-danger">${ICONS.trash}<span>删除</span></button>`;
  document.body.append(menu);

  const rect = anchor.getBoundingClientRect();
  const width = 168;
  const left = Math.min(rect.right - width, window.innerWidth - width - 8);
  menu.style.left = Math.max(8, left) + 'px';
  menu.style.top = rect.bottom + 6 + 'px';
  if (rect.bottom + 150 > window.innerHeight) {
    menu.style.top = Math.max(8, rect.top - 150) + 'px';
  }

  state.menu = menu;
  menu.addEventListener('click', async (event) => {
    const btn = event.target.closest('button[data-act]');
    if (!btn) return;
    closeConvMenu();
    const act = btn.dataset.act;
    try {
      if (act === 'rename') await renameConversation(meta);
      if (act === 'export') await exportConversation(meta.id);
      if (act === 'delete') await removeConversation(meta);
    } catch (err) {
      console.warn(err);
      toast('操作失败，请重试');
    }
  });

  setTimeout(() => {
    document.addEventListener('pointerdown', onOutsideMenu, true);
  }, 0);
}

function onOutsideMenu(event) {
  if (state.menu && !state.menu.contains(event.target)) closeConvMenu();
}

function closeConvMenu() {
  if (state.menu) {
    state.menu.remove();
    state.menu = null;
    document.removeEventListener('pointerdown', onOutsideMenu, true);
  }
}

/* ------------------------------------------------------------ conversations */

function draftKey(conv) {
  if (!conv) return '__new__';
  return state.list.some((c) => c.id === conv.id) ? conv.id : '__new__';
}

function loadDrafts() {
  try {
    const raw = JSON.parse(localStorage.getItem(DRAFTS_KEY) || '{}');
    if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw)) {
        if (typeof v === 'string' && v) state.drafts.set(k, v);
      }
    }
  } catch { /* ignore */ }
}

function saveDrafts() {
  try {
    const obj = {};
    for (const [k, v] of state.drafts) if (v) obj[k] = v;
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(obj));
  } catch { /* ignore */ }
}

function setDraft(key, value) {
  if (value) state.drafts.set(key, value);
  else state.drafts.delete(key);
  clearTimeout(setDraft.timer);
  setDraft.timer = setTimeout(saveDrafts, 400);
}

function saveDraft() {
  if (!state.conv) return;
  const key = draftKey(state.conv);
  const value = el.input.value;
  if (value) state.drafts.set(key, value);
  else state.drafts.delete(key);
  saveDrafts();
}

function startNewChat({ focus = true, restoreDraft = false } = {}) {
  if (state.streaming) stopStreaming();
  if (state.recorder) stopRecording(false);
  saveDraft();
  if (!restoreDraft) state.drafts.delete('__new__');
  state.openToken += 1;
  state.conv = {
    id: uid(),
    title: '新对话',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    model: state.settings.model,
    system: state.settings.system,
    thinking: !!state.settings.think,
    web: !!state.settings.web,
    messages: [],
  };
  state.attachments = [];
  state.live = null;
  state.stick = true;
  el.input.value = restoreDraft ? (state.drafts.get('__new__') || '') : '';
  renderAttachments();
  syncChips();
  renderThread();
  updateTitle();
  autoGrow();
  updateSendState();
  renderSidebar();
  closeConvMenu();
  if (mqNarrow.matches) closeSidebar();
  if (!mqNarrow.matches && focus) el.input.focus();
}

async function openConversation(id, { silent = false } = {}) {
  if (state.conv && state.conv.id === id && !silent) return;
  if (state.streaming) stopStreaming();
  if (state.recorder) stopRecording(false);

  const meta = state.list.find((c) => c.id === id);
  if (!meta) return;
  saveDraft();
  const token = ++state.openToken;
  let messages;
  try {
    messages = sanitizeLoadedMessages(await loadMessages(id));
  } catch (err) {
    console.warn(err);
    toast('打开这个对话失败了');
    return;
  }
  if (token !== state.openToken) return;
  state.conv = {
    id: meta.id,
    title: meta.title,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    model: meta.model || state.settings.model,
    system: meta.system ? meta.system : state.settings.system,
    thinking: meta.thinking != null ? meta.thinking : !!state.settings.think,
    web: meta.web != null ? meta.web : !!state.settings.web,
    messages,
  };
  state.attachments = [];
  state.live = null;
  state.stick = true;
  safeLS.set('flash.last', id);
  el.input.value = state.drafts.get(id) || '';
  renderAttachments();
  syncChips();
  renderThread();
  updateTitle();
  autoGrow();
  updateSendState();
  renderSidebar();
}

function sanitizeLoadedMessages(messages) {
  if (!Array.isArray(messages)) return [];
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue;
    if (m.streaming) {
      delete m.streaming;
      if (m.role === 'assistant') {
        if (!m.content && !m.reasoning) m.error = m.error || '上次回答被中断';
        else m.stopped = true;
      }
    }
  }
  return messages;
}

async function refreshList() {
  const token = ++state.listToken;
  let rows;
  try {
    rows = await listConversations();
  } catch (err) {
    console.warn(err);
    return;
  }
  if (token !== state.listToken) return;
  state.list = rows;
  renderSidebar();
}

async function persist(target) {
  const conv = target || state.conv;
  if (!conv || !conv.messages.length) return;
  if (state.removedIds.has(conv.id)) return;
  conv.updatedAt = Date.now();
  const meta = {
    id: conv.id,
    title: conv.title,
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt,
    model: conv.model,
    system: conv.system,
    thinking: conv.thinking,
    web: conv.web,
  };
  try {
    await saveConversation(meta, conv.messages);
  } catch (err) {
    console.error(err);
    toast('本地保存失败，可能是存储空间满了');
    return;
  }
  await refreshList();
  state.exportJson = null;
  if (state.conv && state.conv.id === conv.id) safeLS.set('flash.last', conv.id);
}

async function renameConversation(meta) {
  const name = await askPrompt({
    title: '重命名',
    value: meta.title || '',
    placeholder: '对话名称',
  });
  if (name == null) return;
  const clean = name.trim() || '新对话';
  if (state.conv && state.conv.id === meta.id) state.conv.title = clean;
  try {
    const messages =
      state.conv && state.conv.id === meta.id ? state.conv.messages : await loadMessages(meta.id);
    await saveConversation({ ...meta, title: clean, updatedAt: Date.now() }, messages);
  } catch (err) {
    console.warn(err);
    toast('重命名失败');
    return;
  }
  await refreshList();
  state.exportJson = null;
  updateTitle();
}

async function removeConversation(meta) {
  const ok = await askConfirm({
    title: '删除对话',
    text: `「${meta.title || '新对话'}」会从这台设备上永久删除。`,
    okLabel: '删除',
  });
  if (!ok) return;
  state.removedIds.add(meta.id);
  state.drafts.delete(meta.id);
  saveDrafts();
  if (state.recorder && state.conv && state.conv.id === meta.id) stopRecording(false);
  await deleteConversation(meta.id);
  await refreshList();
  state.exportJson = null;
  if (state.conv && state.conv.id === meta.id) {
    if (state.list.length) await openConversation(state.list[0].id, { silent: true });
    else startNewChat();
  }
}

async function exportConversation(id) {
  const meta = state.list.find((c) => c.id === id);
  if (!meta) return;
  let messages;
  try {
    messages = state.conv && state.conv.id === id ? state.conv.messages : await loadMessages(id);
  } catch (err) {
    console.warn(err);
    toast('读取对话失败');
    return;
  }
  const md = conversationToMarkdown(meta, messages);
  const how = await saveText(`${safeName(meta.title)}.md`, md, 'text/markdown');
  if (how === 'canceled') return;
  toast(how === 'shared' ? '已分享' : '已导出');
}

function safeName(name) {
  return (name || '对话').replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 40).trim() || '对话';
}

async function exportAll() {
  let text = state.exportJson;
  if (!text) {
    try {
      text = await buildBackup();
    } catch (err) {
      console.warn(err);
      toast('读取对话失败');
      return;
    }
    state.exportJson = text;
  }
  const name = `shallowseek-${new Date().toISOString().slice(0, 10)}.json`;
  const how = await saveText(name, text, 'application/json');
  if (how === 'canceled') return;
  toast(how === 'shared' ? '已分享' : '已导出全部对话');
}

async function buildBackup() {
  const bodies = await Promise.all(state.list.map((meta) => loadMessages(meta.id)));
  const rows = state.list.map((meta, i) => ({ ...meta, messages: bodies[i] }));
  return JSON.stringify({
    app: 'shallowseek',
    exportedAt: new Date().toISOString(),
    conversations: rows,
  }, null, 2);
}

async function prepareExport() {
  state.exportJson = null;
  try {
    state.exportJson = await buildBackup();
  } catch { /* exportAll will retry */ }
}

function isValidMessage(m) {
  return !!m && typeof m === 'object'
    && (m.role === 'user' || m.role === 'assistant')
    && typeof m.content === 'string';
}

function normalizeMessage(m) {
  const out = {
    id: typeof m.id === 'string' && m.id ? m.id : uid(),
    role: m.role,
    content: m.content,
    createdAt: Number(m.createdAt) || Date.now(),
  };
  if (Array.isArray(m.images)) {
    const images = m.images.filter((x) => typeof x === 'string' && /^data:image\//i.test(x));
    if (images.length) out.images = images;
  }
  if (typeof m.reasoning === 'string') out.reasoning = m.reasoning;
  if (typeof m.error === 'string') out.error = m.error;
  if (m.stopped) out.stopped = true;
  if (typeof m.finishReason === 'string') out.finishReason = m.finishReason;
  if (m.usage && typeof m.usage === 'object') out.usage = m.usage;
  if (Array.isArray(m.citations)) {
    out.citations = m.citations
      .filter((c) => c && typeof c.url === 'string')
      .map((c) => ({ url: c.url, title: typeof c.title === 'string' ? c.title : c.url }));
  }
  if (Array.isArray(m.serverToolCalls)) out.serverToolCalls = m.serverToolCalls;
  if (typeof m.reasoningTokens === 'number') out.reasoningTokens = m.reasoningTokens;
  if (m.searchCount && typeof m.searchCount === 'object') out.searchCount = m.searchCount;
  return out;
}

async function importBackup(text) {
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    toast('这不是有效的 JSON 文件');
    return;
  }
  const rows = payload && Array.isArray(payload.conversations) ? payload.conversations : null;
  if (!rows) {
    toast('这不像是 shallowseek 的备份文件');
    return;
  }
  const ok = await askConfirm({
    title: '导入备份',
    text: `将导入 ${rows.length} 个对话；同 ID 的对话会被覆盖。`,
    okLabel: '导入',
  });
  if (!ok) return;

  let imported = 0;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = typeof row.id === 'string' && row.id ? row.id : uid();
    const messages = Array.isArray(row.messages)
      ? row.messages.filter(isValidMessage).map(normalizeMessage)
      : [];
    if (!messages.length) continue;
    const meta = {
      id,
      title: String(row.title || '导入的对话'),
      createdAt: Number(row.createdAt) || Date.now(),
      updatedAt: Number(row.updatedAt) || Date.now(),
      model: typeof row.model === 'string' && row.model ? row.model : state.settings.model,
      system: typeof row.system === 'string' ? row.system : '',
      thinking: !!row.thinking,
      web: !!row.web,
    };
    try {
      await saveConversation(meta, messages);
      imported += 1;
    } catch (err) {
      console.warn(err);
    }
  }
  await refreshList();
  state.exportJson = null;
  state.archiveCache = { key: '', text: '' };
  toast(`已导入 ${imported} 个对话`);
}

/* ------------------------------------------------------------ thread */

function updateTitle() {
  const title = (state.conv && state.conv.title) || '新对话';
  el.convTitle.textContent = title;
  document.title = title === '新对话' ? 'shallowseek' : `${title} · shallowseek`;
}

function renderThread() {
  closeConvMenu();
  el.thread.replaceChildren();
  state.live = null;

  if (!state.conv || !state.conv.messages.length) {
    el.thread.append(emptyStateEl());
    return;
  }
  for (const msg of state.conv.messages) {
    el.thread.append(messageEl(msg));
  }
  if (state.streaming) {
    const last = state.conv.messages[state.conv.messages.length - 1];
    if (last && last.role === 'assistant' && last.streaming) mountLive(last);
  }
  requestAnimationFrame(() => {
    if (state.stick) scrollToBottom();
  });
}

function emptyStateEl() {
  const wrap = document.createElement('div');
  wrap.className = 'empty';
  wrap.innerHTML = `
    <img class="empty__mark" src="./icons/icon-192.png?v=14" alt="">
    <h1 class="empty__title">问点什么</h1>
    <p class="empty__sub">DeepSeek V4.1 Flash · 只在你的设备上保存</p>
    <div class="suggestions">
      <button class="suggestion">用三句话解释量子纠缠</button>
      <button class="suggestion">写一个批量重命名文件的 Python 脚本</button>
      <button class="suggestion">帮我改写这段话，让它更简洁</button>
      <button class="suggestion">最近 AI 领域有什么新进展？</button>
    </div>`;
  wrap.addEventListener('click', (event) => {
    const btn = event.target.closest('.suggestion');
    if (!btn) return;
    el.input.value = btn.textContent.trim();
    autoGrow();
    updateSendState();
    el.input.focus();
  });
  return wrap;
}

function messageEl(msg) {
  const article = document.createElement('article');
  article.className = 'msg msg--' + (msg.role === 'user' ? 'user' : 'assistant');
  article.dataset.id = msg.id;

  const avatar = document.createElement('div');
  avatar.className = 'msg__avatar';
  avatar.setAttribute('aria-hidden', 'true');

  const col = document.createElement('div');
  col.className = 'msg__col';
  article.append(avatar, col);

  if (msg.images && msg.images.length) {
    const picker = document.createElement('div');
    picker.className = 'msg__images';
    for (const src of msg.images) {
      const img = document.createElement('img');
      img.src = src;
      img.alt = '';
      img.loading = 'lazy';
      img.addEventListener('click', () => openImage(src));
      picker.append(img);
    }
    col.append(picker);
  }

  if (msg.role === 'assistant' && msg.reasoning) {
    col.append(thinkEl(msg.reasoning, !!msg.streaming));
  }

  const body = document.createElement('div');
  body.className = 'msg__body md';
  if (msg.role === 'user') {
    body.textContent = msg.content || '';
  } else {
    renderMarkdown(body, msg.content || '', { streaming: !!msg.streaming });
    if (msg.streaming && !msg.content) {
      const caret = document.createElement('span');
      caret.className = 'caret';
      body.append(caret);
    }
  }
  col.append(body);

  if (msg.citations && msg.citations.length) {
    const cites = citationsEl(msg.citations);
    if (cites) col.append(cites);
  }
  if (msg.error) col.append(errorEl(msg));

  const actions = actionsEl(msg);
  if (actions) col.append(actions);

  const meta = metaEl(msg);
  if (meta) col.append(meta);

  return article;
}

function thinkEl(reasoning, live) {
  const details = document.createElement('details');
  details.className = 'think' + (live ? ' is-live' : '');
  details.open = live;

  const summary = document.createElement('summary');
  const body = document.createElement('div');
  body.className = 'think__body';
  body.textContent = reasoning || '';

  details._live = !!live;
  const updateSummary = () => {
    const chars = (body.textContent || '').length;
    summary.textContent = details._live
      ? `思考中 · ${chars} 字`
      : `思考过程 · ${chars} 字`;
  };
  updateSummary();
  details.append(summary, body);
  details._body = body;
  details._summary = summary;
  details._update = updateSummary;
  return details;
}

function citationsEl(list) {
  const wrap = document.createElement('div');
  wrap.className = 'cites';
  for (const c of list) {
    if (!isWebUrl(c.url)) continue;
    const a = document.createElement('a');
    a.href = c.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.title = c.title || c.url;
    a.innerHTML = ICONS.link + '<span></span>';
    a.querySelector('span').textContent = c.title || c.url;
    wrap.append(a);
  }
  return wrap.children.length ? wrap : null;
}

function errorEl(msg) {
  const box = document.createElement('div');
  box.className = 'err';
  box.innerHTML = ICONS.alert + '<div></div>';
  const text = box.querySelector('div');
  const span = document.createElement('span');
  span.textContent = msg.error;
  text.append(span);

  if (msg.role === 'assistant' && !state.streaming) {
    const retry = document.createElement('button');
    retry.className = 'err__retry';
    retry.textContent = '重试';
    retry.addEventListener('click', () => retryLast());
    text.append(' ', retry);
  }
  return box;
}

function actionsEl(msg) {
  const messages = state.conv ? state.conv.messages : [];
  const isLast = messages[messages.length - 1] === msg;
  let isLastUser = false;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      isLastUser = messages[i] === msg;
      break;
    }
  }
  const actions = document.createElement('div');
  actions.className = 'msg__actions';

  const add = (label, icon, handler) => {
    const btn = document.createElement('button');
    btn.className = 'act-btn';
    btn.setAttribute('aria-label', label);
    btn.title = label;
    btn.innerHTML = icon;
    btn.addEventListener('click', handler);
    actions.append(btn);
  };

  if (msg.role === 'user') {
    if (msg.content) add('复制', ICONS.copy, () => copyAndToast(msg.content));
    if (isLastUser && !state.streaming) {
      add('编辑', ICONS.edit, () => editLastUser(msg));
    }
  } else {
    if (msg.content) add('复制', ICONS.copy, () => copyAndToast(msg.content));
    if (isLast && !state.streaming && !msg.error) {
      add('重新生成', ICONS.refresh, () => retryLast());
    }
  }
  return actions.children.length ? actions : null;
}

function metaEl(msg) {
  const bits = [];
  if (msg.usage && msg.usage.completion_tokens) {
    bits.push(`${formatNumber(msg.usage.prompt_tokens || 0)} 输入 · ${formatNumber(msg.usage.completion_tokens)} 输出`);
  }
  if (msg.reasoningTokens) bits.push(`思考 ${formatNumber(msg.reasoningTokens)}`);
  if (msg.searchCount) {
    const n = (msg.searchCount.tool_search || 0) + (msg.searchCount.tool_fetch || 0);
    if (n > 0) bits.push(`联网 ${n} 次`);
  }
  if (msg.stopped) bits.push('已停止');
  if (msg.finishReason === 'length') bits.push('达到长度上限');
  else if (msg.finishReason === 'content_filter') bits.push('被安全策略拦截');
  else if (msg.finishReason === 'insufficient_system_resource') bits.push('服务资源不足');
  else if (msg.finishReason === 'aborted') bits.push('服务端中止');
  else if (msg.finishReason === 'tool_calls') bits.push('工具调用');
  if (!bits.length) return null;
  const meta = document.createElement('div');
  meta.className = 'msg__meta';
  meta.textContent = bits.join(' · ');
  return meta;
}

function copyAndToast(text) {
  copyText(text).then((ok) => toast(ok ? '已复制' : '复制失败'));
}

function openImage(src) {
  const dlg = document.createElement('dialog');
  dlg.className = 'modal modal--image';
  dlg.innerHTML = '<img alt="">';
  dlg.querySelector('img').src = src;
  dlg.addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

/* ------------------------------------------------------------ live streaming */

function mountLive(msg) {
  const article = el.thread.querySelector(`[data-id="${msg.id}"]`);
  if (!article) return;
  state.live = {
    msg,
    article,
    col: article.querySelector('.msg__col'),
    body: article.querySelector('.msg__body'),
    think: article.querySelector('.think'),
    status: article.querySelector('.live-status'),
  };
}

function scheduleLivePaint() {
  if (state.liveTimer) return;
  state.liveTimer = setTimeout(() => {
    state.liveTimer = 0;
    if (state.liveRaf) return;
    state.liveRaf = requestAnimationFrame(() => {
      state.liveRaf = 0;
      paintLive();
    });
  }, 50);
}

function paintLive() {
  const live = state.live;
  if (!live) return;
  const { msg } = live;

  if (!live.body) {
    const body = document.createElement('div');
    body.className = 'msg__body md';
    (live.col || live.article).append(body);
    live.body = body;
  }

  if (msg.reasoning) {
    if (!live.think) {
      const node = thinkEl(msg.reasoning, true);
      (live.col || live.article).insertBefore(node, live.body);
      live.think = node;
    }
    const body = live.think._body;
    if (body.textContent !== msg.reasoning) body.textContent = msg.reasoning;
    live.think._live = true;
    live.think._update();
    live.think.open = true;
    live.think.classList.add('is-live');
  }

  renderMarkdown(live.body, msg.content || '', { streaming: true });
  if (msg.content) {
    const caret = document.createElement('span');
    caret.className = 'caret';
    live.body.append(caret);
  }

  if (msg.toolPhase) {
    if (!live.status) {
      live.status = document.createElement('div');
      live.status.className = 'live-status';
      live.status.innerHTML = '<span class="live-status__dot"></span><span></span>';
      live.body.after(live.status);
    }
    live.status.lastElementChild.textContent = msg.toolPhase;
  } else if (live.status) {
    live.status.remove();
    live.status = null;
  }

  if (state.stick) scrollToBottom();
  updateScrollPill();
}

function finishLive() {
  const live = state.live;
  state.live = null;
  if (!live) return;
  if (live.think) {
    live.think._live = false;
    live.think.classList.remove('is-live');
    live.think.open = !live.msg.content;
    live.think._update();
  }
}

/* ------------------------------------------------------------ sending */

function syncChips() {
  const conv = state.conv;
  const thinking = conv ? !!conv.thinking : !!state.settings.think;
  const web = conv ? !!conv.web : !!state.settings.web;
  el.thinkChip.setAttribute('aria-pressed', String(thinking));
  el.webChip.setAttribute('aria-pressed', String(web));
}

function updateSendState() {
  const hasText = el.input.value.trim().length > 0;
  const hasImages = state.attachments.length > 0;
  if (state.streaming) {
    el.sendBtn.disabled = false;
    el.sendBtn.classList.add('is-stop');
    el.sendBtn.setAttribute('aria-label', '停止');
  } else {
    el.sendBtn.classList.remove('is-stop');
    el.sendBtn.disabled = !hasText && !hasImages;
    el.sendBtn.setAttribute('aria-label', '发送');
  }
  el.thread.setAttribute('aria-live', state.streaming ? 'off' : 'polite');
}

function autoGrow() {
  const ta = el.input;
  ta.style.height = 'auto';
  const view = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  const max = Math.round(view * 0.4);
  ta.style.height = Math.min(ta.scrollHeight, max) + 'px';
}

async function send() {
  if (state.streaming) {
    stopStreaming();
    return;
  }
  const text = el.input.value.trim();
  const images = state.attachments.map((a) => a.dataUrl);
  if (!text && !images.length) return;

  if (!state.settings.apiKey) {
    toast('先填一下 API Key');
    openSettings({ firstRun: true });
    return;
  }

  if (!state.conv) startNewChat();
  const conv = state.conv;
  const message = { id: uid(), role: 'user', content: text, images, createdAt: Date.now() };
  conv.messages.push(message);
  if (conv.title === '新对话' || !conv.title) {
    conv.title = titleFrom(text, images.length);
    updateTitle();
  }

  el.input.value = '';
  state.drafts.delete(draftKey(conv));
  saveDrafts();
  state.attachments = [];
  renderAttachments();
  autoGrow();
  updateSendState();
  state.stick = true;

  renderThread();
  await persist();
  runAssistant(conv).catch((err) => console.error(err));
}

function titleFrom(text, imageCount) {
  const flat = (text || '').replace(/\s+/g, ' ').trim();
  if (flat) return flat.length > 24 ? flat.slice(0, 24) + '…' : flat;
  return imageCount ? '图片对话' : '新对话';
}

async function buildCrossChatArchive(currentConv) {
  const others = state.list.filter((c) => !currentConv || c.id !== currentConv.id);
  if (!others.length) return '';
  const key = others.map((c) => `${c.id}:${c.updatedAt}`).join('|');
  if (state.archiveCache.key === key) return state.archiveCache.text;
  let bodies;
  try {
    bodies = await Promise.all(others.map((c) => loadMessages(c.id).catch(() => [])));
  } catch (err) {
    console.warn(err);
    return '';
  }
  const convs = others.map((c, i) => ({ ...c, messages: bodies[i] }));
  const text = buildChatArchive(convs);
  state.archiveCache = { key, text };
  return text;
}

async function runAssistant(targetConv) {
  const conv = targetConv || state.conv;
  if (!conv || state.streaming) return;

  // Drop a trailing error so a retry starts clean.
  const tail = conv.messages[conv.messages.length - 1];
  if (tail && tail.role === 'assistant' && tail.error) conv.messages.pop();

  const assistant = {
    id: uid(),
    role: 'assistant',
    content: '',
    reasoning: '',
    createdAt: Date.now(),
    streaming: true,
    model: state.settings.model || 'deepseek-flash',
  };
  conv.model = assistant.model;
  conv.messages.push(assistant);

  state.streaming = true;
  state.abort = new AbortController();
  updateSendState();
  if (state.conv && state.conv.id === conv.id) {
    state.stick = true;
    renderThread();
    mountLive(assistant);
  }

  let archive = '';
  if (state.settings.crossChat !== false) {
    try {
      archive = await buildCrossChatArchive(conv);
    } catch (err) {
      console.warn(err);
    }
  }
  const history = toApiMessages(conv.messages.slice(0, -1), conv.system, {
    web: !!conv.web,
    time: true,
    archive,
  });
  let ttft = 0;
  const startedAt = Date.now();

  try {
    for await (const event of chatStream({
      settings: state.settings,
      messages: history,
      thinking: conv.thinking,
      web: conv.web,
      effort: state.settings.effort,
      signal: state.abort.signal,
    })) {
      if (event.type === 'content') {
        if (!ttft) ttft = Date.now() - startedAt;
        assistant.toolPhase = '';
        assistant.content += event.text;
        scheduleLivePaint();
      } else if (event.type === 'reasoning') {
        assistant.reasoning = (assistant.reasoning || '') + event.text;
        scheduleLivePaint();
      } else if (event.type === 'annotations') {
        assistant.citations = mergeCitations(assistant.citations, event.list);
        scheduleLivePaint();
      } else if (event.type === 'server_tool_calls') {
        assistant.serverToolCalls = event.list;
      } else if (event.type === 'usage') {
        assistant.usage = event.usage;
        if (event.usage && event.usage.completion_tokens_details) {
          assistant.reasoningTokens = event.usage.completion_tokens_details.reasoning_tokens;
        }
        if (event.usage && event.usage.server_tool_use) {
          assistant.searchCount = event.usage.server_tool_use;
        }
      } else if (event.type === 'tool') {
        const phase = event.event && event.event.type;
        if (phase === 'call_started') assistant.toolPhase = '正在联网搜索…';
        if (phase === 'call_completed') assistant.toolPhase = '';
      } else if (event.type === 'finish') {
        assistant.finishReason = event.reason;
      }
    }
    if (!assistant.content) {
      if (assistant.finishReason === 'content_filter') {
        assistant.error = '内容被安全策略拦截，换个说法再试。';
      } else if (assistant.finishReason === 'insufficient_system_resource') {
        assistant.error = '服务资源不足，回答被中断，稍后重试。';
      } else {
        assistant.error = '没有收到回答，再试一次。';
      }
    }
  } catch (err) {
    if (err && err.name === 'AbortError') {
      assistant.stopped = true;
    } else {
      assistant.error = readableError(err);
      console.warn(err);
    }
  } finally {
    state.streaming = false;
    assistant.streaming = false;
    delete assistant.toolPhase;
    state.abort = null;
    if (state.live && state.live.msg === assistant) finishLive();
    if (assistant.stopped && !assistant.content && !assistant.reasoning && !assistant.error) {
      const idx = conv.messages.lastIndexOf(assistant);
      if (idx >= 0 && idx === conv.messages.length - 1) conv.messages.pop();
    }
    updateSendState();
    if (state.conv && state.conv.id === conv.id) renderThread();
    await persist(conv);
  }
}

function mergeCitations(existing, incoming) {
  const list = existing ? existing.slice() : [];
  const seen = new Set(list.map((c) => c.url));
  for (const item of incoming || []) {
    const cit = item && (item.url_citation || item);
    if (!cit || !cit.url || seen.has(cit.url)) continue;
    seen.add(cit.url);
    list.push({ url: cit.url, title: cit.title || cit.url });
  }
  return list;
}

function readableError(err) {
  if (err instanceof ApiError) return err.message;
  if (err && err.name === 'TypeError') return '网络连接失败，检查一下网络再试。';
  return (err && err.message) || '出了点问题，再试一次。';
}

function stopStreaming() {
  if (state.abort) state.abort.abort();
}

function retryLast() {
  if (!state.conv || state.streaming) return;
  const messages = state.conv.messages;
  while (messages.length && messages[messages.length - 1].role === 'assistant') messages.pop();
  if (!messages.length) return;
  renderThread();
  runAssistant(state.conv).catch((err) => console.error(err));
}

function editLastUser(msg) {
  if (!state.conv || state.streaming) return;
  const messages = state.conv.messages;
  const index = messages.indexOf(msg);
  if (index < 0) return;
  messages.splice(index);

  if (!messages.length) {
    const id = state.conv.id;
    state.conv.title = '新对话';
    state.list = state.list.filter((c) => c.id !== id);
    state.drafts.delete(id);
    saveDrafts();
    renderSidebar();
    renderThread();
    updateTitle();
    deleteConversation(id).catch(() => {});
  }

  el.input.value = msg.content || '';
  state.attachments = (msg.images || []).map((dataUrl) => ({ id: uid(), dataUrl }));
  renderAttachments();
  if (messages.length) renderThread();
  autoGrow();
  updateSendState();
  el.input.focus();
  if (messages.length) persist();
}

/* ------------------------------------------------------------ attachments */

function renderAttachments() {
  el.attachRow.replaceChildren();
  el.attachRow.hidden = state.attachments.length === 0;
  for (const item of state.attachments) {
    const box = document.createElement('div');
    box.className = 'attach';
    const img = document.createElement('img');
    img.src = item.dataUrl;
    img.alt = '';
    const x = document.createElement('button');
    x.className = 'attach__x';
    x.setAttribute('aria-label', '移除');
    x.innerHTML = ICONS.x;
    x.addEventListener('click', () => {
      state.attachments = state.attachments.filter((a) => a.id !== item.id);
      renderAttachments();
      updateSendState();
    });
    box.append(img, x);
    el.attachRow.append(box);
  }
}

async function addFiles(fileList) {
  const files = [...fileList].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  const room = 6 - state.attachments.length;
  if (room <= 0) {
    toast('最多 6 张图');
    return;
  }
  for (const file of files.slice(0, room)) {
    try {
      const dataUrl = await shrinkImage(file);
      state.attachments.push({ id: uid(), dataUrl });
    } catch (err) {
      console.warn(err);
      toast('这张图读不出来');
    }
  }
  if (files.length > room) toast('最多 6 张图，只添加了前面的');
  renderAttachments();
  updateSendState();
}

function shrinkImage(file, maxSide = 1568, quality = 0.86) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        let { width, height } = img;
        const scale = Math.min(1, maxSide / Math.max(width, height));
        width = Math.round(width * scale);
        height = Math.round(height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('decode failed'));
    };
    img.src = url;
  });
}

/* ------------------------------------------------------------ voice */

async function toggleRecording() {
  if (state.transcribing) return;
  if (state.recorder) {
    await stopRecording(true);
    return;
  }
  if (state.recStarting) return;
  if (!state.settings.apiKey) {
    toast('先填一下 API Key');
    openSettings({ firstRun: true });
    return;
  }
  const recorder = new VoiceRecorder();
  state.recStarting = true;
  el.micBtn.disabled = true;
  let started = false;
  try {
    await recorder.start();
    started = true;
  } catch (err) {
    console.warn(err);
    toast('打不开麦克风，检查一下权限');
  } finally {
    state.recStarting = false;
    el.micBtn.disabled = false;
  }
  if (!started) return;
  state.recorder = recorder;
  state.recConvId = state.conv ? state.conv.id : '';
  el.recorder.hidden = false;
  el.recLabel.textContent = '正在录音';
  el.recTime.textContent = '0:00';
  el.micBtn.classList.add('is-recording');

  state.recTimer = setInterval(() => {
    const seconds = recorder.elapsed;
    el.recTime.textContent = formatClock(seconds);
    if (seconds >= 115) stopRecording(true);
  }, 250);
}

function formatClock(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

async function stopRecording(transcribeIt) {
  const recorder = state.recorder;
  if (!recorder) return;
  clearInterval(state.recTimer);
  state.recTimer = 0;
  state.recorder = null;
  el.recorder.hidden = true;
  el.micBtn.classList.remove('is-recording');

  if (!transcribeIt) {
    recorder.cancel();
    return;
  }

  const { blob, seconds } = recorder.stop();
  if (seconds < 0.7) {
    toast('太短了，再说一次');
    return;
  }

  el.recLabel.textContent = '转写中';
  el.recTime.textContent = formatClock(seconds);
  el.recorder.hidden = false;
  el.recCancel.hidden = true;
  el.recStop.hidden = true;
  state.transcribing = true;
  try {
    const text = await transcribe({ settings: state.settings, blob });
    state.transcribing = false;
    el.recorder.hidden = true;
    el.recCancel.hidden = false;
    el.recStop.hidden = false;
    if (text) {
      if (state.conv && state.conv.id === state.recConvId) {
        insertAtCursor(text);
      } else if (state.recConvId) {
        const key = state.list.some((c) => c.id === state.recConvId) ? state.recConvId : '__new__';
        const prev = state.drafts.get(key) || '';
        state.drafts.set(key, prev ? prev + ' ' + text : text);
        saveDrafts();
        toast('转写结果已放进原对话的草稿');
      } else {
        insertAtCursor(text);
      }
    } else {
      toast('没听清，再说一次');
    }
  } catch (err) {
    state.transcribing = false;
    el.recorder.hidden = true;
    el.recCancel.hidden = false;
    el.recStop.hidden = false;
    toast(readableError(err));
  }
}

function insertAtCursor(text) {
  const ta = el.input;
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? ta.value.length;
  const before = ta.value.slice(0, start);
  const after = ta.value.slice(end);
  const pad = before && !/\s$/.test(before) ? ' ' : '';
  ta.value = before + pad + text + after;
  const pos = (before + pad + text).length;
  ta.setSelectionRange(pos, pos);
  autoGrow();
  updateSendState();
  ta.focus();
}

/* ------------------------------------------------------------ settings */

function fillSettingsForm() {
  const s = state.settings;
  el.setKey.value = s.apiKey || '';
  el.setModel.value = s.model || '';
  el.setBase.value = s.baseUrl || '';
  el.setSystem.value = s.system || '';
  el.setFont.value = String(s.fontSize || 17);
  el.fontOut.textContent = (s.fontSize || 17) + 'px';
  el.setEnterSend.checked = !!s.enterSend;
  el.setThink.checked = !!s.think;
  el.setWeb.checked = !!s.web;
  el.setCross.checked = s.crossChat !== false;
  $$('#themeSeg button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.theme === (s.theme || 'wechat')));
  });
  $$('#effortSeg button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.effort === (s.effort || 'high')));
  });
  refreshUsageHint();
}

async function refreshUsageHint() {
  const used = await estimateUsage();
  const base = used
    ? `本机已占用 ${(used / 1048576).toFixed(1)} MB`
    : '对话与密钥只存在这台设备上';
  el.usageHint.textContent = `${base} · 版本 ${APP_VERSION}`;
}

function readSettingsForm() {
  return {
    ...state.settings,
    apiKey: el.setKey.value.trim(),
    model: el.setModel.value.trim() || 'deepseek-flash',
    baseUrl: el.setBase.value.trim() || 'https://api.deepseek.com',
    system: el.setSystem.value,
    fontSize: Number(el.setFont.value) || 17,
    enterSend: el.setEnterSend.checked,
    think: el.setThink.checked,
    web: el.setWeb.checked,
    crossChat: el.setCross.checked,
    effort: ($$('#effortSeg button[aria-pressed="true"]')[0] || {}).dataset?.effort
      || state.settings.effort || 'high',
  };
}

function persistSettings({ quiet = true } = {}) {
  state.settings = readSettingsForm();
  const saved = saveSettings(state.settings);
  applyTheme(state.settings);
  if (state.conv && state.conv.messages.length === 0) {
    state.conv.model = state.settings.model;
    state.conv.system = state.settings.system;
  }
  if (!state.conv && !quiet) syncChips();
  let note = '已保存';
  if (!saved) note = '保存失败：浏览器禁止了本地存储';
  else if (isInsecureBase(state.settings.baseUrl)) note = '注意：http 地址会明文传输 Key';
  el.saveNote.textContent = note;
  clearTimeout(persistSettings.timer);
  persistSettings.timer = setTimeout(() => { el.saveNote.textContent = ''; }, 2600);
}

function openSettings({ firstRun = false } = {}) {
  fillSettingsForm();
  prepareExport();
  if (firstRun) el.saveNote.textContent = '把 API Key 填进来就能用了';
  else el.saveNote.textContent = '';
  if (!el.settingsDlg.open) el.settingsDlg.showModal();
  setTimeout(() => {
    if (!state.settings.apiKey) el.setKey.focus();
  }, 60);
}

/* ------------------------------------------------------------ dialogs */

function askPrompt({ title, value = '', placeholder = '' }) {
  return new Promise((resolve) => {
    el.promptTitle.textContent = title;
    el.promptInput.value = value;
    el.promptInput.placeholder = placeholder;
    el.promptDlg.returnValue = '';
    if (!el.promptDlg.open) el.promptDlg.showModal();
    setTimeout(() => {
      el.promptInput.focus();
      el.promptInput.select();
    }, 60);

    const onClose = () => {
      el.promptDlg.removeEventListener('close', onClose);
      resolve(el.promptDlg.returnValue === 'ok' ? el.promptInput.value : null);
    };
    el.promptDlg.addEventListener('close', onClose);
  });
}

function askConfirm({ title, text, okLabel = '确认' }) {
  return new Promise((resolve) => {
    el.confirmTitle.textContent = title;
    el.confirmText.textContent = text;
    el.confirmOk.textContent = okLabel;
    el.confirmDlg.returnValue = '';
    if (!el.confirmDlg.open) el.confirmDlg.showModal();

    const onClose = () => {
      el.confirmDlg.removeEventListener('close', onClose);
      resolve(el.confirmDlg.returnValue === 'ok');
    };
    el.confirmDlg.addEventListener('close', onClose);
  });
}

/* ------------------------------------------------------------ sidebar chrome */

function openSidebar() {
  el.sidebar.classList.add('is-open');
  if (mqNarrow.matches) {
    el.scrim.hidden = false;
  }
}

function closeSidebar() {
  el.sidebar.classList.remove('is-open');
  el.scrim.hidden = true;
}

/* ------------------------------------------------------------ viewport */

let viewportResetTimers = [];

function resetWindowScroll() {
  try {
    window.scrollTo(0, 0);
    if (document.documentElement.scrollTop) document.documentElement.scrollTop = 0;
    if (document.body.scrollTop) document.body.scrollTop = 0;
  } catch { /* ignore */ }
}

function scheduleViewportReset() {
  if (!IS_IOS) return;
  resetWindowScroll();
  for (const id of viewportResetTimers) clearTimeout(id);
  viewportResetTimers = [16, 50, 100, 220, 400].map((ms) => setTimeout(resetWindowScroll, ms));
}

function syncViewport() {
  const vv = window.visualViewport;
  if (!vv) return;
  if (vv.scale > 1.05) return;
  const keyboardOpen = keyboardLikelyOpen(vv, window);
  const height = resolveAppHeight({
    standaloneIOS: STANDALONE_IOS,
    keyboardOpen,
    vvHeight: vv.height,
  });
  const rootStyle = document.documentElement.style;
  // In standalone iOS 100vh is the full screen; 100dvh/visualViewport are
  // about one status-bar too short on cold start. Only use the visual
  // viewport height while the software keyboard is actually up.
  if (height) rootStyle.setProperty('--app-h', height);
  else rootStyle.removeProperty('--app-h');
  if (IS_IOS && (keyboardOpen || STANDALONE_IOS)) scheduleViewportReset();
  if (state.stick) scrollToBottom();
}

function updateScrollPill() {
  const show = !nearBottom() && !!(state.conv && state.conv.messages.length);
  el.scrollPill.hidden = !show;
}

function updateOffline() {
  if (state.memoryOnly) {
    el.offlineBar.textContent = '浏览器禁止了本地存储，关闭页面后对话会丢失';
    el.offlineBar.hidden = false;
    return;
  }
  el.offlineBar.textContent = '当前离线，消息发送会失败';
  el.offlineBar.hidden = navigator.onLine !== false;
}

/* ------------------------------------------------------------ events */

function bindEvents() {
  el.newChatBtn.addEventListener('click', startNewChat);
  el.newChatTop.addEventListener('click', startNewChat);
  el.menuBtn.addEventListener('click', openSidebar);
  el.sidebarClose.addEventListener('click', closeSidebar);
  el.scrim.addEventListener('click', closeSidebar);
  el.settingsBtn.addEventListener('click', () => openSettings());

  el.thread.addEventListener('scroll', () => {
    state.stick = nearBottom();
    el.topbar.classList.toggle('is-scrolled', el.thread.scrollTop > 4);
    updateScrollPill();
  }, { passive: true });

  el.scrollPill.addEventListener('click', () => {
    state.stick = true;
    scrollToBottom(true);
  });

  // copy buttons inside rendered code blocks
  el.thread.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-copy-code]');
    if (!btn) return;
    const block = btn.closest('.code-block');
    const code = block && block.querySelector('code');
    if (!code) return;
    copyText(code.textContent).then((ok) => {
      if (!ok) return;
      btn.classList.add('is-done');
      btn.innerHTML = '<svg viewBox="0 0 24 24"><use href="#i-check"/></svg>';
      setTimeout(() => {
        btn.classList.remove('is-done');
        btn.innerHTML = ICONS.copy;
      }, 1400);
    });
  });

  el.input.addEventListener('input', () => {
    if (state.conv) setDraft(draftKey(state.conv), el.input.value);
    autoGrow();
    updateSendState();
  });

  el.input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      const sendNow = (event.metaKey || event.ctrlKey) || (state.settings.enterSend && !event.shiftKey);
      if (sendNow) {
        event.preventDefault();
        send();
      }
    }
  });

  el.input.addEventListener('focus', () => {
    state.stick = true;
    setTimeout(() => scrollToBottom(), 300);
  });

  el.sendBtn.addEventListener('click', () => {
    if (state.streaming) stopStreaming();
    else send();
  });

  const toggleFlag = (key) => {
    if (!state.conv) return;
    state.conv[key] = !state.conv[key];
    syncChips();
    const meta = state.list.find((c) => c.id === state.conv.id);
    if (meta) {
      meta[key] = state.conv[key];
      touchConversation(state.conv.id, { [key]: state.conv[key] }).catch((err) => console.warn(err));
    }
  };
  el.thinkChip.addEventListener('click', () => toggleFlag('thinking'));
  el.webChip.addEventListener('click', () => toggleFlag('web'));

  el.photoBtn.addEventListener('click', () => el.fileInput.click());
  el.fileInput.addEventListener('change', async () => {
    // Copy first: resetting value clears the live FileList on Safari.
    const files = Array.from(el.fileInput.files || []);
    el.fileInput.value = '';
    if (files.length) await addFiles(files);
  });

  el.micBtn.addEventListener('click', toggleRecording);
  el.recCancel.addEventListener('click', () => stopRecording(false));
  el.recStop.addEventListener('click', () => stopRecording(true));

  el.convTitle.addEventListener('click', async () => {
    if (!state.conv) return;
    const meta = state.list.find((c) => c.id === state.conv.id);
    if (meta) {
      await renameConversation(meta);
      return;
    }
    const name = await askPrompt({
      title: '重命名',
      value: state.conv.title || '',
      placeholder: '对话名称',
    });
    if (name == null) return;
    state.conv.title = name.trim() || '新对话';
    updateTitle();
  });

  el.exportBtn.addEventListener('click', () => {
    if (!state.conv) return;
    if (!state.conv.messages.length) {
      toast('还没有内容可导出');
      return;
    }
    exportConversation(state.conv.id);
  });

  el.searchInput.addEventListener('input', renderSidebar);

  el.settingsClose.addEventListener('click', () => el.settingsDlg.close('close'));
  el.settingsDlg.addEventListener('close', () => {
    state.settings = readSettingsForm();
    applyTheme(state.settings);
    if (!saveSettings(state.settings)) toast('设置保存失败：浏览器禁止了本地存储');
  });

  // live-save settings
  const liveInputs = [el.setKey, el.setModel, el.setBase, el.setSystem];
  for (const input of liveInputs) {
    input.addEventListener('change', () => persistSettings());
  }
  el.setSystem.addEventListener('input', () => persistSettings());
  el.setFont.addEventListener('input', () => {
    el.fontOut.textContent = el.setFont.value + 'px';
    persistSettings();
  });

  el.promptInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      el.promptDlg.close('ok');
    }
  });
  [el.setEnterSend, el.setThink, el.setWeb, el.setCross].forEach((input) =>
    input.addEventListener('change', () => persistSettings())
  );
  $$('#themeSeg button').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('#themeSeg button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
      btn.setAttribute('aria-pressed', 'true');
      state.settings.theme = btn.dataset.theme;
      saveSettings(state.settings);
      applyTheme(state.settings);
    });
  });
  $$('#effortSeg button').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('#effortSeg button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
      btn.setAttribute('aria-pressed', 'true');
      persistSettings();
    });
  });

  // Enter inside a settings field should not close the dialog
  el.settingsDlg.addEventListener('keydown', (event) => {
    const tag = event.target.tagName;
    if (event.key === 'Enter' && (tag === 'INPUT' || tag === 'SELECT')) {
      event.preventDefault();
      event.target.blur();
    }
  });

  el.toggleKey.addEventListener('click', () => {
    const isPassword = el.setKey.type === 'password';
    el.setKey.type = isPassword ? 'text' : 'password';
    el.toggleKey.textContent = isPassword ? '隐藏' : '显示';
  });

  el.exportAllBtn.addEventListener('click', exportAll);
  el.importAllBtn.addEventListener('click', () => el.backupInput.click());
  el.backupInput.addEventListener('change', async () => {
    const file = el.backupInput.files && el.backupInput.files[0];
    el.backupInput.value = '';
    if (!file) return;
    try {
      await importBackup(await file.text());
    } catch (err) {
      console.warn(err);
      toast('导入失败，文件可能已损坏');
    }
  });
  el.clearAllBtn.addEventListener('click', async () => {
    const ok = await askConfirm({
      title: '清空所有对话',
      text: '这台设备上的全部对话会被永久删除，无法恢复。',
      okLabel: '全部删除',
    });
    if (!ok) return;
    for (const c of state.list) state.removedIds.add(c.id);
    if (state.conv) state.removedIds.add(state.conv.id);
    state.drafts.clear();
    saveDrafts();
    await clearAllConversations();
    state.exportJson = null;
    state.archiveCache = { key: '', text: '' };
    state.list = [];
    renderSidebar();
    startNewChat();
    toast('已清空');
  });

  // dialog backdrop / escape
  for (const dlg of [el.settingsDlg, el.promptDlg, el.confirmDlg]) {
    dlg.addEventListener('click', (event) => {
      if (event.target !== dlg) return;
      const rect = dlg.getBoundingClientRect();
      const inside =
        event.clientX >= rect.left && event.clientX <= rect.right &&
        event.clientY >= rect.top && event.clientY <= rect.bottom;
      if (!inside) dlg.close('cancel');
    });
  }

  el.recorder.addEventListener('click', (event) => {
    if (event.target.id === 'recCancel') stopRecording(false);
    if (event.target.id === 'recStop') stopRecording(true);
  });

  window.addEventListener('online', updateOffline);
  window.addEventListener('offline', updateOffline);

  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
  if (darkQuery.addEventListener) {
    darkQuery.addEventListener('change', () => {
      if (state.settings.theme === 'system') applyTheme(state.settings);
    });
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncViewport);
    window.visualViewport.addEventListener('scroll', () => {
      if (STANDALONE_IOS) scheduleViewportReset();
      if (state.stick) scrollToBottom();
    });
  }

  if (IS_IOS) {
    const isTextEntry = (target) => !!(target && typeof target.matches === 'function'
      && target.matches('textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="file"]), [contenteditable="true"]'));
    document.addEventListener('focusin', (event) => {
      if (isTextEntry(event.target)) scheduleViewportReset();
    });
    document.addEventListener('focusout', (event) => {
      if (!isTextEntry(event.target)) return;
      scheduleViewportReset();
      setTimeout(syncViewport, 100);
      setTimeout(syncViewport, 350);
    });
    window.addEventListener('pageshow', () => {
      syncViewport();
      scheduleViewportReset();
    });
  }

  window.addEventListener('resize', () => {
    syncViewport();
    autoGrow();
    if (!mqNarrow.matches) el.sidebar.classList.remove('is-open');
    else el.scrim.hidden = !el.sidebar.classList.contains('is-open');
  });

  document.addEventListener('keydown', (event) => {
    const meta = event.metaKey || event.ctrlKey;
    if (meta && event.key.toLowerCase() === 'n') {
      event.preventDefault();
      startNewChat();
    }
    if (meta && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openSidebar();
      setTimeout(() => el.searchInput.focus(), 80);
    }
    if (event.key === 'Escape') {
      closeSidebar();
      closeConvMenu();
    }
  });

  // persist whatever is in flight when the app is backgrounded
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      saveDraft();
      saveDrafts();
      if (state.conv && !state.streaming) persist();
    } else if (IS_IOS) {
      syncViewport();
      scheduleViewportReset();
    }
  });

  window.addEventListener('beforeunload', () => {
    saveDraft();
    saveDrafts();
    if (state.conv && state.conv.messages.length && !state.removedIds.has(state.conv.id)) {
      // best effort; IndexedDB writes may not finish
      saveConversation(
        {
          id: state.conv.id,
          title: state.conv.title,
          createdAt: state.conv.createdAt,
          updatedAt: Date.now(),
          model: state.conv.model,
          system: state.conv.system,
          thinking: state.conv.thinking,
          web: state.conv.web,
        },
        state.conv.messages
      );
    }
  });
}

/* ------------------------------------------------------------ pwa */

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (!secure) return;
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) {
      hadController = true;
      return;
    }
    location.reload();
  });
  navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('sw', err));
}

/* ------------------------------------------------------------ go */

boot().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML(
    'afterbegin',
    `<div style="position:fixed;inset:0;z-index:999;display:grid;place-items:center;background:#0a0a0b;color:#ececef;font:14px -apple-system,sans-serif;padding:24px;text-align:center">启动失败：${escapeHtml(err.message)}</div>`
  );
});
