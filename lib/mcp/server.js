'use strict';
/* ===========================================================
   lib/mcp/server.js — MCP 管理器（内置在 Electron 主进程）
   负责：设置读写 / 令牌 / 启停 / 渲染层转发队列 / 审计日志 /
         资源订阅推送 / 自检 / 配置生成 / IPC 注册
   =========================================================== */

const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const { createMcpCore } = require('./protocol');
const { createMcpHttpServer } = require('./transport-http');
const { createVisualService } = require('./visual');
const { buildConfigs } = require('./configTemplates');

const PERM_KEYS = ['core', 'data', 'assets', 'library', 'audit', 'snapshots', 'runtime', 'control'];
const QUALITIES = ['small', 'standard', 'high'];
const DEFAULT_PORT = 17321;
const AUDIT_MAX_BYTES = 1024 * 1024;
const RECENT_MAX = 200;

function defaultConfig() {
  return {
    enabled: false,
    port: DEFAULT_PORT,
    token: '',
    readOnly: false,
    perms: { core: true, data: true, assets: true, library: true, audit: true, snapshots: false, runtime: false, control: false },
    confirmDangerous: true,
    autoScreenshot: true,
    shotQuality: 'standard',
    followAI: true
  };
}

function normalizeConfig(raw) {
  const d = defaultConfig();
  const o = raw && typeof raw === 'object' ? raw : {};
  const out = Object.assign({}, d, { perms: Object.assign({}, d.perms) });
  out.enabled = !!o.enabled;
  const port = Number(o.port);
  out.port = (Number.isInteger(port) && port >= 0 && port <= 65535) ? port : d.port;
  out.token = (typeof o.token === 'string' && /^[a-f0-9]{16,128}$/i.test(o.token)) ? o.token : '';
  out.readOnly = !!o.readOnly;
  out.confirmDangerous = o.confirmDangerous !== false;
  out.autoScreenshot = o.autoScreenshot !== false;
  out.shotQuality = QUALITIES.indexOf(o.shotQuality) >= 0 ? o.shotQuality : 'standard';
  out.followAI = o.followAI !== false;
  if (o.perms && typeof o.perms === 'object') {
    PERM_KEYS.forEach((k) => { if (typeof o.perms[k] === 'boolean') out.perms[k] = o.perms[k]; });
  }
  return out;
}

function sanitizeArgs(value, depth, seen) {
  if (depth > 6) return '[…]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.length > 140) return value.slice(0, 140) + '…(' + value.length + '字)';
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    const arr = value.slice(0, 12).map((x) => sanitizeArgs(x, depth + 1, seen));
    if (value.length > 12) arr.push('…共' + value.length + '项');
    return arr;
  }
  if (typeof value === 'object') {
    const s = seen || new Set();
    if (s.has(value)) return '[循环]';
    s.add(value);
    const out = {};
    Object.keys(value).slice(0, 30).forEach((k) => {
      if (/token|secret|password/i.test(k)) { out[k] = '[已隐藏]'; return; }
      out[k] = sanitizeArgs(value[k], depth + 1, s);
    });
    return out;
  }
  return String(value);
}

  function summarizeResult(result) {
    const r = result && typeof result === 'object' ? result : {};
    const content = Array.isArray(r.content) ? r.content : [];
    const types = [];
    let text = '';
    content.forEach((c) => {
      if (!c || !c.type) return;
      if (types.indexOf(c.type) < 0) types.push(c.type);
      if (c.type === 'text' && !text) text = String(c.text || '').slice(0, 400);
    });
    const contents = Array.isArray(r.contents) ? r.contents : [];
    contents.forEach((c) => {
      if (!c) return;
      const t = c.mimeType || (c.blob ? 'blob' : 'text');
      if (types.indexOf(t) < 0) types.push(t);
      if (!text && typeof c.text === 'string') text = c.text.slice(0, 400);
    });
    return { isError: !!r.isError, types: types, text: text };
  }

function createMcpManager(opts) {
  const settings = opts.settings;
  const saveSettings = typeof opts.saveSettings === 'function' ? opts.saveSettings : () => {};
  const getWindow = typeof opts.getWindow === 'function' ? opts.getWindow : () => null;
  const userDataDir = opts.userDataDir || '';
  const appVersion = opts.appVersion || '1.0.0';
  const shell = opts.shell || null;
  const log = typeof opts.log === 'function' ? opts.log : () => {};

  if (!settings.mcp || typeof settings.mcp !== 'object') settings.mcp = defaultConfig();
  const cfg = normalizeConfig(settings.mcp);
  settings.mcp = cfg;

  const homeDir = opts.homeDir || os.homedir();
  const appDataDir = opts.appDataDir || process.env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
  const lastClientBackup = new Map();
  const auditPath = path.join(userDataDir || '.', 'mcp-audit.log');
  const recent = [];
  const pending = new Map();
  const subsByUri = new Map();
  const subsBySession = new Map();
  let transport = null;
  let visual = null;
  let running = false;
  let actualPort = 0;
  let lastError = '';
  let starting = null;
  let reqSeq = 0;
  const activeCalls = new Map();
  const lastSentHash = new Map();
  let changeTimer = 0;
  let changeInfo = {};
  let flushingChange = false;
  let changeDirty = false;
  let lastPushAt = 0;
  let registered = false;

  function persist() {
    settings.mcp = cfg;
    try { saveSettings(); } catch (e) { log('mcp saveSettings failed: ' + e.message); }
  }

  function ensureToken() {
    if (!cfg.token) {
      cfg.token = crypto.randomBytes(16).toString('hex');
      persist();
    }
    return cfg.token;
  }

  function emit(type, data) {
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    try { win.webContents.send('mcp:event', Object.assign({ type }, data || {})); } catch (e) { /* ignore */ }
  }

  function trustedSender(e) {
    const win = getWindow();
    if (!win || win.isDestroyed()) return false;
    try { return e.sender === win.webContents; } catch (err) { return false; }
  }

  function rejectAllPending(message) {
    pending.forEach((entry) => { try { entry.reject(new Error(message)); } catch (e) { /* ignore */ } });
    pending.clear();
  }

  function sendRendererCancel(rendererId, reason) {
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    try { win.webContents.send('mcp:cancel', { id: rendererId, reason: reason || '请求已取消' }); } catch (e) { /* ignore */ }
  }

  /* 不再用单一全局队列：并发安全交给渲染层（写工具/截图走互斥链，纯只读元数据工具不排队） */
  function rendererRequest(method, params, timeoutMs, options) {
    return new Promise((resolve, reject) => {
      const win = getWindow();
      if (!win || win.isDestroyed()) { reject(new Error('编辑器窗口不存在或已关闭')); return; }
      const opts = options || {};
      if (opts.signal && opts.signal.aborted) { reject(new Error('请求已取消')); return; }
      const id = 'r' + (++reqSeq).toString(36) + '_' + Date.now().toString(36);
      const timerMs = Math.max(1000, Number(timeoutMs) || 60000);
      let settled = false;
      let onAbort = null;
      let onLoaded = null;
      const cleanupLoad = () => {
        if (!onLoaded) return;
        try { win.webContents.removeListener('did-finish-load', onLoaded); } catch (e) { /* ignore */ }
        onLoaded = null;
      };
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (onAbort && opts.signal) { try { opts.signal.removeEventListener('abort', onAbort); } catch (e) { /* ignore */ } }
        cleanupLoad();
        pending.delete(id);
        fn(value);
      };
      const timer = setTimeout(() => {
        if (settled || !pending.has(id)) return;
        try { sendRendererCancel(id, '主进程等待超时，已取消渲染层执行'); } catch (e) { /* ignore */ }
        finish(reject, new Error('渲染层响应超时（' + method + '）——已通知取消'));
      }, timerMs);
      onAbort = () => {
        if (settled || !pending.has(id)) return;
        try { sendRendererCancel(id, '客户端取消了请求'); } catch (e) { /* ignore */ }
        finish(reject, new Error('请求已取消'));
      };
      if (opts.signal) { try { opts.signal.addEventListener('abort', onAbort, { once: true }); } catch (e) { /* ignore */ } }
      pending.set(id, {
        resolve: (v) => finish(resolve, v),
        reject: (e) => finish(reject, e),
        onProgress: typeof opts.onProgress === 'function' ? opts.onProgress : null
      });
      const sendNow = () => {
        cleanupLoad();
        try {
          win.webContents.send('mcp:request', { id, method, params: params || {} });
        } catch (e) {
          finish(reject, e);
        }
      };
      let loading = false;
      try { loading = typeof win.webContents.isLoading === 'function' && win.webContents.isLoading(); } catch (e) { loading = false; }
      if (loading) {
        /* 窗口还在加载时 mcp:request 早发会丢（preload/mcp-core 尚未注册监听）：等 did-finish-load 再发 */
        onLoaded = () => { onLoaded = null; setTimeout(sendNow, 0); };
        try { win.webContents.once('did-finish-load', onLoaded); } catch (e) { onLoaded = null; sendNow(); }
      } else {
        sendNow();
      }
    });
  }

  function handleRendererResponse(payload) {
    const p = payload && typeof payload === 'object' ? payload : {};
    const entry = pending.get(p.id);
    if (!entry) return;
    pending.delete(p.id);
    if (p.ok) entry.resolve(p.payload);
    else entry.reject(new Error(p.error || '渲染层处理失败'));
  }

  function handleRendererProgress(payload) {
    const p = payload && typeof payload === 'object' ? payload : {};
    const entry = pending.get(p.id);
    if (!entry) return;
    if (typeof entry.onProgress === 'function') { try { entry.onProgress(p); } catch (e) { /* ignore */ } }
  }

  /* ---------------- 审计 ---------------- */
  function appendAuditLine(entry) {
    try {
      if (!userDataDir) return;
      fs.mkdirSync(userDataDir, { recursive: true });
      try {
        const st = fs.statSync(auditPath);
        if (st.size > AUDIT_MAX_BYTES) {
          const bak = auditPath + '.1';
          try { fs.unlinkSync(bak); } catch (e) { /* ignore */ }
          fs.renameSync(auditPath, bak);
        }
      } catch (e) { /* 文件还不存在 */ }
      fs.appendFileSync(auditPath, JSON.stringify(entry) + '\n', 'utf8');
    } catch (e) { /* 审计失败不影响调用 */ }
  }

  function recordAudit(info) {
    const result = info.result || {};
    const entry = {
      at: info.time || Date.now(),
      tool: info.tool || '',
      client: info.client || '',
      ok: !result.isError,
      isError: !!result.isError,
      durationMs: info.duration || 0,
      args: sanitizeArgs(info.args || {}),
      result: summarizeResult(result)
    };
    recent.unshift(entry);
    if (recent.length > RECENT_MAX) recent.length = RECENT_MAX;
    appendAuditLine(entry);
    emit('activity', { entry });
  }

  function recordMetaAudit(tool, args, ok, text, t0, client) {
    const at = t0 || Date.now();
    recordAudit({
      time: at,
      tool: tool,
      client: client || 'editor',
      args: args || {},
      duration: Date.now() - at,
      result: { isError: !ok, content: [{ type: 'text', text: String(text || '').slice(0, 400) }] }
    });
  }

  /* ---------------- 资源订阅 ---------------- */
  function addSub(uri, session) {
    if (!uri || !session || !session.id) return;
    let uris = subsBySession.get(session.id);
    if (!uris) { uris = new Set(); subsBySession.set(session.id, uris); }
    uris.add(uri);
    let set = subsByUri.get(uri);
    if (!set) { set = new Set(); subsByUri.set(uri, set); }
    set.add(session.id);
  }

  function removeSub(uri, session) {
    if (!uri || !session || !session.id) return;
    const set = subsByUri.get(uri);
    if (set) { set.delete(session.id); if (!set.size) { subsByUri.delete(uri); lastSentHash.delete(uri); } }
    const uris = subsBySession.get(session.id);
    if (uris) { uris.delete(uri); if (!uris.size) subsBySession.delete(session.id); }
  }

  function clearSessionSubs(sessionId) {
    const uris = subsBySession.get(sessionId);
    if (uris) {
      uris.forEach((uri) => {
        const set = subsByUri.get(uri);
        if (set) { set.delete(sessionId); if (!set.size) { subsByUri.delete(uri); lastSentHash.delete(uri); } }
      });
    }
    subsBySession.delete(sessionId);
  }

  function clearAllSubs() {
    subsByUri.clear();
    subsBySession.clear();
    lastSentHash.clear();
  }

  function subscribedUris() {
    return Array.from(subsByUri.keys()).filter((uri) => {
      const set = subsByUri.get(uri);
      return set && set.size > 0;
    });
  }

  function subscriptionCount() {
    let n = 0;
    subsByUri.forEach((set) => { n += set.size; });
    return n;
  }

  /* ---------------- MCP 核心 ---------------- */
  const core = createMcpCore({
    serverInfo: { name: 'dragoncore-ui-studio', version: appVersion },
    instructions: '龙核UI编辑器（DragonCore UI Studio）内置工具。建议先调用 dc_get_context 与 dc_get_guide 了解当前项目、语法与工作流；写操作默认附带最新画布截图，每次写入都是一个可撤销步骤。',
    listTools: () => rendererRequest('tools/list', {}, 15000),
    callTool: async (name, args, session, ctx) => {
      const t0 = Date.now();
      const client = (session && session.clientInfo && session.clientInfo.name) || '';
      const reqId = ctx && ctx.requestId;
      const callKey = (session && session.id) ? (session.id + '|' + String(reqId)) : '';
      let ac = null;
      try { ac = new AbortController(); } catch (e) { ac = null; }
      if (callKey && ac) activeCalls.set(callKey, { controller: ac, startedAt: t0, name: name, requestId: reqId });
      const progressToken = ctx ? ctx.progressToken : undefined;
      const onProgress = (p) => {
        if (progressToken === undefined || progressToken === null || !session || !transport) return;
        const payload = { progressToken: progressToken, progress: Number(p && p.progress) || 0 };
        if (p && p.total !== undefined && p.total !== null) payload.total = p.total;
        if (p && p.message) payload.message = String(p.message).slice(0, 160);
        try { transport.broadcast(session.id, { jsonrpc: '2.0', method: 'notifications/progress', params: payload }); } catch (e) { /* ignore */ }
      };
      let result;
      try {
        result = await rendererRequest('tools/call', {
          name,
          args,
          context: { clientName: client }
        }, 300000, { signal: ac ? ac.signal : undefined, onProgress: onProgress });
      } catch (e) {
        result = {
          content: [{ type: 'text', text: '工具执行失败：' + ((e && e.message) || String(e)) }],
          isError: true
        };
      } finally {
        if (callKey) activeCalls.delete(callKey);
      }
      recordAudit({ time: t0, tool: name, client, args, duration: Date.now() - t0, result });
      return result;
    },
    cancel: (session, requestId, reason) => {
      if (!session || !session.id || requestId === undefined || requestId === null) return false;
      const act = activeCalls.get(session.id + '|' + String(requestId));
      if (!act) return false;
      try { act.controller.abort(new Error(reason || '客户端已取消请求')); } catch (e) { try { act.controller.abort(); } catch (e2) { /* ignore */ } }
      return true;
    },
    listResources: () => rendererRequest('resources/list', {}, 15000),
    listResourceTemplates: () => rendererRequest('resources/templates/list', {}, 15000),
    readResource: async (uri, session) => {
      const t0 = Date.now();
      const client = (session && session.clientInfo && session.clientInfo.name) || '';
      try {
        const res = await rendererRequest('resources/read', { uri: uri }, 60000);
        recordAudit({ time: t0, tool: 'resources/read', client: client, args: { uri: uri }, duration: Date.now() - t0, result: res });
        return res;
      } catch (e) {
        recordAudit({ time: t0, tool: 'resources/read', client: client, args: { uri: uri }, duration: Date.now() - t0, result: { isError: true, content: [{ type: 'text', text: (e && e.message) || String(e) }] } });
        throw e;
      }
    },
    subscribe: async (uri, session) => {
      addSub(uri, session);
      recordMetaAudit('resources/subscribe', { uri: uri }, true, 'subscribed', Date.now(), (session && session.clientInfo && session.clientInfo.name) || '');
    },
    unsubscribe: async (uri, session) => {
      removeSub(uri, session);
      recordMetaAudit('resources/unsubscribe', { uri: uri }, true, 'unsubscribed', Date.now(), (session && session.clientInfo && session.clientInfo.name) || '');
    },
    listPrompts: () => rendererRequest('prompts/list', {}, 15000),
    getPrompt: async (name, args, session) => {
      const t0 = Date.now();
      const client = (session && session.clientInfo && session.clientInfo.name) || '';
      try {
        const res = await rendererRequest('prompts/get', { name: name, args: args || {} }, 15000);
        recordMetaAudit('prompts/get', { name: name, args: args || {} }, true, 'ok', t0, client);
        return res;
      } catch (e) {
        recordMetaAudit('prompts/get', { name: name, args: args || {} }, false, (e && e.message) || String(e), t0, client);
        throw e;
      }
    }
  });

  /* ---------------- 变更推送（资源订阅） ---------------- */
  function notifyChange(info) {
    if (!running || !transport) return;
    if (info && info.listChanged) changeInfo.listChanged = true;
    if (info && info.docId) changeInfo.docId = info.docId;
    if (changeTimer) clearTimeout(changeTimer);
    changeTimer = setTimeout(() => { changeTimer = 0; flushChange(); }, 200);
    if (changeTimer.unref) changeTimer.unref();
  }

  async function flushChange() {
    if (flushingChange) { changeDirty = true; return; }
    flushingChange = true;
    try {
      const info = changeInfo;
      changeInfo = {};
      if (!running || !transport) return;
      if (info.listChanged) {
        transport.broadcast(null, { jsonrpc: '2.0', method: 'notifications/resources/list_changed' });
      }
      const uris = subscribedUris();
      for (const uri of uris) {
        const set = subsByUri.get(uri);
        if (!set || !set.size || !running || !transport) continue;
        try {
          const res = await rendererRequest('resources/read', { uri }, 30000);
          if (!res || !Array.isArray(res.contents) || !res.contents.length) continue;
          /* 只通知真正变化的资源：内容摘要与上次成功推送时一致就跳过（避免无关界面/设置变动也刷屏） */
          let digest = '';
          try { digest = crypto.createHash('sha256').update(JSON.stringify(res.contents)).digest('hex'); } catch (e) { digest = ''; }
          if (digest && lastSentHash.get(uri) === digest) continue;
          if (digest) lastSentHash.set(uri, digest);
          const cur = subsByUri.get(uri);
          if (!cur || !cur.size || !transport) continue;
          const note = { jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri } };
          cur.forEach((sid) => { transport.broadcast(sid, note); });
          lastPushAt = Date.now();
        } catch (e) { /* 单个资源读取失败不阻塞其它推送 */ }
      }
    } finally {
      flushingChange = false;
      if (changeDirty) { changeDirty = false; notifyChange({}); }
    }
  }

  /* ---------------- 启停 ---------------- */
  function cancelAllActive(reason) {
    activeCalls.forEach((act) => { try { act.controller.abort(new Error(reason || '请求已取消')); } catch (e) { /* ignore */ } });
  }

  async function start() {
    if (running) return buildStatus();
    if (starting) { await starting; return buildStatus(); }
    starting = (async () => {
      ensureToken();
      const basePort = cfg.port === 0 ? 0 : (Number(cfg.port) || DEFAULT_PORT);
      const candidates = basePort === 0 ? [0] : [basePort].concat([1, 2, 3, 4, 5, 6, 7, 8].map((i) => basePort + i));
      let lastErr = null;
      for (const p of candidates) {
        const tr = createMcpHttpServer({
          core,
          getToken: () => cfg.token,
          onSessionClosed: (sid) => clearSessionSubs(sid),
          onSessionChange: () => emit('status'),
          log
        });
        try {
          const r = await tr.listen(p);
          transport = tr;
          actualPort = r.port;
          running = true;
          lastError = '';
          emit('status', { running: true, port: actualPort });
          return;
        } catch (e) {
          lastErr = e;
          try { tr.clearPruneTimer(); await tr.stop(); } catch (e2) { /* ignore */ }
        }
      }
      running = false;
      actualPort = 0;
      lastError = '无法监听本机端口：' + ((lastErr && lastErr.code) || (lastErr && lastErr.message) || '未知错误');
      emit('status', { running: false });
    })();
    try { await starting; } finally { starting = null; }
    return buildStatus();
  }

  async function stop() {
    if (changeTimer) { clearTimeout(changeTimer); changeTimer = 0; }
    cancelAllActive('MCP 服务已停止');
    rejectAllPending('MCP 服务已停止');
    clearAllSubs();
    if (transport) {
      const tr = transport;
      transport = null;
      try { tr.clearPruneTimer && tr.clearPruneTimer(); } catch (e) { /* ignore */ }
      try { await tr.stop(); } catch (e) { /* ignore */ }
    }
    running = false;
    actualPort = 0;
    emit('status', { running: false });
  }

  async function setEnabled(on) {
    cfg.enabled = !!on;
    persist();
    if (cfg.enabled) await start(); else await stop();
    emit('status');
    return buildStatus();
  }

  async function setConfig(patch) {
    const p = patch && typeof patch === 'object' ? patch : {};
    let portChanged = false;
    if (typeof p.readOnly === 'boolean') cfg.readOnly = p.readOnly;
    if (typeof p.confirmDangerous === 'boolean') cfg.confirmDangerous = p.confirmDangerous;
    if (typeof p.autoScreenshot === 'boolean') cfg.autoScreenshot = p.autoScreenshot;
    if (typeof p.followAI === 'boolean') cfg.followAI = p.followAI;
    if (typeof p.shotQuality === 'string' && QUALITIES.indexOf(p.shotQuality) >= 0) cfg.shotQuality = p.shotQuality;
    if (p.perms && typeof p.perms === 'object') {
      PERM_KEYS.forEach((k) => { if (typeof p.perms[k] === 'boolean') cfg.perms[k] = p.perms[k]; });
    }
    if (p.port !== undefined) {
      const np = Number(p.port);
      if (Number.isInteger(np) && np >= 0 && np <= 65535 && np !== cfg.port) {
        cfg.port = np;
        portChanged = true;
      }
    }
    persist();
    if (running && portChanged) {
      await stop();
      await start();
    }
    emit('status');
    return buildStatus();
  }

  function regenerateToken() {
    cfg.token = crypto.randomBytes(16).toString('hex');
    persist();
    clearAllSubs();
    if (transport) { try { transport.dropAllSessions(); } catch (e) { /* ignore */ } }
    recordMetaAudit('token/regenerate', {}, true, '访问令牌已重新生成；旧会话与事件流已断开', Date.now(), 'editor');
    emit('status');
    return buildStatus();
  }

  /* ---------------- 自检 ---------------- */
  function postJson(port, pathName, body, headers, timeoutMs) {
    return new Promise((resolve, reject) => {
      const raw = JSON.stringify(body);
      const req = http.request({
        host: '127.0.0.1',
        port,
        path: pathName,
        method: 'POST',
        headers: Object.assign({
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(raw)
        }, headers || {}),
        timeout: timeoutMs || 8000
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = text ? JSON.parse(text) : null; } catch (e) { /* ignore */ }
          resolve({ status: res.statusCode, headers: res.headers, json, text });
        });
      });
      req.on('timeout', () => { try { req.destroy(new Error('超时')); } catch (e) { /* ignore */ } });
      req.on('error', reject);
      req.write(raw);
      req.end();
    });
  }

  async function test() {
    if (!running || !actualPort) return { ok: false, error: 'MCP 服务尚未启动，请先打开开关' };
    const t0 = Date.now();
    try {
      const urlPath = '/mcp';
      const init = await postJson(actualPort, urlPath, {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: '龙核编辑器自检', version: appVersion } }
      }, { Authorization: 'Bearer ' + cfg.token });
      if (!init.json || !init.json.result) {
        return { ok: false, error: '初始化失败（HTTP ' + init.status + '）：' + (init.text || '').slice(0, 120) };
      }
      const sid = init.headers['mcp-session-id'];
      const tools = await postJson(actualPort, urlPath, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, {
        Authorization: 'Bearer ' + cfg.token,
        'Mcp-Session-Id': sid || ''
      });
      const n = tools.json && tools.json.result && Array.isArray(tools.json.result.tools) ? tools.json.result.tools.length : 0;
      /* 自检会话用完即删，避免频繁点「测试连接」堆积无用会话 */
      if (sid) {
        await new Promise((resolve) => {
          try {
            const dr = http.request({ host: '127.0.0.1', port: actualPort, path: urlPath, method: 'DELETE', headers: { Authorization: 'Bearer ' + cfg.token, 'Mcp-Session-Id': String(sid) }, timeout: 3000 }, (res) => { res.resume(); res.on('end', resolve); });
            dr.on('timeout', () => { try { dr.destroy(); } catch (e) { /* ignore */ } });
            dr.on('error', resolve);
            dr.end();
          } catch (e) { resolve(); }
        });
      }
      return {
        ok: n > 0,
        protocolVersion: init.json.result.protocolVersion,
        server: init.json.result.serverInfo,
        tools: n,
        latencyMs: Date.now() - t0,
        error: n > 0 ? '' : '工具列表为空'
      };
    } catch (e) {
      return { ok: false, error: '自检请求失败：' + ((e && e.message) || String(e)) };
    }
  }

  /* ---------------- 常见客户端配置助手（检测 / 写入 / 还原） ---------------- */
  function clientCandidates() {
    return [
      { id: 'cursor', label: 'Cursor', path: path.join(homeDir, '.cursor', 'mcp.json'), parent: path.join(homeDir, '.cursor'), format: 'mcpServers' },
      { id: 'claude', label: 'Claude Desktop', path: path.join(appDataDir, 'Claude', 'claude_desktop_config.json'), parent: path.join(appDataDir, 'Claude'), format: 'mcpServers' },
      { id: 'vscode', label: 'VS Code (Copilot)', path: path.join(appDataDir, 'Code', 'User', 'mcp.json'), parent: path.join(appDataDir, 'Code', 'User'), format: 'servers' },
      { id: 'windsurf', label: 'Windsurf', path: path.join(homeDir, '.codeium', 'windsurf', 'mcp_config.json'), parent: path.join(homeDir, '.codeium', 'windsurf'), format: 'mcpServers' },
      { id: 'trae', label: 'Trae', path: path.join(homeDir, '.trae', 'mcp.json'), parent: path.join(homeDir, '.trae'), format: 'mcpServers' }
    ];
  }

  function findLatestClientBackup(c) {
    const mem = lastClientBackup.get(c.id) || '';
    if (mem && fs.existsSync(mem)) return mem;
    try {
      const dir = path.dirname(c.path);
      const base = path.basename(c.path) + '.bak-';
      const cands = fs.readdirSync(dir).filter((f) => f.indexOf(base) === 0).sort();
      if (cands.length) {
        const full = path.join(dir, cands[cands.length - 1]);
        lastClientBackup.set(c.id, full);
        return full;
      }
    } catch (e) { /* ignore */ }
    return '';
  }

  function detectClientConfigs() {
    const out = [];
    clientCandidates().forEach((c) => {
      try {
        if (!fs.existsSync(c.parent)) return;
        let exists = false;
        try { exists = fs.existsSync(c.path) && fs.statSync(c.path).isFile(); } catch (e) { exists = false; }
        out.push({ id: c.id, label: c.label, path: c.path, format: c.format, exists: exists, lastBackup: findLatestClientBackup(c) || '' });
      } catch (e) { /* ignore */ }
    });
    return out;
  }

  function clientEntry(transport, format) {
    ensureToken();
    const port = actualPort || cfg.port || DEFAULT_PORT;
    const base = 'http://127.0.0.1:' + port;
    const cfgs = buildConfigs({
      url: base + '/mcp',
      sseUrl: base + '/sse',
      token: cfg.token,
      execPath: opts.execPath || process.execPath,
      bridgePath: path.join(__dirname, 'stdio.js')
    });
    const kind = transport === 'sse' ? 'sse' : transport === 'stdio' ? 'stdio' : 'http';
    if (format === 'servers') {
      if (kind === 'http') return cfgs.vscodeHttp.servers.dragoncore;
      if (kind === 'sse') return cfgs.vscodeSse.servers.dragoncore;
      return Object.assign({ type: 'stdio' }, cfgs.stdio.mcpServers.dragoncore);
    }
    return cfgs[kind].mcpServers.dragoncore;
  }

  function writeClientConfig(payload) {
    const p = payload && typeof payload === 'object' ? payload : {};
    const c = clientCandidates().find((x) => x.id === p.id);
    if (!c) throw new Error('未知客户端：' + (p.id || ''));
    if (!fs.existsSync(c.parent)) throw new Error('没有检测到 ' + c.label + ' 的配置目录：' + c.parent);
    const transport = p.transport === 'sse' ? 'sse' : p.transport === 'stdio' ? 'stdio' : 'http';
    if (!cfg.token) throw new Error('请先打开 AI 连接开关生成访问令牌');
    const key = c.format === 'servers' ? 'servers' : 'mcpServers';
    const entry = clientEntry(transport, c.format);
    let obj = {};
    let existed = false;
    let backup = '';
    if (fs.existsSync(c.path)) {
      existed = true;
      let text = '';
      try { text = fs.readFileSync(c.path, 'utf8'); } catch (e) { throw new Error('读取现有配置失败：' + e.message); }
      if (text.trim()) {
        try { obj = JSON.parse(text); } catch (e) { throw new Error('现有配置不是有效 JSON，已中止写入以免破坏。请手动编辑：' + c.path); }
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) obj = {};
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        backup = c.path + '.bak-' + stamp;
        try { fs.copyFileSync(c.path, backup); } catch (e) { throw new Error('备份现有配置失败，已中止写入：' + e.message); }
      }
    }
    if (!obj[key] || typeof obj[key] !== 'object' || Array.isArray(obj[key])) obj[key] = {};
    obj[key].dragoncore = entry;
    const tmp = c.path + '.dc-tmp-' + process.pid;
    try {
      fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
      fs.renameSync(tmp, c.path);
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch (e2) { /* ignore */ }
      throw new Error('写入配置失败：' + e.message);
    }
    if (backup) lastClientBackup.set(c.id, backup);
    recordMetaAudit('client-config/write', { id: c.id, transport: transport, path: c.path, backup: backup }, true, 'written', Date.now(), 'editor');
    return { ok: true, id: c.id, label: c.label, path: c.path, format: c.format, key: key, transport: transport, backup: backup, created: !existed };
  }

  function restoreClientConfig(payload) {
    const p = payload && typeof payload === 'object' ? payload : {};
    const c = clientCandidates().find((x) => x.id === p.id);
    if (!c) throw new Error('未知客户端：' + (p.id || ''));
    let backup = findLatestClientBackup(c) || '';
    if (!backup || !fs.existsSync(backup)) throw new Error('没有可还原的备份');
    fs.copyFileSync(backup, c.path);
    recordMetaAudit('client-config/restore', { id: c.id, path: c.path, restoredFrom: backup }, true, 'restored', Date.now(), 'editor');
    return { ok: true, id: c.id, path: c.path, restoredFrom: backup };
  }

  /* ---------------- 状态 ---------------- */
  function buildStatus() {
    const port = actualPort || cfg.port || DEFAULT_PORT;
    const hostPart = '127.0.0.1:' + port;
    const url = 'http://' + hostPart + '/mcp';
    const sseUrl = 'http://' + hostPart + '/sse';
    let configs = null;
    try {
      configs = buildConfigs({
        url,
        sseUrl,
        token: cfg.token,
        execPath: opts.execPath || process.execPath,
        bridgePath: path.join(__dirname, 'stdio.js')
      });
    } catch (e) { configs = null; }
    const clients = (running && transport) ? transport.sessions().map((s) => ({
      id: s.id.slice(0, 8),
      name: (s.clientInfo && s.clientInfo.name) || '未命名客户端',
      version: (s.clientInfo && s.clientInfo.version) || '',
      connectedAt: s.createdAt,
      lastActive: s.lastSeen,
      protocolVersion: s.protocolVersion || ''
    })).filter((c) => c.name !== '龙核编辑器自检') : [];
    return {
      ok: true,
      enabled: cfg.enabled,
      running: running,
      port: port,
      configuredPort: cfg.port,
      url: url,
      sseUrl: sseUrl,
      token: cfg.token,
      readOnly: cfg.readOnly,
      perms: Object.assign({}, cfg.perms),
      confirmDangerous: cfg.confirmDangerous,
      autoScreenshot: cfg.autoScreenshot,
      shotQuality: cfg.shotQuality,
      followAI: cfg.followAI,
      lastError: lastError,
      clients: clients,
      subscriptions: subscriptionCount(),
      subscriptionUris: subscribedUris(),
      lastPushAt: lastPushAt,
      recent: recent.slice(0, 80),
      auditLogPath: auditPath,
      configs: configs,
      bridgePath: path.join(__dirname, 'stdio.js')
    };
  }

  const visualService = createVisualService({ getWindow, log });
  visual = visualService;

  function register(ipcMain) {
    if (registered) return;
    registered = true;
    const guard = (fn, fallback) => async (e, ...args) => {
      if (!trustedSender(e)) return typeof fallback === 'function' ? fallback() : { ok: false, error: '拒绝来自不可信页面的请求' };
      try { return await fn(e, ...args); }
      catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    };
    ipcMain.handle('mcp:status', guard(() => buildStatus()));
    ipcMain.handle('mcp:set-enabled', guard((e, on) => setEnabled(on)));
    ipcMain.handle('mcp:set-config', guard((e, patch) => setConfig(patch)));
    ipcMain.handle('mcp:regenerate-token', guard(() => regenerateToken()));
    ipcMain.handle('mcp:recent-calls', guard(() => ({ ok: true, recent: recent.slice(0, 100) })));
    ipcMain.handle('mcp:test', guard(() => test()));
    ipcMain.handle('mcp:capture', guard((e, payload) => visualService.capture(payload)));
    ipcMain.handle('mcp:publish-change', guard((e, info) => { notifyChange(info); return { ok: true }; }));
    ipcMain.handle('mcp:request-response', (e, payload) => {
      if (!trustedSender(e)) return { ok: false, error: '拒绝来自不可信页面的请求' };
      handleRendererResponse(payload);
      return { ok: true };
    });
    if (typeof ipcMain.on === 'function') {
      ipcMain.on('mcp:request-progress', (e, payload) => {
        if (!trustedSender(e)) return;
        handleRendererProgress(payload);
      });
    }
    ipcMain.handle('mcp:client-configs', guard(() => ({ ok: true, items: detectClientConfigs() })));
    ipcMain.handle('mcp:write-client-config', guard((e, payload) => writeClientConfig(payload)));
    ipcMain.handle('mcp:restore-client-config', guard((e, payload) => restoreClientConfig(payload)));
    ipcMain.handle('mcp:open-audit-log', guard(async () => {
      if (!shell) return { ok: false, error: '无法打开日志文件' };
      fs.mkdirSync(path.dirname(auditPath), { recursive: true });
      if (!fs.existsSync(auditPath)) fs.writeFileSync(auditPath, '', 'utf8');
      const r = await shell.openPath(auditPath);
      return r ? { ok: false, error: r } : { ok: true };
    }));
  }

  async function dispose() {
    if (changeTimer) { clearTimeout(changeTimer); changeTimer = 0; }
    clearAllSubs();
    cancelAllActive('应用正在退出');
    rejectAllPending('应用正在退出');
    if (transport) {
      const tr = transport;
      transport = null;
      try { tr.clearPruneTimer && tr.clearPruneTimer(); } catch (e) { /* ignore */ }
      try { await tr.stop(); } catch (e) { /* ignore */ }
    }
    running = false;
    actualPort = 0;
  }

  return {
    core,
    cfg,
    register,
    start,
    stop,
    dispose,
    setEnabled,
    setConfig,
    regenerateToken,
    reloadFromSettings: () => {
      const next = normalizeConfig(settings.mcp);
      Object.assign(cfg, next);
      settings.mcp = cfg;
    },
    status: buildStatus,
    recentCalls: () => recent.slice(0, 100),
    notifyChange,
    test,
    clientConfigs: detectClientConfigs,
    writeClientConfig,
    restoreClientConfig,
    isRunning: () => running,
    _internal: {
      rendererRequest,
      recordAudit,
      sanitizeArgs,
      normalizeConfig,
      defaultConfig,
      PERM_KEYS,
      QUALITIES,
      subscriptions: () => ({ uris: subscribedUris(), bySession: subsBySession })
    }
  };
}

module.exports = { createMcpManager, normalizeConfig, defaultConfig, PERM_KEYS, QUALITIES, DEFAULT_PORT };
