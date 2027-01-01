import { translate } from './i18n.mjs';

/** 归档室统一错误：带稳定的 code、消息键 + 参数与 HTTP status，由路由按请求语言渲染。 */
export class ArchiveError extends Error {
  constructor(code, key, params = {}, status = 400) {
    super(typeof key === 'string' ? key : 'errors.internal');
    this.name = 'ArchiveError';
    this.code = code;
    this.key = typeof key === 'string' ? key : 'errors.internal';
    this.params = params && typeof params === 'object' ? params : {};
    this.status = status;
  }

  localize(locale) {
    return translate(locale, this.key, this.params);
  }
}

export function toArchiveError(error) {
  if (error instanceof ArchiveError) return error;
  const raw = error && typeof error.message === 'string' && error.message ? error.message : String(error);
  const wrapped = new ArchiveError('INTERNAL_ERROR', 'errors.internal', {}, 500);
  wrapped.rawMessage = raw;
  wrapped.cause = error;
  return wrapped;
}
