/* 打包为免安装绿色版：先在 dist 内的 staging 完整构建，成功后才替换旧产物 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');

function rmrf(p, options) {
  const opt = options || {};
  const io = opt.fs || fs;
  if (!io.existsSync(p)) return;
  io.rmSync(p, { recursive: true, force: true, maxRetries: 3 });
}

/* 大目录复制：Windows 用 robocopy，其它平台用 cp；失败必须抛错 */
function copyDir(src, dst, options) {
  const opt = options || {};
  const io = opt.fs || fs;
  const platform = opt.platform || process.platform;
  const spawn = opt.spawn || spawnSync;
  io.mkdirSync(dst, { recursive: true });
  let args;
  let command;
  if (platform === 'win32') {
    command = 'robocopy';
    args = [src, dst, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/MT:8'];
  } else {
    command = 'cp';
    args = ['-r', src + '/.', dst + '/'];
  }
  const r = spawn(command, args, { stdio: 'ignore', windowsHide: true });
  if (r.error) throw new Error(command + ' 启动失败：' + r.error.message);
  if (r.status === null || (platform === 'win32' ? r.status > 7 : r.status !== 0)) {
    throw new Error(command + ' 失败 code=' + r.status);
  }
}

/* 同目录切换：旧产物先改名备份，staging 改名失败时立即回滚旧产物 */
function replaceStagedDirectory(staging, outDir, options) {
  const opt = options || {};
  const io = opt.fs || fs;
  if (path.resolve(path.dirname(staging)) !== path.resolve(path.dirname(outDir))) {
    throw new Error('staging 与目标必须位于同一目录，才能安全替换');
  }
  const backup = outDir + '.backup-' + process.pid + '-' + process.hrtime.bigint();
  const hadOld = io.existsSync(outDir);
  if (hadOld) io.renameSync(outDir, backup);
  try {
    io.renameSync(staging, outDir);
  } catch (err) {
    if (hadOld) {
      try { io.renameSync(backup, outDir); } catch (rollbackErr) {
        err.message += '；旧产物回滚失败（' + rollbackErr.message + '），备份仍在 ' + backup;
      }
    }
    throw err;
  }
  if (hadOld) {
    try { rmrf(backup, { fs: io }); } catch (cleanupErr) {
      console.warn('（旧产物备份清理失败：' + cleanupErr.message + '）');
    }
  }
}

/* 重建产物时把旧的 runtime-data 原样带进 staging，避免覆盖安装数据 */
function preserveRuntimeData(outDir, staging, options) {
  const opt = options || {};
  const io = opt.fs || fs;
  const src = path.join(outDir, 'runtime-data');
  if (!io.existsSync(src)) return false;
  const dst = path.join(staging, 'runtime-data');
  if (io.existsSync(dst)) rmrf(dst, { fs: io });
  copyDir(src, dst, opt);
  return true;
}

function writeFileAtomic(target, content, options) {
  const opt = options || {};
  const io = opt.fs || fs;
  const tmp = target + '.' + process.pid + '.' + process.hrtime.bigint() + '.part';
  try {
    io.writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx' });
    io.renameSync(tmp, target);
  } catch (err) {
    try { io.unlinkSync(tmp); } catch (e) { /* ignore */ }
    throw err;
  }
}

function dirSize(p, io) {
  let n = 0;
  try {
    io.readdirSync(p, { withFileTypes: true }).forEach((d) => {
      const fp = path.join(p, d.name);
      if (d.isDirectory()) n += dirSize(fp, io);
      else { try { n += io.statSync(fp).size; } catch (e) { /* ignore */ } }
    });
  } catch (e) { /* ignore */ }
  return n;
}

function runPack(options) {
  const opt = options || {};
  const projectRoot = opt.root || root;
  const io = opt.fs || fs;
  const platform = opt.platform || process.platform;
  const spawn = opt.spawn || spawnSync;
  const log = opt.log || console;
  const outRoot = opt.outRoot || path.join(projectRoot, 'dist');
  const outDir = path.join(outRoot, 'DragonCore UI Studio');
  const electronDist = path.join(projectRoot, 'node_modules', 'electron', 'dist');

  if (!io.existsSync(electronDist)) {
    throw new Error('未找到 electron，请先执行: npm install');
  }
  io.mkdirSync(outRoot, { recursive: true });
  const staging = path.join(outRoot, '.DragonCore UI Studio.staging-' + process.pid + '-' + process.hrtime.bigint());
  const copyOptions = { fs: io, platform, spawn };

  function stampExe(exePath) {
    if (platform !== 'win32') return false;
    const ico = path.join(projectRoot, 'build', 'icon.ico');
    const rcedit = path.join(projectRoot, 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe');
    if (!io.existsSync(rcedit) || !io.existsSync(ico)) return false;
    const pkgv = JSON.parse(io.readFileSync(path.join(projectRoot, 'package.json'), 'utf8')).version || '1.0.0';
    const args = [
      exePath,
      '--set-icon', ico,
      '--set-file-version', pkgv,
      '--set-product-version', pkgv,
      '--set-version-string', 'ProductName', 'DragonCore UI Studio',
      '--set-version-string', 'FileDescription', 'DragonCore UI Studio',
      '--set-version-string', 'CompanyName', 'DragonCore UI Studio',
      '--set-version-string', 'LegalCopyright', 'MIT - Unofficial tool, not affiliated with DragonCore',
      '--set-version-string', 'OriginalFilename', 'DragonCore UI Studio.exe',
      '--set-version-string', 'InternalName', 'DragonCore UI Studio'
    ];
    const r = spawn(rcedit, args, { stdio: 'ignore', windowsHide: true, timeout: 60000 });
    return !r.error && r.status === 0;
  }

  try {
    log.log('创建临时构建目录…');
    io.mkdirSync(staging, { recursive: true });

    log.log('复制 Electron 运行时（约 268MB）…');
    copyDir(electronDist, staging, copyOptions);

    const exeSrc = path.join(staging, 'electron.exe');
    const exeDst = path.join(staging, 'DragonCore UI Studio.exe');
    if (io.existsSync(exeSrc)) io.renameSync(exeSrc, exeDst);

    /* 只留中英两个语言包，其余 locale 删掉，能省 30MB+ */
    const localesDir = path.join(staging, 'locales');
    let savedLocales = 0;
    if (io.existsSync(localesDir)) {
      const keep = /^(zh-CN|zh-TW|en-US|en-GB)\.pak$/i;
      io.readdirSync(localesDir).forEach((f) => {
        if (keep.test(f)) return;
        const fp = path.join(localesDir, f);
        try { savedLocales += io.statSync(fp).size; io.unlinkSync(fp); } catch (e) { /* ignore */ }
      });
    }

    /* 可选的冗余文件 */
    ['resources/default_app.asar', 'LICENSE.electron.txt', 'version'].forEach((rel) => {
      const fp = path.join(staging, rel);
      try { if (io.existsSync(fp)) { savedLocales += io.statSync(fp).size; io.unlinkSync(fp); } } catch (e) { /* ignore */ }
    });

    /* 把图标和版本信息烧进 exe（rcedit 由 devDependency 提供） */
    const ico = path.join(projectRoot, 'build', 'icon.ico');
    if (io.existsSync(ico)) io.copyFileSync(ico, path.join(staging, 'icon.ico'));

    /* 一键安装脚本：复制到本机 AppData、建桌面快捷方式并启动（无需安装器工具） */
    const installBat = [
      '@echo off',
      'chcp 65001 >nul',
      'set "SRC=%~dp0"',
      'set "DST=%LOCALAPPDATA%\\DragonCoreUIStudio"',
      'echo 正在安装 DragonCore UI Studio 到 %DST% ...',
      'if exist "%DST%\\runtime-data" echo 检测到现有运行数据，安装时保留 runtime-data。',
      'robocopy "%SRC%" "%DST%\\" /E /NFL /NDL /NJH /NJS /NP /MT:8 /XD runtime-data >nul',
      'if errorlevel 8 exit /b 1',
      'powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath(\'Desktop\')+\'\\DragonCore UI Studio.lnk\');$s.TargetPath=\'%DST%\\DragonCore UI Studio.exe\';$s.WorkingDirectory=\'%DST%\';$s.Save()"',
      'start "" "%DST%\\DragonCore UI Studio.exe"',
      'exit /b 0',
      ''
    ].join('\r\n');
    io.writeFileSync(path.join(staging, '安装到本机.bat'), installBat, 'utf8');

    log.log('写入应用代码…');
    const appDir = path.join(staging, 'resources', 'app');    rmrf(appDir, { fs: io });
    io.mkdirSync(appDir, { recursive: true });

    ['index.html', 'main.js', 'preload.js', 'README.md'].forEach((f) => {
      const src = path.join(projectRoot, f);
      if (io.existsSync(src)) io.copyFileSync(src, path.join(appDir, f));
    });
    copyDir(path.join(projectRoot, 'src'), path.join(appDir, 'src'), copyOptions);
    copyDir(path.join(projectRoot, 'lib'), path.join(appDir, 'lib'), copyOptions);
    // 只带运行时需要的图标，不把打包脚本 / 截图带进成品
    const iconDir = path.join(appDir, 'build');
    io.mkdirSync(iconDir, { recursive: true });
    ['icon.png', 'icon.ico'].forEach((f) => {
      const src = path.join(projectRoot, 'build', f);
      if (io.existsSync(src)) io.copyFileSync(src, path.join(iconDir, f));
    });

    const pkg = JSON.parse(io.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
    delete pkg.devDependencies;
    delete pkg.scripts;
    io.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify(pkg, null, 2), 'utf8');

    /* 旧 F5 模拟已下线：生产包不再携带 preview.js（源码与测试仍保留） */
    const oldSim = path.join(appDir, 'src', 'preview.js');
    try { if (io.existsSync(oldSim)) io.unlinkSync(oldSim); } catch (e) { /* ignore */ }

    /* 完整版：把 runtime-pack/（服务端/客户端 ZIP）一起放进 dist */
    const runtimePackSrc = path.join(projectRoot, 'runtime-pack');
    if (io.existsSync(runtimePackSrc)) {
      log.log('复制测试运行包 runtime-pack…');
      const runtimePackDst = path.join(staging, 'runtime-pack');
      io.mkdirSync(runtimePackDst, { recursive: true });
      io.readdirSync(runtimePackSrc, { withFileTypes: true }).forEach((d) => {
        if (/\.original/i.test(d.name)) return; // 备份包不进分发
        const src = path.join(runtimePackSrc, d.name);
        const dst = path.join(runtimePackDst, d.name);
        try {
          if (d.isDirectory()) copyDir(src, dst, copyOptions);
          else io.copyFileSync(src, dst);
        } catch (err) {
          throw new Error('运行库文件复制失败：' + d.name + '（' + err.message + '）');
        }
      });
    }

    io.writeFileSync(path.join(staging, '使用说明与免责.txt'), [
      'DragonCore UI Studio · 龙核UI编辑器',
      '',
      '1. 双击 DragonCore UI Studio.exe 启动。',
      '2. 这是第三方非官方工具，与 DragonCore（龙之核心）插件作者没有隶属或授权关系。',
      '3. 内置示例配置来自 DragonCore 官方插件包，版权归插件作者，仅供学习参考。',
      '4. 本工具代码使用 MIT 许可；应用图标由用户提供图片复制到项目后生成，原图未修改。',
      '5. 工程数据只保存在本机（localStorage / 你导出的文件），不上传任何服务器。',
      '',
      '作者：xiaotang09（AI 辅助开发）',
      'QQ 交流群：一群 576471141 · 二群 812711815 · 三群 427125271（入群备注「龙核编辑器」）',
      '遇到问题先按 F1 → 诊断 →「复制诊断信息」，把复制到的文字和截图一起发群里更容易定位。',
      '',
      '官方文档： core.anxidc.com   /   q1c.gitbook.io/dragoncore-course'
    ].join('\r\n'), 'utf8');

    const stamped = stampExe(exeDst);
    log.log(stamped ? '已写入 exe 图标与版本信息' : '（跳过 exe 图标：rcedit 不可用）');
    if (savedLocales > 0) log.log('精简冗余文件，省下 ' + (savedLocales / 1048576).toFixed(1) + ' MB');

    if (preserveRuntimeData(outDir, staging, copyOptions)) {
      log.log('已保留现有运行数据 runtime-data');
    }

    // 只有整份 staging 构建成功后，才替换旧产物
    replaceStagedDirectory(staging, outDir, { fs: io });
    log.log('产物大小 ' + (dirSize(outDir, io) / 1048576).toFixed(0) + ' MB');
    log.log('完成 → ' + path.join(outDir, 'DragonCore UI Studio.exe'));

    // 外层说明不是应用产物的一部分；写失败只提示，不否定已成功替换的应用
    try {
      writeFileAtomic(path.join(outRoot, '使用说明.txt'), [
        'DragonCore UI Studio — 龙核UI编辑器',
        '',
        '1. 双击 "DragonCore UI Studio/DragonCore UI Studio.exe" 启动；',
        '   或双击 "DragonCore UI Studio/安装到本机.bat" 装到用户目录并创建桌面快捷方式',
        '2. 先在项目中心新建项目，再在项目里新建配置文件（每个配置文件 = 一个 Gui/*.yml）',
        '3. 项目设置里可维护常量、配色、字体、共享槽位与共享函数',
        '4. 导出的 yml 放入 服务端 plugins/DragonCore/Gui/',
        '5. 打包导出的 ZIP 内含 Gui / SlotConfig / 材质 三部分',
        '6. Ctrl+Shift+S 可把整个项目导出为 .dcproj（自包含素材，可换机器）',
        '7. F5 打开「测试运行」：导入服务端/客户端 ZIP，部署项目并启动服务端；',
        '   客户端绑定 PCL / HMCL 与龙核材质目录（在启动器里手动点开始）。',
        '',
        '无需安装，整个 dist 文件夹可拷贝到任意位置。'
      ].join('\r\n'), { fs: io });
    } catch (err) {
      log.warn('（外层使用说明写入失败：' + err.message + '）');
    }
    return { outDir, exeDst };
  } finally {
    // 构建失败时只清理 staging；旧产物直到替换前都不会被动到
    try { rmrf(staging, { fs: io }); } catch (err) {
      log.warn('（临时构建目录清理失败：' + err.message + '）');
    }
  }
}

module.exports = { rmrf, copyDir, preserveRuntimeData, replaceStagedDirectory, writeFileAtomic, dirSize, runPack };

if (require.main === module) {
  try { runPack(); } catch (err) {
    console.error('打包失败：' + err.message);
    process.exitCode = 1;
  }
}
