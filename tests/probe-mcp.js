/* ===========================================================
   tests/probe-mcp.js — MCP 端到端探针（真实 Electron 窗口）
   流程：真实 index.html + 真实 preload + 内置 MCP 管理器（随机端口）
        真实 HTTP initialize → tools/list → tools/call（增改界面）
        校验自动附带截图 / 像素颜色 / 纯净与编辑器模式差异 /
        动画中间帧 / 高亮与几何元数据 / 资源订阅推送 / 最小化抓帧 /
        只读权限 / 自检 / 自动保存
   用法：npx electron tests/probe-mcp.js   （先 unset ELECTRON_RUN_AS_NODE）
   =========================================================== */
const { app, BrowserWindow, ipcMain, nativeImage, shell } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createMcpManager } = require('../lib/mcp/server');
const zipJob = require('../lib/zipJob');

const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = [];
let passN = 0;
let failN = 0;
function ok(name, cond, extra) {
  out.push((cond ? 'PASS' : 'FAIL') + ' | ' + name + (extra !== undefined ? ' | ' + String(extra).slice(0, 200) : ''));
  if (cond) passN++; else failN++;
  console.log(out[out.length - 1]);
}

const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-mcp-probe-'));
app.setPath('userData', tmpUserData);
app.disableHardwareAcceleration();

let win = null;
let mgr = null;
let port = 0;
let token = '';
let sid = '';
let sseRes = null;
let sseText = '';
let sseReq = null;
let mockServerLogs = ['[INFO] server boot', '[WARN] MCP probe log line'];
const sseWaiters = [];

function httpReq(opts) {
  return new Promise((resolve, reject) => {
    const body = opts.body !== undefined ? JSON.stringify(opts.body) : '';
    const headers = Object.assign({
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body)
    }, opts.headers || {});
    if (opts.auth !== false) headers.Authorization = 'Bearer ' + token;
    const r = http.request({
      host: '127.0.0.1', port: port, path: opts.path || '/mcp', method: opts.method || 'POST', headers
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) { /* ignore */ }
        resolve({ status: res.statusCode, headers: res.headers, text: text, json: json });
      });
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

async function rpc(id, method, params) {
  const r = await httpReq({
    body: { jsonrpc: '2.0', id: id, method: method, params: params || {} },
    headers: sid ? { 'Mcp-Session-Id': sid } : {}
  });
  if (r.headers && r.headers['mcp-session-id']) sid = String(r.headers['mcp-session-id']);
  return r;
}

async function callTool(name, args) {
  const r = await rpc(++callTool.seq, 'tools/call', { name: name, arguments: args || {} });
  if (!r.json || !r.json.result) {
    return { isError: true, content: [{ type: 'text', text: '请求失败：' + r.text.slice(0, 200) }], structuredContent: null };
  }
  return r.json.result;
}

function textOf(result) {
  const c = (result.content || []).find((x) => x.type === 'text');
  return c ? c.text : '';
}

function imageOf(result) {
  const c = (result.content || []).find((x) => x.type === 'image');
  return c && c.data ? c : null;
}

function pngSig(b64) {
  try {
    const buf = Buffer.from(b64, 'base64');
    return buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  } catch (e) { return false; }
}

function pixelAt(b64, x, y) {
  try {
    const img = nativeImage.createFromBuffer(Buffer.from(b64, 'base64'));
    const size = img.getSize();
    const bmp = img.toBitmap();   // BGRA
    const px = Math.max(0, Math.min(size.width - 1, Math.round(x)));
    const py = Math.max(0, Math.min(size.height - 1, Math.round(y)));
    const i = (py * size.width + px) * 4;
    return { b: bmp[i], g: bmp[i + 1], r: bmp[i + 2], a: bmp[i + 3], size: size };
  } catch (e) {
    return null;
  }
}

async function execJs(code) {
  return await win.webContents.executeJavaScript('(async () => { ' + code + ' })()');
}

function waitSseText(substr, timeoutMs, label) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      if (sseText.indexOf(substr) >= 0) return resolve(true);
      if (Date.now() - start > (timeoutMs || 4000)) return reject(new Error('等待 SSE 超时：' + (label || substr)));
      setTimeout(check, 40);
    };
    check();
  });
}

async function run() {
  /* ---------- 启动内置 MCP 管理器（随机端口） ---------- */
  const settings = { mcp: { enabled: true, port: 0, confirmDangerous: false, perms: { core: true, data: true, assets: true, library: true, audit: true, snapshots: true, runtime: true, control: true } } };
  mgr = createMcpManager({
    settings: settings,
    saveSettings: () => {},
    getWindow: () => win,
    userDataDir: tmpUserData,
    appVersion: '1.0.0-probe',
    execPath: process.execPath,
    shell: shell,
    log: (m) => { /* console.log('[mgr] ' + m) */ }
  });
  mgr.register(ipcMain);
  const st0 = await mgr.start();
  port = st0.port;
  token = st0.token;
  ok('探针 · MCP 服务启动于随机端口', !!(port > 0) && !!token, 'port=' + port + ' tokenLen=' + token.length);

  /* ---------- 打开真实编辑器窗口 ---------- */
  win = new BrowserWindow({
    show: true,
    width: 1360,
    height: 860,
    backgroundColor: '#0e1014',
    icon: path.join(ROOT, 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  win.webContents.on('console-message', (e, level, message) => {
    if (level >= 3) console.log('RENDERER ' + message);
  });
  ipcMain.handle('runtime:status', () => ({ ok: true, packages: [], server: { running: false }, client: { running: false }, root: tmpUserData, rootMode: 'project' }));
  ipcMain.handle('runtime:load-project', () => ({ ok: true, config: { playerName: 'Steve' } }));
  ipcMain.handle('runtime:logs', () => ({ ok: true, lines: mockServerLogs.slice(-2000) }));
  ipcMain.handle('runtime:client-log', () => ({ ok: true, text: 'client log line' }));
  ipcMain.handle('runtime:sync-project', () => ({ ok: true, gui: 0, written: 0, removed: 0, failed: [] }));
  zipJob.register(ipcMain, { showSaveDialog: async () => ({ canceled: true }) }, fs, () => win);
  await win.loadFile(path.join(ROOT, 'index.html'));
  await execJs("try { localStorage.setItem('dcstudio.onboarded','1'); localStorage.setItem('dcstudio.tourDone','1'); } catch(e) {}");
  await win.reload();
  await sleep(800);
  await execJs("for (let i=0;i<160;i++){ if (window.DC && DC.projects && DC.projects.list && DC.render) break; await new Promise(r=>setTimeout(r,50)); }");
  const prep = await execJs(`
    const p = await DC.projects.create({ name: 'MCP探针项目' });
    await DC.projects.open(p.id);
    const d = await DC.projects.createConfig({ name: '探针界面', canvas: { w: 480, h: 270 } });
    DC.launcher.showEditor();
    DC.app.refreshAll();
    await DC.projects.saveNow();
    return { pid: p.id, did: d.id, elems: !!document.getElementById('stage') };
  `);
  ok('探针 · 编辑器窗口与测试项目就绪', !!prep && !!prep.pid && !!prep.did && prep.elems, JSON.stringify(prep));

  /* ---------- 握手与 tools/list ---------- */
  let r = await rpc(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'probe-mcp', version: '1.0' } });
  ok('探针 · initialize 返回会话与能力', r.status === 200 && !!sid && r.json.result.capabilities.resources.subscribe === true && r.json.result.serverInfo.name === 'dragoncore-ui-studio', 'sid=' + (sid || '').slice(0, 8));
  r = await httpReq({ body: { jsonrpc: '2.0', method: 'notifications/initialized' }, headers: { 'Mcp-Session-Id': sid } });
  ok('探针 · notifications/initialized 返回 202', r.status === 202);
  r = await rpc(2, 'tools/list', {});
  const tools = (r.json && r.json.result && r.json.result.tools) || [];
  ok('探针 · tools/list 返回 71 个工具', tools.length === 71, String(tools.length));

  r = await rpc(3, 'resources/list', {});
  const resList = (r.json && r.json.result && r.json.result.resources) || [];
  ok('探针 · resources/list 含画布资源', resList.some((x) => x.uri === 'dragoncore://visual/canvas' && x.mimeType === 'image/png'), String(resList.length));

  let res = await callTool('dc_get_context', {});
  ok('探针 · dc_get_context 读取真实项目', !res.isError && res.structuredContent && res.structuredContent.project && res.structuredContent.project.name === 'MCP探针项目'
    && res.structuredContent.active_doc && res.structuredContent.active_doc.name === '探针界面', textOf(res).slice(0, 160));

  /* ---------- 写入组件：自动附带截图 + 像素验证 ---------- */
  res = await callTool('dc_add_components', {
    comps: [
      { type: 'texture', name: '红色块', props: { x: 40, y: 40, width: 100, height: 50, texture: '255,0,0,255' } },
      { type: 'texture', name: '蓝色块', props: { x: 200, y: 100, width: 50, height: 50, texture: '0,0,255,255' } },
      { type: 'texture', name: '绿色块', props: { x: 320, y: 40, width: 60, height: 60, texture: '0,255,0,255' } }
    ]
  });
  ok('探针 · dc_add_components 成功', !res.isError && res.structuredContent && res.structuredContent.count === 3, textOf(res).slice(0, 120));
  const autoImg = imageOf(res);
  ok('探针 · 写工具自动附带截图（image/png）', !!autoImg && autoImg.mimeType === 'image/png' && pngSig(autoImg.data), autoImg ? ('bytes=' + Math.round(autoImg.data.length * 3 / 4)) : 'none');
  if (autoImg) {
    const meta = (res.structuredContent && res.structuredContent.visual) || {};
    ok('探针 · 截图元数据含画布与图像尺寸', meta.canvas && meta.canvas.w === 480 && meta.image && meta.image.width >= 320, JSON.stringify(meta.image || null));
    // 画布 480×270，输出宽 720（标准档 1.5 倍），比例 1.5
    const pxRed = pixelAt(autoImg.data, 90 * 1.5, 65 * 1.5);
    ok('探针 · 像素验证：红色块位置为红色', !!pxRed && pxRed.r > 170 && pxRed.g < 90 && pxRed.b < 90 && pxRed.a > 200, JSON.stringify(pxRed));
    const pxBlue = pixelAt(autoImg.data, 225 * 1.5, 125 * 1.5);
    ok('探针 · 像素验证：蓝色块位置为蓝色', !!pxBlue && pxBlue.b > 170 && pxBlue.r < 90, JSON.stringify(pxBlue));
  }

  /* ---------- 纯净模式 vs 编辑器模式（选中态差异） ---------- */
  const docId = prep.did;
  await execJs(`
    const d = DC.projects.docById(${JSON.stringify(docId)});
    const c = d.comps.find(x => x.name === '红色块');
    DC.S.sel = [c.id];
    DC.app.refreshAll();
    return true;
  `);
  res = await callTool('dc_capture_screenshot', { mode: 'game', scale: 1, area: 'canvas' });
  const gameImg = imageOf(res);
  ok('探针 · game 纯净截图成功', !res.isError && !!gameImg && pngSig(gameImg.data) && res.structuredContent && res.structuredContent.image.width === 480, JSON.stringify(res.structuredContent && res.structuredContent.image));
  res = await callTool('dc_capture_screenshot', { mode: 'editor', scale: 1, area: 'canvas' });
  const editorImg = imageOf(res);
  ok('探针 · editor 编辑器截图成功', !res.isError && !!editorImg && pngSig(editorImg.data));
  res = await callTool('dc_capture_screenshot', { mode: 'game', area: 'canvas', scale: 2, region: { x: 20, y: 20, width: 200, height: 100 } });
  const regImg = imageOf(res);
  const regMeta = (res.structuredContent && res.structuredContent.image) || {};
  const regInfo = (res.structuredContent && res.structuredContent.region) || {};
  const pxReg = regImg ? pixelAt(regImg.data, 140, 90) : null;
  ok('探针 · 截图 region 局部裁剪（画布逻辑坐标）', !res.isError && !!regImg && regMeta.width === 400 && regMeta.height === 200
    && regInfo.pixel_rect && regInfo.pixel_rect.x === 40 && regInfo.pixel_rect.y === 40 && !!pxReg && pxReg.r > 170 && pxReg.g < 90 && pxReg.b < 90,
    JSON.stringify({ meta: regMeta, region: regInfo, px: pxReg }));
  if (gameImg && editorImg) {
    // 编辑器模式含选择框（蓝色描边与手柄），纯净模式应隐藏；统计不同像素数
    const same = gameImg.data === editorImg.data;
    let diff = 0;
    try {
      const imA = nativeImage.createFromBuffer(Buffer.from(gameImg.data, 'base64'));
      const imB = nativeImage.createFromBuffer(Buffer.from(editorImg.data, 'base64'));
      const a = imA.toBitmap(), b = imB.toBitmap();
      const sz = imA.getSize();
      if (sz.width === imB.getSize().width && sz.height === imB.getSize().height) {
        for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) diff++;
      }
    } catch (e) { diff = -1; }
    ok('探针 · 纯净模式隐藏选区框（两图不同）', !same && diff > 20, 'diffPixels=' + diff);
  }
  // 关闭选区，验证纯净图不含选区框、且与编辑器模式（含网格/标签）可区分；并清空选区
  await execJs(`DC.S.sel = []; DC.app.refreshAll(); return true;`);

  /* ---------- 高亮 / 标注 / 几何元数据 ---------- */
  res = await callTool('dc_capture_screenshot', { mode: 'game', scale: 1, highlight_ids: ['蓝色块'], include_boxes: true, include_editor_state: true });
  const hlImg = imageOf(res);
  ok('探针 · 高亮与几何元数据', !res.isError && !!hlImg && res.structuredContent && res.structuredContent.layout
    && res.structuredContent.layout.items.length === 3 && res.structuredContent.layout.outOfCanvas.length === 0
    && res.structuredContent.editor_state, res.structuredContent && JSON.stringify(res.structuredContent.layout && res.structuredContent.layout.count));
  if (hlImg && gameImg) {
    const same = hlImg.data === gameImg.data;
    ok('探针 · highlight_ids 改变输出画面（绘制高亮框）', !same);
  }

  /* ---------- 画布被放大/裁剪时仍完整抓帧并还原缩放 ---------- */
  await execJs("DC.S.zoom = 2.6; DC.render.applyZoom(); return true;");
  res = await callTool('dc_capture_screenshot', { mode: 'game', scale: 1 });
  const zoomImg = imageOf(res);
  const zoomAfter = await execJs("const z = DC.S.zoom; DC.S.zoom = 1; DC.render.applyZoom(); return z;");
  const pZoom = zoomImg ? pixelAt(zoomImg.data, 90, 65) : null;
  ok('探针 · 画布被放大/裁剪时仍完整抓帧并还原缩放', !res.isError && !!zoomImg && res.structuredContent
    && res.structuredContent.image.width === 480 && res.structuredContent.image.height === 270
    && !!pZoom && pZoom.r > 170 && pZoom.g < 90 && pZoom.b < 90 && Math.abs(zoomAfter - 2.6) < 0.001,
    JSON.stringify({ px: pZoom, zoomAfter: zoomAfter, img: res.structuredContent && res.structuredContent.image }));

  /* ---------- 动画中间帧 ---------- */
  res = await callTool('dc_set_animation', { comp_ids: ['绿色块'], preset: 'fadeIn', duration: 300 });
  ok('探针 · 设置动画', !res.isError, textOf(res).slice(0, 120));
  const cap0 = await callTool('dc_capture_screenshot', { mode: 'game', scale: 1, preview_time_ms: 0 });
  const cap300 = await callTool('dc_capture_screenshot', { mode: 'game', scale: 1, preview_time_ms: 300 });
  const img0 = imageOf(cap0);
  const img300 = imageOf(cap300);
  if (img0 && img300) {
    const p0 = pixelAt(img0.data, 350, 70);
    const p300 = pixelAt(img300.data, 350, 70);
    ok('探针 · 动画帧采样：0ms 透明 / 300ms 显示绿色', !!p0 && !!p300 && !(p0.g > 170 && p0.r < 90) && p300.g > 170 && p300.r < 90,
      't0=' + JSON.stringify(p0) + ' t300=' + JSON.stringify(p300));
  } else {
    ok('探针 · 动画帧截图返回图片', false, textOf(cap0));
  }

  /* ---------- 资源订阅与实时推送 ---------- */
  await new Promise((resolve) => {
    sseReq = http.request({
      host: '127.0.0.1', port: port, path: '/mcp', method: 'GET',
      headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'text/event-stream', 'Mcp-Session-Id': sid }
    }, (res2) => { sseRes = res2; res2.setEncoding('utf8'); res2.on('data', (c) => { sseText += c; }); resolve(); });
    sseReq.on('error', () => resolve());
    sseReq.end();
  });
  ok('探针 · GET /mcp 事件流已连接', !!sseRes && sseRes.statusCode === 200, sseRes ? String(sseRes.statusCode) : 'no-res');
  r = await rpc(30, 'resources/subscribe', { uri: 'dragoncore://visual/canvas' });
  ok('探针 · 订阅画布资源', r.status === 200 && !!(r.json && r.json.result), r.text.slice(0, 100));
  // 修改组件颜色触发画面变化 → 应收到 resources/updated 推送
  res = await callTool('dc_update_components', { updates: [{ id: '红色块', props: { texture: '0,0,255,255' } }] });
  ok('探针 · 修改组件触发变更', !res.isError);
  let pushed = false;
  try {
    await waitSseText('notifications/resources/updated', 5000, '资源更新推送');
    pushed = sseText.indexOf('dragoncore://visual/canvas') >= 0;
  } catch (e) { pushed = false; }
  ok('探针 · 订阅后收到 notifications/resources/updated', pushed, sseText.slice(-160).replace(/\n/g, ' '));
  r = await rpc(31, 'resources/read', { uri: 'dragoncore://visual/canvas' });
  const rdContent = (r.json && r.json.result && r.json.result.contents && r.json.result.contents[0]) || null;
  const rdBlob = rdContent && rdContent.blob;
  ok('探针 · 读取画布资源返回 PNG', !!rdBlob && rdContent.mimeType === 'image/png' && pngSig(rdBlob));
  if (rdBlob) {
    const pBlue = pixelAt(rdBlob, 90 * 1.5, 65 * 1.5);
    ok('探针 · 资源画面为更新后的蓝色块', !!pBlue && pBlue.b > 170 && pBlue.r < 90, JSON.stringify(pBlue));
  }
  await rpc(32, 'resources/unsubscribe', { uri: 'dragoncore://visual/canvas' });

  /* ---------- 最小化窗口抓帧 ---------- */
  win.minimize();
  await sleep(350);
  res = await callTool('dc_capture_screenshot', { mode: 'game', scale: 1 });
  const minImg = imageOf(res);
  ok('探针 · 窗口最小化时仍可抓帧', !res.isError && !!minImg && pngSig(minImg.data) && res.structuredContent && res.structuredContent.image.width === 480,
    textOf(res).slice(0, 140) + ' recovered=' + (res.structuredContent && res.structuredContent.recovered_window));
  await sleep(150);
  ok('探针 · 抓帧后窗口恢复最小化状态', win.isMinimized());
  win.restore();
  await sleep(300);

  /* ---------- 自检 / 只读权限 / 自动保存 ---------- */
  const selfTest = await mgr.test();
  ok('探针 · 管理器自检通过（工具数 71）', !!selfTest && selfTest.ok && selfTest.tools === 71, JSON.stringify(selfTest));

  await mgr.setConfig({ readOnly: true });
  await sleep(120);
  res = await callTool('dc_update_doc', { patch: { hideHud: [] } });
  ok('探针 · 只读模式经主进程下发后拒绝写入', res.isError && textOf(res).indexOf('只读模式') >= 0, textOf(res).slice(0, 120));
  res = await callTool('dc_capture_screenshot', { mode: 'game', scale: 0.5 });
  ok('探针 · 只读模式允许截图', !res.isError && !!imageOf(res));
  await mgr.setConfig({ readOnly: false });
  await sleep(120);

  // 自动保存：写后等待防抖落盘，脏标记应清除
  res = await callTool('dc_add_components', { comps: [{ type: 'label', name: '保存检查', props: { x: 5, y: 5, width: 40, height: 10, texts: ['ok'] } }] });
  ok('探针 · 追加组件成功', !res.isError);
  await sleep(1100);
  const dirty = await execJs("return { dirty: !!DC.S.dirty, saved: DC.S.savedAt || 0 };");
  ok('探针 · 自动保存落盘（脏标记清除）', !!dirty && dirty.dirty === false && dirty.saved > 0, JSON.stringify(dirty));

  // 审计日志已写入
  const auditFile = path.join(tmpUserData, 'mcp-audit.log');
  let auditOk = false;
  try { const lines = fs.readFileSync(auditFile, 'utf8').trim().split('\n'); auditOk = lines.length >= 3 && JSON.parse(lines[lines.length - 1]).tool !== undefined; } catch (e) { auditOk = false; }
  ok('探针 · 审计日志落盘（JSON 行）', auditOk, auditFile);

  // 工具调用记录里应有截图与编辑
  const stFinal = mgr.status();
  ok('探针 · 调用记录含 dc_add_components', (stFinal.recent || []).some((x) => x.tool === 'dc_add_components'));
  ok('探针 · 当前已连接客户端列表包含探针', (stFinal.clients || []).some((c) => c.name === 'probe-mcp'), JSON.stringify(stFinal.clients));

  /* ---------- 资源文本、提示词、运行域工具 ---------- */
  r = await rpc(40, 'resources/read', { uri: 'dragoncore://guide' });
  const guideText = (r.json && r.json.result && r.json.result.contents && r.json.result.contents[0] && r.json.result.contents[0].text) || '';
  ok('探针 · 读取指南资源', guideText.indexOf('视觉自查') >= 0 && guideText.indexOf('真机') >= 0, 'len=' + guideText.length);
  r = await rpc(42, 'resources/read', { uri: 'dragoncore://visual/doc/' + encodeURIComponent(docId) });
  const docBlob = (r.json && r.json.result && r.json.result.contents && r.json.result.contents[0] && r.json.result.contents[0].blob) || '';
  ok('探针 · 按界面资源模板抓帧（visual/doc/{id}）', !!docBlob && pngSig(docBlob));
  r = await rpc(43, 'resources/read', { uri: 'dragoncore://doc/' + encodeURIComponent(docId) + '/yaml' });
  const yamlRes = (r.json && r.json.result && r.json.result.contents && r.json.result.contents[0] && r.json.result.contents[0].text) || '';
  ok('探针 · 按界面资源模板读取 YAML', yamlRes.indexOf('match') >= 0, 'len=' + yamlRes.length);

  // 抓帧后保留用户预览模式（followAI=true 时 restoreState=false 分支）
  await execJs("DC.S.preview = true; document.body.classList.add('preview'); try { if (DC.anim && DC.anim.startAll) DC.anim.startAll(); } catch (e) {} return true;");
  res = await callTool('dc_capture_screenshot', { mode: 'game', scale: 0.5 });
  const previewKept = await execJs("const kept = !!DC.S.preview; DC.S.preview = false; try { if (DC.anim && DC.anim.stopAll) DC.anim.stopAll(); } catch (e) {} document.body.classList.remove('preview'); DC.app.refreshAll(); return kept;");
  ok('探针 · 抓帧后保留用户预览模式', !res.isError && previewKept === true, JSON.stringify({ err: res.isError, previewKept: previewKept }));
  r = await rpc(41, 'prompts/list', {});
  const prompts = (r.json && r.json.result && r.json.result.prompts) || [];
  ok('探针 · prompts/list 返回内置提示词', prompts.length === 3 && prompts.some((x) => x.name === 'new_gui'), String(prompts.length));

  /* ---------- 新建界面也必须触发资源订阅（store 不经过 transaction 的路径） ---------- */
  r = await rpc(44, 'resources/subscribe', { uri: 'dragoncore://state' });
  await sleep(200);
  const sseMark = sseText.length;
  res = await callTool('dc_create_doc', { name: '订阅新建界面', screenshot: false });
  ok('探针 · 新建界面用于订阅回归（活动界面切换）', !res.isError && res.structuredContent && !!res.structuredContent.doc_id, textOf(res).slice(0, 120));
  const cancelDocId = res.structuredContent && res.structuredContent.doc_id;
  let sawList = false, sawState = false;
  try { await waitSseText('notifications/resources/list_changed', 5000, '新建界面 list_changed'); sawList = sseText.slice(sseMark).indexOf('list_changed') >= 0; } catch (e) { sawList = false; }
  try { await waitSseText('dragoncore://state', 5000, '新建界面 state updated'); sawState = sseText.slice(sseMark).indexOf('dragoncore://state') >= 0; } catch (e) { sawState = false; }
  ok('探针 · 新建界面后订阅收到 list_changed 与 state 更新', sawList && sawState, 'list_changed=' + sawList + ' state=' + sawState);
  r = await rpc(45, 'resources/unsubscribe', { uri: 'dragoncore://state' });

  res = await callTool('dc_runtime_status', {});
  ok('探针 · dc_runtime_status（模拟运行环境）', !res.isError && res.structuredContent && res.structuredContent.server && res.structuredContent.server.running === false, textOf(res).slice(0, 120));
  res = await callTool('dc_runtime_logs', { source: 'server', filter: 'MCP' });
  ok('探针 · dc_runtime_logs 过滤', !res.isError && res.structuredContent && res.structuredContent.server && res.structuredContent.server.lines.length === 1
    && res.structuredContent.server.lines[0].indexOf('MCP probe log line') >= 0, textOf(res).slice(0, 140));
  res = await callTool('dc_runtime_logs', { source: 'server', limit: 20 });
  const logCursor = res.structuredContent && res.structuredContent.next_cursor;
  ok('探针 · dc_runtime_logs 返回 next_cursor', !res.isError && typeof logCursor === 'string' && logCursor.length > 8 && res.structuredContent.server.lines.length === 2, String(logCursor || '').slice(0, 24));
  mockServerLogs.push('NEW-A', 'NEW-B');
  res = await callTool('dc_runtime_logs', { source: 'server', limit: 20, since_cursor: logCursor });
  ok('探针 · dc_runtime_logs since_cursor 只返回新增行', !res.isError && res.structuredContent && res.structuredContent.server.lines.length === 2
    && res.structuredContent.server.lines[0] === 'NEW-A' && res.structuredContent.server.lines[1] === 'NEW-B', textOf(res).slice(0, 180));
  res = await callTool('dc_runtime_logs', { source: 'server', since_cursor: 'not-a-cursor' });
  ok('探针 · dc_runtime_logs 非法 since_cursor 给出明确错误', res.isError && textOf(res).indexOf('since_cursor') >= 0, textOf(res).slice(0, 120));
  res = await callTool('dc_runtime_deploy', { dry_run: true });
  ok('探针 · dc_runtime_deploy dry_run 列出文件', !res.isError && res.structuredContent && Array.isArray(res.structuredContent.gui)
    && res.structuredContent.gui.some((f) => f.name.indexOf('探针界面') === 0), textOf(res).slice(0, 200));

  /* ---------- 导出项目包（.dcproj） ---------- */
  const exportFile = path.join(tmpUserData, 'probe-export.dcproj');
  res = await callTool('dc_export_project', { path: exportFile });
  let zipOk = false, zipBytes = 0;
  try { const zb = fs.readFileSync(exportFile); zipBytes = zb.length; zipOk = zb.length > 100 && zb[0] === 0x50 && zb[1] === 0x4b; } catch (e) { zipOk = false; }
  ok('探针 · dc_export_project 写出 .dcproj 项目包', !res.isError && zipOk && res.structuredContent && res.structuredContent.entries >= 3 && res.structuredContent.path === exportFile,
    textOf(res).slice(0, 120) + ' bytes=' + zipBytes);
  res = await callTool('dc_export_project', { path: 'relative.dcproj' });
  ok('探针 · dc_export_project 拒绝相对路径', res.isError, textOf(res).slice(0, 120));

  /* ---------- 取消等待确认的危险操作：弹窗关闭、操作未执行 ---------- */
  await mgr.setConfig({ confirmDangerous: true });
  await sleep(250);
  const cancelId = 90;
  const cancelPromise = rpc(cancelId, 'tools/call', { name: 'dc_delete_doc', arguments: { doc_id: cancelDocId, confirm: true } });
  let modalOpenBefore = false;
  for (let i = 0; i < 25 && !modalOpenBefore; i++) {
    await sleep(100);
    modalOpenBefore = await execJs("const m = document.getElementById('modal-root'); return !!(m && m.classList.contains('open') && m.querySelector('.modal .btn.danger'));");
  }
  ok('探针 · 危险操作弹出确认卡片', modalOpenBefore === true);
  await rpc(91, 'notifications/cancelled', { requestId: cancelId, reason: 'probe cancel' });
  const cancelRes = await Promise.race([cancelPromise, sleep(4000).then(() => null)]);
  await sleep(200);
  const modalOpenAfter = await execJs("const m = document.getElementById('modal-root'); return !!(m && m.classList.contains('open'));");
  const cancelDocStill = await execJs("return !!DC.projects.docById(" + JSON.stringify(cancelDocId) + ");");
  ok('探针 · 取消等待确认的删除：请求返回、弹窗关闭、界面未被删', !!cancelRes && !!cancelRes.json && !!cancelRes.json.result && cancelRes.json.result.isError
    && textOf(cancelRes.json.result).indexOf('取消') >= 0 && modalOpenAfter === false && cancelDocStill === true,
    'res=' + (cancelRes ? textOf(cancelRes.json && cancelRes.json.result).slice(0, 90) : 'no-response') + ' modalAfter=' + modalOpenAfter + ' docStill=' + cancelDocStill);
  await mgr.setConfig({ confirmDangerous: false });
  await sleep(150);
  const cfTimeout = await execJs("const r = await DC.confirm('超时测试', { timeoutMs: 80 }); const m = document.getElementById('modal-root'); return { r: r, open: !!(m && m.classList.contains('open')) };");
  ok('探针 · 确认卡片超时自动拒绝并关闭', !!cfTimeout && cfTimeout.r === false && cfTimeout.open === false, JSON.stringify(cfTimeout));

  /* ---------- 进度通知（progressToken） ---------- */
  const progMark = sseText.length;
  r = await rpc(47, 'tools/call', { name: 'dc_capture_screenshot', arguments: { mode: 'game', area: 'canvas', scale: 0.5 }, _meta: { progressToken: 'prog-probe-1' } });
  let progSeen = false;
  for (let i = 0; i < 20 && !progSeen; i++) {
    await sleep(100);
    const seg = sseText.slice(progMark);
    progSeen = seg.indexOf('notifications/progress') >= 0 && seg.indexOf('prog-probe-1') >= 0;
  }
  ok('探针 · 带 progressToken 的调用收到 notifications/progress', r.status === 200 && r.json && r.json.result && !r.json.result.isError && progSeen,
    'http=' + r.status + ' progSeen=' + progSeen + ' tail=' + sseText.slice(progMark).slice(-160).replace(/\n/g, ' '));

  /* ---------- 状态栏芯片与内置 AI 连接中心面板 ---------- */
  await sleep(350);
  const chipInfo = await execJs("const c = document.getElementById('st-mcp'); return { hidden: c.hidden, text: c.textContent, cls: c.className };");
  ok('探针 · 状态栏芯片显示 AI 已连接', !chipInfo.hidden && chipInfo.text.indexOf('已连接') >= 0, JSON.stringify(chipInfo));
  const panel = await execJs(`
    const c = document.getElementById('st-mcp');
    if (c) c.click();
    await new Promise((r) => setTimeout(r, 320));
    const sec = document.querySelector('#view-settings .set-sec[data-sec="mcp"]');
    const text = sec ? sec.textContent : '';
    const pre = sec ? sec.querySelector('.mcp-pre') : null;
    const st = sec ? sec.querySelector('.mcp-status') : null;
    const out = {
      opened: document.body.classList.contains('view-settings'),
      hasSec: !!sec,
      preText: pre ? pre.textContent : '',
      statusText: st ? st.textContent : '',
      hasPreview: !!sec.querySelector('.mcp-preview-img'),
      permCount: sec ? sec.querySelectorAll('.mcp-perm-item').length : 0,
      hasActivity: !!sec.querySelector('.mcp-activity'),
      textSample: text.slice(0, 120)
    };
    try { DC.settings.close(); } catch (e) {}
    return out;
  `);
  ok('探针 · 点击芯片打开设置并定位 AI 连接分区', panel.opened && panel.hasSec && panel.permCount === 8 && panel.hasPreview && panel.hasActivity, JSON.stringify(panel).slice(0, 220));
  ok('探针 · 面板配置含当前端口与令牌头', panel.preText.indexOf('127.0.0.1:' + port + '/mcp') >= 0 && panel.preText.indexOf('Bearer') >= 0, panel.preText.slice(0, 120));
  ok('探针 · 面板状态显示已连接客户端', panel.statusText.indexOf('probe-mcp') >= 0, panel.statusText.slice(0, 120));
}

app.whenReady().then(async () => {
  try {
    await run();
  } catch (e) {
    ok('探针异常', false, (e && e.stack) || String(e));
  } finally {
    try { if (sseReq) sseReq.destroy(); } catch (e) { /* ignore */ }
    try { if (mgr) await mgr.dispose(); } catch (e) { /* ignore */ }
    try { if (win && !win.isDestroyed()) win.destroy(); } catch (e) { /* ignore */ }
    try { fs.rmSync(tmpUserData, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    console.log('MCP-PROBE ' + passN + '/' + (passN + failN));
    setTimeout(() => app.exit(failN ? 1 : 0), 200);
  }
});
