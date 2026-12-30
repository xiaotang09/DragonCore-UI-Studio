/* ===========================================================
   mcp-tools-assets.js — MCP 工具：素材库 / 模板与收藏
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

  const IMG_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
  const FONT_EXT = { ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2' };
  const MAX_ASSET_BYTES = 8 * 1024 * 1024;

  function isMissingValue(v) {
    if (typeof v !== 'string' || !v.trim()) return false;
    if (/方法\s*\./.test(v) || v.indexOf('?') >= 0) return false;
    if (DC.assets.isColor && DC.assets.isColor(v)) return false;
    if (DC.assets.get && DC.assets.get(v)) return false;
    return true;
  }

  function collectMissing() {
    const map = new Map();
    const add = (path, where) => {
      if (!isMissingValue(path)) return;
      let item = map.get(path);
      if (!item) { item = { path: path, count: 0, locations: [] }; map.set(path, item); }
      item.count++;
      if (item.locations.length < 20) item.locations.push(where);
    };
    (S.order || []).map((id) => S.docs[id]).filter(Boolean).forEach((d) => {
      (d.comps || []).forEach((c) => {
        ['texture', 'textureHovered', 'font'].forEach((k) => {
          const v = c.p && c.p[k];
          if (typeof v === 'string' && isMissingValue(v)) {
            add(v, { docId: d.id, docName: d.name, compId: c.id, compName: c.name, prop: k });
          }
        });
      });
      if (d.bgAsset && isMissingValue(d.bgAsset)) add(d.bgAsset, { docId: d.id, docName: d.name, compId: '', compName: '（画布背景）', prop: 'bgAsset' });
      if (d.refAsset && isMissingValue(d.refAsset)) add(d.refAsset, { docId: d.id, docName: d.name, compId: '', compName: '（参考图）', prop: 'refAsset' });
    });
    return Array.from(map.values());
  }

  function assetUsageMap() {
    const usage = {};
    (S.order || []).map((id) => S.docs[id]).filter(Boolean).forEach((d) => {
      const bump = (p, where) => {
        if (typeof p !== 'string' || !p) return;
        if (!usage[p]) usage[p] = { count: 0, where: [] };
        usage[p].count++;
        if (usage[p].where.length < 10) usage[p].where.push(where);
      };
      (d.comps || []).forEach((c) => {
        ['texture', 'textureHovered', 'font'].forEach((k) => {
          const v = c.p && c.p[k];
          if (typeof v === 'string' && v && !/方法\s*\./.test(v)) bump(v, d.name + ' / ' + c.name);
        });
      });
      if (d.bgAsset) bump(d.bgAsset, d.name + ' / 画布背景');
      if (d.refAsset) bump(d.refAsset, d.name + ' / 参考图');
    });
    return usage;
  }

  function normAssetPath(raw) {
    let p = String(raw === undefined || raw === null ? '' : raw).trim().replace(/\\/g, '/');
    if (!p) throw new Error('path 不能为空');
    if (p.split('/').some((seg) => seg === '..' || seg === '.')) throw new Error('素材路径不能包含 .. 或 . 这类跳转片段：' + raw);
    try { if (DC.io && DC.io.safeAssetPath) p = DC.io.safeAssetPath(p) || ''; } catch (e) { /* ignore */ }
    p = p.replace(/^\/+/, '').replace(/\/+/g, '/');
    if (!p || p.indexOf('..') >= 0 || /[\u0000-\u001f<>:"|?*]/.test(p)) throw new Error('素材路径不合法：' + raw);
    if (p.length > 160) throw new Error('素材路径过长（最多 160 字符）');
    return p;
  }

  function buildTemplate(kind) {
    const T = DC.templates;
    const map = {
      backpack: () => T.backpack(), esc: () => T.esc(), menu: () => T.menu('菜单'),
      chest: () => T.chest(), shop: () => T.shop(), quest: () => T.quest(),
      hud: () => T.hud(), blank: () => T.blank('新界面')
    };
    if (!map[kind]) throw new Error('未知内置模板：' + kind + '（可用：' + Object.keys(map).join(' / ') + '）');
    return map[kind]();
  }

  core.register([
    /* ---------------- 域 6：素材 ---------------- */
    {
      name: 'dc_list_assets', title: '列出素材', domain: 'assets', perm: 'assets', readOnly: true,
      description: '列出当前项目的素材库（图片与字体）：路径、名称、宽高、类型、加入时间；可过滤图片/字体或关键字，可附带引用统计。',
      inputSchema: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['all', 'image', 'font'], description: '默认 all' },
          query: { type: 'string', description: '按路径/名称过滤' },
          include_usage: { type: 'boolean', description: 'true 时附带每个素材被界面引用的次数' },
          limit: { type: 'number', description: '最多返回多少条（默认 200，最大 500）' },
          offset: { type: 'number', description: '跳过前多少条（默认 0）' },
          screenshot: S_SCREENSHOT
        },
        additionalProperties: false
      },
      handler: async (args) => {
        requireProject();
        const type = args.type || 'all';
        const q = args.query ? String(args.query).toLowerCase() : '';
        const usage = args.include_usage ? assetUsageMap() : null;
        let list = [];
        try { list = (DC.assets.list && DC.assets.list()) || []; } catch (e) { list = []; }
        const items = (list || []).filter((a) => {
          if (!a || !a.path) return false;
          if (type === 'image' && a.font) return false;
          if (type === 'font' && !a.font) return false;
          if (q && (a.path + ' ' + (a.name || '')).toLowerCase().indexOf(q) < 0) return false;
          return true;
        }).map((a) => {
          const item = { path: a.path, name: a.name || '', w: a.w || 0, h: a.h || 0, font: !!a.font, added: a.added || 0 };
          if (usage) item.usage = usage[a.path] ? usage[a.path].count : 0;
          return item;
        });
        return util.pageSlice(items, args, 200, 500);
      }
    },
    {
      name: 'dc_add_asset', title: '上传素材', domain: 'assets', perm: 'assets', write: true, visual: true,
      description: '把图片或字体加入当前项目的素材库（覆盖同路径）。传 data_url（data:image/png;base64,...）或 base64+mime；path 可含子目录如 "hud/bg.png"。支持 png/jpg/jpeg/gif/webp/ttf/otf/woff/woff2，单文件不超过 8MB。',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '素材路径（界面里贴图字段写这个路径）' },
          data_url: { type: 'string', description: '完整 data URL' },
          base64: { type: 'string', description: '纯 base64 内容（与 data_url 二选一）' },
          mime: { type: 'string', description: 'base64 对应的 MIME（可省略，默认按扩展名推断）' },
          name: { type: 'string', description: '显示名称（默认取文件名）' },
          screenshot: S_SCREENSHOT
        },
        required: ['path'],
        additionalProperties: false
      },
      handler: async (args) => {
        requireProject();
        const path = normAssetPath(args.path);
        const ext = (path.split('.').pop() || '').toLowerCase();
        const isFontExt = Object.prototype.hasOwnProperty.call(FONT_EXT, ext);
        const isImgExt = Object.prototype.hasOwnProperty.call(IMG_EXT, ext);
        if (!isFontExt && !isImgExt) throw new Error('不支持的素材格式：.' + ext + '（可用：' + Object.keys(IMG_EXT).concat(Object.keys(FONT_EXT)).join(' / ') + '）');
        let dataUrl = '';
        if (args.data_url) {
          const s = String(args.data_url);
          if (s.indexOf('data:') !== 0 || s.indexOf(';base64,') < 0) throw new Error('data_url 格式应为 data:<mime>;base64,<内容>');
          dataUrl = s;
        } else if (args.base64) {
          const mime = String(args.mime || IMG_EXT[ext] || FONT_EXT[ext] || 'application/octet-stream');
          const b64 = String(args.base64).replace(/\s+/g, '');
          if (!/^[A-Za-z0-9+/=]+$/.test(b64)) throw new Error('base64 内容包含非法字符');
          dataUrl = 'data:' + mime + ';base64,' + b64;
        } else {
          throw new Error('需要提供 data_url 或 base64');
        }
        const idx = dataUrl.indexOf(';base64,');
        const b64Part = dataUrl.slice(idx + 8).replace(/\s+/g, '');
        const bytes = Math.round(b64Part.length * 3 / 4);
        if (!b64Part) throw new Error('素材内容为空');
        if (bytes > MAX_ASSET_BYTES) throw new Error('素材过大（' + (bytes / 1048576).toFixed(1) + 'MB），上限 8MB');
        const mimeMatch = /^data:([^;,]+)/i.exec(dataUrl);
        const mime = (mimeMatch ? mimeMatch[1] : '').toLowerCase();
        const font = isFontExt;
        if (font) {
          const okMimes = Object.keys(FONT_EXT).map((k) => FONT_EXT[k]).concat(['application/octet-stream']);
          if (mime && okMimes.indexOf(mime) < 0 && mime.indexOf('font/') !== 0) {
            throw new Error('字体素材的 MIME 不合法：' + mime + '（应为 ttf/otf/woff/woff2 或 application/octet-stream）');
          }
        } else {
          const okMimes = Object.keys(IMG_EXT).map((k) => IMG_EXT[k]);
          if (mime && okMimes.indexOf(mime) < 0) {
            throw new Error('图片素材的 MIME 不合法：' + mime + '（可用：' + Array.from(new Set(okMimes)).join(' / ') + '）');
          }
        }
        let w = 0, h = 0;
        if (!font) {
          try { const sz = await DC.assets.imageSize(dataUrl); w = sz.w; h = sz.h; }
          catch (e) { w = 0; h = 0; }
          if (!w || !h) throw new Error('图片数据无效或无法解码');
        }
        const asset = await DC.assets.put({
          path: path,
          name: String(args.name || path.split('/').pop() || path),
          dataUrl: dataUrl,
          w: w, h: h, font: font,
          added: Date.now()
        });
        try { if (DC.app && DC.app.renderAssets) DC.app.renderAssets(); } catch (e) { /* ignore */ }
        return { path: asset.path, name: asset.name, w: asset.w, h: asset.h, font: !!asset.font, bytes: bytes, note: '已写入当前项目素材库' };
      }
    },
    {
      name: 'dc_remove_asset', title: '删除素材', domain: 'assets', perm: 'assets', write: true, destructive: true, visual: true,
      description: '把当前项目素材库的一个素材移入回收站（需 confirm: true 并在编辑器内确认；可在素材工作台或 dc_update_assets restore=true 恢复）。会提示该素材仍被引用的次数；移入后引用处会显示缺图角标。',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '素材路径' },
          confirm: { type: 'boolean', description: '必须显式传 true' },
          screenshot: S_SCREENSHOT
        },
        required: ['path', 'confirm'],
        additionalProperties: false
      },
      handler: async (args) => {
        if (args.confirm !== true) throw new Error('删除素材需要传 confirm: true');
        requireProject();
        const path = String(args.path || '').trim();
        if (!path) throw new Error('path 不能为空');
        if (!DC.assets.get(path)) throw new Error('素材不存在：' + path);
        const usage = assetUsageMap()[path];
        await DC.assets.trash(path);
        try { if (DC.app && DC.app.renderAssets) DC.app.renderAssets(); } catch (e) { /* ignore */ }
        return {
          removed: path,
          trashed: true,
          still_referenced: usage ? usage.count : 0,
          note: (usage && usage.count ? '该素材仍被 ' + usage.count + ' 处引用，界面会显示缺图角标，记得一起修改；' : '') + '已移入回收站，可恢复'
        };
      }
    },
    {
      name: 'dc_find_missing_assets', title: '查找缺失素材', domain: 'assets', perm: 'assets', readOnly: true,
      description: '扫描当前项目所有界面，找出贴图/字体字段引用了但本机素材库不存在的路径（按路径聚合，附出现位置）。',
      inputSchema: { type: 'object', properties: { screenshot: S_SCREENSHOT }, additionalProperties: false },
      handler: async () => {
        requireProject();
        const missing = collectMissing();
        return { missing: missing, distinct: missing.length };
      }
    },

    /* ---------------- 域 7：模板与收藏 ---------------- */
    {
      name: 'dc_list_library', title: '列出模板与收藏库', domain: 'library', perm: 'library', readOnly: true,
      description: '列出可复用的内置界面模板、我的界面模板、组件收藏、动画预设、项目模板与官方示例清单及其 id。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: async () => {
        const builtin = Object.keys(DC.templates.NAMES || {}).map((k) => ({ kind: k, name: DC.templates.NAMES[k] }));
        let uiTemplates = [], favorites = [], animPresets = [], projTemplates = [];
        try { uiTemplates = await DC.projects.listUiTemplates(); } catch (e) { /* ignore */ }
        try { favorites = await DC.projects.listFavorites(); } catch (e) { /* ignore */ }
        try { animPresets = await DC.projects.listAnimPresets(); } catch (e) { /* ignore */ }
        try { projTemplates = await DC.projects.listTemplates(); } catch (e) { /* ignore */ }
        return {
          builtin_templates: builtin,
          ui_templates: (uiTemplates || []).map((t) => ({
            id: t.id, name: t.name, at: t.at || 0,
            comps: t.doc && t.doc.comps ? t.doc.comps.length : 0,
            match: t.doc ? t.doc.match : '', canvas: t.doc ? t.doc.canvas : null
          })),
          favorites: (favorites || []).map((f) => ({ id: f.id, name: f.name, at: f.at || 0, comps: Array.isArray(f.comps) ? f.comps.length : 0 })),
          animation_presets: (animPresets || []).map((p) => ({ id: p.id, name: p.name, at: p.at || 0 })),
          project_templates: (projTemplates || []).map((t) => ({ id: t.id, name: t.name, createdAt: t.createdAt || 0 })),
          samples: Object.keys(DC.samples || {})
        };
      }
    },
    {
      name: 'dc_use_template', title: '套用模板', domain: 'library', perm: 'library', write: true, visual: true,
      description: '使用模板新建界面（target=new，默认），或把内置模板套用到当前界面（target=current，仅 template_type=builtin）。template_type=builtin 时用 kind（backpack/esc/menu/chest/shop/quest/hud/blank）；template_type=ui 时用 id（dc_list_library 里的我的界面模板 id）。',
      inputSchema: {
        type: 'object',
        properties: {
          template_type: { type: 'string', enum: ['builtin', 'ui'], description: '默认 builtin' },
          kind: { type: 'string', description: '内置模板键（template_type=builtin）' },
          id: { type: 'string', description: '模板 id（template_type=ui）' },
          name: { type: 'string', description: '新界面名称（可选）' },
          target: { type: 'string', enum: ['new', 'current'], description: '默认 new' },
          doc_id: S_DOC,
          screenshot: S_SCREENSHOT
        },
        additionalProperties: false
      },
      handler: async (args) => {
        requireProject();
        const type = args.template_type === 'ui' ? 'ui' : 'builtin';
        const target = args.target === 'current' ? 'current' : 'new';
        if (type === 'ui') {
          if (target === 'current') throw new Error('我的界面模板只支持新建界面（target=new）');
          if (!args.id) throw new Error('template_type=ui 需要提供 id');
          const rec = await DC.projects.getUiTemplate(args.id);
          if (!rec || !rec.doc) throw new Error('找不到界面模板：' + args.id);
          let d;
          try { d = DC.uiTpl.docFromTemplate(rec.doc, args.name || rec.name); }
          catch (e) { throw new Error('模板数据无效：' + ((e && e.message) || e)); }
          const p = requireProject();
          p.docs[d.id] = d; p.order.push(d.id); p.lastDocId = d.id;
          S.docs = p.docs; S.order = p.order; S.active = d.id; S.sel = []; S.groupPath = [];
          if (store.invalidateDocPool) store.invalidateDocPool();
          store.resetHistory('套用界面模板');
          await DC.projects.saveNow();
          let missing = [];
          try { missing = DC.uiTpl.missingAssetsOf(rec.doc) || []; } catch (e) { missing = []; }
          afterWrite();
          return { doc_id: d.id, name: d.name, comps: (d.comps || []).length, canvas: d.canvas, missing_assets: missing };
        }
        if (!args.kind) throw new Error('template_type=builtin 需要提供 kind（' + Object.keys(DC.templates.NAMES || {}).join(' / ') + '）');
        const tpl = buildTemplate(args.kind);
        if (target === 'current') {
          const d = resolveDoc(args.doc_id);
          activateDoc(d);
          store.transaction(() => {
            d.comps = clone(tpl.comps || []);
            d.props = clone(tpl.props || {});
            d.funcs = clone(tpl.funcs || {});
            d.funcExtra = clone(tpl.funcExtra || {});
            d.match = tpl.match || d.match;
            d.matchCustom = tpl.matchCustom || '';
            d.canvas = clone(tpl.canvas || d.canvas);
            d.hideHud = clone(tpl.hideHud || []);
            d.slotConfig = clone(tpl.slotConfig || {});
          }, 'AI：套用内置模板「' + args.kind + '」');
          S.sel = [];
          afterWrite();
          return { doc_id: d.id, name: d.name, comps: (d.comps || []).length, canvas: d.canvas, replaced: true };
        }
        const name = String(args.name || tpl.name || '模板界面').trim() || '模板界面';
        const d = await DC.projects.createConfig({
          name: name,
          match: tpl.match === 'custom' ? 'custom' : tpl.match,
          canvas: tpl.canvas,
          comps: clone(tpl.comps || [])
        });
        d.props = clone(tpl.props || {});
        d.funcs = clone(tpl.funcs || {});
        d.funcExtra = clone(tpl.funcExtra || {});
        d.matchCustom = tpl.matchCustom || '';
        d.hideHud = clone(tpl.hideHud || []);
        d.slotConfig = clone(tpl.slotConfig || {});
        await DC.projects.saveNow();
        afterWrite();
        return {
          doc_id: d.id, name: d.name, comps: (d.comps || []).length, canvas: d.canvas,
          match: d.match === 'custom' ? (d.matchCustom || d.name) : d.match
        };
      }
    },
    {
      name: 'dc_insert_favorite', title: '插入组件收藏', domain: 'library', perm: 'library', write: true, visual: true,
      description: '把一个组件收藏插入到指定界面（默认当前活动界面）：自动重映射组件 id、父级引用、保证名称唯一，并提示缺失素材。',
      inputSchema: {
        type: 'object',
        properties: {
          favorite_id: { type: 'string', description: '收藏 id（dc_list_library 返回）' },
          doc_id: S_DOC,
          screenshot: S_SCREENSHOT
        },
        required: ['favorite_id'],
        additionalProperties: false
      },
      handler: async (args) => {
        requireProject();
        const rec = await DC.projects.getFavorite(args.favorite_id);
        if (!rec) throw new Error('找不到收藏：' + args.favorite_id + '（可用 dc_list_library 查看 id）');
        const d = resolveDoc(args.doc_id);
        activateDoc(d);
        try { if (DC.app && DC.app.refreshAll) DC.app.refreshAll(); } catch (e) { /* ignore */ }
        const n = await DC.favorites.insertFavorite(args.favorite_id);
        if (!n) throw new Error('插入收藏失败（收藏为空或界面不可用）');
        afterWrite();
        return { doc_id: d.id, favorite: rec.name, inserted: n };
      }
    },
    {
      name: 'dc_save_favorite', title: '保存组件收藏', domain: 'library', perm: 'library', write: true,
      description: '把当前界面里选中的组件（或 ids 指定的组件及其子组件）保存为组件收藏，之后可用 dc_insert_favorite 复用。',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '收藏名称（默认取第一个组件名）' },
          doc_id: S_DOC,
          ids: { type: 'array', items: { type: 'string' }, minItems: 1, description: '组件 id 或名称（不填用当前编辑器选区）' }
        },
        additionalProperties: false
      },
      handler: async (args) => {
        requireProject();
        const d = resolveDoc(args.doc_id);
        let roots = [];
        if (Array.isArray(args.ids) && args.ids.length) roots = args.ids.map((k) => findComp(d, k));
        else roots = (S.sel || []).map((id) => (d.comps || []).find((c) => c.id === id)).filter(Boolean);
        if (!roots.length) throw new Error('没有可收藏的组件：请传 ids，或先在编辑器里选中组件');
        const rootIds = roots.map((c) => c.id);
        const tops = rootIds.filter((id) => {
          let p = (findComp(d, id) || {}).parent || null;
          while (p) {
            if (rootIds.indexOf(p) >= 0) return false;
            const pc = (d.comps || []).find((x) => x.id === p);
            p = pc ? (pc.parent || null) : null;
          }
          return true;
        });
        if (!DC.favorites || typeof DC.favorites.collectSubtree !== 'function') throw new Error('组件收藏模块不可用');
        const comps = JSON.parse(JSON.stringify(DC.favorites.collectSubtree(d, tops)));
        if (!comps.length) throw new Error('要收藏的组件不在当前界面里');
        comps.forEach((c) => { delete c.pos; delete c.masterId; });
        const name = String(args.name || roots[0].name || '我的组件').trim().slice(0, 80) || '我的组件';
        const rec = await DC.projects.saveFavorite(name, comps);
        if (!rec) throw new Error('保存组件收藏失败');
        return { id: rec.id, name: rec.name || name, comps: comps.length };
      }
    },
    {
      name: 'dc_save_ui_template', title: '保存界面模板', domain: 'library', perm: 'library', write: true,
      description: '把当前（或指定）界面保存为「我的界面模板」，之后可用 dc_use_template（template_type=ui）新建同款界面。',
      inputSchema: {
        type: 'object',
        properties: {
          doc_id: S_DOC,
          name: { type: 'string', description: '模板名（默认取界面名）' }
        },
        additionalProperties: false
      },
      handler: async (args) => {
        requireProject();
        const d = resolveDoc(args.doc_id);
        if (!DC.uiTpl || typeof DC.uiTpl.docTemplateOf !== 'function') throw new Error('界面模板模块不可用');
        const tpl = DC.uiTpl.docTemplateOf(d);
        const maxLen = (DC.projects.importLimits && DC.projects.importLimits.maxTemplateNameLength) || 60;
        tpl.name = String(args.name || d.name || '界面模板').trim().slice(0, maxLen) || '界面模板';
        const rec = await DC.projects.saveUiTemplate(tpl.name, tpl);
        if (!rec) throw new Error('保存界面模板失败');
        return { id: rec.id, name: rec.name || tpl.name, comps: (tpl.comps || []).length };
      }
    }
  ]);
})();
