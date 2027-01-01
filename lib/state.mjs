import { ArchiveError } from './errors.mjs';

export const STATE_VERSION = 1;
export const CATEGORY_SOFT_LIMIT = 40;
export const DEFAULT_CLASSIFY_MODE = 'summary';
export const CLASSIFY_MODES = Object.freeze(['summary', 'title']);
export const SUMMARY_BUDGET_MIN = 500;
export const SUMMARY_BUDGET_MAX = 30000;
export const SUMMARY_BUDGET_DEFAULT = 5000;
export const STATE_LOCALES = Object.freeze(['zh', 'en']);
export const LANGUAGE_CHOICES = Object.freeze(['auto', 'zh', 'en']);
// AI 分类默认关闭：所有人工操作完整可用，是否让 AI 参与由用户主动开启。
export const DEFAULT_PREFERENCES = Object.freeze({
  autoClassify: false,
  model: '',
  classifyMode: DEFAULT_CLASSIFY_MODE,
  summaryBudget: SUMMARY_BUDGET_DEFAULT,
  locale: 'zh',
  language: 'auto',
});
export const CATEGORY_NAME_MIN = 2;
export const CATEGORY_NAME_MAX = 48;
export const CATEGORY_DESCRIPTION_MAX = 240;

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

export function validateCategoryName(raw) {
  const name = normalizeCategoryName(raw);
  const length = charLength(name);
  if (length < CATEGORY_NAME_MIN || length > CATEGORY_NAME_MAX) {
    throw new ArchiveError('INVALID_CATEGORY_NAME', 'errors.categoryNameLength', { min: CATEGORY_NAME_MIN, max: CATEGORY_NAME_MAX }, 400);
  }
  if (/[\u0000-\u001f\u007f/\\]/.test(name)) {
    throw new ArchiveError('INVALID_CATEGORY_NAME', 'errors.categoryNameChars', {}, 400);
  }
  return name;
}

export function validateCategoryDescription(raw) {
  const description = normalizeCategoryDescription(raw);
  if (!description) throw new ArchiveError('INVALID_CATEGORY_DESCRIPTION', 'errors.categoryDescriptionRequired', { max: CATEGORY_DESCRIPTION_MAX }, 400);
  if (charLength(description) > CATEGORY_DESCRIPTION_MAX) {
    throw new ArchiveError('INVALID_CATEGORY_DESCRIPTION', 'errors.categoryDescriptionTooLong', { max: CATEGORY_DESCRIPTION_MAX }, 400);
  }
  return description;
}

export function normalizeModelRef(raw) {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') throw new ArchiveError('INVALID_MODEL', 'errors.invalidModelFormat', {}, 400);
  const model = raw.trim();
  if (!model) return '';
  if (model.length > 200 || !/^[^/\s]+\/\S+$/.test(model)) {
    throw new ArchiveError('INVALID_MODEL', 'errors.invalidModelExample', {}, 400);
  }
  return model;
}

export function normalizeClassifyMode(raw) {
  if (raw === undefined) return DEFAULT_CLASSIFY_MODE;
  if (raw === 'summary' || raw === 'title') return raw;
  throw new ArchiveError('INVALID_CLASSIFY_MODE', 'errors.classifyMode', {}, 400);
}

export function normalizeSummaryBudget(raw) {
  if (raw === undefined) return SUMMARY_BUDGET_DEFAULT;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < SUMMARY_BUDGET_MIN || raw > SUMMARY_BUDGET_MAX) {
    throw new ArchiveError('INVALID_SUMMARY_BUDGET', 'errors.summaryBudgetRange', { min: SUMMARY_BUDGET_MIN, max: SUMMARY_BUDGET_MAX }, 400);
  }
  return raw;
}

export function normalizeStateLocale(raw) {
  if (raw === undefined) return 'zh';
  if (raw === 'zh' || raw === 'en') return raw;
  throw invalid('state.preferencesLocale');
}

/** 界面语言选择：auto 跟随 DSH，zh / en 手动固定。 */
export function normalizeLanguageChoice(raw) {
  if (raw === undefined) return 'auto';
  if (raw === 'auto' || raw === 'zh' || raw === 'en') return raw;
  throw new ArchiveError('INVALID_LANGUAGE', 'errors.invalidLanguage', {}, 400);
}

/** 状态文件里的 language 字段：缺失按旧状态兼容默认 auto。 */
export function normalizeStateLanguage(raw) {
  if (raw === undefined) return 'auto';
  if (raw === 'auto' || raw === 'zh' || raw === 'en') return raw;
  throw invalid('state.preferencesLanguage');
}

function invalid(reasonKey, reasonParams) {
  const reason = reasonParams ? { key: reasonKey, params: reasonParams } : { key: reasonKey };
  return new ArchiveError('INVALID_STATE', 'errors.invalidState', { reason }, 500);
}

function normalizeCategory(raw, index) {
  if (!isObject(raw)) throw invalid('state.categoryObject', { index });
  if (typeof raw.id !== 'string' || !raw.id) throw invalid('state.categoryId', { index });
  const name = validateCategoryName(raw.name);
  const description = validateCategoryDescription(raw.description);
  if (raw.createdBy !== 'ai' && raw.createdBy !== 'user') throw invalid('state.categoryCreatedBy', { index });
  if (!finiteNonNegative(raw.createdAt) || !finiteNonNegative(raw.updatedAt)) throw invalid('state.categoryTimestamps', { index });
  return { id: raw.id, name, description, createdBy: raw.createdBy, createdAt: raw.createdAt, updatedAt: raw.updatedAt };
}

function normalizeAssignment(raw, sessionId) {
  if (!isObject(raw)) throw invalid('state.assignmentObject', { id: sessionId });
  if (typeof raw.categoryId !== 'string' || !raw.categoryId) throw invalid('state.assignmentCategoryId', { id: sessionId });
  if (raw.origin !== 'ai' && raw.origin !== 'user') throw invalid('state.assignmentOrigin', { id: sessionId });
  if (typeof raw.fingerprint !== 'string' || !raw.fingerprint) throw invalid('state.assignmentFingerprint', { id: sessionId });
  if (!finiteNonNegative(raw.assignedAt)) throw invalid('state.assignmentAssignedAt', { id: sessionId });
  if (raw.confidence !== undefined && raw.confidence !== null && !(typeof raw.confidence === 'number' && raw.confidence >= 0 && raw.confidence <= 1)) {
    throw invalid('state.assignmentConfidence', { id: sessionId });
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
  if (!isObject(raw)) throw invalid('state.hintObject', { id: sessionId });
  if (raw.kind !== 'assign' && raw.kind !== 'new' && raw.kind !== 'inbox') throw invalid('state.hintKind', { id: sessionId });
  if (typeof raw.fingerprint !== 'string' || !raw.fingerprint) throw invalid('state.hintFingerprint', { id: sessionId });
  if (!finiteNonNegative(raw.createdAt)) throw invalid('state.hintCreatedAt', { id: sessionId });
  if (raw.confidence !== undefined && raw.confidence !== null && !(typeof raw.confidence === 'number' && raw.confidence >= 0 && raw.confidence <= 1)) {
    throw invalid('state.hintConfidence', { id: sessionId });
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
  if (!isObject(raw)) throw invalid('state.holdObject', { id: sessionId });
  if (raw.reason !== 'ignored' && raw.reason !== 'category-deleted') throw invalid('state.holdReason', { id: sessionId });
  if (typeof raw.fingerprint !== 'string') throw invalid('state.holdFingerprint', { id: sessionId });
  if (!finiteNonNegative(raw.at)) throw invalid('state.holdAt', { id: sessionId });
  return { fingerprint: raw.fingerprint, reason: raw.reason, at: raw.at };
}

function normalizeFailure(raw, sessionId) {
  if (!isObject(raw)) throw invalid('state.failureObject', { id: sessionId });
  if (typeof raw.fingerprint !== 'string') throw invalid('state.failureFingerprint', { id: sessionId });
  if (!Number.isInteger(raw.attempts) || raw.attempts < 0) throw invalid('state.failureAttempts', { id: sessionId });
  if (typeof raw.lastError !== 'string') throw invalid('state.failureLastError', { id: sessionId });
  if (!finiteNonNegative(raw.nextRetryAt)) throw invalid('state.failureNextRetryAt', { id: sessionId });
  return { fingerprint: raw.fingerprint, attempts: raw.attempts, lastError: raw.lastError.slice(0, 300), nextRetryAt: raw.nextRetryAt };
}

/** Validate and normalize a persisted state. Unknown fields are dropped, never written back. */
export function normalizeState(raw) {
  if (!isObject(raw)) throw invalid('state.notObject');
  if (raw.version !== STATE_VERSION) throw invalid('state.unsupportedVersion', { version: String(raw.version) });
  const out = emptyState();

  if (!Array.isArray(raw.categories)) throw invalid('state.categoriesNotArray');
  const categoryIds = new Set();
  const names = new Set();
  raw.categories.forEach((item, index) => {
    const category = normalizeCategory(item, index);
    if (categoryIds.has(category.id)) throw invalid('state.duplicateCategoryId', { id: category.id });
    const key = categoryNameKey(category.name);
    if (names.has(key)) throw invalid('state.duplicateCategoryName', { name: category.name });
    categoryIds.add(category.id);
    names.add(key);
    out.categories.push(category);
  });

  const maps = [['assignments', normalizeAssignment], ['hints', normalizeHint], ['holds', normalizeHold], ['failures', normalizeFailure]];
  for (const [key, normalize] of maps) {
    const map = raw[key] === undefined ? {} : raw[key];
    if (!isObject(map)) throw invalid('state.mapObject', { key });
    for (const [sessionId, value] of Object.entries(map)) {
      if (UNSAFE_MAP_KEYS.has(sessionId)) throw invalid('state.unsafeKey', { key });
      out[key][sessionId] = normalize(value, sessionId);
    }
  }

  if (raw.preferences !== undefined) {
    if (!isObject(raw.preferences)) throw invalid('state.preferencesObject');
    const { autoClassify, model, classifyMode, summaryBudget, locale, language } = raw.preferences;
    if (autoClassify !== undefined && typeof autoClassify !== 'boolean') throw invalid('state.autoClassify');
    try {
      out.preferences = {
        autoClassify: autoClassify === undefined ? DEFAULT_PREFERENCES.autoClassify : autoClassify,
        model: normalizeModelRef(model === undefined ? '' : model),
        classifyMode: normalizeClassifyMode(classifyMode),
        summaryBudget: normalizeSummaryBudget(summaryBudget),
        locale: normalizeStateLocale(locale),
        language: normalizeStateLanguage(language),
      };
    } catch (error) {
      if (error instanceof ArchiveError && error.key && error.key !== 'errors.invalidState') {
        throw invalid(error.key, error.params);
      }
      throw error;
    }
  }
  return out;
}
