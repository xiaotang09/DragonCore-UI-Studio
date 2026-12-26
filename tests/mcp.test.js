/* MCP 网关测试：协议核心 / HTTP 传输（流式 + 旧版 SSE）/ stdio 桥 / 抓帧服务 / 配置模板 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { createMcpCore, RpcError } = require('../lib/mcp/protocol');
const { createMcpHttpServer } = require('../lib/mcp/transport-http');
const { createVisualService } = require('../lib/mcp/visual');
const { buildConfigs } = require('../lib/mcp/configTemplates');
const { normalizeConfig, defaultConfig, PERM_KEYS, createMcpManager } = require('../lib/mcp/server');

const ROOT = path.join(__dirname, '..');
const TOKEN = 'testtoken0123456789abcdef';

function req(port, opts) {
  return new Promise((resolve, reject) => {
    const o = opts || {};
    const body = o.body !== undefined ? (typeof o.body === 'string' ? o.body : JSON.stringify(o.body)) : '';
    const headers = Object.assign({
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + TOKEN,
      'Content-Length': Buffer.byteLength(body)
    }, o.headers || {});
    const r = http.request({
      host: '127.0.0.1', port, path: o.path || '/mcp', method: o.method || 'POST', headers
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) { /* ignore */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    r.on('error', reject);
    if (o.timeout) r.setTimeout(o.timeout, () => { try { r.destroy(new Error('timeout')); } catch (e) { /* ignore */ } });
    if (body) r.write(body);
    r.end();
  });
}

function openSse(port, pathName, headers, onChunk) {
  return new Promise((resolve, reject) => {
    const r = http.request({
      host: '127.0.0.1', port, path: pathName, method: 'GET',
      headers: Object.assign({ 'Authorization': 'Bearer ' + TOKEN, 'Accept': 'text/event-stream' }, headers || {})
    }, (res) => {
      resolve({ req: r, res });
      res.setEncoding('utf8');
      res.on('data', (c) => { if (onChunk) onChunk(c); });
    });
    r.on('error', (e) => { /* 销毁时忽略 */ });
    r.end();
  });
}

function waitFor(fn, timeoutMs, label) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      let v;
      try { v = fn(); } catch (e) { v = false; }
      if (v) return resolve(v);
      if (Date.now() - start > (timeoutMs || 3000)) return reject(new Error('等待超时：' + (label || '')));
      setTimeout(tick, 20);
    };
    tick();
  });
}

function makeCore() {
  let subCount = 0;
  const core = createMcpCore({
    serverInfo: { name: 'dc-test', version: '9.9.9' },
    instructions: 'test instructions',
    listTools: async () => ({ tools: [
      { name: 'echo', description: 'echo', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
      { name: 'boom', description: 'always throw', inputSchema: { type: 'object', properties: {} } }
    ] }),
    callTool: async (name, args) => {
      if (name === 'echo') return { content: [{ type: 'text', text: String(args.text || '') }], structuredContent: { echoed: args.text || '' } };
      if (name === 'boom') return { content: [{ type: 'text', text: 'boom!' }], isError: true };
      throw new RpcError(-32602, '未知工具：' + name);
    },
    listResources: async () => ({ resources: [{ uri: 'dragoncore://test', name: 't', mimeType: 'text/plain' }] }),
    listResourceTemplates: async () => ({ resourceTemplates: [{ uriTemplate: 'dragoncore://t/{x}', name: 'tpl' }] }),
    readResource: async (uri) => ({ contents: [{ uri, mimeType: 'text/plain', text: 'hello resource' }] }),
    subscribe: async () => { subCount++; },
    unsubscribe: async () => { subCount--; },
    listPrompts: async () => ({ prompts: [{ name: 'p1' }] }),
    getPrompt: async (name, args) => ({ description: 'prompt ' + name, messages: [{ role: 'user', content: { type: 'text', text: 'hi ' + (args.x || '') } }] })
  });
  return { core, subCount: () => subCount };
}

test('协议核心 · 握手、版本协商与基础方法', async () => {
  const { core, subCount } = makeCore();
  const r = await core.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'qoder', version: '1.2' } } }, {});
  assert.equal(r.result.protocolVersion, '2025-03-26');
  assert.equal(r.result.serverInfo.version, '9.9.9');
  assert.ok(r.result.capabilities.tools);
  assert.equal(r.result.capabilities.resources.subscribe, true);
  const r2 = await core.handleMessage({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, {});
  assert.equal(r2.result.protocolVersion, '2025-06-18', '未知版本应回退到最新支持版本');
  const sess = {};
  const r3 = await core.handleMessage({ jsonrpc: '2.0', id: 3, method: 'initialize', params: { protocolVersion: '2024-11-05', clientInfo: { name: 'c', version: 'v' } } }, sess);
  assert.equal(r3.result.protocolVersion, '2024-11-05');
  assert.equal(sess.clientInfo.name, 'c');

  assert.equal(await core.handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, {}), null);
  assert.equal(await core.handleMessage({ jsonrpc: '2.0', id: 9, method: 'ping' }, {}).then((x) => x.result && Object.keys(x.result).length), 0);
  const lt = await core.handleMessage({ jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} }, {});
  assert.equal(lt.result.tools.length, 2);
  const call = await core.handleMessage({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'echo', arguments: { text: '你好' } } }, {});
  assert.equal(call.result.content[0].text, '你好');
  assert.deepEqual(call.result.structuredContent, { echoed: '你好' });
  const boom = await core.handleMessage({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'boom', arguments: {} } }, {});
  assert.equal(boom.result.isError, true);
  const unknownTool = await core.handleMessage({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'nope', arguments: {} } }, {});
  assert.equal(unknownTool.result.isError, true);
  const noName = await core.handleMessage({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: {} }, {});
  assert.equal(noName.error.code, -32602);

  const res = await core.handleMessage({ jsonrpc: '2.0', id: 10, method: 'resources/list' }, {});
  assert.equal(res.result.resources.length, 1);
  const tpl = await core.handleMessage({ jsonrpc: '2.0', id: 11, method: 'resources/templates/list' }, {});
  assert.equal(tpl.result.resourceTemplates.length, 1);
  const rd = await core.handleMessage({ jsonrpc: '2.0', id: 12, method: 'resources/read', params: { uri: 'dragoncore://test' } }, {});
  assert.equal(rd.result.contents[0].text, 'hello resource');
  const noUri = await core.handleMessage({ jsonrpc: '2.0', id: 13, method: 'resources/read', params: {} }, {});
  assert.equal(noUri.error.code, -32602);
  const sub = await core.handleMessage({ jsonrpc: '2.0', id: 14, method: 'resources/subscribe', params: { uri: 'dragoncore://test' } }, {});
  assert.ok(sub.result);
  assert.equal(subCount(), 1);
  await core.handleMessage({ jsonrpc: '2.0', id: 15, method: 'resources/unsubscribe', params: { uri: 'dragoncore://test' } }, {});
  assert.equal(subCount(), 0);

  const pl = await core.handleMessage({ jsonrpc: '2.0', id: 16, method: 'prompts/list' }, {});
  assert.equal(pl.result.prompts[0].name, 'p1');
  const pg = await core.handleMessage({ jsonrpc: '2.0', id: 17, method: 'prompts/get', params: { name: 'p1', arguments: { x: 'A' } } }, {});
  assert.equal(pg.result.messages[0].content.text, 'hi A');

  const unk = await core.handleMessage({ jsonrpc: '2.0', id: 18, method: 'no/such' }, {});
  assert.equal(unk.error.code, -32601);
  const bad = await core.handleMessage({ jsonrpc: '1.0', id: 19, method: 'ping' }, {});
  assert.equal(bad.error.code, -32600);
  const bad2 = await core.handleMessage('not-json', {});
  assert.equal(bad2.error.code, -32600);
});

test('HTTP 传输 · 鉴权、Host/Origin、会话、通知与旧版 SSE', async () => {
  const { core } = makeCore();
  const srv = createMcpHttpServer({ core, getToken: () => TOKEN });
  const { port } = await srv.listen(0);
  try {
    // 401 无令牌 / 错误令牌
    let r = await req(port, { body: { jsonrpc: '2.0', id: 1, method: 'ping' }, headers: { Authorization: '' } });
    assert.equal(r.status, 401);
    r = await req(port, { body: { jsonrpc: '2.0', id: 1, method: 'ping' }, headers: { Authorization: 'Bearer wrong' } });
    assert.equal(r.status, 401);
    // 403 错误 Host / Origin
    r = await req(port, { body: { jsonrpc: '2.0', id: 1, method: 'ping' }, headers: { Host: 'evil.example' } });
    assert.equal(r.status, 403);
    r = await req(port, { body: { jsonrpc: '2.0', id: 1, method: 'ping' }, headers: { Origin: 'http://evil.example' } });
    assert.equal(r.status, 403);
    // 本机 Origin 允许
    r = await req(port, { body: { jsonrpc: '2.0', id: 1, method: 'ping' }, headers: { Origin: 'http://127.0.0.1:' + port } });
    assert.equal(r.status, 200);
    assert.ok(r.json.result);

    // 非法 JSON
    r = await req(port, { body: '{bad json' });
    assert.equal(r.status, 400);
    assert.equal(r.json.error.code, -32700);

    // initialize → 会话头
    r = await req(port, { body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'unit', version: '1' } } } });
    assert.equal(r.status, 200);
    const sid = r.headers['mcp-session-id'];
    assert.ok(sid && sid.length >= 16);
    assert.equal(r.json.result.protocolVersion, '2025-06-18');
    // 会话里的 clientInfo
    const sess = srv.sessions().find((s) => s.id === sid);
    assert.equal(sess.clientInfo.name, 'unit');

    // 通知 → 202
    r = await req(port, { body: { jsonrpc: '2.0', method: 'notifications/initialized' }, headers: { 'Mcp-Session-Id': sid } });
    assert.equal(r.status, 202);

    // 工具调用
    r = await req(port, { body: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo', arguments: { text: 'ok' } } }, headers: { 'Mcp-Session-Id': sid } });
    assert.equal(r.status, 200);
    assert.equal(r.json.result.content[0].text, 'ok');

    // 未知会话 → 404
    r = await req(port, { body: { jsonrpc: '2.0', id: 3, method: 'tools/list' }, headers: { 'Mcp-Session-Id': 'nope' } });
    assert.equal(r.status, 404);

    // 查询参数令牌（给只支持 URL 的客户端）
    r = await req(port, { path: '/mcp?token=' + TOKEN, body: { jsonrpc: '2.0', id: 4, method: 'ping' }, headers: { Authorization: '' } });
    assert.equal(r.status, 200);

    // GET /mcp 需要 Accept
    r = await req(port, { method: 'GET', headers: { 'Mcp-Session-Id': sid } });
    assert.equal(r.status, 405);
    // GET /mcp 缺会话
    r = await req(port, { method: 'GET', headers: { Accept: 'text/event-stream' } });
    assert.equal(r.status, 400);

    // GET /mcp 事件流 + 广播通知
    let streamed = '';
    const sse = await openSse(port, '/mcp', { 'Mcp-Session-Id': sid }, (c) => { streamed += c; });
    assert.equal(sse.res.statusCode, 200);
    srv.broadcast(sid, { jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri: 'dragoncore://test' } });
    await waitFor(() => streamed.indexOf('notifications/resources/updated') >= 0, 2000, 'stream update');
    assert.ok(streamed.indexOf('dragoncore://test') >= 0);
    sse.req.destroy();

    // DELETE 会话
    r = await req(port, { method: 'DELETE', headers: { 'Mcp-Session-Id': sid } });
    assert.equal(r.status, 200);
    assert.equal(srv.sessions().some((s) => s.id === sid), false);

    // 旧版 SSE：/sse 握手 + /messages 发送 + 响应经 SSE 回发
    let legacyText = '';
    const legacy = await openSse(port, '/sse', {}, (c) => { legacyText += c; });
    await waitFor(() => legacyText.indexOf('event: endpoint') >= 0, 2000, 'legacy endpoint event');
    const m = /data:\s*(\/messages\?sessionId=[^\n]+)/.exec(legacyText);
    assert.ok(m, '应返回 /messages 端点');
    const legacySid = decodeURIComponent(/sessionId=([^&\n]+)/.exec(m[1])[1]);
    r = await req(port, { path: m[1], body: { jsonrpc: '2.0', id: 77, method: 'tools/call', params: { name: 'echo', arguments: { text: 'legacy' } } }, headers: { 'Content-Type': 'application/json' } });
    assert.equal(r.status, 202);
    await waitFor(() => legacyText.indexOf('"id":77') >= 0 && legacyText.indexOf('legacy') >= 0, 2000, 'legacy response via SSE');
    legacy.req.destroy();
    // 旧版未知会话
    r = await req(port, { path: '/messages?sessionId=unknown', body: { jsonrpc: '2.0', id: 1, method: 'ping' } });
    assert.equal(r.status, 404);
    assert.ok(legacySid);
  } finally {
    await srv.stop();
    srv.clearPruneTimer();
  }
});

test('HTTP 传输 · 请求体上限与限流', async () => {
  const { core } = makeCore();
  const srv = createMcpHttpServer({ core, getToken: () => TOKEN, maxBody: 2048, rateLimit: { windowMs: 60000, max: 3 } });
  const { port } = await srv.listen(0);
  try {
    const big = await req(port, { body: '{"jsonrpc":"2.0","id":1,"method":"ping","params":{"pad":"' + 'x'.repeat(3000) + '"}}' });
    assert.equal(big.status, 413);
    for (let i = 0; i < 2; i++) {
      const ok = await req(port, { body: { jsonrpc: '2.0', id: i, method: 'ping' } });
      assert.equal(ok.status, 200);
    }
    const limited = await req(port, { body: { jsonrpc: '2.0', id: 9, method: 'ping' } });
    assert.equal(limited.status, 429);
  } finally {
    await srv.stop();
    srv.clearPruneTimer();
  }
});

test('stdio 桥 · 转发请求与服务器推送通知', async () => {
  const { core } = makeCore();
  const srv = createMcpHttpServer({ core, getToken: () => TOKEN });
  const { port } = await srv.listen(0);
  const child = spawn(process.execPath, [
    path.join(ROOT, 'lib', 'mcp', 'stdio.js'),
    '--url', 'http://127.0.0.1:' + port + '/mcp',
    '--token', TOKEN
  ], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (c) => {
    buf += c;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) { try { lines.push(JSON.parse(line)); } catch (e) { /* ignore */ } }
    }
  });
  try {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', clientInfo: { name: 'stdio-probe', version: '1' } } }) + '\n');
    const init = await waitFor(() => lines.find((m) => m.id === 1), 5000, 'stdio initialize');
    assert.equal(init.result.serverInfo.name, 'dc-test');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo', arguments: { text: '桥接成功' } } }) + '\n');
    const call = await waitFor(() => lines.find((m) => m.id === 2), 5000, 'stdio tools/call');
    assert.equal(call.result.structuredContent.echoed, '桥接成功');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    // 等桥接打开 SSE 事件流
    const sess = await waitFor(() => srv.sessions().find((s) => s.clientInfo && s.clientInfo.name === 'stdio-probe' && s.streams > 0), 3000, 'bridge SSE stream');
    srv.broadcast(sess.id, { jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri: 'dragoncore://visual/canvas' } });
    const note = await waitFor(() => lines.find((m) => m.method === 'notifications/resources/updated'), 4000, 'stdio notification');
    assert.equal(note.params.uri, 'dragoncore://visual/canvas');
  } finally {
    try { child.kill(); } catch (e) { /* ignore */ }
    await srv.stop();
    srv.clearPruneTimer();
  }
});

test('抓帧服务 · 最小化恢复与错误处理', async () => {
  const calls = { restore: 0, minimize: 0, showInactive: 0, rects: [] };
  const fakeWin = {
    isDestroyed: () => false,
    isMinimized: () => true,
    isVisible: () => true,
    restore() { calls.restore++; },
    showInactive() { calls.showInactive++; },
    minimize() { calls.minimize++; },
    hide() {},
    webContents: {
      capturePage: async (rect) => {
        calls.rects.push(rect);
        return { isEmpty: () => false, toPNG: () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), getSize: () => ({ width: 120, height: 60 }) };
      }
    }
  };
  const svc = createVisualService({ getWindow: () => fakeWin });
  const r = await svc.capture({ rect: { x: 10.4, y: 20.6, width: 100.2, height: 50.8 } });
  assert.equal(r.ok, true);
  assert.equal(r.base64, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString('base64'));
  assert.equal(r.recoveredWindow, true);
  assert.equal(calls.restore, 1);
  assert.equal(calls.showInactive, 1);
  assert.equal(calls.minimize, 1, '抓完应还原最小化');
  assert.deepEqual(calls.rects[0], { x: 10, y: 21, width: 100, height: 51 });

  // 空画面 → 失败（重试后仍空）
  let n = 0;
  const emptyWin = {
    isDestroyed: () => false, isMinimized: () => false, isVisible: () => true,
    restore() {}, showInactive() {}, minimize() {}, hide() {},
    webContents: { capturePage: async () => { n++; return { isEmpty: () => true }; } }
  };
  const svc2 = createVisualService({ getWindow: () => emptyWin });
  const r2 = await svc2.capture({ full: true });
  assert.equal(r2.ok, false);
  assert.ok(n >= 2, '空画面应重试一次');
  assert.ok(r2.error.indexOf('空画面') >= 0);

  // 无窗口
  const svc3 = createVisualService({ getWindow: () => null });
  const r3 = await svc3.capture({});
  assert.equal(r3.ok, false);
});

test('配置模板与设置归一化', () => {
  const cfgs = buildConfigs({
    url: 'http://127.0.0.1:17321/mcp',
    sseUrl: 'http://127.0.0.1:17321/sse',
    token: 'abc123',
    execPath: 'C:\\App\\DragonCore UI Studio.exe',
    bridgePath: 'C:\\App\\resources\\app\\lib\\mcp\\stdio.js'
  });
  assert.equal(cfgs.http.mcpServers.dragoncore.url, 'http://127.0.0.1:17321/mcp');
  assert.equal(cfgs.http.mcpServers.dragoncore.headers.Authorization, 'Bearer abc123');
  assert.equal(cfgs.sse.mcpServers.dragoncore.type, 'sse');
  assert.equal(cfgs.sse.mcpServers.dragoncore.url, 'http://127.0.0.1:17321/sse');
  const st = cfgs.stdio.mcpServers.dragoncore;
  assert.equal(st.command, 'C:\\App\\DragonCore UI Studio.exe');
  assert.equal(st.env.ELECTRON_RUN_AS_NODE, '1');
  assert.ok(st.args.indexOf('--token') >= 0 && st.args.indexOf('abc123') >= 0);
  assert.equal(cfgs.vscodeHttp.servers.dragoncore.type, 'http');

  const d = defaultConfig();
  assert.equal(d.enabled, false);
  assert.equal(d.port, 17321);
  assert.equal(d.perms.core, true);
  assert.equal(d.perms.runtime, false);
  assert.equal(d.perms.control, false);
  assert.equal(d.perms.snapshots, false);
  const n = normalizeConfig({ enabled: true, port: 18000, token: 'ABCDEF0123456789abcdef', readOnly: true, perms: { runtime: true, bogus: true }, shotQuality: 'high', confirmDangerous: false });
  assert.equal(n.enabled, true);
  assert.equal(n.port, 18000);
  assert.equal(n.token, 'ABCDEF0123456789abcdef');
  assert.equal(n.readOnly, true);
  assert.equal(n.perms.runtime, true);
  assert.equal(n.perms.control, false);
  assert.equal(n.perms.bogus, undefined);
  assert.equal(n.shotQuality, 'high');
  assert.equal(n.confirmDangerous, false);
  assert.equal(n.autoScreenshot, true);
  const bad = normalizeConfig({ port: 99999, token: 'not-updated', shotQuality: 'ultra', perms: 'x' });
  assert.equal(bad.port, 17321);
  assert.equal(bad.token, '');
  assert.equal(bad.shotQuality, 'standard');
  assert.deepEqual(Object.keys(bad.perms).sort(), PERM_KEYS.slice().sort());
});

test('客户端配置助手 · 检测 / 写入合并 / 备份还原', async () => {
  const { createMcpManager } = require('../lib/mcp/server');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-mcp-clientcfg-'));
  const home = path.join(tmp, 'home');
  const appdata = path.join(tmp, 'appdata');
  fs.mkdirSync(path.join(home, '.cursor'), { recursive: true });
  fs.mkdirSync(path.join(appdata, 'Code', 'User'), { recursive: true });
  const userData = path.join(tmp, 'userdata');
  fs.mkdirSync(userData, { recursive: true });
  const token = 'abcdef0123456789abcdef0123456789';
  const settings = { mcp: { port: 17321, token: token, enabled: false } };
  const mgr = createMcpManager({
    settings, saveSettings: () => {}, getWindow: () => null,
    userDataDir: userData, appVersion: 'test',
    homeDir: home, appDataDir: appdata
  });
  try {
    const detected = mgr.clientConfigs();
    assert.deepEqual(detected.map((x) => x.id).sort(), ['cursor', 'vscode']);
    assert.equal(detected.find((x) => x.id === 'cursor').exists, false);
    assert.equal(detected.find((x) => x.id === 'vscode').format, 'servers');

    // 已有配置：保留其它条目 + 备份原文件
    const cpath = path.join(home, '.cursor', 'mcp.json');
    const original = JSON.stringify({ mcpServers: { other: { command: 'echo' } } }, null, 2);
    fs.writeFileSync(cpath, original, 'utf8');
    const w = mgr.writeClientConfig({ id: 'cursor', transport: 'http' });
    assert.equal(w.ok, true);
    assert.equal(w.created, false);
    assert.equal(w.key, 'mcpServers');
    assert.ok(w.backup && fs.existsSync(w.backup));
    const after = JSON.parse(fs.readFileSync(cpath, 'utf8'));
    assert.equal(after.mcpServers.other.command, 'echo');
    assert.equal(after.mcpServers.dragoncore.url, 'http://127.0.0.1:17321/mcp');
    assert.equal(after.mcpServers.dragoncore.headers.Authorization, 'Bearer ' + token);

    // 还原
    const rs = mgr.restoreClientConfig({ id: 'cursor' });
    assert.equal(rs.ok, true);
    assert.equal(fs.readFileSync(cpath, 'utf8'), original);

    // 新建文件 + VS Code servers 格式
    const vpath = path.join(appdata, 'Code', 'User', 'mcp.json');
    const w2 = mgr.writeClientConfig({ id: 'vscode', transport: 'stdio' });
    assert.equal(w2.created, true);
    const vjson = JSON.parse(fs.readFileSync(vpath, 'utf8'));
    assert.equal(vjson.servers.dragoncore.type, 'stdio');
    assert.ok(vjson.servers.dragoncore.env.ELECTRON_RUN_AS_NODE === '1');
    assert.ok(vjson.servers.dragoncore.args.indexOf('--token') >= 0);

    // SSE 写入
    const w3 = mgr.writeClientConfig({ id: 'cursor', transport: 'sse' });
    const a3 = JSON.parse(fs.readFileSync(cpath, 'utf8'));
    assert.equal(a3.mcpServers.dragoncore.type, 'sse');
    assert.equal(a3.mcpServers.dragoncore.url, 'http://127.0.0.1:17321/sse');
    assert.ok(w3.backup);

    // 模拟应用重启：新管理器没有内存里的备份表，仍能从磁盘发现最近备份并一键还原
    const mgr2 = createMcpManager({ settings, saveSettings: () => {}, getWindow: () => null, userDataDir: userData, appVersion: 'test', homeDir: home, appDataDir: appdata });
    const det2 = mgr2.clientConfigs();
    const cursorDet = det2.find((x) => x.id === 'cursor');
    assert.ok(cursorDet && cursorDet.lastBackup && fs.existsSync(cursorDet.lastBackup), '重启后应能从磁盘发现备份');
    const rs2 = mgr2.restoreClientConfig({ id: 'cursor' });
    assert.equal(rs2.ok, true);
    const restored2 = JSON.parse(fs.readFileSync(cpath, 'utf8'));
    assert.equal(restored2.mcpServers.other.command, 'echo');
    assert.equal(restored2.mcpServers.dragoncore, undefined, '应还原到写入前的原始配置');

    // 非法 JSON 不覆盖
    fs.writeFileSync(cpath, '{ not json', 'utf8');
    assert.throws(() => mgr.writeClientConfig({ id: 'cursor', transport: 'http' }), /不是有效 JSON/);
    assert.equal(fs.readFileSync(cpath, 'utf8'), '{ not json');
    assert.throws(() => mgr.writeClientConfig({ id: 'unknown' }), /未知客户端/);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
});

test('HTTP 传输 · 默认请求体上限覆盖大素材上传（>1MB 可通过）', async () => {
  const { core } = makeCore();
  const srv = createMcpHttpServer({ core, getToken: () => TOKEN });
  const { port } = await srv.listen(0);
  try {
    const pad = 'a'.repeat(1600 * 1024);
    const r = await req(port, { body: { jsonrpc: '2.0', id: 1, method: 'ping', params: { pad } } });
    assert.equal(r.status, 200);
    assert.ok(r.json.result);
  } finally {
    await srv.stop();
    srv.clearPruneTimer();
  }
});

test('协议核心 · 取消通知真正分发给执行器，进度令牌随上下文传入', async () => {
  let seen = null;
  let cancelled = null;
  const core = createMcpCore({
    listTools: async () => ({ tools: [] }),
    callTool: async (name, args, session, ctx) => {
      seen = ctx;
      if (args.wait) await new Promise((r) => setTimeout(r, 150));
      return { content: [{ type: 'text', text: 'ok' }] };
    },
    cancel: (session, requestId, reason) => { cancelled = { id: requestId, reason: reason, sid: session.id }; }
  });
  const sess = { id: 's1', clientInfo: { name: 'u', version: '1' } };
  const r = await core.handleMessage({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 't', arguments: {}, _meta: { progressToken: 'tok-1' } } }, sess);
  assert.equal(r.result.content[0].text, 'ok');
  assert.deepEqual(seen, { requestId: 11, progressToken: 'tok-1' });
  const pending = core.handleMessage({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 't', arguments: { wait: true } } }, sess);
  await new Promise((r2) => setTimeout(r2, 20));
  const n = await core.handleMessage({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 12, reason: 'changed mind' } }, sess);
  assert.equal(n, null);
  await waitFor(() => cancelled && cancelled.id === 12, 1000, 'cancel dispatched');
  assert.equal(cancelled.reason, 'changed mind');
  assert.equal(cancelled.sid, 's1');
  await pending;
});

test('HTTP 传输 · CORS 预检、事件 id 与 Last-Event-ID 续传、单会话流上限', async () => {
  const { core } = makeCore();
  const srv = createMcpHttpServer({ core, getToken: () => TOKEN, maxStreamsPerSession: 1, eventBufferSize: 50 });
  const { port } = await srv.listen(0);
  try {
    // 本机页面预检放行；非本机 Origin 拒绝
    let r = await req(port, { method: 'OPTIONS', headers: { Origin: 'http://127.0.0.1:34567', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
    assert.equal(r.status, 204);
    assert.equal(r.headers['access-control-allow-origin'], 'http://127.0.0.1:34567');
    assert.match(String(r.headers['access-control-allow-headers']), /authorization/i);
    r = await req(port, { method: 'OPTIONS', headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'POST' } });
    assert.equal(r.status, 403);

    r = await req(port, { body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'sse-test', version: '1' } } } });
    const sid = r.headers['mcp-session-id'];
    assert.ok(sid);
    let chunks = '';
    const first = await openSse(port, '/mcp', { 'Mcp-Session-Id': sid }, (c) => { chunks += c; });
    srv.broadcast(sid, { jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri: 'dragoncore://a' } });
    await waitFor(() => /\nid: \d+\n/.test('\n' + chunks) && chunks.includes('dragoncore://a'), 2000, 'first event');
    const m = /\nid: (\d+)\n/.exec('\n' + chunks);
    assert.ok(m, 'SSE 事件应带 id');
    const firstId = Number(m[1]);

    // 同一会话的第二条事件流应被拒绝
    const blocked = await req(port, { method: 'GET', headers: { Accept: 'text/event-stream', 'Mcp-Session-Id': sid } });
    assert.equal(blocked.status, 429);

    first.req.destroy();
    await new Promise((r2) => setTimeout(r2, 60));
    srv.broadcast(sid, { jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri: 'dragoncore://b' } });
    let replay = '';
    const second = await openSse(port, '/mcp', { 'Mcp-Session-Id': sid, 'Last-Event-ID': String(firstId) }, (c) => { replay += c; });
    await waitFor(() => replay.includes('dragoncore://b'), 2000, 'replayed event');
    assert.equal(replay.includes('dragoncore://a'), false, '只应回放 Last-Event-ID 之后的事件');
    second.req.destroy();
  } finally {
    await srv.stop();
    srv.clearPruneTimer();
  }
});

test('HTTP 传输 · 会话上限、空闲过期与 dropAllSessions', async () => {
  const { core } = makeCore();
  const srv = createMcpHttpServer({ core, getToken: () => TOKEN, maxSessions: 2, sessionTtlMs: 1000 });
  const { port } = await srv.listen(0);
  try {
    const init = (id) => req(port, { body: { jsonrpc: '2.0', id, method: 'initialize', params: {} } });
    assert.equal((await init(1)).status, 200);
    assert.equal((await init(2)).status, 200);
    assert.equal((await init(3)).status, 503, '第三个会话应被容量拒绝');
    await new Promise((r) => setTimeout(r, 1100));
    srv.pruneNow();
    assert.equal(srv.sessions().length, 0, '空闲超过 TTL 的会话应被清理');
    assert.equal((await init(4)).status, 200);
    srv.dropAllSessions();
    assert.equal(srv.sessions().length, 0);
  } finally {
    await srv.stop();
    srv.clearPruneTimer();
  }
});

test('stdio 桥 · 服务端重启（会话丢失）后自动重新 initialize 并恢复请求', async () => {
  const { core } = makeCore();
  const a = createMcpHttpServer({ core, getToken: () => TOKEN });
  const pa = await a.listen(0);
  const port = pa.port;
  const child = spawn(process.execPath, [
    path.join(ROOT, 'lib', 'mcp', 'stdio.js'), '--url', 'http://127.0.0.1:' + port + '/mcp', '--token', TOKEN
  ], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (c) => {
    buf += c;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) { try { lines.push(JSON.parse(line)); } catch (e) { /* ignore */ } }
    }
  });
  let b = null;
  try {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', clientInfo: { name: 'restart-probe', version: '1' } } }) + '\n');
    assert.ok(await waitFor(() => lines.find((m) => m.id === 1), 5000, 'stdio init'));
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
    assert.ok(await waitFor(() => lines.find((m) => m.id === 2), 5000, 'stdio list before restart'));
    await a.stop(); a.clearPruneTimer();
    await new Promise((r) => setTimeout(r, 150));
    const { core: coreB } = makeCore();
    b = createMcpHttpServer({ core: coreB, getToken: () => TOKEN });
    const pb = await b.listen(port);
    assert.equal(pb.port, port);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }) + '\n');
    const r3 = await waitFor(() => lines.find((m) => m.id === 3), 6000, 'stdio list after restart');
    assert.ok(r3.result && Array.isArray(r3.result.tools) && r3.result.tools.length === 2, JSON.stringify(r3).slice(0, 200));
    assert.equal(lines.some((m) => m.error && m.id === null), false, '不应把 id:null 的传输错误直接丢给客户端');
    const sess = await waitFor(() => b.sessions().find((s) => s.clientInfo && s.clientInfo.name === 'dragoncore-stdio-bridge'), 3000, 'reinitialized session');
    assert.ok(sess.protocolVersion, '应重新完成 initialize 协商');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} }) + '\n');
    assert.ok(await waitFor(() => lines.find((m) => m.id === 4), 4000, 'stdio list after reinit'));
  } finally {
    try { child.kill(); } catch (e) { /* ignore */ }
    try { await a.stop(); a.clearPruneTimer(); } catch (e) { /* ignore */ }
    try { if (b) { await b.stop(); b.clearPruneTimer(); } } catch (e) { /* ignore */ }
  }
});

test('stdio 桥 · 传输层错误（401）补回原请求 id', async () => {
  const { core } = makeCore();
  const srv = createMcpHttpServer({ core, getToken: () => TOKEN });
  const { port } = await srv.listen(0);
  const child = spawn(process.execPath, [
    path.join(ROOT, 'lib', 'mcp', 'stdio.js'), '--url', 'http://127.0.0.1:' + port + '/mcp', '--token', 'wrong-token'
  ], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (c) => {
    buf += c;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (line) { try { lines.push(JSON.parse(line)); } catch (e) { /* ignore */ } }
    }
  });
  try {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 77, method: 'initialize', params: {} }) + '\n');
    const r = await waitFor(() => lines.find((m) => m.id === 77), 4000, 'error with original id');
    assert.ok(r.error && r.error.code === -32001, JSON.stringify(r));
  } finally {
    try { child.kill(); } catch (e) { /* ignore */ }
    await srv.stop(); srv.clearPruneTimer();
  }
});

test('管理器 · 重新生成令牌会断开旧会话与旧事件流，新令牌立即可用', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-mcp-token-'));
  const settings = { mcp: { enabled: true, port: 0 } };
  const mgr = createMcpManager({ settings, saveSettings: () => {}, getWindow: () => null, userDataDir: tmp, appVersion: 'test', execPath: process.execPath });
  try {
    const st = await mgr.start();
    const port = st.port;
    const oldToken = st.token;
    let r = await req(port, { body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', clientInfo: { name: 'c1', version: '1' } } }, headers: { Authorization: 'Bearer ' + oldToken } });
    assert.equal(r.status, 200);
    const sid = r.headers['mcp-session-id'];
    assert.ok(sid);
    assert.equal(mgr.status().clients.length, 1);
    let closed = false;
    let oldText = '';
    const sse = await openSse(port, '/mcp', { Authorization: 'Bearer ' + oldToken, 'Mcp-Session-Id': sid }, (c) => { oldText += c; });
    sse.res.on('end', () => { closed = true; });
    sse.res.on('close', () => { closed = true; });
    assert.equal(sse.res.statusCode, 200);
    const st2 = mgr.regenerateToken();
    assert.notEqual(st2.token, oldToken);
    assert.equal(st2.clients.length, 0, '旧会话应从客户端列表消失');
    await waitFor(() => closed, 2000, '旧 SSE 流被服务端关闭');
    r = await req(port, { body: { jsonrpc: '2.0', id: 2, method: 'ping' }, headers: { Authorization: 'Bearer ' + oldToken, 'Mcp-Session-Id': sid } });
    assert.equal(r.status, 401, '旧令牌应失效');
    r = await req(port, { body: { jsonrpc: '2.0', id: 3, method: 'tools/list' }, headers: { Authorization: 'Bearer ' + st2.token, 'Mcp-Session-Id': sid } });
    assert.equal(r.status, 404, '旧会话在新令牌下也不可用');
    r = await req(port, { body: { jsonrpc: '2.0', id: 4, method: 'initialize', params: {} }, headers: { Authorization: 'Bearer ' + st2.token } });
    assert.equal(r.status, 200);
    assert.ok(r.headers['mcp-session-id']);
    const audit = fs.readFileSync(path.join(tmp, 'mcp-audit.log'), 'utf8');
    assert.ok(audit.includes('token/regenerate'), '令牌轮转应写入审计日志');
  } finally {
    try { await mgr.stop(); } catch (e) { /* ignore */ }
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
});

test('管理器 · 渲染层尚在加载时等 did-finish-load 再发请求（启动瞬间不丢 tools/list）', async () => {
  const { EventEmitter } = require('node:events');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-mcp-load-'));
  const wc = new EventEmitter();
  wc.isLoading = () => true;
  let sent = null;
  wc.send = (ch, data) => { if (ch === 'mcp:request') sent = data; };
  const win = { isDestroyed: () => false, webContents: wc };
  const handlers = {};
  const fakeIpc = { handle: (ch, fn) => { handlers[ch] = fn; }, on: () => {} };
  const settings = { mcp: { enabled: false, port: 0 } };
  const mgr = createMcpManager({ settings, saveSettings: () => {}, getWindow: () => win, userDataDir: tmp, appVersion: 'test', execPath: process.execPath });
  mgr.register(fakeIpc);
  try {
    const p = mgr._internal.rendererRequest('tools/list', {}, 4000);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(sent, null, '加载完成前不应把 mcp:request 发丢');
    wc.isLoading = () => false;
    wc.emit('did-finish-load');
    await waitFor(() => sent !== null, 1500, 'request sent after did-finish-load');
    assert.equal(sent.method, 'tools/list');
    await handlers['mcp:request-response']({ sender: wc }, { id: sent.id, ok: true, payload: { tools: [{ name: 'x' }] } });
    const res = await p;
    assert.deepEqual(res, { tools: [{ name: 'x' }] });
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
});
