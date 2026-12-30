import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as plugin from '../index.mjs';

test('宿主入口 apply 的返回值必须是 undefined（Cordis 把非函数/对象返回值判为 Invalid effect）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsar-entry-'));
  try {
    const route = {};
    const cleanups = [];
    let handled = null;
    const webServer = {
      register(r) { Object.assign(route, r); return () => {}; },
    };
    const registry = { archivedSessionIds: [], list: () => [], unarchiveSession: async () => {} };
    const sessionQuery = { readSession: async () => null, readTitleSnapshot: async () => null };
    const services = { workspaceRegistry: registry, sessionQuery, webServer };
    const makeCtx = (base) => ({
      ...base,
      logger: { warn() {} },
      get(name) { return services[name]; },
      on(name, cb) { handled = handled || name; return () => {}; },
      effect(fn) { const d = fn(); if (typeof d === 'function') cleanups.push(d); return d; },
      inject(names, cb) {
        if (names.includes('webServer')) {
          cb({ ...base, webServer, effect(fn) { const d = fn(); if (typeof d === 'function') cleanups.push(d); return d; } });
        }
      },
    });
    const ctx = makeCtx({ ...services });
    const result = await plugin.apply(ctx, { stateDir: dir });
    assert.equal(result, undefined, 'apply 不能返回 service 对象或其他非 effect 值');
    assert.equal(route.kind, 'prefix');
    assert.equal(route.path, '/dsh-session-archive-room');
    assert.equal(typeof route.handler, 'function');
    assert.ok(cleanups.length >= 2);
    for (const d of cleanups.reverse()) d();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
