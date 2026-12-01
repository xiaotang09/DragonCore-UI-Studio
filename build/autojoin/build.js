/* ===========================================================
   build/autojoin/build.js — 编译离线直启用的自动进服模组
   从 runtime-pack/client.zip 取 Forge 1.12.2 通用 jar 作为编译依赖
   =========================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { extractZip } = require('../../src/runtime-main/zip');

const root = path.resolve(__dirname, '..', '..');
const outJar = path.join(root, 'src', 'runtime-main', 'assets', 'dc-autojoin.jar');
const tmp = path.join(os.tmpdir(), 'dc-autojoin-build-' + Date.now());

function findTool(name) {
  const exe = process.platform === 'win32' ? name + '.exe' : name;
  const cands = [];
  if (process.env.JAVA_HOME) cands.push(path.join(process.env.JAVA_HOME, 'bin', exe));
  [
    'C:\\Program Files\\Microsoft\\jdk-17.0.8.7-hotspot',
    'C:\\Program Files\\Java\\jdk-17',
    'C:\\Program Files\\Java\\jdk1.8.0_172',
    'C:\\Program Files\\Java\\jdk-11.0.12'
  ].forEach((d) => cands.push(path.join(d, 'bin', exe)));
  for (const c of cands) {
    if (fs.existsSync(c)) return c;
  }
  try {
    const where = execFileSync('where', [exe], { encoding: 'utf8' }).split(/\r?\n/)[0].trim();
    if (where) return where;
  } catch (e) { /* ignore */ }
  return '';
}

const javac = findTool('javac');
const jarTool = findTool('jar');
if (!javac || !jarTool) {
  console.error('找不到 javac / jar，请安装 JDK 8+ 或设置 JAVA_HOME');
  process.exit(1);
}
console.log('javac = ' + javac);

fs.mkdirSync(tmp, { recursive: true });
const forgeDir = path.join(tmp, 'forge');
console.log('从 runtime-pack/client.zip 提取 Forge…');
extractZip(path.join(root, 'runtime-pack', 'client.zip'), forgeDir, {
  filter: (rel) => /^\.minecraft\/libraries\/net\/minecraftforge\/forge\/[^/]+\/forge-[^/]+\.jar$/.test(rel)
});
let forgeJar = '';
(function walk(d) {
  fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (!forgeJar && /forge-.*\.jar$/.test(e.name)) forgeJar = p;
  });
})(forgeDir);
if (!forgeJar) {
  console.error('客户端包里找不到 Forge 通用 jar');
  process.exit(1);
}
console.log('forge = ' + path.basename(forgeJar));

const classes = path.join(tmp, 'classes');
fs.mkdirSync(classes, { recursive: true });
console.log('编译 DCAutoJoin.java…');
execFileSync(javac, ['--release', '8', '-encoding', 'UTF-8', '-cp', forgeJar, '-d', classes,
  path.join(__dirname, 'DCAutoJoin.java')], { stdio: 'inherit' });

const stage = path.join(tmp, 'stage');
fs.mkdirSync(stage, { recursive: true });
fs.cpSync(classes, stage, { recursive: true });
fs.writeFileSync(path.join(stage, 'mcmod.info'), JSON.stringify([{
  modid: 'dcstudio_autojoin',
  name: 'DragonCore UI Studio AutoJoin',
  description: 'Launch-time auto connect for the local DragonCore test server.',
  version: '1.0',
  mcversion: '1.12.2'
}], null, 2));

fs.mkdirSync(path.dirname(outJar), { recursive: true });
try { fs.unlinkSync(outJar); } catch (e) { /* ignore */ }
execFileSync(jarTool, ['cf', outJar, '-C', stage, '.'], { stdio: 'inherit' });
console.log('产物 ' + outJar + ' · ' + fs.statSync(outJar).size + ' 字节');

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
