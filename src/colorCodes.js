/* ===========================================================
   colorCodes.js — Minecraft 颜色/格式码统一工具（渲染层，挂 DC.colorCodes）
   背景：& 与 § 混用支持不一（wiki RGB 页：§a、§#RRGGBB、&#RRGGBB 均合法，
   & 靠插件内部替换）。这里收口三件事：
   - normalize：合法 & 码转 §（&#RRGGBB→§#RRGGBB、&0-9a-fk-or→§小写）；非法 &z 原样保留给 lint 报
   - toHtml：画布预览把码转 span（render.js mcHtml 的实现移到这里，行为不变）
   - strip / invalidCodes：去码取纯文本 / 找疑似非法码（lint 用）
   =========================================================== */
(function () {
  const DC = window.DC;

  const MC_COLORS = {
    '0': '#000000', '1': '#0000AA', '2': '#00AA00', '3': '#00AAAA',
    '4': '#AA0000', '5': '#AA00AA', '6': '#FFAA00', '7': '#AAAAAA',
    '8': '#555555', '9': '#5555FF', 'a': '#55FF55', 'b': '#55FFFF',
    'c': '#FF5555', 'd': '#FF55FF', 'e': '#FFFF55', 'f': '#FFFFFF'
  };
  /* 合法码字符：0-9 颜色 + a-f 颜色 + k乱码 l粗体 m删除线 n下划线 o斜体 r重置 */
  const CODE_CHARS = '0123456789abcdefklmnor';
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  /* 合法 & 码统一成 §。只转合法码字符；&#RRGGBB 转成 §#RRGGBB。
     非法的（&z、&空格）不动，交给 invalidCodes 提醒 */
  function normalize(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&#([0-9a-fA-F]{6})/g, (m, h) => '§#' + h)
      .replace(/&([0-9a-fk-or])/gi, (m, c) => '§' + c.toLowerCase());
  }

  /* 去掉全部颜色/格式码（§ 与 & 两种写法都去，含 hex 形式），返回纯文本。
     注意按游戏语义 &X 就是码：正文里想显示字面 & 请写 && 或改用别的写法 */
  function strip(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/[§&]#[0-9a-fA-F]{6}/g, '')
      .replace(/[§&][0-9a-fk-or]/gi, '');
  }

  /* 找疑似非法码，返回去重后的非法序列（如 ['§z','&z','§#GG']）。
     只认「§/& 后跟 ASCII 字母数字或 #」为候选——& 空格、§中文 不算码不当误报 */
  function invalidCodes(s) {
    const str = String(s === undefined || s === null ? '' : s);
    const out = [];
    const seen = Object.create(null);
    const re = /[§&]([0-9a-zA-Z#])/g;
    let m;
    while ((m = re.exec(str))) {
      const mk = m[0][0];
      const c = m[1];
      if (c === '#') {
        const hex = str.substr(m.index + 2, 6);
        if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
          const seq = mk + '#' + hex;
          if (!seen[seq]) { seen[seq] = 1; out.push(seq); }
        }
        re.lastIndex = m.index + 2;  // hex 内部字符不重复扫
        continue;
      }
      if (CODE_CHARS.indexOf(c.toLowerCase()) < 0) {
        const seq = mk + c;
        if (!seen[seq]) { seen[seq] = 1; out.push(seq); }
      }
    }
    return out;
  }

  /* 把 § 颜色码转成 span（画布预览用）。入参先走 normalize 兼容 & 写法 */
  function toHtml(text, baseColor) {
    let s = normalize(text);
    let out = '';
    let open = false;
    const color = baseColor || '';
    const flush = () => {
      if (open) { out += '</span>'; open = false; }
    };
    let cur = color;
    let bold = false, italic = false, under = false, strike = false;
    const push = () => {
      flush();
      const st = [];
      if (cur) st.push('color:' + cur);
      if (bold) st.push('font-weight:700');
      if (italic) st.push('font-style:italic');
      if (under) st.push('text-decoration:underline');
      if (strike) st.push('text-decoration:line-through');
      out += '<span' + (st.length ? ` style="${st.join(';')}"` : '') + '>';
      open = true;
    };
    push();
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '§' && i + 1 < s.length) {
        if (s[i + 1] === '#') {
          const hex = s.slice(i + 2, i + 8);
          if (/^[0-9a-f]{6}$/i.test(hex)) {
            cur = '#' + hex;
            bold = italic = under = strike = false;
            push();
            i += 7;
            continue;
          }
        }
        const code = s[i + 1].toLowerCase();
        i++;
        if (MC_COLORS[code]) {
          cur = MC_COLORS[code];
          bold = italic = under = strike = false;
          push();
        } else if (code === 'l') { bold = true; push(); }
        else if (code === 'o') { italic = true; push(); }
        else if (code === 'n') { under = true; push(); }
        else if (code === 'm') { strike = true; push(); }
        else if (code === 'r') { cur = color; bold = italic = under = strike = false; push(); }
        else if (code === 'k') { /* 乱码省略 */ }
        continue;
      }
      out += esc(ch);
    }
    flush();
    return out;
  }

  DC.colorCodes = { MC_COLORS, CODE_CHARS, normalize, strip, invalidCodes, toHtml };
})();
