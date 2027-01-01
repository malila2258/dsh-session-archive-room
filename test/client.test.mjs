import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');

function loadPlugin(options = {}) {
  let captured = null;
  const lang = options.lang === undefined ? 'zh-CN' : options.lang;
  const sandbox = { window: { __ModuleLoader__: { load(definition) { captured = definition; } } } };
  if (lang) sandbox.document = { documentElement: { lang: lang } };
  if (options.fetch) sandbox.fetch = options.fetch;
  vm.runInNewContext(source, sandbox, { filename: 'client.js' });
  assert.ok(captured, 'client registers with window.__ModuleLoader__');
  const reactStub = { createElement: function (type, props) { const next = Object.assign({}, props || {}); const children = Array.prototype.slice.call(arguments, 2); if (children.length > 0) next.children = children.length === 1 ? children[0] : children; return { type: type, props: next }; }, useState: function (v) { return [v, function () {}]; }, useEffect: function () {}, useCallback: function (fn) { return fn; }, useRef: function (v) { return { current: v }; }, useMemo: function (fn) { return fn(); } };
  const plugin = captured.factory(function (id) { assert.equal(id, 'react'); return reactStub; });
  return { captured, plugin, reactStub };
}

function makeLocale(active = 'zh') {
  const dicts = [];
  const listeners = new Set();
  const state = { active: active === 'zh' ? 'zh' : 'en', revision: 0 };
  function lookup(key, params) {
    const dict = dicts.length > 0 ? (dicts[0].dict[state.active] || dicts[0].dict.en) : {};
    let template = dict[key];
    if (typeof template !== 'string') return key;
    if (params) template = template.replace(/\{(\w+)\}/g, function (match, name) { return Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match; });
    return template;
  }
  const locale = {
    register(ns, dict) { dicts.push({ ns: ns, dict: dict }); return function () {}; },
    bind() { return lookup; },
    getSnapshot() { return { active: state.active, revision: state.revision }; },
    subscribe(fn) { listeners.add(fn); return function () { listeners.delete(fn); }; },
  };
  return { locale: locale, dicts: dicts, state: state, listeners: listeners, lookup: lookup };
}

function makeCtx(options = {}) {
  const registrations = [];
  const injected = [];
  const effects = [];
  const loc = options.locale === undefined ? makeLocale('zh') : options.locale;
  const ctx = {
    slots: {
      register(spec, component) { const record = { spec: spec, component: component, disposed: false }; registrations.push(record); return { dispose() { record.disposed = true; } }; },
      inject(name, fn) { injected.push(name); return fn(); },
    },
    effect(fn, label) { const cleanup = fn(); effects.push({ label: label, cleanup: cleanup }); },
    get() { return null; },
  };
  if (loc) ctx.locale = loc.locale;
  return { ctx, registrations, injected, effects, locale: loc };
}

test('客户端清单：只注册 main 与 sidebar.panellist，不占用原生侧栏工作区', () => {
  const { captured, plugin } = loadPlugin();
  assert.equal(captured.id, 'dsh-session-archive-room');
  assert.equal(plugin.name, 'dsh-session-archive-room');
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale']);
  const h = makeCtx();
  plugin.apply(h.ctx);
  const names = h.registrations.map((record) => record.spec.name);
  assert.deepEqual(names, ['main', 'sidebar.panellist']);
  assert.deepEqual(h.injected, ['main', 'sidebar.panellist']);
  const main = h.registrations[0];
  assert.equal(main.spec.key, 'session-archive-room');
  assert.equal(main.spec.locale, 'dsh-session-archive-room');
  assert.equal(typeof main.component, 'function');
  const side = h.registrations[1];
  assert.equal(side.spec.id, 'session-archive-room');
  assert.equal(side.spec.order, 30);
  assert.equal(side.spec.locale, 'dsh-session-archive-room');
  assert.equal(side.spec.label(), '归档室');
  assert.equal(typeof side.component, 'function');
  assert.ok(!names.includes('sidebar.workspaces'), '不抢原生侧栏');
  assert.ok(!names.includes('settings.section'));
  // 字典注册与随宿主语言切换
  assert.equal(h.locale.dicts.length, 1);
  assert.equal(h.locale.dicts[0].ns, 'dsh-session-archive-room');
  const dict = h.locale.dicts[0].dict;
  assert.deepEqual(Object.keys(dict.zh).sort(), Object.keys(dict.en).sort());
  assert.equal(dict.zh['nav.title'], '归档室');
  assert.equal(dict.en['nav.title'], 'Archive Room');
  assert.equal(side.spec.label(), '归档室');
  h.locale.state.active = 'en';
  assert.equal(side.spec.label(), 'Archive Room');
});

test('样式注入可清理、幂等，使用宿主主题变量', () => {
  const { plugin } = loadPlugin();
  function makeDocument() {
    const head = {
      children: [],
      appendChild(node) { node.parentNode = head; head.children.push(node); return node; },
      removeChild(node) { head.children = head.children.filter((item) => item !== node); node.parentNode = null; return node; },
    };
    return {
      head: head,
      createElement(tag) { return { tagName: tag, dataset: {}, textContent: '', parentNode: null }; },
      querySelector(selector) {
        const match = /data-plugin-css="([^"]+)"/.exec(selector);
        if (!match) return null;
        return head.children.find((node) => node.dataset.pluginCss === match[1]) || null;
      },
    };
  }
  const document = makeDocument();
  const h = makeCtx();
  plugin.apply.call(plugin, Object.assign(h.ctx, { document }));
  // apply 的闭包读取全局 document；通过 vm 把 document 注入执行环境更贴近浏览器
  const sandbox = { window: { __ModuleLoader__: { load(definition) { sandbox.definition = definition; } } }, document: document };
  vm.runInNewContext(source, sandbox, { filename: 'client.js' });
  const isolatedPlugin = sandbox.definition.factory(function () { return { createElement: function () {} }; });
  const h2 = makeCtx();
  isolatedPlugin.apply.call(isolatedPlugin, h2.ctx);
  assert.equal(document.head.children.length, 1);
  const tag = document.head.children[0];
  assert.equal(tag.tagName, 'style');
  assert.equal(tag.dataset.plugin, 'dsh-session-archive-room');
  assert.equal(tag.dataset.pluginCss, 'dsh-session-archive-room/archive-room.css');
  assert.ok(tag.textContent.includes('.dsar-root'));
  assert.ok(tag.textContent.includes('--dsw-alias-bg-layer-1'));
  assert.ok(tag.textContent.includes('.dsar-drawer'));
  assert.ok(tag.textContent.includes('@media (max-width:760px)'));
  const stylesEffect = h2.effects.find((entry) => entry.label.includes('styles'));
  assert.ok(stylesEffect, '样式注入 effect 已注册');
  stylesEffect.cleanup();
  assert.equal(document.head.children.length, 0);
  assert.equal(tag.parentNode, null);
});

test('纯函数：相对时间、置信度、状态徽标', () => {
  const { plugin } = loadPlugin();
  const t = plugin.__test;
  const now = 1_700_000_000_000;
  assert.equal(t.formatRelativeTime(0, now), '时间未知');
  assert.equal(t.formatRelativeTime(undefined, now), '时间未知');
  assert.equal(t.formatRelativeTime(now - 10_000, now), '刚刚');
  assert.equal(t.formatRelativeTime(now - 5 * 60_000, now), '5 分钟前');
  assert.equal(t.formatRelativeTime(now - 3 * 3_600_000, now), '3 小时前');
  assert.equal(t.formatRelativeTime(now - 2 * 86_400_000, now), '2 天前');
  assert.match(t.formatRelativeTime(now - 30 * 86_400_000, now), /^\d{1,2}月\d{1,2}日$/);
  assert.match(t.formatRelativeTime(now - 400 * 86_400_000, now), /^\d{4}年\d{1,2}月\d{1,2}日$/);
  assert.equal(t.confidenceText(0.856), '86%');
  assert.equal(t.confidenceText(undefined), '');
  assert.equal(t.confidenceText(2), '');
  assert.equal(t.formatWait(30_000), '30 秒');
  assert.equal(t.formatWait(5 * 60_000), '5 分钟');
  const info = (item) => JSON.parse(JSON.stringify(t.statusInfo(item)));
  assert.deepEqual(info({ status: 'classified', origin: 'user' }), { text: '人工归类', tone: 'business' });
  assert.deepEqual(info({ status: 'classified', origin: 'ai' }), { text: 'AI 归类', tone: 'success' });
  assert.deepEqual(info({ status: 'hint' }), { text: '待确认', tone: 'warn' });
  assert.deepEqual(info({ status: 'inbox' }), { text: '待整理', tone: 'neutral' });
  assert.deepEqual(info({ status: 'held', hold: { reason: 'ignored' } }), { text: '已忽略', tone: 'muted' });
  assert.deepEqual(info({ status: 'held', hold: { reason: 'category-deleted' } }), { text: '分区已删除', tone: 'muted' });
  assert.deepEqual(info({ status: 'failed' }), { text: '分类失败', tone: 'error' });
  assert.deepEqual(info({ status: 'stale' }), { text: '待重新分类', tone: 'warn' });
  assert.deepEqual(info({ status: 'classifying' }), { text: '分类中', tone: 'business' });
  assert.deepEqual(info({ status: 'queued' }), { text: '排队中', tone: 'neutral' });
  assert.deepEqual(info({ status: 'unclassified' }), { text: '未分类', tone: 'muted' });
});

test('纯函数：视角筛选、分区筛选与搜索（标题/工作区/理由/分区名/建议/错误）', () => {
  const { plugin } = loadPlugin();
  const t = plugin.__test;
  const categories = [{ id: 'c1', name: '编程开发', description: '写代码' }, { id: 'c2', name: '生活日常', description: '生活' }];
  const sessions = [
    { id: 's1', title: '修复登录接口', workspace: '工作区甲', status: 'classified', categoryId: 'c1', origin: 'ai', reason: '调试接口', model: 'prov/m', hint: null },
    { id: 's2', title: '周末买菜', workspace: '生活区', status: 'inbox', reason: '信息不足', categoryId: null },
    { id: 's3', title: '论文排版', workspace: '学习区', status: 'hint', categoryId: null, hint: { kind: 'new', newCategory: { name: '学术写作', description: '论文与引用' }, reason: '建议新建分区' } },
    { id: 's4', title: '旅行清单', workspace: '生活区', status: 'hint', categoryId: null, hint: { kind: 'assign', categoryId: 'c2', reason: '可能属于生活' } },
    { id: 's5', title: '失败的会话', workspace: '工作区乙', status: 'failed', failure: { lastError: '模型超时', attempts: 1 }, categoryId: null },
    { id: 's6', title: '被忽略的会话', workspace: '工作区甲', status: 'held', hold: { reason: 'ignored' }, categoryId: null },
  ];
  const ids = (view, query) => t.filterSessions(sessions, { view: view, query: query || '', categories: categories }).map((item) => item.id);
  assert.deepEqual(ids('all'), ['s1', 's2', 's3', 's4', 's5', 's6']);
  assert.deepEqual(ids('hints'), ['s3', 's4']);
  assert.deepEqual(ids('inbox'), ['s2', 's5', 's6']);
  assert.deepEqual(ids('category:c1'), ['s1']);
  assert.deepEqual(ids('category:c2'), []);
  assert.deepEqual(ids('all', '登录'), ['s1']);
  assert.deepEqual(ids('all', '生活区'), ['s2', 's4']);
  assert.deepEqual(ids('all', '编程开发'), ['s1']);
  assert.deepEqual(ids('all', '学术写作'), ['s3']);
  assert.deepEqual(ids('all', '模型超时'), ['s5']);
  assert.deepEqual(ids('all', '已忽略'), ['s6']);
  assert.deepEqual(ids('all', '不存在的词'), []);
  // 空值/非数组安全
  assert.equal(t.filterSessions(null, { view: 'all' }).length, 0);
  assert.deepEqual(Array.from(t.filterSessions(sessions, null)), sessions);
});

test('纯函数：分区拖动/键盘排序', () => {
  const { plugin } = loadPlugin();
  const t = plugin.__test;
  const ids = ['a', 'b', 'c', 'd'];
  assert.deepEqual(t.reorderCategoryIds(ids, 'a', 'c', false), ['b', 'a', 'c', 'd'], '向下拖到 C 前半区');
  assert.deepEqual(t.reorderCategoryIds(ids, 'a', 'c', true), ['b', 'c', 'a', 'd'], '向下拖到 C 后半区');
  assert.deepEqual(t.reorderCategoryIds(ids, 'd', 'b', false), ['a', 'd', 'b', 'c'], '向上拖到 B 前半区');
  assert.deepEqual(t.reorderCategoryIds(ids, 'd', 'b', true), ['a', 'b', 'd', 'c'], '向上拖到 B 后半区');
  assert.equal(t.reorderCategoryIds(ids, 'a', 'a', true), null, '拖到自身不产生变化');
  assert.equal(t.reorderCategoryIds(ids, 'a', 'z', true), null, '未知目标安全忽略');
  assert.equal(t.reorderCategoryIds(['a', 'b', 'c'], 'a', 'b', false), null, '位置没变化时不提交');
  assert.equal(t.reorderCategoryIds(null, 'a', 'b', true), null);
  assert.deepEqual(t.shiftCategoryId(ids, 'b', -1), ['b', 'a', 'c', 'd'], '上移一位');
  assert.deepEqual(t.shiftCategoryId(ids, 'b', 1), ['a', 'c', 'b', 'd'], '下移一位');
  assert.equal(t.shiftCategoryId(ids, 'a', -1), null, '到顶不再移动');
  assert.equal(t.shiftCategoryId(ids, 'd', 1), null, '到底不再移动');
  assert.equal(t.shiftCategoryId(ids, 'missing', 1), null);
  assert.equal(t.shiftCategoryId(ids, 'a', 0), null);
});

test('建议卡片的 key 随建议内容变化，避免刷新后沿用旧编辑状态', () => {
  const { plugin } = loadPlugin();
  const t = plugin.__test;
  const base = { id: 's1', hint: { kind: 'new', newCategory: { name: 'A', description: 'x' }, reason: 'r', confidence: 0.8 } };
  const same = { id: 's1', hint: { kind: 'new', newCategory: { name: 'A', description: 'x' }, reason: 'r', confidence: 0.8 } };
  const changedName = { id: 's1', hint: { kind: 'new', newCategory: { name: 'B', description: 'x' }, reason: 'r', confidence: 0.8 } };
  const changedKind = { id: 's1', hint: { kind: 'assign', categoryId: 'c1', reason: 'r', confidence: 0.8 } };
  assert.equal(t.hintKey(base), t.hintKey(same));
  assert.notEqual(t.hintKey(base), t.hintKey(changedName));
  assert.notEqual(t.hintKey(base), t.hintKey(changedKind));
});

test('同名分区检测：忽略首尾空白、大小写与多余空白', () => {
  const { plugin } = loadPlugin();
  const t = plugin.__test;
  const categories = [{ id: 'c1', name: 'DSH 插件开发' }, { id: 'c2', name: '生活日常' }];
  assert.equal(t.findSameNameCategory(categories, '  dsh   插件开发 ').id, 'c1');
  assert.equal(t.findSameNameCategory(categories, '生活日常').id, 'c2');
  assert.equal(t.findSameNameCategory(categories, '论文研究'), null);
  assert.equal(t.findSameNameCategory(categories, '   '), null);
  assert.equal(t.findSameNameCategory(null, '生活日常'), null);
});

test('摘要预算解析：仅接受 500–30000 的整数', () => {
  const { plugin } = loadPlugin();
  const t = plugin.__test;
  assert.equal(t.parseSummaryBudget('5000'), 5000);
  assert.equal(t.parseSummaryBudget(8000), 8000);
  assert.equal(t.parseSummaryBudget(' 500 '), 500);
  assert.equal(t.parseSummaryBudget('30000'), 30000);
  assert.equal(t.parseSummaryBudget('499'), null);
  assert.equal(t.parseSummaryBudget('30001'), null);
  assert.equal(t.parseSummaryBudget('5000.5'), null);
  assert.equal(t.parseSummaryBudget('abc'), null);
  assert.equal(t.parseSummaryBudget(''), null);
  assert.equal(t.parseSummaryBudget(null), null);
  assert.equal(t.parseSummaryBudget(0), null);
});

test('英文回退：无中文宿主语言时纯函数输出英文，词典键与占位符完全对齐', () => {
  const { plugin } = loadPlugin({ lang: 'en-US' });
  const t = plugin.__test;
  const now = 1_700_000_000_000;
  assert.equal(t.formatRelativeTime(0, now), 'Unknown time');
  assert.equal(t.formatRelativeTime(now - 10_000, now), 'Just now');
  assert.equal(t.formatRelativeTime(now - 5 * 60_000, now), '5 min ago');
  assert.equal(t.formatRelativeTime(now - 3 * 3_600_000, now), '3 hr ago');
  assert.equal(t.formatRelativeTime(now - 2 * 86_400_000, now), '2 d ago');
  assert.match(t.formatRelativeTime(now - 30 * 86_400_000, now), /^[A-Z][a-z]{2} \d{1,2}$/);
  assert.match(t.formatRelativeTime(now - 400 * 86_400_000, now), /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/);
  assert.equal(t.formatWait(30_000), '30 seconds');
  assert.equal(t.formatWait(5 * 60_000), '5 minutes');
  assert.equal(t.formatWait(2 * 3_600_000), '2 hours');
  assert.deepEqual(JSON.parse(JSON.stringify(t.statusInfo({ status: 'classified', origin: 'ai' }))), { text: 'AI classified', tone: 'success' });
  assert.deepEqual(JSON.parse(JSON.stringify(t.statusInfo({ status: 'held', hold: { reason: 'category-deleted' } }))), { text: 'Category deleted', tone: 'muted' });
  assert.equal(t.statusInfo({ status: 'hint' }).text, 'Needs review');

  const zh = t.messages.zh;
  const en = t.messages.en;
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  for (const key of Object.keys(zh)) {
    assert.ok(typeof zh[key] === 'string' && zh[key].trim().length > 0, 'zh 文案非空: ' + key);
    assert.ok(typeof en[key] === 'string' && en[key].trim().length > 0, 'en 文案非空: ' + key);
    assert.ok(!/[\u4e00-\u9fff]/.test(en[key]), '英文文案不含中文: ' + key);
    const placeholders = (text) => Array.from(text.matchAll(/\{(\w+)\}/g)).map((m) => m[1]).sort().join(',');
    assert.equal(placeholders(zh[key]), placeholders(en[key]), '占位符一致: ' + key);
  }
  // 旧数据里的中文手动归类理由也会按当前界面语言显示
  assert.equal(t.localizedReasonText('manual'), 'Manually filed');
  assert.equal(t.localizedReasonText('\u624b\u52a8\u5f52\u7c7b'), 'Manually filed');
  assert.equal(t.localizedReasonText('分类员写的中文理由'), '分类员写的中文理由', 'AI 自由文本原样显示');
});

test('接口请求始终携带 x-dsh-locale，并随宿主语言切换；缺 locale 服务时降级', async () => {
  const calls = [];
  const fetchMock = async (url, init) => {
    calls.push({ url: url, init: init });
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { reached: true } }) };
  };
  const { plugin } = loadPlugin({ lang: 'zh-CN', fetch: fetchMock });
  const h = makeCtx({ locale: makeLocale('en') });
  plugin.apply(h.ctx);
  const t = plugin.__test;
  assert.equal((await t.apiRequest('/state')).reached, true);
  await t.apiRequest('/settings', { method: 'POST', body: { autoClassify: true } });
  await t.apiRequest('/preview', { method: 'POST', body: { sessionId: 's1' } });
  assert.equal(calls.length, 3);
  for (const call of calls) {
    assert.equal(call.init.headers['x-dsh-locale'], 'en');
    assert.ok(call.url.startsWith('/dsh-session-archive-room/'));
  }
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.headers['content-type'], undefined);
  assert.equal(calls[1].init.headers['content-type'], 'application/json');
  assert.equal(calls[1].init.headers['x-dsh-plugin'], 'dsh-session-archive-room');
  h.locale.state.active = 'zh';
  await t.apiRequest('/state');
  assert.equal(calls[3].init.headers['x-dsh-locale'], 'zh');

  // 没有 locale 服务时，用 documentElement.lang 决定语言并继续工作
  const noLocale = { ctx: Object.assign({}, h.ctx), registrations: [], injected: [], effects: [] };
  delete noLocale.ctx.locale;
  noLocale.ctx.slots = h.ctx.slots;
  noLocale.ctx.effect = h.ctx.effect;
  const p2 = loadPlugin({ lang: 'zh-CN', fetch: fetchMock }).plugin;
  p2.apply(noLocale.ctx);
  await p2.__test.apiRequest('/state');
  assert.equal(calls[4].init.headers['x-dsh-locale'], 'zh');
  assert.equal(p2.__test.statusInfo({ status: 'inbox' }).text, '待整理');
});

test('客户端字典之外没有硬编码中文可见文案', () => {
  const start = source.indexOf('const MESSAGES = {');
  const marker = source.indexOf('let localeRuntime = null;');
  assert.ok(start > 0 && marker > start);
  const outside = source.slice(marker)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  assert.ok(!/[\u4e00-\u9fff]/.test(outside), '字典之外不应残留中文字面量');
  assert.ok(source.includes("const LOCALE_HEADER = 'x-dsh-locale';"));
});

test('手动语言偏好覆盖界面与日期格式，但请求头仍上报宿主语言；切回跟随 DSH 恢复', async () => {
  const calls = [];
  const fetchMock = async (url, init) => {
    calls.push({ url: url, init: init });
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { reached: true } }) };
  };
  const { plugin } = loadPlugin({ lang: 'zh-CN', fetch: fetchMock });
  const h = makeCtx({ locale: makeLocale('zh') });
  plugin.apply(h.ctx);
  const t = plugin.__test;
  assert.equal(t.translate('nav.title'), '归档室');
  assert.equal(t.applyLanguagePreference('en'), 'en');
  assert.equal(t.translate('nav.title'), 'Archive Room');
  assert.equal(t.translate('settings.languageLabel'), 'Interface language');
  assert.equal(t.translate('settings.languageZh'), 'Chinese');
  assert.equal(t.statusInfo({ status: 'inbox' }).text, 'Unsorted');
  assert.equal(t.formatRelativeTime(Date.UTC(2026, 0, 15, 12), Date.UTC(2026, 1, 20, 12)), 'Jan 15', '手动英文时日期也用英文格式');
  await t.apiRequest('/state');
  assert.equal(calls[0].init.headers['x-dsh-locale'], 'zh', '请求头仍上报宿主中文，由服务端按手动偏好回应');
  assert.equal(t.formatRelativeTime(Date.now(), Date.now()), 'Just now');

  assert.equal(t.applyLanguagePreference('zh'), 'zh');
  assert.equal(t.translate('nav.title'), '归档室');
  assert.equal(t.applyLanguagePreference('fr'), 'auto', '未知偏好回退跟随 DSH');
  assert.equal(t.translate('nav.title'), '归档室');

  t.applyLanguagePreference('en');
  h.locale.state.active = 'en';
  assert.equal(t.translate('nav.title'), 'Archive Room', '手动 English 下宿主切换不影响显示');
  t.applyLanguagePreference('auto');
  assert.equal(t.translate('nav.title'), 'Archive Room', '跟随 DSH 时随宿主英文');
  h.locale.state.active = 'zh';
  assert.equal(t.formatRelativeTime(Date.UTC(2026, 0, 15, 12), Date.UTC(2026, 1, 20, 12)), '1月15日');
  await t.apiRequest('/state');
  assert.equal(calls[1].init.headers['x-dsh-locale'], 'zh');
});

test('设置弹窗：保持常规高度，标题与保存栏固定，模型只用一个下拉框', () => {
  const { plugin } = loadPlugin();
  const h = makeCtx({ locale: makeLocale('zh') });
  plugin.apply(h.ctx);
  const t = plugin.__test;
  const tree = t.SettingsModal({
    prefs: { autoClassify: false, classifyMode: 'summary', summaryBudget: 5000, model: '', language: 'zh' },
    models: { loading: false, list: [{ id: 'provider/default-model', isDefault: true }, { id: 'provider/other', isDefault: false }], error: '' },
    onLoadModels: function () {}, onClose: function () {}, onSaved: function () {},
  });
  assert.equal(tree.props.className, 'dsar-modalSettings', '设置弹窗使用独立布局，不改其他弹窗的滚动方式');
  assert.ok(tree.props.children.length >= 2);
  const form = tree.props.children[1];
  assert.equal(form.props.className, 'dsar-formLayout');
  const scroll = form.props.children[0];
  const bottom = form.props.children[1];
  assert.equal(scroll.props.className, 'dsar-formScroll');
  assert.equal(bottom.props.className, 'dsar-formBottom');
  function contains(node, predicate) {
    if (!node || typeof node !== 'object') return false;
    if (predicate(node)) return true;
    const kids = node.props && node.props.children;
    return Array.isArray(kids) ? kids.some(function (child) { return contains(child, predicate); }) : contains(kids, predicate);
  }
  assert.ok(contains(scroll, function (node) { return node.props && node.props.id === 'dsar-language'; }), '语言选择在可滚动正文内');
  assert.ok(contains(bottom, function (node) { return node.props && node.props.className === 'dsar-modalFoot'; }), '取消与保存按钮在固定底栏内');
  assert.ok(!contains(scroll, function (node) { return node.props && node.props.className === 'dsar-modalFoot'; }), '保存按钮不随正文滚走');
  assert.ok(contains(scroll, function (node) { return node.props && node.props.id === 'dsar-model-select'; }), '模型选择是一个下拉框');
  const modelSelects = [];
  (function collect(node) {
    if (!node || typeof node !== 'object') return;
    if (node.props && node.props.id === 'dsar-model-select') modelSelects.push(node);
    const kids = node.props && node.props.children;
    if (Array.isArray(kids)) kids.forEach(collect); else collect(kids);
  })(scroll);
  assert.equal(modelSelects.length, 1);
  const modelOptions = [];
  modelSelects[0].props.children.filter(Boolean).forEach(function (child) { if (Array.isArray(child)) modelOptions.push(...child); else modelOptions.push(child); });
  assert.deepEqual(modelOptions.map(function (option) { return option.props.value; }), ['', 'provider/default-model', 'provider/other']);
  assert.ok(modelOptions[1].props.children.includes('（宿主默认）'));
  assert.ok(!contains(scroll, function (node) { return node.props && node.props.id === 'dsar-model-input'; }), '不再使用文本输入');
  assert.ok(!contains(scroll, function (node) { return node.props && typeof node.props.className === 'string' && node.props.className.indexOf('dsar-modelChip') >= 0; }), '不再常驻显示模型快捷列表');
  const source = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
  assert.ok(source.includes('.dsar-modalSettings{overflow:hidden;padding-bottom:0}'), '不再强制撑满宿主高度，沿用普通弹窗最大高度');
  assert.ok(!source.includes('.dsar-modalSettings{max-height:100%'));
  assert.ok(source.includes('.dsar-formScroll{display:flex;flex-direction:column;gap:11px;flex:1 1 auto;min-height:0;overflow-y:auto'));
  assert.ok(source.includes('.dsar-formBottom{flex:none;'));
  assert.ok(source.includes('.dsar-modalSettings .dsar-fieldLabel{font-size:13px}'));
  assert.ok(source.includes('.dsar-modalSettings .dsar-fieldHint{font-size:12px;line-height:1.6}'));
  assert.ok(!source.includes('dsar-modelChips'));
});

test('分区导航去掉拖拽手柄和提示，整行仍可鼠标拖动，分类按钮可用方向键排序', () => {
  const { plugin } = loadPlugin();
  const h = makeCtx({ locale: makeLocale('zh') });
  plugin.apply(h.ctx);
  const source = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
  assert.ok(!source.includes('dsar-dragHandle'), '不再显示 ⋮⋮ 拖动手柄');
  assert.ok(!source.includes("'main.dragHint'"), '不再显示拖动提示');
  assert.ok(!source.includes('拖动 ⋮⋮ 调整分区顺序'));
  assert.ok(!source.includes('dsar-sideHint'), '提示样式一并清理');
  assert.ok(source.includes('draggable: canReorder'), '分区行仍可整行拖动');
  assert.ok(source.includes("onKeyDown: canReorder ? function (event) {"), '分类按钮保留方向键排序');
  assert.equal(plugin.__test.messages.zh['main.dragHint'], undefined);
  assert.equal(plugin.__test.messages.en['main.dragCategoryTitle'], undefined);
});
