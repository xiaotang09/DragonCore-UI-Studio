(function () {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function run() {
    const lines = [];
    let passed = 0, failed = 0;
    const check = (name, condition, detail) => {
      if (condition) { passed++; lines.push('PASS | 外壳 | ' + name + (detail ? ' | ' + detail : '')); }
      else { failed++; lines.push('FAIL | 外壳 | ' + name + (detail ? ' | ' + detail : '')); }
    };
    const byId = (id) => document.getElementById(id);
    let projectId = '';
    try {
      check('真实页面已加载五区导航', document.querySelectorAll('#workspace-nav [data-workspace]').length === 5);
      const p = await DC.projects.create({ name: '外壳自动验收' });
      projectId = p.id;
      await DC.projects.open(p.id);
      DC.launcher.showEditor();
      check('无配置时显示设计空状态', !byId('canvas-empty').hidden && byId('canvas-scroll').classList.contains('no-doc'));

      const d = DC.templates.backpack();
      const project = DC.projects.active();
      project.docs[d.id] = d;
      project.order.push(d.id);
      project.lastDocId = d.id;
      DC.S.docs = project.docs;
      DC.S.order = project.order;
      DC.S.active = d.id;
      DC.store.invalidateDocPool();
      DC.store.resetHistory();
      await DC.projects.saveNow();
      DC.app.refreshAll();
      DC.launcher.refreshSaveState();
      await sleep(50);
      check('创建配置后空状态消失', byId('canvas-empty').hidden && DC.store.doc().comps.length > 0,
        DC.store.doc().comps.length + ' 个组件');
      check('保存状态同步', byId('save-state').textContent === '已保存', byId('save-state').textContent);

      const order = ['design', 'assets', 'logic', 'run', 'release'];
      for (const name of order) {
        byId('workspace-tab-' + name).click();
        const page = byId('workspace-' + name);
        check('工作区可切换 ' + name, DC.workspaces.current() === name && !page.hidden
          && getComputedStyle(page).display !== 'none'
          && byId('workspace-tab-' + name).getAttribute('aria-selected') === 'true');
        check('工作区上下文操作 ' + name, Array.from(byId('workspace-context').querySelectorAll('[data-command]'))
          .some((button) => button.getClientRects().length > 0));
      }
      check('工作区偏好已持久化', DC.prefs.get('activeWorkspace') === 'release', DC.prefs.get('activeWorkspace'));
      DC.workspaces.show('assets', false);
      const stats = DC.workspaces.stats();
      check('资源统计读取真实项目', stats.docs.length === 1 && stats.comps === d.comps.length,
        stats.docs.length + ' 界面 / ' + stats.comps + ' 组件');

      const sampleText = await (await fetch('/samples/Gui/背包.yml')).text();
      const sampleDoc = DC.io.yamlToDoc(DC.YAML.parse(sampleText), '官方背包验收');
      const sampleYaml = DC.YAML.stringify(DC.io.docToYaml(sampleDoc), { quote: true });
      const reimported = DC.io.yamlToDoc(DC.YAML.parse(sampleYaml), '官方背包回写');
      const sampleYaml2 = DC.YAML.stringify(DC.io.docToYaml(reimported), { quote: true });
      const digest = async (text) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))))
        .map((b) => b.toString(16).padStart(2, '0')).join('');
      const sampleHash1 = await digest(sampleYaml), sampleHash2 = await digest(sampleYaml2);
      check('官方 YAML 导入导出回写哈希稳定', sampleDoc.comps.length > 0 && sampleHash1 === sampleHash2,
        sampleDoc.comps.length + ' 组件 / ' + sampleHash1.slice(0, 16));
      DC.S.docs[sampleDoc.id] = sampleDoc;
      DC.S.order.push(sampleDoc.id);
      DC.S.active = sampleDoc.id;
      DC.store.invalidateDocPool();
      const exportFiles = await DC.io.buildExportFiles();
      const names = exportFiles.map((f) => f.name);
      const exportedSample = exportFiles.find((f) => /服务端\/Gui\/官方背包验收\.yml$/.test(f.name));
      check('发布包条目与真实样本回写', !!exportedSample && names.every((n) => !n.split('/').includes('..'))
        && names.filter((n) => /服务端\/Gui\/.*\.yml$/.test(n)).length === 2,
        names.length + ' 条目 / ' + (exportedSample ? exportedSample.data.length : 0) + ' 字节');

      DC.workspaces.show('design', false);
      const inspectorTabs = Array.from(document.querySelectorAll('.inspector-tab')).map((b) => b.textContent.trim());
      check('属性面板五个分类', inspectorTabs.join(',') === '布局,外观,交互,动画,高级', inspectorTabs.join(','));
      const interactionTab = document.querySelector('.inspector-tab[data-insp-tab="interaction"]');
      interactionTab.click();
      const categories = Array.from(document.querySelectorAll('.inspector .is-group'))
        .filter((g) => getComputedStyle(g).display !== 'none')
        .map((g) => g.dataset.inspCategory).filter(Boolean);
      check('交互分类只显示交互属性', categories.length > 0 && categories.every((v) => v === 'interaction'), categories.join(','));

      interactionTab.focus();
      DC.project.openSettings('constants');
      await sleep(0);
      const dialog = byId('modal-root').querySelector('[role="dialog"]');
      check('项目设置对话框语义与初始焦点', dialog && dialog.getAttribute('aria-modal') === 'true'
        && dialog.contains(document.activeElement));
      const tabs = Array.from(document.querySelectorAll('.proj-tab'));
      check('项目设置保留八页签并分组', tabs.length === 8 && tabs.every((b) => !!b.dataset.group),
        tabs.map((b) => b.dataset.group).join('/'));
      const dialogButtons = Array.from(dialog.querySelectorAll('button:not([disabled])')).filter((b) => b.getClientRects().length);
      const lastDialogButton = dialogButtons[dialogButtons.length - 1];
      lastDialogButton.focus();
      lastDialogButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      check('对话框键盘焦点不会逸出', dialog.contains(document.activeElement));
      DC.modal.close();
      check('关闭对话框恢复触发焦点', document.activeElement === interactionTab);

      DC.settings.open();
      check('编辑器设置明确不写入项目', byId('view-settings').querySelector('.set-title').textContent === '编辑器设置'
        && byId('view-settings').textContent.includes('不写入项目'));
      DC.settings.close();

      DC.workspaces.show('run', false);
      DC.runtime.open();
      await sleep(80);
      check('运行面板五步流程', document.querySelectorAll('.rt-step').length === 5
        && !!document.querySelector('.rt-step.active'),
        JSON.stringify({ open: DC.runtime.isOpen(), root: !!byId('runtime-panel'), hidden: byId('runtime-panel') && byId('runtime-panel').hidden, steps: document.querySelectorAll('.rt-step').length }));
      const tipButtonIds = ['rt-start', 'rt-stop', 'rt-restart', 'rt-reload-gui', 'rt-deploy', 'rt-instance', 'rt-project-config', 'rt-reset', 'rt-clear-gui'];
      const missingTips = tipButtonIds.filter((id) => {
        const button = byId(id);
        return !button || !button.title || !button.parentElement || button.parentElement.dataset.tip !== button.title;
      });
      check('运行与维护按钮均有悬停说明', missingTips.length === 0, missingTips.join(',') || tipButtonIds.length + ' 个按钮');
      const stopButton = byId('rt-stop');
      const stopTip = stopButton && stopButton.parentElement;
      const disabledTipReady = !!stopButton && stopButton.disabled && !!stopTip
        && getComputedStyle(stopButton).pointerEvents === 'none'
        && getComputedStyle(stopTip).pointerEvents !== 'none';
      if (stopTip) {
        DC.tip.hide();
        stopTip.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 420, clientY: 260 }));
        await sleep(380);
      }
      const visibleTip = document.querySelector('.ui-tip.on');
      check('禁用按钮悬停仍显示作用说明', disabledTipReady && !!visibleTip
        && visibleTip.textContent.includes('停止当前测试服务端'),
        JSON.stringify({ disabled: stopButton && stopButton.disabled, pointerEvents: stopButton && getComputedStyle(stopButton).pointerEvents, visible: !!visibleTip, text: visibleTip && visibleTip.textContent }));
      DC.tip.hide();
      const consoleButton = byId('rt-client-console');
      check('客户端控制台开关默认隐藏且有说明', !!consoleButton
        && consoleButton.textContent.trim() === 'Java 控制台：隐藏'
        && consoleButton.title.includes('javaw')
        && consoleButton.parentElement.dataset.tip === consoleButton.title,
        consoleButton && consoleButton.textContent.trim());
      if (consoleButton) {
        consoleButton.click();
        await sleep(30);
        check('客户端控制台可切换为显示并保存', DC.runtime.state.cfg.clientConsoleVisible === true
          && consoleButton.textContent.trim() === 'Java 控制台：显示'
          && runtimeAPI.runtime.__projectConfig().clientConsoleVisible === true,
          JSON.stringify(runtimeAPI.runtime.__projectConfig()));
        consoleButton.click();
        await sleep(30);
        check('客户端控制台可切回隐藏并保存', DC.runtime.state.cfg.clientConsoleVisible === false
          && consoleButton.textContent.trim() === 'Java 控制台：隐藏'
          && runtimeAPI.runtime.__projectConfig().clientConsoleVisible === false,
          JSON.stringify(runtimeAPI.runtime.__projectConfig()));
      }
      runtimeAPI.runtime.__setClientLog('历史客户端日志');
      const clientTab = Array.from(document.querySelectorAll('.rt-tabs button')).find((button) => button.textContent.trim() === '客户端日志');
      if (clientTab) clientTab.click();
      await sleep(60);
      check('客户端日志页签读取游戏日志文件', !!byId('rt-log') && byId('rt-log').textContent.includes('历史客户端日志'),
        byId('rt-log') && byId('rt-log').textContent.slice(0, 80));
      runtimeAPI.runtime.__emit({ type: 'client-log', lines: [{ text: '实时 Java 输出', stream: 'out' }] });
      await sleep(0);
      check('客户端 Java 输出实时追加到编辑器', byId('rt-log').textContent.includes('实时 Java 输出')
        && DC.runtime.state.clientLog.includes('实时 Java 输出'), byId('rt-log').textContent.slice(-80));
      const clearLogButton = Array.from(document.querySelectorAll('.rt-tabs button'))
        .find((button) => button.textContent.trim() === '清空日志');
      if (clearLogButton) clearLogButton.click();
      await sleep(80);
      check('清空客户端日志后旧内容不会恢复', DC.runtime.state.clientLog === ''
        && !byId('rt-log').textContent.includes('实时 Java 输出')
        && !byId('rt-log').textContent.includes('历史客户端日志'), JSON.stringify({ log: DC.runtime.state.clientLog, rendered: byId('rt-log').textContent.trim() }));
      const consoleTab = Array.from(document.querySelectorAll('.rt-tabs button')).find((button) => button.textContent.trim() === '服务端控制台');
      if (consoleTab) consoleTab.click();
      await sleep(500);
      runtimeAPI.runtime.__syncCalls();
      const liveComp = DC.store.doc().comps[0];
      const liveOldX = liveComp.p.x;
      liveComp.p.x = 4321;
      DC.store.emit('liveprop');
      await sleep(1100);
      const liveCalls = runtimeAPI.runtime.__syncCalls();
      check('liveprop 编辑触发实时同步且内容不是旧缓存', liveCalls.length > 0
        && liveCalls.some((call) => call.gui.some((file) => file.data.includes('4321'))),
        JSON.stringify({ calls: liveCalls.length, hasNewValue: liveCalls.some((call) => call.gui.some((file) => file.data.includes('4321'))) }));
      liveComp.p.x = liveOldX;
      clearTimeout(DC.runtime.state.syncTimer);
      const maintenance = document.querySelector('.rt-maintenance');
      check('危险维护操作默认隔离', maintenance && !maintenance.open
        && maintenance.querySelectorAll('.danger').length >= 2,
        JSON.stringify({ found: !!maintenance, open: maintenance && maintenance.open, danger: maintenance && maintenance.querySelectorAll('.danger').length }));
      const deployResult = await DC.runtime.deploy();
      await sleep(0);
      const history = await DC.projects.listFileHistory(projectId);
      check('部署成功后记录被覆盖文件历史', !!deployResult && deployResult.ok
        && history.some((item) => item.name === '背包.yml'), JSON.stringify(history.map((item) => item.name)));
      check('运行中部署保留运行状态并提示重载界面', !!deployResult && deployResult.report.running === true
        && byId('toast-root').textContent.includes('服务端运行中，点「重载界面」生效'),
        byId('toast-root').textContent.trim());
      DC.runtime.close();

      DC.workspaces.show('design', false);
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
      check('命令搜索键盘入口', !!document.querySelector('.cmdk-root'));
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true }));
    } catch (error) {
      failed++;
      lines.push('FAIL | 外壳 | 执行异常 | ' + (error && error.stack || error));
    } finally {
      try { DC.runtime.close(); } catch (e) {}
      try { DC.modal.close(); } catch (e) {}
      try { DC.project.closeSettings(); } catch (e) {}
      try { DC.settings.close(); } catch (e) {}
      try { DC.launcher.showLauncher(); } catch (e) {}
      if (projectId) {
        try { await DC.projects.remove(projectId); } catch (e) { lines.push('FAIL | 外壳 | 清理测试项目 | ' + e.message); failed++; }
      }
      try { DC.prefs.set('activeWorkspace', 'design'); } catch (e) {}
    }
    lines.push('SHELL ' + passed + '/' + (passed + failed));
    return lines.join('\n');
  }

  window.DCWorkspaceShellTest = Object.freeze({ run });
})();
