/* ===========================================================
   templates.js — 新建向导模板 / 槽位网格生成器
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S, store = DC.store, R = DC.render;
  const safeEl = (tag, cls, text) => {
    if (DC.domSafe && DC.domSafe.el) return DC.domSafe.el(tag, cls, text);
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  };

  let seq = 0;
  const nid = () => 'c' + Date.now().toString(36).slice(-3) + (seq++).toString(36) + Math.random().toString(36).slice(2, 5);

  function mk(name, type, p, actions, parent) {
    return { id: nid(), name, type, p: p || {}, actions: actions || {}, parent: parent || null, locked: false, frozen: false, off: false };
  }

  const COLOR = {
    panel: '38,42,50,255',
    panelLight: '48,53,63,255',
    bar: '24,27,33,255',
    mcPanel: '198,198,198,255',
    mcBorder: '55,45,38,255',
    mcBtn: '142,142,142,255',
    mcBtnHover: '170,170,170,255',
    accent: '255,122,69,255',
    white: '255,255,255,255'
  };

  /* ---------------- 背包模板（对齐原版 GuiInventory 布局） ---------------- */
  function backpack() {
    const d = store.newDoc('背包', 'GuiInventory');
    d.canvas = { w: 480, h: 270 };
    d.props = { allowEscClose: 'false' };
    d.funcs = {
      keyPress: "(方法.取当前按下键=='E' || 方法.取当前按下键=='ESCAPE')?{方法.关闭界面}:0"
    };
    const comps = [];
    const BW = 176, BH = 166;
    // 锚点用屏幕居中表达式：任何分辨率 / GUI 缩放下都在正中间
    const X = (n) => `背包背景.x+${n}`;
    const Y = (n) => `背包背景.y+${n}`;

    // 两层底图：外框 + 内板，不遮挡任何内容
    comps.push(mk('背包外框', 'texture', {
      x: '背包背景.x-1', y: '背包背景.y-1', width: BW + 2, height: BH + 2, texture: COLOR.mcBorder
    }));
    comps.push(mk('背包背景', 'texture', {
      x: `方法.取屏幕宽度/2-${BW / 2}`, y: `方法.取屏幕高度/2-${BH / 2}`, width: BW, height: BH, texture: COLOR.mcPanel
    }));

    // 合成输出
    comps.push(mk('合成输出_slot', 'slot', {
      x: X(154), y: Y(28), width: 16, height: 16, identifier: 'container_0', tip: ['§7合成输出']
    }));
    // 合成 2x2
    [[98, 18, 1], [116, 18, 2], [98, 36, 3], [116, 36, 4]].forEach(([sx, sy, id]) => {
      comps.push(mk(`合成_${id}_slot`, 'slot', {
        x: X(sx), y: Y(sy), width: 16, height: 16, identifier: 'container_' + id,
        tip: ['§7合成格']
      }));
    });
    // 盔甲
    [['头盔', 8, 8, 5], ['胸甲', 8, 26, 6], ['护腿', 8, 44, 7], ['靴子', 8, 62, 8]].forEach(([n, sx, sy, id]) => {
      comps.push(mk(`${n}_slot`, 'slot', {
        x: X(sx), y: Y(sy), width: 16, height: 16,
        identifier: 'container_' + id, tip: [`§c§l${n}`]
      }));
    });
    // 副手
    comps.push(mk('副手_slot', 'slot', {
      x: X(77), y: Y(62), width: 16, height: 16, identifier: 'container_45', tip: ['§c§l副手']
    }));
    // 主背包 9x3
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 9; c++) {
        const i = r * 9 + c;
        comps.push(mk(`背包_${r + 1}_${c + 1}`, 'slot', {
          x: X(8 + c * 18), y: Y(84 + r * 18), width: 16, height: 16,
          identifier: 'container_' + (9 + i)
        }));
      }
    }
    // 快捷栏 9x1
    for (let c = 0; c < 9; c++) {
      comps.push(mk(`快捷栏_${c + 1}`, 'slot', {
        x: X(8 + c * 18), y: Y(142), width: 16, height: 16,
        identifier: 'container_' + (36 + c)
      }));
    }
    // 玩家模型
    comps.push(mk('玩家模型', 'entity', {
      x: X(26), y: Y(8), width: 48, height: 72, entity: 'owner', scale: 1, head: 'true'
    }));
    d.comps = comps;
    return d;
  }

  /* ---------------- ESC 菜单模板 ---------------- */
  function esc() {
    const d = store.newDoc('ESC菜单', 'GuiIngameMenu');
    d.canvas = { w: 480, h: 270 };
    d.props = { allowEscClose: 'true' };
    const comps = [];
    const W = 202, H = 126;
    const X = (n) => `面板背景.x+${n}`;
    const Y = (n) => `面板背景.y+${n}`;

    comps.push(mk('面板外框', 'texture', { x: '面板背景.x-1', y: '面板背景.y-1', width: W + 2, height: H + 2, texture: '20,20,24,235' }));
    comps.push(mk('面板背景', 'texture', {
      x: `方法.取屏幕宽度/2-${W / 2}`, y: `方法.取屏幕高度/2-${H / 2}`, width: W, height: H, texture: '34,36,42,235'
    }));
    comps.push(mk('标题', 'label', {
      x: X(8), y: Y(8), width: 120, height: 10,
      texts: ['§f游戏菜单'], color: '255,255,255,255', shadow: 'true', scale: 1.2
    }));

    const btns = [
      ['返回游戏', '方法.关闭界面;'],
      ['成就', "方法.消息('未开放');"],
      ['统计', "方法.消息('未开放');"],
      ['选项…', "方法.消息('未开放');"],
      ['局域网', "方法.消息('未开放');"],
      ['退出游戏', "方法.消息('未开放');"]
    ];
    btns.forEach(([label, code, enabled], i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      comps.push(mk('按钮_' + label, 'texture', {
        x: X(6 + col * 96), y: Y(26 + row * 26), width: 92, height: 22,
        texture: COLOR.panelLight,
        textureHovered: '66,72,84,255',
        text: '§f' + label,
        color: '255,255,255,255'
      }, { click: code }));
    });

    comps.push(mk('提示', 'label', {
      x: X(6), y: Y(H - 16), width: 190, height: 10,
      texts: ['§8ESC 关闭 · 按钮动作在「属性 → 动作」里改'],
      color: '120,126,138,255', shadow: 'false', scale: 0.85
    }));

    d.comps = comps;
    return d;
  }

  /* ---------------- 菜单模板 ---------------- */
  function menu(name) {
    const d = store.newDoc(name || '菜单', 'custom');
    d.matchCustom = name || 'MyMenu';
    d.canvas = { w: 400, h: 300 };
    d.props = { allowEscClose: 'true' };
    const W = 400, H = 300;
    const comps = [];

    comps.push(mk('面板背景', 'texture', {
      x: `方法.取屏幕宽度/2-${W / 2}`, y: `方法.取屏幕高度/2-${H / 2}`, width: W, height: H, texture: COLOR.panel
    }));
    comps.push(mk('标题栏', 'texture', { x: '面板背景.x', y: '面板背景.y', width: W, height: 30, texture: COLOR.bar }));
    comps.push(mk('内容区', 'texture', {
      x: '面板背景.x+10', y: '面板背景.y+40', width: W - 20, height: H - 50, texture: COLOR.panelLight, alpha: 0.5
    }));
    comps.push(mk('标题', 'label', {
      x: '面板背景.x+14', y: '面板背景.y+10', width: 200, height: 12,
      texts: ['§6§l菜单标题'], color: '255,255,255,255', shadow: 'true'
    }));
    comps.push(mk('关闭按钮', 'texture', {
      x: `面板背景.x+${W - 28}`, y: '面板背景.y+7', width: 18, height: 16, texture: '150,60,60,255',
      textureHovered: '200,80,80,255', text: '§f✕', color: '255,255,255,255',
      tip: ['§c关闭界面']
    }, { click: "方法.关闭界面;" }));
    comps.push(mk('提示文本', 'label', {
      x: '面板背景.x+20', y: '面板背景.y+60', width: 300, height: 12,
      texts: ['§7从左侧拖组件到这里，双击右侧图层改名'],
      color: '180,180,180,255', shadow: 'false'
    }));
    d.comps = comps;
    return d;
  }

  /* ---------------- HUD 模板 ---------------- */
  function hud() {
    const d = store.newDoc('HUD', 'hud');
    d.canvas = { w: 480, h: 270 };
    d.props = { priority: '3' };
    // 取变量前必须先更新（老 wiki「变量」页），打开界面时刷一次
    d.funcs = { open: "方法.更新变量值('vault_eco_balance');" };
    const comps = [];
    comps.push(mk('血条底', 'texture', { x: 20, y: 20, width: 120, height: 8, texture: '20,20,24,255', alpha: 0.85 }));
    comps.push(mk('血条', 'texture', {
      x: '血条底.x+1', y: '血条底.y+1', height: 6,
      width: '(血条底.width-2)*方法.玩家血量/方法.玩家最大血量', texture: '200,50,60,255'
    }));
    comps.push(mk('血量文本', 'label', {
      x: 80, y: 20, width: 120, height: 8,
      texts: ["方法.合并文本(方法.到整数(方法.玩家血量),' / ',方法.到整数(方法.玩家最大血量))"],
      color: '255,255,255,255', center: 'true', shadow: 'false', scale: 0.9
    }));
    comps.push(mk('金币', 'label', {
      x: 20, y: 34, width: 120, height: 9,
      texts: ["方法.合并文本('§6金币: §f',方法.取变量('vault_eco_balance'))"],
      color: '255,220,120,255'
    }));
    d.comps = comps;
    return d;
  }

  /* ---------------- 空白 ---------------- */
  function blank(name) {
    const d = store.newDoc(name || '新界面', 'custom');
    d.matchCustom = name || 'NewGui';
    d.canvas = { w: 400, h: 300 };
    d.props = { allowEscClose: 'true' };
    return d;
  }

  /* ---------------- 槽位网格生成 ---------------- */
  /* 槽位网格参数归一化（预览 / 生成共用）：不合法输入被夹到安全范围；格距至少等于格子尺寸。
     avoidDuplicates=true 时，若起点编号与已有槽位冲突会自动向后找一段空闲编号，避免重复绑定同一个槽位。 */
  function gridPlan(o) {
    const opt = o || {};
    const d = store.doc();
    const canvasW = (d && d.canvas && +d.canvas.w) || 480;
    const canvasH = (d && d.canvas && +d.canvas.h) || 270;
    const clamp = (v, dv, lo, hi) => {
      let n = Math.round(Number(v));
      if (!Number.isFinite(n)) n = dv;
      return Math.max(lo, Math.min(hi, n));
    };
    const cols = clamp(opt.cols, 9, 1, 20);
    const rows = clamp(opt.rows, 3, 1, 20);
    const size = clamp(opt.size, 18, 4, 64);
    let pitch = clamp(opt.gap, Math.min(128, size + 2), 4, 128);
    if (pitch < size) pitch = size;
    let startId = clamp(opt.startId, 0, 0, 99999);
    const prefix = String(opt.prefix === undefined || opt.prefix === null ? 'container_' : opt.prefix).trim() || 'container_';
    const slotCount = cols * rows;
    let shifted = false;
    let originalStart = startId;
    if (opt.avoidDuplicates && d) {
      const used = new Set();
      (d.comps || []).forEach((c) => {
        if (c && c.type === 'slot' && c.p && c.p.identifier !== undefined && c.p.identifier !== null) used.add(String(c.p.identifier));
      });
      const conflict = (s) => {
        for (let i = 0; i < slotCount; i++) if (used.has(prefix + (s + i))) return true;
        return false;
      };
      if (conflict(startId)) {
        let s = startId, guard = 0;
        while (conflict(s) && guard < 100000) { s++; guard++; }
        if (guard < 100000) { startId = s; shifted = s !== originalStart; }
      }
    }
    const gridW = (cols - 1) * pitch + size;
    const gridH = (rows - 1) * pitch + size;
    return {
      cols: cols, rows: rows, size: size, pitch: pitch, gap: pitch - size,
      startId: startId, originalStart: originalStart, shifted: shifted,
      prefix: prefix, slotCount: slotCount, gridW: gridW, gridH: gridH,
      canvasW: canvasW, canvasH: canvasH,
      anchor: opt.anchor || null, bg: !!opt.bg, scale: !!opt.scale
    };
  }

  function genGrid(o) {
    const d = store.doc();
    if (!d) return null;
    const opt = o || {};
    const plan = gridPlan(opt);
    const anchor = plan.anchor;
    const off = (n) => (n >= 0 ? '+' + n : String(n));
    let ox = null, oy = null, baseX = null, baseY = null;
    if (anchor) {
      let bw = 0, bh = 0;
      try {
        const bx = DC.render && DC.render.visualBox ? DC.render.visualBox(anchor) : null;
        if (bx) { bw = Number(bx.w) || 0; bh = Number(bx.h) || 0; }
      } catch (e) { /* ignore */ }
      ox = (opt.ox !== undefined && opt.ox !== null) ? Math.round(Number(opt.ox) || 0) : Math.round((bw - plan.gridW) / 2);
      oy = (opt.oy !== undefined && opt.oy !== null) ? Math.round(Number(opt.oy) || 0) : Math.round((bh - plan.gridH) / 2);
    } else {
      baseX = (opt.x !== undefined && opt.x !== null && opt.x !== '') ? opt.x : Math.round((plan.canvasW - plan.gridW) / 2);
      baseY = (opt.y !== undefined && opt.y !== null && opt.y !== '') ? opt.y : Math.round((plan.canvasH - plan.gridH) / 2);
    }

    /* 组件名必须唯一：重复生成时给已有名字加 _2 / _3，避免同界面重名 */
    const usedNames = new Set((d.comps || []).map((c) => c.name));
    const uniqName = (base) => {
      let nm = base, k = 2;
      while (usedNames.has(nm)) nm = base + '_' + (k++);
      usedNames.add(nm);
      return nm;
    };

    const comps = [];
    if (plan.bg) {
      const pb = { width: plan.gridW, height: plan.gridH, texture: '0,0,0,60' };
      if (anchor) { pb.x = anchor.name + '.x' + off(ox); pb.y = anchor.name + '.y' + off(oy); }
      else { pb.x = baseX; pb.y = baseY; }
      comps.push(mk(uniqName('格子底'), 'texture', pb));
    }
    for (let r = 0; r < plan.rows; r++) {
      for (let c = 0; c < plan.cols; c++) {
        const i = r * plan.cols + c;
        const px = anchor ? anchor.name + '.x' + off(ox + c * plan.pitch) : baseX + c * plan.pitch;
        const py = anchor ? anchor.name + '.y' + off(oy + r * plan.pitch) : baseY + r * plan.pitch;
        const p = { x: px, y: py, width: plan.size, height: plan.size, identifier: plan.prefix + (plan.startId + i) };
        if (plan.scale) p.scale = 1.55;
        comps.push(mk(uniqName('槽位_' + (plan.startId + i)), 'slot', p));
      }
    }
    if (!comps.length) return null;
    store.addComps(comps, '生成槽位网格 ' + plan.cols + '×' + plan.rows);
    const outOfCanvas = !anchor && (baseX < 0 || baseY < 0 || baseX + plan.gridW > plan.canvasW || baseY + plan.gridH > plan.canvasH);
    DC.toast('已生成 ' + plan.cols + '×' + plan.rows + ' = ' + plan.slotCount + ' 个槽位'
      + (plan.bg ? ' + 格子底' : '')
      + (plan.shifted ? '；编号重复，起点已顺延为 ' + plan.startId : '')
      + (outOfCanvas ? '；部分在画布外' : ''), 'ok');
    return Object.assign({}, plan, {
      anchor: anchor ? anchor.name : '',
      x: anchor ? null : baseX, y: anchor ? null : baseY,
      outOfCanvas: outOfCanvas, total: comps.length, slots: plan.slotCount
    });
  }

  /* ---------------- 箱子 / 容器模板 ---------------- */
  function chest() {
    const d = store.newDoc('箱子', 'custom');
    d.matchCustom = 'GuiChest';
    d.canvas = { w: 480, h: 270 };
    d.props = { allowEscClose: 'true' };
    const comps = [];
    const BW = 176, BH = 222;
    const X = (n) => `箱底.x+${n}`;
    const Y = (n) => `箱底.y+${n}`;

    comps.push(mk('箱外框', 'texture', { x: '箱底.x-1', y: '箱底.y-1', width: BW + 2, height: BH + 2, texture: COLOR.mcBorder }));
    comps.push(mk('箱底', 'texture', {
      x: `方法.取屏幕宽度/2-${BW / 2}`, y: `方法.取屏幕高度/2-${BH / 2}`, width: BW, height: BH, texture: COLOR.mcPanel
    }));
    comps.push(mk('箱子标题', 'label', {
      x: X(8), y: Y(6), width: 90, height: 10,
      texts: ['§8箱子'], color: '64,64,64,255', shadow: 'false'
    }));

    // 54 格：9 × 6
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 9; c++) {
        comps.push(mk(`箱格_${r + 1}_${c + 1}`, 'slot', {
          x: X(8 + c * 18), y: Y(18 + r * 18), width: 16, height: 16,
          identifier: 'container_' + (r * 9 + c)
        }));
      }
    }
    // 玩家背包（箱子界面下方自带）
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 9; c++) {
        comps.push(mk(`玩家背包_${r + 1}_${c + 1}`, 'slot', {
          x: X(8 + c * 18), y: Y(140 + r * 18), width: 16, height: 16,
          identifier: 'container_' + (r * 9 + c + 54)
        }));
      }
    }
    for (let c = 0; c < 9; c++) {
      comps.push(mk(`玩家快捷栏_${c + 1}`, 'slot', {
        x: X(8 + c * 18), y: Y(198), width: 16, height: 16,
        identifier: 'container_' + (c + 81)
      }));
    }
    d.comps = comps;
    return d;
  }

  /* ---------------- 商店 / 列表模板 ---------------- */
  function shop() {
    const d = store.newDoc('商店', 'custom');
    d.matchCustom = 'Shop';
    d.canvas = { w: 480, h: 270 };
    d.props = { allowEscClose: 'true' };
    const comps = [];
    const W = 330, H = 200;
    const X = (n) => `商店面板.x+${n}`;
    const Y = (n) => `商店面板.y+${n}`;

    comps.push(mk('面板外框', 'texture', { x: '商店面板.x-1', y: '商店面板.y-1', width: W + 2, height: H + 2, texture: '18,19,24,240' }));
    comps.push(mk('商店面板', 'texture', {
      x: `方法.取屏幕宽度/2-${W / 2}`, y: `方法.取屏幕高度/2-${H / 2 - 4}`, width: W, height: H, texture: '36,38,46,255'
    }));
    comps.push(mk('标题栏', 'texture', { x: '商店面板.x', y: '商店面板.y', width: W, height: 26, texture: '26,28,35,255' }));
    comps.push(mk('标题', 'label', {
      x: X(10), y: Y(8), width: 140, height: 11,
      texts: ['§6§l商店'], color: '255,255,255,255', shadow: 'true', scale: 1.1
    }));
    comps.push(mk('关闭按钮', 'texture', {
      x: X(W - 24), y: Y(6), width: 16, height: 14,
      texture: '150,60,60,255', textureHovered: '200,80,80,255',
      text: '§f✕', color: '255,255,255,255', tip: ['§c关闭界面']
    }, { click: '方法.关闭界面;' }));

    // 左栏商品格 2×3
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 2; c++) {
        const i = r * 2 + c;
        comps.push(mk(`商品格_${i}`, 'slot', {
          x: X(14 + c * 32), y: Y(40 + r * 32), width: 28, height: 28,
          identifier: 'shop_' + i, tip: ['§7商品槽 ' + i]
        }, { click: `方法.消息('选中商品 ${i}');` }));
      }
    }

    // 右栏详情
    comps.push(mk('详情背景', 'texture', { x: X(150), y: Y(40), width: 166, height: 124, texture: '46,49,59,255' }));
    comps.push(mk('商品图标', 'texture', { x: X(158), y: Y(48), width: 42, height: 42, texture: '72,76,90,255' }));
    comps.push(mk('商品名', 'label', {
      x: X(208), y: Y(50), width: 100, height: 12,
      texts: ['§f商品名称'], color: '255,255,255,255'
    }));
    comps.push(mk('商品描述', 'label', {
      x: X(208), y: Y(66), width: 100, height: 26,
      texts: ['§7在这里写商品介绍', '§7支持多行显示'], color: '170,176,188,255', shadow: 'false'
    }));
    comps.push(mk('价格', 'label', {
      x: X(158), y: Y(96), width: 140, height: 12,
      texts: ['§6价格: §f100 金币'], color: '255,220,140,255'
    }));
    comps.push(mk('购买按钮', 'texture', {
      x: X(158), y: Y(116), width: 78, height: 22,
      texture: '140,96,52,255', textureHovered: '176,124,68,255',
      text: '§f购买', color: '255,255,255,255', tip: ['§e点击购买这件商品']
    }, { click: "方法.消息('购买');" }));

    // 翻页
    comps.push(mk('上一页', 'texture', {
      x: X(14), y: Y(168), width: 58, height: 20,
      texture: '56,60,72,255', textureHovered: '76,82,98,255',
      text: '§f◀ 上一页', color: '230,235,245,255', scale: 0.85
    }, { click: "方法.消息('上一页');" }));
    comps.push(mk('下一页', 'texture', {
      x: X(258), y: Y(168), width: 58, height: 20,
      texture: '56,60,72,255', textureHovered: '76,82,98,255',
      text: '§f下一页 ▶', color: '230,235,245,255', scale: 0.85
    }, { click: "方法.消息('下一页');" }));
    comps.push(mk('页码', 'label', {
      x: X(120), y: Y(172), width: 90, height: 11,
      texts: ['§f第 1 / 1 页'], color: '200,206,218,255', center: 'true', shadow: 'false'
    }));

    d.slotConfig = {};
    for (let i = 0; i < 6; i++) {
      d.slotConfig['shop_' + i] = { limit: [], attribute: false, skin: false };
    }
    d.comps = comps;
    return d;
  }

  /* ---------------- 任务面板模板 ---------------- */
  function quest() {
    const d = store.newDoc('任务', '任务面板');
    d.match = 'custom';
    d.matchCustom = '任务面板';
    d.canvas = { w: 400, h: 260 };
    const comps = [];
    const X = (n) => `任务底.x+${n}`;
    const Y = (n) => `任务底.y+${n}`;

    comps.push(mk('任务底', 'texture', {
      x: '方法.取屏幕宽度/2-150', y: '方法.取屏幕高度/2-110', width: 300, height: 220, texture: '32,36,44,255'
    }));
    comps.push(mk('任务边', 'texture', { x: '任务底.x', y: '任务底.y', width: 300, height: 220, texture: '255,122,69,255', alpha: 0.07 }));
    comps.push(mk('任务标题', 'label', {
      x: X(12), y: Y(8), width: 200, height: 12, texts: ['§6§l每日任务'], color: '255,200,120,255'
    }));
    comps.push(mk('任务分隔', 'texture', {
      x: X(10), y: Y(26), width: 280, height: 1, texture: '80,90,105,255'
    }));

    const rows = [
      ['击败 10 只僵尸', '8 / 10', 'container_100', true],
      ['挖到 32 个铁矿', '32 / 32', 'container_101', false],
      ['在线满 30 分钟', '12 / 30', 'container_102', false]
    ];
    rows.forEach(([title, prog, slot, done], i) => {
      const y0 = 34 + i * 52;
      comps.push(mk('任务格_' + (i + 1), 'texture', {
        x: X(10), y: Y(y0), width: 280, height: 46, texture: '44,50,60,255'
      }));
      comps.push(mk('任务图标_' + (i + 1), 'slot', {
        x: X(16), y: Y(y0 + 7), width: 32, height: 32, identifier: slot,
        scale: 1, tip: ['§7任务物品']
      }));
      comps.push(mk('任务名_' + (i + 1), 'label', {
        x: X(56), y: Y(y0 + 8), width: 170, height: 10, texts: ['§f' + title], color: '235,240,248,255'
      }));
      comps.push(mk('任务进度_' + (i + 1), 'label', {
        x: X(56), y: Y(y0 + 24), width: 170, height: 10, texts: ['§7' + prog], color: '150,160,175,255'
      }));
      const btn = mk('领取_' + (i + 1), 'texture', {
        x: X(228), y: Y(y0 + 12), width: 54, height: 22, texture: done ? '90,95,105,255' : '255,122,69,255',
        textureHovered: '255,150,100,255', text: done ? '已领取' : '领取',
        color: '255,255,255,255'
      });
      if (!done) {
        btn.actions = { click: "方法.消息('§a任务奖励已领取');\n方法.关闭界面;" };
      }
      comps.push(btn);
    });

    comps.push(mk('任务关闭', 'texture', {
      x: X(276), y: Y(6), width: 16, height: 16, texture: '180,70,70,255',
      textureHovered: '230,90,90,255', text: '✕', color: '255,255,255,255'
    }));
    comps[comps.length - 1].actions = { click: '方法.关闭界面;' };

    d.comps = comps;
    d.slotConfig = {};
    ['container_100', 'container_101', 'container_102'].forEach((k) => {
      d.slotConfig[k] = { limit: [], attribute: false, skin: false };
    });
    return d;
  }

  /* ---------------- HUD 示例模板 ---------------- */
  function hudDemo() {
    const d = store.newDoc('HUD', 'hud');
    d.match = 'hud';
    d.canvas = { w: 480, h: 270 };
    d.props = { priority: 3 };
    d.funcs = { open: "方法.更新变量值('金币','在线人数');" };
    const comps = [];

    // 左上角血条：宽度跟着血量走，扣血会实时缩短
    comps.push(mk('血条底', 'texture', { x: 10, y: 10, width: 102, height: 8, texture: '30,10,12,255', alpha: 0.85 }));
    comps.push(mk('血条', 'texture', {
      x: '血条底.x+1', y: '血条底.y+1', height: 6,
      width: '(血条底.width-2)*方法.玩家血量/方法.玩家最大血量', texture: '200,52,52,255'
    }));
    comps.push(mk('血量字', 'label', {
      x: 11, y: 20, width: 100, height: 10,
      texts: ["方法.合并文本('§c❤ ',方法.到整数(方法.玩家血量),' / ',方法.到整数(方法.玩家最大血量))"],
      color: '255,120,120,255'
    }));

    // 金币
    comps.push(mk('金币图标', 'texture', { x: 10, y: 34, width: 10, height: 10, texture: '255,200,60,255' }));
    comps.push(mk('金币数', 'label', {
      x: 24, y: 34, width: 90, height: 10, texts: ['§6{金币}'], color: '255,215,120,255'
    }));

    // 右上角信息：贴右缘用屏幕表达式，任何 GUI 缩放都贴边
    comps.push(mk('坐标', 'label', {
      x: '方法.取屏幕宽度-坐标.width-8', y: 10, width: 160, height: 10,
      texts: ["方法.合并文本('§7X: ',方法.玩家坐标x,' Y: ',方法.玩家坐标y,' Z: ',方法.玩家坐标z)"],
      color: '170,180,195,255'
    }));
    comps.push(mk('在线数', 'label', {
      x: '方法.取屏幕宽度-在线数.width-8', y: 22, width: 160, height: 10, texts: ['§a在线: {在线人数}'],
      color: '140,220,150,255'
    }));

    d.comps = comps;
    return d;
  }

  /* ---------------- 一键载入示例工程 ---------------- */
  function demoProject() {
    const out = [];
    const s1 = shop();
    s1.name = '示例·商店';
    s1.matchCustom = '示例商店';
    // 取变量前要先向服务端刷新（老 wiki「变量」页），界面打开时刷一次
    s1.funcs = { open: "方法.更新变量值('金币','当前商品');" };
    out.push(s1);

    const q1 = quest();
    out.push(q1);

    const h1 = hudDemo();
    out.push(h1);

    // 给商店的购买按钮补真实动作，让别人打开就能看到写法
    // 注意：改数值用 设置变量值；更新变量值 是向服务端刷新缓存，别搞混（老 wiki「变量」页）
    const buy = s1.comps.filter((c) => c.name === '购买按钮')[0];
    if (buy) {
      buy.actions = Object.assign({}, buy.actions, {
        click: "方法.消息('§a购买成功：' + 方法.取变量('当前商品'));\n方法.设置变量值('金币', 方法.取变量('金币') - 100);\n方法.更新变量值('金币');"
      });
    }
    const closeBtn = s1.comps.filter((c) => c.name === '关闭按钮')[0];
    if (closeBtn) closeBtn.actions = Object.assign({}, closeBtn.actions, { click: '方法.关闭界面;' });

    out.forEach((d) => {
      let n = 2;
      const base = d.name;
      while (Object.values(store.S.docs).some((x) => x.name === d.name)) {
        d.name = base + n++;
      }
      store.S.docs[d.id] = d;
      store.S.order.push(d.id);
    });
    store.S.active = out[0].id;
    store.S.sel = [];
    store.resetHistory('载入示例工程');
    return out;
  }

  /* ---------------- 新建向导 ---------------- */
  function wizard() {
    const cards = [
      { k: 'backpack', t: '背包界面', d: '覆盖原版背包（E 键）。自带合成栏、装备栏、9×3 主背包、快捷栏、副手槽，槽位编号已对齐原版', ico: '🎒', tag: 'GuiInventory' },
      { k: 'esc', t: 'ESC 菜单', d: '覆盖游戏内 ESC 暂停菜单。两列按钮布局，点「返回游戏」关闭界面', ico: '⎋', tag: 'GuiIngameMenu' },
      { k: 'menu', t: '自定义菜单', d: '独立界面，靠 /core opengui 或 方法.打开GUI(名) 打开。带标题栏与关闭按钮，适合商店 / 任务 / 设置面板', ico: '🪟', tag: '自定义 match' },
      { k: 'chest', t: '箱子 / 容器', d: '9×6 = 54 格大箱子 + 玩家背包 27 格 + 快捷栏 9 格，槽位编号按 ContainerChest 对齐', ico: '📦', tag: '容器 GUI' },
      { k: 'shop', t: '商店 / 列表', d: '左栏 6 个商品格 + 右栏详情（图标/名称/描述/价格/购买）+ 翻页，槽位规则自动写进 SlotConfig', ico: '🛒', tag: '自定义 match' },
      { k: 'quest', t: '任务面板', d: '3 条任务：图标 + 名称 + 进度 + 领取按钮。已配好点击动作，改文字就能用', ico: '📋', tag: '自定义 match' },
      { k: 'hud', t: 'HUD 常驻层', d: '始终显示在屏幕上：血条、金币、坐标等，不占用鼠标。建好后点右侧「匹配客户端」把画布改成逻辑屏（分辨率÷GUI缩放），摆的位置才和游戏一致', ico: '📊', tag: 'hud' },
      { k: 'blank', t: '空白画布', d: '从零开始，自己搭', ico: '⬜', tag: '自定义' }
    ];
    DC.modal.open({
      title: '新建界面',
      wide: true,
      body: (body) => {
        const grid = document.createElement('div');
        grid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:10px';
        cards.forEach((c) => {
          const card = document.createElement('div');
          card.style.cssText = 'border:1px solid var(--line);border-radius:9px;padding:13px;min-height:96px;cursor:pointer;background:var(--panel-2);transition:.14s;position:relative';
          card.onmouseenter = () => { card.style.borderColor = 'var(--accent)'; card.style.transform = 'translateY(-2px)'; };
          card.onmouseleave = () => { card.style.borderColor = 'var(--line)'; card.style.transform = ''; };
          const ico = safeEl('div', '', c.ico);
          ico.style.cssText = 'font-size:20px;margin-bottom:5px';
          const title = safeEl('div', '', c.t);
          title.style.cssText = 'font-size:13px;font-weight:600;margin-bottom:3px';
          const desc = safeEl('div', '', c.d);
          desc.style.cssText = 'font-size:10.5px;color:var(--text-dim);line-height:1.7;padding-right:6px';
          const tag = safeEl('div', '', c.tag);
          tag.style.cssText = 'position:absolute;top:12px;right:10px;font-size:9px;color:var(--muted);border:1px solid var(--line);padding:1px 5px;border-radius:3px';
          card.appendChild(ico);
          card.appendChild(title);
          card.appendChild(desc);
          card.appendChild(tag);
          card.onclick = () => { create(c.k); };
          grid.appendChild(card);
        });
        body.appendChild(grid);

        const samples = Object.keys(DC.samples || {});
        if (samples.length) {
          const wrap = document.createElement('div');
          wrap.style.cssText = 'margin-top:12px;padding-top:10px;border-top:1px solid var(--line-soft)';
          const t = document.createElement('div');
          t.style.cssText = 'font-size:10.5px;color:var(--text-dim);margin-bottom:6px';
          t.textContent = '或者，从官方插件自带的示例开始（可直接看真实写法）';
          wrap.appendChild(t);
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap';
          samples.forEach((nm) => {
            const b = document.createElement('button');
            b.className = 'btn sm';
            b.textContent = '📄 ' + nm;
            b.onclick = () => { DC.templates.importSample(nm); };
            row.appendChild(b);
          });
          wrap.appendChild(row);
          body.appendChild(wrap);
        }

        // 簇16：我的界面模板（IndexedDB），点击直接套用
        if (DC.uiTpl && DC.projects && DC.projects.listUiTemplates) {
          DC.projects.listUiTemplates().then((list) => {
            if (!list.length) return;
            const wrap = document.createElement('div');
            wrap.style.cssText = 'margin-top:12px;padding-top:10px;border-top:1px solid var(--line-soft)';
            const t = document.createElement('div');
            t.style.cssText = 'font-size:10.5px;color:var(--text-dim);margin-bottom:6px';
            t.textContent = '或者，用你保存过的界面模板（工具卡「界面模板库」可管理/导出）';
            wrap.appendChild(t);
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap';
            list.forEach((r) => {
              const b = document.createElement('button');
              b.className = 'btn sm';
              b.textContent = '▦ ' + r.name;
              b.title = (r.doc && Array.isArray(r.doc.comps) ? r.doc.comps.length : 0) + ' 个组件 · ' + new Date(r.at).toLocaleDateString();
              b.onclick = () => { DC.modal.close(); DC.uiTpl.applyTemplate(r.id); };
              row.appendChild(b);
            });
            wrap.appendChild(row);
            body.appendChild(wrap);
          }).catch(() => {});
        }

        // 完整示例工程
        const demoWrap = document.createElement('div');
        demoWrap.style.cssText = 'margin-top:10px;padding:10px 12px;border-radius:8px;background:rgba(255,122,69,.07);border:1px solid rgba(255,122,69,.28)';
        const demoTitle = safeEl('div', '', '第一次用？先看一个完整的');
        demoTitle.style.cssText = 'font-size:11.5px;color:var(--text);font-weight:500;margin-bottom:3px';
        const demoDesc = safeEl('div', '', '一次性载入 3 个能直接用的界面：商店（带购买动作）、任务面板（带进度和领取）、HUD（血条金币坐标）。可以照着改。');
        demoDesc.style.cssText = 'font-size:10.5px;color:var(--muted);line-height:1.7';
        demoWrap.appendChild(demoTitle);
        demoWrap.appendChild(demoDesc);
        const demoBtn = document.createElement('button');
        demoBtn.className = 'btn sm primary';
        demoBtn.style.marginTop = '7px';
        demoBtn.textContent = '载入示例工程（3 个界面）';
        demoBtn.onclick = () => {
          const docs = DC.templates.demoProject();
          DC.modal.close();
          DC.app.refreshAll();
          DC.app.syncDocSelect();
          DC.toast('已载入 ' + docs.length + ' 个示例界面，顶栏可以切换', 'ok');
        };
        demoWrap.appendChild(demoBtn);
        body.appendChild(demoWrap);

        body.appendChild(DC.modal.hint('背包 / ESC 会覆盖原版界面，进游戏即生效；自定义菜单需要在服务端用 /core opengui <玩家> <界面名> 打开，或在动作/Functions 里写 方法.打开GUI(\'界面名\')。'));
      }
    });
  }

  function create(kind) {
    let d;
    if (kind === 'backpack') d = backpack();
    else if (kind === 'esc') d = esc();
    else if (kind === 'menu') d = menu('菜单');
    else if (kind === 'chest') d = chest();
    else if (kind === 'shop') d = shop();
    else if (kind === 'quest') d = quest();
    else if (kind === 'hud') d = hud();
    else d = blank('新界面');

    let n = 2;
    const base = d.name;
    while (store.S.docs && Object.values(store.S.docs).some((x) => x.name === d.name)) {
      d.name = base + n++;
      if (d.match === 'custom') d.matchCustom = d.name;
    }
    store.S.docs[d.id] = d;
    store.S.order.push(d.id);
    store.S.active = d.id;
    store.S.sel = [];
    store.resetHistory();
    DC.modal.close();
    DC.app.refreshAll();
    DC.app.syncDocSelect();
    DC.autosave && DC.autosave();
    DC.toast('已创建：' + d.name, 'ok');
  }

  /* 导入官方示例 yml */
  function importSample(name) {
    const txt = (DC.samples || {})[name];
    if (!txt) { DC.toast('示例不存在', 'err'); return null; }
    let d;
    try {
      const obj = DC.YAML.parse(txt);
      d = DC.io.yamlToDoc(obj, name);
    } catch (e) {
      DC.toast('示例解析失败：' + e.message, 'err');
      return null;
    }
    let n = 2;
    const base = d.name;
    while (store.S.docs && Object.values(store.S.docs).some((x) => x.name === d.name)) {
      d.name = base + n++;
      if (d.match === 'custom') d.matchCustom = d.name;
    }
    store.S.docs[d.id] = d;
    store.S.order.push(d.id);
    store.S.active = d.id;
    store.S.sel = [];
    store.resetHistory();
    DC.modal.close();
    DC.app.refreshAll();
    DC.app.syncDocSelect();
    DC.autosave && DC.autosave();
    DC.toast(`已导入「${name}」：${d.comps.length} 个组件`, 'ok');
    return d;
  }

  /* 把当前界面重置为某个模板布局（保留文件名） */
  const TEMPLATE_NAMES = { backpack: '背包界面', esc: 'ESC 菜单', menu: '自定义菜单', chest: '箱子/容器', shop: '商店/列表', quest: '任务面板', hud: 'HUD', blank: '空白' };

  function applyToCurrent(kind) {
    const d = store.doc();
    if (!d) return;
    let tpl;
    if (kind === 'backpack') tpl = backpack();
    else if (kind === 'esc') tpl = esc();
    else if (kind === 'menu') tpl = menu(d.name);
    else if (kind === 'chest') tpl = chest();
    else if (kind === 'shop') tpl = shop();
    else if (kind === 'quest') tpl = quest();
    else if (kind === 'hud') tpl = hud();
    else tpl = blank(d.name);

    store.transaction(() => {
      d.comps = tpl.comps;
      d.props = tpl.props || {};
      d.funcs = tpl.funcs || {};
      d.match = tpl.match;
      d.matchCustom = tpl.matchCustom || '';
      d.canvas = tpl.canvas;
    });
    S.sel = [];
    DC.app.refreshAll();
    DC.toast('已套用「' + TEMPLATE_NAMES[kind] + '」布局', 'ok');
  }

  DC.templates = { backpack, esc, chest, shop, quest, hudDemo, demoProject, menu, hud, blank, genGrid, gridPlan, wizard, create, applyToCurrent, importSample, NAMES: TEMPLATE_NAMES };
})();
