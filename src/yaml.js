/* ===========================================================
   yaml.js — 面向 DragonCore Gui 配置的轻量 YAML 读写器
   支持：嵌套映射、字符串列表、块标量(|  |-  >)、引号、注释
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});

  /* 最近一次 parse 的告警（Tab 缩进、缩进异常被跳过的行等），导入后向用户展示 */
  let lastWarnings = [];

  const indentOf = (l) => {
    let n = 0;
    while (n < l.length && l[n] === ' ') n++;
    return n;
  };

  function unquote(s) {
    s = s.trim();
    if (s.length >= 2) {
      const q = s[0];
      if ((q === '"' || q === "'") && s[s.length - 1] === q) {
        let v = s.slice(1, -1);
        if (q === '"') {
          // 单遍扫描还原转义。不能按 \\n → \\t → \\" → \\\\ 顺序全局替换：
          // 字面反斜杠+n（导出的 match 正则 / 文本 \\n 会先被吃成换行）
          v = v.replace(/\\\\|\\"|\\r|\\n|\\t/g, (m) => (
            m === '\\\\' ? '\\' : m === '\\"' ? '"' : m === '\\r' ? '\r' : m === '\\n' ? '\n' : '\t'
          ));
        } else {
          v = v.replace(/''/g, "'");
        }
        return v;
      }
    }
    return s;
  }

  /* 无引号的标量还原成数字 / 布尔，导出时才能保持 `width: 16` 这种裸值 */
  function scalar(rest) {
    const quoted = /^["']/.test(rest);
    const v = unquote(rest);
    if (quoted) return v;
    if (/^-?\d+$/.test(v)) return parseInt(v, 10);
    if (/^-?\d*\.\d+$/.test(v)) return parseFloat(v);
    if (v === 'true') return true;
    if (v === 'false') return false;
    return v;
  }

  /* 未加引号的标量：剥离行内注释（空白 + #）。YAML 规范里 # 只有前面是空白才算注释 */
  function stripInlineComment(s) {
    const m = /\s#/.exec(s);
    return m ? s.slice(0, m.index).replace(/\s+$/, '') : s;
  }

  /* 行内数组/对象：[a, b] / {a: b}。按逗号切分时忽略引号和嵌套括号。 */
  function splitFlow(s) {
    const out = [];
    let buf = '', q = null, depth = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (q) {
        buf += ch;
        if (ch === q && s[i - 1] !== '\\') q = null;
        continue;
      }
      if (ch === "'" || ch === '"') { q = ch; buf += ch; continue; }
      if (ch === '[' || ch === '{') depth++;
      else if (ch === ']' || ch === '}') depth--;
      if (ch === ',' && depth === 0) { out.push(buf.trim()); buf = ''; continue; }
      buf += ch;
    }
    if (buf.trim()) out.push(buf.trim());
    return out;
  }

  function parseFlow(rest) {
    const s = String(rest || '').trim();
    if (s[0] === '[' && s[s.length - 1] === ']') {
      const inner = s.slice(1, -1).trim();
      if (!inner) return [];
      return splitFlow(inner).map((x) => {
        const fv = parseFlow(x);
        return fv === null ? scalar(x) : fv;
      });
    }
    if (s[0] === '{' && s[s.length - 1] === '}') {
      const inner = s.slice(1, -1).trim();
      if (!inner) return {};
      const obj = {};
      splitFlow(inner).forEach((part) => {
        const m = part.match(/^("[^"]*"|'[^']*'|[^:]+)\s*:\s*([\s\S]*)$/);
        if (!m) return;
        const k = unquote(m[1]);
        const fv = parseFlow(m[2]);
        obj[k] = fv === null ? scalar(m[2]) : fv;
      });
      return obj;
    }
    return null;
  }

  function parse(text) {
    lastWarnings = [];
    const warn = (msg) => { if (lastWarnings.length < 60) lastWarnings.push(msg); };
    let src = String(text).replace(/^\uFEFF/, '');
    /* Windows 手改的配置可能用 Tab 缩进：按 1 个 Tab = 4 空格展开，否则嵌套会整体塌平 */
    if (/^[ \t]*\t/m.test(src)) {
      /* 逐字符展开行首空白里的 Tab（1 Tab = 4 空格），空格+Tab 混用也能对齐真实层级 */
      src = src.split('\n').map((l) => l.replace(/^([\t ]+)/, (m) => m.replace(/\t/g, '    '))).join('\n');
      warn('检测到 Tab 缩进，已按 1 个 Tab = 4 空格处理（建议源文件改用空格缩进）');
    }
    const lines = src.replace(/\r\n?/g, '\n').split('\n');
    let pos = 0;

    function peek() {
      while (pos < lines.length) {
        const l = lines[pos];
        const t = l.trim();
        if (t === '' || t.startsWith('#')) { pos++; continue; }
        return l;
      }
      return null;
    }

    function parseBlock(minIndent) {
      const first = peek();
      if (!first) return null;
      const ind = indentOf(first);
      if (ind < minIndent) return null;
      return first.trim().startsWith('- ') || first.trim() === '-'
        ? parseList(ind)
        : parseMap(ind);
    }

    function parseList(ind) {
      const arr = [];
      while (true) {
        const l = peek();
        if (!l) break;
        const li = indentOf(l);
        if (li < ind) break;
        if (li > ind) {
          warn('第 ' + (pos + 1) + ' 行缩进比列表层级深且没有归属，已被跳过：' + l.trim().slice(0, 40));
          pos++; continue;
        }
        const t = l.trim();
        if (!(t === '-' || t.startsWith('- '))) break;
        const rest = t === '-' ? '' : t.slice(2).trim();
        pos++;
        if (rest === '') {
          const v = parseBlock(ind + 1);
          arr.push(v === null ? '' : v);
        } else {
          // 列表项若是 "key: value" 退化形态，按字符串处理（龙核里极少见）
          const fv = parseFlow(rest);
          arr.push(fv === null ? scalar(/^["']/.test(rest) ? rest : stripInlineComment(rest)) : fv);
        }
      }
      return arr;
    }

    function parseMap(ind) {
      const obj = {};
      while (true) {
        const l = peek();
        if (!l) break;
        const li = indentOf(l);
        if (li < ind) break;
        if (li > ind) {
          warn('第 ' + (pos + 1) + ' 行缩进比当前层级深且没有归属，已被跳过：' + l.trim().slice(0, 40));
          pos++; continue;
        }
        const t = l.trim();
        const m = t.match(/^("([^"]*)"|'([^']*)'|[^:]+?)\s*:\s?(.*)$/);
        if (!m) {
          warn('第 ' + (pos + 1) + ' 行不是「键: 值」格式，已被跳过：' + t.slice(0, 40));
          pos++; continue;
        }
        const key = (m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[1]).trim();
        const rest = m[4];
        pos++;

        if (rest === '') {
          const v = parseBlock(ind + 1);
          if (v !== null) { obj[key] = v; continue; }
          /* 零缩进列表：'- 项' 与键同级也是合法 YAML（texts:\n- '内容'），
             之前这种写法会被解析成空值——真实服务器配置里很常见 */
          const l2 = peek();
          if (l2) {
            const li2 = indentOf(l2);
            const t2 = l2.trim();
            if (li2 === ind && (t2 === '-' || t2.startsWith('- '))) {
              obj[key] = parseList(ind);
              continue;
            }
          }
          obj[key] = '';
        } else if (/^[|>][+-]?\d*$/.test(rest)) {
          const folded = rest[0] === '>';
          const block = [];
          let bInd = null;
          while (pos < lines.length) {
            const raw = lines[pos];
            if (raw.trim() === '') { block.push(''); pos++; continue; }
            const ri = indentOf(raw);
            if (ri <= ind) break;
            if (bInd === null) bInd = ri;
            block.push(raw.slice(Math.min(ri, bInd)));
            pos++;
          }
          while (block.length && block[block.length - 1].trim() === '') block.pop();
          obj[key] = folded ? block.join(' ') : block.join('\n');
        } else {
          const fv = parseFlow(rest);
          obj[key] = fv === null ? scalar(/^["']/.test(rest) ? rest : stripInlineComment(rest)) : fv;
        }
      }
      return obj;
    }

    const out = parseBlock(0);
    return out && typeof out === 'object' ? out : {};
  }

  /* ---------------- 序列化 ---------------- */
  const needsQuote = (s) => {
    if (s === '') return true;
    if (s.includes('§')) return true;          // 颜色符号统一加引号，与官方配置一致
    if (/^\s|\s$/.test(s)) return true;
    if (/^[-?:,[\]{}#&*!|>'"%@`]/.test(s)) return true;
    if (/:\s/.test(s) || /\s#/.test(s)) return true;
    if (/^(true|false|null|yes|no|on|off|~)$/i.test(s)) return true;
    if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) return true;
    return false;
  };

  /* opts.quote = true 时所有字符串都加引号（龙核官方 Gui 配置就是这种风格，
     公式/贴图路径带引号更稳妥，mod 也按引号识别公式） */
  const fmt = (v, opts) => {
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    const s = String(v);
    if ((opts && opts.quote) || needsQuote(s)) {
      return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
        .replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t') + '"';
    }
    return s;
  };

  function emit(obj, ind, opts) {
    opts = opts || {};
    const pad = '  '.repeat(ind);
    let out = '';
    for (const k of Object.keys(obj)) {
      const v = obj[k];
      if (v === undefined || v === null) continue;
      if (Array.isArray(v)) {
        if (v.length === 0) { out += pad + k + ': []\n'; continue; }
        out += pad + k + ':\n';
        for (const it of v) {
          if (it && typeof it === 'object') {
            const sub = emit(it, ind + 2, opts);
            out += pad + '  -\n' + sub;
          } else {
            out += pad + '  - ' + fmt(it, opts) + '\n';
          }
        }
      } else if (typeof v === 'object') {
        const keys = Object.keys(v);
        if (!keys.length) { out += pad + k + ': {}\n'; continue; }
        out += pad + k + ':\n' + emit(v, ind + 1, opts);
      } else if (typeof v === 'string' && v.includes('\n')) {
        out += pad + k + ': |-\n';
        for (const line of v.split('\n')) out += pad + '  ' + line + '\n';
      } else {
        out += pad + k + ': ' + fmt(v, opts) + '\n';
      }
    }
    return out;
  }

  function stringify(obj, opts) {
    let s = emit(obj, 0, opts);
    // 空行压缩
    s = s.replace(/\n{3,}/g, '\n\n');
    return s;
  }

  DC.YAML = { parse, stringify, get lastWarnings() { return lastWarnings; } };
})();
