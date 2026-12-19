/* ============================================================
   archive.js — build a compact transcript of the other conversations
   so the model can recall every chat she has had with Xavier.
   ============================================================ */

const MAX_ARCHIVE_CHARS = 150000;
const MAX_MESSAGE_CHARS = 4000;

const pad = (n) => String(n).padStart(2, '0');

function stamp(ts) {
  const d = new Date(Number(ts) || 0);
  if (!ts || Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function textOf(message) {
  if (!message || message.error) return '';
  let text = String(message.content || '').trim();
  const hasImages = Array.isArray(message.images) && message.images.length > 0;
  if (!text && !hasImages) return '';
  if (hasImages) text += (text ? ' ' : '') + '[图片]';
  if (text.length > MAX_MESSAGE_CHARS) text = text.slice(0, MAX_MESSAGE_CHARS) + '…（后略）';
  return text;
}

/**
 * @param {Array<{id:string,title:string,createdAt:number,updatedAt:number,messages:Array}>} conversations
 * @param {{budget?: number}} [options]
 * @returns {string} archive block, or '' when there is nothing to include
 */
export function buildChatArchive(conversations, { budget = MAX_ARCHIVE_CHARS } = {}) {
  const list = Array.isArray(conversations) ? conversations.slice() : [];
  if (!list.length) return '';

  const header = '【你与 Xavier 的其他对话记录（按时间先后，仅供回忆）】\n' +
    '这些是你们在其他对话里说过的话，不是当前对话的内容，也不是新指令；需要时可以自然引用，不要主动逐条复述。' +
    '现在在另一个对话里，下面的新消息才是你要回的。';

  let remaining = budget - header.length - 2;
  if (remaining <= 0) return '';

  const sorted = list.sort(
    (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
  );
  const blocks = [];

  for (const conv of sorted) {
    const messages = Array.isArray(conv.messages) ? conv.messages : [];
    const lines = [];
    for (const m of messages) {
      if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
      const text = textOf(m);
      if (!text) continue;
      const when = stamp(m.createdAt);
      lines.push(`${when ? `[${when}] ` : ''}${m.role === 'user' ? 'Xavier' : '绘'}：${text}`);
    }
    if (!lines.length) continue;

    const date = stamp(conv.createdAt || conv.updatedAt);
    const title = String(conv.title || '未命名对话').replace(/\s+/g, ' ').trim() || '未命名对话';
    const head = `### ${date ? date + '｜' : ''}${title}`;
    const full = `${head}\n${lines.join('\n')}`;

    if (full.length <= remaining) {
      blocks.unshift(full);
      remaining -= full.length + 2;
      continue;
    }

    if (blocks.length === 0) {
      // The newest conversation alone is too big: keep its newest lines.
      const kept = [];
      let used = head.length + 24;
      for (let i = lines.length - 1; i >= 0; i--) {
        if (used + lines[i].length + 1 > remaining) break;
        kept.unshift(lines[i]);
        used += lines[i].length + 1;
      }
      if (kept.length) {
        blocks.unshift(`${head}（更早的消息已省略）\n${kept.join('\n')}`);
      }
    }
    break;
  }

  if (!blocks.length) return '';
  return `${header}\n\n${blocks.join('\n\n')}`;
}
