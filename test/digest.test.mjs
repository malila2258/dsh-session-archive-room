import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDigest, buildPreview, extractConversation, normalizeTitle } from '../lib/digest.mjs';

const user = (text, source = { kind: 'user' }, extra = []) => ({
  type: 'user/message', time: 1000, seq: 1,
  data: { source, content: [{ type: 'text', text }, ...extra] },
});
const assistant = (text, extra = []) => ({
  type: 'assistant/message', time: 2000, seq: 2,
  data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text }, ...extra] }, stream: [] },
});

test('extractConversation keeps only real human and assistant text', () => {
  const events = [
    user('帮我看这个插件', { kind: 'user' }, [{ type: 'image', url: 'x' }]),
    user('系统注入内容', { kind: 'injected' }),
    assistant('先读代码', [{ type: 'reasoning', text: '思考' }, { type: 'tool-call', name: 'read', arguments: '{}' }]),
    { type: 'tool/result', time: 2500, data: { message: { content: [{ type: 'text', text: '工具输出' }] } } },
    { type: 'system/message', time: 2600, data: { message: { content: [{ type: 'text', text: '系统' }] } } },
    assistant('   '),
    assistant('结论是 A'),
  ];
  const turns = extractConversation(events);
  assert.deepEqual(turns.map((turn) => [turn.role, turn.text]), [['user', '帮我看这个插件'], ['assistant', '先读代码'], ['assistant', '结论是 A']]);
});

test('digest is deterministic and fingerprint ignores title changes', () => {
  const events = [user('第一条'), assistant('回答一'), user('第二条'), assistant('回答二')];
  const a = buildDigest(events, { title: '旧标题' });
  const b = buildDigest(events, { title: '新标题' });
  assert.equal(a.fingerprint, b.fingerprint);
  assert.match(a.digestText, /【用户】\n第一条/);
  assert.match(a.digestText, /【助手】\n回答二/);
  const c = buildDigest([...events, user('第三条')], { title: '新标题' });
  assert.notEqual(c.fingerprint, a.fingerprint);
});

test('digest truncates long histories while keeping first user message and latest turns', () => {
  const events = [];
  for (let index = 0; index < 40; index += 1) events.push(user('用户消息' + index + ' ' + '甲'.repeat(500)));
  const meta = buildDigest(events, { title: '' });
  assert.equal(meta.truncated, true);
  assert.ok(Array.from(meta.digestText).length <= 5300);
  assert.match(meta.digestText, /用户消息0 /);
  assert.match(meta.digestText, /用户消息39 /);
  assert.match(meta.digestText, /中间有较早消息未纳入摘要/);
  assert.equal(meta.fallbackTitle.startsWith('用户消息0'), true);
  assert.equal(Array.from(meta.fallbackTitle).length <= 40, true);
});

test('empty conversation yields an empty stable digest', () => {
  const meta = buildDigest([], { title: '无内容' });
  assert.equal(meta.turns, 0);
  assert.equal(meta.digestText, '');
  assert.equal(meta.fingerprint.length, 64);
  assert.equal(meta.fallbackTitle, '无内容');
  assert.equal(normalizeTitle('  a  b  '), 'a b');
});

test('preview keeps latest messages and marks truncation', () => {
  const events = [];
  for (let index = 0; index < 50; index += 1) events.push(index % 2 === 0 ? user('问题' + index + ' ' + '字'.repeat(120)) : assistant('回答' + index + ' ' + '词'.repeat(120)));
  const preview = buildPreview(events, { maxMessages: 6, maxChars: 900, maxMessage: 500 });
  assert.equal(preview.totalMessages, 50);
  assert.equal(preview.truncated, true);
  assert.ok(preview.messages.length <= 6);
  assert.equal(preview.messages[preview.messages.length - 1].text.includes('回答49'), true);
  assert.equal(preview.messages.some((m) => m.text.includes('问题0 ')), false);
  const clipped = buildPreview([user('长'.repeat(100))], { maxMessage: 20, maxChars: 500 });
  assert.equal(clipped.truncated, true);
  assert.ok(clipped.messages[0].text.endsWith('…'));
  const hidden = buildPreview([user('工具调用'), { type: 'tool/result', data: { message: { content: [{ type: 'text', text: '不要显示' }] } } }]);
  assert.deepEqual(hidden.messages.map((m) => m.text), ['工具调用']);
});

test('digest budget is adjustable and never affects the content fingerprint', () => {
  const events = [];
  for (let index = 0; index < 30; index += 1) events.push(user('问题' + index + ' ' + '甲'.repeat(200)));
  const small = buildDigest(events, { budget: 800 });
  const medium = buildDigest(events, { budget: 3000 });
  const large = buildDigest(events, { title: '另一个标题', budget: 12000 });
  assert.equal(small.budget, 800);
  assert.equal(medium.budget, 3000);
  assert.equal(large.budget, 12000);
  assert.equal(small.fingerprint, medium.fingerprint, '预算变化不改变内容指纹');
  assert.equal(medium.fingerprint, large.fingerprint, '标题与预算都不改变内容指纹');
  assert.ok(Array.from(small.digestText).length <= 950);
  assert.ok(Array.from(medium.digestText).length <= 3200);
  assert.ok(Array.from(large.digestText).length > Array.from(medium.digestText).length);
  assert.match(small.digestText, /问题0 /);
  assert.match(small.digestText, /问题29 /);
  assert.equal(small.truncated, true);
  assert.equal(large.turns, 30);
  // 下界预算仍产出有界摘要；越界值做防御性夹取
  const tiny = buildDigest(events, { budget: 500 });
  assert.equal(tiny.budget, 500);
  assert.ok(Array.from(tiny.digestText).length <= 620);
  assert.equal(buildDigest(events, { budget: 1 }).budget, 500);
  assert.equal(buildDigest(events, { budget: 999999 }).budget, 30000);
});
test('英文摘要标签与截断标记随 locale 切换，内容指纹跨语言不变', () => {
  const events = [user('first question ' + 'x'.repeat(300)), user('second question ' + 'y'.repeat(300)), user('third question ' + 'z'.repeat(300)), assistant('final answer')];
  const zh = buildDigest(events, { title: 'T', budget: 800 });
  const en = buildDigest(events, { title: 'T', budget: 800, locale: 'en' });
  const enUS = buildDigest(events, { title: 'T', budget: 800, locale: 'en-US' });
  const fr = buildDigest(events, { title: 'T', budget: 800, locale: 'fr' });
  assert.equal(zh.fingerprint, en.fingerprint);
  assert.equal(en.fingerprint, enUS.fingerprint);
  assert.equal(en.fingerprint, fr.fingerprint);
  assert.match(zh.digestText, /【用户】/);
  assert.match(zh.digestText, /【助手】/);
  assert.match(zh.digestText, /〔中间有较早消息未纳入摘要〕/);
  assert.match(zh.digestText, /〔以上为有界摘要，部分内容已省略或截断〕/);
  assert.match(en.digestText, /^\[User\]\nfirst question/m);
  assert.match(en.digestText, /\[User\]/);
  assert.match(en.digestText, /\[Assistant\]\nfinal answer/);
  assert.match(en.digestText, /\(Earlier messages not included in this digest\)/);
  assert.match(en.digestText, /\(Bounded digest: some content was omitted or truncated\)/);
  assert.ok(!/[【】〔〕]/.test(en.digestText));
  assert.ok(!/[\u4e00-\u9fff]/.test(en.digestText));
  assert.equal(enUS.digestText, en.digestText);
  assert.equal(fr.digestText, en.digestText);

  // 短英文摘要：只换角色标签，不加截断标记
  const short = buildDigest([user('hello'), assistant('hi')], { title: '', locale: 'en' });
  assert.equal(short.truncated, false);
  assert.equal(short.digestText, '[User]\nhello\n\n[Assistant]\nhi');
  assert.equal(short.fingerprint, buildDigest([user('hello'), assistant('hi')], { locale: 'zh' }).fingerprint);
  // 默认（不传 locale）仍是中文
  assert.match(buildDigest([user('hello')], { title: '' }).digestText, /^【用户】/);
  // 截断单条消息的英文摘要仍带截断标记
  const clipped = buildDigest([user('word '.repeat(250))], { title: '', locale: 'en', budget: 500 });
  assert.equal(clipped.truncated, true);
  assert.match(clipped.digestText, /\(Bounded digest:/);
  assert.ok(!/[\u4e00-\u9fff]/.test(clipped.digestText));
});
