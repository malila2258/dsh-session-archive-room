import test from 'node:test';
import assert from 'node:assert/strict';
import { SERVER_MESSAGES, formatIssue, localizeError, normalizeLocale, translate } from '../lib/i18n.mjs';
import { ArchiveError } from '../lib/errors.mjs';

test('normalizeLocale：zh 开头为中文，其余一律英文', () => {
  for (const value of ['zh', 'zh-CN', 'ZH-hans', ' zh-TW ', 'zh_CN']) assert.equal(normalizeLocale(value), 'zh', String(value));
  for (const value of ['en', 'en-US', 'EN', 'fr', 'ja-JP', 'de', '', '   ', null, undefined, 42, {}]) assert.equal(normalizeLocale(value), 'en', String(value));
});

test('SERVER_MESSAGES：中英键集合一致、文案非空、占位符一致、英文不含中文', () => {
  const zh = SERVER_MESSAGES.zh;
  const en = SERVER_MESSAGES.en;
  const zhKeys = Object.keys(zh).sort();
  const enKeys = Object.keys(en).sort();
  assert.deepEqual(zhKeys, enKeys);
  assert.ok(zhKeys.length >= 100);
  const placeholders = (text) => Array.from(text.matchAll(/\{(\w+)\}/g)).map((match) => match[1]).sort().join(',');
  for (const key of zhKeys) {
    assert.ok(typeof zh[key] === 'string' && zh[key].trim().length > 0, '中文文案非空: ' + key);
    assert.ok(typeof en[key] === 'string' && en[key].trim().length > 0, '英文文案非空: ' + key);
    assert.ok(!/[\u4e00-\u9fff]/.test(en[key]), '英文文案不含中文: ' + key);
    assert.equal(placeholders(zh[key]), placeholders(en[key]), '占位符一致: ' + key);
  }
  assert.ok(Object.isFrozen(SERVER_MESSAGES) && Object.isFrozen(zh) && Object.isFrozen(en));
});

test('translate：插值、嵌套消息参数、语言回退与未知键', () => {
  assert.equal(translate('zh', 'errors.categoryNameLength', { min: 2, max: 48 }), '分区名称需为 2–48 个字符');
  assert.equal(translate('en-US', 'errors.categoryNameLength', { min: 2, max: 48 }), 'Category name must be 2–48 characters long');
  assert.equal(translate('fr', 'common.untitledSession'), 'Untitled session', '未支持语言回退英文');
  assert.equal(translate('zh-CN', 'common.untitledSession'), '未命名会话');
  // 嵌套消息引用：模型错误里再套一层模型错误，各自按目标语言渲染
  const nested = { key: 'errors.modelFailed', params: { detail: { key: 'errors.modelCanceled' } } };
  assert.equal(translate('zh', 'errors.modelFailed', { detail: nested }), '分类模型调用失败：分类模型调用失败：分类调用已取消');
  assert.equal(translate('en', 'errors.modelFailed', { detail: nested }), 'The classification model call failed: The classification model call failed: The classification call was canceled');
  assert.equal(translate('zh', 'store.health.bothUnavailable', {
    primary: { key: 'store.describe.missing', params: { file: 'state.json' } },
    backup: { key: 'store.describe.invalidJson', params: { file: 'state.json.bak' } },
  }), '主状态文件与备份都不可用。state.json 不存在；state.json.bak 不是有效的 JSON');
  assert.equal(translate('en', 'store.health.bothUnavailable', {
    primary: { key: 'store.describe.missing', params: { file: 'state.json' } },
    backup: { key: 'store.describe.invalidJson', params: { file: 'state.json.bak' } },
  }), 'Neither the primary state file nor its backup is usable. state.json does not exist; state.json.bak is not valid JSON');
  // 未知键：回退英文文案；英文也没有则返回键本身
  assert.equal(translate('zh', 'errors.internal'), '归档室处理失败');
  assert.equal(translate('en', 'errors.internal'), 'Archive Room could not complete the request');
  assert.equal(translate('en', 'totally.unknown'), 'totally.unknown');
  // 未提供的占位符保持原样，不抛错
  assert.equal(translate('en', 'errors.categoryNameLength', {}), 'Category name must be {min}–{max} characters long');
});

test('localizeError 与 formatIssue：把消息键渲染成目标语言', () => {
  const error = new ArchiveError('NOT_ARCHIVED', 'errors.notArchived', {}, 409);
  assert.equal(localizeError('zh', error), '这个会话当前不在归档中');
  assert.equal(localizeError('en', error), 'This session is not currently archived');
  assert.equal(localizeError('en', 'errors.notArchived'), 'This session is not currently archived');
  assert.equal(localizeError('zh', null), '归档室处理失败');
  assert.equal(localizeError('en', { nonsense: true }), 'Archive Room could not complete the request');
  assert.equal(formatIssue('zh', null), null);
  assert.equal(formatIssue('en', null), null);
  assert.equal(formatIssue('en', 'legacy plain string'), 'legacy plain string');
  const issue = { key: 'store.health.recoveredInvalid', params: { reason: { key: 'store.describe.invalidJson', params: { file: 'state.json' } } } };
  assert.equal(formatIssue('zh', issue), '主状态文件无效，已从备份恢复：state.json 不是有效的 JSON');
  assert.equal(formatIssue('en', issue), 'The primary state file was invalid; recovered from backup: state.json is not valid JSON');
  assert.equal(formatIssue('en', { unexpected: 1 }), null);
});
