/* ===========================================================
   preview.js — 游戏内效果模拟（F5）
   还原：真实分辨率 / GUI Scale / 原版 HUD / 槽位物品 / tip /
        常用动作交互 / 模拟数据 / 多分辨率对比
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S, store = DC.store, R = DC.render;

  const ITEM_POOL = [
    ['#c0392b', '剑'], ['#2e86c1', '水'], ['#27ae60', '草'],
    ['#f1c40f', '金'], ['#8e44ad', '紫'], ['#d35400', '铜'],
    ['#16a085', '玉'], ['#7f8c8d', '石']
  ];

  const DEFAULT_MOCK = () => ({
    player: {
      '玩家名': 'Steve', '玩家血量': 16, '玩家最大血量': 20, '玩家饱食度': 20,
      '玩家氧气值': 300, '玩家经验': 0.5, '玩家等级': 7, '玩家护甲值': 0
    },
    vars: { vault_eco_balance: '12345', playerpoints_points: '678' }
  });

  const st = {
    active: false,
    scale: 3,
    items: true,
    hud: true,
    hudDetail: false,
    logOn: true,
    screenW: 1920,
    screenH: 1080,
    guiAuto: true,
    guiScale: 3,
    fit: 1,
    prevZoom: 1,
    prevGuiSim: null,
    prevPreviewRes: null,
    itemsEl: null,
    hudEl: null,
    barEl: null,
    tipEl: null,
    logEl: null,
    textboxEl: null,
    hoverId: null,
    held: null,
    heldEl: null,
    scene: false,
    debug: false,
    fps: 0,
    fpsEl: null,
    debugEl: null,
    dmgEl: null,
    pickupEl: null,
    docStack: [],
    enterDoc: null,
    suppressClick: false,
    mock: DEFAULT_MOCK(),
    slotPlan: {},
    logLines: []
  };

  function hash(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
    return Math.abs(h);
  }

  function autoScale(sw, sh) {
    let sc = 1;
    for (let s = 4; s >= 1; s--) {
      if (sw / s >= 320 && sh / s >= 240) { sc = s; break; }
    }
    return sc;
  }

  function logicalSize() {
    const sc = st.guiAuto ? autoScale(st.screenW, st.screenH) : st.guiScale;
    return {
      scale: sc,
      w: Math.max(1, Math.round(st.screenW / sc)),
      h: Math.max(1, Math.round(st.screenH / sc))
    };
  }

  function truthy(v) {
    const s = String(v === undefined || v === null ? '' : v).trim().replace(/^['"]|['"]$/g, '');
    return !(s === '' || s === '0' || s === 'false' || s === 'null');
  }
  /* wiki：enable 是否可交互。false 时模拟里不触发任何动作/槽位/输入 */
  function interactable(c) {
    return !!(c && c.p && c.p.enable !== false && c.p.enable !== 'false');
  }

  function numOf(v, def) {
    const n = parseFloat(String(v === undefined || v === null ? '' : v).replace(/^['"]|['"]$/g, ''));
    return Number.isFinite(n) ? n : def;
  }

  function splitArgs(s) {
    const out = [];
    let buf = '', q = null;
    for (let i = 0; i < String(s || '').length; i++) {
      const ch = s[i];
      if (q) {
        if (ch === q && s[i - 1] !== '\\') q = null;
        else buf += ch;
        continue;
      }
      if (ch === "'" || ch === '"') { q = ch; continue; }
      if (ch === ',') { out.push(buf.trim()); buf = ''; continue; }
      buf += ch;
    }
    if (buf.trim()) out.push(buf.trim());
    return out;
  }

  /* ---------------- 日志 ---------------- */
  function ensureLog() {
    if (st.logEl) return;
    st.logEl = document.createElement('div');
    st.logEl.className = 'sim-log';
    document.body.appendChild(st.logEl);
    paintLog();
  }
  function log(msg, kind) {
    st.logLines.push({ msg: String(msg), kind: kind || '' });
    if (st.logLines.length > 120) st.logLines = st.logLines.slice(-120);
    ensureLog();
    paintLog();
  }
  function paintLog() {
    if (!st.logEl) return;
    st.logEl.style.display = st.logOn ? 'block' : 'none';
    st.logEl.innerHTML = st.logLines.length
      ? st.logLines.map((l) => '<div class="sim-log-line ' + (l.kind || '') + '">' + escapeHtml(l.msg) + '</div>').join('')
      : '<div class="sim-log-empty">点击组件，这里会显示模拟执行的动作</div>';
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  }

  /* ---------------- 物品层 ---------------- */
  function slotPlanOf(c) {
    return st.slotPlan[c.name] !== undefined ? st.slotPlan[c.name] : st.slotPlan[c.p.identifier];
  }

  function buildItems() {
    const d = store.doc();
    if (!d || !st.itemsEl) return;
    st.itemsEl.innerHTML = '';
    if (!st.items) return;
    d.comps.forEach((c) => {
      if (c.type !== 'slot') return;
      if (c.p.visible === false || c.p.visible === 'false') return;
      const plan = slotPlanOf(c);
      if (plan === null) return;                 // 明确设为空
      const h = hash(c.name + (c.p.identifier || ''));
      if (plan === undefined && h % 10 < 5) return;  // 约一半槽位空着
      const b = R.visualBox(c);
      const v = plan && plan.color ? [plan.color, plan.label] : ITEM_POOL[h % ITEM_POOL.length];
      const count = plan && plan.count ? plan.count : [1, 16, 32, 64][h % 4];
      const it = document.createElement('div');
      it.className = 'sim-item';
      it.style.cssText = `left:${b.x + 2}px;top:${b.y + 2}px;width:${Math.max(6, b.w - 4)}px;height:${Math.max(6, b.h - 4)}px`;
      it.innerHTML = `<div class="si-ico" style="--c:${v[0]}"></div>
        <span class="si-cnt">${count}</span>`;
      it.title = v[1] || '';
      st.itemsEl.appendChild(it);
    });
  }

  /* ---------------- 原版 HUD ---------------- */
  function buildHud() {
    const d = store.doc();
    if (!d || !st.hudEl) return;
    st.hudEl.innerHTML = '';
    if (!st.hud) return;
    const hide = new Set(Array.isArray(d.hideHud) ? d.hideHud : []);
    const { w: W, h: H } = logicalSize();
    st.hudEl.style.width = W + 'px';
    st.hudEl.style.height = H + 'px';

    if (!hide.has('HOTBAR')) {
      const bar = document.createElement('div');
      bar.className = 'sim-hotbar';
      bar.style.left = (W / 2 - 91) + 'px';
      bar.style.top = (H - 22) + 'px';
      for (let i = 0; i < 9; i++) {
        const s = document.createElement('div');
        s.className = 'sim-hotslot' + (i === 0 ? ' active' : '');
        bar.appendChild(s);
      }
      st.hudEl.appendChild(bar);
    }

    if (!hide.has('HEALTH') || !hide.has('FOOD')) {
      const stat = document.createElement('div');
      stat.className = 'sim-stats';
      stat.style.left = (W / 2 - 91) + 'px';
      stat.style.top = (H - 40) + 'px';
      if (!hide.has('HEALTH')) {
        let hearts = '';
        const hp = Math.max(0, Math.min(20, Number(st.mock.player['玩家血量']) || 0));
        for (let i = 0; i < 10; i++) hearts += `<i class="sim-heart${i * 2 >= hp ? ' empty' : ''}"></i>`;
        const row = document.createElement('div');
        row.className = 'sim-row';
        row.innerHTML = hearts;
        stat.appendChild(row);
      }
      if (!hide.has('FOOD')) {
        let foods = '';
        const fd = Math.max(0, Math.min(20, Number(st.mock.player['玩家饱食度']) || 0));
        for (let i = 0; i < 10; i++) foods += `<i class="sim-food${i * 2 >= fd ? ' empty' : ''}"></i>`;
        const row = document.createElement('div');
        row.className = 'sim-row sim-foodrow';
        row.innerHTML = foods;
        stat.appendChild(row);
      }
      st.hudEl.appendChild(stat);
    }

    if (!hide.has('EXPERIENCE')) {
      const xp = document.createElement('div');
      xp.className = 'sim-xp';
      xp.style.left = (W / 2 - 91) + 'px';
      xp.style.top = (H - 26) + 'px';
      st.hudEl.appendChild(xp);
    }

    /* 其余原版 HUD 用简化占位还原，方便验证 hideHud 开关；HELMET / PORTAL 属于
       穿戴南瓜/传送门时的条件遮罩，模拟里没有对应状态，不画。 */
    const mk = (cls, css, html) => {
      const n = document.createElement('div');
      n.className = cls;
      if (css) Object.assign(n.style, css);
      if (html) n.innerHTML = html;
      st.hudEl.appendChild(n);
      return n;
    };

    if (!hide.has('CROSSHAIRS')) mk('sim-cross', { left: (W / 2 - 5) + 'px', top: (H / 2 - 5) + 'px' });

    /* 条件类 HUD（护甲/氧气/坐骑/Boss/聊天/Tab 列表等）默认不画，避免模拟画面脏；
       工具条「HUD明细」打开后按 hideHud 逐项显示，方便验证隐藏开关。 */
    if (st.hudDetail) {
    if (!hide.has('ARMOR')) {
      const armor = Math.max(0, Math.min(20, Number(st.mock.player['玩家护甲值']) || 0));
      let icons = '';
      for (let i = 0; i < 10; i++) icons += `<i class="sim-armor${i * 2 >= armor ? ' empty' : ''}"></i>`;
      mk('sim-armor-row', { left: (W / 2 - 91) + 'px', top: (H - 49) + 'px' }, icons);
    }

    if (!hide.has('AIR')) {
      const air = Math.max(0, Math.min(300, Number(st.mock.player['玩家氧气值']) || 0));
      let bubbles = '';
      for (let i = 0; i < 10; i++) bubbles += `<i class="sim-bubble${i * 30 >= air ? ' empty' : ''}"></i>`;
      mk('sim-air-row', { left: (W / 2 + 10) + 'px', top: (H - 49) + 'px' }, bubbles);
    }

    if (!hide.has('HEALTHMOUNT')) {
      let hearts = '';
      for (let i = 0; i < 10; i++) hearts += '<i class="sim-heart empty"></i>';
      mk('sim-mount-row', { left: (W / 2 - 30) + 'px', top: (H - 49) + 'px' }, hearts);
    }

    if (!hide.has('JUMPBAR')) mk('sim-jumpbar', { left: (W / 2 - 91) + 'px', top: (H - 47) + 'px' });

    if (!hide.has('BOSSHEALTH') || !hide.has('BOSSINFO')) {
      const boss = document.createElement('div');
      boss.className = 'sim-boss';
      boss.style.left = (W / 2 - 91) + 'px';
      boss.style.top = '12px';
      if (!hide.has('BOSSINFO')) boss.innerHTML = '<span class="sim-boss-name">Boss</span>';
      if (!hide.has('BOSSHEALTH')) boss.innerHTML += '<div class="sim-boss-bar"><i></i></div>';
      st.hudEl.appendChild(boss);
    }

    if (!hide.has('POTION_ICONS')) {
      const p = document.createElement('div');
      p.className = 'sim-potions';
      p.style.right = '10px';
      p.style.top = '10px';
      for (let i = 0; i < 3; i++) p.innerHTML += '<i></i>';
      st.hudEl.appendChild(p);
    }

    if (!hide.has('TEXT')) {
      mk('sim-itemname', { left: (W / 2 - 70) + 'px', top: (H - 34) + 'px' }, '物品名称');
    }

    if (!hide.has('CHAT')) {
      mk('sim-chat', { left: '8px', top: (H - 78) + 'px' },
        '<div><b>&lt;Steve&gt;</b> 你好</div><div><b>&lt;Alex&gt;</b> 欢迎来到服务器</div><div><b>&lt;Steve&gt;</b> 这个界面真不错</div>');
    }

    if (!hide.has('PLAYER_LIST')) {
      mk('sim-tablist', { left: '8px', top: '8px' },
        '<div class="sim-tabhead">玩家列表</div><div>Steve</div><div>Alex</div><div>Notch</div>');
    }

    if (!hide.has('DEBUG')) {
      mk('sim-debug', { left: '8px', top: '70px' },
        '<div>FPS: 60</div><div>XYZ: 0 / 64 / 0</div><div>Biome: plains</div>');
    }

    if (!hide.has('SUBTITLES')) mk('sim-subtitle', { left: (W / 2 - 90) + 'px', top: (H - 62) + 'px' }, '字幕示例');

    if (!hide.has('FPS_GRAPH')) {
      let bars = '';
      [40, 70, 55, 90, 65, 80, 50, 75].forEach((h) => { bars += `<i style="height:${h}%"></i>`; });
      mk('sim-fpsgraph', { left: '8px', top: '100px' }, bars);
    }
    } // HUD明细

    if (!hide.has('VIGNETTE')) mk('sim-vignette');
  }

  /* ---------------- tip ---------------- */
  function buildTip() {
    if (!st.tipEl) {
      st.tipEl = document.createElement('div');
      st.tipEl.className = 'sim-tip';
      document.body.appendChild(st.tipEl);
    }
  }

  function showTip(c, e) {
    let lines = Array.isArray(c.p.tip) ? c.p.tip.slice() : (c.p.tip ? String(c.p.tip).split('\n') : []);
    if (c.type === 'slot') {
      const item = slotPlanOf(c);
      if (item) {
        lines.unshift('§f' + item.label + ' §7×' + (item.count || 1), '§8模拟物品 · 拖动可移动/交换');
      } else if (!lines.length) {
        hideTip();
        return;
      }
    }
    if (!lines.length) { hideTip(); return; }
    buildTip();
    st.tipEl.innerHTML = lines.map((l) => `<div>${R.mcHtml(R.displayText(l), '#ffffff')}</div>`).join('');
    st.tipEl.style.display = 'block';
    const w = st.tipEl.offsetWidth, h = st.tipEl.offsetHeight;
    let x = e.clientX + 12, y = e.clientY - 12;
    if (x + w > window.innerWidth - 8) x = e.clientX - w - 12;
    if (y + h > window.innerHeight - 8) y = window.innerHeight - h - 8;
    st.tipEl.style.left = x + 'px';
    st.tipEl.style.top = Math.max(8, y) + 'px';
  }
  function hideTip() {
    if (st.tipEl) st.tipEl.style.display = 'none';
  }

  /* ---------------- 交互：常用动作 / 文本 / 槽位 ---------------- */
  function setCompValue(name, attr, val) {
    const c = store.byName(name);
    const node = c && R.nodes.get(c.id);
    if (!node) { log('未找到组件：' + name, 'warn'); return; }
    if (attr === 'visible') {
      node.root.style.display = truthy(val) ? '' : 'none';
    } else if (attr === 'alpha') {
      node.root.style.opacity = String(Math.max(0, Math.min(1, numOf(val, 1))));
    } else if (attr === 'text') {
      const tx = node.inner.querySelector('.tx-text');
      if (tx) tx.innerHTML = R.mcHtml(String(val).replace(/^['"]|['"]$/g, ''), '#ffffff');
    } else if (attr === 'scale' || attr === 'fscale') {
      node.inner.style.transform = 'scale(' + numOf(val, 1) + ')';
    } else {
      node.root.dataset['sim' + attr] = String(val);
    }
    log('设置 ' + name + '.' + attr + ' = ' + val);
  }

  function animComp(name, attr, from, to, hold, wait, dur) {
    const c = store.byName(name);
    const node = c && R.nodes.get(c.id);
    if (!node) { log('未找到组件：' + name, 'warn'); return; }
    const ms = Math.max(16, dur || 300);
    const target = node.inner;
    if (attr === 'alpha') {
      node.root.style.transition = 'opacity ' + ms + 'ms';
      node.root.style.opacity = String(to);
    } else if (attr === 'scale' || attr === 'fscale') {
      target.style.transition = 'transform ' + ms + 'ms';
      target.style.transform = 'scale(' + to + ')';
    } else {
      target.style.transition = 'transform ' + ms + 'ms';
      target.style.transform = 'translate(' + (attr === 'fx' ? to : 0) + 'px,' + (attr === 'fy' ? to : 0) + 'px)';
    }
    log('播放动画 ' + name + '.' + attr + ' ' + from + ' → ' + to, 'ok');
    if (hold > 0) setTimeout(() => {
      if (!st.active) return;
      target.style.transition = 'transform ' + ms + 'ms, opacity ' + ms + 'ms';
      target.style.transform = '';
      node.root.style.opacity = '';
    }, ms + hold + (wait || 0));
  }

  function runAction(c, key) {
    if (!interactable(c)) return false;
    const acts = c.actions || {};
    const special = key === 'enter' || key === 'leave' || key === 'textChange';
    const code = special
      ? acts[key]
      : (acts[key] || (key === 'click_right' ? (acts.click_right || acts.click) : (acts.click_left || acts.click)) || acts.release || Object.values(acts)[0]);
    if (!code) return false;
    let handled = false;
    String(code).split('\n').map((s) => s.trim()).filter(Boolean).forEach((line) => {
      let m;
      if (/^方法\s*\.\s*关闭界面/.test(line)) {
        log('执行 方法.关闭界面 → 退出模拟', 'ok');
        handled = true;
        setTimeout(exit, 450);
      } else if ((m = line.match(/方法\s*\.\s*(打开GUI|打开HUD|打开二级界面)\s*\(\s*['"]([^'"]*)['"]/))) {
        handled = true;
        if (!openSimDoc(m[2])) log('模拟打开 ' + m[1] + '：' + m[2], 'ok');
      } else if ((m = line.match(/方法\s*\.\s*(?:设置变量值|设置变量)\s*\(\s*['"]([^'"]+)['"]\s*,\s*([^)]+)\)/))) {
        const val = mockValue(m[2]);
        st.mock.vars[m[1]] = String(val);
        S.simMock = st.mock;
        try { R.draw(); } catch (e) { /* ignore */ }
        log('设置变量 ' + m[1] + ' = ' + val, 'ok');
        handled = true;
      } else if ((m = line.match(/方法\s*\.\s*更新变量值\s*\(([^)]*)\)/))) {
        const names = splitArgs(m[1]).map((s) => s.trim()).filter(Boolean);
        names.forEach((n) => { if (st.mock.vars[n] === undefined) st.mock.vars[n] = '0'; });
        S.simMock = st.mock;
        try { R.draw(); } catch (e) { /* ignore */ }
        log('刷新变量 ' + names.join(', '), 'ok');
        handled = true;
      } else if ((m = line.match(/方法\s*\.\s*设置组件值\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*,\s*([^)]+)\)/))) {
        setCompValue(m[1], m[2], m[3]);
        handled = true;
      } else if ((m = line.match(/方法\s*\.\s*播放动画\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*[^,]+,\s*([-\d.]+)\s*,\s*([-\d.]+)/))) {
        animComp(m[1], m[2], Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]), Number(m[7]));
        handled = true;
      } else if ((m = line.match(/方法\s*\.\s*(消息|聊天|actionbar|调试输出)\s*\(\s*(['"])([\s\S]*?)\2\s*\)/))) {
        log(m[1] + '：' + m[3], 'ok');
        handled = true;
      } else if (/方法\s*\.\s*播放(声音|音乐)/.test(line)) {
        log('播放声音/音乐（模拟）', 'ok');
        handled = true;
      } else if (/方法\s*\.\s*(关闭HUD|重载界面)/.test(line)) {
        log('模拟 ' + line.replace(/;+$/, ''), 'ok');
        handled = true;
      } else if (line && !/^[#/]/.test(line)) {
        log('未模拟：' + line.slice(0, 70), 'warn');
      }
    });
    return handled;
  }

  function onSlotClick(c, right) {
    if (!interactable(c)) { log('槽位 ' + (c.name || '') + ' 不可交互（enable=false）', 'warn'); return; }
    const key = c.name || c.p.identifier;
    if (right) {
      st.slotPlan[key] = null;
      if (st.held) { st.held = null; log('槽位 ' + key + ' 清空，手持物品放回', 'ok'); }
      else log('槽位 ' + key + ' 清空（模拟）');
      buildItems();
      renderHeld();
      return;
    }
    const cur = slotPlanOf(c);
    if (st.held) {
      st.slotPlan[key] = st.held;
      log('槽位 ' + key + ' 放入 ' + st.held.label + '（模拟）', 'ok');
      st.held = null;
    } else if (cur) {
      st.held = cur;
      st.slotPlan[key] = null;
      log('从 ' + key + ' 拿起 ' + cur.label + '（模拟）', 'ok');
    } else {
      const h = hash(key);
      const v = ITEM_POOL[h % ITEM_POOL.length];
      st.held = { color: v[0], label: v[1], count: [1, 16, 32, 64][h % 4] };
      log('拿起 ' + v[1] + '（模拟）', 'ok');
    }
    buildItems();
    renderHeld();
  }

  function slotKey(c) {
    return c.name || c.p.identifier;
  }

  function firstEmptySlot(exclude) {
    const d = store.doc();
    if (!d) return null;
    return (d.comps || []).find((c) => c.type === 'slot' && c !== exclude
      && interactable(c) && c.p.visible !== false && c.p.visible !== 'false'
      && !slotPlanOf(c)) || null;
  }

  /* Shift+点击快速移动：手持物品放进第一个空槽，或把槽位物品移到空槽 */
  function quickMove(c) {
    const key = slotKey(c);
    const cur = slotPlanOf(c);
    if (st.held) {
      const target = cur ? firstEmptySlot(c) : c;
      if (!target) { log('没有空槽位可放', 'warn'); return; }
      st.slotPlan[slotKey(target)] = st.held;
      st.held = null;
      pickupToast('放入 ' + slotKey(target));
    } else if (cur) {
      const target = firstEmptySlot(c);
      if (!target) { log('没有其它空槽位', 'warn'); return; }
      st.slotPlan[slotKey(target)] = cur;
      st.slotPlan[key] = null;
      pickupToast('移动到 ' + slotKey(target));
    }
    buildItems();
    renderHeld();
  }

  function mockValue(expr) {
    let s = String(expr === undefined || expr === null ? '' : expr).trim().replace(/;+$/, '');
    if (/^['"]/.test(s)) return s.replace(/^['"]|['"]$/g, '');
    const m = s.match(/方法\s*\.\s*取变量\(\s*['"]([^'"]+)['"]/);
    if (m) return st.mock.vars[m[1]] !== undefined ? st.mock.vars[m[1]] : '0';
    const n = Number(s);
    return Number.isFinite(n) ? n : s;
  }

  /* 打开二级界面：在当前项目里按文件名/名字/match 找配置并切过去 */
  function openSimDoc(name) {
    const p = DC.projects && DC.projects.active ? DC.projects.active() : null;
    if (!p || !p.docs) return false;
    const key = String(name || '').replace(/\.ya?ml$/i, '');
    const target = Object.keys(p.docs).map((k) => p.docs[k]).find((d) => d
      && (d.name === key || d.matchCustom === key || d.match === key));
    if (!target) return false;
    if (target.id === S.active) { log('当前已经在界面 ' + key, 'ok'); return true; }
    st.docStack.push(S.active);
    S.active = target.id;
    S.sel = [];
    R.draw();
    setTimeout(() => {
      if (!st.active) return;
      layoutSim(); buildItems(); buildHud();
    }, 60);
    log('打开界面 ' + (target.name || key), 'ok');
    return true;
  }

  function closeSimDoc() {
    const prev = st.docStack.pop();
    if (!prev || !S.docs[prev] || !st.active) return false;
    S.active = prev;
    S.sel = [];
    R.draw();
    setTimeout(() => { if (!st.active) return; layoutSim(); buildItems(); buildHud(); }, 60);
    log('返回上一个界面', 'ok');
    return true;
  }

  /* 游戏环境提示：受伤红闪、拾取提示、FPS */
  function ensureDmgEl() {
    if (!st.dmgEl) {
      st.dmgEl = document.createElement('div');
      st.dmgEl.className = 'sim-damage';
      document.body.appendChild(st.dmgEl);
    }
  }
  function flashDamage() {
    ensureDmgEl();
    st.dmgEl.classList.remove('on');
    void st.dmgEl.offsetWidth;
    st.dmgEl.classList.add('on');
  }
  function pickupToast(text) {
    if (st.pickupEl) st.pickupEl.remove();
    const el = document.createElement('div');
    el.className = 'sim-pickup';
    el.textContent = text;
    document.body.appendChild(el);
    st.pickupEl = el;
    setTimeout(() => { if (el.isConnected) el.remove(); if (st.pickupEl === el) st.pickupEl = null; }, 1400);
  }
  function startFps() {
    if (st.fpsEl) st.fpsEl.remove();
    st.fpsEl = document.createElement('div');
    st.fpsEl.className = 'sim-fps';
    st.fpsEl.textContent = '-- FPS';
    document.body.appendChild(st.fpsEl);
    let last = performance.now(), frames = 0;
    const tick = () => {
      if (!st.active) { if (st.fpsEl) { st.fpsEl.remove(); st.fpsEl = null; } return; }
      frames++;
      const now = performance.now();
      if (now - last >= 500) {
        st.fps = Math.round(frames * 1000 / (now - last));
        st.fpsEl.textContent = st.fps + ' FPS';
        frames = 0; last = now;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function ensureDebug() {
    if (st.debugEl) return;
    st.debugEl = document.createElement('div');
    st.debugEl.className = 'sim-debug';
    st.debugEl.innerHTML = '<b>调试</b><span>把鼠标移到组件上</span>';
    document.body.appendChild(st.debugEl);
  }
  function paintDebug(c, e) {
    if (!st.debug) return;
    ensureDebug();
    if (!c) { st.debugEl.innerHTML = '<b>调试</b><span>' + st.fps + ' FPS · 鼠标不在组件上</span>'; return; }
    const b = R.visualBox(c);
    const v = (x) => (x === undefined || x === null || x === '' ? '—' : String(x));
    const acts = Object.keys(c.actions || {});
    st.debugEl.innerHTML = '<b>' + escapeHtml(c.name) + '</b><span>' + c.type + ' · ' + st.fps + ' FPS</span>'
      + '<div>x ' + v(c.p.x) + ' → ' + Math.round(b.x) + ' · y ' + v(c.p.y) + ' → ' + Math.round(b.y) + '</div>'
      + '<div>宽 ' + v(c.p.width) + ' → ' + Math.round(b.w) + ' · 高 ' + v(c.p.height) + ' → ' + Math.round(b.h) + '</div>'
      + '<div>visible ' + v(c.p.visible) + ' · enable ' + v(c.p.enable) + '</div>'
      + '<div>actions ' + (acts.length ? acts.join(', ') : '—') + '</div>';
  }
  function debugClick(list) {
    if (!st.debug) return;
    ensureDebug();
    const names = (list || []).map((c) => c.name).join(' → ') || '—';
    const div = document.createElement('div');
    div.className = 'dbg-click';
    div.textContent = '点击穿透：' + names;
    st.debugEl.appendChild(div);
    setTimeout(() => { if (div.isConnected) div.remove(); }, 2600);
  }

  /* 手持物品：大小由界面属性 currentItemSize 决定（wiki：默认 16，不超过 50） */
  function heldSize() {
    const d = store.doc();
    const n = Number(d && d.props && d.props.currentItemSize);
    return Math.max(1, Math.min(50, Number.isFinite(n) && n > 0 ? n : 16));
  }
  function renderHeld(e) {
    if (!st.active) return;
    if (!st.held) {
      if (st.heldEl) st.heldEl.style.display = 'none';
      return;
    }
    if (!st.heldEl) {
      st.heldEl = document.createElement('div');
      st.heldEl.className = 'sim-held';
      document.body.appendChild(st.heldEl);
    }
    const px = heldSize() * (S.zoom || 1);
    st.heldEl.style.cssText = 'display:block;width:' + px + 'px;height:' + px + 'px;--c:' + (st.held.color || '#c0392b');
    st.heldEl.innerHTML = '<span class="si-cnt">' + (st.held.count || 1) + '</span>';
    if (e) {
      st.heldEl.style.left = (e.clientX + 4) + 'px';
      st.heldEl.style.top = (e.clientY + 4) + 'px';
    }
  }

  function openTextbox(c) {
    if (!interactable(c)) return;
    if (st.textboxEl) st.textboxEl.remove();
    const b = R.visualBox(c);
    const inp = document.createElement('input');
    inp.className = 'sim-textbox-input';
    inp.style.cssText = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;font-size:${Math.max(7, b.h * 0.55)}px`;
    inp.value = c.p.text || '';
    inp.maxLength = Math.max(1, Number(c.p.length) || 32);
    inp.onkeydown = (e) => {
      if (e.key === 'Enter') inp.blur();
      e.stopPropagation();
    };
    inp.onblur = () => {
      const val = inp.value;
      const node = R.nodes.get(c.id);
      const tx = node && node.inner.querySelector('.textbox-vis');
      if (tx) tx.textContent = val;
      log('文本框 ' + c.name + ' 输入：' + val);
      inp.remove();
      st.textboxEl = null;
      runAction(c, 'textChange');
    };
    document.getElementById('stage').appendChild(inp);
    st.textboxEl = inp;
    setTimeout(() => { inp.focus(); inp.select(); }, 20);
  }

  /* 鼠标位置下所有组件（从上层到下层），用于界面 through 点击穿透 */
  function compsUnder(e) {
    const ids = [];
    const add = (el) => {
      const ce = el && el.closest && el.closest('.comp');
      if (!ce) return;
      const id = ce.dataset.id;
      if (id && ids.indexOf(id) < 0) ids.push(id);
    };
    if (document.elementsFromPoint) document.elementsFromPoint(e.clientX, e.clientY).forEach(add);
    else add(e.target);
    return ids.map((id) => store.byId(id)).filter(Boolean);
  }

  function bindSim() {
    const layer = document.getElementById('stage-layer');
    layer.addEventListener('mousemove', (e) => {
      if (!st.active) return;
      if (st.held) renderHeld(e);
      const compEl = e.target.closest('.comp');
      if (!compEl) { hideTip(); paintDebug(null, e); return; }
      const c = store.byId(compEl.dataset.id);
      if (!c) return;
      if (st.hoverId !== c.id) {
        const prev = st.hoverId && store.byId(st.hoverId);
        if (prev && prev._hoverEl) prev._hoverEl.style.opacity = '0';
        st.hoverId = c.id;
        if (interactable(c) && c._hoverEl) c._hoverEl.style.opacity = '1';
        if (prev) runAction(prev, 'leave');
        runAction(c, 'enter');
      }
      showTip(c, e);
      paintDebug(c, e);
    });
    // 手持物品跟随鼠标（拖出画布也跟手）
    window.addEventListener('mousemove', (e) => { if (st.active && st.held) renderHeld(e); });

    /* 槽位拖拽：拿起 → 拖动 → 松开到其它槽位交换/放入 */
    let slotDrag = null;
    layer.addEventListener('mousedown', (e) => {
      if (!st.active || e.button !== 0) return;
      if (e.target.closest('.sim-textbox-input')) return;
      const compEl = e.target.closest('.comp');
      const c = compEl && store.byId(compEl.dataset.id);
      if (!c || c.type !== 'slot' || !interactable(c) || st.held) return;
      slotDrag = { c, x: e.clientX, y: e.clientY, moved: false };
    });
    window.addEventListener('mousemove', (e) => {
      if (!slotDrag || !st.active) return;
      if (!slotDrag.moved && Math.hypot(e.clientX - slotDrag.x, e.clientY - slotDrag.y) > 5) {
        const cur = slotPlanOf(slotDrag.c);
        if (!cur) { slotDrag = null; return; }
        slotDrag.moved = true;
        st.held = cur;
        st.slotPlan[slotKey(slotDrag.c)] = null;
        buildItems();
        renderHeld(e);
        log('拿起 ' + cur.label + '（拖动）', 'ok');
      }
      if (slotDrag && slotDrag.moved) renderHeld(e);
    });
    window.addEventListener('mouseup', (e) => {
      if (!slotDrag || !st.active) return;
      const d = slotDrag;
      slotDrag = null;
      if (!d.moved) return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const cel = el && el.closest && el.closest('.comp');
      const tc = cel && store.byId(cel.dataset.id);
      st.suppressClick = true;
      setTimeout(() => { st.suppressClick = false; }, 0);
      if (tc && tc !== d.c && tc.type === 'slot' && interactable(tc)) {
        const target = slotPlanOf(tc);
        st.slotPlan[slotKey(tc)] = st.held;
        st.held = target || null;
        buildItems();
        renderHeld();
        pickupToast(target ? '交换物品' : '放入 ' + slotKey(tc));
        log('拖动到 ' + slotKey(tc) + (target ? '（交换）' : ''), 'ok');
      }
    });

    layer.addEventListener('mouseleave', () => {
      if (!st.active) return;
      hideTip();
      const prev = st.hoverId && store.byId(st.hoverId);
      if (prev && prev._hoverEl) prev._hoverEl.style.opacity = '0';
      st.hoverId = null;
    });

    layer.addEventListener('click', (e) => {
      if (!st.active || st.suppressClick) return;
      if (e.target.closest('.sim-textbox-input')) return;   // 点输入框本身不触发组件动作
      const d = store.doc();
      // wiki 界面属性 through：点击穿透，鼠标位置的多个组件同时响应
      if (d && d.props && truthy(d.props.through)) {
        const list = compsUnder(e);
        debugClick(list);
        let opened = false;
        list.forEach((c) => {
          if (!interactable(c)) return;
          if (c.type === 'slot') { if (e.shiftKey) quickMove(c); else onSlotClick(c, false); return; }
          if (c.type === 'textbox') {
            if (!opened) { opened = true; openTextbox(c); }
            return;
          }
          runAction(c, 'click_left');
        });
        return;
      }
      const compEl = e.target.closest('.comp');
      if (!compEl) return;
      const c = store.byId(compEl.dataset.id);
      if (!c) return;
      if (!interactable(c)) { log(c.name + ' 不可交互（enable=false）', 'warn'); return; }
      debugClick([c]);
      if (c.type === 'slot') { if (e.shiftKey) quickMove(c); else onSlotClick(c, false); return; }
      if (c.type === 'textbox') { openTextbox(c); return; }
      runAction(c, 'click_left');
    });

    layer.addEventListener('contextmenu', (e) => {
      if (!st.active) return;
      const compEl = e.target.closest('.comp');
      if (!compEl) return;
      e.preventDefault();
      const c = store.byId(compEl.dataset.id);
      if (!c) return;
      if (!interactable(c)) { log(c.name + ' 不可交互（enable=false）', 'warn'); return; }
      if (c.type === 'slot') { onSlotClick(c, true); return; }
      if (!runAction(c, 'click_right')) log('右键：' + c.name + '（没有 click_right 动作）');
    });
  }

  /* ---------------- 分辨率布局 ---------------- */
  function layoutSim() {
    if (!st.active) return;
    const d = store.doc();
    if (!d) return;
    const { w: LW, h: LH } = logicalSize();
    const wrap = document.getElementById('canvas-scroll');
    const stage = document.getElementById('stage');
    const holder = document.getElementById('stage-holder');
    if (!wrap || !stage || !holder) return;
    const availW = Math.max(120, wrap.clientWidth - 48);
    const availH = Math.max(120, wrap.clientHeight - 150);
    const fit = Math.max(0.15, Math.min(6, Math.min(availW / LW, availH / LH)));
    st.fit = fit;
    holder.classList.add('sim-viewport');
    holder.style.width = Math.round(LW * fit) + 'px';
    holder.style.height = Math.round(LH * fit) + 'px';
    stage.style.transformOrigin = '0 0';
    stage.style.transform = `scale(${fit})`;
    stage.style.marginLeft = ((LW - d.canvas.w) / 2 * fit) + 'px';
    stage.style.marginTop = ((LH - d.canvas.h) / 2 * fit) + 'px';
    S.zoom = fit;
    if (st.hudEl) {
      st.hudEl.style.width = LW + 'px';
      st.hudEl.style.height = LH + 'px';
      st.hudEl.style.transform = `scale(${fit})`;
      st.hudEl.style.transformOrigin = '0 0';
    }
    const lab = st.barEl && st.barEl.querySelector('.sb-res');
    if (lab) lab.textContent = st.screenW + '×' + st.screenH + ' · GUI ' + logicalSize().scale + ' → ' + LW + '×' + LH;
  }

  /* ---------------- 浮动工具条 ---------------- */
  function buildBar() {
    const bar = document.createElement('div');
    bar.className = 'sim-bar';
    bar.innerHTML = `
      <span class="sb-tag">游戏模拟</span>
      <span class="sb-sep2"></span>
      <span class="sb-lab">分辨率</span>
      <select class="sb-sel" data-res>
        <option value="1920x1080">1920×1080</option>
        <option value="1366x768">1366×768</option>
        <option value="2560x1440">2560×1440</option>
        <option value="custom">自定义…</option>
      </select>
      <span class="sb-lab">GUI</span>
      <select class="sb-sel" data-gui>
        <option value="auto">自动</option>
        <option value="1">1x</option>
        <option value="2">2x</option>
        <option value="3">3x</option>
        <option value="4">4x</option>
      </select>
      <span class="sb-res"></span>
      <span class="sb-sep2"></span>
      <button class="sb-btn on" data-toggle="items">物品</button>
      <button class="sb-btn on" data-toggle="hud">原版HUD</button>
      <button class="sb-btn" data-toggle="hudDetail">HUD明细</button>
      <button class="sb-btn" data-toggle="scene">游戏背景</button>
      <button class="sb-btn" data-toggle="debug">调试</button>
      <button class="sb-btn" data-act="hurt">受伤</button>
      <button class="sb-btn on" data-toggle="log">日志</button>
      <button class="sb-btn" data-act="data">数据</button>
      <button class="sb-btn" data-act="compare">对比</button>
      <span class="sb-sep2"></span>
      <button class="sb-btn exit">退出 (Esc)</button>`;

    const resSel = bar.querySelector('[data-res]');
    const guiSel = bar.querySelector('[data-gui]');
    const preset = st.screenW + 'x' + st.screenH;
    if (Array.from(resSel.options).some((o) => o.value === preset)) resSel.value = preset;
    else resSel.value = 'custom';
    guiSel.value = st.guiAuto ? 'auto' : String(st.guiScale);

    resSel.onchange = () => {
      if (resSel.value === 'custom') {
        DC.inputDialog({ title: '自定义分辨率', label: '宽 × 高', value: st.screenW + 'x' + st.screenH, hint: '格式：1920x1080' }).then((v) => {
          const m = String(v || '').match(/(\d+)\s*[x×*]\s*(\d+)/i);
          if (m) { st.screenW = +m[1]; st.screenH = +m[2]; }
          layoutSim(); buildHud(); buildItems();
        });
      } else {
        const [w, h] = resSel.value.split('x').map(Number);
        if (w > 0 && h > 0) { st.screenW = w; st.screenH = h; layoutSim(); buildHud(); buildItems(); }
      }
    };
    guiSel.onchange = () => {
      if (guiSel.value === 'auto') st.guiAuto = true;
      else { st.guiAuto = false; st.guiScale = +guiSel.value; }
      layoutSim(); buildHud();
    };

    bar.querySelectorAll('[data-toggle]').forEach((b) => {
      b.onclick = () => {
        const k = b.dataset.toggle;
        if (k === 'log') { st.logOn = !st.logOn; paintLog(); }
        else if (k === 'scene') {
          st.scene = !st.scene;
          document.body.classList.toggle('sim-scene', st.scene);
        } else if (k === 'debug') {
          st.debug = !st.debug;
          if (st.debug) ensureDebug();
          else if (st.debugEl) { st.debugEl.remove(); st.debugEl = null; }
        } else {
          st[k] = !st[k];
          if (k === 'items') buildItems(); else buildHud();
        }
        b.classList.toggle('on', k === 'log' ? st.logOn : !!st[k]);
      };
    });
    bar.querySelector('[data-act="hurt"]').onclick = () => {
      const max = Number(st.mock.player['玩家最大血量']) || 20;
      const hp = Math.max(0, (Number(st.mock.player['玩家血量']) || 0) - 4);
      st.mock.player['玩家血量'] = hp;
      S.simMock = st.mock;
      buildHud();
      flashDamage();
      pickupToast('受到 4 点伤害 · 剩余 ' + hp + '/' + max);
      log('模拟受伤：' + hp + '/' + max, 'warn');
    };
    bar.querySelector('[data-act="data"]').onclick = openMockDialog;
    bar.querySelector('[data-act="compare"]').onclick = openCompare;
    bar.querySelector('.exit').onclick = exit;
    return bar;
  }

  /* ---------------- 模拟数据 ---------------- */
  function mockText() {
    return Object.keys(st.mock.vars).map((k) => k + '=' + st.mock.vars[k]).join('\n');
  }
  function slotText() {
    return Object.keys(st.slotPlan).map((k) => {
      const v = st.slotPlan[k];
      return k + '=' + (v ? (v.label + ' x' + v.count) : '空');
    }).join('\n');
  }

  function openMockDialog() {
    const p = st.mock.player;
    const body = (box) => {
      box.appendChild(DC.modal.hint('这些值只在 F5 模拟里生效，不会写进工程。用于检查文本长度、条件判断和数值显示。'));
      const fields = {};
      const row = (label, key, val, type) => {
        const r = document.createElement('div');
        r.className = 'kv';
        r.innerHTML = '<label>' + label + '</label>';
        const i = document.createElement('input');
        i.className = 'proj-inp';
        i.type = type || 'text';
        i.value = val;
        r.appendChild(i);
        box.appendChild(r);
        fields[key] = i;
      };
      row('玩家名', '玩家名', p['玩家名']);
      row('当前血量', '玩家血量', p['玩家血量'], 'number');
      row('最大血量', '玩家最大血量', p['玩家最大血量'], 'number');
      row('饱食度', '玩家饱食度', p['玩家饱食度'], 'number');
      row('经验 0~1', '玩家经验', p['玩家经验'], 'number');
      row('等级', '玩家等级', p['玩家等级'], 'number');
      row('护甲值', '玩家护甲值', p['玩家护甲值'], 'number');
      const vars = document.createElement('textarea');
      vars.className = 'proj-code';
      vars.style.height = '74px';
      vars.value = mockText();
      vars.placeholder = '每行 key=值，如 vault_eco_balance=12345';
      box.appendChild(DC.modal.hint('变量（方法.取变量 的模拟值）'));
      box.appendChild(vars);
      const slots = document.createElement('textarea');
      slots.className = 'proj-code';
      slots.style.height = '74px';
      slots.value = slotText();
      slots.placeholder = '每行 槽位名=物品名 x数量，如 项链槽位=项链 x1；写 空 表示空槽';
      box.appendChild(DC.modal.hint('槽位物品（只有 F5 模拟显示）'));
      box.appendChild(slots);

      const parseVars = (text) => {
        const vs = {};
        String(text || '').split('\n').forEach((line) => {
          const i = line.indexOf('=');
          if (i > 0) vs[line.slice(0, i).trim()] = line.slice(i + 1).trim();
        });
        return vs;
      };
      const parseSlots = (text) => {
        const plan = {};
        String(text || '').split('\n').forEach((line) => {
          const i = line.indexOf('=');
          if (i <= 0) return;
          const key = line.slice(0, i).trim();
          const rest = line.slice(i + 1).trim();
          if (!key) return;
          if (!rest || rest === '空' || /^空\s/i.test(rest)) { plan[key] = null; return; }
          const m = rest.match(/^(.*?)(?:\s*x\s*(\d+))?$/i);
          plan[key] = { color: ITEM_POOL[hash(key) % ITEM_POOL.length][0], label: m[1].trim(), count: Number(m[2]) || 1 };
        });
        return plan;
      };
      const collectState = () => {
        const player = {};
        Object.keys(fields).forEach((k) => {
          player[k] = k === '玩家名' ? fields[k].value : Number(fields[k].value);
        });
        return { player, vars: parseVars(vars.value), slotPlan: parseSlots(slots.value) };
      };
      const applyState = (sc) => {
        if (!sc) return;
        Object.keys(sc.player || {}).forEach((k) => { if (fields[k]) fields[k].value = sc.player[k]; });
        vars.value = Object.keys(sc.vars || {}).map((k) => k + '=' + sc.vars[k]).join('\n');
        slots.value = Object.keys(sc.slotPlan || {}).map((k) => {
          const v = sc.slotPlan[k];
          return k + '=' + (v ? (v.label + ' x' + v.count) : '空');
        }).join('\n');
        if (DC.modal._mockSave) DC.modal._mockSave();
      };

      // 场景保存 / 载入 + 自动收集变量
      const SC_KEY = 'dc.simScenarios';
      const readScenes = () => { try { return JSON.parse(localStorage.getItem(SC_KEY) || '{}') || {}; } catch (e) { return {}; } };
      const writeScenes = (all) => { try { localStorage.setItem(SC_KEY, JSON.stringify(all)); } catch (e) { /* ignore */ } };
      const scRow = document.createElement('div');
      scRow.className = 'btn-toggle-group';
      const collectBtn = btn('从界面收集变量', 'xs', () => {
        const set = new Set(Object.keys(parseVars(vars.value)));
        const re = /方法\s*\.\s*取变量\(\s*['"]([^'"]+)['"]/g;
        const scan = (text) => {
          const s = String(text === undefined || text === null ? '' : text);
          let m;
          while ((m = re.exec(s))) set.add(m[1]);
        };
        (store.docList ? store.docList() : []).forEach((d) => {
          (d.comps || []).forEach((c) => {
            ['texts', 'text', 'tip'].forEach((k) => {
              const v = c.p[k];
              if (Array.isArray(v)) v.forEach(scan); else scan(v);
            });
            Object.keys(c.actions || {}).forEach((k) => scan(c.actions[k]));
          });
          Object.keys(d.funcs || {}).forEach((k) => scan(d.funcs[k]));
          Object.keys(d.funcExtra || {}).forEach((k) => scan(d.funcExtra[k]));
        });
        const existing = parseVars(vars.value);
        vars.value = Array.from(set).map((k) => k + '=' + (existing[k] !== undefined ? existing[k] : '0')).join('\n');
        DC.toast('已收集 ' + set.size + ' 个变量', 'ok');
      });
      const saveBtn = btn('保存当前场景', 'xs', async () => {
        const n = await DC.inputDialog({ title: '保存模拟场景', label: '场景名', value: '默认场景' });
        if (!n || !n.trim()) return;
        const all = readScenes();
        all[n.trim()] = collectState();
        writeScenes(all);
        refreshScenes();
        DC.toast('已保存场景「' + n.trim() + '」', 'ok');
      });
      const scSel = document.createElement('select');
      scSel.className = 'proj-inp';
      scSel.style.cssText = 'height:25px;flex:1;min-width:90px';
      const refreshScenes = () => {
        const all = readScenes();
        scSel.innerHTML = '<option value="">载入场景…</option>';
        Object.keys(all).forEach((k) => {
          const o = document.createElement('option');
          o.value = k; o.textContent = k;
          scSel.appendChild(o);
        });
      };
      scSel.onchange = () => {
        if (!scSel.value) return;
        applyState(readScenes()[scSel.value]);
        DC.toast('已载入场景「' + scSel.value + '」', 'ok');
      };
      refreshScenes();
      scRow.appendChild(collectBtn);
      scRow.appendChild(saveBtn);
      scRow.appendChild(scSel);
      box.appendChild(scRow);

      DC.modal._mockSave = () => {
        const sc = collectState();
        Object.keys(sc.player).forEach((k) => { p[k] = sc.player[k]; });
        st.mock.vars = sc.vars;
        st.slotPlan = sc.slotPlan;
        S.simMock = st.mock;
        try { R.draw(); } catch (e) { /* ignore */ }
        layoutSim();
        buildItems();
        buildHud();
        log('模拟数据已更新', 'ok');
      };
    };
    DC.modal.open({
      title: '模拟数据',
      wide: true,
      body,
      footer: (foot) => {
        foot.appendChild(btn('取消', '', () => DC.modal.close()));
        foot.appendChild(btn('应用', 'primary', () => { if (DC.modal._mockSave) DC.modal._mockSave(); DC.modal.close(); }));
      }
    });
  }

  function btn(txt, cls, fn) {
    const b = document.createElement('button');
    b.className = 'btn ' + (cls || '');
    b.textContent = txt;
    b.onclick = fn;
    return b;
  }

  /* ---------------- 多分辨率对比 ---------------- */
  function comparePresets() {
    const list = [
      { n: '1920×1080 / GUI 4', sw: 1920, sh: 1080, sc: 4 },
      { n: '1366×768 / GUI 3', sw: 1366, sh: 768, sc: 3 },
      { n: '2560×1440 / GUI 4', sw: 2560, sh: 1440, sc: 4 }
    ];
    const cur = resName();
    if (!list.some((x) => x.n === cur)) list.unshift({ n: cur, sw: st.screenW, sh: st.screenH, sc: logicalSize().scale });
    return list;
  }
  function resName() {
    return st.screenW + '×' + st.screenH + ' / GUI ' + logicalSize().scale;
  }

  function openCompare() {
    const d = store.doc();
    if (!d) return;
    const list = comparePresets();
    const body = (box) => {
      box.appendChild(DC.modal.hint('每个格子按目标“物理分辨率 ÷ GUI Scale”生成逻辑屏幕，灰色区域是屏幕外的黑边。虚线圈出的组件表示超出逻辑屏幕。'));
      const grid = document.createElement('div');
      grid.className = 'cmp-grid';
      list.forEach((p) => {
        const LW = Math.round(p.sw / p.sc), LH = Math.round(p.sh / p.sc);
        const cell = document.createElement('div');
        cell.className = 'cmp-cell';
        const head = document.createElement('div');
        head.className = 'cmp-head';
        const out = d.comps.filter((c) => {
          const b = R.visualBox(c);
          return b.x < -1 || b.y < -1 || b.x + b.w > LW + 1 || b.y + b.h > LH + 1;
        }).length;
        head.innerHTML = '<b>' + p.n + '</b><span>逻辑 ' + LW + '×' + LH + (out ? ' · <em>' + out + ' 个超出</em>' : ' · 适配') + '</span>';
        cell.appendChild(head);
        const view = document.createElement('div');
        view.className = 'cmp-view';
        const scale = 320 / LW;
        view.style.width = '320px';
        view.style.height = Math.round(LH * scale) + 'px';
        const world = document.createElement('div');
        world.className = 'cmp-world';
        world.style.width = LW + 'px';
        world.style.height = LH + 'px';
        world.style.transform = 'scale(' + scale + ')';
        const stage = document.getElementById('stage');
        const clone = stage.cloneNode(true);
        clone.querySelectorAll('.selbox,.comp-label,.stage-guides,.stage-refs,.stage-scrollbars,.sim-items,.sim-hud,.sim-textbox-input').forEach((e) => e.remove());
        clone.querySelectorAll('.comp').forEach((e) => { e.classList.remove('selected', 'solo', 'search-hit'); e.style.display = ''; });
        clone.style.cssText = `width:${d.canvas.w}px;height:${d.canvas.h}px;position:absolute;left:${(LW - d.canvas.w) / 2}px;top:${(LH - d.canvas.h) / 2}px;margin:0;transform:none;box-shadow:none`;
        world.appendChild(clone);
        view.appendChild(world);
        cell.appendChild(view);
        const use = btn('用这个模拟', 'xs', () => {
          st.screenW = p.sw; st.screenH = p.sh; st.guiAuto = false; st.guiScale = p.sc;
          DC.modal.close();
          if (st.barEl) { const rs = st.barEl.querySelector('[data-res]'); if (rs) rs.value = p.sw + 'x' + p.sh; const gs = st.barEl.querySelector('[data-gui]'); if (gs) gs.value = String(p.sc); }
          layoutSim(); buildHud();
        });
        cell.appendChild(use);
        grid.appendChild(cell);
      });
      box.appendChild(grid);
    };
    DC.modal.open({
      title: '多分辨率对比',
      wide: true,
      body,
      footer: (foot) => {
        foot.appendChild(btn('导出白模对比 PNG', '', () => exportCompare(list, d)));
        foot.appendChild(btn('关闭', 'primary', () => DC.modal.close()));
      }
    });
  }

  function exportCompare(list, d) {
    try {
      const cellW = 360, pad = 16;
      let maxH = 0;
      const pieces = list.map((p) => {
        const LW = Math.round(p.sw / p.sc), LH = Math.round(p.sh / p.sc);
        const k = Math.min((cellW - pad) / LW, 1.6);
        const w = Math.round(LW * k), h = Math.round(LH * k);
        maxH = Math.max(maxH, h);
        return { p, LW, LH, k, w, h };
      });
      const cv = document.createElement('canvas');
      cv.width = pieces.length * cellW + pad;
      cv.height = maxH + 58;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#15171c'; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.font = '13px sans-serif';
      pieces.forEach((x, i) => {
        const ox = pad + i * cellW, oy = 32;
        ctx.fillStyle = '#e6edf7';
        ctx.fillText(x.p.n, ox, 20);
        ctx.fillStyle = '#000';
        ctx.fillRect(ox, oy, x.w, x.h);
        try {
          const mc = DC.mockup.drawFull(d, { k: 1, annotate: false, grid: false });
          const dx = ox + (x.w - d.canvas.w * x.k) / 2;
          const dy = oy + (x.h - d.canvas.h * x.k) / 2;
          ctx.drawImage(mc, dx, dy, d.canvas.w * x.k, d.canvas.h * x.k);
        } catch (e) { /* ignore */ }
      });
      cv.toBlob((blob) => {
        if (!blob) return;
        if (DC.io && DC.io.download) DC.io.download('分辨率对比-' + Date.now() + '.png', blob);
      }, 'image/png');
      log('已导出白模对比 PNG', 'ok');
    } catch (e) {
      DC.toast('导出失败：' + e.message, 'err');
    }
  }

  /* ---------------- 进入 / 退出 ---------------- */
  function enter() {
    if (st.active) return;
    const d = store.doc();
    if (!d) return;
    // 从 P 预览直接按 F5 时先退出预览，避免两种模式叠加
    if (S.preview) {
      S.preview = false;
      if (DC.anim && DC.anim.stopAll) DC.anim.stopAll();
    }
    st.active = true;
    S.sim = true;
    S.simMock = st.mock;
    st.enterDoc = S.active;
    st.docStack = [];
    st.scene = false;
    st.debug = false;
    st.suppressClick = false;
    document.body.classList.remove('sim-scene');
    hideTip();
    st.logLines = [];
    st.slotPlan = {};
    st.hoverId = null;
    st.held = null;
    if (st.heldEl) { st.heldEl.remove(); st.heldEl = null; }

    st.prevZoom = S.zoom;
    st.prevGuiSim = S.guiSim || null;
    st.prevPreviewRes = S.previewRes || null;
    S.guiSim = null;
    S.previewRes = null;

    const stage = document.getElementById('stage');
    const holder = document.getElementById('stage-holder');
    st.itemsEl = document.createElement('div');
    st.itemsEl.className = 'sim-items';
    stage.appendChild(st.itemsEl);
    st.hudEl = document.createElement('div');
    st.hudEl.className = 'sim-hud';
    if (holder) holder.appendChild(st.hudEl);

    document.body.classList.add('sim-mode');
    st.barEl = buildBar();
    document.body.appendChild(st.barEl);
    ensureLog();
    startFps();

    const wrap = document.getElementById('canvas-scroll');
    const availW = wrap ? wrap.clientWidth - 60 : 900;
    const availH = wrap ? wrap.clientHeight - 150 : 500;
    const fit = Math.max(1, Math.min(6, Math.floor(Math.min(availW / d.canvas.w, availH / d.canvas.h))));
    S.zoom = fit;

    R.draw();
    buildItems();
    buildHud();
    layoutSim();
    setTimeout(() => { if (!st.active) return; R.draw(); layoutSim(); buildItems(); buildHud(); }, 60);

    // wiki：textbox.focused=true 时界面打开就是输入状态
    const focusBox = (d.comps || []).find((c) => c.type === 'textbox' && interactable(c)
      && (c.p.focused === true || c.p.focused === 'true')
      && c.p.visible !== false && c.p.visible !== 'false');
    if (focusBox) setTimeout(() => { if (st.active) openTextbox(focusBox); }, 120);

    DC.toast('模拟中 · 拖动槽位交换物品 · Shift+点击快速移动 · 右键清空 · '
      + (escCloseAllowed() ? 'Esc/F5 退出' : 'F5 退出（界面禁止 Esc 关闭）'), 'ok');
  }

  function exit() {
    if (!st.active) return;
    st.active = false;
    S.sim = false;
    S.simMock = null;
    hideTip();
    document.body.classList.remove('sim-mode');
    document.body.classList.remove('sim-scene');
    // 模拟里打开过二级界面：退出时回到进入模拟时的那份配置
    if (st.enterDoc && S.docs[st.enterDoc]) S.active = st.enterDoc;
    st.enterDoc = null;
    st.docStack = [];
    if (st.itemsEl) { st.itemsEl.remove(); st.itemsEl = null; }
    if (st.hudEl) { st.hudEl.remove(); st.hudEl = null; }
    if (st.barEl) { st.barEl.remove(); st.barEl = null; }
    if (st.logEl) { st.logEl.remove(); st.logEl = null; }
    if (st.textboxEl) { st.textboxEl.remove(); st.textboxEl = null; }
    if (st.heldEl) { st.heldEl.remove(); st.heldEl = null; }
    if (st.debugEl) { st.debugEl.remove(); st.debugEl = null; }
    if (st.fpsEl) { st.fpsEl.remove(); st.fpsEl = null; }
    if (st.dmgEl) { st.dmgEl.remove(); st.dmgEl = null; }
    if (st.pickupEl) { st.pickupEl.remove(); st.pickupEl = null; }
    st.held = null;
    const holder = document.getElementById('stage-holder');
    if (holder) {
      holder.classList.remove('sim-viewport');
      holder.style.width = '';
      holder.style.height = '';
      holder.style.background = '';
    }
    const stage = document.getElementById('stage');
    if (stage) { stage.style.marginLeft = ''; stage.style.marginTop = ''; stage.style.transformOrigin = ''; }
    S.guiSim = st.prevGuiSim;
    S.previewRes = st.prevPreviewRes;
    S.zoom = st.prevZoom || 1;
    R.applyZoom();
    DC.app.refreshAll();
    DC.toast('已退出模拟', 'ok');
  }

  function toggle() { st.active ? exit() : enter(); }

  function escCloseAllowed() {
    const d = store.doc();
    const value = d && d.props && d.props.allowEscClose;
    return !(value === false || value === 0 || String(value).toLowerCase() === 'false');
  }

  function handleEscape() {
    if (!st.active) return false;
    if (!escCloseAllowed()) {
      DC.toast('当前界面 allowEscClose: false，ESC 不会关闭；按 F5 退出模拟', 'ok');
      return true;
    }
    if (st.docStack && st.docStack.length) closeSimDoc();
    else exit();
    return true;
  }

  function init() {
    bindSim();
    document.addEventListener('keydown', (e) => {
      // 设置页或弹窗打开时，F5 / Esc 交给它们自己处理
      if (S.view === 'settings') return;
      const mroot = document.getElementById('modal-root');
      if (mroot && mroot.classList.contains('open')) return;
      if (e.key === 'F5') { e.preventDefault(); toggle(); }
      else if (e.key === 'Escape' && st.active) {
        e.preventDefault();
        e.stopImmediatePropagation();
        handleEscape();
      }
    });
    window.addEventListener('resize', () => { if (st.active) { layoutSim(); } });
  }

  function refresh() {
    if (!st.active) return;
    try { R.draw(); } catch (e) { /* ignore */ }
    layoutSim();
    buildItems();
    buildHud();
  }

  DC.sim = {
    init, enter, exit, toggle, handleEscape, refresh, isActive: () => st.active,
    openCompare, openMockDialog, layout: layoutSim,
    state: st
  };
})();
