import test from 'node:test';
import assert from 'node:assert/strict';
import { callArchiveModel, collectModelStream, listAvailableModels, resolveModelTarget } from '../lib/llm.mjs';
import { ArchiveError } from '../lib/errors.mjs';

async function* chunks(list) { for (const item of list) yield item; }

test('model target follows explicit provider/model or the host default', () => {
  assert.deepEqual(resolveModelTarget('', { provider: 'p1', model: 'm1' }), { provider: 'p1', model: 'm1' });
  assert.deepEqual(resolveModelTarget('dsh-opencode-go/deepseek-v4.1-flash', { provider: 'p1', model: 'm1' }), { provider: 'dsh-opencode-go', model: 'deepseek-v4.1-flash' });
  assert.deepEqual(resolveModelTarget('openrouter/org/model', null), { provider: 'openrouter', model: 'org/model' });
  assert.throws(() => resolveModelTarget('', null), (error) => error.code === 'MODEL_NOT_CONFIGURED');
  assert.throws(() => resolveModelTarget('bad', null), (error) => error.code === 'INVALID_MODEL');
});

test('stream collector tolerates deltas, text chunks and block ends', async () => {
  const a = await collectModelStream(chunks([
    { type: 'text-delta', text: '你' }, { type: 'text-chunks', texts: ['好', '，'] },
    { chunk: { type: 'text-delta', text: '世界' } }, { type: 'usage', usage: { totalTokens: 9 } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]));
  assert.equal(a.text, '你好，世界');
  assert.equal(a.finishKind, 'stop');
  assert.deepEqual(a.usage, { totalTokens: 9 });
  const b = await collectModelStream(chunks([
    { type: 'block-end', index: 0, block: { type: 'text', text: '块一' } },
    { type: 'block-end', index: 1, block: { type: 'text', text: '块二' } },
    { type: 'finish', reason: { kind: 'error', failure: { message: '额度不足' } } },
  ]));
  assert.equal(b.text, '块一\n块二');
  assert.equal(b.finishKind, 'error');
  assert.equal(b.failure.message, '额度不足');
});

test('callArchiveModel sends a purpose-tagged independent request and returns text', async () => {
  let seen = null;
  const llm = {
    listProviders: () => [{ id: 'p1' }],
    stream: (opts) => {
      seen = opts;
      return chunks([{ type: 'text-delta', text: '{"action":"inbox","confidence":0.5,"reason":"暂不归类"}' }, { type: 'finish', reason: { kind: 'stop' } }]);
    },
  };
  const ctx = { get: (name) => name === 'llm' ? llm : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'p1', model: 'm1' }) } : null };
  const result = await callArchiveModel({ ctx, preference: '', system: 'SYS', user: 'USER' });
  assert.equal(result.provider, 'p1');
  assert.equal(result.model, 'm1');
  assert.equal(result.finishKind, 'stop');
  assert.match(result.text, /暂不归类/);
  assert.equal(seen.sessionId, 'dsh-session-archive-room:classifier');
  assert.equal(seen.purpose, 'session-archive-classification');
  assert.equal(seen.system, 'SYS');
  assert.equal(seen.maxTokens, 700);
  assert.equal(seen.messages[0].content[0].text, 'USER');
  assert.equal(seen.reasoningEffort, 'low');
});

test('callArchiveModel reports missing channels and truncated outputs without silent fallback', async () => {
  const missingCtx = { get: () => null };
  await assert.rejects(() => callArchiveModel({ ctx: missingCtx, user: 'x' }), (error) => error.code === 'MODEL_UNAVAILABLE');
  const llm = {
    listProviders: () => [{ id: 'p1' }],
    stream: () => chunks([{ type: 'text-delta', text: '{"action":' }, { type: 'finish', reason: { kind: 'max-tokens' } }]),
  };
  const ctx = { get: (name) => name === 'llm' ? llm : { currentSelection: () => ({ provider: 'p1', model: 'm1' }) } };
  await assert.rejects(() => callArchiveModel({ ctx, user: 'x' }), (error) => error.code === 'MODEL_OUTPUT_TRUNCATED');
  const emptyProviders = { listProviders: () => [] };
  await assert.rejects(() => callArchiveModel({ ctx: { get: (name) => name === 'llm' ? emptyProviders : { currentSelection: () => ({ provider: 'not-ready', model: 'm' }) } }, user: 'x', timeoutMs: 5000 }), (error) => ['MODEL_UNAVAILABLE', 'MODEL_TIMEOUT'].includes(error.code));
});

test('callArchiveModel falls back when reasoningEffort is rejected', async () => {
  const calls = [];
  const llm = {
    listProviders: () => [{ id: 'p1' }],
    stream: (opts) => {
      calls.push(opts);
      if ('reasoningEffort' in opts) throw new Error('unsupported reasoningEffort');
      return chunks([{ type: 'text-delta', text: 'ok' }, { type: 'finish', reason: { kind: 'stop' } }]);
    },
  };
  const ctx = { get: (name) => name === 'llm' ? llm : { currentSelection: () => ({ provider: 'p1', model: 'm1' }) } };
  const result = await callArchiveModel({ ctx, user: 'x' });
  assert.equal(result.text, 'ok');
  assert.equal(calls.length, 2);
  assert.equal('reasoningEffort' in calls[1], false);
});

test('listAvailableModels collects default and provider models without throwing', async () => {
  const ctx = { get: (name) => name === 'agentDefaultModel'
    ? { currentSelection: () => ({ provider: 'p1', model: 'm1' }) }
    : { listProviders: () => [{ id: 'p1', name: '提供方' }, { id: 'p2' }], listModels: async (id) => id === 'p1' ? [{ id: 'm1', name: '模型一' }, { id: 'm2' }] : { then: () => { throw new Error('bad catalog'); } } } };
  const models = await listAvailableModels(ctx);
  assert.deepEqual(models.map((item) => item.id), ['p1/m1', 'p1/m2']);
  assert.equal(models[0].isDefault, true);
  assert.deepEqual(await listAvailableModels({ get: () => null }), []);
});

test('listAvailableModels 的默认项标签随 locale 切换', async () => {
  const ctx = { get: (name) => name === 'agentDefaultModel'
    ? { currentSelection: () => ({ provider: 'p1', model: 'm1' }) }
    : { listProviders: () => [{ id: 'p1', name: '提供方' }], listModels: async () => [{ id: 'm1', name: '模型一' }, { id: 'm2', name: '模型二' }] } };
  const zh = await listAvailableModels(ctx);
  const en = await listAvailableModels(ctx, 'en-US');
  const zhDefault = zh.find((item) => item.id === 'p1/m1');
  const enDefault = en.find((item) => item.id === 'p1/m1');
  assert.equal(zhDefault.isDefault, true);
  assert.equal(enDefault.isDefault, true);
  assert.equal(zhDefault.label, '当前默认：p1/m1');
  assert.equal(enDefault.label, 'Current default: p1/m1');
  assert.equal(zh.find((item) => item.id === 'p1/m2').label, '提供方 · 模型二');
  assert.equal(en.find((item) => item.id === 'p1/m2').label, '提供方 · 模型二', '宿主提供的名称不属于插件文案，原样保留');
});
