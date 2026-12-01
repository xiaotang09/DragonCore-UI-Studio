/* suite：簇2 同步差异预览 — buildSyncDetail 对齐 / lineDiff 行级对比 / 弹窗冒烟 */
window.DC_TEST.suite('同步差异预览', async (t) => {
  const { ok, DC } = t;
  const enc = new TextEncoder();

  /* ---------- lineDiff：增/删/上下文 ---------- */
  const d1 = DC.runtime.lineDiff('第一行\n共同行\n旧值', '第一行\n共同行\n新值');
  ok('diff · 变更行成对出现', d1.some((l) => l.t === 'del' && l.s === '旧值') && d1.some((l) => l.t === 'add' && l.s === '新值'),
    JSON.stringify(d1));
  ok('diff · 未变行是上下文', d1.filter((l) => l.t === 'ctx').length === 2, JSON.stringify(d1));
  const d2 = DC.runtime.lineDiff('same\nlines', 'same\nlines');
  ok('diff · 完全相同全是上下文', d2.length === 2 && d2.every((l) => l.t === 'ctx'), JSON.stringify(d2));
  const d3 = DC.runtime.lineDiff('', '新文件\n内容');
  ok('diff · 旧空全为新增', d3.length === 2 && d3.every((l) => l.t === 'add'), JSON.stringify(d3));
  // 超大文件退化：不抛错且返回 del+add
  const bigA = Array(600).fill('a').join('\n');
  const bigB = Array(600).fill('b').join('\n');
  const d4 = DC.runtime.lineDiff(bigA, bigB);
  ok('diff · 超大文件退化不炸', d4.length === 1200 && d4[0].t === 'del' && d4[600].t === 'add', String(d4.length));

  /* ---------- buildSyncDetail：主进程返回值与 payload 对齐 ---------- */
  const r = {
    at: 1234, mirrored: true,
    written: 1, removed: 1, skipped: 2,
    files: { written: ['界面A.yml'], removed: ['旧界面.yml'], skipped: 2 },
    olds: { '界面A.yml': '旧文本' },
    failed: [{ name: '失败.yml', error: '文件占用' }],
    textures: { failed: [{ rel: 'bag/图标.png', error: '目录不可写' }] }
  };
  const payload = { gui: [{ name: '界面A.yml', data: enc.encode('新文本') }] };
  const det = DC.runtime.buildSyncDetail(r, payload);
  ok('detail · written 与 removed 归位', det.written.length === 1 && det.removed[0] === '旧界面.yml' && det.skipped === 2,
    JSON.stringify(det));
  ok('detail · before/after 对齐中文', det.diffs['界面A.yml'] && det.diffs['界面A.yml'].before === '旧文本'
    && det.diffs['界面A.yml'].after === '新文本', JSON.stringify(det.diffs));
  ok('detail · Gui 与材质失败合并', det.failed.length === 2 && det.failed[0].name === '失败.yml'
    && det.failed[1].rel === 'bag/图标.png', JSON.stringify(det.failed));
  // 主进程没回传旧内容（如超 20 份截断）时不生成 diff，不报错
  const det2 = DC.runtime.buildSyncDetail({ files: { written: ['x.yml'], removed: [], skipped: 0 } }, { gui: [] });
  ok('detail · 缺旧内容不报错', det2.written.length === 1 && !det2.diffs['x.yml'] && det2.failed.length === 0, JSON.stringify(det2));

  /* ---------- 弹窗冒烟：写入/删除分组 + 查看差异展开 ---------- */
  DC.runtime.state.syncDetail = det;
  DC.runtime.openSyncDiff();
  const modal = document.querySelector('.modal-root .modal');
  ok('弹窗 · 打开含「本次同步」标题', !!modal && modal.textContent.indexOf('本次同步') >= 0,
    modal ? modal.querySelector('h4,h3,b')?.textContent : 'none');
  ok('弹窗 · 写入与删除分组都在', !!modal && modal.textContent.indexOf('写入（1）') >= 0 && modal.textContent.indexOf('删除（1）') >= 0);
  ok('弹窗 · 失败清单与原因可见', !!modal && modal.textContent.indexOf('失败（2）') >= 0
    && modal.textContent.indexOf('文件占用') >= 0 && modal.textContent.indexOf('目录不可写') >= 0);
  const diffBtn = Array.from(modal.querySelectorAll('button')).find((b) => b.textContent === '查看差异');
  ok('弹窗 · 有查看差异按钮', !!diffBtn);
  if (diffBtn) {
    diffBtn.click();
    const addLine = modal.querySelector('.sd-diff .sd-line.add');
    const delLine = modal.querySelector('.sd-diff .sd-line.del');
    ok('弹窗 · 展开后行级增删高亮', !!addLine && addLine.textContent.indexOf('新文本') >= 0
      && !!delLine && delLine.textContent.indexOf('旧文本') >= 0,
      (addLine ? addLine.textContent : 'none') + '/' + (delLine ? delLine.textContent : 'none'));
  }
  DC.modal.close();
  await new Promise((res) => setTimeout(res, 60)); // DC.modal 关闭动画间隔 ≥40ms
  // 无记录时 toast 报错不弹窗
  DC.runtime.state.syncDetail = null;
  DC.runtime.openSyncDiff();
  await new Promise((res) => setTimeout(res, 60));
  ok('弹窗 · 无记录不崩', true);

  /* ---------- 簇13 控制台：收藏 chips + 历史搜索弹窗 ---------- */
  localStorage.setItem('dc.runtime.cmdFavs', '[]');
  localStorage.setItem('dc.runtime.cmdHistory', JSON.stringify(['core reload', 'stop', 'core opengui Steve 背包']));
  DC.runtime.loadCmdHistory();
  ok('控制台 · 收藏切换与持久化', DC.runtime.toggleCmdFav('core reload') === true
    && DC.runtime.isCmdFav('core reload')
    && JSON.parse(localStorage.getItem('dc.runtime.cmdFavs')).indexOf('core reload') === 0);
  DC.runtime.openCmdHistory();
  const cm = document.querySelector('.modal-root .modal');
  ok('控制台 · 历史弹窗含收藏标记', !!cm && cm.textContent.indexOf('指令历史') >= 0 && cm.textContent.indexOf('core opengui Steve 背包') >= 0);
  const qInp = cm ? cm.querySelector('input') : null;
  if (qInp) {
    qInp.value = 'opengui';
    qInp.oninput();
    ok('控制台 · 搜索过滤', cm.textContent.indexOf('core opengui Steve 背包') >= 0 && cm.textContent.indexOf('core reload') < 0);
    qInp.value = 'zzz不存在';
    qInp.oninput();
    ok('控制台 · 无匹配提示', cm.textContent.indexOf('没有匹配的历史指令') >= 0);
    qInp.value = '';
    qInp.oninput();
  }
  DC.modal.close();
  await new Promise((res) => setTimeout(res, 60));
  DC.runtime.toggleCmdFav('core reload');
  localStorage.removeItem('dc.runtime.cmdFavs');
  localStorage.removeItem('dc.runtime.cmdHistory');
});
