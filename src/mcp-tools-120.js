/* ===========================================================
   mcp-tools-120.js — v1.2.0：素材批量/引用安全工具、项目删除、
   预览变量状态、模拟交互、变量绑定审计
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S;
  const store = DC.store;
  const core = DC.mcpCore;
  if (!core) return;
  const util = core.util;
  const { requireProject, resolveDoc, findComp, pageSlice } = util;

  const S_SCREENSHOT = { type: 'boolean', description: '是否在结果中附带最新画布截图（默认按全局设置自动决定）' };
  const IMG_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
  const FONT_EXT = { ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2' };
  const MAX_ASSET_BYTES = 8 * 1024 * 1024;

  function normPath(raw) {
    return DC.assets.cleanRelPath ? DC.assets.cleanRelPath(raw) : String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '');
  }
  function uniqueAssetPath(base) {
    if (!DC.assets.get(base)) return base;
    const m = /^(.*?)(\.[^.]+)?$/.exec(base);
    const stem = m[1], ext = m[2] || '';
    for (let i = 2; i < 10000; i++) { const p = stem + '_' + i + ext; if (!DC.assets.get(p)) return p; }
    return stem + '_' + Date.now() + ext;
  }
  function dataUrlFromItem(item) {
    const ext = (String(item.path).split('.').pop() || '').toLowerCase();
    let dataUrl = '';
    if (item.data_url) {
      const s = String(item.data_url);
      if (s.indexOf('data:') !== 0 || s.indexOf(';base64,') < 0) throw new Error('data_url 格式应为 data:<mime>;base64,<内容>');
      dataUrl = s;
    } else if (item.base64) {
      const mime = String(item.mime || IMG_EXT[ext] || FONT_EXT[ext] || 'application/octet-stream');
      const b64 = String(item.base64).replace(/\s+/g, '');
      if (!/^[A-Za-z0-9+/=]+$/.test(b64)) throw new Error('base64 内容包含非法字符');
      dataUrl = 'data:' + mime + ';base64,' + b64;
    } else throw new Error('需要提供 data_url 或 base64');
    const idx = dataUrl.indexOf(';base64,');
    const b64 = dataUrl.slice(idx + 8).replace(/\s+/g, '');
    if (!b64) throw new Error('素材内容为空');
    const bytes = Math.round(b64.length * 3 / 4);
    if (bytes > MAX_ASSET_BYTES) throw new Error('素材过大（' + (bytes / 1048576).toFixed(1) + 'MB），上限 8MB');
    return { dataUrl, bytes };
  }
  async function addAssetItem(item, opts) {
    const o = opts || {};
    const asked = normPath(item.path);
    const ext = (asked.split('.').pop() || '').toLowerCase();
    const isFont = !!FONT_EXT[ext], isImg = !!IMG_EXT[ext];
    if (!isFont && !isImg) throw new Error('不支持的素材格式：.' + ext + '（可用：' + Object.keys(IMG_EXT).concat(Object.keys(FONT_EXT)).join(' / ') + '）');
    const data = dataUrlFromItem(item);
    const dataUrl = data.dataUrl;
    const mime = (dataUrl.match(/^data:([^;,]+)/i) || [])[1] || '';
    if (isFont) {
      const ok = Object.keys(FONT_EXT).map((k) => FONT_EXT[k]).concat(['application/octet-stream']);
      if (mime && ok.indexOf(mime.toLowerCase()) < 0 && mime.toLowerCase().indexOf('font/') !== 0) throw new Error('字体素材的 MIME 不合法：' + mime);
    } else {
      const ok = Object.keys(IMG_EXT).map((k) => IMG_EXT[k]);
      if (mime && ok.indexOf(mime.toLowerCase()) < 0) throw new Error('图片素材的 MIME 不合法：' + mime);
    }
    let w = 0, h = 0;
    if (!isFont) {
      try { const sz = await DC.assets.imageSize(dataUrl); w = sz.w; h = sz.h; } catch (e) { w = 0; h = 0; }
      if (!w || !h) throw new Error('图片数据无效或无法解码');
    }
    const hash = DC.assets.hashOfDataUrl ? await DC.assets.hashOfDataUrl(dataUrl) : '';
    if (o.dedupe && hash) {
      const dup = DC.assets.findByHash(hash);
      if (dup && dup.path !== asked) return { status: 'duplicate', path: asked, duplicate_of: dup.path, hash: hash };
    }
    let finalPath = asked;
    if (DC.assets.get(finalPath)) {
      const cp = o.conflictPolicy || 'overwrite';
      if (cp === 'skip') return { status: 'skipped', path: asked, reason: '同名素材已存在' };
      if (cp === 'rename' || cp === 'copy') finalPath = uniqueAssetPath(asked);
    }
    const existed = !!DC.assets.get(finalPath);
    const asset = await DC.assets.put({
      path: finalPath, name: String(item.name || finalPath.split('/').pop() || finalPath), dataUrl: dataUrl,
      w: w, h: h, font: isFont, hash: hash || undefined, tags: Array.isArray(item.tags) ? item.tags : (Array.isArray(o.tags) ? o.tags : undefined)
    });
    return { status: existed ? 'updated' : 'added', path: asset.path, w: asset.w, h: asset.h, font: !!asset.font, bytes: data.bytes, hash: asset.hash || '' };
  }
  function finishAssetBatch(before) {
    try { if (DC.app && DC.app.renderAssets) DC.app.renderAssets(); } catch (e) { /* ignore */ }
    try { if (DC.app && DC.app.refreshAll) DC.app.refreshAll(); } catch (e) { /* ignore */ }
    try { if (DC.workspaces && DC.workspaces.refresh) DC.workspaces.refresh(); } catch (e) { /* ignore */ }
  }

  const ASSET_ITEM_SCHEMA = {
    type: 'object',
    properties: {
      path: { type: 'string', description: '项目素材路径（可含子目录）' },
      data_url: { type: 'string' },
      base64: { type: 'string' },
      mime: { type: 'string' },
      name: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' } }
    },
    required: ['path']
  };

  core.register([
    {
      name: 'dc_add_assets', title: '批量添加素材', domain: 'assets', perm: 'assets', write: true, visual: true,
      description: '一次调用批量把图片/字体加入当前项目素材库。items 数组每项 {path, data_url|base64, mime?, name?, tags?}；最多 100 项、每项 8MB。conflict_policy=overwrite(默认)/skip/rename；dedupe=true 时内容哈希相同且路径不同则跳过并返回 duplicate_of。',
      inputSchema: {
        type: 'object',
        properties: {
          items: { type: 'array', items: ASSET_ITEM_SCHEMA, description: '要添加的素材数组（1~100 项）' },
          conflict_policy: { type: 'string', enum: ['overwrite', 'skip', 'rename'], description: '同名路径冲突策略，默认 overwrite' },
          dedupe: { type: 'boolean', description: 'true 时按内容哈希跳过已存在（不同路径）的相同素材' },
          tags: { type: 'array', items: { type: 'string' }, description: '给本次新素材统一打的标签（可选）' },
          screenshot: S_SCREENSHOT
        },
        required: ['items'],
        additionalProperties: false
      },
      handler: async (args) => {
        requireProject();
        if (!Array.isArray(args.items) || !args.items.length) throw new Error('items 不能为空');
        if (args.items.length > 100) throw new Error('单次最多 100 项；更多请用 dc_import_assets 或分批');
        const results = [], failed = [];
        for (let i = 0; i < args.items.length; i++) {
          try { results.push(Object.assign({ index: i }, await addAssetItem(args.items[i], { conflictPolicy: args.conflict_policy, dedupe: !!args.dedupe, tags: args.tags }))); }
          catch (e) { failed.push({ index: i, path: String(args.items[i] && args.items[i].path || ''), error: (e && e.message) || String(e) }); }
        }
        finishAssetBatch();
        const count = (st) => results.filter((r) => r.status === st).length;
        return { total: args.items.length, added: count('added'), updated: count('updated'), skipped: count('skipped'), duplicate: count('duplicate'), failed: failed.length, items: results, errors: failed };
      }
    },
    {
      name: 'dc_import_assets', title: '从文件夹批量导入素材', domain: 'assets', perm: 'assets', write: true, visual: true,
      description: '从本机文件夹递归读取图片/字体并加入当前项目素材库（一次调用导入整个目录）。支持 destination 目标前缀、conflict_policy=overwrite/skip/rename、dedupe、tags、dry_run。仅桌面程序可用，单文件≤8MB、最多 500 个。',
      inputSchema: {
        type: 'object',
        properties: {
          source_dir: { type: 'string', description: '本机源文件夹绝对路径' },
          destination: { type: 'string', description: '项目素材库里的目标目录前缀（可选）' },
          conflict_policy: { type: 'string', enum: ['overwrite', 'skip', 'rename'], description: '默认 overwrite' },
          dedupe: { type: 'boolean', description: '按内容哈希跳过已存在素材' },
          tags: { type: 'array', items: { type: 'string' } },
          dry_run: { type: 'boolean', description: 'true 只列出将导入的文件，不写入' },
          max_files: { type: 'number', description: '最多导入多少文件，默认 500' },
          screenshot: S_SCREENSHOT
        },
        required: ['source_dir'],
        additionalProperties: false
      },
      handler: async (args) => {
        requireProject();
        if (!window.electronAPI || typeof window.electronAPI.readAssetFolder !== 'function') throw new Error('文件夹导入仅桌面程序可用');
        const prefix = args.destination ? normPath(args.destination).replace(/\/+$/, '') + '/' : '';
        const read = await window.electronAPI.readAssetFolder({ dir: String(args.source_dir), max_files: Math.max(1, Math.min(Number(args.max_files) || 500, 500)) });
        if (!read || !read.ok) throw new Error('读取文件夹失败：' + ((read && read.error) || '未知错误'));
        if (args.dry_run) {
          const files = read.files.map((f) => ({ path: prefix + f.path, bytes: f.size, w: f.w || 0, h: f.h || 0, font: !!f.font }));
          return { dry_run: true, source_dir: read.dir, files, count: files.length, total_bytes: read.total, skipped: read.skipped || [], truncated: !!read.truncated };
        }
        const results = [], errors = [];
        for (let i = 0; i < read.files.length; i++) {
          const f = read.files[i];
          const item = { path: prefix + f.path, base64: f.base64, mime: f.mime };
          try { results.push(Object.assign({ index: i }, await addAssetItem(item, { conflictPolicy: args.conflict_policy, dedupe: !!args.dedupe, tags: args.tags }))); }
          catch (e) { errors.push({ index: i, path: item.path, error: (e && e.message) || String(e) }); }
        }
        finishAssetBatch();
        const count = (st) => results.filter((r) => r.status === st).length;
        return { dry_run: false, source_dir: read.dir, total: read.files.length, added: count('added'), updated: count('updated'), skipped: count('skipped'), duplicate: count('duplicate'), failed: errors.length, items: results.slice(0, 200), errors, folder_skipped: read.skipped || [], truncated: !!read.truncated };
      }
    },
    {
      name: 'dc_update_assets', title: '修改/重命名/恢复素材', domain: 'assets', perm: 'assets', write: true, visual: true,
      description: '批量修改素材元数据或路径。updates 每项 {path, new_path?（重命名/移动并自动重写界面/共享层引用）, tags?, add_tags?, favorite?, restore?（回收站恢复）}。同名 new_path 默认报错，可传 overwrite=true。',
      inputSchema: {
        type: 'object',
        properties: {
          updates: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                path: { type: 'string' }, new_path: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } },
                add_tags: { type: 'array', items: { type: 'string' } }, favorite: { type: 'boolean' }, restore: { type: 'boolean' }
              },
              required: ['path']
            }
          },
          overwrite: { type: 'boolean', description: 'new_path 已存在时是否覆盖，默认 false' },
          screenshot: S_SCREENSHOT
        },
        required: ['updates'], additionalProperties: false
      },
      handler: async (args) => {
        requireProject();
        if (DC.assets.beginAssetOp) DC.assets.beginAssetOp('批量修改素材');
        const results = [], errors = [];
        for (let i = 0; i < (args.updates || []).length; i++) {
          const u = args.updates[i];
          try {
            let path = normPath(u.path);
            if (!DC.assets.get(path)) throw new Error('素材不存在：' + path);
            let target = path;
            if (u.new_path) {
              const r = await DC.assets.rename(path, u.new_path, { overwrite: !!args.overwrite, noBackup: true });
              target = r.path;
            }
            if (u.restore) await DC.assets.restore(target, { noBackup: true });
            if (u.tags || u.add_tags || typeof u.favorite === 'boolean') {
              const a = DC.assets.get(target);
              if (!a) throw new Error('素材不存在：' + target);
              let tags = Array.isArray(u.tags) ? u.tags.slice() : (a.tags || []).slice();
              if (Array.isArray(u.add_tags)) u.add_tags.forEach((t) => { if (tags.indexOf(t) < 0) tags.push(t); });
              await DC.assets.put(Object.assign({}, a, { path: target, tags, favorite: typeof u.favorite === 'boolean' ? u.favorite : !!a.favorite }));
            }
            results.push({ index: i, from: u.path, path: target, ok: true });
          } catch (e) { errors.push({ index: i, path: u && u.path, error: (e && e.message) || String(e) }); }
        }
        finishAssetBatch();
        return { updated: results.length, failed: errors.length, results, errors };
      }
    },
    {
      name: 'dc_remove_assets', title: '批量移入回收站/删除素材', domain: 'assets', perm: 'assets', write: true, destructive: true, visual: true,
      description: '批量移入回收站（默认 trash=true，可用 dc_update_assets restore=true 恢复）或永久删除（trash=false）。需 confirm: true；会报告仍被引用的数量。',
      inputSchema: {
        type: 'object',
        properties: {
          paths: { type: 'array', items: { type: 'string' }, description: '要处理的素材路径数组' },
          trash: { type: 'boolean', description: '默认 true=移入回收站；false=永久删除' },
          confirm: { type: 'boolean', description: '必须显式传 true' },
          screenshot: S_SCREENSHOT
        },
        required: ['paths', 'confirm'], additionalProperties: false
      },
      handler: async (args) => {
        if (args.confirm !== true) throw new Error('批量删除素材需要传 confirm: true');
        requireProject();
        if (!Array.isArray(args.paths) || !args.paths.length) throw new Error('paths 不能为空');
        const idx = DC.assets.usageIndex ? DC.assets.usageIndex() : {};
        const useTrash = args.trash !== false;
        if (DC.assets.beginAssetOp) DC.assets.beginAssetOp(useTrash ? '批量移入回收站' : '批量删除素材');
        const done = [], errors = [], refs = [];
        for (const raw of args.paths) {
          const p = String(raw || '').trim();
          try {
            if (!DC.assets.get(p)) throw new Error('素材不存在');
            const u = idx[p] ? idx[p].count : 0;
            if (u) refs.push({ path: p, count: u });
            if (useTrash) await DC.assets.trash(p, { noBackup: true }); else await DC.assets.remove(p, { noBackup: true });
            done.push(p);
          } catch (e) { errors.push({ path: p, error: (e && e.message) || String(e) }); }
        }
        finishAssetBatch();
        return { removed: done.length, trash: useTrash, paths: done, still_referenced: refs, errors };
      }
    },
    {
      name: 'dc_asset_usage', title: '查询素材引用', domain: 'assets', perm: 'assets', readOnly: true,
      description: '查询当前项目素材被哪些界面/组件/画布背景引用，或列出缺失素材。可选 path 查单个；不传 path 返回全部引用与缺失列表。',
      inputSchema: { type: 'object', properties: { path: { type: 'string', description: '可选：只看这个素材路径' }, screenshot: S_SCREENSHOT }, additionalProperties: false },
      handler: async (args) => {
        requireProject();
        const idx = DC.assets.usageIndex ? DC.assets.usageIndex() : {};
        if (args.path) {
          const p = String(args.path).trim();
          return { path: p, exists: !!DC.assets.get(p), usage: idx[p] || { count: 0, refs: [] } };
        }
        const missing = Object.keys(idx).filter((p) => !DC.assets.get(p));
        return { usage: idx, missing: missing, asset_count: DC.assets.list().length };
      }
    },
    {
      name: 'dc_asset_doctor', title: '素材体检', domain: 'assets', perm: 'assets', readOnly: true,
      description: '只读素材体检：重复组（按内容哈希）、未被引用素材、缺失素材、回收站数量。合并重复请使用素材工作台或 dc_update_assets/重命名后重链。',
      inputSchema: {
        type: 'object',
        properties: { include_items: { type: 'boolean', description: 'true 时返回完整重复组/未使用/缺失列表' }, screenshot: S_SCREENSHOT },
        additionalProperties: false
      },
      handler: async (args) => {
        requireProject();
        const all = DC.assets.list();
        const idx = DC.assets.usageIndex ? DC.assets.usageIndex() : {};
        const unused = all.filter((a) => !idx[a.path]);
        const missing = Object.keys(idx).filter((p) => !DC.assets.get(p));
        const dupes = DC.assets.duplicates ? DC.assets.duplicates() : [];
        const out = {
          total: all.length, unused: unused.length, duplicate_groups: dupes.length, missing: missing.length,
          trash: DC.assets.listTrash ? DC.assets.listTrash().length : 0
        };
        if (args.include_items) {
          out.unused_items = unused.slice(0, 100).map((a) => a.path);
          out.duplicate_items = dupes.slice(0, 50).map((g) => g.map((a) => a.path));
          out.missing_items = missing.slice(0, 100);
        }
        return out;
      }
    },
    {
      name: 'dc_delete_project', title: '删除项目', domain: 'core', perm: 'core', write: true, destructive: true,
      description: '删除一个项目及其项目素材（需 confirm: true 并在编辑器内确认）。为当前项目时先尝试创建「删除前自动备份」快照，再切换到另一个项目；不能删除唯一项目。',
      inputSchema: {
        type: 'object',
        properties: {
          project_id: { type: 'string', description: '要删除的项目 id 或名称' },
          confirm: { type: 'boolean', description: '必须显式传 true' },
          screenshot: S_SCREENSHOT
        },
        required: ['project_id', 'confirm'], additionalProperties: false
      },
      handler: async (args) => {
        if (args.confirm !== true) throw new Error('删除项目需要传 confirm: true');
        const all = await DC.projects.list();
        const target = (all || []).find((p) => p.id === args.project_id || p.name === args.project_id);
        if (!target) throw new Error('找不到项目：' + args.project_id);
        const others = (all || []).filter((p) => p.id !== target.id);
        if (target.id === DC.projects.activeId() && !others.length) throw new Error('不能删除唯一项目；请先新建另一个项目');
        let snapshot = null;
        if (target.id === DC.projects.activeId()) {
          try { snapshot = await DC.projects.createSnapshot('删除前自动备份 · ' + (target.name || target.id)); } catch (e) { snapshot = null; }
        }
        await DC.projects.remove(target.id);
        if (target.id === DC.projects.activeId() || !DC.projects.active()) {
          const next = others[0];
          if (next) { try { await DC.projects.open(next.id); if (DC.launcher && DC.launcher.showEditor) DC.launcher.showEditor(); } catch (e) { /* ignore */ } }
        }
        try { if (DC.app && DC.app.refreshAll) DC.app.refreshAll(); } catch (e) { /* ignore */ }
        return { deleted: target.id, name: target.name, snapshot: snapshot ? (snapshot.id || true) : null, active_project: DC.projects.activeId ? DC.projects.activeId() : '' };
      }
    },
    {
      name: 'dc_preview_state', title: '预览变量状态', domain: 'core', perm: 'core', readOnly: true, visual: true,
      description: '为编辑器预览注入变量/玩家值（只影响显示与截图，不写入项目）。用于验证 {变量} 占位、显隐表达式与不同签到/金币状态。默认按界面保存到本机偏好，重启编辑器后仍能预览；save=false 只临时生效；clear=true 清除当前界面的预览变量。',
      inputSchema: {
        type: 'object',
        properties: {
          variables: { type: 'object', description: '变量名 → 数值/字符串，例如 {"elysia_daily_streak":3,"vault_eco_balance":"1,280"}' },
          player: { type: 'object', description: '常见玩家方法 mock，例如 {"玩家名":"星澜","玩家等级":68}' },
          clear: { type: 'boolean', description: 'true 清除预览变量并恢复默认显示' },
          save: { type: 'boolean', description: '默认 true：将预览变量保存为本机偏好（按界面 id，重启仍生效）；false 只临时用于本次预览' },
          screenshot: S_SCREENSHOT
        },
        additionalProperties: false
      },
      handler: async (args) => {
        let saved = false;
        let map = {};
        try { const m = DC.prefs && DC.prefs.get ? DC.prefs.get('previewVarsByDoc') : null; map = (m && typeof m === 'object') ? Object.assign({}, m) : {}; } catch (e) { map = {}; }
        if (args.clear) {
          S.simMock = null; S._previewMockDoc = null;
          if (args.save !== false && S.active && map[S.active]) {
            delete map[S.active];
            try { DC.prefs.set('previewVarsByDoc', map); saved = true; } catch (e) { /* ignore */ }
          }
        } else {
          const prev = (S.simMock && S._previewMockDoc === S.active) ? S.simMock : (map[S.active] || {});
          const vars = Object.assign({}, prev.vars || {});
          Object.keys(args.variables || {}).forEach((k) => { vars[k] = args.variables[k]; });
          const player = Object.assign({}, prev.player || {});
          Object.keys(args.player || {}).forEach((k) => { player[k] = args.player[k]; });
          S.simMock = { vars: vars, player: player };
          S._previewMockDoc = S.active;
          if (args.save !== false && S.active) {
            map[S.active] = { vars: vars, player: player };
            try { DC.prefs.set('previewVarsByDoc', map); saved = true; } catch (e) { /* ignore */ }
          }
        }
        try { if (DC.render && DC.render.invalidateInner) DC.render.invalidateInner(); } catch (e) { /* ignore */ }
        try { if (DC.app && DC.app.refreshCanvas) DC.app.refreshCanvas(); } catch (e) { /* ignore */ }
        return { preview: true, active: !!S.simMock, saved: saved, doc_id: S.active || '', variables: S.simMock ? S.simMock.vars : null, player: S.simMock ? S.simMock.player : null, note: '仅影响编辑器预览，不修改项目或游戏内数据' };
      }
    },
    {
      name: 'dc_simulate_interaction', title: '模拟点击组件', domain: 'core', perm: 'core', readOnly: true,
      description: "在当前界面按组件名称/id 模拟 click（或指定 event）动作。支持 if/else 条件分支（按当前预览变量求值）、方法.消息(...)、方法.设置变量值('x', n 或 取变量('x')±n)、方法.打开GUI(...)；设变量只写入预览模拟值，不修改项目。",
      inputSchema: {
        type: 'object',
        properties: {
          comp: { type: 'string', description: '组件名称或 id' },
          event: { type: 'string', description: '动作触发器名，默认 click' },
          screenshot: S_SCREENSHOT
        },
        required: ['comp'], additionalProperties: false
      },
      handler: async (args) => {
        requireProject();
        const d = store.doc();
        if (!d) throw new Error('当前没有活动界面');
        const c = findComp(d, args.comp);
        if (!c) throw new Error('找不到组件：' + args.comp);
        const ev = String(args.event || 'click');
        const action = c.actions && c.actions[ev];
        if (!action) throw new Error('组件「' + c.name + '」没有 ' + ev + ' 动作');
        const str = String(action);
        /* 条件分支：模拟时按当前预览变量走 if/else，而不是把两个分支都当成已执行 */
        let branchNote = '';
        const pickBranch = (code) => {
          const src = String(code || '');
          const startMatch = /^\s*if\s*\(/.exec(src);
          if (!startMatch) return src;
          let i = src.indexOf('(', startMatch.index);
          let depth = 0, quote = '';
          for (; i < src.length; i++) {
            const ch = src[i];
            if (quote) { if (ch === quote && src[i - 1] !== '\\') quote = ''; continue; }
            if (ch === "'" || ch === '"') { quote = ch; continue; }
            if (ch === '(') depth++;
            else if (ch === ')') { depth--; if (depth === 0) break; }
          }
          if (depth !== 0) return src;
          const cond = src.slice(src.indexOf('(', startMatch.index) + 1, i);
          const readBlock = (from) => {
            let j = from; while (j < src.length && /\s/.test(src[j])) j++;
            if (src[j] !== '{') return null;
            let bd = 0, q = '';
            for (let k = j; k < src.length; k++) {
              const ch = src[k];
              if (q) { if (ch === q && src[k - 1] !== '\\') q = ''; continue; }
              if (ch === "'" || ch === '"') { q = ch; continue; }
              if (ch === '{') bd++;
              else if (ch === '}') { bd--; if (bd === 0) return { code: src.slice(j + 1, k), next: k + 1 }; }
            }
            return null;
          };
          const thenBlk = readBlock(i + 1);
          if (!thenBlk) return src;
          let j = thenBlk.next; while (j < src.length && /\s/.test(src[j])) j++;
          let elseCode = '';
          if (/^else\b/.test(src.slice(j))) {
            const elseBlk = readBlock(j + 4);
            if (elseBlk) elseCode = elseBlk.code;
          }
          let condOk = false;
          try {
            let expr = cond;
            expr = expr.replace(/方法\s*\.\s*取变量值?\s*\(\s*(['"])([^'"]+)\1\s*\)/g, (mm, q, name) => {
              const raw = S.simMock && S.simMock.vars ? S.simMock.vars[name] : undefined;
              return raw === undefined || raw === null || raw === '' ? 'NaN' : String(Number(raw));
            });
            if (/方法\s*\./.test(expr) || /[;{}]/.test(expr)) throw new Error('条件含未支持的方法');
            condOk = !!(new Function('"use strict";return (' + expr + ');')());
            branchNote = condOk ? 'if 分支' : 'else 分支';
          } catch (e) { branchNote = '条件无法求值，按 else 处理'; condOk = false; }
          return condOk ? thenBlk.code : elseCode;
        };
        const branch = pickBranch(str);
        const messages = [];
        const reMsg = /方法\s*\.\s*消息\s*\(\s*(['"])([\s\S]*?)\1\s*\)/g;
        let m;
        while ((m = reMsg.exec(branch))) messages.push(m[2].replace(/\\'/g, "'").replace(/\\"/g, '"'));
        const setVars = {};
        const reSet = /方法\s*\.\s*设置变量值\s*\(\s*(['"])([^'"]+)\1\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/g;
        while ((m = reSet.exec(branch))) setVars[m[2]] = Number(m[3]);
        /* 支持 方法.设置变量值('x', 方法.取变量('x') + 1) 这类基于当前预览值的自增 */
        const reSetExpr = /方法\s*\.\s*设置变量值\s*\(\s*(['"])([^'"]+)\1\s*,\s*方法\s*\.\s*取变量\(\s*(['"])([^'"]+)\3\s*\)\s*([+-])\s*(\d+(?:\.\d+)?)\s*\)/g;
        while ((m = reSetExpr.exec(branch))) {
          const cur = Number(S.simMock && S.simMock.vars && S.simMock.vars[m[4]] !== undefined ? S.simMock.vars[m[4]] : (S.simMock && S.simMock.vars && S.simMock.vars[m[2]] !== undefined ? S.simMock.vars[m[2]] : 0));
          setVars[m[2]] = cur + (m[5] === '+' ? 1 : -1) * Number(m[6]);
        }
        if (Object.keys(setVars).length) {
          const prev = S.simMock || {};
          S.simMock = { vars: Object.assign({}, prev.vars || {}, setVars), player: Object.assign({}, prev.player || {}) };
          try { if (DC.render && DC.render.invalidateInner) DC.render.invalidateInner(); } catch (e) { /* ignore */ }
        }
        const gui = /方法\s*\.\s*打开GUI\s*\(\s*(['"])([^'"]+)\1\s*\)/.exec(branch);
        return { simulated: true, comp: c.name, event: ev, action: str, branch: branchNote || '无分支', executed: branch.trim(), messages: messages, variables_set: setVars, open_gui: gui ? gui[2] : null, note: '预览模拟；变量值不写入项目或服务端' };
      }
    },
    {
      name: 'dc_audit_bindings', title: '变量绑定审计', domain: 'audit', perm: 'audit', readOnly: true,
      description: '扫描当前项目：列出疑似写死的玩家/数值/签到类文本标签（未使用 {变量} 或动态方法）、使用了 {变量} 但未在界面的 Functions.open 里 更新变量值 的占位，以及只读无来源/只写不读变量。',
      inputSchema: { type: 'object', properties: { screenshot: S_SCREENSHOT }, additionalProperties: false },
      handler: async () => {
        requireProject();
        const docs = store.docList ? store.docList() : [];
        const hard = [], unrefreshed = [];
        const hasDyn = (s) => /\{[^}]+\}|方法\s*\.|\$[^\s]/.test(s);
        const HINT = /金币|星钻|点券|在线|连续|签|玩家|等级|Lv\.?\d|延迟|人数|余额|战力/i;
        docs.forEach((d) => {
          const open = (d.funcs && d.funcs.open) || '';
          (d.comps || []).forEach((c) => {
            if (c.type !== 'label') return;
            const raw = Array.isArray(c.p && c.p.texts) ? c.p.texts.join('\n') : String((c.p && c.p.texts) || '');
            if (!raw) return;
            /* 由 visible 动态表达式控制的静态标签（如“服务器在线/离线”切换）不算写死数据 */
            if (c.p && typeof c.p.visible === 'string' && /方法\s*\.|\{/.test(c.p.visible)) return;
            if (!hasDyn(raw) && (/\d/.test(raw) || HINT.test(raw))) {
              hard.push({ doc: d.name, doc_id: d.id, comp: c.name, comp_id: c.id, text: raw, reason: '文本含数字/玩家数据字样，但未使用变量或动态方法' });
            }
            const re = /\{([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\}/g;
            let m;
            while ((m = re.exec(raw))) {
              const name = m[1];
              const fresh = new RegExp("更新变量值\\s*\\([^)]*['\"]" + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "['\"]").test(open);
              if (!fresh) unrefreshed.push({ doc: d.name, doc_id: d.id, comp: c.name, comp_id: c.id, placeholder: name });
            }
          });
        });
        let vars = null;
        try { vars = DC.vars && DC.vars.scanProject ? DC.vars.scanProject().vars : null; } catch (e) { vars = null; }
        const readNoSource = [], writeOnlyVars = [];
        if (vars) Object.keys(vars).forEach((n) => {
          if (vars[n].readNoSource) readNoSource.push(n);
          if (vars[n].writeOnly) writeOnlyVars.push(n);
        });
        return { ok: hard.length === 0 && unrefreshed.length === 0 && readNoSource.length === 0, hardcoded_candidates: hard, unrefreshed_placeholders: unrefreshed, read_no_source_vars: readNoSource, write_only_vars: writeOnlyVars };
      }
    }
  ]);
})();
