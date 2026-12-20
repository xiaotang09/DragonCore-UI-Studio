/* ===========================================================
   inspector-color.js — HSV 调色盘与颜色换算（v1.0.0 从 inspector.js 拆出）
   =========================================================== */
(function () {
  const DC = window.DC;
  const h = (tag, cls, txt) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  };
  const COLOR_SWATCHES = [
    ['白', '#FFFFFF'], ['黑', '#000000'], ['深灰', '#555555'], ['灰', '#AAAAAA'],
    ['红', '#FF5555'], ['深红', '#AA0000'], ['金', '#FFAA00'], ['黄', '#FFFF55'],
    ['绿', '#55FF55'], ['深绿', '#00AA00'], ['青', '#55FFFF'], ['深青', '#00AAAA'],
    ['蓝', '#5555FF'], ['深蓝', '#0000AA'], ['紫', '#FF55FF'], ['深紫', '#AA00AA']
  ];
  function alphaOf(v) {
    const p = String(v === undefined || v === null ? '' : v).split(',');
    const a = parseFloat(p[3]);
    return Number.isFinite(a) ? Math.max(0, Math.min(255, a)) : 255;
  }
  function hexFromRgba(v, fallback) {
    const p = String(v === undefined || v === null ? '' : v).split(',').map((x) => parseFloat(x));
    if (p.length >= 3 && p.slice(0, 3).every((x) => Number.isFinite(x))) {
      return '#' + p.slice(0, 3).map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
    }
    return fallback || '#ffffff';
  }
  function rgbaFromHex(hex, alpha) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha === undefined ? 255 : alpha].join(',');
  }
  /* ---------- HSV 调色盘 ---------- */
  const RECENT_KEY = 'dc.colorRecent';
  let RECENT_COLORS = [];
  try {
    const saved = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    RECENT_COLORS = Array.isArray(saved)
      ? saved.filter((x) => /^#[0-9a-f]{6}$/i.test(String(x))).slice(0, 8)
      : [];
  } catch (e) { RECENT_COLORS = []; }
  function rememberColor(hex) {
    const c = String(hex || '').toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(c)) return;
    RECENT_COLORS = [c].concat(RECENT_COLORS.filter((x) => x !== c)).slice(0, 8);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(RECENT_COLORS)); } catch (e) { /* ignore */ }
  }
  function hsvToRgb(hh, ss, vv) {
    const h6 = (((hh % 360) + 360) % 360) / 60;
    const c = vv * ss, x = c * (1 - Math.abs((h6 % 2) - 1)), m = vv - c;
    let r = 0, g = 0, b = 0;
    if (h6 < 1) { r = c; g = x; }
    else if (h6 < 2) { r = x; g = c; }
    else if (h6 < 3) { g = c; b = x; }
    else if (h6 < 4) { g = x; b = c; }
    else if (h6 < 5) { r = x; b = c; }
    else { r = c; b = x; }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }
  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let hh = 0;
    if (d) {
      if (max === r) hh = ((g - b) / d) % 6;
      else if (max === g) hh = (b - r) / d + 2;
      else hh = (r - g) / d + 4;
      hh *= 60;
      if (hh < 0) hh += 360;
    }
    return [hh, max ? d / max : 0, max];
  }
  const hx2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  function rgbToHex(r, g, b) { return '#' + hx2(r) + hx2(g) + hx2(b); }
  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  /* 完整 HSV 调色盘：H/S/V + 透明度（基础文字色用）+ 预设/最近使用 */
  function openHsvPicker(opt) {
    opt = opt || {};
    const start = hexToRgb(opt.initial) || [255, 255, 255];
    const hsv = rgbToHsv(start[0], start[1], start[2]);
    let hh = hsv[0], ss = hsv[1], vv = hsv[2];
    let aa = opt.alpha === undefined ? 255 : Math.max(0, Math.min(255, opt.alpha));

    DC.modal.open({
      title: opt.title || '调色盘',
      body: (body) => {
        body.appendChild(DC.modal.hint(opt.hint || '拖动 H / S / V 滑块调色，A 调透明度；最近使用会记住选过的颜色。'));

        const top = h('div', 'hsv-top');
        const preview = h('div', 'hsv-preview');
        const info = h('div', 'hsv-info');
        const hexTxt = h('div', 'hsv-hex');
        const rgbTxt = h('div', 'hsv-rgb');
        info.appendChild(hexTxt);
        info.appendChild(rgbTxt);
        top.appendChild(preview);
        top.appendChild(info);
        body.appendChild(top);

        // 预设色
        const pal = h('div', 'text-color-pal');
        COLOR_SWATCHES.forEach(([n, c]) => {
          const b = h('button', 'text-color-dot');
          b.type = 'button';
          b.title = n + ' ' + c;
          b.style.background = c;
          b.onclick = () => setHex(c);
          pal.appendChild(b);
        });
        body.appendChild(pal);

        function mkSlider(label, max, val, cls) {
          const row = h('div', 'hsv-row');
          row.appendChild(h('label', null, label));
          const r = document.createElement('input');
          r.type = 'range';
          r.min = 0; r.max = max; r.step = 1;
          r.value = val;
          r.className = 'hsv-range ' + (cls || '');
          const num = h('span', 'hsv-num', String(val));
          r.oninput = () => {
            const n = +r.value;
            num.textContent = String(n);
            if (cls === 'hsv-h') hh = n;
            else if (cls === 'hsv-s') ss = n / 100;
            else if (cls === 'hsv-v') vv = n / 100;
            else aa = n;
            paint();
          };
          row.appendChild(r);
          row.appendChild(num);
          body.appendChild(row);
          return r;
        }

        const hRange = mkSlider('H 色相', 360, Math.round(hh), 'hsv-h');
        const sRange = mkSlider('S 饱和', 100, Math.round(ss * 100), 'hsv-s');
        const vRange = mkSlider('V 明度', 100, Math.round(vv * 100), 'hsv-v');
        const aRange = opt.showAlpha ? mkSlider('A 透明', 255, aa, 'hsv-a') : null;

        function paint() {
          const [r, g, b] = hsvToRgb(hh, ss, vv);
          const hex = rgbToHex(r, g, b);
          if (opt.showAlpha) {
            preview.style.background = 'linear-gradient(45deg,#2a2f37 25%,transparent 25%,transparent 75%,#2a2f37 75%),linear-gradient(45deg,#2a2f37 25%,#1a1e24 25%,#1a1e24 75%,#2a2f37 75%)';
            preview.style.backgroundSize = '10px 10px';
            preview.style.backgroundPosition = '0 0,5px 5px';
            preview.style.backgroundColor = 'rgba(' + r + ',' + g + ',' + b + ',' + (aa / 255) + ')';
          } else {
            preview.style.background = hex;
          }
          hexTxt.textContent = hex.toUpperCase();
          rgbTxt.textContent = opt.showAlpha ? [r, g, b, aa].join(',') : [r, g, b].join(',');
          sRange.style.background = 'linear-gradient(90deg,' + rgbToHex.apply(null, hsvToRgb(hh, 0, vv)) + ',' + rgbToHex.apply(null, hsvToRgb(hh, 1, vv)) + ')';
          vRange.style.background = 'linear-gradient(90deg,#000,' + rgbToHex.apply(null, hsvToRgb(hh, 1, 1)) + ')';
          if (aRange) aRange.style.background = 'linear-gradient(90deg,rgba(' + r + ',' + g + ',' + b + ',0),' + hex + ')';
        }

        function setHex(hex) {
          const rgb = hexToRgb(hex);
          if (!rgb) return;
          const nh = rgbToHsv(rgb[0], rgb[1], rgb[2]);
          hh = nh[0]; ss = nh[1]; vv = nh[2];
          hRange.value = Math.round(hh);
          sRange.value = Math.round(ss * 100);
          vRange.value = Math.round(vv * 100);
          paint();
        }

        // 最近使用
        if (RECENT_COLORS.length) {
          const rr = h('div', 'hsv-recent');
          rr.appendChild(h('span', 'hsv-recent-lab', '最近'));
          RECENT_COLORS.forEach((c) => {
            const b = h('button', 'text-color-dot sm');
            b.type = 'button';
            b.title = c;
            b.style.background = c;
            b.onclick = () => setHex(c);
            rr.appendChild(b);
          });
          body.appendChild(rr);
        }

        const foot = h('div', 'hsv-foot');
        /* 屏幕取色：Chromium 内置 EyeDropper（Electron 33 支持），可从屏幕任意位置取色 */
        if (window.EyeDropper) {
          const pickBtn = h('button', 'btn', '屏幕取色');
          pickBtn.title = '从屏幕任意位置取一个颜色（点「取色」后移动鼠标对准颜色再点击）';
          pickBtn.onclick = async () => {
            try {
              const res = await new window.EyeDropper().open();
              if (res && res.sRGBHex) setHex(res.sRGBHex);
            } catch (e) { /* 用户按 Esc 取消，不打扰 */ }
          };
          foot.appendChild(pickBtn);
        }
        const clear = h('button', 'btn', opt.clearLabel || '恢复默认');
        clear.onclick = () => { DC.modal.close(); if (opt.onClear) opt.onClear(); };
        const apply = h('button', 'btn primary', '应用');
        apply.onclick = () => {
          const [r, g, b] = hsvToRgb(hh, ss, vv);
          const hex = rgbToHex(r, g, b);
          rememberColor(hex);
          DC.modal.close();
          if (opt.onApply) opt.onApply(hex, aa);
        };
        foot.appendChild(clear);
        foot.appendChild(apply);
        body.appendChild(foot);

        paint();
      }
    });
  }


  DC.colorPicker = { COLOR_SWATCHES, alphaOf, hexFromRgba, rgbaFromHex, openHsvPicker, hsvToRgb, rgbToHsv, rgbToHex, hexToRgb };
})();
