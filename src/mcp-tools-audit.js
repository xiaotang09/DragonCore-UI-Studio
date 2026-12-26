/* ===========================================================
   mcp-tools-audit.js — MCP 工具：体检审计 / 快照
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S;
  const store = DC.store;
  const core = DC.mcpCore;
  const util = core.util;
  const { clone, requireProject, resolveDoc, afterWrite } = util;

  const S_DOC = { type: 'string', description: '目标界面 id 或名称（不填为当前活动界面）' };
  const S_SCREENSHOT = { type: 'boolean', description: '是否在结果中附带最新画布截图（默认按全局设置自动决定）' };

  core.register([
    {
      name: 'dc_lint_doc', title: '单界面体检', domain: 'audit', perm: 'audit', readOnly: true,
      description: '对一个界面运行官方规则体检（重名、YAML 特殊字符、match、priority、表达式、颜色码、动作/Functions、变量来源等），返回 errors（必须修）与 warns（建议修）。',
      inputSchema: { type: 'object', properties: { doc_id: S_DOC, screenshot: S_SCREENSHOT }, additionalProperties: false },
      handler: async (args) => {
        const d = resolveDoc(args.doc_id);
        const r = DC.io.lint(d) || { errors: [], warns: [] };
        const errors = (r.errors || []).slice();
        const warns = (r.warns || []).slice();
        return { doc_id: d.id, name: d.name, ok: errors.length === 0, errorCount: errors.length, warnCount: warns.length, errors: errors, warns: warns };
      }
    },
    {
      name: 'dc_audit_project', title: '全项目发布体检', domain: 'audit', perm: 'audit', readOnly: true,
      description: '对整个项目做一次完整体检：所有界面 lint 汇总、界面跳转关系（死链/孤儿）、Papi 变量清单、变量读写统计与预警、槽位注册表与未登记槽位、部署摘要。可用 sections 只取需要的部分（lint/jumps/papi/vars/slots）。',
      inputSchema: {
        type: 'object',
        properties: {
          sections: { type: 'array', items: { type: 'string', enum: ['lint', 'jumps', 'papi', 'vars', 'slots'] }, description: '需要包含的分段（默认全部）' },
          screenshot: S_SCREENSHOT
        },
        additionalProperties: false
      },
      handler: async (args) => {
        const p = requireProject();
        const only = Array.isArray(args.sections) && args.sections.length ? args.sections : ['lint', 'jumps', 'papi', 'vars', 'slots'];
        const want = (k) => only.indexOf(k) >= 0;
        const docs = (S.order || []).map((id) => S.docs[id]).filter(Boolean);
        const out = { project: { id: p.id, name: p.name, docs: docs.length } };
        let errN = 0, warnN = 0;
        if (want('lint')) {
          const issues = [];
          docs.forEach((d) => {
            const r = DC.io.lint(d) || { errors: [], warns: [] };
            (r.errors || []).forEach((msg) => { errN++; if (issues.length < 120) issues.push({ docId: d.id, docName: d.name, level: 'error', msg: msg }); });
            (r.warns || []).forEach((msg) => { warnN++; if (issues.length < 120) issues.push({ docId: d.id, docName: d.name, level: 'warn', msg: msg }); });
          });
          out.lint = { errors: errN, warns: warnN, issues: issues, truncated: (errN + warnN) > issues.length };
        }
        if (want('jumps')) {
          let g = { edges: [], dead: [], orphan: [], docs: [] };
          try { g = DC.audit.scanJumpGraph(); } catch (e) { /* ignore */ }
          out.jumps = {
            edges: g.edges.length,
            items: g.edges.slice(0, 80).map((e) => ({ from: e.from, to: e.to, hud: !!e.hud, where: e.where })),
            dead: g.dead.map((e) => ({ from: e.from, to: e.to, where: e.where })),
            orphan: g.orphan.map((o) => ({ doc: o.doc && o.doc.name, hint: o.hint }))
          };
        }
        if (want('papi')) {
          let papi = [];
          try { papi = DC.audit.scanPapi(); } catch (e) { papi = []; }
          out.papi = { items: papi, ecloud: Array.from(new Set(papi.map((x) => x.ecloud).filter(Boolean))) };
        }
        if (want('vars')) {
          let sc = { vars: {} };
          try { sc = DC.vars.scanProject(); } catch (e) { sc = { vars: {} }; }
          let stats = { total: 0, readNoSource: 0, writeOnly: 0 };
          try { stats = DC.vars.stats(); } catch (e) { /* ignore */ }
          const warnings = [];
          Object.keys(sc.vars || {}).forEach((name) => {
            const v = sc.vars[name];
            if (v.readNoSource) warnings.push({ name: name, kind: 'readNoSource', hint: '只读不写也不刷新，游戏里会一直是空值；在 Functions.open 或动作里补 方法.更新变量值(\'' + name + '\') 或 方法.设置变量值' });
            if (v.writeOnly) warnings.push({ name: name, kind: 'writeOnly', hint: '只写入但从未读取/刷新，确认是否多余' });
          });
          out.vars = { stats: stats, warnings: warnings };
        }
        if (want('slots')) {
          let issues = [];
          try { issues = DC.slots.validateRegistry() || []; } catch (e) { issues = []; }
          const registry = Array.isArray(p.slotRegistry) ? p.slotRegistry : [];
          const regIds = new Set(registry.map((s) => String(s.identifier || '').trim()).filter(Boolean));
          const unregistered = [];
          const seen = new Set();
          docs.forEach((d) => {
            (d.comps || []).forEach((c) => {
              if (c.type !== 'slot' || !c.p || !c.p.identifier) return;
              const id = String(c.p.identifier).trim();
              if (!id || /^container_\d+$/i.test(id) || regIds.has(id) || (p.sharedSlots && p.sharedSlots[id]) || seen.has(id)) return;
              seen.add(id);
              unregistered.push({ identifier: id, doc: d.name, comp: c.name });
            });
            Object.keys(d.slotConfig || {}).forEach((id) => {
              if (regIds.has(id) || /^container_\d+$/i.test(id) || seen.has(id)) return;
              seen.add(id);
              unregistered.push({ identifier: id, doc: d.name, comp: '（界面 slotConfig）' });
            });
          });
          out.slots = {
            registryCount: registry.length,
            issues: issues,
            unregistered: unregistered.slice(0, 60),
            note: '自定义槽位标识符需要在槽位注册表登记，或直接写在界面 slotConfig 里'
          };
        }
        out.summary = {
          issues: errN + warnN,
          lintErrors: errN,
          lintWarns: warnN,
          hint: errN > 0 ? '存在必须修复的 lint 错误，修复后再考虑部署' : 'lint 无错误'
        };
        return out;
      }
    },
    {
      name: 'dc_list_snapshots', title: '列出项目快照', domain: 'snapshots', perm: 'snapshots', readOnly: true,
      description: '列出项目的本地快照（含手动快照与自动备份）：id、名称、时间、界面数、大小。',
      inputSchema: {
        type: 'object',
        properties: {
          project_id: { type: 'string', description: '项目 id（默认当前项目）' },
          limit: { type: 'number', description: '最多返回多少条（默认 200，最大 500）' },
          offset: { type: 'number', description: '跳过前多少条（默认 0）' },
          screenshot: S_SCREENSHOT
        },
        additionalProperties: false
      },
      handler: async (args) => {
        const pid = args.project_id || requireProject().id;
        const list = await DC.projects.listSnapshots(pid);
        const page = util.pageSlice((list || []).map((s) => ({
          id: s.id, name: s.name, at: s.at || 0, docCount: s.docCount || 0,
          size: s.size || 0, rawSize: s.rawSize || 0, packed: !!s.packed
        })), args, 200, 500);
        return Object.assign({ project_id: pid }, page);
      }
    },
    {
      name: 'dc_create_snapshot', title: '创建项目快照', domain: 'snapshots', perm: 'snapshots', readOnly: false, write: true,
      description: '为当前项目创建一个本地快照（可稍后用 dc_restore_snapshot 恢复）。',
      inputSchema: {
        type: 'object',
        properties: {
          label: { type: 'string', description: '快照名称（默认「AI 手动快照」）' },
          project_id: { type: 'string', description: '项目 id（默认当前项目）' }
        },
        additionalProperties: false
      },
      handler: async (args) => {
        const pid = args.project_id || requireProject().id;
        const label = String(args.label || 'AI 手动快照').trim() || 'AI 手动快照';
        try { await DC.saveNow(); } catch (e) { /* ignore */ }
        const snap = await DC.projects.createSnapshot(label, pid);
        if (!snap) throw new Error('创建快照失败');
        return { id: snap.id, project_id: pid, name: snap.name, at: snap.at, docCount: snap.docCount, size: snap.size };
      }
    },
    {
      name: 'dc_restore_snapshot', title: '恢复项目快照', domain: 'snapshots', perm: 'snapshots', write: true, destructive: true, visual: true,
      description: '把当前项目恢复到指定快照（需 confirm: true 并在编辑器内确认）。恢复前会自动再建一份「恢复前自动备份」快照；恢复会重置撤销历史。',
      inputSchema: {
        type: 'object',
        properties: {
          snapshot_id: { type: 'string' },
          confirm: { type: 'boolean', description: '必须显式传 true' },
          screenshot: S_SCREENSHOT
        },
        required: ['snapshot_id', 'confirm'],
        additionalProperties: false
      },
      handler: async (args) => {
        if (args.confirm !== true) throw new Error('恢复快照需要传 confirm: true');
        const p = requireProject();
        const list = await DC.projects.listSnapshots(p.id);
        const snap = (list || []).find((s) => s.id === args.snapshot_id);
        if (!snap) throw new Error('找不到属于当前项目的快照：' + args.snapshot_id);
        let backup = null;
        try { backup = await DC.projects.createSnapshot('恢复前自动备份', p.id); } catch (e) { backup = null; }
        const ok = await DC.projects.restoreSnapshot(args.snapshot_id);
        if (!ok) throw new Error('恢复快照失败');
        try { if (DC.launcher && DC.launcher.showEditor) DC.launcher.showEditor(); } catch (e) { /* ignore */ }
        afterWrite();
        return {
          restored: { id: snap.id, name: snap.name, at: snap.at },
          backup_snapshot: backup ? { id: backup.id, name: backup.name } : null,
          docCount: (S.order || []).length
        };
      }
    }
  ]);
})();
