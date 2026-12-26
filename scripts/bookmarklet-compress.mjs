import { createRequire } from "node:module";

// Resolve Acorn directly from the already-pinned Terser dependency (zero package.json/lockfile changes)
const localRequire = createRequire(import.meta.url);
const terserRequire = createRequire(localRequire.resolve("terser/package.json"));
const acorn = terserRequire("acorn");

// 87 safe printable ASCII codes (excludes space, ", ', %, \, ^, ~, `)
export const CODES =
  "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!#$&()*+,-./:;<=>?@[]_{}|";
export const CLEN = CODES.length;
export const MAX_DICT_WORDS = CLEN * 2; // 174 slots via ~X and ^X

// Canonical JS string literal atom matcher (only used on JSON.stringify + toAsciiEsc output,
// so the only escapes present are \uXXXX and single-char escapes \", \\, \b, \f, \n, \r, \t).
const CANONICAL_ATOM_RX = /\\u[0-9a-fA-F]{4}|\\.|./g;
const DISALLOWED_RAW_RX = /[~^\r\n\u2028\u2029]/;
const LINE_CONT_RX = /\\(?:\r\n|\r|\n|\u2028|\u2029)/;

function toAsciiEsc(str) {
  return str.replace(
    /[^\x00-\x7f]/g,
    (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0")
  );
}

function canonicalizeStringBody(value) {
  // JSON.stringify guarantees well-formed UTF-16 escape output (ES2019+) for BMP, surrogate pairs,
  // lone surrogates, quotes, backslashes, and control characters.
  return toAsciiEsc(JSON.stringify(value).slice(1, -1));
}

function decodeCanonicalBody(body) {
  return JSON.parse(`"${body}"`);
}

function validateAlphabet() {
  if (CODES.length !== new Set(CODES).size) {
    throw new Error("Bookmarklet dictionary CODES alphabet contains duplicate characters");
  }
  if (/[~"'\\%^`\s]/.test(CODES)) {
    throw new Error("Bookmarklet dictionary CODES alphabet contains unsafe delimiter/escape characters");
  }
}

function parseProgram(src) {
  return acorn.parse(src, {
    ecmaVersion: 2024,
    sourceType: "script",
    allowReturnOutsideFunction: false,
    ranges: true
  });
}

function findInjectionSite(ast) {
  const candidates = [];
  for (const stmt of ast.body) {
    if (stmt.type !== "ExpressionStatement") continue;
    const expr = stmt.expression;
    let fn = null;
    if (expr.type === "CallExpression" && expr.callee.type === "ArrowFunctionExpression") {
      fn = expr.callee;
    } else if (expr.type === "ArrowFunctionExpression") {
      fn = expr;
    }
    if (fn && fn.async && fn.body && fn.body.type === "BlockStatement") {
      candidates.push(fn.body);
    }
  }
  if (candidates.length === 0) return null;
  if (candidates.length > 1) {
    throw new Error("Ambiguous Bookmarklet entry point: multiple top-level async arrow blocks found");
  }
  const block = candidates[0];
  let insPos = block.start + 1;
  // Preserve any leading directive prologue (e.g. "use strict";) inside the entry block
  for (const stmt of block.body) {
    if (stmt.type === "ExpressionStatement" && typeof stmt.directive === "string") {
      insPos = stmt.end;
    } else {
      break;
    }
  }
  return { insPos, blockEnd: block.end - 1 };
}

function hasIdentifier(ast, names) {
  let found = null;
  (function walk(node) {
    if (!node || typeof node !== "object" || found) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (node.type === "Identifier" && names.has(node.name)) {
      found = node.name;
      return;
    }
    for (const k of Object.keys(node)) {
      if (k === "start" || k === "end" || k === "range" || k === "loc") continue;
      walk(node[k]);
    }
  })(ast);
  return found;
}

function isTransformableStringLiteral(node, parent, key, scopeStart, scopeEnd) {
  if (!node || node.type !== "Literal") return false;
  if (node.regex) return false;
  if (typeof node.value !== "string") return false;
  if (typeof node.raw !== "string" || node.raw.length < 8) return false;
  if (node.start < scopeStart || node.end > scopeEnd) return false;
  // Restrict to double-quoted string literals only
  if (node.raw[0] !== '"' || node.raw[node.raw.length - 1] !== '"') return false;
  // Skip unsafe raw content (delimiter chars, raw newlines, line continuations)
  if (DISALLOWED_RAW_RX.test(node.raw) || LINE_CONT_RX.test(node.raw)) return false;
  // Skip any literal whose DECODED runtime value contains delimiter chars ~ or ^
  // (protects against \u007e, \x7e, \u{7e}, \176, \u005e, \x5e, \u{5e}, \136, etc.)
  if (node.value.includes("~") || node.value.includes("^")) return false;

  if (!parent) return false;
  // Exclude directive prologues ("use strict", etc.)
  if (parent.type === "ExpressionStatement" && typeof parent.directive === "string") return false;
  // Exclude non-computed object/class property keys (even when comments sit before ':')
  if (
    (parent.type === "Property" ||
      parent.type === "MethodDefinition" ||
      parent.type === "PropertyDefinition") &&
    key === "key" &&
    !parent.computed
  ) {
    return false;
  }
  // Exclude module specifier / import / export names & import attributes
  if (
    (parent.type === "ImportDeclaration" ||
      parent.type === "ExportNamedDeclaration" ||
      parent.type === "ExportAllDeclaration") &&
    key === "source"
  ) {
    return false;
  }
  if (parent.type === "ImportSpecifier" && key === "imported") return false;
  if (parent.type === "ExportSpecifier" && key === "exported") return false;
  if (parent.type === "ImportAttribute" && key === "key") return false;

  return true;
}

function collectCandidates(ast, scopeStart, scopeEnd) {
  const candidates = [];
  (function walk(node, parent, key) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, parent, key);
      return;
    }
    if (isTransformableStringLiteral(node, parent, key, scopeStart, scopeEnd)) {
      const body = canonicalizeStringBody(node.value);
      // Verify canonical serialization preserves the exact decoded JS string value
      if (decodeCanonicalBody(body) !== node.value) {
        throw new Error(`Canonicalization mismatch for string literal at offset ${node.start}`);
      }
      if (body.includes("~") || body.includes("^")) return;
      candidates.push({
        start: node.start,
        end: node.end,
        value: node.value,
        raw: node.raw,
        body
      });
      return;
    }
    for (const k of Object.keys(node)) {
      if (k === "start" || k === "end" || k === "range" || k === "loc") continue;
      walk(node[k], node, k);
    }
  })(ast, null, null);
  return candidates.sort((a, b) => a.start - b.start);
}

/**
 * AST-verified lossless dictionary compressor for Bookmarklet double-quoted expression strings.
 * Uses Acorn (from the already-pinned Terser dependency) so regex literals, division operators,
 * comments, template literals (including nested expressions), object keys, and directive prologues
 * are parsed strictly according to the ECMAScript grammar rather than regex heuristics.
 */
export function compressBookmarkletUnicodeStrings(src) {
  validateAlphabet();

  const ast = parseProgram(src);
  const site = findInjectionSite(ast);
  if (!site) return src;

  const reservedHit = hasIdentifier(ast, new Set(["__TDY_D", "__TDY_S"]));
  if (reservedHit) {
    throw new Error(`Bookmarklet compression helper identifier collision: ${reservedHit}`);
  }

  const candidates = collectCandidates(ast, site.insPos, site.blockEnd);
  if (!candidates.length) return src;

  // Verify non-overlapping strictly ascending AST spans
  for (let i = 1; i < candidates.length; i++) {
    if (candidates[i].start < candidates[i - 1].end) {
      throw new Error("Overlapping AST string literal spans detected");
    }
  }

  let tokenStreams = candidates.map((c) => c.body.match(CANONICAL_ATOM_RX) || []);
  const dictWords = [];
  const usedCodes = new Set();

  for (let step = 0; step < MAX_DICT_WORDS; step++) {
    const counts = new Map();
    const subTokLens = new Map();
    for (const toks of tokenStreams) {
      for (let a = 0; a < toks.length; a++) {
        if (toks[a][0] === "~" || toks[a][0] === "^") continue;
        let sub = "";
        for (let b = a; b < Math.min(toks.length, a + 24); b++) {
          const t = toks[b];
          if (t[0] === "~" || t[0] === "^") break;
          sub += t;
          if (sub.length < 4 || sub.length > 44) continue;
          counts.set(sub, (counts.get(sub) || 0) + 1);
          if (!subTokLens.has(sub)) subTokLens.set(sub, b - a + 1);
        }
      }
    }
    let best = null;
    let bestNet = 0;
    for (const [sub, cnt] of counts) {
      if (cnt < 2) continue;
      const net = cnt * (sub.length - 2) - (sub.length + 1);
      if (net > bestNet || (net === bestNet && best && sub < best)) {
        bestNet = net;
        best = sub;
      }
    }
    if (!best || bestNet <= 4) break;
    if (best.includes("~") || best.includes("^")) {
      throw new Error("Dictionary entry contains reserved delimiter character");
    }
    // Validate dictionary entry itself is a valid canonical JS string literal fragment
    decodeCanonicalBody(best);

    const code = (step < CLEN ? "~" : "^") + CODES[step % CLEN];
    if (usedCodes.has(code)) {
      throw new Error(`Duplicate Bookmarklet dictionary code generated: ${code}`);
    }
    usedCodes.add(code);

    const kLen = subTokLens.get(best);
    dictWords.push(best);
    // Replace strictly on atomic token boundaries so JS escape sequences are never split
    tokenStreams = tokenStreams.map((toks) => {
      const next = [];
      for (let a = 0; a < toks.length; ) {
        if (a + kLen <= toks.length && toks[a][0] !== "~" && toks[a][0] !== "^") {
          let matchStr = "";
          for (let j = 0; j < kLen; j++) matchStr += toks[a + j];
          if (matchStr === best) {
            next.push(code);
            a += kLen;
            continue;
          }
        }
        next.push(toks[a++]);
      }
      return next;
    });
  }
  if (!dictWords.length) return src;

  const decodedDict = dictWords.map((w) => decodeCanonicalBody(w));
  const expandSource = (s) =>
    s.replace(/([~^])(.)/g, (_, p, ch) => {
      const ci = CODES.indexOf(ch);
      const idx = (p === "~" ? 0 : CLEN) + ci;
      if (ci < 0 || idx >= dictWords.length) {
        throw new Error("Invalid compression code: " + p + ch);
      }
      return dictWords[idx];
    });
  const expandRuntime = (s) =>
    s.replace(/([~^])(.)/g, (_, p, ch) => {
      const ci = CODES.indexOf(ch);
      const idx = (p === "~" ? 0 : CLEN) + ci;
      if (ci < 0 || idx >= decodedDict.length) {
        throw new Error("Invalid runtime compression code: " + p + ch);
      }
      return decodedDict[idx];
    });

  // Build replacements strictly in ascending source order
  const replacements = [];
  for (let idx = 0; idx < candidates.length; idx++) {
    const c = candidates[idx];
    const compBody = tokenStreams[idx].join("");
    if (compBody === c.body || compBody.length + 3 >= c.body.length) continue;
    // 1. Source-level canonical round-trip check
    if (expandSource(compBody) !== c.body) {
      throw new Error("Lossless string compression source round-trip mismatch");
    }
    // 2. Runtime decoded semantic round-trip check (matches exact JS string evaluation order)
    const runtimeArg = decodeCanonicalBody(compBody);
    if (expandRuntime(runtimeArg) !== c.value) {
      throw new Error("Lossless string compression runtime round-trip mismatch");
    }
    replacements.push({ start: c.start, end: c.end, text: `__TDY_S("${compBody}")` });
  }
  if (!replacements.length) return src;

  // Verify helper dictionary joins & splits losslessly
  const joinedDict = dictWords.join("~");
  const decodedJoinedDict = decodeCanonicalBody(joinedDict).split("~");
  if (decodedJoinedDict.length !== dictWords.length) {
    throw new Error("Dictionary delimiter split mismatch");
  }
  for (let i = 0; i < dictWords.length; i++) {
    if (decodedJoinedDict[i] !== decodedDict[i]) {
      throw new Error(`Dictionary entry ${i} decode mismatch`);
    }
  }

  let out = "";
  let cursor = 0;
  for (const r of replacements) {
    out += src.slice(cursor, r.start) + r.text;
    cursor = r.end;
  }
  out += src.slice(cursor);

  const helper =
    `const __TDY_D="${joinedDict}".split("~");` +
    `const __TDY_S=s=>s.replace(/([~^])(.)/g,(_,p,c)=>__TDY_D[(p>"^"?0:${CLEN})+"${CODES}".indexOf(c)]);`;
  const result = out.slice(0, site.insPos) + helper + out.slice(site.insPos);

  // Final AST parse check guarantees transformed output is syntactically valid ECMAScript
  parseProgram(result);
  return result;
}
