/* 主进程共享模块测试：流式 ZIP + 关窗保存状态机（Node，无需 Electron） */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { createZipJobManager, writeAll } = require('../lib/zipJob');
const { createCloseFlow } = require('../lib/closeFlow');
const { normalizeOfficialUrl, openOfficialExternal } = require('../lib/officialLinks');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-main-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fakeTimers() {
  let seq = 0;
  const tasks = new Map();
  return {
    setTimeout(fn, delay) {
      const id = ++seq;
      tasks.set(id, { fn, delay });
      return id;
    },
    clearTimeout(id) { tasks.delete(id); },
    run(delay) {
      const hit = Array.from(tasks.entries()).find(([, task]) => task.delay === delay);
      assert.ok(hit, '没有找到 ' + delay + 'ms 的定时器');
      tasks.delete(hit[0]);
      hit[1].fn();
    },
    size() { return tasks.size; }
  };
}

function readZip(buf) {
  const eocd = buf.length - 22;
  assert.equal(buf.readUInt32LE(eocd), 0x06054b50);
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  assert.equal(cdOffset + cdSize, eocd);
  const entries = [];
  let pos = cdOffset;
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(pos), 0x02014b50);
    const method = buf.readUInt16LE(pos + 10);
    const packedSize = buf.readUInt32LE(pos + 20);
    const rawSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    assert.equal(buf.readUInt32LE(localOffset), 0x04034b50);
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    assert.equal(buf.subarray(localOffset + 30, localOffset + 30 + localNameLen).toString('utf8'), name);
    const dataOffset = localOffset + 30 + localNameLen + localExtraLen;
    const body = buf.subarray(dataOffset, dataOffset + packedSize);
    entries.push({ name, data: method === 8 ? zlib.inflateRawSync(body) : Buffer.from(body), rawSize });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  assert.equal(pos, eocd);
  return entries;
}

test('ZIP 短写：所有 local/central/EOCD 写入都完整', (t) => {
  const dir = tempDir(t);
  const timers = fakeTimers();
  let writes = 0;
  const shortFs = Object.assign({}, fs, {
    writeSync(fd, buf, offset, length) {
      writes++;
      return fs.writeSync(fd, buf, offset, Math.min(3, length));
    }
  });
  const manager = createZipJobManager({
    fs: shortFs, platform: 'linux', pid: 1, now: () => 1,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout
  });
  t.after(() => manager.cleanup());
  const target = path.join(dir, 'short.zip');
  const begun = manager.begin(target);
  assert.equal(begun.ok, true);
  const typed = new Uint8Array([9, 8, 7, 6]);
  assert.equal(manager.add(begun.token, { name: 'a.bin', data: typed.subarray(1, 3) }).ok, true);
  assert.equal(manager.add(begun.token, { name: '文本.txt', data: '短写完整' }).ok, true);
  assert.equal(manager.add(begun.token, { name: '空.txt', data: Buffer.alloc(0) }).ok, true);
  assert.deepEqual(manager.end(begun.token), { ok: true, path: target });
  const entries = readZip(fs.readFileSync(target));
  assert.deepEqual(entries.map((e) => e.name), ['a.bin', '文本.txt', '空.txt']);
  assert.deepEqual(entries.map((e) => e.data), [Buffer.from([8, 7]), Buffer.from('短写完整'), Buffer.alloc(0)]);
  assert.ok(writes > 20, '测试必须实际触发多次短写');
  assert.equal(timers.size(), 0);
});

test('ZIP 同目标并发被拒绝，结束后释放目标锁', (t) => {
  const dir = tempDir(t);
  const timers = fakeTimers();
  const manager = createZipJobManager({
    platform: 'win32', pid: 2, now: () => 2,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout
  });
  t.after(() => manager.cleanup());
  const target = path.join(dir, 'export.zip');
  const first = manager.begin(target);
  assert.equal(first.ok, true);
  const same = manager.begin(target);
  assert.equal(same.ok, false);
  assert.match(same.error, /正在导出/);
  const differentCase = manager.begin(path.join(dir, 'EXPORT.ZIP'));
  assert.equal(differentCase.ok, false, 'Windows 目标键应忽略大小写');
  assert.equal(manager.end(first.token).ok, true);
  const next = manager.begin(target);
  assert.equal(next.ok, true, '成功后同目标可再次导出');
  manager.abort(next.token);
  assert.equal(fs.existsSync(target), true);
  assert.deepEqual(fs.readdirSync(dir), ['export.zip']);
});

test('ZIP 大小写不敏感重名会终止任务并清理临时文件', (t) => {
  const dir = tempDir(t);
  const timers = fakeTimers();
  const manager = createZipJobManager({
    platform: 'linux', pid: 3, now: () => 3,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout
  });
  t.after(() => manager.cleanup());
  const target = path.join(dir, 'duplicate.zip');
  const begun = manager.begin(target);
  assert.equal(manager.add(begun.token, { name: 'Dir/File.txt', data: 'one' }).ok, true);
  const duplicate = manager.add(begun.token, { name: 'dir/file.TXT', data: 'two' });
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.error, /重名/);
  assert.equal(manager.end(begun.token).ok, false);
  assert.equal(fs.existsSync(target), false);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(manager.begin(target).ok, true, '失败后目标锁也必须释放');
  manager.cleanup();
});

test('ZIP rename 失败保留旧包，清理 part 并释放目标锁', (t) => {
  const dir = tempDir(t);
  const timers = fakeTimers();
  const failingFs = Object.assign({}, fs, {
    renameSync() { throw new Error('模拟 rename 失败'); }
  });
  const manager = createZipJobManager({
    fs: failingFs, platform: 'linux', pid: 4, now: () => 4,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout
  });
  t.after(() => manager.cleanup());
  const target = path.join(dir, 'existing.zip');
  fs.writeFileSync(target, 'old-package');
  const begun = manager.begin(target);
  assert.equal(manager.add(begun.token, { name: 'new.txt', data: 'new' }).ok, true);
  const ended = manager.end(begun.token);
  assert.equal(ended.ok, false);
  assert.match(ended.error, /rename 失败/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'old-package');
  assert.deepEqual(fs.readdirSync(dir), ['existing.zip']);
  assert.equal(manager.begin(target).ok, true);
  manager.cleanup();
});

test('ZIP 写入返回 0 时失败清理，旧包不变', (t) => {
  const dir = tempDir(t);
  const timers = fakeTimers();
  const failingFs = Object.assign({}, fs, { writeSync() { return 0; } });
  const manager = createZipJobManager({
    fs: failingFs, platform: 'linux', pid: 5, now: () => 5,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout
  });
  t.after(() => manager.cleanup());
  const target = path.join(dir, 'existing.zip');
  fs.writeFileSync(target, 'old-package');
  const begun = manager.begin(target);
  const added = manager.add(begun.token, { name: 'new.txt', data: 'new' });
  assert.equal(added.ok, false);
  assert.match(added.error, /写入未完成/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'old-package');
  assert.deepEqual(fs.readdirSync(dir), ['existing.zip']);
  assert.equal(manager.begin(target).ok, true);
  manager.cleanup();
});

test('ZIP 关闭临时文件失败时不得替换旧包', (t) => {
  const dir = tempDir(t);
  const timers = fakeTimers();
  let renames = 0;
  let closes = 0;
  const failingFs = Object.assign({}, fs, {
    closeSync(fd) {
      if (closes++ === 0) throw new Error('模拟 close 失败');
      fs.closeSync(fd);
    },
    renameSync() { renames++; }
  });
  const manager = createZipJobManager({
    fs: failingFs, platform: 'linux', pid: 7, now: () => 7,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout
  });
  t.after(() => manager.cleanup());
  const target = path.join(dir, 'existing.zip');
  fs.writeFileSync(target, 'old-package');
  const begun = manager.begin(target);
  assert.equal(manager.add(begun.token, { name: 'new.txt', data: 'new' }).ok, true);
  const ended = manager.end(begun.token);
  assert.equal(ended.ok, false);
  assert.match(ended.error, /close 失败/);
  assert.equal(renames, 0);
  assert.equal(fs.readFileSync(target, 'utf8'), 'old-package');
  assert.deepEqual(fs.readdirSync(dir), ['existing.zip']);
  assert.equal(manager.begin(target).ok, true);
  manager.cleanup();
});

test('ZIP 超时自动中断并清理任务', (t) => {
  const dir = tempDir(t);
  const timers = fakeTimers();
  const manager = createZipJobManager({
    platform: 'linux', pid: 6, now: () => 6, timeoutMs: 1234,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout
  });
  t.after(() => manager.cleanup());
  const begun = manager.begin(path.join(dir, 'timeout.zip'));
  assert.equal(manager.add(begun.token, { name: 'a.txt', data: 'a' }).ok, true);
  timers.run(1234);
  assert.equal(manager.end(begun.token).ok, false);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('writeAll 拒绝零写和非法写入长度', () => {
  assert.throws(() => writeAll({ writeSync: () => 0 }, 1, Buffer.from('x')), /写入未完成/);
  assert.throws(() => writeAll({ writeSync: () => 2 }, 1, Buffer.from('x')), /写入未完成/);
});

function closeHarness(choice) {
  const timers = fakeTimers();
  let closes = 0;
  let prevents = 0;
  let flushes = 0;
  let prompts = 0;
  let destroyed = false;
  const state = createCloseFlow({
    getWindow: () => window,
    sendFlushSave: () => { flushes++; },
    showSaveTimeout: () => { prompts++; return choice; },
    timeoutMs: 15000,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  });
  const window = {
    isDestroyed: () => destroyed,
    close() {
      closes++;
      state.handleClose({ preventDefault: () => { prevents++; } });
    }
  };
  return {
    state, window, timers,
    close: () => window.close(),
    counts: () => ({ closes, prevents, flushes, prompts }),
    destroy: () => { destroyed = true; }
  };
}

test('关窗超时选择重试：重新握手，收到回执后延迟关闭', () => {
  const h = closeHarness(0);
  h.close();
  assert.deepEqual(h.counts(), { closes: 1, prevents: 1, flushes: 1, prompts: 0 });
  assert.equal(h.state.isCloseRequested(), true);
  h.timers.run(15000);
  assert.deepEqual(h.counts(), { closes: 2, prevents: 2, flushes: 2, prompts: 1 });
  assert.equal(h.state.isCloseRequested(), true);
  assert.equal(h.state.handleFlushDone(), true);
  assert.equal(h.counts().closes, 2, '回执后仍按原行为延后到下一个 tick');
  h.timers.run(0);
  assert.deepEqual(h.counts(), { closes: 3, prevents: 2, flushes: 2, prompts: 1 });
  assert.equal(h.state.isCloseAllowed(), true);
  assert.equal(h.state.isCloseRequested(), false);
  assert.equal(h.state.handleFlushDone(), false);
  assert.equal(h.timers.size(), 0);
});

test('关窗超时选择取消：停止计时且允许用户稍后重新关窗', () => {
  const h = closeHarness(1);
  h.close();
  h.timers.run(15000);
  assert.deepEqual(h.counts(), { closes: 1, prevents: 1, flushes: 1, prompts: 1 });
  assert.equal(h.state.isCloseRequested(), false);
  assert.equal(h.state.isCloseAllowed(), false);
  assert.equal(h.timers.size(), 0);
  h.close();
  assert.equal(h.counts().flushes, 2);
  assert.equal(h.state.isCloseRequested(), true);
  h.state.cleanup();
});

test('关窗超时选择仍然关闭：明确放行且不再发送保存请求', () => {
  const h = closeHarness(2);
  h.close();
  h.timers.run(15000);
  assert.deepEqual(h.counts(), { closes: 2, prevents: 1, flushes: 1, prompts: 1 });
  assert.equal(h.state.isCloseAllowed(), true);
  assert.equal(h.state.isCloseRequested(), false);
  assert.equal(h.timers.size(), 0);
});

test('关窗保存回执：仅处理进行中的请求且幂等', () => {
  const h = closeHarness(1);
  assert.equal(h.state.handleFlushDone(), false);
  h.close();
  h.close();
  assert.deepEqual(h.counts(), { closes: 2, prevents: 2, flushes: 1, prompts: 0 });
  assert.equal(h.timers.size(), 1, '重复 close 不能重复启动超时');
  assert.equal(h.state.handleFlushDone(), true);
  assert.equal(h.state.handleFlushDone(), false);
  h.timers.run(0);
  assert.equal(h.counts().closes, 3);
  assert.equal(h.counts().prevents, 2);
});

test('关窗 smoke/reset 直接放行；窗口销毁后不弹超时框', () => {
  const h = closeHarness(0);
  h.state.reset(true);
  h.close();
  assert.deepEqual(h.counts(), { closes: 1, prevents: 0, flushes: 0, prompts: 0 });
  h.state.reset(false);
  h.close();
  h.destroy();
  h.timers.run(15000);
  assert.equal(h.counts().prompts, 0);
  assert.equal(h.state.isCloseRequested(), true);
  h.state.cleanup();
});

test('官方链接白名单：仅接受 HTTPS 的精确官方主机', () => {
  assert.equal(normalizeOfficialUrl('https://core.anxidc.com/'), 'https://core.anxidc.com/');
  assert.equal(normalizeOfficialUrl('https://core.anxidc.com/路径?q=1#片段'),
    'https://core.anxidc.com/%E8%B7%AF%E5%BE%84?q=1#%E7%89%87%E6%AE%B5');
  assert.equal(normalizeOfficialUrl('https://q1c.gitbook.io/dragoncore-course'),
    'https://q1c.gitbook.io/dragoncore-course');
  assert.equal(normalizeOfficialUrl('https://core.anxidc.com:443/'),
    'https://core.anxidc.com/');
});

test('官方链接白名单：拒绝伪装主机、凭据、HTTP 与其他协议', () => {
  const rejected = [
    'http://core.anxidc.com/',
    'https://core.anxidc.com.evil.example/',
    'https://evil.example/core.anxidc.com',
    'https://core.anxidc.com@evil.example/',
    'https://user:pass@core.anxidc.com/',
    'https://sub.core.anxidc.com/',
    'https://core.anxidc.com:8443/',
    'javascript:alert(1)',
    'file:///C:/Windows/system.ini',
    'not a url'
  ];
  rejected.forEach((url) => assert.equal(normalizeOfficialUrl(url), null, url));
});

test('官方外链只交给系统浏览器打开白名单地址', () => {
  const opened = [];
  const shell = { openExternal: (url) => { opened.push(url); return Promise.resolve(); } };
  assert.equal(openOfficialExternal('https://core.anxidc.com/', shell), true);
  assert.equal(openOfficialExternal('https://evil.example/', shell), false);
  assert.deepEqual(opened, ['https://core.anxidc.com/']);
});
