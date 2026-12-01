/* ===========================================================
   runtime-main/client.js — 直接离线启动 Minecraft 客户端（不依赖 PCL/HMCL）
   解析版本 JSON、拼 classpath、解压 natives、生成离线 UUID 与启动参数
   =========================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { ensureDir, exists, readJson, rimraf } = require('./util');
const { extractZip } = require('./zip');
const { chooseJava, requiredJavaMajor } = require('./java');

const OS_NAME = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux';

function offlineUuid(name) {
  const hash = crypto.createHash('md5').update('OfflinePlayer:' + String(name || 'Steve'), 'utf8').digest();
  hash[6] = (hash[6] & 0x0f) | 0x30;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString('hex');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
}

/* 从版本目录向上找 .minecraft（含 libraries / assets） */
function findMcRoot(dir) {
  let cur = path.resolve(dir || '');
  for (let i = 0; i < 5; i++) {
    if (exists(path.join(cur, 'libraries')) && exists(path.join(cur, 'assets'))) return cur;
    const up = path.dirname(cur);
    if (up === cur) break;
    cur = up;
  }
  return '';
}

function versionJsonIn(dir) {
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => /\.json$/i.test(f)); } catch (e) { return ''; }
  const own = files.find((f) => path.basename(f, '.json').toLowerCase() === path.basename(dir).toLowerCase());
  if (own) return path.join(dir, own);
  const other = files.find((f) => !/^(options|launcher_profiles|servers|realms|usercache)\.json$/i.test(f));
  return other ? path.join(dir, other) : '';
}

/* gameDir 可以是版本隔离目录，也可以是 .minecraft */
function findVersion(gameDir) {
  const direct = versionJsonIn(gameDir);
  if (direct) return { ok: true, dir: gameDir, jsonPath: direct };
  const versions = path.join(gameDir, 'versions');
  if (!exists(versions)) return { ok: false, error: '游戏目录里没有版本 JSON：' + gameDir };
  let dirs = [];
  try { dirs = fs.readdirSync(versions, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch (e) { dirs = []; }
  const found = dirs.map((d) => {
    const dir = path.join(versions, d.name);
    const jsonPath = versionJsonIn(dir);
    if (!jsonPath) return null;
    let at = 0;
    try { at = fs.statSync(jsonPath).mtimeMs; } catch (e) { at = 0; }
    return { dir, jsonPath, name: d.name, at };
  }).filter(Boolean);
  if (!found.length) return { ok: false, error: '没有找到可用的版本 JSON：' + versions };
  const forge = found.find((v) => /forge/i.test(v.name));
  const pick = forge || found.sort((a, b) => b.at - a.at)[0];
  return { ok: true, dir: pick.dir, jsonPath: pick.jsonPath };
}

function ruleAllows(rules) {
  if (!Array.isArray(rules) || !rules.length) return true;
  let allow = false;
  rules.forEach((r) => {
    if (!r || !r.action) return;
    const os = r.os || {};
    if (os.name && os.name !== OS_NAME) return;
    if (os.arch) {
      const arch = process.arch === 'x64' ? 'x86_64' : process.arch === 'ia32' ? 'x86' : process.arch;
      if (os.arch !== arch) return;
    }
    if (r.features) return;
    allow = r.action === 'allow';
  });
  return allow;
}

function splitName(name) {
  const p = String(name || '').split(':');
  return { group: p[0] || '', artifact: p[1] || '', version: p[2] || '', classifier: p[3] || '' };
}

function artifactRel(lib) {
  if (lib.downloads && lib.downloads.artifact && lib.downloads.artifact.path) return lib.downloads.artifact.path;
  // 只有 natives 的库（如 jinput-platform）不进 classpath，只解压 dll
  if (lib.natives) return '';
  const c = splitName(lib.name);
  if (!c.group) return '';
  return c.group.replace(/\./g, '/') + '/' + c.artifact + '/' + c.version + '/' + c.artifact + '-' + c.version + '.jar';
}

function nativeRel(lib) {
  const cls = lib.natives && lib.natives[OS_NAME];
  if (!cls) return '';
  const dl = lib.downloads && lib.downloads.classifiers && lib.downloads.classifiers[cls];
  if (dl && dl.path) return dl.path;
  const c = splitName(lib.name);
  if (!c.group) return '';
  return c.group.replace(/\./g, '/') + '/' + c.artifact + '/' + c.version + '/' + c.artifact + '-' + c.version + '-' + cls + '.jar';
}

function subVars(text, vars) {
  return String(text === undefined || text === null ? '' : text).replace(/\$\{([^}]+)\}/g, (m, k) => (
    Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : ''
  ));
}

function gameArgs(json, vars) {
  if (json.minecraftArguments) {
    return String(json.minecraftArguments).split(/\s+/).filter(Boolean).map((t) => subVars(t, vars));
  }
  const list = (json.arguments && json.arguments.game) || [];
  const out = [];
  list.forEach((a) => {
    if (typeof a === 'string') { out.push(subVars(a, vars)); return; }
    if (!a || !ruleAllows(a.rules)) return;
    (a.value || []).forEach((v) => out.push(subVars(v, vars)));
  });
  return out;
}

function jvmArgs(json, vars) {
  const list = (json.arguments && json.arguments.jvm) || [];
  const out = [];
  list.forEach((a) => {
    if (typeof a === 'string') { out.push(subVars(a, vars)); return; }
    if (!a || !ruleAllows(a.rules)) return;
    (a.value || []).forEach((v) => out.push(subVars(v, vars)));
  });
  return out;
}

/* 把 natives jar 里的 dll/so 解压到缓存目录 */
function extractNatives(jars, dir) {
  rimraf(dir);
  ensureDir(dir);
  const warnings = [];
  jars.forEach((jar) => {
    try {
      extractZip(jar, dir, { filter: (rel) => /\.(dll|so|dylib)$/i.test(rel) });
    } catch (e) {
      warnings.push(path.basename(jar) + '：' + e.message);
    }
  });
  return warnings;
}

/* 直启前把客户端语言设为中文（1.12.2 读 options.txt 的 lang 键） */
function ensureClientLanguage(gameDir, lang) {
  const file = path.join(gameDir, 'options.txt');
  let text = '';
  try { if (exists(file)) text = fs.readFileSync(file, 'utf8'); } catch (e) { text = ''; }
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const lines = text ? text.split(/\r?\n/) : [];
  let found = false;
  const out = lines.map((line) => {
    if (/^lang\s*:/.test(line)) {
      found = true;
      return 'lang:' + lang;
    }
    return line;
  });
  if (!found) out.push('lang:' + lang);
  while (out.length && out[out.length - 1] === '') out.pop();
  try {
    fs.writeFileSync(file, out.join('\n') + '\n', 'utf8');
    return { ok: true, path: file, lang };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/* 生成启动计划；纯函数，方便测试 */
function buildPlan(opts) {
  opts = opts || {};
  const gameDir = path.resolve(opts.gameDir || '');
  if (!gameDir || !exists(gameDir)) return { ok: false, error: '游戏目录不存在：' + (opts.gameDir || '') };
  const mcRoot = opts.mcRoot || findMcRoot(gameDir);
  if (!mcRoot) return { ok: false, error: '找不到 .minecraft（需要 libraries 和 assets）：' + gameDir };
  const ver = findVersion(gameDir);
  if (!ver.ok) return ver;
  const json = readJson(ver.jsonPath, null);
  if (!json) return { ok: false, error: '版本 JSON 读取失败：' + ver.jsonPath };
  const versionId = json.id || path.basename(ver.dir);
  const libRoot = path.join(mcRoot, 'libraries');
  const assetsRoot = path.join(mcRoot, 'assets');
  const cp = [];
  const missing = [];
  const nativeJars = [];
  (json.libraries || []).forEach((lib) => {
    if (!ruleAllows(lib.rules)) return;
    const rel = artifactRel(lib);
    if (rel) {
      const p = path.join(libRoot, rel);
      if (exists(p)) cp.push(p);
      else if (lib.natives && lib.natives[OS_NAME]) {
        // 有些整合包会删掉 natives 库的普通 jar（只留 natives-windows），不影响启动
      } else missing.push(rel);
    }
    const nrel = nativeRel(lib);
    if (nrel) {
      const p = path.join(libRoot, nrel);
      if (exists(p)) nativeJars.push(p); else missing.push(nrel);
    }
  });
  let versionJar = path.join(ver.dir, versionId + '.jar');
  if (!exists(versionJar)) {
    try {
      const jar = fs.readdirSync(ver.dir).find((f) => /\.jar$/i.test(f));
      if (jar) versionJar = path.join(ver.dir, jar);
    } catch (e) { /* ignore */ }
  }
  if (exists(versionJar)) cp.push(versionJar); else missing.push(path.basename(versionJar));
  if (missing.length) {
    return {
      ok: false,
      error: '客户端缺少文件（' + missing.length + ' 个）：' + missing.slice(0, 4).join('、')
        + (missing.length > 4 ? ' 等' : '') + '。请重新导入完整客户端 ZIP。',
      missing
    };
  }

  const nativesDir = path.join(opts.rootDir || path.join(mcRoot, '..'), 'client-natives', versionId);
  const warnings = extractNatives(nativeJars, nativesDir);

  const playerName = String(opts.playerName || 'Steve').trim() || 'Steve';
  const maj = (json.javaVersion && json.javaVersion.majorVersion) || requiredJavaMajor(versionId);
  let javaPath = opts.javaPath && exists(opts.javaPath) ? opts.javaPath : '';
  if (!javaPath) {
    const chosen = chooseJava(opts.javaCandidates || [], maj);
    if (chosen) javaPath = chosen.path;
  }
  if (!javaPath) {
    return {
      ok: false,
      needJava: maj || 8,
      error: '这个客户端需要 Java ' + (maj || 8) + '，但没有找到匹配版本。请安装 Java ' + (maj || 8) + ' 后重试。'
    };
  }

  const memory = Math.max(512, Number(opts.memoryMb) || 2048);
  const uuid = offlineUuid(playerName);
  const vars = {
    auth_player_name: playerName,
    version_name: versionId,
    game_directory: gameDir,
    assets_root: assetsRoot,
    assets_index_name: json.assets || (json.assetIndex && json.assetIndex.id) || 'legacy',
    auth_uuid: uuid,
    auth_access_token: '0',
    auth_session: '0',
    user_type: 'legacy',
    version_type: json.type || 'release',
    user_properties: '{}',
    natives_directory: nativesDir,
    launcher_name: 'DragonCoreUIStudio',
    launcher_version: String(opts.launcherVersion || '2.8.0'),
    classpath: cp.join(path.delimiter),
    classpath_separator: path.delimiter,
    game_assets: assetsRoot,
    resolution_width: '854',
    resolution_height: '480',
    clientid: '',
    auth_xuid: ''
  };

  const args = [
    '-Xms' + Math.max(256, Math.floor(memory / 2)) + 'M',
    '-Xmx' + memory + 'M',
    '-Djava.library.path=' + nativesDir,
    '-Dminecraft.launcher.brand=DragonCore UI Studio',
    '-Dminecraft.launcher.version=' + vars.launcher_version,
    '-Dlog4j2.formatMsgNoLookups=true'
  ];
  const serverPort = Number(opts.serverPort) || 0;
  if (opts.autoJoin && serverPort) {
    // 1.12.2 原版不认 --server/--port，由内置 DCAutoJoin 模组读取这个属性
    args.push('-Ddc.autoconnect=127.0.0.1:' + serverPort);
  }
  const customJvm = jvmArgs(json, vars);
  if (customJvm.length) {
    customJvm.forEach((a) => { if (!/^-Xm[sx]/.test(a)) args.push(a); });
  }
  if (!customJvm.some((a) => a === '-cp' || a === '-classpath')) {
    args.push('-cp', cp.join(path.delimiter));
  }
  args.push(json.mainClass || 'net.minecraft.launchwrapper.Launch');

  const game = gameArgs(json, vars);
  args.push.apply(args, game);

  return {
    ok: true,
    cmd: javaPath,
    args,
    javaPath,
    versionId,
    gameDir,
    mcRoot,
    nativesDir,
    playerName,
    uuid,
    autoJoin: !!(opts.autoJoin && serverPort),
    logPath: opts.logPath || '',
    warnings
  };
}

function launchCommand(javaPath, showConsole, platform) {
  const os = platform || process.platform;
  if (os !== 'win32') return javaPath;
  const dir = path.dirname(javaPath);
  const name = path.basename(javaPath).toLowerCase();
  if (!showConsole && name === 'java.exe') {
    const javaw = path.join(dir, 'javaw.exe');
    if (exists(javaw)) return javaw;
  } else if (showConsole && name === 'javaw.exe') {
    const java = path.join(dir, 'java.exe');
    if (exists(java)) return java;
  }
  return javaPath;
}

function logSource(command, showConsole, platform) {
  const os = platform || process.platform;
  return os === 'win32' && (showConsole || /javaw\.exe$/i.test(path.basename(command))) ? 'file' : 'stdio';
}

function quoteWindowsArg(value) {
  const text = String(value);
  if (text && !/[\s"]/.test(text)) return text;
  let out = '"';
  let slashes = 0;
  for (const ch of text) {
    if (ch === '\\') { slashes++; continue; }
    if (ch === '"') {
      out += '\\'.repeat(slashes * 2 + 1) + '"';
      slashes = 0;
      continue;
    }
    if (slashes) { out += '\\'.repeat(slashes); slashes = 0; }
    out += ch;
  }
  if (slashes) out += '\\'.repeat(slashes * 2);
  return out + '"';
}

function consoleArguments(args) {
  return (args || []).map(quoteWindowsArg).join(' ');
}

/* 启动客户端。隐藏模式优先用 javaw，避免 Windows 创建独立控制台；
   显示模式由 PowerShell 创建独立控制台并等待 Java 退出，日志仍从游戏文件接回编辑器。 */
function launch(plan, logPath, options) {
  if (!plan || !plan.ok) return { ok: false, error: (plan && plan.error) || '启动参数无效' };
  const file = logPath || plan.logPath;
  const showConsole = !!(options && options.showConsole);
  const command = launchCommand(plan.cmd, showConsole);
  try {
    let child;
    let launcher = 'direct';
    if (process.platform === 'win32' && showConsole) {
      const script = "$ErrorActionPreference='Stop';"
        + "$p=Start-Process -FilePath $env:DC_JAVA_EXE -ArgumentList $env:DC_JAVA_ARGS"
        + " -WorkingDirectory $env:DC_JAVA_WORKDIR -WindowStyle Normal -PassThru;"
        + "Wait-Process -Id $p.Id";
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        cwd: plan.gameDir,
        detached: false,
        windowsHide: true,
        stdio: 'ignore',
        env: Object.assign({}, process.env, {
          DC_JAVA_EXE: command,
          DC_JAVA_ARGS: consoleArguments(plan.args),
          DC_JAVA_WORKDIR: plan.gameDir
        })
      });
      launcher = 'powershell-console';
    } else {
      child = spawn(command, plan.args, {
        cwd: plan.gameDir,
        detached: true,
        windowsHide: !showConsole,
        stdio: showConsole ? 'ignore' : ['ignore', 'pipe', 'pipe']
      });
    }
    child.unref();
    return { ok: true, pid: child.pid || 0, logPath: file || '', command, launcher, child };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

module.exports = {
  offlineUuid, findMcRoot, findVersion, buildPlan, launch, launchCommand, logSource, ruleAllows,
  extractNatives, artifactRel, nativeRel, ensureClientLanguage, quoteWindowsArg, consoleArguments
};
