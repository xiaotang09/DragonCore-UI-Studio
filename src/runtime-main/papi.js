/* ===========================================================
   runtime-main/papi.js — PlaceholderAPI 变量源检测 / 安装
   只从官方 eCloud（api.extendedclip.com / dl.placeholderapi.com）下载
   =========================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { ensureDir, exists, writeFileAtomic } = require('./util');

/* 目前界面里常用的变量源；fallback 是 eCloud 页面解析失败时的官方直链 */
const EXPANSIONS = {
  vault: {
    id: 'vault', name: 'Vault',
    desc: '经济/权限变量，如 %vault_eco_balance%',
    page: 'https://api.extendedclip.com/expansions/vault/',
    fallback: 'https://dl.placeholderapi.com/Expansion-Vault-1.8.3.jar',
    file: 'Expansion-Vault.jar',
    match: /^vault_/,
    fileMatch: /vault/i,
    requires: /vault/i,
    requiresName: 'Vault'
  },
  playerpoints: {
    id: 'playerpoints', name: 'PlayerPoints',
    desc: '点卷变量，如 %playerpoints_points%',
    page: 'https://api.extendedclip.com/expansions/playerpoints/',
    fallback: 'https://dl.placeholderapi.com/PAPI-Expansion-PlayerPoints.jar',
    file: 'PAPI-Expansion-PlayerPoints.jar',
    match: /^playerpoints_/,
    fileMatch: /playerpoints/i,
    requires: /playerpoints/i,
    requiresName: 'PlayerPoints'
  },
  player: {
    id: 'player', name: 'Player',
    desc: '玩家变量，如 %player_name% / %player_health%',
    page: 'https://api.extendedclip.com/expansions/player/',
    fallback: 'https://dl.placeholderapi.com/PAPI-Expansion-Player_R5xV754.jar',
    file: 'PAPI-Expansion-Player.jar',
    match: /^player_/,
    fileMatch: /expansion-player(?!points)/i,
    requires: '',
    requiresName: ''
  }
};

function extractVariables(text) {
  const out = new Set();
  const s = String(text || '');
  let m;
  const rePct = /%([A-Za-z0-9_]+)%/g;
  while ((m = rePct.exec(s))) out.add(m[1]);
  const reVar = /取变量(?:值)?\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = reVar.exec(s))) out.add(m[1]);
  return Array.from(out).filter(Boolean);
}

function neededExpansions(vars) {
  const list = Array.isArray(vars) ? vars : [];
  const needed = [];
  const unknown = [];
  list.forEach((v) => {
    let hit = false;
    Object.keys(EXPANSIONS).forEach((id) => {
      const cfg = EXPANSIONS[id];
      if (cfg.match.test(v)) {
        if (needed.indexOf(id) < 0) needed.push(id);
        hit = true;
      }
    });
    if (!hit) unknown.push(v);
  });
  return { needed, unknown };
}

function pluginJars(dir) {
  try {
    return fs.readdirSync(dir).filter((f) => /\.jar$/i.test(f));
  } catch (e) { return []; }
}

function expansionJars(serverDir) {
  return pluginJars(path.join(serverDir, 'plugins', 'PlaceholderAPI', 'expansions'));
}

function papiInstalled(serverDir) {
  const plugins = path.join(serverDir, 'plugins');
  if (exists(path.join(plugins, 'PlaceholderAPI'))) return true;
  return pluginJars(plugins).some((f) => /placeholderapi/i.test(f));
}

function status(serverDir, vars) {
  const jars = expansionJars(serverDir);
  const plugins = pluginJars(path.join(serverDir, 'plugins'));
  const need = neededExpansions(vars);
  const expansions = Object.keys(EXPANSIONS).map((id) => {
    const cfg = EXPANSIONS[id];
    return {
      id, name: cfg.name, desc: cfg.desc,
      installed: jars.some((f) => cfg.fileMatch.test(f)),
      needed: need.needed.indexOf(id) >= 0,
      requiresName: cfg.requiresName,
      requiresInstalled: !cfg.requires || plugins.some((f) => cfg.requires.test(f))
    };
  });
  return {
    papiInstalled: papiInstalled(serverDir),
    expansions,
    missing: need.needed.filter((id) => !expansions.find((x) => x.id === id).installed),
    unknown: need.unknown,
    installedCount: jars.length
  };
}

/* 只信任官方域名 + HTTPS；重定向逐跳校验（默认 follow 可跳任意主机，劫持后投毒的 JAR 会随开服执行） */
const TRUSTED_HOSTS = ['api.extendedclip.com', 'dl.placeholderapi.com'];
const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;

function trustedUrl(raw) {
  try {
    const u = new URL(String(raw));
    if (u.protocol !== 'https:') return null;
    if (TRUSTED_HOSTS.indexOf(u.hostname.toLowerCase()) < 0) return null;
    return u;
  } catch (e) { return null; }
}

async function fetchTrusted(rawUrl) {
  let current = String(rawUrl || '');
  for (let hop = 0; hop <= 3; hop++) {
    const u = trustedUrl(current);
    if (!u) throw new Error('下载地址不在官方白名单：' + current);
    const res = await fetch(u.href, { redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('重定向缺少目标地址');
      current = new URL(loc, u).href;
      continue;
    }
    return { res, url: current };
  }
  throw new Error('重定向次数过多');
}

async function readCapped(res, max) {
  const len = Number(res.headers.get('content-length') || 0);
  if (len > max) throw new Error('下载内容超过上限 ' + Math.round(max / 1048576) + 'MB');
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      total += r.value.length;
      if (total > max) {
        try { await reader.cancel(); } catch (e) { /* ignore */ }
        throw new Error('下载内容超过上限 ' + Math.round(max / 1048576) + 'MB');
      }
      chunks.push(Buffer.from(r.value));
    }
    return Buffer.concat(chunks, total);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > max) throw new Error('下载内容超过上限 ' + Math.round(max / 1048576) + 'MB');
  return buf;
}

async function resolveDownloadUrl(cfg) {
  try {
    const { res } = await fetchTrusted(cfg.page);
    if (res.ok) {
      const html = (await readCapped(res, MAX_PAGE_BYTES)).toString('utf8');
      const m = html.match(/https:\/\/dl\.placeholderapi\.com\/[^"'\s<>]+\.jar/);
      if (m) return m[0];
    }
  } catch (e) { /* fallback */ }
  return cfg.fallback || '';
}

async function install(serverDir, id) {
  const cfg = EXPANSIONS[String(id || '').toLowerCase()];
  if (!cfg) return { ok: false, error: '不支持的变量源：' + id };
  if (!papiInstalled(serverDir)) {
    return { ok: false, error: '服务端没有 PlaceholderAPI 插件，先把 PlaceholderAPI 放进 plugins/' };
  }
  const dir = path.join(serverDir, 'plugins', 'PlaceholderAPI', 'expansions');
  ensureDir(dir);
  const jarUrl = await resolveDownloadUrl(cfg);
  if (!jarUrl || !trustedUrl(jarUrl)) {
    return { ok: false, error: '没有拿到官方下载地址' };
  }
  try {
    const { res } = await fetchTrusted(jarUrl);
    if (!res.ok) return { ok: false, error: '下载失败 HTTP ' + res.status };
    const buf = await readCapped(res, MAX_DOWNLOAD_BYTES);
    if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
      return { ok: false, error: '下载回来的不是 JAR 文件' };
    }
    // 先清掉同名的旧版本，避免 PlaceholderAPI 同时加载两个同名 expansion
    try {
      fs.readdirSync(dir).forEach((f) => {
        if (/\.jar$/i.test(f) && cfg.fileMatch.test(f) && f !== cfg.file) {
          try { fs.unlinkSync(path.join(dir, f)); } catch (e) { /* ignore */ }
        }
      });
    } catch (e) { /* ignore */ }
    const target = path.join(dir, cfg.file);
    writeFileAtomic(target, buf);
    return { ok: true, id, name: cfg.name, path: target, url: jarUrl, bytes: buf.length };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

module.exports = {
  EXPANSIONS, extractVariables, neededExpansions, status, install,
  papiInstalled, expansionJars
};
