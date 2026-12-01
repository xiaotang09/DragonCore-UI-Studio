/* ===========================================================
   anim.js — 多关键帧动画 + 时间轴
   数据：c.anim = { duration, loop, tracks:{alpha:[{t,v,ease}], ...} }
   关键帧存在组件顶层，不写 c.p；导出时由 io.js 生成时间表达式。
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S, store = DC.store, R = DC.render;

  const T = '方法.取界面存活时间';
  const PROPS = [
    { k: 'alpha', n: '透明度', min: 0, max: 1, step: 0.01, def: 1 },
    { k: 'scale', n: '缩放', min: 0, max: 5, step: 0.01, def: 1 },
    { k: 'fx', n: 'X 偏移', min: -500, max: 500, step: 1, def: 0 },
    { k: 'fy', n: 'Y 偏移', min: -500, max: 500, step: 1, def: 0 },
    { k: 'frotatez', n: '旋转Z', min: -1440, max: 1440, step: 1, def: 0 },
    { k: 'frotatex', n: '旋转X', min: -180, max: 180, step: 1, def: 0 },
    { k: 'frotatey', n: '旋转Y', min: -180, max: 180, step: 1, def: 0 },
    { k: 'fscale', n: '动画缩放', min: 0, max: 5, step: 0.01, def: 1 }
  ];
  /* 簇15 曲线库：n 显示名 / f 预览采样函数 / e 导出表达式（入参 p 是 0~1 的进度数字串）。
     全部闭式表达式（纯四则+三元），保持「整体加括号」约定（见 buildTrackExpr 注释）。
     bezier 由自定义三次贝塞尔编译成分段线性三元链（见 bezierExpr）。 */
  const EASE_LIB = {
    linear: { n: '线性', f: (p) => p, e: (p) => '(' + p + ')' },
    step: { n: '跳变', f: () => 0, e: () => '0' },
    easeIn: { n: '缓入', f: (p) => p * p, e: (p) => '(' + p + '*' + p + ')' },
    easeOut: { n: '缓出', f: (p) => 1 - (1 - p) * (1 - p), e: (p) => '(1-(1-' + p + ')*(1-' + p + '))' },
    easeInOut: {
      n: '缓入缓出', f: (p) => (p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) * (1 - p)),
      e: (p) => '(' + p + '<0.5?2*' + p + '*' + p + ':1-2*(1-' + p + ')*(1-' + p + '))'
    },
    smooth: { n: '平滑', f: (p) => p * p * (3 - 2 * p), e: (p) => '(' + p + '*' + p + '*(3-2*' + p + '))' },
    cubicIn: { n: '缓入·三次', f: (p) => p * p * p, e: (p) => '(' + p + '*' + p + '*' + p + ')' },
    cubicOut: { n: '缓出·三次', f: (p) => 1 - Math.pow(1 - p, 3), e: (p) => '(1-(1-' + p + ')*(1-' + p + ')*(1-' + p + '))' },
    quartIn: { n: '缓入·四次', f: (p) => p * p * p * p, e: (p) => '(' + p + '*' + p + '*' + p + '*' + p + ')' },
    quartOut: { n: '缓出·四次', f: (p) => 1 - Math.pow(1 - p, 4), e: (p) => '(1-(1-' + p + ')*(1-' + p + ')*(1-' + p + ')*(1-' + p + '))' },
    backIn: { n: '回弹入', f: (p) => 2.70158 * p * p * p - 1.70158 * p * p, e: (p) => '(2.70158*' + p + '*' + p + '*' + p + '-1.70158*' + p + '*' + p + ')' },
    backOut: {
      n: '回弹出', f: (p) => 1 + 2.70158 * Math.pow(p - 1, 3) + 1.70158 * Math.pow(p - 1, 2),
      e: (p) => '(1+2.70158*(' + p + '-1)*(' + p + '-1)*(' + p + '-1)+1.70158*(' + p + '-1)*(' + p + '-1))'
    },
    backInOut: {
      n: '回弹出入',
      f: (p) => (p < 0.5
        ? (2.70158 * Math.pow(2 * p, 3) - 1.70158 * Math.pow(2 * p, 2)) / 2
        : (1 + 2.70158 * Math.pow(2 * p - 1 - 1, 3) + 1.70158 * Math.pow(2 * p - 1 - 1, 2)) / 2 + 0.5),
      e: (p) => '(' + p + '<0.5?((2.70158*(2*' + p + ')*(2*' + p + ')*(2*' + p + ')-1.70158*(2*' + p + ')*(2*' + p + '))/2)'
        + ':((1+2.70158*(2*' + p + '-2)*(2*' + p + '-2)*(2*' + p + '-2)+1.70158*(2*' + p + '-2)*(2*' + p + '-2))/2+0.5))'
    },
    bounceOut: {
      n: '弹跳落',
      f: (p) => {
        const n1 = 7.5625, d1 = 2.75;
        if (p < 1 / d1) return n1 * p * p;
        if (p < 2 / d1) return n1 * (p - 1.5 / d1) * (p - 1.5 / d1) + 0.75;
        if (p < 2.5 / d1) return n1 * (p - 2.25 / d1) * (p - 2.25 / d1) + 0.9375;
        return n1 * (p - 2.625 / d1) * (p - 2.625 / d1) + 0.984375;
      },
      e: (p) => '(' + p + '<0.363636364?7.5625*' + p + '*' + p
        + ':(' + p + '<0.727272727?7.5625*(' + p + '-0.545454545)*(' + p + '-0.545454545)+0.75'
        + ':(' + p + '<0.909090909?7.5625*(' + p + '-0.818181818)*(' + p + '-0.818181818)+0.9375'
        + ':7.5625*(' + p + '-0.954545455)*(' + p + '-0.954545455)+0.984375)))'
    },
    bounceIn: {
      n: '弹跳起',
      f: (p) => 1 - EASE_LIB.bounceOut.f(1 - p),
      e: (p) => '(1-' + EASE_LIB.bounceOut.e('(1-' + p + ')') + ')'
    }
  };
  const EASES = Object.keys(EASE_LIB).map((v) => ({ v, n: EASE_LIB[v].n }));

  const PRESETS = [
    { k: 'fadeIn', n: '淡入', d: 300, loop: false, tracks: { alpha: [{ t: 0, v: 0 }, { t: 300, v: 1 }] } },
    { k: 'scaleIn', n: '缩放入场', d: 320, loop: false, tracks: { scale: [{ t: 0, v: 0.4 }, { t: 320, v: 1, ease: 'easeOut' }] } },
    { k: 'slideL', n: '右侧滑入', d: 320, loop: false, tracks: { fx: [{ t: 0, v: 30 }, { t: 320, v: 0, ease: 'easeOut' }] } },
    { k: 'slideU', n: '下方滑入', d: 320, loop: false, tracks: { fy: [{ t: 0, v: 24 }, { t: 320, v: 0, ease: 'easeOut' }] } },
    { k: 'slideR', n: '左侧滑入', d: 320, loop: false, tracks: { fx: [{ t: 0, v: -30 }, { t: 320, v: 0, ease: 'easeOut' }] } },
    { k: 'zoomBack', n: '弹性放大入场', d: 420, loop: false, tracks: { scale: [{ t: 0, v: 0.2 }, { t: 420, v: 1, ease: 'backOut' }] } },
    { k: 'dropBounce', n: '落下弹跳', d: 500, loop: false, tracks: { fy: [{ t: 0, v: -40 }, { t: 500, v: 0, ease: 'bounceOut' }] } },
    { k: 'shake', n: '左右摇晃', d: 480, loop: false, tracks: { fx: [{ t: 0, v: 0, ease: 'linear' }, { t: 120, v: 6, ease: 'easeOut' }, { t: 240, v: -5, ease: 'easeInOut' }, { t: 360, v: 3, ease: 'easeInOut' }, { t: 480, v: 0, ease: 'easeInOut' }] } },
    { k: 'blinkTwice', n: '双闪提示', d: 480, loop: false, tracks: { alpha: [{ t: 0, v: 1 }, { t: 120, v: 0.2, ease: 'step' }, { t: 240, v: 1, ease: 'step' }, { t: 360, v: 0.2, ease: 'step' }, { t: 480, v: 1, ease: 'step' }] } },
    { k: 'float', n: '上下浮动', d: 1600, loop: true, tracks: { fy: [{ t: 0, v: -3 }, { t: 800, v: 3 }, { t: 1600, v: -3 }] } },
    { k: 'breath', n: '呼吸闪烁', d: 1200, loop: true, tracks: { alpha: [{ t: 0, v: 0.55 }, { t: 600, v: 1 }, { t: 1200, v: 0.55 }] } },
    { k: 'spin', n: '持续旋转', d: 1000, loop: true, tracks: { frotatez: [{ t: 0, v: 0 }, { t: 1000, v: 360 }] } }
  ];

  const num = (v, d) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : d;
  };
  const isEditor = (c) => DC.isEditorOnly && DC.isEditorOnly(c.type);

  function easeVal(ease, p, bz) {
    p = Math.max(0, Math.min(1, p));
    if (ease === 'bezier') return bezierVal(bz || [0.4, 0, 0.6, 1], p);
    const lib = EASE_LIB[ease];
    return lib ? lib.f(p) : p;
  }
  /* 三次贝塞尔（P0=0,0 P3=1,1）：x(t) 在 x1,x2∈[0,1] 时单调，二分解 t 再取 y */
  function bezComp(c1, c2, t) {
    const u = 1 - t;
    return 3 * u * u * t * c1 + 3 * u * t * t * c2 + t * t * t;
  }
  function bezierVal(bz, p) {
    if (p <= 0) return 0;   // P0=(0,0)：端点直接返回，二分在端点处有数值噪声
    if (p >= 1) return 1;   // P3=(1,1)
    let lo = 0, hi = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (bezComp(bz[0], bz[2], mid) < p) lo = mid; else hi = mid;
    }
    return bezComp(bz[1], bz[3], (lo + hi) / 2);
  }
  /* 自定义贝塞尔导出：采样 8 段编译成分段线性嵌套三元（DragonCore 表达式没有 pow/sin，
     闭式写不出来，分段线性是保真度/复杂度折中；表达式长度随段数线性增长） */
  function bezierExpr(bz, p) {
    const N = 8;
    const pts = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      pts.push({ x: bezComp(bz[0], bz[2], t), y: bezComp(bz[1], bz[3], t) });
    }
    let expr = String(pts[N].y);
    for (let i = N - 1; i >= 0; i--) {
      const a = pts[i], b = pts[i + 1];
      const dx = (b.x - a.x) || 1e-9;
      const y = a.y + '+(' + (b.y - a.y) + ')*((' + p + '-' + a.x + ')/' + dx + ')';
      expr = '(' + p + '<' + b.x + '?' + y + ':' + expr + ')';
    }
    return expr;
  }
  /* 返回值整体加括号：buildTrackExpr 会拼成 a.v+(b.v-a.v)*easeExpr(...)，
     不加括号时三元/减法会挣脱乘法分配，导致非 0→1 关键帧导出值错误 */
  function easeExpr(ease, p, bz) {
    if (ease === 'bezier') return bezierExpr(bz || [0.4, 0, 0.6, 1], p);
    const lib = EASE_LIB[ease];
    return lib ? lib.e(p) : '(' + p + ')';
  }

  const prefDur = () => {
    const v = Number(DC.prefs ? DC.prefs.get('animDuration') : 600);
    return v > 0 ? v : 600;
  };
  const prefEase = () => (DC.prefs && DC.prefs.get('animEase')) || 'linear';

  function normalizeAnim(a) {
    const out = { duration: Math.max(50, num(a && a.duration, prefDur())), loop: !!(a && a.loop), tracks: {} };
    const src = (a && a.tracks) || {};
    Object.keys(src).forEach((k) => {
      const keys = (src[k] || []).map((key) => {
        const o = {
          t: Math.max(0, num(key.t, 0)),
          v: num(key.v, 0),
          ease: key.ease || prefEase()
        };
        // 自定义贝塞尔参数随关键帧保留（簇15）
        if (o.ease === 'bezier' && Array.isArray(key.bz) && key.bz.length === 4) {
          o.bz = key.bz.map((x, i) => Math.max(0, Math.min(1, num(x, i > 1 ? 1 : 0.4))));
        }
        return o;
      }).sort((x, y) => x.t - y.t);
      if (keys.length) out.tracks[k] = keys;
    });
    return out;
  }

  function preset(k, opts) {
    const p = PRESETS.find((x) => x.k === k);
    if (!p) return normalizeAnim({ duration: prefDur(), tracks: { alpha: [{ t: 0, v: 0 }, { t: prefDur(), v: 1 }] } });
    const d = Math.max(50, num(opts && opts.duration, p.d));
    const scale = d / p.d;
    const tracks = {};
    Object.keys(p.tracks).forEach((prop) => {
      tracks[prop] = p.tracks[prop].map((key) => ({ t: Math.round(key.t * scale), v: key.v, ease: key.ease || 'linear' }));
    });
    return { duration: d, loop: opts && opts.loop !== undefined ? !!opts.loop : p.loop, tracks };
  }

  function sampleTrack(track, t, duration, loop) {
    if (!track || !track.length) return null;
    let time = t;
    if (loop) time = ((time % duration) + duration) % duration;
    else time = Math.max(0, Math.min(duration, time));
    const keys = track;
    if (time <= keys[0].t) return keys[0].v;
      for (let i = 1; i < keys.length; i++) {
        const a = keys[i - 1], b = keys[i];
        if (time <= b.t) {
          const dt = Math.max(1e-6, b.t - a.t);
          const p = (time - a.t) / dt;
          return a.v + (b.v - a.v) * easeVal(a.ease, p, a.bz);
        }
      }
    return keys[keys.length - 1].v;
  }

  function buildTrackExpr(track, duration, loop) {
    const keys = (track || []).slice().sort((a, b) => a.t - b.t);
    if (!keys.length) return null;
    if (keys.length === 1) return String(keys[0].v);
    const TT = loop ? '(' + T + '%' + duration + ')' : T;
    let expr = String(keys[keys.length - 1].v);
    for (let i = keys.length - 1; i > 0; i--) {
      const a = keys[i - 1], b = keys[i];
      const dt = Math.max(1, b.t - a.t);
      const p = '((' + TT + '-' + a.t + ')/' + dt + ')';
      const seg = a.v + '+(' + (b.v - a.v) + ')*' + easeExpr(a.ease, p, a.bz);
      expr = TT + '<' + b.t + '?' + seg + ':' + expr;
    }
    if (keys[0].t > 0) expr = TT + '<' + keys[0].t + '?' + keys[0].v + ':' + expr;
    return '(' + expr + ')';
  }

  function buildExprs(anim) {
    const a = normalizeAnim(anim);
    const out = {};
    Object.keys(a.tracks).forEach((prop) => {
      const ex = buildTrackExpr(a.tracks[prop], a.duration, a.loop);
      if (ex !== null) out[prop] = ex;
    });
    return out;
  }

  function applyTo(list, anim) {
    const a = JSON.parse(JSON.stringify(normalizeAnim(anim)));
    (list || []).forEach((c) => { if (c && !isEditor(c)) c.anim = JSON.parse(JSON.stringify(a)); });
  }

  function clearFrom(list) {
    (list || []).forEach((c) => {
      if (!c) return;
      delete c.anim;
      ['alpha', 'scale', 'fx', 'fy', 'frotatez', 'frotatex', 'frotatey', 'fscale'].forEach((k) => {
        if (String(c.p[k] || '').indexOf(T) >= 0) delete c.p[k];
      });
    });
  }

  /* ---------------- 预览 / 播放 ---------------- */
  /* 预览模式：所有带 c.anim 的组件一起播放，值写进 S.animPrev，
     由 render 读取绘制，不修改 c.p，避免自动保存把临时帧写进工程 */
  let allRaf = 0, allToken = 0;
  function startAll() {
    stopAll();
    const list = store.comps().filter((c) => c && c.anim && !isEditor(c));
    if (!list.length) return 0;
    const t0 = performance.now();
    const tk = ++allToken;
    const step = () => {
      if (tk !== allToken) return;
      const t = performance.now() - t0;
      const map = {};
      list.forEach((c) => {
        const a = normalizeAnim(c.anim);
        const tt = a.loop ? (t % a.duration) : Math.min(a.duration, t);
        map[c.id] = frameValues(c, a, tt);
      });
      S.animPrev = map;
      try { R.draw(); } catch (e) { stopAll(); return; }
      allRaf = requestAnimationFrame(step);
    };
    step();
    return list.length;
  }
  function stopAll() {
    allToken++;
    if (allRaf) cancelAnimationFrame(allRaf);
    allRaf = 0;
    if (S.animPrev) {
      S.animPrev = null;
      try { R.draw(); } catch (e) { /* ignore */ }
    }
  }

  let raf = 0, token = 0, previewIds = [], scrubbing = false;
  function stopPreview(restore) {
    token++;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    scrubbing = false;
    S.animClock = null;
    // 只清掉本次单组件预览写入的覆盖值，不影响全量预览（startAll）的 S.animPrev
    if (S.animPrev && previewIds.length) {
      previewIds.forEach((id) => { delete S.animPrev[id]; });
      if (!Object.keys(S.animPrev).length) S.animPrev = null;
    }
    previewIds = [];
    if (restore) { try { R.draw(); } catch (e) {} }
  }
  function frameValues(c, anim, t) {
    const vals = {};
    Object.keys(anim.tracks).forEach((prop) => {
      const v = sampleTrack(anim.tracks[prop], t, anim.duration, anim.loop);
      if (v !== null) vals[prop] = v;
    });
    return vals;
  }
  /* 时间轴拖动 / 单组件播放：值与全量预览一样写进 S.animPrev，
     不写 c.p，避免播放中途自动保存 / 关窗把临时帧存进工程 */
  function beginScrub(list) {
    if (scrubbing) return;
    stopPreview(true);
    scrubbing = true;
  }
  function showFrame(list, anim, t) {
    const a = normalizeAnim(anim);
    const time = a.loop ? ((t % a.duration) + a.duration) % a.duration : Math.max(0, Math.min(a.duration, t));
    S.animClock = time;
    S.animPrev = S.animPrev || {};
    list.forEach((c) => {
      S.animPrev[c.id] = frameValues(c, a, time);
      if (previewIds.indexOf(c.id) < 0) previewIds.push(c.id);
    });
    try { R.draw(); } catch (e) {}
  }

  function startPreview(list, anim, onTick) {
    stopPreview(true);
    const a = normalizeAnim(anim);
    const t0 = performance.now();
    const tk = ++token;
    const step = () => {
      if (tk !== token) return;
      const elapsed = performance.now() - t0;
      const t = a.loop ? (elapsed % a.duration) : Math.min(a.duration, elapsed);
      S.animClock = t;
      S.animPrev = S.animPrev || {};
      list.forEach((c) => {
        S.animPrev[c.id] = frameValues(c, a, t);
        if (previewIds.indexOf(c.id) < 0) previewIds.push(c.id);
      });
      try { R.draw(); } catch (e) { stopPreview(true); return; }
      if (onTick) { try { onTick(t, elapsed); } catch (e) {} }
      if (a.loop || elapsed < a.duration + 180) raf = requestAnimationFrame(step);
      else { raf = 0; stopPreview(true); }
    };
    step();
  }

  /* ---------------- 独立预览器 ----------------
     做法：把当前画布里的组件 DOM 克隆到一个独立舞台，用虚拟时钟逐帧改克隆节点的样式。
     不写 c.p、不写撤销栈、不带选中框 / 网格 / 参考图，纯看动画观感；
     适合确认入场、循环、多组件同步，以及在真实画布尺寸下的效果。 */
  let player = null;

  function closePlayer() {
    if (!player) return;
    player.closed = true;
    if (player.raf) cancelAnimationFrame(player.raf);
    if (player.onKey) window.removeEventListener('keydown', player.onKey, true);
    if (player.overlay && player.overlay.parentNode) player.overlay.parentNode.removeChild(player.overlay);
    player = null;
  }

  /* 按 placeComp 的几何规则刷新克隆节点（实体 y = 脚底，居中文本 x = 文字中心） */
  function paintClone(clone, inner, c, ov) {
    const p = c.p || {};
    const v = (k, fb) => (ov && ov[k] !== undefined ? ov[k] : R.evalNum(p[k], 0, fb));
    const L = R.layoutOf(c, ov);
    const w = L.w, h = L.h, s = L.s;
    const rs = clone.style;
    rs.left = L.left + 'px';
    rs.top = L.top + 'px';
    rs.width = L.dw + 'px';
    rs.height = L.dh + 'px';
    let a = v('alpha', 1);
    if (!Number.isFinite(a)) a = 1;
    a = Math.max(0, Math.min(1, a));
    if (p.visible === false || p.visible === 'false') a = Math.min(a, 0.25);
    rs.opacity = String(a);
    inner.style.width = w + 'px';
    inner.style.height = h + 'px';
    let fs = v('fscale', 1);
    if (!Number.isFinite(fs) || fs < 0) fs = 1;
    const fx = v('fx', 0), fy = v('fy', 0);
    const frx = v('frotatex', 0), fry = v('frotatey', 0), frz = v('frotatez', 0);
    const total = s * fs;
    let tf = '';
    if (fx || fy) tf += 'translate(' + fx + 'px,' + fy + 'px) ';
    if (frx || fry || frz) tf += 'rotateX(' + frx + 'deg) rotateY(' + fry + 'deg) rotateZ(' + frz + 'deg) ';
    if (total !== 1) tf += 'scale(' + total + ')';
    inner.style.transform = tf;
    rs.perspective = (frx || fry) ? '800px' : '';
  }

  function openPlayer(list, animOverride) {
    closePlayer();
    const src = (list && list.length ? list : S.sel.map((id) => store.byId(id)).filter((c) => c && !isEditor(c)));
    if (!src.length) { DC.toast('先选中要预览动画的组件', 'err'); return; }
    const anim = normalizeAnim(animOverride || src[0].anim || preset('fadeIn'));
    const animIds = new Set(src.map((c) => c.id));
    stopPreview(true);

    const mk = (tag, cls, txt) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (txt !== undefined) e.textContent = txt;
      return e;
    };

    const wrap = mk('div', 'anim-player');
    const stage = mk('div', 'ap-stage');
    const world = mk('div', 'ap-world');
    const cw = Math.max(1, R.canvasW()), ch = Math.max(1, R.canvasH());
    world.style.width = cw + 'px';
    world.style.height = ch + 'px';
    const d = store.doc();
    if (d && d.bgAsset && DC.assets) {
      const u = DC.assets.url(d.bgAsset);
      if (u) stage.style.backgroundImage = 'url("' + u + '")';
    }

    const items = [];
    (d ? d.comps : []).forEach((c) => {
      const rec = R.nodes.get(c.id);
      if (!rec || !rec.root) return;
      const clone = rec.root.cloneNode(true);
      const sb = clone.querySelector('.selbox');
      if (sb) sb.remove();
      const lb = clone.querySelector('.comp-label');
      if (lb) lb.remove();
      const inner = clone.querySelector('.comp-inner');
      if (!inner) return;
      world.appendChild(clone);
      items.push({ c, clone, inner });
    });
    if (!items.length) { DC.toast('画布还没渲染完成，稍后再试', 'err'); return; }

    const maxW = Math.min(1120, Math.max(320, (window.innerWidth || 1200) * 0.82));
    const maxH = Math.max(240, (window.innerHeight || 800) * 0.5);
    const fit = Math.max(0.15, Math.min(1, maxW / cw, maxH / ch));
    world.style.transform = 'scale(' + fit + ')';
    world.style.transformOrigin = '0 0';
    stage.style.width = Math.round(cw * fit) + 'px';
    stage.style.height = Math.round(ch * fit) + 'px';
    stage.appendChild(world);
    wrap.appendChild(stage);

    const ctrl = mk('div', 'ap-ctrl');
    const playBtn = mk('button', 'btn xs primary', '⏸ 暂停');
    const replayBtn = mk('button', 'btn xs', '↺ 重播');
    const range = mk('input', 'ap-range');
    range.type = 'range'; range.min = 0; range.max = anim.duration; range.step = 10; range.value = 0;
    const timeLab = mk('span', 'ap-time', '0 / ' + anim.duration + ' ms');
    const scaleLab = mk('span', 'ap-scale', Math.round(fit * 100) + '%');
    const loopLab = mk('label', 'chk ap-loop');
    const loopChk = mk('input');
    loopChk.type = 'checkbox'; loopChk.checked = anim.loop;
    loopLab.appendChild(loopChk);
    loopLab.appendChild(document.createTextNode(' 循环'));
    ctrl.appendChild(playBtn);
    ctrl.appendChild(replayBtn);
    ctrl.appendChild(range);
    ctrl.appendChild(timeLab);
    ctrl.appendChild(loopLab);
    ctrl.appendChild(scaleLab);
    wrap.appendChild(ctrl);

    let t = 0, playing = false, raf = 0, last = 0;
    const st = { closed: false, raf: 0, overlay: null, onKey: null };
    player = st;

    const paint = () => {
      items.forEach(({ c, clone, inner }) => {
        paintClone(clone, inner, c, animIds.has(c.id) ? frameValues(c, anim, t) : null);
      });
      range.value = String(Math.round(t));
      timeLab.textContent = Math.round(t) + ' / ' + anim.duration + ' ms';
    };

    const setPlaying = (on) => {
      playing = on;
      playBtn.textContent = on ? '⏸ 暂停' : '▶ 播放';
      if (on) {
        last = 0;
        if (!raf) raf = requestAnimationFrame(step);
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      st.raf = raf;
    };

    function step(now) {
      raf = 0;
      if (st.closed) return;
      if (!wrap.isConnected) { closePlayer(); return; }
      if (!last) last = now;
      const dt = Math.min(64, Math.max(0, now - last));
      last = now;
      t += dt;
      if (t > anim.duration) {
        if (loopChk.checked) t = ((t % anim.duration) + anim.duration) % anim.duration;
        else { t = anim.duration; paint(); setPlaying(false); return; }
      }
      paint();
      if (playing) { raf = requestAnimationFrame(step); st.raf = raf; }
    }

    playBtn.onclick = () => {
      if (playing) { setPlaying(false); return; }
      if (t >= anim.duration) t = 0;
      setPlaying(true);
    };
    replayBtn.onclick = () => { t = 0; paint(); setPlaying(true); };
    range.oninput = () => {
      setPlaying(false);
      t = Math.max(0, Math.min(anim.duration, +range.value));
      paint();
    };

    /* 独立浮层：盖在关键帧编辑器上面，关掉预览后编辑器状态还在，方便继续调参 */
    const overlay = mk('div', 'ap-overlay');
    const panel = mk('div', 'ap-panel');
    const head = mk('div', 'ap-head');
    head.appendChild(mk('h4', null, '独立预览 · ' + src.length + ' 个组件'));
    const xBtn = mk('button', 'ap-x', '✕');
    xBtn.title = '关闭预览（Esc）';
    xBtn.onclick = closePlayer;
    head.appendChild(xBtn);
    panel.appendChild(head);
    const bodyBox = mk('div', 'ap-body');
    bodyBox.appendChild(mk('div', 'ap-note', '只改克隆节点的显示，不动组件属性、不进撤销栈。拖动进度条可逐帧检查。'));
    bodyBox.appendChild(wrap);
    panel.appendChild(bodyBox);
    overlay.appendChild(panel);
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) closePlayer(); });
    st.overlay = overlay;
    st.onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePlayer(); }
    };
    window.addEventListener('keydown', st.onKey, true);
    document.body.appendChild(overlay);
    paint();
    setPlaying(true);
  }


  function svgTimeline(anim, prop, playhead) {
    const dur = anim.duration;
    const keys = (anim.tracks[prop] || []);
    const vals = keys.map((k) => k.v);
    const min = Math.min(0, ...vals), max = Math.max(1, ...vals);
    const span = (max - min) || 1;
    const pts = keys.map((k) => {
      const x = (k.t / dur) * 100;
      const y = 30 - ((k.v - min) / span) * 24;
      return { x, y, k };
    });
    let svg = '<svg viewBox="0 0 100 36" preserveAspectRatio="none" class="kf-svg">';
    svg += '<line x1="0" y1="30" x2="100" y2="30" stroke="currentColor" stroke-opacity=".18" vector-effect="non-scaling-stroke"/>';
    if (pts.length > 1) {
      svg += '<polyline points="' + pts.map((p) => p.x.toFixed(2) + ',' + p.y.toFixed(2)).join(' ') + '" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke"/>';
    }
    pts.forEach((p) => {
      svg += '<circle cx="' + p.x.toFixed(2) + '" cy="' + p.y.toFixed(2) + '" r="1.6" fill="currentColor"/>';
    });
    if (playhead !== undefined) {
      const x = Math.max(0, Math.min(1, playhead / dur)) * 100;
      svg += '<line x1="' + x.toFixed(2) + '" y1="0" x2="' + x.toFixed(2) + '" y2="36" stroke="#ff7a45" stroke-width="1.2" vector-effect="non-scaling-stroke"/>';
    }
    return svg + '</svg>';
  }

  /* ---------------- 编辑器 ---------------- */
  /* U1 底部停靠面板：动画时间轴放进画布区底部，编辑时右侧属性面板不被弹窗挡住 */
  let dockEl = null;
  function closeDock() {
    if (!dockEl) return false;
    stopPreview(true);
    dockEl.remove();
    dockEl = null;
    return true;
  }

  function open() {
    const list = S.sel.map((id) => store.byId(id)).filter((c) => c && !isEditor(c));
    if (!list.length) { DC.toast('先选中要加动画的组件', 'err'); return; }
    const first = list[0];
    let anim = normalizeAnim(first.anim || preset('fadeIn'));
    let prop = Object.keys(anim.tracks)[0] || 'alpha';
    if (!anim.tracks[prop]) anim.tracks[prop] = [{ t: 0, v: PROPS.find((p) => p.k === prop).def }, { t: anim.duration, v: 1 }];
    let playing = false;

    const content = el('div', 'kf-wrap');
    function el(tag, cls, txt) {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (txt !== undefined) e.textContent = txt;
      return e;
    }
    function btn(txt, cls, onClick) {
      const b = el('button', 'btn ' + (cls || 'xs'), txt);
      b.onclick = onClick;
      return b;
    }
    function field(label, node) {
      const f = el('div', 'field');
      f.appendChild(el('label', null, label));
      const box = el('div', 'fin'); box.appendChild(node); f.appendChild(box);
      return f;
    }
    function numInput(val, onChange, step) {
      const i = el('input'); i.type = 'number'; i.value = val; i.step = step || 1;
      i.oninput = () => onChange(num(i.value, val));
      return i;
    }

    const playhead = { t: 0 };
    let activeKey = 0;  // 簇15：当前选中的关键帧（画廊/拖拽作用对象）
    const top = el('div', 'kf-top');
    const durInp = numInput(anim.duration, (v) => { anim.duration = Math.max(50, v); renderAll(); }, 50);
    const loopChk = el('input'); loopChk.type = 'checkbox'; loopChk.checked = anim.loop;
    loopChk.onchange = () => { anim.loop = loopChk.checked; renderAll(); };
    const loopLab = el('label', 'chk'); loopLab.appendChild(loopChk); loopLab.appendChild(document.createTextNode(' 循环'));
    const presetSel = el('select', 'select sm');
    PRESETS.forEach((p) => { const o = el('option', null, p.n); o.value = p.k; presetSel.appendChild(o); });
    /* 簇15：我的预设（IndexedDB），异步补进下拉 */
    function refreshPresetSel() {
      if (!DC.projects || !DC.projects.listAnimPresets) return;
      DC.projects.listAnimPresets().then((list) => {
        Array.from(presetSel.querySelectorAll('optgroup[data-user]')).forEach((g) => g.remove());
        if (!list.length) return;
        const og = el('optgroup');
        og.label = '我的预设';
        og.setAttribute('data-user', '1');
        list.forEach((r) => {
          const o = el('option', null, r.name);
          o.value = 'user:' + r.id;
          og.appendChild(o);
        });
        presetSel.appendChild(og);
      }).catch(() => {});
    }
    top.appendChild(field('时长 ms', durInp));
    loopLab.className = 'chk kf-loop';
    top.appendChild(loopLab);
    top.appendChild(field('预设', presetSel));
    top.appendChild(btn('套用预设', 'xs primary', () => {
      const v = presetSel.value;
      if (v.indexOf('user:') === 0) {
        if (!DC.projects || !DC.projects.listAnimPresets) return;
        DC.projects.listAnimPresets().then((list2) => {
          const hit = list2.find((r) => 'user:' + r.id === v);
          if (!hit) { DC.toast('预设不存在了', 'err'); return; }
          anim = normalizeAnim(hit.anim);
          prop = Object.keys(anim.tracks)[0];
          activeKey = 0;
          renderAll();
        }).catch(() => {});
        return;
      }
      anim = preset(v, { duration: anim.duration });
      prop = Object.keys(anim.tracks)[0];
      activeKey = 0;
      renderAll();
    }));
    content.appendChild(top);

    const chanBar = el('div', 'kf-channels');
    PROPS.forEach((p) => {
      const b = el('button', 'kf-chan' + (p.k === prop ? ' active' : ''), p.n);
      b.dataset.k = p.k;
      b.onclick = () => { prop = p.k; activeKey = 0; renderAll(); };
      chanBar.appendChild(b);
    });
    content.appendChild(chanBar);

    // 簇15 曲线画廊：每个缓动一个小曲线预览，点选套到选中关键帧
    const galBox = el('div', 'kf-gal');
    content.appendChild(galBox);

    const keyBox = el('div', 'kf-keys');
    content.appendChild(keyBox);

    const tlBox = el('div', 'kf-timeline');
    content.appendChild(tlBox);

    const ctrl = el('div', 'kf-ctrl');
    const playBtn = btn('▶ 播放', 'xs primary', () => {
      if (playing) { stopPreview(true); playing = false; playBtn.textContent = '▶ 播放'; return; }
      playing = true;
      playBtn.textContent = '■ 停止';
      startPreview(list, anim, (t) => { playhead.t = t; paintTimeline(); });
    });
    const timeLab = el('span', 'kf-time', '0 ms');
    const range = el('input', 'kf-range'); range.type = 'range'; range.min = 0; range.max = anim.duration; range.value = 0;
    range.oninput = () => {
      playing = false;
      playBtn.textContent = '▶ 播放';
      playhead.t = +range.value;
      if (S.animClock === null) stopPreview(true);
      beginScrub(list);
      showFrame(list, anim, playhead.t);
      timeLab.textContent = Math.round(playhead.t) + ' ms';
      paintTimeline();
    };
    ctrl.appendChild(playBtn);
    const playerBtn = btn('▣ 独立预览', 'xs', () => {
      if (playing) { stopPreview(true); playing = false; playBtn.textContent = '▶ 播放'; }
      openPlayer(list, anim);
    });
    playerBtn.dataset.tip = '在独立舞台里按真实画布尺寸播放，不改组件属性';
    ctrl.appendChild(playerBtn);
    ctrl.appendChild(range);
    ctrl.appendChild(timeLab);
    content.appendChild(ctrl);

    /* 簇15：交互式时间轴——按通道实际缓动采样画曲线，关键帧圆点可拖拽改时间/值 */
    const SVG_NS = 'http://www.w3.org/2000/svg';
    function paintTimeline() {
      timeLab.textContent = Math.round(playhead.t) + ' ms';
      range.max = anim.duration;
      if (document.activeElement !== range) range.value = Math.min(anim.duration, playhead.t);
      tlBox.innerHTML = '';
      const dur = anim.duration;
      const keys = (anim.tracks[prop] || []);
      const vals = keys.map((k) => k.v);
      const min = Math.min(0, ...vals), max = Math.max(1, ...vals);
      const span = (max - min) || 1;
      const H = 100;
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('viewBox', '0 0 100 ' + H);
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.setAttribute('class', 'kf-svg');
      const valY = (v) => (1 - (v - min) / span) * H;
      let ptsStr = '';
      for (let i = 0; i <= 48; i++) {
        const t = (i / 48) * dur;
        const v = sampleTrack(keys, t, dur, anim.loop);
        ptsStr += ((t / dur) * 100).toFixed(2) + ',' + (valY(v === null ? 0 : v)).toFixed(2) + ' ';
      }
      const pl = document.createElementNS(SVG_NS, 'polyline');
      pl.setAttribute('points', ptsStr.trim());
      pl.setAttribute('fill', 'none');
      pl.setAttribute('stroke', 'currentColor');
      pl.setAttribute('stroke-width', '1.5');
      pl.setAttribute('vector-effect', 'non-scaling-stroke');
      svg.appendChild(pl);
      // 播放头
      const ph = document.createElementNS(SVG_NS, 'line');
      const setPh = () => {
        const x = Math.max(0, Math.min(1, playhead.t / dur)) * 100;
        ph.setAttribute('x1', x.toFixed(2));
        ph.setAttribute('x2', x.toFixed(2));
        ph.setAttribute('y1', '0');
        ph.setAttribute('y2', String(H));
      };
      ph.setAttribute('stroke', '#ff7a45');
      ph.setAttribute('stroke-width', '1.2');
      ph.setAttribute('vector-effect', 'non-scaling-stroke');
      setPh();
      svg.appendChild(ph);
      // 关键帧手柄：可拖拽（时间 + 值），拖动时实时预览帧
      keys.forEach((k, i) => {
        const c = document.createElementNS(SVG_NS, 'circle');
        c.setAttribute('cx', ((k.t / dur) * 100).toFixed(2));
        c.setAttribute('cy', valY(k.v).toFixed(2));
        c.setAttribute('r', '3');
        c.setAttribute('fill', i === activeKey ? '#ff7a45' : 'currentColor');
        c.style.cursor = 'grab';
        c.addEventListener('pointerdown', (ev) => {
          ev.preventDefault();
          if (c.setPointerCapture) { try { c.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ } }
          activeKey = i;
          const move = (e2) => {
            const rect = tlBox.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            const fx = Math.max(0, Math.min(1, (e2.clientX - rect.left) / rect.width));
            const fy = Math.max(0, Math.min(1, (e2.clientY - rect.top) / rect.height));
            k.t = Math.round(fx * dur);
            k.v = min + (1 - fy) * span;
            sortKeys();
            activeKey = keys.indexOf(k);
            renderKeys();
            paintGallery();
            paintTimeline();
            if (S.animClock === null) stopPreview(true);
            beginScrub(list);
            showFrame(list, anim, k.t);
          };
          const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            stopPreview(true);
            try { R.draw(); } catch (e) { /* ignore */ }
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
        });
        svg.appendChild(c);
      });
      tlBox.appendChild(svg);
      tlBox.style.color = 'var(--accent)';
    }

    /* 簇15：曲线画廊 + 自定义贝塞尔参数行 */
    function easeThumbSvg(ease, bz) {
      const pts = [];
      for (let i = 0; i <= 24; i++) {
        const p = i / 24;
        let y = easeVal(ease, p, bz);
        if (!Number.isFinite(y)) y = 0;
        y = Math.max(-0.6, Math.min(1.6, y));
        pts.push((p * 32).toFixed(1) + ',' + (18 - y * 14).toFixed(1));
      }
      return '<svg viewBox="0 0 32 20" class="kf-gal-svg" preserveAspectRatio="none"><polyline points="' + pts.join(' ')
        + '" fill="none" stroke="currentColor" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>';
    }
    function curKey() {
      const keys = anim.tracks[prop] || [];
      return { keys, ak: keys[activeKey] || null };
    }
    function paintGallery() {
      galBox.innerHTML = '';
      const { ak } = curKey();
      galBox.appendChild(el('span', 'kf-gal-lab', '缓动曲线（点选套到选中关键帧）：'));
      const scroll = el('div', 'kf-gal-scroll');
      EASES.forEach((e) => {
        const chip = el('button', 'kf-gal-chip' + (ak && ak.ease === e.v ? ' active' : ''));
        chip.type = 'button';
        chip.title = e.n;
        chip.innerHTML = easeThumbSvg(e.v) + '<span>' + e.n + '</span>';
        chip.onclick = () => setKeyEase(e.v);
        scroll.appendChild(chip);
      });
      const bzChip = el('button', 'kf-gal-chip' + (ak && ak.ease === 'bezier' ? ' active' : ''));
      bzChip.type = 'button';
      bzChip.title = '自定义三次贝塞尔';
      bzChip.innerHTML = easeThumbSvg('bezier', ak && ak.bz) + '<span>自定义</span>';
      bzChip.onclick = () => setKeyEase('bezier');
      scroll.appendChild(bzChip);
      galBox.appendChild(scroll);
      if (ak && ak.ease === 'bezier') {
        const row = el('div', 'kf-bz');
        row.appendChild(el('span', 'kf-lab', 'X1'));
        row.appendChild(el('span', 'kf-lab', 'Y1'));
        row.appendChild(el('span', 'kf-lab', 'X2'));
        row.appendChild(el('span', 'kf-lab', 'Y2'));
        const bz = ak.bz || [0.4, 0, 0.6, 1];
        bz.forEach((val, i) => {
          const inp = numInput(val, (v) => {
            ak.bz = bz;
            bz[i] = Math.max(0, Math.min(1, v));
            paintGallery();
            paintTimeline();
          }, 0.05);
          row.appendChild(inp);
        });
        galBox.appendChild(row);
      }
    }
    function setKeyEase(ease) {
      const { ak } = curKey();
      if (!ak) { DC.toast('先在下方点选一个关键帧', 'err'); return; }
      ak.ease = ease;
      if (ease === 'bezier' && !Array.isArray(ak.bz)) ak.bz = [0.4, 0, 0.6, 1];
      renderKeys();
      paintGallery();
      paintTimeline();
    }

    function renderKeys() {
      keyBox.innerHTML = '';
      const keys = anim.tracks[prop] || [];
      const pdef = PROPS.find((p) => p.k === prop) || PROPS[0];
      if (activeKey >= keys.length) activeKey = Math.max(0, keys.length - 1);
      if (!keys.length) {
        keyBox.appendChild(el('div', 'code-note', '这个通道还没有关键帧。'));
      }
      keys.forEach((key, i) => {
        const r = el('div', 'kf-key' + (i === activeKey ? ' active' : ''));
        r.appendChild(el('span', 'kf-dot'));
        r.title = '点击选中这条关键帧（曲线画廊作用于它）';
        r.onclick = () => { activeKey = i; renderKeys(); paintGallery(); paintTimeline(); };
        const tInp = numInput(key.t, (v) => { key.t = Math.max(0, Math.min(anim.duration, v)); sortKeys(); renderAll(); }, 10);
        const vInp = numInput(key.v, (v) => { key.v = v; renderAll(); }, pdef.step);
        const easeSel = el('select', 'select sm');
        EASES.forEach((e) => { const o = el('option', null, e.n); o.value = e.v; easeSel.appendChild(o); });
        const bzOpt = el('option', null, '自定义贝塞尔');
        bzOpt.value = 'bezier';
        easeSel.appendChild(bzOpt);
        easeSel.value = key.ease || 'linear';
        easeSel.onchange = () => {
          key.ease = easeSel.value;
          if (key.ease === 'bezier' && !Array.isArray(key.bz)) key.bz = [0.4, 0, 0.6, 1];
          renderAll();
        };
        r.appendChild(el('span', 'kf-lab', '时间'));
        r.appendChild(tInp);
        r.appendChild(el('span', 'kf-lab', '值'));
        r.appendChild(vInp);
        r.appendChild(easeSel);
        if (keys.length > 1) {
          r.appendChild(btn('删除', 'xs ghost', () => {
            anim.tracks[prop].splice(i, 1);
            if (!anim.tracks[prop].length) delete anim.tracks[prop];
            activeKey = 0;
            renderAll();
          }));
        }
        keyBox.appendChild(r);
      });
      keyBox.appendChild(btn('+ 在当前时间加关键帧', 'xs primary', () => {
        if (!anim.tracks[prop]) anim.tracks[prop] = [];
        const keys2 = anim.tracks[prop];
        const cur = sampleTrack(keys2, playhead.t, anim.duration, anim.loop);
        keys2.push({ t: Math.round(playhead.t), v: cur === null ? pdef.def : cur, ease: 'linear' });
        sortKeys();
        activeKey = keys2.findIndex((x) => x.t === Math.round(playhead.t));
        renderAll();
      }));
    }

    function sortKeys() {
      Object.keys(anim.tracks).forEach((k) => anim.tracks[k].sort((a, b) => a.t - b.t));
    }

    function renderAll() {
      Array.prototype.forEach.call(chanBar.children, (b) => b.classList.toggle('active', b.dataset.k === prop));
      durInp.value = anim.duration;
      loopChk.checked = anim.loop;
      range.max = anim.duration;
      renderKeys();
      paintGallery();
      paintTimeline();
    }

    closeDock();
    dockEl = document.createElement('aside');
    dockEl.className = 'anim-dock';
    const head = el('div', 'ad-head');
    head.appendChild(el('b', null, '关键帧动画 · ' + list.length + ' 个组件'));
    head.appendChild(el('span', 'ad-hint',
      '逐通道编辑关键帧（时间 / 值 / 缓动），右侧属性面板可同时使用；播放用编辑器虚拟时间，导出自动生成 方法.取界面存活时间 表达式'));
    const xbtn = btn('✕', 'xs ghost', () => closeDock());
    xbtn.title = '关闭 (Esc)';
    xbtn.style.marginLeft = 'auto';
    head.appendChild(xbtn);
    dockEl.appendChild(head);
    dockEl.appendChild(content);
    const foot = el('div', 'ad-foot');
    const clr = btn('清除关键帧', 'ghost', () => {
      stopPreview(true);
      clearFrom(list);
      store.pushHistory('清除关键帧');
      closeDock();
      DC.app.refreshAll();
      DC.autosave();
    });
    const savePreset = btn('存为预设…', 'ghost', async () => {
      if (!DC.projects || !DC.projects.saveAnimPreset) { DC.toast('预设库不可用', 'err'); return; }
      const nm = await DC.inputDialog({ title: '保存动画预设', label: '预设名', value: '我的动画' });
      if (!nm || !nm.trim()) return;
      try {
        await DC.projects.saveAnimPreset(nm.trim(), anim);
        refreshPresetSel();
        DC.toast('已保存预设「' + nm.trim() + '」（批量动画对话框也能用）', 'ok');
      } catch (e) { DC.toast('保存失败：' + e.message, 'err'); }
    });
    const apply = btn('应用动画', 'primary', () => {
      stopPreview(true);
      store.pushHistory('关键帧动画');
      applyTo(list, anim);
      closeDock();
      DC.app.refreshAll();
      DC.autosave();
      DC.toast('已应用关键帧动画到 ' + list.length + ' 个组件', 'ok');
    });
    foot.appendChild(clr);
    foot.appendChild(savePreset);
    foot.appendChild(apply);
    dockEl.appendChild(foot);
    const area = document.querySelector('.canvas-area');
    const sb = area ? area.querySelector('.statusbar') : null;
    if (area) area.insertBefore(dockEl, sb); else document.body.appendChild(dockEl);
    refreshPresetSel();
    renderAll();
  }

  function batchDialog() {
    const defDur = Math.max(50, Number(DC.prefs ? DC.prefs.get('animDuration') : 300) || 300);
    DC.batch.open({
      title: '批量动画 · 关键帧预设',
      hint: '对作用域内组件写入同一套关键帧。动画存组件顶层，导出时生成表达式，可一次撤销。',
      scopeDefault: S.sel.length ? 'sel' : 'doc',
      state: { k: 'fadeIn', duration: defDur, loop: false },
      config: (box, s) => {
        const row = (label, node) => {
          const r = document.createElement('div'); r.className = 'field';
          r.appendChild(Object.assign(document.createElement('label'), { textContent: label }));
          const f = document.createElement('div'); f.className = 'fin'; f.appendChild(node); r.appendChild(f);
          return r;
        };
        const sel = document.createElement('select'); sel.className = 'select sm';
        PRESETS.forEach((p) => { const o = document.createElement('option'); o.value = p.k; o.textContent = p.n; sel.appendChild(o); });
        sel.value = s.k; sel.onchange = () => { s.k = sel.value; };
        box.appendChild(row('动画', sel));
        const dur = document.createElement('input'); dur.type = 'number'; dur.value = s.duration; dur.min = 50;
        dur.oninput = () => { s.duration = Math.max(50, num(dur.value, defDur)); };
        box.appendChild(row('时长 ms', dur));
        const loop = document.createElement('input'); loop.type = 'checkbox'; loop.checked = s.loop;
        loop.onchange = () => { s.loop = loop.checked; };
        box.appendChild(row('循环', loop));
      },
      apply: (list, s) => {
        const a = preset(s.k, { duration: s.duration, loop: s.loop });
        applyTo(list, a);
      },
      label: '批量动画'
    });
  }

  /* 簇15：复制/粘贴动画（跨组件、跨界面可用；应用走 applyTo，一次撤销） */
  let animClip = null;
  function copyAnim() {
    const src = S.sel.map((id) => store.byId(id)).filter((c) => c && c.anim && !isEditor(c.type));
    if (!src.length) { DC.toast('先选中带动画的组件（Ctrl+点选可多选来源）', 'err'); return; }
    animClip = JSON.parse(JSON.stringify(normalizeAnim(src[0].anim)));
    DC.toast('已复制「' + src[0].name + '」的动画 · 选中目标后右键粘贴', 'ok');
  }
  function pasteAnim() {
    if (!animClip) { DC.toast('还没有复制过动画', 'err'); return; }
    const dst = S.sel.map((id) => store.byId(id)).filter((c) => c && !isEditor(c.type));
    if (!dst.length) { DC.toast('先选中要贴动画的组件', 'err'); return; }
    store.pushHistory('粘贴动画');
    applyTo(dst, animClip);
    DC.app.refreshAll();
    DC.autosave();
    DC.toast('已把动画贴到 ' + dst.length + ' 个组件', 'ok');
  }

  DC.anim = {
    closeDock,
    PROPS, EASES, EASE_LIB, PRESETS, normalizeAnim, preset, sampleTrack, buildTrackExpr, buildExprs,
    easeVal, easeExpr, bezierVal, bezierExpr,
    copyAnim, pasteAnim,
    applyTo, clearFrom, open, batchDialog, startPreview, stopPreview, startAll, stopAll,
    frameValues, openPlayer, closePlayer
  };
})();
