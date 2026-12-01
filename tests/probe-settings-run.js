/* 探针：实测设置视图三个 bug 现场（half-half / 无法关闭 / 交互死） */
(function () {
  const out = [];
  const dump = (n, v) => out.push(n + ' :: ' + v);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  async function run() {
    const DC = window.DC;
    const S = DC.S, store = DC.store;
    const el = document.getElementById('RESULT');

    for (let i = 0; i < 120 && !(DC.projects && DC.projects.active() && store.doc()); i++) await wait(50);
    dump('0 启动', 'doc=' + (store.doc() && store.doc().name));

    const bodyCls = () => document.body.className;
    const setView = () => {
      const root = document.getElementById('view-settings');
      const main = root && root.querySelector('.set-main');
      const nav = root ? root.querySelectorAll('.set-nav-item') : [];
      return {
        cls: bodyCls(),
        Sview: S.view,
        open: DC.settings.isOpen(),
        wrap: !!(root && root.querySelector('.set-wrap')),
        navN: nav.length,
        mainH: main ? main.scrollHeight + '/' + main.clientHeight : 'null',
        vis: root ? getComputedStyle(root).display : 'null'
      };
    };

    /* 场景 A：编辑器里打开设置 */
    document.body.classList.remove('view-launcher', 'view-project');
    document.body.classList.add('view-editor');
    S.view = 'editor';
    DC.settings.open();
    await wait(300);
    dump('A 打开后', JSON.stringify(setView()));

    /* A2：侧边栏点击是否生效（隐藏窗口里 smooth 动画可能不渲染，用 auto 再验证一次滚动通路） */
    const nav2 = document.querySelectorAll('#view-settings .set-nav-item')[2];
    const main = document.querySelector('#view-settings .set-main');
    let navClick = 'nav?';
    if (nav2 && main) {
      const target = main.querySelector('[data-sec="' + nav2.dataset.target + '"]');
      const top = target ? target.offsetTop : -1;
      nav2.click();
      await wait(1200);
      const afterSmooth = main.scrollTop;
      main.scrollTo({ top: top, behavior: 'auto' });
      await wait(250);
      navClick = '目标top=' + top + ' smooth后=' + afterSmooth + ' auto后=' + main.scrollTop
        + ' 高亮=' + (document.querySelector('#view-settings .set-nav-item.on') || {}).dataset?.target;
      main.dispatchEvent(new Event('scroll'));
      await wait(150);
      navClick += ' /手动scroll后高亮=' + (document.querySelector('#view-settings .set-nav-item.on') || {}).dataset?.target;
    }
    dump('A2 导航点击', navClick);

    /* A3：顶部按钮是否存在可点 */
    const xbtn = document.querySelector('#view-settings .set-close');
    dump('A3 关闭按钮', xbtn ? '存在 ' + (getComputedStyle(xbtn).display) : '不存在');

    /* 场景 B：打开设置时撤销 */
    store.transaction(() => { const c = store.comps()[0]; if (c) c.p.x = (c.p.x || 0) + 1; });
    const undid = store.undo();
    if (undid) DC.app.refreshAll();
    await wait(200);
    dump('B 撤销后', JSON.stringify(setView()));

    /* 场景 C：设置开着时外部切视图（拖入文件/打开工程等路径） */
    DC.launcher.showLauncher();
    await wait(200);
    dump('C 外部切视图后', JSON.stringify(setView()));

    /* C2：此时按关闭逻辑能否恢复 */
    DC.settings.close();
    await wait(200);
    dump('C2 close后', JSON.stringify(setView()));

    /* 场景 D：launcher 打开设置再返回 */
    DC.launcher.showLauncher();
    DC.settings.open();
    await wait(200);
    dump('D launcher打开', JSON.stringify(setView()));
    DC.settings.close();
    await wait(200);
    dump('D2 close后', JSON.stringify(setView()));

    /* 场景 E：编辑器打开设置后直接点 ✕ */
    document.body.classList.remove('view-launcher', 'view-project');
    document.body.classList.add('view-editor');
    S.view = 'editor';
    DC.settings.open();
    await wait(200);
    const xb = document.querySelector('#view-settings .set-close');
    if (xb) xb.click();
    await wait(200);
    dump('E 编辑器打开再点✕', JSON.stringify(setView()));

    document.title = 'PROBE-DONE';
    el.textContent = 'PROBE\n' + out.join('\n');
  }

  window.addEventListener('DOMContentLoaded', () => { run().catch((e) => { document.title = 'CRASH'; document.getElementById('RESULT').textContent = 'CRASH ' + (e && e.stack || e); }); });
})();
