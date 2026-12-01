'use strict';
/* 项目 IndexedDB 原子保存回归测试：不依赖 Electron / 浏览器，故障注入完全确定。 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/projectStore.js'), 'utf8');

class FakeRequest {
  constructor() {
    this.result = undefined;
    this.error = null;
    this.onsuccess = null;
    this.onerror = null;
  }
}

class FakeObjectStore {
  constructor(transaction, name, data, keyPath) {
    this.transaction = transaction;
    this.name = name;
    this.data = data;
    this.keyPath = keyPath;
  }
  put(value) { return this._request('put', value); }
  get(key) { return this._request('get', key); }
  getAll() { return this._request('getAll'); }
  getAllKeys() { return this._request('getAllKeys'); }
  delete(key) { return this._request('delete', key); }
  _request(op, value) {
    const tx = this.transaction;
    const req = new FakeRequest();
    tx.pending++;
    tx.requests++;
    const putNumber = op === 'put' ? ++tx.db.putCount : 0;
    if (op === 'put' && tx.db.throwOnPut === putNumber) {
      throw new Error(this.name + ' put failed #' + putNumber);
    }
    queueMicrotask(() => {
      if (tx.aborted || tx.completed) return;
      if (op === 'put' && (tx.db.failOnPut === putNumber
        || (this.name === 'meta' && tx.db.failNextMetaPut))) {
        if (this.name === 'meta') tx.db.failNextMetaPut = false;
        const error = new Error(this.name + ' put failed #' + putNumber);
        req.error = error;
        tx.error = error;
        if (req.onerror) req.onerror();
        if (tx.onerror) tx.onerror();
        tx.abort();
        return;
      }
      try {
        if (op === 'put') {
          const key = value[this.keyPath];
          tx.staged.set(this.name, new Map(tx.staged.get(this.name)));
          tx.staged.get(this.name).set(key, value);
          req.result = key;
        } else if (op === 'get') {
          req.result = tx.staged.get(this.name).get(value);
        } else if (op === 'getAll') {
          req.result = Array.from(tx.staged.get(this.name).values());
        } else if (op === 'getAllKeys') {
          req.result = Array.from(tx.staged.get(this.name).keys());
        } else if (op === 'delete') {
          tx.staged.set(this.name, new Map(tx.staged.get(this.name)));
          tx.staged.get(this.name).delete(value);
          req.result = undefined;
        }
      } catch (e) {
        req.error = e;
        tx.error = e;
        if (req.onerror) req.onerror();
        if (tx.onerror) tx.onerror();
        tx.abort();
        return;
      }
      if (req.onsuccess) req.onsuccess();
      tx.pending--;
      if (tx.pending === 0) queueMicrotask(() => tx._finish());
    });
    return req;
  }
}

class FakeTransaction {
  constructor(db, names, mode) {
    this.db = db;
    this.names = Array.isArray(names) ? names.slice() : [names];
    this.mode = mode;
    this.staged = new Map();
    this.names.forEach((name) => this.staged.set(name, new Map(db.stores.get(name))));
    this.pending = 0;
    this.requests = 0;
    this.aborted = false;
    this.completed = false;
    this.error = null;
    this.oncomplete = null;
    this.onerror = null;
    this.onabort = null;
    db.transactions.push(this);
  }
  objectStore(name) {
    if (!this.names.includes(name)) throw new Error('Store not in transaction: ' + name);
    return new FakeObjectStore(this, name, this.db.stores.get(name), this.db.keyPaths[name]);
  }
  abort() {
    if (this.aborted || this.completed) return;
    this.aborted = true;
    queueMicrotask(() => { if (this.onabort) this.onabort(); });
  }
  _finish() {
    if (this.aborted || this.completed || this.pending !== 0) return;
    if (this.db.abortAfterRequests) { this.abort(); return; }
    this.completed = true;
    this.names.forEach((name) => this.db.stores.set(name, new Map(this.staged.get(name))));
    if (this.oncomplete) this.oncomplete();
  }
}

class FakeDB {
  constructor() {
    this.stores = new Map([
      ['projects', new Map()], ['meta', new Map()], ['kv', new Map()],
      ['templates', new Map()], ['templateMeta', new Map()]
    ]);
    this.keyPaths = { projects: 'id', meta: 'id', kv: 'k', templates: 'id', templateMeta: 'id' };
    this.transactions = [];
    this.putCount = 0;
    this.failOnPut = 0;
    this.throwOnPut = 0;
    this.failNextMetaPut = false;
    this.abortAfterRequests = false;
  }
  transaction(names, mode) { return new FakeTransaction(this, names, mode); }
}

function loadProjectStore(db) {
  const diagnostics = [];
  const toasts = [];
  const S = {
    projectList: [], activeProject: null, activeProjectId: null, project: null,
    docs: {}, order: [], active: null, sel: [], scroll: {}, dirty: false, savedAt: 0
  };
  let uid = 0;
  const DC = {
    S,
    store: {
      uid: (prefix) => prefix + '_' + (++uid),
      resetHistory() {}, invalidateDocPool() {}
    },
    diag: { push: (type, msg) => diagnostics.push({ type, msg }) },
    toast: (msg, kind) => toasts.push({ msg, kind })
  };
  const localStorage = {
    getItem() { return null; },
    setItem() {},
    removeItem() {}
  };
  const indexedDB = db ? {
    open() {
      const req = new FakeRequest();
      queueMicrotask(() => { req.result = db; if (req.onsuccess) req.onsuccess(); });
      return req;
    }
  } : null;
  const window = {
    DC, indexedDB, localStorage,
    __DC_TEST_FRESH: true,
    __DC_TEST_DB_CLEARED: true
  };
  vm.runInNewContext(source, {
    window, indexedDB, localStorage,
    console, setTimeout, clearTimeout, Date, JSON, Math, TextEncoder
  }, { filename: 'projectStore.js' });
  return { DC, S, diagnostics, toasts };
}

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('PASS | ' + name);
  } catch (e) {
    console.error('FAIL | ' + name);
    console.error(e && e.stack || e);
    process.exitCode = 1;
  }
}

(async () => {
  await test('原子保存 · 两个 store 同一 readwrite 事务，成功后共同提交', async () => {
    const db = new FakeDB();
    const { DC } = loadProjectStore(db);
    await DC.projectPersistence.putProjectRecord(db, 'projects', 'meta',
      { id: 'p1', name: 'new' }, { id: 'p1', name: 'new' });
    assert.equal(db.transactions.length, 1);
    assert.equal(db.transactions[0].mode, 'readwrite');
    assert.deepEqual(Array.from(db.transactions[0].names), ['projects', 'meta']);
    assert.equal(db.transactions[0].completed, true);
    assert.equal(db.stores.get('projects').get('p1').name, 'new');
    assert.equal(db.stores.get('meta').get('p1').name, 'new');
  });

  await test('原子保存 · 第二次 put 失败时拒绝，原始记录保持旧值', async () => {
    const db = new FakeDB();
    db.stores.get('projects').set('p1', { id: 'p1', name: 'old' });
    db.stores.get('meta').set('p1', { id: 'p1', name: 'old' });
    db.failOnPut = 2;
    const { DC } = loadProjectStore(db);
    await assert.rejects(
      DC.projectPersistence.putProjectRecord(db, 'projects', 'meta',
        { id: 'p1', name: 'new' }, { id: 'p1', name: 'new' }),
      /meta put failed #2/
    );
    assert.equal(db.transactions[0].aborted, true);
    assert.equal(db.transactions[0].completed, false);
    assert.equal(db.stores.get('projects').get('p1').name, 'old');
    assert.equal(db.stores.get('meta').get('p1').name, 'old');
  });

  await test('原子保存 · 两个请求成功后 transaction abort 仍拒绝且不提交', async () => {
    const db = new FakeDB();
    db.abortAfterRequests = true;
    const { DC } = loadProjectStore(db);
    await assert.rejects(
      DC.projectPersistence.putProjectRecord(db, 'projects', 'meta',
        { id: 'p1', name: 'new' }, { id: 'p1', name: 'new' }),
      /中止/
    );
    assert.equal(db.stores.get('projects').has('p1'), false);
    assert.equal(db.stores.get('meta').has('p1'), false);
  });

  await test('原子保存 · 第二次 put 同步抛错也会 abort', async () => {
    const db = new FakeDB();
    db.throwOnPut = 2;
    const { DC } = loadProjectStore(db);
    await assert.rejects(
      DC.projectPersistence.putProjectRecord(db, 'projects', 'meta',
        { id: 'p1', name: 'new' }, { id: 'p1', name: 'new' }),
      /meta put failed #2/
    );
    assert.equal(db.transactions[0].aborted, true);
    assert.equal(db.stores.get('projects').has('p1'), false);
  });

  await test('原子保存 · 模板正文与元数据也在同一事务中提交', async () => {
    const db = new FakeDB();
    db.stores.get('templates').set('t1', { id: 't1', name: 'old' });
    db.stores.get('templateMeta').set('t1', { id: 't1', name: 'old' });
    db.failOnPut = 2;
    const { DC } = loadProjectStore(db);
    await assert.rejects(
      DC.projectPersistence.putProjectRecord(db, 'templates', 'templateMeta',
        { id: 't1', name: 'new' }, { id: 't1', name: 'new' }),
      /templateMeta put failed #2/
    );
    assert.equal(db.transactions[0].aborted, true);
    assert.equal(db.stores.get('templates').get('t1').name, 'old');
    assert.equal(db.stores.get('templateMeta').get('t1').name, 'old');
  });

  await test('saveNow · 元数据写入失败后正文不提交、脏状态保留并进入诊断', async () => {
    const db = new FakeDB();
    const { DC, S, diagnostics, toasts } = loadProjectStore(db);
    await DC.projects.init();
    const p = await DC.projects.create({ name: '旧项目名' });
    assert.equal(await DC.projects.open(p.id), true);
    p.name = '新项目名';
    S.dirty = false;
    db.failNextMetaPut = true;
    await assert.rejects(DC.projects.saveNow(), /meta put failed/);
    assert.equal(S.dirty, true);
    assert.equal(db.stores.get('projects').get(p.id).name, '旧项目名');
    assert.equal(db.stores.get('meta').get(p.id).name, '旧项目名');
    assert.ok(diagnostics.some((x) => x.type === 'storage' && /项目保存失败/.test(x.msg)));
    assert.ok(toasts.some((x) => x.kind === 'err' && /项目保存失败/.test(x.msg)));
  });

  console.log('项目原子保存测试：' + passed + ' 通过');
})().catch((e) => {
  console.error(e && e.stack || e);
  process.exitCode = 1;
});
