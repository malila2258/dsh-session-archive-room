import test from 'node:test';
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ArchiveStore } from '../lib/store.mjs';
import { ArchiveError } from '../lib/errors.mjs';
import { formatIssue, localizeError } from '../lib/i18n.mjs';
import {
  categoryNameKey, emptyState, normalizeCategoryName, normalizeModelRef, normalizeState, validateCategoryDescription,
  validateCategoryName,
} from '../lib/state.mjs';

const freshDir = () => mkdtemp(join(tmpdir(), 'dsh-archive-room-store-'));

const category = (id, name = '插件开发') => ({
  id, name, description: '和 DSH 插件、脚本相关的工作', createdBy: 'user', createdAt: 100, updatedAt: 100,
});

test('state defaults and normalization', () => {
  const empty = emptyState();
  assert.equal(empty.version, 1);
  assert.equal(empty.preferences.autoClassify, false, 'AI 分类默认关闭');
  assert.equal(empty.preferences.model, '');
  assert.equal(empty.preferences.classifyMode, 'summary');
  assert.equal(empty.preferences.summaryBudget, 5000);
  const normalized = normalizeState({ ...empty, unknownTop: 123, categories: [category('c1')] });
  assert.equal(normalized.categories.length, 1);
  assert.equal('unknownTop' in normalized, false);
  assert.equal(normalized.categories[0].name, '插件开发');
  assert.equal(categoryNameKey('  DSH  插件 '), 'dsh 插件');
  assert.equal(normalizeCategoryName('  a\t\nb  '), 'a b');
  assert.equal(normalizeModelRef(''), '');
  assert.equal(normalizeModelRef(' dsh-opencode-go/deepseek-v4.1-flash '), 'dsh-opencode-go/deepseek-v4.1-flash');
});

const throwsStateIssue = (fn, zhPattern, enPattern) => assert.throws(fn, (error) => {
  assert.ok(error instanceof ArchiveError);
  assert.match(localizeError('zh', error), zhPattern);
  if (enPattern) assert.match(localizeError('en', error), enPattern);
  return true;
});

test('state rejects malformed structures instead of silently accepting', () => {
  const base = emptyState();
  assert.throws(() => normalizeState(null), ArchiveError);
  throwsStateIssue(() => normalizeState({ ...base, version: 2 }), /不支持的版本/, /unsupported version/);
  throwsStateIssue(() => normalizeState({ ...base, categories: [category('c1'), category('c2', '插件开发')] }), /重复的分区名称/, /duplicate category name/);
  throwsStateIssue(() => normalizeState({ ...base, categories: [{ ...category('c1'), createdBy: 'robot' }] }), /createdBy/);
  throwsStateIssue(() => normalizeState({ ...base, categories: [{ ...category('c1'), name: 'x' }] }), /2–48/, /2–48/);
  throwsStateIssue(() => normalizeState({ ...base, assignments: { s: { categoryId: 'c1', origin: 'ai', fingerprint: 'f', assignedAt: 1, confidence: 2 } } }), /confidence/);
  throwsStateIssue(() => normalizeState({ ...base, preferences: { autoClassify: 'yes' } }), /autoClassify/);
  throwsStateIssue(() => normalizeState({ ...base, preferences: { model: 'no-slash' } }), /provider\/model/, /provider\/model/);
  throwsStateIssue(() => normalizeState({ ...base, preferences: { classifyMode: 'bogus' } }), /分类依据/, /Classification input/);
  throwsStateIssue(() => normalizeState({ ...base, preferences: { summaryBudget: 499 } }), /摘要预算/, /Summary budget/);
  throwsStateIssue(() => normalizeState({ ...base, preferences: { summaryBudget: 30001 } }), /摘要预算/, /Summary budget/);
  // 旧版本状态文件没有新字段：分别回落默认值，不影响已有数据
  const legacy = normalizeState({ version: 1, categories: [], assignments: {}, hints: {}, holds: {}, failures: {}, preferences: { autoClassify: true, model: '' } });
  assert.equal(legacy.preferences.autoClassify, true);
  assert.equal(legacy.preferences.classifyMode, 'summary');
  assert.equal(legacy.preferences.summaryBudget, 5000);
  const tuned = normalizeState({ ...base, preferences: { autoClassify: false, model: '', classifyMode: 'title', summaryBudget: 30000 } });
  assert.equal(tuned.preferences.classifyMode, 'title');
  assert.equal(tuned.preferences.summaryBudget, 30000);
  throwsStateIssue(() => validateCategoryName('a/b'), /斜杠/, /slashes/);
  throwsStateIssue(() => validateCategoryDescription('  '), /范围说明/, /scope description/);
});

test('store persists atomically with backup and reloads', async () => {
  const dir = await freshDir();
  try {
    const store = new ArchiveStore({ dir });
    let health = await store.init();
    assert.equal(health.readOnly, false);
    await store.update((state) => { state.categories.push(category('c1')); });
    await store.update((state) => { state.categories[0].name = '插件维护'; state.categories[0].updatedAt = 200; });
    const raw = JSON.parse(await readFile(join(dir, 'state.json'), 'utf8'));
    assert.equal(raw.categories[0].name, '插件维护');
    const backup = JSON.parse(await readFile(join(dir, 'state.json.bak'), 'utf8'));
    assert.equal(backup.categories[0].name, '插件开发');
    if (process.platform !== 'win32') {
      assert.equal(statSync(join(dir, 'state.json')).mode & 0o777, 0o600, '状态文件只对当前用户可读写');
    }
    const reloaded = new ArchiveStore({ dir });
    health = await reloaded.init();
    assert.equal(health.recoveredFromBackup, false);
    assert.equal(reloaded.read().categories[0].name, '插件维护');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('concurrent updates serialize without losing writes', async () => {
  const dir = await freshDir();
  try {
    const store = new ArchiveStore({ dir });
    await store.init();
    await Promise.all(Array.from({ length: 8 }, (_, index) => store.update((state) => {
      state.categories.push(category('c' + index, '分区' + index));
    })));
    const onDisk = JSON.parse(await readFile(join(dir, 'state.json'), 'utf8'));
    assert.deepEqual(onDisk.categories.map((item) => item.id).sort(), ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('corrupt primary recovers from backup and first save does not overwrite good backup', async () => {
  const dir = await freshDir();
  try {
    const store = new ArchiveStore({ dir });
    await store.init();
    await store.update((state) => { state.categories.push(category('c1', '甲区')); });
    await store.update((state) => { state.categories.push(category('c2', '乙区')); });
    const goodBackup = await readFile(join(dir, 'state.json.bak'), 'utf8');
    await writeFile(join(dir, 'state.json'), '{ broken', 'utf8');
    const recovered = new ArchiveStore({ dir });
    const health = await recovered.init();
    assert.equal(health.readOnly, false);
    assert.equal(health.recoveredFromBackup, true);
    assert.deepEqual(recovered.read().categories.map((item) => item.name), ['甲区']);
    await recovered.update((state) => { state.categories.push(category('c3', '丙区')); });
    assert.equal(await readFile(join(dir, 'state.json.bak'), 'utf8'), goodBackup);
    const raw = JSON.parse(await readFile(join(dir, 'state.json'), 'utf8'));
    assert.deepEqual(raw.categories.map((item) => item.name), ['甲区', '丙区']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('both files corrupt enters read-only protection and never overwrites disk', async () => {
  const dir = await freshDir();
  try {
    await writeFile(join(dir, 'state.json'), 'broken primary', 'utf8');
    await writeFile(join(dir, 'state.json.bak'), 'broken backup', 'utf8');
    const store = new ArchiveStore({ dir });
    const health = await store.init();
    assert.equal(health.ok, false);
    assert.equal(health.readOnly, true);
    assert.match(formatIssue('zh', health.issue), /主状态文件与备份都不可用/);
    assert.match(formatIssue('en', health.issue), /Neither the primary state file nor its backup is usable/i);
    await assert.rejects(() => store.update((state) => { state.preferences.autoClassify = false; }), (error) => error.code === 'STORE_READ_ONLY');
    assert.equal(await readFile(join(dir, 'state.json'), 'utf8'), 'broken primary');
    assert.equal(await readFile(join(dir, 'state.json.bak'), 'utf8'), 'broken backup');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('missing primary with a valid backup is recovered', async () => {
  const dir = await freshDir();
  try {
    const store = new ArchiveStore({ dir });
    await store.init();
    await store.update((state) => { state.categories.push(category('c1')); });
    await writeFile(join(dir, 'state.json.bak'), JSON.stringify({ ...emptyState(), categories: [category('c9', '备份区')] }), 'utf8');
    await rm(join(dir, 'state.json'));
    const recovered = new ArchiveStore({ dir });
    const health = await recovered.init();
    assert.equal(health.recoveredFromBackup, true);
    assert.equal(recovered.read().categories[0].name, '备份区');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('state rejects prototype-polluting keys in session maps', () => {
  const poisoned = JSON.parse('{"version":1,"categories":[],"assignments":{"__proto__":{"categoryId":"c1","origin":"ai","fingerprint":"f","assignedAt":1}}}');
  throwsStateIssue(() => normalizeState(poisoned), /非法键/, /unsafe key/);
  const viaConstructor = emptyState();
  viaConstructor.assignments.constructor = { categoryId: 'c1', origin: 'ai', fingerprint: 'f', assignedAt: 1 };
  throwsStateIssue(() => normalizeState(viaConstructor), /非法键/, /unsafe key/);
  const legit = emptyState();
  legit.assignments['constructor-1'] = { categoryId: 'c1', origin: 'ai', fingerprint: 'f', assignedAt: 1 };
  assert.equal(normalizeState(legit).assignments['constructor-1'].categoryId, 'c1');
});
test('preferences.locale：旧状态默认 zh，en 保留，非法拒绝；分区名上限 48、说明上限 240', () => {
  const base = emptyState();
  assert.equal(base.preferences.locale, 'zh');
  const legacy = normalizeState({ ...base, preferences: { autoClassify: true, model: '' } });
  assert.equal(legacy.preferences.locale, 'zh', '旧状态缺 locale 时回落 zh');
  assert.equal(legacy.preferences.autoClassify, true);
  const en = normalizeState({ ...base, preferences: { autoClassify: true, model: 'prov/x', classifyMode: 'title', summaryBudget: 8000, locale: 'en' } });
  assert.equal(en.preferences.locale, 'en');
  assert.equal(en.preferences.classifyMode, 'title');
  throwsStateIssue(() => normalizeState({ ...base, preferences: { locale: 'fr' } }), /只能是 zh 或 en/, /must be zh or en/);
  throwsStateIssue(() => normalizeState({ ...base, preferences: { locale: 'ZH' } }), /只能是 zh 或 en/, /must be zh or en/);
  throwsStateIssue(() => normalizeState({ ...base, preferences: { locale: null } }), /只能是 zh 或 en/, /must be zh or en/);

  const name48 = '名'.repeat(48);
  const desc240 = '说'.repeat(240);
  assert.equal(validateCategoryName(name48), name48);
  assert.equal(validateCategoryDescription(desc240), desc240);
  // 正好 24/120 的旧上限之上也能接受，且经 normalizeState 完整保留
  const big = normalizeState({ ...base, categories: [{ id: 'c1', name: name48, description: desc240, createdBy: 'ai', createdAt: 1, updatedAt: 1 }] });
  assert.equal(big.categories[0].name, name48);
  assert.equal(big.categories[0].description, desc240);
  throwsStateIssue(() => validateCategoryName('名'.repeat(49)), /2–48/, /2–48/);
  throwsStateIssue(() => normalizeState({ ...base, categories: [{ id: 'c1', name: '名'.repeat(49), description: '说明', createdBy: 'ai', createdAt: 1, updatedAt: 1 }] }), /2–48/, /2–48/);
  throwsStateIssue(() => validateCategoryDescription('说'.repeat(241)), /240/, /240/);
  throwsStateIssue(() => normalizeState({ ...base, categories: [{ id: 'c1', name: '合法名称', description: '说'.repeat(241), createdBy: 'ai', createdAt: 1, updatedAt: 1 }] }), /不能超过 240/, /exceed 240/);
});

test('preferences.language：旧状态缺省 auto，保留手动选择，非法值拒绝', () => {
  const base = emptyState();
  assert.equal(base.preferences.language, 'auto');
  const legacy = normalizeState({ ...base, preferences: { autoClassify: true, model: 'prov/x', classifyMode: 'summary', summaryBudget: 5000, locale: 'en' } });
  assert.equal(legacy.preferences.language, 'auto', '旧状态缺 language 按 auto 跟随宿主');
  assert.equal(legacy.preferences.locale, 'en');
  for (const language of ['auto', 'zh', 'en']) {
    const normalized = normalizeState({ ...base, preferences: { language, locale: 'zh' } });
    assert.equal(normalized.preferences.language, language);
  }
  throwsStateIssue(() => normalizeState({ ...base, preferences: { language: 'fr' } }), /preferences\.language 只能是 auto、zh 或 en/, /preferences\.language must be auto, zh, or en/);
  throwsStateIssue(() => normalizeState({ ...base, preferences: { language: null } }), /只能是 auto、zh 或 en/, /must be auto, zh, or en/);
  throwsStateIssue(() => normalizeState({ ...base, preferences: { language: 'zh ' } }), /只能是 auto、zh 或 en/, /must be auto, zh, or en/);
});
