/* 探针：端到端——导入真实配置 背包2.yml → 从仿真材质包补缺 → 画布出真实贴图
   readPackAssets 走真实主进程 IPC；只桩掉目录选择对话框（自动化无人工） */
(function () {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = [];
  const dump = (n, v) => out.push(n + ' :: ' + v);

  async function run() {
    const DC = window.DC;
    const S = DC.S, store = DC.store;
    const el = document.getElementById('RESULT');
    for (let i = 0; i < 120 && !(DC.projects && DC.projects.active() && store.doc()); i++) await wait(50);
    for (let i = 0; i < 100 && !window.__DCPackDir; i++) await wait(50);
    const dir = window.__DCPackDir || '';
    if (!dir) throw new Error('没有收到材质包目录');

    /* 只桩目录对话框，read-pack-assets 走真实主进程 IPC（opts 注入，contextBridge 成员只读不能覆盖） */
    const packOpts = { pickFolder: async () => ({ ok: true, path: dir }) };

    /* 导入 背包2.yml（真实用户文件） */
    const r1 = await fetch('/tests/fixtures/%E8%83%8C%E5%8C%852.yml');
    const text1 = await r1.text();
    const d = DC.io.yamlToDoc(DC.YAML.parse(text1), '背包2');
    d.match = 'custom'; d.matchCustom = '背包2';
    const cvP = DC.io.canvasWizardPrompt(text1, d); // 先拿 Promise（不 await，否则会等人工点击）
    await wait(120);
    const applyBtn = Array.from(document.querySelectorAll('#modal-root button')).find((b) => b.textContent === '应用并导入');
    dump('向导弹出', !!applyBtn);
    if (applyBtn) applyBtn.click();
    const picked = await Promise.race([cvP, new Promise((r2) => setTimeout(r2, 1500))]);
    dump('向导应用', JSON.stringify(picked));

    const pk = DC.projects.active();
    pk.docs[d.id] = d; if (pk.order.indexOf(d.id) < 0) pk.order.push(d.id);
    S.docs = pk.docs; S.order = pk.order; S.active = d.id; S.sel = [];
    document.body.classList.remove('view-launcher', 'view-project');
    document.body.classList.add('view-editor');
    S.view = 'editor';
    if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
    store.resetHistory();
    DC.app.refreshAll();
    await wait(600);

    /* 补缺前：缺图状态 */
    const bgBefore = d.comps.find((c) => c.name === '背包背景_texture');
    const bgNodeBefore = document.querySelector('.comp[data-id="' + bgBefore.id + '"] .tx-missing');
    dump('补缺前', '背景缺图占位=' + !!bgNodeBefore);

    /* 一键补缺（真实 IPC） */
    const miss0 = DC.assets.missingProjectPaths(pk);
    dump('缺失清单', miss0.length + ' 个');
    const flow = DC.assets.importFromPack(packOpts);
    /* 确认弹窗 → 点「选目录」 */
    await wait(60);
    const okBtn = Array.from(document.querySelectorAll('#modal-root button')).find((b) => b.textContent === '选目录');
    if (okBtn) okBtn.click();
    await Promise.race([flow, new Promise((r2) => setTimeout(r2, 8000))]);
    await wait(400);
    const bgNode = document.querySelector('.comp[data-id="' + bgBefore.id + '"]');
    const bgImg = bgNode && bgNode.querySelector('.tx-img');
    const bgMissing = bgNode && bgNode.querySelector('.tx-missing');
    dump('补缺后', '导入素材后缺失=' + DC.assets.missingProjectPaths(pk).length
      + ' 真实贴图渲染=' + !!bgImg
      + ' backgroundImage=' + (bgImg ? (bgImg.style.backgroundImage || '').slice(0, 34) : (bgMissing ? '仍缺图' : 'inner空'))
      + ' 素材库含bag背景=' + !!DC.assets.get('bag/背景.png'));
    dump('画布槽位/文字', 'slot节点=' + document.querySelectorAll('#stage-layer .comp[data-type="slot"]').length
      + ' label含变量占位=' + Array.from(document.querySelectorAll('#stage-layer .comp')).filter((n) => n.textContent.indexOf('%vault_eco_balance%') >= 0).length);
    dump('剩余缺失明细', JSON.stringify(DC.assets.missingProjectPaths(pk)));

    document.title = 'PROBE-DONE';
    el.textContent = 'PROBE\n' + out.join('\n');
  }

  window.addEventListener('DOMContentLoaded', () => { run().catch((e) => { document.title = 'PROBE-DONE'; document.getElementById('RESULT').textContent = 'CRASH ' + (e && e.stack || e); }); });
})();
