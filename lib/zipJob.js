/* ===========================================================
   lib/zipJob.js — 主进程流式 ZIP 任务（CJS 共享模块）
   Electron / IPC 与文件操作分离；fs、path、定时器均可注入，便于 Node 单测。
   =========================================================== */
const path = require('path');
const fs = require('fs');
const zipUtil = require('../src/zip-util');

const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;

function toNodeBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (typeof data === 'string') return Buffer.from(data, 'utf8');
  return null;
}

/* writeSync 允许短写；只有返回 0 或非法长度才视为失败 */
function writeAll(io, fd, buf) {
  let offset = 0;
  while (offset < buf.length) {
    const written = io.writeSync(fd, buf, offset, buf.length - offset);
    if (!Number.isInteger(written) || written <= 0 || written > buf.length - offset) {
      throw new Error('ZIP 文件写入未完成');
    }
    offset += written;
  }
}

function targetKey(filePath, platform) {
  return platform === 'win32' ? filePath.toLowerCase() : filePath;
}

function createZipJobManager(options) {
  const opt = options || {};
  const io = opt.fs || fs;
  const paths = opt.path || path;
  const platform = opt.platform || process.platform;
  const pid = opt.pid || process.pid;
  const now = opt.now || Date.now;
  const setTimer = opt.setTimeout || setTimeout;
  const clearTimer = opt.clearTimeout || clearTimeout;
  const timeoutMs = opt.timeoutMs == null ? DEFAULT_TIMEOUT_MS : opt.timeoutMs;
  const dosTime = opt.dosTime || zipUtil.dosTime;
  const jobs = new Map();
  const targets = new Set();
  let seq = 0;

  function closeJob(job) {
    if (job.fd == null) return;
    const fd = job.fd;
    job.fd = null;
    try { io.closeSync(fd); } catch (e) { /* 关闭失败也要继续清理临时文件 */ }
  }

  function abort(token) {
    const job = jobs.get(token);
    if (!job) return false;
    clearTimer(job.timer);
    closeJob(job);
    try { io.unlinkSync(job.path); } catch (e) { /* 已删除或从未创建时无需处理 */ }
    jobs.delete(token);
    targets.delete(job.finalKey);
    return true;
  }

  function cleanup() {
    Array.from(jobs.keys()).forEach(abort);
  }

  function begin(finalPath) {
    if (typeof finalPath !== 'string' || !finalPath) return { ok: false, error: 'ZIP 保存路径无效' };
    let resolved;
    try {
      resolved = paths.resolve(finalPath);
    } catch (err) {
      return { ok: false, error: err.message };
    }
    const finalKey = targetKey(resolved, platform);
    if (targets.has(finalKey)) return { ok: false, error: '该 ZIP 正在导出，请完成后再试' };
    const token = 'zip' + (++seq) + '_' + now().toString(36);
    const tmpPath = resolved + '.' + pid + '.' + token + '.part';
    let fd;
    try {
      fd = io.openSync(tmpPath, 'wx');
    } catch (err) {
      return { ok: false, error: err.message };
    }
    targets.add(finalKey);
    const job = {
      fd, path: tmpPath, finalPath: resolved, finalKey, offset: 0,
      central: [], names: new Set(), timer: 0
    };
    jobs.set(token, job);
    try {
      job.timer = setTimer(() => abort(token), timeoutMs);
    } catch (err) {
      abort(token);
      return { ok: false, error: err.message };
    }
    return { ok: true, token, path: resolved };
  }

  function add(token, entry) {
    const job = jobs.get(token);
    if (!job) return { ok: false, error: 'ZIP 任务不存在' };
    const input = entry || {};
    const name = zipUtil.safeZipName(input.name);
    let buf;
    try { buf = toNodeBuffer(input.data); } catch (err) { buf = null; }
    if (!name || !buf) return { ok: false, error: 'ZIP 条目无效：' + input.name };

    const nameBuf = Buffer.from(name, 'utf8');
    const nameKey = name.toLowerCase();
    const entrySize = 30 + nameBuf.length + buf.length;
    if (job.names.has(nameKey)) {
      abort(token);
      return { ok: false, error: 'ZIP 条目重名：' + name };
    }
    if (job.central.length >= 65535 || nameBuf.length > 65535 || buf.length > 0xffffffff
        || job.offset + entrySize > 0xffffffff) {
      abort(token);
      return { ok: false, error: 'ZIP 超出格式或大小上限' };
    }

    try {
      const crc = zipUtil.crc32(buf);
      const dt = dosTime();
      writeAll(io, job.fd, zipUtil.localHeader(nameBuf, crc, buf.length, dt));
      writeAll(io, job.fd, nameBuf);
      writeAll(io, job.fd, buf);
      job.names.add(nameKey);
      job.central.push({ nameBuf, crc, size: buf.length, offset: job.offset, dt });
      job.offset += entrySize;
      return { ok: true };
    } catch (err) {
      abort(token);
      return { ok: false, error: err.message };
    }
  }

  function end(token) {
    const job = jobs.get(token);
    if (!job) return { ok: false, error: 'ZIP 任务不存在' };
    try {
      let cdSize = 0;
      job.central.forEach((r) => {
        const b = Buffer.concat([
          zipUtil.centralHeader(r.nameBuf, r.crc, r.size, r.offset, r.dt), r.nameBuf
        ]);
        writeAll(io, job.fd, b);
        cdSize += b.length;
      });
      writeAll(io, job.fd, zipUtil.eocd(job.central.length, cdSize, job.offset));
      clearTimer(job.timer);
      // close 失败也必须终止任务，不能带着未成功关闭的 fd 进入 rename
      const fd = job.fd;
      io.closeSync(fd);
      job.fd = null;
      // 临时文件与目标同目录：完整关闭后才原子替换，rename 失败时旧包保持不变
      io.renameSync(job.path, job.finalPath);
      jobs.delete(token);
      targets.delete(job.finalKey);
      return { ok: true, path: job.finalPath };
    } catch (err) {
      abort(token);
      return { ok: false, error: err.message };
    }
  }

  return { begin, add, end, abort, cleanup };
}

/* 保持原有 IPC 频道与返回结构；对话框只在注册层出现 */
function register(ipcMain, dialog, fs, winRef, options) {
  const opt = options || {};
  const manager = opt.manager || createZipJobManager(Object.assign({ fs }, opt));
  ipcMain.handle('zip-begin', async (e, opt) => {
    const input = opt || {};
    const res = await dialog.showSaveDialog(winRef && winRef() || undefined, {
      title: input.title || '导出 ZIP',
      defaultPath: input.defaultPath || 'export.zip',
      filters: input.filters || [{ name: 'ZIP 压缩包', extensions: ['zip'] }]
    });
    if (res.canceled || !res.filePath) return { ok: false };
    return manager.begin(res.filePath);
  });
  /* MCP / 自动化用：由调用方给定输出绝对路径，不弹保存对话框（仅允许写 .dcproj 项目包） */
  ipcMain.handle('zip-begin-at', async (e, opt) => {
    const input = opt || {};
    const win = winRef && winRef();
    if (win && e.sender !== win.webContents) return { ok: false, error: '拒绝来自不可信页面的请求' };
    const target = String(input.path || '').trim();
    if (!target || !path.isAbsolute(target)) return { ok: false, error: '导出路径必须是绝对路径' };
    if (!/\.dcproj$/i.test(target)) return { ok: false, error: '导出路径必须以 .dcproj 结尾' };
    return manager.begin(target);
  });
  ipcMain.handle('zip-add', async (e, opt) => manager.add(opt && opt.token, opt));
  ipcMain.handle('zip-end', async (e, opt) => manager.end(opt && opt.token));
  ipcMain.handle('zip-abort', async (e, opt) => {
    manager.abort(opt && opt.token);
    return { ok: true };
  });
  return manager;
}

module.exports = {
  DEFAULT_TIMEOUT_MS, toNodeBuffer, writeAll, targetKey,
  createZipJobManager, register
};
