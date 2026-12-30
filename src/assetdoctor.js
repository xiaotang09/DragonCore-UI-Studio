/* ===========================================================
   assetdoctor.js — v1.0.0 素材医生：重复贴图检测 / 未使用素材清理
   只读分析后由用户勾选确认；删除沿用 DC.assets.remove
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});

  function docRefs() {
    const paths = new Set();
    try {
      (DC.store.docList() || []).forEach((d) => {
        if (!d) return;
        ['bgAsset', 'refAsset'].forEach((k) => { if (typeof d[k] === 'string' && d[k].trim()) paths.add(d[k].trim()); });
        (d.comps || []).forEach((c) => {
          ['texture', 'textureHovered', 'font', 'bgAsset', 'refAsset'].forEach((k) => {
            const v = c && c.p && c.p[k];
            if (typeof v === 'string' && v.trim() && !(DC.assets && DC.assets.isColor && DC.assets.isColor(v)) && !/方法\s*\./.test(v)) paths.add(v.trim());
          });
        });
      });
    } catch (e) { /* ignore */ }
    return paths;
  }

  function analyze() {
    const all = DC.assets && DC.assets.list ? DC.assets.list() : [];
    const used = docRefs();
    const unused = [];
    const groups = new Map();
    all.forEach((a) => { if (!used.has(a.path)) unused.push(a); });
    let dupes = [];
    if (DC.assets && typeof DC.assets.duplicates === 'function') {
      try { dupes = DC.assets.duplicates(undefined) || []; } catch (e) { dupes = []; }
    } else {
      all.forEach((a) => {
        const url = String(a.dataUrl || '');
        const key = url.length + '|' + url.slice(0, 160) + '|' + url.slice(-120);
        if (!key || !url) return;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(a);
      });
      dupes = Array.from(groups.values()).filter((g) => g.length > 1);
    }
    const missing = DC.assets && DC.assets.missingAssets ? DC.assets.missingAssets() : [];
    return { all, used, unused, dupes, missing };
  }

  function openDialog() {
    if (!DC.assets || !DC.assets.list) { DC.toast('素材模块未加载', 'err'); return; }
    const info = analyze();
    DC.modal.open({
      title: '素材医生',
      wide: true,
      body: (body) => {
        const sum = document.createElement('div');
        sum.className = 'ui-doctor-sum';
        sum.innerHTML = '';
        [['项目素材', info.all.length], ['被界面引用', info.used.size], ['未使用', info.unused.length], ['重复组', info.dupes.length]].forEach(([k, v]) => {
          const it = document.createElement('div');
          it.className = 'ui-doctor-stat';
          const b = document.createElement('b'); b.textContent = String(v);
          const s = document.createElement('span'); s.textContent = k;
          it.appendChild(b); it.appendChild(s);
          sum.appendChild(it);
        });
        body.appendChild(sum);
        body.appendChild(DC.modal.hint('未使用 = 没有任何界面引用该路径；重复 = 内容完全相同的贴图。删除前请确认未被脚本字符串拼接引用。'));

        const mkList = (title, items, formatter) => {
          const box = document.createElement('div');
          box.className = 'ui-doctor-box';
          const h = document.createElement('b');
          h.textContent = title;
          box.appendChild(h);
          if (!items.length) {
            const p = document.createElement('div');
            p.className = 'hint';
            p.textContent = '没有';
            box.appendChild(p);
            return box;
          }
          items.forEach((it) => box.appendChild(formatter(it)));
          return box;
        };

        body.appendChild(mkList('重复贴图（保留每组第一个，其余可删除）', info.dupes, (g) => {
          const row = document.createElement('div');
          row.className = 'ui-doctor-row';
          const txt = document.createElement('span');
          txt.textContent = g.map((a) => a.path).join('  =  ');
          row.appendChild(txt);
          const del = document.createElement('button');
          del.className = 'btn xs';
          del.textContent = '删除重复 ' + (g.length - 1) + ' 个';
          del.onclick = async () => {
          const dupPaths = g.slice(1).map((a) => a.path);
          const yes = await DC.confirm('保留「' + g[0].path + '」，合并其余 ' + dupPaths.length + ' 个重复素材：\n' + dupPaths.join('\n') + '\n\n所有引用会先自动重链到保留项，再移除重复项（重链会进入撤销历史）。', { okText: '合并重复' });
          if (!yes) return;
          try {
            const res = await DC.assets.mergeDuplicates(dupPaths, g[0].path);
            DC.modal.close();
            DC.toast('已合并 ' + res.removed + ' 个重复素材，重链 ' + res.references_rewritten + ' 处引用', 'ok');
          } catch (e) { DC.toast('合并失败：' + ((e && e.message) || e), 'err'); }
          };
          row.appendChild(del);
          return row;
        }));

        body.appendChild(mkList('未被任何界面引用（' + info.unused.length + '）', info.unused.slice(0, 80), (a) => {
          const row = document.createElement('div');
          row.className = 'ui-doctor-row';
          const txt = document.createElement('span');
          txt.textContent = a.path + ' · ' + (a.font ? '字体' : ((a.w || '?') + '×' + (a.h || '?')));
          row.appendChild(txt);
          return row;
        }));

        const clear = document.createElement('button');
        clear.className = 'btn sm';
        clear.textContent = '清理未使用素材（' + info.unused.length + '）';
        clear.disabled = !info.unused.length;
        clear.onclick = async () => {
          const paths = info.unused.map((a) => a.path);
          const yes = await DC.confirm('把 ' + paths.length + ' 个未被引用的素材移入回收站？\n' + paths.slice(0, 12).join('\n') + (paths.length > 12 ? '\n…' : '') + '\n\n可在「素材工作台 → 回收站」恢复，也可在素材工作台点击「撤销上次素材操作」。', { danger: true, okText: '移入回收站' });
          if (!yes) return;
          const n = await DC.assets.trashMany(paths);
          DC.modal.close();
          DC.toast('已把 ' + n + ' 个未使用素材移入回收站', 'ok');
        };
        body.appendChild(clear);
      }
    });
  }

  DC.assetDoctor = { analyze, openDialog };
})();
