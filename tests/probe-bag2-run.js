/* 探针：导入真实用户文件 背包2.yml（裸 w/h 比例坐标），两种画布尺寸下截图对比 */
(function () {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = [];
  const dump = (n, v) => out.push(n + ' :: ' + v);

  async function run() {
    const DC = window.DC;
    const S = DC.S, store = DC.store;
    const el = document.getElementById('RESULT');
    for (let i = 0; i < 120 && !(DC.projects && DC.projects.active() && store.doc()); i++) await wait(50);

    const r1 = await fetch('/tests/fixtures/%E8%83%8C%E5%8C%852.yml');
    const text1 = await r1.text();
    const an = DC.io.analyzeCanvasNeed(text1, DC.io.yamlToDoc(DC.YAML.parse(text1), '背包2'));
    dump('向导判定(现状)', 'need=' + an.need + ' screenExpr=' + an.usesScreenExpr + ' overflow=' + an.overflowN + ' （修复后应 need=true）');

    /* 正式导入为当前文档 */
    const d = DC.io.yamlToDoc(DC.YAML.parse(text1), '背包2');
    d.match = 'custom'; d.matchCustom = '背包2';
    S.docs[d.id] = d; S.order.push(d.id); S.active = d.id; S.sel = [];
    document.body.classList.remove('view-launcher', 'view-project');
    document.body.classList.add('view-editor');
    S.view = 'editor';
    if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
    store.resetHistory();
    DC.app.refreshAll();
    await wait(900);

    dump('组件数', d.comps.length + '（texture ' + d.comps.filter((c) => c.type === 'texture').length
      + ' / slot ' + d.comps.filter((c) => c.type === 'slot').length + ' / entity ' + d.comps.filter((c) => c.type === 'entity').length
      + ' / label ' + d.comps.filter((c) => c.type === 'label').length + '）');

    /* 480×270（现状默认）截图 */
    d.canvas = { w: 480, h: 270 };
    DC.app.refreshAll();
    await wait(600);
    dump('480画布', '实体顶=' + JSON.stringify((() => { const e = d.comps.find((c) => c.type === 'entity'); const lo = DC.render.layoutOf(e); return Math.round(lo.top); })()) + '（负数=戳出画布顶）');
    window.__bagShot = '480';
    document.title = 'SHOT-480';
    el.textContent = 'PROBE\n' + out.join('\n');

    /* 等外部截图后再切 960×540 */
    await wait(1500);
    d.canvas = { w: 960, h: 540 };
    DC.app.refreshAll();
    await wait(600);
    const e2 = d.comps.find((c) => c.type === 'entity');
    dump('960画布', '实体顶=' + Math.round(DC.render.layoutOf(e2).top));
    /* 数值核实：槽位间距与 yml 比例是否一致 */
    const g1 = d.comps.find((c) => c.name === '背包格子1-1_slot');
    const g2 = d.comps.find((c) => c.name === '背包格子1-2_slot');
    const g9 = d.comps.find((c) => c.name === '背包格子1-9_slot');
    const hd = d.comps.find((c) => c.name === '头部槽位_slot');
    dump('格子间距', '1-1左=' + Math.round(DC.render.layoutOf(g1).left * 10) / 10
      + ' 1-2左=' + Math.round(DC.render.layoutOf(g2).left * 10) / 10
      + ' 1-9左=' + Math.round(DC.render.layoutOf(g9).left * 10) / 10
      + '（期望 467.5 / 502.1 / 741.1）'
      + ' 宽=' + Math.round(DC.render.layoutOf(g1).dw * 10) / 10 + '（期望 32.2）');
    dump('头部槽位', '左=' + Math.round(DC.render.layoutOf(hd).left * 10) / 10 + '（期望 199.7） 顶=' + Math.round(DC.render.layoutOf(hd).top * 10) / 10 + '（期望 102.6）');
    /* 背景图占位框为何不可见 */
    const bg = d.comps.find((c) => c.name === '背包背景_texture');
    const bgLo = DC.render.layoutOf(bg);
    const bgNode = document.querySelector('.comp[data-id="' + bg.id + '"]') || document.getElementById(bg.id);
    const bgAll = Array.from(document.querySelectorAll('#stage-layer .comp')).find((n) => n.textContent.indexOf('bag/背景') >= 0 || (n.dataset && n.dataset.name === '背包背景_texture'));
    dump('背景组件', 'left=' + Math.round(bgLo.left) + ' top=' + Math.round(bgLo.top) + ' 宽=' + Math.round(bgLo.dw) + ' 高=' + Math.round(bgLo.dh)
      + ' DOM存在=' + !!bgNode + '（选择器命中 ' + !!bgAll + '）'
      + ' missing框=' + (bgNode ? (bgNode.querySelectorAll('.tx-missing').length) : '无节点')
      + ' 文本=' + (bgNode ? bgNode.textContent.slice(0, 30) : '')
      + ' visible=' + bg.p.visible + ' off=' + bg.off);
    dump('背景字段', 'type=' + bg.type + '（应为 texture）'
      + ' missing框=' + (bgNode ? bgNode.querySelectorAll('.tx-missing').length : '?')
      + ' innerHTML长=' + (bgNode ? bgNode.querySelector('.comp-inner').innerHTML.length : '?'));
    /* DOM 实测：对账布局期望（排除渲染层偏移） */
    const names960 = ['背包背景_texture', '头部槽位_slot', '背包格子1-1_slot', '背包格子1-2_slot', '头部骨槽位_slot', '左臂骨槽位_slot', '双生战魂_slot', '玩家模型_entity', '玩家_label', '战斗力_label'];
    names960.forEach((nm) => {
      const cc = d.comps.find((x) => x.name === nm);
      if (!cc) { dump('DOM ' + nm, '组件不存在'); return; }
      const node = document.querySelector('.comp[data-id="' + cc.id + '"]');
      if (!node) { dump('DOM ' + nm, '无DOM节点'); return; }
      const r = node.getBoundingClientRect();
      const lo = DC.render.layoutOf(cc);
      dump('DOM ' + nm, '实际left=' + Math.round(r.left) + ' top=' + Math.round(r.top) + ' w=' + Math.round(r.width) + ' h=' + Math.round(r.height)
        + ' | 期望画布内 left=' + Math.round(lo.left) + ' top=' + Math.round(lo.top) + ' w=' + Math.round(lo.dw) + ' h=' + Math.round(lo.dh));
    });
    window.__bagShot = '960';
    document.title = 'SHOT-960';
    el.textContent = 'PROBE\n' + out.join('\n');
    document.title = 'PROBE-DONE';
  }

  window.addEventListener('DOMContentLoaded', () => { run().catch((e) => { document.title = 'CRASH'; document.getElementById('RESULT').textContent = 'CRASH ' + (e && e.stack || e); }); });
})();
