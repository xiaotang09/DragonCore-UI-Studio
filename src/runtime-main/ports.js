/* ===========================================================
   runtime-main/ports.js — 本机端口探测（不依赖 Electron）
   =========================================================== */
'use strict';
const net = require('net');

function tryListen(port, host) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      try { srv.close(); } catch (e) { /* ignore */ }
      resolve(ok);
    };
    srv.once('error', () => finish(false));
    srv.once('listening', () => finish(true));
    try {
      srv.listen({ port, host, exclusive: true });
    } catch (e) { finish(false); }
    setTimeout(() => finish(false), 900);
  });
}

async function isPortFree(port, host) {
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1 || p > 65535) return false;
  return tryListen(p, host || '127.0.0.1');
}

async function findFreePort(start, end, host) {
  const a = Math.max(1, Number(start) || 25565);
  const b = Math.min(65535, Number(end) || (a + 40));
  for (let p = a; p <= b; p++) {
    if (await isPortFree(p, host)) return p;
  }
  return 0;
}

module.exports = { isPortFree, findFreePort };
