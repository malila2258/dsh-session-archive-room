import { randomUUID } from 'node:crypto';
import { ArchiveError } from './errors.mjs';
import { buildDigest, buildPreview, normalizeTitle } from './digest.mjs';
import { formatIssue, localizeError, normalizeLocale, translate } from './i18n.mjs';
import {
  ClassifierError, buildClassifierUserPrompt, classifierSystemPrompt, decideFromModelOutput,
  parseClassifierOutput, validateModelOutput,
} from './classifier.mjs';
import { callArchiveModel, listAvailableModels } from './llm.mjs';
import {
  CATEGORY_SOFT_LIMIT, categoryNameKey, normalizeCategoryDescription, normalizeClassifyMode, normalizeLanguageChoice,
  normalizeModelRef, normalizeSummaryBudget, validateCategoryDescription, validateCategoryName,
} from './state.mjs';

export const MAX_AUTO_ATTEMPTS = 3;
export const RETRY_DELAYS_MS = [30_000, 300_000, 1_800_000];
const INBOX_STATUSES = new Set(['unclassified', 'queued', 'classifying', 'inbox', 'held', 'failed', 'stale']);

/** 手动选择的界面语言优先；auto 时用传入的宿主语言，缺省回落到已持久化的有效语言。 */
function effectivePreferenceLocale(preferences, hostLocale) {
  if (preferences && (preferences.language === 'zh' || preferences.language === 'en')) return preferences.language;
  return normalizeLocale(hostLocale !== undefined ? hostLocale : (preferences && preferences.locale));
}

/**
 * 归档室宿主服务：
 * - 归档成员资格只认 workspaceRegistry.archivedSessionIds，取消归档走 registry.unarchiveSession；
 * - 分类结果、分区、建议、抑制与失败记录落自己的 ArchiveStore；
 * - 单 worker 顺序分类，保证新建分区不会并发重名；
 * - 模型调用是独立的、不进入聊天上下文的旁路调用。
 */
export class ArchiveService {
  constructor({
    ctx, store, now = () => Date.now(), llmCall = callArchiveModel, listModels = listAvailableModels,
    logger = () => {}, autoDebounceMs = 350, reconcileIntervalMs = 30_000,
  }) {
    if (!ctx || !store) throw new Error('ArchiveService requires ctx and store');
    this.ctx = ctx;
    this.store = store;
    this.now = now;
    this.llmCall = llmCall;
    this.listModels = listModels;
    this._log = logger;
    this.autoDebounceMs = autoDebounceMs;
    this.reconcileIntervalMs = reconcileIntervalMs;
    this._meta = new Map();
    this._metaPending = new Map();
    this._queue = new Map(); // sessionId -> { manual: boolean }
    this._active = null;
    this._abort = null;
    this._worker = null;
    this._started = false;
    this._disposed = false;
    this._reconcileTimer = null;
    this._maintenanceTimer = null;
    this._locale = null;
  }

  /** 记住宿主界面语言（由带 x-dsh-locale 头的请求上报）：仅变化时落盘，供后台自动分类与旧客户端兼容使用；手动固定时不被宿主覆盖。 */
  noteLocale(locale) {
    const host = normalizeLocale(locale);
    this._locale = host;
    let preferences;
    try { preferences = this.store.read().preferences; } catch { return; }
    const next = effectivePreferenceLocale(preferences, host);
    if (preferences.locale === next) return;
    Promise.resolve().then(() => this.store.update((state) => {
      state.preferences.locale = effectivePreferenceLocale(state.preferences, host);
    })).catch((error) => this._logError('保存界面语言偏好失败', error));
  }

  /** 解析本次请求的有效语言：手动固定优先，否则跟随宿主上报的语言。 */
  effectiveLocale(hostLocale) {
    try {
      return effectivePreferenceLocale(this.store.read().preferences, hostLocale);
    } catch {
      return normalizeLocale(hostLocale);
    }
  }

  _healthView(locale) {
    const health = { ...this.store.health };
    health.issue = formatIssue(locale, health.issue);
    return health;
  }

  _logError(label, error) {
    try { this._log(label, error && error.message ? error.message : String(error)); } catch { /* ignore */ }
  }

  _registry() {
    const registry = this.ctx.get ? this.ctx.get('workspaceRegistry') : this.ctx.workspaceRegistry;
    if (!registry) throw new ArchiveError('SERVICE_UNAVAILABLE', 'service.registryUnavailable', {}, 503);
    return registry;
  }

  _sessionQuery() {
    const query = this.ctx.get ? this.ctx.get('sessionQuery') : this.ctx.sessionQuery;
    if (!query || typeof query.readSession !== 'function') {
      throw new ArchiveError('SERVICE_UNAVAILABLE', 'service.sessionQueryUnavailable', {}, 503);
    }
    return query;
  }

  _archivedIds() {
    const ids = this._registry().archivedSessionIds;
    if (!Array.isArray(ids)) throw new ArchiveError('SERVICE_UNAVAILABLE', 'service.archivedSetUnavailable', {}, 503);
    return [...new Set(ids.filter((id) => typeof id === 'string' && id))];
  }

  _workspaceFor(sessionId) {
    try {
      const list = typeof this._registry().list === 'function' ? this._registry().list() : [];
      const workspace = (list || []).find((item) => item && Array.isArray(item.sessionIds) && item.sessionIds.includes(sessionId));
      if (workspace) return { id: workspace.id || null, title: workspace.title || '', found: true };
    } catch { /* 工作区归属只是展示信息 */ }
    return { id: null, title: '', found: false };
  }

  _invalidateMeta(sessionId) {
    if (typeof sessionId !== 'string') return;
    this._meta.delete(sessionId);
    this._metaPending.delete(sessionId);
  }

  async _ensureMeta(sessionId, { fresh = false } = {}) {
    if (fresh) this._invalidateMeta(sessionId);
    else if (this._meta.has(sessionId)) return this._meta.get(sessionId);
    if (this._metaPending.has(sessionId)) return this._metaPending.get(sessionId);

    const work = (async () => {
      const query = this._sessionQuery();
      const snapshot = await query.readSession(sessionId);
      const header = snapshot && snapshot.session ? snapshot.session : {};
      const events = snapshot && Array.isArray(snapshot.events) ? snapshot.events : [];
      if (header.origin === 'subagent') {
        return { id: sessionId, skip: 'subagent', title: '', fallbackTitle: '', digestText: '', fingerprint: '', turns: 0, truncated: false, workspaceId: null, workspaceTitle: '', workspaceFound: false, cwd: '', createdAt: header.createdAt ?? null, lastActivityAt: header.createdAt ?? 0 };
      }
      let title = '';
      let titleUpdatedAt = null;
      try {
        if (typeof query.readTitleSnapshot === 'function') {
          const observation = await query.readTitleSnapshot(sessionId);
          const snapshotTitle = observation && observation.title;
          title = typeof snapshotTitle === 'string' ? snapshotTitle : (snapshotTitle && typeof snapshotTitle.title === 'string' ? snapshotTitle.title : '');
          if (snapshotTitle && typeof snapshotTitle.updatedAt === 'number') titleUpdatedAt = snapshotTitle.updatedAt;
        } else if (typeof query.readTitle === 'function') {
          const snapshotTitle = await query.readTitle(sessionId);
          title = typeof snapshotTitle === 'string' ? snapshotTitle : (snapshotTitle && typeof snapshotTitle.title === 'string' ? snapshotTitle.title : '');
          if (snapshotTitle && typeof snapshotTitle.updatedAt === 'number') titleUpdatedAt = snapshotTitle.updatedAt;
        }
      } catch { title = ''; }

      const digest = buildDigest(events, { title });
      if (digest.turns === 0) {
        return { id: sessionId, skip: 'blank', title: normalizeTitle(title) || '', fallbackTitle: digest.fallbackTitle, digestText: '', digestBudget: digest.budget, fingerprint: digest.fingerprint, turns: 0, truncated: false, workspaceId: null, workspaceTitle: '', workspaceFound: false, cwd: typeof header.cwd === 'string' ? header.cwd : '', createdAt: header.createdAt ?? null, lastActivityAt: header.createdAt ?? 0 };
      }
      let lastEventTime = 0;
      for (const event of events) {
        if (event && typeof event.time === 'number' && event.time > lastEventTime) lastEventTime = event.time;
      }
      const workspace = this._workspaceFor(sessionId);
      const createdAt = typeof header.createdAt === 'number' ? header.createdAt : null;
      const lastActivityAt = lastEventTime || titleUpdatedAt || createdAt || 0;
      return {
        id: sessionId,
        skip: null,
        title: normalizeTitle(title) || digest.fallbackTitle || '',
        fallbackTitle: digest.fallbackTitle,
        digestText: digest.digestText,
        digestBudget: digest.budget,
        fingerprint: digest.fingerprint,
        turns: digest.turns,
        truncated: digest.truncated,
        workspaceId: workspace.id,
        workspaceTitle: workspace.title,
        workspaceFound: workspace.found,
        cwd: typeof header.cwd === 'string' ? header.cwd : '',
        createdAt,
        lastActivityAt,
      };
    })().then((meta) => {
      this._meta.set(sessionId, meta);
      return meta;
    }).finally(() => {
      if (this._metaPending.get(sessionId) === work) this._metaPending.delete(sessionId);
    });
    this._metaPending.set(sessionId, work);
    return work;
  }

  async _validArchivedMetas(archivedIds) {
    const ids = archivedIds || this._archivedIds();
    const results = await Promise.all(ids.map(async (id) => {
      try { return { id, meta: await this._ensureMeta(id) }; } catch (error) { return { id, error }; }
    }));
    const metas = [];
    let missing = 0;
    let skippedSubagent = 0;
    let skippedBlank = 0;
    for (const result of results) {
      if (result.error) { missing += 1; continue; }
      const meta = result.meta;
      if (meta.skip === 'subagent') { skippedSubagent += 1; continue; }
      if (meta.skip === 'blank') { skippedBlank += 1; continue; }
      metas.push(meta);
    }
    return { metas, missing, skippedSubagent, skippedBlank };
  }

  _autoEligible(meta, state, now) {
    const id = meta.id;
    const fingerprint = meta.fingerprint;
    const assignment = state.assignments[id];
    if (assignment && assignment.origin === 'user') return false;
    const hold = state.holds[id];
    if (hold && hold.fingerprint === fingerprint) return false;
    if (assignment && assignment.fingerprint === fingerprint) return false;
    const hint = state.hints[id];
    if (hint && hint.fingerprint === fingerprint) return false;
    const failure = state.failures[id];
    if (failure && failure.fingerprint === fingerprint) {
      if (failure.attempts >= MAX_AUTO_ATTEMPTS) return false;
      if (failure.nextRetryAt > now) return false;
    }
    return true;
  }

  _categoriesForPrompt(state, archivedSet) {
    return state.categories.map((category) => {
      let archivedCount = 0;
      for (const [sessionId, assignment] of Object.entries(state.assignments)) {
        if (assignment.categoryId === category.id && archivedSet.has(sessionId)) archivedCount += 1;
      }
      return { ...category, archivedCount };
    });
  }

  _kick() {
    if (this._disposed || this._worker || this._queue.size === 0) return;
    const run = this._runWorker().catch((error) => this._logError('分类工作循环异常', error)).finally(() => {
      if (this._worker === run) this._worker = null;
      if (!this._disposed && this._queue.size > 0) this._kick();
    });
    this._worker = run;
  }

  async _runWorker() {
    while (!this._disposed && this._queue.size > 0) {
      const first = this._queue.entries().next().value;
      const [sessionId, entry] = first;
      this._queue.delete(sessionId);
      try {
        await this._processOne(sessionId, Boolean(entry && entry.manual), entry && entry.locale ? entry.locale : null);
      } catch (error) {
        this._logError('处理会话 ' + sessionId + ' 失败', error);
      }
    }
  }

  async _processOne(sessionId, manual, localeOverride = null) {
    this._active = sessionId;
    try {
      if (this._disposed) return;
      if (!this._archivedIds().includes(sessionId)) return;
      let meta;
      try { meta = await this._ensureMeta(sessionId); } catch { return; }
      if (!meta || meta.skip || meta.turns === 0) return;

      const state = this.store.read();
      const locale = normalizeLocale(localeOverride || effectivePreferenceLocale(state.preferences));
      const latestAssignment = state.assignments[sessionId];
      const hold = state.holds[sessionId];
      if (latestAssignment && latestAssignment.origin === 'user') return;
      if (hold && hold.fingerprint === meta.fingerprint) return;
      if (!manual) {
        if (!state.preferences.autoClassify) return;
        if (!this._autoEligible(meta, state, this.now())) return;
      }

      const mode = state.preferences.classifyMode === 'title' ? 'title' : 'summary';
      const budget = state.preferences.summaryBudget;
      let promptDigestText = meta.digestText;
      let promptTruncated = meta.truncated;
      if (mode === 'summary' && (budget !== meta.digestBudget || locale !== 'zh')) {
        // 摘要预算被调整过，或本次用英文提示词：按当前预算/语言重建有界摘要；内容指纹只由完整对话正文决定，不受影响。
        try {
          const snapshot = await this._sessionQuery().readSession(sessionId);
          const rebuilt = buildDigest(snapshot && Array.isArray(snapshot.events) ? snapshot.events : [], { title: meta.title, budget, locale });
          promptDigestText = rebuilt.digestText;
          promptTruncated = rebuilt.truncated;
        } catch { /* 读不到会话时退回缓存摘要 */ }
      }
      const archivedSet = new Set(this._archivedIds());
      const categories = this._categoriesForPrompt(state, archivedSet);
      const userPrompt = buildClassifierUserPrompt({ meta, categories, mode, digestText: promptDigestText, truncated: promptTruncated, locale });
      const controller = new AbortController();
      this._abort = controller;
      let result;
      try {
        result = await this.llmCall({
          ctx: this.ctx,
          preference: state.preferences.model,
          system: classifierSystemPrompt(locale),
          user: userPrompt,
          signal: controller.signal,
        });
      } catch (error) {
        this._abort = null;
        if (this._disposed) return;
        // 主动取消（人工移动、重新排队、恢复会话等）不是分类失败，不消耗自动重试次数。
        if (error && error.code === 'MODEL_ABORTED') return;
        await this._recordFailure(sessionId, meta, error, manual, locale);
        return;
      }
      this._abort = null;
      if (this._disposed) return;
      if (!this._archivedIds().includes(sessionId)) return;
      // 分类调用期间关闭了自动整理：自动任务的结果作废，不落账也不扣重试次数。
      if (!manual && !this.store.read().preferences.autoClassify) return;

      let rawOutput;
      try {
        rawOutput = validateModelOutput(parseClassifierOutput(result && result.text));
      } catch (error) {
        await this._recordFailure(sessionId, meta, error, manual, locale);
        return;
      }
      const model = result && result.provider && result.model ? result.provider + '/' + result.model : '';
      try {
        await this._commitDecision(sessionId, meta, rawOutput, model, manual);
      } catch (error) {
        if (error instanceof ClassifierError) await this._recordFailure(sessionId, meta, error, manual, locale);
        else this._logError('写入分类结果失败', error);
      }
    } finally {
      if (this._active === sessionId) {
        this._active = null;
        this._abort = null;
      }
    }
  }

  async _commitDecision(sessionId, meta, rawOutput, model, manual = false) {
    const now = this.now();
    await this.store.update((state) => {
      if (!this._archivedIds().includes(sessionId)) return;
      if (!manual && !state.preferences.autoClassify) return;
      const existing = state.assignments[sessionId];
      if (existing && existing.origin === 'user') return;
      const hold = state.holds[sessionId];
      if (hold && hold.fingerprint === meta.fingerprint) return;

      // 先按当前分区表重新套用策略（分类调用期间分区可能被改名、合并、删除或新建）。
      const decision = decideFromModelOutput(rawOutput, { categories: state.categories });

      const base = {
        fingerprint: meta.fingerprint,
        confidence: decision.confidence,
        reason: decision.reason || '',
        model: model || '',
      };
      delete state.failures[sessionId];
      delete state.hints[sessionId];
      delete state.holds[sessionId];

      const assign = (categoryId, origin) => {
        const next = { categoryId, origin, fingerprint: meta.fingerprint, assignedAt: now };
        if (typeof base.confidence === 'number') next.confidence = base.confidence;
        if (base.reason) next.reason = base.reason;
        if (model) next.model = model;
        state.assignments[sessionId] = next;
        delete state.hints[sessionId];
        delete state.failures[sessionId];
        delete state.holds[sessionId];
      };

      if (decision.kind === 'assign') {
        assign(decision.categoryId, 'ai');
      } else if (decision.kind === 'new') {
        const category = {
          id: 'cat_' + randomUUID(),
          name: decision.newCategory.name,
          description: decision.newCategory.description,
          createdBy: 'ai',
          createdAt: now,
          updatedAt: now,
        };
        state.categories.push(category);
        assign(category.id, 'ai');
      } else if (decision.kind === 'hint') {
        const hint = { ...decision.hint, fingerprint: meta.fingerprint, createdAt: now };
        if (model) hint.model = model;
        state.hints[sessionId] = hint;
        if (existing && existing.origin === 'ai') delete state.assignments[sessionId];
      } else {
        state.hints[sessionId] = { kind: 'inbox', confidence: decision.confidence, reason: decision.reason || '', model: model || '', fingerprint: meta.fingerprint, createdAt: now };
        if (existing && existing.origin === 'ai') delete state.assignments[sessionId];
      }
    });
  }

  async _recordFailure(sessionId, meta, error, manual = false, locale = 'zh') {
    if (this._disposed) return;
    let archived = false;
    try { archived = this._archivedIds().includes(sessionId); } catch { archived = false; }
    if (!archived) return;
    const now = this.now();
    const rawMessage = error instanceof ArchiveError ? localizeError(locale, error) : (error && error.message ? String(error.message) : translate(locale, 'errors.classificationFailed'));
    const message = rawMessage.slice(0, 300);
    try {
      await this.store.update((state) => {
        if (!this._archivedIds().includes(sessionId)) return;
        if (!manual && !state.preferences.autoClassify) return;
        const existing = state.assignments[sessionId];
        if (existing && existing.origin === 'user') return;
        const hold = state.holds[sessionId];
        if (hold && hold.fingerprint === meta.fingerprint) return;
        const previous = state.failures[sessionId];
        const attempts = (previous && previous.fingerprint === meta.fingerprint ? previous.attempts : 0) + 1;
        const delay = RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)];
        state.failures[sessionId] = {
          fingerprint: meta.fingerprint,
          attempts,
          lastError: message,
          nextRetryAt: attempts < MAX_AUTO_ATTEMPTS ? now + delay : 0,
        };
        delete state.hints[sessionId];
        if (hold && hold.fingerprint !== meta.fingerprint) delete state.holds[sessionId];
        if (existing && existing.origin === 'ai' && existing.fingerprint !== meta.fingerprint) delete state.assignments[sessionId];
      });
    } catch (writeError) {
      this._logError('记录分类失败状态时出错', writeError);
    }
  }

  /** 核对当前归档集：有效归档且需要（或到期该）自动分类的会话入队。 */
  async reconcile({ auto = true } = {}) {
    if (this._disposed) return;
    const state = this.store.read();
    let metas = [];
    try { ({ metas } = await this._validArchivedMetas()); } catch (error) { this._logError('核对归档集合失败', error); return; }
    if (auto && state.preferences.autoClassify) {
      const now = this.now();
      for (const meta of metas) {
        const queued = this._queue.get(meta.id);
        if (queued && queued.manual) continue;
        if (this._active === meta.id) continue;
        if (!this._autoEligible(meta, state, now)) continue;
        this._queue.set(meta.id, { manual: false, locale: effectivePreferenceLocale(state.preferences) });
      }
    }
    this._kick();
  }

  _scheduleReconcile(delay = this.autoDebounceMs) {
    if (this._disposed) return;
    if (this._reconcileTimer) clearTimeout(this._reconcileTimer);
    this._reconcileTimer = setTimeout(() => {
      this._reconcileTimer = null;
      if (this._disposed) return;
      this.reconcile().catch((error) => this._logError('定时核对归档失败', error));
    }, delay);
    if (this._reconcileTimer && typeof this._reconcileTimer.unref === 'function') this._reconcileTimer.unref();
  }

  start() {
    if (this._started || this._disposed) return;
    this._started = true;
    this._scheduleReconcile(600);
    this._maintenanceTimer = setInterval(() => {
      if (this._disposed) return;
      this.reconcile().catch((error) => this._logError('周期核对归档失败', error));
    }, this.reconcileIntervalMs);
    if (this._maintenanceTimer && typeof this._maintenanceTimer.unref === 'function') this._maintenanceTimer.unref();
  }

  notifyArchived(sessionId) {
    if (this._disposed) return;
    this._invalidateMeta(sessionId);
    this._scheduleReconcile();
  }

  notifySessionsChanged() {
    if (this._disposed) return;
    this._scheduleReconcile(100);
  }

  dispose() {
    this._disposed = true;
    if (this._reconcileTimer) { clearTimeout(this._reconcileTimer); this._reconcileTimer = null; }
    if (this._maintenanceTimer) { clearInterval(this._maintenanceTimer); this._maintenanceTimer = null; }
    this._queue.clear();
    try { this._abort?.abort(); } catch { /* ignore */ }
    this._abort = null;
  }

  /** 测试用：等待当前工作循环结束（不等待退避定时器，因为退避靠后续 reconcile 拾取）。 */
  async whenSettled() {
    for (let guard = 0; guard < 10000; guard += 1) {
      const current = this._worker;
      if (!current) return;
      await current;
      if (this._worker === current) return;
    }
  }

  async _requireValidArchivedMeta(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId.trim()) throw new ArchiveError('INVALID_SESSION', 'errors.invalidSessionId', {}, 400);
    if (!this._archivedIds().includes(sessionId)) throw new ArchiveError('NOT_ARCHIVED', 'errors.notArchived', {}, 409);
    let meta;
    try { meta = await this._ensureMeta(sessionId); } catch (error) {
      throw new ArchiveError('SESSION_UNAVAILABLE', 'errors.sessionUnavailable', { detail: error && error.message ? error.message : String(error) }, 404);
    }
    if (!meta || meta.skip) throw new ArchiveError('NOT_ARCHIVED', 'errors.notArchivedNoContent', {}, 409);
    return meta;
  }

  async getState(locale = 'zh') {
    const lang = normalizeLocale(locale);
    const state = this.store.read();
    let archivedIds = [];
    try { archivedIds = this._archivedIds(); } catch (error) {
      if (error instanceof ArchiveError && error.code === 'SERVICE_UNAVAILABLE') {
        return {
          categories: [], sessions: [], preferences: state.preferences, counts: { archived: 0, categories: state.categories.length, classified: 0, hints: 0, inbox: 0 },
          queue: { pending: this._queue.size, active: this._active ? 1 : 0, activeId: this._active || null },
          diagnostics: { missing: 0, skippedSubagent: 0, skippedBlank: 0, storeHealth: this._healthView(lang), serviceIssue: localizeError(lang, error) }, serverNow: this.now(),
        };
      }
      throw error;
    }
    const result = await this._validArchivedMetas(archivedIds);
    const categoryIds = new Set(state.categories.map((category) => category.id));
    const items = result.metas.map((meta) => {
      const id = meta.id;
      const assignment = state.assignments[id];
      const hint = state.hints[id] && state.hints[id].fingerprint === meta.fingerprint ? state.hints[id] : undefined;
      const hold = state.holds[id] && state.holds[id].fingerprint === meta.fingerprint ? state.holds[id] : undefined;
      const failure = state.failures[id] && state.failures[id].fingerprint === meta.fingerprint ? state.failures[id] : undefined;
      const validAssignment = assignment && categoryIds.has(assignment.categoryId) ? assignment : undefined;
      const active = this._active === id;
      const queued = this._queue.has(id);
      let status = 'unclassified';
      if (validAssignment && (validAssignment.origin === 'user' || validAssignment.fingerprint === meta.fingerprint)) status = 'classified';
      else if (active) status = 'classifying';
      else if (queued) status = 'queued';
      else if (hint && (hint.kind === 'assign' || hint.kind === 'new')) status = 'hint';
      else if (hint && hint.kind === 'inbox') status = 'inbox';
      else if (hold) status = 'held';
      else if (failure) status = 'failed';
      else if (validAssignment) status = 'stale';

      const item = {
        id,
        title: meta.title || translate(lang, 'common.untitledSession'),
        workspace: meta.workspaceFound
          ? (meta.workspaceTitle || translate(lang, 'common.untitledWorkspace'))
          : translate(lang, 'common.ungrouped'),
        workspaceId: meta.workspaceId || null,
        createdAt: meta.createdAt ?? null, lastActivityAt: meta.lastActivityAt || meta.createdAt || 0,
        turns: meta.turns, status,
      };
      if (status === 'classified') {
        item.categoryId = validAssignment.categoryId;
        item.origin = validAssignment.origin;
        item.confidence = typeof validAssignment.confidence === 'number' ? validAssignment.confidence : null;
        item.reason = validAssignment.reason || '';
        item.model = validAssignment.model || '';
      } else if (status === 'hint' || status === 'inbox') {
        item.confidence = typeof hint.confidence === 'number' ? hint.confidence : null;
        item.reason = hint.reason || '';
        item.model = hint.model || '';
        item.hint = {
          kind: hint.kind, categoryId: hint.categoryId || null, newCategory: hint.newCategory || null,
          confidence: typeof hint.confidence === 'number' ? hint.confidence : null, reason: hint.reason || '', model: hint.model || '',
        };
      } else if (status === 'stale') {
        item.categoryId = validAssignment.categoryId;
        item.origin = validAssignment.origin;
      }
      if (hold) item.hold = { reason: hold.reason, at: hold.at };
      if (failure) item.failure = { attempts: failure.attempts, lastError: failure.lastError, nextRetryAt: failure.nextRetryAt };
      return item;
    });
    items.sort((a, b) => (b.lastActivityAt || 0) - (a.lastActivityAt || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    const countsByCategory = {};
    for (const item of items) if (item.status === 'classified') countsByCategory[item.categoryId] = (countsByCategory[item.categoryId] || 0) + 1;
    const categories = state.categories.map((category) => ({ ...category, count: countsByCategory[category.id] || 0 }));
    const classified = items.filter((item) => item.status === 'classified').length;
    const hints = items.filter((item) => item.status === 'hint').length;
    const inbox = items.filter((item) => INBOX_STATUSES.has(item.status)).length;
    return {
      categories,
      sessions: items,
      preferences: { ...state.preferences },
      counts: { archived: items.length, categories: categories.length, classified, hints, inbox },
      queue: { pending: this._queue.size, active: this._active ? 1 : 0, activeId: this._active || null },
      diagnostics: {
        missing: result.missing,
        skippedSubagent: result.skippedSubagent,
        skippedBlank: result.skippedBlank,
        storeHealth: this._healthView(lang),
      },
      serverNow: this.now(),
    };
  }

  async getModels(locale = 'zh') {
    try { return await this.listModels(this.ctx, normalizeLocale(locale)); } catch (error) { this._logError('枚举模型失败', error); return []; }
  }

  async preview(sessionId, locale = 'zh') {
    const lang = normalizeLocale(locale);
    const untitled = translate(lang, 'common.untitledSession');
    if (typeof sessionId !== 'string' || !sessionId.trim()) throw new ArchiveError('INVALID_SESSION', 'errors.invalidSessionId', {}, 400);
    if (!this._archivedIds().includes(sessionId)) throw new ArchiveError('NOT_ARCHIVED', 'errors.notArchived', {}, 409);
    let meta;
    try { meta = await this._ensureMeta(sessionId); } catch (error) {
      throw new ArchiveError('SESSION_UNAVAILABLE', 'errors.sessionUnavailable', { detail: error && error.message ? error.message : String(error) }, 404);
    }
    if (!meta || meta.skip === 'subagent') throw new ArchiveError('NOT_ARCHIVED', 'errors.notArchivedNoPreview', {}, 409);
    if (meta.skip === 'blank') return { sessionId, title: meta.title || untitled, messages: [], totalMessages: 0, truncated: false };
    let snapshot;
    try { snapshot = await this._sessionQuery().readSession(sessionId); } catch (error) {
      throw new ArchiveError('SESSION_UNAVAILABLE', 'errors.sessionUnavailable', { detail: error && error.message ? error.message : String(error) }, 404);
    }
    const preview = buildPreview(snapshot && Array.isArray(snapshot.events) ? snapshot.events : []);
    return { sessionId, title: meta.title || untitled, ...preview };
  }

  async assignManual(sessionId, categoryId) {
    if (typeof categoryId !== 'string' || !categoryId.trim()) throw new ArchiveError('INVALID_CATEGORY', 'errors.chooseCategory', {}, 400);
    const meta = await this._requireValidArchivedMeta(sessionId);
    const now = this.now();
    await this.store.update((state) => {
      const category = state.categories.find((item) => item.id === categoryId);
      if (!category) throw new ArchiveError('CATEGORY_NOT_FOUND', 'errors.categoryNotFound', {}, 404);
      state.assignments[sessionId] = {
        categoryId: category.id, origin: 'user', reason: 'manual', fingerprint: meta.fingerprint, assignedAt: now,
      };
      delete state.hints[sessionId];
      delete state.holds[sessionId];
      delete state.failures[sessionId];
    });
    this._queue.delete(sessionId);
    if (this._active === sessionId) { try { this._abort?.abort(); } catch { /* ignore */ } }
  }

  async acceptHint(sessionId, { categoryId, name, description } = {}) {
    const meta = await this._requireValidArchivedMeta(sessionId);
    const now = this.now();
    let result = null;
    await this.store.update((state) => {
      const hint = state.hints[sessionId];
      if (!hint || hint.fingerprint !== meta.fingerprint) throw new ArchiveError('HINT_NOT_FOUND', 'errors.hintNotFound', {}, 409);
      if (hint.kind !== 'assign' && hint.kind !== 'new') throw new ArchiveError('HINT_NOT_ACTIONABLE', 'errors.hintNotActionable', {}, 409);
      let target = null;
      let created = false;
      const explicitCategoryId = typeof categoryId === 'string' ? categoryId.trim() : '';
      if (explicitCategoryId) {
        // 用户明确选了目标分区时，分区不存在就报错，不悄悄改归到别的分区。
        target = state.categories.find((item) => item.id === explicitCategoryId) || null;
        if (!target) throw new ArchiveError('CATEGORY_NOT_FOUND', 'errors.selectedCategoryMissing', {}, 409);
      } else if (hint.kind === 'assign') {
        target = state.categories.find((item) => item.id === hint.categoryId) || null;
        if (!target) throw new ArchiveError('CATEGORY_NOT_FOUND', 'errors.hintCategoryMissing', {}, 409);
      } else {
        const rawName = name !== undefined ? name : (hint.newCategory && hint.newCategory.name);
        const rawDescription = description !== undefined ? description : (hint.newCategory && hint.newCategory.description);
        const categoryName = validateCategoryName(rawName);
        const categoryDescription = validateCategoryDescription(rawDescription);
        const key = categoryNameKey(categoryName);
        target = state.categories.find((item) => categoryNameKey(item.name) === key) || null;
        if (!target) {
          if (state.categories.length >= CATEGORY_SOFT_LIMIT) {
            throw new ArchiveError('CATEGORY_LIMIT', 'errors.categoryLimit', { limit: CATEGORY_SOFT_LIMIT }, 409);
          }
          target = {
            id: 'cat_' + randomUUID(), name: categoryName, description: categoryDescription, createdBy: 'ai', createdAt: now, updatedAt: now,
          };
          state.categories.push(target);
          created = true;
        }
      }
      const assignment = {
        categoryId: target.id, origin: 'user', fingerprint: meta.fingerprint, assignedAt: now,
      };
      if (typeof hint.confidence === 'number') assignment.confidence = hint.confidence;
      if (hint.reason) assignment.reason = hint.reason;
      if (hint.model) assignment.model = hint.model;
      state.assignments[sessionId] = assignment;
      delete state.hints[sessionId];
      delete state.holds[sessionId];
      delete state.failures[sessionId];
      result = { categoryId: target.id, categoryName: target.name, created };
    });
    this._queue.delete(sessionId);
    if (this._active === sessionId) { try { this._abort?.abort(); } catch { /* ignore */ } }
    return result;
  }

  async ignoreHint(sessionId) {
    const meta = await this._requireValidArchivedMeta(sessionId);
    const now = this.now();
    await this.store.update((state) => {
      const hint = state.hints[sessionId];
      if (!hint || hint.fingerprint !== meta.fingerprint || (hint.kind !== 'assign' && hint.kind !== 'new')) {
        throw new ArchiveError('HINT_NOT_FOUND', 'errors.hintNotFound', {}, 409);
      }
      state.holds[sessionId] = { fingerprint: meta.fingerprint, reason: 'ignored', at: now };
      delete state.hints[sessionId];
      delete state.failures[sessionId];
      const existing = state.assignments[sessionId];
      if (existing && existing.origin === 'ai') delete state.assignments[sessionId];
    });
    this._queue.delete(sessionId);
  }

  async createCategory({ name, description }) {
    const categoryName = validateCategoryName(name);
    const categoryDescription = validateCategoryDescription(description);
    const now = this.now();
    let created = null;
    await this.store.update((state) => {
      const key = categoryNameKey(categoryName);
      if (state.categories.some((item) => categoryNameKey(item.name) === key)) {
        throw new ArchiveError('DUPLICATE_CATEGORY', 'errors.duplicateCategory', { name: categoryName }, 409);
      }
      if (state.categories.length >= CATEGORY_SOFT_LIMIT) {
        throw new ArchiveError('CATEGORY_LIMIT', 'errors.categoryLimit', { limit: CATEGORY_SOFT_LIMIT }, 409);
      }
      created = { id: 'cat_' + randomUUID(), name: categoryName, description: categoryDescription, createdBy: 'user', createdAt: now, updatedAt: now };
      state.categories.push(created);
    });
    return created;
  }

  async updateCategory({ categoryId, name, description }) {
    if (typeof categoryId !== 'string' || !categoryId) throw new ArchiveError('INVALID_CATEGORY', 'errors.missingCategoryId', {}, 400);
    const now = this.now();
    let updated = null;
    await this.store.update((state) => {
      const index = state.categories.findIndex((item) => item.id === categoryId);
      if (index < 0) throw new ArchiveError('CATEGORY_NOT_FOUND', 'errors.categoryMissing', {}, 404);
      const current = state.categories[index];
      const nextName = name === undefined ? current.name : validateCategoryName(name);
      const nextDescription = description === undefined ? current.description : validateCategoryDescription(description);
      const key = categoryNameKey(nextName);
      if (state.categories.some((item, itemIndex) => itemIndex !== index && categoryNameKey(item.name) === key)) {
        throw new ArchiveError('DUPLICATE_CATEGORY', 'errors.duplicateCategory', { name: nextName }, 409);
      }
      updated = { ...current, name: nextName, description: nextDescription, updatedAt: now };
      state.categories[index] = updated;
    });
    return updated;
  }

  async reorderCategories(categoryIds) {
    if (!Array.isArray(categoryIds)) throw new ArchiveError('INVALID_CATEGORY_ORDER', 'errors.categoryOrderList', {}, 400);
    const seen = new Set();
    for (const id of categoryIds) {
      if (typeof id !== 'string' || !id) throw new ArchiveError('INVALID_CATEGORY_ORDER', 'errors.categoryOrderInvalidId', {}, 400);
      if (seen.has(id)) throw new ArchiveError('INVALID_CATEGORY_ORDER', 'errors.categoryOrderDuplicate', {}, 400);
      seen.add(id);
    }
    let orderedIds = [];
    await this.store.update((state) => {
      const remaining = new Map(state.categories.map((item) => [item.id, item]));
      const ordered = [];
      for (const id of categoryIds) {
        const item = remaining.get(id);
        if (!item) throw new ArchiveError('CATEGORY_NOT_FOUND', 'errors.reorderCategoryMissing', {}, 404);
        ordered.push(item);
        remaining.delete(id);
      }
      // 客户端拖动期间若分类员恰好新建了分区，新分区排在末尾，不丢分区。
      for (const item of state.categories) if (remaining.has(item.id)) ordered.push(item);
      state.categories = ordered;
      orderedIds = ordered.map((item) => item.id);
    });
    return orderedIds;
  }

  async mergeCategories({ fromCategoryId, targetCategoryId }) {
    if (typeof fromCategoryId !== 'string' || typeof targetCategoryId !== 'string' || !fromCategoryId || !targetCategoryId) {
      throw new ArchiveError('INVALID_CATEGORY', 'errors.chooseMerge', {}, 400);
    }
    if (fromCategoryId === targetCategoryId) throw new ArchiveError('INVALID_CATEGORY', 'errors.mergeSelf', {}, 400);
    const now = this.now();
    await this.store.update((state) => {
      const fromIndex = state.categories.findIndex((item) => item.id === fromCategoryId);
      const target = state.categories.find((item) => item.id === targetCategoryId);
      if (fromIndex < 0 || !target) throw new ArchiveError('CATEGORY_NOT_FOUND', 'errors.mergeMissing', {}, 404);
      state.categories.splice(fromIndex, 1);
      for (const assignment of Object.values(state.assignments)) {
        if (assignment.categoryId === fromCategoryId) assignment.categoryId = targetCategoryId;
      }
      for (const hint of Object.values(state.hints)) {
        if (hint.categoryId === fromCategoryId) hint.categoryId = targetCategoryId;
      }
      target.updatedAt = now;
    });
  }

  async deleteCategory(categoryId) {
    if (typeof categoryId !== 'string' || !categoryId) throw new ArchiveError('INVALID_CATEGORY', 'errors.missingCategoryId', {}, 400);
    const now = this.now();
    // 删分区时用当前内容指纹写抑制，避免「人工锁定的会话内容变了」后 AI 立刻把分区重建出来。
    const stateBefore = this.store.read();
    const affected = new Set();
    for (const [sessionId, assignment] of Object.entries(stateBefore.assignments)) if (assignment.categoryId === categoryId) affected.add(sessionId);
    for (const [sessionId, hint] of Object.entries(stateBefore.hints)) if (hint.categoryId === categoryId) affected.add(sessionId);
    let archivedSet;
    try { archivedSet = new Set(this._archivedIds()); } catch { archivedSet = new Set(); }
    const currentFingerprints = new Map();
    for (const sessionId of affected) {
      if (!archivedSet.has(sessionId)) continue;
      try {
        const meta = await this._ensureMeta(sessionId);
        if (meta && !meta.skip && meta.fingerprint) currentFingerprints.set(sessionId, meta.fingerprint);
      } catch { /* 读不到的会话退回原记录里的指纹 */ }
    }
    await this.store.update((state) => {
      const index = state.categories.findIndex((item) => item.id === categoryId);
      if (index < 0) throw new ArchiveError('CATEGORY_NOT_FOUND', 'errors.categoryMissing', {}, 404);
      state.categories.splice(index, 1);
      for (const [sessionId, assignment] of Object.entries(state.assignments)) {
        if (assignment.categoryId !== categoryId) continue;
        if (!state.holds[sessionId]) state.holds[sessionId] = { fingerprint: currentFingerprints.get(sessionId) || assignment.fingerprint, reason: 'category-deleted', at: now };
        delete state.assignments[sessionId];
      }
      for (const [sessionId, hint] of Object.entries(state.hints)) {
        if (hint.categoryId !== categoryId) continue;
        if (!state.holds[sessionId]) state.holds[sessionId] = { fingerprint: currentFingerprints.get(sessionId) || hint.fingerprint, reason: 'category-deleted', at: now };
        delete state.hints[sessionId];
      }
    });
  }

  async requeueSession(sessionId, locale = 'zh') {
    const meta = await this._requireValidArchivedMeta(sessionId);
    await this.store.update((state) => {
      delete state.assignments[sessionId];
      delete state.hints[sessionId];
      delete state.holds[sessionId];
      delete state.failures[sessionId];
    });
    if (this._active === sessionId) { try { this._abort?.abort(); } catch { /* ignore */ } }
    this._queue.set(sessionId, { manual: true, locale: normalizeLocale(locale) });
    this._kick();
    return { queued: true, fingerprint: meta.fingerprint };
  }

  async requeueInbox(locale = 'zh') {
    const { metas } = await this._validArchivedMetas();
    const state = this.store.read();
    const ids = [];
    for (const meta of metas) {
      const id = meta.id;
      if (this._active === id || this._queue.has(id)) continue;
      if (state.assignments[id]) continue;
      const hint = state.hints[id];
      if (hint && hint.fingerprint === meta.fingerprint && (hint.kind === 'assign' || hint.kind === 'new')) continue;
      const hold = state.holds[id];
      if (hold && hold.fingerprint === meta.fingerprint) continue;
      ids.push(id);
    }
    if (ids.length > 0) {
      await this.store.update((draft) => {
        for (const id of ids) {
          delete draft.assignments[id];
          delete draft.hints[id];
          delete draft.holds[id];
          delete draft.failures[id];
        }
      });
      for (const id of ids) this._queue.set(id, { manual: true, locale: normalizeLocale(locale) });
      this._kick();
    }
    return { queued: ids.length };
  }

  async setSettings(patch = {}, hostLocale) {
    if (!patch || typeof patch !== 'object') throw new ArchiveError('INVALID_SETTINGS', 'errors.invalidSettings', {}, 400);
    let autoClassify;
    let model;
    let classifyMode;
    let summaryBudget;
    let language;
    if (patch.autoClassify !== undefined) {
      if (typeof patch.autoClassify !== 'boolean') throw new ArchiveError('INVALID_SETTINGS', 'errors.autoClassifyBoolean', {}, 400);
      autoClassify = patch.autoClassify;
    }
    if (patch.model !== undefined) model = normalizeModelRef(patch.model);
    if (patch.classifyMode !== undefined) classifyMode = normalizeClassifyMode(patch.classifyMode);
    if (patch.summaryBudget !== undefined) summaryBudget = normalizeSummaryBudget(patch.summaryBudget);
    if (patch.language !== undefined) language = normalizeLanguageChoice(patch.language);
    await this.store.update((state) => {
      if (autoClassify !== undefined) state.preferences.autoClassify = autoClassify;
      if (model !== undefined) state.preferences.model = model;
      if (classifyMode !== undefined) state.preferences.classifyMode = classifyMode;
      if (summaryBudget !== undefined) state.preferences.summaryBudget = summaryBudget;
      if (language !== undefined) {
        state.preferences.language = language;
        // 有效语言跟随手动选择；切回 auto 时恢复本次请求上报的宿主语言（缺省按旧客户端兼容取中文）。
        state.preferences.locale = language === 'auto' ? normalizeLocale(hostLocale === undefined ? 'zh' : hostLocale) : language;
      }
    });
    if (language !== undefined) {
      const effective = this.store.read().preferences.locale;
      for (const entry of this._queue.values()) {
        if (!entry.manual) entry.locale = effective;
      }
    }
    if (autoClassify === false) {
      for (const [id, entry] of [...this._queue.entries()]) {
        if (!entry.manual) this._queue.delete(id);
      }
    } else if (autoClassify === true) {
      this.reconcile().catch((error) => this._logError('开启自动整理后核对失败', error));
    }
    return this.store.read().preferences;
  }

  async unarchiveSession(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId.trim()) throw new ArchiveError('INVALID_SESSION', 'errors.invalidSessionId', {}, 400);
    const registry = this._registry();
    if (typeof registry.unarchiveSession !== 'function') throw new ArchiveError('SERVICE_UNAVAILABLE', 'errors.unarchiveUnsupported', {}, 503);
    await registry.unarchiveSession(sessionId);
    this._queue.delete(sessionId);
    if (this._active === sessionId) { try { this._abort?.abort(); } catch { /* ignore */ } }
  }
}
