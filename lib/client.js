// dsh-session-archive-room — browser half (plain JS + React.createElement, no build step).
// 独立的「归档室」主面板 + 侧栏入口：浏览已归档会话、查看纯文本预览、手动/自动分类、恢复。
(function () {
  if (typeof window === 'undefined' || !window.__ModuleLoader__ || typeof window.__ModuleLoader__.load !== 'function') return;
  window.__ModuleLoader__.load({
    id: 'dsh-session-archive-room',
    factory: function factory(require) {
      const React = require('react');
      const h = React.createElement;
      const useState = React.useState;
      const useEffect = React.useEffect;
      const useCallback = React.useCallback;
      const useRef = React.useRef;
      const useMemo = React.useMemo;

      const PACKAGE_ID = 'dsh-session-archive-room';
      const PANEL_ID = 'session-archive-room';
      const API_BASE = '/dsh-session-archive-room';
      const PLUGIN_HEADER = 'x-dsh-plugin';
      const MAX_AUTO_ATTEMPTS = 3;
      const SUMMARY_BUDGET_MIN = 500;
      const SUMMARY_BUDGET_MAX = 30000;
      const SUMMARY_BUDGET_DEFAULT = 5000;

      /* ------------------------------------------------------------ helpers */
      async function apiRequest(path, options) {
        const opts = options || {};
        const method = opts.method || 'GET';
        const headers = {};
        const init = { method: method, headers: headers, credentials: 'same-origin' };
        if (method !== 'GET') {
          headers['content-type'] = 'application/json';
          headers[PLUGIN_HEADER] = PACKAGE_ID;
          if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
        }
        let response;
        try { response = await fetch(API_BASE + path, init); }
        catch (error) {
          const wrapped = new Error('无法连接归档室接口：' + (error && error.message ? error.message : String(error)));
          wrapped.code = 'NETWORK_ERROR';
          throw wrapped;
        }
        let payload = null;
        try { payload = await response.json(); } catch (error) { payload = null; }
        if (!response.ok || !payload || payload.ok !== true) {
          const info = payload && payload.error ? payload.error : null;
          const message = info && info.message ? info.message : '请求失败（HTTP ' + response.status + '）';
          const wrapped = new Error(message);
          wrapped.code = info && info.code ? info.code : ('HTTP_' + response.status);
          wrapped.status = response.status;
          throw wrapped;
        }
        return payload.data;
      }

      function confidenceText(value) {
        if (typeof value !== 'number' || value < 0 || value > 1) return '';
        return Math.round(value * 100) + '%';
      }

      function formatRelativeTime(value, now) {
        const ts = Number(value);
        if (!Number.isFinite(ts) || ts <= 0) return '时间未知';
        const current = Number.isFinite(Number(now)) && Number(now) > 0 ? Number(now) : Date.now();
        const diff = Math.max(0, current - ts);
        if (diff < 60000) return '刚刚';
        if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
        if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前';
        if (diff < 7 * 86400000) return Math.floor(diff / 86400000) + ' 天前';
        const date = new Date(ts);
        const nowDate = new Date(current);
        const month = date.getMonth() + 1;
        const day = date.getDate();
        if (date.getFullYear() === nowDate.getFullYear()) return month + '月' + day + '日';
        return date.getFullYear() + '年' + month + '月' + day + '日';
      }

      function formatWait(ms) {
        const total = Math.max(0, Math.round(Number(ms) / 1000));
        if (total < 60) return total + ' 秒';
        const minutes = Math.round(total / 60);
        if (minutes < 60) return minutes + ' 分钟';
        return Math.round(minutes / 60) + ' 小时';
      }

      function statusInfo(item) {
        const status = item && item.status;
        if (status === 'classified') return { text: item.origin === 'user' ? '人工归类' : 'AI 归类', tone: item.origin === 'user' ? 'business' : 'success' };
        if (status === 'hint') return { text: '待确认', tone: 'warn' };
        if (status === 'inbox') return { text: '待整理', tone: 'neutral' };
        if (status === 'queued') return { text: '排队中', tone: 'neutral' };
        if (status === 'classifying') return { text: '分类中', tone: 'business' };
        if (status === 'held') return { text: item.hold && item.hold.reason === 'ignored' ? '已忽略' : '分区已删除', tone: 'muted' };
        if (status === 'failed') return { text: '分类失败', tone: 'error' };
        if (status === 'stale') return { text: '待重新分类', tone: 'warn' };
        return { text: '未分类', tone: 'muted' };
      }

      function filterSessions(sessions, options) {
        const list = Array.isArray(sessions) ? sessions : [];
        const opts = options || {};
        const view = opts.view || 'all';
        const query = String(opts.query || '').trim().toLowerCase();
        const categories = Array.isArray(opts.categories) ? opts.categories : [];
        const categoryMap = {};
        categories.forEach(function (category) { categoryMap[category.id] = category; });
        return list.filter(function (item) {
          if (view === 'hints' && item.status !== 'hint') return false;
          if (view === 'inbox' && (item.status === 'classified' || item.status === 'hint')) return false;
          if (view.indexOf('category:') === 0) {
            const id = view.slice('category:'.length);
            if (item.status !== 'classified' || item.categoryId !== id) return false;
          }
          if (query) {
            const category = categoryMap[item.categoryId];
            const parts = [
              item.title, item.workspace, item.reason, item.model,
              category && category.name,
              item.origin === 'user' ? '人工归类 人工' : 'AI 归类',
              item.hint && item.hint.reason,
              item.hint && item.hint.newCategory && item.hint.newCategory.name,
              item.hint && item.hint.newCategory && item.hint.newCategory.description,
              item.failure && item.failure.lastError,
              item.hold && item.hold.reason === 'ignored' ? '已忽略' : (item.hold ? '分区已删除' : ''),
            ];
            const haystack = parts.filter(Boolean).join(' ').toLowerCase();
            if (haystack.indexOf(query) < 0) return false;
          }
          return true;
        });
      }

      function reorderCategoryIds(ids, sourceId, targetId, after) {
        if (!Array.isArray(ids) || sourceId === targetId) return null;
        const from = ids.indexOf(sourceId);
        if (from < 0 || ids.indexOf(targetId) < 0) return null;
        const next = ids.slice();
        next.splice(from, 1);
        const targetIndex = next.indexOf(targetId);
        next.splice(targetIndex + (after ? 1 : 0), 0, sourceId);
        return next.every(function (id, index) { return id === ids[index]; }) ? null : next;
      }

      function shiftCategoryId(ids, sourceId, delta) {
        if (!Array.isArray(ids) || (delta !== -1 && delta !== 1)) return null;
        const from = ids.indexOf(sourceId);
        const to = from + delta;
        if (from < 0 || to < 0 || to >= ids.length) return null;
        const next = ids.slice();
        next.splice(from, 1);
        next.splice(to, 0, sourceId);
        return next;
      }

      function normalizeCategoryName(raw) {
        if (typeof raw !== 'string') return '';
        return raw.normalize('NFC').trim().replace(/\s+/g, ' ');
      }

      function parseSummaryBudget(raw) {
        const text = String(raw === undefined || raw === null ? '' : raw).trim();
        if (!/^\d+$/.test(text)) return null;
        const value = Number(text);
        if (!Number.isInteger(value) || value < SUMMARY_BUDGET_MIN || value > SUMMARY_BUDGET_MAX) return null;
        return value;
      }

      function findSameNameCategory(categories, name) {
        const key = normalizeCategoryName(name).toLowerCase();
        if (!key || !Array.isArray(categories)) return null;
        return categories.find(function (category) { return category && normalizeCategoryName(category.name).toLowerCase() === key; }) || null;
      }

      function hintKey(item) {
        const hint = item.hint || {};
        return [item.id, hint.kind || '', hint.kind === 'new' && hint.newCategory ? hint.newCategory.name : '', hint.categoryId || '', hint.reason || '', hint.confidence == null ? '' : hint.confidence].join('|');
      }

      function getService(ctx, name) {
        if (!ctx) return null;
        try { if (ctx[name]) return ctx[name]; } catch (error) { /* ignore */ }
        try { if (typeof ctx.get === 'function') return ctx.get(name); } catch (error) { /* ignore */ }
        return null;
      }

      /* ------------------------------------------------------------- icons */
      function ArchiveIcon(props) {
        const size = props && props.size ? props.size : 18;
        return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false' },
          h('rect', { x: '3.5', y: '4', width: '17', height: '4', rx: '1' }),
          h('path', { d: 'M5.5 8v10.5A1.5 1.5 0 0 0 7 20h10a1.5 1.5 0 0 0 1.5-1.5V8' }),
          h('path', { d: 'M10 12.5h4' })
        );
      }

      function SidebarIcon() {
        return h('span', { className: 'dsar-sideIconWrap', 'aria-hidden': 'true' }, h(ArchiveIcon, { size: 18 }));
      }

      /* -------------------------------------------------------------- styles */
      const CSS_TEXT = [
        '.dsar-root{box-sizing:border-box;height:100%;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base,#f7f8fa);color:var(--dsw-alias-label-primary,#1f2328);font-family:inherit;font-size:13px;line-height:1.5;overflow:hidden}',
        '.dsar-root *,.dsar-root *::before,.dsar-root *::after{box-sizing:border-box}',
        '.dsar-root button,.dsar-root input,.dsar-root select,.dsar-root textarea{font-family:inherit}',
        '.dsar-sideIconWrap{display:inline-flex;align-items:center;justify-content:center;color:currentColor}',
        '.dsar-top{flex:none;padding:16px clamp(14px,2.4vw,26px) 12px;border-bottom:1px solid var(--dsw-alias-border-l2,#e3e6ea);background:var(--dsw-alias-bg-layer-1,#fff)}',
        '.dsar-topInner{max-width:1180px;margin:0 auto;display:flex;flex-direction:column;gap:10px;min-width:0}',
        '.dsar-topRow{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:10px 16px}',
        '.dsar-heading{display:flex;align-items:center;gap:11px;min-width:0}',
        '.dsar-mark{width:40px;height:40px;flex:none;border-radius:12px;display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-state-business-primary,#2563eb);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 12%,transparent);border:1px solid color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 20%,transparent)}',
        '.dsar-title{margin:0;font-size:21px;font-weight:650;letter-spacing:.2px;line-height:1.3;color:var(--dsw-alias-label-primary,#1f2328)}',
        '.dsar-sub{margin:2px 0 0;font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-secondary,#5c6470);overflow-wrap:anywhere}',
        '.dsar-topActions{display:flex;flex-wrap:wrap;align-items:center;gap:7px}',
        '.dsar-body{flex:1;min-height:0;display:grid;grid-template-columns:232px minmax(0,1fr);overflow:hidden}',
        '.dsar-side{display:flex;flex-direction:column;gap:8px;padding:14px 11px 18px;overflow-y:auto;border-right:1px solid var(--dsw-alias-border-l2,#e3e6ea);background:var(--dsw-alias-bg-layer-1,#fff);min-height:0}',
        '.dsar-sideGroup{display:flex;flex-direction:column;gap:3px;min-width:0}',
        '.dsar-sideLabel{font-size:11.5px;font-weight:600;letter-spacing:.4px;color:var(--dsw-alias-label-tertiary,#7b8491);padding:8px 8px 2px;display:flex;justify-content:space-between;align-items:center;gap:6px}',
        '.dsar-sideHint{font-size:11px;line-height:1.4;color:var(--dsw-alias-label-tertiary,#7b8491);padding:0 8px;margin-top:-4px}',
        '.dsar-sideRow{display:flex;align-items:center;gap:2px;min-width:0;position:relative;border-radius:8px}',
        '.dsar-sideRowDragging{opacity:.42}',
        '.dsar-sideRowDropBefore::before,.dsar-sideRowDropAfter::after{content:"";position:absolute;left:3px;right:3px;height:2px;border-radius:2px;background:var(--dsw-alias-state-business-primary,#2563eb);pointer-events:none;z-index:2}',
        '.dsar-sideRowDropBefore::before{top:-2.5px}',
        '.dsar-sideRowDropAfter::after{bottom:-2.5px}',
        '.dsar-dragHandle{appearance:none;flex:none;width:15px;height:26px;padding:0;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-tertiary,#7b8491);font:inherit;font-size:12px;line-height:26px;letter-spacing:-3px;text-align:center;cursor:grab;user-select:none;opacity:.58;display:inline-flex;align-items:center;justify-content:center;transition:opacity .12s,background .12s}',
        '.dsar-dragHandle:hover{opacity:1;background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,#f2f4f7))}',
        '.dsar-dragHandle:active{cursor:grabbing}',
        '.dsar-dragHandle:focus-visible{opacity:1;outline:2px solid var(--dsw-alias-state-business-primary,#2563eb);outline-offset:1px}',
        '.dsar-sideItem{appearance:none;flex:1;min-width:0;border:0;background:transparent;color:var(--dsw-alias-label-secondary,#5c6470);font:inherit;font-size:13px;line-height:1.35;text-align:left;cursor:pointer;padding:7px 9px;border-radius:8px;display:flex;align-items:center;justify-content:space-between;gap:8px;transition:background .12s,color .12s}',
        '.dsar-sideItem:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,#f2f4f7));color:var(--dsw-alias-label-primary,#1f2328)}',
        '.dsar-sideItemActive{background:var(--dsw-alias-interactive-bg-active,color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 12%,transparent));color:var(--dsw-alias-state-business-primary,#2563eb);font-weight:600}',
        '.dsar-sideItemActive:hover{background:var(--dsw-alias-interactive-bg-active,color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 14%,transparent));color:var(--dsw-alias-state-business-primary,#2563eb)}',
        '.dsar-sideItemLabel{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
        '.dsar-countPill{flex:none;min-width:20px;text-align:center;padding:0 6px;height:18px;line-height:18px;border-radius:999px;font-size:11px;font-weight:500;color:var(--dsw-alias-label-tertiary,#7b8491);background:var(--dsw-alias-bg-layer-2,#f2f4f7)}',
        '.dsar-sideItemActive .dsar-countPill{color:inherit;background:color-mix(in srgb,currentColor 12%,transparent)}',
        '.dsar-iconBtn{appearance:none;flex:none;width:26px;height:26px;border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#7b8491);border-radius:6px;cursor:pointer;font-size:15px;line-height:1;display:inline-flex;align-items:center;justify-content:center;padding:0}',
        '.dsar-iconBtn:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,#f2f4f7));color:var(--dsw-alias-label-primary,#1f2328)}',
        '.dsar-sideEmpty{padding:5px 9px 8px;font-size:12px;color:var(--dsw-alias-label-tertiary,#7b8491);line-height:1.55}',
        '.dsar-sideFoot{margin-top:auto;padding-top:10px;display:flex;flex-direction:column;gap:6px}',
        '.dsar-sideAdd{width:100%;justify-content:center}',
        '.dsar-main{min-width:0;min-height:0;overflow-y:auto;padding:16px clamp(14px,2.4vw,26px) 36px;background:var(--dsw-alias-bg-base,#f7f8fa)}',
        '.dsar-mainInner{max-width:980px;margin:0 auto;display:flex;flex-direction:column;gap:11px;min-width:0}',
        '.dsar-btn{appearance:none;font:inherit;font-size:12.5px;line-height:1.4;border:1px solid var(--dsw-alias-border-l2,#d8dde4);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);border-radius:8px;padding:6px 11px;min-height:32px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;transition:background .12s,border-color .12s,opacity .12s}',
        '.dsar-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,#f2f4f7))}',
        '.dsar-btn:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active,var(--dsw-alias-bg-layer-2,#eef0f3))}',
        '.dsar-btn:disabled{opacity:.48;cursor:not-allowed}',
        '.dsar-btnPrimary{background:var(--dsw-alias-state-business-primary,#2563eb);border-color:var(--dsw-alias-state-business-primary,#2563eb);color:#fff;font-weight:600}',
        '.dsar-btnPrimary:hover:not(:disabled){background:var(--dsw-alias-state-business-primary,#2563eb);filter:brightness(1.06)}',
        '.dsar-btnPrimary:active:not(:disabled){background:var(--dsw-alias-state-business-primary,#2563eb);filter:brightness(.95)}',
        '.dsar-btnDanger{color:var(--dsw-alias-state-error-primary,#dc2626);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 40%,transparent)}',
        '.dsar-btnDanger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 9%,transparent)}',
        '.dsar-btnGhost{border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary,#5c6470)}',
        '.dsar-btnSm{min-height:28px;padding:3px 9px;font-size:12px;border-radius:7px}',
        '.dsar-btnWarnOn{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 45%,transparent);color:var(--dsw-alias-state-warn-primary,#b45309);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 8%,var(--dsw-alias-bg-layer-1,#fff))}',
        '.dsar-statusDot{width:7px;height:7px;border-radius:50%;display:inline-block;flex:none;background:var(--dsw-alias-state-success-primary,#16a34a)}',
        '.dsar-statusDot.dsar-off{background:var(--dsw-alias-state-warn-primary,#b45309)}',
        '.dsar-root button:focus-visible,.dsar-root input:focus-visible,.dsar-root select:focus-visible,.dsar-root textarea:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#2563eb);outline-offset:2px}',
        '.dsar-input,.dsar-select,.dsar-textarea{box-sizing:border-box;width:100%;min-height:32px;border:1px solid var(--dsw-alias-border-l2,#d8dde4);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);border-radius:8px;padding:5px 9px;font:inherit;font-size:12.5px;line-height:1.5}',
        '.dsar-input::placeholder,.dsar-textarea::placeholder{color:var(--dsw-alias-label-tertiary,#7b8491);opacity:.9}',
        '.dsar-textarea{resize:vertical;min-height:58px}',
        '.dsar-select{appearance:auto;cursor:pointer;padding-right:6px;max-width:210px;text-overflow:ellipsis}',
        '.dsar-select:disabled{cursor:not-allowed;opacity:.55}',
        '.dsar-banner{border:1px solid var(--dsw-alias-border-l2,#d8dde4);border-radius:10px;padding:9px 11px;font-size:12.5px;line-height:1.6;display:flex;align-items:flex-start;justify-content:space-between;gap:10px;overflow-wrap:anywhere;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328)}',
        '.dsar-bannerBody{flex:1;min-width:0}',
        '.dsar-banner-err{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 42%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 7%,var(--dsw-alias-bg-layer-1,#fff))}',
        '.dsar-banner-warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 42%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 7%,var(--dsw-alias-bg-layer-1,#fff))}',
        '.dsar-banner-info{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 6%,var(--dsw-alias-bg-layer-1,#fff))}',
        '.dsar-banner-ok{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 7%,var(--dsw-alias-bg-layer-1,#fff))}',
        '.dsar-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}',
        '.dsar-searchWrap{flex:1 1 240px;min-width:160px;max-width:520px}',
        '.dsar-searchInput{width:100%}',
        '.dsar-toolCount{font-size:12px;color:var(--dsw-alias-label-tertiary,#7b8491);white-space:nowrap}',
        '.dsar-working{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-state-business-primary,#2563eb);white-space:nowrap}',
        '.dsar-spinner{width:11px;height:11px;border-radius:50%;border:2px solid color-mix(in srgb,currentColor 25%,transparent);border-top-color:currentColor;display:inline-block;animation:dsarSpin .8s linear infinite;flex:none}',
        '@keyframes dsarSpin{to{transform:rotate(360deg)}}',
        '.dsar-list{display:flex;flex-direction:column;gap:9px;min-width:0}',
        '.dsar-card{display:flex;flex-direction:column;gap:9px;min-width:0;border:1px solid var(--dsw-alias-border-l2,#e3e6ea);border-radius:12px;padding:12px 14px 11px;background:var(--dsw-alias-bg-layer-1,#fff);transition:border-color .12s}',
        '.dsar-card:hover{border-color:var(--dsw-alias-border-l4,#c5ccd6)}',
        '.dsar-card-hint{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 38%,var(--dsw-alias-border-l2,#e3e6ea));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 4%,var(--dsw-alias-bg-layer-1,#fff))}',
        '.dsar-cardHead{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;min-width:0}',
        '.dsar-cardTitleWrap{min-width:0;flex:1}',
        '.dsar-cardTitleBtn{appearance:none;padding:0;margin:0;border:0;background:none;color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:14.5px;font-weight:600;line-height:1.45;text-align:left;cursor:pointer;word-break:break-word;overflow-wrap:anywhere}',
        '.dsar-cardTitleBtn:hover{color:var(--dsw-alias-state-business-primary,#2563eb)}',
        '.dsar-badge{display:inline-flex;align-items:center;gap:4px;flex:none;padding:1px 8px;border-radius:999px;font-size:11px;line-height:18px;white-space:nowrap;border:1px solid var(--dsw-alias-border-l2,#d8dde4);color:var(--dsw-alias-label-secondary,#5c6470);background:var(--dsw-alias-bg-layer-2,#f2f4f7)}',
        '.dsar-badge-business{color:var(--dsw-alias-state-business-primary,#2563eb);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 10%,transparent)}',
        '.dsar-badge-success{color:var(--dsw-alias-state-success-primary,#16a34a);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 10%,transparent)}',
        '.dsar-badge-warn{color:var(--dsw-alias-state-warn-primary,#b45309);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 38%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 11%,transparent)}',
        '.dsar-badge-error{color:var(--dsw-alias-state-error-primary,#dc2626);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 38%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 10%,transparent)}',
        '.dsar-badge-muted{color:var(--dsw-alias-label-tertiary,#7b8491);border-color:var(--dsw-alias-border-l2,#e3e6ea);background:var(--dsw-alias-bg-layer-2,#f2f4f7)}',
        '.dsar-cardMeta{display:flex;flex-wrap:wrap;align-items:center;gap:3px 7px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#7b8491);min-width:0}',
        '.dsar-metaDot{color:var(--dsw-alias-label-caption,#a0a8b4)}',
        '.dsar-metaPart{overflow-wrap:anywhere;max-width:100%}',
        '.dsar-metaStrong{color:var(--dsw-alias-label-secondary,#5c6470);font-weight:500}',
        '.dsar-reason{display:flex;flex-direction:column;gap:3px;font-size:12.5px;line-height:1.55;color:var(--dsw-alias-label-secondary,#5c6470);background:var(--dsw-alias-bg-layer-2,#f5f6f8);border-radius:8px;padding:7px 9px;overflow-wrap:anywhere;min-width:0}',
        '.dsar-reasonLine{display:flex;gap:6px;align-items:flex-start;min-width:0}',
        '.dsar-reasonLabel{flex:none;font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-tertiary,#7b8491);padding-top:1px}',
        '.dsar-reasonText{flex:1;min-width:0;word-break:break-word}',
        '.dsar-reasonFoot{font-size:11.5px;color:var(--dsw-alias-label-tertiary,#7b8491);line-height:1.5;overflow-wrap:anywhere}',
        '.dsar-cardActions{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}',
        '.dsar-cardActions .dsar-select{max-width:176px;min-height:28px;height:28px;padding-top:0;padding-bottom:0;font-size:12px;flex:0 1 auto}',
        '.dsar-hintBox{border-top:1px dashed var(--dsw-alias-border-l2,#d8dde4);padding-top:9px;display:flex;flex-direction:column;gap:8px;min-width:0}',
        '.dsar-hintLead{font-size:13px;line-height:1.55;color:var(--dsw-alias-label-primary,#1f2328);overflow-wrap:anywhere}',
        '.dsar-hintLead strong{font-weight:600}',
        '.dsar-hintRow{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}',
        '.dsar-hintRow .dsar-select{flex:0 1 240px;max-width:100%}',
        '.dsar-hintEditGrid{display:grid;grid-template-columns:minmax(0,190px) minmax(0,1fr);gap:8px;align-items:start}',
        '@media (max-width:640px){.dsar-hintEditGrid{grid-template-columns:minmax(0,1fr)}}',
        '.dsar-field{display:flex;flex-direction:column;gap:4px;min-width:0}',
        '.dsar-fieldLabel{font-size:12px;font-weight:500;color:var(--dsw-alias-label-primary,#1f2328)}',
        '.dsar-fieldHint{font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-tertiary,#7b8491);overflow-wrap:anywhere}',
        '.dsar-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center;border:1px dashed var(--dsw-alias-border-l2,#d8dde4);border-radius:14px;padding:42px 18px;color:var(--dsw-alias-label-secondary,#5c6470);background:var(--dsw-alias-bg-layer-1,#fff)}',
        '.dsar-emptyIcon{color:var(--dsw-alias-label-caption,#a0a8b4);margin-bottom:2px}',
        '.dsar-emptyTitle{font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary,#1f2328)}',
        '.dsar-emptyText{font-size:12.5px;line-height:1.65;max-width:460px;overflow-wrap:anywhere}',
        '.dsar-center{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:56px 18px;color:var(--dsw-alias-label-secondary,#5c6470);text-align:center}',
        '.dsar-overlay{position:fixed;inset:0;z-index:1000;background:rgba(15,23,42,.38);display:flex;align-items:center;justify-content:center;padding:18px}',
        '.dsar-drawerOverlay{align-items:stretch;justify-content:flex-end;padding:0}',
        '.dsar-modal{width:min(560px,100%);max-height:min(88vh,760px);overflow-y:auto;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);border:1px solid var(--dsw-alias-border-l2,#d8dde4);border-radius:14px;padding:17px 18px 16px;box-shadow:0 18px 48px rgba(0,0,0,.28);display:flex;flex-direction:column;gap:12px;min-width:0}',
        '.dsar-modalWide{width:min(700px,100%)}',
        '.dsar-modalHead{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}',
        '.dsar-modalTitle{margin:0;font-size:16px;font-weight:650;line-height:1.4;overflow-wrap:anywhere}',
        '.dsar-modalSub{margin:3px 0 0;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary,#5c6470);overflow-wrap:anywhere}',
        '.dsar-modalFoot{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;padding-top:2px}',
        '.dsar-divider{height:1px;background:var(--dsw-alias-border-l2,#e3e6ea);margin:1px 0;flex:none}',
        '.dsar-formStack{display:flex;flex-direction:column;gap:11px;min-width:0}',
        '.dsar-switchRow{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;min-width:0}',
        '.dsar-switch{appearance:none;width:42px;height:24px;flex:none;border-radius:999px;border:1px solid var(--dsw-alias-border-l2,#d8dde4);background:var(--dsw-alias-bg-layer-2,#e9edf2);cursor:pointer;padding:0;position:relative;margin-top:2px;transition:background .15s,border-color .15s}',
        '.dsar-switch::after{content:"";position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:var(--dsw-alias-label-secondary,#5c6470);transition:left .15s,background .15s}',
        '.dsar-switch[aria-checked="true"]{background:var(--dsw-alias-state-business-primary,#2563eb);border-color:var(--dsw-alias-state-business-primary,#2563eb)}',
        '.dsar-switch[aria-checked="true"]::after{left:20px;background:#fff}',
        '.dsar-switch:disabled{opacity:.5;cursor:not-allowed}',
        '.dsar-privacy{border:1px solid var(--dsw-alias-border-l2,#e3e6ea);border-radius:10px;padding:9px 11px;font-size:12px;line-height:1.68;color:var(--dsw-alias-label-secondary,#5c6470);background:var(--dsw-alias-bg-layer-2,#f5f6f8);overflow-wrap:anywhere}',
        '.dsar-privacy strong{color:var(--dsw-alias-label-primary,#1f2328);font-weight:600}',
        '.dsar-modelChips{display:flex;flex-wrap:wrap;gap:6px;min-width:0}',
        '.dsar-modelChip{appearance:none;border:1px solid var(--dsw-alias-border-l2,#d8dde4);background:var(--dsw-alias-bg-layer-2,#f5f6f8);color:var(--dsw-alias-label-secondary,#5c6470);border-radius:7px;padding:2px 7px;font-size:11.5px;line-height:1.6;cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '.dsar-modelChip:hover{border-color:var(--dsw-alias-state-business-primary,#2563eb);color:var(--dsw-alias-state-business-primary,#2563eb)}',
        '.dsar-code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px}',
        '.dsar-drawer{width:min(580px,100vw);height:100%;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);border-left:1px solid var(--dsw-alias-border-l2,#d8dde4);box-shadow:-12px 0 36px rgba(0,0,0,.22);display:flex;flex-direction:column;min-width:0;animation:dsarSlide .16s ease-out}',
        '@keyframes dsarSlide{from{transform:translateX(26px);opacity:.55}to{transform:translateX(0);opacity:1}}',
        '.dsar-drawerHead{flex:none;padding:15px 18px 12px;border-bottom:1px solid var(--dsw-alias-border-l2,#e3e6ea);display:flex;align-items:flex-start;justify-content:space-between;gap:10px}',
        '.dsar-drawerTitleWrap{min-width:0}',
        '.dsar-drawerTitle{margin:0;font-size:15.5px;font-weight:650;line-height:1.45;overflow-wrap:anywhere}',
        '.dsar-drawerSub{margin:3px 0 0;font-size:12px;color:var(--dsw-alias-label-tertiary,#7b8491);line-height:1.5}',
        '.dsar-drawerBody{flex:1;min-height:0;overflow-y:auto;padding:13px 18px;display:flex;flex-direction:column;gap:9px}',
        '.dsar-drawerFoot{flex:none;padding:10px 18px 14px;border-top:1px solid var(--dsw-alias-border-l2,#e3e6ea);display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px}',
        '.dsar-msg{min-width:0;max-width:100%;border:1px solid var(--dsw-alias-border-l2,#e3e6ea);border-radius:10px;padding:8px 11px;background:var(--dsw-alias-bg-layer-2,#f5f6f8)}',
        '.dsar-msg-user{background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 7%,var(--dsw-alias-bg-layer-1,#fff))}',
        '.dsar-msgRole{font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-tertiary,#7b8491);margin-bottom:3px}',
        '.dsar-msgText{margin:0;white-space:pre-wrap;word-break:break-word;font-size:13px;line-height:1.68;color:var(--dsw-alias-label-primary,#1f2328)}',
        '.dsar-manageGrid{display:grid;grid-template-columns:minmax(0,168px) minmax(0,1fr);gap:12px;min-width:0}',
        '@media (max-width:640px){.dsar-manageGrid{grid-template-columns:minmax(0,1fr)}}',
        '.dsar-catPicker{display:flex;flex-direction:column;gap:3px;max-height:270px;overflow-y:auto;border:1px solid var(--dsw-alias-border-l2,#e3e6ea);border-radius:10px;padding:5px;background:var(--dsw-alias-bg-layer-2,#f5f6f8);min-width:0}',
        '.dsar-catPick{appearance:none;flex:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary,#5c6470);text-align:left;border-radius:7px;padding:6px 8px;font:inherit;font-size:12.5px;line-height:1.4;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0}',
        '.dsar-catPick:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-1,#fff))}',
        '.dsar-catPickActive{background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-weight:600;box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l2,#e3e6ea)}',
        '.dsar-catPickName{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
        '.dsar-managePane{min-width:0;display:flex;flex-direction:column;gap:10px}',
        '.dsar-dangerZone{border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 35%,transparent);border-radius:10px;padding:9px 10px;display:flex;flex-direction:column;gap:7px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 4%,transparent)}',
        '.dsar-dangerTitle{font-size:12.5px;font-weight:600;color:var(--dsw-alias-state-error-primary,#dc2626)}',
        '.dsar-dangerText{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#5c6470);overflow-wrap:anywhere}',
        '.dsar-toast{position:fixed;right:20px;bottom:20px;z-index:3000;max-width:min(460px,calc(100vw - 28px));display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,#d8dde4);border-left:3px solid var(--dsw-alias-state-business-primary,#2563eb);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);box-shadow:0 10px 28px rgba(0,0,0,.2);font-size:12.5px;line-height:1.6;overflow-wrap:anywhere}',
        '.dsar-toast-ok{border-left-color:var(--dsw-alias-state-success-primary,#16a34a)}',
        '.dsar-toast-err{border-left-color:var(--dsw-alias-state-error-primary,#dc2626)}',
        '.dsar-toastText{flex:1;min-width:0}',
        '.dsar-srOnly{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}',
        '@media (max-width:760px){.dsar-body{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}.dsar-side{flex-direction:row;align-items:center;gap:6px;border-right:0;border-bottom:1px solid var(--dsw-alias-border-l2,#e3e6ea);padding:8px 10px;overflow-x:auto;overflow-y:hidden;flex:none}.dsar-sideGroup{flex-direction:row;gap:4px;flex:none}.dsar-sideLabel,.dsar-sideEmpty,.dsar-sideHint{display:none}.dsar-sideRow{flex:none}.dsar-sideItem{white-space:nowrap;padding:5px 8px;gap:6px}.dsar-sideFoot{margin-top:0;padding-top:0;flex-direction:row;flex:none}.dsar-sideAdd{width:auto}}',
        '@media (prefers-reduced-motion:reduce){.dsar-drawer{animation:none}.dsar-spinner{animation:none}}',
      ].join('');

      /* ------------------------------------------------------------ small UI */
      function Spinner() { return h('span', { className: 'dsar-spinner', 'aria-hidden': 'true' }); }

      function EmptyState(props) {
        return h('div', { className: 'dsar-empty' },
          h('div', { className: 'dsar-emptyIcon' }, h(ArchiveIcon, { size: 30 })),
          h('div', { className: 'dsar-emptyTitle' }, props.title),
          props.text ? h('div', { className: 'dsar-emptyText' }, props.text) : null
        );
      }

      function ModalFrame(props) {
        const onKey = useCallback(function (event) { if (event.key === 'Escape' && !props.busy) props.onClose(); }, [props.busy, props.onClose]);
        useEffect(function () {
          if (typeof window === 'undefined') return undefined;
          window.addEventListener('keydown', onKey);
          return function () { window.removeEventListener('keydown', onKey); };
        }, [onKey]);
        return h('div', { className: 'dsar-overlay', role: 'presentation', onMouseDown: function (event) { if (event.target === event.currentTarget && !props.busy) props.onClose(); } },
          h('div', { className: 'dsar-modal' + (props.wide ? ' dsar-modalWide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': props.title, onClick: function (event) { event.stopPropagation(); } }, props.children)
        );
      }

      /* --------------------------------------------------------- preview drawer */
      function PreviewDrawer(props) {
        const preview = props.preview;
        const [state, setState] = useState({ loading: true, error: '', data: null });
        const [reloadKey, setReloadKey] = useState(0);
        const onClose = props.onClose;
        useEffect(function () {
          let cancelled = false;
          setState({ loading: true, error: '', data: null });
          apiRequest('/preview', { method: 'POST', body: { sessionId: preview.sessionId } })
            .then(function (data) { if (!cancelled) setState({ loading: false, error: '', data: data }); })
            .catch(function (error) { if (!cancelled) setState({ loading: false, error: error && error.message ? error.message : String(error), data: null }); });
          return function () { cancelled = true; };
        }, [preview.sessionId, reloadKey]);
        const onKey = useCallback(function (event) { if (event.key === 'Escape') onClose(); }, [onClose]);
        useEffect(function () {
          if (typeof window === 'undefined') return undefined;
          window.addEventListener('keydown', onKey);
          return function () { window.removeEventListener('keydown', onKey); };
        }, [onKey]);
        const data = state.data;
        const messages = data && Array.isArray(data.messages) ? data.messages : [];
        return h('div', { className: 'dsar-overlay dsar-drawerOverlay', role: 'presentation', onMouseDown: function (event) { if (event.target === event.currentTarget) onClose(); } },
          h('aside', { className: 'dsar-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': '对话预览：' + (preview.title || '未命名会话'), onClick: function (event) { event.stopPropagation(); } },
            h('div', { className: 'dsar-drawerHead' },
              h('div', { className: 'dsar-drawerTitleWrap' },
                h('h2', { className: 'dsar-drawerTitle' }, preview.title || (data && data.title) || '未命名会话'),
                h('p', { className: 'dsar-drawerSub' }, data && !state.loading && !state.error ? ('纯文本预览 · 共 ' + (data.totalMessages || messages.length) + ' 条消息' + (data.truncated ? '（已截断，展示最近部分）' : '')) : '只读取并展示会话正文里的对话文本，不含工具输出与思考过程')
              ),
              h('button', { type: 'button', className: 'dsar-iconBtn', 'aria-label': '关闭预览', onClick: onClose }, '×')
            ),
            h('div', { className: 'dsar-drawerBody' },
              state.loading ? h('div', { className: 'dsar-center' }, h(Spinner), h('div', null, '正在读取归档会话…')) : null,
              !state.loading && state.error ? h('div', { className: 'dsar-banner dsar-banner-err', role: 'alert' },
                h('div', { className: 'dsar-bannerBody' }, '读取预览失败：' + state.error),
                h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', onClick: function () { setReloadKey(function (value) { return value + 1; }); } }, '重试')
              ) : null,
              !state.loading && !state.error && data ? h('div', null,
                data.truncated ? h('div', { className: 'dsar-banner dsar-banner-info', style: { marginBottom: '9px' } }, h('div', { className: 'dsar-bannerBody' }, '这个会话较长，预览只保留最近的对话内容。')) : null,
                messages.length === 0 ? h(EmptyState, { title: '没有可展示的文本消息', text: '这个归档会话里没有纯文本形态的用户或助手消息。' }) : h('div', { className: 'dsar-drawerMessages', style: { display: 'flex', flexDirection: 'column', gap: '9px' } },
                  messages.map(function (message, index) {
                    const isUser = message.role === 'user';
                    return h('div', { key: index, className: 'dsar-msg' + (isUser ? ' dsar-msg-user' : '') },
                      h('div', { className: 'dsar-msgRole' }, isUser ? '用户' : '助手'),
                      h('p', { className: 'dsar-msgText' }, message.text || '')
                    );
                  })
                )
              ) : null
            ),
            h('div', { className: 'dsar-drawerFoot' },
              h('button', { type: 'button', className: 'dsar-btn', onClick: onClose }, '关闭'),
              h('button', { type: 'button', className: 'dsar-btn', disabled: !!props.busy, onClick: function () { props.onUnarchive({ id: preview.sessionId, title: preview.title }, false); } }, '恢复'),
              h('button', { type: 'button', className: 'dsar-btn dsar-btnPrimary', disabled: !!props.busy, onClick: function () { props.onUnarchive({ id: preview.sessionId, title: preview.title }, true); } }, '恢复并打开')
            )
          )
        );
      }

      /* --------------------------------------------------------- settings modal */
      function SettingsModal(props) {
        const prefs = props.prefs || {};
        const [autoClassify, setAutoClassify] = useState(!!prefs.autoClassify);
        const [classifyMode, setClassifyMode] = useState(prefs.classifyMode === 'title' ? 'title' : 'summary');
        const [summaryBudget, setSummaryBudget] = useState(String(typeof prefs.summaryBudget === 'number' ? prefs.summaryBudget : SUMMARY_BUDGET_DEFAULT));
        const [model, setModel] = useState(prefs.model || '');
        const [saving, setSaving] = useState(false);
        const [error, setError] = useState('');
        const models = props.models || { loading: false, list: [], error: '' };
        const loadModels = props.onLoadModels;
        const onClose = props.onClose;
        useEffect(function () { if (typeof loadModels === 'function') loadModels(); }, [loadModels]);
        const submit = useCallback(function (event) {
          if (event && event.preventDefault) event.preventDefault();
          if (saving) return;
          const parsedBudget = parseSummaryBudget(summaryBudget)
            ?? (summaryMode ? null : (typeof prefs.summaryBudget === 'number' ? prefs.summaryBudget : SUMMARY_BUDGET_DEFAULT));
          if (parsedBudget === null) {
            setError('摘要预算需为 ' + SUMMARY_BUDGET_MIN + '–' + SUMMARY_BUDGET_MAX + ' 之间的整数（字符数）');
            return;
          }
          setError('');
          setSaving(true);
          apiRequest('/settings', { method: 'POST', body: { autoClassify: autoClassify, model: String(model || '').trim(), classifyMode: classifyMode, summaryBudget: parsedBudget } })
            .then(function () { setSaving(false); if (typeof props.onSaved === 'function') props.onSaved(); })
            .catch(function (err) { setSaving(false); setError(err && err.message ? err.message : String(err)); });
        }, [autoClassify, classifyMode, summaryBudget, model, saving, props.onSaved, props.prefs]);
        const modelList = Array.isArray(models.list) ? models.list : [];
        const defaultModel = modelList.find(function (entry) { return entry && entry.isDefault; });
        const summaryMode = classifyMode !== 'title';
        return h(ModalFrame, { title: '归档室设置', onClose: onClose, busy: saving },
          h('div', { className: 'dsar-modalHead' },
            h('div', null,
              h('h2', { className: 'dsar-modalTitle' }, '归档室设置'),
              h('p', { className: 'dsar-modalSub' }, '自动整理默认关闭；可按需开启，并选择分类依据与模型')
            ),
            h('button', { type: 'button', className: 'dsar-iconBtn', 'aria-label': '关闭设置', disabled: saving, onClick: onClose }, '×')
          ),
          h('form', { className: 'dsar-formStack', onSubmit: submit },
            h('div', { className: 'dsar-switchRow' },
              h('div', { style: { minWidth: 0 } },
                h('div', { className: 'dsar-fieldLabel' }, '自动整理归档会话'),
                h('div', { className: 'dsar-fieldHint' }, '默认关闭；只有你主动开启后，分类员才会自动整理新归档的会话，以及重新归档后内容有变化的会话。人工归类过的会话永远不会被自动覆盖；关闭只暂停自动触发，手动「交给分类员」仍然可用。')
              ),
              h('button', { type: 'button', className: 'dsar-switch', role: 'switch', 'aria-checked': autoClassify ? 'true' : 'false', 'aria-label': '自动整理归档会话', disabled: saving, onClick: function () { setAutoClassify(function (value) { return !value; }); } })
            ),
            h('div', { className: 'dsar-divider' }),
            h('div', { className: 'dsar-field' },
              h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-classify-mode' }, '分类依据'),
              h('select', { id: 'dsar-classify-mode', className: 'dsar-select', value: classifyMode, disabled: saving, style: { maxWidth: '100%' }, onChange: function (event) { setClassifyMode(event.target.value === 'title' ? 'title' : 'summary'); } },
                h('option', { value: 'summary' }, '对话摘要（默认；可调摘要预算）'),
                h('option', { value: 'title' }, '仅会话标题（最省 token）')
              ),
              h('div', { className: 'dsar-fieldHint' }, summaryMode
                ? '把会话标题、工作区名称与有界对话摘要发给分类员；超长时保留首条用户消息与最近的对话。'
                : '只把会话标题、工作区名称与分区清单发给分类员，不发送任何对话内容；适合标题含义清楚的场景。')
            ),
            h('div', { className: 'dsar-field' },
              h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-summary-budget' }, '摘要字数预算'),
              h('input', { id: 'dsar-summary-budget', className: 'dsar-input', type: 'number', min: SUMMARY_BUDGET_MIN, max: SUMMARY_BUDGET_MAX, step: 100, value: summaryBudget, disabled: saving || !summaryMode, onChange: function (event) { setSummaryBudget(event.target.value); }, autoComplete: 'off', style: { maxWidth: '180px' } }),
              h('div', { className: 'dsar-fieldHint' }, '500–30000 字，默认 5000。只影响「对话摘要」模式：预算越大，分类员能看到的对话越多，消耗的 token 也越多；「仅会话标题」模式下不使用。')
            ),
            h('div', { className: 'dsar-divider' }),
            h('div', { className: 'dsar-field' },
              h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-model-input' }, '分类模型'),
              h('input', { id: 'dsar-model-input', className: 'dsar-input', type: 'text', list: 'dsar-model-options', value: model, maxLength: 200, placeholder: '留空：跟随宿主默认模型；或填写 provider/model', onChange: function (event) { setModel(event.target.value); }, disabled: saving, autoComplete: 'off', spellCheck: false, 'aria-label': '分类模型（provider/model）' }),
              h('datalist', { id: 'dsar-model-options' }, modelList.map(function (entry) { return h('option', { key: entry.id, value: entry.id }, (entry.label ? entry.label + ' · ' : '') + (entry.isDefault ? '宿主默认' : entry.provider)); })),
              h('div', { className: 'dsar-fieldHint' }, '格式为 provider/model。留空时跟随宿主当前默认模型；固定后若该模型不可用会直接报错并停下，不会偷偷改用其他模型。'),
              models.loading ? h('div', { className: 'dsar-fieldHint' }, '正在读取宿主可用模型…') : null,
              models.error ? h('div', { className: 'dsar-fieldHint' }, '读取可用模型清单失败：' + models.error + '（仍可手动填写 provider/model）') : null,
              !models.loading && !models.error && modelList.length > 0 ? h('div', null,
                h('div', { className: 'dsar-fieldHint', style: { marginTop: '4px' } }, (defaultModel ? '宿主默认：' : '宿主当前可用模型：') + (defaultModel ? defaultModel.id : modelList.length + ' 个（点击下方快速填入）')),
                h('div', { className: 'dsar-modelChips', style: { marginTop: '5px' } }, modelList.slice(0, 10).map(function (entry) {
                  return h('button', { key: entry.id, type: 'button', className: 'dsar-modelChip', title: entry.id, disabled: saving, onClick: function () { setModel(entry.id); } }, entry.id + (entry.isDefault ? '（默认）' : ''));
                }))
              ) : null
            ),
            h('div', { className: 'dsar-privacy' },
              h('strong', null, '隐私说明：'), summaryMode
                ? '当前分类依据为「对话摘要」：分类员会收到归档会话的标题、工作区名称，以及首条用户消息与最近几轮对话的纯文本摘录（按你设置的摘要预算截取，上限 30000 字，默认约 5000 字；已排除工具调用、工具输出、思考过程和系统内容），以及现有分区的名称与描述。'
                : '当前分类依据为「仅会话标题」：分类员只会收到归档会话的标题、工作区名称，以及现有分区的名称与描述，不会收到任何对话内容。',
              '它不会读取其他会话，也不会进入聊天上下文；所有会话原文和分类记录只保存在本机。'
            ),
            error ? h('div', { className: 'dsar-banner dsar-banner-err', role: 'alert' }, h('div', { className: 'dsar-bannerBody' }, '保存失败：' + error)) : null,
            h('div', { className: 'dsar-modalFoot' },
              h('button', { type: 'button', className: 'dsar-btn', disabled: saving, onClick: onClose }, '取消'),
              h('button', { type: 'submit', className: 'dsar-btn dsar-btnPrimary', disabled: saving }, saving ? '保存中…' : '保存设置')
            )
          )
        );
      }

      /* -------------------------------------------------------- category modal */
      function CategoryModal(props) {
        const modal = props.modal;
        const categories = props.categories || [];
        const creating = modal.mode === 'create';
        const initialCategory = !creating ? (categories.find(function (item) { return item.id === modal.targetId; }) || categories[0] || null) : null;
        const [selectedId, setSelectedId] = useState(initialCategory ? initialCategory.id : '');
        const [name, setName] = useState(creating ? '' : (initialCategory ? initialCategory.name : ''));
        const [description, setDescription] = useState(creating ? '' : (initialCategory ? initialCategory.description : ''));
        const [mergeTarget, setMergeTarget] = useState('');
        const [confirmDelete, setConfirmDelete] = useState(false);
        const [busy, setBusy] = useState(false);
        const [error, setError] = useState('');
        const selected = !creating ? (categories.find(function (item) { return item.id === selectedId; }) || null) : null;
        const selectedName = selected ? selected.name : '';
        const selectedDescription = selected ? selected.description : '';
        const selectedExists = !!selected;
        const mergeOptions = selected ? categories.filter(function (item) { return item.id !== selected.id; }) : [];
        // 只在选中的分区或其服务端内容真的变化时同步表单；轮询刷新拿到同名同描述的新对象时，
        // 不能把用户正在编辑的名称/描述冲掉。
        useEffect(function () {
          if (creating) return;
          if (selectedExists) {
            setName(selectedName);
            setDescription(selectedDescription);
            setMergeTarget(function (value) { return value === selectedId ? '' : value; });
          } else {
            setName('');
            setDescription('');
            setMergeTarget('');
          }
        }, [creating, selectedId, selectedName, selectedDescription, selectedExists]);
        const onClose = props.onClose;
        const callAction = useCallback(function (fn, message, closeAfter, onDone) {
          if (busy) return;
          setError('');
          setBusy(true);
          fn().then(function () {
            setBusy(false);
            if (typeof onDone === 'function') onDone();
            if (typeof props.onChanged === 'function') props.onChanged(message, !!closeAfter);
          }).catch(function (err) {
            setBusy(false);
            setError(err && err.message ? err.message : String(err));
          });
        }, [busy, props.onChanged]);
        const submitCreate = useCallback(function (event) {
          if (event && event.preventDefault) event.preventDefault();
          const trimmedName = String(name || '').trim();
          const trimmedDescription = String(description || '').trim();
          callAction(function () { return apiRequest('/categories', { method: 'POST', body: { op: 'create', name: trimmedName, description: trimmedDescription } }); }, '已新建分区「' + trimmedName + '」', true);
        }, [name, description, callAction]);
        const submitUpdate = useCallback(function (event) {
          if (event && event.preventDefault) event.preventDefault();
          if (!selected) return;
          const trimmedName = String(name || '').trim();
          const trimmedDescription = String(description || '').trim();
          callAction(function () { return apiRequest('/categories', { method: 'POST', body: { op: 'update', categoryId: selected.id, name: trimmedName, description: trimmedDescription } }); }, '分区「' + trimmedName + '」已更新', false);
        }, [name, description, selected, callAction]);
        const chooseCategory = useCallback(function (id) {
          const found = categories.find(function (item) { return item.id === id; }) || null;
          setSelectedId(id);
          setName(found ? found.name : '');
          setDescription(found ? found.description : '');
          setMergeTarget('');
          setConfirmDelete(false);
          setError('');
        }, [categories]);
        const submitMerge = useCallback(function () {
          if (!selected || !mergeTarget) return;
          const target = categories.find(function (item) { return item.id === mergeTarget; }) || null;
          if (!target) return;
          const sourceName = selected.name;
          const targetId = target.id;
          const targetName = target.name;
          callAction(function () { return apiRequest('/categories', { method: 'POST', body: { op: 'merge', fromCategoryId: selected.id, targetCategoryId: targetId } }); }, '已将「' + sourceName + '」合并到「' + targetName + '」', false, function () {
            setConfirmDelete(false);
            setSelectedId(targetId);
            setMergeTarget('');
          });
        }, [selected, mergeTarget, categories, callAction]);
        const submitDelete = useCallback(function () {
          if (!selected) return;
          const deletedId = selected.id;
          const deletedName = selected.name;
          const next = categories.find(function (item) { return item.id !== deletedId; }) || null;
          callAction(function () { return apiRequest('/categories', { method: 'POST', body: { op: 'delete', categoryId: deletedId } }); }, '已删除分区「' + deletedName + '」，其中会话已回到待整理', false, function () {
            setConfirmDelete(false);
            if (next) { setSelectedId(next.id); setName(next.name); setDescription(next.description); } else { setSelectedId(''); setName(''); setDescription(''); }
          });
        }, [selected, categories, callAction]);
        const busyFlag = busy;
        if (!creating && !selected) {
          return h(ModalFrame, { title: '分区管理', onClose: onClose, busy: busyFlag },
            h('div', { className: 'dsar-modalHead' },
              h('div', null, h('h2', { className: 'dsar-modalTitle' }, '分区管理'), h('p', { className: 'dsar-modalSub' }, '现在还没有任何分区。')),
              h('button', { type: 'button', className: 'dsar-iconBtn', 'aria-label': '关闭分区管理', onClick: onClose }, '×')
            ),
            h('div', { className: 'dsar-empty' },
              h('div', { className: 'dsar-emptyTitle' }, '还没有分区'),
              h('div', { className: 'dsar-emptyText' }, '新建一个分区后，就可以把归档会话移进去；分类员也可以按你的分区描述自动整理。'),
              h('button', { type: 'button', className: 'dsar-btn dsar-btnPrimary', onClick: function () { if (typeof props.onCreateMode === 'function') props.onCreateMode(); } }, '＋ 新建分区')
            )
          );
        }
        if (creating) {
          return h(ModalFrame, { title: '新建分区', onClose: onClose, busy: busyFlag },
            h('div', { className: 'dsar-modalHead' },
              h('div', null, h('h2', { className: 'dsar-modalTitle' }, '新建分区'), h('p', { className: 'dsar-modalSub' }, '给一类归档会话一个安稳的位置。名称和描述也会提供给分类员参考。')),
              h('button', { type: 'button', className: 'dsar-iconBtn', 'aria-label': '关闭新建分区', disabled: busyFlag, onClick: onClose }, '×')
            ),
            h('form', { className: 'dsar-formStack', onSubmit: submitCreate },
              h('div', { className: 'dsar-field' },
                h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-cat-name' }, '分区名称'),
                h('input', { id: 'dsar-cat-name', className: 'dsar-input', type: 'text', value: name, maxLength: 24, placeholder: '例如：编程开发、生活日常、论文研究', onChange: function (event) { setName(event.target.value); }, disabled: busyFlag, autoComplete: 'off' }),
                h('div', { className: 'dsar-fieldHint' }, '2–24 个字；不能与已有分区重名（忽略首尾空格与大小写）。')
              ),
              h('div', { className: 'dsar-field' },
                h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-cat-desc' }, '分区描述'),
                h('textarea', { id: 'dsar-cat-desc', className: 'dsar-textarea', value: description, maxLength: 120, placeholder: '这个分区收纳什么类型的会话？例如：写代码、调试报错、工程结构讨论', onChange: function (event) { setDescription(event.target.value); }, disabled: busyFlag }),
                h('div', { className: 'dsar-fieldHint' }, '1–120 个字，写得越清楚，分类员判断得越稳。')
              ),
              error ? h('div', { className: 'dsar-banner dsar-banner-err', role: 'alert' }, h('div', { className: 'dsar-bannerBody' }, error)) : null,
              h('div', { className: 'dsar-modalFoot' },
                h('button', { type: 'button', className: 'dsar-btn', disabled: busyFlag, onClick: onClose }, '取消'),
                h('button', { type: 'submit', className: 'dsar-btn dsar-btnPrimary', disabled: busyFlag }, busyFlag ? '保存中…' : '创建分区')
              )
            )
          );
        }
        const editedName = String(name || '').trim();
        const editedDescription = String(description || '').trim();
        const targetCategory = mergeTarget ? categories.find(function (item) { return item.id === mergeTarget; }) || null : null;
        return h(ModalFrame, { title: '分区管理', onClose: onClose, busy: busyFlag, wide: true },
          h('div', { className: 'dsar-modalHead' },
            h('div', null, h('h2', { className: 'dsar-modalTitle' }, '分区管理'), h('p', { className: 'dsar-modalSub' }, '改名或改描述不会移动会话；合并与删除请留意下面的说明。')),
            h('button', { type: 'button', className: 'dsar-iconBtn', 'aria-label': '关闭分区管理', disabled: busyFlag, onClick: onClose }, '×')
          ),
          error ? h('div', { className: 'dsar-banner dsar-banner-err', role: 'alert' }, h('div', { className: 'dsar-bannerBody' }, error)) : null,
          h('div', { className: 'dsar-manageGrid' },
            h('div', { className: 'dsar-catPicker', role: 'tablist', 'aria-label': '选择要管理的分区' },
              categories.map(function (category) {
                const active = selected && category.id === selected.id;
                return h('button', { key: category.id, type: 'button', role: 'tab', 'aria-selected': active ? 'true' : 'false', className: 'dsar-catPick' + (active ? ' dsar-catPickActive' : ''), onClick: function () { if (!busyFlag) chooseCategory(category.id); } },
                  h('span', { className: 'dsar-catPickName' }, category.name),
                  h('span', { className: 'dsar-countPill' }, String(category.count || 0))
                );
              })
            ),
            h('div', { className: 'dsar-managePane' },
              h('form', { className: 'dsar-formStack', onSubmit: submitUpdate },
                h('div', { className: 'dsar-field' },
                  h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-edit-name' }, '分区名称'),
                  h('input', { id: 'dsar-edit-name', className: 'dsar-input', type: 'text', value: name, maxLength: 24, onChange: function (event) { setName(event.target.value); }, disabled: busyFlag, autoComplete: 'off' }),
                  h('div', { className: 'dsar-fieldHint' }, '2–24 个字；不能与其他分区重名。')
                ),
                h('div', { className: 'dsar-field' },
                  h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-edit-desc' }, '分区描述'),
                  h('textarea', { id: 'dsar-edit-desc', className: 'dsar-textarea', value: description, maxLength: 120, onChange: function (event) { setDescription(event.target.value); }, disabled: busyFlag }),
                  h('div', { className: 'dsar-fieldHint' }, '1–120 个字。当前分区有 ' + (selected ? (selected.count || 0) : 0) + ' 个归档会话。')
                ),
                h('div', { style: { display: 'flex', justifyContent: 'flex-end' } },
                  h('button', { type: 'submit', className: 'dsar-btn dsar-btnPrimary', disabled: busyFlag || editedName.length < 2 || editedDescription.length < 1 }, busyFlag ? '保存中…' : '保存修改')
                )
              ),
              h('div', { className: 'dsar-divider' }),
              h('div', { className: 'dsar-field' },
                h('div', { className: 'dsar-fieldLabel' }, '合并到其他分区'),
                h('div', { className: 'dsar-fieldHint' }, '把这个分区里的所有会话（包括人工锁定的）和建议一起移到目标分区，然后移除「' + (selected ? selected.name : '') + '」。目标分区的名称与描述保持不变。'),
                mergeOptions.length === 0 ? h('div', { className: 'dsar-fieldHint' }, '没有其他分区可以合并。') : h('div', { className: 'dsar-hintRow' },
                  h('select', { className: 'dsar-select', value: mergeTarget, 'aria-label': '选择合并的目标分区', disabled: busyFlag, onChange: function (event) { setMergeTarget(event.target.value); } },
                    h('option', { value: '' }, '选择目标分区…'),
                    mergeOptions.map(function (option) { return h('option', { key: option.id, value: option.id }, option.name); })
                  ),
                  h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', disabled: busyFlag || !targetCategory, onClick: submitMerge }, '合并并移除当前分区')
                )
              ),
              h('div', { className: 'dsar-dangerZone' },
                h('div', { className: 'dsar-dangerTitle' }, '删除分区'),
                h('div', { className: 'dsar-dangerText' }, '删除后，分区里的人工归属和 AI 归属都会清空，这些会话回到「待整理」，并且会暂时被保护起来，不会被自动分类或自动重建分区；直到你手动点「交给分类员」。'),
                !confirmDelete ? h('div', { style: { display: 'flex', justifyContent: 'flex-start' } },
                  h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnDanger', disabled: busyFlag, onClick: function () { setConfirmDelete(true); } }, '删除分区…')
                ) : h('div', { className: 'dsar-hintRow' },
                  h('span', { className: 'dsar-dangerText' }, '确定删除「' + (selected ? selected.name : '') + '」吗？其中 ' + (selected ? (selected.count || 0) : 0) + ' 个会话会回到待整理。'),
                  h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnDanger', disabled: busyFlag, onClick: submitDelete }, busyFlag ? '处理中…' : '确认删除'),
                  h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', disabled: busyFlag, onClick: function () { setConfirmDelete(false); } }, '取消')
                )
              )
            )
          ),
          h('div', { className: 'dsar-modalFoot' },
            h('button', { type: 'button', className: 'dsar-btn', disabled: busyFlag, onClick: onClose }, '关闭')
          )
        );
      }

      /* ------------------------------------------------------------ hint card */
      function HintCard(props) {
        const item = props.item;
        const hint = item.hint || {};
        const categories = props.categories || [];
        const busy = !!props.busy;
        const isNew = hint.kind === 'new';
        const targetExists = hint.categoryId && categories.some(function (category) { return category.id === hint.categoryId; });
        const [selectedCategory, setSelectedCategory] = useState(isNew ? '' : (targetExists ? hint.categoryId : ''));
        const [name, setName] = useState(isNew && hint.newCategory ? (hint.newCategory.name || '') : '');
        const [description, setDescription] = useState(isNew && hint.newCategory ? (hint.newCategory.description || '') : '');
        const [existingCategory, setExistingCategory] = useState('');
        const badge = statusInfo(item);
        const confidence = confidenceText(hint.confidence);
        const reasonLine = hint.reason || (item.reason || '');
        const editedName = String(name || '').trim();
        const editedDescription = String(description || '').trim();
        const sameNameCategory = isNew ? findSameNameCategory(categories, editedName) : null;
        const canAcceptNew = !busy && (!!sameNameCategory || (editedName.length >= 2 && editedDescription.length >= 1));
        return h('article', { className: 'dsar-card dsar-card-hint' },
          h('div', { className: 'dsar-cardHead' },
            h('div', { className: 'dsar-cardTitleWrap' },
              h('button', { type: 'button', className: 'dsar-cardTitleBtn', title: '查看对话预览', onClick: function () { props.onPreview(item); } }, item.title || '未命名会话'),
              h('div', { className: 'dsar-cardMeta', style: { marginTop: '3px' } },
                h('span', { className: 'dsar-metaPart' }, '工作区：' + (item.workspace || '未分组')),
                h('span', { className: 'dsar-metaDot', 'aria-hidden': 'true' }, '·'),
                h('span', { className: 'dsar-metaPart' }, '最近活动：' + formatRelativeTime(item.lastActivityAt)),
                hint.model ? h('span', { className: 'dsar-metaDot', 'aria-hidden': 'true' }, '·') : null,
                hint.model ? h('span', { className: 'dsar-metaPart' }, '模型 ' + hint.model) : null
              )
            ),
            h('span', { className: 'dsar-badge dsar-badge-' + badge.tone }, badge.text)
          ),
          reasonLine ? h('div', { className: 'dsar-reason' },
            h('div', { className: 'dsar-reasonLine' },
              h('span', { className: 'dsar-reasonLabel' }, '分类员理由'),
              h('span', { className: 'dsar-reasonText' }, reasonLine)
            ),
            h('div', { className: 'dsar-reasonFoot' }, '置信度 ' + (confidence || '未给出') + '，低于自动处理门槛，所以先交给你确认。')
          ) : h('div', { className: 'dsar-reasonFoot' }, '这条归类建议需要你确认。'),
          h('div', { className: 'dsar-hintBox' },
            isNew ? h('div', { className: 'dsar-formStack' },
              h('div', { className: 'dsar-hintLead' }, sameNameCategory
                ? 'AI 建议新建一个分区，但已有同名分区「' + sameNameCategory.name + '」：采纳会直接归入这个已有分区，不会重复新建。'
                : 'AI 建议新建一个分区。你可以先改名字和描述，再决定是否采纳：'),
              h('div', { className: 'dsar-hintEditGrid' },
                h('div', { className: 'dsar-field' },
                  h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-hint-name-' + item.id }, '新分区名称'),
                  h('input', { id: 'dsar-hint-name-' + item.id, className: 'dsar-input', type: 'text', value: name, maxLength: 24, disabled: busy, onChange: function (event) { setName(event.target.value); }, autoComplete: 'off' })
                ),
                h('div', { className: 'dsar-field' },
                  h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-hint-desc-' + item.id }, '新分区描述'),
                  h('input', { id: 'dsar-hint-desc-' + item.id, className: 'dsar-input', type: 'text', value: description, maxLength: 120, disabled: busy, onChange: function (event) { setDescription(event.target.value); }, autoComplete: 'off' })
                )
              ),
              h('div', { className: 'dsar-fieldHint' }, '名称 2–24 字，描述 1–120 字；若名称与已有分区重名，会直接归入那个已有分区。'),
              h('div', { className: 'dsar-hintRow' },
                h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnPrimary', disabled: !canAcceptNew, onClick: function () {
                  if (sameNameCategory) props.onAccept(item, { categoryId: sameNameCategory.id });
                  else props.onAccept(item, { name: editedName, description: editedDescription });
                } }, busy ? '处理中…' : (sameNameCategory ? '采纳并归入「' + sameNameCategory.name + '」' : '采纳并新建分区')),
                h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnDanger', disabled: busy, onClick: function () { props.onIgnore(item); } }, '忽略建议'),
                h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnGhost', disabled: busy, onClick: function () { props.onPreview(item); } }, '查看预览')
              ),
              categories.length > 0 ? h('div', { className: 'dsar-hintRow', style: { borderTop: '1px dashed var(--dsw-alias-border-l2,#d8dde4)', paddingTop: '8px' } },
                h('span', { className: 'dsar-fieldHint', style: { flex: 'none' } }, '或者不新建，直接归入已有分区：'),
                h('select', { className: 'dsar-select', value: existingCategory, 'aria-label': '选择已有分区', disabled: busy, onChange: function (event) { setExistingCategory(event.target.value); } },
                  h('option', { value: '' }, '选择已有分区…'),
                  categories.map(function (category) { return h('option', { key: category.id, value: category.id }, category.name); })
                ),
                h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', disabled: busy || !existingCategory, onClick: function () { if (existingCategory) props.onAccept(item, { categoryId: existingCategory }); } }, '改归所选分区')
              ) : null
            ) : h('div', { className: 'dsar-formStack' },
              h('div', { className: 'dsar-hintLead' }, 'AI 建议把这个会话归入：', h('strong', null, targetExists ? (function () { const found = categories.find(function (category) { return category.id === hint.categoryId; }); return found ? found.name : '（分区已不存在）'; })() : '（原分区已不存在，请改选）')),
              h('div', { className: 'dsar-hintRow' },
                h('label', { className: 'dsar-fieldHint', htmlFor: 'dsar-hint-target-' + item.id, style: { flex: 'none' } }, '采纳时归入：'),
                h('select', { id: 'dsar-hint-target-' + item.id, className: 'dsar-select', value: selectedCategory, disabled: busy || categories.length === 0, onChange: function (event) { setSelectedCategory(event.target.value); } },
                  h('option', { value: '' }, categories.length === 0 ? '还没有分区' : '选择要移入的分区…'),
                  categories.map(function (category) { return h('option', { key: category.id, value: category.id }, category.name); })
                )
              ),
              h('div', { className: 'dsar-hintRow' },
                h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnPrimary', disabled: busy || !selectedCategory, onClick: function () { if (selectedCategory) props.onAccept(item, { categoryId: selectedCategory }); } }, busy ? '处理中…' : (selectedCategory && selectedCategory !== hint.categoryId ? '采纳并移入所选分区' : '采纳建议')),
                h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnDanger', disabled: busy, onClick: function () { props.onIgnore(item); } }, '忽略建议'),
                h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnGhost', disabled: busy, onClick: function () { props.onPreview(item); } }, '查看预览')
              )
            )
          )
        );
      }

      /* ---------------------------------------------------------- session card */
      function SessionCard(props) {
        const item = props.item;
        const categories = props.categories || [];
        const category = props.category || null;
        const busy = !!props.busy;
        const badge = statusInfo(item);
        const status = item.status;
        const statusLabel = item.hold && item.status === 'held' ? (item.hold.reason === 'ignored' ? '已忽略' : '分区已删除') : status;
        const reasonLines = [];
        const reasonFoot = [];
        if (status === 'classified') {
          if (item.reason) reasonLines.push({ label: '归类理由', text: item.reason });
          reasonFoot.push(item.origin === 'user' ? '来源：人工归类' : '来源：AI 归类' + (confidenceText(item.confidence) ? ' · 置信度 ' + confidenceText(item.confidence) : ''));
          if (item.model) reasonFoot.push('模型 ' + item.model);
          if (category) reasonFoot.push('所在分区：' + category.name);
        } else if (status === 'inbox') {
          if (item.reason) reasonLines.push({ label: '待整理说明', text: item.reason });
          if (item.model) reasonFoot.push('模型 ' + item.model);
          reasonFoot.push('分类员没有足够把握直接归类，先放在这里等你处理。');
        } else if (status === 'stale') {
          reasonLines.push({ label: '状态说明', text: '归档会话内容有更新，之前的 AI 归类已经过期，等待重新分类。' });
          if (category) reasonFoot.push('上次归入：' + category.name);
          if (item.model) reasonFoot.push('上次模型 ' + item.model);
        } else if (status === 'held') {
          reasonLines.push({ label: '状态说明', text: item.hold && item.hold.reason === 'ignored' ? '你之前忽略了它的归类建议，所以不再自动整理。' : '它原来所在的分区已被删除，所以回到待整理，并且暂时不会被自动分类或自动重建分区。' });
          reasonFoot.push('想再让分类员判断，请点「重新分类」。');
        } else if (status === 'failed') {
          const failure = item.failure || {};
          const attempts = typeof failure.attempts === 'number' ? failure.attempts : 1;
          const nextRetry = failure.nextRetryAt || 0;
          let retryText = '';
          if (nextRetry > 0 && attempts < MAX_AUTO_ATTEMPTS) {
            const serverNow = typeof props.serverNow === 'number' ? props.serverNow : Date.now();
            const wait = nextRetry - serverNow;
            retryText = wait > 0 ? '将在约 ' + formatWait(wait) + ' 后自动重试。' : '马上会自动重试。';
          } else { retryText = '已停止自动重试，请检查后在设置里确认模型，或手动重新分类。'; }
          reasonLines.push({ label: '失败原因', text: (failure.lastError || '分类失败') + '（已尝试 ' + attempts + ' 次）' });
          reasonFoot.push(retryText);
        } else if (status === 'queued') {
          reasonLines.push({ label: '状态说明', text: '已交给分类员，正在队列里等待阅读会话。' });
        } else if (status === 'classifying') {
          reasonLines.push({ label: '状态说明', text: '分类员正在阅读会话并判断应该归入哪个分区。' });
        } else if (status === 'unclassified') {
          reasonLines.push({ label: '状态说明', text: props.autoClassify ? '还没有归类，稍后会自动交给分类员。' : 'AI 自动整理未开启，所以还没有归类；可以点「交给分类员」手动处理，或在设置里开启自动整理。' });
        }
        const queuedOrClassifying = status === 'queued' || status === 'classifying';
        const requeueLabel = queuedOrClassifying ? (status === 'queued' ? '排队中…' : '分类中…') : ((status === 'unclassified' || status === 'inbox') ? '交给分类员' : '重新分类');
        const requeueTitle = status === 'unclassified' || status === 'inbox' ? '现在交给分类员判断' : '清除当前归属或抑制，交给分类员重新判断';
        return h('article', { className: 'dsar-card' },
          h('div', { className: 'dsar-cardHead' },
            h('div', { className: 'dsar-cardTitleWrap' },
              h('button', { type: 'button', className: 'dsar-cardTitleBtn', title: '查看对话预览', onClick: function () { props.onPreview(item); } }, item.title || '未命名会话'),
              h('div', { className: 'dsar-cardMeta', style: { marginTop: '3px' } },
                h('span', { className: 'dsar-metaPart' }, '工作区：' + (item.workspace || '未分组')),
                h('span', { className: 'dsar-metaDot', 'aria-hidden': 'true' }, '·'),
                h('span', { className: 'dsar-metaPart' }, '最近活动：' + formatRelativeTime(item.lastActivityAt, props.now)),
                status === 'classified' && category ? h('span', { className: 'dsar-metaDot', 'aria-hidden': 'true' }, '·') : null,
                status === 'classified' && category ? h('span', { className: 'dsar-metaPart dsar-metaStrong' }, '分区：' + category.name) : null
              )
            ),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flex: 'none' } },
              status === 'classifying' || status === 'queued' ? h(Spinner) : null,
              h('span', { className: 'dsar-badge dsar-badge-' + badge.tone }, badge.text)
            )
          ),
          h('div', { className: 'dsar-reason' },
            reasonLines.map(function (line, index) {
              return h('div', { key: index, className: 'dsar-reasonLine' },
                h('span', { className: 'dsar-reasonLabel' }, line.label),
                h('span', { className: 'dsar-reasonText' }, line.text)
              );
            }),
            reasonFoot.length > 0 ? h('div', { className: 'dsar-reasonFoot' }, reasonFoot.join(' · ')) : null
          ),
          h('div', { className: 'dsar-cardActions' },
            h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnPrimary', disabled: busy, onClick: function () { props.onUnarchive(item, false); } }, '恢复'),
            h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', disabled: busy, onClick: function () { props.onUnarchive(item, true); } }, '恢复并打开'),
            h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', disabled: busy || queuedOrClassifying, title: requeueTitle, onClick: function () { props.onRequeue(item); } }, requeueLabel),
            h('label', { className: 'dsar-moveWrap', style: { display: 'inline-flex', minWidth: 0 } },
              h('span', { className: 'dsar-srOnly' }, '移动到分区'),
              h('select', { className: 'dsar-select', value: status === 'classified' && category ? item.categoryId : '', disabled: busy || categories.length === 0, 'aria-label': '把「' + (item.title || '未命名会话') + '」移动到分区', onChange: function (event) { const value = event.target.value; if (value) props.onAssign(item, value); } },
                h('option', { value: '' }, categories.length === 0 ? '暂无分区' : '移动到分区…'),
                categories.map(function (entry) { return h('option', { key: entry.id, value: entry.id }, entry.name); })
              )
            ),
            h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnGhost', disabled: busy, onClick: function () { props.onPreview(item); } }, '查看预览')
          )
        );
      }

      /* --------------------------------------------------------------- page */
      function ArchiveRoomPage(props) {
        const ctx = props.ctx;
        const [snapshot, setSnapshot] = useState(null);
        const [loading, setLoading] = useState(true);
        const [error, setError] = useState('');
        const [view, setView] = useState('all');
        const [query, setQuery] = useState('');
        const [busy, setBusy] = useState({});
        const [toast, setToast] = useState(null);
        const [preview, setPreview] = useState(null);
        const [settingsOpen, setSettingsOpen] = useState(false);
        const [models, setModels] = useState({ loading: false, list: [], error: '' });
        const [categoryModal, setCategoryModal] = useState(null);
        const [dragState, setDragState] = useState(null);
        const [dropState, setDropState] = useState(null);
        const dragIdRef = useRef(null);
        const seqRef = useRef(0);
        const snapshotRef = useRef(null);
        const busyRef = useRef({});

        const refresh = useCallback(function (options) {
          const opts = options || {};
          const seq = seqRef.current + 1;
          seqRef.current = seq;
          if (!opts.silent) setLoading(true);
          return apiRequest('/state').then(function (data) {
            if (seq !== seqRef.current) return;
            snapshotRef.current = data;
            setSnapshot(data);
            setError('');
            setLoading(false);
          }).catch(function (err) {
            if (seq !== seqRef.current) return;
            setError(err && err.message ? err.message : String(err));
            setLoading(false);
          });
        }, []);

        useEffect(function () { refresh(); }, [refresh]);

        const showToast = useCallback(function (tone, text) {
          setToast({ tone: tone, text: text, id: Date.now() + Math.random() });
        }, []);

        useEffect(function () {
          if (!toast) return undefined;
          const timer = setTimeout(function () { setToast(null); }, toast.tone === 'err' ? 7000 : 4200);
          return function () { clearTimeout(timer); };
        }, [toast]);

        const queueActive = !!(snapshot && ((snapshot.queue && (snapshot.queue.pending > 0 || snapshot.queue.active > 0)) || (snapshot.sessions || []).some(function (item) { return item.status === 'queued' || item.status === 'classifying'; })));
        useEffect(function () {
          const interval = queueActive ? 1100 : 8000;
          const timer = setInterval(function () {
            if (typeof document !== 'undefined' && document.hidden) return;
            refresh({ silent: true });
          }, interval);
          return function () { clearInterval(timer); };
        }, [queueActive, refresh]);

        useEffect(function () {
          const workspaces = getService(ctx, 'workspaces');
          const list = workspaces && workspaces.list;
          if (!list || typeof list.subscribe !== 'function') return undefined;
          let timer = null;
          const onChange = function () {
            if (timer) clearTimeout(timer);
            timer = setTimeout(function () { timer = null; refresh({ silent: true }); }, 450);
          };
          let unsubscribe = null;
          try { unsubscribe = list.subscribe(onChange); } catch (err) { return undefined; }
          return function () {
            if (timer) clearTimeout(timer);
            if (typeof unsubscribe === 'function') unsubscribe();
            else if (unsubscribe && typeof unsubscribe.unsubscribe === 'function') unsubscribe.unsubscribe();
          };
        }, [ctx, refresh]);

        useEffect(function () {
          if (!snapshot) return;
          if (view.indexOf('category:') === 0) {
            const id = view.slice('category:'.length);
            if (!(snapshot.categories || []).some(function (category) { return category.id === id; })) setView('all');
          }
        }, [snapshot, view]);

        const runAction = useCallback(function (key, fn, successText) {
          if (busyRef.current[key]) return Promise.resolve();
          busyRef.current[key] = true;
          setBusy(function (previous) { const next = Object.assign({}, previous); next[key] = true; return next; });
          return Promise.resolve().then(fn).then(function (result) {
            return refresh({ silent: true }).then(function () {
              if (successText) showToast('ok', typeof successText === 'function' ? successText(result) : successText);
            });
          }).catch(function (err) {
            showToast('err', err && err.message ? err.message : String(err));
            return refresh({ silent: true });
          }).then(function () {
            delete busyRef.current[key];
            setBusy(function (previous) { const next = Object.assign({}, previous); delete next[key]; return next; });
          });
        }, [refresh, showToast]);

        const loadModels = useCallback(function () {
          setModels(function (previous) { return { loading: true, list: previous.list || [], error: '' }; });
          return apiRequest('/models').then(function (data) {
            setModels({ loading: false, list: data && Array.isArray(data.models) ? data.models : [], error: '' });
          }).catch(function (err) {
            setModels({ loading: false, list: [], error: err && err.message ? err.message : String(err) });
          });
        }, []);

        const openPreview = useCallback(function (item) { setPreview({ sessionId: item.id, title: item.title || '未命名会话' }); }, []);
        const closePreview = useCallback(function () { setPreview(null); }, []);

        const handleUnarchive = useCallback(function (item, openSession) {
          return runAction('item:' + item.id, function () {
            return apiRequest('/sessions/unarchive', { method: 'POST', body: { sessionId: item.id } }).then(function () {
              setPreview(function (current) { return current && current.sessionId === item.id ? null : current; });
              if (!openSession) { showToast('ok', '已恢复到会话侧栏'); return null; }
              const uiWorkspace = getService(ctx, 'uiWorkspace');
              if (!uiWorkspace || typeof uiWorkspace.openSession !== 'function') {
                showToast('err', '会话已恢复，但没能自动打开：宿主没有提供打开会话的接口');
                return null;
              }
              return Promise.resolve().then(function () { return uiWorkspace.openSession(item.id); }).then(function () {
                try { const layout = getService(ctx, 'layout'); if (layout && typeof layout.selectPanel === 'function') layout.selectPanel(null); } catch (err) { /* 打开面板失败不影响已恢复 */ }
                showToast('ok', '已恢复并打开会话');
              }).catch(function (err) {
                showToast('err', '会话已恢复，但没能自动打开：' + (err && err.message ? err.message : String(err)));
              });
            });
          }, null);
        }, [ctx, runAction, showToast]);

        const handleRequeue = useCallback(function (item) {
          return runAction('item:' + item.id, function () { return apiRequest('/sessions/requeue', { method: 'POST', body: { sessionId: item.id } }); }, '已交给分类员重新判断，稍等片刻');
        }, [runAction]);

        const handleAssign = useCallback(function (item, categoryId) {
          const category = snapshot && (snapshot.categories || []).find(function (entry) { return entry.id === categoryId; });
          return runAction('item:' + item.id, function () { return apiRequest('/sessions/assign', { method: 'POST', body: { sessionId: item.id, categoryId: categoryId } }); }, '已移入「' + (category ? category.name : '所选分区') + '」');
        }, [runAction, snapshot]);

        const handleAcceptHint = useCallback(function (item, payload) {
          const body = Object.assign({ sessionId: item.id }, payload || {});
          const message = function (result) {
            if (result && result.created === true) return '已采纳建议，新分区「' + (result.categoryName || '') + '」已建好';
            if (result && result.categoryName) return '已采纳建议，已归入「' + result.categoryName + '」';
            return '已采纳建议并完成归类';
          };
          return runAction('hint:' + item.id, function () { return apiRequest('/hints/accept', { method: 'POST', body: body }); }, message);
        }, [runAction]);

        const handleIgnoreHint = useCallback(function (item) {
          return runAction('hint:' + item.id, function () { return apiRequest('/hints/ignore', { method: 'POST', body: { sessionId: item.id } }); }, '已忽略这条建议，不再自动归类');
        }, [runAction]);

        const handleRequeueInbox = useCallback(function () {
          return runAction('inbox', function () { return apiRequest('/sessions/requeue', { method: 'POST', body: { scope: 'inbox' } }); }, function (result) {
            const count = result && typeof result.queued === 'number' ? result.queued : 0;
            return count > 0 ? '已把 ' + count + ' 个待整理会话交给分类员' : '待整理里没有需要处理的会话';
          });
        }, [runAction]);

        const handleToggleAuto = useCallback(function () {
          const current = !!(snapshot && snapshot.preferences && snapshot.preferences.autoClassify);
          return runAction('auto-toggle', function () { return apiRequest('/settings', { method: 'POST', body: { autoClassify: !current } }); }, current ? '已暂停自动整理' : '已开启自动整理');
        }, [runAction, snapshot]);

        const openSettings = useCallback(function () { setSettingsOpen(true); loadModels(); }, [loadModels]);
        const openCreateCategory = useCallback(function () { setCategoryModal({ mode: 'create' }); }, []);
        const openManageCategory = useCallback(function (targetId) { setCategoryModal({ mode: 'manage', targetId: targetId || null }); }, []);
        const closeCategoryModal = useCallback(function () { setCategoryModal(null); }, []);
        const handleCategoryChanged = useCallback(function (message, close) {
          showToast('ok', message);
          refresh({ silent: true });
          if (close) setCategoryModal(null);
        }, [refresh, showToast]);
        const handleSettingsSaved = useCallback(function () {
          setSettingsOpen(false);
          showToast('ok', '设置已保存');
          refresh({ silent: true });
        }, [refresh, showToast]);
        const handlePreviewUnarchive = useCallback(function (item, open) { return handleUnarchive(item, open); }, [handleUnarchive]);

        const commitCategoryOrder = useCallback(function (nextIds) {
          const current = snapshotRef.current;
          if (!current || !Array.isArray(current.categories) || !Array.isArray(nextIds)) return;
          const currentIds = current.categories.map(function (category) { return category.id; });
          if (nextIds.length !== currentIds.length) return;
          let changed = false;
          for (let index = 0; index < nextIds.length; index += 1) if (nextIds[index] !== currentIds[index]) { changed = true; break; }
          if (!changed || busyRef.current['category-order']) return;
          const byId = {};
          current.categories.forEach(function (category) { byId[category.id] = category; });
          if (nextIds.some(function (id) { return !byId[id]; })) return;
          const nextSnapshot = Object.assign({}, current, { categories: nextIds.map(function (id) { return byId[id]; }) });
          snapshotRef.current = nextSnapshot;
          setSnapshot(nextSnapshot);
          runAction('category-order', function () {
            return apiRequest('/categories', { method: 'POST', body: { op: 'reorder', categoryIds: nextIds } });
          }, '分区顺序已保存');
        }, [runAction]);

        const moveCategory = useCallback(function (sourceId, targetId, after) {
          const current = snapshotRef.current;
          if (!current || !Array.isArray(current.categories)) return;
          const nextIds = reorderCategoryIds(current.categories.map(function (category) { return category.id; }), sourceId, targetId, after);
          if (nextIds) commitCategoryOrder(nextIds);
        }, [commitCategoryOrder]);

        const moveCategoryByStep = useCallback(function (categoryId, delta) {
          const current = snapshotRef.current;
          if (!current || !Array.isArray(current.categories)) return;
          const nextIds = shiftCategoryId(current.categories.map(function (category) { return category.id; }), categoryId, delta);
          if (nextIds) commitCategoryOrder(nextIds);
        }, [commitCategoryOrder]);

        const categories = snapshot && Array.isArray(snapshot.categories) ? snapshot.categories : [];
        const categoryMap = useMemo(function () { const map = {}; categories.forEach(function (category) { map[category.id] = category; }); return map; }, [categories]);
        const counts = snapshot && snapshot.counts ? snapshot.counts : { archived: 0, categories: 0, classified: 0, hints: 0, inbox: 0 };
        const prefs = snapshot && snapshot.preferences ? snapshot.preferences : { autoClassify: false, model: '', classifyMode: 'summary', summaryBudget: 5000 };
        const sessions = snapshot && Array.isArray(snapshot.sessions) ? snapshot.sessions : [];
        const list = useMemo(function () { return filterSessions(sessions, { view: view, query: query, categories: categories }); }, [sessions, view, query, categories]);
        const categoryViewId = view.indexOf('category:') === 0 ? view.slice('category:'.length) : '';
        const activeCategory = categoryViewId ? categoryMap[categoryViewId] : null;
        let viewTitle = '全部归档';
        if (view === 'hints') viewTitle = '待确认的建议';
        else if (view === 'inbox') viewTitle = '待整理';
        else if (categoryViewId) viewTitle = activeCategory ? '分区 · ' + activeCategory.name : '分区';
        const diagnostics = snapshot && snapshot.diagnostics ? snapshot.diagnostics : {};
        const health = diagnostics.storeHealth || {};
        const now = Date.now();
        const queuePending = snapshot && snapshot.queue ? (snapshot.queue.pending || 0) : 0;
        const queueActiveNow = snapshot && snapshot.queue ? ((snapshot.queue.pending || 0) + (snapshot.queue.active || 0)) : 0;

        function renderSidebar() {
          const pseudo = [
            { key: 'all', label: '全部归档', count: counts.archived },
            { key: 'hints', label: '待确认', count: counts.hints },
            { key: 'inbox', label: '待整理', count: counts.inbox },
          ];
          return h('aside', { className: 'dsar-side', 'aria-label': '归档分区导航' },
            h('div', { className: 'dsar-sideGroup' }, pseudo.map(function (entry) {
              const active = view === entry.key;
              return h('button', { key: entry.key, type: 'button', className: 'dsar-sideItem' + (active ? ' dsar-sideItemActive' : ''), 'aria-current': active ? 'page' : undefined, onClick: function () { setView(entry.key); } },
                h('span', { className: 'dsar-sideItemLabel' }, entry.label),
                h('span', { className: 'dsar-countPill' }, String(entry.count || 0))
              );
            })),
            h('div', { className: 'dsar-sideLabel' }, h('span', null, '分区'), h('span', null, String(categories.length) + ' / 40')),
            categories.length > 1 ? h('div', { className: 'dsar-sideHint' }, '拖动 ⋮⋮ 调整分区顺序') : null,
            h('div', { className: 'dsar-sideGroup' },
              categories.length === 0 ? h('div', { className: 'dsar-sideEmpty' }, '还没有分区。可以新建一个，或者让分类员在判断需要时替你建。') : categories.map(function (category) {
                const key = 'category:' + category.id;
                const active = view === key;
                const canReorder = categories.length > 1;
                const dragging = dragState === category.id;
                const dropAfter = dropState && dropState.id === category.id && dragIdRef.current !== category.id ? dropState.after : null;
                const rowClass = 'dsar-sideRow' + (dragging ? ' dsar-sideRowDragging' : '') + (dropAfter === false ? ' dsar-sideRowDropBefore' : (dropAfter === true ? ' dsar-sideRowDropAfter' : ''));
                return h('div', {
                  key: category.id, className: rowClass, draggable: canReorder,
                  onDragStart: function (event) {
                    if (!canReorder) return;
                    dragIdRef.current = category.id;
                    try {
                      if (event.dataTransfer) { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', category.id); }
                    } catch (error) { /* 某些环境不提供 dataTransfer，仍可通过 ref 完成排序 */ }
                    setDragState(category.id);
                    setDropState(null);
                  },
                  onDragOver: function (event) {
                    const sourceId = dragIdRef.current;
                    if (!sourceId) return;
                    if (sourceId === category.id) { setDropState(function (previous) { return previous ? null : previous; }); return; }
                    event.preventDefault();
                    try { if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'; } catch (error) { /* ignore */ }
                    const rect = event.currentTarget.getBoundingClientRect();
                    const after = event.clientY > rect.top + rect.height / 2;
                    setDropState(function (previous) { return previous && previous.id === category.id && previous.after === after ? previous : { id: category.id, after: after }; });
                  },
                  onDragLeave: function (event) {
                    try { if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) return; } catch (error) { /* ignore */ }
                    setDropState(function (previous) { return previous && previous.id === category.id ? null : previous; });
                  },
                  onDrop: function (event) {
                    const sourceId = dragIdRef.current;
                    if (!sourceId) return;
                    event.preventDefault();
                    const rect = event.currentTarget.getBoundingClientRect();
                    const after = event.clientY > rect.top + rect.height / 2;
                    dragIdRef.current = null;
                    setDragState(null);
                    setDropState(null);
                    if (sourceId !== category.id) moveCategory(sourceId, category.id, after);
                  },
                  onDragEnd: function () {
                    dragIdRef.current = null;
                    setDragState(null);
                    setDropState(null);
                  },
                },
                  canReorder ? h('span', {
                    className: 'dsar-dragHandle', role: 'button', tabIndex: 0, draggable: true,
                    'aria-label': '拖动调整分区「' + category.name + '」的顺序，聚焦后可按上下方向键移动',
                    title: '拖动调整分区顺序（聚焦后可按 ↑ ↓ 移动）',
                    onKeyDown: function (event) {
                      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                      event.preventDefault();
                      event.stopPropagation();
                      moveCategoryByStep(category.id, event.key === 'ArrowUp' ? -1 : 1);
                    },
                  }, '⋮⋮') : null,
                  h('button', { type: 'button', className: 'dsar-sideItem' + (active ? ' dsar-sideItemActive' : ''), 'aria-current': active ? 'page' : undefined, title: category.description, onClick: function () { setView(key); } },
                    h('span', { className: 'dsar-sideItemLabel' }, category.name),
                    h('span', { className: 'dsar-countPill' }, String(category.count || 0))
                  ),
                  h('button', { type: 'button', className: 'dsar-iconBtn', 'aria-label': '管理分区「' + category.name + '」', title: '管理这个分区', onClick: function () { openManageCategory(category.id); } }, '⋯')
                );
              })
            ),
            h('div', { className: 'dsar-sideFoot' },
              h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-sideAdd', onClick: openCreateCategory }, '＋ 新建分区'),
              categories.length > 0 ? h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnGhost dsar-sideAdd', onClick: function () { openManageCategory(activeCategory ? activeCategory.id : categories[0].id); } }, '管理分区') : null
            )
          );
        }

        function renderBanners() {
          const banners = [];
          if (error && snapshot) {
            banners.push(h('div', { key: 'err', className: 'dsar-banner dsar-banner-err', role: 'alert' },
              h('div', { className: 'dsar-bannerBody' }, '刷新归档室状态失败：' + error + '。当前显示的是上次获取的数据。'),
              h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', onClick: function () { refresh(); } }, '重试')
            ));
          }
          if (health.readOnly) {
            banners.push(h('div', { key: 'readonly', className: 'dsar-banner dsar-banner-err', role: 'alert' }, h('div', { className: 'dsar-bannerBody' }, '归档室状态文件正处于只读保护中：' + (health.issue || '主文件和备份都无法读取') + '。归档会话仍可查看和恢复，但归类、移动与分区修改暂时无法保存。')));
          }
          if (diagnostics.serviceIssue) {
            banners.push(h('div', { key: 'service', className: 'dsar-banner dsar-banner-warn', role: 'status' }, h('div', { className: 'dsar-bannerBody' }, '归档室服务暂时不可用：' + diagnostics.serviceIssue)));
          }
          if (diagnostics.missing > 0) {
            banners.push(h('div', { key: 'missing', className: 'dsar-banner dsar-banner-warn', role: 'status' }, h('div', { className: 'dsar-bannerBody' }, '有 ' + diagnostics.missing + ' 个归档会话暂时读不到（会话日志可能缺失或损坏），它们不会参与分类，也不会被自动移除。')));
          }
          if ((diagnostics.skippedSubagent || 0) > 0 || (diagnostics.skippedBlank || 0) > 0) {
            const pieces = [];
            if (diagnostics.skippedSubagent > 0) pieces.push(diagnostics.skippedSubagent + ' 个子代理会话');
            if (diagnostics.skippedBlank > 0) pieces.push(diagnostics.skippedBlank + ' 个没有对话内容的空会话');
            banners.push(h('div', { key: 'skip', className: 'dsar-banner dsar-banner-info', role: 'status' }, h('div', { className: 'dsar-bannerBody' }, '已自动跳过 ' + pieces.join('、') + '：它们仍保留在归档里，但不会进入分类与列表。')));
          }
          if (!prefs.autoClassify) {
            banners.push(h('div', { key: 'paused', className: 'dsar-banner dsar-banner-info', role: 'status' },
              h('div', { className: 'dsar-bannerBody' }, 'AI 自动整理未开启：新归档的会话，或重新归档后内容有变化的会话，会停在「待整理」，分类员不会自动运行；你可以随时手动「交给分类员」，或在设置里选择分类依据后开启自动整理。'),
              h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', disabled: !!busy['auto-toggle'], onClick: handleToggleAuto }, '开启自动整理')
            ));
          }
          return banners.length > 0 ? h('div', { className: 'dsar-banners', style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, banners) : null;
        }

        function renderList() {
          if (list.length === 0) {
            let title = '这里还没有归档会话';
            let text = '在侧栏某个会话的「更多操作」里选择归档，它就会出现在归档室。归档不会删除对话，随时可以恢复。';
            if (query.trim()) { title = '没有找到匹配的会话'; text = '没有会话匹配「' + query.trim() + '」。可以换个关键词，或者清空搜索框。'; }
            else if (view === 'hints') { title = '没有待确认的建议'; text = '分类员拿不准的时候，才会把问题留到这里。现在它没有需要你确认的事情。'; }
            else if (view === 'inbox') { title = '待整理是空的'; text = '没被归类或因故停在待整理的会话会出现在这里，你可以手动交给分类员。'; }
            else if (categoryViewId) { title = '这个分区里还没有会话'; text = '把归档会话移进来，或者在「待整理」里交给分类员按分区描述归类。'; }
            return h(EmptyState, { title: title, text: text });
          }
          return h('div', { className: 'dsar-list' }, list.map(function (item) {
            if (item.status === 'hint') {
              return h(HintCard, { key: hintKey(item), item: item, categories: categories, busy: !!busy['hint:' + item.id], onAccept: handleAcceptHint, onIgnore: handleIgnoreHint, onPreview: openPreview });
            }
            return h(SessionCard, { key: item.id, item: item, categories: categories, category: item.categoryId ? categoryMap[item.categoryId] || null : null, busy: !!busy['item:' + item.id], autoClassify: !!prefs.autoClassify, serverNow: snapshot.serverNow, now: now, onUnarchive: handleUnarchive, onRequeue: handleRequeue, onAssign: handleAssign, onPreview: openPreview });
          }));
        }

        let content;
        if (!snapshot && loading) {
          content = h('div', { className: 'dsar-center' }, h(Spinner), h('div', null, '正在打开归档室…'));
        } else if (!snapshot && error) {
          content = h('div', { className: 'dsar-center' },
            h('div', { className: 'dsar-banner dsar-banner-err', role: 'alert', style: { maxWidth: '560px', textAlign: 'left' } }, h('div', { className: 'dsar-bannerBody' }, '打开归档室失败：' + error)),
            h('button', { type: 'button', className: 'dsar-btn dsar-btnPrimary', onClick: function () { refresh(); } }, '重试')
          );
        } else if (snapshot) {
          content = h('div', { className: 'dsar-mainInner' },
            h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: '6px 12px' } },
              h('h2', { style: { margin: 0, fontSize: '15px', fontWeight: 650, lineHeight: 1.4 } }, viewTitle),
              h('span', { className: 'dsar-toolCount' }, activeCategory ? activeCategory.description : (view === 'all' ? '共 ' + counts.archived + ' 个归档会话 · 已归类 ' + counts.classified + ' · 待确认 ' + counts.hints + ' · 待整理 ' + counts.inbox : '分类员会按分区描述判断归纳'))
            ),
            renderBanners(),
            h('div', { className: 'dsar-toolbar' },
              h('div', { className: 'dsar-searchWrap' }, h('input', { className: 'dsar-input dsar-searchInput', type: 'search', value: query, placeholder: '搜索标题、工作区或归类理由…', 'aria-label': '搜索归档会话', onChange: function (event) { setQuery(event.target.value); } })),
              h('span', { className: 'dsar-toolCount' }, query.trim() ? '找到 ' + list.length + ' 个' : '显示 ' + list.length + ' 个'),
              queueActiveNow > 0 ? h('span', { className: 'dsar-working' }, h(Spinner), '分类员工作中 · ' + (snapshot.queue.active ? '正在分类' : '排队 ' + queuePending + ' 个')) : null,
              (view === 'inbox' || view === 'all') && counts.inbox > 0 ? h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', disabled: !!busy['inbox'], title: '只处理待整理里未被忽略/未被保护、且没有待确认建议的会话', onClick: handleRequeueInbox }, busy['inbox'] ? '整理中…' : '整理待整理') : null
            ),
            renderList()
          );
        }

        return h('div', { className: 'dsar-root' },
          h('header', { className: 'dsar-top' },
            h('div', { className: 'dsar-topInner' },
              h('div', { className: 'dsar-topRow' },
                h('div', { className: 'dsar-heading' },
                  h('div', { className: 'dsar-mark' }, h(ArchiveIcon, { size: 22 })),
                  h('div', { style: { minWidth: 0 } },
                    h('h1', { className: 'dsar-title' }, '归档室'),
                    h('p', { className: 'dsar-sub' }, snapshot ? ('已归档 ' + counts.archived + ' 个会话 · 已归类 ' + counts.classified + ' 个 · ' + (prefs.autoClassify ? '自动整理开启中' : 'AI 自动整理未开启')) : '归档会话的收纳与管理；AI 自动整理默认关闭，可按需开启')
                  )
                ),
                h('div', { className: 'dsar-topActions' },
                  h('button', { type: 'button', className: 'dsar-btn' + (!prefs.autoClassify ? ' dsar-btnWarnOn' : ''), disabled: !snapshot || !!busy['auto-toggle'], title: '切换自动整理（只影响自动触发，手动交给分类员始终可用）', onClick: handleToggleAuto },
                    h('span', { className: 'dsar-statusDot' + (!prefs.autoClassify ? ' dsar-off' : ''), 'aria-hidden': 'true' }),
                    '自动整理：' + (prefs.autoClassify ? '开' : '关')
                  ),
                  h('button', { type: 'button', className: 'dsar-btn', disabled: loading && !snapshot, title: '重新读取归档室状态', onClick: function () { refresh({ silent: true }); } }, '刷新'),
                  h('button', { type: 'button', className: 'dsar-btn', disabled: !snapshot, onClick: openSettings }, '设置')
                )
              )
            )
          ),
          h('div', { className: 'dsar-body' }, renderSidebar(), h('main', { className: 'dsar-main' }, content)),
          preview ? h(PreviewDrawer, { preview: preview, onClose: closePreview, onUnarchive: handlePreviewUnarchive, busy: !!(preview && busy['item:' + preview.sessionId]) }) : null,
          settingsOpen && snapshot ? h(SettingsModal, { prefs: prefs, models: models, onLoadModels: loadModels, onClose: function () { setSettingsOpen(false); }, onSaved: handleSettingsSaved }) : null,
          categoryModal && snapshot ? h(CategoryModal, { key: categoryModal.mode + ':' + (categoryModal.targetId || ''), modal: categoryModal, categories: categories, onClose: closeCategoryModal, onChanged: handleCategoryChanged, onCreateMode: openCreateCategory }) : null,
          toast ? h('div', { className: 'dsar-toast dsar-toast-' + toast.tone, role: toast.tone === 'err' ? 'alert' : 'status', 'aria-live': toast.tone === 'err' ? 'assertive' : 'polite' },
            h('div', { className: 'dsar-toastText' }, toast.text),
            h('button', { type: 'button', className: 'dsar-iconBtn', 'aria-label': '关闭通知', onClick: function () { setToast(null); } }, '×')
          ) : null
        );
      }

      /* ------------------------------------------------------------------ apply */
      return {
        name: PACKAGE_ID,
        inject: ['slots'],
        apply: function apply(ctx) {
          if (typeof ctx.effect === 'function') {
            ctx.effect(function () {
              if (typeof document === 'undefined' || !document.head) return function () {};
              let tag = document.querySelector('style[data-plugin-css="' + PACKAGE_ID + '/archive-room.css"]');
              const created = !tag;
              if (!tag) {
                tag = document.createElement('style');
                tag.dataset.plugin = PACKAGE_ID;
                tag.dataset.pluginCss = PACKAGE_ID + '/archive-room.css';
                tag.textContent = CSS_TEXT;
                document.head.appendChild(tag);
              }
              return function () { if (created && tag && tag.parentNode) tag.parentNode.removeChild(tag); };
            }, PACKAGE_ID + ': styles');
          }
          const slots = ctx.slots || (typeof ctx.get === 'function' ? ctx.get('slots') : null);
          if (!slots || typeof slots.register !== 'function') return;
          const injector = ctx.slots && typeof ctx.slots.inject === 'function' ? ctx.slots : (typeof slots.inject === 'function' ? slots : null);
          if (!injector) return;
          const Root = function ArchiveRoomRoot() { return h(ArchiveRoomPage, { ctx: ctx }); };
          injector.inject('main', function () { return slots.register({ name: 'main', key: PANEL_ID }, Root); });
          injector.inject('sidebar.panellist', function () { return slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 30, label: function () { return '归档室'; } }, SidebarIcon); });
        },
        __test: { formatRelativeTime: formatRelativeTime, filterSessions: filterSessions, reorderCategoryIds: reorderCategoryIds, shiftCategoryId: shiftCategoryId, statusInfo: statusInfo, confidenceText: confidenceText, formatWait: formatWait, hintKey: hintKey, findSameNameCategory: findSameNameCategory, parseSummaryBudget: parseSummaryBudget, getService: getService },
      };
    },
  });
})();
