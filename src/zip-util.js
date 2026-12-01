/* 流式 ZIP 写入工具：主进程和 Node 测试共用，不依赖 Electron */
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

function dosTime(date) {
  const d = date || new Date();
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() / 2) & 0x1f);
  const day = (((d.getFullYear() - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
  return { time, date: day };
}

function safeZipName(name) {
  const raw = String(name || '').replace(/\\/g, '/');
  if (!raw || raw.startsWith('/') || /[\u0000-\u001f]/.test(raw)) return '';
  const parts = raw.split('/');
  if (parts.some((seg) => !seg || seg === '.' || seg === '..')) return '';
  return parts.join('/');
}

function safeBackupName(name, used) {
  let base = String(name || '').replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').trim().replace(/[. ]+$/, '');
  if (!base || base === '.' || base === '..' || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base)) base = '项目备份.dcproj';
  const ext = pathExt(base);
  const stem = ext ? base.slice(0, -ext.length) : base;
  let out = base;
  let i = 2;
  while (used && used.has(out.toLowerCase())) out = stem + ' (' + (i++) + ')' + ext;
  if (used) used.add(out.toLowerCase());
  return out;
}

function pathExt(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i) : '';
}

function validBase64(value) {
  const s = String(value || '');
  return s.length > 0 && s.length % 4 === 0 && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(s);
}

function localHeader(nameBuf, crc, size, dt) {
  const b = Buffer.alloc(30);
  b.writeUInt32LE(0x04034b50, 0);
  b.writeUInt16LE(20, 4);
  b.writeUInt16LE(0x0800, 6);          // UTF-8 文件名
  b.writeUInt16LE(0, 8);               // stored
  b.writeUInt16LE(dt.time, 10);
  b.writeUInt16LE(dt.date, 12);
  b.writeUInt32LE(crc, 14);
  b.writeUInt32LE(size, 18);
  b.writeUInt32LE(size, 22);
  b.writeUInt16LE(nameBuf.length, 26);
  return b;
}

function centralHeader(nameBuf, crc, size, offset, dt) {
  const b = Buffer.alloc(46);
  b.writeUInt32LE(0x02014b50, 0);
  b.writeUInt16LE(20, 4);
  b.writeUInt16LE(20, 6);
  b.writeUInt16LE(0x0800, 8);          // UTF-8 文件名
  b.writeUInt16LE(0, 10);              // stored
  b.writeUInt16LE(dt.time, 12);
  b.writeUInt16LE(dt.date, 14);
  b.writeUInt32LE(crc, 16);
  b.writeUInt32LE(size, 20);
  b.writeUInt32LE(size, 24);
  b.writeUInt16LE(nameBuf.length, 28);
  b.writeUInt32LE(offset, 42);
  return b;
}

function eocd(count, cdSize, cdOffset) {
  const b = Buffer.alloc(22);
  b.writeUInt32LE(0x06054b50, 0);
  b.writeUInt16LE(count, 8);
  b.writeUInt16LE(count, 10);
  b.writeUInt32LE(cdSize, 12);
  b.writeUInt32LE(cdOffset, 16);
  return b;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { crc32, dosTime, safeZipName, safeBackupName, validBase64, localHeader, centralHeader, eocd };
}
