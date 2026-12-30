/* ===========================================================
   render.js — 画布渲染 + 表达式求值
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S, store = DC.store, schema = DC.schema, assets = DC.assets;

  const el = {};
  const nodes = new Map();   // compId -> {root, inner, sig}
  const valCache = new Map();
  const NUM_RE = /^-?\d*\.?\d+$/;
  const BOOT = Date.now();
  /* 玩家方法在编辑器里的仿真值（进游戏后为真实值） */
  const SIM_DEFAULTS = {
    '玩家血量': 16, '玩家最大血量': 20, '玩家饱食度': 20, '玩家氧气值': 300,
    '玩家经验': 0.5, '玩家等级': 7, '玩家手持槽': 0, '玩家护甲值': 0,
    '玩家是否飞行': 0, '玩家是否在水中': 0,
    '玩家坐标x': 0, '玩家坐标y': 64, '玩家坐标z': 0
  };

  /* 表达式仿真助手：数学方法（官方 wiki 数学页 27 个，pi 无参单独处理）+ 文本方法。
     evalNum 把 方法.abs(x) 改写成 __H.abs(x) 后交给编译函数求值，画布预览即可看到效果。 */
  const EXPR_HELPERS = {
    abs: Math.abs, cos: Math.cos, acos: Math.acos, sin: Math.sin, asin: Math.asin,
    atan: Math.atan, atan2: Math.atan2, ceil: Math.ceil,
    clamp: (x, lo, hi) => Math.min(Math.max(x, lo), hi),
    die_roll: (n, a, b) => { let s = 0; n = Math.max(0, Math.floor(n)); for (let i = 0; i < n; i++) s += a + Math.random() * (b - a); return s; },
    die_roll_integer: (n, a, b) => { let s = 0; n = Math.max(0, Math.floor(n)); for (let i = 0; i < n; i++) s += Math.floor(a + Math.random() * (b - a + 1)); return s; },
    exp: Math.exp,
    mod: (a, b) => (b === 0 ? 0 : ((a % b) + b) % b),
    floor: Math.floor,
    hermite_blend: (t) => t * t * (3 - 2 * t),
    lerp: (a, b, t) => a + (b - a) * t,
    lerp_rotate: (a, b, t) => { const d = ((b - a) % 360 + 540) % 360 - 180; return a + d * t; },
    ln: Math.log, max: Math.max, min: Math.min, pow: Math.pow,
    random: (a, b) => a + Math.random() * (b - a),
    random_integer: (a, b) => Math.floor(a + Math.random() * (b - a + 1)),
    round: Math.round, sqrt: Math.sqrt, trunc: Math.trunc,
    toInt: (x) => Math.trunc(Number(x) || 0),
    textLen: (s) => String(s === undefined || s === null ? '' : s).length
  };
  const MATH_NAMES = ['die_roll_integer', 'random_integer', 'hermite_blend', 'lerp_rotate', 'die_roll',
    'atan2', 'acos', 'asin', 'atan', 'ceil', 'clamp', 'exp', 'floor', 'lerp', 'max', 'min', 'mod',
    'pow', 'random', 'round', 'sqrt', 'trunc', 'abs', 'cos', 'sin', 'ln'];
  const MATH_CALL_RE = new RegExp('方法\\s*\\.\\s*(' + MATH_NAMES.join('|') + ')\\b', 'g');

  function $(id) { return document.getElementById(id); }

  /* ---------------- 表达式求值 ---------------- */
  function canvasW() {
    if (!S.exporting && S.guiSim) return Math.max(1, Math.round(S.guiSim.screenW / S.guiSim.scale));
    if (!S.exporting && S.previewRes && S.previewRes.w > 0) return S.previewRes.w;
    const d = store.doc(); return d ? d.canvas.w : 480;
  }
  function canvasH() {
    if (!S.exporting && S.guiSim) return Math.max(1, Math.round(S.guiSim.screenH / S.guiSim.scale));
    if (!S.exporting && S.previewRes && S.previewRes.h > 0) return S.previewRes.h;
    const d = store.doc(); return d ? d.canvas.h : 270;
  }
  function frameW() {
    if (!S.exporting && S.guiSim) return S.guiSim.screenW;
    return canvasW();
  }
  function frameH() {
    if (!S.exporting && S.guiSim) return S.guiSim.screenH;
    return canvasH();
  }
  /* scale 锚点：反编译 DragonCore 2.6.2.9 客户端 LabelComponent.render 确认
     glTranslate(x, y) 之后才 glScale(scale)，即左上角锚点。默认按左上角，与游戏一致；只影响编辑器预览。 */
  function scaleAtTopLeft() {
    return !!(DC.prefs && DC.prefs.get('scaleAnchor') === 'topleft');
  }
  function isCenterLabel(c) {
    const v = c && c.p && c.p.center;
    return !!(c && c.type === 'label' && (v === true || v === 'true'));
  }

  function compVal(name, prop, depth) {
    const key = name + '|' + prop;
    if (valCache.has(key)) return valCache.get(key);
    const dflt = (prop === 'scale' || prop === 'alpha') ? 1 : 0;
    if (depth > 8) return dflt;
    const c = store.byName(name);
    let v = 0;
    if (!c) v = 0;
    else if (prop === 'distanceX' || prop === 'distanceY') {
      const sk = c.id + '|' + prop;
      v = S.scroll && typeof S.scroll[sk] === 'number' ? S.scroll[sk] : evalNum(c.p[prop], depth + 1, 0);
    } else {
      const raw = c.p[prop];
      if (raw === undefined || raw === '') v = (prop === 'scale' || prop === 'alpha') ? 1 : 0;
      else v = evalNum(raw, depth + 1, 0);
    }
    /* 求值期间遇过「待定」（未知变量/方法）就不缓存：缓存命中不会置位解析标志，
       会让同帧里先后引用同一待定组件的组件角标不一致 */
    if (!evalUnresolved) valCache.set(key, v);
    return v;
  }

  /* 组件引用改写：只处理字符串字面量之外的部分，避免把 '文本.x' 这类引号内容改坏 */
  const COMP_REF_RE = /([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\.(x|y|width|height|scale|alpha|distanceX|distanceY)\b/g;
  const compRefRepl = (m, n, p) => '__C(' + JSON.stringify(n) + ',' + JSON.stringify(p) + ')';
  function rewriteCompRefs(s) {
    let out = '';
    let i = 0;
    let start = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch !== "'" && ch !== '"') { i++; continue; }
      out += s.slice(start, i).replace(COMP_REF_RE, compRefRepl);
      let j = i + 1;
      while (j < s.length) {
        if (s[j] === '\\') { j += 2; continue; }
        if (s[j] === ch) break;
        j++;
      }
      const end = Math.min(j + 1, s.length);
      out += s.slice(i, end);
      i = end;
      start = end;
    }
    return out + s.slice(start).replace(COMP_REF_RE, compRefRepl);
  }

  /* 求值期间是否遇到「无法解析」的量（未知方法/无模拟值的变量/语法非法）。
     layoutOf 用 evalNumCheck 把它转成「坐标待定」标记，画布上不再静默落到 0。 */
  let evalUnresolved = false;

  /* 预览变量：当前会话 simMock 优先；按界面持久化的预览默认值（DC.prefs.previewVarsByDoc）兜底。
     dc_preview_state 设置后重启编辑器仍能展示预览值，不写入项目 YML。 */
  function previewStoreMap() {
    try { const v = DC.prefs && DC.prefs.get ? DC.prefs.get('previewVarsByDoc') : null; return v && typeof v === 'object' ? v : null; } catch (e) { return null; }
  }
  function activePreviewMock() {
    try {
      if (S.simMock && (!S._previewMockDoc || S._previewMockDoc === S.active)) return S.simMock;
      const m = previewStoreMap();
      return m && S.active && m[S.active] ? m[S.active] : null;
    } catch (e) { return null; }
  }
  function previewVar(name) {
    const m = activePreviewMock();
    return m && m.vars && m.vars[name] !== undefined ? m.vars[name] : undefined;
  }
  function previewPlayer(name) {
    const m = activePreviewMock();
    return m && m.player && m.player[name] !== undefined ? m.player[name] : undefined;
  }

  /* 引号外替换：只改写字符串字面量之外的部分，避免 '文本$xx' 被改坏 */
  function replaceOutsideQuotes(s, re, fn) {
    let out = '', start = 0, i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === "'" || ch === '"') {
        out += s.slice(start, i).replace(re, fn);
        let j = i + 1;
        while (j < s.length) {
          if (s[j] === '\\') { j += 2; continue; }
          if (s[j] === ch) break;
          j++;
        }
        const end = Math.min(j + 1, s.length);
        out += s.slice(i, end);
        i = end; start = end;
        continue;
      }
      i++;
    }
    return out + s.slice(start).replace(re, fn);
  }

  function evalNum(expr, depth, fallback) {
    depth = depth || 0;
    if (typeof expr === 'string' && expr.indexOf('{{') >= 0 && DC.project && DC.project.constExpand) {
      expr = DC.project.constExpand(expr, 'eval');
    }
    if (expr === undefined || expr === null || expr === '') return fallback === undefined ? 0 : fallback;
    if (typeof expr === 'number') return expr;
    const s0 = String(expr).trim();
    if (NUM_RE.test(s0)) return parseFloat(s0);
    if (depth > 8) { evalUnresolved = true; return 0; }

    let body = s0
      .replace(/co\|\s*方法/g, '方法')
      .replace(/[（]/g, '(').replace(/[）]/g, ')')
      .replace(/×/g, '*').replace(/÷/g, '/');
    body = rewriteCompRefs(body);

    // 屏幕函数（老 wiki「界面」页）：编辑器里用设计分辨率 w/h 代替游戏真实屏幕
    // 注意先替换「比例」再替换「宽度/高度」，否则前缀会被抢先吃掉
    body = body
      .replace(/方法\s*\.\s*取屏幕宽度比例\s*(\(\s*\))?/g, '(0.5)')
      .replace(/方法\s*\.\s*取屏幕高度比例\s*(\(\s*\))?/g, '(0.5)')
      .replace(/方法\s*\.\s*取屏幕宽度\s*(\(\s*\))?/g, '(w)')
      .replace(/方法\s*\.\s*取屏幕高度\s*(\(\s*\))?/g, '(h)')
      .replace(/方法\s*\.\s*取鼠标x\s*(\(\s*\))?/g, '(0)')
      .replace(/方法\s*\.\s*取鼠标y\s*(\(\s*\))?/g, '(0)')
      .replace(/方法\s*\.\s*取文本宽度\s*\(\s*(['"])([\s\S]*?)\1\s*\)/g,
        (m, q, t) => '(' + textPixelWidth(t) + ')');

    // 模拟数据：F5 模拟时把 方法.取变量('x') 换成 mock 数字，便于看条件/进度条
    body = body.replace(/方法\s*\.\s*取变量\(\s*['"]([^'"]+)['"]\s*\)/g, (m, name) => {
      const raw = previewVar(name);
      const v = raw === undefined || raw === null || raw === '' ? NaN : Number(raw);
      if (!Number.isFinite(v)) evalUnresolved = true;
      return Number.isFinite(v) ? '(' + v + ')' : m;
    });

    // 自定义变量：界面变量.xxx / 全局变量.xxx / 局部变量.xxx / $xxx（$ 是界面变量简写）。
    // F5 模拟优先用 mock 值；没有 mock 值时标记「待定」，位置类字段不再静默按 0 画。
    body = replaceOutsideQuotes(body, /(界面变量|全局变量|局部变量)\s*\.\s*([\w\u4e00-\u9fa5]+)|\$([\w\u4e00-\u9fa5]+)/g, (m, scope, name, short) => {
      const key = scope ? (scope + '.' + name) : ('界面变量.' + short);
      const raw = previewVar(key);
      const v = raw === undefined || raw === null || raw === '' ? NaN : Number(raw);
      if (Number.isFinite(v)) return '(' + v + ')';
      evalUnresolved = true;
      return '0';
    });

    // 常用玩家方法按典型值仿真（血 16/20）；F5 模拟时优先用 mock 数据
    body = body.replace(
      /方法\s*\.\s*(取当前时间|取界面存活时间|玩家血量|玩家最大血量|玩家饱食度|玩家氧气值|玩家经验|玩家等级|玩家手持槽|玩家是否飞行|玩家是否在水中|玩家坐标x|玩家坐标y|玩家坐标z|玩家护甲值)\s*(\(\s*\))?/g,
      (m, name) => {
        if (name === '取当前时间') return '(' + Date.now() + ')';
        if (name === '取界面存活时间') {
          if (typeof S.animClock === 'number') return '(' + S.animClock + ')';
          return '(' + Math.max(0, Date.now() - BOOT) + ')';
        }
        const mock = previewPlayer(name);
        if (mock !== undefined && mock !== null && mock !== '' && Number.isFinite(Number(mock))) return '(' + Number(mock) + ')';
        return '(' + (SIM_DEFAULTS[name] !== undefined ? SIM_DEFAULTS[name] : 0) + ')';
      });

    // 数学方法（27 个）：方法.abs(x) → __H.abs(x)，嵌套调用各自改写前缀即可；pi 无参直接取 Math.PI
    body = body.replace(/方法\s*\.\s*pi\s*(\(\s*\))?/g, '(PI)');
    body = body.replace(MATH_CALL_RE, (m, name) => '__H.' + name);
    // 文本方法仿真：到整数 / 取文本长度（其余文本方法仍走兜底）
    body = body
      .replace(/方法\s*\.\s*到整数/g, '__H.toInt')
      .replace(/方法\s*\.\s*取文本长度/g, '__H.textLen');

    // 其余含「方法.xxx」的表达式编辑器无法求值，用兜底值（alpha/scale 应为 1，坐标应为 0）
    if (/方法\s*\./.test(body)) { evalUnresolved = true; return fallback === undefined ? 0 : fallback; }
    try {
      const f = getCompiled(body);
      const v = f(canvasW(), canvasH(), (n, p) => compVal(n, p, depth + 1), EXPR_HELPERS);
      if (typeof v === 'boolean') return v ? 1 : 0;
      if (!Number.isFinite(v)) { evalUnresolved = true; return fallback === undefined ? 0 : fallback; }
      return v;
    } catch (e) { evalUnresolved = true; return fallback === undefined ? 0 : fallback; }
  }

  /* 带解析状态求值：给 layoutOf 用，未解析时画布标记「待定」 */
  function evalNumCheck(expr, fallback) {
    evalUnresolved = false;
    const v = evalNum(expr, 0, fallback);
    return { v, ok: !evalUnresolved && Number.isFinite(v) };
  }

  /* 表达式只允许数学/三元/比较/字符串和内部占位符，禁止访问 window/constructor 等，
     防止导入恶意 yml 后通过 new Function 执行任意脚本 */
  const SAFE_IDENTS = new Set(['__C', '__H', 'PI', 'w', 'h', 'true', 'false', 'Infinity', 'NaN']);
  Object.keys(EXPR_HELPERS).forEach((k) => SAFE_IDENTS.add(k));
  Object.getOwnPropertyNames(Math).forEach((k) => SAFE_IDENTS.add(k));

  function isSafeBody(body) {
    let s = String(body || '');
    try {
      s = s.replace(/'(?:[^'\\]|\\.)*'/g, "''").replace(/"(?:[^"\\]|\\.)*"/g, '""');
    } catch (e) { return false; }
    if (/[;{}\[\]`\\]/.test(s)) return false;
    if (/=>|\/\*|\/\//.test(s)) return false;
    // 排除单等号赋值（== / <= / >= / != 不算）
    if (/(^|[^=!<>])=([^=]|$)/.test(s)) return false;
    const ids = s.match(/[A-Za-z_$][\w$]*/g) || [];
    return ids.every((id) => SAFE_IDENTS.has(id));
  }

  /* 编译缓存：同一表达式文本只 new Function 一次（拖拽 / 每帧重绘的最大热点） */
  const fnCache = new Map();
  function getCompiled(body) {
    let f = fnCache.get(body);
    if (!f) {
      if (!isSafeBody(body)) throw new Error('表达式包含不允许的内容');
      if (fnCache.size > 600) fnCache.delete(fnCache.keys().next().value);
      f = new Function('w', 'h', '__C', '__H', 'with(Math){return (' + body + ')}');
      fnCache.set(body, f);
    }
    return f;
  }

  function isExpr(v) {
    if (v === undefined || v === null) return false;
    const s = String(v).trim();
    return s !== '' && !NUM_RE.test(s);
  }

  /* MC 默认字体近似宽度：中文全角约 9px，其余约 6px（取文本宽度的编辑器预估值） */
  function textPixelWidth(t) {
    let w = 0;
    for (const ch of String(t)) {
      if (/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFF60\u3000-\u303F]/.test(ch)) w += 9;
      else w += 6;
    }
    return w;
  }

  /* ---------- 拖拽时智能改写表达式末尾偏移 ----------
     屏幕锚定公式（取屏幕宽度/高度）识别出固定结构，拖拽只改写其中的偏移量，
     不追加新尾巴。表达式里存的是带符号的偏移值，所有模式统一 +delta */
  const ANCHOR_PATTERNS = [
    { re: /^(方法\.取屏幕宽度\/2-[^(]*?\.width(?:\*\(?[^)]*\)?)?\/2)((?:[+-]\d*\.?\d+)?)$/, center: true },
    { re: /^(方法\.取屏幕宽度-[^(]*?\.width(?:\*\(?[^)]*\)?)?)((?:[+-]\d*\.?\d+)?)$/, center: false },
    { re: /^(方法\.取屏幕高度\/2-[^(]*?\.height(?:\*\(?[^)]*\)?)?\/2)((?:[+-]\d*\.?\d+)?)$/, center: true },
    { re: /^(方法\.取屏幕高度-[^(]*?\.height(?:\*\(?[^)]*\)?)?)((?:[+-]\d*\.?\d+)?)$/, center: false }
  ];
  function rewriteAnchor(expr, delta) {
    for (const p of ANCHOR_PATTERNS) {
      const m = p.re.exec(expr);
      if (!m) continue;
      const off = (m[2] ? parseFloat(m[2]) : 0) + delta;
      return m[1] + (off ? (off > 0 ? '+' : '-') + Math.abs(Math.round(off * 100) / 100) : '');
    }
    return null;
  }

  /* 解析锚定公式 → { center, off }；非锚定公式返回 null（拖拽 badge 显示距离用） */
  function parseAnchorOff(expr, axis) {
    const s = String(expr || '').trim();
    for (const p of ANCHOR_PATTERNS) {
      const m = p.re.exec(s);
      if (!m) continue;
      const isW = p.re.source.indexOf('宽度') >= 0;
      if ((axis === 'x') !== isW) continue;
      return { center: !!p.center, off: m[2] ? parseFloat(m[2]) : 0 };
    }
    return null;
  }

  /* 拖拽中让依赖表达式实时生效：清引用值缓存 */
  function invalidateValCache() { valCache.clear(); }

  function shiftExpr(expr, delta, axis) {
    const s = String(expr === undefined || expr === '' ? 0 : expr).trim();
    if (NUM_RE.test(s)) return round(parseFloat(s) + delta);
    if (axis === 'x' || axis === 'y') {
      const a = rewriteAnchor(s, delta);
      if (a !== null) return a;
    }
    // xxx+12 / xxx-3：符号要参与运算（-88 拖 +50 应变成 -38，不能加成 -138）
    const m = s.match(/^([\s\S]*?)([+-])\s*(\d*\.?\d+)\s*$/);
    if (m) {
      const signed = parseFloat(m[2] + m[3]) + delta;
      return m[1] + (signed >= 0 ? '+' : '-') + round(Math.abs(signed));
    }
    // xxx+（表达式以 +/- 结尾，补上本次增量）
    const m2 = s.match(/^([\s\S]*?)([+-])\s*$/);
    if (m2) return m2[1] + (delta >= 0 ? '+' : '-') + round(Math.abs(delta));
    // 纯表达式（背包背景.x / (w-166)/2）：追加偏移，保持联动
    if (Math.abs(delta) < 0.005) return s;
    return s + (delta >= 0 ? '+' : '-') + round(Math.abs(delta));
  }
  function round(n) {
    const r = Math.round(n * 100) / 100;
    return String(r);
  }

  /* ---------------- 颜色 / 文本 ---------------- */
  function cssColor(v, fallback) {
    if (!v) return fallback || null;
    const p = String(v).split(',').map((x) => parseFloat(x));
    if (p.length >= 3 && p.every((x) => Number.isFinite(x))) {
      const a = p.length > 3 ? Math.max(0, Math.min(1, p[3] / 255)) : 1;
      return `rgba(${p[0]},${p[1]},${p[2]},${a})`;
    }
    return fallback || null;
  }

  function displayText(raw) {
    let s = String(raw === undefined || raw === null ? '' : raw).replace(/co\|\s*方法/g, '方法');
    // 合并文本 / 合并加入文本：参数可以是字面量、数字、{变量} 或嵌套的 方法.取变量('x') / 玩家数值方法
    s = s.replace(/方法\s*\.\s*(合并文本|合并加入文本)\s*\(((?:[^()]|\([^()]*\))*)\)/g, (m, fn, args) => {
      const vals = [];
      let i = 0;
      const n = args.length;
      const skipWs = () => { while (i < n && /\s/.test(args[i])) i++; };
      const preview = (name) => {
        const v = previewVar(name);
        return v !== undefined && v !== null && v !== '' ? String(v) : '{' + name + '}';
      };
      while (i < n) {
        skipWs();
        if (i >= n) break;
        const ch = args[i];
        if (ch === "'" || ch === '"') {
          let j = i + 1, buf = '';
          while (j < n && args[j] !== ch) { buf += args[j]; j++; }
          if (j >= n) return m;
          vals.push(buf); i = j + 1;
        } else if (ch === '{') {
          let j = i + 1;
          while (j < n && args[j] !== '}') j++;
          if (j >= n) return m;
          vals.push(preview(args.slice(i + 1, j))); i = j + 1;
        } else if (/[-\d.]/.test(ch)) {
          let j = i;
          while (j < n && /[-\d.]/.test(args[j])) j++;
          vals.push(args.slice(i, j)); i = j;
        } else if (args.slice(i).startsWith('方法')) {
          const sub = args.slice(i).match(/^方法\s*\.\s*([A-Za-z_\u4e00-\u9fa5]+)\s*(?:\(\s*(?:['"]([^'"]+)['"])?\s*\))?/);
          if (!sub) return m;
          const fnName = sub[1];
          let v;
          if (fnName === '取变量') v = previewVar(sub[2]);
          else if (fnName === '玩家名') v = previewPlayer('玩家名');
          else v = previewPlayer(fnName);
          vals.push(v !== undefined && v !== null && v !== '' ? String(v) : (fnName === '取变量' ? '{' + sub[2] + '}' : '{' + fnName + '}'));
          i += sub[0].length;
        } else {
          return m;
        }
        skipWs();
        if (i < n) { if (args[i] !== ',') return m; i++; }
      }
      if (!vals.length) return m;
      if (fn === '合并加入文本') { const sep = vals.shift(); return vals.join(sep); }
      return vals.join('');
    });
    // 单独的 取变量 / 玩家名 / 玩家数值方法
    s = s.replace(/方法\s*\.\s*取变量\(\s*['"]([^'"]+)['"]\s*\)/g, (m, name) => {
      const v = previewVar(name);
      return v !== undefined && v !== null && v !== '' ? String(v) : '{' + name + '}';
    });
    s = s.replace(/\{([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\}/g, (m, name) => {
      const v = previewVar(name);
      return v !== undefined && v !== null && v !== '' ? String(v) : m;
    });
    s = s.replace(/方法\s*\.\s*玩家名/g, () => {
      const n = previewPlayer('玩家名');
      return n !== undefined && n !== null && n !== '' ? String(n) : '{玩家名}';
    });
    s = s.replace(/方法\s*\.\s*(玩家血量|玩家最大血量|玩家饱食度|玩家氧气值|玩家经验|玩家等级|玩家护甲值)\s*(\(\s*\))?/g,
      (m, name) => {
        const v = previewPlayer(name);
        return v !== undefined && v !== null && v !== '' ? String(v) : m;
      });
    s = s.replace(/方法\s*\.\s*到整数\(\s*(-?\d+(?:\.\d+)?)\s*\)/g, (m, n) => String(Math.trunc(Number(n))));
    s = s.replace(/方法\s*\.\s*取文本长度\(\s*(['"])([\s\S]*?)\1\s*\)/g, (m, q, t) => String(String(t).length));
    // 嵌套方法调用从最内层开始折叠成占位符，避免画布上显示一长串公式
    for (let i = 0; i < 6; i++) {
      const next = s.replace(/方法\s*\.\s*[A-Za-z_\u4e00-\u9fa5]+\([^()]*\)/g, (m) => '⟨' + m.slice(0, m.indexOf('(')) + '⟩');
      if (next === s) break;
      s = next;
    }
    return s;
  }

  /* 把 § 颜色码转成 span；实现收口在 colorCodes.js（& 码兼容 / hex / strip / lint 共用） */
  function mcHtml(text, baseColor) {
    return (DC.colorCodes && DC.colorCodes.toHtml)
      ? DC.colorCodes.toHtml(text, baseColor)
      : String(text === undefined || text === null ? '' : text);
  }

  function textLines(v) {
    if (Array.isArray(v)) return v.map(displayText);
    if (v === undefined || v === null || v === '') return [];
    return String(v).split('\n').map(displayText);
  }

  /* ---------------- DOM ---------------- */
  function init() {
    el.stage = $('stage');
    el.layer = $('stage-layer');
    el.guides = $('stage-guides');
    el.bg = $('stage-bg');
    el.ref = $('stage-ref');
    el.holder = $('stage-holder');
    /* 素材库新增/替换/删除 → 画布内层重建（否则替换贴图后画布一直显示旧图） */
    try { DC.assets.onChange(() => { try { invalidateInner(); } catch (e) { /* ignore */ } }); } catch (e) { /* ignore */ }
    // 幽灵层：foreach 平铺预览，不参与交互
    el.ghost = $('stage-ghost');
    if (!el.ghost) {
      el.ghost = document.createElement('div');
      el.ghost.id = 'stage-ghost';
      el.ghost.className = 'stage-ghost';
      el.stage.appendChild(el.ghost);
    }
    // 滚动条层
    el.scrollbars = $('stage-scrollbars');
    if (!el.scrollbars) {
      el.scrollbars = document.createElement('div');
      el.scrollbars.id = 'stage-scrollbars';
      el.scrollbars.className = 'stage-scrollbars';
      el.stage.appendChild(el.scrollbars);
    }
  }

  /* ---------------- 自定义字体 ---------------- */
  const fontFaces = new Map();   // 路径 -> family
  const fontTried = new Set();
  function fontFamily(name) {
    if (!name) return null;
    const key = String(name);
    if (fontFaces.has(key)) return fontFaces.get(key);
    const fam = 'dcfont_' + key.replace(/[^\w]/g, '_');
    if (fontTried.has(key)) return fam;
    fontTried.add(key);
    fontFaces.set(key, fam);
    (async () => {
      try {
        const url = assets.url(key);
        if (!url) return;
        const face = new FontFace(fam, 'url("' + url + '")');
        await face.load();
        document.fonts.add(face);
        draw();
      } catch (e) { /* 字体坏了就当没设置 */ }
    })();
    return fam;
  }

  /* 解析九宫格四边："8" / "8,4" / "8,4,8,4" */
  function parseSlice(v) {
    if (v === undefined || v === null || v === '') return null;
    const p = String(v).split(/[,\s]+/).map((x) => parseFloat(x)).filter((x) => Number.isFinite(x) && x >= 0);
    if (!p.length) return null;
    if (p.length === 1) return { t: p[0], r: p[0], b: p[0], l: p[0] };
    if (p.length === 2) return { t: p[0], r: p[1], b: p[0], l: p[1] };
    if (p.length === 4) return { t: p[0], r: p[1], b: p[2], l: p[3] };
    return null;
  }

  function applyZoom() {
    const d = store.doc();
    if (!d) return;
    const cw = canvasW(), ch = canvasH();
    const gui = (!S.exporting && S.guiSim) ? S.guiSim.scale : 1;
    el.stage.style.width = cw + 'px';
    el.stage.style.height = ch + 'px';
    // GUI Scale 模拟：逻辑画布按 scale 放大，铺满显示器物理分辨率
    el.stage.style.transform = `scale(${S.zoom * gui})`;
    el.holder.style.width = frameW() * S.zoom + 'px';
    el.holder.style.height = frameH() * S.zoom + 'px';
    const zp = Math.round(S.zoom * gui * 100) + '%';
    const zl = $('zoom-label');
    if (zl) zl.textContent = zp;
    const sz = $('st-zoom');
    if (sz) { sz.textContent = zp; sz.title = '画布缩放 ' + zp + '：点击选择比例（Ctrl+0 适应窗口）'; }
  }

  /* C9 缩放到选中：放大并居中到选区整体包围盒 */
  function zoomToSel() {
    const ids = store.selected().map((c) => c.id);
    if (!ids.length) return false;
    const b = (() => {
      let bb = null;
      ids.forEach((id) => {
        const c = store.byId(id);
        if (!c) return;
        const r = visualBox(c);
        if (!bb) bb = { x: r.x, y: r.y, w: r.w, h: r.h };
        else {
          const x2 = Math.max(bb.x + bb.w, r.x + r.w), y2 = Math.max(bb.y + bb.h, r.y + r.h);
          bb.x = Math.min(bb.x, r.x); bb.y = Math.min(bb.y, r.y);
          bb.w = x2 - bb.x; bb.h = y2 - bb.y;
        }
      });
      return bb;
    })();
    if (!b) return false;
    const wrap = document.getElementById('canvas-scroll');
    if (!wrap) return false;
    const pad = 90;
    const z = Math.min(
      (wrap.clientWidth - pad * 2) / Math.max(8, b.w),
      (wrap.clientHeight - pad * 2) / Math.max(8, b.h)
    );
    S.zoom = Math.max(0.1, Math.min(4, +z.toFixed(2)));
    applyZoom();
    const first = document.querySelector('.comp[data-id="' + ids[0] + '"]');
    if (first && first.scrollIntoView) first.scrollIntoView({ block: 'center', inline: 'center' });
    return true;
  }

  /* 从 texture 字段里提取可打包的图片路径：
     - 普通路径：整段就是路径
     - 三元/拼接表达式：取引号里的路径（官方样例常写 (条件)?'a.png':'b.png'）
     变量名等非路径字符串会被过滤，避免把 vault_eco_balance 当贴图。 */
  function texturePaths(v) {
    const s = String(v === undefined || v === null ? '' : v).trim();
    if (!s) return [];
    const looksPath = (p) => /[\\/]|\.(png|jpe?g|gif|webp|bmp)$/i.test(p);
    const out = [], seen = {};
    const re = /(['"])([^'"]+)\1/g;
    let m;
    while ((m = re.exec(s))) {
      const p = m[2].trim();
      if (!p || seen[p] || !looksPath(p)) continue;
      seen[p] = 1;
      out.push(p);
    }
    if (!out.length && !/方法\s*\./.test(s)) out.push(s);
    return out;
  }

  function texturePreviewPath(v) {
    const list = texturePaths(v);
    if (!list.length) return String(v === undefined || v === null ? '' : v).trim();
    const hit = list.find((p) => !!assets.url(p));
    return hit || list[0];
  }

  function applyTextureCrop(d, p, path) {
    const rec = assets.get(path);
    const tw = evalNum(p.textureWidth, 0, 0);
    const th = evalNum(p.textureHeight, 0, 0);
    const u = evalNum(p.u, 0, 0);
    const v = evalNum(p.v, 0, 0);
    if (!(tw > 0 || th > 0 || u || v)) { d.style.backgroundSize = '100% 100%'; return; }
    const aw = (rec && rec.w) || tw || 0;
    const ah = (rec && rec.h) || th || 0;
    const sw = tw > 0 ? tw : aw;
    const sh = th > 0 ? th : ah;
    if (sw > 0 && sh > 0) {
      d.style.backgroundSize = sw + 'px ' + sh + 'px';
      d.style.backgroundPosition = (-u) + 'px ' + (-v) + 'px';
      d.style.backgroundRepeat = 'no-repeat';
    } else {
      d.style.backgroundSize = '100% 100%';
    }
  }

  /* 悬浮层：textureHovered 可以是贴图路径，也可以是纯色值（255,255,255,255），
     主贴图是贴图还是纯色都要挂这一层（鼠标移入切换） */
  function appendHoverLayer(inner, c) {
    const hovPath = texturePreviewPath(c.p.textureHovered);
    if (!hovPath) return;
    const hov = assets.isColor(hovPath) ? 'color:' + cssColor(hovPath, '') : assets.url(hovPath);
    if (!hov) return;
    const h = document.createElement('div');
    h.className = 'tx-img hover-layer';
    if (hov.indexOf('color:') === 0) h.style.background = hov.slice(6);
    else h.style.backgroundImage = `url("${hov}")`;
    h.style.opacity = '0';
    h.style.transition = 'opacity .12s';
    inner.appendChild(h);
    c._hoverEl = h;
  }

  function buildInner(c, inner) {
    const t = c.type;
    const p = c.p;
    inner.innerHTML = '';
    inner.__issue = '';   // V3 问题角标：组件内容有问题时记录一句话


    if (t === 'texture') {
      const tv = p.texture;
      const tpath = texturePreviewPath(tv);
      if (assets.isColor(tpath)) {
        const d = document.createElement('div');
        d.className = 'tx-color';
        d.style.background = cssColor(tpath, '#666');
        inner.appendChild(d);
        appendHoverLayer(inner, c);
      } else if (tpath) {
        const url = assets.url(tpath);
        if (url) {
          const d = document.createElement('div');
          d.className = 'tx-img';
          d.style.backgroundImage = `url("${url}")`;
          // 九宫格：用 border-image 真实呈现拉伸效果
          const sl = parseSlice(p.slice9);
          if (sl) {
            d.style.backgroundImage = 'none';
            d.style.borderStyle = 'solid';
            d.style.borderWidth = sl.t + 'px ' + sl.r + 'px ' + sl.b + 'px ' + sl.l + 'px';
            d.style.borderImage = `url("${url}") ${sl.t} ${sl.r} ${sl.b} ${sl.l} fill stretch`;
            d.style.boxSizing = 'border-box';
          } else {
            applyTextureCrop(d, p, tpath);
          }
          inner.appendChild(d);
          appendHoverLayer(inner, c);
        } else {
          const m = document.createElement('div');
          m.className = 'tx-missing';
          m.textContent = tpath;
          inner.appendChild(m);
          inner.__issue = '缺图：' + tpath + '（素材库里没有这张图，导出后游戏里是空白）';
        }
      }
      if (p.text) {
        const tx = document.createElement('div');
        tx.className = 'tx-text center';
        const col = cssColor(p.color, '#fff');
        tx.style.color = col;
        const tfam = fontFamily(p.font);
        if (tfam) tx.style.fontFamily = `"${tfam}", ui-monospace, monospace`;
        const lines = textLines(p.text);
        tx.innerHTML = mcHtml(lines.join('\n'), col);
        inner.appendChild(tx);
      }
    } else if (t === 'label') {
      const box = document.createElement('div');
      box.className = 'tx-text' + (p.center ? ' center' : '');
      box.style.color = cssColor(p.color, '#ffffff');
      if (p.shadow === false || p.shadow === 'false') box.style.textShadow = 'none';
      else box.style.textShadow = '1px 1px 0 rgba(0,0,0,.75)';
      const fam = fontFamily(p.font);
      if (fam) box.style.fontFamily = `"${fam}", ui-monospace, monospace`;
      // length = 换行宽度（像素），龙核里文字超过这个宽度会自动折行
      const lw = evalNum(p.length, 0, 0);
      if (lw > 0) {
        box.style.width = lw + 'px';
        box.style.whiteSpace = 'pre-wrap';
        box.style.wordBreak = 'break-word';
        box.style.lineHeight = '1.25';
        box.style.overflowWrap = 'anywhere';
      }
      const lines = textLines(p.texts);
      if (!lines.length) {
        box.innerHTML = '<span style="opacity:.35">空文本</span>';
        inner.__issue = '空文本（texts 没有内容，导出后游戏里不显示）';
      } else {
        const col = cssColor(p.color, '#ffffff');
        lines.forEach((ln) => {
          const d = document.createElement('div');
          d.innerHTML = ln === '' ? '&nbsp;' : mcHtml(ln, col);
          if (ln === '') d.style.height = '0.6em';
          box.appendChild(d);
        });
      }
      inner.appendChild(box);
    } else if (t === 'slot') {
      const id = p.identifier || '(未命名槽位)';
      const box = document.createElement('div');
      box.className = 'slot-vis';
      if (p.drawBackground === false || p.drawBackground === 'false') box.classList.add('no-bg');
      const sp = document.createElement('span');
      sp.textContent = String(id).replace(/^container_/, '#');
      box.appendChild(sp);
      inner.appendChild(box);
    } else if (t === 'textbox') {
      const box = document.createElement('div');
      box.className = 'textbox-vis';
      if (p.drawBackground === false || p.drawBackground === 'false') {
        box.style.background = 'transparent';
        box.style.borderColor = 'rgba(150,160,180,.35)';
      }
      box.textContent = p.text ? displayText(p.text) : '';
      inner.appendChild(box);
    } else if (t === 'entity') {
      const box = document.createElement('div');
      box.className = 'entity-vis';
      /* 小人按游戏实机比例画（约为框高的 52%，脚底贴地）：
         框是 yml 默认 w/h 的点击区，游戏里实际模型只有它的一半左右 */
      const fig = document.createElement('div');
      fig.style.cssText = 'position:absolute;left:0;right:0;bottom:5px;height:52%;display:flex;align-items:flex-end;justify-content:center';
      fig.innerHTML = `<svg viewBox="0 0 24 40" fill="none" stroke="rgba(140,190,255,.85)" stroke-width="1.4" style="height:100%">
        <circle cx="12" cy="6" r="4.2"/><path d="M12 10.5v13M12 14l-5 4M12 14l5 4M12 23.5l-4 10M12 23.5l4 10"/></svg>`;
      box.appendChild(fig);
      const tag = document.createElement('div');
      tag.style.cssText = 'position:absolute;bottom:2px;left:0;right:0;text-align:center;font-size:8px;color:#8fc0ff';
      tag.textContent = (p.entity || 'owner') + ' · 脚底';
      const base = document.createElement('div');
      base.style.cssText = 'position:absolute;left:8%;right:8%;bottom:0;border-top:1px dashed rgba(140,190,255,.7)';
      box.appendChild(base);
      box.appendChild(tag);
      inner.appendChild(box);
    } else if (t === 'hit') {
      const box = document.createElement('div');
      box.className = 'hit-vis';
      box.textContent = '热区';
      inner.appendChild(box);
    } else if (t === 'group') {
      const box = document.createElement('div');
      box.className = 'group-vis';
      inner.appendChild(box);
    } else if (t === 'foreach') {
      const box = document.createElement('div');
      box.className = 'group-vis foreach-vis';
      const kids = store.comps().filter((x) => x.parent === c.id);
      const times = Math.floor(evalNum(p.data, 0, 0)) || (String(p.data || '').trim() ? 1 : 0);
      const tag = document.createElement('div');
      tag.className = 'foreach-tag';
      tag.textContent = '⟳ ×' + (String(p.data || '').trim() || '?') + (kids.length ? ' · ' + kids.length + ' 个内部组件' : ' · 空');
      box.appendChild(tag);
      if (!kids.length) {
        const hint = document.createElement('div');
        hint.className = 'foreach-hint';
        hint.textContent = '把组件拖进这个框，或选中它后添加';
        box.appendChild(hint);
      } else if (times <= 1) {
        const hint = document.createElement('div');
        hint.className = 'foreach-hint';
        hint.textContent = '次数填 2 以上才能看到平铺效果';
        box.appendChild(hint);
      }
      inner.appendChild(box);
    } else if (t === 'import' || t === 'embed') {
      const box = document.createElement('div');
      box.className = 'group-vis embed-vis';
      const target = p.src ? store.docList().find((x) => x.name === p.src || x.id === p.src) : null;
      if (target && target.comps.length) {
        // 把目标界面的组件按缩略比例画进来，直观看到「引用了什么」
        const bw = target.canvas.w || 1, bh = target.canvas.h || 1;
        const mine = geomOf(c);
        const kx = mine.w / bw, ky = mine.h / bh;
        const k = Math.min(kx, ky);
        const offX = (mine.w - bw * k) / 2, offY = (mine.h - bh * k) / 2;
        box.style.overflow = 'hidden';
        box.style.background = 'rgba(20,30,32,.45)';
        target.comps.slice(0, 80).forEach((tc) => {
          if (tc.parent) return;
          const g = geomOf(tc);
          if (g.w <= 0 || g.h <= 0) return;
          const q = document.createElement('div');
          q.className = 'embed-mini';
          q.dataset.type = tc.type;
          q.style.left = (offX + g.x * k) + 'px';
          q.style.top = (offY + g.y * k) + 'px';
          q.style.width = Math.max(1, g.w * k) + 'px';
          q.style.height = Math.max(1, g.h * k) + 'px';
          box.appendChild(q);
        });
        const tag = document.createElement('div');
        tag.className = 'embed-tag';
        tag.textContent = '⇥ ' + target.name + ' · ' + target.comps.length + ' 组件';
        box.appendChild(tag);
      } else {
        const tag = document.createElement('div');
        tag.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;font-size:9px;color:#78dcc8;text-align:center;padding:2px';
        tag.textContent = p.src ? ('⇥ ' + p.src + '（未找到）') : '⇥ 未指定界面，在右侧填界面名';
        box.appendChild(tag);
      }
      inner.appendChild(box);
    }
  }

  function buildComp(c) {
    const root = document.createElement('div');
    root.className = 'comp';
    root.dataset.type = c.type;
    root.dataset.id = c.id;
    const inner = document.createElement('div');
    inner.className = 'comp-inner';
    root.appendChild(inner);

    const sel = document.createElement('div');
    sel.className = 'selbox';
    ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].forEach((h) => {
      const d = document.createElement('div');
      d.className = 'handle ' + h;
      d.dataset.handle = h;
      d.dataset.id = c.id;
      sel.appendChild(d);
    });
    root.appendChild(sel);

    const lab = document.createElement('div');
    lab.className = 'comp-label';
    root.appendChild(lab);

    const rec = { root, inner, sel, lab, sig: '' };
    nodes.set(c.id, rec);
    return rec;
  }

  /* 统一布局：返回视觉外框 + 原始宽高/缩放。
     ov 用于动画预览覆盖值，不写 c.p。 */
  function layoutOf(c, ov) {
    const p = c.p || {};
    const num = (k, fb) => (ov && ov[k] !== undefined ? ov[k] : evalNum(p[k], 0, fb));
    const cw = evalNumCheck(p.width, 0);
    const ch = evalNumCheck(p.height, 0);
    const w = cw.v, h = ch.v;
    let w2 = w, h2 = h;
    /* 官方公告栏这类 label 常写 width:0 height:0（不裁剪，按文字自然大小绘制）。
       编辑器给一个文本尺寸的最小框，否则文字会被 overflow:hidden 裁没、也选不中；
       只影响预览/选择框，不改 p，不影响导出。 */
    if (c.type === 'label' && (!(w2 > 0) || !(h2 > 0))) {
      const lines = textLines(p.texts);
      const estW = lines.length
        ? Math.max.apply(null, lines.map((l) => textPixelWidth(String(l).replace(/§./g, '')))) : 0;
      if (!(w2 > 0)) w2 = Math.min(600, Math.max(4, estW + 2));
      if (!(h2 > 0)) h2 = Math.max(10, (lines.length || 1) * 12);
    }
    let s = num('scale', 1);
    if (!Number.isFinite(s) || s < 0) s = 1;
    const px = evalNumCheck(p.x, 0);
    const py = evalNumCheck(p.y, 0);
    const x = px.v, y = py.v;
    const dw = w2 * s, dh = h2 * s;
    let left, top;
    if (c.type === 'entity') {
      // 实体 y 是脚底，模型向上生长；水平仍按中心缩放
      left = x - (dw - w2) / 2;
      top = y - dh;
    } else if (isCenterLabel(c)) {
      // 文本居中：x 是文字中心，不是宽度盒左边缘
      left = x - dw / 2;
      top = y - (dh - h2) / 2;
    } else if (scaleAtTopLeft()) {
      left = x;
      top = y;
    } else {
      left = x - (dw - w2) / 2;
      top = y - (dh - h2) / 2;
    }
    /* 表达式坐标求不出值（界面变量/未知方法等）→ 记录待定字段，画布亮角标，导入体检也统计 */
    const pend = [];
    if (ov && ov.x !== undefined) { /* 动画预览覆盖时不标 */ }
    else {
      if (!px.ok) pend.push('x');
      if (!py.ok) pend.push('y');
      if (!cw.ok) pend.push('宽');
      if (!ch.ok) pend.push('高');
    }
    return { left, top, dw, dh, w: w2, h: h2, s, x, y, pend };
  }

  function placeComp(c, rec) {
    /* scale 锚点：wiki 只写「缩放大小」未注明锚点，fscale 才明确写「中心缩放」。
       官方教程的槽位布局（x+15+2.5）与中心缩放几何一致，因此编辑器预览默认按中心缩放；
       设置页可切到「左上角」做对照。实机若发现锚点不同，只需切换这个偏好。 */
    const p = c.p;
    /* 预览模式动画覆盖值：不写回 c.p，导出/自动保存不受影响 */
    const ov = S.animPrev && S.animPrev[c.id];
    const L = layoutOf(c, ov);

    /* 表达式坐标待定：亮「?」角标（与缺图/空文本的「!」共用一套角标体系） */
    rec.inner.__pend = (L.pend && L.pend.length && !(ov && ov.x !== undefined))
      ? ('表达式坐标待定：' + L.pend.join('、') + '（画布按 0 估算，游戏内以运行为准；可在模拟里给变量填测试值）')
      : '';
    refreshIssueBadge(c, rec);

    /* v1.0.0 增量写入：样式值与上次相同就跳过 DOM 赋值（大项目拖拽/选中重绘更快） */
    const cache = rec.vcache || (rec.vcache = Object.create(null));
    const st = rec.root.style;
    /* 根节点与内层样式缓存必须分区，否则 scale=1 时根与内层 width/height 相同会跳过内层写入（组件不可见） */
    const setV = (obj, key, val) => {
      const ck = (obj === rec.inner.style ? 'inner:' : 'root:') + key;
      if (cache[ck] !== val) { cache[ck] = val; obj[key] = val; }
    };
    setV(st, 'left', L.left + 'px');
    setV(st, 'top', L.top + 'px');
    setV(st, 'width', L.dw + 'px');
    setV(st, 'height', L.dh + 'px');
    const num = (k, fb) => (ov && ov[k] !== undefined ? ov[k] : evalNum(p[k], 0, fb));
    const alpha = num('alpha', 1);
    setV(st, 'opacity', Number.isFinite(alpha) ? String(Math.max(0, Math.min(1, alpha))) : '1');

    setV(rec.inner.style, 'width', L.w + 'px');
    setV(rec.inner.style, 'height', L.h + 'px');

    /* f* 属性只影响绘制，不改变点击范围；scale 参与布局，fscale 只做视觉倍率 */
    let fs = num('fscale', 1);
    if (!Number.isFinite(fs) || fs < 0) fs = 1;
    const fx = num('fx', 0), fy = num('fy', 0);
    const frx = num('frotatex', 0), fry = num('frotatey', 0), frz = num('frotatez', 0);
    const total = L.s * fs;
    let tf = '';
    if (fx || fy) tf += `translate(${fx}px,${fy}px) `;
    if (frx || fry || frz) tf += `rotateX(${frx}deg) rotateY(${fry}deg) rotateZ(${frz}deg) `;
    if (total !== 1) tf += `scale(${total})`;
    setV(rec.inner.style, 'transform', tf);
    setV(st, 'perspective', (frx || fry) ? '800px' : '');

    if (cache.labName !== c.name) { cache.labName = c.name; rec.lab.textContent = c.name; }
    /* U5 画布顶行的组件名标签会伸出画布外：贴顶时翻到组件下方显示 */
    const flip = L.top < 14;
    if (cache.labFlip !== flip) { cache.labFlip = flip; rec.lab.classList.toggle('flip', flip); }

    /* 裁剪区（滚动视口）：limitX/Y/Width/Height 划出可见范围。
       内层被 scale 缩放，所以裁剪偏移要先除以 s 换算回内层坐标。 */
    const lw = evalNum(p.limitWidth, 0, 0);
    const lh = evalNum(p.limitHeight, 0, 0);
    if (lw > 0 && lh > 0) {
      const lx = evalNum(p.limitX, 0, 0);
      const ly = evalNum(p.limitY, 0, 0);
      const cs = L.s > 0 ? L.s : 1;
      const ix = Math.max(0, Math.min(L.w, (lx - L.left) / cs));
      const iy = Math.max(0, Math.min(L.h, (ly - L.top) / cs));
      const rt = Math.max(0, L.w - (ix + lw / cs));
      const bt = Math.max(0, L.h - (iy + lh / cs));
      rec.inner.style.clipPath = `inset(${iy}px ${rt}px ${bt}px ${ix}px)`;
      rec.root.classList.add('has-clip');
    } else if (rec.inner.style.clipPath) {
      rec.inner.style.clipPath = '';
      rec.root.classList.remove('has-clip');
    }

    const vis = p.visible;
    if (vis === false || vis === 'false') {
      const baseOp = parseFloat(st.opacity || '1');
      st.opacity = String(Math.min(Number.isFinite(baseOp) ? baseOp : 1, 1) * 0.25);
      rec.root.dataset.hidden = '1';
    } else {
      delete rec.root.dataset.hidden;
    }
    /* visible 也可以是动态表达式（例如签到状态：方法.取变量('...') == 3）。
       编辑器在模拟/预览变量下求值，0 视为隐藏；状态切换后 draw 会重新计算。 */
    let dynHidden = false;
    if (typeof vis === 'string' && vis && vis !== 'true' && vis !== 'false' && vis !== '1' && vis !== '0' && isExpr(vis)) {
      /* 没注入模拟变量时默认隐藏（fallback 0）：状态覆盖层等待实际值/预览值，不把多种状态叠在一起 */
      try { dynHidden = evalNum(vis, 1, 0) === 0; } catch (e) { dynHidden = true; }
    } else if (vis === 0) dynHidden = true;
    if (dynHidden) rec.root.dataset.dynHidden = '1'; else delete rec.root.dataset.dynHidden;
  }

  /* V3 问题角标：空文本 / 缺图（!）/ 表达式坐标待定（?），点击看说明 */
  function refreshIssueBadge(c, rec) {
    const issue = rec.inner.__issue || '';
    const pend = rec.inner.__pend || '';
    const msg = [issue, pend].filter(Boolean).join('；');
    const kind = pend && !issue ? '?' : '!';
    let b = rec.root.querySelector('.issue-badge');
    if (!msg) { if (b) b.remove(); return; }
    if (!b) {
      b = document.createElement('div');
      b.className = 'issue-badge';
      b.textContent = kind;
      b.onclick = (e) => {
        e.stopPropagation();
        if (DC.toast) DC.toast('「' + c.name + '」' + [rec.inner.__issue, rec.inner.__pend].filter(Boolean).join('；'), 'err');
      };
      rec.root.appendChild(b);
    }
    b.textContent = kind;
    b.classList.toggle('pend', kind === '?');
    b.title = '「' + c.name + '」' + msg;
  }

  function refreshInner(c, rec) {
    const sig = c.type + '|' + JSON.stringify(c.p) + '|' + c.name + '|' + canvasW() + 'x' + canvasH();
    if (rec.sig === sig) return;
    rec.sig = sig;
    buildInner(c, rec.inner);
    /* v1.0.0：顶层组件静态坐标完全落在画布外 → 问题角标提醒（表达式由运行时决定，不误报） */
    try {
      if (!c.parent && c.type !== 'group' && c.type !== 'foreach' && !(DC.isEditorOnly && DC.isEditorOnly(c.type))) {
        const g = geomOf(c);
        const d = store.doc();
        if (d && g && (g.x + g.w <= 0 || g.y + g.h <= 0 || g.x >= d.canvas.w || g.y >= d.canvas.h)) {
          rec.inner.__issue = (rec.inner.__issue ? rec.inner.__issue + '；' : '') + '超出画布范围（游戏里看不到）';
        }
      }
    } catch (e) { /* ignore */ }
    refreshIssueBadge(c, rec);
  }

  /* 素材库内容变化后调用：内层缓存（rec.sig）只随组件属性变化重建，
     图片更新/新入库不会自动重绘内容——清掉 sig 强制下一轮 buildInner 重建 */
  function invalidateInner() {
    try {
      nodes.forEach((rec) => { rec.sig = null; });
    } catch (e) { /* ignore */ }
    draw();
  }

  let rafPending = false;
  /* v1.0.0：同一帧内的多次重绘请求合并为一次（拖拽分组缩放等热路径用） */
  function scheduleDraw() {
    if (rafPending) return;
    rafPending = true;
    const run = () => {
      rafPending = false;
      try { draw(); } catch (e) { if (DC.diag && DC.diag.push) DC.diag.push('ui', '延迟重绘失败', e && e.stack); }
    };
    if (window.requestAnimationFrame) window.requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  function draw() {
    const d = store.doc();
    if (!d) return;
    const tDraw = (window.performance && performance.now) ? performance.now() : 0;
    applyZoom();

    if (el.bg) {
      el.bg.style.backgroundImage = d.bgAsset && assets.url(d.bgAsset) ? `url("${assets.url(d.bgAsset)}")` : '';
      el.bg.style.opacity = '1';
    }
    if (el.ref) {
      el.ref.style.backgroundImage = d.refAsset && assets.url(d.refAsset) ? `url("${assets.url(d.refAsset)}")` : '';
      el.ref.style.opacity = S.showRef ? String(S.refOpacity != null ? S.refOpacity : 0.55) : '0';
    }

    valCache.clear();
    const seen = new Set();
    const list = d.comps;

    list.forEach((c, i) => {
      seen.add(c.id);
      let rec = nodes.get(c.id);
      if (!rec) { rec = buildComp(c); el.layer.appendChild(rec.root); }
      else if (rec.root.parentNode !== el.layer) el.layer.appendChild(rec.root);
      refreshInner(c, rec);
      placeComp(c, rec);
      const vc = rec.vcache || (rec.vcache = Object.create(null));
      const zNow = String(i + 1);
      if (vc.z !== zNow) { vc.z = zNow; rec.root.style.zIndex = zNow; }
      const cls = rec.root.classList;
      const selOn = S.sel.includes(c.id);
      if (vc.cLocked !== !!c.locked) { vc.cLocked = !!c.locked; cls.toggle('is-locked', !!c.locked); }
      if (vc.cFrozen !== !!c.frozen) { vc.cFrozen = !!c.frozen; cls.toggle('is-frozen', !!c.frozen); }
      if (vc.cSel !== selOn) { vc.cSel = selOn; cls.toggle('selected', selOn); }
      const soloOn = S.sel.length === 1 && S.sel[0] === c.id;
      if (vc.cSolo !== soloOn) { vc.cSolo = soloOn; cls.toggle('solo', soloOn); }
      const gp = Array.isArray(S.groupPath) ? S.groupPath : [];
      const geOn = gp.includes(c.id);
      const gaOn = gp.length > 0 && gp[gp.length - 1] === c.id;
      if (vc.cGe !== geOn) { vc.cGe = geOn; cls.toggle('group-entered', geOn); }
      if (vc.cGa !== gaOn) { vc.cGa = gaOn; cls.toggle('group-active', gaOn); }
      const disp = (((S.preview || S.sim) && (c.p.visible === false || c.p.visible === 'false')) || rec.root.dataset.dynHidden === '1') ? 'none' : '';
      if (vc.disp !== disp) { vc.disp = disp; rec.root.style.display = disp; }
    });

    nodes.forEach((rec, id) => {
      if (!seen.has(id)) { rec.root.remove(); nodes.delete(id); }
    });

    drawGhosts(d);
    buildScrollbars(d);

    applyIndexText(d, nodes);

    el.stage.classList.toggle('show-grid', !!S.grid);
    el.stage.classList.toggle('multi-sel', S.sel.length > 1);
    document.body.classList.toggle('preview', !!S.preview);
    if (el.guides && !(DC.interact && DC.interact.isDragging && DC.interact.isDragging())) {
      el.guides.innerHTML = '';
    }
    if (tDraw && DC.diag && DC.diag.setRenderMs) {
      try { DC.diag.setRenderMs(performance.now() - tDraw); } catch (e) { /* ignore */ }
    }
  }

  /* foreach 的 {data}：数组 / 方法.分割('a,b') / 整数时给 0 开始的序号 */
  function foreachItem(c, i) {
    const raw = c && c.p ? c.p.data : undefined;
    if (Array.isArray(raw)) return raw[i];
    const s = String(raw === undefined || raw === null ? '' : raw).trim();
    const m = s.match(/^方法\s*\.\s*分割\(\s*(['"])([\s\S]*?)\1\s*\)$/);
    if (m) return m[2].split(',')[i];
    return i;
  }

  /* 把 foreach 内部组件的 {index} 在画布上显示成 0（真实那一份） */
  function applyIndexText(d, nodeMap) {
    const parents = new Map();
    d.comps.forEach((c) => { if (c.type === 'foreach') parents.set(c.id, c); });
    if (!parents.size) return;
    d.comps.forEach((k) => {
      if (!k.parent || !parents.has(k.parent)) return;
      const rec = nodeMap.get(k.id);
      if (!rec) return;
      const p = parents.get(k.parent);
      rec.inner.querySelectorAll('.tx-text').forEach((tx) => {
        if (tx.dataset.idxDone === '1') return;
        let hit = false;
        if (tx.textContent.indexOf('{index}') >= 0) {
          tx.textContent = tx.textContent.replace(/\{index\}/g, '0');
          hit = true;
        }
        if (tx.textContent.indexOf('{data}') >= 0) {
          tx.textContent = tx.textContent.replace(/\{data\}/g, String(foreachItem(p, 0)));
          hit = true;
        }
        if (hit) tx.dataset.idxDone = '1';
      });
    });
  }

  /* foreach 平铺预览：第 0 份是真实组件，其余克隆一份半透明摆在后面 */
  function drawGhosts(d) {
    if (!el.ghost) return;
    el.ghost.innerHTML = '';
    if (S.preview) return;

    d.comps.forEach((c) => {
      if (c.type !== 'foreach') return;
      if (c.p.visible === false || c.p.visible === 'false') return;
      const kids = d.comps.filter((x) => x.parent === c.id);
      if (!kids.length) return;
      const times = Math.floor(evalNum(c.p.data, 0, 0));
      if (!Number.isFinite(times) || times < 2) return;

      const fg = geomOf(c);
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      kids.forEach((k) => {
        const g = geomOf(k);
        minX = Math.min(minX, g.x); minY = Math.min(minY, g.y);
        maxX = Math.max(maxX, g.x + g.w); maxY = Math.max(maxY, g.y + g.h);
      });
      const cw = Math.max(1, maxX - minX);
      const chh = Math.max(1, maxY - minY);
      const cols = Math.max(1, Math.floor(fg.w / cw));
      const limit = Math.min(times, 24);

      // 每份都裁到重复器框内，避免预览溢出到框外面
      const wrap = document.createElement('div');
      wrap.className = 'ghost-wrap';
      wrap.style.left = fg.x + 'px';
      wrap.style.top = fg.y + 'px';
      wrap.style.width = fg.w + 'px';
      wrap.style.height = fg.h + 'px';
      // 第 0 份如果本身超出框，也要裁掉
      const clipSelf = (minX < fg.x - 1 || minY < fg.y - 1 || maxX > fg.x + fg.w + 1 || maxY > fg.y + fg.h + 1);
      if (clipSelf) wrap.classList.add('clip-self');

      for (let i = 1; i < limit; i++) {
        const ox = (i % cols) * cw;
        const oy = Math.floor(i / cols) * chh;
        if (oy >= fg.h) break;
        kids.forEach((k) => {
          const rec = nodes.get(k.id);
          if (!rec) return;
          const g = geomOf(k);
          const dw = g.w * g.s, dh = g.h * g.s;
          const baseL = g.x - (dw - g.w) / 2;
          const baseT = g.y - (dh - g.h) / 2;
          const clone = rec.root.cloneNode(true);
          clone.classList.remove('selected', 'solo', 'is-locked', 'is-frozen');
          clone.removeAttribute('data-id');
          const sb = clone.querySelector('.selbox');
          if (sb) sb.remove();
          const lb = clone.querySelector('.comp-label');
          if (lb) lb.remove();
          clone.style.left = (baseL + ox - fg.x) + 'px';
          clone.style.top = (baseT + oy - fg.y) + 'px';
          // 这一份的序号：把 {index}/{data} 换成真实数字，画布上就能看出循环效果
          if (i > 0) {
            clone.querySelectorAll('.tx-text').forEach((tx) => {
              if (tx.textContent.indexOf('{index}') >= 0) {
                tx.textContent = tx.textContent.replace(/\{index\}/g, String(i));
              }
              if (tx.textContent.indexOf('{data}') >= 0) {
                tx.textContent = tx.textContent.replace(/\{data\}/g, String(foreachItem(c, i)));
              }
            });
          }
          wrap.appendChild(clone);
        });
      }
      if (wrap.childNodes.length) el.ghost.appendChild(wrap);
    });
  }

  /* 滚动条：有 limit 区且设置了 min/maxDistance 的组件显示一根竖条 */
  function buildScrollbars(d) {
    if (!el.scrollbars) return;
    el.scrollbars.innerHTML = '';
    if (S.preview) return;

    d.comps.forEach((c) => {
      const lw = evalNum(c.p.limitWidth, 0, 0);
      const lh = evalNum(c.p.limitHeight, 0, 0);
      if (!(lw > 0 && lh > 0)) return;
      const maxD = evalNum(c.p.maxDistanceY, NaN, 0);
      const minD = evalNum(c.p.minDistanceY, NaN, 0);
      if (!Number.isFinite(maxD) || !Number.isFinite(minD) || maxD === minD) return;

      const b = visualBox(c);
      const dh = b.h;
      const top = b.y;
      const left = b.x + b.w + 3;

      const bar = document.createElement('div');
      bar.className = 'scrollbar-v';
      bar.style.left = left + 'px';
      bar.style.top = top + 'px';
      bar.style.height = dh + 'px';

      const thumb = document.createElement('div');
      thumb.className = 'scrollbar-thumb';
      // 滚动方向与 min/max 写法无关：distanceY 越大内容越靠下（未滚动），
      // 故 hi=滑块顶、lo=滑块底；min=0/max=-100 与 min=-100/max=0 预览一致。
      const lo = Math.min(minD, maxD), hi = Math.max(minD, maxD);
      const span = (hi - lo) + dh;
      const th = Math.max(14, dh * (dh / span));
      thumb.style.height = th + 'px';
      // 没拖动过就用组件自己的 distanceY，保证画布与滑块一致
      const cur = (S.scroll && typeof S.scroll[c.id + '|distanceY'] === 'number')
        ? S.scroll[c.id + '|distanceY']
        : evalNum(c.p.distanceY, 0, hi);
      const k = (hi - cur) / (hi - lo || 1);
      thumb.style.top = Math.max(0, Math.min(1, k)) * (dh - th) + 'px';
      bar.appendChild(thumb);

      thumb.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const startY = e.clientY;
        const startTop = parseFloat(thumb.style.top) || 0;
        const move = (ev) => {
          const dy = (ev.clientY - startY) / S.zoom;
          const t = Math.max(0, Math.min(1, (startTop + dy) / Math.max(1, dh - th)));
          S.scroll[c.id + '|distanceY'] = hi - t * (hi - lo);
          draw();
        };
        const up = () => {
          document.removeEventListener('pointermove', move);
          document.removeEventListener('pointerup', up);
        };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
      });

      el.scrollbars.appendChild(bar);
    });
  }

  let bboxEl = null;
  function refreshSelection() {
    nodes.forEach((rec, id) => rec.root.classList.toggle('selected', S.sel.includes(id)));
    refreshMultiBBox();
  }

  /* V1 多选整体包围盒：一个虚线框圈住所有选中组件 + 尺寸标注 */
  function refreshMultiBBox() {
    if (!bboxEl || !bboxEl.isConnected) {
      bboxEl = document.createElement('div');
      bboxEl.className = 'multi-bbox';
      const tag = document.createElement('span');
      tag.className = 'mbb-tag';
      bboxEl.appendChild(tag);
      if (el.layer) el.layer.appendChild(bboxEl);
    }
    if (!el.layer || S.sel.length < 2) { bboxEl.style.display = 'none'; return; }
    let bb = null;
    S.sel.forEach((id) => {
      const c = store.byId(id);
      if (!c) return;
      const r = visualBox(c);
      if (!bb) bb = { x: r.x, y: r.y, x2: r.x + r.w, y2: r.y + r.h };
      else {
        bb.x = Math.min(bb.x, r.x); bb.y = Math.min(bb.y, r.y);
        bb.x2 = Math.max(bb.x2, r.x + r.w); bb.y2 = Math.max(bb.y2, r.y + r.h);
      }
    });
    if (!bb) { bboxEl.style.display = 'none'; return; }
    bboxEl.style.display = 'block';
    bboxEl.style.left = bb.x + 'px';
    bboxEl.style.top = bb.y + 'px';
    bboxEl.style.width = (bb.x2 - bb.x) + 'px';
    bboxEl.style.height = (bb.y2 - bb.y) + 'px';
    bboxEl.querySelector('.mbb-tag').textContent = Math.round(bb.x2 - bb.x) + ' × ' + Math.round(bb.y2 - bb.y);
  }

  function geomOf(c) {
    const p = c.p;
    const w = evalNum(p.width, 0, 0), h = evalNum(p.height, 0, 0);
    let s = evalNum(p.scale, 0, 1); if (!s) s = 1;
    const x = evalNum(p.x, 0, 0);
    const y = evalNum(p.y, 0, 0);
    // 实体的 y 是脚底：选择框/参考线按向上生长的模型范围计算
    if (c.type === 'entity') {
      return { x: x - (w * s - w) / 2, y: y - h * s, w, h, s };
    }
    // 居中文本的 x 是文字中心：选择框按「中心 - 半宽」摆
    if (isCenterLabel(c)) return { x: x - w / 2, y, w, h, s };
    if (scaleAtTopLeft()) return { x, y, w, h, s, topleft: true };
    return { x, y, w, h, s };
  }

  /* 视觉外框（含 scale）：实体 y 是脚底；居中文本 x 是中心；其余尊重 scale 锚点偏好 */
  function visualBox(c) {
    const L = layoutOf(c);
    return { x: L.left, y: L.top, w: L.dw, h: L.dh };
  }

  DC.render = {
    init, draw, scheduleDraw, applyZoom, refreshSelection, geomOf, visualBox, layoutOf,
    evalNum, evalNumCheck, isExpr, shiftExpr, parseAnchorOff, invalidateValCache, cssColor, displayText, textLines, round, mcHtml,
    parseSlice, fontFamily, drawGhosts, texturePaths, texturePreviewPath, zoomToSel,
    nodes, canvasW, canvasH, frameW, frameH, invalidateInner
  };
})();
