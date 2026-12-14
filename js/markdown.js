/* ============================================================
   markdown.js — markdown rendering, sanitising, code blocks
   Depends on the vendored `marked` global (vendor/marked.min.js)
   ============================================================ */

const BLOCKED_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'base',
  'form', 'input', 'button', 'textarea', 'select', 'option', 'svg', 'math',
  'audio', 'video', 'source', 'track', 'frame', 'frameset', 'applet',
]);

const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'action', 'formaction']);
const SAFE_SCHEMES = /^(https?:|mailto:|tel:|#|\/|\.\/|\.\.\/)/i;

function safeUrl(value, { image = false } = {}) {
  const v = String(value || '').trim();
  if (!v) return '';
  if (image && /^data:image\/(png|jpe?g|gif|webp|avif);base64,/i.test(v)) return v;
  if (SAFE_SCHEMES.test(v)) return v;
  return '';
}

function scrub(root) {
  const nodes = [...root.querySelectorAll('*')];
  for (const node of nodes) {
    const tag = node.tagName.toLowerCase();
    if (BLOCKED_TAGS.has(tag)) {
      node.remove();
      continue;
    }
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'srcdoc' || name === 'style') {
        node.removeAttribute(attr.name);
        continue;
      }
      if (URL_ATTRS.has(name)) {
        const clean = safeUrl(attr.value, { image: tag === 'img' && name === 'src' });
        if (clean) node.setAttribute(attr.name, clean);
        else node.removeAttribute(attr.name);
      }
    }
    if (tag === 'a') {
      const href = node.getAttribute('href') || '';
      if (/^https?:/i.test(href)) {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    }
  }
}

function decorateCode(root, { streaming }) {
  for (const pre of root.querySelectorAll('pre')) {
    if (pre.closest('.code-block')) continue;
    const code = pre.querySelector('code');
    const wrap = document.createElement('div');
    wrap.className = 'code-block';
    pre.replaceWith(wrap);

    const head = document.createElement('div');
    head.className = 'code-head';
    const lang = code
      ? (code.className.match(/language-([\w+#.-]+)/i) || [])[1] || ''
      : '';
    const label = document.createElement('span');
    label.textContent = lang || 'code';
    head.append(label);

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'code-copy';
    copy.dataset.copyCode = '1';
    copy.setAttribute('aria-label', '复制代码');
    copy.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" ' +
      'stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.5"/>' +
      '<path d="M15 5.5A2.5 2.5 0 0 0 12.5 3H6.5A2.5 2.5 0 0 0 4 5.5v6A2.5 2.5 0 0 0 6.5 14"/></svg>';
    head.append(copy);

    wrap.append(head, pre);

    if (!streaming && window.Prism && code) {
      try {
        window.Prism.highlightElement(code);
      } catch { /* unknown language — leave plain */ }
    }
  }
}

/**
 * Render markdown into a container element.
 * @param {HTMLElement} container
 * @param {string} src
 * @param {{streaming?: boolean}} [options]
 */
export function renderMarkdown(container, src, options = {}) {
  const text = src == null ? '' : String(src);
  let html = '';
  try {
    html = window.marked.parse(text, { gfm: true, breaks: true });
  } catch {
    html = '';
  }
  container.innerHTML = html;
  scrub(container);
  decorateCode(container, { streaming: !!options.streaming });
}

/** Escape a string for safe use as text content / attribute value. */
export function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Conversation → markdown file. */
export function conversationToMarkdown(conv, messages) {
  const lines = [`# ${conv.title || '未命名对话'}`, ''];
  const date = new Date(conv.createdAt || Date.now());
  lines.push(`> ${date.toLocaleString('zh-CN')} · ${conv.model || 'deepseek-flash'}`, '');
  for (const m of messages) {
    if (m.role === 'user') {
      lines.push('## 我', '');
      if (m.images && m.images.length) {
        lines.push(`*（${m.images.length} 张图片）*`, '');
      }
      lines.push(m.content || '', '');
    } else {
      lines.push('## shallowseek', '');
      if (m.reasoning) {
        lines.push('<details><summary>思考过程</summary>', '', m.reasoning.trim(), '', '</details>', '');
      }
      lines.push(m.content || '', '');
      if (m.citations && m.citations.length) {
        lines.push('**参考**', '');
        m.citations.forEach((c, i) => {
          const safe = /^https?:\/\//i.test(c.url || '');
          lines.push(
            safe
              ? `${i + 1}. [${c.title || c.url}](${c.url})`
              : `${i + 1}. ${c.title || c.url || ''}`
          );
        });
        lines.push('');
      }
    }
    lines.push('---', '');
  }
  return lines.join('\n');
}
