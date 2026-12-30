/* ===========================================================
   audit.js — N2 界面跳转关系图 / N4 发布向导
   纯分析模块：不改工程数据，只扫描 + 展示
   =========================================================== */
(function () {
  const DC = window.DC;
  const store = DC.store;
  const escHtml = (s) => String(s === undefined || s === null ? '' : s)
    .replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  /* ---------------- N2 跳转关系图 ---------------- */
  /* 扫描全部界面里的 方法.打开GUI / 方法.打开HUD 引用，画出从哪到哪，
     并标出死链（目标界面不存在）和孤儿界面（没有任何入口能打开到它） */
  function scanJumpGraph() {
    const docs = store.docList();
    const edges = [];
    const OPEN_RE = /方法\s*\.\s*打开(GUI|HUD)\s*\(\s*['"]([^'"]+)['"]/g;
    const scan = (d, text, where) => {
      let m;
      OPEN_RE.lastIndex = 0;
      while ((m = OPEN_RE.exec(String(text)))) {
        edges.push({ fromDoc: d, from: d.name, to: m[2], hud: m[1] === 'HUD', where });
      }
    };
    docs.forEach((d) => {
      (d.comps || []).forEach((c) => {
        Object.keys(c.actions || {}).forEach((k) => {
          const v = String(c.actions[k] || '');
          if (v) scan(d, v, c.name + ' · ' + k);
        });
        ['texts', 'text', 'tip'].forEach((k) => {
          const v = c.p[k];
          if (Array.isArray(v)) v.forEach((line, i) => scan(d, line, c.name + ' · ' + k + '[' + i + ']'));
          else if (typeof v === 'string' && v) scan(d, v, c.name + ' · ' + k);
        });
        Object.keys(c.p).forEach((k) => {
          if (k === 'texts' || k === 'text' || k === 'tip') return;
          const v = c.p[k];
          if (typeof v === 'string' && v.indexOf('打开') >= 0) scan(d, v, c.name + ' · ' + k);
        });
      });
      Object.keys(d.funcs || {}).forEach((k) => scan(d, String(d.funcs[k] || ''), 'Functions.' + k));
    });

    const AUTO = ['hud', 'GuiInventory', 'GuiIngameMenu'];
    const byTo = {};
    edges.forEach((e) => { (byTo[e.to] = byTo[e.to] || []).push(e); });
    const dead = edges.filter((e) => !docs.some((d) => d.name === e.to));

    /* 可达性：从自动打开的界面出发沿跳转边扩散 */
    const reachable = {};
    const queue = docs.filter((d) => AUTO.indexOf(d.match) >= 0).map((d) => d.name);
    queue.forEach((n) => { reachable[n] = true; });
    while (queue.length) {
      const cur = queue.shift();
      edges.filter((e) => e.from === cur).forEach((e) => {
        if (!reachable[e.to]) { reachable[e.to] = true; queue.push(e.to); }
      });
    }
    const orphan = docs
      .filter((d) => AUTO.indexOf(d.match) < 0 && !reachable[d.name])
      .map((d) => ({
        doc: d,
        hint: '没有任何界面能打开它。若靠服务端指令 /core opengui 打开则属正常；若漏了入口按钮，补一条 方法.打开GUI(\'' + d.name + '\')'
      }));
    return { edges, dead, orphan, docs };
  }

  function jumpGraphDialog() {
    const g = scanJumpGraph();
    DC.modal.open({
      title: '界面跳转关系图 · ' + g.docs.length + ' 个界面 / ' + g.edges.length + ' 条跳转',
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('扫描所有 动作 / 文本 / 表达式 里的 方法.打开GUI / 打开HUD。点击来源可跳到对应组件。'));

        if (!g.edges.length) {
          body.appendChild(DC.modal.hint('没有扫到任何跳转。按钮想打开别的界面时写 方法.打开GUI(\'界面名\')。'));
        }

        /* 按来源界面分组列出 */
        const byFrom = {};
        g.edges.forEach((e) => { (byFrom[e.from] = byFrom[e.from] || []).push(e); });
        const deadSet = {};
        g.dead.forEach((e) => { deadSet[e.from + '|' + e.to] = 1; });
        Object.keys(byFrom).sort().forEach((fromName) => {
          const sec = document.createElement('div');
          sec.className = 'jg-from';
          sec.appendChild(Object.assign(document.createElement('b'), { textContent: '▣ ' + fromName }));
          byFrom[fromName].forEach((e) => {
            const isDead = !!deadSet[e.from + '|' + e.to];
            const row = document.createElement('div');
            row.className = 'jg-edge' + (isDead ? ' dead' : '');
            row.innerHTML = '<span class="jg-arrow">→</span> <b>' + escHtml(e.to) + '</b>'
              + (e.hud ? ' <span class="jg-tag">HUD</span>' : '')
              + ' <span class="jg-where">' + escHtml(e.where) + '</span>'
              + (isDead ? ' <span class="jg-dead-tag">目标界面不存在</span>' : '');
            row.dataset.tip = '<b>' + escHtml(e.from) + '</b> → ' + escHtml(e.to) + '<br>' + escHtml(e.where)
              + (isDead ? '<br><em>检查界面名拼写，或先创建这个界面</em>' : '');
            const toDoc = g.docs.find((d) => d.name === e.to);
            row.onclick = () => {
              const hit = g.docs.find((d) => d.name === e.from);
              if (hit) DC.findReplace.jumpTo({ doc: hit, comp: null });
            };
            if (toDoc) {
              const go = document.createElement('button');
              go.className = 'btn xs ghost';
              go.textContent = '打开目标';
              go.onclick = (ev) => {
                ev.stopPropagation();
                DC.findReplace.jumpTo({ doc: toDoc, comp: null });
              };
              row.appendChild(go);
            }
            sec.appendChild(row);
          });
          body.appendChild(sec);
        });

        if (g.dead.length) {
          const w = document.createElement('div');
          w.className = 'code-note';
          w.style.marginTop = '8px';
          w.textContent = '有 ' + g.dead.length + ' 条死链：点「打开目标」的界面不存在，游戏里点了没反应。';
          body.appendChild(w);
        }

        if (g.orphan.length) {
          const sec = document.createElement('div');
          sec.className = 'jg-from';
          sec.style.marginTop = '8px';
          sec.appendChild(Object.assign(document.createElement('b'), { textContent: '⚠ 以下界面没有入口（' + g.orphan.length + '）' }));
          g.orphan.forEach((o) => {
            const row = document.createElement('div');
            row.className = 'jg-edge orphan';
            row.innerHTML = '<b>' + escHtml(o.doc.name) + '</b> <span class="jg-where">' + escHtml(o.hint) + '</span>';
            sec.appendChild(row);
          });
          body.appendChild(sec);
        }
      }
    });
  }

  /* ---------------- N4 发布向导 ---------------- */
  /* 一键体检全部界面 + 汇总 PAPI 变量依赖 + 生成部署说明 */
  const PAPI_HINTS = [
    [/^vault_eco/, 'Vault 经济（需要 Vault 插件 + 经济插件如 EssX/CMI）', 'vault'],
    [/^playerpoints/, 'PlayerPoints 点卷', 'playerpoints'],
    [/^player_(name|health|max_health|food_level|level|xp)/, 'Player 扩展（玩家名 / 血量 / 等级等）', 'player'],
    [/^assert_,?/, 'PlaceholderAPI 扩展', '']
  ];

  function scanPapi() {
    const found = new Set();
    const docs = store.docList();
    const re = /%([a-zA-Z0-9_]+)%/g;
    const scan = (v) => {
      if (typeof v !== 'string' || !v) return;
      let m;
      while ((m = re.exec(v))) found.add(m[1]);
    };
    docs.forEach((d) => {
      (d.comps || []).forEach((c) => {
        ['text', 'texts', 'tip'].forEach((k) => {
          const v = c.p[k];
          if (Array.isArray(v)) v.forEach(scan);
          else scan(v);
        });
        Object.keys(c.actions || {}).forEach((k) => scan(c.actions[k]));
      });
      Object.keys(d.funcs || {}).forEach((k) => scan(d.funcs[k]));
    });
    const items = Array.from(found).map((name) => {
      const hit = PAPI_HINTS.find((h) => h[0].test(name));
      return { name, desc: hit ? hit[1] : 'PlaceholderAPI 扩展变量', ecloud: hit ? hit[2] : '' };
    });
    return items;
  }

  function releaseWizard() {
    const docs = store.docList();
    const issues = [];
    let errN = 0;
    let warnN = 0;
    docs.forEach((d) => {
      const r = DC.io.lint(d) || { errors: [], warns: [] };
      const errs = r.errors || [];
      const warns = r.warns || [];
      errs.forEach((msg) => { errN++; issues.push({ doc: d.name, level: 'err', msg }); });
      warns.forEach((msg) => { warnN++; issues.push({ doc: d.name, level: 'warn', msg }); });
    });
    const papi = scanPapi();
    const jg = scanJumpGraph();
    const vstats = (DC.vars && DC.vars.stats) ? DC.vars.stats() : null;
    const p = DC.projects.active();
    const slots = (p && p.slotRegistry) ? p.slotRegistry : [];

    /* 部署说明文本 */
    const L = [];
    L.push('DragonCore UI Studio 部署说明（自动生成 ' + new Date().toLocaleString() + '）');
    L.push('项目：' + ((p && p.name) || '—') + '　界面数：' + docs.length);
    L.push('');
    L.push('== 一、文件部署 ==');
    docs.forEach((d) => {
      L.push('· ' + d.name + '.yml  →  服务端 plugins/DragonCore/Gui/' + d.name + '.yml');
    });
    L.push('');
    L.push('== 二、打开方式 ==');
    docs.forEach((d) => {
      const m = d.match === 'custom' ? (d.matchCustom || d.name)
        : d.match === 'hud' ? 'hud（自动常驻，无需指令）'
          : d.match === 'GuiInventory' ? 'GuiInventory（自动替换背包，按 E 生效）'
            : d.match === 'GuiIngameMenu' ? 'GuiIngameMenu（自动替换 ESC 菜单）'
              : (d.match || '（未设置 match！）');
      if (d.match === 'custom') L.push('· ' + d.name + '：指令 /core opengui <玩家> ' + m + '　或动作里 方法.打开GUI(\'' + m + '\')');
      else L.push('· ' + d.name + '：' + m);
    });
    L.push('');
    if (slots.length) {
      L.push('== 三、SlotConfig.yml ==');
      L.push('本项目登记了 ' + slots.length + ' 条额外槽位规则（identifier：'
        + slots.map((s) => s.id || s.identifier || '?').slice(0, 8).join('、')
        + (slots.length > 8 ? ' 等' : '') + '）。');
      L.push('注意：SlotConfig.yml 是全局文件，若服务器已有其它项目的规则，请合并而不是覆盖！');
      L.push('');
    }
    if (papi.length) {
      L.push('== 四、PlaceholderAPI 变量依赖 ==');
      papi.forEach((v) => L.push('· %' + v.name + '%　' + v.desc + (v.ecloud ? ('　安装：/papi ecloud download ' + v.ecloud) : '')));
      L.push('装完扩展后执行 /papi reload。未装对应扩展时变量会原样显示 %xxx%。');
      L.push('');
    }
    L.push('== 五、体检结果 ==');
    L.push('错误 ' + errN + ' 项 / 提醒 ' + warnN + ' 项。' + (errN + warnN ? '详见发布检查面板。' : '全部通过。'));
    const deployText = L.join('\n');

    DC.modal.open({
      title: '发布检查 · ' + docs.length + ' 个界面',
      wide: true,
      body: (body) => {
        const head = document.createElement('div');
        head.className = 'rel-head';
        head.innerHTML = '<span class="' + (errN ? 'rel-err' : 'rel-ok') + '">错误 ' + errN + '</span>'
          + '<span class="rel-warn">提醒 ' + warnN + '</span>'
          + '<span>跳转死链 ' + jg.dead.length + '</span>'
          + '<span>无入口界面 ' + jg.orphan.length + '</span>'
          + '<span>PAPI 变量 ' + papi.length + '</span>'
          + (vstats ? '<span>项目变量 ' + vstats.total + (vstats.readNoSource ? '（' + vstats.readNoSource + ' 个只读没来源）' : '') + '</span>' : '');
        body.appendChild(head);

        if (!issues.length) {
          body.appendChild(DC.modal.hint('体检全部通过。'));
        } else {
          const box = document.createElement('div');
          box.className = 'rel-issues';
          issues.slice(0, 60).forEach((it) => {
            const row = document.createElement('div');
            row.className = 'jg-edge ' + (it.level === 'err' ? 'dead' : 'orphan');
            row.innerHTML = '<b>' + escHtml(it.doc) + '</b> <span class="jg-where">' + escHtml(it.msg) + '</span>';
            if (it.level === 'err') row.dataset.level = 'err';
            row.onclick = () => {
              const hit = docs.find((d) => d.name === it.doc);
              if (!hit) return;
              /* v1.0.0：从问题文案里的「组件名 / 槽位名」定位到具体组件，找不到再退回界面 */
              let target = null;
              String(it.msg || '').replace(/「([^」]+)」/g, (m, n) => {
                if (target) return m;
                const c = (hit.comps || []).find((x) => x && (x.name === n || (x.p && x.p.identifier === n)));
                if (c) target = c;
                return m;
              });
              if (!target) { DC.findReplace.jumpTo({ doc: hit, comp: null }); return; }
              if (DC.modal && DC.modal.close) DC.modal.close();
              if (DC.workspaces) DC.workspaces.show('design', false);
              DC.S.sel = [target.id];
              DC.render.draw();
              DC.layers.render();
              DC.inspector.render();
              if (DC.app && DC.app.updateStatus) DC.app.updateStatus();
              const rowEl = document.querySelector('#layer-list .layer[data-id="' + target.id + '"]');
              if (rowEl && rowEl.scrollIntoView) rowEl.scrollIntoView({ block: 'center' });
              setTimeout(() => {
                const node = document.querySelector('.comp[data-id="' + target.id + '"]');
                if (node) { node.classList.add('flash-hit'); setTimeout(() => { try { node.classList.remove('flash-hit'); } catch (e) { /* ignore */ } }, 1000); }
              }, 120);
              DC.toast('已定位到「' + target.name + '」', 'ok');
            };
            box.appendChild(row);
          });
          if (issues.length > 60) {
            const more = document.createElement('div');
            more.className = 'ph-empty';
            more.textContent = '还有 ' + (issues.length - 60) + ' 条未列出';
            box.appendChild(more);
          }
          body.appendChild(box);
        }

        const pre = document.createElement('pre');
        pre.className = 'rel-deploy';
        pre.textContent = deployText;
        body.appendChild(pre);
      },
      footer: (foot) => {
        foot.appendChild(btn2('复制部署说明', async () => {
          try {
            await navigator.clipboard.writeText(deployText);
            DC.toast('部署说明已复制到剪贴板', 'ok');
          } catch (e) {
            DC.toast('复制失败：' + e.message, 'err');
          }
        }));
        foot.appendChild(btn2('保存为 txt…', async () => {
          const api = window.electronAPI;
          if (!api || !api.saveFile) { DC.toast('桌面版才有保存对话框', 'err'); return; }
          const r = await api.saveFile({
            title: '保存部署说明',
            defaultPath: '部署说明.txt',
            filters: [{ name: '文本文件', extensions: ['txt'] }]
          });
          if (r && r.ok) DC.toast('已保存：' + r.path, 'ok');
        }));
        foot.appendChild(btn2('自动修复可确定项', async () => {
          const r = autoFixAll();
          if (!r.count) { DC.toast('没有可自动修复的问题', 'ok'); return; }
          DC.modal.close();
          DC.toast('已自动修复 ' + r.count + ' 项（Ctrl+Z 可整体撤销）', 'ok');
          setTimeout(() => { try { releaseWizard(); } catch (e) { /* ignore */ } }, 80);
        }));
        foot.appendChild(btn2('跳转关系图…', () => jumpGraphDialog()));
        foot.appendChild(btn2('关闭', 'ghost', () => DC.modal.close()));
      }
    });
  }

  function btn2(txt, onClick) {
    const b = document.createElement('button');
    b.className = 'btn sm' + (txt.indexOf('复制') === 0 || txt.indexOf('保存') === 0 ? ' primary' : '');
    b.textContent = txt;
    b.onclick = onClick;
    return b;
  }

  /* v1.0.0 F-02 自动修复可确定的静态问题：数值夹取、去扩展名、非法颜色码清理；一次事务、可撤销 */
  function autoFixAll() {
    const docs = store.docList();
    const fixes = [];
    if (!docs.length) return { count: 0, fixes };
    const stripExt = (v) => String(v).trim().replace(/\.ya?ml$/i, '');
    const cleanCodes = (v) => String(v)
      .replace(/§#(?![0-9a-fA-F]{6})[0-9a-fA-F]*/g, '')
      .replace(/[§&][^0-9a-fk-orA-F#§]/gi, '');
    const hasBadCode = (v) => !!(DC.colorCodes && DC.colorCodes.invalidCodes && DC.colorCodes.invalidCodes(v).length);
    /* {变量} 只是编辑器预览写法，龙核客户端只认 方法.取变量('x') / 方法.合并文本(...)：自动转成表达式 */
    const varExpr = (s) => {
      const str = String(s);
      const re = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
      if (!re.test(str)) return null;
      re.lastIndex = 0;
      const parts = [];
      let last = 0, m;
      while ((m = re.exec(str))) {
        if (m.index > last) parts.push({ lit: str.slice(last, m.index) });
        parts.push({ key: m[1] });
        last = re.lastIndex;
      }
      if (last < str.length) parts.push({ lit: str.slice(last) });
      if (parts.length === 1 && parts[0].key) return "方法.取变量('" + parts[0].key + "')";
      return '方法.合并文本(' + parts.map((p) => p.key ? "方法.取变量('" + p.key + "')" : "'" + p.lit.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'").join(',') + ')';
    };
    store.transaction(() => {
      docs.forEach((d) => {
        if (!d) return;
        const props = d.props || (d.props = {});
        const pv = parseFloat(props.priority);
        if (props.priority !== undefined && props.priority !== '' && Number.isFinite(pv) && (!Number.isInteger(pv) || pv < 1 || pv > 5)) {
          const nv = Math.max(1, Math.min(5, Math.round(pv)));
          fixes.push(d.name + '：priority ' + props.priority + ' → ' + nv);
          props.priority = nv;
        }
        const sz = parseFloat(props.currentItemSize);
        if (Number.isFinite(sz) && sz > 50) {
          fixes.push(d.name + '：currentItemSize ' + sz + ' → 50');
          props.currentItemSize = 50;
        }
        if (Array.isArray(d.imports)) {
          d.imports = d.imports.map((v) => {
            if (/\.ya?ml$/i.test(String(v || '').trim())) { fixes.push(d.name + '：import「' + v + '」去掉扩展名'); return stripExt(v); }
            return v;
          });
        }
        if (Array.isArray(d.hideHud)) {
          d.hideHud = d.hideHud.map((v) => {
            if (/\.ya?ml$/i.test(String(v || '').trim())) { fixes.push(d.name + '：hideHud「' + v + '」去掉扩展名'); return stripExt(v); }
            return v;
          });
        }
        (d.comps || []).forEach((c) => {
          if (!c || !c.p) return;
          if ((c.type === 'import' || c.type === 'embed') && /\.ya?ml$/i.test(String(c.p.src || '').trim())) {
            fixes.push(d.name + '「' + c.name + '」：src 去掉扩展名');
            c.p.src = stripExt(c.p.src);
          }
          ['X', 'Y'].forEach((axis) => {
            const mk = 'minDistance' + axis, xk = 'maxDistance' + axis, ck = 'distance' + axis;
            const min = parseFloat(c.p[mk]), cur = parseFloat(c.p[ck]);
            let max = parseFloat(c.p[xk]);
            if (Number.isFinite(min) && Number.isFinite(max) && min > max) {
              c.p[xk] = Math.round(min);
              fixes.push(d.name + '「' + c.name + '」：' + xk + ' ' + max + ' → ' + Math.round(min));
              max = min;
            }
            if (!Number.isFinite(cur)) return;
            let nv = cur;
            if (Number.isFinite(min) && nv < min) nv = min;
            if (Number.isFinite(max) && nv > max) nv = max;
            if (nv !== cur) {
              const val = Math.round(nv);
              fixes.push(d.name + '「' + c.name + '」：' + ck + ' ' + cur + ' → ' + val);
              c.p[ck] = val;
            }
          });
          if (Array.isArray(c.p.texts)) {
            c.p.texts = c.p.texts.map((t) => {
              if (typeof t === 'string' && hasBadCode(t)) {
                const nt = cleanCodes(t);
                if (nt !== t) fixes.push(d.name + '「' + c.name + '」：清理非法颜色码');
                return nt;
              }
              return t;
            });
          }
          if (c.type === 'label') {
            ['texts', 'text'].forEach((k) => {
              if (Array.isArray(c.p[k])) {
                c.p[k] = c.p[k].map((t) => {
                  const nx = typeof t === 'string' ? varExpr(t) : null;
                  if (nx) fixes.push(d.name + '「' + c.name + '」：{变量} → ' + nx);
                  return nx || t;
                });
              } else if (typeof c.p[k] === 'string') {
                const nx = varExpr(c.p[k]);
                if (nx) { fixes.push(d.name + '「' + c.name + '」：{变量} → ' + nx); c.p[k] = nx; }
              }
            });
          }
          if (typeof c.p.text === 'string' && hasBadCode(c.p.text)) {
            const nt = cleanCodes(c.p.text);
            if (nt !== c.p.text) { fixes.push(d.name + '「' + c.name + '」：清理非法颜色码'); c.p.text = nt; }
          }
          if (c.p.tip && typeof c.p.tip === 'object' && typeof c.p.tip.text === 'string' && hasBadCode(c.p.tip.text)) {
            const nt = cleanCodes(c.p.tip.text);
            if (nt !== c.p.tip.text) { fixes.push(d.name + '「' + c.name + '」：清理 tip 非法颜色码'); c.p.tip.text = nt; }
          }
        });
      });
    }, fixes.length ? ('自动修复 ' + fixes.length + ' 项') : '自动修复检查');
    if (fixes.length) {
      try { DC.store.invalidateDocPool(); } catch (e) { /* ignore */ }
      if (DC.app && DC.app.refreshAll) DC.app.refreshAll();
      if (DC.autosave) DC.autosave();
    }
    return { count: fixes.length, fixes };
  }

  DC.audit = { scanJumpGraph, jumpGraphDialog, scanPapi, releaseWizard, autoFixAll };
})();
