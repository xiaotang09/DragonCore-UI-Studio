/* ===========================================================
   lazy.js — v1.0.0 非首屏模块按需加载
   生产页(index.html)不直接加载低频模块；首次用到时注入 <script> 并缓存 Promise。
   测试页(selftest.html)仍全量加载，DC.require 发现已存在则直接 resolve。
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});
  const MAP = {
    mockup: { src: 'src/mockup.js', global: 'mockup' },
    favorites: { src: 'src/favorites.js', global: 'favorites' },
    samples: { src: 'src/samples.js', global: 'samples' }
  };
  const pending = {};
  DC.require = function (name) {
    const m = MAP[name];
    if (!m) return Promise.resolve(null);
    if (DC[m.global]) return Promise.resolve(DC[m.global]);
    if (pending[name]) return pending[name];
    pending[name] = new Promise((resolve, reject) => {
      // 相对当前页面解析（index.html 位于根目录；file:// 与 http:// 均可）
      const s = document.createElement('script');
      s.src = m.src;
      s.async = true;
      s.dataset.lazy = name;
      s.onload = () => {
        delete pending[name];
        if (DC[m.global]) resolve(DC[m.global]);
        else reject(new Error('模块加载后未注册：' + name));
      };
      s.onerror = () => {
        delete pending[name];
        reject(new Error('模块加载失败：' + name));
      };
      (document.head || document.documentElement).appendChild(s);
    });
    return pending[name];
  };
  DC.lazyNames = () => Object.keys(MAP);
})();
