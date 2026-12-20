/* ===========================================================
   compress-worker.js — v1.0.0 E-05
   在 Worker 线程里把文本 gzip（项目快照 / 文件历史），避免大项目阻塞主线程
   =========================================================== */
self.onmessage = async (e) => {
  const d = e.data || {};
  try {
    if (typeof CompressionStream === 'undefined') {
      self.postMessage({ id: d.id, error: 'no-compress' });
      return;
    }
    const st = new Blob([String(d.text === undefined ? '' : d.text)]).stream().pipeThrough(new CompressionStream('gzip'));
    const buf = await new Response(st).arrayBuffer();
    self.postMessage({ id: d.id, buffer: buf }, [buf]);
  } catch (err) {
    self.postMessage({ id: d.id, error: String((err && err.message) || err) });
  }
};
