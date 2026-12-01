/* 流式 ZIP 写入工具测试（Node，不需要 Electron） */
const fs = require('fs');
const os = require('os');
const path = require('path');
const z = require('../src/zip-util');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('PASS | ' + name + (extra ? ' | ' + extra : '')); }
  else { fail++; console.log('FAIL | ' + name + (extra ? ' | ' + extra : '')); }
}

ok('文件名清理 · 拒绝目录穿越', z.safeZipName('../../evil.png') === '', z.safeZipName('../../evil.png'));
ok('文件名清理 · 拒绝点号路径段', z.safeZipName('a/../b.png') === '');
ok('文件名清理 · 反斜杠归一', z.safeZipName('a\\b\\c.png') === 'a/b/c.png', z.safeZipName('a\\b\\c.png'));
const backupNames = new Set();
ok('备份文件名 · 允许空格并避免大小写重名', z.safeBackupName('我的 项目.dcproj', backupNames) === '我的 项目.dcproj'
  && z.safeBackupName('我的 项目.dcproj', backupNames) === '我的 项目 (2).dcproj');
ok('备份文件名 · 拒绝点号与保留名', z.safeBackupName('..', backupNames) === '项目备份.dcproj'
  && z.safeBackupName('CON.dcproj', new Set()) === '项目备份.dcproj');
ok('备份数据 · 严格校验 Base64', z.validBase64('UEs=') && !z.validBase64('not base64!') && !z.validBase64(''));

const entries = [
  { name: '白模/完整布局.png', data: Buffer.from([137, 80, 78, 71, 1, 2, 3]) },
  { name: 'AI提示词.txt', data: Buffer.from('hello 龙核', 'utf8') }
];
const parts = [];
const central = [];
let offset = 0;
entries.forEach((e) => {
  const nameBuf = Buffer.from(z.safeZipName(e.name), 'utf8');
  const crc = z.crc32(e.data);
  const dt = z.dosTime(new Date(2026, 10, 13, 12, 34, 56));
  parts.push(z.localHeader(nameBuf, crc, e.data.length, dt), nameBuf, e.data);
  central.push({ nameBuf, crc, size: e.data.length, offset, dt });
  offset += 30 + nameBuf.length + e.data.length;
});
const cdStart = offset;
let cdSize = 0;
central.forEach((r) => {
  const b = Buffer.concat([z.centralHeader(r.nameBuf, r.crc, r.size, r.offset, r.dt), r.nameBuf]);
  parts.push(b);
  cdSize += b.length;
});
parts.push(z.eocd(central.length, cdSize, cdStart));
const buf = Buffer.concat(parts);

const tmp = path.join(os.tmpdir(), 'dc-zip-util-test-' + Date.now() + '.zip');
fs.writeFileSync(tmp, buf);
const read = fs.readFileSync(tmp);
fs.unlinkSync(tmp);

ok('ZIP 签名', read.readUInt32LE(0) === 0x04034b50);
const nlen = read.readUInt16LE(26);
const name = read.subarray(30, 30 + nlen).toString('utf8');
ok('首个条目名', name === '白模/完整布局.png', name);
const t = read.readUInt16LE(10), d = read.readUInt16LE(12);
const month = (d >> 5) & 0x0f, day = d & 0x1f;
ok('DOS 日期合法', month >= 1 && month <= 12 && day >= 1 && day <= 31, month + '/' + day);
const dataStart = 30 + nlen;
const firstLen = entries[0].data.length;
ok('条目数据一致', Buffer.compare(read.subarray(dataStart, dataStart + firstLen), entries[0].data) === 0);
const eocdPos = read.length - 22;
ok('EOCD 条目数', read.readUInt32LE(eocdPos) === 0x06054b50 && read.readUInt16LE(eocdPos + 10) === 2);
ok('中央目录偏移', read.readUInt32LE(eocdPos + 16) === cdStart, String(cdStart));

console.log('ZIP-UTIL ' + pass + '/' + (pass + fail));
process.exit(fail ? 1 : 0);
