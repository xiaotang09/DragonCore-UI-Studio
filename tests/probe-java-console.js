'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const clientLaunch = require('../src/runtime-main/client');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '.screenshots');
const JAVA_DIR = 'C:\\Program Files\\Java\\jdk1.8.0_172\\bin';
const JAVA = path.join(JAVA_DIR, 'java.exe');
const JAVAW = path.join(JAVA_DIR, 'javaw.exe');
const JAVAC = path.join(JAVA_DIR, 'javac.exe');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForFile(file, timeout) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (fs.existsSync(file)) return true;
    await sleep(100);
  }
  return false;
}

function visibleWindows(rootPid) {
  const script = [
    "$ErrorActionPreference='Stop'",
    "Add-Type @'",
    'using System;',
    'using System.Collections.Generic;',
    'using System.Runtime.InteropServices;',
    'using System.Text;',
    'public class DcWindowProbe {',
    '  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);',
    '  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lp);',
    '  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);',
    '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);',
    '  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);',
    '  public static List<string> ForPid(uint wanted) {',
    '    var found = new List<string>();',
    '    EnumWindows((hWnd, lp) => {',
    '      uint pid; GetWindowThreadProcessId(hWnd, out pid);',
    '      if (pid == wanted && IsWindowVisible(hWnd)) {',
    '        var text = new StringBuilder(512); GetWindowText(hWnd, text, text.Capacity);',
    '        found.Add(text.ToString());',
    '      }',
    '      return true;',
    '    }, IntPtr.Zero);',
    '    return found;',
    '  }',
    '}',
    "'@",
    '$rootPid=[uint32]$env:DC_PROBE_PID',
    '$all=@(Get-CimInstance Win32_Process)',
    '$ids=New-Object System.Collections.Generic.HashSet[uint32]',
    '[void]$ids.Add($rootPid)',
    'do { $added=$false; foreach($p in $all){ if($ids.Contains([uint32]$p.ParentProcessId) -and $ids.Add([uint32]$p.ProcessId)){ $added=$true } } } while($added)',
    '$rows=@()',
    'foreach($id in $ids){',
    '  $p=$all | Where-Object ProcessId -eq $id | Select-Object -First 1',
    '  if($p){ $titles=@([DcWindowProbe]::ForPid($id)); $rows += [pscustomobject]@{ pid=[uint32]$p.ProcessId; name=$p.Name; parentPid=[uint32]$p.ParentProcessId; titles=$titles } }',
    '}',
    '$global=@(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -match "ConsoleProbe|dc-java-console|java\\.exe" } | ForEach-Object { [pscustomobject]@{ pid=$_.Id; name=$_.ProcessName; title=$_.MainWindowTitle } })',
    '[pscustomobject]@{ tree=$rows; global=$global } | ConvertTo-Json -Depth 5 -Compress'
  ].join('\r\n');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 20000,
    env: Object.assign({}, process.env, { DC_PROBE_PID: String(rootPid) })
  });
  if (r.error) throw new Error('窗口探测 PowerShell 启动失败：' + r.error.message);
  if (r.status !== 0) throw new Error('窗口探测 PowerShell 失败：' + (r.stderr || r.stdout));
  const parsed = JSON.parse(r.stdout || '{}');
  const rows = Array.isArray(parsed.tree) ? parsed.tree : (parsed.tree ? [parsed.tree] : []);
  const global = Array.isArray(parsed.global) ? parsed.global : (parsed.global ? [parsed.global] : []);
  return {
    processes: rows.map((row) => Object.assign({}, row, { titles: row.titles || [] })),
    visibleWindows: global,
    consoleHostPresent: rows.some((row) => /^conhost\.exe$/i.test(row.name || ''))
  };
}

function killTree(pid) {
  if (!pid) return;
  spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 8000 });
}

async function runCase(showConsole, tmp) {
  const marker = path.join(tmp, showConsole ? 'shown.marker' : 'hidden.marker');
  const plan = {
    ok: true, cmd: JAVA, gameDir: tmp,
    args: ['-cp', tmp, 'ConsoleProbe', marker]
  };
  const launched = clientLaunch.launch(plan, '', { showConsole });
  if (!launched.ok) throw new Error('Java 探针启动失败：' + launched.error);
  try {
    const started = await waitForFile(marker, 15000);
    if (!started) throw new Error('Java 探针进程未写入运行标记');
    await sleep(800);
    const probe = visibleWindows(launched.pid);
    return {
      showConsole,
      pid: launched.pid,
      command: path.basename(launched.command),
      launcher: launched.launcher,
      logSource: clientLaunch.logSource(launched.command, showConsole),
      processes: probe.processes,
      visibleWindows: probe.visibleWindows,
      consoleHostPresent: probe.consoleHostPresent,
      hasVisibleWindow: probe.visibleWindows.length > 0
    };
  } finally {
    killTree(launched.pid);
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const report = { at: new Date().toISOString(), java: JAVA, cases: [], checks: {} };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-java-console-'));
  try {
    if (![JAVA, JAVAW, JAVAC].every((p) => fs.existsSync(p))) throw new Error('缺少 Java 8 文件：' + JAVA_DIR);
    const source = path.join(tmp, 'ConsoleProbe.java');
    fs.writeFileSync(source, [
      'public class ConsoleProbe {',
      '  public static void main(String[] args) throws Exception {',
      '    System.out.println("DC_CONSOLE_PROBE_STARTED");',
      '    java.nio.file.Files.write(java.nio.file.Paths.get(args[0]), "started".getBytes("UTF-8"));',
      '    Thread.sleep(20000);',
      '  }',
      '}'
    ].join('\r\n'), 'utf8');
    const compiled = spawnSync(JAVAC, ['-encoding', 'UTF-8', '-d', tmp, source], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    if (compiled.status !== 0) throw new Error('Java 探针编译失败：' + (compiled.stderr || compiled.stdout));

    report.cases.push(await runCase(false, tmp));
    report.cases.push(await runCase(true, tmp));
    const hidden = report.cases[0];
    const shown = report.cases[1];
    report.checks.hiddenUsesJavaw = hidden.command.toLowerCase() === 'javaw.exe';
    report.checks.hiddenHasNoConsoleWindow = !hidden.hasVisibleWindow && !hidden.consoleHostPresent;
    report.checks.shownUsesJava = shown.command.toLowerCase() === 'java.exe';
    report.checks.shownHasConsoleWindow = shown.hasVisibleWindow && shown.consoleHostPresent;
    report.checks.bothUseFileLog = hidden.logSource === 'file' && shown.logSource === 'file';
    report.ok = Object.values(report.checks).every(Boolean);
  } catch (e) {
    report.ok = false;
    report.error = e && e.message || String(e);
    report.stack = e && e.stack || '';
  } finally {
    fs.writeFileSync(path.join(OUT, 'java-console-probe.json'), JSON.stringify(report, null, 2), 'utf8');
    console.log(JSON.stringify(report, null, 2));
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
  process.exit(report.ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
