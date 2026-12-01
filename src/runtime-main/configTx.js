'use strict';
const fs = require('fs');
const path = require('path');

function captureScope(root) {
  const snapshot = { existed: false, files: new Map(), dirs: new Set() };
  let stat;
  try { stat = fs.lstatSync(root); }
  catch (e) { if (e.code === 'ENOENT') return snapshot; throw e; }
  if (stat.isFile()) {
    snapshot.existed = true;
    snapshot.files.set('', fs.readFileSync(root));
    return snapshot;
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('配置事务路径不是普通文件或目录：' + root);
  snapshot.existed = true;

  const walk = (dir, rel) => {
    fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      const childRel = rel ? rel + '/' + entry.name : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        snapshot.dirs.add(childRel);
        walk(full, childRel);
      } else if (entry.isFile()) {
        snapshot.files.set(childRel, fs.readFileSync(full));
      } else {
        throw new Error('配置事务不支持特殊文件：' + full);
      }
    });
  };
  walk(root, '');
  return snapshot;
}

function captureConfig(serverDir) {
  return {
    serverDir,
    scopes: [
      captureScope(path.join(serverDir, 'plugins', 'DragonCore')),
      captureScope(path.join(serverDir, '.dc-defaults')),
      captureScope(path.join(serverDir, 'server.properties'))
    ]
  };
}

function removeNewEntries(root, snapshot) {
  const files = [], dirs = [];
  const walk = (dir, rel) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch (e) { if (e.code === 'ENOENT') return; throw e; }
    entries.forEach((entry) => {
      const childRel = rel ? rel + '/' + entry.name : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        dirs.push(full);
        walk(full, childRel);
      } else if (!snapshot.files.has(childRel)) files.push(full);
    });
  };
  walk(root, '');
  files.forEach((file) => fs.unlinkSync(file));
  dirs.sort((a, b) => b.length - a.length).forEach((dir) => fs.rmdirSync(dir));
}

function restoreScope(root, snapshot) {
  if (!snapshot.existed) {
    fs.rmSync(root, { recursive: true, force: true });
    return;
  }
  if (snapshot.files.has('')) {
    const original = snapshot.files.get('');
    let current = null;
    try {
      if (fs.lstatSync(root).isFile()) current = fs.readFileSync(root);
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (!current || !current.equals(original)) {
      fs.rmSync(root, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(root), { recursive: true });
      fs.writeFileSync(root, original);
    }
    return;
  }

  try {
    if (!fs.lstatSync(root).isDirectory()) fs.unlinkSync(root);
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  fs.mkdirSync(root, { recursive: true });
  removeNewEntries(root, snapshot);
  Array.from(snapshot.dirs).sort((a, b) => a.length - b.length).forEach((rel) => {
    fs.mkdirSync(path.join(root, ...rel.split('/')), { recursive: true });
  });
  snapshot.files.forEach((data, rel) => {
    const target = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    let current = null;
    try { current = fs.readFileSync(target); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (!current || !current.equals(data)) fs.writeFileSync(target, data);
  });
}

function rollbackConfig(transaction) {
  const roots = [
    path.join(transaction.serverDir, 'plugins', 'DragonCore'),
    path.join(transaction.serverDir, '.dc-defaults'),
    path.join(transaction.serverDir, 'server.properties')
  ];
  const failed = [];
  transaction.scopes.forEach((snapshot, index) => {
    try { restoreScope(roots[index], snapshot); }
    catch (e) { failed.push({ name: roots[index], error: e.message }); }
  });
  return { ok: failed.length === 0, failed };
}

module.exports = { captureConfig, rollbackConfig };
