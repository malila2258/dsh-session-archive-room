import { ArchiveError } from './errors.mjs';

export const STATE_VERSION = 1;
export const CATEGORY_SOFT_LIMIT = 40;
export const DEFAULT_CLASSIFY_MODE = 'summary';
export const CLASSIFY_MODES = Object.freeze(['summary', 'title']);
export const SUMMARY_BUDGET_MIN = 500;
export const SUMMARY_BUDGET_MAX = 30000;
export const SUMMARY_BUDGET_DEFAULT = 5000;
// AI 分类默认关闭：所有人工操作完整可用，是否让 AI 参与由用户主动开启。
export const DEFAULT_PREFERENCES = Object.freeze({
  autoClassify: false,
  model: '',
  classifyMode: DEFAULT_CLASSIFY_MODE,
  summaryBudget: SUMMARY_BUDGET_DEFAULT,
});
export const CATEGORY_NAME_MIN = 2;
export const CATEGORY_NAME_MAX = 24;
export const CATEGORY_DESCRIPTION_MAX = 120;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const UNSAFE_MAP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const finiteNonNegative = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const charLength = (text) => Array.from(text).length;

export function emptyState() {
  return {
    version: STATE_VERSION,
    categories: [],
    assignments: {},
    hints: {},
    holds: {},
    failures: {},
    preferences: { ...DEFAULT_PREFERENCES },
  };
}

export function normalizeCategoryName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.normalize('NFC').trim().replace(/\s+/g, ' ');
}

export function categoryNameKey(raw) {
  return normalizeCategoryName(raw).toLowerCase();
}

export function normalizeCategoryDescription(raw) {
  if (typeof raw !== 'string') return '';
  return raw.normalize('NFC').trim().replace(/\s+/g, ' ');
}

export function validateCategoryName(raw, label = '分区名称') {
  const name = normalizeCategoryName(raw);
  const length = charLength(name);
  if (length < CATEGORY_NAME_MIN || length > CATEGORY_NAME_MAX) {
    throw new ArchiveError('INVALID_CATEGORY_NAME', label + '需为 ' + CATEGORY_NAME_MIN + '–' + CATEGORY_NAME_MAX + ' 个字符', 400);
  }
  if (/[\u0000-\u001f\u007f/\\]/.test(name)) {
    throw new ArchiveError('INVALID_CATEGORY_NAME', label + '不能包含控制字符、斜杠或反斜杠', 400);
  }
  return name;
}

export function validateCategoryDescription(raw) {
  const description = normalizeCategoryDescription(raw);
  if (!description) throw new ArchiveError('INVALID_CATEGORY_DESCRIPTION', '请为分区写一句范围说明（1–' + CATEGORY_DESCRIPTION_MAX + ' 个字符）', 400);
  if (charLength(description) > CATEGORY_DESCRIPTION_MAX) {
    throw new ArchiveError('INVALID_CATEGORY_DESCRIPTION', '分区说明不能超过 ' + CATEGORY_DESCRIPTION_MAX + ' 个字符', 400);
  }
  return description;
}

export function normalizeModelRef(raw) {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') throw new ArchiveError('INVALID_MODEL', '分类模型格式应为 provider/model 或留空', 400);
  const model = raw.trim();
  if (!model) return '';
  if (model.length > 200 || !/^[^/\s]+\/\S+$/.test(model)) {
    throw new ArchiveError('INVALID_MODEL', '分类模型格式应为 provider/model（例如 dsh-opencode-go/deepseek-v4.1-flash）', 400);
  }
  return model;
}

export function normalizeClassifyMode(raw) {
  if (raw === undefined) return DEFAULT_CLASSIFY_MODE;
  if (raw === 'summary' || raw === 'title') return raw;
  throw new ArchiveError('INVALID_CLASSIFY_MODE', '分类依据只能是 summary（对话摘要）或 title（仅会话标题）', 400);
}

export function normalizeSummaryBudget(raw) {
  if (raw === undefined) return SUMMARY_BUDGET_DEFAULT;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < SUMMARY_BUDGET_MIN || raw > SUMMARY_BUDGET_MAX) {
    throw new ArchiveError('INVALID_SUMMARY_BUDGET', '摘要预算需为 ' + SUMMARY_BUDGET_MIN + '–' + SUMMARY_BUDGET_MAX + ' 之间的整数（字符数）', 400);
  }
  return raw;
}

function invalid(message) {
  return new ArchiveError('INVALID_STATE', '归档室状态文件无效：' + message, 500);
}

function normalizeCategory(raw, index) {
  if (!isObject(raw)) throw invalid('categories[' + index + ']');
  if (typeof raw.id !== 'string' || !raw.id) throw invalid('categories[' + index + '].id');
  const name = validateCategoryName(raw.name);
  const description = validateCategoryDescription(raw.description);
  if (raw.createdBy !== 'ai' && raw.createdBy !== 'user') throw invalid('categories[' + index + '].createdBy');
  if (!finiteNonNegative(raw.createdAt) || !finiteNonNegative(raw.updatedAt)) throw invalid('categories[' + index + '] 时间');
  return { id: raw.id, name, description, createdBy: raw.createdBy, createdAt: raw.createdAt, updatedAt: raw.updatedAt };
}

function normalizeAssignment(raw, sessionId) {
  if (!isObject(raw)) throw invalid('assignments.' + sessionId);
  if (typeof raw.categoryId !== 'string' || !raw.categoryId) throw invalid('assignments.' + sessionId + '.categoryId');
  if (raw.origin !== 'ai' && raw.origin !== 'user') throw invalid('assignments.' + sessionId + '.origin');
  if (typeof raw.fingerprint !== 'string' || !raw.fingerprint) throw invalid('assignments.' + sessionId + '.fingerprint');
  if (!finiteNonNegative(raw.assignedAt)) throw invalid('assignments.' + sessionId + '.assignedAt');
  if (raw.confidence !== undefined && raw.confidence !== null && !(typeof raw.confidence === 'number' && raw.confidence >= 0 && raw.confidence <= 1)) {
    throw invalid('assignments.' + sessionId + '.confidence');
  }
  const out = {
    categoryId: raw.categoryId,
    origin: raw.origin,
    fingerprint: raw.fingerprint,
    assignedAt: raw.assignedAt,
  };
  if (raw.confidence !== undefined && raw.confidence !== null) out.confidence = raw.confidence;
  if (typeof raw.reason === 'string') out.reason = raw.reason.slice(0, 200);
  if (typeof raw.model === 'string') out.model = raw.model.slice(0, 200);
  return out;
}

function normalizeHint(raw, sessionId) {
  if (!isObject(raw)) throw invalid('hints.' + sessionId);
  if (raw.kind !== 'assign' && raw.kind !== 'new' && raw.kind !== 'inbox') throw invalid('hints.' + sessionId + '.kind');
  if (typeof raw.fingerprint !== 'string' || !raw.fingerprint) throw invalid('hints.' + sessionId + '.fingerprint');
  if (!finiteNonNegative(raw.createdAt)) throw invalid('hints.' + sessionId + '.createdAt');
  if (raw.confidence !== undefined && raw.confidence !== null && !(typeof raw.confidence === 'number' && raw.confidence >= 0 && raw.confidence <= 1)) {
    throw invalid('hints.' + sessionId + '.confidence');
  }
  const out = { kind: raw.kind, fingerprint: raw.fingerprint, createdAt: raw.createdAt };
  if (raw.confidence !== undefined && raw.confidence !== null) out.confidence = raw.confidence;
  if (typeof raw.reason === 'string') out.reason = raw.reason.slice(0, 200);
  if (typeof raw.model === 'string') out.model = raw.model.slice(0, 200);
  if (typeof raw.categoryId === 'string') out.categoryId = raw.categoryId;
  if (isObject(raw.newCategory)) {
    out.newCategory = {
      name: typeof raw.newCategory.name === 'string' ? raw.newCategory.name.slice(0, 80) : '',
      description: typeof raw.newCategory.description === 'string' ? raw.newCategory.description.slice(0, 240) : '',
    };
  }
  return out;
}

function normalizeHold(raw, sessionId) {
  if (!isObject(raw)) throw invalid('holds.' + sessionId);
  if (raw.reason !== 'ignored' && raw.reason !== 'category-deleted') throw invalid('holds.' + sessionId + '.reason');
  if (typeof raw.fingerprint !== 'string') throw invalid('holds.' + sessionId + '.fingerprint');
  if (!finiteNonNegative(raw.at)) throw invalid('holds.' + sessionId + '.at');
  return { fingerprint: raw.fingerprint, reason: raw.reason, at: raw.at };
}

function normalizeFailure(raw, sessionId) {
  if (!isObject(raw)) throw invalid('failures.' + sessionId);
  if (typeof raw.fingerprint !== 'string') throw invalid('failures.' + sessionId + '.fingerprint');
  if (!Number.isInteger(raw.attempts) || raw.attempts < 0) throw invalid('failures.' + sessionId + '.attempts');
  if (typeof raw.lastError !== 'string') throw invalid('failures.' + sessionId + '.lastError');
  if (!finiteNonNegative(raw.nextRetryAt)) throw invalid('failures.' + sessionId + '.nextRetryAt');
  return { fingerprint: raw.fingerprint, attempts: raw.attempts, lastError: raw.lastError.slice(0, 300), nextRetryAt: raw.nextRetryAt };
}

/** Validate and normalize a persisted state. Unknown fields are dropped, never written back. */
export function normalizeState(raw) {
  if (!isObject(raw)) throw invalid('顶层必须是对象');
  if (raw.version !== STATE_VERSION) throw invalid('不支持的版本 ' + String(raw.version));
  const out = emptyState();

  if (!Array.isArray(raw.categories)) throw invalid('categories 必须是数组');
  const categoryIds = new Set();
  const names = new Set();
  raw.categories.forEach((item, index) => {
    const category = normalizeCategory(item, index);
    if (categoryIds.has(category.id)) throw invalid('重复的分区 id ' + category.id);
    const key = categoryNameKey(category.name);
    if (names.has(key)) throw invalid('重复的分区名称 ' + category.name);
    categoryIds.add(category.id);
    names.add(key);
    out.categories.push(category);
  });

  const maps = [['assignments', normalizeAssignment], ['hints', normalizeHint], ['holds', normalizeHold], ['failures', normalizeFailure]];
  for (const [key, normalize] of maps) {
    const map = raw[key] === undefined ? {} : raw[key];
    if (!isObject(map)) throw invalid(key + ' 必须是对象');
    for (const [sessionId, value] of Object.entries(map)) {
      if (UNSAFE_MAP_KEYS.has(sessionId)) throw invalid(key + ' 含有非法键');
      out[key][sessionId] = normalize(value, sessionId);
    }
  }

  if (raw.preferences !== undefined) {
    if (!isObject(raw.preferences)) throw invalid('preferences 必须是对象');
    const { autoClassify, model, classifyMode, summaryBudget } = raw.preferences;
    if (autoClassify !== undefined && typeof autoClassify !== 'boolean') throw invalid('preferences.autoClassify');
    try {
      out.preferences = {
        autoClassify: autoClassify === undefined ? DEFAULT_PREFERENCES.autoClassify : autoClassify,
        model: normalizeModelRef(model === undefined ? '' : model),
        classifyMode: normalizeClassifyMode(classifyMode),
        summaryBudget: normalizeSummaryBudget(summaryBudget),
      };
    } catch (error) {
      throw invalid(error.message);
    }
  }
  return out;
}
