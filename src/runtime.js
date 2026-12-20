/* ===========================================================
   runtime.js — 测试运行工作台（真实服务端 / PCL·HMCL 客户端）
   F5 打开；部署当前项目、启动服务端、显示控制台、绑定客户端材质目录
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S;
  const bridge = window.electronAPI || window.runtimeAPI || {};
  const api = bridge.runtime || null;

  const st = {
    open: false,
    projectId: '',
    cfg: null,
    packages: [],
    env: null,
    bundled: null,
    root: '',
    rootMode: '',
    server: { running: false, ready: false, port: 0, pid: 0 },
    client: { running: false, watching: false, pid: 0, playerName: '', port: 0, logPath: '', logSource: '', error: '' },
    logs: [],
    clientLog: '',
    clientLogEpoch: 0,
    clientLogTimer: 0,
    clientQuery: '',
    clientLevel: 'all',
    syncTimer: 0,
    syncBusy: false,
    lastSync: null,
    papi: null,
    papiBusy: false,
    tab: 'console',
    deploy: null,
    busy: false,
    timer: 0
  };
  let root = null;
  const refs = {};
  let logEls = 0;
  let initialized = false;
  let refreshToken = 0;
  let configSaveToken = 0;
  let lastSyncWarn = 0;
  const diagTimes = new Map();
  const unsubscribers = {};

  const CMD_HIST_KEY = 'dc.runtime.cmdHistory';
  const CMD_FAV_KEY = 'dc.runtime.cmdFavs';
  let cmdHist = [];
  let cmdPos = 0;
  let cmdDraft = '';
  let cmdFavs = [];

  const h = (tag, cls, txt) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  };
  const btn = (txt, cls, fn) => {
    const b = h('button', 'btn ' + (cls || 'xs'), txt);
    b.type = 'button';
    if (fn) b.onclick = fn;
    return b;
  };
  const appendTipButton = (parent, button, text) => {
    button.title = text;
    const wrap = h('span', 'rt-btn-tip');
    wrap.dataset.tip = text;
    wrap.appendChild(button);
    parent.appendChild(wrap);
  };
  const input = (cls, placeholder) => {
    const i = h('input', 'rt-inp ' + (cls || ''));
    i.type = 'text';
    i.placeholder = placeholder || '';
    return i;
  };
  const esc = (s) => String(s === undefined || s === null ? '' : s)
    .replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

  function projectId() {
    try {
      if (DC.projects && DC.projects.activeId) return DC.projects.activeId() || '';
      return S.activeProjectId || '';
    } catch (e) {
      diag('runtime', '读取当前项目 ID 失败', e);
      return S.activeProjectId || '';
    }
  }

  function toast(msg, kind) {
    if (DC.toast) DC.toast(msg, kind || 'ok');
  }
  const errText = (e) => (e && e.message) || String(e || '未知错误');
  function diag(type, msg, e) {
    if (DC.diag && DC.diag.push) DC.diag.push(type, msg, e && e.stack);
  }
  function diagOnce(key, type, msg, e, ms) {
    const now = Date.now();
    if (now - (diagTimes.get(key) || 0) < (ms || 30000)) return;
    diagTimes.set(key, now);
    diag(type, msg, e);
  }
  function warnSync(msg, e) {
    diag('sync', msg, e);
    const now = Date.now();
    if (now - lastSyncWarn > 10000) {
      lastSyncWarn = now;
      toast(msg, 'warn');
    }
  }

  /* 解压是主进程同步操作：先弹提示，避免大包导入时看起来卡死 */
  async function withImportModal(title, fn) {
    DC.modal.open({
      title,
      body: (b) => b.appendChild(DC.modal.hint('正在解压运行库，首次导入约 200-300MB，可能需要一会儿，请不要关闭程序。'))
    });
    try {
      return await fn();
    } finally {
      try { DC.modal.close(); } catch (e) { diag('ui', '关闭运行提示失败', e); }
    }
  }

  /* ---------------- 静态界面 ---------------- */
  function build() {
    if (root) return;
    root = h('div', 'runtime-panel');
    root.id = 'runtime-panel';
    root.hidden = true;
    const shell = h('div', 'rt-shell');

    const head = h('header', 'rt-head');
    const title = h('div', 'rt-title');
    const rtMark = h('span', 'rt-mark');
    if (window.DCIcons) rtMark.appendChild(window.DCIcons.node('run'));
    title.appendChild(rtMark);
    title.appendChild(h('b', null, '测试运行'));
    const pj = h('span', 'rt-project');
    pj.id = 'rt-project';
    title.appendChild(pj);
    head.appendChild(title);
    const chips = h('div', 'rt-chips');
    refs.serverChip = h('span', 'rt-chip', '服务端未启动');
    refs.serverChip.id = 'rt-server-chip';
    refs.clientChip = h('span', 'rt-chip', '客户端未绑定');
    refs.clientChip.id = 'rt-client-chip';
    chips.appendChild(refs.serverChip);
    chips.appendChild(refs.clientChip);
    head.appendChild(chips);
    const closeBtn = btn('', 'icon rt-close', close);
    if (window.DCIcons) closeBtn.appendChild(window.DCIcons.node('close'));
    closeBtn.title = '关闭（F5）';
    head.appendChild(closeBtn);
    shell.appendChild(head);

    shell.appendChild(buildSteps());
    const main = h('div', 'rt-main');
    main.appendChild(buildServerCard());
    main.appendChild(buildClientCard());
    shell.appendChild(main);

    shell.appendChild(buildConsole());
    root.appendChild(shell);
    document.body.appendChild(root);

    root.addEventListener('mousedown', (e) => { if (e.target === root) close(); });
  }

  function buildSteps() {
    const nav = h('nav', 'rt-steps');
    nav.setAttribute('aria-label', '测试运行步骤');
    refs.stepEls = {};
    [
      ['env', '1', '导入环境'], ['check', '2', '检查依赖'],
      ['run', '3', '部署启动'], ['client', '4', '客户端验证'], ['logs', '5', '日志排错']
    ].forEach(([id, n, label], i) => {
      const b = btn(n + ' ' + label, 'rt-step', () => {
        const target = id === 'env' || id === 'check' || id === 'run' ? refs.serverCard
          : id === 'client' ? refs.clientCard : refs.console;
        if (target) {
          if (target.tagName === 'DETAILS') target.open = true;
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        if (i === 4 && refs.tabDeploy && st.deploy) setTab('deploy');
      });
      b.dataset.step = id;
      nav.appendChild(b);
      refs.stepEls[id] = b;
    });
    return nav;
  }

  function paintSteps() {
    if (!refs.stepEls) return;
    const c = st.cfg || {};
    const s = st.server || {};
    const ready = [!!c.serverPackageId, !!(st.env && st.env.java && st.env.java.ok),
      !!(s.running && s.ready), !!(st.client && st.client.running), false];
    const active = ready.findIndex((v) => !v);
    Object.keys(refs.stepEls).forEach((id, i) => {
      const b = refs.stepEls[id];
      b.classList.toggle('done', ready[i]);
      b.classList.toggle('active', i === active);
      if (i === active) b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
      b.title = ready[i] ? '已完成' : (i === active ? '当前步骤' : '待完成');
    });
  }

  function cardHead(text, dot) {
    const head = h('div', 'rt-card-head');
    head.appendChild(h('h3', null, text));
    const d = h('span', 'rt-dot');
    head.appendChild(d);
    return { head, dot: d };
  }

  function buildServerCard() {
    const card = h('section', 'rt-card rt-server');
    refs.serverCard = card;
    const { head, dot } = cardHead('服务端运行环境', true);
    refs.serverDot = dot;
    card.appendChild(head);
    card.appendChild(h('div', 'rt-step-title', '1 · 导入并选择服务端运行库'));

    refs.pkgSel = h('select', 'rt-sel');
    refs.pkgSel.id = 'rt-server-pkg';
    refs.pkgSel.onchange = async () => {
      await save({ serverPackageId: refs.pkgSel.value });
      refreshEnv();
    };
    const pkgRow = h('div', 'rt-row');
    pkgRow.appendChild(h('span', 'rt-lab', '服务端包'));
    pkgRow.appendChild(refs.pkgSel);
    pkgRow.appendChild(btn('导入服务端…', 'xs', () => importPkg('server')));
    pkgRow.appendChild(btn('导入完整包…', 'xs ghost', importCombined));
    card.appendChild(pkgRow);

    refs.bundleRow = h('div', 'rt-row rt-bundle');
    refs.bundleRow.hidden = true;
    refs.bundleBtn = btn('一键导入内置运行库', 'xs primary', importBundled);
    refs.bundleInfo = h('span', 'rt-hint');
    refs.bundleRow.appendChild(refs.bundleBtn);
    refs.bundleRow.appendChild(refs.bundleInfo);
    card.appendChild(refs.bundleRow);
    card.appendChild(h('div', 'rt-step-title', '2 · 检查依赖与同步范围'));

    refs.port = input('rt-num', '自动');
    refs.port.type = 'number';
    refs.port.min = '1';
    refs.port.max = '65535';
    refs.port.onchange = () => {
      const v = Number(refs.port.value) || 0;
      save({ port: v, portMode: v ? 'fixed' : 'auto' });
    };
    refs.memory = input('rt-num');
    refs.memory.type = 'number';
    refs.memory.min = '512';
    refs.memory.max = '16384';
    refs.memory.step = '256';
    refs.memory.onchange = () => save({ memoryMb: Math.max(512, Number(refs.memory.value) || 2048) });
    const nums = h('div', 'rt-row');
    nums.appendChild(h('span', 'rt-lab', '端口'));
    nums.appendChild(refs.port);
    nums.appendChild(btn('自动', 'xs ghost', () => { refs.port.value = ''; save({ port: 0, portMode: 'auto' }); }));
    nums.appendChild(h('span', 'rt-lab rt-lab-inline', '内存'));
    nums.appendChild(refs.memory);
    nums.appendChild(h('span', 'rt-unit', 'MB'));
    card.appendChild(nums);

    /* 同步范围：默认 写项目配置 + 镜像共享服务端；config-only 只写项目配置 */
    refs.syncMode = h('select', 'rt-sel rt-sel-mini');
    refs.syncMode.id = 'rt-sync-mode';
    [['all', '配置+共享服务端'], ['config-only', '只写项目配置']].forEach(([v, n]) => {
      const o = h('option', null, n); o.value = v; refs.syncMode.appendChild(o);
    });
    refs.syncMode.onchange = () => save({ syncMode: refs.syncMode.value });
    refs.syncMode.title = '实时同步写到哪里。只写项目配置时共享服务端目录不会被改动，启动测试时仍会照常部署';
    const smRow = h('div', 'rt-row');
    smRow.appendChild(h('span', 'rt-lab', '同步范围'));
    smRow.appendChild(refs.syncMode);
    card.appendChild(smRow);

    refs.java = input('rt-path');
    refs.java.id = 'rt-java';
    refs.java.readOnly = true;
    refs.java.placeholder = '自动检测并匹配服务端所需版本';
    refs.javaDetect = btn('重新检测', 'xs ghost', refreshEnv);
    refs.javaPick = btn('选择…', 'xs ghost', async () => {
      const r = await api.pickFile('java');
      if (r.ok && r.path) { await save({ javaPath: r.path }); refreshEnv(); }
    });
    const javaRow = h('div', 'rt-row');
    javaRow.appendChild(h('span', 'rt-lab', 'Java'));
    javaRow.appendChild(refs.java);
    javaRow.appendChild(refs.javaDetect);
    javaRow.appendChild(refs.javaPick);
    card.appendChild(javaRow);

    refs.startFile = input('rt-path', '自动识别 start.bat / server.jar');
    refs.startFile.id = 'rt-start-file';
    refs.startFile.onchange = () => save({ startFile: refs.startFile.value.trim() });
    const sfRow = h('div', 'rt-row');
    sfRow.appendChild(h('span', 'rt-lab', '启动文件'));
    sfRow.appendChild(refs.startFile);
    card.appendChild(sfRow);

    const papiRow = h('div', 'rt-row');
    papiRow.appendChild(h('span', 'rt-lab', '变量源'));
    refs.papiInfo = h('span', 'rt-root-path', '检测中…');
    refs.papiInfo.id = 'rt-papi-info';
    refs.papiCheck = btn('检测', 'xs ghost', () => loadPapi(true));
    refs.papiInstall = btn('安装缺失', 'xs primary', installPapiMissing);
    papiRow.appendChild(refs.papiInfo);
    papiRow.appendChild(refs.papiCheck);
    papiRow.appendChild(refs.papiInstall);
    card.appendChild(papiRow);

    const rootRow = h('div', 'rt-row');
    rootRow.appendChild(h('span', 'rt-lab', '运行库'));
    refs.rootPath = h('span', 'rt-root-path', '读取中…');
    refs.rootBtn = btn('打开', 'xs ghost', openRoot);
    rootRow.appendChild(refs.rootPath);
    rootRow.appendChild(refs.rootBtn);
    card.appendChild(rootRow);
    card.appendChild(h('div', 'rt-step-title', '3 · 部署并启动测试'));

    refs.serverStatus = h('div', 'rt-status-line', '未启动');
    refs.serverStatus.id = 'rt-server-status';
    card.appendChild(refs.serverStatus);

    const acts = h('div', 'rt-actions');
    refs.startBtn = btn('启动测试', 'sm primary', startAll);
    refs.startBtn.id = 'rt-start';
    refs.stopBtn = btn('停止', 'sm', stopServer);
    refs.stopBtn.id = 'rt-stop';
    refs.restartBtn = btn('重启', 'sm', restartServer);
    refs.restartBtn.id = 'rt-restart';
    refs.reloadGuiBtn = btn('重载界面', 'sm', reloadGui);
    refs.reloadGuiBtn.id = 'rt-reload-gui';
    refs.instanceBtn = btn('服务端目录', 'sm ghost', openInstance);
    refs.instanceBtn.id = 'rt-instance';
    refs.projectBtn = btn('项目配置', 'sm ghost', openProjectConfig);
    refs.projectBtn.id = 'rt-project-config';
    refs.deployBtn = btn('部署当前项目', 'sm', deployAll);
    refs.deployBtn.id = 'rt-deploy';
    appendTipButton(acts, refs.startBtn, '按当前设置检查环境、部署项目并启动测试服务端；首次启动需先导入服务端包并同意 EULA');
    appendTipButton(acts, refs.stopBtn, '停止当前测试服务端；服务端未启动时不可用');
    appendTipButton(acts, refs.restartBtn, '停止后重新启动测试服务端；服务端未启动且没有启动错误时不可用');
    appendTipButton(acts, refs.reloadGuiBtn, '向服务端发送 /core reload，重新加载龙核配置；不会重启服务端，已打开的界面需关闭后重新进入');
    appendTipButton(acts, refs.deployBtn, '把当前项目的界面、共享槽位和材质写入运行库；服务端运行中也可部署，写入后点「重载界面」生效');
    appendTipButton(acts, refs.instanceBtn, '准备并打开当前项目的服务端实例目录，用于查看日志、插件和运行文件');
    appendTipButton(acts, refs.projectBtn, '打开当前项目在 runtime-data 下的配置目录，查看 Gui、SlotConfig、材质和备份');
    card.appendChild(acts);
    const maintenance = h('details', 'rt-maintenance');
    maintenance.appendChild(h('summary', null, '维护操作 · 会修改运行库文件'));
    const dangerActs = h('div', 'rt-actions');
    refs.resetBtn = btn('清空项目配置', 'sm danger', resetInstance);
    refs.resetBtn.id = 'rt-reset';
    refs.clearGuiBtn = btn('清空服务端Gui', 'sm danger', clearGuiNow);
    refs.clearGuiBtn.id = 'rt-clear-gui';
    appendTipButton(dangerActs, refs.resetBtn, '删除当前项目的测试用 Gui、SlotConfig、材质和备份；不会删除共享服务端、客户端和世界，需二次确认');
    appendTipButton(dangerActs, refs.clearGuiBtn, '清空共享服务端 DragonCore/Gui 中当前项目同步的界面；项目内配置保留，需二次确认');
    maintenance.appendChild(dangerActs);
    maintenance.appendChild(h('div', 'rt-hint', '这些操作只用于排错或重置测试环境。清空前会要求确认；日常编辑、部署和启动不需要进入这里。'));
    card.appendChild(maintenance);
    refs.syncLine = h('div', 'rt-hint', '实时同步：编辑后自动写入项目配置和共享服务端 Gui；不会自动 reload。改完点「重载界面」或重启服务端，再由你决定什么时候重新打开界面。');
    refs.syncLine.id = 'rt-sync-line';
    // 有文件变化时状态行会加 .rt-sync-link（可点），点开看本次同步的清单与行级差异
    refs.syncLine.onclick = () => openSyncDiff();
    card.appendChild(refs.syncLine);
    card.appendChild(h('div', 'rt-hint', '服务端/客户端只保留一份。共享服务端 Gui 只保留当前项目的子项目配置；默认配置和 SlotConfig 会自动备份/还原。'));
    return card;
  }

  function buildClientCard() {
    const card = h('section', 'rt-card rt-client');
    refs.clientCard = card;
    const { head, dot } = cardHead('客户端验证', true);
    refs.clientDot = dot;
    card.appendChild(head);
    card.appendChild(h('div', 'rt-step-title', '4 · 绑定客户端并进入游戏验证'));

    refs.clientPkgSel = h('select', 'rt-sel');
    refs.clientPkgSel.id = 'rt-client-pkg';
    refs.clientPkgSel.onchange = () => save({ clientPackageId: refs.clientPkgSel.value });
    refs.useClientPkg = btn('使用包内目录', 'xs ghost', () => {
      const p = st.packages.find((x) => x.id === refs.clientPkgSel.value && x.kind === 'client');
      if (!p || !p.meta) { toast('这个客户端包里没有识别到游戏目录', 'err'); return; }
      save({
        clientPackageId: p.id,
        gameDir: p.meta.clientGameDir || '',
        textureDir: p.meta.clientTextureDir || '',
        launcherPath: p.meta.launcherPath || refs.launcher.value || ''
      });
      paintConfig();
      toast('已套用客户端包目录', 'ok');
    });
    const cpRow = h('div', 'rt-row');
    cpRow.appendChild(h('span', 'rt-lab', '客户端包'));
    cpRow.appendChild(refs.clientPkgSel);
    cpRow.appendChild(btn('导入客户端…', 'xs', () => importPkg('client')));
    cpRow.appendChild(refs.useClientPkg);
    card.appendChild(cpRow);

    refs.launcherType = h('select', 'rt-sel rt-sel-mini');
    refs.launcherType.id = 'rt-launcher-type';
    [['auto', '自动'], ['pcl', 'PCL'], ['hmcl', 'HMCL'], ['custom', '自定义']].forEach(([v, n]) => {
      const o = h('option', null, n); o.value = v; refs.launcherType.appendChild(o);
    });
    refs.launcherType.onchange = () => save({ launcherType: refs.launcherType.value });
    refs.launcher = input('rt-path', 'PCL.exe / HMCL.exe / HMCL.jar');
    refs.launcher.id = 'rt-launcher';
    refs.launcher.onchange = () => save({ launcherPath: refs.launcher.value.trim(), gameDir: '', textureDir: '' });
    const lRow = h('div', 'rt-row');
    lRow.appendChild(h('span', 'rt-lab', '启动器'));
    lRow.appendChild(refs.launcherType);
    lRow.appendChild(refs.launcher);
    lRow.appendChild(btn('扫描', 'xs ghost', scanLaunchers));
    lRow.appendChild(btn('选择…', 'xs ghost', pickLauncher));
    card.appendChild(lRow);

    refs.gameDir = input('rt-path');
    refs.gameDir.id = 'rt-game-dir';
    refs.gameDir.readOnly = true;
    refs.textureDir = input('rt-path');
    refs.textureDir.id = 'rt-texture-dir';
    refs.textureDir.readOnly = true;
    const gRow = h('div', 'rt-row');
    gRow.appendChild(h('span', 'rt-lab', '游戏目录'));
    gRow.appendChild(refs.gameDir);
    gRow.appendChild(btn('选择…', 'xs ghost', pickGameDir));
    card.appendChild(gRow);
    const tRow = h('div', 'rt-row');
    tRow.appendChild(h('span', 'rt-lab', '龙核材质'));
    tRow.appendChild(refs.textureDir);
    tRow.appendChild(btn('选择…', 'xs ghost', pickTextureDir));
    card.appendChild(tRow);

    /* 材质实时同步开关：编辑后自动把项目引用到的贴图/字体写进上面绑定的材质目录 */
    refs.texSync = h('input');
    refs.texSync.type = 'checkbox';
    refs.texSync.id = 'rt-tex-sync';
    refs.texSync.onchange = () => save({ clientTextureSync: refs.texSync.checked });
    const tsLabel = h('label', 'chk');
    tsLabel.appendChild(refs.texSync);
    tsLabel.appendChild(document.createTextNode(' 材质实时同步（写完游戏内按 O+P 重载）'));
    const tsRow = h('div', 'rt-row');
    tsRow.appendChild(tsLabel);
    card.appendChild(tsRow);

    refs.player = input('rt-in');
    refs.player.id = 'rt-player';
    refs.player.placeholder = 'Steve';
    refs.player.onchange = () => save({ playerName: refs.player.value.trim() || 'Steve' });
    const pRow = h('div', 'rt-row');
    pRow.appendChild(h('span', 'rt-lab', '玩家名'));
    pRow.appendChild(refs.player);
    pRow.appendChild(btn('复制 opengui', 'xs ghost', copyOpengui));
    card.appendChild(pRow);

    refs.clientStatus = h('div', 'rt-status-line', '未绑定启动器 / 材质目录');
    refs.clientStatus.id = 'rt-client-status';
    card.appendChild(refs.clientStatus);

    const acts = h('div', 'rt-actions');
    refs.clientConsoleBtn = btn('Java 控制台：隐藏', 'sm ghost', async () => {
      const visible = !(st.cfg && st.cfg.clientConsoleVisible === true);
      await save({ clientConsoleVisible: visible });
      paintConfig();
      toast(visible ? '下次启动客户端将显示 Java 控制台' : '下次启动客户端将隐藏 Java 控制台，日志仍显示在编辑器', 'ok');
    });
    refs.clientConsoleBtn.id = 'rt-client-console';
    refs.clientConsoleBtn.title = '下次直接启动客户端时生效；隐藏模式使用 javaw，显示模式打开独立 Java 控制台';
    refs.directBtn = btn('直接启动客户端', 'sm primary', launchClient);
    refs.directBtn.id = 'rt-launch-client';
    refs.launchBtn = btn('打开启动器', 'sm', openLauncher);
    refs.addrBtn = btn('复制服务器地址', 'sm', copyAddress);
    refs.texBtn = btn('打开材质目录', 'sm ghost', openTextureDir);
    appendTipButton(acts, refs.clientConsoleBtn, refs.clientConsoleBtn.title);
    acts.appendChild(refs.directBtn);
    acts.appendChild(refs.launchBtn);
    acts.appendChild(refs.addrBtn);
    acts.appendChild(refs.texBtn);
    card.appendChild(acts);
    card.appendChild(h('div', 'rt-hint', '「直接启动客户端」不用 PCL/HMCL：填玩家名后离线启动，客户端语言自动设为中文；服务端已启动时会自动进服，没启动就在多人游戏里连接 127.0.0.1:端口。也可以继续用 PCL/HMCL 手动登录；1.12.2 客户端需要 Java 8。'));
    return card;
  }

  function buildConsole() {
    const box = h('section', 'rt-console');
    refs.console = box;
    box.appendChild(h('div', 'rt-step-title', '5 · 查看日志、定位失败原因'));
    const tabs = h('div', 'rt-tabs');
    refs.tabConsole = btn('服务端控制台', 'xs on', () => setTab('console'));
    refs.tabClient = btn('客户端日志', 'xs ghost', () => setTab('client'));
    refs.tabDeploy = btn('部署记录', 'xs ghost', () => setTab('deploy'));
    tabs.appendChild(refs.tabConsole);
    tabs.appendChild(refs.tabClient);
    tabs.appendChild(refs.tabDeploy);
    /* v1.0.0 F-03：环境体检 / 部署时间线 */
    tabs.appendChild(btn('环境体检', 'xs ghost', healthDialog));
    tabs.appendChild(btn('部署时间线', 'xs ghost', deployTimelineDialog));
    // 部署产生备份时显示：一键打开资源管理器对应位置
    refs.backupBtn = btn('打开备份目录', 'xs ghost', openBackupDir);
    refs.backupBtn.style.display = 'none';
    tabs.appendChild(refs.backupBtn);
    // 簇12：文件历史（同步/部署覆盖前的留档查看与恢复）
    refs.histBtn = btn('文件历史', 'xs ghost', openFileHistory);
    tabs.appendChild(refs.histBtn);
    const spacer = h('span', 'rt-sp');
    tabs.appendChild(spacer);
    tabs.appendChild(btn('清空日志', 'xs ghost', clearLogs));
    box.appendChild(tabs);

    refs.log = h('pre', 'rt-log');
    refs.log.id = 'rt-log';
    box.appendChild(refs.log);
    /* v1.0.0 F-03：客户端日志搜索 / 级别过滤 / 复制最近 200 行 / 导出 */
    refs.clientTools = h('div', 'rt-log-tools');
    refs.clientTools.hidden = true;
    const logQ = input('rt-log-q', '搜索客户端日志…');
    logQ.id = 'rt-log-q';
    logQ.oninput = () => { st.clientQuery = logQ.value.trim(); if (st.tab === 'client') paintLogs(); };
    const lvlSel = h('select', 'select sm rt-log-lvl');
    [['all', '全部级别'], ['err', '只看 ERROR'], ['warn', '只看 WARN']].forEach(([v, n]) => {
      const o = document.createElement('option'); o.value = v; o.textContent = n; lvlSel.appendChild(o);
    });
    lvlSel.onchange = () => { st.clientLevel = lvlSel.value; if (st.tab === 'client') paintLogs(); };
    const copyRecent = btn('复制最近 200 行', 'xs ghost', async () => {
      const lines = String(st.clientLog || '').split('\n').slice(-200).join('\n');
      if (!lines.trim()) { toast('还没有客户端日志', 'err'); return; }
      try { await navigator.clipboard.writeText(lines); toast('已复制最近 200 行日志', 'ok'); }
      catch (e) { toast('复制失败：' + errText(e), 'err'); }
    });
    const exportLog = btn('导出日志', 'xs ghost', async () => {
      const text = String(st.clientLog || '');
      if (!text.trim()) { toast('还没有客户端日志', 'err'); return; }
      const name = '客户端日志-' + new Date().toISOString().slice(0, 10) + '.log';
      if (api && api.saveFile) {
        const r = await api.saveFile({ title: '导出客户端日志', defaultPath: name, content: text, filters: [{ name: '日志文件', extensions: ['log', 'txt'] }] });
        if (r && r.ok) toast('客户端日志已导出：' + r.path, 'ok');
        else if (r && r.error) toast('导出失败：' + r.error, 'err');
        return;
      }
      if (DC.io && DC.io.download) { DC.io.download(name, new Blob([text], { type: 'text/plain;charset=utf-8' })); toast('客户端日志已下载：' + name, 'ok'); }
    });
    refs.clientTools.appendChild(logQ);
    refs.clientTools.appendChild(lvlSel);
    refs.clientTools.appendChild(btn('清空筛选', 'xs ghost', () => { logQ.value = ''; lvlSel.value = 'all'; st.clientQuery = ''; st.clientLevel = 'all'; if (st.tab === 'client') paintLogs(); }));
    refs.clientTools.appendChild(copyRecent);
    refs.clientTools.appendChild(exportLog);
    box.appendChild(refs.clientTools);

    const cmd = h('div', 'rt-cmd-wrap');
    // 簇13：常用指令收藏 chips（点击回填，✕ 移除）
    refs.cmdFavs = h('div', 'rt-cmd-favs');
    refs.cmdFavs.style.display = 'none';
    cmd.appendChild(refs.cmdFavs);
    const cmdRow = h('div', 'rt-cmd');
    refs.cmd = input('rt-cmd-inp', '输入服务端指令（↑/↓ 查看历史），如 stop / reload / core opengui Steve 背包');
    refs.cmd.id = 'rt-cmd';
    refs.cmd.onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); sendCmd(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); moveCmdHistory(-1); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); moveCmdHistory(1); }
    };
    refs.send = btn('发送', 'sm primary', sendCmd);
    refs.histBtn2 = btn('历史', 'sm ghost', openCmdHistory);
    refs.histBtn2.title = '指令历史（可搜索）与常用收藏管理';
    cmdRow.appendChild(refs.cmd);
    cmdRow.appendChild(refs.send);
    cmdRow.appendChild(refs.histBtn2);
    cmd.appendChild(cmdRow);
    box.appendChild(cmd);
    paintCmdFavs();
    return box;
  }

  /* ---------------- 数据刷新 ---------------- */
  function setTab(tab) {
    st.tab = tab;
    refs.tabConsole.classList.toggle('on', tab === 'console');
    refs.tabClient.classList.toggle('on', tab === 'client');
    refs.tabDeploy.classList.toggle('on', tab === 'deploy');
    refs.tabConsole.classList.toggle('ghost', tab !== 'console');
    refs.tabClient.classList.toggle('ghost', tab !== 'client');
    refs.tabDeploy.classList.toggle('ghost', tab !== 'deploy');
    if (refs.clientTools) refs.clientTools.hidden = tab !== 'client';
    if (tab === 'client') startClientLogTimer();
    else stopClientLogTimer();
    paintLogs();
  }

  function paintProject() {
    if (!refs.log) return;
    const p = (DC.projects && DC.projects.active && DC.projects.active()) || S.project || null;
    document.getElementById('rt-project').textContent = p ? '· ' + (p.name || '未命名项目') : '· 未打开项目';
  }

  function paintPackages() {
    if (!refs.pkgSel) return;
    const fill = (sel, kind, cur) => {
      sel.innerHTML = '';
      const none = h('option', null, kind === 'server' ? '未选择服务端包' : '不使用客户端包');
      none.value = '';
      sel.appendChild(none);
      st.packages.filter((p) => p.kind === kind).forEach((p) => {
        const o = h('option', null, p.name + ' · ' + (p.meta && p.meta.startFile ? p.meta.startFile : p.kind));
        o.value = p.id;
        sel.appendChild(o);
      });
      sel.value = cur || '';
      if (sel.value !== (cur || '')) sel.value = '';
    };
    fill(refs.pkgSel, 'server', st.cfg && st.cfg.serverPackageId);
    fill(refs.clientPkgSel, 'client', st.cfg && st.cfg.clientPackageId);
    if (refs.useClientPkg) refs.useClientPkg.disabled = !refs.clientPkgSel.value;
  }

  function paintConfig() {
    if (!st.cfg || !refs.pkgSel) return;
    const c = st.cfg;
    paintPackages();
    refs.port.value = c.port ? String(c.port) : '';
    refs.memory.value = String(c.memoryMb || 2048);
    refs.startFile.value = c.startFile || '';
    const sp = st.packages.find((p) => p.id === c.serverPackageId && p.kind === 'server');
    refs.startFile.placeholder = '自动：' + ((sp && sp.meta && sp.meta.startFile) || 'start.bat / server.jar');
    refs.launcherType.value = c.launcherType || 'auto';
    if (refs.syncMode) refs.syncMode.value = c.syncMode === 'config-only' ? 'config-only' : 'all';
    refs.launcher.value = c.launcherPath || '';
    refs.gameDir.value = c.gameDir || '';
    refs.textureDir.value = c.textureDir || '';
    if (refs.texSync) refs.texSync.checked = c.clientTextureSync === true;
    if (refs.clientConsoleBtn) {
      const visible = c.clientConsoleVisible === true;
      refs.clientConsoleBtn.textContent = visible ? 'Java 控制台：显示' : 'Java 控制台：隐藏';
      refs.clientConsoleBtn.classList.toggle('on', visible);
    }
    refs.player.value = c.playerName || 'Steve';
    refs.java.value = (st.env && st.env.java && st.env.java.path) || c.javaPath || '';
    refs.java.title = refs.java.value || '未检测到 Java';
    if (refs.useClientPkg) refs.useClientPkg.disabled = !c.clientPackageId;
    paintProject();
    paintStatus();
    paintBundled();
    paintRoot();
  }

  function paintRoot() {
    if (!refs.rootPath) return;
    const label = st.rootMode === 'portable' ? '程序目录'
      : st.rootMode === 'userdata' ? '用户目录' : '运行库';
    refs.rootPath.textContent = st.root ? label + '：' + st.root : '读取中…';
    refs.rootPath.title = st.root || '';
    if (refs.rootBtn) refs.rootBtn.disabled = !st.root;
  }

  async function openRoot() {
    if (!st.root) return;
    const r = await api.openPath(st.root);
    if (r && !r.ok) toast(r.error || '运行库目录打不开', 'err');
  }

  function paintBundled() {
    if (!refs.bundleRow) return;
    const b = st.bundled;
    const hasServer = st.packages.some((p) => p.kind === 'server');
    const hasClient = st.packages.some((p) => p.kind === 'client');
    const show = !!(b && b.files && b.files.length) && (!hasServer || !hasClient);
    refs.bundleRow.hidden = !show;
    if (show) {
      refs.bundleInfo.textContent = '完整版自带：' + b.files.join('、');
      refs.bundleInfo.title = b.dir || '';
    }
  }

  function paintEnv() {
    if (!st.env) return;
    const java = st.env.java || {};
    const c = st.cfg || {};
    if (java.path) refs.java.value = java.path;
    else if (c.javaPath) refs.java.value = c.javaPath;
    refs.java.title = refs.java.value || '未检测到 Java';
    const n = (st.env.launchers || []).length;
    if (n && !refs.launcher.value) {
      refs.launcher.placeholder = '已发现 ' + n + ' 个启动器，点「扫描」选择';
    }
    const need = java.need || 0;
    if (java.ok) refs.javaDetect.textContent = 'Java ' + (java.version || '') + (need ? ' · 需要 ' + need : '');
    else refs.javaDetect.textContent = need ? '需要 Java ' + need + '（未找到）' : '未检测到 Java';
    refs.javaDetect.classList.toggle('warn', !java.ok);
    if (java.script) {
      refs.memory.disabled = true;
      refs.memory.title = java.xmxMb ? '由启动脚本的 -Xmx 控制' : '由启动脚本控制';
      if (java.xmxMb) refs.memory.value = String(java.xmxMb);
    } else {
      refs.memory.disabled = false;
      refs.memory.title = '';
    }
  }

  function paintStatus() {
    if (!refs.serverChip) return;
    const s = st.server || {};
    const c = st.cfg || {};
    const running = !!s.running;
    refs.serverChip.textContent = running
      ? (s.ready ? '服务端已就绪 · ' + s.port : '服务端启动中 · ' + s.port)
      : '服务端未启动';
    refs.serverChip.classList.toggle('ok', running && s.ready);
    refs.serverChip.classList.toggle('warn', running && !s.ready);
    refs.serverDot.classList.toggle('ok', running && s.ready);
    refs.serverDot.classList.toggle('warn', running && !s.ready);
    refs.serverDot.classList.toggle('err', !running && !!s.error);

    const bound = !!(c.launcherPath || (st.env && st.env.launchers && st.env.launchers.length)) && !!c.textureDir;
    const pkgClient = st.packages.find((p) => p.kind === 'client' && p.id === c.clientPackageId);
    const directReady = !!(c.gameDir || (pkgClient && pkgClient.meta && pkgClient.meta.clientGameDir));
    const cr = !!(st.client && st.client.running);
    refs.clientChip.textContent = cr
      ? ('客户端运行中 · ' + (st.client.playerName || '离线'))
      : (directReady ? '客户端可直启' : (bound ? '客户端已绑定' : '客户端未绑定'));
    refs.clientChip.classList.toggle('ok', cr || directReady || bound);
    refs.clientChip.classList.toggle('warn', !cr && !directReady && !bound);
    refs.clientDot.classList.toggle('ok', cr || directReady || bound);
    refs.clientDot.classList.toggle('warn', !cr && !directReady && !bound);
    refs.clientDot.classList.toggle('err', !cr && !!(st.client && st.client.error));

    refs.serverStatus.textContent = running
      ? ('运行中 · 端口 ' + s.port + ' · PID ' + (s.pid || '-') + (s.ready ? ' · 已就绪' : ' · 等待启动') + (s.error ? ' · ' + s.error : ''))
      : (s.error ? '已停止 · ' + s.error : '未启动');
    const short = (p) => {
      const parts = String(p || '').split(/[\\/]/).filter(Boolean);
      return parts.length <= 2 ? String(p || '') : parts.slice(-2).join('\\');
    };
    // 簇11：非 1.12.2 客户端提示自动进服未验证（不阻止启动）
    const verHint = (st.env && st.env.clientVersion && st.env.clientVersion !== '1.12.2')
      ? ' · 客户端版本 ' + st.env.clientVersion + '：自动进服未在此版本验证（DCAutoJoin 按 1.12.2 调试），进不去就手动多人游戏连接'
      : '';
    if (cr) {
      refs.clientStatus.textContent = '离线客户端运行中 · 玩家 ' + (st.client.playerName || '')
        + ' · PID ' + (st.client.pid || '-')
        + (st.client.autoJoin ? ' · 自动进服 127.0.0.1:' + st.client.port
          : (st.client.port ? ' · 服务端端口 ' + st.client.port : ' · 服务端未启动'))
        + verHint;
    } else {
      refs.clientStatus.textContent = directReady
        ? ('游戏目录：' + short(c.gameDir || (pkgClient && pkgClient.meta && pkgClient.meta.clientGameDir))
          + ' · 材质：' + short(c.textureDir || (pkgClient && pkgClient.meta && pkgClient.meta.clientTextureDir) || '未设置') + verHint)
        : (bound
          ? ('启动器：' + short(c.launcherPath || '自动检测') + ' · 材质：' + short(c.textureDir) + verHint)
          : (st.client && st.client.error ? st.client.error : '未绑定客户端目录 / 启动器'));
    }
    refs.clientStatus.title = [c.launcherPath, c.gameDir, c.textureDir, st.client && st.client.logPath].filter(Boolean).join('\n');

    refs.startBtn.disabled = st.busy || running;
    refs.stopBtn.disabled = !running;
    refs.restartBtn.disabled = !running && !s.error;
    refs.addrBtn.disabled = !running;
    if (refs.directBtn) {
      refs.directBtn.textContent = cr ? '关闭客户端' : '直接启动客户端';
      refs.directBtn.classList.toggle('primary', !cr);
      refs.directBtn.disabled = st.busy;
    }
    if (refs.clientConsoleBtn) {
      refs.clientConsoleBtn.disabled = cr;
      refs.clientConsoleBtn.title = cr
        ? '客户端运行中不能切换；请先关闭客户端，再选择下次启动是否显示控制台'
        : '下次直接启动客户端时生效；隐藏模式使用 javaw，显示模式打开独立 Java 控制台';
      if (refs.clientConsoleBtn.parentElement) refs.clientConsoleBtn.parentElement.dataset.tip = refs.clientConsoleBtn.title;
    }

    const top = document.getElementById('btn-sim');
    if (top) top.classList.toggle('is-running', running);
    paintSteps();
  }

  function paintLogs() {
    if (!refs.log) return;
    if (st.tab === 'deploy') {
      if (refs.backupBtn) refs.backupBtn.style.display = (st.deploy && st.deploy.backupDir) ? '' : 'none';
      refs.log.textContent = deployText();
      return;
    }
    if (st.tab === 'client') {
      paintClientLog(st.clientLog);
      refs.log.scrollTop = refs.log.scrollHeight;
      return;
    }
    refs.log.innerHTML = '';
    logEls = 0;
    st.logs.forEach((it) => appendOne(it, true));
    scrollLog();
  }

  /* v1.0.0：客户端日志按级别着色；textContent 与原始文本保持完全一致（便于复制与测试） */
  const CLIENT_LOG_EMPTY = '还没有客户端日志。直接启动客户端，或打开启动器开始游戏后，这里会显示 Java / 游戏输出。';
  const CLIENT_LOG_NO_MATCH = '没有匹配当前搜索 / 级别筛选的日志行。';
  function filterClientLines(text) {
    let lines = String(text || '').split('\n');
    if (st.clientQuery) {
      const q = String(st.clientQuery).toLowerCase();
      lines = lines.filter((l) => l.toLowerCase().indexOf(q) >= 0);
    }
    if (st.clientLevel === 'err') lines = lines.filter((l) => /ERROR|Exception|FATAL|严重|错误/.test(l));
    else if (st.clientLevel === 'warn') lines = lines.filter((l) => /WARN|警告/.test(l));
    return lines;
  }
  function paintClientLog(text) {
    const pre = refs.log;
    if (!pre) return;
    if (!text) { pre.textContent = CLIENT_LOG_EMPTY; return; }
    const filtered = !!(st.clientQuery || st.clientLevel !== 'all');
    const lines = filterClientLines(text);
    if (!lines.length) { pre.textContent = CLIENT_LOG_NO_MATCH; return; }
    const rawLines = filtered ? null : String(text).split('\n');
    const frag = document.createDocumentFragment();
    lines.forEach((line, i) => {
      let cls = 'rt-log-line';
      if (/^\s*(ERROR|Exception|Caused by|FATAL)|\[(ERROR|FATAL)\]|严重|错误|\bat [\w$.]+\(/.test(line)) cls += ' is-err';
      else if (/^\s*WARN|\[WARN\]|警告/.test(line)) cls += ' is-warn';
      const span = document.createElement('span');
      span.className = cls;
      span.textContent = line;
      frag.appendChild(span);
      if (i < lines.length - 1) frag.appendChild(document.createTextNode('\n'));
    });
    pre.innerHTML = '';
    pre.appendChild(frag);
    if (rawLines === null) {
      // 筛选模式：不自动滚动，保留用户查看位置
    }
  }

  /* ---------------- 离线直启客户端 ---------------- */
  function appendClientLines(lines) {
    if (!lines || !lines.length) return;
    const text = lines.map((item) => String(item.text || '')).join('\n');
    st.clientLog = (st.clientLog ? st.clientLog + '\n' : '') + text;
    const parts = st.clientLog.split('\n');
    if (parts.length > 1400) st.clientLog = parts.slice(-1400).join('\n');
    if (st.tab === 'client' && st.open) paintLogs();
  }

  async function loadClientLog() {
    if (!api || !api.clientLog) return;
    const epoch = st.clientLogEpoch;
    try {
      const r = await api.clientLog(400);
      if (epoch !== st.clientLogEpoch) return;
      if (r && r.ok) {
        st.clientLog = r.text || '';
        if (st.tab === 'client' && refs.log) {
          paintClientLog(st.clientLog);
          refs.log.scrollTop = refs.log.scrollHeight;
        }
      } else if (r && r.error) {
        diagOnce('client-log', 'runtime', '读取客户端日志失败：' + r.error);
      }
    } catch (e) { diagOnce('client-log', 'runtime', '读取客户端日志失败：' + errText(e), e); }
  }

  function startClientLogTimer() {
    stopClientLogTimer();
    loadClientLog();
    if (st.client && (st.client.running || st.client.watching)) {
      st.clientLogTimer = setInterval(loadClientLog, 1500);
    }
  }

  function stopClientLogTimer() {
    if (st.clientLogTimer) { clearInterval(st.clientLogTimer); st.clientLogTimer = 0; }
  }

  async function launchClient() {
    if (st.busy || !api || !api.launchClient) return;
    if (st.client && st.client.running) {
      st.busy = true;
      paintStatus();
      try {
        const r = await api.stopClient();
        if (!r || !r.ok) {
          const msg = (r && r.error) || '关闭客户端失败';
          diag('runtime', msg);
          toast(msg, 'err');
        } else {
          st.client = Object.assign({}, st.client, { running: false, error: '' });
          paintStatus();
          toast('已关闭客户端', 'ok');
        }
      } catch (e) {
        const msg = '关闭客户端失败：' + errText(e);
        diag('runtime', msg, e);
        toast(msg, 'err');
      } finally {
        st.busy = false;
        paintStatus();
      }
      return;
    }
    const name = String((refs.player && refs.player.value) || '').trim() || 'Steve';
    if (refs.player) refs.player.value = name;
    await save({ playerName: name });
    st.busy = true;
    paintStatus();
    try {
      const r = await api.launchClient(projectId(), {
        playerName: name,
        showConsole: !!(st.cfg && st.cfg.clientConsoleVisible === true)
      });
      if (!r || !r.ok) {
        const msg = (r && r.error) || '客户端启动失败';
        diag('runtime', msg);
        toast(msg, 'err');
        if (r && r.client) { st.client = r.client; paintStatus(); }
        return;
      }
      st.client = r.client || st.client;
      paintStatus();
      toast('客户端已启动（离线）· 玩家名 ' + name
        + (r.client && r.client.autoJoin ? ' · 自动进服 127.0.0.1:' + r.client.port
          : (r.client && r.client.port ? ' · 服务端端口 ' + r.client.port : '')), 'ok');
      setTimeout(() => { setTab('client'); }, 900);
    } catch (e) {
      const msg = '客户端启动失败：' + errText(e);
      diag('runtime', msg, e);
      toast(msg, 'err');
    } finally {
      st.busy = false;
      paintStatus();
    }
  }

  async function openBackupDir() {
    const dir = st.deploy && st.deploy.backupDir;
    if (!dir) { toast('还没有部署备份（改动文件才产生备份）', 'err'); return; }
    try {
      if (api && api.openPath) await api.openPath(dir);
      else toast('桌面版才能打开系统目录', 'err');
    } catch (e) { diag('runtime', '打开目录失败：' + errText(e), e); toast('打开失败：' + errText(e), 'err'); }
  }

  function deployText() {
    const r = st.deploy;
    if (!r) return '还没有部署记录。\n\n点「部署当前项目」或直接「启动测试」，会把当前项目的 Gui/*.yml、SlotConfig.yml 和材质保存到项目配置，并复制进共享服务端/客户端。';
    const L = [];
    L.push('部署完成 · ' + new Date(r.at || Date.now()).toLocaleString());
    L.push('共享写入 ' + (r.written || 0) + ' · 项目配置 ' + (r.projectWritten || 0)
      + ' · 跳过 ' + (r.skipped || 0) + ' · 备份 ' + (r.backups || 0) + ' · 失败 ' + ((r.failed || []).length));
    if (r.bytes) L.push('写入大小 ' + (r.bytes / 1024).toFixed(1) + ' KB');
    if (r.backupDir) L.push('备份目录：' + r.backupDir);
    const serverFiles = (r.files || []).filter((f) => f.kind === 'server');
    if (serverFiles.length) {
      L.push('');
      L.push('服务端写入（plugins/DragonCore/）：');
      serverFiles.slice(-20).forEach((f) => {
        const kb = f.size !== undefined ? (f.size / 1024).toFixed(1) + ' KB' : '大小未知';
        const mark = f.changed === 'new' ? '新' : f.changed === 'updated' ? '更新' : '';
        L.push('· ' + String(f.rel).replace(/^plugins\/DragonCore\//, '') + (mark ? '（' + mark : '（') + kb + '）');
      });
    }
    if (r.failed && r.failed.length) {
      L.push('');
      L.push('失败文件：');
      r.failed.forEach((f) => L.push('· ' + f.name + ' —— ' + f.error));
    }
    return L.join('\n');
  }

  function appendOne(item, quiet) {
    if (!refs.log) return;
    const line = h('div', 'rt-line' + (item.stream ? ' ' + item.stream : ''));
    const t = new Date(item.t || Date.now());
    const hh = String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0') + ':' + String(t.getSeconds()).padStart(2, '0');
    line.textContent = '[' + hh + '] ' + String(item.text || '');
    refs.log.appendChild(line);
    logEls++;
    if (logEls > 1400) {
      const first = refs.log.firstChild;
      if (first) first.remove();
      logEls--;
    }
    if (!quiet) scrollLog();
  }

  function scrollLog() {
    if (!refs.log) return;
    refs.log.scrollTop = refs.log.scrollHeight;
  }

  function appendLines(lines) {
    if (!lines || !lines.length) return;
    st.logs = st.logs.concat(lines);
    if (st.logs.length > 1400) st.logs = st.logs.slice(-1400);
    if (st.tab !== 'console' || !st.open) return;
    lines.forEach((it) => appendOne(it, true));
    scrollLog();
  }

  /* ---------------- 操作 ---------------- */
  async function save(patch) {
    const prevCfg = st.cfg;
    const pid = st.projectId;
    const token = ++configSaveToken;
    st.cfg = Object.assign({}, st.cfg || {}, patch);
    if (!pid) {
      st.cfg = prevCfg;
      const msg = '保存失败：未打开项目';
      diag('runtime-config', msg);
      toast(msg, 'err');
      return;
    }
    try {
      const r = await api.saveProject(pid, patch);
      if (!r || !r.ok) throw new Error((r && r.error) || '未知错误');
      if (st.projectId !== pid || token !== configSaveToken) return;
      if (r.config) st.cfg = r.config;
      paintConfig();
    } catch (e) {
      if (st.projectId === pid && token === configSaveToken) {
        st.cfg = prevCfg;
        paintConfig();
      }
      toast('保存失败：' + e.message, 'err');
      diag('runtime-config', '测试运行配置保存失败：' + errText(e), e);
    }
  }

  async function refreshEnv(requestToken) {
    const pid = st.projectId;
    if (!pid) return;
    try {
      const r = await api.env(pid);
      if (st.projectId !== pid || projectId() !== pid
        || (requestToken !== undefined && requestToken !== refreshToken)) return;
      if (r && r.ok) { st.env = r; if (r.config) st.cfg = r.config; paintConfig(); paintEnv(); }
      else if (r && r.error) throw new Error(r.error);
    } catch (e) {
      const msg = '运行环境配置刷新失败：' + errText(e);
      diag('runtime-config', msg, e);
      if (st.open) toast(msg, 'err');
    }
  }

  async function refreshStatus() {
    if (!st.open || !api) return;
    try {
      const r = await api.status();
      if (r && r.ok) {
        st.packages = r.packages || st.packages;
        st.server = r.server || st.server;
        st.client = r.client || st.client;
        st.root = r.root || st.root;
        st.rootMode = r.rootMode || st.rootMode;
        paintPackages();
        paintStatus();
        paintRoot();
      } else if (r && r.error) throw new Error(r.error);
    } catch (e) { diagOnce('status', 'runtime', '测试运行状态刷新失败：' + errText(e), e); }
  }

  async function refreshAll() {
    const token = ++refreshToken;
    if (!api) return;
    const pid = projectId();
    st.projectId = pid;
    if (!pid) {
      paintProject();
      return;
    }
    const isCurrent = () => token === refreshToken && pid === st.projectId && pid === projectId();
    try {
      const [status, proj, logs, bundled] = await Promise.all([
        api.status(),
        api.loadProject(pid),
        api.logs(600),
        api.bundled ? api.bundled() : Promise.resolve(null)
      ]);
      if (!isCurrent()) return;
      if (status && status.ok) {
        st.packages = status.packages || [];
        st.server = status.server || st.server;
        st.client = status.client || st.client;
        st.root = status.root || st.root;
        st.rootMode = status.rootMode || st.rootMode;
        paintRoot();
      }
      if (proj && proj.ok) {
        st.cfg = proj.config;
        st.packages = proj.packages || st.packages;
      }
      if (logs && logs.ok) {
        st.logs = logs.lines || [];
        paintLogs();
      }
      if (bundled && bundled.ok) st.bundled = bundled;
      else if (bundled && !bundled.ok && bundled.error) diagOnce('bundled', 'runtime', '内置运行库信息读取失败：' + errText(bundled.error));
      if (status && !status.ok && status.error) throw new Error(status.error);
      if (proj && !proj.ok && proj.error) throw new Error(proj.error);
      if (logs && !logs.ok && logs.error) throw new Error(logs.error);
    } catch (e) {
      const msg = '测试运行配置刷新失败：' + errText(e);
      diag('runtime-config', msg, e);
      if (st.open) toast(msg, 'err');
    }
    if (!isCurrent()) return;
    paintConfig();
    paintEnv();
    paintStatus();
    refreshEnv(token);
    loadPapi(false, token);
  }

  async function importPkg(kind) {
    try {
      const r = await withImportModal(kind === 'server' ? '导入服务端包' : '导入客户端包', () => api.importPackage(kind));
      if (!r || r.canceled) return;
      if (!r.ok) {
        const msg = '导入失败：' + (r.error || '未知错误');
        diag('runtime', msg);
        toast(msg, 'err');
        return;
      }
      const patch = kind === 'server' ? { serverPackageId: r.package.id } : { clientPackageId: r.package.id };
      await save(patch);
      await refreshStatus();
      paintConfig();
      toast('已导入' + (kind === 'server' ? '服务端' : '客户端') + '：' + r.package.name, 'ok');
    } catch (e) { diag('runtime', '导入运行库失败：' + errText(e), e); toast('导入失败：' + errText(e), 'err'); }
  }

  async function importCombined() {
    try {
      const r = await withImportModal('导入完整包', () => api.importCombined());
      if (!r || r.canceled) return;
      if (!r.ok) {
        const msg = '导入失败：' + (r.error || '未知错误');
        diag('runtime', msg);
        toast(msg, 'err');
        return;
      }
      const patch = {};
      if (r.server) patch.serverPackageId = r.server.id;
      if (r.client) patch.clientPackageId = r.client.id;
      if (Object.keys(patch).length) await save(patch);
      await refreshStatus();
      paintConfig();
      const names = [];
      if (r.server) names.push('服务端');
      if (r.client) names.push('客户端');
      toast('完整包已导入：' + (names.join(' + ') || '未识别到子包'), names.length ? 'ok' : 'err');
    } catch (e) { diag('runtime', '导入运行库失败：' + errText(e), e); toast('导入失败：' + errText(e), 'err'); }
  }

  async function importBundled() {
    if (!api.importBundled) return;
    try {
      const r = await withImportModal('导入内置运行库', () => api.importBundled());
      if (!r || !r.ok) {
        const msg = '导入内置运行库失败：' + ((r && r.error) || '未知错误');
        diag('runtime', msg);
        toast(msg, 'err');
        return;
      }
      const patch = {};
      if (r.server) patch.serverPackageId = r.server.id;
      if (r.client) patch.clientPackageId = r.client.id;
      if (Object.keys(patch).length) await save(patch);
      await refreshStatus();
      paintConfig();
      paintBundled();
      toast('内置运行库已导入', 'ok');
    } catch (e) { diag('runtime', '导入内置运行库失败：' + errText(e), e); toast('导入内置运行库失败：' + errText(e), 'err'); }
  }

  async function buildFiles() {
    if (!DC.io || !DC.io.buildExportFiles) throw new Error('导出模块未加载');
    return await DC.io.buildExportFiles();
  }

  async function doDeploy(quiet) {
    if (!st.projectId) return null;
    const prep = await api.prepareInstance(st.projectId).catch((e) => {
      diag('runtime', '准备测试实例失败：' + errText(e), e);
      if (!quiet) toast('准备实例失败：' + errText(e), 'err');
      return null;
    });
    if (!prep) return null;
    if (!prep.ok) {
      const msg = '准备实例失败：' + (prep.error || '未知错误');
      diag('runtime', msg);
      if (!quiet) toast(msg, 'err');
      return null;
    }
    let files = [];
    try { files = await buildFiles(); } catch (e) {
      const msg = '生成部署文件失败：' + errText(e);
      diag('runtime', msg, e);
      if (!quiet) toast(msg, 'err');
      return null;
    }
    let r;
    try { r = await api.deploy(st.projectId, files); }
    catch (e) {
      const msg = '部署当前项目失败：' + errText(e);
      diag('runtime', msg, e);
      if (!quiet) toast(msg, 'err');
      return null;
    }
    if (!r) {
      const msg = '部署当前项目失败：主进程未返回部署结果';
      diag('runtime', msg);
      if (!quiet) toast(msg, 'err');
      return null;
    }
    if (!r.ok) {
      const msg = '部署当前项目失败：' + (r.error || '未知错误');
      diag('runtime', msg);
      if (!quiet) toast(msg, 'err');
      return null;
    }
    if (r && r.report) {
      st.deploy = Object.assign({ at: Date.now() }, r.report);
      recordDeploy(st.deploy);
      if (st.tab === 'deploy') paintLogs();
      // 簇12：被覆盖的 Gui 文件旧全文存进文件历史
      await recordFileHistory(st.projectId, r.report.fullOlds);
    }
    if (!quiet && r && r.report) {
      const rep = r.report;
      if (rep.failed && rep.failed.length) {
        diag('runtime', '部署完成，但 ' + rep.failed.length + ' 个文件失败：' + rep.failed.map((f) => (f && f.name) || '未知文件').join('；'));
        toast('部署完成，但 ' + rep.failed.length + ' 个文件失败（点「部署记录」查看）', 'warn');
      } else {
        const running = !!rep.running || !!(st.server && st.server.running);
        toast('部署完成：写入 ' + rep.written + ' · 跳过 ' + rep.skipped
          + (running ? '；服务端运行中，点「重载界面」生效' : ''), 'ok');
      }
    }
    return r;
  }

  async function startAll() {
    if (!st.projectId) { toast('先打开一个项目', 'err'); return; }
    if (!st.cfg || !st.cfg.serverPackageId) { toast('先导入并选择服务端包', 'err'); return; }
    st.busy = true;
    paintStatus();
    try {
      if (st.cfg.autoDeploy !== false) await doDeploy(true);
      let r = await api.start(st.projectId, { acceptEula: !!st.cfg.acceptEula });
      if (r && r.needEula) {
        const ok = await DC.confirm(
          '启动测试服需要同意 Minecraft 服务端 EULA（https://aka.ms/MinecraftEULA）。\n\n同意后会写入当前实例的 eula.txt，是否继续？',
          { okText: '同意并启动', danger: true }
        );
        if (!ok) return;
        r = await api.start(st.projectId, { acceptEula: true });
      }
      if (!r || !r.ok) {
        const msg = (r && r.error) || '启动失败';
        diag('runtime', msg);
        toast(msg, 'err');
        if (r && r.status) st.server = r.status;
      } else {
        st.server = r.status || st.server;
        toast('服务端启动中，端口 ' + (r.port || st.server.port) + '；启动完成后在 PCL/HMCL 点开始游戏', 'ok');
        await refreshStatus();
      }
    } catch (e) {
      const msg = '启动失败：' + errText(e);
      diag('runtime', msg, e);
      toast(msg, 'err');
    } finally {
      st.busy = false;
      paintStatus();
    }
  }

  async function stopServer() {
    try {
      const r = await api.stop();
      if (r && r.ok) toast('已停止服务端', 'ok');
      else {
        const msg = (r && r.error) || '停止失败';
        diag('runtime', msg);
        toast(msg, 'err');
      }
      await refreshStatus();
    } catch (e) { diag('runtime', '停止服务端失败：' + errText(e), e); toast('停止失败：' + errText(e), 'err'); }
  }

  async function reloadGui() {
    if (!st.server || !st.server.running) { toast('先启动服务端，再重载界面', 'err'); return; }
    try {
      const r = await api.command('core reload');
      if (r && r.ok) toast('已发送 /core reload；请退出重进服务器或重启客户端，再打开界面', 'ok');
      else {
        const msg = (r && r.error) || '发送失败';
        diag('runtime', msg);
        toast(msg, 'err');
      }
    } catch (e) { diag('runtime', '发送重载指令失败：' + errText(e), e); toast('发送失败：' + errText(e), 'err'); }
  }

  async function restartServer() {
    try {
      const r = await api.restart();
      if (!r || !r.ok) {
        const msg = (r && r.error) || '重启失败';
        diag('runtime', msg);
        toast(msg, 'err');
        return;
      }
      toast('服务端重启中', 'ok');
      await refreshStatus();
    } catch (e) { diag('runtime', '重启服务端失败：' + errText(e), e); toast('重启失败：' + errText(e), 'err'); }
  }

  async function openInstance() {
    try {
      const r = await api.prepareInstance(st.projectId);
      if (!r || !r.ok) {
        const msg = (r && r.error) || '服务端还没有准备好';
        diag('runtime', msg);
        toast(msg, 'err');
        return;
      }
      await api.openPath(r.instanceDir);
    } catch (e) { diag('runtime', '打开目录失败：' + errText(e), e); toast('打开失败：' + errText(e), 'err'); }
  }

  async function openProjectConfig() {
    try {
      const r = await api.projectDir(st.projectId);
      if (!r || !r.ok) {
        const msg = (r && r.error) || '打不开项目配置目录';
        diag('runtime', msg);
        toast(msg, 'err');
        return;
      }
      await api.openPath(r.path);
    } catch (e) { diag('runtime', '打开目录失败：' + errText(e), e); toast('打开失败：' + errText(e), 'err'); }
  }

  async function resetInstance() {
    const ok = await DC.confirm('清空当前项目的测试配置（Gui、SlotConfig、材质、备份）？\n\n共享服务端/客户端和世界不会被删除。', { danger: true, okText: '清空配置' });
    if (!ok) return;
    try {
      const r = await api.resetInstance(st.projectId);
      if (!r || !r.ok) {
        const msg = (r && r.error) || '清空失败';
        diag('runtime', msg);
        toast(msg, 'err');
        return;
      }
      st.deploy = null;
      toast('项目配置已清空', 'ok');
      refreshAll();
    } catch (e) {
      const msg = '清空项目测试配置失败：' + errText(e);
      diag('runtime', msg, e);
      toast(msg, 'err');
    }
  }

  /* 显式清空共享服务端 Gui（编辑时被空列表保护挡住的场景，由用户确认后执行） */
  async function clearGuiNow() {
    const id = projectId();
    if (!id) { toast('先打开一个项目', 'err'); return; }
    const ok = await DC.confirm(
      '清空共享服务端的 DragonCore/Gui 目录？\n\n当前项目同步过去的界面会全部移除（项目内的配置不受影响，重新编辑会再同步回来）。',
      { danger: true, okText: '清空 Gui' });
    if (!ok) return;
    try {
      const r = await api.syncProject(id, { projectId: id, gui: [], clearGui: true });
      if (!r || !r.ok) {
        const msg = (r && r.error) || '清空失败';
        diag('sync', msg);
        toast(msg, 'err');
        return;
      }
      const failed = Array.isArray(r.failed) ? r.failed : [];
      if (failed.length) {
        const msg = '服务端 Gui 清空完成，但有 ' + failed.length + ' 个文件未能移除，详见诊断';
        diag('sync', msg, new Error(failed.map((f) => (f.name || f.rel || '未知文件') + '：' + (f.error || '未知错误')).join('\n')));
        if (refs.syncLine) refs.syncLine.textContent = msg;
        toast(msg, 'warn');
        return;
      }
      if (refs.syncLine) {
        refs.syncLine.textContent = '已清空服务端 Gui ' + clock()
          + (r.mirrored ? '' : '（共享服务端未就绪，只清了项目配置）') + '。重新编辑会自动同步回来。';
      }
      toast('服务端 Gui 已清空', 'ok');
    } catch (e) {
      const msg = '清空服务端 Gui 失败：' + errText(e);
      diag('sync', msg, e);
      toast(msg, 'err');
    }
  }

  async function deployAll() {
    const r = await doDeploy(false);
    if (r && r.report) await refreshStatus();
    loadPapi();
  }

  /* 给「额外栏位」等工作区直接调用：部署当前项目（不要求工作台已打开） */
  async function deployNow() {
    st.projectId = projectId();
    return doDeploy(false);
  }

  /* ---------------- 实时同步（只写文件，不 reload 服务端） ---------------- */
  function clock() {
    const t = new Date();
    return String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0')
      + ':' + String(t.getSeconds()).padStart(2, '0');
  }

  function scheduleSync(delay) {
    if (!api || !api.syncProject) return;
    clearTimeout(st.syncTimer);
    st.syncTimer = setTimeout(syncLive, delay || 900);
  }

  async function syncLive() {
    if (!api || !api.syncProject || !DC.io || !DC.io.serverPayload) return;
    if (st.syncBusy) { scheduleSync(600); return; }
    const id = projectId();
    if (!id) return;
    let payload = null;
    try { payload = DC.io.serverPayload(); }
    catch (e) {
      const msg = '实时同步失败：生成同步内容失败（' + errText(e) + '）';
      warnSync(msg, e);
      if (refs.syncLine) refs.syncLine.textContent = msg;
      return;
    }
    if (!payload) return;
    const act = DC.projects && DC.projects.active ? DC.projects.active() : null;
    if (act && act.id && String(act.id) !== String(id)) return;
    // 项目加载中可能拿到空数据：没有 Gui 也没有 SlotConfig 时不同步，避免清空已有文件
    if (!(payload.gui && payload.gui.length) && !payload.slotConfig) return;
    payload.projectId = id;
    payload.wantOldFull = true;  // 被覆盖文件的旧全文回传，写进文件历史（簇12）
    const cfg = st.cfg || {};
    // 项目级同步策略：config-only 时主进程跳过共享服务端镜像，只写项目配置
    if (cfg.syncMode === 'config-only') payload.syncMode = 'config-only';
    // 材质实时同步（开关开 + 已绑定材质目录时）：只发项目实际引用到的素材
    st.texBigSkip = false;
    if (cfg.clientTextureSync === true && cfg.textureDir && DC.io.usedAssetPaths && DC.io.dataUrlToBytes) {
      try {
        const files = [];
        const paths = DC.io.usedAssetPaths();
        for (const rel of paths) {
          const safe = DC.io.safeAssetPath ? DC.io.safeAssetPath(rel) : rel;
          if (!safe) continue;
          const a = DC.assets.get(rel);
          if (!a || !a.dataUrl) continue;
          const bytes = await DC.io.dataUrlToBytes(a.dataUrl);
          if (bytes && bytes.length) files.push({ rel: safe, data: bytes });
        }
        if (files.length) {
          // 整包超 200MB 先问一次（本次会话记住同意）；拒绝则本轮不带材质
          const total = files.reduce((n, f) => n + ((f.data && (f.data.length || f.data.byteLength)) || 0), 0);
          if (total > 200 * 1024 * 1024 && st.texBigOk !== true) {
            if (window.confirm('本次要实时同步的材质共 ' + Math.round(total / 1048576) + 'MB（超过 200MB），传输会明显变慢。确定同步吗？（本次会话只问这一次）')) {
              st.texBigOk = true;
            } else {
              st.texBigSkip = true;
            }
          }
          if (st.texBigSkip !== true) payload.clientTextures = { enabled: true, dir: cfg.textureDir, files };
        }
      } catch (e) {
        const msg = '实时同步材质组装失败，本轮仍同步 Gui/SlotConfig：' + errText(e);
        diag('sync', msg, e);
        if (refs.syncLine) refs.syncLine.textContent = msg;
      }
    }
    st.syncBusy = true;
    try {
      const r = await api.syncProject(id, payload);
      if (r && r.ok) {
        st.lastSync = r;
        // 差异预览数据：写入文件的旧内容（主进程回传，截 4KB）与本次新文本，供状态行点开看行级 diff
        st.syncDetail = buildSyncDetail(r, payload);
        if (r.oldsFull) recordFileHistory(id, r.oldsFull);
        const failedCount = (Array.isArray(r.failed) ? r.failed.length : 0)
          + (r.textures && Array.isArray(r.textures.failed) ? r.textures.failed.length : 0);
        if (failedCount) {
          const detail = st.syncDetail && st.syncDetail.failed || [];
          const msg = '实时同步有 ' + failedCount + ' 个文件失败，已写入诊断';
          diag('sync', msg, new Error(detail.map((f) => (f.name || f.rel || '未知文件') + '：' + (f.error || '未知错误')).join('\n')));
        }
        if (refs.syncLine) {
          // 差异计数：没有变化的同步直接说「无变化」，改了几个文件一目了然
          const n = (typeof r.written === 'number' ? r.written : 0)
            + (typeof r.removed === 'number' ? r.removed : 0) + failedCount;
          refs.syncLine.classList.toggle('rt-sync-link', n > 0);
          refs.syncLine.title = n > 0 ? '点击查看本次同步的文件清单、行级差异与失败详情' : '';
          refs.syncLine.textContent = '实时同步 ' + clock() + ' · 子项目 ' + (r.gui || 0) + ' 个'
            + (n ? ' · 写入 ' + (r.written || 0) + ' 删 ' + (r.removed || 0) : ' · 无变化')
            + (failedCount ? ' · 失败 ' + failedCount : '')
            + (r.mirrored ? ' · 已写入共享服务端 Gui（未自动 reload）' : ' · 已写入项目配置');
          const tx = r.textures;
          if (tx && (tx.written || tx.skipped || (tx.tooLarge && tx.tooLarge.length) || tx.skippedNoDir || (tx.failed && tx.failed.length))) {
            refs.syncLine.textContent += ' · 材质';
            if (tx.skippedNoDir) refs.syncLine.textContent += ' 未绑定目录';
            else {
              if (tx.written) refs.syncLine.textContent += ' 写入 ' + tx.written;
              if (tx.tooLarge && tx.tooLarge.length) refs.syncLine.textContent += ' 超大跳过 ' + tx.tooLarge.length;
              if (tx.failed && tx.failed.length) refs.syncLine.textContent += ' 失败 ' + tx.failed.length;
              refs.syncLine.textContent += '（游戏内按 O+P 重载生效）';
            }
          }
          if (st.texBigSkip) refs.syncLine.textContent += ' · 材质总量超 200MB 已跳过';
        }
      } else if (refs.syncLine) {
        const msg = '实时同步失败：' + ((r && r.error) || '主进程未返回同步结果');
        refs.syncLine.textContent = msg;
        warnSync(msg, new Error(msg));
      }
    } catch (e) {
      const msg = '实时同步失败：' + errText(e);
      if (refs.syncLine) refs.syncLine.textContent = msg;
      warnSync(msg, e);
    } finally {
      st.syncBusy = false;
    }
  }

  /* ---------------- 同步差异预览 ---------------- */
  /* 把主进程回传的 files/olds 与本次 payload 对齐：written 文件有旧内容（截 4KB）就生成 before/after */
  function buildSyncDetail(r, payload) {
    const dec = new TextDecoder('utf-8');
    const afterByName = {};
    (payload && payload.gui || []).forEach((g) => { afterByName[g.name] = dec.decode(g.data); });
    const written = (r.files && r.files.written) || [];
    const diffs = {};
    written.forEach((name) => {
      const before = (r.olds && r.olds[name]);
      const after = afterByName[name];
      if (typeof before === 'string' && typeof after === 'string') diffs[name] = { before, after };
    });
    return {
      at: r.at,
      written,
      removed: (r.files && r.files.removed) || [],
      failed: (r.failed || []).concat((r.textures && r.textures.failed) || []),
      skipped: (r.files && r.files.skipped) || 0,
      mirrored: !!r.mirrored,
      diffs
    };
  }

  /* 行级 diff：LCS 对齐；行数过大时退化为「整段旧+整段新」，防 O(n*m) 爆内存 */
  function lineDiff(before, after) {
    // 空串视为「没有内容」（新文件/清空），而不是一个空行
    const A = before ? String(before).split('\n') : [];
    const B = after ? String(after).split('\n') : [];
    const n = A.length, m = B.length;
    if (n * m > 250000) {
      return A.map((s) => ({ t: 'del', s })).concat(B.map((s) => ({ t: 'add', s })));
    }
    const W = m + 1;
    const dp = new Array((n + 1) * W).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * W + j] = A[i] === B[j]
          ? dp[(i + 1) * W + j + 1] + 1
          : Math.max(dp[(i + 1) * W + j], dp[i * W + j + 1]);
      }
    }
    const out = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) { out.push({ t: 'ctx', s: A[i] }); i++; j++; }
      else if (dp[(i + 1) * W + j] >= dp[i * W + j + 1]) { out.push({ t: 'del', s: A[i] }); i++; }
      else { out.push({ t: 'add', s: B[j] }); j++; }
    }
    while (i < n) { out.push({ t: 'del', s: A[i++] }); }
    while (j < m) { out.push({ t: 'add', s: B[j++] }); }
    return out;
  }

  function openSyncDiff() {
    const d = st.syncDetail;
    if (!d) { toast('还没有可查看的同步记录', 'err'); return; }
    DC.modal.open({
      title: '本次同步 · ' + new Date(d.at || Date.now()).toLocaleTimeString()
        + ' · 写入 ' + d.written.length + ' 删 ' + d.removed.length
        + (d.failed.length ? ' · 失败 ' + d.failed.length : '')
        + (d.skipped ? ' · 跳过 ' + d.skipped : ''),
      wide: true,
      body: (body) => {
        if (!d.written.length && !d.removed.length && !d.failed.length) {
          body.appendChild(DC.modal.hint('本次同步没有文件变化（内容未变的文件自动跳过）。'));
        }
        const mkSec = (label) => {
          const sec = h('div', 'sd-sec');
          sec.appendChild(h('b', null, label));
          body.appendChild(sec);
          return sec;
        };
        if (d.written.length) {
          const sec = mkSec('写入（' + d.written.length + '）');
          d.written.forEach((name) => {
            const row = h('div', 'sd-file');
            row.appendChild(Object.assign(h('b'), { textContent: name }));
            const dd = d.diffs[name];
            if (dd) {
              const btnEl = h('button', 'btn xs ghost', '查看差异');
              const box = h('div', 'sd-diff');
              box.style.display = 'none';
              let openState = false;
              btnEl.onclick = () => {
                openState = !openState;
                if (openState && !box.childNodes.length) {
                  lineDiff(dd.before, dd.after).forEach((l) => {
                    const ln = h('div', 'sd-line ' + l.t,
                      (l.t === 'add' ? '+ ' : l.t === 'del' ? '- ' : '  ') + l.s);
                    box.appendChild(ln);
                  });
                }
                box.style.display = openState ? 'block' : 'none';
                btnEl.textContent = openState ? '收起' : '查看差异';
              };
              row.appendChild(btnEl);
              row.appendChild(box);
            } else {
              row.appendChild(h('span', 'sd-dim', '（新文件，没有旧内容可比对）'));
            }
            sec.appendChild(row);
          });
        }
        if (d.removed.length) {
          const sec = mkSec('删除（' + d.removed.length + '）');
          d.removed.forEach((name) => {
            const row = h('div', 'sd-file');
            row.appendChild(Object.assign(h('b'), { textContent: name }));
            row.appendChild(h('span', 'sd-dim', '（界面已从项目删除，共享服务端同步移除）'));
            sec.appendChild(row);
          });
        }
        if (d.failed.length) {
          const sec = mkSec('失败（' + d.failed.length + '）');
          d.failed.forEach((f) => {
            const row = h('div', 'sd-file');
            row.appendChild(Object.assign(h('b'), { textContent: f.name || f.rel || '未知文件' }));
            row.appendChild(h('span', 'sd-dim', String(f.error || '未知错误')));
            sec.appendChild(row);
          });
          body.appendChild(DC.modal.hint('失败项没有完成写入或移除。修正权限、目录占用或路径问题后，再次同步会重试。'));
        }
        if (d.skipped) {
          body.appendChild(DC.modal.hint('另有 ' + d.skipped + ' 个文件内容未变，已跳过未写入。'));
        }
        body.appendChild(DC.modal.hint('只读展示。回滚请用「文件历史」（同步/部署写入前自动留档）。'));
      },
      footer: (foot) => {
        const closeBtn = h('button', 'btn sm primary', '关闭');
        closeBtn.onclick = () => DC.modal.close();
        foot.appendChild(closeBtn);
      }
    });
  }

  /* ---------------- 文件历史（簇12） ---------------- */
  /* 同步/部署覆盖 Gui 文件前，主进程回传旧全文（oldsFull），这里写进 IndexedDB 留档 */
  async function recordFileHistory(pid, oldsFull) {
    if (!DC.projects || !DC.projects.pushFileHistory || !pid) return;
    const names = Object.keys(oldsFull || {});
    for (let i = 0; i < names.length; i++) {
      try { await DC.projects.pushFileHistory(pid, names[i], oldsFull[names[i]]); }
      catch (e) { diag('storage', '文件历史留档失败：' + names[i], e); }
    }
  }

  /* 「文件历史」弹窗：按文件分组列留档时间点，单文件恢复 */
  async function openFileHistory() {
    const pid = st.projectId || projectId();
    if (!pid || !DC.projects || !DC.projects.listFileHistory) { toast('先打开一个项目', 'err'); return; }
    let list = [];
    try { list = await DC.projects.listFileHistory(pid); }
    catch (e) {
      const msg = '读文件历史失败：' + errText(e);
      diag('storage', msg, e);
      toast(msg, 'err');
      return;
    }
    const byName = {};
    list.forEach((r) => { (byName[r.name] = byName[r.name] || []).push(r); });
    const names = Object.keys(byName).sort();
    DC.modal.open({
      title: '文件历史 · ' + names.length + ' 个文件 / ' + list.length + ' 份留档',
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('实时同步/部署覆盖 Gui 文件前自动留档（每文件最近 10 份，gzip 存储）。恢复 = 把留档写回项目配置并镜像共享服务端（覆盖前现有文件会先备份到项目目录）。不自动 reload。'));
        if (!names.length) {
          body.appendChild(DC.modal.hint('还没有留档。改一次界面并同步/部署后，这里就能看到旧版本。'));
        }
        names.forEach((nm) => {
          const sec = h('div', 'sd-sec');
          sec.appendChild(h('b', null, nm));
          body.appendChild(sec);
          byName[nm].forEach((rec) => {
            const row = h('div', 'sd-file');
            row.appendChild(h('span', 'sd-dim',
              new Date(rec.at).toLocaleString() + ' · ' + ((rec.size || 0) / 1024).toFixed(1) + ' KB' + (rec.packed ? ' · gzip' : '')));
            const btnEl = h('button', 'btn xs', '恢复此版本');
            btnEl.onclick = async () => {
              let text;
              try { text = await DC.projects.readFileHistory(rec.id); }
              catch (e) {
                const msg = '读取文件留档失败：' + errText(e);
                diag('storage', msg, e);
                toast(msg, 'err');
                return;
              }
              if (!text) { toast('这份留档读不出来了', 'err'); return; }
              const okGo = await DC.confirm('把「' + nm + '」恢复到 ' + new Date(rec.at).toLocaleString() + ' 的版本？现有文件会先备份到项目目录。', { okText: '恢复' });
              if (!okGo) return;
              try {
                const r = await api.restoreFiles(pid, (function () { const o = {}; o[nm] = text; return o; })());
                if (r && r.ok) {
                  toast('已恢复 ' + nm + (r.mirrored ? '（项目配置 + 共享服务端）' : '（项目配置）')
                    + (r.backedUp ? ' · 现有文件已备份' : ''), 'ok');
                } else {
                  const msg = '恢复失败：' + ((r && (r.error || r.failed && r.failed.join('；'))) || '未知错误');
                  diag('runtime', msg);
                  toast(msg, 'err');
                }
              } catch (e) {
                const msg = '恢复失败：' + errText(e);
                diag('runtime', msg, e);
                toast(msg, 'err');
              }
            };
            row.appendChild(btnEl);
            sec.appendChild(row);
          });
        });
      },
      footer: (foot) => {
        const clr = h('button', 'btn sm ghost', '清空本项目历史');
        clr.onclick = async () => {
          const okGo = await DC.confirm('清空本项目的全部文件留档？（项目文件本身不受影响）', { okText: '清空', danger: true });
          if (!okGo) return;
          try {
            const n = await DC.projects.clearFileHistory(pid);
            DC.modal.close();
            toast('已清空 ' + n + ' 份留档', 'ok');
          } catch (e) {
            const msg = '清空文件留档失败：' + errText(e);
            diag('storage', msg, e);
            toast(msg, 'err');
          }
        };
        const closeBtn = h('button', 'btn sm primary', '关闭');
        closeBtn.onclick = () => DC.modal.close();
        foot.appendChild(clr);
        foot.appendChild(closeBtn);
      }
    });
  }

  /* ---------------- PlaceholderAPI 变量源 ---------------- */
  async function loadPapi(force, requestToken) {
    if (!api || !api.papiStatus) return;
    if (st.papiBusy && !force) return;
    const pid = projectId();
    try {
      const r = await api.papiStatus(pid);
      if (pid !== projectId() || (requestToken !== undefined && requestToken !== refreshToken)) return;
      if (r && r.ok) {
        st.papi = r;
        paintPapi();
      } else if (r && r.error) throw new Error(r.error);
    } catch (e) { diagOnce('papi', 'runtime', 'PlaceholderAPI 状态刷新失败：' + errText(e), e); }
  }

  function paintPapi() {
    if (!refs.papiInfo) return;
    const p = st.papi;
    if (!p) { refs.papiInfo.textContent = '检测中…'; return; }
    if (!p.papiInstalled) {
      refs.papiInfo.textContent = '未检测到 PlaceholderAPI 插件';
      refs.papiInfo.title = '先把 PlaceholderAPI 放进服务端 plugins/，再回来检测';
      if (refs.papiInstall) refs.papiInstall.disabled = true;
      return;
    }
    const exps = p.expansions || [];
    const missing = p.missing || [];
    const needed = exps.filter((x) => x.needed);
    const installed = needed.filter((x) => x.installed);
    const reqMissing = Array.from(new Set(needed.filter((x) => !x.requiresInstalled && x.requiresName).map((x) => x.requiresName)));
    if (!p.vars || !p.vars.length) {
      refs.papiInfo.textContent = '当前项目未使用 PAPI 变量（已装 ' + (p.installedCount || 0) + ' 个变量源）';
    } else if (missing.length) {
      refs.papiInfo.textContent = '缺失：' + missing.map((id) => {
        const e = exps.find((x) => x.id === id);
        return e ? e.name : id;
      }).join('、');
    } else {
      refs.papiInfo.textContent = '齐全：' + (installed.map((x) => x.name).join('、') || '无需安装')
        + (p.unknown && p.unknown.length ? ' · 未识别 ' + p.unknown.length + ' 个变量' : '');
    }
    if (reqMissing.length) refs.papiInfo.textContent += ' · 还需插件：' + reqMissing.join('、');
    refs.papiInfo.title = '用到的变量：' + (p.vars || []).join(', ')
      + (p.unknown && p.unknown.length ? '\n未识别：' + p.unknown.join(', ') : '');
    if (refs.papiInstall) refs.papiInstall.disabled = st.papiBusy || !missing.length;
  }

  async function installPapiMissing() {
    const p = st.papi;
    if (!p || !p.missing || !p.missing.length) { toast('没有缺失的变量源', 'ok'); return; }
    const names = p.missing.map((id) => {
      const e = (p.expansions || []).find((x) => x.id === id);
      return e ? e.name : id;
    });
    st.papiBusy = true;
    paintPapi();
    DC.modal.open({
      title: '安装 PlaceholderAPI 变量源',
      body: (b) => b.appendChild(DC.modal.hint('正在从官方 eCloud 下载：' + names.join('、') + '…'))
    });
    const results = [];
    try {
      for (const id of p.missing) {
        const r = await api.installPapi(id);
        results.push(Object.assign({ id }, r));
      }
    } finally {
      try { DC.modal.close(); } catch (e) { diag('ui', '关闭运行提示失败', e); }
    }
    st.papiBusy = false;
    const bad = results.filter((r) => !r.ok);
    if (bad.length) toast('安装失败：' + bad.map((r) => r.error || r.id).join('；'), 'err');
    else toast('已安装 ' + results.map((r) => r.name).join('、') + '；重启服务端或执行 papi reload 后生效', 'ok');
    await loadPapi(true);
    const req = ((st.papi && st.papi.expansions) || [])
      .filter((x) => x.needed && !x.requiresInstalled && x.requiresName)
      .map((x) => x.requiresName);
    if (req.length) toast('还需要服务端插件：' + Array.from(new Set(req)).join('、'), 'warn');
    paintPapi();
  }

  function loadCmdHistory() {
    try {
      const a = JSON.parse(localStorage.getItem(CMD_HIST_KEY) || '[]');
      cmdHist = Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x.trim()).slice(-50) : [];
    } catch (e) { cmdHist = []; diag('runtime-config', '读取指令历史失败', e); }
    try {
      const f = JSON.parse(localStorage.getItem(CMD_FAV_KEY) || '[]');
      cmdFavs = Array.isArray(f) ? f.filter((x) => typeof x === 'string' && x.trim()).slice(0, 12) : [];
    } catch (e) { cmdFavs = []; diag('runtime-config', '读取常用指令失败', e); }
    cmdPos = cmdHist.length;
  }
  function saveCmdFavs() {
    try { localStorage.setItem(CMD_FAV_KEY, JSON.stringify(cmdFavs.slice(0, 12))); }
    catch (e) { diag('runtime-config', '保存常用指令失败', e); }
  }
  function isCmdFav(cmd) { return cmdFavs.indexOf(cmd) >= 0; }
  function toggleCmdFav(cmd) {
    const c = String(cmd || '').trim();
    if (!c) return false;
    const i = cmdFavs.indexOf(c);
    if (i >= 0) cmdFavs.splice(i, 1);
    else {
      cmdFavs.unshift(c);
      if (cmdFavs.length > 12) cmdFavs.length = 12;
    }
    saveCmdFavs();
    paintCmdFavs();
    return i < 0;
  }
  /* 收藏 chips：点击回填输入框，✕ 移除 */
  function paintCmdFavs() {
    if (!refs.cmdFavs) return;
    refs.cmdFavs.innerHTML = '';
    if (!cmdFavs.length) { refs.cmdFavs.style.display = 'none'; return; }
    refs.cmdFavs.style.display = '';
    refs.cmdFavs.appendChild(h('span', 'rt-fav-lab', '常用：'));
    cmdFavs.forEach((c) => {
      const chip = h('button', 'rt-fav-chip', c);
      chip.title = '点击回填输入框；✕ 移除收藏';
      chip.onclick = () => {
        refs.cmd.value = c;
        refs.cmd.focus();
        try { refs.cmd.setSelectionRange(c.length, c.length); } catch (e) { /* ignore */ }
      };
      const x = h('span', 'rt-fav-x', '✕');
      x.onclick = (e) => { e.stopPropagation(); toggleCmdFav(c); };
      chip.appendChild(x);
      refs.cmdFavs.appendChild(chip);
    });
  }
  /* 指令历史弹窗（簇13）：搜索过滤 + 点击回填 + ★ 收藏切换 */
  function openCmdHistory() {
    const mkRows = (box, q) => {
      box.innerHTML = '';
      const kw = String(q || '').trim().toLowerCase();
      const rows = cmdHist.filter((c) => !kw || c.toLowerCase().indexOf(kw) >= 0).slice().reverse();
      if (!rows.length) {
        box.appendChild(h('div', 'code-note', kw ? '没有匹配的历史指令。' : '还没有历史指令。'));
        return;
      }
      rows.forEach((c) => {
        const row = h('div', 'sd-file');
        row.appendChild(h('b', null, c));
        const fav = h('button', 'btn xs ' + (isCmdFav(c) ? 'primary' : 'ghost'), isCmdFav(c) ? '★ 已收藏' : '☆ 收藏');
        fav.onclick = () => {
          const added = toggleCmdFav(c);
          fav.textContent = added ? '★ 已收藏' : '☆ 收藏';
          fav.className = 'btn xs ' + (added ? 'primary' : 'ghost');
        };
        const use = h('button', 'btn xs', '回填');
        use.onclick = () => {
          refs.cmd.value = c;
          DC.modal.close();
          refs.cmd.focus();
          try { refs.cmd.setSelectionRange(c.length, c.length); } catch (e) { /* ignore */ }
        };
        row.appendChild(fav);
        row.appendChild(use);
        box.appendChild(row);
      });
    };
    DC.modal.open({
      title: '指令历史 · ' + cmdHist.length + ' 条 / 收藏 ' + cmdFavs.length + ' 条',
      body: (body) => {
        body.appendChild(DC.modal.hint('点击「回填」把指令填进输入框（回车发送）；★ 收藏后固定到输入框上方。'));
        const q = input('', '搜索历史指令…');
        const qWrap = h('div', 'field');
        qWrap.appendChild(q);
        body.appendChild(qWrap);
        const box = h('div', 'sm-list');
        body.appendChild(box);
        mkRows(box, '');
        q.oninput = () => mkRows(box, q.value);
      },
      footer: (foot) => {
        const closeBtn = h('button', 'btn sm primary', '关闭');
        closeBtn.onclick = () => DC.modal.close();
        foot.appendChild(closeBtn);
      }
    });
  }
  function saveCmdHistory() {
    try { localStorage.setItem(CMD_HIST_KEY, JSON.stringify(cmdHist.slice(-50))); }
    catch (e) { diag('runtime-config', '保存指令历史失败', e); }
  }
  function pushCmdHistory(text) {
    const cmd = String(text || '').trim();
    if (!cmd) return;
    if (cmdHist[cmdHist.length - 1] !== cmd) {
      cmdHist.push(cmd);
      if (cmdHist.length > 50) cmdHist.shift();
      saveCmdHistory();
    }
    cmdPos = cmdHist.length;
    cmdDraft = '';
  }
  function moveCmdHistory(dir) {
    if (!cmdHist.length) return;
    if (dir < 0) {
      if (cmdPos === cmdHist.length) cmdDraft = refs.cmd.value;
      cmdPos = Math.max(0, cmdPos - 1);
    } else {
      cmdPos = Math.min(cmdHist.length, cmdPos + 1);
    }
    refs.cmd.value = cmdPos === cmdHist.length ? cmdDraft : cmdHist[cmdPos];
    setTimeout(() => {
      try { refs.cmd.setSelectionRange(refs.cmd.value.length, refs.cmd.value.length); } catch (e) { /* ignore */ }
    }, 0);
  }

  async function sendCmd() {
    const text = refs.cmd.value.trim();
    if (!text) return;
    const r = await api.command(text);
    if (r && r.ok) {
      pushCmdHistory(text);
      refs.cmd.value = '';
    } else {
      const msg = (r && r.error) || '发送失败';
      diag('runtime', '发送服务端指令失败：' + msg);
      toast(msg, 'err');
    }
  }

  async function clearLogs() {
    if (st.tab === 'client') {
      st.clientLogEpoch++;
      st.clientLog = '';
      paintLogs();
      try { if (api && api.clearClientLogs) await api.clearClientLogs(); }
      catch (e) {
        const msg = '清空客户端日志失败：' + errText(e);
        diag('runtime', msg, e);
        toast(msg, 'err');
      }
      return;
    }
    st.logs = [];
    logEls = 0;
    if (refs.log) refs.log.innerHTML = '';
    try { await api.clearLogs(); }
    catch (e) {
      const msg = '清空服务端日志失败：' + errText(e);
      diag('runtime', msg, e);
      toast(msg, 'err');
    }
  }

  async function scanLaunchers() {
    try {
      const r = await api.detectLaunchers();
      const list = (r && r.launchers) || [];
      st.env = Object.assign({}, st.env || {}, { launchers: list });
      if (!list.length) {
        toast('没有自动找到 PCL/HMCL，请用「选择…」手动指定', 'warn');
        return;
      }
      if (list.length === 1) {
        await save({ launcherPath: list[0].path, launcherType: list[0].type, gameDir: '', textureDir: '' });
        paintConfig();
        toast('已绑定 ' + list[0].name + '：' + list[0].path, 'ok');
        return;
      }
      DC.modal.open({
        title: '选择启动器',
        body: (bd) => {
          bd.appendChild(DC.modal.hint('找到多个启动器，点一个作为本项目的客户端启动器。'));
          list.forEach((it) => {
            const row = h('button', 'rt-pick');
            row.type = 'button';
            row.innerHTML = '<b>' + esc(it.name) + '</b><span>' + esc(it.path) + '</span>';
            row.onclick = async () => {
              DC.modal.close();
              await save({ launcherPath: it.path, launcherType: it.type, gameDir: '', textureDir: '' });
              paintConfig();
              toast('已绑定 ' + it.name, 'ok');
            };
            bd.appendChild(row);
          });
        }
      });
    } catch (e) { diag('runtime', '扫描启动器失败：' + errText(e), e); toast('扫描失败：' + errText(e), 'err'); }
  }

  async function pickLauncher() {
    const r = await api.pickFile('launcher');
    if (!r || !r.ok) return;
    await save({ launcherPath: r.path, gameDir: '', textureDir: '' });
    paintConfig();
    toast('已绑定启动器', 'ok');
  }

  async function pickGameDir() {
    const r = await api.pickFolder({ title: '选择游戏目录（.minecraft）', defaultPath: st.cfg && st.cfg.gameDir });
    if (!r || !r.ok) return;
    await save({ gameDir: r.path, textureDir: '' });
    paintConfig();
  }

  async function pickTextureDir() {
    const r = await api.pickFolder({ title: '选择客户端的龙核材质目录 DragonCore', defaultPath: st.cfg && st.cfg.textureDir });
    if (!r || !r.ok) return;
    await save({ textureDir: r.path });
    paintConfig();
  }

  async function openLauncher() {
    try {
      const r = await api.openLauncher(st.projectId, {
        showConsole: !!(st.cfg && st.cfg.clientConsoleVisible === true)
      });
      if (!r || !r.ok) {
        const msg = (r && r.error) || '打开启动器失败';
        diag('runtime', msg);
        toast(msg, 'err');
        return;
      }
      if (r.client) st.client = r.client;
      paintStatus();
      setTab('client');
      toast(r.warning || '已打开启动器；开始游戏后，客户端日志会自动显示在这里', 'ok');
    } catch (e) { diag('runtime', '打开目录失败：' + errText(e), e); toast('打开失败：' + errText(e), 'err'); }
  }

  async function copyAddress() {
    try {
      const r = await api.copyAddress(st.server && st.server.port);
      if (!r || !r.ok) {
        const msg = (r && r.error) || '服务端还没有启动';
        diag('runtime', msg);
        toast(msg, 'err');
        return;
      }
      toast('已复制服务器地址 ' + r.text, 'ok');
    } catch (e) { diag('runtime', '复制服务器地址失败：' + errText(e), e); toast('复制失败：' + errText(e), 'err'); }
  }

  async function copyOpengui() {
    const name = (st.cfg && st.cfg.playerName) || 'Steve';
    const d = DC.store && DC.store.doc ? DC.store.doc() : null;
    const gui = d ? String(d.name || '').replace(/\.ya?ml$/i, '') : '界面名';
    const text = '/core opengui ' + name + ' ' + gui;
    try {
      await api.copyText(text);
      toast('已复制 ' + text, 'ok');
    } catch (e) { diag('runtime', '复制指令失败：' + errText(e), e); toast('复制失败，请手动复制：' + text, 'err'); }
  }

  async function openTextureDir() {
    const p = st.cfg && st.cfg.textureDir;
    if (!p) { toast('先绑定客户端龙核材质目录', 'err'); return; }
    const r = await api.openPath(p).catch((e) => {
      const msg = '打开材质目录失败：' + errText(e);
      diag('runtime', msg, e);
      toast(msg, 'err');
      return null;
    });
    if (r && !r.ok) {
      const msg = r.error || '目录打不开';
      diag('runtime', '打开材质目录失败：' + msg);
      toast(msg, 'err');
    }
  }

  /* ---------------- 打开 / 关闭 ---------------- */
  function open() {
    if (!api) {
      DC.modal.open({
        title: '测试运行',
        body: (bd) => {
          bd.appendChild(DC.modal.hint('测试运行需要在 DragonCore UI Studio 桌面版里使用。'));
          bd.appendChild(DC.modal.hint('它会调用本机服务端和 PCL/HMCL 启动器，浏览器预览里不可用。'));
        }
      });
      return;
    }
    build();
    st.open = true;
    root.hidden = false;
    document.body.classList.add('runtime-open');
    refreshAll();
    clearInterval(st.timer);
    st.timer = setInterval(refreshStatus, 3000);
    scheduleSync(400);
    loadPapi();
  }

  function close() {
    st.open = false;
    if (root) root.hidden = true;
    document.body.classList.remove('runtime-open');
    clearInterval(st.timer);
    st.timer = 0;
    stopClientLogTimer();
  }

  function toggle() { st.open ? close() : open(); }

  function refresh() { if (st.open) refreshStatus(); }

  function onKeydown(e) {
    if (S.view === 'settings') return;
    const mroot = document.getElementById('modal-root');
    if (mroot && mroot.classList.contains('open')) return;
    if (e.key === 'F5') {
      e.preventDefault();
      toggle();
    } else if (e.key === 'Escape' && st.open) {
      e.preventDefault();
      close();
    }
  }

  function init() {
    if (initialized || !api) return;
    initialized = true;
    loadCmdHistory();
    // 所有配置变更（不只是 autosave）都触发实时同步
    if (DC.store && DC.store.listen) {
      unsubscribers.store = DC.store.listen((evt) => {
        if (evt === 'doc' || evt === 'all' || evt === 'liveprop' || evt === 'restore') scheduleSync();
      }) || null;
    }
    try {
      unsubscribers.event = api.onEvent((ev) => {
        if (!ev) return;
        if (ev.type === 'log') appendLines(ev.lines || []);
        else if (ev.type === 'client-log') appendClientLines(ev.lines || []);
        else if (ev.type === 'status') {
          st.server = ev.server || st.server;
          paintStatus();
        } else if (ev.type === 'packages') {
          st.packages = ev.packages || st.packages;
          paintPackages();
        } else if (ev.type === 'deploy') {
          st.deploy = Object.assign({ at: Date.now() }, ev);
          recordDeploy(st.deploy);
          if (st.tab === 'deploy' && st.open) paintLogs();
        } else if (ev.type === 'client') {
          st.client = ev.client || st.client;
          paintStatus();
          if (st.tab === 'client' && st.open) loadClientLog();
          if (!st.client.running && !st.client.watching) stopClientLogTimer();
        }
      }) || null;
    } catch (e) {
      const msg = '订阅测试运行事件失败，状态更新可能不可用';
      diag('runtime', msg, e);
      toast(msg, 'err');
    }

    document.addEventListener('keydown', onKeydown);

    if (DC.projects && DC.projects.onChange) {
      unsubscribers.projects = DC.projects.onChange(() => {
        if (!st.open) return;
        const id = projectId();
        if (id !== st.projectId) {
          st.logs = [];
          refreshAll();
        }
        scheduleSync(300);
      }) || null;
    }
    // 启动后先同步一次，保证共享 Gui 只留当前项目
    scheduleSync(1500);
  }

  /* ---------------- v1.0.0 F-03：部署时间线（localStorage 最近 60 条） ---------------- */
  const DEPLOY_LOG_KEY = 'dcstudio.deployLog';
  function deployLogAll() {
    try {
      const arr = JSON.parse(localStorage.getItem(DEPLOY_LOG_KEY) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function recordDeploy(rep) {
    if (!rep) return;
    try {
      const arr = deployLogAll();
      const at = rep.at || Date.now();
      const pid = st.projectId || projectId();
      const last = arr[arr.length - 1];
      if (last && last.projectId === pid && Math.abs((last.at || 0) - at) < 1500) return;
      const failed = Array.isArray(rep.failed) ? rep.failed.length : (Number(rep.failed) || 0);
      arr.push({
        at, projectId: pid, ok: failed === 0,
        written: rep.written || 0, skipped: rep.skipped || 0, removed: rep.removed || 0,
        failed, backupDir: rep.backupDir || ''
      });
      while (arr.length > 60) arr.shift();
      localStorage.setItem(DEPLOY_LOG_KEY, JSON.stringify(arr));
    } catch (e) { /* ignore */ }
  }
  function deployTimelineDialog() {
    const pid = projectId() || st.projectId || '';
    const all = deployLogAll().slice().reverse();
    const mine = pid ? all.filter((r) => !r.projectId || r.projectId === pid) : all;
    DC.modal.open({
      title: '部署时间线 · 最近 ' + mine.length + ' 条',
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('每次部署 / 同步写入都会记录时间、文件数、成败与备份目录；只保留本机最近 60 条。'));
        const list = mine.length ? mine : all;
        if (!list.length) {
          body.appendChild(DC.ui && DC.ui.emptyState ? DC.ui.emptyState({ icon: 'run', title: '还没有部署记录', desc: '在运行测试面板点「部署当前项目」或开启实时同步后，这里会出现时间线。', compact: true }) : DC.modal.hint('还没有部署记录。'));
          return;
        }
        const box = document.createElement('div');
        box.className = 'rt-timeline';
        list.forEach((r) => {
          const row = document.createElement('div');
          row.className = 'rt-tl-row ' + (r.ok ? 'ok' : 'bad');
          const t = document.createElement('b');
          t.textContent = new Date(r.at || 0).toLocaleString();
          const s = document.createElement('span');
          s.textContent = (r.ok ? '成功' : '有失败') + ' · 写入 ' + (r.written || 0) + ' · 跳过 ' + (r.skipped || 0) + ' · 删除 ' + (r.removed || 0) + (r.failed ? ' · 失败 ' + r.failed : '');
          row.appendChild(t); row.appendChild(s);
          if (r.backupDir && api && api.openPath) {
            const b = document.createElement('button');
            b.className = 'btn xs ghost';
            b.textContent = '打开备份目录';
            b.onclick = () => { try { api.openPath(r.backupDir); } catch (e) { /* ignore */ } };
            row.appendChild(b);
          }
          box.appendChild(row);
        });
        body.appendChild(box);
      }
    });
  }

  /* ---------------- v1.0.0 F-03：环境体检卡 ---------------- */
  async function healthDialog() {
    if (!api) { toast('测试运行需要在桌面版使用', 'err'); return; }
    let status = null;
    try { status = await api.status(); } catch (e) { diag('runtime', '读取运行环境失败：' + errText(e), e); }
    let cfg = null;
    try { const pid = projectId(); if (pid && api.loadProject) cfg = await api.loadProject(pid); } catch (e) { /* ignore */ }
    const sv = (status && status.server) || st.server || {};
    const cv = (status && status.client) || st.client || {};
    const pkgs = (status && status.packages) || st.packages || [];
    const hasSrv = pkgs.some((p) => p && p.kind === 'server');
    const hasCli = pkgs.some((p) => p && p.kind === 'client');
    const proj = (DC.projects && DC.projects.active && DC.projects.active()) || S.project || null;
    const syncMode = (proj && proj.settings && proj.settings.syncMode) || 'config+server';
    const lastLog = deployLogAll().filter((r) => !projectId() || !r.projectId || r.projectId === projectId()).slice(-1)[0];
    const rows = [
      { k: '运行库', v: (status && status.root) || st.root || '未初始化', ok: !!((status && status.root) || st.root), hint: '用内置运行库或导入服务端/客户端 ZIP' },
      { k: '服务端包', v: hasSrv ? '已导入' : '缺少', ok: hasSrv, hint: '运行测试需要导入服务端 ZIP 或使用完整版内置包' },
      { k: '客户端包', v: hasCli ? '已导入' : '缺少', ok: hasCli, hint: '需要导入客户端 ZIP 才能直启客户端' },
      { k: '服务端进程', v: sv.running ? (sv.ready ? '运行中（就绪）' : '启动中') : '未启动', ok: true, hint: sv.port ? ('端口 ' + sv.port) : '启动后自动分配 25565–25600 空闲端口' },
      { k: '客户端绑定', v: (cv.launcher || cv.launcherName) ? String(cv.launcherName || cv.launcher) : (cv.watching ? '监听游戏日志' : '未绑定启动器'), ok: true, hint: '可在运行面板「客户端」卡片绑定 PCL / HMCL / 自定义启动器' },
      { k: '同步模式', v: syncMode, ok: syncMode !== 'off', hint: '项目设置里可改：写项目配置 / 镜像共享服务端 / 关闭' },
      { k: '最近部署', v: lastLog ? (new Date(lastLog.at).toLocaleString() + (lastLog.ok ? ' · 成功' : ' · 有失败')) : '尚无记录', ok: !!lastLog, hint: '查看部署时间线了解每次写入明细与备份目录' }
    ];
    DC.modal.open({
      title: '环境体检 · ' + ((proj && proj.name) || '未打开项目'),
      wide: true,
      body: (body) => {
        const bad = rows.filter((r) => !r.ok).length;
        body.appendChild(DC.modal.hint(bad ? ('发现 ' + bad + ' 项需要处理，按右侧提示补齐即可；其余项目正常。') : '环境完整，可以直接部署并启动测试。'));
        const grid = document.createElement('div');
        grid.className = 'rt-health';
        rows.forEach((r) => {
          const c = document.createElement('div');
          c.className = 'rt-health-card ' + (r.ok ? 'ok' : 'bad');
          const k = document.createElement('span');
          k.textContent = r.k;
          const v = document.createElement('b');
          v.textContent = String(r.v);
          const hnt = document.createElement('small');
          hnt.textContent = r.hint;
          c.appendChild(k); c.appendChild(v); c.appendChild(hnt);
          grid.appendChild(c);
        });
        body.appendChild(grid);
      },
      footer: (foot) => {
        const r = document.createElement('button');
        r.className = 'btn sm'; r.textContent = '部署时间线…';
        r.onclick = () => { DC.modal.close(); setTimeout(deployTimelineDialog, 40); };
        const g = document.createElement('button');
        g.className = 'btn sm'; g.textContent = '刷新';
        g.onclick = () => { DC.modal.close(); setTimeout(healthDialog, 40); };
        foot.appendChild(r); foot.appendChild(g);
      }
    });
  }

  DC.runtime = {
    init, open, close, toggle, refresh,
    healthDialog, deployTimelineDialog, deployLogAll, recordDeploy,
    deploy: deployNow,
    scheduleSync,
    isOpen: () => st.open,
    state: st,
    buildSyncDetail, lineDiff, openSyncDiff, openFileHistory, recordFileHistory,
    openCmdHistory, toggleCmdFav, isCmdFav, loadCmdHistory
  };
})();
