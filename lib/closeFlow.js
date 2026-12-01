/* ===========================================================
   lib/closeFlow.js — 关窗前保存握手状态机（CJS 共享模块）
   只依赖注入的窗口、消息、对话框与定时器，不直接依赖 Electron。
   =========================================================== */
const DEFAULT_TIMEOUT_MS = 15000;

function createCloseFlow(options) {
  const opt = options || {};
  const getWindow = opt.getWindow || (() => null);
  const sendFlushSave = opt.sendFlushSave || (() => {});
  const promptSaveTimeout = opt.showSaveTimeout || (() => 1);
  const setTimer = opt.setTimeout || setTimeout;
  const clearTimer = opt.clearTimeout || clearTimeout;
  const timeoutMs = opt.timeoutMs == null ? DEFAULT_TIMEOUT_MS : opt.timeoutMs;
  let allowClose = !!opt.allowClose;
  let closeRequested = false;
  let closeTimer = 0;
  let receiptTimer = 0;

  function liveWindow() {
    const w = getWindow();
    return w && !w.isDestroyed() ? w : null;
  }

  function clearCloseTimer() {
    if (!closeTimer) return;
    clearTimer(closeTimer);
    closeTimer = 0;
  }

  function closeWindow() {
    const w = liveWindow();
    if (!w) return;
    try { w.close(); } catch (e) { /* 窗口已关闭时无需再处理 */ }
  }

  /* 返回 true 表示放行本次 close 事件，false 表示已阻止 */
  function handleClose(event) {
    if (allowClose) return true;
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (closeRequested) return false;

    closeRequested = true;
    sendFlushSave();
    clearCloseTimer();
    closeTimer = setTimer(() => {
      closeTimer = 0;
      const w = liveWindow();
      if (!w) return;
      let choice;
      try { choice = promptSaveTimeout(w); } catch (err) { choice = 1; }
      if (choice === 0) {
        // 重试会再次触发 close，重新开始一轮保存握手
        closeRequested = false;
        closeWindow();
      } else if (choice === 2) {
        allowClose = true;
        closeRequested = false;
        closeWindow();
      } else {
        closeRequested = false;
        clearCloseTimer();
      }
    }, timeoutMs);
    return false;
  }

  /* 渲染层保存回执；重复或未请求时的回执不触发关窗 */
  function handleFlushDone() {
    if (!closeRequested) return false;
    allowClose = true;
    closeRequested = false;
    clearCloseTimer();
    clearTimer(receiptTimer);
    receiptTimer = setTimer(() => {
      receiptTimer = 0;
      closeWindow();
    }, 0);
    return true;
  }

  function reset(nextAllowClose) {
    clearCloseTimer();
    if (receiptTimer) {
      clearTimer(receiptTimer);
      receiptTimer = 0;
    }
    allowClose = !!nextAllowClose;
    closeRequested = false;
  }

  function cleanup() {
    clearCloseTimer();
    if (receiptTimer) {
      clearTimer(receiptTimer);
      receiptTimer = 0;
    }
  }

  return {
    handleClose, handleFlushDone, reset, cleanup,
    isCloseAllowed: () => allowClose,
    isCloseRequested: () => closeRequested
  };
}

module.exports = { DEFAULT_TIMEOUT_MS, createCloseFlow };
