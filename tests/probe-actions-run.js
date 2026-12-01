/* 探针：动作目录 → 引导表单 → 插入链路逐步检查 */
(function () {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = [];
  const dump = (n, v) => out.push(n + ' :: ' + v);

  async function run() {
    const DC = window.DC;
    const S = DC.S, store = DC.store;
    const el = document.getElementById('RESULT');

    for (let i = 0; i < 120 && !(DC.projects && DC.projects.active() && store.doc()); i++) await wait(50);

    const cd = DC.templates.blank('目录交互测试');
    cd.comps = [{ id: 'CAT1', name: '目录按钮', type: 'texture', p: { x: 10, y: 10, width: 60, height: 20 }, actions: { click: '' }, parent: null }];
    S.docs[cd.id] = cd; S.order.push(cd.id); S.active = cd.id; S.sel = ['CAT1'];
    document.body.classList.remove('view-launcher', 'view-project');
    document.body.classList.add('view-editor');
    S.view = 'editor';
    DC.app.refreshAll(); DC.inspector.render(); await wait(50);

    const comp = cd.comps[0];
    dump('0 初始', 'actions.click=' + JSON.stringify(comp.actions.click));
    let tas = document.querySelectorAll('#inspector .actions-editor .code-assist textarea');
    dump('1 渲染', 'textarea数=' + tas.length + ' folded=' + (document.querySelector('#inspector .is-group.collapsed') ? '有' : '无'));

    const catBtn = Array.from(document.querySelectorAll('#inspector .actions-editor .act-toolbar button')).find((b) => b.textContent === '选择动作…');
    dump('2 按钮', !!catBtn);
    if (!catBtn) { throw new Error('no catBtn'); }
    catBtn.click(); await wait(30);
    dump('3 目录', '分类数=' + document.querySelectorAll('#modal-root .act-cat').length);
    const closeItem = Array.from(document.querySelectorAll('#modal-root .act-cat-item')).find((b) => {
      const nm = b.querySelector('.act-cat-name');
      return nm && nm.textContent === '关闭界面';
    });
    dump('4 关闭界面项', !!closeItem);
    closeItem.click(); await wait(30);
    dump('5 表单', '标题=' + ((document.querySelector('#modal-root .modal-head h3') || {}).textContent || ''));
    const insBtn = Array.from(document.querySelectorAll('#modal-root button')).find((b) => b.textContent === '插入到光标处');
    dump('6 插入按钮', !!insBtn);

    // 直接抓当前行 textarea 的引用，看插入后值去哪了
    tas = document.querySelectorAll('#inspector .actions-editor .code-assist textarea');
    const ta0 = tas[0];
    dump('7 当前ta', '值=' + JSON.stringify(ta0 ? ta0.value.slice(0, 30) : 'null') + ' connected=' + (ta0 && ta0.isConnected));

    if (insBtn) {
      insBtn.click(); await wait(30);
      dump('8 插入后ta', JSON.stringify(ta0 && ta0.value.slice(0, 40)));
      dump('9 插入后comp', 'actions.click=' + JSON.stringify(comp.actions.click).slice(0, 40));
      // 找所有 textarea 看值落在哪
      const all = Array.from(document.querySelectorAll('#inspector textarea'));
      dump('10 全部ta', all.map((t) => JSON.stringify((t.value || '').slice(0, 20))).join(' | '));
    }

    document.title = 'PROBE-DONE';
    el.textContent = 'PROBE\n' + out.join('\n');
  }

  window.addEventListener('DOMContentLoaded', () => { run().catch((e) => { document.title = 'CRASH'; document.getElementById('RESULT').textContent = 'CRASH ' + (e && e.stack || e); }); });
})();
