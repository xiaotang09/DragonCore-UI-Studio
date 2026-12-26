/* ===========================================================
   mcp-tools-data.js — MCP 工具：动画 / 槽位规则
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S;
  const store = DC.store;
  const core = DC.mcpCore;
  const util = core.util;
  const { clone, requireProject, resolveDoc, activateDoc, afterWrite, findComp } = util;

  const S_DOC = { type: 'string', description: '目标界面 id 或名称（不填为当前活动界面）' };
  const S_SCREENSHOT = { type: 'boolean', description: '是否在结果中附带最新画布截图（默认按全局设置自动决定）' };

  function normLimit(list) {
    if (list === undefined) return undefined;
    if (list === null) return [];
    if (!Array.isArray(list)) throw new Error('limit 必须是字符串数组');
    return list.map((x) => String(x)).filter((x) => x.trim() !== '');
  }

  function normRule(rule) {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) throw new Error('rule 必须是对象，如 {"attribute":true,"skin":false,"limit":["lore:点击使用"]}');
    const allowed = ['attribute', 'skin', 'limit'];
    const bad = Object.keys(rule).filter((k) => allowed.indexOf(k) < 0);
    if (bad.length) throw new Error('不支持的槽位规则字段：' + bad.join('、') + '（可用：' + allowed.join('、') + '）');
    const out = {};
    if (rule.attribute !== undefined) out.attribute = !!rule.attribute;
    if (rule.skin !== undefined) out.skin = !!rule.skin;
    if (rule.limit !== undefined) out.limit = normLimit(rule.limit);
    return out;
  }

  core.register([
    {
      name: 'dc_list_animation_presets', title: '动画预设与缓动库', domain: 'animation', perm: 'data', readOnly: true,
      description: '列出内置动画预设（淡入、缩放入场、滑入、弹跳、漂浮等）、可用缓动曲线（线性/缓入缓出/回弹/弹跳/自定义贝塞尔等）与用户保存的动画预设。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: async () => {
        const presets = (DC.anim.PRESETS || []).map((p) => ({ k: p.k, name: p.n, duration: p.d, loop: !!p.loop, tracks: clone(p.tracks) }));
        const eases = (DC.anim.EASES || []).map((e) => ({ v: e.v, name: e.n }));
        const tracks = (DC.anim.PROPS || []).map((p) => ({ k: p.k, name: p.n, min: p.min, max: p.max, def: p.def }));
        let user = [];
        try { user = await DC.projects.listAnimPresets(); } catch (e) { user = []; }
        return {
          presets: presets,
          eases: eases,
          track_props: tracks,
          user_presets: (user || []).map((u) => ({ id: u.id, name: u.name, at: u.at, anim: clone(u.anim) }))
        };
      }
    },
    {
      name: 'dc_set_animation', title: '设置/清除组件动画', domain: 'animation', perm: 'data', write: true, visual: true,
      description: '给一组组件设置关键帧动画：可用内置预设（preset 如 fadeIn / scaleIn / bounce 见 dc_list_animation_presets）或自定义 anim（{duration, loop, tracks:{alpha/scale/fx/fy/frotatez/frotatex/frotatey/fscale:[{t,v,ease?,bz?}]}}），或 clear=true 清除动画。',
      inputSchema: {
        type: 'object',
        properties: {
          doc_id: S_DOC,
          comp_ids: { type: 'array', items: { type: 'string' }, minItems: 1, description: '组件 id 或名称列表' },
          preset: { type: 'string', description: '内置预设键（如 fadeIn）' },
          duration: { type: 'number', description: '覆盖预设时长（毫秒）' },
          anim: {
            type: 'object',
            description: '自定义动画对象：{duration, loop, tracks}',
            additionalProperties: true
          },
          clear: { type: 'boolean', description: 'true 表示清除这些组件的动画' },
          screenshot: S_SCREENSHOT
        },
        required: ['comp_ids'],
        additionalProperties: false
      },
      handler: async (args) => {
        if (!Array.isArray(args.comp_ids) || !args.comp_ids.length) throw new Error('comp_ids 必须是非空数组');
        const d = resolveDoc(args.doc_id);
        requireProject();
        activateDoc(d);
        const comps = args.comp_ids.map((k) => findComp(d, k));
        const editorOnly = comps.filter((c) => DC.isEditorOnly && DC.isEditorOnly(c.type));
        if (editorOnly.length === comps.length) throw new Error('选中的都是编辑器专用组件（分组/循环器/热区），不能设置动画');
        const targets = comps.filter((c) => !(DC.isEditorOnly && DC.isEditorOnly(c.type)));
        if (args.clear) {
          store.transaction(() => {
            if (DC.anim && DC.anim.clearFrom) DC.anim.clearFrom(targets);
            else targets.forEach((c) => { delete c.anim; });
          }, 'AI：清除动画');
          afterWrite();
          return { doc_id: d.id, cleared: targets.map((c) => ({ id: c.id, name: c.name })), count: targets.length };
        }
        let anim;
        if (args.preset) {
          const hit = (DC.anim.PRESETS || []).find((p) => p.k === args.preset);
          if (!hit) throw new Error('未知动画预设：' + args.preset + '（可用：' + (DC.anim.PRESETS || []).map((p) => p.k).join(' / ') + '）');
          const opts = {};
          if (args.duration !== undefined) opts.duration = Number(args.duration);
          anim = DC.anim.preset(args.preset, opts);
        } else if (args.anim && typeof args.anim === 'object') {
          const props = (DC.anim.PROPS || []).map((p) => p.k);
          const eases = Object.keys(DC.anim.EASE_LIB || {}).concat(['bezier']);
          const rawTracks = args.anim.tracks && typeof args.anim.tracks === 'object' ? args.anim.tracks : {};
          const tkeys = Object.keys(rawTracks);
          if (!tkeys.length) throw new Error('anim.tracks 不能为空（可用属性：' + props.join(' / ') + '）');
          tkeys.forEach((k) => {
            if (props.indexOf(k) < 0) throw new Error('不支持的动画属性：' + k + '（可用：' + props.join(' / ') + '）');
            const keys = rawTracks[k];
            if (!Array.isArray(keys) || !keys.length) throw new Error('track ' + k + ' 必须是非空关键帧数组');
            keys.forEach((kf, i) => {
              if (!kf || typeof kf !== 'object') throw new Error('track ' + k + ' 第 ' + (i + 1) + ' 帧不是对象');
              if (!isFinite(Number(kf.t)) || !isFinite(Number(kf.v))) throw new Error('track ' + k + ' 第 ' + (i + 1) + ' 帧的 t / v 必须是数字');
              if (kf.ease !== undefined && eases.indexOf(kf.ease) < 0) throw new Error('未知缓动：' + kf.ease + '（可用：' + eases.join(' / ') + '）');
              if (kf.ease === 'bezier' && (!Array.isArray(kf.bz) || kf.bz.length !== 4)) throw new Error('bezier 缓动需要 bz: [x1,y1,x2,y2]');
            });
          });
          anim = DC.anim.normalizeAnim(args.anim);
        } else {
          throw new Error('需要提供 preset、anim 或 clear: true');
        }
        store.transaction(() => {
          targets.forEach((c) => { c.anim = clone(anim); });
        }, 'AI：设置动画');
        afterWrite();
        return {
          doc_id: d.id,
          comps: targets.map((c) => ({ id: c.id, name: c.name })),
          anim: anim
        };
      }
    },
    {
      name: 'dc_get_slot_config', title: '读取槽位规则', domain: 'slots', perm: 'data', readOnly: true,
      description: '读取槽位相关配置：当前界面的 slotConfig 规则、项目共享槽位规则 sharedSlots、槽位注册表 slotRegistry、slotScript，以及各槽位标识符在项目中的使用次数。',
      inputSchema: {
        type: 'object',
        properties: { doc_id: S_DOC, screenshot: S_SCREENSHOT },
        additionalProperties: false
      },
      handler: async (args) => {
        const p = requireProject();
        const d = resolveDoc(args.doc_id);
        const usage = {};
        (S.order || []).map((id) => S.docs[id]).filter(Boolean).forEach((doc) => {
          (doc.comps || []).forEach((c) => {
            if (c.type === 'slot' && c.p && c.p.identifier) {
              const id = String(c.p.identifier);
              usage[id] = (usage[id] || 0) + 1;
            }
          });
          Object.keys(doc.slotConfig || {}).forEach((k) => { usage[k] = (usage[k] || 0) + 1; });
        });
        return {
          doc_id: d.id, doc_name: d.name,
          slotConfig: clone(d.slotConfig || {}),
          sharedSlots: clone(p.sharedSlots || {}),
          slotRegistry: clone(p.slotRegistry || []),
          slotScript: p.slotScript === undefined ? null : clone(p.slotScript),
          usage: usage
        };
      }
    },
    {
      name: 'dc_set_slot_rule', title: '修改界面槽位规则', domain: 'slots', perm: 'data', write: true, visual: true,
      description: '在指定界面的 slotConfig 中新增/修改/删除一条槽位规则。identifier 如 container_0~45 或自定义扩展槽名；rule 支持 attribute（可放置）、skin（皮肤显示）、limit（限制规则数组，如 ["lore:点击使用"]）。传 remove:true 或 rule:null 删除。',
      inputSchema: {
        type: 'object',
        properties: {
          doc_id: S_DOC,
          identifier: { type: 'string', description: '槽位标识符' },
          rule: {
            type: ['object', 'null'],
            properties: {
              attribute: { type: 'boolean' },
              skin: { type: 'boolean' },
              limit: { type: 'array', items: { type: 'string' } }
            },
            additionalProperties: false
          },
          remove: { type: 'boolean', description: 'true 表示删除该规则' },
          screenshot: S_SCREENSHOT
        },
        required: ['identifier'],
        additionalProperties: false
      },
      handler: async (args) => {
        const identifier = String(args.identifier || '').trim();
        if (!identifier) throw new Error('identifier 不能为空');
        const d = resolveDoc(args.doc_id);
        requireProject();
        activateDoc(d);
        const removing = args.remove === true || args.rule === null;
        let rule = null;
        if (!removing) {
          if (args.rule === undefined) throw new Error('需要提供 rule，或传 remove: true 删除');
          rule = normRule(args.rule);
        }
        const warnings = [];
        if (rule && rule.limit && rule.limit.length && DC.slots && DC.slots.LIMIT_PREFIXES) {
          const prefixes = Array.isArray(DC.slots.LIMIT_PREFIXES) ? DC.slots.LIMIT_PREFIXES : Object.keys(DC.slots.LIMIT_PREFIXES);
          rule.limit.forEach((x) => {
            const ok = prefixes.some((p) => (typeof p === 'string' ? String(x).indexOf(p) === 0 : false));
            if (!ok && prefixes.length && typeof prefixes[0] === 'string') warnings.push('limit 规则前缀可能不在官方白名单：' + x);
          });
        }
        store.transaction(() => {
          d.slotConfig = d.slotConfig && typeof d.slotConfig === 'object' ? d.slotConfig : {};
          if (removing) delete d.slotConfig[identifier];
          else d.slotConfig[identifier] = rule;
        }, removing ? 'AI：删除槽位规则' : 'AI：修改槽位规则');
        afterWrite();
        return {
          doc_id: d.id, identifier: identifier, removed: removing,
          rule: removing ? null : rule,
          slotConfig: clone(d.slotConfig || {}),
          warnings: warnings
        };
      }
    }
  ]);
})();
