/* ===========================================================
   mockup.js — 白模导出
   把界面布局导出成灰白线框图（给 AI 上色 / 改风格用）：
     1. 完整布局白模（标注版 / 干净版）
     2. 贴图类组件拆分 PNG（每个面板/按钮单独一张，透明底）
     3. 槽位分布图（全部格子按位置合成一张）
     4. AI 提示词模板 + 布局说明（坐标尺寸表）
   全部打进一个 ZIP
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});
  const store = DC.store, R = DC.render, schema = DC.schema;

  /* ---------- 白模配色 ---------- */
  const M = {
    panelFill: '#EDEDED', panelStroke: '#8F8F8F',
    btnFill: '#D8D8D8', btnStroke: '#6E6E6E',
    slotFill: '#F6F6F6', slotStroke: '#A9A9A9', slotInner: '#D9D9D9',
    label: '#3C3C3C', dim: '#9A9A9A', guide: '#D0D0D0',
    ghost: '#CFCFCF', hatch: '#C4C4C4',
    textBoxFill: '#F3F4F6', textBoxStroke: '#BFC4CC', textBar: '#C6CBD3'
  };

  const stripColor = (s) => String(s || '').replace(/§#?[0-9a-fA-F]{6}|§.|&[0-9a-fk-or]|&#[0-9a-fA-F]{6}/gi, '');

  /* 动态文本占位框：浅灰圆角框 + 每行一条横杠，代表“这里会显示游戏文字”，不写变量名 */
  function drawTextPlaceholder(ctx, x, y, w, h, lineCount, o) {
    const k = o.k;
    const bw = Math.max(w, 30 * k);
    const bh = Math.max(h, 12 * k);
    if (w < bw) x -= (bw - w) / 2;   // 0 宽文本按中心扩散，避免占位框跑到右边
    if (h < bh) y -= (bh - h) / 2;
    const r = Math.min(2.5 * k, bh / 3);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + bw, y, x + bw, y + bh, r);
    ctx.arcTo(x + bw, y + bh, x, y + bh, r);
    ctx.arcTo(x, y + bh, x, y, r);
    ctx.arcTo(x, y, x + bw, y, r);
    ctx.closePath();
    ctx.fillStyle = M.textBoxFill;
    ctx.fill();
    ctx.strokeStyle = M.textBoxStroke;
    ctx.lineWidth = Math.max(1, 0.8 * k);
    ctx.stroke();
    const lines = Math.max(1, Math.min(lineCount || 1, Math.max(1, Math.floor(bh / (5 * k)))));
    const pad = 2.5 * k;
    const lh = bh / lines;
    const barH = Math.max(1.5 * k, Math.min(3.2 * k, lh * 0.34));
    for (let i = 0; i < lines; i++) {
      const ratio = 0.86 - (i % 3) * 0.14;                 // 长短交错，像真实文本块
      const barW = Math.max(3 * k, (bw - pad * 2) * ratio);
      ctx.fillStyle = M.textBar;
      ctx.fillRect(x + pad, y + i * lh + (lh - barH) / 2, barW, barH);
    }
    ctx.restore();
  }

  const safeName = (s) => String(s || '组件').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40) || '组件';
  // 龙核颜色支持 3 段或 4 段
  const isSolid = (v) => /^-?\d+\s*,\s*-?\d+\s*,\s*-?\d+(\s*,\s*-?\d+)?$/.test(String(v || '').trim());
  const luma = (v) => { const p = String(v).split(',').map(Number); return Math.round(0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]); };

  /* 组件真实外接框：scale 以中心缩放，左上角要外扩 */
  function boxOf(g) {
    const dw = Math.max(0, g.w * g.s), dh = Math.max(0, g.h * g.s);
    if (g.topleft) return { x: g.x, y: g.y, w: dw, h: dh, s: g.s };
    return { x: g.x - (dw - g.w) / 2, y: g.y - (dh - g.h) / 2, w: dw, h: dh, s: g.s };
  }
  function isVisible(c) {
    if (!c || c.off) return false;
    if (c.p.visible !== undefined && c.p.visible !== '' && !R.evalNum(c.p.visible, 0, 1)) return false;
    return true;
  }

  /* ---------- 收集要画的组件（含几何） ---------- */
  function collect(d) {
    const list = [];
    const byId = {};
    d.comps.forEach((c) => { byId[c.id] = c; });
    d.comps.forEach((c) => {
      if (!isVisible(c)) return;
      // 分组是编辑器专用，导出 yml 会平铺，白模不画
      if (DC.isEditorOnly && DC.isEditorOnly(c.type)) return;
      // foreach 的 body 由 foreach 本体示意，不单独画
      const par = c.parent ? byId[c.parent] : null;
      if (par && par.type === 'foreach') return;
      list.push({ c, g: R.geomOf(c) });
    });
    return list;
  }

  const isButton = (c) => c.type === 'texture' && c.actions && Object.keys(c.actions).some((k) => k.indexOf('click') === 0 || k.indexOf('release') === 0);

  /* ---------- 画单个组件 ---------- */
  function paintComp(ctx, c, g, o, ox, oy) {
    const b = boxOf(g);
    const x = (b.x + (ox || 0)) * o.k, y = (b.y + (oy || 0)) * o.k;
    const w = Math.max(1, b.w * o.k), h = Math.max(1, b.h * o.k);
    ctx.save();
    ctx.lineWidth = Math.max(1, o.k);

    // 裁剪视口：只画 limit 区域内的内容
    let clipBox = null;
    if (!o.noClip) {
      const lw = R.evalNum(c.p.limitWidth, 0, 0), lh = R.evalNum(c.p.limitHeight, 0, 0);
      if (lw > 0 && lh > 0) {
        const lx = R.evalNum(c.p.limitX, 0, 0), ly = R.evalNum(c.p.limitY, 0, 0);
        clipBox = {
          x: (lx + (ox || 0)) * o.k, y: (ly + (oy || 0)) * o.k,
          w: Math.max(1, lw * o.k), h: Math.max(1, lh * o.k)
        };
        ctx.save();
        ctx.beginPath();
        ctx.rect(clipBox.x, clipBox.y, clipBox.w, clipBox.h);
        ctx.clip();
      }
    }

    if (c.type === 'embed' || c.type === 'import') {
      drawEmbedded(ctx, c, g, o, x, y, w, h);
    } else if (c.type === 'texture') {
      const solid = isSolid(c.p.texture);
      const btn = isButton(c);
      if (solid) {
        const L = Math.min(245, Math.max(20, luma(c.p.texture)));
        ctx.fillStyle = 'rgb(' + L + ',' + L + ',' + L + ')';
        ctx.strokeStyle = L > 160 ? M.panelStroke : '#777';
      } else if (btn) {
        ctx.fillStyle = M.btnFill; ctx.strokeStyle = M.btnStroke;
      } else {
        ctx.fillStyle = M.panelFill; ctx.strokeStyle = M.panelStroke;
      }
      if (btn) {
        const r = Math.min(4 * o.k, w / 4, h / 4);
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
        ctx.fill(); ctx.stroke();
      } else {
        ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h);
        // 标注版才画斜线纹理示意；干净版保持纯灰块，避免斜线被 AI 当成真实纹理
        if (o.annotate && !solid && w > 14 * o.k && h > 14 * o.k) {
          ctx.save();
          ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
          ctx.strokeStyle = M.hatch; ctx.lineWidth = 1;
          for (let i = -h; i < w; i += 12 * o.k) {
            ctx.beginPath(); ctx.moveTo(x + i, y + h); ctx.lineTo(x + i + h, y); ctx.stroke();
          }
          ctx.restore();
          ctx.strokeStyle = solid ? M.panelStroke : (btn ? M.btnStroke : M.panelStroke);
        }
      }
    } else if (c.type === 'slot') {
      // MC 凹槽样式
      ctx.fillStyle = M.slotFill; ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = M.slotStroke; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      if (w > 6 * o.k && h > 6 * o.k) {
        ctx.strokeStyle = M.slotInner; ctx.strokeRect(x + 2.5 * o.k, y + 2.5 * o.k, w - 5 * o.k, h - 5 * o.k);
      }
    } else if (c.type === 'label') {
      const rawTexts = Array.isArray(c.p.texts) ? c.p.texts : (c.p.texts ? [c.p.texts] : []);
      const rendered = rawTexts.map((t) => R.displayText(stripColor(String(t)))).filter((s) => s.trim());
      // 含变量/表达式：白模不画花括号变量，改画文本占位框 + 横条（AI 更容易理解）
      const dynamic = rawTexts.some((t) => /方法\s*\./.test(String(t)))
        || rendered.some((s) => /\{[^}]+\}/.test(s));
      if (dynamic) {
        drawTextPlaceholder(ctx, x, y, w, h, rendered.length || 1, o);
      } else {
        ctx.fillStyle = M.label;
        const fs = Math.max(9, Math.min(11 * o.k, h || 11 * o.k));
        ctx.font = fs + 'px sans-serif';
        const lh = fs * 1.25;
        const center = c.p.center === true || c.p.center === 'true';
        const tx = center ? x + w / 2 : x + 1;
        rendered.forEach((t, i) => {
          if (!t) return;
          ctx.textAlign = center ? 'center' : 'left';
          ctx.fillText(t, tx, y + fs + i * lh);
        });
        ctx.textAlign = 'left';
      }
    } else if (c.type === 'textbox') {
      ctx.fillStyle = '#FFFFFF'; ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = M.panelStroke; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      ctx.strokeStyle = M.btnStroke;
      ctx.beginPath(); ctx.moveTo(x + 3 * o.k, y + h - 2 * o.k); ctx.lineTo(x + w - 3 * o.k, y + h - 2 * o.k); ctx.stroke();
    } else if (c.type === 'entity') {
      // 人物区占位：虚线框（标注版附带说明文字；干净版只留框，避免 AI 照着写字）
      ctx.setLineDash([5 * o.k, 4 * o.k]);
      ctx.strokeStyle = M.dim;
      ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      ctx.setLineDash([]);
      if (o.annotate) {
        ctx.fillStyle = M.dim;
        const fs = Math.max(9, Math.min(11 * o.k, w / 4));
        ctx.font = fs + 'px sans-serif';
        ctx.textAlign = 'center';
        const src = String(c.p.entity || 'owner');
        const lines = ['人物区', '(' + src + ')'];
        lines.forEach((t, i) => ctx.fillText(t, x + w / 2, y + h / 2 - fs * 0.2 + i * fs * 1.3));
        ctx.textAlign = 'left';
      }
    } else if (c.type === 'hit') {
      // 点击热区只在标注版里示意；干净版不画，避免斜线干扰生图
      if (o.annotate) {
        ctx.save();
        ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
        ctx.strokeStyle = M.ghost; ctx.lineWidth = 1;
        for (let i = -h; i < w; i += 7 * o.k) {
          ctx.beginPath(); ctx.moveTo(x + i, y + h); ctx.lineTo(x + i + h, y); ctx.stroke();
        }
        ctx.restore();
      }
    } else if (c.type === 'foreach') {
      const fg = boxOf(g);
      const kids = (o.doc ? o.doc.comps : []).filter((k) => k.parent === c.id && isVisible(k));
      const n = Math.max(1, Math.floor(R.evalNum(c.p.data, 0, 0)) || 1);
      if (kids.length && (o.depth || 0) < 2) {
        const kboxes = kids.map((k) => boxOf(R.geomOf(k)));
        const minX = Math.min(...kboxes.map((b2) => b2.x));
        const minY = Math.min(...kboxes.map((b2) => b2.y));
        const maxX = Math.max(...kboxes.map((b2) => b2.x + b2.w));
        const maxY = Math.max(...kboxes.map((b2) => b2.y + b2.h));
        const cw = Math.max(1, maxX - minX), chh = Math.max(1, maxY - minY);
        const cols = Math.max(1, Math.floor(fg.w / cw));
        const limit = Math.min(n, 20);
        ctx.save();
        ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
        for (let i = 0; i < limit; i++) {
          const ox2 = (i % cols) * cw, oy2 = Math.floor(i / cols) * chh;
          if (oy2 >= fg.h) break;
          ctx.globalAlpha = i ? 0.55 : 1;
          kids.forEach((k) => {
            const kg = R.geomOf(k);
            paintComp(ctx, indexedComp(k, i), { x: kg.x + ox2, y: kg.y + oy2, w: kg.w, h: kg.h, s: kg.s },
              { k: o.k, annotate: false, doc: o.doc, depth: (o.depth || 0) + 1, noClip: false }, 0, 0);
          });
        }
        ctx.globalAlpha = 1;
        ctx.restore();
      }
      ctx.setLineDash([4 * o.k, 3 * o.k]);
      ctx.strokeStyle = M.dim; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      ctx.setLineDash([]);
      ctx.fillStyle = M.dim;
      ctx.font = Math.max(9, 10 * o.k) + 'px sans-serif';
      ctx.fillText('重复 ×' + n, x + 4 * o.k, y + Math.min(h - 3 * o.k, 14 * o.k));
    } else {
      ctx.fillStyle = M.ghost; ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = M.dim; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    }

    // 裁剪框描边（内容已按 clip 绘制）
    if (clipBox) {
      ctx.restore();
      ctx.setLineDash([3 * o.k, 2 * o.k]);
      ctx.strokeStyle = M.dim;
      ctx.strokeRect(clipBox.x + 0.5, clipBox.y + 0.5, clipBox.w - 1, clipBox.h - 1);
      ctx.setLineDash([]);
    }

    // 标注：右上角编号 + 右侧图例（引线由 drawFull 统一画）
    if (o.annotate) {
      const big = w > 34 * o.k && h > 15 * o.k;
      if (big) {
        let label = c.name;
        if (isButton(c)) label = '⬜ ' + label;
        if (o.badge) {
          const n = ++o.badge.n;
          const bs = Math.max(12, 11 * o.k);
          let bx = x + 3 * o.k, by = y + 3 * o.k;
          // 徽章避让：同位置的大组件（外框/背景）错开
          for (let t = 0; t < 12; t++) {
            const rect = { x: bx, y: by, w: bs, h: bs };
            const hit = o.badge.rects.some((r) => rect.x < r.x + r.w && rect.x + rect.w > r.x && rect.y < r.y + r.h && rect.y + rect.h > r.y);
            if (!hit) { o.badge.rects.push(rect); break; }
            by += bs + 2 * o.k;
            if (by + bs > y + h - 2 * o.k) { by = y + 3 * o.k; bx += bs + 2 * o.k; }
            if (bx + bs > x + w - 2 * o.k) { bx = x + 3 * o.k; by = y + 3 * o.k; break; }
          }
          // 只记录位置，统一在组件画完后覆盖绘制，避免被后续组件遮住
          o.badge.list.push({ n, label, x: bx + bs / 2, y: by + bs / 2, bs });
        } else {
          const fs = Math.max(9, 10 * o.k);
          ctx.font = fs + 'px sans-serif';
          const tw = ctx.measureText(label).width;
          ctx.fillStyle = 'rgba(255,255,255,.78)';
          ctx.fillRect(x + 2 * o.k, y + 2 * o.k, tw + 4 * o.k, fs + 3 * o.k);
          ctx.fillStyle = 'rgba(40,40,40,.82)';
          ctx.fillText(label, x + 4 * o.k, y + 2 * o.k + fs);
        }
      }
    }
    ctx.restore();
  }

  function indexedComp(c, i) {
    let changed = false;
    const p = Object.assign({}, c.p);
    if (Array.isArray(p.texts)) {
      p.texts = p.texts.map((t) => {
        const s = String(t);
        if (s.indexOf('{index}') < 0) return t;
        changed = true;
        return s.replace(/\{index\}/g, String(i));
      });
    }
    if (typeof p.text === 'string' && p.text.indexOf('{index}') >= 0) {
      p.text = p.text.replace(/\{index\}/g, String(i));
      changed = true;
    }
    return changed ? Object.assign({}, c, { p }) : c;
  }

  function findDocBySrc(src) {
    const name = String(src || '').trim();
    if (!name) return null;
    return store.docList().find((d) => d.name === name) || null;
  }

  /* 嵌入 / 导入：把被引用界面缩略画进框内，作为布局参考 */
  function drawEmbedded(ctx, c, g, o, x, y, w, h) {
    const tag = (c.type === 'embed' ? '嵌入: ' : '导入: ') + (c.p.src || c.name);
    const target = findDocBySrc(c.p.src);
    ctx.fillStyle = '#F5F5F5';
    ctx.fillRect(x, y, w, h);
    let drew = false;
    if (target && target !== o.doc && (o.depth || 0) < 2) {
      try {
        const s = Math.min(w / target.canvas.w, h / target.canvas.h);
        const mw = Math.max(1, Math.round(target.canvas.w * s));
        const mh = Math.max(1, Math.round(target.canvas.h * s));
        const mc = document.createElement('canvas');
        mc.width = mw; mc.height = mh;
        const mctx = mc.getContext('2d');
        mctx.fillStyle = '#FBFBFB';
        mctx.fillRect(0, 0, mw, mh);
        withActiveDoc(target, () => {
          const mo = { k: s, annotate: false, doc: target, depth: (o.depth || 0) + 1, noClip: false };
          collect(target).forEach(({ c: tc, g: tg }) => paintComp(mctx, tc, tg, mo, 0, 0));
        });
        const ox = (w - mw) / 2, oy = (h - mh) / 2;
        ctx.drawImage(mc, x + ox, y + oy, mw, mh);
        drew = true;
      } catch (e) { drew = false; }
    }
    ctx.setLineDash([4 * o.k, 3 * o.k]);
    ctx.strokeStyle = M.panelStroke;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.setLineDash([]);
    ctx.font = Math.max(9, 9 * o.k) + 'px sans-serif';
    const tw = Math.min(w - 4 * o.k, ctx.measureText(tag).width + 6 * o.k);
    ctx.fillStyle = 'rgba(255,255,255,.86)';
    ctx.fillRect(x + 2 * o.k, y + 2 * o.k, tw, 12 * o.k);
    ctx.fillStyle = drew ? M.dim : M.panelStroke;
    ctx.fillText(drew ? tag : (target ? '循环引用: ' + tag : '未找到: ' + tag), x + 4 * o.k, y + 11 * o.k);
  }

  /* ---------- 内容包围盒（裁掉空白边缘用） ---------- */
  function boundsOf(list, d) {
    if (!list || !list.length) return { x: 0, y: 0, w: (d && d.canvas.w) || 100, h: (d && d.canvas.h) || 100 };
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    list.forEach(({ g }) => {
      const b = boxOf(g);
      x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y);
      x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h);
    });
    return { x: x1, y: y1, w: Math.max(1, x2 - x1), h: Math.max(1, y2 - y1) };
  }

  /* ---------- 完整白模（自动裁掉无组件的空白边缘） ---------- */
  function drawFull(d, opt) {
    let k = opt.k;
    const list = collect(d);
    const b = boundsOf(list, d);
    const pad = 6;                                        // 逻辑像素留白
    const topPad = opt.annotate ? 18 : 0;                  // 标注信息单独占一条，不压内容
    const gutter = opt.annotate ? 150 : 0;                 // 右侧图例区
    // 大画布 × 高倍率会爆显存：总像素压到 1600 万以内
    const pxPerUnit = (b.w + pad * 2 + gutter) * (b.h + pad * 2 + topPad);
    if (pxPerUnit * k * k > 16e6) k = Math.max(1, Math.sqrt(16e6 / pxPerUnit));
    const cv = document.createElement('canvas');
    cv.width = Math.round((b.w + pad * 2 + gutter) * k);
    cv.height = Math.round((b.h + pad * 2 + topPad) * k);
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, cv.width, cv.height);

    const ox = -b.x + pad, oy = -b.y + pad + topPad;      // 逻辑坐标偏移

    // 网格参考（对齐游戏坐标的 16px 格，很淡；只画内容区）
    if (opt.grid) {
      ctx.strokeStyle = 'rgba(0,0,0,.045)';
      ctx.lineWidth = 1;
      for (let gx = Math.floor(b.x / 16) * 16; gx <= b.x + b.w; gx += 16) {
        ctx.beginPath(); ctx.moveTo((gx + ox) * k, topPad * k); ctx.lineTo((gx + ox) * k, cv.height); ctx.stroke();
      }
      for (let gy = Math.floor(b.y / 16) * 16; gy <= b.y + b.h; gy += 16) {
        ctx.beginPath(); ctx.moveTo(0, (gy + oy) * k); ctx.lineTo(cv.width, (gy + oy) * k); ctx.stroke();
      }
    }

    // 标注版：顶部独立信息条
    if (opt.annotate) {
      ctx.fillStyle = M.dim;
      ctx.font = Math.max(9, 10 * k) + 'px sans-serif';
      ctx.fillText('内容区域 ' + Math.round(b.w) + ' × ' + Math.round(b.h) + ' · 原点 (' + Math.round(b.x) + ', ' + Math.round(b.y) + ')', 4 * k, 12 * k);
    }

    const o = {
      k, annotate: opt.annotate, doc: d, depth: 0,
      badge: opt.annotate ? { n: 0, list: [], rects: [] } : null
    };
    list.forEach(({ c, g }) => paintComp(ctx, c, g, o, ox, oy));

    // 徽章覆盖层 + 右侧图例 + 引线
    if (opt.annotate && o.badge && o.badge.list.length) {
      // 先画所有徽章，保证不被组件覆盖
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      o.badge.list.forEach((it) => {
        ctx.fillStyle = 'rgba(40,40,40,.9)';
        ctx.fillRect(it.x - it.bs / 2, it.y - it.bs / 2, it.bs, it.bs);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold ' + Math.max(9, 9 * k) + 'px sans-serif';
        ctx.fillText(String(it.n), it.x, it.y + 0.5);
      });
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';

      const x0 = (pad + b.w + 10) * k;
      let y0 = topPad * k + 8 * k;
      const fs = Math.max(9, 9 * k);
      const lh = Math.max(13 * k, fs + 4 * k);
      ctx.font = fs + 'px sans-serif';
      o.badge.list.forEach((it) => {
        if (y0 + lh > cv.height) return;
        ctx.strokeStyle = 'rgba(120,120,120,.32)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(it.x + it.bs / 2, it.y);
        ctx.lineTo(x0 - 5 * k, y0 + fs * 0.7);
        ctx.stroke();
        ctx.fillStyle = M.label;
        ctx.fillText(it.n + '. ' + String(it.label).slice(0, 20), x0, y0 + fs);
        y0 += lh;
      });
    }
    return cv;
  }

  /* ---------- 拆分：贴图类单件 ---------- */
  function drawPiece(c, g, k) {
    const b = boxOf(g);
    const pad = 3 * k;
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(b.w * k) + pad * 2);
    cv.height = Math.max(1, Math.round(b.h * k) + pad * 2);
    const ctx = cv.getContext('2d');
    const o = { k, annotate: false, noClip: true };
    // 纯透明底，不写名称/尺寸；名称由提示词和文件名说明
    ctx.translate(-b.x * k + pad, -b.y * k + pad);
    paintComp(ctx, c, g, o, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return cv;
  }

  /* ---------- 槽位分布图（全部 slot 合成一张，透明底，裁掉空白） ---------- */
  function drawSlots(d, k) {
    const slots = collect(d).filter((x) => x.c.type === 'slot');
    if (!slots.length) return null;
    const b = boundsOf(slots, d);
    const pad = 8;
    const cv = document.createElement('canvas');
    cv.width = Math.round((b.w + pad * 2) * k);
    cv.height = Math.round((b.h + pad * 2) * k);
    const ctx = cv.getContext('2d');
    const ox = -b.x + pad, oy = -b.y + pad;
    slots.forEach(({ c, g }) => {
      paintComp(ctx, c, g, { k, annotate: false }, ox, oy);
      const bx = boxOf(g);
      ctx.font = Math.max(8, 8 * k) + 'px sans-serif';
      const label = String(c.p.identifier || '').replace(/^container_/, 'c');
      const tx = (bx.x + ox) * k, ty = (bx.y + oy) * k - 3 * k;
      // 标签加白底，避免和相邻槽位/上一行标签叠在一起看不清
      let ly = ty;
      if (ty < 9 * k) ly = (bx.y + bx.h + oy) * k + 9 * k;
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      ctx.fillRect(tx - 1, ly - 8 * k, tw + 2, 9 * k);
      ctx.fillStyle = 'rgba(90,90,90,.85)';
      ctx.fillText(label, tx, ly);
    });
    return cv;
  }

  /* ---------- PNG → bytes ---------- */
  function dataUrlToBytes(cv) {
    const url = cv.toDataURL('image/png');
    const b64 = url.slice(url.indexOf(',') + 1);
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  /* ---------- 布局特征检测（让提示词跟着白模内容走） ---------- */
  function layoutFeatures(d, list) {
    const slots = list.filter((x) => x.c.type === 'slot');
    const f = [];
    if (!slots.length) return f;
    const boxes = slots.map((s) => ({ s, b: boxOf(s.g) }));
    const xs = Array.from(new Set(boxes.map((x) => Math.round(x.b.x)))).sort((a, b) => a - b);
    const ys = Array.from(new Set(boxes.map((x) => Math.round(x.b.y)))).sort((a, b) => a - b);
    // 按 y 聚类成行
    const rows = [];
    ys.forEach((y) => {
      const row = boxes.filter((x) => Math.abs(Math.round(x.b.y) - y) < 8);
      if (!rows.some((r) => Math.abs(r.y - y) < 8)) rows.push({ y, n: row.length });
    });
    const fullRows = rows.filter((r) => r.n >= 8);
    if (fullRows.length >= 3) f.push('下方是 ' + fullRows.length + ' 行物品网格（每行 ' + fullRows[0].n + ' 格）');
    else if (fullRows.length === 1) f.push('一行 ' + fullRows[0].n + ' 格的物品条');
    // 只有原版背包才把最下一行称为快捷栏
    if (d && d.match === 'GuiInventory' && fullRows.length) f.push('最下一行是快捷栏，前 3 行是主背包');
    // 左侧单列（装备/状态栏）：只统计物品网格行开始之前的同列槽位
    const gridTop = fullRows.length ? Math.min(...fullRows.map((r) => r.y)) : Infinity;
    const side = boxes.filter((x) => Math.abs(Math.round(x.b.x) - xs[0]) < 8 && x.b.y + x.b.h <= gridTop + 4);
    if (side.length >= 3) f.push('左侧一列 ' + side.length + ' 格，通常是装备 / 盔甲栏');
    // 网格之外的功能格（合成 / 输出这类）
    if (xs.length >= 2 && fullRows.length) {
      const top = boxes.filter((x) => fullRows.every((r) => Math.abs(Math.round(x.b.y) - r.y) >= 8) && Math.abs(Math.round(x.b.x) - xs[0]) >= 8);
      if (top.length >= 2 && top.length <= 8) f.push('上方散布 ' + top.length + ' 个功能格（合成格 / 输出格这类）');
    }
    return f;
  }

  /* ---------- 提示词 ---------- */
  function matchLabel(d) {
    if (d.match === 'GuiInventory') return 'Minecraft 原版背包界面（GuiInventory）';
    if (d.match === 'GuiIngameMenu') return 'Minecraft ESC 暂停菜单界面（GuiIngameMenu）';
    if (d.match === 'hud') return 'Minecraft 游戏内 HUD 常驻层';
    return 'Minecraft 自定义界面「' + (d.matchCustom || d.name) + '」';
  }

  function typeIntro(d, style) {
    const st = '「' + (style || '像素风，与 Minecraft 原版 UI 协调') + '」';
    if (d.match === 'GuiInventory') return '这是用来替换 Minecraft 原版背包（按 E 打开）的界面，请按' + st + '风格重新设计它的外观，但保持原版背包的功能布局：物品槽位、合成区、装备栏都要一眼能认出来。';
    if (d.match === 'GuiIngameMenu') return '这是替换 Minecraft ESC 暂停菜单的界面，请按' + st + '风格设计一个居中的菜单面板，按钮排列保持白模中的样子。';
    if (d.match === 'hud') return '这是常驻在游戏画面上的 HUD 叠加层，请按' + st + '风格设计。注意：HUD 没有大背景板，元素直接浮在游戏画面上，适合半透明底、描边和发光效果，不要画整块不透明背景。';
    return '这是通过指令打开的自定义界面窗口，请按' + st + '风格设计一个完整的窗口式界面（含标题栏、边框、内容区、关闭按钮）。';
  }

  /* ---------- 提示词数据 ---------- */
  function promptFacts(d) {
    const list = collect(d);
    const panels = list.filter((x) => x.c.type === 'texture' && !isButton(x.c))
      .sort((a, b) => (boxOf(b.g).w * boxOf(b.g).h) - (boxOf(a.g).w * boxOf(a.g).h));
    return {
      list,
      slots: list.filter((x) => x.c.type === 'slot'),
      btns: list.filter((x) => isButton(x.c)),
      panels,
      panel: panels[0],
      entities: list.filter((x) => x.c.type === 'entity'),
      labels: list.filter((x) => x.c.type === 'label'),
      texts: list.filter((x) => x.c.type === 'textbox'),
      embeds: list.filter((x) => x.c.type === 'embed' || x.c.type === 'import'),
      loops: list.filter((x) => x.c.type === 'foreach'),
      clipped: list.filter((x) => R.evalNum(x.c.p.limitWidth, 0, 0) > 0 && R.evalNum(x.c.p.limitHeight, 0, 0) > 0),
      feats: layoutFeatures(d, list)
    };
  }

  /* 画布比例：3:2（横图）/ 2:3（竖图）/ 1:1（方图） */
  function ratioText(d) {
    const w = Math.max(1, Math.round(d.canvas.w)), h = Math.max(1, Math.round(d.canvas.h));
    const gcd = (a, b) => (b ? gcd(b, a % b) : a);
    const k = gcd(w, h) || 1;
    const rw = Math.round(w / k), rh = Math.round(h / k);
    const ratio = (rw <= 32 && rh <= 32) ? rw + ':' + rh : (w / h).toFixed(2) + ':1';
    const orient = w > h ? '横图' : (w < h ? '竖图' : '方图');
    return { ratio, orient, text: ratio + '（' + orient + '）' };
  }

  function buttonsLine(F) {
    return F.btns.map((b) => {
      const bb = boxOf(b.g);
      const txt = friendlyText(c_text(b.c)) || String(b.c.name).replace(/_[a-z]+$/i, '');
      return '「' + txt + '」' + Math.round(bb.w) + '×' + Math.round(bb.h);
    }).join('、');
  }

  /* 分模型组合提示词：qwen / chatgpt（手机版优先）/ gpt（通用 + DALL·E 3）/ all */
  function buildPrompts(d, style, pieces, negative, target) {
    const F = promptFacts(d);
    const t = ['qwen', 'chatgpt', 'gpt'].indexOf(target) >= 0 ? target : 'all';
    const blocks = [];
    if (t === 'qwen' || t === 'all') blocks.push(qwenPrompt(d, style, pieces, negative, F));
    if (t === 'chatgpt' || t === 'all') blocks.push(chatgptPrompt(d, style, negative, pieces, F));
    if (t === 'gpt' || t === 'all') blocks.push(gptPrompt(d, style, negative, pieces, F));
    return blocks.join('\n');
  }

  function qwenPrompt(d, style, pieces, negative, F) {
    const L = [];

    L.push('========================================');
    L.push('【Qwen Image 2.1 · 整图提示词】');
    L.push('用法：在 Qwen Image 2.1 里选「图像编辑 / 参考图」，先上传「完整布局-干净版.png」，');
    L.push('然后把下面整段中文（从“请参考我上传的布局白模”到“技术规格”）直接粘贴进去。');
    L.push('========================================');
    L.push('');
    L.push('请参考我上传的布局白模，为 ' + matchLabel(d) + ' 设计一张完整的游戏 UI 设计稿。白模已裁掉空白边缘，图中比例 = 界面比例；灰白占位块只表示元素的位置和大小，不代表最终颜色和材质，请以参考图的构图为准重新绘制。');
    L.push('');
    L.push('【画面用途与气质】');
    L.push(typeIntro(d, style));
    L.push('');
    L.push('【布局要求】');
    L.push('严格保持参考图的几何布局：各元素的位置、大小、对齐关系、间距和留白比例都不要改动，只重绘外观。主要内容：');
    if (F.panel) {
      const pb = boxOf(F.panel.g);
      L.push('- 主面板底图：约 ' + Math.round(pb.w) + '×' + Math.round(pb.h) + '，' + posDesc(F.panel, boundsOf(F.list, d)) + '，最重要的绘制对象，请画出完整的边框、底色和装饰');
    }
    F.feats.forEach((s) => L.push('- ' + s));
    if (F.btns.length) L.push('- 按钮 ' + F.btns.length + ' 个：' + buttonsLine(F) + '，先设计普通态（悬浮态同形状换亮色即可）');
    if (F.labels.length) L.push('- 文字标签 ' + F.labels.length + ' 处（游戏内实时渲染；白模里的浅灰文本占位框/横条只代表文字位置，不要照抄，也不要写变量名，请留好底衬）');
    if (F.texts.length) L.push('- 输入框 ' + F.texts.length + ' 处（画个内嵌输入框样式）');
    if (F.entities.length) L.push('- 人物展示区 ' + F.entities.length + ' 处（白模里是虚线框标注，游戏中显示 3D 模型，请只画框的底衬装饰，不要画人）');
    if (F.embeds.length) L.push('- 嵌入/导入界面 ' + F.embeds.length + ' 处（白模里是缩略预览，游戏中显示被引用界面的真实布局，请保持整体风格一致）');
    if (F.loops.length) L.push('- 循环列表 ' + F.loops.length + ' 处（白模按次数重复显示，实际条目由游戏数据决定）');
    if (F.clipped.length) L.push('- 裁剪/滚动区域 ' + F.clipped.length + ' 处（白模只显示裁剪框内内容，框外会被裁掉）');
    L.push('');
    L.push('【视觉风格】');
    L.push('- 统一风格：' + (style || '像素风，与 Minecraft 原版 UI 协调'));
    L.push('- 材质与细节：边框、底色、装饰要形成完整的材质语言；面板有清晰的内外描边层次，边缘带轻微高光与压暗，按钮有可点击的立体感，但不要过度写实。');
    L.push('- 配色：在同一色系内拉开明暗层次，保证槽位、按钮、文字底衬在复杂背景下仍然清晰可辨。');
    L.push('- 画面干净：像素边缘清晰，不糊、不脏、不出现照片纹理和噪点。');
    L.push('');
    L.push('【文字与占位处理】');
    L.push('白模图例（灰白图只是布局占位，不代表最终画风）：');
    L.push('- 灰色方块 / 矩形：面板、按钮、装饰底图的位置和大小');
    L.push('- 浅灰圆角文本框 + 横条：游戏内动态文字（金币、点卷、玩家名等），不要照抄占位框，也不要在画面里写变量名或花括号');
    L.push('- 虚线框：人物 / 3D 模型展示区，只画底衬装饰，不要画人');
    L.push('- 斜线区域：点击热区或透明区域，不要画成实体面板（斜线只出现在标注版，干净版没有斜线）');
    L.push('- 凹槽格：物品槽位，保持等距网格');
    L.push('画面中不要出现任何文字、字母、数字、变量名、花括号、坐标、编号、水印或调试信息；所有文字由游戏实时叠加，需要示意时用凹槽、雕刻线或留白表示。');
    L.push('');
    L.push('【技术规格】');
    L.push('- 正面平视的正交平面 UI 设计稿，无透视、无倾斜、无景深、无 3D 场景。');
    L.push('- 按白模的宽高比例输出，长边建议 1024~1536 像素，像素边缘保持清晰。');
    L.push('- 只画界面本身，不要额外背景、桌面摆设、人物或手持设备。');
    if (negative) {
      L.push('');
      L.push('【负面提示词（填到 Qwen 的 negative_prompt，或作为“不要出现”的补充）】');
      L.push(negative);
    }
    L.push('');

    if (pieces && pieces.length) {
      L.push('========================================');
      L.push('【Qwen Image 2.1 · 单件贴图提示词】');
      L.push('（「拆分」目录里每个 PNG 对应一段；在 Qwen 的图像编辑模式上传该拆分图 + 粘贴对应段落）');
      L.push('========================================');
      pieces.forEach((p, i) => {
        L.push('');
        L.push('— 件 ' + (i + 1) + ' · ' + p.name + ' —');
        L.push('参考文件：拆分/' + p.file + '　尺寸 ' + p.w + '×' + p.h + '（透明背景 PNG，纯灰色形状，图上没有任何文字）。');
        L.push(p.isBtn
          ? '这是一枚游戏按钮，请沿用上面的整体风格单独绘制它的完整贴图：严格保持参考图的轮廓、长宽比例和圆角，补充边框、底色、明暗和高光，不需要写任何文字（文字由游戏叠加）。'
          : '这是一块面板或装饰底图，请沿用上面的整体风格单独绘制它的完整贴图：保持参考图的轮廓和比例，把装饰细节画在这个形状内部，边缘干净，不要超出参考轮廓。');
      });
      L.push('');
    }

    L.push('========================================');
    L.push('【Qwen Image 2.1 使用步骤】');
    L.push('========================================');
    L.push('1. 打开 Qwen Image 2.1，选「图像编辑 / 参考图」，上传「完整布局-干净版.png」，不要用纯文生图。');
    L.push('2. 复制【整图提示词】整段（从“请参考我上传的布局白模”到“技术规格”），粘贴到提示词框；风格词可以直接替换成你想要的。');
    L.push('3. 生成时保持参考图比例。如果布局漂移，把“严格保持参考图的几何布局”放在提示词最前面，并提高参考图强度 / 降低重绘幅度。');
    L.push('4. 白模里的浅灰文本框 / 横条是动态文字占位，出图时不要照抄，也不要在画面里写字或变量名。');
    L.push('5. AI 出整稿后，把你要用的底图裁剪出来，替换编辑器里对应组件的贴图即可。');
    L.push('6. 「拆分」目录里是每个面板/按钮的单独形状图，逐张配【单件贴图提示词】生成，可得到风格统一的单件贴图。');
    L.push('7. 「槽位分布.png」标注了每个槽位的编号，用于核对位置，不需要喂给 AI。');
    L.push('8. 想改风格就重发同一张白模 + 换风格词，布局不变只变画风。');
    L.push('');
    return L.join('\n');
  }

  /* ---------- ChatGPT 手机版（GPT-4o / GPT Image） ---------- */
  function chatgptPrompt(d, style, negative, pieces, F) {
    const rt = ratioText(d);
    const L = [];
    L.push('========================================');
    L.push('【ChatGPT 手机版 / GPT-4o · 整图提示词】');
    L.push('用法（手机上 3 步）：打开 ChatGPT App → 点输入框左边的「+ / 相机」上传「完整布局-干净版.png」→ 把下面整段粘贴发送。一条消息只处理一个界面。');
    L.push('========================================');
    L.push('');
    L.push('我把一张 Minecraft 游戏 UI 的布局白模发给你。灰白图只表示每个元素的位置和大小；请以它为准重新绘制成完整界面，所有元素的位置、尺寸、对齐和间距保持不变，只重绘颜色、材质和装饰。');
    L.push('');
    L.push('界面用途：' + typeIntro(d, style));
    L.push('主要内容：');
    if (F.panel) {
      const pb = boxOf(F.panel.g);
      L.push('主面板约 ' + Math.round(pb.w) + '×' + Math.round(pb.h) + '，' + posDesc(F.panel, boundsOf(F.list, d)) + '，要有完整的边框、底色和装饰。');
    }
    F.feats.forEach((s) => L.push(s + '。'));
    if (F.btns.length) L.push('按钮 ' + F.btns.length + ' 个：' + buttonsLine(F) + '，保持白模里的排列。');
    if (F.labels.length) L.push('文字标签 ' + F.labels.length + ' 处：只给文字留底衬，不要写字。');
    if (F.texts.length) L.push('输入框 ' + F.texts.length + ' 处：画成内嵌输入框样式。');
    if (F.entities.length) L.push('人物展示区 ' + F.entities.length + ' 处：只画底衬装饰，不要画人。');
    if (F.embeds.length) L.push('嵌入界面 ' + F.embeds.length + ' 处：保持整体风格一致。');
    if (F.loops.length) L.push('循环列表 ' + F.loops.length + ' 处：按白模里的重复次数画成等距排列。');
    if (F.clipped.length) L.push('裁剪 / 滚动区域 ' + F.clipped.length + ' 处：只画可见区域内的内容。');
    L.push('');
    L.push('风格：' + (style || '像素风，与 Minecraft 原版 UI 协调') + '。边框和按钮要有清晰的内外描边、轻微高光和压暗，像素边缘干净，不糊、不脏，不要照片质感。');
    L.push('');
    L.push('特别注意：');
    L.push('1. 画面里不要出现任何文字、字母、数字、变量名、花括号、坐标、编号或水印；所有文字由游戏实时叠加，需要示意时用凹槽、雕刻线或留白。');
    L.push('2. 白模里的浅灰圆角文本框和横条只是动态文字的位置，不要照抄，也不要画成真实文字。');
    L.push('3. 虚线框是人物 / 3D 模型展示区，只画底衬，不要画人；斜线区域只在标注版出现，干净版没有斜线，也不要把空白处画成斜线纹理。');
    L.push('4. 正面平视的平面 UI，无透视、无倾斜、无景深、无场景、无手机或电脑外框。');
    L.push('5. 输出比例与参考图一致，约 ' + rt.text + '。');
    if (negative) {
      L.push('');
      L.push('请避免：' + String(negative).split(/[,，]\s*/).filter(Boolean).join('、') + '。');
    }
    L.push('');
    L.push('如果第一次生成的布局发生漂移，直接回复这句话继续修正：');
    L.push('“严格保持参考图里每个元素的位置、大小和比例，只重新绘制颜色和材质，不要移动、放大或新增任何元素。”');
    L.push('');
    if (pieces && pieces.length) {
      L.push('单件贴图（可选）：在同一个对话里继续上传「拆分」目录里的 PNG，一次一张，然后说：');
      L.push('“沿用刚才整套界面的画风，把这张灰模单独画成完整贴图，保持轮廓和比例不变，不要写任何文字。”');
      L.push('按钮和面板都用这句话，风格就会统一。');
      L.push('');
    }
    return L.join('\n');
  }

  /* ---------- GPT 图像通用（GPT-4o / GPT Image / DALL·E 3） ---------- */
  function gptPrompt(d, style, negative, pieces, F) {
    const rt = ratioText(d);
    const L = [];
    L.push('========================================');
    L.push('【GPT 图像通用 · 整图提示词（GPT-4o / GPT Image / DALL·E 3）】');
    L.push('用法：优先上传「完整布局-干净版.png」作为参考图；DALL·E 3 这类不支持参考图的模型，请把【布局摘要】一起粘贴。');
    L.push('========================================');
    L.push('');
    L.push('【设计任务】');
    L.push('为 ' + matchLabel(d) + ' 绘制一张完整的游戏 UI 设计稿，风格为「' + (style || '像素风，与 Minecraft 原版 UI 协调') + '」。');
    L.push('');
    L.push('【布局摘要】');
    if (F.panel) {
      const pb = boxOf(F.panel.g);
      L.push('- 主面板：约 ' + Math.round(pb.w) + '×' + Math.round(pb.h) + ' 像素，' + posDesc(F.panel, boundsOf(F.list, d)) + '，带完整边框、底色和装饰。');
    }
    F.feats.forEach((s) => L.push('- ' + s + '。'));
    if (F.slots.length) L.push('- 物品槽位：' + F.slots.length + ' 个，等距网格排列，凹槽样式。');
    if (F.btns.length) L.push('- 按钮：' + buttonsLine(F) + '。');
    if (F.labels.length) L.push('- 文字区：' + F.labels.length + ' 处，只画底衬，不写字。');
    if (F.texts.length) L.push('- 输入框：' + F.texts.length + ' 处，内嵌样式。');
    if (F.entities.length) L.push('- 人物展示区：' + F.entities.length + ' 处，只画底衬，不画人。');
    L.push('');
    L.push('【必须保持】');
    L.push('所有元素的位置、尺寸、对齐和间距与参考图（或上面的布局摘要）一致，只重绘颜色、材质和装饰；不要移动、放大、缩小或新增元素。');
    L.push('');
    L.push('【风格】');
    L.push('像素风，与 Minecraft 原版 UI 协调；清晰的内外描边、轻微高光与压暗，按钮有可点击的立体感；配色统一，画面干净，不要照片质感和 3D 渲染。');
    L.push('');
    L.push('【禁止】');
    const neg = negative ? String(negative).split(/[,，]\s*/).filter(Boolean).join('、')
      : '文字、字母、数字、变量名、花括号、水印、签名、人物肖像、透视畸变';
    L.push(neg + '；画面里不要出现任何文字或编号，文字由游戏实时叠加。');
    L.push('');
    L.push('【输出】');
    L.push('正面平视的正交平面 UI，无透视、无倾斜、无景深、无场景、无设备外框；比例 ' + rt.text + '，长边 1024~1536 像素，边缘清晰。');
    L.push('');
    if (pieces && pieces.length) {
      L.push('【单件贴图】');
      L.push('上传「拆分」目录里的灰模 PNG（一次一张），沿用同一套风格单独绘制贴图：保持轮廓和比例，不写字。');
      L.push('');
    }
    return L.join('\n');
  }

  function c_text(c) {
    if (!c.p) return '';
    if (c.p.text !== undefined && c.p.text !== '') return c.p.text;
    if (Array.isArray(c.p.texts)) return c.p.texts.join('');
    return c.p.texts || '';
  }

  const VAR_LABELS = {
    vault_eco_balance: '金币', playerpoints_points: '点卷', playerpoints: '点卷',
    player_health: '血量', player_max_health: '最大血量', player_food: '饱食度',
    player_name: '玩家名', player_level: '等级', player_exp: '经验', player_armor: '护甲'
  };
  /* 提示词里给按钮/文本一个可读名字：不把 {变量}、方法调用原样塞给 AI */
  function friendlyText(s) {
    let t = stripColor(String(s || ''));
    try { t = R.displayText(t); } catch (e) { /* 预览失败就保留原文 */ }
    t = t.replace(/\{([^}]+)\}/g, (m, n) => VAR_LABELS[n] || '动态文本');
    t = t.replace(/方法\s*\.[\w\u4e00-\u9fa5]+(\([^)]*\))?/g, '动态文本');
    return t.replace(/[{}]/g, '').trim();
  }

  function posDesc(p, b) {
    const pb = boxOf(p.g);
    const cx = pb.x + pb.w / 2 - b.x, cy = pb.y + pb.h / 2 - b.y;
    const h = Math.abs(cx - b.w / 2) < b.w * 0.06 ? '水平居中' : (cx < b.w / 2 ? '偏左' : '偏右');
    const v = Math.abs(cy - b.h / 2) < b.h * 0.06 ? '垂直居中' : (cy < b.h / 2 ? '偏上' : '偏下');
    return (h === '水平居中' && v === '垂直居中') ? '位于正中' : (h + '、' + v);
  }

  /* ---------- 布局说明 ---------- */
  function buildSpec(d) {
    const L = [];
    L.push('界面：' + (d.name || '未命名') + '　match: ' + (d.match === 'custom' ? (d.matchCustom || d.name) : d.match));
    L.push('设计分辨率：' + d.canvas.w + '×' + d.canvas.h + '（GUI 缩放后的逻辑坐标）');
    L.push('导出时间：' + new Date().toLocaleString());
    L.push('');
    L.push('坐标说明：X/Y 为组件原始坐标，渲染X/Y/宽/高为缩放后的真实外接框。写成「方法.取屏幕宽度/2-…」的表达式会在游戏里按真实屏幕居中。');
    L.push('层级：数字大的叠在上面（画布列表顺序）。');
    L.push('');
    L.push('名称 | 类型 | X | Y | 宽 | 高 | 渲染X | 渲染Y | 渲染宽 | 渲染高 | 层级 | 备注');
    collect(d).forEach(({ c, g }, i) => {
      const note = [];
      const bb = boxOf(g);
      if (c.type === 'slot') note.push('槽位 ' + (c.p.identifier || ''));
      if (isButton(c)) note.push('按钮:' + String(c.actions.click || c.actions.click_left || c.actions.click_right || '').replace(/\s+/g, ' ').slice(0, 30));
      if (c.type === 'label') note.push('文本:' + friendlyText(Array.isArray(c.p.texts) ? c.p.texts.join('/') : c.p.texts).slice(0, 24));
      if (c.type === 'embed' || c.type === 'import') note.push((c.type === 'embed' ? '嵌入:' : '导入:') + (c.p.src || '内嵌子组件'));
      if (R.evalNum(c.p.limitWidth, 0, 0) > 0 && R.evalNum(c.p.limitHeight, 0, 0) > 0) note.push('裁剪视口');
      if (c.p.scale && +c.p.scale !== 1) note.push('缩放 ' + c.p.scale);
      L.push([c.name, c.type, c.p.x, c.p.y, c.p.width, c.p.height,
        Math.round(bb.x * 100) / 100, Math.round(bb.y * 100) / 100,
        Math.round(bb.w * 100) / 100, Math.round(bb.h * 100) / 100,
        i + 1, note.join(' ')].join(' | '));
      // foreach 内部组件也列出，方便核对重复体
      if (c.type === 'foreach') {
        d.comps.filter((x) => x.parent === c.id && isVisible(x)).forEach((ch) => {
          const cb = boxOf(R.geomOf(ch));
          L.push(['  ↳ ' + ch.name, ch.type, ch.p.x, ch.p.y, ch.p.width, ch.p.height,
            Math.round(cb.x * 100) / 100, Math.round(cb.y * 100) / 100,
            Math.round(cb.w * 100) / 100, Math.round(cb.h * 100) / 100,
            '', '循环体'].join(' | '));
        });
      }
    });
    return L.join('\n');
  }

  /* ---------- 风格预设 / 负面提示词 ---------- */
  const STYLE_PRESETS = [
    { v: '', n: '自定义' },
    { v: '像素风，木质纹理，棕色暖色系，与 Minecraft 原版 UI 协调', n: '像素木质' },
    { v: '深色魔法风，暗紫/深蓝配色，符文与微光装饰', n: '深色魔法' },
    { v: '科技感，深灰金属底色，蓝色发光描边，简洁硬朗', n: '科技蓝光' },
    { v: '极简扁平，低饱和配色，细描边，留白干净', n: '极简' }
  ];
  const NEG_DEFAULT = '文字, 汉字, 字母, 数字, 变量占位符, 花括号, 坐标, 编号, 水印, 签名, logo, 写实照片, 3D 渲染, 人物肖像, 透视畸变, 布局改变, 多余元素, 模糊, 噪点, 锯齿, 手绘标注';

  const uniqueName = (base, used) => {
    let n = base, i = 2;
    while (used[n]) n = base + '_' + (i++);
    used[n] = 1;
    return n;
  };

  /* 临时把待导出文档设为活动文档，保证表达式里的组件引用能正确解析 */
  function withActiveDoc(d, fn) {
    const S = store.S;
    const prev = S.active;
    const prevExporting = S.exporting;
    const added = !S.docs[d.id];
    if (added) S.docs[d.id] = d;
    S.active = d.id;
    S.exporting = true;
    try {
      R.invalidateValCache();
      return fn();
    } finally {
      S.active = prev;
      S.exporting = prevExporting;
      R.invalidateValCache();
      if (added) delete S.docs[d.id];
    }
  }

  function buildDocFiles(d, opt, style, negative, prefix, target) {
    return withActiveDoc(d, () => {
      const files = [];
      const pieces = [];
      const used = {};
      const pfx = prefix || '';
      const add = (name, cv) => files.push({ name: pfx + name, data: dataUrlToBytes(cv) });
      if (opt.annotated) add('完整布局-标注版.png', drawFull(d, { k: opt.k, annotate: true, grid: true }));
      if (opt.clean) add('完整布局-干净版.png', drawFull(d, { k: opt.k, annotate: false, grid: false }));
      if (opt.split) {
        const texs = collect(d).filter((x) => x.c.type === 'texture');
        texs.forEach(({ c, g }) => {
          const base = safeName(c.name);
          const file = uniqueName(base, used) + '.png';
          const bb = boxOf(g);
          add('拆分/' + file, drawPiece(c, g, opt.k));
          pieces.push({ name: c.name, file, w: Math.round(bb.w), h: Math.round(bb.h), isBtn: isButton(c) });
        });
        const sv = drawSlots(d, opt.k);
        if (sv) add('槽位分布.png', sv);
      }
      const enc = new TextEncoder();
      files.push({ name: pfx + 'AI提示词.txt', data: enc.encode(buildPrompts(d, style, pieces, negative, target)) });
      files.push({ name: pfx + '布局说明.txt', data: enc.encode(buildSpec(d)) });
      return { files, pieces };
    });
  }

  function projectPrompt(p, docs, style, negative, folders, target) {
    const L = [];
    const t = ['qwen', 'chatgpt', 'gpt'].indexOf(target) >= 0 ? target : 'all';
    L.push('========================================');
    L.push('【项目总提示词】' + p.name);
    L.push('========================================');
    L.push('');
    L.push('这个项目包含 ' + docs.length + ' 个配置文件，每个子目录里是对应界面的白模、拆分件和提示词。');
    docs.forEach((d) => {
      const folder = (folders && folders[d.id]) || safeName(d.name);
      L.push('- 白模/' + folder + '/　界面「' + d.name + '」　match: ' + (d.match === 'custom' ? (d.matchCustom || d.name) : d.match));
    });
    L.push('');
    L.push('统一风格：' + (style || '像素风，与 Minecraft 原版 UI 协调'));
    L.push('请让所有界面保持同一套配色、边框、材质和视觉语言；先分别按各子目录的白模生成单界面，再统一检查风格一致性。');
    L.push('白模里的浅灰文本占位框/横条只代表游戏内文字的位置，不要照抄占位图形，也不要在画面里写变量名或花括号。');
    if (t === 'qwen' || t === 'all') L.push('【Qwen Image 2.1】每个子目录先上传「完整布局-干净版.png」作为参考图，再粘贴该目录 AI提示词.txt 里的 Qwen 整图提示词；所有界面保持同一套风格，画面里不要写字。');
    if (t === 'chatgpt' || t === 'all') L.push('【ChatGPT 手机版】每个子目录先上传该界面的「完整布局-干净版.png」，再粘贴 AI提示词.txt 里【ChatGPT 手机版】那一段；一条消息只处理一个界面，布局漂移就回复“严格保持原图位置比例，只改画风”。');
    if (t === 'gpt' || t === 'all') L.push('【GPT 图像通用】GPT-4o / GPT Image 支持参考图，用法同上；DALL·E 3 不支持参考图，改用提示词里的【布局摘要】+【精简描述】，并接受一定程度的布局偏差。');
    if (negative) L.push('负面提示词：' + negative);
    L.push('');
    return L.join('\n');
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
      fr.onerror = reject;
      fr.readAsDataURL(blob);
    });
  }

  /* ---------- 导出弹窗 ---------- */
  function exportDialog() {
    const d = store.doc();
    if (!d) return;
    if (!d.comps.length) { DC.toast('画布是空的，先摆点组件', 'err'); return; }

    const proj = DC.projects && DC.projects.active();
    const docs = proj ? DC.projects.configList() : [d];
    const selected = new Set([d.id]);
    let k = 3;
    let optAnnotated = true, optClean = true, optSplit = true;
    let target = 'all';

    const selectedDocs = () => docs.filter((x) => selected.has(x.id));
    const currentDoc = () => selectedDocs()[0] || d;
    const isMulti = () => selectedDocs().length > 1;
    let cancelled = false;

    DC.modal.open({
      title: '导出白模 · ' + (proj ? proj.name : (d.name || '界面')),
      wide: true,
      onClose: () => { cancelled = true; },
      body: (body) => {
        body.appendChild(DC.modal.hint('灰白占位图 = 布局结构，自动裁掉没有组件的空白边缘；动态文字白模里用浅灰文本框/横条占位。提示词同时适配 Qwen Image 2.1、ChatGPT 手机版（GPT-4o / GPT Image）和 GPT 图像通用，可切换适配目标。'));

        // 项目内配置文件勾选
        if (docs.length > 1) {
          const selBox = document.createElement('div');
          selBox.className = 'mock-cfg';
          const lab = document.createElement('div');
          lab.className = 'mock-cfg-lab';
          lab.textContent = '导出配置文件（可多选）';
          selBox.appendChild(lab);
          docs.forEach((doc) => {
            const lb = document.createElement('label');
            lb.className = 'chk mock-cfg-item';
            const ck = document.createElement('input');
            ck.type = 'checkbox';
            ck.checked = selected.has(doc.id);
            ck.onchange = () => {
              if (ck.checked) selected.add(doc.id);
              else if (selected.size > 1) selected.delete(doc.id);
              else ck.checked = true;
              update();
            };
            lb.appendChild(ck);
            lb.appendChild(document.createTextNode(' ' + doc.name + '（' + doc.canvas.w + '×' + doc.canvas.h + '）'));
            selBox.appendChild(lb);
          });
          body.appendChild(selBox);
        }

        const opts = document.createElement('div');
        opts.className = 'mock-opts';

        const kg = document.createElement('label');
        kg.innerHTML = '清晰度 ';
        const ksel = document.createElement('select');
        ksel.className = 'select sm';
        [[2, '2×'], [3, '3×'], [4, '4×']].forEach(([v, n]) => {
          const op = document.createElement('option'); op.value = v; op.textContent = n; ksel.appendChild(op);
        });
        ksel.value = '3';
        ksel.onchange = () => { k = +ksel.value; update(); };
        kg.appendChild(ksel);
        opts.appendChild(kg);

        const mkChk = (label, get, set) => {
          const lb = document.createElement('label');
          lb.className = 'chk';
          const ck = document.createElement('input');
          ck.type = 'checkbox'; ck.checked = get();
          ck.onchange = () => { set(ck.checked); update(); };
          lb.appendChild(ck); lb.appendChild(document.createTextNode(' ' + label));
          opts.appendChild(lb);
        };
        mkChk('标注版全图', () => optAnnotated, (v) => { optAnnotated = v; });
        mkChk('干净版全图', () => optClean, (v) => { optClean = v; });
        mkChk('拆分单件 + 槽位分布', () => optSplit, (v) => { optSplit = v; });
        body.appendChild(opts);

        // 提示词适配目标：Qwen / ChatGPT 手机版 / GPT 通用 / 全部
        const rowTg = document.createElement('div');
        rowTg.className = 'mock-style';
        const tgLab = document.createElement('span');
        tgLab.style.cssText = 'font-size:10.5px;color:var(--muted);flex:0 0 auto';
        tgLab.textContent = '提示词适配';
        const tgSel = document.createElement('select');
        tgSel.className = 'select sm';
        [['all', '全部（Qwen + ChatGPT + GPT）'], ['qwen', 'Qwen Image 2.1'], ['chatgpt', 'ChatGPT 手机版 / GPT-4o'], ['gpt', 'GPT 图像通用 / DALL·E 3']]
          .forEach(([v, n]) => { const o = document.createElement('option'); o.value = v; o.textContent = n; tgSel.appendChild(o); });
        tgSel.value = target;
        tgSel.onchange = () => { target = tgSel.value; update(); };
        rowTg.appendChild(tgLab);
        rowTg.appendChild(tgSel);
        body.appendChild(rowTg);

        // 风格预设 + 自定义风格 + 负面词
        const rowSt = document.createElement('div');
        rowSt.className = 'mock-style';
        const presetSel = document.createElement('select');
        presetSel.className = 'select sm';
        STYLE_PRESETS.forEach((p) => { const o = document.createElement('option'); o.value = p.v; o.textContent = p.n; presetSel.appendChild(o); });
        const stInp = document.createElement('input');
        stInp.type = 'text';
        stInp.className = 'mock-inp';
        stInp.placeholder = '风格（写进提示词），如：像素风木质背包 / 深色魔法风 / 科技感蓝光';
        presetSel.onchange = () => { stInp.value = presetSel.value; };
        rowSt.appendChild(presetSel);
        rowSt.appendChild(stInp);
        body.appendChild(rowSt);

        const rowNeg = document.createElement('div');
        rowNeg.className = 'mock-style';
        const negInp = document.createElement('input');
        negInp.type = 'text';
        negInp.className = 'mock-inp';
        negInp.value = NEG_DEFAULT;
        negInp.placeholder = '负面提示词（留空 = 不写）';
        rowNeg.appendChild(negInp);
        body.appendChild(rowNeg);

        // 预览（干净版勾选时预览干净版，避免和导出不一致）
        const pv = document.createElement('div');
        pv.className = 'mock-preview';
        body.appendChild(pv);
        const img = document.createElement('img');
        pv.appendChild(img);

        const info = document.createElement('div');
        info.className = 'code-note';
        info.style.marginTop = '6px';
        body.appendChild(info);

        function previewMode() {
          return { annotate: !!optAnnotated && !optClean, grid: !!optAnnotated && !optClean };
        }

        function update() {
          const doc = currentDoc();
          const pm = previewMode();
          const n = selectedDocs().length;
          withActiveDoc(doc, () => {
            img.src = drawFull(doc, { k, annotate: pm.annotate, grid: pm.grid }).toDataURL('image/png');
            const texs = collect(doc).filter((x) => x.c.type === 'texture');
            const slots = collect(doc).filter((x) => x.c.type === 'slot').length;
            info.textContent = '将导出：' + n + ' 个配置文件 · ' + [
              optAnnotated ? '标注全图' : null,
              optClean ? '干净全图' : null,
              optSplit && texs.length ? texs.length + ' 张拆分件/配置' : null,
              optSplit && slots ? '槽位分布图（' + slots + ' 格）' : null,
              '提示词 + 布局说明'
            ].filter(Boolean).join(' · ');
          });
        }

        function collectFiles() {
          const sel = selectedDocs();
          const style = stInp.value.trim();
          const negative = negInp.value.trim();
          const multi = sel.length > 1;
          const usedFolders = {};
          const folders = {};
          let files = [];
          sel.forEach((doc) => {
            folders[doc.id] = uniqueName(safeName(doc.name), usedFolders);
            const prefix = multi ? '白模/' + folders[doc.id] + '/' : '';
            files = files.concat(buildDocFiles(doc, { k, annotated: optAnnotated, clean: optClean, split: optSplit }, style, negative, prefix, target).files);
          });
          if (multi && proj) {
            files.push({ name: '项目总提示词.txt', data: new TextEncoder().encode(projectPrompt(proj, sel, style, negative, folders, target)) });
          }
          return files;
        }

        /* 异步版本：多配置批量生成时让出主线程，并回报进度 */
        async function collectFilesAsync(onStep, isCancelled, sink) {
          const sel = selectedDocs();
          const style = stInp.value.trim();
          const negative = negInp.value.trim();
          const multi = sel.length > 1;
          const usedFolders = {};
          const folders = {};
          let files = [];
          const emit = async (arr) => {
            if (sink) await sink(arr);
            else files = files.concat(arr);
          };
          for (let i = 0; i < sel.length; i++) {
            if (isCancelled && isCancelled()) throw new Error('已取消');
            const doc = sel[i];
            folders[doc.id] = uniqueName(safeName(doc.name), usedFolders);
            const prefix = multi ? '白模/' + folders[doc.id] + '/' : '';
            await emit(buildDocFiles(doc, { k, annotated: optAnnotated, clean: optClean, split: optSplit }, style, negative, prefix, target).files);
            if (onStep) onStep(i + 1, sel.length);
            await new Promise((r) => setTimeout(r, 0));
          }
          if (multi && proj) {
            await emit([{ name: '项目总提示词.txt', data: new TextEncoder().encode(projectPrompt(proj, sel, style, negative, folders, target)) }]);
          }
          return files;
        }

        update();
        exportDialog.__collect = collectFiles;
        exportDialog.__collectAsync = collectFilesAsync;
        exportDialog.__copyPrompt = () => {
          const doc = currentDoc();
          const used = {};
          const pieces = optSplit
            ? collect(doc).filter((x) => x.c.type === 'texture').map(({ c, g }) => {
              const bb = boxOf(g);
              return { name: c.name, file: uniqueName(safeName(c.name), used) + '.png', w: Math.round(bb.w), h: Math.round(bb.h), isBtn: isButton(c) };
            })
            : [];
          return buildPrompts(doc, stInp.value.trim(), pieces, negInp.value.trim(), target);
        };
      },
      footer: (foot) => {
        const cancel = document.createElement('button');
        cancel.className = 'btn';
        cancel.textContent = '取消';
        cancel.onclick = () => { cancelled = true; DC.modal.close(); };
        const copy = document.createElement('button');
        copy.className = 'btn';
        copy.textContent = '复制提示词';
        copy.onclick = async () => {
          try {
            await navigator.clipboard.writeText(exportDialog.__copyPrompt ? exportDialog.__copyPrompt() : '');
            DC.toast('提示词已复制', 'ok');
          } catch (e) { DC.toast('复制失败', 'err'); }
        };
        const go = document.createElement('button');
        go.className = 'btn primary';
        go.textContent = '打包导出 ZIP';
        go.onclick = async () => {
          try {
            go.disabled = true;
            const sel = selectedDocs();
            const baseName = '白模-' + (sel.length > 1 ? safeName(proj ? proj.name : '项目') : safeName(currentDoc().name)) + '-' + new Date().toISOString().slice(0, 10) + '.zip';
            const step = (i, n) => { go.textContent = '生成中 ' + i + '/' + n; };

            // 桌面版：逐个条目直接写盘，不把整包 ZIP 拼进内存
            if (window.electronAPI && window.electronAPI.zipBegin) {
              const begin = await window.electronAPI.zipBegin({
                title: '导出白模', defaultPath: baseName,
                filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }]
              });
              if (!begin.ok) {
                if (begin.error) DC.toast('导出失败：' + begin.error, 'err');
                return;
              }
              let finished = false;
              try {
                if (!exportDialog.__collectAsync) throw new Error('当前环境不支持流式导出');
                await exportDialog.__collectAsync(step, () => cancelled, async (chunk) => {
                  for (const f of chunk) {
                    const r = await window.electronAPI.zipAdd({ token: begin.token, name: f.name, data: f.data });
                    if (!r || !r.ok) throw new Error((r && r.error) || '写入 ZIP 失败');
                  }
                });
                const end = await window.electronAPI.zipEnd({ token: begin.token });
                if (!end || !end.ok) throw new Error((end && end.error) || 'ZIP 收尾失败');
                finished = true;
                DC.toast('白模已导出：' + end.path, 'ok');
                DC.modal.close();
              } catch (e) {
                if (!finished) {
                  try { await window.electronAPI.zipAbort({ token: begin.token }); } catch (err) { /* ignore */ }
                }
                throw e;
              }
              return;
            }

            // 浏览器环境：内存打包后下载
            let files = [];
            if (exportDialog.__collectAsync) {
              files = await exportDialog.__collectAsync(step, () => cancelled);
            } else {
              files = exportDialog.__collect ? exportDialog.__collect() : [];
            }
            const blob = DC.io.makeZip(files);
            if (window.electronAPI && window.electronAPI.saveFile) {
              const b64 = await blobToBase64(blob);
              const r = await window.electronAPI.saveFile({
                title: '导出白模', defaultPath: baseName, base64: b64,
                filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }]
              });
              if (r.ok) DC.toast('白模已导出：' + r.path, 'ok');
              else if (r.error) DC.toast('导出失败：' + r.error, 'err');
            } else {
              const a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = baseName;
              document.body.appendChild(a);
              a.click();
              setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
              DC.toast('白模已导出，共 ' + files.length + ' 个文件', 'ok');
            }
            DC.modal.close();
          } catch (e) {
            if (e.message !== '已取消') DC.toast('导出失败：' + e.message, 'err');
          } finally {
            go.disabled = false;
            go.textContent = '打包导出 ZIP';
          }
        };
        foot.appendChild(cancel);
        foot.appendChild(copy);
        foot.appendChild(go);
      }
    });
  }

  DC.mockup = {
    exportDialog, drawFull, drawPiece, drawSlots, buildPrompts, buildSpec, buildDocFiles, collect, isButton,
    boxOf, isVisible, isSolid, STYLE_PRESETS, NEG_DEFAULT
  };
})();
