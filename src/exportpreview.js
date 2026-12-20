/* ===========================================================
   exportpreview.js — v1.0.0 只读设计稿 HTML 导出
   把当前项目全部界面导出为单文件 HTML（内联素材 dataURL、纯离线），
   供队友 / 服主在浏览器里评审静态排版；不含编辑器脚本。
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});

  const esc = (s) => String(s === undefined || s === null ? '' : s)
    .replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  function plainText(s) {
    let t = String(s === undefined || s === null ? '' : s);
    try { if (DC.colorCodes && DC.colorCodes.strip) t = DC.colorCodes.strip(t); } catch (e) { /* ignore */ }
    return t.replace(/§./g, '').replace(/&[0-9a-fk-or]/gi, '');
  }

  function rgbaOf(v) {
    const m = String(v || '').trim().match(/^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(\d{1,3}))?$/);
    if (!m) return '';
    const a = m[4] === undefined ? 1 : Math.max(0, Math.min(1, parseInt(m[4], 10) / 255));
    return 'rgba(' + m[1] + ',' + m[2] + ',' + m[3] + ',' + a + ')';
  }

  function compHtml(c, assetMap, forcedG) {
    const R = DC.render;
    const g = forcedG !== undefined ? forcedG : (R && R.visualBox ? R.visualBox(c) : null);
    if (!g || g.w <= 0 || g.h <= 0) return '';
    const base = 'left:' + Math.round(g.x) + 'px;top:' + Math.round(g.y) + 'px;width:' + Math.round(g.w) + 'px;height:' + Math.round(g.h) + 'px;';
    const p = c.p || {};
    if (c.type === 'texture') {
      const tex = String(p.texture || '').trim();
      const col = rgbaOf(tex);
      if (col) return '<div class="pe-c pe-tex" style="' + base + 'background:' + col + '"></div>';
      const data = assetMap.get(tex);
      if (!data) return '<div class="pe-c pe-miss" style="' + base + '"></div>';
      return '<div class="pe-c pe-tex" style="' + base + 'background-image:url(' + JSON.stringify(data) + ');background-size:100% 100%;background-repeat:no-repeat"></div>';
    }
    if (c.type === 'label' || c.type === 'textbox') {
      let lines = [];
      if (Array.isArray(p.texts)) lines = p.texts.map(plainText);
      else if (typeof p.text === 'string') lines = p.text.split('\n').map(plainText);
      else if (typeof p.texts === 'string') lines = [plainText(p.texts)];
      if (!lines.length) return '';
      const color = rgbaOf(p.color) || 'rgba(255,255,255,1)';
      const size = Math.max(6, Math.round(Math.min(g.h, g.h / Math.max(1, lines.length)) * 0.82 * 10) / 10);
      const weight = p.shadow ? ';text-shadow:1px 1px 0 rgba(0,0,0,.6)' : '';
      const align = p.center === true || p.center === 'true' ? 'center' : 'left';
      const anchor = Math.abs((g.x + g.w / 2) - (c.p.x || 0)) < 1 && p.center ? ' transform:translateX(-50%);' : '';
      return '<div class="pe-c pe-text" style="' + base + 'color:' + color + ';font-size:' + size + 'px;text-align:' + align + weight + anchor + '">'
        + lines.map((l) => '<div>' + (esc(l) || '&nbsp;') + '</div>').join('') + '</div>';
    }
    if (c.type === 'slot') {
      const id = p.identifier || c.name || '';
      const bg = rgbaOf(p.color) || 'rgba(20,22,28,.55)';
      return '<div class="pe-c pe-slot" style="' + base + 'background:' + bg + '"><span>' + esc(id) + '</span></div>';
    }
    if (c.type === 'entity') {
      return '<div class="pe-c pe-entity" style="' + base + '"><span>' + esc(c.name || '实体') + '</span></div>';
    }
    return '';
  }

  function buildHtml(project) {
    const p = project || (DC.projects && DC.projects.active && DC.projects.active());
    if (!p) return '';
    const docs = (p.order || []).map((id) => p.docs && p.docs[id]).filter(Boolean);
    const assetMap = new Map();
    try {
      (DC.assets && DC.assets.list ? DC.assets.list() : []).forEach((a) => { if (a && a.path && a.dataUrl) assetMap.set(a.path, a.dataUrl); });
    } catch (e) { /* ignore */ }
    const tabs = docs.map((d, i) => '<button class="pe-tab' + (i === 0 ? ' on' : '') + '" data-i="' + i + '">' + esc(d.name) + '</button>').join('');
    const sections = docs.map((d, i) => {
      const w = (d.canvas && d.canvas.w) || 480, h = (d.canvas && d.canvas.h) || 270;
      const bg = d.bgAsset && assetMap.get(d.bgAsset) ? 'background-image:url(' + JSON.stringify(assetMap.get(d.bgAsset)) + ');background-size:100% 100%' : '';
      const comps = (d.comps || []).filter((c) => c && !c.parent).map((c) => compHtml(c, assetMap)).join('');
      return '<section class="pe-doc' + (i === 0 ? ' on' : '') + '" data-i="' + i + '" style="aspect-ratio:' + w + '/' + h + '">'
        + '<div class="pe-stage" style="' + bg + '">' + comps + '</div></section>';
    }).join('');
    const css = [
      '*{box-sizing:border-box;margin:0;padding:0}',
      'body{background:#0b0d11;color:#e5eaf3;font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;padding:24px}',
      'header{max-width:1180px;margin:0 auto 14px;display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}',
      'header h1{font-size:18px}header span{color:#8b95a6;font-size:12px}',
      '.pe-tabs{max-width:1180px;margin:0 auto 12px;display:flex;gap:6px;flex-wrap:wrap}',
      '.pe-tab{border:1px solid #2a313d;background:#171b22;color:#a4aec0;padding:5px 12px;border-radius:999px;font-size:12px;cursor:pointer}',
      '.pe-tab.on{border-color:#ff7a45;color:#fff;background:rgba(255,122,69,.16)}',
      '.pe-doc{display:none;max-width:1180px;margin:0 auto;position:relative;border:1px solid #2a3240;border-radius:10px;overflow:hidden;background:#151a20}',
      '.pe-doc.on{display:block}.pe-stage{position:absolute;inset:0;overflow:hidden}',
      '.pe-c{position:absolute;overflow:hidden}.pe-tex{background-repeat:no-repeat}',
      '.pe-text{display:flex;flex-direction:column;justify-content:center;line-height:1.25;white-space:pre-wrap;word-break:break-word}',
      '.pe-slot{border:1px solid rgba(255,255,255,.18);display:grid;place-items:center}',
      '.pe-slot span{font-size:9px;color:rgba(255,255,255,.55);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.pe-miss{border:1px dashed rgba(255,122,69,.6);background:rgba(255,122,69,.08)}',
      '.pe-entity{border:1px dashed rgba(120,170,255,.5);background:rgba(120,170,255,.1);display:grid;place-items:center;font-size:10px;color:#9cc0ff}',
      'footer{max-width:1180px;margin:14px auto 0;color:#6b7587;font-size:11px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}'
    ].join('\n');
    const js = 'document.querySelectorAll(\'.pe-tab\').forEach(function(b){b.onclick=function(){document.querySelectorAll(\'.pe-tab\').forEach(function(x){x.classList.toggle(\'on\',x===b)});document.querySelectorAll(\'.pe-doc\').forEach(function(s){s.classList.toggle(\'on\',s.getAttribute(\'data-i\')===b.getAttribute(\'data-i\'))});};});';
    return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
      + '<title>' + esc(p.name || '设计稿') + ' · 只读设计稿</title><style>' + css + '</style></head><body>'
      + '<header><h1>' + esc(p.name || '未命名项目') + ' · 只读设计稿</h1><span>' + docs.length + ' 个界面 · 静态排版评审用（不含动画与交互）</span></header>'
      + '<div class="pe-tabs">' + tabs + '</div>' + (sections || '<p style="max-width:1180px;margin:0 auto;color:#8b95a6">项目里还没有界面。</p>')
      + '<footer><span>DragonCore UI Studio v' + esc(DC.VERSION || '') + ' · 龙核UI编辑器</span><span>导出时间 ' + new Date().toLocaleString() + '</span></footer>'
      + '<script>' + js + '<\/script></body></html>';
  }

  async function exportDialog() {
    const p = DC.projects && DC.projects.active ? DC.projects.active() : null;
    if (!p) { DC.toast('先创建或打开一个项目', 'err'); return; }
    const html = buildHtml(p);
    if (!html) { DC.toast('生成设计稿失败：项目为空', 'err'); return; }
    const name = String(p.name || '设计稿').replace(/[\\/:*?"<>|]/g, '_') + '-只读设计稿.html';
    const size = new Blob([html]).size;
    if (size > 40 * 1024 * 1024) {
      const yes = await DC.confirm('设计稿约 ' + (size / 1048576).toFixed(1) + ' MB（素材以 dataURL 内联），继续导出？', { okText: '继续导出' });
      if (!yes) return;
    }
    if (window.electronAPI && window.electronAPI.saveFile) {
      const r = await window.electronAPI.saveFile({
        title: '导出只读设计稿 HTML', defaultPath: name, content: html,
        filters: [{ name: 'HTML 页面', extensions: ['html'] }]
      });
      if (r && r.ok) DC.toast('只读设计稿已导出：' + r.path, 'ok');
      else if (r && r.error) DC.toast('导出失败：' + r.error, 'err');
      return;
    }
    DC.io.download(name, new Blob([html], { type: 'text/html;charset=utf-8' }));
    DC.toast('已下载只读设计稿：' + name, 'ok');
  }

  /* v1.0.0 F-01 多分辨率并排预览：对每个逻辑分辨率（屏幕 ÷ GUI Scale）重算屏幕表达式位置 */
  const RES_PRESETS = [
    { label: '480 × 270 · 基础', w: 480, h: 270 },
    { label: '1280 × 720 ÷ GUI 2 = 640 × 360', w: 640, h: 360 },
    { label: '1920 × 1080 ÷ GUI 3 = 640 × 360', w: 640, h: 360 },
    { label: '1920 × 1080 ÷ GUI 2 = 960 × 540', w: 960, h: 540 }
  ];
  function buildResHtml(doc, presets) {
    const R = DC.render;
    if (!doc || !R) return '';
    const list = (presets && presets.length ? presets : RES_PRESETS).slice(0, 4);
    const assetMap = new Map();
    try {
      (DC.assets && DC.assets.list ? DC.assets.list() : []).forEach((a) => { if (a && a.path && a.dataUrl) assetMap.set(a.path, a.dataUrl); });
    } catch (e) { /* ignore */ }
    const oldRes = DC.S ? DC.S.previewRes : null;
    const boxes = list.map((t) => {
      if (DC.S) DC.S.previewRes = { w: t.w, h: t.h };
      try { if (R.invalidateValCache) R.invalidateValCache(); } catch (e) { /* ignore */ }
      const comps = (doc.comps || []).filter((c) => c && !c.parent).map((c) => {
        let g = null;
        try { g = R.visualBox(c); } catch (e) { g = null; }
        return compHtml(c, assetMap, g);
      }).join('');
      return { t, comps };
    });
    if (DC.S) DC.S.previewRes = oldRes;
    try { if (R.invalidateValCache) R.invalidateValCache(); } catch (e) { /* ignore */ }
    const css = '*{box-sizing:border-box;margin:0;padding:0}html,body{height:100%;background:#0f1216;color:#e5eaf3;font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif}'
      + '.mr{height:100%;display:flex;flex-direction:column}.mr-h{padding:7px 10px;font-size:11px;color:#9aa6b8;border-bottom:1px solid #2a313d;display:flex;justify-content:space-between;gap:8px}'
      + '.mr-h b{color:#e5eaf3;font-weight:600}.mr-stage{flex:1;position:relative;overflow:hidden;background:#151a20;margin:6px;border:1px solid #2a3240;border-radius:7px}'
      + '.pe-c{position:absolute;overflow:hidden}.pe-text{display:flex;flex-direction:column;justify-content:center;line-height:1.25;white-space:pre-wrap;word-break:break-word}'
      + '.pe-slot{border:1px solid rgba(255,255,255,.18);display:grid;place-items:center}.pe-slot span{font-size:9px;color:rgba(255,255,255,.55);max-width:100%;overflow:hidden;white-space:nowrap}'
      + '.pe-miss{border:1px dashed rgba(255,122,69,.6);background:rgba(255,122,69,.08)}.pe-entity{border:1px dashed rgba(120,170,255,.5);background:rgba(120,170,255,.1);display:grid;place-items:center;font-size:10px;color:#9cc0ff}';
    return list.map((t, i) => {
      // 用 flex 布局 + 百分比定位：按逻辑分辨率缩放显示（transform 缩放画布）
      const scale = Math.min(1, 600 / t.w, 420 / t.h);
      const inner = boxes[i].comps;
      return '<section class="mr"><div class="mr-h"><b>' + esc(t.label) + '</b><span>' + t.w + '×' + t.h + ' 逻辑画布</span></div>'
        + '<div class="mr-stage" data-index="' + i + '"><div style="position:absolute;left:0;top:0;width:' + t.w + 'px;height:' + t.h + 'px;transform:scale(' + scale + ');transform-origin:0 0">'
        + inner + '</div></div></section>';
    }).join('');
  }
  function buildResDocument(doc, presets) {
    const sections = buildResHtml(doc, presets);
    return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><style>html,body{height:100%;margin:0;background:#0f1216}'
      + '*{box-sizing:border-box}body{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:8px;padding:8px}'
      + 'section{display:flex;flex-direction:column;min-height:0;border:1px solid #2a313d;border-radius:9px;overflow:hidden}'
      + '.mr-h{display:flex;justify-content:space-between;gap:6px;padding:6px 9px;font-size:11px;color:#9aa6b8;background:#141821}'
      + '.mr-h b{color:#e5eaf3}.mr-stage{position:relative;overflow:hidden;background:#151a20;flex:1;min-height:190px}'
      + '.pe-c{position:absolute;overflow:hidden}.pe-text{display:flex;flex-direction:column;justify-content:center;line-height:1.25;white-space:pre-wrap}'
      + '.pe-slot{border:1px solid rgba(255,255,255,.18);display:grid;place-items:center}.pe-slot span{font-size:9px;color:rgba(255,255,255,.55);overflow:hidden;white-space:nowrap}'
      + '.pe-miss{border:1px dashed rgba(255,122,69,.6);background:rgba(255,122,69,.08)}'
      + '</style></head><body>' + sections + '</body></html>';
  }
  function multiResDialog(doc) {
    const d = doc || (DC.store && DC.store.doc ? DC.store.doc() : null);
    if (!d) { DC.toast('先打开一个界面', 'err'); return; }
    DC.modal.open({
      title: '多分辨率并排预览 · ' + d.name,
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('同一界面按不同屏幕 ÷ GUI Scale 的逻辑画布重算「方法.取屏幕宽度/高度」表达式，检查居中与贴边是否在各种分辨率下都正确。表达式之外的静态坐标不随分辨率移动。'));
        const grid = document.createElement('div');
        grid.className = 'mr-grid';
        RES_PRESETS.forEach((t) => {
          const card = document.createElement('div');
          card.className = 'mr-card';
          const hd = document.createElement('div');
          hd.className = 'mr-card-head';
          const b = document.createElement('b');
          b.textContent = t.label;
          const sp = document.createElement('span');
          sp.textContent = t.w + ' × ' + t.h;
          hd.appendChild(b); hd.appendChild(sp);
          const f = document.createElement('iframe');
          f.className = 'mr-frame';
          f.setAttribute('title', '分辨率预览 ' + t.label);
          f.srcdoc = buildResDocument(d, [t]);
          card.appendChild(hd); card.appendChild(f);
          grid.appendChild(card);
        });
        body.appendChild(grid);
      }
    });
  }

  DC.exportPreview = { buildHtml, exportDialog, buildResHtml, buildResDocument, multiResDialog, RES_PRESETS };
})();
