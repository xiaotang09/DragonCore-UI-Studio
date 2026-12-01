/* ===========================================================
   runtime-main/server.js — 服务端子进程管理（不依赖 Electron）
   职责：spawn / 日志 / 就绪检测 / 控制台输入 / 优雅停止 / 进程树清理
   =========================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { ensureDir } = require('./util');

const READY_RE = /Done \(|完成 \(|For help, type|服务器启动完成/i;

function decodeChunk(buf) {
  let s = buf.toString('utf8');
  if (s.indexOf('\uFFFD') >= 0) {
    try { s = new TextDecoder('gbk').decode(buf); } catch (e) { /* ignore */ }
  }
  return s;
}

class ServerRunner {
  constructor(opts) {
    opts = opts || {};
    this.instanceDir = opts.instanceDir || '';
    this.projectId = opts.projectId || '';
    this.logDir = opts.logDir || '';
    this.onLog = opts.onLog || (() => {});
    this.onStatus = opts.onStatus || (() => {});
    this.proc = null;
    this.logStream = null;
    this.lines = [];
    this.buf = { out: '', err: '' };
    this.stopping = false;
    this.readyTimer = null;
    this.stopWaiters = [];
    this.status = {
      running: false, ready: false, pid: 0, port: 0,
      startedAt: 0, exitCode: null, error: '', command: ''
    };
  }

  getLogs(limit) {
    const n = Math.max(1, Number(limit) || 800);
    return this.lines.slice(-n);
  }

  clearLogs() {
    this.lines = [];
  }

  _emitStatus() {
    try { this.onStatus(this.statusData()); } catch (e) { /* ignore */ }
  }

  statusData() {
    return Object.assign({}, this.status, { projectId: this.projectId });
  }

  _log(line, stream) {
    if (line === undefined || line === null || line === '') return;
    const item = { t: Date.now(), text: String(line), stream: stream || 'out' };
    this.lines.push(item);
    if (this.lines.length > 3000) this.lines.splice(0, this.lines.length - 3000);
    if (this.logStream) { try { this.logStream.write(item.text + '\n'); } catch (e) { /* ignore */ } }
    try { this.onLog(item); } catch (e) { /* ignore */ }
    if (!this.status.ready && READY_RE.test(item.text)) {
      this.status.ready = true;
      this._emitStatus();
    }
  }

  _pump(stream, chunk) {
    const key = stream === 'err' ? 'err' : 'out';
    const text = this.buf[key] + decodeChunk(chunk);
    const parts = text.split(/\r?\n/);
    this.buf[key] = parts.pop() || '';
    parts.forEach((line) => this._log(line, stream));
  }

  _resolveStart(opts) {
    const inst = this.instanceDir;
    if (opts.command) return { cmd: opts.command, args: opts.args || [] };
    let start = String(opts.startFile || '').trim();
    const has = (p) => { try { return fs.statSync(path.join(inst, p)).isFile(); } catch (e) { return false; } };
    if (!start) {
      if (has('start.bat')) start = 'start.bat';
      else if (has('start.cmd')) start = 'start.cmd';
      else if (has('server.jar')) start = 'server.jar';
      else if (has('start.sh')) start = 'start.sh';
      else return { error: '实例目录里没有 start.bat / server.jar，无法启动' };
    }
    const ext = path.extname(start).toLowerCase();
    // 启动文件必须落在实例目录内，且路径不能带 cmd.exe 元字符（& | < > ^ % !）
    const absStart = path.resolve(inst, start);
    const instRoot = path.resolve(inst);
    if (absStart !== instRoot && !absStart.startsWith(instRoot + path.sep)) {
      return { error: '启动文件不能位于实例目录之外：' + start };
    }
    if (process.platform === 'win32' && /[&|<>^%!]/.test(absStart)) {
      return { error: '启动文件路径包含不安全字符（& | < > ^ % !），请重命名目录或文件' };
    }
    if (ext === '.jar') {
      if (!opts.javaPath) return { error: '没有可用的 Java，无法启动 server.jar' };
      const mem = Math.max(512, Number(opts.memoryMb) || 2048);
      const args = [
        '-Xms' + Math.max(256, Math.floor(mem / 2)) + 'M',
        '-Xmx' + mem + 'M',
        '-Dfile.encoding=UTF-8',
        '-Duser.language=en',
        '-jar', absStart, 'nogui'
      ];
      return { cmd: opts.javaPath, args };
    }
    if (ext === '.bat' || ext === '.cmd') {
      if (process.platform === 'win32') {
        // 不要自己给路径加引号：Node 会给含空格的参数加引号，
        // cmd 再收到 \"...\" 会当成命令名的一部分（路径含空格时直接失败）。
        // 用 call + 绝对路径，由 Node 负责参数转义。
        return { cmd: 'cmd.exe', args: ['/d', '/s', '/c', 'call', absStart] };
      }
      return { cmd: 'sh', args: [absStart] };
    }
    if (ext === '.sh') return { cmd: 'sh', args: [absStart] };
    return { cmd: absStart, args: [] };
  }

  async start(opts) {
    opts = opts || {};
    if (this.proc) return { ok: false, error: '服务端已经在运行' };
    if (!this.instanceDir || !fs.existsSync(this.instanceDir)) return { ok: false, error: '实例目录不存在' };
    const resolved = this._resolveStart(opts);
    if (resolved.error) return { ok: false, error: resolved.error };
    this.status = {
      running: true, ready: false, pid: 0, port: Number(opts.port) || 0,
      startedAt: Date.now(), exitCode: null, error: '',
      command: [resolved.cmd].concat(resolved.args || []).join(' ')
    };
    this.stopping = false;
    this.buf = { out: '', err: '' };
    if (this.logDir) {
      try {
        ensureDir(this.logDir);
        this.logStream = fs.createWriteStream(path.join(this.logDir, 'server.log'), { flags: 'a' });
      } catch (e) { this.logStream = null; }
    }
    this._log('> ' + this.status.command);
    const env = Object.assign({}, process.env, opts.env || {});
    if (opts.javaPath) {
      // start.bat 里通常直接写 java：把选中的 Java 放到 PATH 最前，保证 1.12.2 用到 Java 8
      const jdir = path.dirname(opts.javaPath);
      const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') || 'PATH';
      env[pathKey] = jdir + path.delimiter + (env[pathKey] || '');
    }
    try {
      this.proc = spawn(resolved.cmd, resolved.args || [], {
        cwd: this.instanceDir,
        env,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe']
      });
    } catch (e) {
      this.proc = null;
      this.status = Object.assign(this.status, { running: false, error: e.message });
      this._emitStatus();
      return { ok: false, error: e.message };
    }
    const proc = this.proc;
    proc.stdout.on('data', (c) => this._pump('out', c));
    proc.stderr.on('data', (c) => this._pump('err', c));
    proc.on('error', (e) => {
      this.status.running = false;
      this.status.error = e.message;
      this._log('[启动失败] ' + e.message, 'err');
      this._emitStatus();
      this._releaseWaiters();
    });
    proc.on('exit', (code, signal) => {
      this._log('[进程退出] code=' + code + (signal ? ' signal=' + signal : ''), 'err');
      this.status.running = false;
      this.status.ready = false;
      this.status.exitCode = code;
      if (!this.stopping && code !== 0) this.status.error = '服务端异常退出（code=' + code + '）';
      this.proc = null;
      if (this.logStream) { try { this.logStream.end(); } catch (e) { /* ignore */ } this.logStream = null; }
      this.buf = { out: '', err: '' };
      this._emitStatus();
      this._releaseWaiters();
    });
    const started = await new Promise((resolve) => {
      proc.once('spawn', () => resolve({ ok: true }));
      proc.once('error', (e) => resolve({ ok: false, error: e.message }));
    });
    if (!started.ok) {
      this.proc = null;
      this.status = Object.assign(this.status, { running: false, error: started.error });
      this._emitStatus();
      return started;
    }
    this.status.pid = proc.pid || 0;
    this._emitStatus();
    const timeout = Math.max(10000, Number(opts.readyTimeout) || 180000);
    this.readyTimer = setTimeout(() => {
      if (this.proc && !this.status.ready) {
        this.status.error = '等待启动完成超时，请查看日志（可能缺 Java、端口被占用或服务端报错）';
        this._emitStatus();
      }
    }, timeout);
    return { ok: true, status: this.statusData() };
  }

  send(cmd) {
    if (!this.proc || !this.proc.stdin || this.proc.stdin.destroyed) return false;
    const line = String(cmd === undefined || cmd === null ? '' : cmd).replace(/[\r\n]+/g, ' ').trim();
    if (!line) return false;
    try {
      this.proc.stdin.write(line + '\n');
      this._log('> ' + line, 'cmd');
      return true;
    } catch (e) { return false; }
  }

  _releaseWaiters() {
    const list = this.stopWaiters.splice(0);
    list.forEach((fn) => { try { fn(); } catch (e) { /* ignore */ } });
  }

  _killTree() {
    const pid = this.proc && this.proc.pid;
    if (!pid) return;
    try {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 8000 });
      } else {
        try { process.kill(-pid, 'SIGKILL'); } catch (e) { try { process.kill(pid, 'SIGKILL'); } catch (err) { /* ignore */ } }
      }
    } catch (e) { /* ignore */ }
  }

  stop(opts) {
    opts = opts || {};
    if (!this.proc) return Promise.resolve({ ok: true, already: true });
    this.stopping = true;
    clearTimeout(this.readyTimer);
    this.send('stop');
    const waitMs = Math.max(1000, Number(opts.timeout) || 20000);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.proc) {
          this._log('[强制结束] 等待 stop 超时，结束进程树', 'warn');
          this._killTree();
        }
        setTimeout(() => resolve({ ok: true, forced: true }), 600);
      }, waitMs);
      this.stopWaiters.push(() => { clearTimeout(timer); resolve({ ok: true, forced: false }); });
    });
  }

  /* 程序退出时同步清理，避免残留 Java */
  killNow() {
    clearTimeout(this.readyTimer);
    if (!this.proc) return;
    try { this.proc.stdin.end(); } catch (e) { /* ignore */ }
    this._killTree();
    this.proc = null;
    this.status.running = false;
    this.status.ready = false;
  }

  dispose() {
    this.killNow();
    if (this.logStream) { try { this.logStream.end(); } catch (e) { /* ignore */ } this.logStream = null; }
  }
}

module.exports = { ServerRunner, READY_RE, decodeChunk };
