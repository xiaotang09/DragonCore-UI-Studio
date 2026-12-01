/* ===========================================================
   io.js — 导出 YAML / 导入 YAML / 打包 ZIP / SlotConfig
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S, store = DC.store, schema = DC.schema, assets = DC.assets;
  const YAML = DC.YAML;
  const { lint, validate, findAbsAnchors, isSolidColor, exprOuterFormat, META_KEYS } = DC.ioLint;

  /* 对话框里要保留 <b>/<br> 结构标记，但组件名/文件名来自导入的 YML（不可信），
     拼进 innerHTML 前必须转义，否则恶意组件名（如 <img onerror>）会执行脚本 */
  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);

  /* ---------------- 组件 → yml 对象 ---------------- */
  const GEOM_KEYS = ['type', 'x', 'y', 'width', 'height', 'scale', 'alpha'];
  const TAIL_KEYS = [
    'visible', 'enable', 'limitX', 'limitY', 'limitWidth', 'limitHeight',
    'minDistanceX', 'maxDistanceX', 'minDistanceY', 'maxDistanceY',
    'distanceX', 'distanceY', 'fscale', 'frotatex', 'frotatey', 'frotatez', 'fx', 'fy'
  ];

  const BOOL_KEYS = new Set([
    'visible', 'enable', 'drawBackground', 'focused', 'center', 'shadow',
    'head', 'followMouse', 'through', 'interactHud', 'allowEscClose', 'allowMove'
  ]);
  function normVal(k, v) {
    if (BOOL_KEYS.has(k)) {
      if (v === 'true') return true;
      if (v === 'false') return false;
    }
    return v;
  }

  /* 组件名后缀 → 类型（官方 yml 靠 _texture/_slot 这类后缀识别，不写 type 字段） */
  const NAME_SUFFIX = { texture: 'texture', slot: 'slot', label: 'label', textbox: 'textbox', entity: 'entity', hit: 'hit', foreach: 'foreach', import: 'import', embed: 'embed' };
  function nameImpliesType(name, ymlType) {
    const m = String(name || '').match(/_([a-z]+)$/);
    return !!(m && m[1] === ymlType);
  }

  /* 表达式外层格式码识别/剥离由 io-lint.js 提供，导出与 lint 共用同一实现。 */
  function sanitizeExprFormat(s) {
    const t = String(s || '');
    const o = exprOuterFormat(t);
    if (!o.lead && !o.trail) return t;
    let out = t;
    if (o.lead) out = out.slice(o.lead.length);
    if (o.trail) out = out.slice(0, out.length - o.trail.length);
    return out;
  }

  function orderedProps(c) {
    const out = {};
    const p = c.p;
    const t = schema.TYPES[c.type];
    const tdef = (t && t.def) || {};
    // 导入的组件记录过原始键集合：编辑器补的默认值（如 label 默认宽 80→240）没改过就不写回
    const src = Array.isArray(c.srcKeys) ? new Set(c.srcKeys) : null;
    const keep = (k) => {
      const v = p[k];
      if (v === undefined || v === '') return false;
      // 编辑器补的默认值：没改过就不写回（先于 srcKeys 判断，新建实体也适用）
      if (c.autoKeys && c.autoKeys[k] !== undefined && String(c.autoKeys[k]) === String(v)) return false;
      if (!src || src.has(k)) return true;
      if (tdef[k] !== undefined && String(tdef[k]) === String(v)) return false;
      return true;
    };
    // 名字后缀已能推断类型时不写 type（官方配置就没有这个字段），否则必须写
    if (t && t.yml && !nameImpliesType(c.name, t.yml)) out.type = t.yml;
    // 编辑器不认识的新版组件类型：原样写回 type，避免导出时被当成 texture 丢失
    else if (!t && c.type) out.type = c.type;
    GEOM_KEYS.forEach((k) => { if (k !== 'type' && keep(k)) out[k] = normVal(k, p[k]); });
    // 类型专属字段（f.editor 是编辑器专用字段，龙核不认识，不写进 yml）
    if (t && t.fields) {
      t.fields.forEach((f) => {
        if (f.editor) return;
        if (p[f.k] !== undefined && p[f.k] !== '') out[f.k] = normVal(f.k, p[f.k]);
      });
    }
    // 龙核只把字符串形式的 texts 当表达式识别；单行数组在游戏里可能被当成纯文本
    if (c.type === 'label' && Array.isArray(out.texts) && out.texts.length === 1) out.texts = out.texts[0];
    // 空文本不写 texts（避免导出 texts: [] / texts: ""）
    if (c.type === 'label' && (out.texts === '' || (Array.isArray(out.texts)
      && !out.texts.some((x) => String(x).trim())))) delete out.texts;
    // 其余未知字段（保证往返无损）
    Object.keys(p).forEach((k) => {
      if (out[k] !== undefined) return;
      if (GEOM_KEYS.includes(k) || TAIL_KEYS.includes(k)) return;
      if (t && t.fields && t.fields.some((f) => f.k === k)) return;
      if (p[k] === undefined || p[k] === '') return;
      out[k] = p[k];
    });
    TAIL_KEYS.forEach((k) => { if (p[k] !== undefined && p[k] !== '') out[k] = normVal(k, p[k]); });
    if (Array.isArray(p.tip) && p.tip.length) out.tip = p.tip.slice();
    else if (typeof p.tip === 'string' && p.tip) out.tip = p.tip.split('\n');
    if (c.actions && Object.keys(c.actions).length) {
      const ac = {};
      Object.keys(c.actions).forEach((k) => { if (String(c.actions[k] || '').trim()) ac[k] = c.actions[k]; });
      if (Object.keys(ac).length) out.actions = ac;
    }
    // 表达式外面的格式码会让游戏报「错误的方法名: n/r」，导出前统一清理
    if (out.texts !== undefined) {
      out.texts = Array.isArray(out.texts) ? out.texts.map(sanitizeExprFormat) : sanitizeExprFormat(out.texts);
    }
    if (typeof out.text === 'string') out.text = sanitizeExprFormat(out.text);
    if (Array.isArray(out.tip)) out.tip = out.tip.map(sanitizeExprFormat);
    return out;
  }

  function collectTree(parentId, acc, list) {
    // 必须用目标配置的组件表：项目批量导出时 d 不一定是当前活动配置
    const all = list || store.comps();
    const kids = all.filter((c) => (c.parent || null) === parentId);
    kids.forEach((c) => {
      if (c.type === 'group') { collectTree(c.id, acc, all); return; }
      acc.push(c);
    });
    return acc;
  }

  /* 分组只在编辑器里存在、导出会平铺：子组件坐标里的「组名.x」要展开成组的实际坐标 */
  const escGroupName = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function resolveGroupRefsForExport(expr, d) {
    if (expr === undefined || expr === null || expr === '') return expr;
    let s = String(expr);
    let hadRef = false;
    for (let pass = 0; pass < 10; pass++) {
      let changed = false;
      (d.comps || []).forEach((g) => {
        if (g.type !== 'group') return;
        const re = new RegExp('(^|[^\\w\\u4e00-\\u9fa5])' + escGroupName(g.name) + '\\.(x|y|width|height)\\b', 'g');
        if (!re.test(s)) return;
        s = s.replace(re, (m, pre, axis) => {
          changed = true;
          const v = g.p[axis];
          return pre + '(' + (v === undefined || v === '' ? 0 : v) + ')';
        });
      });
      if (!changed) break;
      hadRef = true;
    }
    // 展开后只剩数字运算时压成数字；没展开过就保持原值（避免 "290" 变成 290）
    if (hadRef && /^[\d+\-*/().\s]+$/.test(s)) {
      const v = DC.render.evalNum(s, 0, NaN);
      if (Number.isFinite(v)) s = Math.round(v * 100) / 100;
    }
    return hadRef ? s : expr;
  }
  function fixGroupRefs(node, d) {
    ['x', 'y', 'width', 'height'].forEach((k) => {
      if (node[k] !== undefined) node[k] = resolveGroupRefsForExport(node[k], d);
    });
    return node;
  }

  function docToYaml(d) {
    const out = {};
    const extra = d.extra || {};
    Object.keys(extra).forEach((k) => {
      if (extra[k] !== undefined && extra[k] !== null) out[k] = extra[k];
    });
    const match = d.match === 'custom' ? (d.matchCustom || d.name) : d.match;
    out.match = match;

    const p = d.props || {};
    ['through', 'priority', 'interactHud', 'currentItemSize', 'allowEscClose', 'allowMove'].forEach((k) => {
      if (p[k] !== undefined && p[k] !== '') out[k] = normVal(k, p[k]);
    });
    if (Array.isArray(d.hideHud) && d.hideHud.length) out.hideHud = d.hideHud.slice();
    if (d.imports && d.imports.length) out.import = d.imports.slice();

    // 项目共享函数库：导出时合并进每个界面（已有同名函数不覆盖）
    if (DC.project && DC.project.mergeFuncLib) DC.project.mergeFuncLib(d);

    if (d.funcs && Object.keys(d.funcs).some((k) => String(d.funcs[k] || '').trim())
      || (d.funcExtra && Object.keys(d.funcExtra).length)) {
      const f = {};
      schema.FUNCS.forEach((k) => { if (String(d.funcs && d.funcs[k] || '').trim()) f[k] = d.funcs[k]; });
      // 自定义函数（如官方背包的「每秒更新变量」）原样写回
      if (d.funcExtra) {
        Object.keys(d.funcExtra).forEach((k) => {
          if (String(d.funcExtra[k] || '').trim()) f[k] = d.funcExtra[k];
        });
      }
      if (Object.keys(f).length) out.Functions = f;
    }

    // 绑定变量常量：wiki 要求先 方法.更新变量值 才能 方法.取变量，且刷新是异步的
    const varNames = DC.project && DC.project.varConstantsUsed ? DC.project.varConstantsUsed(d) : [];
    if (varNames.length) {
      out.Functions = out.Functions || {};
      let open = String(out.Functions.open || '');
      varNames.forEach((name) => {
        if (open.indexOf("更新变量值('" + name + "')") < 0) {
          open += (open ? '\n' : '') + "方法.更新变量值('" + name + "');";
        }
      });
      out.Functions.open = open;
    }

    // 组件（分组平铺，foreach 保留 body）
    const root = d.comps.filter((c) => (c.parent || null) === null);
    /* 组本身可能被追加到列表末尾：按「自身 + 所有后代的最早位置」排序，
       再平铺内部组件，避免打组后整组在 YAML 里跑到末尾改变 z 序 */
    const idxOf = new Map(d.comps.map((c, i) => [c.id, i]));
    const minIndex = (c) => {
      let m = idxOf.has(c.id) ? idxOf.get(c.id) : 0;
      d.comps.forEach((x) => {
        if ((x.parent || null) === c.id) m = Math.min(m, minIndex(x));
      });
      return m;
    };
    root.sort((a, b) => minIndex(a) - minIndex(b));
    const ordered = [];
    root.forEach((c) => {
      if (c.type === 'group') collectTree(c.id, ordered, d.comps);
      else ordered.push(c);
    });

    ordered.forEach((c) => {
      let node;
      if (c.type === 'foreach') {
        node = { type: 'foreach' };
        if (c.p.data !== undefined) node.data = c.p.data;
        const body = {};
        d.comps.filter((x) => x.parent === c.id).forEach((ch) => {
          const bn = orderedProps(ch);
          if (ch.anim && DC.anim) Object.assign(bn, DC.anim.buildExprs(ch.anim));
          fixGroupRefs(bn, d);
          body[ch.name] = bn;
        });
        if (Object.keys(body).length) node.body = body;
      } else {
        node = orderedProps(c);
      }
      if (c.anim && DC.anim) Object.assign(node, DC.anim.buildExprs(c.anim));
      fixGroupRefs(node, d);
      out[c.name] = node;
    });

    // 常量 / 命名颜色：按项目设置解析成字面量或 方法.取变量
    return DC.project ? DC.project.resolveDeep(out, 'export') : out;
  }

  /* ---------------- 导入 ---------------- */
  function inferType(node, name) {
    if (node.type) {
      /* type 字段可能是英文 yml 名（texture）也可能是中文名（图片/文本/槽位…，龙核都认），
         统一映射回内部类型键，映射不到才原样保留（导入体检会列出未知类型） */
      const tv = String(node.type).trim();
      const TYPES = (DC.schema && DC.schema.TYPES) || {};
      for (const k of Object.keys(TYPES)) {
        if (k === tv || TYPES[k].yml === tv || TYPES[k].name === tv) return k;
      }
      return tv;
    }
    const m = String(name || '').match(/_([A-Za-z]+)$/);
    if (m) {
      const suffix = m[1].toLowerCase();
      if (NAME_SUFFIX[suffix]) return NAME_SUFFIX[suffix];
      if (suffix === 'textrue') return 'texture'; // 官方教程里的常见拼写
    }
    if (node.identifier !== undefined) return 'slot';
    if (node.texts !== undefined) return 'label';
    if (node.entity !== undefined) return 'entity';
    if (node.drawBackground !== undefined || (node.text !== undefined && node.length !== undefined)) return 'textbox';
    if (node.texture !== undefined) return 'texture';
    return 'texture';
  }

  function yamlToDoc(obj, name) {
    const d = store.newDoc(name || '导入界面');
    const known = schema.MATCH_PRESETS.map((x) => x.v);
    if (obj.match !== undefined) {
      const m = String(obj.match);
      if (known.includes(m)) d.match = m;
      else { d.match = 'custom'; d.matchCustom = m; }
    }
    const props = {};
    ['through', 'priority', 'interactHud', 'currentItemSize', 'allowEscClose', 'allowMove'].forEach((k) => {
      if (obj[k] !== undefined) props[k] = obj[k];
    });
    d.props = props;
    if (Array.isArray(obj.hideHud)) d.hideHud = obj.hideHud.slice();
    if (Array.isArray(obj.import)) d.imports = obj.import.slice();
    d.funcs = {};
    d.funcExtra = {};
    if (obj.Functions && typeof obj.Functions === 'object') {
      Object.keys(obj.Functions).forEach((k) => {
        if (schema.FUNCS.includes(k)) d.funcs[k] = String(obj.Functions[k]);
        else d.funcExtra[k] = String(obj.Functions[k]);   // 自定义函数（异步执行方法 常用）
      });
    }

    const comps = [];
    d.extra = {};
    Object.keys(obj).forEach((key) => {
      if (META_KEYS.includes(key)) return;
      const node = obj[key];
      if (!node || typeof node !== 'object' || Array.isArray(node)) {
        d.extra[key] = node;
        return;
      }
      const type = inferType(node, key);
      const tdef = (schema.TYPES[type] && schema.TYPES[type].def) || {};
      const p = Object.assign({}, tdef);
      Object.keys(node).forEach((k) => {
        if (k === 'type' || k === 'actions' || k === 'tip' || k === 'body') return;
        p[k] = node[k];
      });
      // 官方 label 常不写 width：编辑器给个足够宽的默认值避免中文逐字竖排，但导出时省略（见 orderedProps）
      const autoKeys = {};
      if (type === 'label' && node.width === undefined && p.width === tdef.width) {
        p.width = 240;
        autoKeys.width = 240;
      }
      const c = {
        id: store.uid('c'), name: key, type,
        p, actions: {}, parent: null, locked: false, frozen: false, off: false,
        srcKeys: Object.keys(node), autoKeys   // 原始键 + 编辑器补的默认值，导出时据此还原
      };
      if (node.actions && typeof node.actions === 'object') {
        Object.keys(node.actions).forEach((k) => { c.actions[k] = String(node.actions[k]); });
      }
      if (node.tip !== undefined) c.p.tip = Array.isArray(node.tip) ? node.tip.slice() : String(node.tip).split('\n');
      comps.push(c);

      if (type === 'foreach' && node.body && typeof node.body === 'object') {
        Object.keys(node.body).forEach((bk) => {
          const bn = node.body[bk];
          if (!bn || typeof bn !== 'object') return;
          const btype = inferType(bn, bk);
          const bdef = (schema.TYPES[btype] && schema.TYPES[btype].def) || {};
          const bp = Object.assign({}, bdef);
          Object.keys(bn).forEach((k) => {
            if (k === 'type' || k === 'actions' || k === 'tip') return;
            bp[k] = bn[k];
          });
          const bc = {
            id: store.uid('c'), name: bk, type: inferType(bn, bk),
            p: bp, actions: {}, parent: c.id, locked: false, frozen: false, off: false,
            srcKeys: Object.keys(bn)
          };
          if (bn.actions) Object.keys(bn.actions).forEach((k) => { bc.actions[k] = String(bn.actions[k]); });
          comps.push(bc);
        });
      }
    });
    d.comps = comps;
    return d;
  }

  /* ---------------- 下载 ---------------- */
  function download(filename, content, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* ---------------- ZIP (store only) ---------------- */
  let crcTable = null;
  function crc32(u8) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crcTable[n] = c >>> 0;
      }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < u8.length; i++) crc = crcTable[(crc ^ u8[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function makeZip(files) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    files.forEach((f) => {
      const nb = enc.encode(f.name);
      const data = f.data;
      const crc = crc32(data);
      const lh = new Uint8Array(30 + nb.length);
      const dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 0x0800, true);
      dv.setUint16(8, 0, true);
      dv.setUint16(10, 0, true);
      dv.setUint16(12, 0x21, true);
      dv.setUint32(14, crc, true);
      dv.setUint32(18, data.length, true);
      dv.setUint32(22, data.length, true);
      dv.setUint16(26, nb.length, true);
      dv.setUint16(28, 0, true);
      lh.set(nb, 30);
      parts.push(lh, data);

      const ch = new Uint8Array(46 + nb.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x21, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nb.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      ch.set(nb, 46);
      central.push(ch);
      offset += lh.length + data.length;
    });
    const cdSize = central.reduce((s, c) => s + c.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    return new Blob([...parts, ...central, eocd], { type: 'application/zip' });
  }

  async function dataUrlToBytes(dataUrl) {
    const res = await fetch(dataUrl);
    return new Uint8Array(await res.arrayBuffer());
  }

  /* 素材相对路径清理：去掉 .. / 盘符 / 绝对路径，防止项目包写到素材目录之外 */
  function safeAssetPath(p) {
    const parts = [];
    String(p || '')
      .replace(/\\/g, '/')
      .replace(/^[A-Za-z]:/, '')
      .split('/')
      .forEach((seg) => {
        if (!seg || seg === '.') return;
        if (seg === '..') { parts.pop(); return; }
        parts.push(seg);
      });
    return parts.join('/');
  }

  /* ---------------- SlotConfig ---------------- */
  function slotConfigYaml() {
    const out = {};
    // 栏位注册表是项目共享层的编辑源，先同步规则缓存
    if (DC.projects && DC.projects.syncSlotRegistry) {
      const target = S.project || S.activeProject;
      if (target) DC.projects.syncSlotRegistry(target);
    }
    const put = (name, rule) => {
      rule = rule || {};
      const node = {};
      if (rule.attribute) node.attribute = true;
      if (rule.skin) node.skin = true;
      node.limit = Array.isArray(rule.limit) ? rule.limit.filter(Boolean) : [];
      out[name] = node;
    };
    // 项目共享槽位规则先写入，界面自己的同名规则覆盖
    const shared = (S.project && S.project.sharedSlots) || {};
    Object.keys(shared).forEach((name) => put(name, shared[name]));
    store.docList().forEach((d) => {
      const cfg = d.slotConfig || {};
      Object.keys(cfg).forEach((name) => put(name, cfg[name]));
    });
    return out;
  }

  /* ---------------- 导出前自检（实现见 io-lint.js） ---------------- */
  function exportDialog() {
    const d = store.doc();
    const text = YAML.stringify(docToYaml(d), { quote: true });
    const report = lint(d);
    DC.modal.open({
      title: '导出 ' + (d.name || '界面') + '.yml',
      wide: true,
      body: (body) => {
        if (report.errors.length) {
          const box = document.createElement('div');
          box.style.cssText = 'background:rgba(230,70,70,.10);border:1px solid rgba(230,70,70,.48);border-radius:6px;padding:8px 11px;font-size:11px;color:#ff9d9d;line-height:1.75;margin-bottom:5px';
          box.innerHTML = `<b>必须处理 · ${report.errors.length} 项</b><br>` + report.errors.map((w) => '· ' + esc(w)).join('<br>');
          body.appendChild(box);
        }
        if (report.warns.length) {
          const box = document.createElement('div');
          box.style.cssText = 'background:rgba(255,190,60,.09);border:1px solid rgba(255,190,60,.4);border-radius:6px;padding:8px 11px;font-size:11px;color:#ffd08a;line-height:1.75;margin-bottom:5px';
          box.innerHTML = `<b>建议检查 · ${report.warns.length} 项</b><br>` + report.warns.map((w) => '· ' + esc(w)).join('<br>');
          body.appendChild(box);
          // 绝对坐标锚点 → 提供一键修复
          if (findAbsAnchors(d).length) {
            const fix = document.createElement('button');
            fix.className = 'btn sm primary';
            fix.style.marginTop = '6px';
            fix.textContent = '⚡ 一键屏幕居中修复（' + findAbsAnchors(d).length + ' 个锚点）';
            fix.onclick = () => {
              const anchors = findAbsAnchors(d);
              store.pushHistory('一键屏幕居中');
              anchors.forEach((c) => {
                const sp = c.p.scale !== undefined && c.p.scale !== '' && +c.p.scale !== 1
                  ? (DC.render.isExpr(c.p.scale) ? '*(' + String(c.p.scale).trim() + ')' : '*' + parseFloat(c.p.scale)) : '';
                c.p.x = '方法.取屏幕宽度/2-' + c.name + '.width' + sp + '/2';
                c.p.y = '方法.取屏幕高度/2-' + c.name + '.height' + sp + '/2';
              });
              DC.app.refreshAll();
              DC.toast('已把 ' + anchors.length + ' 个锚点改为屏幕居中表达式', 'ok');
              DC.modal.close();
              exportDialog();   // 重开刷新检查结果
            };
            body.appendChild(fix);
          }
        }
        if (!report.errors.length && !report.warns.length) {
          const ok = document.createElement('div');
          ok.style.cssText = 'background:rgba(80,200,120,.09);border:1px solid rgba(80,200,120,.35);border-radius:6px;padding:7px 11px;font-size:11px;color:#9fe0b5;margin-bottom:5px';
          ok.textContent = '检查通过：' + d.comps.length + ' 个组件，语法与内容均无问题';
          body.appendChild(ok);
        }
        body.appendChild(DC.modal.hint('放入 服务端 DragonCore/Gui/ 目录。文件名随意，靠 match 生效。'));
        const ta = document.createElement('textarea');
        ta.className = 'code';
        ta.value = text;
        ta.spellcheck = false;
        body.appendChild(ta);
      },
      footer: (foot) => {
        const copy = document.createElement('button');
        copy.className = 'btn';
        copy.textContent = '复制';
        copy.onclick = async () => {
          try { await navigator.clipboard.writeText(text); DC.toast('已复制', 'ok'); }
          catch (e) { DC.toast('复制失败，请手动全选', 'err'); }
        };
        const dl = document.createElement('button');
        dl.className = 'btn primary';
        dl.textContent = window.electronAPI ? '保存到磁盘…' : '下载 .yml';
        dl.onclick = () => saveYamlFile();
        foot.appendChild(copy); foot.appendChild(dl);
      }
    });
  }

  /* ============ 导入向导（源逻辑分辨率） + 导入体检报告 ============ */

  /* 识别「位置依赖屏幕尺寸」的配置：用了取屏幕宽度/高度表达式、裸 w/h 比例写法
     （DragonCore 表达式里 w/h 就是逻辑屏宽高，如 x: "w*0.149"），或数值坐标超出画布。
     超界口径与 importReport 一致：x > W 或 x < -W/2、y > H 或 y < -H/2（负向留出约半屏的出血余量）。 */
  function analyzeCanvasNeed(text, d) {
    const t = String(text || '');
    const usesScreenExpr = /方法\s*\.\s*取屏幕(宽度|高度)/.test(t);
    /* 裸 w/h 比例写法：坐标表达式里出现独立的 w / h 词元（width 的 wi、组件名里的字母不算） */
    const ratioTok = /(^|[^A-Za-z_\u4e00-\u9fa5.$])([wh])([^A-Za-z_\u4e00-\u9fa5]|$)/;
    let usesRatioExpr = false;
    d.comps.forEach((c) => {
      ['x', 'y', 'width', 'height'].forEach((k) => {
        const v = c.p[k];
        if (typeof v === 'string' && v && ratioTok.test(v)) usesRatioExpr = true;
      });
    });
    const W = (d.canvas && d.canvas.w) || 480;
    const H = (d.canvas && d.canvas.h) || 270;
    let overflowN = 0;
    d.comps.forEach((c) => {
      const x = c.p.x, y = c.p.y;
      if (typeof x === 'number' && (x > W || x < -W / 2)) overflowN++;
      else if (typeof y === 'number' && (y > H || y < -H / 2)) overflowN++;
    });
    return {
      need: usesScreenExpr || usesRatioExpr || overflowN > 0,
      usesScreenExpr: usesScreenExpr || usesRatioExpr,
      usesRatioExpr,
      overflowN, W, H
    };
  }

  /* 分辨率向导：让用户选源服务器的逻辑分辨率（= 屏幕像素 ÷ GUI 缩放）。
     yml 里不写画布尺寸，导入后只能靠用户告知；返回 Promise<{w,h} | null>。
     settled 幂等：Esc / ✕ / 点背板 / 被其他弹窗覆盖都会触发 onClose，兜底 resolve(null)，不悬挂。
     上次选择会记住（localStorage dc.lastCanvas），下次导入预选。 */
  const WIZARD_PRESETS = [
    { w: 480, h: 270, n: '480 × 270', d: '1080p 屏 · GUI 缩放 4（编辑器默认）' },
    { w: 640, h: 360, n: '640 × 360', d: '1080p 屏 · GUI 缩放 3' },
    { w: 960, h: 540, n: '960 × 540', d: '1080p 屏 · GUI 缩放 2（多数服务器整合包）' },
    { w: 1280, h: 720, n: '1280 × 720', d: '2K 屏 · GUI 缩放 2' }
  ];
  function canvasWizardPrompt(text, d) {
    const an = analyzeCanvasNeed(text, d);
    return new Promise((resolve) => {
      if (!an.need) { resolve(null); return; }
      let picked = { w: 480, h: 270 };
      let customW = null, customH = null;
      let settled = false;
      const fin = (v) => { if (settled) return; settled = true; resolve(v); };
      let lastPick = null;
      try { lastPick = JSON.parse(localStorage.getItem('dc.lastCanvas') || 'null'); } catch (e) { lastPick = null; }
      if (lastPick && lastPick.w && lastPick.h) {
        const hit = WIZARD_PRESETS.find((pr) => pr.w === lastPick.w && pr.h === lastPick.h);
        picked = hit ? { w: hit.w, h: hit.h } : { custom: true };
        customW = lastPick.w; customH = lastPick.h;
      }
      DC.modal.open({
        title: '选择源服务器的逻辑分辨率',
        onClose: () => fin(null),
        body: (body) => {
          const hint = document.createElement('div');
          hint.style.cssText = 'font-size:11.5px;line-height:1.8;color:var(--text-dim)';
          hint.innerHTML = (an.usesRatioExpr
            ? '<p>该配置用 <b>w / h 比例定位</b>（如 x: "w*0.149"，w/h = 游戏逻辑屏宽高）。比例位置在任何画布上都对，但<b>实体缩放、文字缩放这类绝对尺寸</b>的元素，只有画布 = 源逻辑分辨率（游戏窗口分辨率 ÷ GUI 缩放）时才和游戏一致；游戏窗口不是 16:9 时请用自定义输入相同比例。</p>'
            : an.usesScreenExpr
              ? '<p>该配置使用了 <b>方法.取屏幕宽度 / 取屏幕高度</b> 定位，画布位置取决于源服务器的逻辑分辨率（游戏分辨率 ÷ GUI 缩放）。</p>'
              : '<p>有 ' + an.overflowN + ' 个组件的坐标超出了默认画布 ' + an.W + '×' + an.H + '，可能源服务器分辨率不同。</p>')
            + '<p>选对了，画布位置才会和游戏里一致；选错可以随时在「界面属性」或「匹配客户端」里改回来。不知道就选 <b>960 × 540</b>（1080p 屏最常见）。</p>';
          body.appendChild(hint);
          const grid = document.createElement('div');
          grid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:4px';
          const cards = [];
          const paint = () => cards.forEach((c) => c.el.classList.toggle('on',
            c.p === null ? !!picked.custom : (!picked.custom && picked.w === c.p.w && picked.h === c.p.h)));
          WIZARD_PRESETS.forEach((pr) => {
            const c = document.createElement('button');
            c.className = 'set-nav-item';
            c.style.cssText = 'text-align:left;padding:8px 10px';
            c.innerHTML = '<b>' + pr.n + '</b><small>' + pr.d + '</small>';
            c.onclick = () => { picked = { w: pr.w, h: pr.h }; paint(); };
            grid.appendChild(c);
            cards.push({ el: c, p: { w: pr.w, h: pr.h } });
          });
          const cc = document.createElement('button');
          cc.className = 'set-nav-item';
          cc.style.cssText = 'text-align:left;padding:8px 10px';
          cc.innerHTML = '<b>自定义</b><small>手动输入宽 × 高</small>';
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;gap:6px;margin-top:8px;align-items:center';
          const iw = document.createElement('input');
          iw.type = 'number'; iw.placeholder = '宽'; iw.min = '16'; iw.max = '4096';
          iw.style.cssText = 'width:90px;height:26px;background:var(--panel-3);border:1px solid var(--line);color:var(--text);border-radius:4px;padding:0 8px';
          const ih = iw.cloneNode();
          ih.placeholder = '高';
          const xsep = document.createElement('span');
          xsep.textContent = '×';
          row.appendChild(iw); row.appendChild(xsep); row.appendChild(ih);
          cc.onclick = () => {
            customW = parseInt(iw.value, 10); customH = parseInt(ih.value, 10);
            picked = { custom: true };
            paint();
          };
          iw.oninput = ih.oninput = () => { customW = parseInt(iw.value, 10); customH = parseInt(ih.value, 10); picked = { custom: true }; paint(); };
          grid.appendChild(cc);
          cards.push({ el: cc, p: null });
          body.appendChild(grid);
          body.appendChild(row);
          paint();
        },
        footer: (foot) => {
          const skip = document.createElement('button');
          skip.className = 'btn';
          skip.textContent = '保持默认';
          skip.onclick = () => { fin(null); DC.modal.close(); };
          const ok = document.createElement('button');
          ok.className = 'btn primary';
          ok.textContent = '应用并导入';
          ok.onclick = () => {
            if (picked.custom) {
              const w = Math.max(16, Math.min(4096, customW || 480));
              const h = Math.max(16, Math.min(4096, customH || 270));
              try { localStorage.setItem('dc.lastCanvas', JSON.stringify({ w, h })); } catch (e) { /* ignore */ }
              fin({ w, h });
            } else {
              try { localStorage.setItem('dc.lastCanvas', JSON.stringify({ w: picked.w, h: picked.h })); } catch (e) { /* ignore */ }
              fin({ w: picked.w, h: picked.h });
            }
            DC.modal.close();
          };
          foot.appendChild(skip);
          foot.appendChild(ok);
        }
      });
    });
  }

  /* 导入后的自动体检：YAML 警告 / lint 硬伤 / 表达式坐标待定 / 超出画布 / 颜色越界 / 未知动作 / 引用界面 */
  function importReport(d, text) {
    const r = lint(d);
    const W = (d.canvas && d.canvas.w) || 480;
    const H = (d.canvas && d.canvas.h) || 270;
    const pend = [], overflow = [], badColor = [], unknownAct = [], unknownType = [], importRefs = [];
    const ACTIONS = (DC.schema && DC.schema.ACTIONS) || [];
    const TYPES = (DC.schema && DC.schema.TYPES) || {};
    /* 形如 R,G,B(,A) 但某段 >255 的值：编辑器不再当纯色渲染（亮缺图角标），游戏端行为未知 */
    const rgbLike = /^\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*\d{1,3}\s*)?$/;
    const colorOver = (v) => {
      if (!rgbLike.test(String(v || ''))) return false;
      return !DC.assets.isColor(v);
    };
    d.comps.forEach((c) => {
      const pd = [];
      ['x', 'y', 'width', 'height'].forEach((k) => {
        const v = c.p[k];
        if (v === undefined || v === '' || typeof v === 'number') return;
        const chk = DC.render.evalNumCheck(v, 0);
        if (!chk.ok) pd.push(k);
      });
      if (pd.length && pend.length < 30) pend.push('「' + c.name + '」' + pd.join('、') + (pend.length === 29 ? '（其余略）' : ''));
      const x = c.p.x, y = c.p.y;
      if (typeof x === 'number' && (x > W || x < -W / 2)) overflow.push('「' + c.name + '」x=' + x);
      else if (typeof y === 'number' && (y > H || y < -H / 2)) overflow.push('「' + c.name + '」y=' + y);
      ['texture', 'textureHovered', 'color'].forEach((k) => {
        if (colorOver(c.p[k]) && badColor.length < 15) {
          badColor.push('「' + c.name + '」' + (k === 'color' ? '文字色' : k === 'texture' ? '贴图' : '悬浮贴图') + ' ' + c.p[k] + '（每段应为 0~255）');
        }
      });
      Object.keys(c.actions || {}).forEach((k) => {
        if (ACTIONS.indexOf(k) < 0 && unknownAct.length < 15) unknownAct.push('「' + c.name + '」动作键 ' + k + '（会原样导出）' + (unknownAct.length === 14 ? '（其余略）' : ''));
      });
      if (!TYPES[c.type] && unknownType.length < 10) {
        unknownType.push('「' + c.name + '」type=' + c.type + '（不认识的组件类型，画布画不出来；导出会原样保留）' + (unknownType.length === 9 ? '（其余略）' : ''));
      }
      if ((c.type === 'import' || c.type === 'embed') && importRefs.length < 10) {
        importRefs.push('「' + c.name + '」引用界面 ' + (c.p.path || c.p.file || c.p.name || '（未指定）') + '（画布不展开，游戏内才加载）' + (importRefs.length === 9 ? '（其余略）' : ''));
      }
    });
    if (Array.isArray(d.imports) && d.imports.length) {
      importRefs.push('界面级 import 引用：' + d.imports.join('、') + '（画布不展开，游戏内才加载）');
    }
    const yamlWarn = (DC.YAML && DC.YAML.lastWarnings) || [];
    /* 缺失素材：本次导入文档引用了但素材库没有的贴图/字体，供体检页一键进「材质包补缺」 */
    const docMissing = [];
    const seenMiss = {};
    d.comps.forEach((c) => {
      ['texture', 'textureHovered', 'font'].forEach((k) => {
        const v = c.p[k];
        if (!v || typeof v !== 'string' || !v.trim()) return;
        const key = v.trim();
        if (seenMiss[key]) return;
        if (DC.assets.isColor(key) || /方法\s*\./.test(key)) return;
        if (!DC.assets.get(key)) { seenMiss[key] = 1; docMissing.push(key); }
      });
    });
    const total = r.errors.length + yamlWarn.length + pend.length + overflow.length + badColor.length + unknownAct.length + unknownType.length + importRefs.length;
    if (!total && !docMissing.length) {
      DC.toast(`已导入 ${d.name}（${d.comps.length} 个组件），未发现问题`, 'ok');
      return;
    }
    if (Array.isArray(d.imports) && d.imports.length) {
      importRefs.push('界面级 import 引用：' + d.imports.join('、') + '（画布不展开，游戏内才加载）');
    }
    if (!total) {
      DC.toast(`已导入 ${d.name}（${d.comps.length} 个组件），请补齐 ${docMissing.length} 个缺失素材`, 'warn');
    }

    const sec = (title, list, color, bg, border) => {
      if (!list || !list.length) return '';
      return '<div style="background:' + bg + ';border:1px solid ' + border + ';border-radius:6px;padding:9px 12px;font-size:11.5px;line-height:1.9;margin-top:8px;max-height:150px;overflow:auto">'
        + '<b style="color:' + color + '">' + title + '</b><br>'
        + list.map((w) => '· ' + esc(w)).join('<br>') + '</div>';
    };
    DC.modal.open({
      title: '已导入 ' + d.name + '（' + d.comps.length + ' 个组件），请检查 ' + (total + docMissing.length) + ' 项',
      body: (body) => {
        const wrap = document.createElement('div');
        wrap.innerHTML = sec('必须处理（不改进游戏会丢内容）', r.errors, '#ff9d9d', 'rgba(230,70,70,.10)', 'rgba(230,70,70,.48)')
          + sec('YAML 解析提示（源文件格式）', yamlWarn, '#ffd08a', 'rgba(255,190,60,.09)', 'rgba(255,190,60,.4)')
          + sec('表达式坐标待定（画布按 0 估算，游戏内以运行为准）', pend, '#ffd08a', 'rgba(255,190,60,.09)', 'rgba(255,190,60,.4)')
          + sec('建议检查', r.warns, '#ffd08a', 'rgba(255,190,60,.09)', 'rgba(255,190,60,.4)')
          + sec('颜色值越界（每段应为 0~255）', badColor, '#ffd08a', 'rgba(255,190,60,.09)', 'rgba(255,190,60,.4)')
          + sec('超出画布范围', overflow, '#a4aec0', 'rgba(120,140,180,.08)', 'rgba(120,140,180,.35)')
          + sec('未知动作键', unknownAct, '#a4aec0', 'rgba(120,140,180,.08)', 'rgba(120,140,180,.35)')
          + sec('未知组件类型', unknownType, '#ffd08a', 'rgba(255,190,60,.09)', 'rgba(255,190,60,.4)')
          + sec('引用界面（画布不展开）', importRefs, '#a4aec0', 'rgba(120,140,180,.08)', 'rgba(120,140,180,.35)')
          + (docMissing.length
            ? '<div style="background:rgba(120,140,180,.08);border:1px solid rgba(120,140,180,.35);border-radius:6px;padding:9px 12px;font-size:11.5px;line-height:1.9;margin-top:8px;max-height:150px;overflow:auto">'
              + '<b style="color:#a4aec0">缺失素材（' + docMissing.length + '）——点下方「从材质包补缺」自动导入</b><br>'
              + docMissing.slice(0, 10).map((w) => '· ' + esc(w)).join('<br>') + (docMissing.length > 10 ? '<br>· …等' : '') + '</div>'
            : '');
        body.appendChild(wrap);
      },
      footer: (foot) => {
        if (docMissing.length && window.electronAPI && window.electronAPI.readPackAssets) {
          const packBtn = document.createElement('button');
          packBtn.className = 'btn';
          packBtn.textContent = '从材质包补缺（' + docMissing.length + '）';
          packBtn.onclick = () => {
            DC.modal.close();
            if (DC.assets.importFromPack) DC.assets.importFromPack();
          };
          foot.appendChild(packBtn);
        }
        const ok = document.createElement('button');
        ok.className = 'btn primary';
        ok.textContent = '知道了';
        ok.onclick = () => DC.modal.close();
        foot.appendChild(ok);
      }
    });
  }

  function importDialog() {
    const inp = document.getElementById('file-yml');
    inp.value = '';
    inp.onchange = async () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      const text = await f.text();
      try {
        const obj = YAML.parse(text);
        const name = f.name.replace(/\.ya?ml$/i, '');
        const d = yamlToDoc(obj, name);
        const cv = await canvasWizardPrompt(text, d);
        if (cv) d.canvas = cv;
        if (DC.projects && DC.projects.active()) {
          d.name = DC.projects.uniqueDocName(d.name);
          if (d.match === 'custom' && !d.matchCustom) d.matchCustom = d.name;
        }
        store.S.docs[d.id] = d;
        store.S.order.push(d.id);
        store.S.active = d.id;
        store.S.sel = [];
        store.resetHistory();
        DC.app.refreshAll();
        DC.app.syncDocSelect();
        DC.toast(`已导入 ${name}（${d.comps.length} 个组件）`, 'ok');
        setTimeout(() => importReport(d, text), 60);
      } catch (e) {
        DC.toast('解析失败: ' + e.message, 'err');
      }
    };
    inp.click();
  }

  /* 拖文件进窗口：.yml = 导入界面，.dcproj = 打开工程 */
  async function importDroppedFile(file) {
    const name = file.name;
    if (/\.ya?ml$/i.test(name)) {
      try {
        const text = await file.text();
        const obj = YAML.parse(text);
        const d = yamlToDoc(obj, name.replace(/\.ya?ml$/i, ''));
        const cv = await canvasWizardPrompt(text, d);
        if (cv) d.canvas = cv;
        if (DC.projects && DC.projects.active()) {
          d.name = DC.projects.uniqueDocName(d.name);
          if (d.match === 'custom' && !d.matchCustom) d.matchCustom = d.name;
        }
        store.S.docs[d.id] = d;
        store.S.order.push(d.id);
        store.S.active = d.id;
        store.S.sel = [];
        store.resetHistory();
        // 立即落盘并刷新项目卡片：拖入 yml 后不用退出项目再进来
        if (DC.projects && DC.projects.active()) {
          try { await DC.projects.saveNow(); } catch (e2) { /* 保存失败不阻塞导入 */ }
        }
        const inProject = document.body.classList.contains('view-project');
        if (inProject && DC.launcher && DC.launcher.showProject) {
          DC.launcher.showProject();
          setTimeout(() => {
            const cards = document.querySelectorAll('#view-project .ph-card');
            const last = cards[cards.length - 1];
            if (last) { last.classList.add('flash-new'); last.scrollIntoView({ block: 'nearest' }); }
          }, 30);
        } else {
          DC.app.refreshAll();
          DC.app.syncDocSelect();
        }
        DC.toast(`已导入 ${name}（${d.comps.length} 个组件）`, 'ok');
        setTimeout(() => importReport(d, text), 60);
      } catch (e) {
        DC.toast('解析失败: ' + e.message, 'err');
      }
    } else if (/\.dcproj$/i.test(name)) {
      const ok = await DC.confirm('用「' + name + '」覆盖当前工程？\n\n当前未导出的内容会被替换（有自动备份兜底）。', { danger: true, okText: '覆盖打开' });
      if (!ok) return;
      try {
        S.lastProject = '';
        await importProjectFile(file);
      } catch (e) {
        DC.toast('工程打开失败：' + e.message, 'err');
      }
    }
  }

  /* 当前工程用到的外部贴图文件（非纯色、非方法表达式） */
  function usedTextures() {
    const set = new Set();
    const R = DC.render;
    store.docList().forEach((d) => {
      d.comps.forEach((c) => {
        ['texture', 'textureHovered'].forEach((k) => {
          const v = c.p[k];
          if (v === undefined || v === '' || isSolidColor(v)) return;
          const paths = (R && R.texturePaths) ? R.texturePaths(v) : [String(v).trim()];
          paths.forEach((p) => { if (p && !isSolidColor(p)) set.add(String(p).trim()); });
        });
      });
    });
    return Array.from(set);
  }

  /* 界面打开方式说明 */
  function openHow(d) {
    const file = String(d.name || '').replace(/\.ya?ml$/i, '');
    if (d.match === 'GuiInventory') return '替换原版背包，玩家按 E 直接生效';
    if (d.match === 'GuiIngameMenu') return '替换原版 ESC 菜单，按 ESC 直接生效';
    if (d.match === 'hud') return 'HUD 常驻层，客户端加载后自动显示；也可用 /core openhud <玩家> ' + file + ' 或 方法.打开HUD(\'' + file + '\') 手动打开';
    return '自定义界面：/core opengui <玩家> ' + file + '；动作里写 方法.打开GUI(\'' + file + '\')（参数是 Gui 文件名，不带 .yml）。如果 match 填的是箱子界面名 / 正则，打开对应容器时会自动替换，不需要 opengui';
  }

  /* 簇9：serverPayload 的 Gui 文本缓存。store 的任何改动事件（doc/all/liveprop/restore）整表失效，
     没有改动的连续调用（同步后紧接导出/部署复算、防抖窗内重复取数）直接复用已编码文本。
     安全性：缓存按 docId 存，项目切换后旧条目自然失配；实时同步和缓存失效监听同一组事件。 */
  let docTextCache = new Map();  // docId → Uint8Array（YAML 已编码）
  if (store && store.listen) {
    store.listen((evt) => {
      if ((evt === 'doc' || evt === 'all' || evt === 'liveprop' || evt === 'restore') && docTextCache.size) docTextCache.clear();
    });
  }

  /* 只生成服务端需要的 Gui / SlotConfig；导出和实时同步共用同一套命名 */
  function serverPayload() {
    const enc = new TextEncoder();
    const p = S.project || (DC.projects && DC.projects.active && DC.projects.active()) || {};
    const gui = [];
    const usedNames = {};
    store.docList().forEach((d) => {
      const baseName = (d.name || '界面').replace(/[\\/:*?"<>|]/g, '_') || '界面';
      let name = baseName, i = 2;
      while (usedNames[name]) name = baseName + '_' + (i++);
      usedNames[name] = 1;
      let data = docTextCache.get(d.id);
      if (!data) {
        data = enc.encode(YAML.stringify(docToYaml(d), { quote: true }));
        docTextCache.set(d.id, data);
      }
      gui.push({ name: name + '.yml', data });
    });
    if (DC.projects && DC.projects.syncSlotRegistry) {
      const target = S.project || S.activeProject;
      if (target) DC.projects.syncSlotRegistry(target);
    }
    const sc = slotConfigYaml();
    const slotsText = Object.keys(sc).length ? YAML.stringify(sc, { quote: true }) : '';
    const script = (DC.slots && DC.slots.scriptYaml) ? DC.slots.scriptYaml(p.slotScript) : '';
    return {
      gui,
      projectId: p.id || S.activeProjectId || '',
      docCount: gui.length,
      slotConfig: slotsText ? enc.encode(slotsText + (script ? '\n\n' + script + '\n' : '\n')) : null,
      slotConfigMerge: slotsText ? enc.encode(slotsText + '\n') : null
    };
  }

  async function buildExportFiles() {
    const files = [];
    const enc = new TextEncoder();
    const p = S.project || (DC.projects && DC.projects.active && DC.projects.active()) || {};
    const base = safeName(p.name || 'DragonCore项目') + '/';
    if (assets.ensureProject && S.activeProjectId) { try { await assets.ensureProject(S.activeProjectId); } catch (e) { /* ignore */ } }
    const payload = serverPayload();
    payload.gui.forEach((f) => {
      files.push({ name: base + '服务端/Gui/' + f.name, data: f.data });
    });
    if (DC.projects && DC.projects.syncSlotRegistry) {
      const target = S.project || S.activeProject;
      if (target) DC.projects.syncSlotRegistry(target);
    }
    if (payload.slotConfig) {
      files.push({ name: base + '服务端/SlotConfig.yml', data: payload.slotConfig });
      files.push({ name: base + '服务端/SlotConfig-增量.yml', data: payload.slotConfigMerge });
    }
    // 客户端素材：只打包界面 / 栏位实际引用到的文件
    const used = new Set(usedAssetPaths());
    const failedAssets = [];
    for (const a of assets.list()) {
      if (!used.has(a.path)) continue;
      try {
        const path = safeAssetPath(a.path);
        if (!path) continue;
        const bytes = await dataUrlToBytes(a.dataUrl);
        files.push({ name: base + '客户端/DragonCore/' + path, data: bytes });
      } catch (e) { failedAssets.push(a.path); }
    }
    // 安装说明
    const L = [];
    L.push('DragonCore 界面包 · ' + (p.name || '项目'));
    L.push('');
    L.push('一、服务端');
    L.push('1. 把「服务端/Gui/」里的 yml 放进  plugins/DragonCore/Gui/');
    L.push('2. 「服务端/SlotConfig.yml」是完整覆盖版（含 Script），覆盖前先备份原文件');
    L.push('3. 「服务端/SlotConfig-增量.yml」只含本项目栏位，适合手动合并到现有 SlotConfig');
    L.push('');
    L.push('二、客户端');
    L.push('把「客户端/DragonCore/」整个文件夹放进 客户端 resourcepacks/你的材质包/DragonCore/');
    L.push('素材相对路径必须保持不变；缺文件会在下面标出。');
    L.push('');
    L.push('三、界面怎么打开');
    store.docList().forEach((d) => {
      L.push('· ' + (d.name || '界面') + '.yml —— ' + openHow(d));
    });
    L.push('');
    L.push('四、用到的素材');
    const texs = Array.from(used);
    if (!texs.length) L.push('（没有引用外部素材）');
    texs.forEach((t) => {
      const has = !!assets.get(t);
      L.push('· ' + t + (has ? '' : '　【注意：工程里没有这个文件，请补进客户端 DragonCore 同路径】'));
    });
    if (failedAssets.length) {
      L.push('！！以下素材读取失败，未打包进本 ZIP，请重新导入后再导出：' + failedAssets.join('、'));
    }
    L.push('');
    L.push('生成时间: ' + new Date().toLocaleString());
    L.push('（本包由第三方工具 DragonCore UI Studio 生成，非官方；插件本体版权归 DragonCore 作者）');
    files.push({ name: base + '安装说明.txt', data: enc.encode(L.join('\n')) });
    return files;
  }

  /* 界面 / 栏位实际用到的素材路径（用于只打包必要文件） */
  function usedAssetPaths() {
    const set = new Set(usedTextures());
    store.docList().forEach((d) => {
      if (d.bgAsset) set.add(String(d.bgAsset));
      (d.comps || []).forEach((c) => {
        if (c.p && c.p.font) set.add(String(c.p.font));
      });
    });
    if (S.project && Array.isArray(S.project.slotRegistry)) {
      S.project.slotRegistry.forEach((s) => { if (s.icon) set.add(String(s.icon)); });
    }
    return Array.from(set).filter(Boolean);
  }

  function fmtSize(n) {
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }

  async function exportZip() {
    const files = await buildExportFiles();
    const total = files.reduce((n, f) => n + (f.data ? f.data.length : 0), 0);
    // 导出预设：服务端 / 客户端 / SlotConfig 分别开关，记住上次选择
    let preset = { server: true, client: true, slot: true };
    try {
      const saved = JSON.parse(localStorage.getItem('dc.exportPreset') || 'null');
      if (saved && typeof saved === 'object') preset = Object.assign(preset, saved);
    } catch (e) { /* ignore */ }
    const savePreset = () => { try { localStorage.setItem('dc.exportPreset', JSON.stringify(preset)); } catch (e) { /* ignore */ } };

    // 按「项目/服务端」「项目/客户端」分组，方便看清会生成什么
    const groups = {};
    files.forEach((f) => {
      const parts = f.name.split('/');
      const g = parts.length > 2 ? parts.slice(0, 2).join('/') : '（根目录）';
      if (!groups[g]) groups[g] = [];
      groups[g].push(f);
    });

    DC.modal.open({
      title: '打包导出 · ' + files.length + ' 个文件，' + fmtSize(total),
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('ZIP 内已按「服务端 / 客户端」分好：服务端拷进 plugins/DragonCore/，客户端 DragonCore 拷进材质包。确认无误再下载。'));
        const pre = document.createElement('div');
        pre.className = 'btn-toggle-group';
        pre.style.marginBottom = '8px';
        [['server', '服务端 Gui'], ['client', '客户端材质'], ['slot', 'SlotConfig']].forEach(([k, n]) => {
          const lb = document.createElement('label');
          lb.style.cssText = 'display:flex;align-items:center;gap:4px;font-size:10.5px;color:var(--text-dim);cursor:pointer;padding:0 6px;border:1px solid var(--line);border-radius:4px;height:24px';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = !!preset[k];
          cb.style.accentColor = 'var(--accent)';
          cb.onchange = () => { preset[k] = cb.checked; savePreset(); };
          lb.appendChild(cb);
          lb.appendChild(document.createTextNode(n));
          pre.appendChild(lb);
        });
        body.appendChild(pre);
        const wrap = document.createElement('div');
        wrap.className = 'zip-tree';
        Object.keys(groups).forEach((g) => {
          const head = document.createElement('div');
          head.className = 'zip-dir';
          const gs = groups[g].reduce((n, f) => n + (f.data ? f.data.length : 0), 0);
          head.innerHTML = '<b>' + esc(g) + '</b> <span>' + groups[g].length + ' 个 · ' + fmtSize(gs) + '</span>';
          wrap.appendChild(head);
          groups[g].forEach((f) => {
            const row = document.createElement('div');
            row.className = 'zip-file';
            const nm = f.name.split('/').pop();
            row.innerHTML = '<span class="zf-n">' + esc(nm) + '</span><span class="zf-s">' + fmtSize(f.data ? f.data.length : 0) + '</span>';
            wrap.appendChild(row);
          });
        });
        body.appendChild(wrap);
        body.appendChild(DC.modal.hint('Gui/*.yml 放服务端 DragonCore/Gui/；SlotConfig.yml 要合并而不是覆盖；材质/* 放客户端材质包同名目录。'));
      },
      footer: (foot) => {
        const cancel = document.createElement('button');
        cancel.className = 'btn';
        cancel.textContent = '取消';
        cancel.onclick = () => DC.modal.close();
        const go = document.createElement('button');
        go.className = 'btn primary';
        go.textContent = '下载 ZIP';
        go.onclick = () => {
          try {
            const picked = files.filter((f) => {
              if (f.name.indexOf('/服务端/Gui/') >= 0) return preset.server;
              if (f.name.indexOf('/服务端/SlotConfig') >= 0) return preset.slot;
              if (f.name.indexOf('/客户端/') >= 0) return preset.client;
              return true;
            });
            if (!picked.length) { DC.toast('当前预设没有勾选任何文件', 'err'); return; }
            const blob = makeZip(picked);
            download('DragonCore-GUI-' + new Date().toISOString().slice(0, 10) + '.zip', blob);
            DC.modal.close();
            DC.toast('打包完成，共 ' + picked.length + ' 个文件', 'ok');
          } catch (e) {
            DC.toast('打包失败：' + e.message, 'err');
          }
        };
        foot.appendChild(cancel);
        foot.appendChild(go);
      }
    });
  }

  function openCodeDialog() {
    const d = store.doc();
    const displayName = d.match === 'custom' ? (d.matchCustom || d.name) : d.name;
    // /core opengui 和 方法.打开GUI/HUD 用的是 Gui 文件名（不带 .yml），不是 match
    const fileName = String(d.name || '').replace(/\.ya?ml$/i, '');
    const name = String(fileName || '').replace(/'/g, "\\'");
    const isHud = d.match === 'hud';
    const isBuiltin = d.match === 'GuiInventory' || d.match === 'GuiIngameMenu';
    const lines = [];
    lines.push('# 本界面 match');
    lines.push('match: "' + (d.match === 'custom' ? displayName : d.match) + '"');
    lines.push('');
    if (isHud) {
      lines.push('# 服务端指令（控制台 / 命令方块 / OP）');
      lines.push('/core openhud <玩家> ' + name);
      lines.push('');
      lines.push('# DragonCore 表达式（actions / Functions / 物品动作 / 按键动作）');
      lines.push("方法.打开HUD('" + name + "')");
      lines.push("方法.关闭HUD('" + name + "')");
      lines.push('');
      lines.push('# 说明');
      lines.push('HUD 界面在客户端加载后会自动显示；/core openhud 用于手动打开。');
    } else if (isBuiltin) {
      lines.push('# 原版界面替换：不需要打开指令');
      lines.push(d.match === 'GuiInventory' ? '玩家按 E 打开背包' : '玩家按 ESC 打开菜单');
      lines.push('');
      lines.push('# DragonCore 表达式（如需在动作里主动打开）');
      lines.push("方法.打开GUI('" + name + "')");
    } else {
      lines.push('# 服务端指令（控制台 / 命令方块 / OP）');
      lines.push('/core opengui <玩家> ' + name);
      lines.push('');
      lines.push('# DragonCore 表达式（actions / Functions / 物品动作 / 按键动作）');
      lines.push("方法.打开GUI('" + name + "')");
      lines.push('方法.关闭界面');
      lines.push('');
      lines.push('# 说明');
      lines.push('opengui / 打开GUI 的参数是 Gui 文件名（不带 .yml），不是 match。');
      lines.push('如果 match 填的是箱子界面名或正则，打开对应容器时会自动替换，不需要 opengui。');
      lines.push('物品 lore 只是显示文本，不能执行代码；请写在物品动作 / 按键动作 / Functions 里。');
    }
    const text = lines.join('\n');
    DC.modal.open({
      title: '打开方式',
      body: (body) => {
        body.appendChild(DC.modal.hint(isHud
          ? 'HUD 用 /core openhud <玩家> <文件名> 打开；动作 / Functions 里用 方法.打开HUD。参数是文件名，不带 .yml。'
          : '服务端指令用 /core opengui <玩家> <文件名>；动作 / Functions 里用 方法.打开GUI。参数是文件名，不带 .yml，不是 match。'));
        const ta = document.createElement('textarea');
        ta.className = 'code';
        ta.style.height = '260px';
        ta.value = text;
        body.appendChild(ta);
      },
      footer: (foot) => {
        const b = document.createElement('button');
        b.className = 'btn primary';
        b.textContent = '复制';
        b.onclick = async () => { try { await navigator.clipboard.writeText(text); DC.toast('已复制', 'ok'); } catch (e) { DC.toast('复制失败', 'err'); } };
        foot.appendChild(b);
      }
    });
  }

  /* ---------------- 桌面 / 浏览器 双通道保存 ---------------- */
  // 文件名净化：非法字符替换，并去掉 .. 与首尾点，避免导出 ZIP 时出现目录穿越条目
  const safeName = (s) => {
    const n = String(s || '界面')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\.{2,}/g, '_')
      .replace(/^[.\s]+|[.\s]+$/g, '')
      .trim();
    return n || '界面';
  };

  async function saveYamlFile() {
    const d = store.doc();
    const text = YAML.stringify(docToYaml(d), { quote: true });
    const name = safeName(d.name) + '.yml';
    if (window.electronAPI) {
      const r = await window.electronAPI.saveFile({
        title: '保存界面配置',
        defaultPath: name,
        content: text,
        filters: [{ name: 'YAML 配置', extensions: ['yml', 'yaml'] }]
      });
      if (r.ok) {
        DC.toast('已保存：' + r.path, 'ok');
        showTextureHint(d);
      } else if (r.error) DC.toast('保存失败：' + r.error, 'err');
      return;
    }
    download(name, text, 'text/yaml;charset=utf-8');
    DC.toast('已下载 ' + name, 'ok');
    showTextureHint(d);
  }

  /* 只导出 yml 时提醒贴图位置：客户端材质包 DragonCore/ 下找不到图就会白屏 */
  function showTextureHint(d) {
    if (!d) return;
    const files = [];
    (d.comps || []).forEach((c) => {
      if (c.type !== 'texture') return;
      const v = c.p.texture;
      if (typeof v === 'string' && v && !isSolidColor(v) && !/方法\s*\./.test(v)) files.push(v);
    });
    if (!files.length) return;
    setTimeout(() => {
      DC.toast('贴图需放在客户端材质包 DragonCore/' + files[0] + '，否则游戏里会白屏；改完按 O+P 重载贴图', 'ok');
    }, 250);
  }

  /* ---------------- 项目文件（.dcproj v3 ZIP） ---------------- */
  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
      fr.onerror = reject;
      fr.readAsDataURL(blob);
    });
  }
  function bytesToDataUrl(bytes, mime) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return 'data:' + (mime || 'application/octet-stream') + ';base64,' + btoa(bin);
  }
  function mimeOf(name) {
    const e = String(name).toLowerCase().split('.').pop();
    return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2' }[e] || 'application/octet-stream';
  }

  function legacyToProject(o) {
    if (!o) throw new Error('工程数据为空');
    if (o.project && o.project.schema >= 3 && o.project.docs) return o.project;
    if (o.schema >= 3 && o.docs) return o;
    const src = o.project || {};
    const p = DC.projects.blankProject(src.name || '导入项目');
    p.desc = src.desc || '';
    if (src.settings) p.settings = Object.assign(p.settings, src.settings);
    p.constants = src.constants || [];
    p.theme = src.theme || [];
    p.fonts = src.fonts || [];
    p.sharedSlots = src.sharedSlots || {};
    p.funcLib = src.funcLib || [];
    p.textures = src.textures || [];
    p.docs = o.docs || {};
    p.order = (o.order || Object.keys(p.docs)).filter((id) => p.docs[id]);
    p.lastDocId = p.order.indexOf(o.active) >= 0 ? o.active : (p.order[0] || null);
    return p;
  }

  /* sink：桌面版流式写盘时逐条回调，不再把整个项目包拼进内存 */
  async function buildProjectFiles(p, assetOverride, sink) {
    const files = [];
    const enc = new TextEncoder();
    const put = async (f) => {
      if (typeof sink === 'function') await sink(f);
      else files.push(f);
    };
    const proj = JSON.parse(JSON.stringify(p));
    let assetItems;
    if (Array.isArray(assetOverride)) assetItems = assetOverride;
    else if (DC.prefs && DC.prefs.get('exportAssets') === false) assetItems = [];
    else {
      if (assets.ensureProject) await assets.ensureProject(p.id);
      assetItems = assets.listFor(p.id);
    }
    const manifest = {
      schema: 3,
      app: 'DragonCore UI Studio',
      appVersion: DC.VERSION || '',
      projectId: p.id,
      projectName: p.name,
      docCount: (p.order || []).length,
      assetCount: assetItems.length,
      exportedAt: new Date().toISOString()
    };
    await put({ name: 'manifest.json', data: enc.encode(JSON.stringify(manifest, null, 1)) });
    await put({ name: 'project.json', data: enc.encode(JSON.stringify({ schema: 3, project: proj }, null, 1)) });
    const failedAssets = [];
    for (const a of assetItems) {
      try {
        const path = safeAssetPath(a.path);
        if (!path) continue;
        const bytes = await dataUrlToBytes(a.dataUrl);
        await put({ name: '素材/' + path, data: bytes });
      } catch (e) { failedAssets.push(a.path); }
    }
    if (p.thumb && /^data:image\/png;base64,/.test(p.thumb)) {
      try { await put({ name: 'thumbnail.png', data: await dataUrlToBytes(p.thumb) }); } catch (e) {}
    }
    const L = [
      'DragonCore UI Studio 项目包',
      '项目：' + p.name,
      '配置文件：' + ((p.order || []).length) + ' 个',
      '素材：' + assetItems.length + ' 个',
      '',
      '导入方式：DragonCore UI Studio → 项目中心 → 打开 .dcproj',
      '导出到服务器：项目 → 导出项目 / 打包导出',
      '素材位置：客户端材质包 DragonCore/ 下保持相对路径',
      '',
      '生成时间：' + new Date().toLocaleString(),
      '（第三方非官方工具生成，插件本体版权归其作者）'
    ];
    if (failedAssets.length) {
      L.splice(4, 0, '素材读取失败 ' + failedAssets.length + ' 个（未写入本包）：' + failedAssets.join('、'));
    }
    await put({ name: 'README.txt', data: enc.encode(L.join('\n')) });
    return files;
  }

  async function exportProjectFile() {
    const p = DC.projects.active();
    if (!p) { DC.toast('先打开一个项目', 'err'); return; }
    await DC.projects.saveNow();
    try {
      const name = safeName(p.name) + '.dcproj';
      // 桌面版：逐个条目直接写盘，素材多时不会把整包 ZIP 拼进内存
      if (window.electronAPI && window.electronAPI.zipBegin) {
        const begin = await window.electronAPI.zipBegin({
          title: '导出项目',
          defaultPath: name,
          filters: [{ name: 'DragonCore UI Studio 项目', extensions: ['dcproj'] }]
        });
        if (!begin.ok) {
          if (begin.error) DC.toast('导出失败：' + begin.error, 'err');
          return;
        }
        let finished = false;
        try {
          await buildProjectFiles(p, null, async (f) => {
            const r = await window.electronAPI.zipAdd({ token: begin.token, name: f.name, data: f.data });
            if (!r || !r.ok) throw new Error((r && r.error) || '写入 ZIP 失败');
          });
          const end = await window.electronAPI.zipEnd({ token: begin.token });
          if (!end || !end.ok) throw new Error((end && end.error) || 'ZIP 收尾失败');
          finished = true;
          S.lastProject = end.path;
          DC.toast('项目已导出：' + end.path, 'ok');
        } catch (e) {
          if (!finished) {
            try { await window.electronAPI.zipAbort({ token: begin.token }); } catch (err) { /* ignore */ }
          }
          throw e;
        }
        return;
      }
      const files = await buildProjectFiles(p);
      const blob = makeZip(files);
      download(name, blob);
      DC.toast('项目已导出：' + name, 'ok');
    } catch (e) {
      DC.toast('导出失败：' + e.message, 'err');
    }
  }

  /* 同 ID 项目已存在时让用户选择：覆盖 / 另存副本 / 取消 */
  function askProjectOpenMode(name) {
    return new Promise((resolve) => {
      let done = false;
      const fin = (v) => { if (done) return; done = true; resolve(v); };
      DC.modal.open({
        title: '项目已存在',
        body: (body) => {
          body.appendChild(DC.modal.hint('本机已经有同 ID 的项目「' + name + '」。'));
          body.appendChild(DC.modal.hint('「覆盖现有项目」会替换它的配置文件和素材；「另存副本」会新建一个项目；按右上角关闭等于取消。'));
        },
        footer: (foot) => {
          const cancel = document.createElement('button');
          cancel.className = 'btn'; cancel.textContent = '取消';
          cancel.onclick = () => { DC.modal.close(); fin('cancel'); };
          const copy = document.createElement('button');
          copy.className = 'btn'; copy.textContent = '另存副本';
          // 先 resolve 再 close：onClose 会把未决状态当成「取消」
          copy.onclick = () => { fin('copy'); DC.modal.close(); };
          const over = document.createElement('button');
          over.className = 'btn primary'; over.textContent = '覆盖现有项目';
          over.onclick = () => { fin('overwrite'); DC.modal.close(); };
          foot.appendChild(cancel); foot.appendChild(copy); foot.appendChild(over);
        },
        onClose: () => fin('cancel')
      });
    });
  }

  async function importProjectFile(file) {
    if (!file) return null;
    let record = null;
    let assetItems = [];
    // 旧版 .dcproj 是 JSON，但扩展名同样是 .dcproj；按文件头判断而不是扩展名
    let head = new Uint8Array(0);
    try { head = new Uint8Array(await file.slice(0, 64).arrayBuffer()); } catch (e) { head = new Uint8Array(0); }
    let i = 0;
    while (i < head.length && (head[i] === 0x20 || head[i] === 0x09 || head[i] === 0x0a || head[i] === 0x0d)) i++;
    const jsonMagic = head[i] === 0x7b || head[i] === 0x5b;   // { 或 [
    const zipMagic = head[0] === 0x50 && head[1] === 0x4b;     // PK
    if (/\.json$/i.test(file.name) || jsonMagic) {
      const o = JSON.parse(await file.text());
      const ver = Number(o.schema || (o.project && o.project.schema) || 0);
      if (ver > 3) throw new Error('项目文件版本较新（schema ' + ver + '），请升级 DragonCore UI Studio');
      record = legacyToProject(o);
      assetItems = (Array.isArray(o.assets) ? o.assets : [])
        .map((a) => Object.assign({}, a, { path: safeAssetPath(a.path) }))
        .filter((a) => a.path);
    } else if (!zipMagic) {
      throw new Error('无法识别的项目文件（既不是 JSON 也不是 ZIP）');
    } else {
      const entries = await DC.library.readZip(file);
      let projectEntry = null;
      let manifest = null;
      for (const e of entries) {
        if (/(^|\/)project\.json$/i.test(e.name)) projectEntry = e;
        if (/(^|\/)manifest\.json$/i.test(e.name)) {
          try { manifest = JSON.parse(new TextDecoder().decode(e.data)); } catch (err) { manifest = null; }
        }
      }
      if (!projectEntry) throw new Error('项目包里没有 project.json');
      if (manifest && Number(manifest.schema) > 3) {
        throw new Error('项目包版本较新（schema ' + manifest.schema + '），请升级 DragonCore UI Studio');
      }
      const obj = JSON.parse(new TextDecoder().decode(projectEntry.data));
      if (Number(obj.schema) > 3) throw new Error('项目包版本较新（schema ' + obj.schema + '），请升级 DragonCore UI Studio');
      record = legacyToProject(obj.project ? obj : { docs: {}, project: obj });
      for (const e of entries) {
        if (/(^|\/)manifest\.json$/i.test(e.name) || /(^|\/)project\.json$/i.test(e.name) || /\/$/.test(e.name)) continue;
        if (!/^素材\//.test(e.name) && !/^assets\//.test(e.name)) continue;
        const path = safeAssetPath(e.name.replace(/^(素材|assets)\//, ''));
        if (!path || !/\.(png|jpe?g|gif|webp|ttf|otf|woff2?)$/i.test(path)) continue;
        const dataUrl = bytesToDataUrl(e.data, mimeOf(path));
        const font = assets.isFontName(path);
        let w = 0, h = 0;
        if (!font) { try { const sz = await assets.imageSize(dataUrl); w = sz.w; h = sz.h; } catch (err) {} }
        assetItems.push({ path, name: path.split('/').pop(), dataUrl, w, h, font, added: Date.now() });
      }
    }
    // 同 ID 项目已存在：覆盖 / 另存副本 / 取消
    let existing = null;
    if (record && record.id && DC.projects.get) {
      try { existing = await DC.projects.get(record.id); } catch (e) { existing = null; }
    }
    if (existing) {
      // 测试/自动化环境可通过 __DC_AUTO_PROJECT_MODE 直接指定 copy/overwrite/cancel
      const prefMode = (DC.prefs && DC.prefs.get('importMode')) || 'ask';
      const autoMode = window.__DC_AUTO_PROJECT_MODE || (prefMode !== 'ask' ? prefMode : '');
      const mode = autoMode || await askProjectOpenMode(existing.name || record.name || '未命名项目');
      if (mode === 'cancel') return null;
      if (mode === 'overwrite') {
        await DC.projects.replaceFromRecord(record.id, record, assetItems);
        await DC.projects.open(record.id);
        DC.launcher.showProject();
        DC.toast('已覆盖打开项目「' + existing.name + '」', 'ok');
        return DC.projects.active();
      }
      record.name = String(record.name || existing.name || '项目').replace(/\s*\(导入\)\s*$/, '') + ' (导入)';
    }
    const p = await DC.projects.importRecord(record, assetItems);
    await DC.projects.open(p.id);
    DC.launcher.showProject();
    DC.toast('已导入项目「' + p.name + '」', 'ok');
    return p;
  }

  /* 兼容旧入口：JSON 内容直接导入为新项目 */
  async function applyProjectObject(o, label) {
    const rec = legacyToProject(o);
    const p = await DC.projects.importRecord(rec, Array.isArray(o.assets) ? o.assets : []);
    await DC.projects.open(p.id);
    DC.launcher.showProject();
    DC.toast('已打开工程 ' + (label || p.name), 'ok');
    return true;
  }

  async function saveProject() {
    return exportProjectFile();
  }

  async function openProject() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.dcproj,.json';
    inp.onchange = async () => {
      const f = (inp.files || [])[0];
      if (!f) return;
      try { await importProjectFile(f); } catch (e) { DC.toast('打开失败：' + e.message, 'err'); }
    };
    inp.click();
  }

  /* ---------------- 快捷语法速查（供菜单调用） ---------------- */
  function quickHelp() {
    const text = [
      '【界面】match: GuiInventory / GuiIngameMenu / hud / 自定义名',
      '【坐标】x: 背包背景.x+138   y: (h-166)/2   屏幕居中: x: 方法.取屏幕宽度/2-宽度/2',
      '【文本】texts: "方法.合并文本(\'§6金币: \',方法.取变量(\'vault_eco_balance\'))"',
      '【槽位】identifier: container_0 ~ container_45（其它名字要写 SlotConfig.yml）',
      '【界面】/core opengui <玩家> <名字> 打开菜单；动作/Functions 里用 方法.打开GUI(\'名字\')',
      '【HUD】/core openhud <玩家> <名字>；动作/Functions 里用 方法.打开HUD(\'名字\')',
      '【变量】方法.取变量(\'papi\') 前必须先 方法.更新变量值(\'papi\')（写在 Functions.open）',
      '【循环】方法.延时(1000); 方法.异步执行方法(\'自己\')  ← 写在自定义函数里',
      '【动作】click click_left click_right enter leave wheel textChange create remove all',
      '【滚动】limitX/Y/Width/Height 裁剪 + min/maxDistance 拖动范围',
      '【动画】fscale fx fy frotatex/y/z（属性里直接写表达式，如 方法.取界面存活时间/700）'
    ].join('\n');
    DC.modal.open({
      title: '语法速查',
      body: (body) => {
        const ta = document.createElement('textarea');
        ta.className = 'code';
        ta.style.height = '260px';
        ta.value = text;
        body.appendChild(ta);
      }
    });
  }

  DC.io = {
    docToYaml, yamlToDoc, exportDialog, importDialog, exportZip, download,
    openCodeDialog, slotConfigYaml, makeZip, inferType, validate, lint, buildExportFiles, normVal, serverPayload,
    findAbsAnchors, usedTextures, usedAssetPaths, dataUrlToBytes, openHow, importDroppedFile,
    saveYamlFile, saveProject, openProject, applyProjectObject, quickHelp,
    buildProjectFiles, exportProjectFile, importProjectFile, legacyToProject, safeAssetPath,
    canvasWizardPrompt, importReport, analyzeCanvasNeed
  };
})();
