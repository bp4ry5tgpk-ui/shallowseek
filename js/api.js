/* ============================================================
   api.js — DeepSeek chat streaming + speech-to-text
   Contract verified against api-docs.deepseek.com (2026-12).
   ============================================================ */

const DEFAULT_BASE = 'https://api.deepseek.com';

export class ApiError extends Error {
  constructor(message, { status = 0, code = '', detail = '' } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export function normalizeBase(baseUrl) {
  let base = String(baseUrl || DEFAULT_BASE).trim();
  if (!base) base = DEFAULT_BASE;
  if (!/^https?:\/\//i.test(base)) base = 'https://' + base;
  base = base.replace(/\/+$/, '');
  base = base.replace(/\/v\d+$/i, '');
  return base;
}

function friendlyError(status, payload) {
  const detail =
    (payload && payload.error && payload.error.message) ||
    (typeof payload === 'string' ? payload : '') ||
    '';
  const code = (payload && payload.error && payload.error.code) || '';
  let message;
  switch (status) {
    case 400:
      message = '请求格式有问题' + (detail ? '：' + detail : '');
      break;
    case 401:
      message = 'API Key 无效或已过期，请到设置里检查。';
      break;
    case 402:
      message = '账户余额不足，请到 platform.deepseek.com 充值。';
      break;
    case 403:
      message = '这个请求被拒绝了。';
      break;
    case 413:
      message = '上传的内容太大了。';
      break;
    case 422:
      message = '参数不合法' + (detail ? '：' + detail : '');
      break;
    case 429:
      message = '请求太频繁（并发超限），等几秒再试。';
      break;
    case 500:
    case 502:
      message = '服务端出错了，稍后再试。';
      break;
    case 503:
      message = '服务繁忙，稍后再试。';
      break;
    case 504:
      message = '网关超时，稍后再试。';
      break;
    default:
      message = detail || `请求失败（HTTP ${status}）`;
  }
  return new ApiError(message, { status, code, detail });
}

async function readError(res) {
  let payload = null;
  try {
    const text = await res.text();
    payload = JSON.parse(text);
  } catch { /* not json */ }
  return friendlyError(res.status, payload);
}

/**
 * Convert app messages into the API message array.
 * `web` matters: with tools enabled the API expects `reasoning_content` on
 * every historical assistant turn (empty string when thinking was off).
 */
export function toApiMessages(messages, system, { web = false } = {}) {
  const out = [];
  if (system && system.trim()) out.push({ role: 'system', content: system.trim() });

  for (const m of messages) {
    if (!m || m.error) continue;
    if (m.role === 'user') {
      const text = m.content || '';
      if (m.images && m.images.length) {
        const parts = [];
        if (text) parts.push({ type: 'text', text });
        for (const url of m.images) {
          parts.push({ type: 'image_url', image_url: { url, detail: 'auto' } });
        }
        out.push({ role: 'user', content: parts });
      } else if (text) {
        out.push({ role: 'user', content: text });
      }
    } else if (m.role === 'assistant') {
      const text = m.content || '';
      if (!text && !m.reasoning) continue;
      const entry = { role: 'assistant', content: text };
      // Required when `tools` is present; harmless otherwise.
      if (web) entry.reasoning_content = m.reasoning || '';
      else if (m.reasoning) entry.reasoning_content = m.reasoning;
      // Web-search steps + page signatures, so earlier pages stay in context.
      if (m.serverToolCalls && m.serverToolCalls.length) {
        entry.server_tool_calls = m.serverToolCalls;
      }
      out.push(entry);
    }
  }
  return out;
}

/**
 * Stream a chat completion.
 * Yields events: {type:'content'|'reasoning'|'annotations'|'usage'|'tool'|'finish'}
 */
export async function* chatStream({ settings, messages, thinking, web, effort = 'high', signal }) {
  if (!settings.apiKey) {
    throw new ApiError('还没有填写 API Key，点右上角齿轮去设置。', { status: 0 });
  }

  const payload = {
    model: settings.model || 'deepseek-flash',
    messages,
    stream: true,
    stream_options: { include_usage: true },
    thinking: { type: thinking ? 'enabled' : 'disabled' },
  };
  if (thinking) {
    payload.reasoning_effort = ['low', 'high', 'max'].includes(effort) ? effort : 'high';
  }
  if (web) payload.tools = [{ type: 'deepseek_web_search' }];

  const url = normalizeBase(settings.baseUrl) + '/chat/completions';
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: 'Bearer ' + settings.apiKey,
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError('网络连接失败，检查一下网络再试。', { status: 0 });
  }

  if (!res.ok) throw await readError(res);
  if (!res.body) throw new ApiError('浏览器不支持流式响应。');

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '');
        buffer = buffer.slice(newline + 1);

        if (!line || line.startsWith(':') || !line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data) continue;
        if (data === '[DONE]') return;

        let chunk;
        try {
          chunk = JSON.parse(data);
        } catch {
          continue;
        }

        if (chunk.usage) yield { type: 'usage', usage: chunk.usage };

        const choice = chunk.choices && chunk.choices[0];
        if (!choice) continue;

        if (choice.server_tool_event) {
          yield { type: 'tool', event: choice.server_tool_event };
        }

        const delta = choice.delta || {};
        if (delta.reasoning_content) {
          yield { type: 'reasoning', text: delta.reasoning_content };
        }
        if (delta.content) {
          yield { type: 'content', text: delta.content };
        }
        if (delta.annotations && delta.annotations.length) {
          yield { type: 'annotations', list: delta.annotations };
        }
        if (delta.server_tool_calls && delta.server_tool_calls.length) {
          yield { type: 'server_tool_calls', list: delta.server_tool_calls };
        }
        if (choice.finish_reason) {
          yield { type: 'finish', reason: choice.finish_reason };
        }
      }
    }
  } finally {
    try {
      const pending = reader.cancel();
      if (pending && pending.catch) pending.catch(() => {});
    } catch { /* already closed */ }
  }
}

/** Speech to text. DeepSeek accepts a single `file` field: 16-bit WAV / Ogg Opus. */
export async function transcribe({ settings, blob, signal }) {
  if (!settings.apiKey) {
    throw new ApiError('还没有填写 API Key，点右上角齿轮去设置。', { status: 0 });
  }
  const form = new FormData();
  form.append('file', blob, 'speech.wav');

  let res;
  try {
    res = await fetch(normalizeBase(settings.baseUrl) + '/v1/tools/asr', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + settings.apiKey },
      body: form,
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError('网络连接失败，检查一下网络再试。', { status: 0 });
  }

  if (!res.ok) {
    const err = await readError(res);
    if (res.status === 400) throw new ApiError('这段录音没能识别，换个安静点的地方再说一次。', { status: 400 });
    throw err;
  }
  const data = await res.json().catch(() => null);
  return (data && data.text) || '';
}
