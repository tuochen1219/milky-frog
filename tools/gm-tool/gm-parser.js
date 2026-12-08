/* GM 配置解析器：把 TS 源码里的顶层 const 字面量解析成 AST，
   为每个标量记录源码中的精确起止偏移，供 GM 工具做最小改动写回。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GMParse = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function isWs(c) { return c === ' ' || c === '\n' || c === '\r' || c === '\t' || c === '\f'; }
  function isDigit(c) { return c >= '0' && c <= '9'; }
  function isIdStart(c) { return /[A-Za-z_$]/.test(c); }
  function isIdPart(c) { return /[A-Za-z0-9_$]/.test(c); }

  function skipWs(s, i) { while (i < s.length && isWs(s[i])) i++; return i; }

  function skipComment(s, i) {
    if (s[i] === '/' && s[i + 1] === '/') {
      i += 2; while (i < s.length && s[i] !== '\n') i++; return i;
    }
    if (s[i] === '/' && s[i + 1] === '*') {
      i += 2; while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i++;
      return Math.min(s.length, i + 2);
    }
    return i;
  }

  function skipTrivia(s, i) {
    for (;;) {
      const j = skipWs(s, i);
      if (j !== i) { i = j; continue; }
      const k = skipComment(s, i);
      if (k !== i) { i = k; continue; }
      return i;
    }
  }

  function decodeString(raw) {
    // raw 不含首尾引号
    let out = '';
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i];
      if (c !== '\\') { out += c; continue; }
      const n = raw[++i];
      if (n === 'n') out += '\n';
      else if (n === 't') out += '\t';
      else if (n === 'r') out += '\r';
      else if (n === 'b') out += '\b';
      else if (n === 'f') out += '\f';
      else if (n === 'v') out += '\v';
      else if (n === '0') out += '\0';
      else if (n === 'x') { out += String.fromCharCode(parseInt(raw.substr(i + 1, 2), 16)); i += 2; }
      else if (n === 'u') {
        if (raw[i + 1] === '{') {
          const end = raw.indexOf('}', i + 2);
          out += String.fromCodePoint(parseInt(raw.slice(i + 2, end), 16));
          i = end;
        } else { out += String.fromCharCode(parseInt(raw.substr(i + 1, 4), 16)); i += 4; }
      } else out += n; // \' \" \\ 等
    }
    return out;
  }

  function encodeString(value, quote) {
    quote = quote || "'";
    let out = '';
    for (const c of String(value)) {
      if (c === '\\') out += '\\\\';
      else if (c === quote) out += '\\' + quote;
      else if (c === '\n') out += '\\n';
      else if (c === '\r') out += '\\r';
      else if (c === '\t') out += '\\t';
      else if (c === '\b') out += '\\b';
      else if (c === '\f') out += '\\f';
      else out += c;
    }
    return quote + out + quote;
  }

  function makeSt(s) { return { s: s, i: 0, err: null }; }

  function parseString(st) {
    const s = st.s;
    const start = st.i;
    const quote = s[st.i];
    st.i++;
    let raw = '';
    while (st.i < s.length) {
      const c = s[st.i];
      if (c === '\\') { raw += c + (s[st.i + 1] || ''); st.i += 2; continue; }
      if (c === quote) { st.i++; return { t: 'str', start, end: st.i, raw, value: decodeString(raw), quote }; }
      raw += c; st.i++;
    }
    st.err = '未闭合的字符串 @' + start;
    return { t: 'expr', start, end: st.i, raw: s.slice(start, st.i) };
  }

  function parseNumber(st) {
    const s = st.s;
    const start = st.i;
    if (s[st.i] === '-' || s[st.i] === '+') st.i++;
    if (s[st.i] === '0' && (s[st.i + 1] === 'x' || s[st.i + 1] === 'X')) {
      st.i += 2;
      while (st.i < s.length && /[0-9a-fA-F]/.test(s[st.i])) st.i++;
    } else {
      while (st.i < s.length && /[0-9]/.test(s[st.i])) st.i++;
      if (s[st.i] === '.') { st.i++; while (st.i < s.length && /[0-9]/.test(s[st.i])) st.i++; }
      if (s[st.i] === 'e' || s[st.i] === 'E') {
        st.i++;
        if (s[st.i] === '-' || s[st.i] === '+') st.i++;
        while (st.i < s.length && /[0-9]/.test(s[st.i])) st.i++;
      }
    }
    const text = s.slice(start, st.i);
    let value;
    if (/^0[xX]/.test(text)) value = parseInt(text, 16);
    else value = Number(text);
    return { t: 'num', start, end: st.i, raw: text, value };
  }

  function parseExpr(st) {
    const s = st.s;
    const start = st.i;
    let depth = 0;
    while (st.i < s.length) {
      const c = s[st.i];
      if (c === '"' || c === "'" || c === '`') { parseString(st); continue; }
      if (c === '(' || c === '[' || c === '{') { depth++; st.i++; continue; }
      if (c === ')' || c === ']' || c === '}') {
        if (depth === 0) break;
        depth--; st.i++; continue;
      }
      if (depth === 0 && (c === ',' || c === ';' || c === ':')) break;
      if (depth === 0 && (c === '\n' || c === '\r')) break;
      st.i++;
    }
    return { t: 'expr', start, end: st.i, raw: s.slice(start, st.i).trim() };
  }

  function parseValue(st) {
    skipTrivia(st.s, st.i);
    // 直接用 skipTrivia 的结果推进
    const j = skipTrivia(st.s, st.i);
    st.i = j;
    const s = st.s;
    const c = s[st.i];
    if (c === undefined) return { t: 'expr', start: st.i, end: st.i, raw: '' };
    if (c === "'" || c === '"' || c === '`') return parseString(st);
    if (c === '{') return parseObject(st);
    if (c === '[') return parseArray(st);
    if (isDigit(c) || ((c === '-' || c === '+') && isDigit(s[st.i + 1]))) return parseNumber(st);
    const rest = s.slice(st.i, st.i + 5);
    if (/^true\b/.test(rest)) { const start = st.i; st.i += 4; return { t: 'bool', start, end: st.i, raw: 'true', value: true }; }
    if (/^false\b/.test(rest)) { const start = st.i; st.i += 5; return { t: 'bool', start, end: st.i, raw: 'false', value: false }; }
    if (/^null\b/.test(rest)) { const start = st.i; st.i += 4; return { t: 'null', start, end: st.i, raw: 'null', value: null }; }
    return parseExpr(st);
  }

  function parseKey(st) {
    const s = st.s;
    const c = s[st.i];
    if (c === "'" || c === '"') {
      const node = parseString(st);
      return { key: node.value, start: node.start, end: node.end, raw: node.raw, quote: node.quote };
    }
    const start = st.i;
    if (isIdStart(c)) { st.i++; while (st.i < s.length && isIdPart(s[st.i])) st.i++; }
    else if (isDigit(c)) { while (st.i < s.length && /[0-9]/.test(s[st.i])) st.i++; }
    else { st.i++; }
    const raw = s.slice(start, st.i);
    return { key: raw, start, end: st.i, raw, quote: null };
  }

  function parseObject(st) {
    const s = st.s;
    const start = st.i;
    st.i++; // {
    const entries = [];
    for (;;) {
      let j = skipTrivia(s, st.i); st.i = j;
      if (s[st.i] === '}') { st.i++; break; }
      if (st.i >= s.length) break;
      let keyNode;
      if (s[st.i] === '[') {
        // 计算属性名，作为不可编辑表达式跳过
        const ex = parseExpr(st);
        keyNode = { key: ex.raw, start: ex.start, end: ex.end, raw: ex.raw, quote: null, computed: true };
      } else {
        keyNode = parseKey(st);
      }
      j = skipTrivia(s, st.i); st.i = j;
      if (s[st.i] === '?') st.i++; // 可选属性
      j = skipTrivia(s, st.i); st.i = j;
      if (s[st.i] === ':') st.i++;
      const value = parseValue(st);
      entries.push({ key: keyNode.key, keyNode, value });
      j = skipTrivia(s, st.i); st.i = j;
      if (s[st.i] === ',') { st.i++; continue; }
      if (s[st.i] === '}') { st.i++; break; }
      if (st.i >= s.length) break;
      // 容错：跳过一个字符
      st.i++;
    }
    return { t: 'obj', start, end: st.i, entries };
  }

  function parseArray(st) {
    const s = st.s;
    const start = st.i;
    st.i++; // [
    const items = [];
    for (;;) {
      let j = skipTrivia(s, st.i); st.i = j;
      if (s[st.i] === ']') { st.i++; break; }
      if (st.i >= s.length) break;
      const value = parseValue(st);
      items.push(value);
      j = skipTrivia(s, st.i); st.i = j;
      if (s[st.i] === ',') { st.i++; continue; }
      if (s[st.i] === ']') { st.i++; break; }
      if (st.i >= s.length) break;
      st.i++;
    }
    return { t: 'arr', start, end: st.i, items };
  }

  // 找到 const NAME 之后、值之前的顶层 '='（跳过类型注解里的 <> {} [] () 与字符串）
  function findAssign(s, i) {
    let depth = 0;
    while (i < s.length) {
      const c = s[i];
      if (c === '"' || c === "'" || c === '`') {
        const st = makeSt(s); st.i = i; parseString(st); i = st.i; continue;
      }
      if (c === '/' && (s[i + 1] === '/' || s[i + 1] === '*')) { i = skipTrivia(s, i); continue; }
      if (c === '<' || c === '(' || c === '[' || c === '{') { depth++; i++; continue; }
      if (c === '>' || c === ')' || c === ']' || c === '}') { depth = Math.max(0, depth - 1); i++; continue; }
      if (c === '=' && depth === 0) return i;
      if (c === ';' && depth === 0) return -1;
      i++;
    }
    return -1;
  }

  function parseDeclarations(src) {
    const out = {};
    // 只匹配顶层常量（行首列 0 的 const / export const），跳过函数内局部 const
    const re = /(?:^|\r?\n)(?:export\s+)?const\s+([A-Za-z_$][\w$]*)/g;
    let m;
    while ((m = re.exec(src))) {
      const name = m[1];
      const nameEnd = m.index + m[0].length;
      const eq = findAssign(src, nameEnd);
      if (eq < 0) continue;
      const st = makeSt(src);
      st.i = eq + 1;
      const node = parseValue(st);
      if (node.t === 'expr' && node.raw === '') continue;
      // 找到结尾分号
      let j = skipTrivia(src, st.i);
      let semi = -1;
      if (src[j] === ';') semi = j;
      out[name] = {
        name,
        declStart: m.index,
        eq,
        valueStart: node.start,
        valueEnd: node.end,
        semi,
        node
      };
      // 让正则从值末尾继续，避免把对象内的 'const' 误匹配（对象字面量内一般无 const，但保险）
      re.lastIndex = Math.max(re.lastIndex, node.end);
    }
    return out;
  }

  function serializeValue(node, value) {
    if (node.t === 'num') {
      const n = Number(value);
      if (!isFinite(n)) throw new Error('非法数字: ' + value);
      // 原文是十六进制（颜色值），保持 0x 形式输出
      if (/^0[xX]/.test(node.raw)) return '0x' + Math.round(n).toString(16);
      return String(n);
    }
    if (node.t === 'bool') return value ? 'true' : 'false';
    if (node.t === 'str') return encodeString(value, node.quote || "'");
    if (node.t === 'null') return 'null';
    throw new Error('该字段不可编辑');
  }

  function applyEdits(src, edits) {
    // edits: [{start, end, text}]，按 start 降序替换，保证偏移有效
    const sorted = edits.slice().sort((a, b) => b.start - a.start);
    let out = src;
    let last = src.length + 1;
    for (const e of sorted) {
      if (e.end > last) throw new Error('edit 区间重叠');
      out = out.slice(0, e.start) + e.text + out.slice(e.end);
      last = e.start;
    }
    return out;
  }

  // 扁平化：把掉 node 里所有可编辑标量，产出 [{path, node, value, editable}]
  function flatten(node, base, out) {
    out = out || [];
    base = base || '';
    if (node.t === 'obj') {
      for (const e of node.entries) {
        const p = base ? base + '.' + e.key : e.key;
        flatten(e.value, p, out);
      }
    } else if (node.t === 'arr') {
      for (let i = 0; i < node.items.length; i++) {
        const p = base ? base + '.' + i : String(i);
        flatten(node.items[i], p, out);
      }
    } else {
      out.push({
        path: base,
        node,
        value: node.value,
        editable: node.t === 'num' || node.t === 'str' || node.t === 'bool' || node.t === 'null',
        type: node.t
      });
    }
    return out;
  }

  return {
    parseValue,
    parseDeclarations,
    serializeValue,
    applyEdits,
    flatten,
    encodeString,
    decodeString,
    skipTrivia
  };
});
