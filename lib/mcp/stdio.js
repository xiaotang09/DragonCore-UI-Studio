'use strict';
/* ===========================================================
   lib/mcp/stdio.js — 内置 stdio（标准输入输出）桥接脚本
   给只支持命令行启动的 AI 客户端用：由程序自身 exe（ELECTRON_RUN_AS_NODE=1）
   或 node 运行，把 stdin 的 JSON-RPC 行转发到本机 MCP HTTP 服务，
   并把 HTTP 会话的服务器推送事件转发回 stdout。
   用法：node lib/mcp/stdio.js --url http://127.0.0.1:17321/mcp --token <令牌>
   =========================================================== */

const http = require('http');
const https = require('https');
const readline = require('readline');
const { URL } = require('url');

function parseArgs(argv) {
  const out = { url: '', token: '', help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--url') out.url = argv[++i] || '';
    else if (a === '--token') out.token = argv[++i] || '';
    else if (a.indexOf('--url=') === 0) out.url = a.slice(6);
    else if (a.indexOf('--token=') === 0) out.token = a.slice(8);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (args.help || !args.url) {
  process.stderr.write('用法：node lib/mcp/stdio.js --url http://127.0.0.1:17321/mcp --token <访问令牌>\n');
  process.exit(args.help ? 0 : 1);
}

let target;
try { target = new URL(args.url); }
catch (e) {
  process.stderr.write('无效的 --url 地址\n');
  process.exit(1);
}
const isHttps = target.protocol === 'https:';
const mod = isHttps ? https : http;
const basePath = target.pathname || '/mcp';
let sessionId = '';
let sseReq = null;
let sseRetryTimer = null;
let sseStopped = false;

function writeMessage(obj) {
  try {
    process.stdout.write(JSON.stringify(obj) + '\n');
  } catch (e) { /* stdout closed */ }
}

function postJson(method, pathName, bodyObj, headers) {
  return new Promise((resolve, reject) => {
    const raw = JSON.stringify(bodyObj);
    const req = mod.request({
      hostname: target.hostname,
      port: target.port || (isHttps ? 443 : 80),
      path: pathName,
      method: method,
      headers: Object.assign({
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(raw),
        'Accept': 'application/json, text/event-stream',
        'Authorization': 'Bearer ' + args.token
      }, headers || {}),
      timeout: 190000
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) { /* ignore */ }
        resolve({ status: res.statusCode, headers: res.headers, json: json, text: text });
      });
    });
    req.on('timeout', () => { try { req.destroy(new Error('请求超时')); } catch (e) { /* ignore */ } });
    req.on('error', reject);
    req.write(raw);
    req.end();
  });
}

function openSse() {
  if (sseStopped) return;
  if (!sessionId) return;
  try {
    const req = mod.request({
      hostname: target.hostname,
      port: target.port || (isHttps ? 443 : 80),
      path: basePath,
      method: 'GET',
      headers: {
        'Accept': 'text/event-stream',
        'Authorization': 'Bearer ' + args.token,
        'Mcp-Session-Id': sessionId
      }
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        if (res.statusCode === 400 || res.statusCode === 404 || res.statusCode === 410 || res.statusCode === 401) {
          /* 会话过期或令牌失效：停止拿旧会话重连，等下一次请求重建会话 / 映射错误 */
          sessionId = '';
        } else {
          scheduleSseRetry();
        }
        return;
      }
      res.setEncoding('utf8');
      let buf = '';
      res.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).replace(/\r$/, '');
          buf = buf.slice(idx + 1);
          if (!line || line.charAt(0) === ':') continue;
          if (line.indexOf('data:') === 0) {
            const data = line.slice(5).trim();
            if (!data) continue;
            try {
              const msg = JSON.parse(data);
              if (msg && msg.method) writeMessage(msg);   // 服务器通知（资源更新等）
            } catch (e) { /* ignore malformed */ }
          }
        }
      });
      res.on('end', scheduleSseRetry);
      res.on('close', scheduleSseRetry);
      res.on('error', scheduleSseRetry);
    });
    req.on('error', scheduleSseRetry);
    req.end();
    sseReq = req;
  } catch (e) { scheduleSseRetry(); }
}

function scheduleSseRetry() {
  if (sseStopped || sseRetryTimer) return;
  sseRetryTimer = setTimeout(() => {
    sseRetryTimer = null;
    openSse();
  }, 800);
}

function stopAll() {
  sseStopped = true;
  if (sseRetryTimer) { clearTimeout(sseRetryTimer); sseRetryTimer = null; }
  try { if (sseReq) sseReq.destroy(); } catch (e) { /* ignore */ }
}

async function establishSession() {
  /* 编辑器重启 / 会话过期后：静默地重新 initialize（不把这条内部请求的响应当成客户端请求输出） */
  if (sseReq) { try { sseReq.destroy(); } catch (e) { /* ignore */ } sseReq = null; }
  if (sseRetryTimer) { clearTimeout(sseRetryTimer); sseRetryTimer = null; }
  const init = await postJson('POST', basePath, {
    jsonrpc: '2.0', id: 'dragoncore-stdio-reinit', method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'dragoncore-stdio-bridge', version: '1.1.0' } }
  }, {});
  const sid = init.headers && init.headers['mcp-session-id'] ? String(init.headers['mcp-session-id']) : '';
  if (!sid) return false;
  sessionId = sid;
  openSse();
  try { await postJson('POST', basePath, { jsonrpc: '2.0', method: 'notifications/initialized' }, { 'Mcp-Session-Id': sessionId }); } catch (e) { /* ignore */ }
  return true;
}

async function handleLine(line) {
  const text = String(line || '').trim();
  if (!text) return;
  let msg;
  try { msg = JSON.parse(text); }
  catch (e) {
    writeMessage({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON 解析失败' } });
    return;
  }
  const isNotification = !Object.prototype.hasOwnProperty.call(msg, 'id');
  let retried = false;
  for (;;) {
    const headers = sessionId ? { 'Mcp-Session-Id': sessionId } : {};
    let res;
    try {
      res = await postJson('POST', basePath, msg, headers);
    } catch (e) {
      if (!isNotification) {
        writeMessage({
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32300, message: '无法连接龙核UI编辑器 MCP 服务：' + ((e && e.message) || String(e)) + '（请确认编辑器已启动并开启 AI 连接）' }
        });
      }
      return;
    }
    const newSid = res.headers && res.headers['mcp-session-id'] ? String(res.headers['mcp-session-id']) : '';

    /* 旧会话失效（编辑器重启 / MCP 服务重启）：清会话、静默重新 initialize，再把原请求重放一次 */
    if (!retried && sessionId && (res.status === 404 || res.status === 400 || res.status === 410) && msg.method !== 'initialize') {
      retried = true;
      sessionId = '';
      let established = false;
      try { established = await establishSession(); } catch (e) { established = false; }
      if (established) continue;
    }

    if (newSid && newSid !== sessionId) {
      sessionId = newSid;
      openSse();
    }

    if (res.status >= 200 && res.status < 300) {
      if (!isNotification) {
        if (res.json) {
          if (Array.isArray(res.json)) res.json.forEach(writeMessage);
          else writeMessage(res.json);
        } else {
          writeMessage({
            jsonrpc: '2.0',
            id: msg.id,
            error: { code: -32300, message: 'MCP 服务返回空响应（HTTP ' + res.status + '）' }
          });
        }
      }
    } else if (!isNotification) {
      /* 传输层错误（401/403/404/429 等）常常没有携带原请求 id：必须补回 msg.id，否则 SDK 会一直等不到响应 */
      let errObj;
      if (res.json && res.json.error) {
        errObj = { code: res.json.error.code, message: res.json.error.message };
        if (res.json.error.data !== undefined) errObj.data = res.json.error.data;
      } else {
        errObj = { code: -32300, message: 'MCP 服务返回 HTTP ' + res.status + '：' + String(res.text || '').slice(0, 200) };
      }
      writeMessage({ jsonrpc: '2.0', id: msg.id, error: errObj });
    }
    return;
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => { handleLine(line); });
rl.on('close', () => { stopAll(); process.exit(0); });
process.on('SIGTERM', () => { stopAll(); process.exit(0); });
process.on('SIGINT', () => { stopAll(); process.exit(0); });
process.stdout.on('error', () => { stopAll(); process.exit(0); });
