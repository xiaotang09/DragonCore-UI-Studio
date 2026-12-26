/* ===========================================================
   mcp-tools-edit.js — MCP 工具：上下文 / 项目 / 界面 / 组件 / 布局 /
   搜索替换 / 知识 / 变量 / 表达式 / 撤销重做
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S;
  const store = DC.store;
  const core = DC.mcpCore;
  const util = core.util;
  const { clone, requireProject, resolveDoc, activateDoc, afterWrite, findComp, uniqueCompName, applyProps, applyActions } = util;

  const S_DOC = { type: 'string', description: '目标界面 id 或名称（不填为当前活动界面）' };
  const S_BOOL = { type: 'boolean' };
  const S_PROPS = { type: 'object', description: '组件属性补丁；值为 null 或空字符串表示删除该属性', additionalProperties: true };
  const S_ACTIONS = { type: 'object', description: '动作触发器 → 动作文本；null 或空串删除', additionalProperties: { type: ['string', 'null'] } };
  const S_ID = { type: 'string', description: '组件 id 或名称' };
  const S_SCREENSHOT = { type: 'boolean', description: '是否在结果中附带最新画布截图（默认按全局设置自动决定）' };

  function applyMatch(doc, raw) {
    const known = (DC.schema.MATCH_PRESETS || []).map((x) => x.v);
    const v = String(raw === undefined || raw === null ? '' : raw).trim();
    if (!v) return;
    if (known.indexOf(v) >= 0) { doc.match = v; if (v !== 'custom') doc.matchCustom = ''; }
    else { doc.match = 'custom'; doc.matchCustom = v; }
  }

  function normCanvas(cv) {
    if (!cv || typeof cv !== 'object') throw new Error('canvas 需要 { w, h }');
    const w = Math.round(Number(cv.w));
    const h = Math.round(Number(cv.h));
    if (!isFinite(w) || !isFinite(h) || w < 64 || h < 64 || w > 4096 || h > 4096) {
      throw new Error('canvas 宽高必须在 64～4096 之间');
    }
    return { w: w, h: h };
  }

  function docSummary(d) {
    return {
      id: d.id, name: d.name,
      match: d.match === 'custom' ? (d.matchCustom || d.name) : d.match,
      matchMode: d.match, canvas: d.canvas, comps: (d.comps || []).length,
      active: S.active === d.id
    };
  }

  function buildTemplate(kind) {
    const T = DC.templates;
    const map = {
      backpack: () => T.backpack(),
      esc: () => T.esc(),
      menu: () => T.menu('菜单'),
      chest: () => T.chest(),
      shop: () => T.shop(),
      quest: () => T.quest(),
      hud: () => T.hud(),
      blank: () => T.blank('新界面')
    };
    if (!map[kind]) throw new Error('未知内置模板：' + kind + '（可用：' + Object.keys(map).join(' / ') + '）');
    return map[kind]();
  }

  function docTextOf(v) {
    if (Array.isArray(v)) return v.map((x) => String(x)).join('\n');
    return String(v === undefined || v === null ? '' : v);
  }

  /* applyRenameMap 只处理字符串属性；这里补上数组属性（如 texts 多行文本）里的组件引用 */
  function syncRenameInArrays(doc, map) {
    const olds = Object.keys(map || {}).filter((k) => k && map[k] && k !== map[k]).sort((a, b) => b.length - a.length);
    if (!olds.length || !doc) return 0;
    const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('(^|[^\\w\\u4e00-\\u9fa5])(' + olds.map(escRe).join('|') + ')\\.(?=(?:x|y|width|height|scale|alpha|distanceX|distanceY)\\b)', 'g');
    let n = 0;
    (doc.comps || []).forEach((c) => {
      Object.keys(c.p || {}).forEach((k) => {
        const v = c.p[k];
        if (!Array.isArray(v)) return;
        c.p[k] = v.map((x) => (typeof x === 'string' ? x.replace(re, (m, pre, name) => { n++; return pre + map[name] + '.'; }) : x));
      });
    });
    return n;
  }

  /* ---------------- 域 1：项目与界面 ---------------- */

  core.register([
    {
      name: 'dc_get_context', title: '获取当前上下文', domain: 'context', perm: 'core', readOnly: true,
      description: '一次获取当前项目、界面列表、活动界面、选区数量、MCP 权限与最近画面信息。建议 AI 在开始任何工作前先调用。',
      inputSchema: { type: 'object', properties: { screenshot: S_SCREENSHOT }, additionalProperties: false },
      handler: async (args) => {
        const info = util.contextInfo();
        info.tools_hint = '先看 dc_get_guide；读界面用 dc_get_doc，改界面用 dc_add_components / dc_update_components / dc_update_doc；改完用 dc_lint_doc 或 dc_capture_screenshot 自查。';
        return info;
      }
    },
    {
      name: 'dc_list_projects', title: '列出项目', domain: 'projects', perm: 'core', readOnly: true,
      description: '列出本机所有项目的概要信息（id、名称、描述、标签、界面数、组件数、更新时间）。',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: '最多返回多少条（默认 100，最大 500）' },
          offset: { type: 'number', description: '跳过前多少条（默认 0）' }
        },
        additionalProperties: false
      },
      handler: async (args) => {
        const list = await DC.projects.list();
        const page = util.pageSlice((list || []).map((m) => ({
          id: m.id, name: m.name, desc: m.desc || '', tags: m.tags || [],
          docCount: m.docCount || 0, componentCount: m.componentCount || 0,
          createdAt: m.createdAt || 0, updatedAt: m.updatedAt || 0
        })), args, 100, 500);
        return Object.assign({ active_project_id: (DC.projects.active() && DC.projects.active().id) || '' }, page);
      }
    },
    {
      name: 'dc_open_project', title: '打开项目', domain: 'projects', perm: 'core', write: true, visual: true,
      description: '切换到指定项目（会先保存当前项目）。打开后自动进入编辑器视图。',
      inputSchema: {
        type: 'object',
        properties: Object.assign({ project_id: { type: 'string', description: '项目 id（可用 dc_list_projects 查看）' } }, { screenshot: S_SCREENSHOT }),
        required: ['project_id'],
        additionalProperties: false
      },
      handler: async (args) => {
        const list = await DC.projects.list();
        const meta = (list || []).find((m) => m.id === args.project_id);
        if (!meta) throw new Error('找不到项目：' + args.project_id + '。可用 dc_list_projects 查看全部项目 id');
        const ok = await DC.projects.open(args.project_id);
        if (!ok) throw new Error('打开项目失败：' + args.project_id);
        if (store.doc() && DC.launcher && DC.launcher.showEditor) DC.launcher.showEditor();
        else if (DC.launcher && DC.launcher.showProject) DC.launcher.showProject();
        try { DC.app.refreshAll(); } catch (e) { /* ignore */ }
        const p = DC.projects.active();
        return {
          id: p.id, name: p.name,
          docs: (S.order || []).map((id) => S.docs[id]).filter(Boolean).map(docSummary),
          active_doc: store.doc() ? { id: store.doc().id, name: store.doc().name } : null
        };
      }
    },
    {
      name: 'dc_create_project', title: '新建项目', domain: 'projects', perm: 'core', write: true, visual: true,
      description: '新建一个项目并打开；默认同时创建一个空白界面（第一个界面）。',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '项目名称' },
          first_doc_name: { type: 'string', description: '首个界面名称（默认「新界面」）' },
          empty: { type: 'boolean', description: 'true 表示不创建默认界面' },
          screenshot: S_SCREENSHOT
        },
        additionalProperties: false
      },
      handler: async (args) => {
        const p = await DC.projects.create({ name: String(args.name || '新项目').trim() || '新项目' });
        const ok = await DC.projects.open(p.id);
        if (!ok) throw new Error('新建项目后打开失败');
        let d = null;
        if (!args.empty) {
          d = await DC.projects.createConfig({ name: String(args.first_doc_name || '新界面').trim() || '新界面' });
        }
        try { DC.launcher.showEditor(); DC.app.refreshAll(); } catch (e) { /* ignore */ }
        return {
          id: p.id, name: p.name,
          default_doc: d ? { id: d.id, name: d.name } : null,
          note: d ? '已创建并打开项目，可直接用 dc_add_components 添加组件' : '已创建并打开项目（暂无界面，请调用 dc_create_doc）'
        };
      }
    },
    {
      name: 'dc_update_project_meta', title: '修改项目信息', domain: 'projects', perm: 'core', write: true,
      description: '修改项目名称、描述或标签（标签最多 8 个）。',
      inputSchema: {
        type: 'object',
        properties: {
          project_id: { type: 'string', description: '项目 id（默认当前项目）' },
          name: { type: 'string' },
          desc: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } }
        },
        additionalProperties: false
      },
      handler: async (args) => {
        const id = args.project_id || requireProject().id;
        const patch = {};
        if (args.name !== undefined) patch.name = args.name;
        if (args.desc !== undefined) patch.desc = args.desc;
        if (args.tags !== undefined) patch.tags = args.tags;
        if (!Object.keys(patch).length) throw new Error('没有提供要修改的字段（name / desc / tags）');
        const ok = await DC.projects.updateProjectMeta(id, patch);
        if (!ok) throw new Error('修改项目信息失败：项目不存在或名称无效');
        const list = await DC.projects.list();
        const m = (list || []).find((x) => x.id === id) || {};
        return { id: id, name: m.name || '', desc: m.desc || '', tags: m.tags || [] };
      }
    },
    {
      name: 'dc_get_project_settings', title: '读取项目共享设置', domain: 'projects', perm: 'data', readOnly: true,
      description: '读取项目共享层：settings（默认画布/默认 match 等）、constants 常量表、theme 配色、tokens、fonts、funcLib 共享函数、sharedSlots、slotRegistry、slotScript、textures。',
      inputSchema: { type: 'object', properties: { screenshot: S_SCREENSHOT }, additionalProperties: false },
      handler: async () => {
        const p = requireProject();
        return {
          settings: clone(p.settings || {}),
          constants: clone(p.constants || []),
          theme: clone(p.theme || []),
          tokens: clone(p.tokens || []),
          fonts: clone(p.fonts || []),
          funcLib: clone(p.funcLib || []),
          sharedSlots: clone(p.sharedSlots || {}),
          slotRegistry: clone(p.slotRegistry || []),
          slotScript: p.slotScript === undefined ? null : clone(p.slotScript),
          textures: clone(p.textures || [])
        };
      }
    },
    {
      name: 'dc_update_project_settings', title: '修改项目共享设置', domain: 'projects', perm: 'data', write: true,
      description: '按分区整体替换项目共享层字段（settings / constants / theme / tokens / fonts / funcLib / sharedSlots / slotRegistry / slotScript / textures）。修改可撤销一次。',
      inputSchema: {
        type: 'object',
        properties: {
          patch: {
            type: 'object',
            description: '要替换的分区，例如 {"token":…} 不合法，只接受列出的顶层键',
            properties: {
              settings: { type: 'object' },
              constants: { type: 'array' },
              theme: { type: 'array' },
              tokens: { type: 'array' },
              fonts: { type: 'array' },
              funcLib: { type: 'array' },
              sharedSlots: { type: 'object' },
              slotRegistry: { type: 'array' },
              slotScript: { type: ['string', 'null'] },
              textures: { type: 'array' }
            },
            additionalProperties: false
          }
        },
        required: ['patch'],
        additionalProperties: false
      },
      handler: async (args) => {
        const patch = args.patch;
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('patch 必须是对象');
        const allowed = ['settings', 'constants', 'theme', 'tokens', 'fonts', 'funcLib', 'sharedSlots', 'slotRegistry', 'slotScript', 'textures'];
        const keys = Object.keys(patch);
        if (!keys.length) throw new Error('patch 不能为空');
        const bad = keys.filter((k) => allowed.indexOf(k) < 0);
        if (bad.length) throw new Error('不支持的字段：' + bad.join('、') + '（可用：' + allowed.join('、') + '）');
        const p = requireProject();
        keys.forEach((k) => {
          const v = patch[k];
          if (v === null || v === undefined) return;
          if (k === 'slotScript') {
            if (typeof v !== 'string') throw new Error('slotScript 必须是字符串或 null');
          } else if (k === 'settings' || k === 'sharedSlots') {
            if (typeof v !== 'object' || Array.isArray(v)) throw new Error(k + ' 必须是对象');
          } else if (!Array.isArray(v)) {
            throw new Error(k + ' 必须是数组');
          }
        });
        store.transaction(() => {
          keys.forEach((k) => {
            if (patch[k] === null || patch[k] === undefined) {
              if (k === 'slotScript') p[k] = null;
              return;
            }
            p[k] = clone(patch[k]);
          });
          if (keys.indexOf('slotRegistry') >= 0) {
            try { if (DC.projects.syncSlotRegistry) DC.projects.syncSlotRegistry(p); } catch (e) { /* ignore */ }
          }
        }, 'AI：修改项目共享设置');
        afterWrite();
        return {
          updated: keys,
          note: keys.indexOf('slotRegistry') >= 0 || keys.indexOf('sharedSlots') >= 0
            ? '槽位注册表与共享槽位已同步；界面级槽位规则可用 dc_set_slot_rule 修改' : '已保存'
        };
      }
    },
    {
      name: 'dc_list_docs', title: '列出界面', domain: 'docs', perm: 'core', readOnly: true,
      description: '列出当前项目的全部界面（配置）概要：id、名称、match、画布尺寸、组件数、是否为活动界面。',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: '最多返回多少条（默认 200，最大 500）' },
          offset: { type: 'number', description: '跳过前多少条（默认 0）' },
          screenshot: S_SCREENSHOT
        },
        additionalProperties: false
      },
      handler: async (args) => {
        requireProject();
        const page = util.pageSlice((S.order || []).map((id) => S.docs[id]).filter(Boolean).map(docSummary), args, 200, 500);
        return Object.assign({ active_doc_id: S.active || '' }, page);
      }
    },
    {
      name: 'dc_get_doc', title: '读取界面', domain: 'docs', perm: 'core', readOnly: true,
      description: '读取一个界面。format：full（默认，完整文档 JSON）、summary（组件概要列表，适合大界面）、yaml（导出 YAML 文本与 lint 结果）。',
      inputSchema: {
        type: 'object',
        properties: {
          doc_id: S_DOC,
          format: { type: 'string', enum: ['full', 'summary', 'yaml'], description: '输出格式，默认 full' },
          screenshot: S_SCREENSHOT
        },
        additionalProperties: false
      },
      handler: async (args) => {
        const d = resolveDoc(args.doc_id);
        const fmt = args.format || 'full';
        if (fmt === 'yaml') {
          const yaml = util.exportDocYamlText(d);
          const r = DC.io.lint(d) || { errors: [], warns: [] };
          return { doc_id: d.id, name: d.name, yaml: yaml, lint: { errors: r.errors || [], warns: r.warns || [] } };
        }
        if (fmt === 'summary') {
          const comps = (d.comps || []).map((c) => {
            const item = {
              id: c.id, name: c.name, type: c.type, parent: c.parent || null,
              x: c.p.x, y: c.p.y, width: c.p.width, height: c.p.height,
              actions: Object.keys(c.actions || {}).filter((k) => String(c.actions[k] || '').trim()),
              locked: !!c.locked, frozen: !!c.frozen, off: !!c.off,
              hasAnim: !!c.anim
            };
            if (c.type === 'label' || c.type === 'textbox') item.text = docTextOf(c.p.texts !== undefined ? c.p.texts : c.p.text).slice(0, 120);
            if (c.type === 'texture') item.texture = String(c.p.texture || '').slice(0, 120);
            if (c.type === 'slot') item.identifier = String(c.p.identifier || '');
            if (c.type === 'entity') item.entity = String(c.p.entity || '');
            return item;
          });
          return {
            doc_id: d.id, name: d.name,
            match: d.match === 'custom' ? (d.matchCustom || d.name) : d.match,
            canvas: d.canvas, props: clone(d.props || {}),
            funcs: Object.keys(d.funcs || {}).filter((k) => String(d.funcs[k] || '').trim()),
            funcExtra: Object.keys(d.funcExtra || {}),
            hideHud: clone(d.hideHud || []), imports: clone(d.imports || []),
            slotConfig: clone(d.slotConfig || {}),
            comps: comps
          };
        }
        return { doc_id: d.id, doc: clone(d) };
      }
    },
    {
      name: 'dc_create_doc', title: '新建界面', domain: 'docs', perm: 'core', write: true, visual: true,
      description: '新建一个界面并切换为活动界面。template 可用内置模板：backpack（背包）/ esc（ESC 菜单）/ menu（自定义菜单）/ chest（箱子）/ shop（商店）/ quest（任务）/ hud（HUD）/ blank（空白）。',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '界面名称（导出文件名用）' },
          match: { type: 'string', description: 'GuiInventory / GuiIngameMenu / hud / 自定义界面名' },
          canvas: { type: 'object', properties: { w: { type: 'number' }, h: { type: 'number' } }, required: ['w', 'h'] },
          template: { type: 'string', enum: ['backpack', 'esc', 'menu', 'chest', 'shop', 'quest', 'hud', 'blank'] },
          screenshot: S_SCREENSHOT
        },
        additionalProperties: false
      },
      handler: async (args) => {
        requireProject();
        let tpl = null;
        if (args.template) tpl = buildTemplate(args.template);
        const canvas = args.canvas ? normCanvas(args.canvas) : (tpl && tpl.canvas ? normCanvas(tpl.canvas) : null);
        const name = String(args.name || (tpl && tpl.name) || '新界面').trim() || '新界面';
        const matchRaw = args.match !== undefined ? args.match : (tpl ? tpl.match : undefined);
        let matchMode = matchRaw === 'custom' ? 'custom' : undefined;
        if (matchRaw && matchRaw !== 'custom') matchMode = matchRaw;
        const d = await DC.projects.createConfig({
          name: name,
          match: matchMode,
          canvas: canvas || undefined,
          comps: tpl ? clone(tpl.comps || []) : undefined
        });
        if (tpl) {
          d.props = clone(tpl.props || {});
          d.funcs = clone(tpl.funcs || {});
          d.funcExtra = clone(tpl.funcExtra || {});
          d.matchCustom = tpl.matchCustom || '';
          d.hideHud = clone(tpl.hideHud || []);
          d.imports = clone(tpl.imports || []);
          d.slotConfig = clone(tpl.slotConfig || {});
          if (tpl.extra) d.extra = clone(tpl.extra);
          if (!d.canvas && tpl.canvas) d.canvas = clone(tpl.canvas);
        }
        if (args.match !== undefined && String(args.match) !== '') applyMatch(d, args.match);
        else if (d.match === 'custom' && !d.matchCustom) d.matchCustom = (tpl && tpl.matchCustom) || d.name;
        await DC.projects.saveNow();
        afterWrite();
        return {
          doc_id: d.id, name: d.name,
          match: d.match === 'custom' ? (d.matchCustom || d.name) : d.match,
          canvas: d.canvas, comps: (d.comps || []).length,
          template: args.template || ''
        };
      }
    },
    {
      name: 'dc_update_doc', title: '修改界面设置', domain: 'docs', perm: 'core', write: true, visual: true,
      description: '修改界面设置：name、match（GuiInventory/GuiIngameMenu/hud/自定义名）、canvas、props（through/priority/interactHud/currentItemSize/allowEscClose/allowMove，null 删除）、funcs（官方 Functions 键，未知键自动进 funcExtra）、funcExtra、hideHud、imports、slotConfig（合并，null 删除规则）、bgAsset、extra。',
      inputSchema: {
        type: 'object',
        properties: {
          doc_id: S_DOC,
          patch: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              match: { type: 'string' },
              canvas: { type: 'object', properties: { w: { type: 'number' }, h: { type: 'number' } } },
              props: { type: 'object', additionalProperties: true },
              funcs: { type: 'object', additionalProperties: { type: ['string', 'null'] } },
              funcExtra: { type: 'object', additionalProperties: { type: ['string', 'null'] } },
              hideHud: { type: 'array', items: { type: 'string' } },
              imports: { type: 'array', items: { type: 'string' } },
              slotConfig: { type: 'object', additionalProperties: true },
              bgAsset: { type: ['string', 'null'] },
              refAsset: { type: ['string', 'null'] },
              extra: { type: 'object', additionalProperties: true }
            },
            additionalProperties: false
          },
          screenshot: S_SCREENSHOT
        },
        required: ['patch'],
        additionalProperties: false
      },
      handler: async (args) => {
        const patch = args.patch;
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('patch 必须是对象');
        const allowed = ['name', 'match', 'canvas', 'props', 'funcs', 'funcExtra', 'hideHud', 'imports', 'slotConfig', 'bgAsset', 'refAsset', 'extra'];
        const keys = Object.keys(patch);
        if (!keys.length) throw new Error('patch 不能为空');
        const bad = keys.filter((k) => allowed.indexOf(k) < 0);
        if (bad.length) throw new Error('不支持的字段：' + bad.join('、') + '（可用：' + allowed.join('、') + '）');
        const d = resolveDoc(args.doc_id);
        activateDoc(d);
        const docPropKeys = (DC.schema.DOC_PROPS || []).map((x) => x.k);
        if (patch.props && typeof patch.props === 'object') {
          const unknown = Object.keys(patch.props).filter((k) => docPropKeys.indexOf(k) < 0);
          if (unknown.length) throw new Error('未知界面属性：' + unknown.join('、') + '（可用：' + docPropKeys.join('、') + '）');
        }
        /* 所有会抛错的校验先做完，事务里只做不会失败的赋值：报错时不留下半成品修改 */
        if (patch.name !== undefined && !String(patch.name || '').trim()) throw new Error('界面名称不能为空');
        if (patch.canvas !== undefined) normCanvas(patch.canvas);
        if (patch.hideHud !== undefined && !Array.isArray(patch.hideHud)) throw new Error('hideHud 必须是字符串数组');
        if (patch.imports !== undefined && !Array.isArray(patch.imports)) throw new Error('imports 必须是字符串数组');
        ['funcs', 'funcExtra', 'slotConfig', 'extra'].forEach((k) => {
          if (patch[k] !== undefined && (!patch[k] || typeof patch[k] !== 'object' || Array.isArray(patch[k]))) {
            throw new Error(k + ' 必须是对象');
          }
        });
        const warnings = [];
        store.transaction(() => {
          if (patch.name !== undefined) {
            let nm = String(patch.name || '').trim();
            if (!nm) throw new Error('界面名称不能为空');
            try { if (DC.projects.uniqueDocName) nm = DC.projects.uniqueDocName(nm, d.id); } catch (e) { /* ignore */ }
            d.name = nm;
          }
          if (patch.match !== undefined) applyMatch(d, patch.match);
          if (patch.canvas !== undefined) d.canvas = normCanvas(patch.canvas);
          if (patch.props && typeof patch.props === 'object') {
            d.props = d.props && typeof d.props === 'object' ? d.props : {};
            Object.keys(patch.props).forEach((k) => {
              const v = patch.props[k];
              if (v === null || v === undefined || v === '') delete d.props[k];
              else d.props[k] = v;
            });
          }
          if (patch.funcs && typeof patch.funcs === 'object') {
            d.funcs = d.funcs && typeof d.funcs === 'object' ? d.funcs : {};
            d.funcExtra = d.funcExtra && typeof d.funcExtra === 'object' ? d.funcExtra : {};
            const FUNCS = DC.schema.FUNCS || [];
            Object.keys(patch.funcs).forEach((k) => {
              const v = patch.funcs[k];
              const target = FUNCS.indexOf(k) >= 0 ? d.funcs : d.funcExtra;
              if (v === null || v === undefined || v === '') delete target[k];
              else target[k] = String(v);
            });
          }
          if (patch.funcExtra && typeof patch.funcExtra === 'object') {
            d.funcExtra = d.funcExtra && typeof d.funcExtra === 'object' ? d.funcExtra : {};
            Object.keys(patch.funcExtra).forEach((k) => {
              const v = patch.funcExtra[k];
              if (v === null || v === undefined || v === '') delete d.funcExtra[k];
              else d.funcExtra[k] = String(v);
            });
          }
          if (patch.hideHud !== undefined) {
            if (!Array.isArray(patch.hideHud)) throw new Error('hideHud 必须是字符串数组');
            d.hideHud = patch.hideHud.map((x) => String(x));
          }
          if (patch.imports !== undefined) {
            if (!Array.isArray(patch.imports)) throw new Error('imports 必须是字符串数组');
            d.imports = patch.imports.map((x) => String(x));
          }
          if (patch.slotConfig && typeof patch.slotConfig === 'object') {
            d.slotConfig = d.slotConfig && typeof d.slotConfig === 'object' ? d.slotConfig : {};
            Object.keys(patch.slotConfig).forEach((k) => {
              const v = patch.slotConfig[k];
              if (v === null || v === undefined) delete d.slotConfig[k];
              else d.slotConfig[k] = clone(v);
            });
          }
          if (patch.bgAsset !== undefined) d.bgAsset = patch.bgAsset === null || patch.bgAsset === '' ? null : String(patch.bgAsset);
          if (patch.refAsset !== undefined) d.refAsset = patch.refAsset === null || patch.refAsset === '' ? null : String(patch.refAsset);
          if (patch.extra && typeof patch.extra === 'object') {
            d.extra = d.extra && typeof d.extra === 'object' ? d.extra : {};
            Object.keys(patch.extra).forEach((k) => {
              const v = patch.extra[k];
              if (v === null || v === undefined) delete d.extra[k];
              else d.extra[k] = v;
            });
          }
        }, 'AI：修改界面设置');
        afterWrite();
        return { doc_id: d.id, updated: keys, warnings: warnings };
      }
    },
    {
      name: 'dc_duplicate_doc', title: '复制界面', domain: 'docs', perm: 'core', write: true, visual: true,
      description: '复制一个界面（新 id、组件 id 重建），可指定新名称；复制后切换为活动界面。',
      inputSchema: {
        type: 'object',
        properties: { doc_id: S_DOC, name: { type: 'string', description: '复制后的界面名称' }, screenshot: S_SCREENSHOT },
        additionalProperties: false
      },
      handler: async (args) => {
        const d = resolveDoc(args.doc_id);
        const nd = await DC.projects.duplicateConfig(d.id);
        if (!nd) throw new Error('复制界面失败');
        if (args.name !== undefined) await DC.projects.renameConfig(nd.id, String(args.name));
        S.active = nd.id; S.sel = []; S.groupPath = [];
        await DC.projects.saveNow();
        afterWrite();
        return { source_doc_id: d.id, doc_id: nd.id, name: nd.name, comps: (nd.comps || []).length };
      }
    },
    {
      name: 'dc_delete_doc', title: '删除界面', domain: 'docs', perm: 'core', write: true, destructive: true, visual: true,
      description: '删除一个界面（不可撤销恢复，需同时传 confirm: true 并在编辑器内确认）。至少保留一个界面。',
      inputSchema: {
        type: 'object',
        properties: { doc_id: { type: 'string', description: '要删除的界面 id 或名称' }, confirm: { type: 'boolean', description: '必须显式传 true' }, screenshot: S_SCREENSHOT },
        required: ['doc_id', 'confirm'],
        additionalProperties: false
      },
      handler: async (args) => {
        if (args.confirm !== true) throw new Error('删除界面需要传 confirm: true');
        if ((S.order || []).length <= 1) throw new Error('至少保留一个界面，不能删除最后一个');
        const d = resolveDoc(args.doc_id);
        const nm = d.name;
        const id = d.id;
        const ok = await DC.projects.deleteConfig(id);
        if (!ok) throw new Error('删除界面失败：' + id);
        afterWrite();
        return { deleted: { id: id, name: nm }, remaining: (S.order || []).length, active_doc_id: S.active || '' };
      }
    },
    {
      name: 'dc_import_yaml', title: '从 YAML 新建界面', domain: 'docs', perm: 'core', write: true, visual: true,
      description: '把一段 DragonCore 界面 YAML 文本解析为新的界面文档并加入当前项目。可指定 name / match / canvas；不指定画布时沿用项目默认画布并给出提示。',
      inputSchema: {
        type: 'object',
        properties: {
          yaml: { type: 'string', description: '界面 YAML 文本（与 Gui/*.yml 内容一致）' },
          name: { type: 'string', description: '新界面名称（默认「导入界面」）' },
          match: { type: 'string', description: '覆盖匹配界面名（可选）' },
          canvas: { type: 'object', properties: { w: { type: 'number' }, h: { type: 'number' } } },
          screenshot: S_SCREENSHOT
        },
        required: ['yaml'],
        additionalProperties: false
      },
      handler: async (args) => {
        const text = String(args.yaml || '');
        if (!text.trim()) throw new Error('yaml 不能为空');
        requireProject();
        let obj;
        try { obj = DC.YAML.parse(text); }
        catch (e) { throw new Error('YAML 解析失败：' + ((e && e.message) || e)); }
        const yamlWarnings = (DC.YAML.lastWarnings || []).slice();
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('YAML 顶层必须是「组件名: 属性」的键值映射');
        const d = DC.io.yamlToDoc(obj, String(args.name || '导入界面').trim() || '导入界面');
        let canvasNote = '';
        if (args.canvas) {
          d.canvas = normCanvas(args.canvas);
        } else {
          let need = { need: false };
          try { if (DC.io.analyzeCanvasNeed) need = DC.io.analyzeCanvasNeed(text, d); } catch (e) { /* ignore */ }
          if (need && need.need) canvasNote = '检测到屏幕相对布局，已按项目默认画布 ' + d.canvas.w + '×' + d.canvas.h + ' 导入；如需其他分辨率可调用 dc_update_doc 修改 canvas';
        }
        if (args.match !== undefined) applyMatch(d, args.match);
        const p = requireProject();
        let dname = d.name || '导入界面';
        try {
          const used = new Set((S.order || []).map((id) => S.docs[id]).filter(Boolean).map((x) => x.name));
          if (used.has(dname)) {
            let i = 2;
            const base = dname;
            while (used.has(base + i)) i++;
            dname = base + i;
          }
        } catch (e) { /* ignore */ }
        d.name = dname;
        p.docs[d.id] = d;
        p.order.push(d.id);
        p.lastDocId = d.id;
        S.docs = p.docs; S.order = p.order; S.active = d.id; S.sel = []; S.groupPath = [];
        if (store.invalidateDocPool) store.invalidateDocPool();
        store.resetHistory('导入界面');
        await DC.projects.saveNow();
        let report = null;
        try { if (DC.io.importReport) report = DC.io.importReport(d, text); } catch (e) { report = null; }
        afterWrite();
        return {
          doc_id: d.id, name: d.name, comps: (d.comps || []).length,
          match: d.match === 'custom' ? (d.matchCustom || d.name) : d.match,
          canvas: d.canvas,
          yaml_warnings: yamlWarnings,
          canvas_note: canvasNote,
          import_report: report
        };
      }
    },
    {
      name: 'dc_export_yaml', title: '导出界面 YAML', domain: 'docs', perm: 'core', readOnly: true,
      description: '返回一个界面的导出 YAML 文本与 lint 体检结果（errors / warns），用于核对导出内容。',
      inputSchema: {
        type: 'object',
        properties: { doc_id: S_DOC, screenshot: S_SCREENSHOT },
        additionalProperties: false
      },
      handler: async (args) => {
        const d = resolveDoc(args.doc_id);
        const yaml = util.exportDocYamlText(d);
        const r = DC.io.lint(d) || { errors: [], warns: [] };
        return { doc_id: d.id, name: d.name, yaml: yaml, lint: { errors: r.errors || [], warns: r.warns || [] } };
      }
    },
    {
      name: 'dc_export_project', title: '导出项目包（.dcproj）', domain: 'projects', perm: 'core', write: true, destructive: true,
      description: '把当前项目（含界面与项目素材）导出为自包含的 .dcproj 项目包到指定绝对路径（必须是 .dcproj 结尾，目录需已存在；同名文件会被覆盖）。仅桌面程序可用，需在编辑器内确认。',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '输出的绝对路径，例如 D:\\备份\\我的项目.dcproj' }
        },
        required: ['path'],
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        const p = requireProject();
        const outPath = String(args.path || '').trim();
        if (!outPath || outPath.indexOf('\u0000') >= 0) throw new Error('path 不能为空');
        const api = window.electronAPI;
        if (!api || typeof api.zipBeginAt !== 'function' || typeof api.zipAdd !== 'function' || typeof api.zipEnd !== 'function') {
          throw new Error('导出项目包仅在桌面程序中可用');
        }
        await DC.saveNow();
        const begin = await api.zipBeginAt({ path: outPath });
        if (!begin || !begin.ok) throw new Error('无法创建导出文件：' + ((begin && begin.error) || '未知错误'));
        let finished = false;
        let entries = 0, bytes = 0;
        try {
          await DC.io.buildProjectFiles(p, null, async (f) => {
            if (ctx && ctx.signal && ctx.signal.aborted) throw new Error('请求已取消');
            const r = await api.zipAdd({ token: begin.token, name: f.name, data: f.data });
            if (!r || !r.ok) throw new Error((r && r.error) || '写入 ZIP 失败');
            entries++;
            bytes += f.data ? (f.data.length || f.data.byteLength || 0) : 0;
          });
          const end = await api.zipEnd({ token: begin.token });
          if (!end || !end.ok) throw new Error((end && end.error) || 'ZIP 收尾失败');
          finished = true;
          return { ok: true, path: end.path || outPath, entries: entries, bytes: bytes };
        } catch (e) {
          if (!finished) { try { await api.zipAbort({ token: begin.token }); } catch (e2) { /* ignore */ } }
          throw e;
        }
      }
    },

    /* ---------------- 域 2：组件与批量编辑 ---------------- */
    {
      name: 'dc_list_components', title: '列出组件', domain: 'components', perm: 'core', readOnly: true,
      description: '列出指定界面的组件（可按 type 或关键字筛选），返回 id、名称、类型、父级、位置尺寸与动作触发器。',
      inputSchema: {
        type: 'object',
        properties: {
          doc_id: S_DOC,
          type: { type: 'string', description: '只看某种类型（texture / label / slot / textbox / entity / hit / group / foreach …）' },
          query: { type: 'string', description: '按名称或文字内容过滤' },
          limit: { type: 'number', description: '最多返回多少条（默认 200，最大 500）' },
          offset: { type: 'number', description: '跳过前多少条（默认 0）' },
          screenshot: S_SCREENSHOT
        },
        additionalProperties: false
      },
      handler: async (args) => {
        const d = resolveDoc(args.doc_id);
        const q = args.query ? String(args.query).toLowerCase() : '';
        const list = (d.comps || []).filter((c) => {
          if (args.type && c.type !== args.type) return false;
          if (q) {
            const hay = [c.name, c.id, c.p && c.p.text, c.p && c.p.texture, Array.isArray(c.p && c.p.texts) ? c.p.texts.join(' ') : (c.p && c.p.texts)].join(' ').toLowerCase();
            if (hay.indexOf(q) < 0) return false;
          }
          return true;
        }).map((c) => ({
          id: c.id, name: c.name, type: c.type, parent: c.parent || null,
          x: c.p.x, y: c.p.y, width: c.p.width, height: c.p.height,
          actions: Object.keys(c.actions || {}).filter((k) => String(c.actions[k] || '').trim())
        }));
        return Object.assign({ doc_id: d.id, name: d.name }, util.pageSlice(list, args, 200, 500));
      }
    },
    {
      name: 'dc_get_component', title: '读取单个组件', domain: 'components', perm: 'core', readOnly: true,
      description: '读取一个组件的完整数据（属性 p、动作 actions、动画 anim、父级等），并附带计算后的视觉外框与子组件 id。',
      inputSchema: {
        type: 'object',
        properties: { doc_id: S_DOC, id: S_ID, screenshot: S_SCREENSHOT },
        required: ['id'],
        additionalProperties: false
      },
      handler: async (args) => {
        const d = resolveDoc(args.doc_id);
        const c = findComp(d, args.id);
        let box = null;
        try {
          if (S.active === d.id) box = DC.render.visualBox(c);
        } catch (e) { box = null; }
        return {
          doc_id: d.id, component: clone(c), box: box,
          children: (d.comps || []).filter((x) => x.parent === c.id).map((x) => ({ id: x.id, name: x.name, type: x.type }))
        };
      }
    },
    {
      name: 'dc_add_components', title: '批量新增组件', domain: 'components', perm: 'core', write: true, visual: true,
      description: '一次事务批量新增组件（单步撤销）。每项：{ type, name?, key?, props?, actions?, parent?, locked?, frozen?, off? }。type 见 dc_get_schema；key 是本批次临时标识，可被同批其他项的 parent 引用；parent 也可填已存在组件的 id 或名称；自动保证组件名唯一。',
      inputSchema: {
        type: 'object',
        properties: {
          doc_id: S_DOC,
          comps: {
            type: 'array',
            minItems: 1,
            maxItems: 200,
            items: {
              type: 'object',
              properties: {
                type: { type: 'string', description: '组件类型：texture/label/slot/textbox/entity/hit/group/foreach/import/embed' },
                name: { type: 'string', description: '组件名（留空自动命名）' },
                key: { type: 'string', description: '本批次临时标识（供同批 parent 引用）' },
                props: S_PROPS,
                actions: S_ACTIONS,
                parent: { type: ['string', 'null'], description: '父组件 id / 名称 / 同批 key' },
                locked: S_BOOL, frozen: S_BOOL, off: S_BOOL
              },
              required: ['type'],
              additionalProperties: false
            }
          },
          screenshot: S_SCREENSHOT
        },
        required: ['comps'],
        additionalProperties: false
      },
      handler: async (args) => {
        if (!Array.isArray(args.comps) || !args.comps.length) throw new Error('comps 必须是非空数组');
        if (args.comps.length > 200) throw new Error('单次最多新增 200 个组件');
        const d = resolveDoc(args.doc_id);
        requireProject();
        activateDoc(d);
        const TYPES = DC.schema.TYPES || {};
        const ACTIONS = DC.schema.ACTIONS || [];
        const warnings = [];
        const fresh = [];
        const keyMap = Object.create(null);
        const taken = new Set((d.comps || []).map((c) => c.name));
        const nameToNew = new Map();
        const items = args.comps.map((item, idx) => {
          if (!item || typeof item !== 'object') throw new Error('第 ' + (idx + 1) + ' 项不是对象');
          const type = String(item.type || '');
          if (!TYPES[type]) throw new Error('第 ' + (idx + 1) + ' 项：未知组件类型「' + type + '」（可用：' + Object.keys(TYPES).join(' / ') + '）');
          const c = store.createComp(type);
          const ws = applyProps(c, item.props, { warnUnknown: true });
          ws.forEach((w) => warnings.push((item.name || ('第' + (idx + 1) + '项')) + '：' + w));
          if (item.actions) applyActions(c, item.actions, ACTIONS);
          if (item.locked !== undefined) c.locked = !!item.locked;
          if (item.frozen !== undefined) c.frozen = !!item.frozen;
          if (item.off !== undefined) c.off = !!item.off;
          let want = String(item.name || '').trim() || c.name;
          let finalName = want;
          let n = 2;
          while (taken.has(finalName)) finalName = want + '_' + (n++);
          taken.add(finalName);
          c.name = finalName;
          if (item.key) keyMap[String(item.key)] = c;
          nameToNew.set(finalName, c);
          fresh.push(c);
          return { c: c, rawParent: item.parent, idx: idx, key: item.key };
        });
        const byExisting = (key) => (d.comps || []).find((x) => x.id === key || x.name === key) || null;
        const freshIds = new Set(fresh.map((c) => c.id));
        items.forEach((it) => {
          if (it.rawParent === undefined || it.rawParent === null || it.rawParent === '') return;
          const pk = String(it.rawParent);
          let parent = byExisting(pk);
          if (!parent) {
            if (keyMap[pk]) parent = keyMap[pk];
            else if (nameToNew.has(pk)) parent = nameToNew.get(pk);
            else {
              const hitFresh = fresh.find((c) => c.id === pk);
              if (hitFresh) parent = hitFresh;
            }
          }
          if (!parent) throw new Error('第 ' + (it.idx + 1) + ' 项的 parent 找不到：' + pk);
          if (parent === it.c) throw new Error('第 ' + (it.idx + 1) + ' 项的 parent 不能是自己');
          it.c.parent = parent.id;
        });
        /* 检测新组件之间的父级环 */
        fresh.forEach((c) => {
          let cur = c.parent;
          const seen = new Set([c.id]);
          while (cur) {
            if (seen.has(cur)) throw new Error('组件父子关系出现循环（「' + c.name + '」）');
            seen.add(cur);
            const pc = fresh.find((x) => x.id === cur) || (d.comps || []).find((x) => x.id === cur);
            cur = pc ? pc.parent : null;
          }
        });
        store.transaction(() => {
          d.comps = d.comps || [];
          fresh.forEach((c) => d.comps.push(c));
        }, 'AI：新增 ' + fresh.length + ' 个组件');
        afterWrite();
        return {
          doc_id: d.id,
          created: fresh.map((c) => ({ id: c.id, name: c.name, type: c.type, parent: c.parent || null })),
          count: fresh.length,
          warnings: warnings
        };
      }
    },
    {
      name: 'dc_update_components', title: '批量修改组件', domain: 'components', perm: 'core', write: true, visual: true,
      description: '一次事务批量修改组件（单步撤销）。每项：{ id（组件 id 或当前名称）, props（null 删除键）, actions（null 删除触发器）, rename（改名并自动同步表达式引用与唯一名）, parent（null 置顶）, locked / frozen / off }。',
      inputSchema: {
        type: 'object',
        properties: {
          doc_id: S_DOC,
          updates: {
            type: 'array',
            minItems: 1,
            maxItems: 200,
            items: {
              type: 'object',
              properties: {
                id: S_ID,
                props: S_PROPS,
                actions: S_ACTIONS,
                rename: { type: 'string', description: '新组件名（自动保证唯一并同步引用）' },
                parent: { type: ['string', 'null'], description: '父组件 id / 名称；null 设为顶层' },
                locked: S_BOOL, frozen: S_BOOL, off: S_BOOL
              },
              required: ['id'],
              additionalProperties: false
            }
          },
          screenshot: S_SCREENSHOT
        },
        required: ['updates'],
        additionalProperties: false
      },
      handler: async (args) => {
        if (!Array.isArray(args.updates) || !args.updates.length) throw new Error('updates 必须是非空数组');
        const d = resolveDoc(args.doc_id);
        requireProject();
        activateDoc(d);
        const ACTIONS = DC.schema.ACTIONS || [];
        const warnings = [];
        const plan = args.updates.map((u, idx) => {
          if (!u || typeof u !== 'object') throw new Error('第 ' + (idx + 1) + ' 项不是对象');
          const c = findComp(d, u.id);
          return { u: u, c: c, idx: idx };
        });
        /* 改名先去重，再统一同步引用 */
        const taken = new Set((d.comps || []).map((c) => c.name));
        const renameMap = {};
        plan.forEach((p) => {
          if (p.u.rename === undefined) return;
          const want = String(p.u.rename || '').trim();
          if (!want) throw new Error('第 ' + (p.idx + 1) + ' 项 rename 不能为空');
          taken.delete(p.c.name);
          let final = want, n = 2;
          while (taken.has(final)) final = want + '_' + (n++);
          taken.add(final);
          if (final !== p.c.name) renameMap[p.c.name] = final;
          p.newName = final;
        });
        /* 校验父级与动作：同批改名后互相用新名字引用也要能解析 */
        const finalNameById = new Map();
        (d.comps || []).forEach((c) => finalNameById.set(c.id, c.name));
        plan.forEach((p) => { if (p.newName !== undefined) finalNameById.set(p.c.id, p.newName); });
        plan.forEach((p) => {
          if (p.u.actions) {
            Object.keys(p.u.actions).forEach((k) => {
              if (ACTIONS.indexOf(k) < 0) throw new Error('第 ' + (p.idx + 1) + ' 项：未知动作触发器 ' + k);
            });
          }
          if (p.u.parent !== undefined && p.u.parent !== null && p.u.parent !== '') {
            const pk = String(p.u.parent);
            const parent = (d.comps || []).find((x) => x.id === pk)
              || (d.comps || []).find((x) => finalNameById.get(x.id) === pk)
              || (d.comps || []).find((x) => x.name === pk)
              || null;
            if (!parent) throw new Error('第 ' + (p.idx + 1) + ' 项：父组件不存在：' + pk);
            if (parent === p.c) throw new Error('第 ' + (p.idx + 1) + ' 项：父组件不能是自己');
            p.parentId = parent.id;
          } else if (p.u.parent === null || p.u.parent === '') {
            p.parentId = null;
          }
        });
        /* 批量修改后的最终父子图做一次查环：不能挂到自己的后代下，也不能 A↔B 互挂 */
        const plannedParent = new Map();
        plan.forEach((p) => { if (p.parentId !== undefined) plannedParent.set(p.c.id, p.parentId); });
        plan.forEach((p) => {
          if (p.parentId === undefined) return;
          let cur = p.parentId || null;
          const seen = new Set([p.c.id]);
          while (cur) {
            if (seen.has(cur)) throw new Error('第 ' + (p.idx + 1) + ' 项：父级调整后会形成组件父子循环');
            seen.add(cur);
            const pc = (d.comps || []).find((x) => x.id === cur);
            if (!pc) break;
            cur = plannedParent.has(pc.id) ? plannedParent.get(pc.id) : (pc.parent || null);
          }
        });
        store.transaction(() => {
          plan.forEach((p) => {
            const c = p.c;
            if (p.u.props) {
              const ws = applyProps(c, p.u.props, { warnUnknown: true });
              ws.forEach((w) => warnings.push(c.name + '：' + w));
            }
            if (p.u.actions) applyActions(c, p.u.actions, null);
            if (p.newName !== undefined) c.name = p.newName;
            if (p.parentId !== undefined) {
              c.parent = p.parentId;
              if (p.parentId === null && c.pos) c.pos = null;
            }
            if (p.u.locked !== undefined) c.locked = !!p.u.locked;
            if (p.u.frozen !== undefined) c.frozen = !!p.u.frozen;
            if (p.u.off !== undefined) c.off = !!p.u.off;
          });
          if (Object.keys(renameMap).length) {
            if (DC.ops && DC.ops.applyRenameMap) { try { DC.ops.applyRenameMap(renameMap, [d]); } catch (e) { /* ignore */ } }
            syncRenameInArrays(d, renameMap);
          }
        }, 'AI：修改 ' + plan.length + ' 个组件');
        afterWrite();
        return {
          doc_id: d.id,
          updated: plan.map((p) => ({ id: p.c.id, name: p.c.name, type: p.c.type })),
          renamed: renameMap,
          warnings: warnings
        };
      }
    },
    {
      name: 'dc_remove_components', title: '批量删除组件', domain: 'components', perm: 'core', write: true, visual: true,
      description: '一次事务批量删除组件（包含其全部子组件，单步撤销）。ids 可填组件 id 或名称。',
      inputSchema: {
        type: 'object',
        properties: {
          doc_id: S_DOC,
          ids: { type: 'array', items: { type: 'string' }, minItems: 1, description: '要删除的组件 id 或名称列表' },
          screenshot: S_SCREENSHOT
        },
        required: ['ids'],
        additionalProperties: false
      },
      handler: async (args) => {
        if (!Array.isArray(args.ids) || !args.ids.length) throw new Error('ids 必须是非空数组');
        const d = resolveDoc(args.doc_id);
        requireProject();
        activateDoc(d);
        const comps = d.comps || [];
        const kill = new Set();
        const roots = [];
        args.ids.forEach((k) => {
          const c = findComp(d, k);
          if (kill.has(c.id)) return;
          roots.push(c);
          const walk = (id) => {
            if (kill.has(id)) return;
            kill.add(id);
            comps.filter((x) => x.parent === id).forEach((x) => walk(x.id));
          };
          walk(c.id);
        });
        const names = comps.filter((c) => kill.has(c.id)).map((c) => c.name);
        store.transaction(() => {
          d.comps = comps.filter((c) => !kill.has(c.id));
        }, 'AI：删除 ' + roots.length + ' 组组件');
        S.sel = [];
        afterWrite();
        return { doc_id: d.id, removed: kill.size, names: names.slice(0, 40) };
      }
    },
    {
      name: 'dc_duplicate_components', title: '批量复制组件', domain: 'components', perm: 'core', write: true, visual: true,
      description: '复制组件及其子组件（新 id、名称加 _copy、自动唯一、可设偏移），单步撤销。',
      inputSchema: {
        type: 'object',
        properties: {
          doc_id: S_DOC,
          ids: { type: 'array', items: { type: 'string' }, minItems: 1 },
          offset_x: { type: 'number', description: '水平偏移（默认 10）' },
          offset_y: { type: 'number', description: '垂直偏移（默认 10）' },
          screenshot: S_SCREENSHOT
        },
        required: ['ids'],
        additionalProperties: false
      },
      handler: async (args) => {
        if (!Array.isArray(args.ids) || !args.ids.length) throw new Error('ids 必须是非空数组');
        const d = resolveDoc(args.doc_id);
        requireProject();
        activateDoc(d);
        const comps = d.comps || [];
        const roots = args.ids.map((k) => findComp(d, k));
        const rootSet = new Set(roots.map((c) => c.id));
        // 去掉「父组件也在复制列表里」的子组件，避免重复
        const isDescendantOfRoot = (c) => {
          let cur = c.parent;
          const guard = new Set();
          while (cur && !guard.has(cur)) {
            guard.add(cur);
            if (rootSet.has(cur)) return true;
            const pc = comps.find((x) => x.id === cur);
            cur = pc ? pc.parent : null;
          }
          return false;
        };
        const topRoots = roots.filter((c) => !isDescendantOfRoot(c));
        const dx = Number.isFinite(Number(args.offset_x)) ? Number(args.offset_x) : 10;
        const dy = Number.isFinite(Number(args.offset_y)) ? Number(args.offset_y) : 10;
        const taken = new Set(comps.map((c) => c.name));
        const nameMap = {};
        const clones = [];
        const make = (src, parentId) => {
          const nc = clone(src);
          nc.id = store.uid('c');
          let base = (src.name || '组件') + '_copy';
          let nm = base, n = 2;
          while (taken.has(nm)) nm = base + (n++);
          taken.add(nm);
          if (nm !== src.name) nameMap[src.name] = nm;
          nc.name = nm;
          nc.parent = parentId || null;
          nc.frozen = false;
          if (typeof nc.p.x === 'number') nc.p.x = Math.round((nc.p.x + dx) * 100) / 100;
          if (typeof nc.p.y === 'number') nc.p.y = Math.round((nc.p.y + dy) * 100) / 100;
          clones.push(nc);
          comps.filter((x) => x.parent === src.id).forEach((k) => make(k, nc.id));
          return nc;
        };
        topRoots.forEach((r) => make(r, r.parent || null));
        if (Object.keys(nameMap).length && DC.ops && DC.ops.remapRefs) {
          try { DC.ops.remapRefs(clones, nameMap); } catch (e) { /* ignore */ }
        }
        store.transaction(() => {
          d.comps = comps.concat(clones);
        }, 'AI：复制 ' + clones.length + ' 个组件');
        afterWrite();
        return {
          doc_id: d.id, count: clones.length,
          created: clones.map((c) => ({ id: c.id, name: c.name, type: c.type, parent: c.parent || null }))
        };
      }
    },
    {
      name: 'dc_reorder_components', title: '调整组件层级', domain: 'components', perm: 'core', write: true, visual: true,
      description: '调整组件在数组中的层级顺序（后面的绘制在上层）。可用 mode=front/back/up/down 或 to_index（0 起）。',
      inputSchema: {
        type: 'object',
        properties: {
          doc_id: S_DOC,
          id: S_ID,
          mode: { type: 'string', enum: ['front', 'back', 'up', 'down'] },
          to_index: { type: 'number' },
          screenshot: S_SCREENSHOT
        },
        required: ['id'],
        additionalProperties: false
      },
      handler: async (args) => {
        const d = resolveDoc(args.doc_id);
        requireProject();
        activateDoc(d);
        const c = findComp(d, args.id);
        const comps = d.comps || [];
        const from = comps.indexOf(c);
        const len = comps.length;
        let to = from;
        if (args.mode === 'front') to = len - 1;
        else if (args.mode === 'back') to = 0;
        else if (args.mode === 'up') to = Math.min(len - 1, from + 1);
        else if (args.mode === 'down') to = Math.max(0, from - 1);
        else if (args.to_index !== undefined) to = Math.max(0, Math.min(len - 1, Math.round(Number(args.to_index) || 0)));
        else throw new Error('需要提供 mode（front/back/up/down）或 to_index');
        if (to === from) return { doc_id: d.id, id: c.id, name: c.name, from: from, to: to, note: '位置没有变化' };
        store.transaction(() => {
          const list = (d.comps || []).slice();
          list.splice(from, 1);
          list.splice(to, 0, c);
          d.comps = list;
        }, 'AI：调整层级');
        afterWrite();
        return { doc_id: d.id, id: c.id, name: c.name, from: from, to: to };
      }
    },
    {
      name: 'dc_layout_components', title: '对齐与分布', domain: 'components', perm: 'core', write: true, visual: true,
      description: '对一组组件做对齐（left/hcenter/right/top/vcenter/bottom）或等距分布（distribute=h/v，至少 3 个）。用表达式写的坐标会按位移修正常数项。',
      inputSchema: {
        type: 'object',
        properties: {
          doc_id: S_DOC,
          ids: { type: 'array', items: { type: 'string' }, description: '目标组件 id 或名称（不填则用当前编辑器选区）' },
          align: { type: 'string', enum: ['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom'] },
          distribute: { type: 'string', enum: ['h', 'v'] },
          screenshot: S_SCREENSHOT
        },
        additionalProperties: false
      },
      handler: async (args) => {
        if (!args.align && !args.distribute) throw new Error('需要提供 align 或 distribute');
        const d = resolveDoc(args.doc_id);
        requireProject();
        activateDoc(d);
        let targets;
        if (Array.isArray(args.ids) && args.ids.length) targets = args.ids.map((k) => findComp(d, k));
        else {
          const sel = (S.sel || []).map((id) => (d.comps || []).find((c) => c.id === id)).filter(Boolean);
          if (!sel.length) throw new Error('没有指定 ids，且当前编辑器没有选中组件');
          targets = sel;
        }
        targets = targets.filter((c, i, arr) => arr.indexOf(c) === i);
        if (targets.length < 2) throw new Error('至少需要 2 个组件');
        const boxOf = (c) => DC.render.visualBox(c);
        const shift = (c, axis, delta) => {
          if (!delta) return false;
          const v = c.p[axis];
          if (typeof v === 'number') { c.p[axis] = Math.round((v + delta) * 100) / 100; return true; }
          if (v === undefined || v === null || v === '') { c.p[axis] = Math.round(delta * 100) / 100; return true; }
          if (typeof v === 'string') { c.p[axis] = DC.render.shiftExpr(v, delta); return true; }
          return false;
        };
        const moved = new Set();
        store.transaction(() => {
          if (args.distribute) {
            if (targets.length < 3) throw new Error('等距分布至少需要 3 个组件');
            const horizontal = args.distribute === 'h';
            const sorted = targets.slice().sort((a, b) => {
              const ba = boxOf(a), bb = boxOf(b);
              return horizontal ? (ba.x - bb.x) : (ba.y - bb.y);
            });
            const boxes = sorted.map(boxOf);
            const first = boxes[0], last = boxes[boxes.length - 1];
            const totalSize = boxes.reduce((n, b) => n + (horizontal ? b.w : b.h), 0);
            const span = horizontal ? (last.x + last.w - first.x) : (last.y + last.h - first.y);
            const gap = (span - totalSize) / (sorted.length - 1);
            let pos = horizontal ? (first.x + first.w + gap) : (first.y + first.h + gap);
            for (let i = 1; i < sorted.length - 1; i++) {
              const b = boxes[i];
              const delta = pos - (horizontal ? b.x : b.y);
              if (shift(sorted[i], horizontal ? 'x' : 'y', delta)) moved.add(sorted[i].id);
              pos += (horizontal ? b.w : b.h) + gap;
            }
          }
          if (args.align) {
            const boxes = targets.map(boxOf);
            const minX = Math.min.apply(null, boxes.map((b) => b.x));
            const maxX = Math.max.apply(null, boxes.map((b) => b.x + b.w));
            const minY = Math.min.apply(null, boxes.map((b) => b.y));
            const maxY = Math.max.apply(null, boxes.map((b) => b.y + b.h));
            targets.forEach((c, i) => {
              const b = boxes[i];
              let dx = 0, dy = 0;
              if (args.align === 'left') dx = minX - b.x;
              else if (args.align === 'right') dx = maxX - (b.x + b.w);
              else if (args.align === 'hcenter') dx = (minX + maxX) / 2 - (b.x + b.w / 2);
              else if (args.align === 'top') dy = minY - b.y;
              else if (args.align === 'bottom') dy = maxY - (b.y + b.h);
              else if (args.align === 'vcenter') dy = (minY + maxY) / 2 - (b.y + b.h / 2);
              if (shift(c, 'x', dx)) moved.add(c.id);
              if (shift(c, 'y', dy)) moved.add(c.id);
            });
          }
        }, (args.align ? 'AI：对齐组件 · ' + args.align : '') + (args.align && args.distribute ? ' + ' : '') + (args.distribute ? 'AI：分布组件 · ' + args.distribute : '') || 'AI：对齐组件');
        afterWrite();
        return { doc_id: d.id, align: args.align || '', distribute: args.distribute || '', changed: moved.size, changed_ids: Array.from(moved) };
      }
    },
    {
      name: 'dc_group_components', title: '打组与解组', domain: 'components', perm: 'core', write: true, visual: true,
      description: '把多选组件打成一个分组（action=group，至少 2 个），或解开选中的分组/循环器（action=ungroup，自动展开坐标引用）。',
      inputSchema: {
        type: 'object',
        properties: {
          doc_id: S_DOC,
          action: { type: 'string', enum: ['group', 'ungroup'] },
          ids: { type: 'array', items: { type: 'string' }, description: '目标组件 id 或名称（不填用当前选区）' },
          name: { type: 'string', description: '分组名称（action=group 时可选）' },
          screenshot: S_SCREENSHOT
        },
        required: ['action'],
        additionalProperties: false
      },
      handler: async (args) => {
        const d = resolveDoc(args.doc_id);
        requireProject();
        activateDoc(d);
        let targets;
        if (Array.isArray(args.ids) && args.ids.length) targets = args.ids.map((k) => findComp(d, k));
        else targets = (S.sel || []).map((id) => (d.comps || []).find((c) => c.id === id)).filter(Boolean);
        if (!targets.length) throw new Error('没有指定 ids，且当前编辑器没有选中组件');
        if (args.action === 'group') {
          if (targets.length < 2) throw new Error('打组至少需要 2 个组件');
          const ids = targets.map((c) => c.id);
          const set = new Set();
          ids.forEach((id) => {
            set.add(id);
            const walk = (pid) => (d.comps || []).filter((c) => c.parent === pid).forEach((k) => { if (!set.has(k.id)) { set.add(k.id); walk(k.id); } });
            walk(id);
          });
          const arr = Array.from(set).map((id) => (d.comps || []).find((c) => c.id === id)).filter(Boolean);
          const boxes = arr.map((c) => DC.render.visualBox(c));
          const x1 = Math.min.apply(null, boxes.map((b) => b.x));
          const y1 = Math.min.apply(null, boxes.map((b) => b.y));
          const x2 = Math.max.apply(null, boxes.map((b) => b.x + b.w));
          const y2 = Math.max.apply(null, boxes.map((b) => b.y + b.h));
          const g = store.createComp('group', {
            x: Math.round(x1), y: Math.round(y1),
            width: Math.max(1, Math.round(x2 - x1)), height: Math.max(1, Math.round(y2 - y1))
          });
          g.name = uniqueCompName(d, args.name || '分组', g);
          const list = d.comps || [];
          const idxs = ids.map((id) => list.findIndex((c) => c.id === id)).filter((i) => i >= 0);
          const at = idxs.length ? Math.min.apply(null, idxs) : list.length;
          store.transaction(() => {
            const cur = (d.comps || []).slice();
            cur.splice(at, 0, g);
            ids.forEach((id) => {
              const c = cur.find((x) => x.id === id);
              if (!c) return;
              c.parent = g.id;
              if (DC.ops && DC.ops.posMakeParent) { try { DC.ops.posMakeParent(c, g.name); } catch (e) { /* ignore */ } }
            });
            d.comps = cur;
          }, 'AI：打组');
          S.sel = [g.id];
          afterWrite();
          return { doc_id: d.id, action: 'group', group: { id: g.id, name: g.name }, children: ids.length };
        }
        // ungroup
        const groups = targets.filter((c) => c.type === 'group' || c.type === 'foreach');
        if (!groups.length) throw new Error('选中的组件里没有分组或循环器');
        S.sel = groups.map((c) => c.id);
        DC.app.ungroupSelection();
        afterWrite();
        return { doc_id: d.id, action: 'ungroup', ungrouped: groups.map((g) => ({ id: g.id, name: g.name })) };
      }
    },
    {
      name: 'dc_search_project', title: '全项目搜索', domain: 'components', perm: 'core', readOnly: true,
      description: '在当前项目所有界面里搜索文本（组件名、槽位名、文字/提示、所有属性、动作、函数）。scope：all（默认）/ names / text / actions / funcs。',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          doc_id: { type: 'string', description: '只搜某个界面（可选）' },
          scope: { type: 'string', enum: ['all', 'names', 'text', 'actions', 'funcs'] },
          case_sensitive: S_BOOL,
          screenshot: S_SCREENSHOT
        },
        required: ['query'],
        additionalProperties: false
      },
      handler: async (args) => {
        const q = String(args.query || '');
        if (!q) throw new Error('query 不能为空');
        requireProject();
        const cs = !!args.case_sensitive;
        const needle = cs ? q : q.toLowerCase();
        const scope = args.scope || 'all';
        const docs = args.doc_id ? [resolveDoc(args.doc_id)] : (S.order || []).map((id) => S.docs[id]).filter(Boolean);
        const hits = [];
        let total = 0;
        const test = (s) => {
          const str = String(s === undefined || s === null ? '' : s);
          const idx = (cs ? str : str.toLowerCase()).indexOf(needle);
          return idx;
        };
        const push = (hit) => { total++; if (hits.length < 200) hits.push(hit); };
        docs.forEach((d) => {
          if (scope === 'all' || scope === 'names') {
            let idx = test(d.name);
            if (idx >= 0) push({ docId: d.id, docName: d.name, field: '界面名', index: idx, snippet: d.name });
          }
          (d.comps || []).forEach((c) => {
            if (scope === 'all' || scope === 'names') {
              let idx = test(c.name);
              if (idx >= 0) push({ docId: d.id, docName: d.name, compId: c.id, compName: c.name, field: '组件名', index: idx, snippet: c.name });
              if (c.p && c.p.identifier !== undefined) {
                idx = test(c.p.identifier);
                if (idx >= 0) push({ docId: d.id, docName: d.name, compId: c.id, compName: c.name, field: '槽位名 identifier', index: idx, snippet: String(c.p.identifier) });
              }
            }
            if (scope === 'all' || scope === 'text') {
              ['text', 'texts', 'tip'].forEach((k) => {
                const v = c.p && c.p[k];
                if (v === undefined || v === null) return;
                if (Array.isArray(v)) {
                  v.forEach((x, i) => {
                    const idx = test(x);
                    if (idx >= 0) push({ docId: d.id, docName: d.name, compId: c.id, compName: c.name, field: k + '[' + i + ']', index: idx, snippet: String(x).slice(0, 160) });
                  });
                } else {
                  const idx = test(v);
                  if (idx >= 0) push({ docId: d.id, docName: d.name, compId: c.id, compName: c.name, field: k, index: idx, snippet: String(v).slice(0, 160) });
                }
              });
            }
            if (scope === 'all') {
              Object.keys(c.p || {}).forEach((k) => {
                if (k === 'text' || k === 'texts' || k === 'tip' || k === 'identifier') return;
                const v = c.p[k];
                if (typeof v !== 'string') return;
                const idx = test(v);
                if (idx >= 0) push({ docId: d.id, docName: d.name, compId: c.id, compName: c.name, field: k, index: idx, snippet: v.slice(0, 160) });
              });
            }
            if (scope === 'all' || scope === 'actions') {
              Object.keys(c.actions || {}).forEach((k) => {
                const v = String(c.actions[k] || '');
                const idx = test(v);
                if (idx >= 0) push({ docId: d.id, docName: d.name, compId: c.id, compName: c.name, field: 'actions.' + k, index: idx, snippet: v.slice(0, 160) });
              });
            }
          });
          if (scope === 'all' || scope === 'funcs') {
            ['funcs', 'funcExtra'].forEach((fk) => {
              Object.keys(d[fk] || {}).forEach((k) => {
                const v = String(d[fk][k] || '');
                const idx = test(v);
                if (idx >= 0) push({ docId: d.id, docName: d.name, field: fk + '.' + k, index: idx, snippet: v.slice(0, 160) });
              });
            });
          }
        });
        return { query: q, scope: scope, total: total, truncated: total > hits.length, hits: hits };
      }
    },
    {
      name: 'dc_replace_text', title: '全项目替换文本', domain: 'components', perm: 'core', write: true, destructive: true, visual: true,
      description: '在当前项目（或指定界面）里做文本替换：组件名/槽位名/文字/提示/属性/动作/函数全部替换，组件改名会同步表达式引用。必须传 confirm: true 并在编辑器内确认。',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          replacement: { type: 'string' },
          scope: { type: 'string', enum: ['all', 'names', 'text', 'actions', 'funcs'] },
          doc_id: { type: 'string', description: '只替换某个界面（可选）' },
          case_sensitive: S_BOOL,
          confirm: { type: 'boolean', description: '必须显式传 true' },
          screenshot: S_SCREENSHOT
        },
        required: ['query', 'replacement', 'confirm'],
        additionalProperties: false
      },
      handler: async (args) => {
        if (args.confirm !== true) throw new Error('全项目替换需要传 confirm: true');
        const q = String(args.query || '');
        if (!q) throw new Error('query 不能为空');
        requireProject();
        const to = String(args.replacement === undefined ? '' : args.replacement);
        const cs = !!args.case_sensitive;
        const scope = args.scope || 'all';
        const docs = args.doc_id ? [resolveDoc(args.doc_id)] : (S.order || []).map((id) => S.docs[id]).filter(Boolean);
        const needle = cs ? q : q.toLowerCase();
        const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(escRe(q), cs ? 'g' : 'gi');
        const has = (v) => {
          const str = String(v === undefined || v === null ? '' : v);
          return (cs ? str : str.toLowerCase()).indexOf(needle) >= 0;
        };
        const doRepl = (v) => String(v === undefined || v === null ? '' : v).replace(re, () => to);
        let replaced = 0;
        const renamed = [];
        const docStats = {};
        store.transaction(() => {
          docs.forEach((d) => {
            let docCount = 0;
            const renameMap = {};
            const renameTargets = [];
            const takenNames = new Set((d.comps || []).map((x) => x.name));
            const newNames = new Set();
            (d.comps || []).forEach((c) => {
              if (scope === 'all' || scope === 'names') {
                if (has(c.name)) {
                  const want = doRepl(c.name);
                  /* used 要包含本批已经确定的新名字：不区分大小写的替换可能把不同旧名折叠成同一个新名 */
                  takenNames.delete(c.name);
                  let final = want, n = 2;
                  while (takenNames.has(final) || newNames.has(final)) final = want + '_' + (n++);
                  newNames.add(final);
                  if (has(c.name)) { renameMap[c.name] = final; renameTargets.push({ c: c, final: final, old: c.name }); docCount++; replaced++; }
                }
                if (scope === 'all' && c.p && typeof c.p.identifier === 'string' && has(c.p.identifier)) {
                  c.p.identifier = doRepl(c.p.identifier); docCount++; replaced++;
                }
              }
              if (scope === 'all' || scope === 'text') {
                ['text', 'texts', 'tip'].forEach((k) => {
                  const v = c.p && c.p[k];
                  if (typeof v === 'string' && has(v)) { c.p[k] = doRepl(v); docCount++; replaced++; }
                  else if (Array.isArray(v)) {
                    v.forEach((x, i) => {
                      if (typeof x === 'string' && has(x)) { v[i] = doRepl(x); docCount++; replaced++; }
                    });
                  }
                });
              }
              if (scope === 'all') {
                Object.keys(c.p || {}).forEach((k) => {
                  if (k === 'text' || k === 'texts' || k === 'tip' || k === 'identifier') return;
                  const v = c.p[k];
                  if (typeof v === 'string' && has(v)) { c.p[k] = doRepl(v); docCount++; replaced++; }
                });
              }
              if (scope === 'all' || scope === 'actions') {
                Object.keys(c.actions || {}).forEach((k) => {
                  const v = String(c.actions[k] || '');
                  if (has(v)) { c.actions[k] = doRepl(v); docCount++; replaced++; }
                });
              }
            });
            if (scope === 'all' || scope === 'funcs') {
              ['funcs', 'funcExtra'].forEach((fk) => {
                Object.keys(d[fk] || {}).forEach((k) => {
                  const v = String(d[fk][k] || '');
                  if (has(v)) { d[fk][k] = doRepl(v); docCount++; replaced++; }
                });
              });
            }
            if (renameTargets.length) {
              renameTargets.forEach((r) => { r.c.name = r.final; renamed.push({ docId: d.id, docName: d.name, from: r.old, to: r.final }); });
              if (DC.ops && DC.ops.applyRenameMap) { try { DC.ops.applyRenameMap(renameMap, [d]); } catch (e) { /* ignore */ } }
              syncRenameInArrays(d, renameMap);
            }
            if (docCount) docStats[d.name] = docCount;
          });
        }, 'AI：全项目替换「' + q + '」');
        afterWrite();
        return { query: q, replacement: to, replaced: replaced, renamed: renamed, docs: docStats };
      }
    },

    /* ---------------- 域 3：知识 / 表达式 / 变量 ---------------- */
    {
      name: 'dc_get_schema', title: '读取组件字段结构', domain: 'knowledge', perm: 'core', readOnly: true,
      description: '读取编辑器组件结构定义：类型、字段、默认值、界面属性、动作触发器、Functions 与规则。可用 type 只看某种组件（texture/label/slot/textbox/entity/hit/group/foreach/import/embed），section 只取一部分。',
      inputSchema: {
        type: 'object',
        properties: {
          type: { type: 'string', description: '只看某个组件类型（如 texture / label / slot / textbox / entity）' },
          section: { type: 'string', enum: ['all', 'types', 'common', 'doc_props', 'actions', 'funcs', 'rules'], description: '只返回某一部分，默认 all' },
          screenshot: S_SCREENSHOT
        },
        additionalProperties: false
      },
      handler: async (args) => {
        const full = util.schemaSummary();
        if (args.type) {
          const hit = (full.types || []).find((t) => t.type === args.type);
          if (!hit) throw new Error('未知组件类型：' + args.type + '（可用：' + (full.types || []).map((t) => t.type).join(' / ') + '）');
          return { note: full.note, type: hit, common: full.common };
        }
        const section = args.section || 'all';
        if (section === 'all') return full;
        if (!Object.prototype.hasOwnProperty.call(full, section)) throw new Error('未知 section：' + section);
        const out = { note: full.note };
        out[section] = full[section];
        return out;
      }
    },
    {
      name: 'dc_get_guide', title: '获取操作指南', domain: 'knowledge', perm: 'core', readOnly: true,
      description: '返回龙核UI编辑器 AI 操作指南：推荐工作流、组件模型、表达式与变量、模板素材、视觉自查（截图/订阅/动画帧）、界面属性、安全与撤销。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: async () => util.guideText()
    },
    {
      name: 'dc_search_methods', title: '搜索官方方法', domain: 'knowledge', perm: 'core', readOnly: true,
      description: '在内置官方 wiki 方法快照（130 个方法）中搜索：按名称或说明匹配，返回方法名、参数个数、说明与分类。',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '关键字（留空返回全部）' },
          page: { type: 'number', description: '页码（从 1 开始，默认 1）' },
          page_size: { type: 'number', description: '每页条数（默认 50，最大 200）' }
        },
        additionalProperties: false
      },
      handler: async (args) => {
        const map = (DC.wikiData && DC.wikiData.methods) || {};
        const q = String(args.query || '').trim().toLowerCase();
        const all = Object.keys(map).sort((a, b) => {
          const pa = (map[a] && map[a].page) || '';
          const pb = (map[b] && map[b].page) || '';
          return pa === pb ? a.localeCompare(b) : pa.localeCompare(pb);
        }).map((name) => ({
          name: name,
          syntax: '方法.' + name + '(' + (map[name] && map[name].p !== null && map[name].p !== undefined ? '…' + map[name].p + '个参数' : '…') + ')',
          params: map[name] ? map[name].p : null,
          desc: (map[name] && map[name].r) || '',
          page: (map[name] && map[name].page) || ''
        })).filter((m) => !q || m.name.toLowerCase().indexOf(q) >= 0 || m.desc.toLowerCase().indexOf(q) >= 0);
        const size = Math.max(1, Math.min(200, Math.round(Number(args.page_size) || 50)));
        const page = Math.max(1, Math.round(Number(args.page) || 1));
        return {
          total: all.length, page: page, page_size: size,
          items: all.slice((page - 1) * size, page * size)
        };
      }
    },
    {
      name: 'dc_eval_expression', title: '表达式静态求值', domain: 'knowledge', perm: 'core', readOnly: true,
      description: '在当前界面上下文里静态求值一个表达式（例如 "(w-200)/2" 或 "背包背景.x+10"），返回数值结果与是否完全解析。仅用于预览校验，不修改任何数据。',
      inputSchema: { type: 'object', properties: { expr: { type: 'string' } }, required: ['expr'], additionalProperties: false },
      handler: async (args) => {
        const expr = String(args.expr === undefined || args.expr === null ? '' : args.expr);
        if (!expr.trim()) throw new Error('expr 不能为空');
        let r;
        try { r = DC.render.evalNumCheck(expr); }
        catch (e) { return { expr: expr, value: null, ok: false, note: '求值出错：' + ((e && e.message) || e) }; }
        return {
          expr: expr,
          value: r.ok && Number.isFinite(r.v) ? Math.round(r.v * 10000) / 10000 : null,
          ok: !!r.ok,
          note: r.ok ? '' : '表达式无法静态求值（引用了未知组件/方法或不是数值）'
        };
      }
    },
    {
      name: 'dc_list_variables', title: '变量与引用扫描', domain: 'knowledge', perm: 'core', readOnly: true,
      description: '扫描当前项目所有界面使用的客户端变量：写入/读取/删除/刷新引用计数、状态标记（只写不读 writeOnly、只读无来源 readNoSource）。',
      inputSchema: {
        type: 'object',
        properties: { include_refs: { type: 'boolean', description: 'true 时附带每个引用的位置列表' } },
        additionalProperties: false
      },
      handler: async (args) => {
        requireProject();
        const sc = DC.vars.scanProject();
        const vars = Object.keys(sc.vars || {}).sort().map((name) => {
          const v = sc.vars[name];
          const item = {
            name: name,
            written: !!v.written, read: !!v.read, refreshed: !!v.refreshed,
            writeOnly: !!v.writeOnly, readNoSource: !!v.readNoSource,
            counts: { writes: (v.writes || []).length, reads: (v.reads || []).length, dels: (v.dels || []).length, refreshes: (v.refreshes || []).length }
          };
          if (args.include_refs) {
            item.refs = { writes: v.writes || [], reads: v.reads || [], dels: v.dels || [], refreshes: v.refreshes || [] };
          }
          return item;
        });
        return { stats: DC.vars.stats(), vars: vars };
      }
    },
    {
      name: 'dc_rename_variable', title: '跨界面重命名变量', domain: 'knowledge', perm: 'core', write: true, visual: true,
      description: '跨所有界面重命名客户端变量：设置变量值/取变量/取变量值/删除变量/更新变量值的引号实参、{占位}、$简写全部同步替换。',
      inputSchema: {
        type: 'object',
        properties: { old_name: { type: 'string' }, new_name: { type: 'string' }, screenshot: S_SCREENSHOT },
        required: ['old_name', 'new_name'],
        additionalProperties: false
      },
      handler: async (args) => {
        requireProject();
        const oldName = String(args.old_name || '').trim();
        const newName = String(args.new_name || '').trim();
        if (!oldName || !newName) throw new Error('old_name 与 new_name 不能为空');
        const count = DC.vars.renameVar(oldName, newName);
        afterWrite();
        return { old_name: oldName, new_name: newName, replaced: count || 0, note: count ? '已同步替换全部引用' : '没有找到该变量的引用' };
      }
    },

    /* ---------------- 撤销 / 重做（域 9 的一部分） ---------------- */
    {
      name: 'dc_undo', title: '撤销', domain: 'history', perm: 'core', write: true, visual: true,
      description: '撤销历史步骤。默认只允许撤销栈顶以「AI：」开头的 AI 修改步骤（only_ai=true），保护用户的手工操作；传 only_ai=false 可撤销任意一步。',
      inputSchema: {
        type: 'object',
        properties: {
          only_ai: { type: 'boolean', description: '默认 true：只撤销栈顶的 AI 步骤' },
          steps: { type: 'number', description: '撤销步数（默认 1）' },
          screenshot: S_SCREENSHOT
        },
        additionalProperties: false
      },
      handler: async (args) => {
        const onlyAI = args.only_ai !== false;
        const steps = Math.max(1, Math.min(20, Math.round(Number(args.steps) || 1)));
        const labels = [];
        for (let i = 0; i < steps; i++) {
          if (!store.canUndo()) throw new Error('没有可以撤销的步骤了');
          const hist = store.historyList();
          const cur = hist.find((x) => x.current);
          const label = cur ? cur.label || '' : '';
          if (onlyAI && !/^AI[：:]/.test(label)) {
            throw new Error('栈顶最近一步不是 AI 的修改（标签：' + (label || '无') + '）。为避免误撤用户操作，默认只撤销 AI 步骤；如需撤销任意一步请传 only_ai: false');
          }
          const ok = store.undo();
          if (!ok) throw new Error('撤销失败');
          labels.push(label);
        }
        afterWrite();
        return { undone: labels.length, labels: labels };
      }
    },
    {
      name: 'dc_redo', title: '重做', domain: 'history', perm: 'core', write: true, visual: true,
      description: '重做被撤销的步骤。',
      inputSchema: {
        type: 'object',
        properties: { steps: { type: 'number', description: '重做步数（默认 1）' }, screenshot: S_SCREENSHOT },
        additionalProperties: false
      },
      handler: async (args) => {
        const steps = Math.max(1, Math.min(20, Math.round(Number(args.steps) || 1)));
        let n = 0;
        for (let i = 0; i < steps; i++) {
          if (!store.redo()) break;
          n++;
        }
        if (!n) throw new Error('没有可以重做的步骤');
        afterWrite();
        return { redone: n };
      }
    },
    {
      name: 'dc_list_history', title: '查看撤销历史', domain: 'history', perm: 'core', readOnly: true,
      description: '列出当前项目的撤销/重做历史（index、label、current）以及 canUndo / canRedo；写工具的历史标签以「AI：」开头。',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: '尾部最多返回多少条（默认 50，最大 200）' },
          screenshot: S_SCREENSHOT
        },
        additionalProperties: false
      },
      handler: async (args) => {
        const all = store.historyList();
        const limit = Math.max(1, Math.min(200, Math.round(Number(args.limit) || 50)));
        const items = all.slice(-limit).map((h) => ({ index: h.index, label: h.label || '', current: !!h.current }));
        const cur = all.find((h) => h.current);
        return {
          total: all.length,
          current_index: cur ? cur.index : -1,
          current_label: cur ? (cur.label || '') : '',
          canUndo: store.canUndo(),
          canRedo: store.canRedo(),
          trimmed: store.historyTrimmed ? !!store.historyTrimmed() : false,
          items: items
        };
      }
    },
    {
      name: 'dc_goto_history', title: '跳转到历史步骤', domain: 'history', perm: 'core', write: true, visual: true,
      description: '把当前项目跳到撤销历史中的某一步（index 来自 dc_list_history）。跳转后仍可继续撤销/重做；会同时影响界面、共享设置与当前文档。',
      inputSchema: {
        type: 'object',
        properties: {
          index: { type: 'number', description: '目标历史步的 index（从 0 开始）' },
          screenshot: S_SCREENSHOT
        },
        required: ['index'],
        additionalProperties: false
      },
      handler: async (args) => {
        const all = store.historyList();
        const idx = Math.round(Number(args.index));
        if (!Number.isFinite(idx) || idx < 0 || idx >= all.length) {
          throw new Error('index 越界：' + args.index + '（当前共 ' + all.length + ' 步，从 0 开始）');
        }
        const cur = all.find((h) => h.current);
        const from = cur ? cur.index : -1;
        if (idx === from) {
          return { doc_id: S.active || '', from: from, to: idx, changed: false, label: (all[idx] || {}).label || '', note: '已经在目标步骤' };
        }
        if (!store.gotoHistory(idx)) throw new Error('跳转历史失败');
        afterWrite();
        return { doc_id: S.active || '', from: from, to: idx, changed: true, label: (all[idx] || {}).label || '' };
      }
    }
  ]);
})();
