'use strict';
/* ===========================================================
   lib/mcp/transport-http.js — MCP 传输层：Streamable HTTP + 旧版 HTTP+SSE
   - POST /mcp        流式 HTTP 入口（JSON 响应）
   - GET  /mcp        服务器推送事件流（资源更新等通知）
   - DELETE /mcp      结束会话
   - GET  /sse        旧版 SSE 握手，data 指向 /messages?sessionId=...
   - POST /messages   旧版 SSE 消息入口（响应经 SSE 流回发）
   仅监听本机；校验 Host / Origin / Bearer 令牌；限制请求体大小与速率
   =========================================================== */

const http = require('http');
const crypto = require('crypto');
const { RpcError, errorResponse } = require('./protocol');

const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '::1', '[::1]'];

function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest();
}

function tokenEquals(provided, expected) {
  if (!provided || !expected) return false;
  try {
    return crypto.timingSafeEqual(sha256(provided), sha256(expected));
  } catch (e) {
    return false;
  }
}

function hostAllowed(req) {
  const host = String(req.headers.host || '').toLowerCase().trim();
  if (!host) return false;
  const name = host.replace(/:\d+$/, '');
  return LOCAL_HOSTS.indexOf(name) >= 0;
}

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const u = new URL(String(origin));
    const h = String(u.hostname || '').toLowerCase();
    return LOCAL_HOSTS.indexOf(h) >= 0;
  } catch (e) {
    return false;
  }
}

function sendJson(res, status, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  const headers = Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  }, extraHeaders || {});
  res.writeHead(status, headers);
  res.end(body);
}

function createMcpHttpServer(opts) {
  const core = opts.core;
  const getToken = opts.getToken;
  const host = opts.host || '127.0.0.1';
  /* 默认 12MB：覆盖单个素材上传（8MB 文件 base64 后约 10.7MB） */
  const maxBody = Math.max(1024, Number(opts.maxBody) || 12 * 1024 * 1024);
  const rate = Object.assign({ windowMs: 60000, max: 600 }, opts.rateLimit || {});
  const maxStreamsPerSession = Math.max(1, Number(opts.maxStreamsPerSession) || 8);
  const maxSessions = Math.max(1, Number(opts.maxSessions) || 64);
  const sessionTtlMs = Math.max(1000, Number(opts.sessionTtlMs) || 30 * 60 * 1000);
  const maxSessionAgeMs = Math.max(1000, Number(opts.maxSessionAgeMs) || 24 * 60 * 60 * 1000);
  const eventBufferSize = Math.max(0, Number(opts.eventBufferSize) === 0 ? 0 : (Number(opts.eventBufferSize) || 500));
  const onSessionClosed = typeof opts.onSessionClosed === 'function' ? opts.onSessionClosed : () => {};
  const onSessionChange = typeof opts.onSessionChange === 'function' ? opts.onSessionChange : () => {};
  const log = typeof opts.log === 'function' ? opts.log : () => {};

  const sessions = new Map();
  const rateBuckets = new Map();
  let server = null;
  let boundPort = 0;
  let boundHost = host;
  let eventSeq = 0;
  const eventLog = [];

  function resetSessionTimer(session) {
    session.lastSeen = Date.now();
  }

  function newSession(clientInfo) {
    if (sessions.size >= maxSessions) {
      pruneSessions();
      if (sessions.size >= maxSessions) return null;
    }
    const id = crypto.randomBytes(18).toString('hex');
    const s = {
      id,
      clientInfo: clientInfo || null,
      createdAt: Date.now(),
      lastSeen: Date.now(),
      streams: new Map(),   // res -> { kind: 'stream'|'legacy', timer }
      protocolVersion: ''
    };
    sessions.set(id, s);
    try { onSessionChange(id); } catch (e) { log('onSessionChange error: ' + e.message); }
    return s;
  }

  function dropSession(id) {
    const s = sessions.get(id);
    if (!s) return;
    sessions.delete(id);
    s.streams.forEach((entry, res) => {
      try { clearInterval(entry.timer); } catch (e) { /* ignore */ }
      try { res.end(); } catch (e) { /* ignore */ }
    });
    s.streams.clear();
    try { onSessionClosed(id); } catch (e) { log('onSessionClosed error: ' + e.message); }
    try { onSessionChange(id); } catch (e) { log('onSessionChange error: ' + e.message); }
  }

  function pruneSessions() {
    const now = Date.now();
    sessions.forEach((s, id) => {
      const idleExpired = !s.streams.size && now - s.lastSeen > sessionTtlMs;
      const tooOld = now - s.createdAt > maxSessionAgeMs;
      if (idleExpired || tooOld) dropSession(id);
    });
  }

  function writeEvent(res, message, eventId) {
    try {
      const idLine = (eventId !== undefined && eventId !== null) ? ('id: ' + eventId + '\n') : '';
      res.write(idLine + 'event: message\ndata: ' + JSON.stringify(message) + '\n\n');
      return true;
    } catch (e) {
      return false;
    }
  }

  function broadcast(sessionId, message) {
    let n = 0;
    const evtId = ++eventSeq;
    if (eventBufferSize > 0) {
      eventLog.push({ id: evtId, sessionId: sessionId || null, message: message });
      if (eventLog.length > eventBufferSize) eventLog.splice(0, eventLog.length - eventBufferSize);
    }
    if (sessionId) {
      const s = sessions.get(sessionId);
      if (!s) return 0;
      s.streams.forEach((entry, res) => { if (writeEvent(res, message, evtId)) n++; });
    } else {
      sessions.forEach((s) => s.streams.forEach((entry, res) => { if (writeEvent(res, message, evtId)) n++; }));
    }
    return n;
  }

  function rateOk(req) {
    const now = Date.now();
    const key = req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : 'local';
    let b = rateBuckets.get(key);
    if (!b || now - b.start > rate.windowMs) { b = { start: now, count: 0 }; rateBuckets.set(key, b); }
    b.count++;
    if (rateBuckets.size > 64) {
      rateBuckets.forEach((v, k) => { if (now - v.start > rate.windowMs) rateBuckets.delete(k); });
    }
    return b.count <= rate.max;
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      let done = false;
      const fail = (code, msg) => {
        if (done) return;
        done = true;
        const err = new Error(msg);
        err.statusCode = code;
        reject(err);
      };
      req.on('data', (c) => {
        if (done) return;
        size += c.length;
        if (size > maxBody) {
          fail(413, '请求体超过上限（' + maxBody + ' 字节）');
          // 丢弃剩余请求体但保持连接可写，让 413 响应能正常发回客户端
          try { req.resume(); } catch (e) { /* ignore */ }
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        if (done) return;
        done = true;
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
      req.on('error', (e) => fail(400, e.message || '读取请求体失败'));
      req.on('aborted', () => fail(400, '请求被中断'));
    });
  }

  function openStream(req, res, session, kind, firstChunk, lastEventId) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff'
    });
    try { res.flushHeaders && res.flushHeaders(); } catch (e) { /* ignore */ }
    if (firstChunk) res.write(firstChunk);
    const timer = setInterval(() => {
      try { res.write(': ping\n\n'); } catch (e) { /* ignore */ }
    }, 15000);
    if (timer.unref) timer.unref();
    const entry = { kind, timer };
    session.streams.set(res, entry);
    const cleanup = () => {
      clearInterval(timer);
      session.streams.delete(res);
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
    /* Last-Event-ID 续传：重放该会话错过的事件（仅回放属于本会话或全局广播、且 id 更大的事件） */
    if (lastEventId !== undefined && lastEventId !== null && String(lastEventId) !== '') {
      const lid = Number(lastEventId);
      if (Number.isFinite(lid)) {
        eventLog.forEach((ev) => {
          if (ev.id <= lid) return;
          if (ev.sessionId && ev.sessionId !== session.id) return;
          writeEvent(res, ev.message, ev.id);
        });
      }
    }
  }

  function authenticate(req, urlObj) {
    const token = typeof getToken === 'function' ? getToken() : '';
    if (!token) return false;
    let provided = '';
    const auth = String(req.headers.authorization || '');
    if (/^Bearer\s+/i.test(auth)) provided = auth.replace(/^Bearer\s+/i, '').trim();
    else if (urlObj && urlObj.searchParams.get('token')) provided = String(urlObj.searchParams.get('token')).trim();
    return tokenEquals(provided, token);
  }

  function baseChecks(req, res, urlObj, needAuth) {
    if (!hostAllowed(req)) {
      sendJson(res, 403, errorResponse(null, -32001, '只接受本机地址访问'));
      return false;
    }
    if (!originAllowed(req)) {
      sendJson(res, 403, errorResponse(null, -32001, '拒绝来自非本机页面的跨域请求'));
      return false;
    }
    if (needAuth && !authenticate(req, urlObj)) {
      sendJson(res, 401, errorResponse(null, -32001, '缺少或错误的访问令牌'), { 'WWW-Authenticate': 'Bearer realm="dragoncore-mcp"' });
      return false;
    }
    return true;
  }

  function parseJsonText(text) {
    try { return { ok: true, value: JSON.parse(text) }; }
    catch (e) { return { ok: false, error: e.message }; }
  }

  async function handlePostMcp(req, res, urlObj) {
    if (!baseChecks(req, res, urlObj, true)) return;
    if (!rateOk(req)) { sendJson(res, 429, errorResponse(null, -32029, '请求过于频繁，请稍后再试')); return; }
    let text;
    try { text = await readBody(req); }
    catch (e) { sendJson(res, e.statusCode || 400, errorResponse(null, -32700, e.message)); return; }
    const parsed = parseJsonText(text);
    if (!parsed.ok) { sendJson(res, 400, errorResponse(null, -32700, 'JSON 解析失败：' + parsed.error)); return; }
    const payload = parsed.value;
    const isBatch = Array.isArray(payload);
    const msgs = isBatch ? payload : [payload];
    if (!msgs.length) { sendJson(res, 400, errorResponse(null, -32600, '空的请求')); return; }

    const headerId = String(req.headers['mcp-session-id'] || '').trim();
    let session = headerId ? sessions.get(headerId) : null;
    const hasInit = msgs.some((m) => m && typeof m === 'object' && m.method === 'initialize');
    if (headerId && !session && !hasInit) {
      sendJson(res, 404, errorResponse(null, -32001, '会话不存在或已过期，请重新初始化'));
      return;
    }
    if (!session) {
      let clientInfo = null;
      msgs.forEach((m) => { if (m && m.method === 'initialize' && m.params && m.params.clientInfo) clientInfo = m.params.clientInfo; });
      session = newSession(clientInfo && typeof clientInfo === 'object' ? {
        name: String(clientInfo.name || '').slice(0, 80),
        version: String(clientInfo.version || '').slice(0, 40)
      } : null);
      if (!session) {
        sendJson(res, 503, errorResponse(null, -32030, '会话数量已达上限（' + maxSessions + '），请关闭不用的 AI 客户端后重试'));
        return;
      }
    }
    resetSessionTimer(session);
    const extra = { 'Mcp-Session-Id': session.id };

    const responses = [];
    for (const msg of msgs) {
      let out = null;
      try {
        out = await core.handleMessage(msg, session);
      } catch (e) {
        out = errorResponse(msg && msg.id !== undefined ? msg.id : null, -32603, (e && e.message) || String(e));
      }
      if (out) responses.push(out);
    }
    if (!responses.length) {
      res.writeHead(202, Object.assign({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, extra));
      res.end();
      return;
    }
    sendJson(res, 200, isBatch ? responses : responses[0], extra);
  }

  function handleGetMcp(req, res, urlObj) {
    if (!baseChecks(req, res, urlObj, true)) return;
    const accept = String(req.headers.accept || '');
    if (accept.indexOf('text/event-stream') < 0) {
      sendJson(res, 405, errorResponse(null, -32005, 'GET /mcp 需要 Accept: text/event-stream'));
      return;
    }
    const sid = String(req.headers['mcp-session-id'] || '').trim();
    const session = sid ? sessions.get(sid) : null;
    if (!session) {
      sendJson(res, 400, errorResponse(null, -32001, '缺少或无效的 Mcp-Session-Id，请先 POST initialize'));
      return;
    }
    if (session.streams.size >= maxStreamsPerSession) {
      sendJson(res, 429, errorResponse(null, -32029, '该会话的事件流数量已达上限（' + maxStreamsPerSession + '）'));
      return;
    }
    resetSessionTimer(session);
    const lastHeader = req.headers['last-event-id'] !== undefined ? req.headers['last-event-id']
      : (urlObj.searchParams.get('lastEventId') || urlObj.searchParams.get('Last-Event-ID') || '');
    openStream(req, res, session, 'stream', '', lastHeader);
  }

  function handleDeleteMcp(req, res, urlObj) {
    if (!baseChecks(req, res, urlObj, true)) return;
    const sid = String(req.headers['mcp-session-id'] || '').trim();
    if (sid && sessions.has(sid)) dropSession(sid);
    sendJson(res, 200, { ok: true });
  }

  function handleGetSse(req, res, urlObj) {
    if (!baseChecks(req, res, urlObj, true)) return;
    const session = newSession(null);
    if (!session) { sendJson(res, 503, errorResponse(null, -32030, '会话数量已达上限（' + maxSessions + '），请关闭不用的 AI 客户端后重试')); return; }
    resetSessionTimer(session);
    const tk = typeof getToken === 'function' ? getToken() : '';
    const endpoint = '/messages?sessionId=' + encodeURIComponent(session.id) + (tk ? '&token=' + encodeURIComponent(tk) : '');
    openStream(req, res, session, 'legacy', 'event: endpoint\ndata: ' + endpoint + '\n\n');
  }

  async function handlePostMessages(req, res, urlObj) {
    if (!baseChecks(req, res, urlObj, true)) return;
    if (!rateOk(req)) { sendJson(res, 429, errorResponse(null, -32029, '请求过于频繁，请稍后再试')); return; }
    const sid = String(urlObj.searchParams.get('sessionId') || '').trim();
    const session = sid ? sessions.get(sid) : null;
    if (!session) { sendJson(res, 404, errorResponse(null, -32001, '会话不存在或已过期')); return; }
    let text;
    try { text = await readBody(req); }
    catch (e) { sendJson(res, e.statusCode || 400, errorResponse(null, -32700, e.message)); return; }
    const parsed = parseJsonText(text);
    if (!parsed.ok) { sendJson(res, 400, errorResponse(null, -32700, 'JSON 解析失败：' + parsed.error)); return; }
    const msgs = Array.isArray(parsed.value) ? parsed.value : [parsed.value];
    resetSessionTimer(session);
    for (const msg of msgs) {
      let out = null;
      try { out = await core.handleMessage(msg, session); }
      catch (e) { out = errorResponse(msg && msg.id !== undefined ? msg.id : null, -32603, (e && e.message) || String(e)); }
      if (out) {
        let delivered = 0;
        session.streams.forEach((entry, streamRes) => { if (writeEvent(streamRes, out)) delivered++; });
        if (!delivered) log('legacy session has no open SSE stream for response');
      }
    }
    res.writeHead(202, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end();
  }

  async function handleRequest(req, res) {
    let urlObj;
    try { urlObj = new URL(req.url || '/', 'http://127.0.0.1'); }
    catch (e) { sendJson(res, 400, errorResponse(null, -32600, '无效的请求地址')); return; }
    const pathname = urlObj.pathname.replace(/\/+$/, '') || '/';
    /* 浏览器型 MCP 客户端（严格本机 Origin）的 CORS 预检与实际响应头 */
    const origin = req.headers.origin ? String(req.headers.origin) : '';
    if (origin && originAllowed(req)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
    }
    if (req.method === 'OPTIONS') {
      if (!hostAllowed(req)) { sendJson(res, 403, errorResponse(null, -32001, '只接受本机地址访问')); return; }
      if (origin && !originAllowed(req)) { sendJson(res, 403, errorResponse(null, -32001, '拒绝来自非本机页面的跨域请求')); return; }
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
        'Access-Control-Max-Age': '600',
        'Content-Length': '0'
      });
      res.end();
      return;
    }
    try {
      if (pathname === '/mcp') {
        if (req.method === 'POST') return await handlePostMcp(req, res, urlObj);
        if (req.method === 'GET') return handleGetMcp(req, res, urlObj);
        if (req.method === 'DELETE') return handleDeleteMcp(req, res, urlObj);
        sendJson(res, 405, errorResponse(null, -32005, '不支持的请求方法'), { Allow: 'GET, POST, DELETE' });
        return;
      }
      if (pathname === '/sse') {
        if (req.method !== 'GET') { sendJson(res, 405, errorResponse(null, -32005, '只支持 GET'), { Allow: 'GET' }); return; }
        return handleGetSse(req, res, urlObj);
      }
      if (pathname === '/messages') {
        if (req.method !== 'POST') { sendJson(res, 405, errorResponse(null, -32005, '只支持 POST'), { Allow: 'POST' }); return; }
        return await handlePostMessages(req, res, urlObj);
      }
      if (pathname === '/health') {
        if (!baseChecks(req, res, urlObj, true)) return;
        sendJson(res, 200, { ok: true, sessions: sessions.size });
        return;
      }
      sendJson(res, 404, errorResponse(null, -32004, '未找到地址：' + pathname));
    } catch (e) {
      log('mcp http handler error: ' + ((e && e.stack) || e));
      if (!res.headersSent) sendJson(res, 500, errorResponse(null, -32603, '服务器内部错误'));
      else { try { res.end(); } catch (e2) { /* ignore */ } }
    }
  }

  function listen(port) {
    return new Promise((resolve, reject) => {
      if (server) { reject(new Error('服务已经启动')); return; }
      const srv = http.createServer((req, res) => { handleRequest(req, res); });
      srv.on('clientError', (err, socket) => {
        try { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch (e) { /* ignore */ }
      });
      const onError = (err) => {
        srv.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        srv.removeListener('error', onError);
        server = srv;
        const addr = srv.address();
        boundPort = (addr && typeof addr === 'object') ? addr.port : port;
        try { boundHost = (addr && typeof addr === 'object') ? addr.address : host; } catch (e) { boundHost = host; }
        resolve({ port: boundPort, host: boundHost });
      };
      srv.once('error', onError);
      srv.once('listening', onListening);
      srv.listen(port, host);
    });
  }

  function stop() {
    return new Promise((resolve) => {
      sessions.forEach((s, id) => dropSession(id));
      rateBuckets.clear();
      if (!server) { resolve(); return; }
      const srv = server;
      server = null;
      try {
        srv.close(() => resolve());
      } catch (e) { resolve(); return; }
      try {
        if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
      } catch (e) { /* ignore */ }
      setTimeout(resolve, 500);
    });
  }

  const pruneTimer = setInterval(() => { try { pruneSessions(); } catch (e) { /* ignore */ } }, 5 * 60 * 1000);
  if (pruneTimer.unref) pruneTimer.unref();

  return {
    listen,
    stop,
    broadcast,
    dropAllSessions: () => { Array.from(sessions.keys()).forEach((id) => dropSession(id)); },
    pruneNow: () => pruneSessions(),
    sessions: () => Array.from(sessions.values()).map((s) => ({
      id: s.id,
      clientInfo: s.clientInfo || null,
      createdAt: s.createdAt,
      lastSeen: s.lastSeen,
      protocolVersion: s.protocolVersion || '',
      streams: s.streams.size
    })),
    port: () => boundPort,
    host: () => boundHost,
    getSession: (id) => sessions.get(id) || null,
    clearPruneTimer: () => { try { clearInterval(pruneTimer); } catch (e) { /* ignore */ } }
  };
}

module.exports = { createMcpHttpServer, tokenEquals, hostAllowed, originAllowed };
