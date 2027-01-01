import { CLASSIFIER_MAX_TOKENS, CLASSIFIER_TIMEOUT_MS } from './classifier.mjs';
import { ArchiveError } from './errors.mjs';
import { normalizeLocale, translate } from './i18n.mjs';
import { normalizeModelRef } from './state.mjs';

const PROVIDER_WAIT_MS = 15000;
const PROVIDER_POLL_MS = 300;

function waitAbortable(ms, signal) {
  if (signal?.aborted || !(ms > 0)) return Promise.resolve();
  return new Promise((resolve) => {
    let timer = null;
    const done = () => {
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener?.('abort', done);
      resolve();
    };
    timer = setTimeout(done, ms);
    signal?.addEventListener?.('abort', done, { once: true });
  });
}

function registeredProviderIds(llm) {
  try {
    if (!llm || typeof llm.listProviders !== 'function') return null;
    const list = llm.listProviders();
    if (!Array.isArray(list)) return null;
    return list.map((item) => String(item?.id || item?.provider || '')).filter(Boolean);
  } catch {
    return null;
  }
}

/** 第三方 provider 注册可能晚于开机几秒；选定路由尚未出现时短暂等待，不偷偷换模型。 */
export async function waitForProviderAdapter(llm, provider, { signal = null, timeoutMs = PROVIDER_WAIT_MS } = {}) {
  const wanted = String(provider || '').trim();
  if (!wanted) return true;
  const first = registeredProviderIds(llm);
  if (first === null || first.includes(wanted)) return true;
  const deadline = Date.now() + Math.max(0, timeoutMs);
  for (;;) {
    if (signal?.aborted) return false;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return false;
    await waitAbortable(Math.min(PROVIDER_POLL_MS, remaining), signal);
    if (signal?.aborted) return false;
    const ids = registeredProviderIds(llm);
    if (ids === null || ids.includes(wanted)) return true;
  }
}

export function resolveModelTarget(preference, defaultSelection) {
  const raw = normalizeModelRef(preference);
  if (!raw) {
    const provider = defaultSelection && typeof defaultSelection.provider === 'string' ? defaultSelection.provider.trim() : '';
    const model = defaultSelection && typeof defaultSelection.model === 'string' ? defaultSelection.model.trim() : '';
    if (!provider || !model) {
      throw new ArchiveError('MODEL_NOT_CONFIGURED', 'errors.modelNotConfigured', {}, 503);
    }
    return { provider, model };
  }
  const slash = raw.indexOf('/');
  return { provider: raw.slice(0, slash), model: raw.slice(slash + 1) };
}

function chooseReasoningEffort(requested, modelInfo) {
  const efforts = modelInfo?.reasoning?.efforts;
  const ids = Array.isArray(efforts)
    ? efforts.map((effort) => (typeof effort === 'string' ? effort : effort?.id)).filter((value) => typeof value === 'string')
    : null;
  if (!ids || ids.length === 0) return undefined;
  const req = String(requested || '').toLowerCase();
  if (ids.includes(req)) return req;
  if (ids.includes('low')) return 'low';
  return undefined;
}

/** 收集一次模型流式输出的纯文本与结束状态（对文档化的块形状保持宽容）。 */
export async function collectModelStream(stream, { signal = null } = {}) {
  let deltas = '';
  const blocks = new Map();
  let usage = null;
  let finishKind = 'unknown';
  let failure = null;
  let sawFinish = false;
  for await (const chunk of stream) {
    if (!chunk || typeof chunk !== 'object') continue;
    const type = chunk.type;
    if (type === 'text-delta' && typeof chunk.text === 'string') deltas += chunk.text;
    else if (type === 'text-chunks' && Array.isArray(chunk.texts)) deltas += chunk.texts.filter((item) => typeof item === 'string').join('');
    else if (chunk.chunk && typeof chunk.chunk === 'object' && chunk.chunk.type === 'text-delta' && typeof chunk.chunk.text === 'string') deltas += chunk.chunk.text;
    else if (type === 'block-end' && chunk.block && chunk.block.type === 'text' && typeof chunk.block.text === 'string' && chunk.block.text.length > 0) {
      blocks.set(typeof chunk.index === 'number' ? chunk.index : blocks.size, chunk.block.text);
    } else if (type === 'usage' && chunk.usage) usage = chunk.usage;
    else if (type === 'finish') {
      finishKind = chunk.reason && chunk.reason.kind ? String(chunk.reason.kind) : 'stop';
      if (finishKind === 'error') failure = chunk.reason && chunk.reason.failure ? chunk.reason.failure : {};
      sawFinish = true;
      break;
    }
  }
  let text = blocks.size > 0 ? [...blocks.entries()].sort((a, b) => a[0] - b[0]).map((entry) => entry[1]).join('\n') : deltas;
  return { text, finishKind: sawFinish ? finishKind : (signal?.aborted ? 'aborted' : finishKind), failure, usage };
}

function describeFailure(failure) {
  if (!failure) return '';
  if (typeof failure.message === 'string' && failure.message.trim()) return failure.message.trim().slice(0, 240);
  if (typeof failure.name === 'string' && failure.name.trim()) return failure.name.trim().slice(0, 240);
  try {
    const text = JSON.stringify(failure);
    return text && text !== '{}' ? text.slice(0, 240) : '';
  } catch { return ''; }
}

/**
 * 独立分类调用：不进入聊天会话历史、不挂工具，只用所选模型做一次 system+user 文本推理。
 * preference 为空字符串时跟随宿主当前默认模型。
 */
export async function callArchiveModel({
  ctx,
  preference = '',
  system = '',
  user = '',
  maxTokens = CLASSIFIER_MAX_TOKENS,
  timeoutMs = CLASSIFIER_TIMEOUT_MS,
  signal = null,
}) {
  const llm = ctx && typeof ctx.get === 'function' ? ctx.get('llm') : ctx && ctx.llm;
  if (!llm || (typeof llm.stream !== 'function' && typeof llm.prepareCall !== 'function')) {
    throw new ArchiveError('MODEL_UNAVAILABLE', 'errors.modelServiceUnavailable', {}, 503);
  }
  let defaultSelection = null;
  try {
    const service = ctx && typeof ctx.get === 'function' ? ctx.get('agentDefaultModel') : null;
    defaultSelection = service && typeof service.currentSelection === 'function' ? service.currentSelection() : null;
  } catch {
    defaultSelection = null;
  }
  const target = resolveModelTarget(preference, defaultSelection);
  const effectiveMaxTokens = Math.max(128, Math.trunc(Number(maxTokens) || CLASSIFIER_MAX_TOKENS));
  const effectiveTimeout = Math.max(5000, Math.trunc(Number(timeoutMs) || CLASSIFIER_TIMEOUT_MS));

  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => { try { controller.abort(); } catch { /* ignore */ } };
  if (signal?.aborted) onAbort();
  else signal?.addEventListener?.('abort', onAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    try { controller.abort(); } catch { /* ignore */ }
  }, effectiveTimeout);

  const externalAborted = () => Boolean(signal?.aborted);
  const abortedError = () => new ArchiveError('MODEL_ABORTED', 'errors.modelCanceled', {}, 499);
  const messages = [{ role: 'user', content: [{ type: 'text', text: String(user) }] }];

  try {
    const ready = await waitForProviderAdapter(llm, target.provider, {
      signal: controller.signal,
      timeoutMs: Math.min(PROVIDER_WAIT_MS, Math.max(0, effectiveTimeout - 1500)),
    });
    if (!ready) {
      if (externalAborted()) throw abortedError();
      if (timedOut) throw new ArchiveError('MODEL_TIMEOUT', 'errors.providerWaitTimeout', { provider: target.provider }, 504);
      throw new ArchiveError('MODEL_UNAVAILABLE', 'errors.providerNotReady', { provider: target.provider }, 503);
    }

    let stream = null;
    const base = { provider: target.provider, model: target.model, maxTokens: effectiveMaxTokens };
    if (typeof llm.prepareCall === 'function') {
      let prepared = null;
      try {
        prepared = await llm.prepareCall(base, controller.signal, (controls, modelInfo) => {
          const next = { ...(controls || {}) };
          delete next.reasoningEffort;
          const effort = chooseReasoningEffort('low', modelInfo);
          if (effort) next.reasoningEffort = effort;
          next.maxTokens = effectiveMaxTokens;
          return next;
        });
      } catch (error) {
        if (controller.signal.aborted || externalAborted()) throw error;
        prepared = await llm.prepareCall(base, controller.signal);
      }
      if (prepared && typeof prepared.stream === 'function') {
        const config = { ...base, ...(prepared.config || {}) };
        config.maxTokens = effectiveMaxTokens;
        stream = prepared.stream({
          ...config,
          system: String(system || ''),
          messages,
          signal: controller.signal,
          sessionId: 'dsh-session-archive-room:classifier',
          purpose: 'session-archive-classification',
        });
      }
    }
    if (!stream) {
      if (typeof llm.stream !== 'function') throw new ArchiveError('MODEL_UNAVAILABLE', 'errors.modelStreamMissing', {}, 503);
      const opts = {
        ...base,
        system: String(system || ''),
        messages,
        signal: controller.signal,
        sessionId: 'dsh-session-archive-room:classifier',
        purpose: 'session-archive-classification',
        reasoningEffort: 'low',
      };
      try {
        stream = await llm.stream(opts);
      } catch (error) {
        if (controller.signal.aborted || externalAborted()) throw error;
        const retry = { ...opts };
        delete retry.reasoningEffort;
        stream = await llm.stream(retry);
      }
    }

    const streamIterable = await stream;
    const collected = await collectModelStream(streamIterable, { signal: controller.signal });
    if (externalAborted()) throw abortedError();
    if (timedOut) throw new ArchiveError('MODEL_TIMEOUT', 'errors.modelTimeoutSeconds', { seconds: Math.round(effectiveTimeout / 1000) }, 504);
    if (collected.finishKind === 'aborted') throw new ArchiveError('MODEL_ABORTED', 'errors.modelAborted', {}, 499);
    if (collected.finishKind === 'error') {
      const detail = describeFailure(collected.failure);
      throw new ArchiveError('MODEL_FAILED', 'errors.modelFailed', { detail: detail || { key: 'errors.unknownError' } }, 502);
    }
    if (collected.finishKind === 'max-tokens') throw new ArchiveError('MODEL_OUTPUT_TRUNCATED', 'errors.modelOutputTruncated', {}, 502);
    return {
      text: collected.text,
      finishKind: collected.finishKind,
      usage: collected.usage || null,
      provider: target.provider,
      model: target.model,
    };
  } catch (error) {
    if (error instanceof ArchiveError) throw error;
    if (externalAborted()) throw abortedError();
    if (timedOut || controller.signal.aborted) throw new ArchiveError('MODEL_TIMEOUT', 'errors.modelTimeoutOrAborted', {}, 504);
    const message = error && error.message ? error.message : String(error);
    throw new ArchiveError('MODEL_FAILED', 'errors.modelFailed', { detail: message.slice(0, 240) }, 502);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', onAbort);
  }
}

/** 枚举宿主当前可选的模型给设置页；失败不抛错，页面仍可手填 provider/model。 */
export async function listAvailableModels(ctx, locale = 'zh') {
  const out = [];
  const seen = new Set();
  const push = (provider, model, label, extra = {}) => {
    if (!provider || !model) return;
    const id = provider + '/' + model;
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ id, provider, model, label: label || id, ...extra });
  };
  try {
    const defaultService = ctx && typeof ctx.get === 'function' ? ctx.get('agentDefaultModel') : null;
    const def = defaultService && typeof defaultService.currentSelection === 'function' ? defaultService.currentSelection() : null;
    if (def && def.provider && def.model) push(String(def.provider), String(def.model), translate(normalizeLocale(locale), 'common.currentDefault', { model: String(def.provider) + '/' + String(def.model) }), { isDefault: true });
  } catch { /* ignore */ }
  const llm = ctx && typeof ctx.get === 'function' ? ctx.get('llm') : ctx && ctx.llm;
  if (llm && typeof llm.listProviders === 'function') {
    let providers = [];
    try { providers = llm.listProviders() || []; } catch { providers = []; }
    for (const provider of providers.slice(0, 20)) {
      const providerId = String(provider?.id || provider?.provider || '');
      if (!providerId) continue;
      try {
        const models = typeof llm.listModels === 'function' ? await llm.listModels(providerId) : [];
        for (const model of (models || []).slice(0, 200)) {
          const modelId = String(model?.id || model?.model || '');
          if (!modelId) continue;
          push(providerId, modelId, (provider?.name ? provider.name + ' · ' : '') + (model?.name || modelId), {
            providerName: provider?.name || providerId,
            modelName: model?.name || modelId,
          });
        }
      } catch { /* 单个 provider 的目录失败不影响其他 */ }
    }
  }
  return out;
}
