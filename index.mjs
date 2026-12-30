import { homedir } from 'node:os';
import { join } from 'node:path';
import { ArchiveStore } from './lib/store.mjs';
import { ArchiveService } from './lib/service.mjs';
import { installRoutes, PLUGIN_ID } from './lib/routes.mjs';

export const name = PLUGIN_ID;
export const inject = ['workspaceRegistry', 'sessionQuery'];

export async function apply(ctx, config = {}) {
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh');
  const stateDir = typeof config.stateDir === 'string' && config.stateDir ? config.stateDir : join(dshHome, 'session-archive-room');
  const store = new ArchiveStore({ dir: stateDir });
  await store.init();
  const logger = (...args) => {
    try {
      const loggerService = ctx.logger;
      if (loggerService && typeof loggerService.warn === 'function') loggerService.warn(...args);
      else console.warn('[dsh-session-archive-room]', ...args);
    } catch { /* 日志失败不影响归档室 */ }
  };
  const service = new ArchiveService({ ctx, store, logger });

  const disposers = [];
  const on = (event, callback) => {
    try {
      const off = ctx.on?.(event, callback);
      if (typeof off === 'function') disposers.push(off);
    } catch (error) { logger('订阅宿主事件失败', event, error?.message || error); }
  };
  on('workspace/session-archived', (payload) => {
    const sessionId = typeof payload === 'string' ? payload : payload?.sessionId;
    if (typeof sessionId === 'string' && sessionId) service.notifyArchived(sessionId);
  });
  on('workspace/session-unarchiving', (payload) => {
    const sessionId = typeof payload === 'string' ? payload : payload?.sessionId;
    if (typeof sessionId === 'string' && sessionId) service.notifySessionsChanged();
  });
  on('workspace/session-deleted', () => service.notifySessionsChanged());
  on('workspace/updated', () => service.notifySessionsChanged());

  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (webCtx) => {
      webCtx.effect(() => installRoutes(webCtx, service), 'dsh-session-archive-room routes');
    });
  } else {
    disposers.push(installRoutes(ctx, service));
  }

  service.start();
  const cleanup = () => {
    try { service.dispose(); } catch { /* ignore */ }
    for (const dispose of disposers.splice(0)) { try { dispose(); } catch { /* ignore */ } }
  };
  if (typeof ctx.effect === 'function') ctx.effect(() => cleanup, 'dsh-session-archive-room');
  else if (typeof ctx.on === 'function' && typeof ctx.on('dispose') === 'function') ctx.on('dispose', cleanup);
  // Cordis 会把 apply 的返回值当作 effect：只接受函数、null/undefined 或它们的 Promise。
  // 这里不返回 service 对象（否则宿主把 { service } 判成 Invalid effect，整插件加载失败）。
  return undefined;
}

export default { name, inject, apply };
