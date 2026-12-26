'use strict';
/* ===========================================================
   lib/mcp/visual.js — 主进程抓帧服务
   对编辑器窗口执行 capturePage，处理最小化/不可见窗口并还原原状态
   =========================================================== */

function createVisualService(opts) {
  const getWindow = (opts && opts.getWindow) || (() => null);
  const log = (opts && opts.log) || (() => {});
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function roundRect(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const x = Math.round(Number(raw.x) || 0);
    const y = Math.round(Number(raw.y) || 0);
    const width = Math.round(Number(raw.width) || 0);
    const height = Math.round(Number(raw.height) || 0);
    if (!(width > 0) || !(height > 0)) return null;
    return { x: Math.max(0, x), y: Math.max(0, y), width: Math.max(1, width), height: Math.max(1, height) };
  }

  async function grab(win, rect, full) {
    if (full || !rect) return win.webContents.capturePage();
    return win.webContents.capturePage(rect);
  }

  async function capture(payload) {
    const win = getWindow();
    if (!win || win.isDestroyed()) return { ok: false, error: '编辑器窗口不存在' };
    const p = payload && typeof payload === 'object' ? payload : {};
    const rect = roundRect(p.rect);
    const full = !!p.full || !rect;
    let wasMinimized = false;
    let wasHidden = false;
    try {
      if (win.isMinimized()) {
        wasMinimized = true;
        win.restore();
        win.showInactive();
        await sleep(260);
      } else if (!win.isVisible()) {
        wasHidden = true;
        win.showInactive();
        await sleep(180);
      }
      let img = await grab(win, rect, full);
      if (!img || img.isEmpty()) {
        await sleep(100);
        img = await grab(win, rect, full);
      }
      if (!img || img.isEmpty()) {
        return { ok: false, error: '抓帧返回空画面（请确认编辑器窗口未最小化且界面可见）' };
      }
      const png = img.toPNG();
      if (!png || !png.length) return { ok: false, error: '抓帧编码失败' };
      let size = { width: 0, height: 0 };
      try { size = img.getSize(); } catch (e) { /* ignore */ }
      return {
        ok: true,
        base64: png.toString('base64'),
        mimeType: 'image/png',
        bytes: png.length,
        width: size.width || (rect ? rect.width : 0),
        height: size.height || (rect ? rect.height : 0),
        capturedAt: Date.now(),
        recoveredWindow: wasMinimized || wasHidden || undefined
      };
    } catch (e) {
      log('mcp visual capture error: ' + ((e && e.message) || e));
      return { ok: false, error: '抓帧失败：' + ((e && e.message) || String(e)) };
    } finally {
      if (wasMinimized) { try { win.minimize(); } catch (e) { /* ignore */ } }
      else if (wasHidden) { try { win.hide(); } catch (e) { /* ignore */ } }
    }
  }

  return { capture };
}

module.exports = { createVisualService };
