import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { ArchiveError } from '../lib/errors.mjs';
import { PLUGIN_HEADER, PLUGIN_ID, ROUTE_PREFIX, createHandler, installRoutes } from '../lib/routes.mjs';

const OWNER = { principal: { kind: 'owner' } };
const BASE = 'http://127.0.0.1:52145';

class MockRes {
  constructor() { this.status = 0; this.headers = {}; this.body = ''; this.headersSent = false; }
  writeHead(status, headers) { this.status = status; this.headers = headers || {}; this.headersSent = true; }
  end(chunk) { if (chunk) this.body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk); }
  get json() { return this.body ? JSON.parse(this.body) : null; }
}

function makeReq({ method = 'GET', path = '/state', headers = {}, body, pluginHeaders = true } = {}) {
  const finalHeaders = { host: '127.0.0.1:52145', ...headers };
  if (method !== 'GET') {
    if (!('content-type' in finalHeaders)) finalHeaders['content-type'] = 'application/json';
    if (pluginHeaders && !(PLUGIN_HEADER in finalHeaders)) finalHeaders[PLUGIN_HEADER] = PLUGIN_ID;
  }
  const payload = body === undefined ? '' : (typeof body === 'string' ? body : JSON.stringify(body));
  const req = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
  req.method = method;
  req.url = ROUTE_PREFIX + path;
  req.headers = finalHeaders;
  return req;
}

function makeFakeService(overrides = {}) {
  const calls = [];
  const record = (name, result) => async (...args) => { calls.push([name, ...args]); if (result instanceof Error) throw result; return typeof result === 'function' ? result(...args) : result; };
  const service = {
    getState: async () => ({ sessions: [], categories: [], counts: { archived: 0, categories: 0, classified: 0, hints: 0, inbox: 0 } }),
    getModels: async () => [{ id: 'prov/model-x', provider: 'prov', model: 'model-x' }],
    preview: async (sessionId) => { calls.push(['preview', sessionId]); return { sessionId, messages: [{ role: 'user', text: '你好' }], totalMessages: 1, truncated: false }; },
    assignManual: async (...args) => { calls.push(['assignManual', ...args]); },
    requeueSession: async (sessionId) => { calls.push(['requeueSession', sessionId]); return { queued: true, fingerprint: 'fp1' }; },
    requeueInbox: async () => { calls.push(['requeueInbox']); return { queued: 3 }; },
    unarchiveSession: async (...args) => { calls.push(['unarchiveSession', ...args]); },
    acceptHint: async (...args) => { calls.push(['acceptHint', ...args]); return { categoryId: 'cat_1', categoryName: '新分区', created: true }; },
    ignoreHint: async (...args) => { calls.push(['ignoreHint', ...args]); },
    createCategory: async (patch) => { calls.push(['createCategory', patch]); return { id: 'cat_new', ...patch, createdBy: 'user' }; },
    updateCategory: async (patch) => { calls.push(['updateCategory', patch]); return { id: patch.categoryId, name: patch.name, description: patch.description }; },
    mergeCategories: async (patch) => { calls.push(['mergeCategories', patch]); },
    deleteCategory: async (categoryId) => { calls.push(['deleteCategory', categoryId]); },
    reorderCategories: async (categoryIds) => { calls.push(['reorderCategories', categoryIds]); return categoryIds; },
    setSettings: async (patch, hostLocale) => { calls.push(['setSettings', patch, hostLocale]); return { autoClassify: patch.autoClassify ?? false, model: patch.model ?? '', classifyMode: patch.classifyMode ?? 'summary', summaryBudget: patch.summaryBudget ?? 5000, language: patch.language ?? 'auto' }; },
    ...overrides,
  };
  return { service, calls };
}

async function invoke(handler, options = {}, peer = OWNER) {
  const req = makeReq(options);
  const res = new MockRes();
  await handler(req, res, peer);
  return res;
}

test('路由安全栅栏：仅本机用户、同源、自定义头、JSON、大小限制、方法限制', async () => {
  const { service, calls } = makeFakeService();
  const handler = createHandler(service);
  assert.equal((await invoke(handler, {}, null)).status, 403);
  assert.equal((await invoke(handler, {}, { principal: { kind: 'guest' } })).status, 403);
  assert.equal((await invoke(handler, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await invoke(handler, { headers: { 'sec-fetch-site': 'same-site', origin: 'https://evil.example' } })).status, 403);
  assert.equal((await invoke(handler, { headers: { origin: 'https://evil.example' } })).status, 403, 'Origin 与 Host 不一致');
  assert.equal((await invoke(handler, { headers: { origin: 'null' } })).status, 403);
  assert.equal(calls.length, 0, '被栅栏拒绝的请求不触达服务');

  const stateRes = await invoke(handler, { headers: { 'sec-fetch-site': 'same-origin', origin: BASE } });
  assert.equal(stateRes.status, 200);
  assert.equal(stateRes.json.ok, true);
  assert.equal(stateRes.headers['cache-control'], 'no-store');
  assert.equal(stateRes.headers['content-type'], 'application/json; charset=utf-8');

  // 反向代理改写 Host 的同源请求（Sec-Fetch-Site 由浏览器保证）
  assert.equal((await invoke(handler, { headers: { 'sec-fetch-site': 'same-origin', origin: 'https://maid.example.com', host: '127.0.0.1:52145' } })).status, 200);
  // Electron 外壳来源
  assert.equal((await invoke(handler, { headers: { origin: 'dsh-app://app' } })).status, 200);
  // 本地非浏览器客户端（无 Origin / Sec-Fetch-Site）由宿主鉴权兜底
  assert.equal((await invoke(handler, { headers: { origin: undefined } })).status, 200);

  const noHeader = await invoke(handler, { method: 'POST', path: '/preview', body: { sessionId: 's1' }, pluginHeaders: false });
  assert.equal(noHeader.status, 403);
  assert.equal(noHeader.json.error.code, 'FORBIDDEN');
  const wrongHeader = await invoke(handler, { method: 'POST', path: '/preview', body: { sessionId: 's1' }, headers: { [PLUGIN_HEADER]: 'other-plugin' } });
  assert.equal(wrongHeader.status, 403);
  const badType = await invoke(handler, { method: 'POST', path: '/preview', body: { sessionId: 's1' }, headers: { 'content-type': 'text/plain' } });
  assert.equal(badType.status, 415);
  const badJson = await invoke(handler, { method: 'POST', path: '/preview', body: '{oops' });
  assert.equal(badJson.status, 400);
  assert.equal(badJson.json.error.code, 'INVALID_JSON');
  const arrayBody = await invoke(handler, { method: 'POST', path: '/preview', body: '[1,2]' });
  assert.equal(arrayBody.status, 400);
  const huge = await invoke(handler, { method: 'POST', path: '/preview', body: JSON.stringify({ pad: 'x'.repeat(300 * 1024) }) });
  assert.equal(huge.status, 413);
  assert.equal(huge.json.error.code, 'PAYLOAD_TOO_LARGE');
  assert.equal((await invoke(handler, { method: 'DELETE' })).status, 405);
  assert.equal((await invoke(handler, { method: 'POST', path: '/state', body: {} })).status, 405);
  assert.equal((await invoke(handler, { method: 'GET', path: '/preview' })).status, 405);
  assert.equal((await invoke(handler, { method: 'GET', path: '/unknown' })).status, 404);
  assert.equal((await invoke(handler, { method: 'POST', path: '/unknown', body: {} })).status, 404);
  assert.equal(calls.length, 0);
});

test('GET state/models 与 POST 预览、归类、重新分类、恢复、建议、分区、设置的分发', async () => {
  const { service, calls } = makeFakeService();
  const handler = createHandler(service);

  let res = await invoke(handler);
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
  assert.deepEqual(res.json.data.sessions, []);
  res = await invoke(handler, { path: '/models' });
  assert.deepEqual(res.json.data.models, [{ id: 'prov/model-x', provider: 'prov', model: 'model-x' }]);

  res = await invoke(handler, { method: 'POST', path: '/preview', body: { sessionId: 's1' } });
  assert.equal(res.status, 200);
  assert.equal(res.json.data.messages[0].text, '你好');

  res = await invoke(handler, { method: 'POST', path: '/sessions/assign', body: { sessionId: 's1', categoryId: 'cat_1' } });
  assert.deepEqual(res.json, { ok: true, data: { sessionId: 's1', categoryId: 'cat_1' } });

  res = await invoke(handler, { method: 'POST', path: '/sessions/requeue', body: { sessionId: 's1' } });
  assert.deepEqual(res.json.data, { sessionId: 's1', queued: true, fingerprint: 'fp1' });
  res = await invoke(handler, { method: 'POST', path: '/sessions/requeue', body: { scope: 'inbox' } });
  assert.deepEqual(res.json.data, { queued: 3 });
  res = await invoke(handler, { method: 'POST', path: '/sessions/requeue', body: { scope: 'bogus' } });
  assert.equal(res.status, 400);
  assert.equal(res.json.error.code, 'INVALID_REQUEST');

  res = await invoke(handler, { method: 'POST', path: '/sessions/unarchive', body: { sessionId: 's1' } });
  assert.equal(res.json.ok, true);
  res = await invoke(handler, { method: 'POST', path: '/hints/accept', body: { sessionId: 's2', name: '新名字', description: '新描述' } });
  assert.equal(res.json.ok, true);
  assert.deepEqual(res.json.data, { sessionId: 's2', categoryId: 'cat_1', categoryName: '新分区', created: true });
  res = await invoke(handler, { method: 'POST', path: '/hints/ignore', body: { sessionId: 's2' } });
  assert.equal(res.json.ok, true);

  res = await invoke(handler, { method: 'POST', path: '/categories', body: { op: 'create', name: '编程开发', description: '写代码' } });
  assert.equal(res.json.data.category.name, '编程开发');
  res = await invoke(handler, { method: 'POST', path: '/categories', body: { op: 'update', categoryId: 'cat_1', name: '新名', description: '新描述' } });
  assert.equal(res.json.data.category.name, '新名');
  res = await invoke(handler, { method: 'POST', path: '/categories', body: { op: 'merge', fromCategoryId: 'cat_1', targetCategoryId: 'cat_2' } });
  assert.equal(res.json.ok, true);
  res = await invoke(handler, { method: 'POST', path: '/categories', body: { op: 'delete', categoryId: 'cat_1' } });
  assert.equal(res.json.ok, true);
  res = await invoke(handler, { method: 'POST', path: '/categories', body: { op: 'reorder', categoryIds: ['cat_2', 'cat_1'] } });
  assert.deepEqual(res.json.data, { categoryIds: ['cat_2', 'cat_1'] });
  res = await invoke(handler, { method: 'POST', path: '/categories', body: { op: 'explode' } });
  assert.equal(res.status, 400);

  res = await invoke(handler, { method: 'POST', path: '/settings', body: { autoClassify: true } });
  assert.deepEqual(res.json.data, { autoClassify: true, model: '', classifyMode: 'summary', summaryBudget: 5000, language: 'auto' });
  res = await invoke(handler, { method: 'POST', path: '/settings', body: { model: 'prov/model-x', classifyMode: 'title', summaryBudget: 8000 } });
  assert.deepEqual(res.json.data, { autoClassify: false, model: 'prov/model-x', classifyMode: 'title', summaryBudget: 8000, language: 'auto' });
  res = await invoke(handler, { method: 'POST', path: '/settings', body: {} });
  assert.deepEqual(res.json.data, { autoClassify: false, model: '', classifyMode: 'summary', summaryBudget: 5000, language: 'auto' });

  assert.deepEqual(calls.map((call) => call[0]), [
    'preview', 'assignManual', 'requeueSession', 'requeueInbox', 'unarchiveSession', 'acceptHint', 'ignoreHint',
    'createCategory', 'updateCategory', 'mergeCategories', 'deleteCategory', 'reorderCategories', 'setSettings', 'setSettings', 'setSettings',
  ]);
  assert.deepEqual(calls[1], ['assignManual', 's1', 'cat_1']);
  assert.deepEqual(calls[5], ['acceptHint', 's2', { categoryId: undefined, name: '新名字', description: '新描述' }]);
  assert.deepEqual(calls[9], ['mergeCategories', { fromCategoryId: 'cat_1', targetCategoryId: 'cat_2' }]);
  assert.deepEqual(calls[11], ['reorderCategories', ['cat_2', 'cat_1']]);
  assert.deepEqual(calls[12], ['setSettings', { autoClassify: true, model: undefined, classifyMode: undefined, summaryBudget: undefined, language: undefined }, 'zh']);
  assert.deepEqual(calls[13], ['setSettings', { autoClassify: undefined, model: 'prov/model-x', classifyMode: 'title', summaryBudget: 8000, language: undefined }, 'zh']);
  assert.deepEqual(calls[14], ['setSettings', { autoClassify: undefined, model: undefined, classifyMode: undefined, summaryBudget: undefined, language: undefined }, 'zh']);
});

test('业务错误映射可读 JSON：保留状态码和 code，未知错误为 500', async () => {
  const { service } = makeFakeService({
    preview: async () => { throw new ArchiveError('NOT_ARCHIVED', 'errors.notArchived', {}, 409); },
    createCategory: async () => { throw new ArchiveError('DUPLICATE_CATEGORY', 'errors.duplicateCategory', { name: '编程开发' }, 409); },
    assignManual: async () => { throw new Error('boom-secret'); },
  });
  const handler = createHandler(service);
  let res = await invoke(handler, { method: 'POST', path: '/preview', body: { sessionId: 'x' } });
  assert.equal(res.status, 409);
  assert.deepEqual(res.json, { ok: false, error: { code: 'NOT_ARCHIVED', message: '这个会话当前不在归档中' } });
  // 带英文请求头时：code 与状态码不变，message 为英文
  res = await invoke(handler, { method: 'POST', path: '/preview', body: { sessionId: 'x' }, headers: { 'x-dsh-locale': 'en' } });
  assert.equal(res.status, 409);
  assert.deepEqual(res.json, { ok: false, error: { code: 'NOT_ARCHIVED', message: 'This session is not currently archived' } });
  res = await invoke(handler, { method: 'POST', path: '/categories', body: { op: 'create', name: '编程开发', description: '写代码' }, headers: { 'x-dsh-locale': 'en' } });
  assert.equal(res.status, 409);
  assert.deepEqual(res.json.error, { code: 'DUPLICATE_CATEGORY', message: 'A category with this name already exists: 编程开发' });
  res = await invoke(handler, { method: 'POST', path: '/sessions/assign', body: { sessionId: 's1', categoryId: 'c' } });
  assert.equal(res.status, 500);
  assert.equal(res.json.error.code, 'INTERNAL_ERROR');
  assert.equal(res.json.error.message, '归档室处理失败');
  assert.equal(res.json.ok, false);
  res = await invoke(handler, { method: 'POST', path: '/sessions/assign', body: { sessionId: 's1', categoryId: 'c' }, headers: { 'x-dsh-locale': 'en' } });
  assert.equal(res.status, 500);
  assert.deepEqual(res.json, { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Archive Room could not complete the request' } });
});

test('x-dsh-locale 决定返回语言并上报给服务；缺省请求保持中文且不覆盖偏好', async () => {
  const seen = [];
  const { service } = makeFakeService({
    noteLocale(locale) { seen.push(['noteLocale', locale]); },
    getState: async (locale) => { seen.push(['getState', locale]); return { locale: locale }; },
    getModels: async (locale) => { seen.push(['getModels', locale]); return [{ id: 'prov/m', provider: 'prov', model: 'm', label: locale === 'en' ? 'Current default' : '当前默认' }]; },
    preview: async (sessionId, locale) => { seen.push(['preview', sessionId, locale]); return { sessionId, locale: locale, messages: [], totalMessages: 0, truncated: false }; },
    requeueSession: async (sessionId, locale) => { seen.push(['requeueSession', sessionId, locale]); return { queued: true, fingerprint: 'fp' }; },
    requeueInbox: async (locale) => { seen.push(['requeueInbox', locale]); return { queued: 0 }; },
  });
  const handler = createHandler(service);
  let res = await invoke(handler, { headers: { 'x-dsh-locale': 'en-US' } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.data, { locale: 'en' });
  assert.deepEqual(seen.shift(), ['noteLocale', 'en']);
  assert.deepEqual(seen.shift(), ['getState', 'en']);
  res = await invoke(handler, { path: '/models', headers: { 'x-dsh-locale': 'fr' } });
  assert.equal(res.status, 200);
  assert.equal(res.json.data.models[0].label, 'Current default');
  assert.deepEqual(seen.shift(), ['noteLocale', 'en'], '非 zh 一律归一到 en');
  assert.deepEqual(seen.shift(), ['getModels', 'en']);
  res = await invoke(handler, { headers: { 'x-dsh-locale': 'zh-CN' } });
  assert.deepEqual(seen.shift(), ['noteLocale', 'zh']);
  assert.deepEqual(seen.shift(), ['getState', 'zh']);
  // 没有语言头的旧客户端：按中文输出，不改变已保存的偏好
  res = await invoke(handler, {});
  assert.equal(res.status, 200);
  assert.equal(seen.some((entry) => entry[0] === 'noteLocale'), false);
  assert.deepEqual(seen.shift(), ['getState', 'zh']);
  res = await invoke(handler, { method: 'POST', path: '/preview', body: { sessionId: 's1' }, headers: { 'x-dsh-locale': 'en' } });
  assert.equal(res.json.data.locale, 'en');
  assert.deepEqual(seen.shift(), ['noteLocale', 'en']);
  assert.deepEqual(seen.shift(), ['preview', 's1', 'en']);
  res = await invoke(handler, { method: 'POST', path: '/sessions/requeue', body: { sessionId: 's1' }, headers: { 'x-dsh-locale': 'en-GB' } });
  assert.deepEqual(seen.shift(), ['noteLocale', 'en']);
  assert.deepEqual(seen.shift(), ['requeueSession', 's1', 'en']);
  res = await invoke(handler, { method: 'POST', path: '/sessions/requeue', body: { scope: 'inbox' } });
  assert.deepEqual(seen.shift(), ['requeueInbox', 'zh']);

  // 路由层的错误也本地化
  res = await invoke(handler, { method: 'POST', path: '/state', body: {}, headers: { 'x-dsh-locale': 'en' } });
  assert.equal(res.status, 405);
  assert.deepEqual(res.json.error, { code: 'METHOD_NOT_ALLOWED', message: 'This endpoint requires GET' });
  res = await invoke(handler, { path: '/nope', headers: { 'x-dsh-locale': 'en' } });
  assert.equal(res.status, 404);
  assert.equal(res.json.error.message, 'Unknown API endpoint');
  res = await invoke(handler, { headers: { 'x-dsh-locale': 'en' } }, { principal: { kind: 'guest' } });
  assert.equal(res.status, 403);
  assert.equal(res.json.error.message, 'Only the local owner can access Archive Room');
});

test('installRoutes 注册前缀路由并返回 disposer', () => {
  const registrations = [];
  const ctx = {
    get(name) { if (name === 'webServer') return { register(options) { registrations.push(options); return () => { options.disposed = true; }; } }; return undefined; },
  };
  const dispose = installRoutes(ctx, makeFakeService().service);
  assert.equal(registrations.length, 1);
  assert.equal(registrations[0].kind, 'prefix');
  assert.equal(registrations[0].path, '/dsh-session-archive-room');
  assert.equal(typeof registrations[0].handler, 'function');
  dispose();
  assert.equal(registrations[0].disposed, true);
  const noop = installRoutes({ get() { return undefined; } }, makeFakeService().service);
  assert.equal(typeof noop, 'function');
  noop();
});

test('手动语言偏好：有效语言由服务解析，x-dsh-locale 仅上报宿主语言；settings 透传 language 与宿主语言', async () => {
  const seen = [];
  const { service } = makeFakeService({
    effectiveLocale(host) { seen.push(['effectiveLocale', host]); return 'en'; },
    noteLocale(host) { seen.push(['noteLocale', host]); },
    getState: async (locale) => { seen.push(['getState', locale]); return { locale: locale }; },
    preview: async (sessionId, locale) => { seen.push(['preview', sessionId, locale]); throw new ArchiveError('NOT_ARCHIVED', 'errors.notArchived', {}, 409); },
    setSettings: async (patch, hostLocale) => { seen.push(['setSettings', patch, hostLocale]); return { language: patch.language ?? 'auto', locale: patch.language === 'en' ? 'en' : 'zh' }; },
  });
  const handler = createHandler(service);
  let res = await invoke(handler, { headers: { 'x-dsh-locale': 'zh-CN' } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.data, { locale: 'en' });
  assert.deepEqual(seen.shift(), ['effectiveLocale', 'zh']);
  assert.deepEqual(seen.shift(), ['noteLocale', 'zh']);
  assert.deepEqual(seen.shift(), ['getState', 'en'], '返回内容与错误按有效语言 en');

  res = await invoke(handler, { method: 'POST', path: '/preview', body: { sessionId: 's1' }, headers: { 'x-dsh-locale': 'zh-CN' } });
  assert.equal(res.status, 409);
  assert.equal(res.json.error.message, 'This session is not currently archived', '宿主中文但手动固定的英文生效');
  assert.deepEqual(seen.shift(), ['effectiveLocale', 'zh']);
  assert.deepEqual(seen.shift(), ['noteLocale', 'zh']);
  assert.deepEqual(seen.shift(), ['preview', 's1', 'en']);

  res = await invoke(handler, { method: 'POST', path: '/settings', body: { language: 'en' }, headers: { 'x-dsh-locale': 'zh-CN' } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.data, { language: 'en', locale: 'en' });
  assert.deepEqual(seen.shift(), ['effectiveLocale', 'zh']);
  assert.deepEqual(seen.shift(), ['noteLocale', 'zh']);
  assert.deepEqual(seen.shift(), ['setSettings', { autoClassify: undefined, model: undefined, classifyMode: undefined, summaryBudget: undefined, language: 'en' }, 'zh']);

  // 读取偏好失败时回退宿主语言，不阻断请求
  seen.length = 0;
  const { service: fallbackService } = makeFakeService({
    effectiveLocale() { throw new Error('store unreadable'); },
    getState: async (locale) => { seen.push(['getState', locale]); return { locale: locale }; },
  });
  res = await invoke(createHandler(fallbackService), { headers: { 'x-dsh-locale': 'zh-CN' } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.data, { locale: 'zh' });
  assert.deepEqual(seen.shift(), ['getState', 'zh']);
});
