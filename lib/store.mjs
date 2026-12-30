import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ArchiveError } from './errors.mjs';
import { emptyState, normalizeState } from './state.mjs';

/**
 * 归档室自有状态存储：串行读改写、原子落盘、保留上一份备份。
 * 主文件与备份都损坏时进入只读保护，绝不覆盖可能的证据。
 */
export class ArchiveStore {
  constructor({ dir, fileName = 'state.json' }) {
    if (!dir) throw new Error('ArchiveStore requires a directory');
    this.dir = dir;
    this.file = join(dir, fileName);
    this.backupFile = this.file + '.bak';
    this.state = emptyState();
    this.health = { ok: true, readOnly: false, recoveredFromBackup: false, issue: null, path: this.file };
    this._queue = Promise.resolve();
    this._tmp = 0;
    this._skipBackupOnce = false;
  }

  _describe(file, error) {
    if (error && error.code === 'ENOENT') return file + ' 不存在';
    if (error instanceof SyntaxError) return file + ' 不是有效的 JSON';
    return file + ' 无法读取（' + (error && error.message ? error.message : String(error)) + '）';
  }

  async _loadFile(file) {
    const text = await readFile(file, 'utf8');
    return normalizeState(JSON.parse(text));
  }

  async init() {
    let primaryError = null;
    try {
      this.state = await this._loadFile(this.file);
      return this.health;
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        // 主文件不存在：完全没有存档视为首次使用；只有备份时尝试从备份找回。
        try {
          this.state = await this._loadFile(this.backupFile);
          this.health = { ok: true, readOnly: false, recoveredFromBackup: true, issue: '主文件缺失，已从备份恢复', path: this.file };
          this._skipBackupOnce = true;
          return this.health;
        } catch (backupError) {
          if (backupError && backupError.code === 'ENOENT') {
            this.state = emptyState();
            this.health = { ok: true, readOnly: false, recoveredFromBackup: false, issue: null, path: this.file };
            return this.health;
          }
          this.state = emptyState();
          this.health = { ok: false, readOnly: true, recoveredFromBackup: false, issue: this._describe(this.backupFile, backupError), path: this.file };
          return this.health;
        }
      }
      primaryError = error;
    }

    // 主文件存在但不可用：尝试备份。
    try {
      this.state = await this._loadFile(this.backupFile);
      this.health = {
        ok: true,
        readOnly: false,
        recoveredFromBackup: true,
        issue: '主状态文件无效，已从备份恢复：' + this._describe(this.file, primaryError),
        path: this.file,
      };
      this._skipBackupOnce = true;
      return this.health;
    } catch (backupError) {
      this.state = emptyState();
      this.health = {
        ok: false,
        readOnly: true,
        recoveredFromBackup: false,
        issue: '主状态文件与备份都不可用。' + this._describe(this.file, primaryError) + '；' + this._describe(this.backupFile, backupError),
        path: this.file,
      };
      return this.health;
    }
  }

  read() {
    return structuredClone(this.state);
  }

  _assertWritable() {
    if (this.health.readOnly) {
      throw new ArchiveError('STORE_READ_ONLY', '归档室状态文件损坏，当前为只读保护。请先备份并修复 ' + this.file + ' 或同名 .bak 文件。', 503);
    }
  }

  async _persist(next) {
    await mkdir(dirname(this.file), { recursive: true });
    if (!this._skipBackupOnce) {
      try {
        await copyFile(this.file, this.backupFile);
      } catch (error) {
        if (!error || error.code !== 'ENOENT') throw error;
      }
    } else {
      this._skipBackupOnce = false;
    }
    const temp = this.file + '.' + process.pid + '.' + (++this._tmp) + '.tmp';
    await writeFile(temp, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    await rename(temp, this.file);
  }

  /**
   * 在串行队列里读改写状态。mutator 接收一份草稿，可直接修改或返回新对象。
   * 校验失败/写盘失败时内存状态保持不变。
   */
  update(mutator) {
    const run = this._queue.then(async () => {
      this._assertWritable();
      const draft = structuredClone(this.state);
      const result = await mutator(draft);
      const next = normalizeState(result === undefined ? draft : result);
      await this._persist(next);
      this.state = next;
      return structuredClone(next);
    });
    this._queue = run.then(() => undefined, () => undefined);
    return run;
  }
}
