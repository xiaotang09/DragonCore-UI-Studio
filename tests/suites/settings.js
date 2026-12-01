/* suite：全局偏好 / 主题包 / 设置页 */
window.DC_TEST.suite('设置与主题', async (t) => {
  const { ok, DC } = t;
  const P = DC.prefs;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  ok('偏好模块存在', !!P && !!P.THEMES && P.THEMES.length >= 4, P && P.THEMES ? String(P.THEMES.length) : 'none');

  // 导入校验：非法主题/数值必须回退默认或 clamp
  P.fromJSON(JSON.stringify({
    theme: 'bad', mode: 'x', autosave: 'abc', snapshotMax: 0, gridSize: 999, accent: 'not-color'
  }));
  ok('导入设置被校验',
    P.get('theme') === 'forge' && P.get('mode') === 'dark' && P.get('autosave') === 600
    && P.get('snapshotMax') === 1 && P.get('gridSize') === 64 && P.get('accent') === '',
    [P.get('theme'), P.get('mode'), P.get('autosave'), P.get('snapshotMax'), P.get('gridSize')].join('/'));
  P.reset();

  // 主题包 × 明暗
  P.set('theme', 'frost');
  P.set('mode', 'dark');
  ok('主题包切换', document.body.dataset.theme === 'frost' && document.body.dataset.mode === 'dark',
    document.body.dataset.theme + '/' + document.body.dataset.mode);
  P.set('mode', 'light');
  ok('浅色模式生效', document.body.classList.contains('theme-light') && document.body.dataset.mode === 'light');
  P.set('theme', 'dragon');
  P.set('mode', 'dark');
  ok('深色模式恢复', !document.body.classList.contains('theme-light') && document.body.dataset.theme === 'dragon');
  P.set('theme', 'sunmoon');
  P.set('mode', 'light');
  ok('日月浅色可切换', document.body.dataset.theme === 'sunmoon' && document.body.dataset.mode === 'light');

  let savedPrefs = null;
  try { savedPrefs = JSON.parse(localStorage.getItem(P.KEY) || 'null'); } catch (e) { savedPrefs = null; }
  ok('设置写入本地', !!savedPrefs && savedPrefs.theme === 'sunmoon' && savedPrefs.mode === 'light',
    savedPrefs ? savedPrefs.theme + '/' + savedPrefs.mode : 'none');

  P.set('mode', 'auto');
  ok('跟随系统模式', P.get('mode') === 'auto' && ['dark', 'light'].indexOf(document.body.dataset.mode) >= 0,
    P.get('mode') + '/' + document.body.dataset.mode);
  P.set('mode', 'light');

  // 外观细节
  P.set('font', 'large');
  P.set('density', 'compact');
  P.set('radius', 'large');
  P.set('motion', false);
  ok('字号/密度/圆角/动效落地',
    document.body.dataset.font === 'large' && document.body.dataset.density === 'compact'
    && document.body.dataset.radius === 'large' && document.body.dataset.motion === 'off',
    ['font', 'density', 'radius', 'motion'].map((k) => document.body.dataset[k]).join('/'));
  P.set('accent', '#22d3ee');
  const accent = getComputedStyle(document.body).getPropertyValue('--accent').trim().toLowerCase();
  ok('自定义强调色生效', accent === '#22d3ee', accent);
  ok('主色对比字色', P.onAccentOf('#d9a441') === '#201008' && P.onAccentOf('#4c6ef5') === '#201008',
    P.onAccentOf('#d9a441') + '/' + P.onAccentOf('#4c6ef5'));
  P.set('accent', '');

  // 画布偏好同步到编辑器状态
  P.set('grid', false);
  P.set('snap', false);
  ok('网格与吸附同步', DC.S.grid === false && DC.S.snap === false);
  P.set('grid', true);
  P.set('snap', true);

  // 设置页
  DC.settings.open();
  await wait(90);
  ok('设置页打开', document.body.classList.contains('view-settings') && document.body.dataset.mode === 'light');
  ok('设置页 8 个分区', document.querySelectorAll('#view-settings .set-sec').length === 8,
    document.querySelectorAll('#view-settings .set-sec').length + ' 个');
  ok('主题画廊 ' + P.THEMES.length + ' 套', document.querySelectorAll('#view-settings .theme-card').length === P.THEMES.length,
    document.querySelectorAll('#view-settings .theme-card').length + ' 张');
  const themeDesc = document.querySelector('#view-settings .set-row-info span');
  ok('主题说明跟随主题数', !!themeDesc && themeDesc.textContent.indexOf(P.THEMES.length + ' 套风格') >= 0,
    themeDesc ? themeDesc.textContent : 'none');
  ok('设置页有实时预览', !!document.querySelector('#view-settings .sp-window'));
  ok('导航当前分区高亮', document.querySelectorAll('#view-settings .set-nav-item.on').length === 1,
    document.querySelectorAll('#view-settings .set-nav-item.on').length + ' 个');

  const search = document.querySelector('#view-settings .set-search');
  ok('打开设置自动聚焦搜索', document.activeElement === search);
  search.value = '快照';
  search.dispatchEvent(new Event('input'));
  const rows = Array.prototype.slice.call(document.querySelectorAll('#view-settings .set-row'));
  const shown = rows.filter((r) => r.style.display !== 'none');
  ok('设置搜索过滤', shown.length > 0 && shown.length < rows.length, shown.length + ' / ' + rows.length);
  ok('设置搜索高亮', document.querySelectorAll('#view-settings .set-row.q-hit').length > 0);
  search.value = '';
  search.dispatchEvent(new Event('input'));

  // Esc 应先关弹窗，而不是退出设置页
  DC.modal.open({ title: '设置页 Esc 测试', body: (b) => b.appendChild(DC.modal.hint('测试')) });
  const mr = document.getElementById('modal-root');
  const openBefore = mr.classList.contains('open');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await wait(30);
  ok('Esc 先关弹窗不退出设置',
    openBefore && !mr.classList.contains('open') && document.body.classList.contains('view-settings'),
    'before=' + openBefore + ' cls=' + document.body.className + ' modal=' + mr.classList.contains('open'));
  DC.modal.close();

  // 主题快速面板
  const anchor = document.getElementById('btn-theme');
  DC.settings.toggleThemePop(anchor);
  ok('主题快速面板 ' + P.THEMES.length + ' 张卡', document.querySelectorAll('#theme-pop .tp-card').length === P.THEMES.length,
    document.querySelectorAll('#theme-pop .tp-card').length + ' 张');
  DC.settings.toggleThemePop(anchor);
  ok('主题快速面板可关闭', !document.getElementById('theme-pop'));

  DC.settings.close();
  ok('关闭设置回到编辑器', !document.body.classList.contains('view-settings') && document.body.classList.contains('view-editor'));

  // 新建项目默认画布
  P.set('defaultCanvasW', 800);
  P.set('defaultCanvasH', 600);
  const pr = await DC.projects.create({ name: '画布默认测试' });
  ok('新项目使用全局默认画布', pr.settings.defaultCanvas.w === 800 && pr.settings.defaultCanvas.h === 600,
    pr.settings.defaultCanvas.w + 'x' + pr.settings.defaultCanvas.h);
  await DC.projects.remove(pr.id);

  // 快照上限
  P.set('snapshotMax', 2);
  const act = DC.projects.active();
  if (act) {
    for (let i = 0; i < 3; i++) await DC.projects.createSnapshot('上限测试' + i);
    const list = await DC.projects.listSnapshots(act.id);
    ok('快照上限生效', list.length <= 2, list.length + ' 份');
    for (const s of list) await DC.projects.removeSnapshot(s.id);
  }

  // 自动保存关闭提示
  let sp = document.getElementById('save-state');
  const tempState = !sp;
  if (!sp) {
    sp = document.createElement('span');
    sp.id = 'save-state';
    document.body.appendChild(sp);
  }
  P.set('autosave', 0);
  DC.launcher.refreshSaveState();
  ok('自动保存关闭提示', sp.textContent.indexOf('自动保存已关闭') >= 0, sp.textContent);
  if (tempState) sp.remove();

  // 恢复默认
  P.reset();
  ok('恢复默认设置', P.get('theme') === 'forge' && P.get('mode') === 'dark' && P.get('font') === 'standard'
    && P.get('grid') === true && P.get('snap') === true && P.get('autosave') === 600,
    P.get('theme') + '/' + P.get('mode') + '/' + P.get('font'));
});

/* suite：设置视图状态机（视图类唯一性 / 打开可见可滚 / 关闭必隐藏 / 外部切换自动中止） */
window.DC_TEST.suite('设置视图状态机', async (t) => {
  const { ok, DC } = t;
  const S = DC.S, store = DC.store;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const bodyCls = () => document.body.className;
  const root = () => document.getElementById('view-settings');
  const visOf = () => { const r = root(); return r ? getComputedStyle(r).display : 'null'; };
  const cleanCls = bodyCls();
  const prevView = S.view;

  // 回到编辑器视图作为起点
  document.body.classList.remove('view-launcher', 'view-project', 'view-settings');
  document.body.classList.add('view-editor');
  S.view = 'editor';

  DC.settings.open();
  await wait(120);
  ok('设置打开·视图类唯一', bodyCls().indexOf('view-settings') >= 0
    && bodyCls().indexOf('view-launcher') < 0 && bodyCls().indexOf('view-project') < 0
    && bodyCls().indexOf('view-editor') < 0, bodyCls());
  ok('设置打开·实际可见', visOf() === 'flex', visOf());
  const main = root().querySelector('.set-main');
  ok('设置打开·内容可滚动', !!main && main.scrollHeight > main.clientHeight,
    main ? main.scrollHeight + '/' + main.clientHeight : 'null');
  ok('设置打开·状态同步', S.view === 'settings' && DC.settings.isOpen() === true, S.view + '/' + DC.settings.isOpen());

  // 关闭（模拟点 ✕）
  DC.settings.close();
  await wait(120);
  ok('设置关闭·实际隐藏', visOf() === 'none', visOf());
  ok('设置关闭·视图类已清', bodyCls().indexOf('view-settings') < 0, bodyCls());
  ok('设置关闭·回到编辑器', bodyCls().indexOf('view-editor') >= 0 && S.view === 'editor', bodyCls());

  // 外部切视图时自动中止（防一半一半）
  DC.settings.open();
  await wait(80);
  DC.launcher.showLauncher();
  await wait(80);
  ok('外部切视图·设置自动中止', DC.settings.isOpen() === false && bodyCls().indexOf('view-settings') < 0,
    DC.settings.isOpen() + '/' + bodyCls());
  ok('外部切视图·目标视图唯一', bodyCls().indexOf('view-launcher') >= 0
    && bodyCls().split(/\s+/).filter((c) => /^view-/.test(c)).length === 1, bodyCls());

  // 复原
  document.body.className = cleanCls;
  S.view = prevView;
  if (DC.launcher && DC.launcher.showEditor && prevView === 'editor') { /* 保持原视图即可 */ }
});
