/* 探针 runner：端到端验收——真实贴图的材质包 + 导入 背包2.yml + 补缺 + 画布截图
   生成的 PNG：用纯 Node zlib 手写最小 PNG（纯色块），验证渲染层真的画出了图片 */
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

app.disableHardwareAcceleration();
app.setPath('userData', path.join(os.tmpdir(), 'dc-studio-pack-run'));
/* 探针自身就是主进程：注册和正式版同一份 IPC 逻辑 */
const packAssets = require('../lib/packAssets');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, '..', '.screenshots');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.yml': 'text/yaml; charset=utf-8' };

/* 最小 PNG 编码器：宽高 + RGB 逐行（filter 0） */
function crc32(buf) {
  let c, table = [];
  for (let n = 0; n < 256; n++) {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function makePng(w, h, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8bit RGB
  const row = Buffer.alloc(1 + w * 3);
  for (let x = 0; x < w; x++) { row[1 + x * 3] = rgb[0]; row[2 + x * 3] = rgb[1]; row[3 + x * 3] = rgb[2]; }
  const raw = Buffer.concat(Array(h).fill(row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

app.whenReady().then(async () => {
  /* 建仿真材质包：bag/ 下全部引用贴图（不同颜色块，含 hover 选中图） */
  const pack = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-packfull-'));
  const mk = (rel, rgb) => {
    const fp = path.join(pack, rel);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, makePng(64, 64, rgb));
  };
  mk('bag/背景.png', [30, 58, 138]);
  mk('bag/图层 2.png', [70, 130, 180]);
  mk('bag/图层 3.png', [46, 139, 87]);
  mk('bag/图层 4.png', [205, 92, 92]);
  mk('bag/图层 4(选中).png', [255, 120, 80]);
  mk('bag/图层 5.png', [255, 165, 0]);
  mk('bag/图层 5(选中).png', [255, 200, 100]);
  mk('bag/图层 6.png', [186, 85, 211]);
  mk('bag/图层 6(选中).png', [220, 150, 255]);
  mk('bag/图层 10.png', [60, 179, 113]);
  mk('bag/图层 10(选中).png', [100, 220, 150]);
  mk('bag/图层 11.png', [105, 105, 105]);
  mk('bag/图层 11(选中).png', [150, 150, 150]);
  mk('bag/图层 12.png', [72, 118, 255]);

  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(String(req.url || '/').split('?')[0]);
    if (p === '/') p = '/tests/probe-pack.html';
    const fp = path.join(ROOT, p);
    if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.statusCode = 404; res.end('404'); return; }
    res.setHeader('Content-Type', MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream');
    fs.createReadStream(fp).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  packAssets.register(ipcMain, dialog, fs, () => win);
    const win = new BrowserWindow({ show: true, width: 1280, height: 900, icon: path.join(ROOT, 'build', 'icon.ico'), webPreferences: { preload: path.join(ROOT, 'preload.js'), backgroundThrottling: false } });
  await win.loadURL('http://127.0.0.1:' + port + '/tests/probe-pack.html');
  await win.webContents.executeJavaScript('window.__DCPackDir = ' + JSON.stringify(pack) + '; 1');
  /* 等探针全流程跑完 */
  const deadline = Date.now() + 40000;
  let title = '';
  while (Date.now() < deadline) {
    title = await win.webContents.executeJavaScript('document.title');
    if (/PROBE-DONE|CRASH/.test(title)) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  const text = await win.webContents.executeJavaScript("document.getElementById('RESULT').textContent || ''");
  console.log(text);
  fs.mkdirSync(OUT, { recursive: true });
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, 'pack-full-loop.png'), img.toPNG());
  console.log('PACK FULL LOOP DONE');
  try { fs.rmSync(pack, { recursive: true, force: true }); } catch (e) {}
  try { server.close(); } catch (e) {}
  app.exit(0);
});
