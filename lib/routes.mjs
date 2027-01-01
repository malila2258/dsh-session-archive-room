import { ArchiveError, toArchiveError } from './errors.mjs';
import { localizeError, normalizeLocale } from './i18n.mjs';

export const ROUTE_PREFIX = '/dsh-session-archive-room';
export const PLUGIN_HEADER = 'x-dsh-plugin';
export const LOCALE_HEADER = 'x-dsh-locale';
export const PLUGIN_ID = 'dsh-session-archive-room';
const MAX_BODY_BYTES = 256 * 1024;
const SHELL_APP_ORIGIN = 'dsh-app://app';

function header(req, name) {
  const value = req && req.headers ? req.headers[name] : undefined;
  return typeof value === 'string' ? value : Array.isArray(value) ? value[0] : undefined;
}

/** 与宿主界面同源校验：跨站/跨源请求拒绝；反向代理改写 Host 的同源请求仍放行。 */
export function isTrustedBrowserRequest(req) {
  const site = header(req, 'sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const host = header(req, 'host');
  const origin = header(req, 'origin');
  if (origin === SHELL_APP_ORIGIN) return true;
  if (site === 'same-origin' || site === 'none') {
    if (origin !== undefined) {
      try {
        const url = new URL(origin);
        return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
      } catch { return false; }
    }
    return true;
  }
  if (origin !== undefined) {
    if (!host) return false;
    try {
      const url = new URL(origin);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
      if (url.username || url.password) return false;
      return url.host === host;
    } catch { return false; }
  }
  return true;
}

function isJsonContentType(value) {
  return typeof value === 'string' && value.split(';', 1)[0].trim().toLowerCase() === 'application/json';
}

async function readRequestBody(req, maxBytes = MAX_BODY_BYTES) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) {
      try { req.resume?.(); } catch { /* ignore */ }
      throw new ArchiveError('PAYLOAD_TOO_LARGE', 'errors.payloadTooLarge', {}, 413);
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function writeJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

function ok(res, data, status = 200) {
  writeJson(res, status, { ok: true, data: data === undefined ? {} : data });
}

function fail(res, status, code, locale, key, params, extraHeaders = {}) {
  writeJson(res, status, { ok: false, error: { code, message: localizeError(locale, { key, params }) } }, extraHeaders);
}

function requireObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ArchiveError('INVALID_REQUEST', 'errors.invalidRequestBody', {}, 400);
  return body;
}

const POST_ROUTES = new Set(['preview', 'sessions/assign', 'sessions/requeue', 'sessions/unarchive', 'hints/accept', 'hints/ignore', 'categories', 'settings']);

async function dispatchPost(service, route, body, locale, hostLocale) {
  switch (route) {
    case 'preview':
      return service.preview(body.sessionId, locale);
    case 'sessions/assign': {
      await service.assignManual(body.sessionId, body.categoryId);
      return { sessionId: body.sessionId, categoryId: body.categoryId };
    }
    case 'sessions/requeue': {
      if (body.scope === 'inbox') return service.requeueInbox(locale);
      if (body.scope !== undefined && body.scope !== 'session') throw new ArchiveError('INVALID_REQUEST', 'errors.invalidScope', {}, 400);
      const result = await service.requeueSession(body.sessionId, locale);
      return { sessionId: body.sessionId, ...result };
    }
    case 'sessions/unarchive':
      await service.unarchiveSession(body.sessionId);
      return { sessionId: body.sessionId };
    case 'hints/accept': {
      const result = await service.acceptHint(body.sessionId, { categoryId: body.categoryId, name: body.name, description: body.description });
      return { sessionId: body.sessionId, ...(result && typeof result === 'object' ? result : {}) };
    }
    case 'hints/ignore':
      await service.ignoreHint(body.sessionId);
      return { sessionId: body.sessionId };
    case 'categories': {
      const op = body.op;
      if (op === 'create') {
        const category = await service.createCategory({ name: body.name, description: body.description });
        return { category };
      }
      if (op === 'update') {
        const category = await service.updateCategory({ categoryId: body.categoryId, name: body.name, description: body.description });
        return { category };
      }
      if (op === 'merge') {
        await service.mergeCategories({ fromCategoryId: body.fromCategoryId, targetCategoryId: body.targetCategoryId });
        return { fromCategoryId: body.fromCategoryId, targetCategoryId: body.targetCategoryId };
      }
      if (op === 'delete') {
        await service.deleteCategory(body.categoryId);
        return { categoryId: body.categoryId };
      }
      if (op === 'reorder') {
        const categoryIds = await service.reorderCategories(body.categoryIds);
        return { categoryIds };
      }
      throw new ArchiveError('INVALID_REQUEST', 'errors.unknownCategoryOp', {}, 400);
    }
    case 'settings':
      return service.setSettings({
        autoClassify: Object.prototype.hasOwnProperty.call(body, 'autoClassify') ? body.autoClassify : undefined,
        model: Object.prototype.hasOwnProperty.call(body, 'model') ? body.model : undefined,
        classifyMode: Object.prototype.hasOwnProperty.call(body, 'classifyMode') ? body.classifyMode : undefined,
        summaryBudget: Object.prototype.hasOwnProperty.call(body, 'summaryBudget') ? body.summaryBudget : undefined,
        language: Object.prototype.hasOwnProperty.call(body, 'language') ? body.language : undefined,
      }, hostLocale);
    default:
      throw new ArchiveError('NOT_FOUND', 'errors.notFound', {}, 404);
  }
}

/**
 * 处理 /dsh-session-archive-room/* 请求。返回为 Promise<void>，业务错误一律映射成可读 JSON。
 * 安全：owner principal + 同源 + POST 需插件自定义头与 JSON Content-Type；GET 仅状态/模型清单。
 * 语言：x-dsh-locale 头（zh* 中文，其余英文；缺省中文保持旧行为）上报宿主语言；有效语言优先取插件里的手动选择，否则跟随宿主。
 */
export function createHandler(service) {
  return async function archiveRoomHandler(req, res, peer) {
    const localeHeader = header(req, LOCALE_HEADER);
    // 缺省语言头按中文（兼容旧客户端）；带了头才归一化并上报宿主语言
    const hostLocale = localeHeader === undefined ? 'zh' : normalizeLocale(localeHeader);
    const reportsLocale = localeHeader !== undefined;
    let locale = hostLocale;
    if (typeof service.effectiveLocale === 'function') {
      try {
        const resolved = service.effectiveLocale(hostLocale);
        if (resolved === 'zh' || resolved === 'en') locale = resolved;
      } catch { /* 读取偏好失败时回退宿主语言 */ }
    }
    try {
      if (peer?.principal?.kind !== 'owner') {
        fail(res, 403, 'FORBIDDEN', locale, 'errors.forbiddenOwner');
        return;
      }
      if (!isTrustedBrowserRequest(req)) {
        fail(res, 403, 'FORBIDDEN', locale, 'errors.forbiddenOrigin');
        return;
      }
      const method = String(req.method || 'GET').toUpperCase();
      const url = new URL(req.url || '/', 'http://local');
      let pathname = url.pathname;
      if (pathname === ROUTE_PREFIX || pathname === ROUTE_PREFIX + '/') pathname = '';
      else if (pathname.startsWith(ROUTE_PREFIX + '/')) pathname = pathname.slice(ROUTE_PREFIX.length + 1);
      const route = pathname.replace(/\/+$/, '');
      if (method === 'GET') {
        if (route === 'state') { if (reportsLocale && typeof service.noteLocale === 'function') service.noteLocale(hostLocale); ok(res, await service.getState(locale)); return; }
        if (route === 'models') { if (reportsLocale && typeof service.noteLocale === 'function') service.noteLocale(hostLocale); ok(res, { models: await service.getModels(locale) }); return; }
        if (route === '' || POST_ROUTES.has(route)) {
          fail(res, 405, 'METHOD_NOT_ALLOWED', locale, 'errors.postOnly', {}, { allow: 'POST' });
          return;
        }
        fail(res, 404, 'NOT_FOUND', locale, 'errors.notFound');
        return;
      }
      if (method !== 'POST') {
        fail(res, 405, 'METHOD_NOT_ALLOWED', locale, 'errors.onlyGetPost', {}, { allow: 'GET, POST' });
        return;
      }
      if (route === 'state' || route === 'models') {
        fail(res, 405, 'METHOD_NOT_ALLOWED', locale, 'errors.getOnly', {}, { allow: 'GET' });
        return;
      }
      if (!POST_ROUTES.has(route)) {
        fail(res, 404, 'NOT_FOUND', locale, 'errors.notFound');
        return;
      }
      if (header(req, PLUGIN_HEADER) !== PLUGIN_ID) {
        fail(res, 403, 'FORBIDDEN', locale, 'errors.missingPluginHeader');
        return;
      }
      if (!isJsonContentType(header(req, 'content-type'))) {
        fail(res, 415, 'UNSUPPORTED_MEDIA_TYPE', locale, 'errors.jsonContentType');
        return;
      }
      const raw = await readRequestBody(req, MAX_BODY_BYTES);
      let body = {};
      if (raw.trim()) {
        try { body = JSON.parse(raw); } catch { throw new ArchiveError('INVALID_JSON', 'errors.invalidJson', {}, 400); }
      }
      requireObject(body);
      if (reportsLocale && typeof service.noteLocale === 'function') service.noteLocale(hostLocale);
      const data = await dispatchPost(service, route, body, locale, hostLocale);
      ok(res, data);
    } catch (error) {
      const archiveError = toArchiveError(error);
      const status = typeof archiveError.status === 'number' && archiveError.status >= 400 && archiveError.status <= 599 ? archiveError.status : 500;
      if (archiveError.rawMessage) {
        try { console.warn('[dsh-session-archive-room] internal error:', archiveError.rawMessage); } catch { /* ignore */ }
      }
      if (!res.headersSent) fail(res, status, archiveError.code || 'INTERNAL_ERROR', locale, archiveError.key, archiveError.params);
      else { try { res.end(); } catch { /* ignore */ } }
    }
  };
}

/** 向宿主 webServer 注册前缀路由；返回 disposer。 */
export function installRoutes(ctx, service) {
  const webServer = ctx.webServer || (typeof ctx.get === 'function' ? ctx.get('webServer') : null);
  if (!webServer || typeof webServer.register !== 'function') return () => {};
  const handler = createHandler(service);
  const disposer = webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler });
  return typeof disposer === 'function' ? disposer : () => {};
}
