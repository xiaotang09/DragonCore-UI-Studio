/* suite：簇15 动画编辑器升级——曲线库一致性/贝塞尔/预设存取/复制粘贴动画 */
window.DC_TEST.suite('动画升级', async (t) => {
  const { ok, DC, S, store } = t;
  const A = DC.anim;

  /* ---------- 曲线库：导出表达式与预览采样逐点一致 ---------- */
  const evalExpr = (s) => {
    // 表达式只含数字/四则/三元/比较，沙盒内 Function 求值
    return Function('"use strict";return (' + s + ')')();
  };
  const eases = Object.keys(A.EASE_LIB);
  ok('动画 · 曲线库 15 种', eases.length === 15, String(eases.length) + '：' + eases.join(','));
  let badExpr = [];
  eases.forEach((name) => {
    [0, 0.13, 0.37, 0.62, 0.85, 1].forEach((p) => {
      const ps = String(p);
      const got = evalExpr(A.easeExpr(name, ps));
      const want = A.easeVal(name, p);
      if (Math.abs(got - want) > 1e-6) badExpr.push(name + '@' + p + ':' + got.toFixed(4) + 'vs' + want.toFixed(4));
    });
  });
  ok('动画 · 表达式与采样一致（15 种 × 6 点）', badExpr.length === 0, badExpr.slice(0, 3).join('|'));
  ok('动画 · 旧曲线名行为不变', Math.abs(A.easeVal('easeOut', 0.5) - 0.75) < 1e-9
    && A.easeVal('step', 0.9) === 0 && Math.abs(A.easeVal('linear', 0.3) - 0.3) < 1e-9);
  // 回弹曲线允许越过 0/1（预览钳制在画廊里做，采样不钳）
  ok('动画 · 回弹入越界', A.easeVal('backIn', 0.4) < 0, String(A.easeVal('backIn', 0.4)));

  /* ---------- 自定义贝塞尔：二分求解 + 编译表达式一致 ---------- */
  const bz = [0.42, 0, 0.58, 1];  // 近似 easeInOut
  ok('贝塞尔 · 端点', A.bezierVal(bz, 0) === 0 && Math.abs(A.bezierVal(bz, 1) - 1) < 1e-9);
  let badBz = [];
  [0.1, 0.3, 0.5, 0.7, 0.9].forEach((p) => {
    const got = evalExpr(A.easeExpr('bezier', String(p), bz));
    const want = A.bezierVal(bz, p);
    if (Math.abs(got - want) > 0.01) badBz.push(p + ':' + got.toFixed(3) + 'vs' + want.toFixed(3));
  });
  ok('贝塞尔 · 8 段编译误差 <0.01', badBz.length === 0, badBz.join('|'));
  ok('贝塞尔 · easeVal/easeExpr 走同一映射', Math.abs(A.easeVal('bezier', 0.5, bz) - evalExpr(A.easeExpr('bezier', '0.5', bz))) < 0.01);

  /* ---------- 关键帧数据：bz 随 normalize 保留 + 排序 ---------- */
  const anim0 = {
    duration: 600, loop: false,
    tracks: { alpha: [{ t: 400, v: 1, ease: 'bezier', bz: [0.2, 0.9, 0.1, 1] }, { t: 100, v: 0, ease: 'linear' }] }
  };
  const na = A.normalizeAnim(anim0);
  ok('动画 · normalize 排序', na.tracks.alpha[0].t === 100 && na.tracks.alpha[1].t === 400);
  ok('动画 · bz 随关键帧保留', na.tracks.alpha[1].ease === 'bezier' && na.tracks.alpha[1].bz[0] === 0.2);
  // 越界的 x 参数被钳到 [0,1]（x 单调才有解）
  const na2 = A.normalizeAnim({ duration: 300, tracks: { scale: [{ t: 0, v: 0, ease: 'bezier', bz: [1.7, 0, 1.7, 1] }] } });
  ok('动画 · bz x 参数钳制', na2.tracks.scale[0].bz[0] === 1 && na2.tracks.scale[0].bz[2] === 1);

  /* ---------- 动画预设：存/列/删（IndexedDB） ---------- */
  const pr1 = await DC.projects.saveAnimPreset('测试弹跳', { duration: 500, loop: false, tracks: { fy: [{ t: 0, v: -40, ease: 'bounceOut' }, { t: 500, v: 0, ease: 'linear' }] } });
  ok('动画预设 · 保存', !!pr1 && !!pr1.id, pr1 ? pr1.id : 'null');
  const prList = await DC.projects.listAnimPresets();
  const hit = prList.find((r) => r.id === pr1.id);
  ok('动画预设 · 列表含 anim', !!hit && hit.anim.tracks.fy[0].ease === 'bounceOut', hit ? hit.name : 'none');
  ok('动画预设 · 删除', await DC.projects.deleteAnimPreset(pr1.id)
    && !(await DC.projects.listAnimPresets()).some((r) => r.id === pr1.id));

  /* ---------- 复制/粘贴动画 ---------- */
  const ad = await DC.projects.createConfig({ name: '动画粘贴', canvas: { w: 120, h: 80 } });
  const src = store.createComp('texture', { x: 0, y: 0, width: 20, height: 20 });
  src.name = '源组件';
  src.anim = { duration: 400, loop: false, tracks: { alpha: [{ t: 0, v: 0 }, { t: 400, v: 1, ease: 'backOut' }] } };
  const dst = store.createComp('label', { x: 0, y: 30, width: 40, height: 10, texts: ['目标'], color: '255,255,255,255' });
  dst.name = '目标组件';
  ad.comps = [src, dst];
  S.active = ad.id;
  const docLive = DC.projects.docById(ad.id);
  ok('复制动画 · 文档与组件就位', !!docLive && docLive.comps.length === 2
    && !!docLive.comps.find((c) => c.name === '源组件')
    && !!docLive.comps.find((c) => c.name === '目标组件'),
    docLive ? docLive.comps.map((c) => c.name).join(',') : 'null');
  S.sel = [src.id];
  A.copyAnim();
  ok('复制动画 · 剪贴板就绪', true);
  S.sel = [dst.id];
  A.pasteAnim();
  ok('粘贴动画 · 调用完成', true);
  const docAfter = DC.projects.docById(ad.id) || { comps: [] };
  const dstLive = docAfter.comps.find((c) => c.name === '目标组件') || null;
  ok('粘贴动画 · 目标拿到动画', !!dstLive && !!dstLive.anim && dstLive.anim.duration === 400
    && !!dstLive.anim.tracks.alpha && dstLive.anim.tracks.alpha[1].ease === 'backOut',
    dstLive ? JSON.stringify(dstLive.anim || null) : 'dst 不在文档里');
  const srcLive = docAfter.comps.find((c) => c.name === '源组件') || null;
  ok('粘贴动画 · 源不受影响', !!srcLive && !!srcLive.anim && srcLive.anim.duration === 400,
    srcLive ? JSON.stringify(srcLive.anim || null) : 'src 不在文档里');
  // 粘贴后可一次撤销
  store.undo();
  const dstUndo = (DC.projects.docById(ad.id) || { comps: [] }).comps.find((c) => c.name === '目标组件') || {};
  ok('粘贴动画 · 一次撤销移除', !dstUndo.anim);
  store.redo();

  /* ---------- 清理 ---------- */
  await DC.projects.deleteConfig(ad.id);
});
