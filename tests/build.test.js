/* 构建可复现性与 staging 替换测试（Node，不执行完整 pack） */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const makeZipModule = require('../build/make-zip');
const packModule = require('../build/pack');
const makeIconModule = require('../build/make-icon');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-build-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function readCentralDirectory(buf) {
  const eocd = buf.length - 22;
  assert.equal(buf.readUInt32LE(eocd), 0x06054b50);
  const count = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(pos), 0x02014b50);
    const method = buf.readUInt16LE(pos + 10);
    const time = buf.readUInt16LE(pos + 12);
    const date = buf.readUInt16LE(pos + 14);
    const compressed = buf.readUInt32LE(pos + 20);
    const raw = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataOffset = localOffset + 30 + localNameLen + localExtraLen;
    const body = buf.subarray(dataOffset, dataOffset + compressed);
    const data = method === 8 ? zlib.inflateRawSync(body) : Buffer.from(body);
    entries.push({ name, method, time, date, data, raw });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  assert.equal(pos, eocd);
  return entries;
}

test('make-zip 分发清单始终排除 runtime-data，精简版另排除 runtime-pack', () => {
  const entries = [
    { name: 'DragonCore UI Studio.exe' },
    { name: 'runtime-data/registry.json' },
    { name: 'runtime-data/projects/demo/config.json' },
    { name: 'runtime-pack/client.zip' },
    { name: 'resources/app/main.js' }
  ];
  assert.deepEqual(makeZipModule.selectDistributionEntries(entries, false).map((e) => e.name), [
    'DragonCore UI Studio.exe', 'runtime-pack/client.zip', 'resources/app/main.js'
  ]);
  assert.deepEqual(makeZipModule.selectDistributionEntries(entries, true).map((e) => e.name), [
    'DragonCore UI Studio.exe', 'resources/app/main.js'
  ]);
});

test('make-zip 固定排序、固定时间戳，输入顺序和 mtime 不影响产物', (t) => {
  const dir = tempDir(t);
  fs.mkdirSync(path.join(dir, 'nested'));
  const a = path.join(dir, 'nested', 'a.txt');
  const b = path.join(dir, 'b.bin');
  fs.writeFileSync(a, 'alpha '.repeat(200));
  fs.writeFileSync(b, Buffer.from([1, 2, 3, 4]));
  const entries = [
    { abs: b, name: 'b.bin' },
    { abs: a, name: 'nested/a.txt' }
  ];
  const first = path.join(dir, 'first.zip');
  const second = path.join(dir, 'second.zip');
  const epoch = 1700000001;
  makeZipModule.makeZip(entries, first, { sourceDateEpoch: epoch });
  fs.utimesSync(a, new Date('2001-01-01T00:00:00Z'), new Date('2001-01-01T00:00:00Z'));
  fs.utimesSync(b, new Date('2030-01-01T00:00:00Z'), new Date('2030-01-01T00:00:00Z'));
  makeZipModule.makeZip(entries.slice().reverse(), second, { sourceDateEpoch: epoch });
  const one = fs.readFileSync(first);
  const two = fs.readFileSync(second);
  assert.deepEqual(one, two, '相同内容与 SOURCE_DATE_EPOCH 应得到逐字节相同 ZIP');
  const list = readCentralDirectory(one);
  assert.deepEqual(list.map((e) => e.name), ['b.bin', 'nested/a.txt']);
  assert.ok(list.every((e) => e.time === makeZipModule.dosTime(epoch).time));
  assert.ok(list.every((e) => e.date === makeZipModule.dosTime(epoch).date));
  assert.deepEqual(list[0].data, Buffer.from([1, 2, 3, 4]));
  assert.equal(list[1].data.toString(), 'alpha '.repeat(200));
});

test('make-zip 默认时间固定为 1980，SOURCE_DATE_EPOCH 使用 UTC 并校验', () => {
  assert.equal(makeZipModule.DEFAULT_SOURCE_DATE_EPOCH, 315532800);
  assert.deepEqual(makeZipModule.dosTime(makeZipModule.parseSourceDateEpoch(undefined)), { time: 0, date: 33 });
  assert.equal(makeZipModule.parseSourceDateEpoch('0'), 0);
  assert.equal(makeZipModule.parseSourceDateEpoch('1700000001'), 1700000001);
  assert.throws(() => makeZipModule.parseSourceDateEpoch('-1'), /非负整数/);
  assert.throws(() => makeZipModule.parseSourceDateEpoch('1.5'), /非负整数/);
  assert.throws(() => makeZipModule.parseSourceDateEpoch('abc'), /非负整数/);
  const utc = new Date(Date.UTC(2024, 0, 2, 3, 4, 6));
  const dt = makeZipModule.dosTime(Math.floor(utc.getTime() / 1000));
  assert.equal((dt.date >> 9) + 1980, 2024);
  assert.equal((dt.date >> 5) & 15, 1);
  assert.equal(dt.date & 31, 2);
  assert.equal(dt.time >> 11, 3);
  assert.equal((dt.time >> 5) & 63, 4);
  assert.equal((dt.time & 31) * 2, 6);
  assert.deepEqual(makeZipModule.dosTime(0), { time: 0, date: 33 });
  assert.equal((makeZipModule.dosTime(makeZipModule.MAX_SOURCE_DATE_EPOCH + 1).date >> 9) + 1980, 2107);
});

test('make-zip 短写完整落盘，rename 失败保留旧包并删除 part', (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, 'input.txt');
  fs.writeFileSync(input, 'complete-write '.repeat(100));
  const target = path.join(dir, 'output.zip');
  const shortFs = Object.assign({}, fs, {
    writeSync(fd, buf, offset, length) {
      return fs.writeSync(fd, buf, offset, Math.min(5, length));
    }
  });
  makeZipModule.makeZip([{ abs: input, name: 'input.txt' }], target, {
    sourceDateEpoch: 0, fs: shortFs
  });
  assert.equal(readCentralDirectory(fs.readFileSync(target))[0].data.toString(), 'complete-write '.repeat(100));

  fs.writeFileSync(target, 'old-package');
  const failingFs = Object.assign({}, fs, {
    renameSync() { throw new Error('模拟原子替换失败'); }
  });
  assert.throws(() => makeZipModule.makeZip([{ abs: input, name: 'input.txt' }], target, {
    sourceDateEpoch: 0, fs: failingFs
  }), /模拟原子替换失败/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'old-package');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['input.txt', 'output.zip']);
});

function fakeCopySpawn(failRuntime) {
  return (command, args) => {
    if (command !== 'cp') return { status: 0 };
    const src = args[1].replace(/[\\/]\.$/, '');
    if (failRuntime && /runtime-pack[\\/]?$/i.test(src)) {
      return { status: 1 };
    }
    const dst = args[2];
    fs.readdirSync(src, { withFileTypes: true }).forEach((entry) => {
      fs.cpSync(path.join(src, entry.name), path.join(dst, entry.name), { recursive: true });
    });
    return { status: 0 };
  };
}

function packFixture(t) {
  const project = tempDir(t);
  const electronDist = path.join(project, 'node_modules', 'electron', 'dist');
  fs.mkdirSync(path.join(electronDist, 'locales'), { recursive: true });
  fs.mkdirSync(path.join(electronDist, 'resources'), { recursive: true });
  fs.writeFileSync(path.join(electronDist, 'electron.exe'), 'fake-electron');
  fs.writeFileSync(path.join(electronDist, 'locales', 'zh-CN.pak'), 'zh');
  fs.writeFileSync(path.join(electronDist, 'locales', 'fr-FR.pak'), 'fr');
  fs.writeFileSync(path.join(electronDist, 'resources', 'default_app.asar'), 'old-app');
  fs.mkdirSync(path.join(project, 'src'));
  fs.mkdirSync(path.join(project, 'lib'));
  fs.mkdirSync(path.join(project, 'build'));
  fs.mkdirSync(path.join(project, 'runtime-pack'));
  fs.writeFileSync(path.join(project, 'index.html'), '<html></html>');
  fs.writeFileSync(path.join(project, 'main.js'), '// main');
  fs.writeFileSync(path.join(project, 'preload.js'), '// preload');
  fs.writeFileSync(path.join(project, 'README.md'), '# readme');
  fs.writeFileSync(path.join(project, 'src', 'app.js'), '// app');
  fs.writeFileSync(path.join(project, 'lib', 'zipJob.js'), '// zip');
  fs.writeFileSync(path.join(project, 'build', 'icon.png'), 'png');
  fs.writeFileSync(path.join(project, 'build', 'icon.ico'), 'ico');
  fs.writeFileSync(path.join(project, 'runtime-pack', 'server.zip'), 'server');
  fs.writeFileSync(path.join(project, 'runtime-pack', 'server.zip.original'), 'backup');
  fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({
    name: 'fixture', version: '1.2.3', scripts: { start: 'x' }, devDependencies: { electron: 'x' }
  }));
  return project;
}

const quietLog = { log() {}, warn() {} };

test('pack 在 staging 成功后替换旧产物并清理临时目录', (t) => {
  const project = packFixture(t);
  const outRoot = path.join(project, 'dist');
  const outDir = path.join(outRoot, 'DragonCore UI Studio');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'old.txt'), 'old');
  const result = packModule.runPack({
    root: project, platform: 'linux', spawn: fakeCopySpawn(false), log: quietLog
  });
  assert.equal(result.outDir, outDir);
  assert.equal(fs.existsSync(path.join(outDir, 'old.txt')), false);
  assert.equal(fs.readFileSync(path.join(outDir, 'DragonCore UI Studio.exe'), 'utf8'), 'fake-electron');
  assert.equal(fs.existsSync(path.join(outDir, 'locales', 'zh-CN.pak')), true);
  assert.equal(fs.existsSync(path.join(outDir, 'locales', 'fr-FR.pak')), false);
  assert.equal(fs.readFileSync(path.join(outDir, 'resources', 'app', 'lib', 'zipJob.js'), 'utf8'), '// zip');
  assert.equal(fs.existsSync(path.join(outDir, 'runtime-pack', 'server.zip')), true);
  assert.equal(fs.existsSync(path.join(outDir, 'runtime-pack', 'server.zip.original')), false);
  const installBat = fs.readFileSync(path.join(outDir, '安装到本机.bat'), 'utf8');
  assert.equal(/rmdir\s+\/s/i.test(installBat), false);
  assert.match(installBat, /\/XD runtime-data/);
  const packedPackage = JSON.parse(fs.readFileSync(path.join(outDir, 'resources', 'app', 'package.json'), 'utf8'));
  assert.equal(packedPackage.scripts, undefined);
  assert.equal(packedPackage.devDependencies, undefined);
  assert.deepEqual(fs.readdirSync(outRoot).sort(), ['DragonCore UI Studio', '使用说明.txt']);
});

test('pack runtime-pack 复制失败必须报错，旧产物与 staging 清理符合预期', (t) => {
  const project = packFixture(t);
  const outRoot = path.join(project, 'dist');
  const outDir = path.join(outRoot, 'DragonCore UI Studio');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'old.txt'), 'old-package');
  const runtimePackSrc = path.join(project, 'runtime-pack');
  const failingFs = Object.assign({}, fs, {
    copyFileSync(src, dst) {
      if (path.resolve(src).startsWith(runtimePackSrc + path.sep)) throw new Error('模拟运行库读取失败');
      fs.copyFileSync(src, dst);
    }
  });
  assert.throws(() => packModule.runPack({
    root: project, fs: failingFs, platform: 'linux', spawn: fakeCopySpawn(false), log: quietLog
  }), /运行库文件复制失败：server\.zip/);
  assert.equal(fs.readFileSync(path.join(outDir, 'old.txt'), 'utf8'), 'old-package');
  assert.deepEqual(fs.readdirSync(outRoot), ['DragonCore UI Studio']);
});

test('staging 切换失败自动回滚旧产物，重试可成功', (t) => {
  const dir = tempDir(t);
  const staging = path.join(dir, 'staging');
  const outDir = path.join(dir, 'app');
  fs.mkdirSync(staging);
  fs.mkdirSync(outDir);
  fs.writeFileSync(path.join(staging, 'new.txt'), 'new');
  fs.writeFileSync(path.join(outDir, 'old.txt'), 'old');
  let failOnce = true;
  const failingFs = Object.assign({}, fs, {
    renameSync(src, dst) {
      if (src === staging && failOnce) {
        failOnce = false;
        throw new Error('模拟切换失败');
      }
      fs.renameSync(src, dst);
    }
  });
  assert.throws(() => packModule.replaceStagedDirectory(staging, outDir, { fs: failingFs }), /模拟切换失败/);
  assert.equal(fs.existsSync(path.join(outDir, 'old.txt')), true);
  assert.equal(fs.existsSync(path.join(staging, 'new.txt')), true);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['app', 'staging']);
  packModule.replaceStagedDirectory(staging, outDir);
  assert.equal(fs.existsSync(path.join(outDir, 'old.txt')), false);
  assert.equal(fs.existsSync(path.join(outDir, 'new.txt')), true);
  assert.deepEqual(fs.readdirSync(dir), ['app']);
});

test('原子写说明文件失败时保留旧文件并清理 part', (t) => {
  const dir = tempDir(t);
  const target = path.join(dir, '说明.txt');
  fs.writeFileSync(target, 'old');
  const failingFs = Object.assign({}, fs, {
    renameSync() { throw new Error('模拟 rename 失败'); }
  });
  assert.throws(() => packModule.writeFileAtomic(target, 'new', { fs: failingFs }), /模拟 rename 失败/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'old');
  assert.deepEqual(fs.readdirSync(dir), ['说明.txt']);
});

test('应用图标倒圆角保留中心并清空四角', () => {
  const size = 32;
  const rgba = Buffer.alloc(size * size * 4, 255);
  const out = makeIconModule.roundCorners(size, rgba, Math.round(size * 0.22));
  const alpha = (x, y) => out[(y * size + x) * 4 + 3];
  assert.equal(alpha(0, 0), 0);
  assert.equal(alpha(size - 1, 0), 0);
  assert.equal(alpha(0, size - 1), 0);
  assert.equal(alpha(size - 1, size - 1), 0);
  assert.equal(alpha(size >> 1, size >> 1), 255);
});

test('重建产物前保留旧 runtime-data', (t) => {
  const dir = tempDir(t);
  const outDir = path.join(dir, 'DragonCore UI Studio');
  const staging = path.join(dir, 'staging');
  fs.mkdirSync(path.join(outDir, 'runtime-data'), { recursive: true });
  fs.mkdirSync(staging, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'runtime-data', 'registry.json'), '{"ok":true}');
  assert.equal(packModule.preserveRuntimeData(outDir, staging), true);
  assert.equal(fs.readFileSync(path.join(staging, 'runtime-data', 'registry.json'), 'utf8'), '{"ok":true}');
});
