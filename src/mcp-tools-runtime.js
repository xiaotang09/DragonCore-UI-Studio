/* ===========================================================
   mcp-tools-runtime.js — MCP 工具：运行 / 部署 / 日志 / 控制 / 截图
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S;
  const core = DC.mcpCore;
  const util = core.util;
  const { requireProject } = util;

  const S_SCREENSHOT = { type: 'boolean', description: '是否在结果中附带最新画布截图（默认按全局设置自动决定）' };

  function rtApi() {
    return (window.electronAPI && window.electronAPI.runtime) || null;
  }

  function needApi() {
    const api = rtApi();
    if (!api) throw new Error('运行时功能需要在桌面程序中使用');
    return api;
  }

  function trimResult(r) {
    if (!r || typeof r !== 'object') return r;
    const out = {};
    ['ok', 'error', 'port', 'status', 'client', 'report', 'running'].forEach((k) => {
      if (r[k] !== undefined) out[k] = r[k];
    });
    return out;
  }

  function filterLines(lines, filter, limit) {
    const f = filter ? String(filter).toLowerCase() : '';
    let arr = (lines || []).map((x) => String(x === undefined || x === null ? '' : x));
    if (f) arr = arr.filter((x) => x.toLowerCase().indexOf(f) >= 0);
    arr = arr.slice(-limit);
    return arr.map((x) => (x.length > 400 ? x.slice(0, 400) + '…' : x));
  }

  /* 日志游标：只读最近一段尾部日志也能增量取新行——记住上次最后一行作为锚点，在本次窗口里找到它之后的行 */
  function b64Enc(str) {
    try { return btoa(unescape(encodeURIComponent(str))); } catch (e) { return ''; }
  }
  function b64Dec(str) {
    return decodeURIComponent(escape(atob(str)));
  }
  function lineAnchor(s) { return String(s === undefined || s === null ? '' : s).slice(-160); }
  function linesAfterCursor(rawLines, prev) {
    if (!prev) return rawLines;
    if (!(prev.n > 0)) return rawLines;
    const anchor = prev.tail || '';
    for (let i = rawLines.length - 1; i >= 0; i--) {
      if (lineAnchor(rawLines[i]) === anchor) return rawLines.slice(i + 1);
    }
    return null;
  }
  function cursorOf(rawLines) {
    return { n: rawLines.length, tail: rawLines.length ? lineAnchor(rawLines[rawLines.length - 1]) : '' };
  }
  function encodeLogCursor(obj) { return b64Enc(JSON.stringify(obj)); }

  core.register([
    {
      name: 'dc_runtime_status', title: '读取运行状态', domain: 'runtime', perm: 'runtime', readOnly: true,
      description: '读取测试运行面板的服务端/客户端状态、运行库包列表、运行数据目录、当前项目运行配置摘要。',
      inputSchema: { type: 'object', properties: { screenshot: S_SCREENSHOT }, additionalProperties: false },
      handler: async () => {
        const api = needApi();
        const st = await api.status();
        if (!st || !st.ok) throw new Error((st && st.error) || '读取运行状态失败');
        let proj = null;
        const p = DC.projects && DC.projects.active ? DC.projects.active() : null;
        if (p && api.loadProject) {
          try {
            const lp = await api.loadProject(p.id);
            if (lp && lp.ok) {
              const cfg = lp.config || {};
              proj = {
                project_id: p.id,
                config: {
                  serverPackageId: cfg.serverPackageId || '',
                  clientPackageId: cfg.clientPackageId || '',
                  syncMode: cfg.syncMode || '',
                  autoDeploy: cfg.autoDeploy,
                  acceptEula: !!cfg.acceptEula,
                  playerName: cfg.playerName || ''
                }
              };
            }
          } catch (e) { /* ignore */ }
        }
        const pkgs = (st.packages || []).map((k) => ({ id: k.id, kind: k.kind, name: k.name, path: k.path || '' }));
        let deploy = null;
        try {
          if (DC.runtime && DC.runtime.state && DC.runtime.state.deploy) {
            const d = DC.runtime.state.deploy;
            deploy = { at: d.at, written: d.written, skipped: d.skipped, failed: (d.failed || []).length, backupDir: d.backupDir || '' };
          }
        } catch (e) { /* ignore */ }
        return {
          server: st.server || null,
          client: st.client || null,
          root: st.root || '',
          rootMode: st.rootMode || '',
          packages: pkgs,
          count: pkgs.length,
          project: proj,
          last_deploy: deploy,
          note: '运行与部署能力需在 设置 → AI 连接 (MCP) 中开启「运行与部署」能力域；部署等高危操作还会在编辑器内弹确认卡片'
        };
      }
    },
    {
      name: 'dc_runtime_logs', title: '读取运行日志', domain: 'runtime', perm: 'runtime', readOnly: true,
      description: '读取测试运行的服务端日志或客户端日志（最近若干行，可按关键字过滤）。',
      inputSchema: {
        type: 'object',
        properties: {
          source: { type: 'string', enum: ['server', 'client', 'both'], description: '默认 server' },
          limit: { type: 'number', description: '返回最近多少行（默认 80，最大 500）' },
          filter: { type: 'string', description: '只保留包含该关键字（不区分大小写）的行' },
          since_cursor: { type: 'string', description: '上次响应里的 next_cursor；只返回它之后新增的行（日志被清空/轮转超出窗口时返回 cursor_lost: true 并给出最新行）' },
          screenshot: S_SCREENSHOT
        },
        additionalProperties: false
      },
      handler: async (args) => {
        const api = needApi();
        const source = args.source === 'client' ? 'client' : args.source === 'both' ? 'both' : 'server';
        const limit = Math.max(1, Math.min(500, Math.round(Number(args.limit) || 80)));
        const out = { source: source, limit: limit, filter: args.filter || '' };
        let prev = null;
        if (args.since_cursor) {
          try {
            prev = JSON.parse(b64Dec(String(args.since_cursor)));
            if (!prev || prev.v !== 1) throw new Error('bad');
          } catch (e) {
            throw new Error('since_cursor 无效：请不传 since_cursor 先读取一次，之后使用上次返回的 next_cursor');
          }
        }
        const windowN = Math.max(limit * 4, 1000);
        const nextCursors = { v: 1, server: prev && prev.server ? prev.server : undefined, client: prev && prev.client ? prev.client : undefined };
        const collect = (label, rawLines) => {
          const all = rawLines.map((x) => String(x === undefined || x === null ? '' : x));
          const delta = linesAfterCursor(all, prev && prev[label]);
          let changed = all;
          if (delta === null) { out.cursor_lost = true; changed = all; }
          else if (delta) changed = delta;
          const lines = filterLines(changed, args.filter, limit);
          nextCursors[label] = cursorOf(all);
          return { lines: lines, count: all.length, returned: lines.length };
        };
        if (source === 'server' || source === 'both') {
          const r = await api.logs(windowN);
          if (!r || !r.ok) throw new Error((r && r.error) || '读取服务端日志失败');
          out.server = collect('server', r.lines || []);
        }
        if (source === 'client' || source === 'both') {
          const r = await api.clientLog(windowN);
          if (!r || !r.ok) {
            out.client = { lines: [], error: (r && r.error) || '读取客户端日志失败' };
          } else {
            const text = String(r.text || '');
            const lines = text ? text.split(/\r?\n/) : [];
            out.client = collect('client', lines);
          }
        }
        out.next_cursor = encodeLogCursor(nextCursors);
        return out;
      }
    },
    {
      name: 'dc_runtime_deploy', title: '部署到测试实例', domain: 'runtime', perm: 'runtime', write: true, destructive: true, visual: true,
      confirmSkip: (a) => !!(a && a.dry_run === true && a.confirm !== true),
      description: '把当前项目的界面与槽位配置部署到测试实例（走编辑器既有的预检、备份、原子写入与失败回滚流程）。dry_run=true 时只返回将写入的文件清单，不实际部署；实际部署需 confirm: true 并在编辑器内确认。',
      inputSchema: {
        type: 'object',
        properties: {
          dry_run: { type: 'boolean', description: 'true 只做预检汇总，不写入' },
          confirm: { type: 'boolean', description: '实际部署时必须显式传 true' },
          screenshot: S_SCREENSHOT
        },
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        requireProject();
        if (args.dry_run) {
          let payload;
          try { payload = DC.io.serverPayload(); }
          catch (e) { throw new Error('生成部署文件清单失败：' + ((e && e.message) || e)); }
          if (!payload) throw new Error('生成部署文件清单失败');
          return {
            dry_run: true,
            gui: (payload.gui || []).map((f) => ({ name: f.name, bytes: f.data ? f.data.length : 0 })),
            doc_count: payload.docCount || 0,
            slot_config: payload.slotConfig ? { bytes: payload.slotConfig.length } : null,
            note: '这里只列出将要写入的服务端 Gui 与 SlotConfig.yml；确认无误后带 confirm: true 正式部署'
          };
        }
        if (args.confirm !== true) throw new Error('部署需要传 confirm: true（可先用 dry_run: true 预览文件清单）');
        if (!DC.runtime || typeof DC.runtime.deploy !== 'function') throw new Error('运行时部署模块不可用');
        try { await DC.saveNow(); } catch (e) { /* ignore */ }
        if (ctx && typeof ctx.report === 'function') { try { ctx.report(0.2, 1, '正在部署到测试实例…'); } catch (e) { /* ignore */ } }
        const r = await DC.runtime.deploy();
        if (!r || !r.ok) throw new Error((r && r.error) || '部署失败（请检查运行面板是否已导入服务端包与运行配置）');
        const rep = r.report || {};
        return {
          ok: true,
          written: rep.written || 0,
          skipped: rep.skipped || 0,
          projectWritten: rep.projectWritten || 0,
          failed: (rep.failed || []).map((f) => (f && (f.name || f.error)) || String(f)).slice(0, 30),
          backupDir: rep.backupDir || '',
          running: !!rep.running,
          note: rep.running ? '服务端运行中：部署后需重新加载界面（服务端 /core reload 或重启）' : '已写入实例配置'
        };
      }
    },
    {
      name: 'dc_runtime_command', title: '发送控制台命令', domain: 'runtime', perm: 'control', write: true, destructive: true,
      description: '向运行中的测试服务端发送控制台命令（例如 "core reload"）。需在 设置 → AI 连接 开启「控制台与启停」能力域并在编辑器内确认。',
      inputSchema: {
        type: 'object',
        properties: { command: { type: 'string', description: '控制台命令（不要带前导斜杠）' }, screenshot: S_SCREENSHOT },
        required: ['command'],
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        const api = needApi();
        const cmd = String(args.command || '').trim().replace(/^\//, '');
        if (!cmd) throw new Error('command 不能为空');
        const st = await api.status();
        if (!st || !st.ok) throw new Error((st && st.error) || '读取运行状态失败');
        if (!(st.server && st.server.running)) throw new Error('服务端没有在运行，无法发送控制台命令');
        const r = await api.command(cmd);
        if (!r || !r.ok) throw new Error((r && r.error) || '发送控制台命令失败');
        return { ok: true, command: cmd, result: trimResult(r) };
      }
    },
    {
      name: 'dc_runtime_control', title: '启停测试运行', domain: 'runtime', perm: 'control', write: true, destructive: true,
      description: '启动/停止/重启测试服务端或客户端。action：start_server / stop_server / restart_server / start_client / stop_client。启动服务端若未同意 Minecraft EULA 需同时传 accept_eula: true；需开启「控制台与启停」能力域并在编辑器内确认。',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['start_server', 'stop_server', 'restart_server', 'start_client', 'stop_client'] },
          accept_eula: { type: 'boolean', description: '同意 Minecraft 服务端 EULA（仅 start_server 需要时传）' },
          player_name: { type: 'string', description: '离线客户端玩家名（start_client，可选）' },
          show_console: { type: 'boolean', description: '客户端是否显示独立 Java 控制台（可选）' },
          screenshot: S_SCREENSHOT
        },
        required: ['action'],
        additionalProperties: false
      },
      handler: async (args) => {
        const api = needApi();
        const p = requireProject();
        const action = args.action;
        let r;
        if (action === 'start_server') {
          r = await api.start(p.id, { acceptEula: args.accept_eula === true });
          if (r && r.needEula) throw new Error('启动测试服需要同意 Minecraft 服务端 EULA（https://aka.ms/MinecraftEULA）。编辑器确认卡片允许后，再带 accept_eula: true 重试。');
        } else if (action === 'stop_server') {
          r = await api.stop();
        } else if (action === 'restart_server') {
          r = await api.restart();
        } else if (action === 'start_client') {
          let cfg = {};
          try { const lp = await api.loadProject(p.id); if (lp && lp.ok) cfg = lp.config || {}; } catch (e) { /* ignore */ }
          const name = String(args.player_name || cfg.playerName || 'Steve').trim() || 'Steve';
          r = await api.launchClient(p.id, { playerName: name, showConsole: args.show_console === true || cfg.clientConsoleVisible === true });
        } else if (action === 'stop_client') {
          r = await api.stopClient();
        } else {
          throw new Error('未知 action：' + action);
        }
        if (!r || !r.ok) throw new Error((r && r.error) || ('操作失败：' + action));
        try { if (DC.runtime && DC.runtime.refresh) DC.runtime.refresh(); } catch (e) { /* ignore */ }
        return Object.assign({ action: action }, trimResult(r));
      }
    },
    {
      name: 'dc_capture_screenshot', title: '截图查看画面', domain: 'visual', perm: 'core', readOnly: true,
      description: '抓取最新界面画面并作为 PNG 图片返回。mode=game（默认）为纯净画布（隐藏选区/标签/参考线/网格，接近游戏内观感）；mode=editor 保留编辑辅助层。area=canvas（默认）只抓画布，area=window 抓整个编辑器窗口。可传 scale（0.5～4）、highlight_ids（高亮组件 id 或名称）、annotate=true（标注全部组件框）、preview_time_ms（动画中间帧时间）、include_boxes=true（附带几何/越界/重叠/缺失素材）、quality（small/standard/high）。',
      inputSchema: {
        type: 'object',
        properties: {
          doc_id: { type: 'string', description: '目标界面 id 或名称（不填为当前活动界面）' },
          mode: { type: 'string', enum: ['game', 'editor'], description: '默认 game' },
          area: { type: 'string', enum: ['canvas', 'window'], description: '默认 canvas' },
          scale: { type: 'number', description: '输出倍率（相对画布逻辑尺寸，0.5～4）' },
          quality: { type: 'string', enum: ['small', 'standard', 'high'], description: '未传 scale 时的画质档' },
          highlight_ids: { type: 'array', items: { type: 'string' }, description: '在这些组件外画高亮框和名称角标（仅 canvas 区域）' },
          annotate: { type: 'boolean', description: '给全部可见组件画框并标名称（仅 canvas 区域）' },
          preview_time_ms: { type: 'number', description: '按该毫秒数采样动画中间帧' },
          region: {
            type: 'object',
            description: '只截画布的某一区域（画布逻辑坐标，如 {x:20,y:40,width:120,height:60}）；在已缩放画面上裁切，适合放大看小字/细节（仅 area=canvas）',
            properties: { x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' } },
            required: ['x', 'y', 'width', 'height']
          },
          include_boxes: { type: 'boolean', description: '返回组件几何、越界、重叠与缺失素材信息' },
          include_editor_state: { type: 'boolean', description: '返回当前编辑器状态（视图、选区数、缩放）' }
        },
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        let scale;
        if (args.scale !== undefined) {
          scale = Number(args.scale);
          if (!isFinite(scale) || scale < 0.5 || scale > 4) throw new Error('scale 必须在 0.5～4 之间');
        }
        const cfg = core.getConfig();
        const cap = await DC.mcpVisual.capture({
          doc_id: args.doc_id,
          mode: args.mode === 'editor' ? 'editor' : 'game',
          area: args.area === 'window' ? 'window' : 'canvas',
          scale: scale,
          quality: ['small', 'standard', 'high'].indexOf(args.quality) >= 0 ? args.quality : undefined,
          highlight_ids: Array.isArray(args.highlight_ids) ? args.highlight_ids.map((x) => String(x)) : undefined,
          annotate: args.annotate === true,
          preview_time_ms: typeof args.preview_time_ms === 'number' ? args.preview_time_ms : undefined,
          region: args.region && typeof args.region === 'object' ? args.region : undefined,
          include_boxes: args.include_boxes === true,
          include_editor_state: args.include_editor_state === true,
          restoreState: !cfg.followAI,
          signal: ctx && ctx.signal,
          onProgress: ctx && typeof ctx.report === 'function'
            ? (p, msg) => { try { ctx.report(0.1 + 0.8 * Number(p || 0), 1, msg || '抓取画面'); } catch (e) { /* ignore */ } }
            : undefined
        });
        const modeLabel = cap.mode === 'editor' ? '编辑器视图' : '纯净画布';
        const areaLabel = cap.area === 'window' ? '整窗' : '画布';
        const structured = {
          doc_id: cap.docId, doc_name: cap.docName, mode: cap.mode, area: cap.area,
          canvas: cap.canvas,
          image: { width: cap.width, height: cap.height, mimeType: 'image/png', bytes: cap.bytes },
          captured_at: cap.at,
          recovered_window: !!cap.recoveredWindow
        };
        if (cap.region) structured.region = cap.region;
        if (cap.layout) structured.layout = cap.layout;
        if (cap.editorState) structured.editor_state = cap.editorState;
        if (cap.warnings) structured.warnings = cap.warnings;
        const text = '已截取画面：' + cap.docName + '（' + modeLabel + ' · ' + areaLabel + '，'
          + cap.width + '×' + cap.height + '，' + Math.max(1, Math.round(cap.bytes / 1024)) + ' KB）'
          + (cap.recoveredWindow ? '；窗口此前最小化/隐藏，已自动恢复画面抓取并还原' : '');
        return {
          __mcpResult: true,
          __skipAutoShot: true,
          result: {
            content: [{ type: 'text', text: text }, { type: 'image', data: cap.base64, mimeType: 'image/png' }],
            structuredContent: structured
          }
        };
      }
    }
  ]);
})();
