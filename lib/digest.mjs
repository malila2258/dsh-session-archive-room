import { createHash } from 'node:crypto';
import { SUMMARY_BUDGET_DEFAULT, SUMMARY_BUDGET_MAX, SUMMARY_BUDGET_MIN } from './state.mjs';
import { normalizeLocale } from './i18n.mjs';

export const DIGEST_MAX_TOTAL = SUMMARY_BUDGET_DEFAULT;
export const DIGEST_MAX_MESSAGE = 1200;
export const PREVIEW_MAX_MESSAGES = 30;
export const PREVIEW_MAX_CHARS = 12000;
export const PREVIEW_MAX_MESSAGE = 3000;

export function normalizeTitle(raw) {
  if (typeof raw !== 'string') return '';
  return raw.normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 160);
}

function normalizeText(raw) {
  if (typeof raw !== 'string') return '';
  return raw.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function clipChars(text, max) {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return chars.slice(0, max).join('').trimEnd() + '…';
}

function textBlocks(content) {
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
  }
  return normalizeText(parts.join('\n'));
}

/** 从事件流只提取真人用户与助手的纯文本；跳过推理、工具、系统注入与嵌入流。 */
export function extractConversation(events) {
  if (!Array.isArray(events)) return [];
  const out = [];
  for (const event of events) {
    if (!event || typeof event !== 'object') continue;
    let role = null;
    let text = '';
    if (event.type === 'user/message') {
      const source = event.data && event.data.source;
      if (source && source.kind !== 'user') continue;
      role = 'user';
      text = textBlocks(event.data && event.data.content);
    } else if (event.type === 'assistant/message') {
      role = 'assistant';
      text = textBlocks(event.data && event.data.message && event.data.message.content);
    } else {
      continue;
    }
    if (!role || !text) continue;
    out.push({ role, text, time: typeof event.time === 'number' ? event.time : 0 });
  }
  return out;
}

function roleLabel(role, lang) {
  if (lang === 'en') return role === 'user' ? 'User' : 'Assistant';
  return role === 'user' ? '用户' : '助手';
}

function clampBudget(budget) {
  const value = typeof budget === 'number' && Number.isFinite(budget) ? Math.trunc(budget) : SUMMARY_BUDGET_DEFAULT;
  return Math.max(SUMMARY_BUDGET_MIN, Math.min(SUMMARY_BUDGET_MAX, value));
}

/**
 * 对话内容指纹：只由完整对话正文（角色 + 文本）决定。
 * 标题变化、摘要预算调整、截断策略变化都不会改变指纹，因此不会让既有 AI 归属/抑制失效。
 */
export function conversationFingerprint(messages) {
  const canonical = JSON.stringify((Array.isArray(messages) ? messages : []).map((m) => [m.role, m.text]));
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * 分类摘要：内容指纹只看完整对话正文（标题、预算都不改变指纹）。
 * 超长时固定保留第一条用户消息，再从最近消息向前填满预算，并插入确定的省略标记。
 * budget 是可调整的摘要总预算（字符数），默认 5000。
 */
export function buildDigest(events, { title = '', budget = SUMMARY_BUDGET_DEFAULT, locale = 'zh' } = {}) {
  const lang = normalizeLocale(locale);
  const messages = extractConversation(events);
  const cleanTitle = normalizeTitle(title);
  const fingerprint = conversationFingerprint(messages);
  const totalBudget = clampBudget(budget);
  if (messages.length === 0) {
    return { digestText: '', fingerprint, turns: 0, truncated: false, fallbackTitle: cleanTitle, budget: totalBudget };
  }
  const maxMessage = Math.max(200, Math.min(DIGEST_MAX_MESSAGE, totalBudget - 48));
  const clipped = messages.map((m) => ({ role: m.role, text: clipChars(m.text, maxMessage), clipped: Array.from(m.text).length > maxMessage }));
  const first = clipped[0];
  const totalChars = clipped.reduce((sum, m) => sum + Array.from(m.text).length + 16, 0);
  let selected;
  let truncated = totalChars > totalBudget || clipped.some((m) => m.clipped);
  if (totalChars <= totalBudget) {
    selected = clipped.map((m, index) => ({ ...m, index }));
  } else {
    truncated = true;
    const chosen = new Set([0]);
    let used = Array.from(first.text).length + 24;
    for (let index = clipped.length - 1; index > 0; index -= 1) {
      const cost = Array.from(clipped[index].text).length + 24;
      if (used + cost > totalBudget) break;
      chosen.add(index);
      used += cost;
    }
    selected = [...chosen].sort((a, b) => a - b).map((index) => ({ ...clipped[index], index }));
  }
  const lines = [];
  let previousIndex = -1;
  for (const message of selected) {
    if (previousIndex !== -1 && message.index > previousIndex + 1) {
      lines.push(lang === 'en' ? '(Earlier messages not included in this digest)' : '〔中间有较早消息未纳入摘要〕');
    }
    lines.push(lang === 'en' ? '[' + roleLabel(message.role, lang) + ']' : '【' + roleLabel(message.role, lang) + '】');
    lines.push(message.text);
    lines.push('');
    previousIndex = message.index;
  }
  if (truncated) lines.push(lang === 'en' ? '(Bounded digest: some content was omitted or truncated)' : '〔以上为有界摘要，部分内容已省略或截断〕');
  const digestText = lines.join('\n').trim();
  const firstUser = messages.find((m) => m.role === 'user');
  const fallback = firstUser ? normalizeTitle(firstUser.text).slice(0, 40) : '';
  return { digestText, fingerprint, turns: messages.length, truncated, fallbackTitle: cleanTitle || fallback, budget: totalBudget };
}

/** 只读预览：最近若干条真人/助手纯文本，按总字符预算保留最新内容。 */
export function buildPreview(events, { maxMessages = PREVIEW_MAX_MESSAGES, maxChars = PREVIEW_MAX_CHARS, maxMessage = PREVIEW_MAX_MESSAGE } = {}) {
  const messages = extractConversation(events);
  let truncated = false;
  const clipped = messages.map((m) => {
    const chars = Array.from(m.text);
    if (chars.length > maxMessage) {
      truncated = true;
      return { ...m, text: chars.slice(0, maxMessage).join('').trimEnd() + '…' };
    }
    return m;
  });
  const picked = [];
  let used = 0;
  for (let index = clipped.length - 1; index >= 0; index -= 1) {
    const message = clipped[index];
    const cost = Array.from(message.text).length;
    if (picked.length >= maxMessages || (picked.length > 0 && used + cost > maxChars)) {
      truncated = true;
      break;
    }
    picked.push(message);
    used += cost;
  }
  picked.reverse();
  if (picked.length < clipped.length) truncated = true;
  return { messages: picked, totalMessages: messages.length, truncated };
}
