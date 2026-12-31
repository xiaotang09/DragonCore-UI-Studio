/* ===========================================================
   mcp-panel.js — 设置 → AI 连接 (MCP) 面板
   连接开关 / 令牌 / 三种传输配置复制 / 权限与安全 / 视觉 /
   活动记录与审计 / 使用指南
   =========================================================== */
(function () {
  const DC = window.DC;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  };
  const btn = (txt, cls, onClick) => {
    const b = el('button', 'btn ' + (cls || 'xs'), txt);
    b.type = 'button';
    if (onClick) b.onclick = onClick;
    return b;
  };

  /* 按钮短暂显示“已复制 ✓”，随后恢复原标题 */
  function flashLabel(b, text, ms) {
    const old = b.dataset.oldLabel || b.textContent;
    b.dataset.oldLabel = old;
    b.textContent = text;
    b.classList.add('copied');
    if (b._flashTimer) clearTimeout(b._flashTimer);
    b._flashTimer = setTimeout(() => {
      if (b.isConnected) { b.textContent = old; b.classList.remove('copied'); }
    }, ms || 1500);
  }

  /* 复制按钮：点击复制 getText() 的返回值，带“已复制 ✓”反馈 */
  function copyBtn(label, getText, cls) {
    const b = btn(label, cls || 'xs ghost', async () => {
      const text = typeof getText === 'function' ? getText() : getText;
      if (text === null || text === undefined || text === '') { DC.toast('暂无可复制内容', 'warn'); return; }
      const ok = await copyText(String(text));
      if (!ok) { DC.toast('复制失败，请手动复制', 'err'); return; }
      flashLabel(b, '已复制 ✓');
    });
    b.classList.add('mcp-copy-btn');
    b.setAttribute('aria-label', label);
    return b;
  }

  let rootEl = null;
  let st = null;
  let syncers = [];
  let transport = 'http';
  let preset = 'generic';
  let configPre = null;
  let activityBox = null;
  let previewImg = null;
  let previewMeta = null;
  let toggleRow = null;
  let testOut = null;
  let guideOpen = false;

  function host() {
    return (window.electronAPI && window.electronAPI.mcp) || null;
  }

  function copyText(text) {
    return (async () => {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (e) { /* 尝试备用方式 */ }
      try {
        const rt = window.electronAPI && window.electronAPI.runtime;
        if (rt && rt.copyText) { await rt.copyText(text); return true; }
      } catch (e) { /* ignore */ }
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return !!ok;
      } catch (e) { return false; }
    })();
  }

  function row(parent, label, desc, ctl, keywords) {
    const r = el('div', 'set-row mcp-row');
    r.dataset.q = (label + ' ' + (desc || '') + ' ' + (keywords || '')).toLowerCase();
    const info = el('div', 'set-row-info');
    info.appendChild(el('b', null, label));
    if (desc) info.appendChild(el('span', null, desc));
    r.appendChild(info);
    const c = el('div', 'set-row-ctl');
    if (ctl) c.appendChild(ctl);
    r.appendChild(c);
    parent.appendChild(r);
    return r;
  }

  function toggleControl(get, set, onText, offText) {
    const b = el('button', 'btn xs');
    const sync = () => {
      const on = !!get();
      b.textContent = on ? (onText || '已开启') : (offText || '已关闭');
      b.className = 'btn xs ' + (on ? 'primary on' : 'ghost');
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    };
    b.onclick = async () => {
      if (b.disabled) return;
      b.disabled = true;
      try {
        await set(!get());
      } catch (e) {
        DC.toast('设置失败：' + ((e && e.message) || e), 'err');
      }
      b.disabled = false;
      sync();
    };
    sync();
    syncers.push(sync);
    return b;
  }

  function statusText() {
    if (!st) return '正在读取…';
    if (!st.enabled) return '未启用（打开开关后本机服务启动，AI 客户端才能连接）';
    if (!st.running) return '未运行' + (st.lastError ? '：' + st.lastError : '');
    const n = (st.clients || []).length;
    return '运行中 · ' + st.url + ' · ' + (n ? ('已连接客户端：' + st.clients.map((c) => c.name + (c.version ? ' ' + c.version : '')).join('、')) : '等待 AI 客户端连接');
  }

  function currentConfigText() {
    if (!st || !st.configs) return '（暂无配置，请先打开开关）';
    const c = st.configs;
    let obj;
    if (transport === 'stdio') {
      if (preset === 'vscode') {
        const s = c.stdio && c.stdio.mcpServers && c.stdio.mcpServers.dragoncore;
        obj = { servers: { dragoncore: Object.assign({ type: 'stdio' }, s || {}) } };
      } else obj = c.stdio;
    } else if (transport === 'sse') {
      obj = preset === 'vscode' ? c.vscodeSse : c.sse;
    } else {
      obj = preset === 'vscode' ? c.vscodeHttp : c.http;
    }
    try { return JSON.stringify(obj, null, 2); } catch (e) { return ''; }
  }

  function paintConfig() {
    if (!configPre) return;
    if (st && !st.enabled) {
      configPre.textContent = '（请先打开上方开关：启动内置服务并生成访问令牌后，这里会显示可复制的配置）';
      return;
    }
    configPre.textContent = currentConfigText();
  }

  function fmtTime(at) {
    if (!at) return '';
    try {
      const d = new Date(at);
      const p2 = (n) => String(n).padStart(2, '0');
      return p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
    } catch (e) { return ''; }
  }

  function paintActivity() {
    if (!activityBox) return;
    activityBox.innerHTML = '';
    const recent = (st && st.recent) || [];
    if (!recent.length) {
      activityBox.appendChild(el('div', 'mcp-empty', '还没有 AI 调用记录。AI 客户端连接并调用工具后会显示在这里。'));
    } else {
      recent.slice(0, 25).forEach((en) => {
        const row = el('div', 'mcp-act' + (en.ok ? '' : ' err'));
        row.appendChild(el('span', 'mcp-act-time', fmtTime(en.at)));
        row.appendChild(el('code', 'mcp-act-tool', en.tool || ''));
        row.appendChild(el('span', 'mcp-act-state', en.ok ? '成功' : '失败'));
        row.appendChild(el('span', 'mcp-act-dur', (en.durationMs || 0) + 'ms'));
        const argsText = (() => { try { return JSON.stringify(en.args || {}); } catch (e) { return ''; } })();
        const tail = el('span', 'mcp-act-args', (argsText.length > 90 ? argsText.slice(0, 90) + '…' : argsText));
        tail.title = argsText + (en.result && en.result.text ? '\n结果：' + en.result.text : '');
        row.appendChild(tail);
        activityBox.appendChild(row);
      });
    }
    // 最近 AI 修改（可从历史撤销）
    const histBox = activityBox.parentNode ? activityBox.parentNode.querySelector('.mcp-hist') : null;
    if (histBox) {
      histBox.innerHTML = '';
      let list = [];
      try { list = DC.store.historyList(); } catch (e) { list = []; }
      const aiItems = list.filter((h) => /^AI[：:]/.test(h.label || '')).slice(-5).reverse();
      if (!aiItems.length) {
        histBox.appendChild(el('div', 'mcp-empty', '当前会话还没有 AI 修改历史。'));
      } else {
        aiItems.forEach((h) => {
          const r = el('div', 'mcp-act' + (h.current ? ' now' : ''));
          r.appendChild(el('span', 'mcp-act-time', '#' + h.index));
          r.appendChild(el('span', 'mcp-act-tool', h.label || 'AI 修改'));
          if (h.current) r.appendChild(el('span', 'mcp-act-state', '最新'));
          histBox.appendChild(r);
        });
        const top = list.find((x) => x.current) || null;
        const undoBtn = el('button', 'btn xs', '撤销最近一次 AI 修改');
        undoBtn.type = 'button';
        undoBtn.disabled = !(top && /^AI[：:]/.test(top.label || ''));
        undoBtn.onclick = async () => {
          try {
            if (DC.mcpCore && DC.mcpCore.callTool) {
              const res = await DC.mcpCore.callTool('dc_undo', { only_ai: true, screenshot: false }, { skipConfirm: true });
              if (res && res.isError) DC.toast((res.content && res.content[0] && res.content[0].text) || '撤销失败', 'err');
              else DC.toast('已撤销最近一次 AI 修改', 'ok');
            }
          } catch (e) { DC.toast('撤销失败：' + ((e && e.message) || e), 'err'); }
          paintActivity();
        };
        histBox.appendChild(undoBtn);
      }
    }
  }

  function paintPreview() {
    if (!previewImg || !previewMeta) return;
    const last = (DC.mcpVisual && DC.mcpVisual.last) ? DC.mcpVisual.last() : null;
    if (!last || !last.dataUrl) {
      previewImg.removeAttribute('src');
      previewImg.style.display = 'none';
      previewMeta.textContent = '还没有抓帧。AI 修改界面或调用截图工具后，这里会显示最近一次发给 AI 的画面。';
      return;
    }
    previewImg.src = last.dataUrl;
    previewImg.style.display = '';
    previewMeta.textContent = '最近一次发给 AI 的画面：' + (last.docName || last.docId || '') + ' · '
      + last.width + '×' + last.height + ' · ' + (last.mode === 'editor' ? '编辑器视图' : '纯净画布')
      + ' · ' + fmtTime(last.at) + ' · ' + Math.max(1, Math.round((last.bytes || 0) / 1024)) + ' KB';
  }

  function paint() {
    if (!rootEl) return;
    syncers.forEach((fn) => { try { fn(); } catch (e) { /* ignore */ } });
    if (toggleRow) {
      toggleRow.textContent = statusText();
      toggleRow.className = 'mcp-status ' + (!st ? '' : (!st.enabled ? 'off' : (st.running ? 'on' : 'err')));
    }
    paintConfig();
    paintActivity();
    paintPreview();
  }

  async function loadStatus() {
    const api = host();
    if (!api) return;
    try {
      const s = await api.status();
      if (s && s.ok !== false) {
        st = s;
        if (DC.mcpCore && DC.mcpCore.applyStatus) DC.mcpCore.applyStatus(s);
      }
    } catch (e) { /* ignore */ }
    paint();
  }

  async function setCfg(patch) {
    const api = host();
    if (!api) return;
    const s = await api.setConfig(patch);
    if (s && s.ok !== false) { st = s; if (DC.mcpCore && DC.mcpCore.applyStatus) DC.mcpCore.applyStatus(s); }
    paint();
  }

  function build(container) {
    const api = host();
    if (!api) {
      container.appendChild(el('div', 'mcp-empty', 'AI 连接功能仅在桌面程序中可用（浏览器环境没有本机 MCP 服务）。'));
      return;
    }
    const panel = el('div', 'mcp-panel');
    container.appendChild(panel);

    /* 0. 一键接入向导 */
    const quick = el('div', 'mcp-quick');
    const quickInfo = el('div', 'mcp-quick-info');
    const qTitle = el('div', 'mcp-quick-title');
    qTitle.appendChild(el('span', 'mcp-spark', '✦'));
    qTitle.appendChild(el('b', null, '一键把 MCP 添加到 AI 客户端'));
    quickInfo.appendChild(qTitle);
    quickInfo.appendChild(el('div', 'set-sub', '自动开启服务、检测本机 AI 客户端，按所选方式写入配置并立即自检。只更新 dragoncore 条目，写入前自动备份原配置。'));
    const steps = el('div', 'mcp-steps');
    [['1', '自动开启服务'], ['2', '检测 AI 客户端'], ['3', '写入配置并自检']].forEach(([n, t]) => {
      const s = el('span', 'mcp-step');
      s.appendChild(el('i', null, n));
      s.appendChild(document.createTextNode(t));
      steps.appendChild(s);
    });
    quickInfo.appendChild(steps);
    const quickActs = el('div', 'mcp-quick-acts');
    const qField = el('label', 'mcp-field');
    qField.appendChild(el('span', 'mcp-field-label', '传输方式'));
    const qTrans = el('select', 'select sm');
    [['http', '流式 HTTP'], ['sse', '旧版 SSE'], ['stdio', 'stdio（兼容性最好）']].forEach(([v, n]) => { const o = el('option', null, n); o.value = v; qTrans.appendChild(o); });
    qTrans.value = transport;
    qTrans.onchange = () => { transport = qTrans.value; paintConfig(); };
    qField.appendChild(qTrans);
    quickActs.appendChild(qField);
    const oneClick = async () => {
      let cur = null;
      try { cur = await api.status(); if (cur && cur.ok !== false) st = cur; } catch (e) { /* ignore */ }
      if (!st || !st.enabled) {
        try { const s = await api.setEnabled(true); if (s && s.ok !== false) { st = s; if (DC.mcpCore && DC.mcpCore.applyStatus) DC.mcpCore.applyStatus(s); } } catch (e) { /* ignore */ }
      }
      if (!st || !st.enabled) { DC.toast('开启 MCP 服务失败，请检查下方开关', 'err'); paint(); return; }
      let items = [];
      try { const r = await api.clientConfigs(); items = (r && r.ok !== false && Array.isArray(r.items)) ? r.items : []; } catch (e) { items = []; }
      if (!items.length) { DC.toast('没有检测到可自动配置的 AI 客户端；请复制下方「接入配置」手动粘贴', 'warn'); return; }
      const tpName = qTrans.value === 'stdio' ? 'stdio' : qTrans.value === 'sse' ? 'SSE' : '流式 HTTP';
      const ok = await DC.confirm('即将把 MCP 配置（' + tpName + '）写入以下 AI 客户端：\n\n'
        + items.map((it) => '· ' + it.label + (it.exists ? '（已有配置，会先备份）' : '（将新建配置）')).join('\n')
        + '\n\n只覆盖 dragoncore 条目，其余配置不动。是否继续？', { okText: '一键写入' });
      if (!ok) return;
      const results = [];
      for (const it of items) {
        try {
          const r = await api.writeClientConfig({ id: it.id, transport: qTrans.value });
          if (r && r.ok !== false) results.push({ label: it.label, ok: true, backup: !!r.backup });
          else results.push({ label: it.label, ok: false, error: (r && r.error) || '未知错误' });
        } catch (e) { results.push({ label: it.label, ok: false, error: (e && e.message) || String(e) }); }
      }
      let testText = '';
      try { const t = await api.test(); testText = (t && t.ok) ? ('自检通过 · ' + t.tools + ' 个工具可用') : ('自检失败：' + ((t && t.error) || '未知错误')); } catch (e) { testText = '自检失败：' + ((e && e.message) || e); }
      const good = results.filter((x) => x.ok), bad = results.filter((x) => !x.ok);
      if (DC.modal && DC.modal.open) {
        DC.modal.open({
          title: '一键添加 MCP · ' + (bad.length ? '部分完成' : '完成'),
          wide: true,
          body: (body) => {
            body.appendChild(DC.modal.hint('传输方式：' + tpName + '。' + testText + '。若客户端已在运行，请完全退出后重新打开，使其加载新的 MCP 配置。'));
            const list = el('div', 'mcp-oneres');
            results.forEach((x) => {
              const rowEl = el('div', 'mcp-oneres-row ' + (x.ok ? 'ok' : 'bad'));
              rowEl.appendChild(el('b', null, (x.ok ? '✓ ' : '✕ ') + x.label));
              rowEl.appendChild(el('span', null, x.ok ? ('已写入' + (x.backup ? '，原配置已备份' : '，新建配置')) : ('失败：' + x.error)));
              list.appendChild(rowEl);
            });
            body.appendChild(list);
            const tip = el('div', 'set-sub', good.length + ' 个成功' + (bad.length ? '，' + bad.length + ' 个失败' : '') + '。原配置备份可在下方「本机客户端配置助手」中一键还原。');
            body.appendChild(tip);
          }
        });
      }
      DC.toast('MCP 一键接入：' + good.length + ' 个成功' + (bad.length ? '，' + bad.length + ' 个失败' : '') + ' · ' + testText, bad.length ? 'warn' : 'ok');
      loadStatus();
    };
    quickActs.appendChild(btn('一键添加 MCP', 'sm primary mcp-main-btn', oneClick));
    quick.appendChild(quickInfo);
    quick.appendChild(quickActs);
    panel.appendChild(quick);

    /* 1. 连接状态 */
    toggleRow = el('div', 'mcp-status', '正在读取…');
    const toggleHost = el('div', 'mcp-toggle-wrap');
    toggleHost.appendChild(toggleControl(
      () => !!(st && st.enabled),
      async (next) => { const s = await api.setEnabled(next); if (s && s.ok !== false) st = s; if (DC.mcpCore && DC.mcpCore.applyStatus) DC.mcpCore.applyStatus(st); },
      '已开启', '已关闭'
    ));
    const statusCtl = el('div', 'mcp-status-ctl');
    const statusHead = el('div', 'mcp-status-head');
    statusHead.appendChild(toggleRow);
    statusHead.appendChild(toggleHost);
    statusCtl.appendChild(statusHead);
    row(panel, '连接状态', '内置在程序里的 MCP 服务端，仅监听本机 127.0.0.1，需要令牌认证。开启后随程序自动启动；关闭即停止监听。', statusCtl, 'mcp ai 连接 开关 启用 服务 端口 状态');

    /* 2. 地址与令牌 */
    const urlCode = el('code', 'set-path', '—');
    const sseCode = el('code', 'set-path', '—');
    const tokenCode = el('code', 'set-path mcp-code-token', '••••••••');
    let showToken = false;
    const showBtn = btn('显示令牌', 'xs ghost', () => { showToken = !showToken; refreshAddr(); });
    const refreshAddr = () => {
      urlCode.textContent = st ? st.url : '—';
      sseCode.textContent = st ? st.sseUrl : '—';
      const hasTok = !!(st && st.token);
      tokenCode.textContent = hasTok ? (showToken ? st.token : st.token.slice(0, 4) + '••••••••••••••••' + st.token.slice(-4)) : '（开启后自动生成）';
      showBtn.textContent = hasTok ? (showToken ? '隐藏令牌' : '显示令牌') : '显示令牌';
      showBtn.disabled = !hasTok;
    };
    syncers.push(refreshAddr);
    const urlCopy = copyBtn('复制流式 HTTP 地址', () => (st && st.url) || '', 'xs ghost');
    const sseCopy = copyBtn('复制旧版 SSE 地址', () => (st && st.sseUrl) || '', 'xs ghost');
    const tokBtns = el('div', 'mcp-token-acts');
    tokBtns.appendChild(showBtn);
    const copyTokBtn = btn('复制令牌', 'xs', async () => {
      if (!st || !st.token) { DC.toast('还没有令牌，先打开开关', 'err'); return; }
      const ok = await copyText(st.token);
      if (ok) flashLabel(copyTokBtn, '已复制 ✓');
      DC.toast(ok ? '已复制访问令牌' : '复制失败，请手动复制', ok ? 'ok' : 'err');
    });
    tokBtns.appendChild(copyTokBtn);
    tokBtns.appendChild(btn('重新生成', 'xs ghost', async () => {
      if (!st) return;
      const ok = await DC.confirm('重新生成访问令牌？\n\n旧令牌会立即失效，需要把新配置重新粘贴到 AI 客户端。', { danger: true, okText: '重新生成' });
      if (!ok) return;
      const s = await api.regenerateToken();
      if (s && s.ok !== false) { st = s; showToken = false; if (DC.mcpCore && DC.mcpCore.applyStatus) DC.mcpCore.applyStatus(s); }
      paint();
      DC.toast('已生成新令牌', 'ok');
    }));
    const mkKv = (label, codeNode, extra) => {
      const kv = el('div', 'mcp-kv');
      kv.appendChild(el('span', 'mcp-k', label));
      const val = el('div', 'mcp-val');
      val.appendChild(codeNode);
      if (extra) val.appendChild(extra);
      kv.appendChild(val);
      return kv;
    };
    const addrWrap = el('div', 'mcp-addr');
    addrWrap.appendChild(mkKv('流式 HTTP', urlCode, urlCopy));
    addrWrap.appendChild(mkKv('旧版 SSE', sseCode, sseCopy));
    addrWrap.appendChild(mkKv('访问令牌', tokenCode, tokBtns));
    row(panel, '地址与访问令牌', 'AI 客户端通过下面的地址与令牌连接；令牌保存在本机设置文件里，只有本机程序能访问。', addrWrap, '地址 端口 url token 令牌 复制 重置 生成');

    /* 3. 接入配置 */
    const cfgWrap = el('div', 'mcp-config');
    const cfgBar = el('div', 'mcp-cfg-bar');
    const presetField = el('label', 'mcp-field');
    presetField.appendChild(el('span', 'mcp-field-label', '客户端格式'));
    const presetSel = el('select', 'select sm');
    [['generic', '通用 mcpServers（多数客户端）'], ['vscode', 'VS Code / Copilot（servers）']].forEach(([v, n]) => {
      const op = el('option', null, n); op.value = v; presetSel.appendChild(op);
    });
    presetSel.title = '通用格式适用于 Qoder / Cursor / Claude Desktop / Cherry Studio / Cline / Windsurf / Trae';
    presetSel.value = preset;
    presetSel.onchange = () => { preset = presetSel.value; paintConfig(); };
    presetField.appendChild(presetSel);
    cfgBar.appendChild(presetField);
    const transField = el('div', 'mcp-field');
    transField.appendChild(el('span', 'mcp-field-label', '传输方式'));
    const transSeg = el('div', 'seg');
    [['http', '流式 HTTP'], ['sse', '旧版 SSE'], ['stdio', 'stdio 桥接']].forEach(([v, n]) => {
      const b = el('button', null, n);
      b.type = 'button';
      b.dataset.v = v;
      b.classList.toggle('on', v === transport);
      b.onclick = () => {
        transport = v;
        Array.prototype.forEach.call(transSeg.children, (x) => x.classList.toggle('on', x === b));
        paintConfig();
      };
      transSeg.appendChild(b);
    });
    transField.appendChild(transSeg);
    cfgBar.appendChild(transField);
    const cfgCopyBtn = btn('复制配置', 'xs primary', async () => {
      if (!st || !st.enabled) { DC.toast('请先打开上方开关生成访问令牌，再复制配置', 'err'); return; }
      const ok = await copyText(currentConfigText());
      if (ok) flashLabel(cfgCopyBtn, '已复制 ✓');
      DC.toast(ok ? '已复制 ' + (transport === 'stdio' ? 'stdio' : transport === 'sse' ? 'SSE' : '流式 HTTP') + ' 配置，粘贴到 AI 客户端的 MCP 配置即可' : '复制失败，请手动选择文本框复制', ok ? 'ok' : 'err');
    });
    cfgBar.appendChild(cfgCopyBtn);
    cfgWrap.appendChild(cfgBar);
    const cfgCodeWrap = el('div', 'mcp-code-wrap');
    configPre = el('pre', 'mcp-pre');
    cfgCodeWrap.appendChild(configPre);
    cfgWrap.appendChild(cfgCodeWrap);
    const testRow = el('div', 'mcp-test-row');
    testOut = el('span', 'mcp-test-out', '点击「测试连接」让程序自己发一次握手并列出工具。');
    const testBtn = btn('测试连接', 'xs', async () => {
      if (testBtn.disabled) return;
      testBtn.disabled = true;
      testOut.className = 'mcp-test-out';
      testOut.textContent = '正在测试…';
      try {
        const r = await api.test();
        if (r && r.ok) {
          testOut.className = 'mcp-test-out ok';
          testOut.textContent = '连接正常：协议 ' + r.protocolVersion + ' · ' + r.tools + ' 个工具 · ' + r.latencyMs + 'ms';
          DC.toast('MCP 自检通过（' + r.tools + ' 个工具）', 'ok');
        } else {
          testOut.className = 'mcp-test-out err';
          testOut.textContent = '测试失败：' + ((r && r.error) || '未知错误');
          DC.toast('MCP 自检失败：' + ((r && r.error) || '未知错误'), 'err');
        }
      } catch (e) {
        testOut.className = 'mcp-test-out err';
        testOut.textContent = '测试失败：' + ((e && e.message) || e);
      }
      testBtn.disabled = false;
    });
    testRow.appendChild(testBtn);
    testRow.appendChild(testOut);
    cfgWrap.appendChild(testRow);
    row(panel, '接入配置', '选好传输方式后复制整段 JSON，粘贴到 AI 客户端（Qoder / Cursor / Claude Desktop / Cherry Studio / Trae 等）的 MCP 配置里。stdio 配置由程序自身 exe 运行内置桥接脚本，不需要另装 Node/Python。', cfgWrap, '配置 客户端 复制 json http sse stdio cursor qoder claude 接入');

    /* 3.5 本机客户端配置助手 */
    const cliWrap = el('div', 'mcp-clients');
    const cliHead = el('div', 'mcp-clients-head');
    cliHead.appendChild(el('span', 'mcp-k', '检测到的本机 AI 客户端'));
    const reBtn = btn('重新检测', 'xs ghost', () => { detectClients(); });
    cliHead.appendChild(reBtn);
    cliWrap.appendChild(cliHead);
    const cliList = el('div', 'mcp-client-list');
    cliWrap.appendChild(cliList);
    let clientItems = [];
    const clientBackups = {};
    function paintClients() {
      cliList.innerHTML = '';
      if (!clientItems.length) {
        cliList.appendChild(el('div', 'mcp-empty', '没有检测到常见 AI 客户端的配置目录（Cursor / Claude Desktop / VS Code / Windsurf / Trae）。可直接复制上方配置手动粘贴。'));
        return;
      }
      clientItems.forEach((it) => {
        const line = el('div', 'mcp-client-row');
        const info = el('div', 'mcp-client-info');
        const nameRow = el('b', null, it.label);
        nameRow.appendChild(el('em', 'mcp-tag', it.exists ? '已有配置' : '将新建配置'));
        info.appendChild(nameRow);
        info.appendChild(el('code', 'mcp-client-path', it.path));
        line.appendChild(info);
        const acts = el('div', 'mcp-client-acts');
        ['http', 'sse', 'stdio'].forEach((tp) => {
          acts.appendChild(btn('写入 ' + (tp === 'http' ? 'HTTP' : tp === 'sse' ? 'SSE' : 'stdio'), 'xs ghost', async () => {
            try {
              const r = await api.writeClientConfig({ id: it.id, transport: tp });
              if (!r || r.ok === false) { DC.toast('写入失败：' + ((r && r.error) || '未知错误'), 'err'); return; }
              if (r.backup) clientBackups[it.id] = r.backup;
              DC.toast('已写入 ' + it.label + (r.backup ? '（原配置已备份）' : ''), 'ok');
              detectClients();
            } catch (e) { DC.toast('写入失败：' + ((e && e.message) || e), 'err'); }
          }));
        });
        if (clientBackups[it.id]) {
          acts.appendChild(btn('还原上次备份', 'xs', async () => {
            try {
              const r = await api.restoreClientConfig({ id: it.id });
              if (!r || r.ok === false) { DC.toast('还原失败：' + ((r && r.error) || ''), 'err'); return; }
              delete clientBackups[it.id];
              DC.toast('已从备份还原 ' + it.label + ' 配置', 'ok');
              detectClients();
            } catch (e) { DC.toast('还原失败：' + ((e && e.message) || e), 'err'); }
          }));
        }
        line.appendChild(acts);
        cliList.appendChild(line);
      });
    }
    async function detectClients() {
      if (!api || typeof api.clientConfigs !== 'function') { clientItems = []; paintClients(); return; }
      reBtn.disabled = true;
      try {
        const r = await api.clientConfigs();
        clientItems = (r && r.ok !== false && Array.isArray(r.items)) ? r.items : [];
        clientItems.forEach((it) => { if (it && it.lastBackup) clientBackups[it.id] = it.lastBackup; });
      } catch (e) { clientItems = []; }
      reBtn.disabled = false;
      paintClients();
    }
    row(panel, '本机客户端配置助手', '自动检测本机常见 AI 客户端的 MCP 配置文件，一键写入当前连接配置（覆盖 dragoncore 条目；写入前自动备份原件，可一键还原）。未列出的客户端直接复制上方配置粘贴即可。', cliWrap, '客户端 配置助手 写入 一键 检测 备份 还原 cursor claude vscode windsurf trae');
    detectClients();

    /* 4. 权限与安全 */
    const permWrap = el('div', 'mcp-perms');
    const permDefs = [
      ['core', '核心编辑', '项目、界面、组件、布局、搜索替换、变量、表达式、动画'],
      ['data', '共享设置与槽位', '项目共享层、槽位规则与注册表'],
      ['assets', '素材', '素材列表、上传、删除、缺图检查'],
      ['library', '模板与收藏', '内置模板、我的界面模板、组件收藏'],
      ['audit', '检查与审计', 'lint 体检、全项目发布体检'],
      ['snapshots', '快照与恢复', '列出/创建/恢复项目快照', true],
      ['runtime', '运行与部署', '运行状态、日志、部署到测试实例', true],
      ['control', '控制台与启停', '控制台命令、启停服务端/客户端', true]
    ];
    const permBoxes = {};
    permWrap.appendChild(el('div', 'mcp-perm-title', '只读模式'));
    const roLine = el('div', 'mcp-perm-line');
    const roCtl = toggleControl(() => !!(st && st.readOnly), (v) => setCfg({ readOnly: v }), '只读模式：已开启', '只读模式：关闭');
    roLine.appendChild(roCtl);
    roLine.appendChild(el('span', 'set-sub', '开启后只允许读数据与截图，所有写入/删除/部署工具会被拒绝'));
    permWrap.appendChild(roLine);
    permWrap.appendChild(el('div', 'mcp-perm-title', '能力域开关'));
    const grid = el('div', 'mcp-perm-grid');
    permDefs.forEach(([k, n, d, offDefault]) => {
      const line = el('label', 'mcp-perm-item' + (offDefault ? ' danger' : ''));
      const inp = el('input');
      inp.type = 'checkbox';
      inp.checked = !!(st && st.perms && st.perms[k]);
      inp.onchange = async () => {
        try { await setCfg({ perms: Object.assign({}, (st && st.perms) || {}, { [k]: inp.checked }) }); }
        catch (e) { inp.checked = !inp.checked; DC.toast('保存失败：' + ((e && e.message) || e), 'err'); }
      };
      syncers.push(() => { inp.checked = !!(st && st.perms && st.perms[k]); });
      const txt = el('span', 'mcp-perm-txt');
      const nb = el('b', null, n);
      if (offDefault) nb.appendChild(el('em', 'mcp-tag', '默认关'));
      txt.appendChild(nb);
      txt.appendChild(el('small', null, d));
      line.appendChild(inp);
      line.appendChild(txt);
      grid.appendChild(line);
      permBoxes[k] = inp;
    });
    permWrap.appendChild(grid);
    const confirmCtl = toggleControl(() => !(st && st.confirmDangerous === false), (v) => setCfg({ confirmDangerous: v }), '危险操作需编辑器内确认：开', '危险操作需编辑器内确认：关');
    const confirmLine = el('div', 'mcp-perm-warn');
    confirmLine.appendChild(confirmCtl);
    confirmLine.appendChild(el('span', 'set-sub', '删除界面、全项目替换、删除素材、恢复快照、部署、控制台命令、启停前弹出确认卡片（60 秒超时自动拒绝）'));
    permWrap.appendChild(el('div', 'mcp-perm-title', '危险操作确认'));
    permWrap.appendChild(confirmLine);
    row(panel, '权限与安全', '按能力域控制 AI 能做什么；默认关闭运行部署、控制台与启停、快照恢复，减少误操作。', permWrap, '权限 安全 只读 确认 危险 运行 部署 快照');

    /* 5. 视觉 */
    const visWrap = el('div', 'mcp-vis');
    const visOpts = el('div', 'mcp-vis-opts');
    const autoCtl = toggleControl(() => !(st && st.autoScreenshot === false), (v) => setCfg({ autoScreenshot: v }), '写后自动附图：开', '写后自动附图：关');
    visOpts.appendChild(autoCtl);
    const qField2 = el('label', 'mcp-field');
    qField2.appendChild(el('span', 'mcp-field-label', '截图质量'));
    const qSel = el('select', 'select sm');
    [['small', '小图（≤480 宽）'], ['standard', '标准（≤720 宽）'], ['high', '高清（≤1600 宽）']].forEach(([v, n]) => {
      const op = el('option', null, n); op.value = v; qSel.appendChild(op);
    });
    qSel.onchange = () => setCfg({ shotQuality: qSel.value });
    syncers.push(() => { if (st) qSel.value = st.shotQuality || 'standard'; });
    qField2.appendChild(qSel);
    visOpts.appendChild(qField2);
    const followCtl = toggleControl(() => !(st && st.followAI === false), (v) => setCfg({ followAI: v }), '跟随 AI 编辑：开', '跟随 AI 编辑：关');
    visOpts.appendChild(followCtl);
    visWrap.appendChild(visOpts);
    const pvBox = el('div', 'mcp-preview');
    const pvHead = el('div', 'mcp-preview-head');
    pvHead.appendChild(el('b', null, 'AI 视野（最近一次发给 AI 的画面）'));
    const pvActs = el('div', 'mcp-inline');
    pvActs.appendChild(btn('刷新', 'xs ghost', paintPreview));
    pvActs.appendChild(btn('清空', 'xs ghost', () => { if (DC.mcpVisual && DC.mcpVisual.clearLast) DC.mcpVisual.clearLast(); paintPreview(); }));
    pvHead.appendChild(pvActs);
    pvBox.appendChild(pvHead);
    const pvStage = el('div', 'mcp-preview-stage');
    previewImg = el('img', 'mcp-preview-img');
    previewImg.alt = 'AI 最近看到的画面';
    pvStage.appendChild(previewImg);
    pvBox.appendChild(pvStage);
    previewMeta = el('div', 'mcp-preview-meta', '还没有抓帧。');
    pvBox.appendChild(previewMeta);
    visWrap.appendChild(pvBox);
    const subMeta = el('div', 'mcp-preview-meta', '');
    syncers.push(() => {
      const n = (st && Number(st.subscriptions)) || 0;
      if (n > 0) {
        const uris = (st && Array.isArray(st.subscriptionUris)) ? st.subscriptionUris : [];
        subMeta.textContent = '资源订阅：' + n + ' 个生效中'
          + (uris.length ? '（' + uris.slice(0, 3).join('、') + (uris.length > 3 ? ' 等' : '') + '）' : '')
          + (st && st.lastPushAt ? ' · 最近推送 ' + fmtTime(st.lastPushAt) : '');
      } else {
        subMeta.textContent = '资源订阅：暂无（支持 resources/subscribe 的客户端可订阅 dragoncore://visual/canvas）';
      }
    });
    visWrap.appendChild(subMeta);
    row(panel, '视觉（AI 实时看到 UI）', '每次 AI 修改后会附带最新画布截图；AI 也可随时用截图工具抓取纯净/编辑器视图、动画帧与高亮标注。订阅 dragoncore://visual/canvas 的客户端会在画面变化时收到更新通知。', visWrap, '视觉 截图 画面 实时 抓帧 跟随 附图 画质 预览');

    /* 6. 活动与审计 */
    const actWrap = el('div', 'mcp-activity-wrap');
    const actBar = el('div', 'mcp-act-bar');
    actBar.appendChild(el('b', null, 'AI 调用记录'));
    const actActs = el('div', 'mcp-act-actions');
    actActs.appendChild(btn('刷新', 'xs ghost', loadStatus));
    actActs.appendChild(btn('打开审计日志', 'xs ghost', async () => {
      try {
        const r = await api.openAuditLog();
        if (r && r.ok === false) DC.toast('打开失败：' + (r.error || ''), 'err');
      } catch (e) { DC.toast('打开失败：' + ((e && e.message) || e), 'err'); }
    }));
    actBar.appendChild(actActs);
    actWrap.appendChild(actBar);
    const actHead = el('div', 'mcp-act-head');
    ['时间', '工具', '状态', '耗时', '参数'].forEach((t) => actHead.appendChild(el('span', null, t)));
    actWrap.appendChild(actHead);
    activityBox = el('div', 'mcp-activity');
    actWrap.appendChild(activityBox);
    actWrap.appendChild(el('div', 'mcp-perm-title', '最近 AI 修改（可撤销）'));
    const histBox = el('div', 'mcp-hist');
    actWrap.appendChild(histBox);
    row(panel, '活动与审计', '这里实时显示 AI 调用了哪些工具、耗时与成败；审计日志追加写入数据目录的 mcp-audit.log（不含截图内容）。写操作记录在撤销栈里（标签「AI：…」）。', actWrap, '活动 审计 日志 记录 撤销 历史');

    /* 7. 指南 */
    const guide = el('div', 'mcp-guide');
    const foldBtn = btn(guideOpen ? '收起步骤与提示词' : '展开步骤与提示词', 'xs ghost mcp-fold-btn', () => {
      guideOpen = !guideOpen;
      foldBtn.textContent = guideOpen ? '收起步骤与提示词' : '展开步骤与提示词';
      guideBody.hidden = !guideOpen;
    });
    foldBtn.setAttribute('aria-expanded', guideOpen ? 'true' : 'false');
    const guideBody = el('div', 'mcp-guide-body');
    guideBody.hidden = !guideOpen;
    guideBody.innerHTML = '<ol><li>打开上方开关，把「接入配置」复制粘贴到 AI 客户端的 MCP 配置并启用。</li>'
      + '<li>在 AI 对话里直接说需求（例如「帮我做一个商店界面」）；AI 会先读上下文与指南，再动手修改。</li>'
      + '<li>编辑器会实时显示 AI 的修改与它看到的画面（见「AI 视野」），每一步都可以 Ctrl+Z 或在这里撤销。</li>'
      + '<li>编辑器需保持打开；关闭程序后 MCP 服务随之停止。</li></ol>';
    const promptBtn = btn('复制给 AI 的指令建议', 'xs', async () => {
      const text = '请使用龙核UI编辑器内置的 MCP 工具完成任务：先调用 dc_get_context 与 dc_get_guide，读取字段用 dc_get_schema，'
        + '修改界面后查看每次返回的截图（必要时用 dc_capture_screenshot 带 highlight_ids / include_boxes 自查），'
        + '最后用 dc_lint_doc 或 dc_audit_project 体检并汇报结果。我的需求：';
      const ok = await copyText(text);
      DC.toast(ok ? '已复制指令建议，粘贴到 AI 对话框后补充需求即可' : '复制失败', ok ? 'ok' : 'err');
    });
    guideBody.appendChild(promptBtn);
    guide.appendChild(foldBtn);
    guide.appendChild(guideBody);
    row(panel, '使用指南', '三步完成连接。MCP 服务内置在程序中，不需要安装任何额外软件。', guide, '使用 教程 步骤 指南 提示词');
  }

  function render(container) {
    rootEl = container;
    syncers = [];
    st = null;
    container.innerHTML = '';
    build(container);
    loadStatus();
  }

  /* 全局事件：状态变化 / 画面变化时刷新面板 */
  (function hook() {
    const api = host();
    if (api && api.onEvent) {
      try {
        api.onEvent((ev) => {
          if (!rootEl || !rootEl.isConnected) return;
          if (ev && (ev.type === 'status' || ev.type === 'activity')) loadStatus();
        });
      } catch (e) { /* ignore */ }
    }
    if (DC.mcpVisual && DC.mcpVisual.onChange) {
      try { DC.mcpVisual.onChange(() => { if (rootEl && rootEl.isConnected) paintPreview(); }); } catch (e) { /* ignore */ }
    }
  })();

  DC.mcpPanel = { render };
})();
