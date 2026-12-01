/* 探针：真实服务器风格样例 YML 的导入端到端（Tab/变量待定/向导判定/体检） */
(function () {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = [];
  const dump = (n, v) => out.push(n + ' :: ' + v);

  async function run() {
    const DC = window.DC;
    const S = DC.S, store = DC.store;
    const el = document.getElementById('RESULT');
    for (let i = 0; i < 120 && !(DC.projects && DC.projects.active() && store.doc()); i++) await wait(50);

    /* 样例1：自动滚动公告（用取屏幕宽度 + 界面变量 + 运行时脚本设 x） */
    const r1 = await fetch('/samples/Gui/%E8%87%AA%E5%8A%A8%E6%BB%9A%E5%8A%A8%E5%85%AC%E5%91%8A.yml');
    const text1 = await r1.text();
    const d1 = DC.io.yamlToDoc(DC.YAML.parse(text1), '滚动公告');
    dump('公告·解析', '组件数=' + d1.comps.length + ' YAML告警=' + (DC.YAML.lastWarnings || []).length);
    const an1 = DC.io.analyzeCanvasNeed(text1, d1);
    dump('公告·向导判定', 'need=' + an1.need + ' screenExpr=' + an1.usesScreenExpr + ' overflow=' + an1.overflowN);
    let pendN = 0, allN = 0;
    d1.comps.forEach((c) => {
      ['x', 'y', 'width', 'height'].forEach((k) => {
        const v = c.p[k];
        if (v === undefined || v === '' || typeof v === 'number') return;
        allN++;
        if (!DC.render.evalNumCheck(v, 0).ok) pendN++;
      });
    });
    dump('公告·待定坐标', pendN + '/' + allN + ' 个表达式字段待定');
    // 往返：导入→导出→再导入，组件数一致
    const y1 = DC.YAML.stringify(DC.io.docToYaml(d1), { quote: true });
    dump('公告·导出前12行', y1.split('\n').slice(0, 12).map((l) => l.slice(0, 60)).join(' | '));
    const d1b = DC.io.yamlToDoc(DC.YAML.parse(y1), '滚动公告回环');
    dump('公告·往返', d1b.comps.length === d1.comps.length ? '一致 ' + d1.comps.length : '不一致 ' + d1b.comps.length + '/' + d1.comps.length
      + ' YAML告警=' + (DC.YAML.lastWarnings || []).map((w) => w.slice(0, 50)).join(' | '));

    /* 样例2：huds.yml（HUD + 取变量表达式宽高） */
    const r2 = await fetch('/samples/Gui/huds.yml');
    const text2 = await r2.text();
    const d2 = DC.io.yamlToDoc(DC.YAML.parse(text2), 'HUD样例');
    dump('HUD·解析', '组件数=' + d2.comps.length + ' match=' + d2.match + ' hideHud=' + (d2.hideHud || []).length);
    const an2 = DC.io.analyzeCanvasNeed(text2, d2);
    dump('HUD·向导判定', 'need=' + an2.need + ' screenExpr=' + an2.usesScreenExpr);
    const visN = d2.comps.filter((c) => DC.render.evalNumCheck(c.p.x, 0).ok && typeof c.p.y === 'number').length;
    dump('HUD·坐标可求值情况', visN + '/' + d2.comps.length + ' 个组件 x 可直接求值');

    /* 画布尺寸应用模拟：向导选 960×540 后超界组件是否消失 */
    const d3 = DC.io.yamlToDoc(DC.YAML.parse(text1), '滚动公告960');
    d3.canvas = { w: 960, h: 540 };
    const an3 = DC.io.analyzeCanvasNeed(text1, d3);
    dump('公告·960画布', 'overflow=' + an3.overflowN + '（应比 480 时少或为 0）');

    document.title = 'PROBE-DONE';
    el.textContent = 'PROBE\n' + out.join('\n');
  }

  window.addEventListener('DOMContentLoaded', () => { run().catch((e) => { document.title = 'CRASH'; document.getElementById('RESULT').textContent = 'CRASH ' + (e && e.stack || e); }); });
})();
