/* ===========================================================
   mcp-core.js — 渲染层 MCP 工具框架
   工具注册 / 权限与确认 / 自动附图 / 资源与提示词 / 主进程桥接
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S;
  const store = DC.store;

  const PERM_LABELS = {
    core: '核心编辑',
    data: '共享设置与槽位',
    assets: '素材',
    library: '模板与收藏',
    audit: '检查与审计',
    snapshots: '快照与恢复',
    runtime: '运行与部署',
    control: '控制台与启停'
  };

  const TOOLS = new Map();
  const AI_SNAPSHOT_SKIP = new Set(['dc_create_snapshot', 'dc_restore_snapshot', 'dc_runtime_deploy', 'dc_runtime_command', 'dc_runtime_control']);
  const aiSnapshotTaken = new Set();
  const listeners = new Set();
  const chipListeners = new Set();
  let busyDepth = 0;
  let lastChipText = '';

  const cfg = {
    readOnly: false,
    confirmDangerous: true,
    autoScreenshot: true,
    shotQuality: 'standard',
    followAI: true,
    perms: { core: true, data: true, assets: true, library: true, audit: true, snapshots: false, runtime: false, control: false }
  };
  let desktopStatus = null;

  function clone(v) {
    try { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
  }

  function getConfig() {
    return Object.assign({}, cfg, { perms: Object.assign({}, cfg.perms) });
  }

  function configure(patch) {
    const p = patch && typeof patch === 'object' ? patch : {};
    if (typeof p.readOnly === 'boolean') cfg.readOnly = p.readOnly;
    if (typeof p.confirmDangerous === 'boolean') cfg.confirmDangerous = p.confirmDangerous;
    if (typeof p.autoScreenshot === 'boolean') cfg.autoScreenshot = p.autoScreenshot;
    if (typeof p.followAI === 'boolean') cfg.followAI = p.followAI;
    if (['small', 'standard', 'high'].indexOf(p.shotQuality) >= 0) cfg.shotQuality = p.shotQuality;
    if (p.perms && typeof p.perms === 'object') {
      Object.keys(cfg.perms).forEach((k) => { if (typeof p.perms[k] === 'boolean') cfg.perms[k] = p.perms[k]; });
    }
    return getConfig();
  }

  function applyStatus(st) {
    if (!st || typeof st !== 'object' || st.ok === false) return;
    desktopStatus = st;
    configure({
      readOnly: st.readOnly,
      confirmDangerous: st.confirmDangerous,
      autoScreenshot: st.autoScreenshot,
      followAI: st.followAI,
      shotQuality: st.shotQuality,
      perms: st.perms
    });
    refreshChip();
    listeners.forEach((fn) => { try { fn('status', st); } catch (e) { /* ignore */ } });
  }

  function onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function emitChange(type, data) {
    listeners.forEach((fn) => { try { fn(type, data); } catch (e) { /* ignore */ } });
  }

  function hostApi() {
    return (window.electronAPI && window.electronAPI.mcp) || null;
  }

  function isDesktopCapture() {
    return !!(hostApi() && typeof hostApi().capturePage === 'function');
  }

  /* ---------------- 状态栏芯片 ---------------- */
  function refreshChip() {
    const el = document.getElementById('st-mcp');
    if (!el) return;
    const st = desktopStatus;
    if (!st || !st.enabled) {
      el.hidden = true;
      el.textContent = '';
      lastChipText = '';
      chipListeners.forEach((fn) => { try { fn(lastChipText); } catch (e) { /* ignore */ } });
      return;
    }
    let text;
    let cls = 'sb-mcp';
    if (busyDepth > 0) { text = 'AI 正在编辑…'; cls += ' busy'; }
    else if (!st.running) { text = 'AI 未启动'; cls += ' off'; }
    else if (st.clients && st.clients.length) { text = 'AI 已连接'; cls += ' on'; }
    else { text = 'AI 待连接'; }
    el.hidden = false;
    el.className = cls;
    el.textContent = text;
    el.title = st.running ? ('MCP 服务：' + st.url + '（点击查看 AI 连接设置）') : (st.lastError || 'MCP 服务未启动');
    lastChipText = text;
    chipListeners.forEach((fn) => { try { fn(text); } catch (e) { /* ignore */ } });
  }

  function setBusy(delta) {
    busyDepth = Math.max(0, busyDepth + delta);
    refreshChip();
  }

  /* ---------------- 工具注册 ---------------- */
  function register(defs) {
    (defs || []).forEach((def) => {
      if (!def || !def.name || typeof def.handler !== 'function') throw new Error('无效工具定义');
      if (TOOLS.has(def.name)) throw new Error('工具名重复：' + def.name);
      TOOLS.set(def.name, def);
    });
  }

  function listTools() {
    const tools = [];
    TOOLS.forEach((t) => {
      tools.push({
        name: t.name,
        title: t.title || t.name,
        description: t.description || '',
        inputSchema: t.inputSchema || { type: 'object', properties: {}, additionalProperties: false },
        annotations: {
          title: t.title || t.name,
          readOnlyHint: !!t.readOnly,
          destructiveHint: !!t.destructive,
          idempotentHint: !!t.idempotent,
          openWorldHint: false
        }
      });
    });
    return { tools };
  }

  /* ---------------- 工具执行辅助 ---------------- */
  function requireProject() {
    const p = DC.projects && DC.projects.active ? DC.projects.active() : null;
    if (!p) throw new Error('当前没有打开的项目，请先调用 dc_open_project 或 dc_create_project');
    return p;
  }

  function descDocs() {
    const list = (S.order || []).map((id) => S.docs[id]).filter(Boolean).slice(0, 12)
      .map((d) => (d.name || '未命名') + '（' + d.id + '）');
    return list.length ? list.join('、') : '（无）';
  }

  function resolveDoc(docId) {
    if (typeof DC.mcpVisual !== 'undefined' && DC.mcpVisual && DC.mcpVisual.resolveDoc) {
      try { return DC.mcpVisual.resolveDoc(docId); }
      catch (e) {
        if (docId) throw new Error((e && e.message) || String(e));
      }
    }
    if (docId) {
      if (S.docs && S.docs[docId]) return S.docs[docId];
      const hit = (S.order || []).map((id) => S.docs[id]).find((d) => d && d.name === docId);
      if (hit) return hit;
      throw new Error('doc_id 不存在：' + docId + '。当前项目的界面：' + descDocs());
    }
    const d = store.doc();
    if (!d) throw new Error('当前没有活动界面，请先调用 dc_create_doc 或 dc_open_project。当前项目的界面：' + descDocs());
    return d;
  }

  function activateDoc(doc) {
    if (!doc) return;
    if (S.active !== doc.id) {
      S.active = doc.id;
      S.sel = [];
      S.groupPath = [];
    }
    const p = DC.projects && DC.projects.active ? DC.projects.active() : null;
    if (p) p.lastDocId = doc.id;
  }

  function afterWrite() {
    try { if (DC.app && DC.app.refreshAll) DC.app.refreshAll(); } catch (e) { /* ignore */ }
    if (!cfg.followAI) return;
    try {
      const notEditor = S.view !== 'editor' || document.body.classList.contains('view-settings')
        || document.body.classList.contains('view-launcher') || document.body.classList.contains('view-project');
      if (notEditor && DC.launcher && DC.launcher.showEditor) DC.launcher.showEditor();
      else if (DC.workspaces && DC.workspaces.current && DC.workspaces.current() !== 'design') DC.workspaces.show('design', false);
    } catch (e) { /* ignore */ }
  }

  function findComp(doc, key, label) {
    if (!key || typeof key !== 'string') throw new Error('缺少' + (label || '组件 id 或名称'));
    const comps = (doc && doc.comps) || [];
    const byId = comps.find((c) => c.id === key);
    if (byId) return byId;
    const byName = comps.find((c) => c.name === key);
    if (byName) return byName;
    throw new Error('找不到组件：' + key + '（可用 dc_list_components 查看当前界面组件）');
  }

  function uniqueCompName(doc, want, self) {
    const base = String(want || '组件').trim() || '组件';
    const used = new Set(((doc && doc.comps) || []).filter((c) => c !== self).map((c) => c.name));
    if (!used.has(base)) return base;
    let i = 2;
    while (used.has(base + '_' + i)) i++;
    return base + '_' + i;
  }

  function knownCompKeys(type, comp) {
    const keys = new Set();
    const schema = DC.schema || {};
    const TYPES = schema.TYPES || {};
    const t = TYPES[type] || TYPES[(comp && comp.type) || ''] || {};
    (t.fields || []).forEach((f) => { if (f && f.k) keys.add(f.k); });
    ((schema.COMMON || [])).forEach((grp) => {
      (grp.fields || []).forEach((f) => { if (f && f.k) keys.add(f.k); });
    });
    ['identifier', 'texture', 'texts', 'text', 'tip', 'actions', 'Functions', 'entity', 'drawBackground', 'data', 'type'].forEach((k) => keys.add(k));
    return keys;
  }

  function applyProps(comp, props, opts) {
    const warnings = [];
    if (!props || typeof props !== 'object') return warnings;
    const warnUnknown = !!(opts && opts.warnUnknown);
    const known = warnUnknown ? knownCompKeys(comp.type, comp) : null;
    Object.keys(props).forEach((k) => {
      if (known && !known.has(k)) warnings.push('未知属性：' + k);
      const v = props[k];
      if (v === null || v === undefined || v === '') {
        if (comp.p && Object.prototype.hasOwnProperty.call(comp.p, k)) delete comp.p[k];
      } else {
        comp.p[k] = v;
      }
    });
    return warnings;
  }

  function applyActions(comp, actions, allowedActions) {
    if (!actions || typeof actions !== 'object') return;
    comp.actions = comp.actions && typeof comp.actions === 'object' ? comp.actions : {};
    Object.keys(actions).forEach((k) => {
      const v = actions[k];
      if (allowedActions && allowedActions.indexOf(k) < 0) {
        throw new Error('未知动作触发器：' + k + '（可用：' + allowedActions.join(', ') + '）');
      }
      if (v === null || v === undefined || v === '') delete comp.actions[k];
      else comp.actions[k] = String(v);
    });
  }

  /* ---------------- 运行时入参校验（轻量 JSON Schema，只支持工具 schema 用到的关键字） ---------------- */
  function valueMatchesType(expected, value) {
    const types = Array.isArray(expected) ? expected : [expected];
    return types.some((t) => {
      if (t === 'null') return value === null;
      if (t === 'array') return Array.isArray(value);
      if (t === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
      if (t === 'integer') return typeof value === 'number' && Number.isInteger(value);
      if (t === 'number') return typeof value === 'number' && Number.isFinite(value);
      return typeof value === t;
    });
  }
  function validateValue(schema, value, path, errors) {
    if (!schema || typeof schema !== 'object') return;
    if (schema.type !== undefined && !valueMatchesType(schema.type, value)) {
      errors.push(path + ' 应为 ' + (Array.isArray(schema.type) ? schema.type.join('|') : schema.type));
      return;
    }
    if (Array.isArray(schema.enum) && schema.enum.indexOf(value) < 0) {
      errors.push(path + ' 只能是：' + schema.enum.join(' / '));
      return;
    }
    if (value === null || value === undefined) return;
    if (typeof value === 'number') {
      if (typeof schema.minimum === 'number' && value < schema.minimum) errors.push(path + ' 不能小于 ' + schema.minimum);
      if (typeof schema.maximum === 'number' && value > schema.maximum) errors.push(path + ' 不能大于 ' + schema.maximum);
    }
    if (typeof value === 'string') {
      if (typeof schema.minLength === 'number' && value.length < schema.minLength) errors.push(path + ' 长度不能小于 ' + schema.minLength);
      if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) errors.push(path + ' 长度不能大于 ' + schema.maxLength);
    }
    if (Array.isArray(value)) {
      if (typeof schema.minItems === 'number' && value.length < schema.minItems) errors.push(path + ' 至少需要 ' + schema.minItems + ' 项');
      if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) errors.push(path + ' 最多允许 ' + schema.maxItems + ' 项');
      if (schema.items && typeof schema.items === 'object') {
        value.forEach((v, i) => validateValue(schema.items, v, path + '[' + i + ']', errors));
      }
    } else if (typeof value === 'object') {
      const props = schema.properties || {};
      if (Array.isArray(schema.required)) {
        schema.required.forEach((k) => {
          if (!Object.prototype.hasOwnProperty.call(value, k)) errors.push((path ? path + '.' : '') + k + ' 为必填字段');
        });
      }
      Object.keys(value).forEach((k) => {
        const child = path ? path + '.' + k : k;
        if (props[k]) validateValue(props[k], value[k], child, errors);
        else if (schema.additionalProperties === false) errors.push('未知字段 ' + child);
        else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') validateValue(schema.additionalProperties, value[k], child, errors);
      });
    }
  }
  function validateArgs(schema, args) {
    const errors = [];
    if (!schema) return errors;
    validateValue(schema, args, 'arguments', errors);
    return errors.slice(0, 12);
  }

  /* 列表分页：返回 { items, total, count, offset, limit, truncated } */
  function pageSlice(items, args, defLimit, maxLimit) {
    const arr = Array.isArray(items) ? items : [];
    const limit = Math.max(1, Math.min(maxLimit || 500, Math.round(Number(args && args.limit) || defLimit || 100)));
    const offset = Math.max(0, Math.round(Number(args && args.offset) || 0));
    const slice = arr.slice(offset, offset + limit);
    return { items: slice, total: arr.length, count: slice.length, offset: offset, limit: limit, truncated: offset + slice.length < arr.length };
  }

  /* AI 会话首次写入当前项目前，自动留一份项目快照（每个项目每次会话一次） */
  async function ensureAiSnapshot() {
    try {
      const p = DC.projects && DC.projects.active ? DC.projects.active() : null;
      if (!p || !p.id) return;
      if (aiSnapshotTaken.has(p.id)) return;
      aiSnapshotTaken.add(p.id);
      if (DC.projects && DC.projects.createSnapshot) {
        await DC.projects.createSnapshot('AI 首次修改前自动快照', p.id);
      }
    } catch (e) { /* 快照失败不阻塞写入 */ }
  }

  function summarizeArgs(args) {
    try {
      const s = JSON.stringify(args || {});
      return s.length > 260 ? s.slice(0, 260) + '…' : s;
    } catch (e) { return '{}'; }
  }

  /* ---------------- 工具调用入口 ---------------- */
  function failResult(text, code) {
    return {
      content: [{ type: 'text', text: text }],
      isError: true,
      structuredContent: { ok: false, error: text, code: code || 'TOOL_ERROR' }
    };
  }

  function toMcpResult(out) {
    if (out && out.__mcpResult && out.result) return out.result;
    if (typeof out === 'string') return { content: [{ type: 'text', text: out }] };
    const data = (out && typeof out === 'object') ? out : { value: out };
    let text;
    try { text = JSON.stringify(data); } catch (e) { text = String(data); }
    const res = { content: [{ type: 'text', text: text }] };
    if (typeof out === 'object' && text.length <= 30000) res.structuredContent = data;
    return res;
  }

  /* 写工具 / 截图类工具共享的一条互斥链；纯只读的元数据工具不排队，长任务不再堵死所有查询 */
  let exclusiveChain = Promise.resolve();
  function withExclusiveLock(fn) {
    const next = exclusiveChain.then(fn, fn);
    exclusiveChain = next.then(() => {}, () => {});
    return next;
  }

  function rollbackWrite(guard, histGuard, gpGuard) {
    try { if (guard) store.restore(guard); } catch (e) { /* ignore */ }
    try { if (gpGuard) S.groupPath = gpGuard; } catch (e) { /* ignore */ }
    try { if (histGuard && store.restoreHistory) store.restoreHistory(histGuard); } catch (e) { /* ignore */ }
    try { if (DC.app && DC.app.refreshAll) DC.app.refreshAll(); } catch (e) { /* ignore */ }
  }

  async function callTool(name, rawArgs, opts) {
    const args = (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) ? rawArgs : {};
    const tool = TOOLS.get(name);
    if (!tool) return failResult('未知工具：' + name + '（可用工具请查看 tools/list）', 'UNKNOWN_TOOL');
    const signal = (opts && opts.signal) || null;
    const report = (opts && typeof opts.report === 'function') ? opts.report : null;
    const aborted = () => !!(signal && signal.aborted);
    const cancelReason = () => {
      const r = signal && signal.reason;
      return (r && (r.message || r)) ? String(r.message || r) : '请求已取消';
    };
    const failCancelled = (text) => failResult(text || '请求已取消', 'CANCELLED');
    const exclusive = !tool.readOnly || !!tool.visual || !!tool.exclusive || args.screenshot === true;

    const run = async () => {
      if (aborted()) return failCancelled();
      if (cfg.readOnly && !tool.readOnly) {
        return failResult('当前处于只读模式，工具 ' + name + ' 需要写入权限。请在 设置 → AI 连接 (MCP) 关闭「只读模式」后再试。');
      }
      if (tool.perm && cfg.perms && cfg.perms[tool.perm] === false) {
        return failResult('能力域「' + (PERM_LABELS[tool.perm] || tool.perm) + '」未开启，工具 ' + name
          + ' 不可用。请在 设置 → AI 连接 (MCP) → 权限与安全 中开启该能力域。');
      }
      const schemaErrors = validateArgs(tool.inputSchema, args);
      if (schemaErrors.length) return failResult('参数校验失败：' + schemaErrors.join('；'), 'INVALID_ARGS');
      if (tool.destructive && cfg.confirmDangerous && !(opts && opts.skipConfirm) && !(typeof tool.confirmSkip === 'function' && tool.confirmSkip(args))) {
        let ok = false;
        try {
          ok = await DC.confirm(
            'AI 请求执行「' + (tool.title || name) + '」\n\n参数：' + summarizeArgs(args) + '\n\n允许这次操作吗？',
            { title: 'AI 操作确认', danger: true, okText: '允许这次操作', timeoutMs: 60000, signal: signal || undefined }
          );
        } catch (e) { ok = false; }
        if (aborted()) return failCancelled('请求已取消，未执行：' + name);
        if (!ok) return failResult('用户已拒绝本次操作，或确认卡片 60 秒内无人确认已自动取消：' + name + '（未执行）', 'CONFIRM_DENIED');
      }
      if (aborted()) return failCancelled();
      if (report) { try { report(0.05, 1, '开始执行 ' + name); } catch (e) { /* ignore */ } }

      const write = !!(tool.write && !tool.readOnly);
      if (write && !AI_SNAPSHOT_SKIP.has(name)) await ensureAiSnapshot();
      if (aborted()) return failCancelled();
      const guard = write && store.snapshot ? store.snapshot() : null;
      const histGuard = write && store.historyState ? store.historyState() : null;
      const gpGuard = write ? (S.groupPath || []).slice() : null;

      let out;
      try {
        out = await tool.handler(args, { meta: tool, signal: signal || undefined, report: report || undefined });
      } catch (e) {
        if (write) rollbackWrite(guard, histGuard, gpGuard);
        if (aborted()) return failCancelled('请求已取消，已回滚未完成的修改：' + cancelReason());
        return failResult(((e && e.message) || String(e)));
      }
      if (aborted()) {
        if (write) rollbackWrite(guard, histGuard, gpGuard);
        return failCancelled(write ? ('请求已取消，已回滚未完成的修改：' + cancelReason()) : ('请求已取消：' + cancelReason()));
      }
      if (write) schedulePublish();

      const result = toMcpResult(out);
      let wantShot = false;
      if (!(out && out.__skipAutoShot)) {
        if (args.screenshot === true) wantShot = true;
        else if (args.screenshot !== false && tool.visual && cfg.autoScreenshot) wantShot = true;
      }
      if (wantShot && isDesktopCapture() && S.docs && store.doc()) {
        try {
          const cap = await DC.mcpVisual.capture({
            mode: 'game',
            area: 'canvas',
            restoreState: !cfg.followAI,
            quality: cfg.shotQuality,
            signal: signal || undefined,
            onProgress: report ? (p, msg) => { try { report(0.55 + 0.35 * Number(p || 0), 1, msg || '抓取画面'); } catch (e) { /* ignore */ } } : undefined
          });
          result.content.push({ type: 'image', data: cap.base64, mimeType: 'image/png' });
          const visual = {
            docId: cap.docId,
            docName: cap.docName,
            canvas: cap.canvas,
            image: { width: cap.width, height: cap.height, mimeType: 'image/png', bytes: cap.bytes },
            capturedAt: cap.at,
            mode: cap.mode
          };
          if (result.structuredContent && typeof result.structuredContent === 'object') result.structuredContent.visual = visual;
          else result.structuredContent = { visual: visual };
        } catch (e) {
          if (aborted()) {
            if (write) rollbackWrite(guard, histGuard, gpGuard);
            return failCancelled(write ? ('请求已取消，已回滚未完成的修改：' + cancelReason()) : ('请求已取消：' + cancelReason()));
          }
          if (result.content && result.content[0] && result.content[0].type === 'text') {
            result.content[0].text += '\n（已修改成功，但自动截图失败：' + ((e && e.message) || e) + '。可稍后调用 dc_capture_screenshot 重试）';
          }
        }
      }
      if (report) { try { report(1, 1, '完成 ' + name); } catch (e) { /* ignore */ } }
      return result;
    };
    return exclusive ? withExclusiveLock(run) : run();
  }

  /* ---------------- 上下文与指南（供资源与工具共用） ---------------- */
  function contextInfo() {
    const p = DC.projects && DC.projects.active ? DC.projects.active() : null;
    const d = store.doc();
    const docs = (S.order || []).map((id) => S.docs[id]).filter(Boolean).map((x) => ({
      id: x.id, name: x.name,
      match: x.match === 'custom' ? (x.matchCustom || x.name) : x.match,
      canvas: x.canvas || { w: 480, h: 270 },
      comps: (x.comps || []).length
    }));
    return {
      editor: { version: DC.VERSION || '', saved: !S.dirty, view: S.view || '' },
      project: p ? {
        id: p.id, name: p.name, desc: p.desc || '', tags: p.tags || [],
        docs: docs
      } : null,
      active_doc: d ? { id: d.id, name: d.name, match: d.match === 'custom' ? (d.matchCustom || d.name) : d.match, canvas: d.canvas, comps: (d.comps || []).length } : null,
      selection: (S.sel || []).length,
      mcp: {
        enabled: !!(desktopStatus && desktopStatus.enabled),
        running: !!(desktopStatus && desktopStatus.running),
        read_only: !!cfg.readOnly,
        auto_screenshot: !!cfg.autoScreenshot,
        perms: Object.assign({}, cfg.perms),
        last_visual: DC.mcpVisual && DC.mcpVisual.last ? (DC.mcpVisual.last() ? {
          docId: DC.mcpVisual.last().docId, docName: DC.mcpVisual.last().docName,
          at: DC.mcpVisual.last().at, width: DC.mcpVisual.last().width, height: DC.mcpVisual.last().height
        } : null) : null
      }
    };
  }

  const GUIDE_TEXT = [
    '龙核UI编辑器（DragonCore UI Studio）AI 操作指南',
    '',
    '一、推荐工作流',
    '1. 先调用 dc_get_context 看当前项目、界面列表与活动界面；需要字段细节时调用 dc_get_schema（可按 type 过滤）。',
    '2. 读界面：dc_get_doc（format=summary 看概览，full 看完整结构，yaml 看导出文本）；改界面：dc_add_components / dc_update_components / dc_remove_components / dc_update_doc。',
    '3. 每次修改都是一个可撤销步骤（历史标签以「AI：」开头）；dc_list_history 查看历史，dc_goto_history 跳到某一步；写工具默认在结果里附带最新画布截图，若需细看可调用 dc_capture_screenshot（mode=game 纯净画面，mode=editor 带编辑辅助；highlight_ids 高亮组件；region 局部裁剪放大；include_boxes 返回几何与越界/重叠信息）。',
    '4. 改完调用 dc_lint_doc 或 dc_audit_project 体检；有错误先修复再收尾；必要时调用 dc_capture_screenshot 复查画面。',
    '5. 需要交付时调用 dc_export_yaml、dc_export_project（导出 .dcproj 项目包到指定绝对路径）或 dc_runtime_deploy（需开启运行能力域并在编辑器内确认）。',
    '',
    '二、组件模型要点',
    '- 组件结构：{ id, name, type, p:{属性}, actions:{触发器: 动作文本}, parent, locked, frozen, off, anim? }。',
    '- 常用类型：texture（图片，p.texture 写素材路径或 "R,G,B,A" 纯色）、label（文本，p.texts）、slot（槽位，p.identifier 如 container_0~45）、textbox、entity、hit、group、foreach、import、embed。详细字段用 dc_get_schema 查看。',
    '- 坐标/尺寸/缩放/透明度（x/y/width/height/scale/alpha）支持表达式，例如 x:"(w-200)/2" 表示居中（w/h 是画布宽高）。',
    '- 组件引用：其他组件名.x/.y/.width/.height（改名会自动同步）。',
    '- 动作触发器：click / click_left / click_right / click_middle / release* / enter / leave / wheel / create / remove / preRender / postRender / textChange / all；textChange 仅 textbox 有效。',
    '- 界面级 Functions：open/close/keyPress/wheel/chatOpen/chatClose/message/reload/sub_close，以及自定义函数放 funcExtra。',
    '- 命名：组件名是导出的 YAML 键，不能重名，不要包含冒号、井号、花括号等 YAML 结构字符。',
    '',
    '三、表达式与变量',
    '- 表达式写法：方法.方法名(参数)；三元：(条件)?{真}:{假}；逻辑或 ||、且 &&；颜色码 §c、§l 等。',
    '- 常用方法：方法.取屏幕宽度 / 方法.取屏幕高度 / 方法.取界面存活时间 / 方法.取变量(\'名\') / 方法.设置变量值(\'名\',值) / 方法.更新变量值(\'名\') / 方法.合并文本(...) / 方法.打开GUI(\'界面名\') / 方法.关闭界面()。完整列表用 dc_search_methods 搜索（离线快照 130 个方法）。',
    '- 变量需先 方法.更新变量值 或 方法.设置变量值 后才能在客户端读取；dc_list_variables 会标出「只读无来源」「只写不读」的变量。',
    '',
    '四、素材与模板',
    '- 素材用 dc_list_assets 查看；缺图用 dc_find_missing_assets；新素材用 dc_add_asset（base64 或 dataURL）；也可用纯色 "R,G,B,A" 代替贴图。',
    '- 内置模板：backpack / esc / menu / chest / shop / quest / hud / blank，可用 dc_list_library 查看全部，再用 dc_use_template 创建。dc_save_favorite 可把选中组件存为收藏，dc_save_ui_template 可把当前界面存为「我的界面模板」。',
    '',
    '五、视觉自查（重要）',
    '- 写工具成功时结果末尾自动附带一张纯净画布截图；也可以随时调用 dc_capture_screenshot：',
    '  · mode=game（默认）隐藏选择框、参考线、网格、组件标签，接近游戏内观感；mode=editor 保留编辑辅助层。',
    '  · area=canvas 只抓画布；area=window 抓整个编辑器窗口。',
    '  · highlight_ids=[组件 id 或名称] 高亮定位；annotate=true 给全部组件画框；include_boxes=true 返回几何、越界、重叠与缺失素材。',
    '  · preview_time_ms 可采样动画中间帧（如 300 表示 300 毫秒处）；region={x,y,width,height}（画布逻辑坐标）只裁剪该区域，适合放大看小字。',
    '- 支持 MCP 资源订阅的客户端可订阅 dragoncore://visual/canvas（当前画布 PNG），画面变化时会收到更新通知。',
    '- 注意：截图来自编辑器的仿真渲染画面（表达式用编辑器仿真值、槽位为空占位），不等于游戏真机最终效果，真机表现仍需在游戏内验证。',
    '',
    '六、界面属性（doc.props / update_doc）',
    '- match：GuiInventory（备份）/ GuiIngameMenu（ESC 菜单）/ hud（常驻 HUD）/ custom（自定义名，写入 matchCustom）。',
    '- props：through（点击穿透）、priority（HUD 优先级 1~5）、interactHud、currentItemSize（≤50）、allowEscClose、allowMove。',
    '- 其他字段：canvas{w,h}、funcs、funcExtra、hideHud[]、imports[]、slotConfig{}、bgAsset、extra{}。',
    '',
    '七、安全与撤销',
    '- 每次写操作一条历史；dc_undo（默认 only_ai=true）只撤销栈顶的 AI 步骤，避免误撤用户修改。',
    '- AI 会话首次写入当前项目前会自动创建项目快照（每个项目每次会话一次）；恢复快照前也会自动备份。也可用 dc_create_snapshot / dc_restore_snapshot 手动管理。',
    '- 破坏性操作（删除界面、全项目替换、恢复快照、部署、命令行、启停、导出项目包）默认会在编辑器内弹确认卡片；确认卡片 60 秒无人确认会自动取消。',
    '- 运行时日志用 dc_runtime_logs 时，把上次返回的 next_cursor 作为 since_cursor 传入，只取之后新增的行。'
  ].join('\n');

  /* ---------------- 资源与提示词 ---------------- */
  function schemaSummary() {
    const schema = DC.schema || {};
    const TYPES = schema.TYPES || {};
    const types = Object.keys(TYPES).map((k) => {
      const t = TYPES[k];
      return {
        type: k, name: t.name, desc: t.desc || '', yml: t.yml || null, editorOnly: !!t.editorOnly,
        defaults: t.def || {},
        fields: (t.fields || []).map((f) => ({ k: f.k, label: f.label || '', t: f.t || '', hint: f.hint || '', adv: !!f.adv, rule: f.rule ? (f.rule.label || '') : '' }))
      };
    });
    const common = (schema.COMMON || []).map((grp) => ({
      group: grp.title || grp.id,
      fields: (grp.fields || []).map((f) => ({ k: f.k, label: f.label || '', t: f.t || '', hint: f.hint || '', rule: f.rule ? (f.rule.label || '') : '' }))
    }));
    return {
      note: '这是编辑器组件结构定义；未知字段会原样导出，建议优先使用这里列出的字段。',
      types: types,
      common: common,
      doc_props: (schema.DOC_PROPS || []).map((f) => ({ k: f.k, label: f.label, t: f.t, hint: f.hint || '' })),
      actions: (schema.ACTIONS || []).map((k) => ({ k: k, desc: (schema.ACTION_DESC || {})[k] || '' })),
      funcs: (schema.FUNCS || []).map((k) => ({ k: k, desc: (schema.FUNC_DESC || {})[k] || '' })),
      match_presets: (schema.MATCH_PRESETS || []).map((m) => ({ v: m.v, n: m.n, d: m.d || '' })),
      rules: schema.RULES || {}
    };
  }

  function exportDocYamlText(doc) {
    const d = clone(doc);
    const obj = DC.io.docToYaml(d);
    return DC.YAML.stringify(obj, { quote: true });
  }

  function listResources() {
    return {
      resources: [
        { uri: 'dragoncore://visual/canvas', name: '当前界面画面（纯净）', description: '当前活动界面的纯净画布截图（PNG），界面或内容变化后更新；支持订阅', mimeType: 'image/png' },
        { uri: 'dragoncore://visual/editor', name: '当前编辑器画面', description: '当前活动界面的编辑器视图截图（含选区/参考线/网格，PNG）', mimeType: 'image/png' },
        { uri: 'dragoncore://state', name: '编辑器当前状态', description: '当前项目、界面列表、活动界面与 MCP 权限状态（JSON 文本）', mimeType: 'application/json' },
        { uri: 'dragoncore://guide', name: 'AI 操作指南', description: '龙核UI编辑器操作流程、语法与视觉自查指引', mimeType: 'text/plain' },
        { uri: 'dragoncore://schema', name: '组件与规则结构', description: '组件类型、字段、动作、Functions、界面属性与 match 预设', mimeType: 'application/json' }
      ]
    };
  }

  function listResourceTemplates() {
    return {
      resourceTemplates: [
        { uriTemplate: 'dragoncore://visual/doc/{docId}', name: '指定界面画面（纯净）', description: '按界面 id 或名称获取纯净画布截图（PNG）', mimeType: 'image/png' },
        { uriTemplate: 'dragoncore://visual/editor/doc/{docId}', name: '指定编辑器画面', description: '按界面 id 或名称获取编辑器视图截图（PNG）', mimeType: 'image/png' },
        { uriTemplate: 'dragoncore://doc/{docId}/yaml', name: '指定界面 YAML', description: '按界面 id 或名称获取导出 YAML 文本', mimeType: 'text/plain' }
      ]
    };
  }

  async function readResource(uri) {
    const u = String(uri || '').trim();
    const visualDocMatch = /^dragoncore:\/\/visual\/(canvas|editor)\/doc\/(.+)$/.exec(u);
    const visualDocMatch2 = /^dragoncore:\/\/visual\/(?:(editor)\/)?doc\/(.+)$/.exec(u);
    if (u === 'dragoncore://visual/canvas' || u === 'dragoncore://visual/editor' || visualDocMatch || visualDocMatch2) {
      let mode = (u.indexOf('/editor') >= 0) ? 'editor' : 'game';
      let docId;
      if (visualDocMatch) { mode = visualDocMatch[1] === 'editor' ? 'editor' : 'game'; docId = decodeURIComponent(visualDocMatch[2]); }
      else if (visualDocMatch2) { mode = visualDocMatch2[1] === 'editor' ? 'editor' : 'game'; docId = decodeURIComponent(visualDocMatch2[2]); }
      const cap = await DC.mcpVisual.capture({ doc_id: docId, mode: mode, area: 'canvas', restoreState: true, quality: 'standard' });
      return { contents: [{ uri: u, mimeType: 'image/png', blob: cap.base64 }] };
    }
    if (u === 'dragoncore://state') {
      return { contents: [{ uri: u, mimeType: 'application/json', text: JSON.stringify(contextInfo(), null, 2) }] };
    }
    if (u === 'dragoncore://guide') {
      return { contents: [{ uri: u, mimeType: 'text/plain', text: GUIDE_TEXT }] };
    }
    if (u === 'dragoncore://schema') {
      return { contents: [{ uri: u, mimeType: 'application/json', text: JSON.stringify(schemaSummary(), null, 2) }] };
    }
    const yamlMatch = /^dragoncore:\/\/doc\/(.+)\/yaml$/.exec(u);
    if (yamlMatch) {
      const d = resolveDoc(decodeURIComponent(yamlMatch[1]));
      return { contents: [{ uri: u, mimeType: 'text/plain', text: exportDocYamlText(d) }] };
    }
    throw new Error('未知资源：' + u);
  }

  function listPrompts() {
    return {
      prompts: [
        { name: 'new_gui', title: '新建界面', description: '引导 AI 按流程新建一个界面并完成视觉自检', arguments: [{ name: 'requirement', description: '界面需求描述', required: false }] },
        { name: 'fix_lint', title: '体检并修复', description: '引导 AI 跑全项目体检并逐项修复', arguments: [{ name: 'focus', description: '重点关注的问题（可选）', required: false }] },
        { name: 'deploy_check', title: '部署前检查', description: '引导 AI 完成发布前检查、备份与部署', arguments: [] }
      ]
    };
  }

  function getPrompt(name, args) {
    const a = args || {};
    if (name === 'new_gui') {
      return {
        description: '新建界面',
        messages: [{
          role: 'user',
          content: {
            type: 'text',
            text: '请使用龙核UI编辑器 MCP 工具新建一个 DragonCore 界面。需求：' + (a.requirement || '（在此写需求）') + '\n'
              + '流程：1) dc_get_context；2) dc_get_schema 查看字段；3) dc_create_doc / dc_add_components 搭建；'
              + '4) 看每次返回附带的截图，必要时 dc_capture_screenshot（include_boxes/highlight_ids）调整布局；'
              + '5) dc_lint_doc 修复所有错误；6) 用 dc_export_yaml 或截图汇报结果。'
          }
        }]
      };
    }
    if (name === 'fix_lint') {
      return {
        description: '体检并修复',
        messages: [{
          role: 'user',
          content: {
            type: 'text',
            text: '请调用 dc_audit_project 对整个项目做一次完整体检' + (a.focus ? '，重点关注：' + a.focus : '')
              + '，按错误优先、警告其次逐项修复；每项修复后用 dc_lint_doc / dc_audit_project 复验，并注意查看写操作附带的画面截图，最后汇报修复清单与仍未解决的问题。'
          }
        }]
      };
    }
    if (name === 'deploy_check') {
      return {
        description: '部署前检查',
        messages: [{
          role: 'user',
          content: {
            type: 'text',
            text: '请做部署前检查：1) dc_audit_project 汇总问题；2) dc_export_yaml 检查导出文本；3) 确认编辑器内的部署确认卡片后调用 dc_runtime_deploy 部署到测试实例；4) 用 dc_runtime_status 与 dc_runtime_logs 确认结果并汇报。'
          }
        }]
      };
    }
    throw new Error('未知提示词：' + name);
  }

  /* ---------------- 主进程桥接 ---------------- */
  const activeRequests = new Map();
  function cancelHostRequest(id, reason) {
    const ac = activeRequests.get(id);
    if (!ac) return false;
    try { ac.abort(new Error(reason || '请求已取消')); } catch (e) { try { ac.abort(); } catch (e2) { /* ignore */ } }
    return true;
  }

  async function handleHostRequest(req) {
    const id = req && req.id;
    const method = req && req.method;
    let ok = true;
    let payload = null;
    let error = '';
    const api = hostApi();
    let ac = null;
    if (method === 'tools/call') {
      try { ac = new AbortController(); activeRequests.set(id, ac); } catch (e) { ac = null; }
    }
    if (method === 'tools/call') setBusy(1);
    try {
      if (method === 'tools/list') payload = listTools();
      else if (method === 'tools/call') {
        const report = (progress, total, message) => {
          try { if (api && typeof api.progress === 'function') api.progress(id, { progress: progress, total: total, message: message || '' }); } catch (e) { /* ignore */ }
        };
        payload = await callTool(req.params && req.params.name, (req.params && req.params.args) || {}, { signal: ac ? ac.signal : undefined, report: report });
      }
      else if (method === 'resources/list') payload = listResources();
      else if (method === 'resources/templates/list') payload = listResourceTemplates();
      else if (method === 'resources/read') payload = await withExclusiveLock(() => readResource(req.params && req.params.uri));
      else if (method === 'prompts/list') payload = listPrompts();
      else if (method === 'prompts/get') payload = getPrompt(req.params && req.params.name, (req.params && req.params.args) || {});
      else throw new Error('未知的主进程请求：' + method);
    } catch (e) {
      ok = false;
      error = (e && e.message) || String(e);
    } finally {
      if (method === 'tools/call') {
        setBusy(-1);
        if (ac && activeRequests.get(id) === ac) activeRequests.delete(id);
      }
    }
    if (api && typeof api.respond === 'function') {
      try { await api.respond(id, { ok: ok, payload: payload, error: error }); } catch (e) { /* ignore */ }
    }
  }

  let publishTimer = 0;
  let lastDocSig = '';

  function schedulePublish() {
    if (!hostApi()) return;
    if (publishTimer) return;
    publishTimer = setTimeout(() => {
      publishTimer = 0;
      try {
        const sig = (S.order || []).join(',');
        const listChanged = sig !== lastDocSig;
        lastDocSig = sig;
        hostApi().publishChange({ docId: S.active || '', listChanged: listChanged }).catch(() => {});
      } catch (e) { /* ignore */ }
    }, 200);
  }

  function bindChipClick() {
    try {
      const chip = document.getElementById('st-mcp');
      if (!chip || chip.__mcpBound) return;
      chip.__mcpBound = true;
      chip.onclick = () => {
        try {
          if (!DC.settings || !DC.settings.open) return;
          DC.settings.open();
          setTimeout(() => {
            const sec = document.querySelector('#view-settings .set-sec[data-sec="mcp"]');
            if (sec) sec.scrollIntoView({ block: 'start' });
          }, 90);
        } catch (e) { /* ignore */ }
      };
    } catch (e) { /* ignore */ }
  }

  function initHost() {
    bindChipClick();
    const api = hostApi();
    if (api) {
      try {
        if (typeof api.onRequest === 'function') api.onRequest(handleHostRequest);
      } catch (e) { /* ignore */ }
      try {
        if (typeof api.onCancel === 'function') api.onCancel((p) => { if (p && p.id !== undefined) cancelHostRequest(p.id, p.reason || ''); });
      } catch (e) { /* ignore */ }
      try {
        if (typeof api.onEvent === 'function') {
          api.onEvent((ev) => {
            if (!ev) return;
            if (ev.type === 'status') {
              api.status().then(applyStatus).catch(() => {});
            } else if (ev.type === 'activity') {
              emitChange('activity', ev.entry);
            }
          });
        }
      } catch (e) { /* ignore */ }
      try { api.status().then(applyStatus).catch(() => {}); } catch (e) { /* ignore */ }
    }
    try {
      lastDocSig = (S.order || []).join(',');
      if (store && store.listen) {
        store.listen((evt) => {
          if (evt === 'doc' || evt === 'all' || evt === 'restore') schedulePublish();
        });
      }
    } catch (e) { /* ignore */ }
  }

  /* ---------------- 导出 ---------------- */
  DC.mcpCore = {
    register,
    listTools,
    callTool,
    configure,
    getConfig,
    applyStatus,
    refreshChip,
    onChange,
    hostRequest: handleHostRequest,
    cancel: cancelHostRequest,
    validateArgs,
    withExclusiveLock,
    schedulePublish,
    resources: { readResource, listResources, listResourceTemplates },
    prompts: { listPrompts, getPrompt },
    // 供各工具域模块复用
    util: {
      PERM_LABELS,
      clone,
      requireProject,
      descDocs,
      resolveDoc,
      activateDoc,
      afterWrite,
      findComp,
      uniqueCompName,
      knownCompKeys,
      applyProps,
      applyActions,
      validateArgs,
      pageSlice,
      contextInfo,
      schemaSummary,
      exportDocYamlText,
      guideText: () => GUIDE_TEXT
    },
    // 测试/面板读取
    status: () => desktopStatus
  };

  if (document.readyState === 'loading') {
    /* 脚本位于 body 尾部时通常已 interactive，这里兜底 */
  }
  try { initHost(); } catch (e) { /* ignore */ }
})();
