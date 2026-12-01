/* 把 dist/DragonCore UI Studio 打成一个可分发的 ZIP
   只用 Node 内置模块，不依赖任何压缩库 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = path.join(__dirname, '..');
const DEFAULT_SOURCE_DATE_EPOCH = 315532800; // 1980-01-01T00:00:00Z，DOS ZIP 可表示的最早时间
const MAX_SOURCE_DATE_EPOCH = 4354819198;    // 2107-12-31T23:59:58Z

/* ---------------- CRC32 ---------------- */
let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      crcTable[n] = c;
    }
  }
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = (c >>> 8) ^ crcTable[(c ^ buf[i]) & 0xFF];
  return (c ^ -1) >>> 0;
}

/* 已经压过的格式不再压，省时间也省不了多少体积 */
const NO_COMPRESS = /\.(png|jpe?g|gif|webp|ico|zip|7z|gz|pak|woff2?)$/i;

function walk(dir, base, out) {
  fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    .forEach((d) => {
      const fp = path.join(dir, d.name);
      if (d.isDirectory()) walk(fp, base, out);
      else out.push({ abs: fp, name: path.relative(base, fp).split(path.sep).join('/') });
    });
  out.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

function parseSourceDateEpoch(value) {
  if (value == null || value === '') return DEFAULT_SOURCE_DATE_EPOCH;
  if (!/^\d+$/.test(String(value))) throw new Error('SOURCE_DATE_EPOCH 必须是非负整数秒');
  const seconds = Number(value);
  if (!Number.isSafeInteger(seconds)) throw new Error('SOURCE_DATE_EPOCH 超出安全整数范围');
  return seconds;
}

/* 固定使用 UTC，避免构建机器时区影响 ZIP 头；超出 DOS 范围时夹到边界 */
function dosTime(epochSeconds) {
  let ms = epochSeconds * 1000;
  ms = Math.max(DEFAULT_SOURCE_DATE_EPOCH * 1000, Math.min(MAX_SOURCE_DATE_EPOCH * 1000, ms));
  const d = new Date(ms);
  const time = ((d.getUTCHours() & 0x1f) << 11) | ((d.getUTCMinutes() & 0x3f) << 5) | ((d.getUTCSeconds() / 2) & 0x1f);
  const date = (((d.getUTCFullYear() - 1980) & 0x7f) << 9) | (((d.getUTCMonth() + 1) & 0x0f) << 5) | (d.getUTCDate() & 0x1f);
  return { time, date };
}

/* writeSync 可能短写；循环写满后才允许进入原子替换阶段 */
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

function makeZip(entries, target, options) {
  const opt = options || {};
  const io = opt.fs || fs;
  const sourceDateEpoch = opt.sourceDateEpoch == null
    ? parseSourceDateEpoch(process.env.SOURCE_DATE_EPOCH)
    : parseSourceDateEpoch(opt.sourceDateEpoch);
  const dt = dosTime(sourceDateEpoch);
  const sorted = entries.slice().sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const parts = [];
  const central = [];
  let offset = 0;
  let raw = 0;
  let packed = 0;

  sorted.forEach((e, i) => {
    const data = io.readFileSync(e.abs);
    const crc = crc32(data);
    const useDeflate = data.length > 512 && !NO_COMPRESS.test(e.name);
    const body = useDeflate ? zlib.deflateRawSync(data, { level: 6 }) : data;
    const method = useDeflate ? 8 : 0;

    if (useDeflate && body.length >= data.length) {
      // 压不动就用原样
      parts.push({ method: 0, body: data, crc, raw: data.length });
    } else {
      parts.push({ method, body, crc, raw: data.length });
    }

    const p = parts[parts.length - 1];
    const nameBuf = Buffer.from(e.name, 'utf8');
    const { time, date } = dt;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);          // UTF-8 文件名
    lh.writeUInt16LE(p.method, 8);
    lh.writeUInt16LE(time, 10);
    lh.writeUInt16LE(date, 12);
    lh.writeUInt32LE(p.crc, 14);
    lh.writeUInt32LE(p.body.length, 18);
    lh.writeUInt32LE(p.raw, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);

    const record = { nameBuf, p, offset, time, date };
    central.push(record);

    // 顺序写入（用数组暂存，最后一次性 concat，避免大内存碎片）
    parts[parts.length - 1] = {
      header: Buffer.concat([lh, nameBuf]),
      body: p.body
    };
    offset += 30 + nameBuf.length + p.body.length;
    raw += p.raw;
    packed += p.body.length;

    if ((i + 1) % 20 === 0 || i === sorted.length - 1) {
      process.stdout.write('\r  打包中 ' + (i + 1) + '/' + sorted.length + '  ');
    }
  });
  process.stdout.write('\n');

  const cdParts = [];
  let cdSize = 0;
  central.forEach((r) => {
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(r.p.method, 10);
    ch.writeUInt16LE(r.time, 12);
    ch.writeUInt16LE(r.date, 14);
    ch.writeUInt32LE(r.p.crc, 16);
    ch.writeUInt32LE(r.p.body.length, 20);
    ch.writeUInt32LE(r.p.raw, 24);
    ch.writeUInt16LE(r.nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(r.offset, 42);
    const buf = Buffer.concat([ch, r.nameBuf]);
    cdParts.push(buf);
    cdSize += buf.length;
  });

  // ZIP32 上限：条目数 65535 / 偏移与目录 4GB；超了直接报清楚，而不是写坏包
  if (central.length > 0xFFFF || cdSize > 0xFFFFFFFF || offset > 0xFFFFFFFF) {
    throw new Error('文件数或体积超过 ZIP32 上限（65535 个文件 / 4GB），需要 ZIP64 支持');
  }
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(central.length, 8);
  eocd.writeUInt16LE(central.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  // 临时文件必须与目标同目录，rename 才能原子替换；失败时旧包不受影响
  const tmpPath = target + '.' + process.pid + '.' + process.hrtime.bigint() + '.part';
  let fd = null;
  try {
    fd = io.openSync(tmpPath, 'wx');
    parts.forEach((p) => { writeAll(io, fd, p.header); writeAll(io, fd, p.body); });
    cdParts.forEach((b) => writeAll(io, fd, b));
    writeAll(io, fd, eocd);
    io.closeSync(fd);
    fd = null;
    io.renameSync(tmpPath, target);
  } catch (err) {
    if (fd != null) { try { io.closeSync(fd); } catch (closeErr) { /* ignore */ } }
    try { io.unlinkSync(tmpPath); } catch (unlinkErr) { /* ignore */ }
    throw err;
  }

  return { raw, packed: packed + cdSize };
}

function selectDistributionEntries(entries, slim) {
  return entries.filter((e) => !/^runtime-data(?:\/|$)/i.test(e.name)
    && (!slim || !/^runtime-pack\//i.test(e.name)));
}

/* ---------------- 入口 ---------------- */
function main() {
  const srcDir = path.join(root, 'dist', 'DragonCore UI Studio');
  const outDir = path.join(root, 'dist');
  const args = process.argv.slice(2);
  const slim = args.includes('--slim');
  const wantFull = args.includes('--full');
  const runtimePackDir = path.join(srcDir, 'runtime-pack');
  let runtimeZips = [];
  try {
    runtimeZips = fs.existsSync(runtimePackDir)
      ? fs.readdirSync(runtimePackDir).filter((f) => /\.zip$/i.test(f) && !/\.original/i.test(f))
      : [];
  } catch (e) { runtimeZips = []; }
  const hasRuntime = runtimeZips.length > 0;
  if (wantFull && !hasRuntime) {
    console.log('没有有效的 runtime-pack/*.zip（已排除 .original 备份），跳过完整版打包。');
    return;
  }
  const version = require(path.join(root, 'package.json')).version;
  const outName = slim
    ? 'DragonCoreUIStudio-' + version + '-slim-win64.zip'
    : (hasRuntime ? 'DragonCoreUIStudio-' + version + '-full-win64.zip' : 'DragonCoreUIStudio-' + version + '-win64.zip');
  const outPath = path.join(outDir, outName);

  if (!fs.existsSync(srcDir)) {
    throw new Error('找不到 dist/DragonCore UI Studio，先运行 node build/pack.js');
  }

// 每次构建都重写"先看我.txt"，避免沿用旧版本的说明
const readme = path.join(srcDir, '先看我.txt');
fs.writeFileSync(readme, [
  'DragonCore UI Studio ' + require(path.join(root, 'package.json')).version + ' — 龙核UI编辑器',
  '',
  '【怎么启动】',
  '双击 DragonCore UI Studio.exe 即可，不用安装。',
  '如果 Windows 提示"已保护你的电脑"，点「更多信息」→「仍要运行」。',
  '',
  '【第一次用】',
  '启动后是项目中心：先「新建项目」，再在项目工作区里「新建配置文件」。',
  '一个配置文件对应一个 Gui/*.yml；常量、素材、共享槽位都归属项目。',
  '想先看成品：项目中心 →「载入示例项目」。',
  '',
  '【按 F1 有完整帮助】',
  '组件说明、动作触发器、常用方法、排错、快捷键都能查。',
  '',
  '【遇到问题怎么反馈】',
  '按 F1 → 诊断 → 「复制诊断信息」，把复制到的文字发给开发者。',
  '里面有版本、系统环境、以及最近的报错，能省很多来回。',
  '',
  '【导出后放哪】',
  '   导出的 .yml        → 服务端 plugins/DragonCore/Gui/',
  '   SlotConfig.yml     → 服务端 plugins/DragonCore/（合并，别直接覆盖）',
  '   材质/*             → 客户端材质包 DragonCore/ 下，保持相对路径',
  '',
  '【测试运行（F5）】',
  '完整版已内置服务端/客户端，F5 →「一键导入内置运行库」即可；',
  '精简版需要自己导入服务端/客户端 ZIP。',
  '服务端和客户端只保留一份，放在程序目录 runtime-data/ 下；',
  '每个项目的 Gui、SlotConfig、材质和设置存在 runtime-data/projects/<项目>/，',
  '部署/启动时会复制进共享服务端。',
  '客户端也可以不装 PCL：填玩家名，点「直接启动客户端」即可离线启动，',
  '语言会自动设为中文；服务端已启动时会自动进服，',
  '',
  '【数据存在哪】',
  '工程自动保存在本机（按 F1 → 诊断 能看到路径）。',
  '重要工程请用 Ctrl+Shift+S 存成 .dcproj 文件，换机器也能带走。'
].join('\r\n'), 'utf8');

console.log('收集文件…');
const entries = [];
walk(srcDir, srcDir, entries);
const list = selectDistributionEntries(entries, slim);

console.log('共 ' + list.length + ' 个文件，开始压缩（大约 1-3 分钟）…');
const t0 = Date.now();
const r = makeZip(list, outPath);
const size = fs.statSync(outPath).size;

console.log('');
console.log('原始大小 ' + (r.raw / 1048576).toFixed(1) + ' MB');
console.log('压缩后   ' + (size / 1048576).toFixed(1) + ' MB（压缩率 '
  + Math.round((1 - size / r.raw) * 100) + '%）');
console.log('耗时     ' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒');
console.log('产物     ' + outPath);
}

module.exports = {
  DEFAULT_SOURCE_DATE_EPOCH, MAX_SOURCE_DATE_EPOCH,
  parseSourceDateEpoch, dosTime, writeAll, walk, makeZip, selectDistributionEntries, main
};

if (require.main === module) {
  try { main(); } catch (err) {
    console.error('打包失败：' + err.message);
    process.exitCode = 1;
  }
}
