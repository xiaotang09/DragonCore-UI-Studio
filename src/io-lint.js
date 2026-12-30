/* ===========================================================
   io-lint.js — 导出前内容校验 / 语法级自检
   独立 IIFE：先于 io.js 加载，公开 DC.ioLint；io.js 保持 DC.io 原 API。
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S, store = DC.store, schema = DC.schema, assets = DC.assets;
  const YAML = DC.YAML;

  /* 格式码写在方法表达式外面（§l方法.合并文本(...)§r）时，龙核会把 n/o/l/r 当成方法名报错。
     导出时自动剥离外层的 § 码，保证生成的 yml 一定能被游戏解析。 */
  const OUTER_CODE_RE = /^(?:§[0-9a-fk-or]|§#[0-9a-fA-F]{6}|&[0-9a-fk-or])+/i;
  const OUTER_TAIL_RE = /(?:§[0-9a-fk-or]|§#[0-9a-fA-F]{6})+$/i;
  function exprOuterFormat(s) {
    const t = String(s || '');
    if (!/方法\s*\./.test(t)) return { lead: '', trail: '' };
    const lead = (t.match(OUTER_CODE_RE) || [''])[0];
    const rest = t.slice(lead.length);
    if (!/方法\s*\./.test(rest)) return { lead: '', trail: '' };
    const trail = (rest.match(OUTER_TAIL_RE) || [''])[0];
    return { lead, trail };
  }

  const META_KEYS = ['match', 'through', 'priority', 'interactHud', 'currentItemSize', 'allowEscClose', 'allowMove', 'hideHud', 'import', 'Functions'];

  /* ---------------- 导出前自检 ---------------- */
  function validate(d) {
    const warns = [];
    const R = DC.render;

    // 槽位编号重复
    const idCount = {};
    d.comps.forEach((c) => {
      if (c.type === 'slot' && c.p.identifier) {
        idCount[c.p.identifier] = (idCount[c.p.identifier] || 0) + 1;
      }
    });
    const dup = Object.keys(idCount).filter((k) => idCount[k] > 1);
    if (dup.length) {
      warns.push(`槽位编号重复：${dup.slice(0, 4).join('、')}${dup.length > 4 ? ' 等' : ''}，同一个槽位会被放两次物品`);
    }

    // 超出画布
    const out = d.comps.filter((c) => {
      const x = R.evalNum(c.p.x, 0, 0), y = R.evalNum(c.p.y, 0, 0);
      const w = R.evalNum(c.p.width, 0, 0), h = R.evalNum(c.p.height, 0, 0);
      return x + w > d.canvas.w + 2 || y + h > d.canvas.h + 2 || x < -2 || y < -2;
    });
    if (out.length) warns.push(`${out.length} 个组件超出画布范围（如「${out[0].name}」），部分内容可能看不见`);

    // 裁剪区没有覆盖组件本身：游戏内只会显示一部分（常见于误设 limitX/limitY）
    const clipped = (d.comps || []).filter((c) => {
      const lw = R.evalNum(c.p.limitWidth, 0, 0), lh = R.evalNum(c.p.limitHeight, 0, 0);
      if (!(lw > 0 && lh > 0)) return false;
      const lx = R.evalNum(c.p.limitX, 0, 0), ly = R.evalNum(c.p.limitY, 0, 0);
      const x = R.evalNum(c.p.x, 0, 0), y = R.evalNum(c.p.y, 0, 0);
      const w = R.evalNum(c.p.width, 0, 0), h = R.evalNum(c.p.height, 0, 0);
      const covers = lx <= x + 1 && ly <= y + 1 && lx + lw >= x + w - 1 && ly + lh >= y + h - 1;
      return !covers;
    });
    if (clipped.length) {
      warns.push(`${clipped.length} 个组件设置了裁剪区，游戏内只会显示一部分（如「${clipped[0].name}」）；不想裁剪就在「裁剪与滚动」里点「清除裁剪」`);
    }

    // 引用了不存在的组件
    const names = new Set(d.comps.map((c) => c.name));
    const missing = new Set();
    const re = /([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\.(x|y|width|height|scale|alpha)\b/g;
    d.comps.forEach((c) => {
      ['x', 'y', 'width', 'height', 'scale', 'alpha'].forEach((k) => {
        const v = c.p[k];
        if (v === undefined || v === '') return;
        const s = String(v);
        let m;
        re.lastIndex = 0;
        while ((m = re.exec(s))) {
          if (!names.has(m[1])) missing.add(m[1]);
        }
      });
    });
    if (missing.size) {
      warns.push(`公式引用了不存在的组件：${Array.from(missing).slice(0, 3).join('、')}，会被当成 0`);
    }

    // 空文本
    const emptyLabel = d.comps.filter((c) => {
      if (c.type !== 'label') return false;
      const t = c.p.texts;
      if (!t) return true;
      if (Array.isArray(t)) return !t.some((x) => String(x).trim());
      return !String(t).trim();
    });
    if (emptyLabel.length) warns.push(`${emptyLabel.length} 个文本组件没有内容（如「${emptyLabel[0].name}」）`);

    // 格式码写在表达式外面：游戏会把 n/o/l/r 当成方法名报错
    const badFmt = d.comps.filter((c) => {
      const vals = [];
      if (typeof c.p.texts === 'string') vals.push(c.p.texts);
      if (Array.isArray(c.p.texts)) vals.push.apply(vals, c.p.texts);
      if (typeof c.p.text === 'string') vals.push(c.p.text);
      if (Array.isArray(c.p.tip)) vals.push.apply(vals, c.p.tip);
      return vals.some((v) => {
        const o = exprOuterFormat(v);
        return !!(o.lead || o.trail);
      });
    });
    if (badFmt.length) {
      warns.push(`「${badFmt[0].name}」等 ${badFmt.length} 个组件的格式码写在表达式外面（游戏会报「错误的方法名: n/r」）；导出时会自动剥离，需要格式请选中引号里的文字再加`);
    }

    // {变量} 只是编辑器预览写法：龙核客户端只认 方法.取变量('x') / 方法.合并文本(...)，{var} 在游戏里会原样显示
    const braceVars = d.comps.filter((c) => {
      if (c.type !== 'label') return false;
      const vals = [];
      if (typeof c.p.texts === 'string') vals.push(c.p.texts);
      if (Array.isArray(c.p.texts)) vals.push.apply(vals, c.p.texts);
      if (typeof c.p.text === 'string') vals.push(c.p.text);
      return vals.some((v) => /\{[A-Za-z_][A-Za-z0-9_]*\}/.test(String(v)) && String(v).indexOf('方法.') < 0);
    });
    if (braceVars.length) {
      warns.push(`「${braceVars[0].name}」等 ${braceVars.length} 个文本用了 {变量} 写法：龙核客户端不识别，游戏里会原样显示；请改用行尾 {} 按钮插入 方法.取变量('变量名')，或用「自动修复」一键转换`);
    }

    // 自定义槽位未登记（项目级栏位注册表 / sharedSlots / 单界面规则都算）
    const pj = S.project || (DC.projects && DC.projects.active && DC.projects.active()) || null;
    const regIds = new Set(((pj && pj.slotRegistry) || []).map((x) => String(x.identifier || '')));
    const shared = (pj && pj.sharedSlots) || {};
    const registered = (id) => !!(d.slotConfig && d.slotConfig[id]) || !!shared[id] || regIds.has(String(id));
    const custom = d.comps.filter((c) => c.type === 'slot' && c.p.identifier && !String(c.p.identifier).startsWith('container_') && !registered(String(c.p.identifier)));
    if (custom.length) {
      warns.push(`${custom.length} 个自定义槽位没有 SlotConfig 规则（如「${custom[0].p.identifier}」），物品放不进去`);
    }

    // 实体 y 是脚底，模型向上生长；超出画布时游戏里会跑到界面外
    const badEntity = d.comps.filter((c) => c.type === 'entity').filter((c) => {
      try {
        const g = DC.render.geomOf(c);
        return g.y < 0 || g.x < 0 || g.x + g.w * g.s > d.canvas.w || g.y + g.h * g.s > d.canvas.h;
      } catch (e) { return false; }
    });
    if (badEntity.length) {
      warns.push(`「${badEntity[0].name}」人物模型超出画布：游戏内 y 是脚底，模型向上生长；把 y 调大（脚底下移）或减小 scale`);
    }

    // 锚点组件用绝对坐标：换分辨率 / GUI 缩放后整组会偏（hud 常驻层贴边是常见做法，不提醒）
    if (d.match !== 'hud') {
      const anchors = findAbsAnchors(d);
      if (anchors.length) {
        warns.push(`「${anchors[0].name}」用绝对坐标定位，客户端分辨率不同时整组界面会偏。选中它点「屏幕居中」（x = 方法.取屏幕宽度/2-宽度/2），子组件引用它会自动跟着居中`);
      }
    }

    // 贴图引用了素材库没有的文件：导出材质包不会包含，进游戏会显示不出来
    d.comps.forEach((c) => {
      ['texture', 'textureHovered'].forEach((k) => {
        const v = c.p[k];
        // 纯色 / 空不是文件名
        if (v === undefined || v === '' || isSolidColor(v)) return;
        const paths = (DC.render && DC.render.texturePaths) ? DC.render.texturePaths(v) : [String(v).trim()];
        const files = paths.filter((p) => p && !isSolidColor(p));
        if (!files.length) {
          if (/方法\s*\./.test(String(v))) {
            warns.push(`「${c.name}」的${k === 'texture' ? '贴图' : '悬浮贴图'}是动态表达式，导出包不会包含运行时才确定的图片，记得手动放进客户端材质包`);
          }
          return;
        }
        files.forEach((p) => {
          if (!assets.get(String(p).trim())) {
            warns.push(`「${c.name}」的${k === 'texture' ? '贴图' : '悬浮贴图'}「${p}」不在素材库里——导出包不含它，记得手动放进客户端材质包同路径，或在素材页导入`);
          }
        });
      });
    });

    return warns;
  }

  function staticNumber(v) {
    if (v === undefined || v === null || String(v).trim() === '') return null;
    const n = Number(String(v).trim());
    return Number.isFinite(n) ? n : null;
  }

  function isSolidColor(v) {
    return /^-?\d+\s*,\s*-?\d+\s*,\s*-?\d+\s*,\s*-?\d+$/.test(String(v || '').trim());
  }

  /* 找出用绝对坐标定位的「锚点」组件（被别人引用、尺寸较大的顶层组件） */
  function findAbsAnchors(d) {
    const R = DC.render;
    if (d.match === 'hud') return [];
    const refs = new Set();
    const reRef = /([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\.(x|y|width|height)\b/g;
    d.comps.forEach((c) => {
      ['x', 'y', 'width', 'height'].forEach((k) => {
        const v = c.p[k];
        if (v === undefined || v === '') return;
        reRef.lastIndex = 0;
        let m;
        while ((m = reRef.exec(String(v)))) refs.add(m[1]);
      });
    });
    return d.comps.filter((c) => c.type !== 'group' && !(DC.isEditorOnly && DC.isEditorOnly(c.type))
      && !c.parent && refs.has(c.name)
      && c.p.x !== undefined && c.p.y !== undefined
      && !R.isExpr(c.p.x) && !R.isExpr(c.p.y)
      && (R.evalNum(c.p.width, 0, 0) > 40 || R.evalNum(c.p.height, 0, 0) > 40));
  }

  /* ---------------- 语法级自检 ----------------
     区分两级：
       errors = 会导致进游戏丢组件 / 解析失败，必须改
       warns  = 内容提醒，改了更好但不影响运行 */
  const YAML_BAD_KEY = /[:#{}\[\],&*?|>'"%@`]/;

  function lint(d) {
    const errors = [];
    const warns = validate(d);

    // 1. 组件重名：yml 用组件名当键，重名只剩最后一个
    const seen = Object.create(null);
    const dups = [];
    d.comps.forEach((c) => {
      const n = c.name || '';
      if (!n) { if (dups.indexOf('（空名称）') < 0) dups.push('（空名称）'); return; }
      if (seen[n] && dups.indexOf(n) < 0) dups.push(n);
      seen[n] = 1;
    });
    if (dups.length) {
      errors.push('组件重名：' + dups.slice(0, 4).join('、') + (dups.length > 4 ? ' 等' : '')
        + '。yml 用组件名当键，重名的进游戏只剩最后一个');
    }

    // 2. 名称含 YAML 结构字符
    const badKey = d.comps.filter((c) => YAML_BAD_KEY.test(c.name || ''));
    if (badKey.length) {
      errors.push('组件名含特殊字符：' + badKey.slice(0, 3).map((c) => '「' + c.name + '」').join('')
        + '。冒号、井号、花括号会破坏 yml 结构，请改成中文/字母/数字/下划线');
    }

    // 2.5 match 值检查。导出会加引号转义保证 YAML 安全（quote:true），
        // 但游戏按字面/正则匹配，这些坑游戏侧才会暴露
    if (d.match === 'custom') {
      const raw = String(d.matchCustom || '');
      const mv = raw.trim();
      if (mv) {
        if (raw !== mv) {
          warns.push('match「' + raw + '」首尾有空格，游戏匹配界面名/正则时会失配');
        }
        let par = 0, neg = false;
        for (let i = 0; i < mv.length; i++) {
          if (mv[i] === '(') par++;
          else if (mv[i] === ')') par--;
          if (par < 0) neg = true;
        }
        if (mv.indexOf('(') >= 0 && (par !== 0 || neg)) {
          warns.push('match「' + mv + '」括号不配对，若按正则匹配会直接失败');
        }
        if (/["”]/.test(mv)) {
          warns.push('match「' + mv + '」里有引号，箱子界面名/正则一般不含引号，确认是不是多打了');
        }
        // 能按正则解释就试编译一次，提前暴露非法量词/字符类（普通界面名也能正常通过）
        try { new RegExp(mv); } catch (e) {
          warns.push('match「' + mv + '」不是合法的正则表达式：' + e.message);
        }
      }
    }

    // 2.6 官方界面属性：只检查能确定的静态数值，动态表达式留给运行时
    const props = d.props || {};
    const priority = staticNumber(props.priority);
    if (priority !== null && (!Number.isInteger(priority) || priority < 1 || priority > 5)) {
      warns.push('官方规则：priority 必须是 1～5 的整数（5 最高），当前是「' + props.priority + '」');
    }
    const itemSize = staticNumber(props.currentItemSize);
    if (itemSize !== null && itemSize > 50) {
      warns.push('官方规则：currentItemSize 默认 16，不要超过 50，当前是「' + props.currentItemSize + '」');
    }

    const dragIssues = [];
    d.comps.forEach((c) => {
      ['X', 'Y'].forEach((axis) => {
        const min = staticNumber(c.p['minDistance' + axis]);
        const max = staticNumber(c.p['maxDistance' + axis]);
        const current = staticNumber(c.p['distance' + axis]);
        if (min !== null && max !== null && min > max) {
          dragIssues.push('「' + c.name + '」的 distance' + axis + ' 下限 ' + min + ' 大于上限 ' + max);
          return;
        }
        if (current === null) return;
        if (min !== null && current < min) {
          dragIssues.push('「' + c.name + '」的 distance' + axis + '=' + current + ' 小于下限 ' + min);
        }
        if (max !== null && current > max) {
          dragIssues.push('「' + c.name + '」的 distance' + axis + '=' + current + ' 大于上限 ' + max);
        }
      });
    });
    if (dragIssues.length) {
      warns.push('官方规则：distanceX/Y 应处于对应 minDistanceX/Y 与 maxDistanceX/Y 之间：'
        + dragIssues.slice(0, 4).join('；') + (dragIssues.length > 4 ? ' 等' : ''));
    }

    const chatFuncs = ['chatOpen', 'chatClose'].filter((k) => String((d.funcs || {})[k] || '').trim());
    if (d.match !== 'hud' && chatFuncs.length) {
      warns.push('官方规则：Functions.' + chatFuncs.join(' / Functions.') + ' 仅对 match: hud 的界面有效，当前界面不会触发');
    }
    const badTextChange = d.comps.filter((c) => c.type !== 'textbox'
      && String((c.actions || {}).textChange || '').trim());
    if (badTextChange.length) {
      warns.push('官方规则：actions.textChange 仅对 textbox 组件有效：'
        + badTextChange.slice(0, 4).map((c) => '「' + c.name + '」').join('、')
        + (badTextChange.length > 4 ? ' 等' : '') + ' 不会触发');
    }

    const badFileRefs = [];
    const hasYamlSuffix = (v) => /\.ya?ml$/i.test(String(v || '').trim());
    (Array.isArray(d.imports) ? d.imports : []).forEach((v) => {
      if (hasYamlSuffix(v)) badFileRefs.push('顶层 import「' + v + '」');
    });
    (Array.isArray(d.hideHud) ? d.hideHud : []).forEach((v) => {
      if (hasYamlSuffix(v)) badFileRefs.push('hideHud「' + v + '」');
    });
    d.comps.forEach((c) => {
      if ((c.type === 'import' || c.type === 'embed') && hasYamlSuffix(c.p.src)) {
        badFileRefs.push('「' + c.name + '」的 src「' + c.p.src + '」');
      }
    });
    if (badFileRefs.length) {
      warns.push('官方规则：引用界面或 HUD 时只填文件名，不要加 .yml / .yaml：'
        + badFileRefs.slice(0, 4).join('；') + (badFileRefs.length > 4 ? ' 等' : ''));
    }

    // 3. 槽位没有 identifier
    const noId = d.comps.filter((c) => c.type === 'slot' && !c.p.identifier);
    if (noId.length) {
      errors.push(noId.length + ' 个槽位没有 identifier（如「' + noId[0].name + '」），进游戏放不进物品');
    }

    // 4. actions / Functions 代码块括号配平
    const codeIssues = [];
    const checkCode = (where, code) => {
      if (code === undefined || code === null || code === '') return;
      const str = String(code);
      let par = 0, brace = 0, quote = null;
      for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (quote) { if (ch === quote && str[i - 1] !== '\\') quote = null; continue; }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        if (ch === '(') par++;
        else if (ch === ')') { par--; if (par < 0) { codeIssues.push(where + ' 多了右小括号'); return; } }
        else if (ch === '{') brace++;
        else if (ch === '}') { brace--; if (brace < 0) { codeIssues.push(where + ' 多了右花括号'); return; } }
      }
      if (quote) codeIssues.push(where + ' 引号没闭合');
      else if (par) codeIssues.push(where + ' 小括号差 ' + Math.abs(par) + ' 个' + (par > 0 ? '右' : '左'));
      else if (brace) codeIssues.push(where + ' 花括号差 ' + Math.abs(brace) + ' 个' + (brace > 0 ? '右' : '左'));
    };
    d.comps.forEach((c) => {
      Object.keys(c.actions || {}).forEach((k) => checkCode('「' + c.name + '」的 ' + k, c.actions[k]));
    });
    Object.keys(d.funcs || {}).forEach((k) => checkCode('Functions.' + k, d.funcs[k]));
    if (codeIssues.length) warns.push('代码括号可能不配对：' + codeIssues.slice(0, 3).join('；'));

    // 4.5 未知方法名：多半是拼写错误（大小写不敏感，新版方法可忽略）
    if (Array.isArray(schema.KNOWN_METHODS) && schema.KNOWN_METHODS.length) {
      const known = new Set(schema.KNOWN_METHODS.map((s) => String(s).toLowerCase()));
      const unknown = [];
      const seenUnknown = Object.create(null);
      const EXPR_KEYS = ['x', 'y', 'width', 'height', 'scale', 'alpha', 'visible', 'enable',
        'fscale', 'fx', 'fy', 'frotatex', 'frotatey', 'frotatez',
        'texture', 'textureHovered', 'text', 'texts',
        'limitX', 'limitY', 'limitWidth', 'limitHeight',
        'minDistanceX', 'maxDistanceX', 'minDistanceY', 'maxDistanceY', 'distanceX', 'distanceY'];
      const scan = (where, text) => {
        const re = /(?:co\|\s*)?方法\s*\.\s*([A-Za-z_\u4e00-\u9fa5]+)/g;
        const s = String(text === undefined || text === null ? '' : text);
        let m;
        while ((m = re.exec(s))) {
          const n = m[1];
          if (known.has(n.toLowerCase()) || seenUnknown[n]) continue;
          seenUnknown[n] = where;
          unknown.push(n);
        }
      };
      d.comps.forEach((c) => {
        EXPR_KEYS.forEach((k) => {
          const v = c.p[k];
          if (v === undefined || v === '') return;
          if (Array.isArray(v)) v.forEach((x) => scan('「' + c.name + '」', x));
          else scan('「' + c.name + '」', v);
        });
        Object.keys(c.actions || {}).forEach((k) => scan('「' + c.name + '」的 ' + k, c.actions[k]));
      });
      Object.keys(d.funcs || {}).forEach((k) => scan('Functions.' + k, d.funcs[k]));
      Object.keys(d.funcExtra || {}).forEach((k) => scan('Functions.' + k, d.funcExtra[k]));
      if (unknown.length) {
        warns.push('这些方法名不在官方列表里，检查拼写（新版方法可忽略）：'
          + unknown.slice(0, 5).map((n) => '方法.' + n).join('、'));
      }
    }

    // 4.6 未实测触发器/动作（来源为版本更新日志，官方 wiki 未收录）：
    // 默认提醒；项目设置开「兼容模式」后升为错误，导出前阻断
    {
      const proj = S.project || (DC.projects && DC.projects.active && DC.projects.active()) || null;
      const legacy = !!(proj && proj.settings && proj.settings.legacySafeMode);
      const untested = [];
      if ((d.funcs && d.funcs.sub_close !== undefined) || (d.funcExtra && d.funcExtra.sub_close !== undefined)) {
        untested.push('Functions.sub_close');
      }
      const allComps = d.comps.filter((c) => c.actions && c.actions.all !== undefined);
      if (allComps.length) {
        untested.push('actions.all（' + allComps.slice(0, 3).map((c) => '「' + c.name + '」').join('、')
          + (allComps.length > 3 ? ' 等' : '') + '）');
      }
      if (untested.length) {
        const msg = '用到未实测触发器/动作：' + untested.join('、')
          + '。低版本龙核可能不识别（来源为更新日志，官方 wiki 未收录），导出前建议用 2.6.2.9 真机实测';
        (legacy ? errors : warns).push(msg + (legacy ? '（本项目已开兼容模式：老版本保护，已按错误阻断）' : ''));
      }
    }

    // 4.7 颜色码检查：非法格式码（§z / &z / §#GGGGGG）提醒；texture 字段填颜色码提醒（只认贴图路径或 RGBA）
    if (DC.colorCodes && DC.colorCodes.invalidCodes) {
      const ccIssues = [];
      const ccScan = (where, v) => {
        if (v === undefined || v === null || v === '') return;
        const bad = DC.colorCodes.invalidCodes(v);
        if (bad.length) ccIssues.push(where + '：' + bad.slice(0, 3).join(' '));
      };
      d.comps.forEach((c) => {
        ['text', 'texts', 'tip'].forEach((k) => {
          const v = c.p[k];
          if (Array.isArray(v)) v.forEach((x, i) => ccScan('「' + c.name + '」的 ' + k + '[' + i + ']', x));
          else ccScan('「' + c.name + '」的 ' + k, v);
        });
        ['texture', 'textureHovered'].forEach((k) => {
          const v = c.p[k];
          if (typeof v === 'string' && /[§&][0-9a-zA-Z#]/.test(v)) {
            ccIssues.push('「' + c.name + '」的 ' + k + ' 填了颜色码——texture 只认贴图路径或 RGBA 纯色（255,255,255,255），要变色请写进 text/color 字段');
          }
        });
      });
      if (ccIssues.length) {
        warns.push('颜色码疑似有误：' + ccIssues.slice(0, 4).join('；') + (ccIssues.length > 4 ? ' 等' : ''));
      }
    }

    // 4.8 hideHud 名字检查：必须是 21 个原版枚举之一，或本项目 HUD 界面的文件名（不带 .yml）
    if (Array.isArray(d.hideHud) && d.hideHud.length) {
      const hudEnum = new Set((DC.inspector && DC.inspector.HUD_LIST) || []);
      const hudNames = new Set(store.docList()
        .filter((x) => x && x.match === 'hud')
        .map((x) => String(x.name || '').replace(/\.ya?ml$/i, '')));
      const badHud = d.hideHud.filter((k) => !hasYamlSuffix(k) && !hudEnum.has(k) && !hudNames.has(String(k)));
      if (badHud.length) {
        warns.push('hideHud 里的名字既不是 21 个原版枚举，也不是本项目 HUD 界面名：'
          + badHud.slice(0, 4).join('、') + (badHud.length > 4 ? ' 等' : '')
          + '。拼错的话游戏不认，HUD 也隐藏不掉');
      }
    }

    // 4.9 方法签名检查（簇10）：内置 wiki 快照（或导入的结构化方法表）有参数个数、
    // 且调用写了括号时，实参个数少于快照给提醒（少传参数是真实 bug 类；多传/可选参数不误报）。
    // 项目设置「参数签名检查」关闭后跳过
    {
      const projSig = S.project || (DC.projects && DC.projects.active && DC.projects.active()) || null;
      const sigOn = !!(projSig && projSig.settings) ? projSig.settings.paramSigLint !== false : true;
      const wikiM = (DC.wikiData && DC.wikiData.methods) || {};
      const userM = (DC.wiki && DC.wiki.userMethods) || {};
      if (sigOn && (Object.keys(wikiM).length || Object.keys(userM).length)) {
        // 数一个调用括号里的实参个数（start 指向 '('）：引号内的逗号不算，嵌套括号不拆
        const countArgs = (s, start) => {
          let depth = 0, args = 1;
          for (let i = start; i < s.length; i++) {
            const ch = s[i];
            if (ch === '"' || ch === "'") {
              i++;
              while (i < s.length && s[i] !== ch) { if (s[i] === '\\') i++; i++; }
              continue;
            }
            if (ch === '(' || ch === '{' || ch === '[') depth++;
            else if (ch === ')' || ch === '}' || ch === ']') {
              depth--;
              if (depth === 0) return args;
            } else if (ch === ',' && depth === 1) args++;
          }
          return -1;  // 括号没闭合，交给 4.4 的配平检查
        };
        const sigIssues = [];
        const seenSig = Object.create(null);
        const scanSig = (where, text) => {
          const str = String(text === undefined || text === null ? '' : text);
          const re = /方法\s*\.\s*([A-Za-z_\u4e00-\u9fa5][A-Za-z0-9_\u4e00-\u9fa5]*)\s*\(/g;
          let m;
          while ((m = re.exec(str))) {
            const n = m[1];
            if (seenSig[n]) continue;
            const info = wikiM[n] || userM[n];
            if (!info || info.p === null || info.p === undefined) continue;
            const args = countArgs(str, m.index + m[0].length - 1);
            if (args < 0) continue;
            if (args < info.p) {
              seenSig[n] = 1;
              sigIssues.push(where + ' 的 方法.' + n + ' 实参 ' + args + ' 个，快照要 ' + info.p + ' 个（少传了参数）');
            }
          }
        };
        d.comps.forEach((c) => {
          ['x', 'y', 'width', 'height', 'scale', 'alpha', 'visible', 'enable',
            'fscale', 'fx', 'fy', 'frotatex', 'frotatey', 'frotatez',
            'texture', 'textureHovered', 'text', 'texts',
            'limitX', 'limitY', 'limitWidth', 'limitHeight',
            'minDistanceX', 'maxDistanceX', 'minDistanceY', 'maxDistanceY', 'distanceX', 'distanceY'].forEach((k) => {
            const v = c.p[k];
            if (v === undefined || v === '') return;
            if (Array.isArray(v)) v.forEach((x) => scanSig('「' + c.name + '」', x));
            else scanSig('「' + c.name + '」', v);
          });
          Object.keys(c.actions || {}).forEach((k) => scanSig('「' + c.name + '」的 ' + k, c.actions[k]));
        });
        Object.keys(d.funcs || {}).forEach((k) => scanSig('Functions.' + k, d.funcs[k]));
        Object.keys(d.funcExtra || {}).forEach((k) => scanSig('Functions.' + k, d.funcExtra[k]));
        if (sigIssues.length) {
          warns.push('方法参数个数与 wiki 快照不符：' + sigIssues.slice(0, 4).join('；')
            + (sigIssues.length > 4 ? ' 等' : '')
            + '（个别方法有可选参数属正常；不想看可在项目设置关「参数签名检查」）');
        }
      }
    }

    // 4.10 变量引用（簇14）：有读取但从没写入/刷新过的变量 → 游戏里一直显示空。
    // 扫描结果带缓存（store 改动事件失效），多界面 lint 共用一次扫描
    if (DC.vars && DC.vars.stats) {
      const vs = DC.vars.stats();
      if (vs.readNoSource) {
        warns.push('有 ' + vs.readNoSource + ' 个变量只读不写也不刷新，游戏里会一直显示空（用 工具→变量与引用 看清单；'
          + '修复：Functions.open 写 方法.更新变量值，或先用 方法.设置变量值 赋初值）');
      }
    }

    // 5. tip 空行
    const badTip = d.comps.filter((c) => Array.isArray(c.p.tip) && c.p.tip.some((x) => !String(x).trim()));
    if (badTip.length) warns.push(badTip.length + ' 个组件的 tip 有空行（如「' + badTip[0].name + '」），游戏里会多出一条空提示');

    // 6. 往返验证：导出的 yml 能否解析回来，组件数对不对
    try {
      // 顶层组件数：分组会被平铺，foreach 的 body 组件不算顶层（否则带 foreach 的界面会误报）
      let topLevel = 0;
      const walkTop = (pid) => {
        d.comps.forEach((c) => {
          if ((c.parent || null) !== pid) return;
          if (c.type === 'group') walkTop(c.id);
          else topLevel++;
        });
      };
      walkTop(null);
      const txt = YAML.stringify(DC.io.docToYaml(d), { quote: true });
      const back = YAML.parse(txt);
      let n = 0;
      Object.keys(back || {}).forEach((k) => {
        if (META_KEYS.includes(k)) return;   // match/Functions 等不是组件
        const v = back[k];
        // 名字后缀可推断类型的组件（如 xxx_slot）不写 type，也算组件
        if (v && typeof v === 'object' && !Array.isArray(v)) n++;
      });
      if (n !== topLevel) {
        errors.push('导出的 yml 只包含 ' + n + ' 个组件（应有 ' + topLevel + ' 个），差额多半被重名覆盖了');
      }
    } catch (e) {
      errors.push('导出的 yml 无法被重新解析（' + e.message + '），这是编辑器内部错误');
    }

    return { errors, warns };
  }

  DC.ioLint = { lint, validate, findAbsAnchors, isSolidColor, exprOuterFormat, META_KEYS };
})();
