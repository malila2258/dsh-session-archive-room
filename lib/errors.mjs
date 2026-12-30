/** 归档室统一错误：带稳定的 code 与 HTTP 语义的 status，路由层原样映射。 */
export class ArchiveError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'ArchiveError';
    this.code = code;
    this.status = status;
  }
}

export function toArchiveError(error) {
  if (error instanceof ArchiveError) return error;
  const message = error && typeof error.message === 'string' && error.message ? error.message : String(error);
  return new ArchiveError('INTERNAL_ERROR', message, 500);
}
