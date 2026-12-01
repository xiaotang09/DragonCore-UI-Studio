/* ===========================================================
   slots.js — 项目级额外栏位注册表 / 模板 / SlotConfig 导出
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S;
  const store = DC.store;

  const el = (tag, cls, txt) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  };
  const btn = (txt, cls, onClick) => {
    const b = el('button', 'btn ' + (cls || 'xs'), txt);
    if (onClick) b.onclick = onClick;
    return b;
  };
  const active = () => (DC.projects && DC.projects.active()) || null;
  const uid = () => (store.uid ? store.uid('slot') : 'slot_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5));

  const DEFAULT_SCRIPT = {
    lorecontains: `function execute(player, itemStack, slotIdentifier, limitString){
  limitString = limitString.replaceAll("&","§");
  var lore = itemStack.getItemMeta().getLore();
  if(lore!=null){
    for(var i=0;i<lore.size();i++){
      var line = lore.get(i).replaceAll(" ","");
      if(line!=null && line.contains(limitString)){
         return true;
      }
    }
  }
  player.sendMessage("§c该槽位需要Lore: "+limitString);
  return false;
}`,
    lore: `function execute(player, itemStack, slotIdentifier, limitString){
  limitString = limitString.replaceAll("&","§");
  var lore = itemStack.getItemMeta().getLore();
  var result = lore != null && lore.contains(limitString);
  if(!result){
    player.sendMessage("§c该槽位需要Lore: "+limitString);
  }
  return result;
}`,
    permission: `function execute(player, itemStack, slotIdentifier, limitString){
  var result = player.hasPermission(limitString);
  if(!result){
    player.sendMessage("§6你需要有 §f"+limitString+" §6权限才可以使用该槽位")
  }
  return result;
}`,
    skin: `function execute(player, itemStack, slotIdentifier, limitString) {
    var itemSkinType = DragonAPI.static.getItemSkinType(itemStack);
    if (itemSkinType != null) {
        itemSkinType = itemSkinType.toLowerCase();
    }
    var result = (itemSkinType === limitString) || (itemSkinType != null && limitString=="*");
    if (!result) {
        player.sendMessage("§c当前槽位需要时装类型: §f" + limitString + "§c  你放入的物品时装类型是: §f" + itemSkinType);
    }
    return result;
}`,
    emptyslot: `function execute(player, itemStack, slotIdentifier, limitString) {
    var item = SlotAPI.static.getCacheSlotItem(player,limitString);
    var result = item == null || item.getType().toString() == "AIR";
    if(!result){
        player.sendMessage("§c当前槽位与: §f" + limitString + "§c 冲突,您不能同时在两个槽位内放置物品");
    }
    return result;
}`
  };

  const SX_NAMES = [
    '血脉槽位', '项链槽位', '戒指槽位', '手镯槽位',
    '头部骨槽位', '躯干骨槽位', '左臂骨槽位', '右臂骨槽位', '左腿骨槽位', '右腿骨槽位', '外附骨槽位',
    '仙草槽位', '卷轴槽位', '暗器槽位1', '暗器槽位2', '暗器槽位3', '暗器槽位4'
  ];

  const TEMPLATES = {
    ap: {
      n: 'AP 属性槽位',
      d: 'AttributePlus / 属性兼容预设：饰品、护符、勋章类，默认 attribute=true',
      slots: [
        ['AP项链', 'AP饰品', '项链'], ['AP戒指', 'AP饰品', '戒指'], ['AP手镯', 'AP饰品', '手镯'],
        ['AP护符', 'AP饰品', '护符'], ['AP披风', 'AP饰品', '披风'], ['AP腰带', 'AP饰品', '腰带'],
        ['AP勋章', 'AP饰品', '勋章'], ['AP图腾', 'AP饰品', '图腾']
      ].map(([name, category, limit]) => ({
        name, identifier: name, category, plugin: 'AP', attribute: true, skin: false, limit: [limit], w: 16, h: 16, scale: 1.55
      }))
    },
    sx: {
      n: 'SX 属性槽位',
      d: 'SX 属性 / 龙核扩展槽预设：血脉、饰品、骨槽、仙草、卷轴、暗器',
      slots: SX_NAMES.map((name) => ({
        name, identifier: name, category: 'SX属性', plugin: 'SX', attribute: true, skin: false, limit: [], w: 16, h: 16, scale: 1.55
      }))
    },
    mm: {
      n: 'MM 扩展槽位',
      d: 'MM / 通用扩展槽预设：8 个可自由改名的栏位',
      slots: Array.from({ length: 8 }, (_, i) => ({
        name: 'MM槽位' + (i + 1), identifier: 'MM槽位' + (i + 1), category: 'MM扩展', plugin: 'MM',
        attribute: false, skin: false, limit: [], w: 16, h: 16, scale: 1.55
      }))
    }
  };

  function snapshotShared(p) {
    return JSON.parse(JSON.stringify({
      slotRegistry: p.slotRegistry || [],
      sharedSlots: p.sharedSlots || {},
      slotScript: p.slotScript || null
    }));
  }

  function registry() {
    const p = active();
    if (!p) return [];
    if (!Array.isArray(p.slotRegistry)) p.slotRegistry = [];
    return p.slotRegistry.slice().sort((a, b) => (a.order || 0) - (b.order || 0));
  }

  /* SlotConfig limit 规则的合法前缀（samples/SlotConfig.yml + Script 语义，权威依据） */
  const LIMIT_PREFIXES = ['lorecontains|', 'lore|', 'permission|', 'skin|', 'emptyslot|'];

  /* 规则校验：identifier / limit 前缀拼写 / 空规则 / skin 与 emptyslot 互斥 / container_ 越界。
     返回 [{kind:'err'|'warn', msg}]，errs=0 才建议部署/导出。 */
  function validateRegistry() {
    const issues = [];
    const seen = new Set();
    registry().forEach((s) => {
      const id = String(s.identifier || '').trim();
      if (!id) { issues.push({ kind: 'err', msg: '有栏位没有 identifier，游戏里无法绑定槽位' }); return; }
      if (seen.has(id)) issues.push({ kind: 'err', msg: 'identifier 重复：「' + id + '」只有一条会生效' });
      seen.add(id);
      const mc = /^container_(\d+)$/i.exec(id);
      if (mc) {
        const n = parseInt(mc[1], 10);
        if (n > 45) issues.push({ kind: 'err', msg: id + ' 越界：container_0~45 才是原版背包槽位' });
        else issues.push({ kind: 'warn', msg: id + ' 是原版背包槽（container_0~45），额外栏位建议换一个名字，SlotConfig 里不必登记' });
      } else if (/[\s："“”‘’']/.test(id)) {
        issues.push({ kind: 'err', msg: 'identifier 含空格/引号/冒号：「' + id + '」，改成中文/字母/数字/下划线' });
      }
      const limits = Array.isArray(s.limit) ? s.limit.filter(Boolean).map((x) => String(x).trim()) : [];
      if (!limits.length) {
        issues.push({ kind: 'warn', msg: id + ' 没有任何 limit 规则，游戏里这个槽位什么都放不进' });
      }
      let hasSkin = false, hasEmpty = false;
      limits.forEach((l) => {
        if (!l) return;
        const hit = LIMIT_PREFIXES.find((pf) => l.indexOf(pf) === 0);
        if (l.indexOf('|') >= 0 && !hit) {
          issues.push({ kind: 'err', msg: id + ' 的规则前缀不认识：「' + l.slice(0, 28) + (l.length > 28 ? '…' : '') + '」。可用：lorecontains| / lore| / permission| / skin| / emptyslot|，或裸文本默认 lore 匹配' });
        }
        if (hit === 'skin|') hasSkin = true;
        if (hit === 'emptyslot|') hasEmpty = true;
      });
      if (hasSkin && hasEmpty) {
        issues.push({ kind: 'warn', msg: id + ' 同时有 skin| 和 emptyslot| 规则（皮肤槽和空槽判定互斥，二选一）' });
      }
    });
    return issues;
  }

  /* 校验报告弹窗（工作区「校验规则」按钮用） */
  function showValidation() {
    const issues = validateRegistry();
    const errs = issues.filter((x) => x.kind === 'err').length;
    const warns = issues.length - errs;
    DC.modal.open({
      title: 'SlotConfig 规则校验',
      body: (body) => {
        body.appendChild(DC.modal.hint(issues.length
          ? '发现 ' + errs + ' 个必须修正的问题、' + warns + ' 个提醒'
          : '校验通过：identifier、limit 前缀、互斥规则都没问题'));
        if (!issues.length) return;
        issues.slice(0, 40).forEach((it) => {
          const row = DC.modal.hint((it.kind === 'err' ? '［错误］' : '［提醒］') + it.msg);
          row.style.whiteSpace = 'pre-wrap';
          body.appendChild(row);
        });
        if (issues.length > 40) body.appendChild(DC.modal.hint('还有 ' + (issues.length - 40) + ' 条，先修上面这些。'));
      },
      footer: (foot) => {
        foot.appendChild(btn('知道了', 'primary', () => DC.modal.close()));
      }
    });
  }

  function sync() {
    const p = active();
    if (!p) return;
    if (DC.projects.syncSlotRegistry) DC.projects.syncSlotRegistry(p);
  }

  function applyTemplate(key) {
    const p = active();
    const pack = TEMPLATES[key];
    if (!p || !pack) return 0;
    store.pushProjectHistory(snapshotShared(p), '应用栏位模板');
    p.slotRegistry = Array.isArray(p.slotRegistry) ? p.slotRegistry : [];
    let n = 0;
    pack.slots.forEach((s, i) => {
      if (p.slotRegistry.some((x) => x.identifier === s.identifier)) return;
      p.slotRegistry.push(Object.assign({}, s, {
        id: uid(), icon: '', order: p.slotRegistry.length + i
      }));
      n++;
    });
    if (n) {
      sync();
      DC.autosave();
    }
    return n;
  }

  /* 单界面旧槽位编辑器保存后，把规则同步进项目共享栏位注册表，避免两套数据分叉 */
  function syncRule(identifier, rule) {
    const p = active();
    const id = String(identifier || '').trim();
    if (!p || !id) return;
    p.slotRegistry = Array.isArray(p.slotRegistry) ? p.slotRegistry : [];
    const cur = p.slotRegistry.find((s) => s.identifier === id);
    if (cur) {
      cur.attribute = !!rule.attribute;
      cur.skin = !!rule.skin;
      cur.limit = Array.isArray(rule.limit) ? rule.limit.filter(Boolean) : [];
    } else {
      p.slotRegistry.push({
        id: uid(), name: id, identifier: id, icon: '', w: 16, h: 16, scale: 1.55,
        attribute: !!rule.attribute, skin: !!rule.skin,
        limit: Array.isArray(rule.limit) ? rule.limit.filter(Boolean) : [],
        plugin: '通用', category: '共享', order: p.slotRegistry.length
      });
    }
    sync();
  }

  function usageOf(identifier) {
    const id = String(identifier || '');
    if (!id) return [];
    const p = active();
    if (!p) return [];
    const out = [];
    (p.order || []).forEach((docId) => {
      const d = p.docs[docId];
      if (!d) return;
      let n = 0;
      (d.comps || []).forEach((c) => {
        if (c.type === 'slot' && String(c.p && c.p.identifier || '') === id) n++;
      });
      if (d.slotConfig && d.slotConfig[id]) n++;
      if (n) out.push({ id: docId, name: d.name || '未命名', count: n });
    });
    return out;
  }

  function renameIdentifier(oldId, newId) {
    const p = active();
    if (!p || !oldId || !newId || oldId === newId) return;
    (p.order || []).forEach((docId) => {
      const d = p.docs[docId];
      if (!d) return;
      (d.comps || []).forEach((c) => {
        if (c.type === 'slot' && String(c.p && c.p.identifier || '') === oldId) c.p.identifier = newId;
      });
      if (d.slotConfig && d.slotConfig[oldId]) {
        d.slotConfig[newId] = d.slotConfig[oldId];
        delete d.slotConfig[oldId];
      }
    });
    if (p.sharedSlots && p.sharedSlots[oldId]) {
      p.sharedSlots[newId] = p.sharedSlots[oldId];
      delete p.sharedSlots[oldId];
    }
  }

  function upsert(slot) {
    const p = active();
    if (!p) return false;
    const id = String(slot.identifier || '').trim();
    if (!id) { DC.toast('栏位 identifier 不能为空', 'err'); return false; }
    p.slotRegistry = Array.isArray(p.slotRegistry) ? p.slotRegistry : [];
    const same = p.slotRegistry.find((s) => s.identifier === id && s.id !== slot.id);
    if (same) { DC.toast('栏位 identifier 已存在：' + id, 'err'); return false; }
    store.pushProjectHistory(snapshotShared(p), slot.id ? '编辑栏位' : '新建栏位');
    const cur = p.slotRegistry.find((s) => s.id === slot.id);
    if (cur) {
      const oldId = cur.identifier;
      Object.assign(cur, slot);
      cur.identifier = id;
      renameIdentifier(oldId, id);
    } else {
      p.slotRegistry.push(Object.assign({
        id: uid(), name: id, identifier: id, icon: '', w: 16, h: 16, scale: 1.55,
        attribute: true, skin: false, limit: [], plugin: '通用', category: '共享', order: p.slotRegistry.length
      }, slot, { identifier: id }));
    }
    sync();
    DC.autosave();
    return true;
  }

  function removeSlot(id) {
    const p = active();
    if (!p) return;
    const cur = (p.slotRegistry || []).find((s) => s.id === id);
    if (!cur) return;
    const used = usageOf(cur.identifier);
    if (used.length) {
      DC.toast('这个栏位正在被 ' + used.length + ' 个配置使用，先删掉组件或改 identifier', 'err');
      return;
    }
    store.pushProjectHistory(snapshotShared(p), '删除栏位');
    p.slotRegistry = p.slotRegistry.filter((s) => s.id !== id);
    if (p.sharedSlots) delete p.sharedSlots[cur.identifier];
    sync();
    DC.autosave();
  }

  function insertSlot(slot) {
    const p = active();
    const d = store.doc();
    if (!p || !d) { DC.toast('先打开一个配置文件', 'err'); return; }
    const c = store.createComp('slot', {
      x: Math.round((d.canvas.w - (slot.w || 16)) / 2),
      y: Math.round((d.canvas.h - (slot.h || 16)) / 2),
      width: slot.w || 16, height: slot.h || 16, scale: slot.scale || 1.55,
      identifier: slot.identifier
    });
    c.name = store.uniqueName((slot.name || '栏位') + '_slot');
    store.addComps([c], '插入栏位');
    sync();
    DC.autosave();
    DC.modal.close();
    try { DC.launcher.showEditor(); } catch (e) { /* ignore */ }
    DC.app.refreshAll();
    DC.toast('已插入栏位：' + slot.identifier, 'ok');
  }

  function scriptYaml(obj) {
    const src = obj && typeof obj === 'object' ? obj : DEFAULT_SCRIPT;
    const out = ['Script:'];
    Object.keys(src).forEach((k) => {
      out.push('  ' + k + ': |-');
      String(src[k]).replace(/\r\n?/g, '\n').split('\n').forEach((line) => out.push('    ' + line));
    });
    return out.join('\n');
  }

  function configText(mode) {
    const p = active();
    if (!p) return '';
    sync();
    if (p.slotRegistry && p.slotRegistry.length && DC.projects.syncSlotRegistry) DC.projects.syncSlotRegistry(p);
    const slots = DC.io.slotConfigYaml();
    let text = DC.YAML.stringify(slots, { quote: true });
    if (mode === 'complete') {
      text = text.replace(/\s+$/, '') + '\n\n' + scriptYaml(p.slotScript) + '\n';
    }
    return text;
  }

  function importText(text) {
    const p = active();
    if (!p) throw new Error('先打开项目');
    const obj = DC.YAML.parse(String(text || ''));
    if (!obj || typeof obj !== 'object') throw new Error('不是有效的 SlotConfig YAML');
    store.pushProjectHistory(snapshotShared(p), '导入 SlotConfig');
    p.slotRegistry = Array.isArray(p.slotRegistry) ? p.slotRegistry : [];
    let n = 0;
    if (obj.Script && typeof obj.Script === 'object') p.slotScript = obj.Script;
    Object.keys(obj).forEach((k) => {
      if (k === 'Script') return;
      const v = obj[k];
      if (!v || typeof v !== 'object' || Array.isArray(v)) return;
      const limit = Array.isArray(v.limit) ? v.limit.filter(Boolean) : [];
      const cur = p.slotRegistry.find((s) => s.identifier === k);
      if (cur) {
        cur.attribute = !!v.attribute;
        cur.skin = !!v.skin;
        cur.limit = limit;
      } else {
        p.slotRegistry.push({
          id: uid(), name: k, identifier: k, icon: '', w: 16, h: 16, scale: 1.55,
          attribute: !!v.attribute, skin: !!v.skin, limit, plugin: '导入', category: '导入',
          order: p.slotRegistry.length
        });
      }
      n++;
    });
    sync();
    DC.autosave();
    return n;
  }

  /* SlotConfig 的 Script 段编辑：直接编辑整段 YAML，保存时解析回对象 */
  function openScriptEditor() {
    const p = active();
    if (!p) { DC.toast('先打开项目', 'err'); return; }
    const body = (box) => {
      box.appendChild(DC.modal.hint('Script 决定 lorecontains / lore / permission / skin / emptyslot 这些限制怎么判定。改错会让所有自定义槽位失效，先备份。'));
      const ta = el('textarea', 'proj-code');
      ta.style.height = '360px';
      ta.value = scriptYaml(p.slotScript);
      box.appendChild(ta);
      const bar = el('div', 'slot-toolbar');
      bar.appendChild(btn('用内置默认', 'xs ghost', () => { ta.value = scriptYaml(null); }));
      box.appendChild(bar);
      DC.modal._scriptTa = ta;
    };
    DC.modal.open({
      title: 'SlotConfig · Script',
      wide: true,
      body,
      footer: (foot) => {
        foot.appendChild(btn('取消', '', () => DC.modal.close()));
        foot.appendChild(btn('保存 Script', 'primary', () => {
          const ta = DC.modal._scriptTa;
          const obj = DC.YAML.parse(String(ta && ta.value || ''));
          if (obj && obj.Script !== undefined && (typeof obj.Script !== 'object' || Array.isArray(obj.Script))) {
            DC.toast('Script 必须是 key: 脚本函数的映射', 'err');
            return;
          }
          store.pushProjectHistory(snapshotShared(p), '编辑 SlotConfig Script');
          p.slotScript = (obj && obj.Script && Object.keys(obj.Script).length) ? obj.Script : null;
          DC.autosave();
          DC.modal.close();
          DC.toast('Script 已保存', 'ok');
        }));
      }
    });
  }

  async function exportConfig(mode) {
    const p = active();
    if (!p) { DC.toast('先打开项目', 'err'); return; }
    // 导出前先校验规则：有错误先弹报告，确认了才继续写文件
    const issues = validateRegistry();
    const errs = issues.filter((x) => x.kind === 'err');
    if (errs.length) {
      const ok = await DC.confirm('有 ' + errs.length + ' 个规则问题，导出的 SlotConfig 游戏里可能不生效：\n\n'
        + errs.slice(0, 5).map((x) => '· ' + x.msg).join('\n')
        + (errs.length > 5 ? '\n…（点工作区「校验规则」看完整报告）' : '')
        + '\n\n仍要导出吗？', { okText: '仍要导出' });
      if (!ok) return;
    }
    if (mode === 'complete') {
      const ok = await DC.confirm('覆盖版会整文件替换服务端的 SlotConfig.yml（包括其它项目/手写的槽位和 Script）。建议先备份原文件，继续导出？', { okText: '继续导出' });
      if (!ok) return;
    }
    const text = configText(mode);
    const name = mode === 'complete' ? 'SlotConfig.yml' : 'SlotConfig-增量.yml';
    try {
      if (window.electronAPI && window.electronAPI.saveFile) {
        const r = await window.electronAPI.saveFile({
          title: mode === 'complete' ? '导出 SlotConfig（覆盖版）' : '导出 SlotConfig（增量版）',
          defaultPath: name,
          content: text,
          filters: [{ name: 'SlotConfig', extensions: ['yml', 'yaml'] }]
        });
        if (r && r.ok) DC.toast('SlotConfig 已导出：' + r.path, 'ok');
        else if (r && r.error) DC.toast('导出失败：' + r.error, 'err');
      } else {
        DC.io.download(name, new Blob([text], { type: 'text/yaml' }));
        DC.toast('SlotConfig 已导出', 'ok');
      }
    } catch (e) {
      DC.toast('导出失败：' + e.message, 'err');
    }
  }

  function importConfig() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.yml,.yaml';
    inp.onchange = async () => {
      const f = (inp.files || [])[0];
      if (!f) return;
      try {
        const n = importText(await f.text());
        DC.modal.close();
        openWorkspace();
        DC.toast('已导入 ' + n + ' 个栏位规则', 'ok');
      } catch (e) {
        DC.toast('导入失败：' + e.message, 'err');
      }
    };
    inp.click();
  }

  /* ---------------- 合并到服务端 SlotConfig ----------------
     读共享服务端现有 SlotConfig.yml（主进程白名单 IPC），与项目注册表 diff 出
     新增 / 一致 / 冲突 / 服务端独有 四类；勾选要合并的条目 → 生成合并全文预览 →
     确认后走 syncProject 的 slotConfig 通道写回（镜像共享服务端 + 自动备份 .dc-defaults）。
     Script 段默认保留服务端版本，可勾选换成项目版。测试可注入 opts.serverText。 */
  async function mergeDialog(opts) {
    const p = active();
    if (!p) { DC.toast('先打开项目', 'err'); return; }
    const h = el;  // 下面统一用短名
    const M = DC.slotsMerge;
    if (!M) { DC.toast('合并模块没有加载', 'err'); return; }
    const issues = validateRegistry();
    const errs = issues.filter((x) => x.kind === 'err');
    if (errs.length) {
      DC.toast('先修正 ' + errs.length + ' 个规则错误再合并（点「校验规则」看详情）', 'err');
      showValidation();
      return;
    }
    let serverText = opts && opts.serverText;
    if (serverText === undefined) {
      const api = window.electronAPI;
      if (!api || !api.readServerSlotConfig) { DC.toast('桌面版才能读取服务端文件', 'err'); return; }
      const r = await api.readServerSlotConfig();
      if (!r || !r.ok) { DC.toast((r && r.error) || '读不到服务端 SlotConfig.yml', 'err'); return; }
      serverText = r.text;
    }
    let serverObj = null;
    try { serverObj = DC.YAML.parse(String(serverText || '')); } catch (e) {
      DC.toast('服务端 SlotConfig.yml 解析失败：' + e.message, 'err');
      return;
    }
    if (!serverObj || typeof serverObj !== 'object') serverObj = {};
    const serverScript = (serverObj.Script && typeof serverObj.Script === 'object' && !Array.isArray(serverObj.Script))
      ? serverObj.Script : null;
    sync();
    const projSlots = (p.slotRegistry || []).map((s) => ({
      identifier: s.identifier, limit: s.limit, attribute: s.attribute, skin: s.skin
    }));
    // Script 段不是槽位规则，从 diff/合并里剥掉（单独走「保留服务端/换项目版」）
    const serverSlotsOnly = Object.assign({}, serverObj);
    delete serverSlotsOnly.Script;
    const d = M.diffSlots(serverSlotsOnly, projSlots);
    const state = { sel: new Set(), replaceScript: false };

    const limitBrief = (e) => {
      const n = (e && e.limit || []).length;
      return n ? n + ' 条规则' + (e.skin ? ' · 皮肤' : '') + (e.attribute ? ' · 属性' : '') : '无规则';
    };
    const mkRow = (id, tag, tagCls, brief, checked, disabled) => {
      const row = h('div', 'sm-row');
      const ck = h('input'); ck.type = 'checkbox';
      ck.checked = !!checked; ck.disabled = !!disabled;
      if (!disabled) ck.onchange = () => {
        if (ck.checked) state.sel.add(id); else state.sel.delete(id);
        paintPreview();
      };
      row.appendChild(ck);
      const tg = h('span', 'sm-tag ' + tagCls, tag);
      row.appendChild(tg);
      row.appendChild(h('b', null, id));
      row.appendChild(h('span', 'sm-brief', brief));
      return row;
    };

    const list = h('div', 'sm-list');
    if (!d.added.length && !d.conflict.length && !d.same.length && !d.serverOnly.length) {
      list.appendChild(h('div', 'code-note', '服务端还没有任何槽位规则，全部条目都会作为新增合并。'));
    }
    d.added.forEach((id) => { state.sel.add(id); list.appendChild(mkRow(id, '新增', 'sm-add', limitBrief(d.projMap[id]), true)); });
    d.conflict.forEach((id) => {
      state.sel.add(id);
      list.appendChild(mkRow(id, '覆盖', 'sm-cf', '项目 ' + limitBrief(d.projMap[id]) + ' ⇄ 服务端 ' + limitBrief(d.serverMap[id]), true));
    });
    d.same.forEach((id) => list.appendChild(mkRow(id, '一致', 'sm-ok', limitBrief(d.projMap[id]), false, true)));
    d.serverOnly.forEach((id) => list.appendChild(mkRow(id, '服务端独有', 'sm-so', limitBrief(d.serverMap[id]) + ' · 原样保留', false, true)));
    if (!d.added.length && !d.conflict.length) {
      list.appendChild(h('div', 'code-note', '没有需要合并的条目（项目注册的规则服务端都已经有了）。'));
    }

    const pre = h('pre', 'rel-deploy sm-preview');
    const scriptChk = h('input'); scriptChk.type = 'checkbox';
    scriptChk.checked = false;
    scriptChk.onchange = () => { state.replaceScript = scriptChk.checked; paintPreview(); };
    const scriptLab = h('label', 'chk');
    scriptLab.appendChild(scriptChk);
    scriptLab.appendChild(document.createTextNode(' Script 段用项目版替换' + (serverScript ? '（默认保留服务端版本）' : '（服务端原本没有 Script）')));

    function paintPreview() {
      const merged = M.mergeSlots(serverSlotsOnly, projSlots, Array.from(state.sel));
      let text = DC.YAML.stringify(merged, { quote: true });
      const script = state.replaceScript ? p.slotScript : serverScript;
      if (script && Object.keys(script).length) {
        text = text.replace(/\s+$/, '') + '\n\n' + scriptYaml(script) + '\n';
      }
      pre.textContent = text || '（合并结果为空——没有勾选任何条目，且服务端没有规则）';
    }

    DC.modal.open({
      title: '合并到服务端 SlotConfig · 新增 ' + d.added.length + ' / 冲突 ' + d.conflict.length
        + ' / 一致 ' + d.same.length + ' / 服务端独有 ' + d.serverOnly.length,
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('服务端已有的手写规则不会被覆盖（不在勾选集内的原样保留）。确认后合并结果会同时写入项目配置与共享服务端（自动备份原文件）。'));
        body.appendChild(list);
        body.appendChild(scriptLab);
        body.appendChild(h('div', 'sm-ptitle', '合并后全文预览'));
        body.appendChild(pre);
        paintPreview();
      },
      footer: (foot) => {
        const cancel = h('button', 'btn sm', '取消');
        cancel.onclick = () => DC.modal.close();
        const go = h('button', 'btn sm primary', '合并写入');
        go.onclick = async () => {
          const merged = M.mergeSlots(serverSlotsOnly, projSlots, Array.from(state.sel));
          let text = DC.YAML.stringify(merged, { quote: true });
          const script = state.replaceScript ? p.slotScript : serverScript;
          if (script && Object.keys(script).length) {
            text = text.replace(/\s+$/, '') + '\n\n' + scriptYaml(script) + '\n';
          }
          const api = window.electronAPI;
          if (!api || !api.syncProject) { DC.toast('桌面版才能写回服务端文件', 'err'); return; }
          try {
            const r = await api.syncProject(p.id, { projectId: p.id, slotConfig: text });
            if (r && r.ok) {
              DC.modal.close();
              DC.toast('已合并写入：服务端与项目配置已更新（未自动 reload）', 'ok');
            } else {
              DC.toast('合并写入失败：' + ((r && r.error) || '未知错误'), 'err');
            }
          } catch (e) {
            DC.toast('合并写入失败：' + e.message, 'err');
          }
        };
        foot.appendChild(cancel);
        foot.appendChild(go);
      }
    });
  }

  function slotRow(s, p) {
    const r = el('div', 'slot-row');
    const thumb = el('div', 'slot-thumb');
    const icon = s.icon && DC.assets ? DC.assets.get(s.icon) : null;
    if (icon && icon.dataUrl) {
      const img = el('img');
      img.src = icon.dataUrl;
      img.alt = s.name;
      thumb.appendChild(img);
    } else {
      thumb.textContent = String(s.name || '?').slice(0, 1);
    }
    r.appendChild(thumb);
    const info = el('div', 'slot-info');
    info.appendChild(el('b', null, s.name || s.identifier));
    info.appendChild(el('span', 'slot-id', s.identifier));
    info.appendChild(el('span', 'slot-meta',
      (s.plugin || '通用') + ' · ' + (s.w || 16) + '×' + (s.h || 16)
      + ' · ' + (s.attribute ? '属性' : '普通') + (s.skin ? ' · 时装' : '')));
    const limit = (s.limit || []).join('、');
    if (limit) info.appendChild(el('span', 'slot-limit', 'limit: ' + limit));
    const used = usageOf(s.identifier);
    info.appendChild(el('span', 'slot-use', used.length ? '被 ' + used.length + ' 个配置使用' : '未被配置引用'));
    r.appendChild(info);
    const acts = el('div', 'slot-acts');
    acts.appendChild(btn('编辑', 'xs', () => editDialog(s)));
    acts.appendChild(btn('插入当前界面', 'xs', () => insertSlot(s)));
    acts.appendChild(btn('删除', 'xs ghost', async () => {
      const ok = await DC.confirm('删除栏位「' + (s.name || s.identifier) + '」？\n\n只删除栏位注册表里的定义，不会删除界面里已有的槽位组件。', { danger: true, okText: '删除' });
      if (!ok) return;
      removeSlot(s.id);
      DC.modal.close();
      openWorkspace();
    }));
    r.appendChild(acts);
    return r;
  }

  function openWorkspace() {
    const p = active();
    if (!p) { DC.toast('先打开一个项目', 'err'); return; }
    sync();
    const list = registry();
    DC.modal.open({
      title: '额外栏位 · ' + (p.name || '项目'),
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('栏位属于项目共享层，所有子项目共用。改 identifier 会同步修改引用它的槽位组件和 SlotConfig；点「部署到测试服」会把完整 SlotConfig.yml 写入服务端 plugins/DragonCore/（覆盖前自动备份）。'));
        const bar = el('div', 'slot-toolbar');
        bar.appendChild(btn('AP 模板', 'xs', () => {
          const n = applyTemplate('ap');
          DC.modal.close(); openWorkspace();
          DC.toast(n ? '已加入 ' + n + ' 个 AP 栏位' : 'AP 栏位已存在', 'ok');
        }));
        bar.appendChild(btn('SX 模板', 'xs', () => {
          const n = applyTemplate('sx');
          DC.modal.close(); openWorkspace();
          DC.toast(n ? '已加入 ' + n + ' 个 SX 栏位' : 'SX 栏位已存在', 'ok');
        }));
        bar.appendChild(btn('MM 模板', 'xs', () => {
          const n = applyTemplate('mm');
          DC.modal.close(); openWorkspace();
          DC.toast(n ? '已加入 ' + n + ' 个 MM 栏位' : 'MM 栏位已存在', 'ok');
        }));
        bar.appendChild(btn('＋ 新建栏位', 'xs primary', () => editDialog(null)));
        bar.appendChild(btn('导入 SlotConfig', 'xs ghost', importConfig));
        bar.appendChild(btn('合并到服务端', 'xs ghost', () => mergeDialog()));
        bar.appendChild(btn('校验规则', 'xs ghost', showValidation));
        bar.appendChild(btn('Script 编辑', 'xs ghost', openScriptEditor));
        bar.appendChild(btn('部署到测试服', 'xs ghost', async () => {
          if (!window.electronAPI || !window.electronAPI.runtime || !DC.runtime || !DC.runtime.deploy) {
            DC.toast('桌面版才能部署到测试服', 'err');
            return;
          }
          DC.modal.close();
          await DC.runtime.deploy();
        }));
        bar.appendChild(btn('导出覆盖版', 'xs', () => exportConfig('complete')));
        bar.appendChild(btn('导出增量版', 'xs ghost', () => exportConfig('merge')));
        body.appendChild(bar);

        if (!list.length) {
          const empty = el('div', 'slot-empty');
          empty.appendChild(el('b', null, '还没有栏位'));
          empty.appendChild(el('span', null, '点上面的 AP / SX / MM 模板一键加入，或新建栏位。'));
          body.appendChild(empty);
          return;
        }
        const table = el('div', 'slot-table');
        list.forEach((s) => table.appendChild(slotRow(s, p)));
        body.appendChild(table);
        body.appendChild(el('div', 'slot-footer-note', '「部署到测试服」或启动测试时，会把额外栏位合并进 SlotConfig.yml，写入服务端 plugins/DragonCore/SlotConfig.yml；增量版只含栏位规则，适合手动合并。'));
      }
    });
  }

  function editDialog(slot) {
    const isNew = !slot;
    const s = slot || {
      id: '', name: '', identifier: '', icon: '', w: 16, h: 16, scale: 1.55,
      attribute: true, skin: false, limit: [], plugin: '通用', category: '共享'
    };
    const fields = {};
    const body = (box) => {
      box.appendChild(DC.modal.hint('identifier 是 SlotConfig 的键名，也是槽位组件里填的名字；改名会自动同步所有引用。'));
      const row = (label, input) => {
        const r = el('div', 'kv');
        r.appendChild(Object.assign(el('label', null, label)));
        r.appendChild(input);
        box.appendChild(r);
        return input;
      };
      fields.name = row('显示名', Object.assign(el('input', 'proj-inp'), { value: s.name || '' }));
      fields.identifier = row('identifier', Object.assign(el('input', 'proj-inp'), { value: s.identifier || '' }));
      const plugin = el('select', 'select sm');
      ['通用', 'AP', 'SX', 'MM'].forEach((k) => {
        const o = el('option', null, k); o.value = k; plugin.appendChild(o);
      });
      plugin.value = s.plugin || '通用';
      fields.plugin = row('插件', plugin);
      fields.category = row('分类', Object.assign(el('input', 'proj-inp'), { value: s.category || '' }));
      fields.icon = row('图标素材路径', Object.assign(el('input', 'proj-inp'), { value: s.icon || '', placeholder: 'bag/图标.png（可留空）' }));
      const size = el('div', 'slot-size-row');
      const wn = el('input', 'proj-inp sm'); wn.type = 'number'; wn.value = s.w || 16; wn.min = '1';
      const hn = el('input', 'proj-inp sm'); hn.type = 'number'; hn.value = s.h || 16; hn.min = '1';
      const sc = el('input', 'proj-inp sm'); sc.type = 'number'; sc.step = '0.05'; sc.value = s.scale || 1.55;
      size.appendChild(wn); size.appendChild(el('span', 'slot-x', '×')); size.appendChild(hn); size.appendChild(el('span', 'slot-x', 'scale')); size.appendChild(sc);
      fields.w = wn; fields.h = hn; fields.scale = sc;
      row('尺寸 / 缩放', size);
      const flags = el('div', 'slot-flags');
      const ca = el('input'); ca.type = 'checkbox'; ca.checked = !!s.attribute;
      const cs = el('input'); cs.type = 'checkbox'; cs.checked = !!s.skin;
      const la = el('label', 'slot-check'); la.appendChild(ca); la.appendChild(el('span', null, '属性兼容 attribute'));
      const ls = el('label', 'slot-check'); ls.appendChild(cs); ls.appendChild(el('span', null, '时装兼容 skin'));
      flags.appendChild(la); flags.appendChild(ls);
      fields.attribute = ca; fields.skin = cs;
      row('兼容', flags);
      const limit = el('textarea', 'proj-code');
      limit.placeholder = '一行一条，例如：lore|项链 / permission|essentials.use';
      limit.value = (s.limit || []).join('\n');
      fields.limit = limit;
      row('limit 规则', limit);
    };
    DC.modal.open({
      title: isNew ? '新建栏位' : '编辑栏位',
      wide: true,
      body,
      footer: (foot) => {
        foot.appendChild(btn('取消', '', () => { DC.modal.close(); openWorkspace(); }));
        foot.appendChild(btn('保存', 'primary', () => {
          const id = String(fields.identifier.value || '').trim();
          if (!id) { DC.toast('identifier 不能为空', 'err'); return; }
          if (/[\s:'"\\]/.test(id)) { DC.toast('identifier 不能含空格、冒号、引号或反斜杠', 'err'); return; }
          const data = {
            id: s.id || '',
            name: String(fields.name.value || '').trim() || id,
            identifier: id,
            plugin: fields.plugin.value,
            category: String(fields.category.value || '').trim(),
            icon: String(fields.icon.value || '').trim(),
            w: Math.max(1, Number(fields.w.value) || 16),
            h: Math.max(1, Number(fields.h.value) || 16),
            scale: Number(fields.scale.value) || 1.55,
            attribute: fields.attribute.checked,
            skin: fields.skin.checked,
            limit: String(fields.limit.value || '').split('\n').map((x) => x.trim()).filter(Boolean)
          };
          if (!upsert(data)) return;
          DC.modal.close();
          openWorkspace();
          DC.toast(isNew ? '栏位已创建' : '栏位已保存', 'ok');
        }));
      }
    });
  }

  DC.slots = {
    TEMPLATES, DEFAULT_SCRIPT, registry, applyTemplate, upsert, removeSlot,
    usageOf, syncRule, insertSlot, openWorkspace, editDialog, openScriptEditor, configText, exportConfig, importText, importConfig, scriptYaml,
    validateRegistry, LIMIT_PREFIXES, mergeDialog
  };
})();
