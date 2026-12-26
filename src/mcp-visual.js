/* ===========================================================
   mcp-visual.js — AI 视觉抓帧层（渲染层）
   - 真实画面抓取：切到目标界面/编辑器视图，显示纯净或编辑器模式，
     等渲染稳定后由主进程 capturePage 抓帧，再离屏重采样 / 高亮 / 标注
   - 支持动画中间帧（S.animPrev + DC.anim.frameValues）
   - 抓完完整还原用户界面状态（视图 / 活动界面 / 选区 / 预览设置）
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let last = null;
  /* 抓帧会临时改动真实界面状态：同一时刻只能有一个抓帧在跑（由这里串行，而不是靠主进程单队列） */
  let captureChain = Promise.resolve();
  const listeners = new Set();

  function mcpApi() {
    return (window.electronAPI && window.electronAPI.mcp) || null;
  }

  function errorOf(e) {
    return (e && e.message) || String(e || '未知错误');
  }

  function cloneJson(v) {
    try { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
  }

  function resolveDoc(docId) {
    if (docId) {
      if (S.docs && S.docs[docId]) return S.docs[docId];
      const hit = (S.order || []).map((id) => S.docs[id]).find((d) => d && d.name === docId);
      if (hit) return hit;
      const list = (S.order || []).map((id) => S.docs[id]).filter(Boolean)
        .map((d) => (d.name || '未命名') + '（' + d.id + '）').slice(0, 12).join('、');
      throw new Error('doc_id 不存在：' + docId + '。当前项目的界面：' + (list || '（无）'));
    }
    const d = DC.store.doc();
    if (!d) throw new Error('当前没有活动界面，请先调用 dc_create_doc 或 dc_open_project');
    return d;
  }

  function snapshotUi() {
    return {
      view: S.view,
      active: S.active,
      sel: (S.sel || []).slice(),
      groupPath: (S.groupPath || []).slice(),
      preview: !!S.preview,
      previewRes: S.previewRes ? Object.assign({}, S.previewRes) : null,
      guiSim: S.guiSim ? Object.assign({}, S.guiSim) : null,
      ws: (DC.workspaces && DC.workspaces.current) ? DC.workspaces.current() : 'design'
    };
  }

  function setViewClassOnly(v) {
    document.body.classList.remove('view-launcher', 'view-project', 'view-settings', 'view-editor');
    if (v) document.body.classList.add('view-' + v);
  }

  function restoreViewState(snap, doc) {
    if (!snap) return;
    try {
      if ((S.sel || []).length !== (snap.sel || []).length || (S.sel || []).some((x, i) => x !== snap.sel[i])) {
        S.sel = snap.sel.slice();
      }
      S.groupPath = snap.groupPath.slice();
      if (snap.view !== S.view) {
        if (snap.view === 'launcher') DC.launcher.showLauncher();
        else if (snap.view === 'project') DC.launcher.showProject();
        else if (snap.view === 'settings') { if (DC.settings) DC.settings.open(); }
        else {
          S.active = snap.active;
          DC.launcher.showEditor();
        }
      }
      if (snap.view === 'editor' && DC.workspaces && snap.ws && snap.ws !== 'design' && DC.workspaces.current && DC.workspaces.current() !== snap.ws) {
        DC.workspaces.show(snap.ws, false);
      }
      if (S.view === 'editor' || !S.view) {
        let changed = false;
        if (S.active !== snap.active) { S.active = snap.active; S.sel = snap.sel.slice(); S.groupPath = snap.groupPath.slice(); changed = true; }
        if (JSON.stringify(S.previewRes || null) !== JSON.stringify(snap.previewRes || null)) { S.previewRes = snap.previewRes; changed = true; }
        if (JSON.stringify(S.guiSim || null) !== JSON.stringify(snap.guiSim || null)) { S.guiSim = snap.guiSim; changed = true; }
        if (!!S.preview !== !!snap.preview) {
          S.preview = !!snap.preview;
          if (S.preview) { if (DC.anim && DC.anim.startAll) { try { DC.anim.startAll(); } catch (e) { /* ignore */ } } }
          else if (DC.anim && DC.anim.stopAll) { try { DC.anim.stopAll(); } catch (e) { /* ignore */ } }
          changed = true;
        }
        if (changed) { try { DC.app.refreshAll(); } catch (e) { try { DC.render.draw(); } catch (e2) { /* ignore */ } } }
      }
      if (doc && S.docs[snap.active] && S.project && S.project.lastDocId !== undefined) S.project.lastDocId = snap.active;
    } catch (e) { /* 还原失败不影响返回画面 */ }
  }

  async function nextFrames() {
    const raf = () => new Promise((res) => {
      let done = false;
      const fin = () => { if (!done) { done = true; res(); } };
      try { requestAnimationFrame(() => requestAnimationFrame(fin)); } catch (e) { fin(); }
      setTimeout(fin, 160);
    });
    await raf();
    await raf();
  }

  async function waitTextures(doc) {
    const urls = [];
    const seen = new Set();
    const add = (v) => {
      if (typeof v !== 'string' || !v) return;
      if (DC.assets && DC.assets.isColor && DC.assets.isColor(v)) return;
      if (/方法\s*\.|\?/.test(v)) return;
      if (seen.has(v)) return;
      seen.add(v);
      try {
        const u = DC.assets && DC.assets.url ? DC.assets.url(v) : '';
        if (u) urls.push(u);
      } catch (e) { /* ignore */ }
    };
    (doc.comps || []).forEach((c) => {
      if (!c || !c.p) return;
      if (c.type === 'texture') { add(c.p.texture); add(c.p.textureHovered); }
      if (c.p.font) add(c.p.font);
    });
    if (doc.bgAsset) add(doc.bgAsset);
    const waits = urls.slice(0, 80).map((u) => new Promise((res) => {
      let done = false;
      const fin = () => { if (!done) { done = true; res(); } };
      const img = new Image();
      img.onload = fin;
      img.onerror = fin;
      setTimeout(fin, 420);
      img.src = u;
    }));
    if (document.fonts && document.fonts.ready) {
      waits.push(waitOrTimeout(document.fonts.ready.catch(() => {}), 260));
    }
    await Promise.all(waits);
  }

  function waitOrTimeout(promise, ms) {
    return new Promise((res) => {
      let done = false;
      const fin = () => { if (!done) { done = true; res(); } };
      promise.then(fin, fin);
      setTimeout(fin, ms);
    });
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('图片解码失败'));
      img.src = src;
    });
  }

  function looksBlank(canvas) {
    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const w = canvas.width, h = canvas.height;
      if (!w || !h) return true;
      const data = ctx.getImageData(0, 0, w, h).data;
      const step = Math.max(1, Math.floor((w * h) / 4096)) * 4;
      let nonZero = 0, samples = 0;
      for (let i = 0; i < data.length; i += step) {
        samples++;
        if (data[i + 3] > 0 && (data[i] + data[i + 1] + data[i + 2]) > 0) nonZero++;
      }
      return samples > 0 && nonZero === 0;
    } catch (e) { return false; }
  }

  function missingAssetValue(v) {
    if (typeof v !== 'string' || !v.trim()) return false;
    if (/方法\s*\./.test(v) || v.indexOf('?') >= 0) return false;
    if (DC.assets && DC.assets.isColor && DC.assets.isColor(v)) return false;
    if (DC.assets && DC.assets.get && DC.assets.get(v)) return false;
    return true;
  }

  function boxesOf(doc) {
    const d = doc || DC.store.doc();
    if (!d) return { canvas: { w: 0, h: 0 }, items: [], outOfCanvas: [], overlaps: [], missingAssets: [] };
    const W = (d.canvas && d.canvas.w) || 480;
    const H = (d.canvas && d.canvas.h) || 270;
    const items = [];
    const missingAssets = [];
    (d.comps || []).forEach((c) => {
      if (!c) return;
      let box = null;
      try { box = DC.render.visualBox(c); } catch (e) { box = { x: 0, y: 0, w: 0, h: 0 }; }
      const editorOnly = !!(DC.isEditorOnly && DC.isEditorOnly(c.type));
      const out = !editorOnly && c.type !== 'group' && (box.x < -0.5 || box.y < -0.5 || box.x + box.w > W + 0.5 || box.y + box.h > H + 0.5);
      const item = {
        id: c.id, name: c.name, type: c.type, parent: c.parent || null,
        x: Math.round(box.x * 100) / 100, y: Math.round(box.y * 100) / 100,
        w: Math.round(box.w * 100) / 100, h: Math.round(box.h * 100) / 100,
        outOfCanvas: !!out
      };
      if (c.type === 'label' || c.type === 'text') {
        const t = Array.isArray(c.p.texts) ? c.p.texts.join(' ') : (c.p.texts || c.p.text || '');
        item.text = String(t).slice(0, 80);
      } else if (c.type === 'texture') {
        item.texture = String(c.p.texture || '').slice(0, 80);
      } else if (c.type === 'slot') {
        item.identifier = String(c.p.identifier || '').slice(0, 60);
      }
      items.push(item);
      if (!editorOnly) {
        ['texture', 'textureHovered', 'font'].forEach((k) => {
          const v = c.p && c.p[k];
          if (missingAssetValue(v)) missingAssets.push({ path: v, comp: c.name, compId: c.id, prop: k });
        });
      }
    });
    if (d.bgAsset && missingAssetValue(d.bgAsset)) missingAssets.push({ path: d.bgAsset, comp: '（画布背景）', compId: '', prop: 'bgAsset' });
    const overlaps = [];
    const solid = items.filter((it) => it.type !== 'group' && !(DC.isEditorOnly && DC.isEditorOnly(it.type)) && it.w > 0 && it.h > 0);
    const cap = Math.min(solid.length, 300);
    for (let i = 0; i < cap && overlaps.length < 20; i++) {
      for (let j = i + 1; j < cap && overlaps.length < 20; j++) {
        const a = solid[i], b = solid[j];
        if (a.parent && a.parent === b.parent) continue;
        const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (ix > 2 && iy > 2) overlaps.push({ a: a.name, b: b.name, width: Math.round(ix), height: Math.round(iy) });
      }
    }
    return {
      canvas: { w: W, h: H },
      count: items.length,
      items: items,
      outOfCanvas: items.filter((it) => it.outOfCanvas).map((it) => ({ id: it.id, name: it.name, x: it.x, y: it.y, w: it.w, h: it.h })),
      overlaps: overlaps,
      missingAssets: missingAssets.slice(0, 60)
    };
  }

  function drawLabelTag(ctx, text, x, y, outW) {
    const fs = Math.max(10, Math.round(outW / 56));
    ctx.font = '600 ' + fs + 'px "Microsoft YaHei", "Segoe UI", sans-serif';
    const padX = Math.round(fs * 0.45);
    const padY = Math.round(fs * 0.25);
    let tw = 0;
    try { tw = ctx.measureText(text).width; } catch (e) { tw = text.length * fs * 0.7; }
    const tw2 = Math.min(tw, outW - 8);
    const bw = tw2 + padX * 2;
    const bh = fs + padY * 2;
    let bx = x;
    let by = y - bh - 2;
    if (by < 0) by = y + 2;
    bx = Math.max(0, Math.min(bx, outW - bw));
    ctx.fillStyle = 'rgba(255,92,51,.92)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'top';
    ctx.fillText(text, bx + padX, by + padY, tw2);
  }

  function drawAnnotations(canvas, doc, opts) {
    const W = (doc.canvas && doc.canvas.w) || 480;
    const H = (doc.canvas && doc.canvas.h) || 270;
    const ctx = canvas.getContext('2d');
    const sx = canvas.width / W;
    const sy = canvas.height / H;
    const lw = Math.max(2, Math.round(canvas.width / 300));
    const isEditor = (c) => !!(DC.isEditorOnly && DC.isEditorOnly(c.type));
    const comps = doc.comps || [];
    const byKey = (k) => comps.find((c) => c && (c.id === k || c.name === k));
    if (opts.annotate) {
      ctx.save();
      ctx.lineWidth = Math.max(1, lw - 1);
      ctx.setLineDash([Math.max(2, lw * 2), Math.max(2, lw * 2)]);
      ctx.strokeStyle = 'rgba(255,255,255,.62)';
      ctx.fillStyle = 'rgba(255,255,255,.86)';
      const fs = Math.max(9, Math.round(canvas.width / 64));
      ctx.font = '500 ' + fs + 'px "Microsoft YaHei", sans-serif';
      ctx.textBaseline = 'top';
      comps.forEach((c) => {
        if (!c || c.type === 'group' || isEditor(c)) return;
        let b;
        try { b = DC.render.visualBox(c); } catch (e) { return; }
        if (!(b.w > 0) || !(b.h > 0)) return;
        ctx.strokeRect(b.x * sx, b.y * sy, b.w * sx, b.h * sy);
        ctx.fillText(String(c.name || c.id).slice(0, 18), b.x * sx + 2, b.y * sy + 2);
      });
      ctx.restore();
    }
    if (Array.isArray(opts.highlight_ids) && opts.highlight_ids.length) {
      ctx.save();
      ctx.lineWidth = lw;
      ctx.strokeStyle = '#ff5c33';
      opts.highlight_ids.forEach((k, i) => {
        const c = byKey(k);
        if (!c) return;
        let b;
        try { b = DC.render.visualBox(c); } catch (e) { return; }
        const x = b.x * sx, y = b.y * sy, w = Math.max(1, b.w * sx), h = Math.max(1, b.h * sy);
        ctx.strokeRect(x, y, w, h);
        drawLabelTag(ctx, (i + 1) + '. ' + (c.name || c.id), x, y, canvas.width);
      });
      ctx.restore();
    }
  }

  async function captureInner(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const onProgress = typeof o.onProgress === 'function' ? o.onProgress : null;
    const signal = o.signal || null;
    const tick = (p, msg) => {
      if (signal && signal.aborted) throw new Error('抓帧已取消');
      if (onProgress) { try { onProgress(p, msg); } catch (e) { /* ignore */ } }
    };
    const api = mcpApi();
    if (!api || typeof api.capturePage !== 'function') {
      throw new Error('截图仅在桌面程序中可用（浏览器测试环境无抓帧通道）');
    }
    const doc = resolveDoc(o.doc_id);
    const mode = o.mode === 'editor' ? 'editor' : 'game';
    const area = o.area === 'window' ? 'window' : 'canvas';
    const restoreState = o.restoreState !== false;
    const snap = restoreState ? snapshotUi() : null;
    const wasPreview = !!S.preview;
    const oldAnimPrev = S.animPrev || null;
    const oldPreviewRes = S.previewRes || null;
    const oldGuiSim = S.guiSim || null;
    const oldActive = S.active;
    const oldSel = (S.sel || []).slice();
    const oldGroupPath = (S.groupPath || []).slice();
    let region = null;
    if (o.region !== undefined && o.region !== null) {
      if (area !== 'canvas') throw new Error('region 仅支持 canvas 区域');
      const rr = o.region && typeof o.region === 'object' ? o.region : {};
      const rx = Number(rr.x), ry = Number(rr.y);
      const rw = Number(rr.width !== undefined ? rr.width : rr.w);
      const rh = Number(rr.height !== undefined ? rr.height : rr.h);
      if (![rx, ry, rw, rh].every(Number.isFinite) || rw <= 0 || rh <= 0) {
        throw new Error('region 需要 { x, y, width, height }，且宽高必须大于 0');
      }
      region = { x: rx, y: ry, width: rw, height: rh };
    }

    let result = null;
    let failure = null;
    let zoomAdjusted = false;
    const savedZoom = S.zoom;
    let savedScroll = null;
    try {
      /* 1. 定位目标界面与编辑器视图 */
      tick(0.03, '定位界面');
      if (S.active !== doc.id) {
        S.active = doc.id;
        S.sel = [];
        S.groupPath = [];
      }
      const needView = S.view !== 'editor' || document.body.classList.contains('view-settings')
        || document.body.classList.contains('view-launcher') || document.body.classList.contains('view-project');
      if (needView && DC.launcher && DC.launcher.showEditor) DC.launcher.showEditor();
      if (DC.workspaces && DC.workspaces.current && DC.workspaces.current() !== 'design') {
        try { DC.workspaces.show('design', false); } catch (e) { /* ignore */ }
      }
      /* 2. 进入抓帧态：关掉会抢帧的动画预览与分辨率模拟 */
      if (wasPreview) {
        S.preview = false;
        if (DC.anim && DC.anim.stopAll) { try { DC.anim.stopAll(); } catch (e) { /* ignore */ } }
      }
      if (S.previewRes || S.guiSim) { S.previewRes = null; S.guiSim = null; }
      tick(0.12, '调整画布缩放');
      /* 2.5 目标画布在当前缩放下超出可视区域时，临时缩放到适应窗口，保证抓帧完整且不依赖窗口大小/缩放 */
      if (area === 'canvas') {
        const scroller = document.getElementById('canvas-scroll');
        if (scroller) {
          const docW0 = (doc.canvas && doc.canvas.w) || 480;
          const docH0 = (doc.canvas && doc.canvas.h) || 270;
          const availW = Math.max(64, scroller.clientWidth - 40);
          const availH = Math.max(64, scroller.clientHeight - 40);
          const visW = docW0 * (Number(S.zoom) || 1);
          const visH = docH0 * (Number(S.zoom) || 1);
          if (visW > availW || visH > availH || scroller.scrollLeft > 0 || scroller.scrollTop > 0) {
            savedScroll = { left: scroller.scrollLeft, top: scroller.scrollTop };
            const fit = Math.min(availW / docW0, availH / docH0);
            S.zoom = Math.max(0.05, Math.min(4, fit));
            zoomAdjusted = true;
            try { if (DC.render && DC.render.applyZoom) DC.render.applyZoom(); } catch (e) { /* ignore */ }
            try { scroller.scrollLeft = 0; scroller.scrollTop = 0; } catch (e) { /* ignore */ }
          }
        }
      }
      /* 动画中间帧：按时间点采样写入预览值 */
      if (typeof o.preview_time_ms === 'number' && DC.anim && DC.anim.frameValues) {
        const t = Math.max(0, Number(o.preview_time_ms) || 0);
        const map = {};
        (doc.comps || []).forEach((c) => {
          if (c && c.anim && !(DC.isEditorOnly && DC.isEditorOnly(c.type))) {
            try {
              const a = DC.anim.normalizeAnim(c.anim);
              map[c.id] = DC.anim.frameValues(c, a, t);
            } catch (e) { /* ignore */ }
          }
        });
        S.animPrev = Object.keys(map).length ? map : null;
      }
      document.body.classList.toggle('mcp-capture-clean', mode === 'game');
      try { DC.render.draw(); } catch (e) { /* ignore */ }
      await nextFrames();
      await waitTextures(doc);
      await nextFrames();
      try { DC.render.draw(); } catch (e) { /* ignore */ }
      await nextFrames();
      tick(0.35, '等待字体与贴图');

      /* 3. 计算抓取区域并发起抓帧 */
      let payload;
      if (area === 'window') {
        payload = { full: true };
      } else {
        const stage = document.getElementById('stage');
        if (!stage) throw new Error('找不到画布节点 #stage');
        const r = stage.getBoundingClientRect();
        if (!(r.width > 1) || !(r.height > 1)) throw new Error('画布当前不可见，无法抓帧');
        payload = { rect: {
          x: Math.round(r.left), y: Math.round(r.top),
          width: Math.max(1, Math.round(r.width)), height: Math.max(1, Math.round(r.height))
        } };
      }
      let resp = await api.capturePage(payload);
      if (!resp || !resp.ok) {
        await sleep(120);
        try { DC.render.draw(); } catch (e) { /* ignore */ }
        await nextFrames();
        resp = await api.capturePage(payload);
      }
      if (!resp || !resp.ok) throw new Error((resp && resp.error) || '抓帧失败');
      tick(0.55, '抓取窗口画面');
      const img = await loadImage('data:image/png;base64,' + resp.base64);

      /* 4. 输出尺寸与重采样 */
      const docW = (doc.canvas && doc.canvas.w) || 480;
      const docH = (doc.canvas && doc.canvas.h) || 270;
      const W0 = img.naturalWidth || img.width;
      const H0 = img.naturalHeight || img.height;
      let outW;
      if (area === 'window') {
        outW = o.scale ? Math.round(W0 * Number(o.scale)) : W0;
      } else if (o.scale) {
        outW = Math.round(docW * Number(o.scale));
      } else {
        const q = o.quality || (DC.mcpCore && DC.mcpCore.getConfig ? DC.mcpCore.getConfig().shotQuality : 'standard');
        const cap = q === 'small' ? Math.min(docW, 480) : q === 'high' ? Math.min(docW * 2, 1600) : Math.min(Math.round(docW * 1.5), 720);
        outW = cap;
      }
      outW = Math.max(32, Math.min(1600, Math.round(outW) || docW));
      /* 画布区域始终按目标界面的逻辑比例输出，不受窗口缩放/取整像素影响 */
      const outH = area === 'canvas'
        ? Math.max(16, Math.round(outW * (docH / Math.max(1, docW))))
        : Math.max(16, Math.round(outW * (H0 / Math.max(1, W0))));
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (mode === 'game') {
        ctx.clearRect(0, 0, outW, outH);
      }
      ctx.drawImage(img, 0, 0, outW, outH);

      if (area === 'canvas') {
        try { drawAnnotations(canvas, doc, o); } catch (e) { /* 标注失败不影响画面 */ }
      }

      tick(0.72, '合成画面');
      /* 空白检测：抓帧异常时重试一次；指定动画帧或本身无可绘制组件时允许空白画面 */
      const drawable = (doc.comps || []).some((c) => c && !(DC.isEditorOnly && DC.isEditorOnly(c.type))
        && !(c.p && (c.p.visible === false || c.p.visible === 'false')));
      const manualFrame = typeof o.preview_time_ms === 'number';
      if (mode === 'game' && area === 'canvas' && drawable && !manualFrame && looksBlank(canvas)) {
        await sleep(140);
        try { DC.render.draw(); } catch (e) { /* ignore */ }
        await nextFrames();
        const resp2 = await api.capturePage(payload);
        if (resp2 && resp2.ok) {
          const img2 = await loadImage('data:image/png;base64,' + resp2.base64);
          ctx.clearRect(0, 0, outW, outH);
          ctx.drawImage(img2, 0, 0, outW, outH);
          try { drawAnnotations(canvas, doc, o); } catch (e) { /* ignore */ }
          if (looksBlank(canvas)) throw new Error('抓帧结果为空白画面（请确认编辑器窗口没有被最小化或遮挡）');
        } else {
          throw new Error('抓帧失败：' + ((resp2 && resp2.error) || '无法获取画面'));
        }
      }
      /* 局部裁剪：region 使用画布逻辑坐标；在已缩放并标注过的整图上裁，保留细节 */
      let finalCanvas = canvas;
      let finalW = outW, finalH = outH;
      let regionMeta = null;
      if (region) {
        const sx = canvas.width / docW, sy = canvas.height / docH;
        const rx0 = Math.max(0, Math.round(region.x * sx));
        const ry0 = Math.max(0, Math.round(region.y * sy));
        const rx1 = Math.min(canvas.width, Math.round((region.x + region.width) * sx));
        const ry1 = Math.min(canvas.height, Math.round((region.y + region.height) * sy));
        if (rx1 - rx0 < 1 || ry1 - ry0 < 1) {
          throw new Error('region 与画布没有交集（画布逻辑尺寸 ' + docW + '×' + docH + '）');
        }
        const rc = document.createElement('canvas');
        rc.width = Math.max(1, rx1 - rx0);
        rc.height = Math.max(1, ry1 - ry0);
        rc.getContext('2d').drawImage(canvas, rx0, ry0, rc.width, rc.height, 0, 0, rc.width, rc.height);
        finalCanvas = rc; finalW = rc.width; finalH = rc.height;
        regionMeta = {
          x: region.x, y: region.y, width: region.width, height: region.height,
          pixel_rect: { x: rx0, y: ry0, width: rc.width, height: rc.height },
          clipped: region.x < 0 || region.y < 0 || region.x + region.width > docW + 0.001 || region.y + region.height > docH + 0.001
        };
      }
      tick(0.88, '编码 PNG');
      const dataUrl = finalCanvas.toDataURL('image/png');
      const base64 = String(dataUrl).split(',')[1] || '';
      const meta = {
        dataUrl: dataUrl,
        base64: base64,
        mimeType: 'image/png',
        width: finalW,
        height: finalH,
        bytes: Math.round(base64.length * 3 / 4),
        canvas: { w: docW, h: docH },
        docId: doc.id,
        docName: doc.name || '',
        mode: mode,
        area: area,
        at: Date.now(),
        recoveredWindow: !!resp.recoveredWindow
      };
      if (regionMeta) meta.region = regionMeta;
      if (o.include_boxes) {
        try { meta.layout = boxesOf(doc); } catch (e) { /* ignore */ }
      }
      if (o.include_editor_state) {
        meta.editorState = { view: S.view, active: S.active, selected: (S.sel || []).length, zoom: S.zoom };
      }
      if (area === 'window' && ((o.highlight_ids && o.highlight_ids.length) || o.annotate)) {
        meta.warnings = ['window 区域不支持组件标注（highlight/annotate 只作用于 canvas 区域）'];
      }
      result = meta;
    } catch (e) {
      failure = e;
    } finally {
      /* 5. 还原渲染状态与（按需）用户界面状态 */
      document.body.classList.remove('mcp-capture-clean');
      S.animPrev = oldAnimPrev;
      S.previewRes = oldPreviewRes;
      S.guiSim = oldGuiSim;
      if (zoomAdjusted) {
        S.zoom = savedZoom;
        try { if (DC.render && DC.render.applyZoom) DC.render.applyZoom(); } catch (e) { /* ignore */ }
      }
      try {
        if (restoreState && snap) {
          S.active = snap.active;
          S.sel = snap.sel.slice();
          S.groupPath = snap.groupPath.slice();
          S.preview = snap.preview;
          S.previewRes = snap.previewRes;
          S.guiSim = snap.guiSim;
          restoreViewState(snap, doc);
          if (snap.preview && DC.anim && DC.anim.startAll) { try { DC.anim.startAll(); } catch (e) { /* ignore */ } }
        } else {
          /* 不还原视图：保留目标界面为活动界面与编辑器视图；同一界面时保留原选区，切了界面才清空 */
          S.preview = wasPreview;
          if (S.active !== doc.id) S.active = doc.id;
          if (oldActive === doc.id) {
            S.sel = oldSel.slice();
            S.groupPath = oldGroupPath.slice();
          } else {
            S.sel = [];
            S.groupPath = [];
          }
          if (wasPreview && DC.anim && DC.anim.startAll) { try { DC.anim.startAll(); } catch (e) { /* ignore */ } }
        }
        try { DC.render.draw(); } catch (e) { /* ignore */ }
        if (zoomAdjusted && savedScroll) {
          const sc = document.getElementById('canvas-scroll');
          if (sc && S.active === oldActive) {
            try { sc.scrollLeft = savedScroll.left; sc.scrollTop = savedScroll.top; } catch (e) { /* ignore */ }
          }
        }
      } catch (e) { /* ignore */ }
    }
    if (failure) throw failure;
    last = result;
    listeners.forEach((fn) => { try { fn(last); } catch (e) { /* ignore */ } });
    return result;
  }

  function capture(opts) {
    const job = captureChain.then(() => captureInner(opts), () => captureInner(opts));
    captureChain = job.then(() => {}, () => {});
    return job;
  }

  function clearLast() {
    last = null;
    listeners.forEach((fn) => { try { fn(null); } catch (e) { /* ignore */ } });
  }

  DC.mcpVisual = {
    capture,
    boxesOf,
    resolveDoc,
    last: () => last,
    clearLast,
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }
  };
})();
