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
    setSettings: async (patch) => { calls.push(['setSettings', patch]); return { autoClassify: patch.autoClassify ?? false, model: patch.model ?? '', classifyMode: patch.classifyMode ?? 'summary', summaryBudget: patch.summaryBudget ?? 5000 }; },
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
  assert.deepEqual(res.json.data, { autoClassify: true, model: '', classifyMode: 'summary', summaryBudget: 5000 });
  res = await invoke(handler, { method: 'POST', path: '/settings', body: { model: 'prov/model-x', classifyMode: 'title', summaryBudget: 8000 } });
  assert.deepEqual(res.json.data, { autoClassify: false, model: 'prov/model-x', classifyMode: 'title', summaryBudget: 8000 });
  res = await invoke(handler, { method: 'POST', path: '/settings', body: {} });
  assert.deepEqual(res.json.data, { autoClassify: false, model: '', classifyMode: 'summary', summaryBudget: 5000 });

  assert.deepEqual(calls.map((call) => call[0]), [
    'preview', 'assignManual', 'requeueSession', 'requeueInbox', 'unarchiveSession', 'acceptHint', 'ignoreHint',
    'createCategory', 'updateCategory', 'mergeCategories', 'deleteCategory', 'reorderCategories', 'setSettings', 'setSettings', 'setSettings',
  ]);
  assert.deepEqual(calls[1], ['assignManual', 's1', 'cat_1']);
  assert.deepEqual(calls[5], ['acceptHint', 's2', { categoryId: undefined, name: '新名字', description: '新描述' }]);
  assert.deepEqual(calls[9], ['mergeCategories', { fromCategoryId: 'cat_1', targetCategoryId: 'cat_2' }]);
  assert.deepEqual(calls[11], ['reorderCategories', ['cat_2', 'cat_1']]);
  assert.deepEqual(calls[12], ['setSettings', { autoClassify: true, model: undefined, classifyMode: undefined, summaryBudget: undefined }]);
  assert.deepEqual(calls[13], ['setSettings', { autoClassify: undefined, model: 'prov/model-x', classifyMode: 'title', summaryBudget: 8000 }]);
  assert.deepEqual(calls[14], ['setSettings', { autoClassify: undefined, model: undefined, classifyMode: undefined, summaryBudget: undefined }]);
});

test('业务错误映射可读 JSON：保留状态码和 code，未知错误为 500', async () => {
  const { service } = makeFakeService({
    preview: async () => { throw new ArchiveError('NOT_ARCHIVED', '这个会话当前不在归档中', 409); },
    createCategory: async () => { throw new ArchiveError('DUPLICATE_CATEGORY', '已有同名分区', 409); },
    assignManual: async () => { throw new Error('boom-secret'); },
  });
  const handler = createHandler(service);
  let res = await invoke(handler, { method: 'POST', path: '/preview', body: { sessionId: 'x' } });
  assert.equal(res.status, 409);
  assert.deepEqual(res.json, { ok: false, error: { code: 'NOT_ARCHIVED', message: '这个会话当前不在归档中' } });
  res = await invoke(handler, { method: 'POST', path: '/categories', body: { op: 'create', name: '编程开发', description: '写代码' } });
  assert.equal(res.status, 409);
  assert.equal(res.json.error.code, 'DUPLICATE_CATEGORY');
  res = await invoke(handler, { method: 'POST', path: '/sessions/assign', body: { sessionId: 's1', categoryId: 'c' } });
  assert.equal(res.status, 500);
  assert.equal(res.json.error.code, 'INTERNAL_ERROR');
  assert.equal(res.json.ok, false);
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
