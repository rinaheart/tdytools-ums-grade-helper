import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { compressBookmarkletUnicodeStrings, CODES, CLEN, MAX_DICT_WORDS } from "../scripts/bookmarklet-compress.mjs";

const ROOT = process.cwd();
const localRequire = createRequire(import.meta.url);
const terserRequire = createRequire(localRequire.resolve("terser/package.json"));
const acorn = terserRequire("acorn");

function parseAst(src) {
  return acorn.parse(src, {
    ecmaVersion: 2024,
    sourceType: "script",
    allowReturnOutsideFunction: false,
    ranges: true
  });
}

function collectRegexLiterals(ast, { excludeHelper = false } = {}) {
  const out = [];
  (function walk(node, parent) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, parent);
      return;
    }
    if (
      excludeHelper &&
      node.type === "VariableDeclarator" &&
      node.id?.type === "Identifier" &&
      (node.id.name === "__TDY_D" || node.id.name === "__TDY_S")
    ) {
      return;
    }
    if (node.type === "Literal" && node.regex) {
      out.push({ pattern: node.regex.pattern, flags: node.regex.flags });
      return;
    }
    for (const k of Object.keys(node)) {
      if (k === "start" || k === "end" || k === "range" || k === "loc") continue;
      walk(node[k], node);
    }
  })(ast, null);
  return out;
}

function inspectDictionaryAndCalls(ast) {
  let dictRaw = null;
  const calls = [];
  const rawStringLiterals = [];

  (function walk(node) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (node.type === "VariableDeclarator" && node.id?.type === "Identifier" && node.id.name === "__TDY_D") {
      assert.equal(node.init.type, "CallExpression");
      assert.equal(node.init.callee.property.name, "split");
      assert.equal(node.init.callee.object.type, "Literal");
      dictRaw = node.init.callee.object.value;
      return;
    }
    if (node.type === "VariableDeclarator" && node.id?.type === "Identifier" && node.id.name === "__TDY_S") {
      return;
    }
    if (
      node.type === "CallExpression" &&
      node.callee?.type === "Identifier" &&
      node.callee.name === "__TDY_S"
    ) {
      assert.equal(node.arguments.length, 1);
      assert.equal(node.arguments[0].type, "Literal");
      assert.equal(typeof node.arguments[0].value, "string");
      calls.push(node.arguments[0].value);
      return;
    }
    if (node.type === "Literal" && typeof node.value === "string" && !node.regex) {
      rawStringLiterals.push(node.value);
      return;
    }
    for (const k of Object.keys(node)) {
      if (k === "start" || k === "end" || k === "range" || k === "loc") continue;
      walk(node[k]);
    }
  })(ast);

  if (dictRaw === null) {
    assert.equal(calls.length, 0, "Found __TDY_S calls without __TDY_D dictionary");
    return { dict: [], calls, rawStringLiterals };
  }

  const dict = dictRaw.split("~");
  assert(dict.length > 0 && dict.length <= MAX_DICT_WORDS, `Dictionary size out of bounds: ${dict.length}`);
  assert.equal(CODES.length, new Set(CODES).size, "CODES alphabet must have no duplicate characters");

  // Verify every emitted compression token decodes cleanly to a valid dictionary slot
  for (const arg of calls) {
    const tokens = arg.match(/[~^]./g) || [];
    for (const tok of tokens) {
      const p = tok[0];
      const ch = tok[1];
      const ci = CODES.indexOf(ch);
      assert(ci >= 0, `Unresolvable compression code character: ${JSON.stringify(tok)}`);
      const idx = (p === "~" ? 0 : CLEN) + ci;
      assert(idx >= 0 && idx < dict.length, `Out-of-range compression code: ${JSON.stringify(tok)} -> ${idx}`);
    }
    // Check no stray trailing ~ or ^
    assert(!/[~^]$/.test(arg.replace(/[~^]./g, "")), `Dangling delimiter in __TDY_S arg: ${JSON.stringify(arg)}`);
    // Check no unresolved compression tokens remain after expansion
    const expanded = arg.replace(/([~^])(.)/g, (_, p, c) => dict[(p > "^" ? 0 : CLEN) + CODES.indexOf(c)]);
    assert(!/[~^]/.test(expanded), `Unresolved token after expansion: ${JSON.stringify(expanded)}`);
  }

  return { dict, calls, rawStringLiterals };
}

function collectAllExpandedStrings(ast, dict) {
  const expand = (s) =>
    s.replace(/([~^])(.)/g, (_, p, c) => {
      const ci = CODES.indexOf(c);
      const idx = (p > "^" ? 0 : CLEN) + ci;
      assert(ci >= 0 && idx < dict.length, `Invalid code ${p}${c}`);
      return dict[idx];
    });

  const out = [];
  (function walk(node) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (
      node.type === "VariableDeclarator" &&
      node.id?.type === "Identifier" &&
      (node.id.name === "__TDY_D" || node.id.name === "__TDY_S")
    ) {
      return;
    }
    if (
      node.type === "CallExpression" &&
      node.callee?.type === "Identifier" &&
      node.callee.name === "__TDY_S"
    ) {
      out.push(expand(node.arguments[0].value));
      return;
    }
    if (node.type === "Literal" && typeof node.value === "string" && !node.regex) {
      out.push(node.value);
      return;
    }
    for (const k of Object.keys(node)) {
      if (k === "start" || k === "end" || k === "range" || k === "loc") continue;
      walk(node[k]);
    }
  })(ast);
  return out;
}

async function verifyFixtureEquivalence(name, src, { expectCompressed = false, expectSkipped = false } = {}) {
  const origAst = parseAst(src);
  const transformed = compressBookmarkletUnicodeStrings(src);

  // 1. Parseable syntax check (both Acorn AST and V8 vm.Script)
  const outAst = parseAst(transformed);
  new vm.Script(transformed);

  // 2. Regex literals (source + flags) strictly unchanged
  const origRegexes = collectRegexLiterals(origAst);
  const outRegexes = collectRegexLiterals(outAst, { excludeHelper: true });
  assert.deepEqual(outRegexes, origRegexes, `[${name}] Regex source or flags changed`);

  // 3. Dictionary integrity + zero unresolved compression tokens
  const { dict, calls } = inspectDictionaryAndCalls(outAst);
  if (expectCompressed) {
    assert(calls.length > 0, `[${name}] Expected at least one __TDY_S compression call`);
  }
  if (expectSkipped) {
    assert.equal(calls.length, 0, `[${name}] Expected fixture to leave strings untouched`);
  }

  // 4. Every string literal expanded back equals exact original AST literal value
  const origStrings = collectAllExpandedStrings(origAst, []);
  const outStrings = collectAllExpandedStrings(outAst, dict);
  assert.deepEqual(outStrings, origStrings, `[${name}] Expanded string literals differ from original`);

  // 5. Runtime semantic equivalence in isolated node:vm sandbox
  const origResult = await vm.runInNewContext(src, Object.create(null), { timeout: 2000 });
  const outResult = await vm.runInNewContext(transformed, Object.create(null), { timeout: 2000 });
  const cloneRealm = (v) => {
    if (Array.isArray(v)) return Array.from(v, cloneRealm);
    if (v && typeof v === "object") {
      const o = {};
      for (const k of Object.keys(v)) o[k] = cloneRealm(v[k]);
      return o;
    }
    return v;
  };
  assert.deepEqual(cloneRealm(outResult), cloneRealm(origResult), `[${name}] Runtime return value mismatch`);

  return { transformed, dict, calls };
}

test("AUD-30.3 (1): Regex literals after keywords, arrows, and operators containing quotes are untouched", async () => {
  const fixtures = [
    [
      "return regex [\"']Password[\"']",
      `(async () => {
        function test(v) { return /["']Password_12345["']/i.test(v); }
        function raw() { return /["]alpha_beta_gamma["]/i.source; }
        const a = "alpha_beta_gamma";
        const b = "alpha_beta_gamma";
        const c = "Password_12345";
        const d = "Password_12345";
        return [test('name="Password_12345"'), test("name='Password_12345'"), raw(), a, b, c, d];
      })()`
    ],
    [
      "arrow function regex [\"']",
      `(async () => {
        const test = (v) => /["']Password_12345["']/i.test(v);
        const src = () => /["]alpha_beta_gamma["]/i.source;
        const a = "alpha_beta_gamma";
        const b = "alpha_beta_gamma";
        return [test("'Password_12345'"), src(), a, b];
      })()`
    ],
    [
      "throw regex [\"']",
      `(async () => {
        function boom() { throw /["']alpha_beta_gamma["']/gi; }
        let caught = null;
        try { boom(); } catch (e) { caught = [e.source, e.flags]; }
        const a = "alpha_beta_gamma";
        const b = "alpha_beta_gamma";
        return [caught, a, b];
      })()`
    ],
    [
      "regex after (, =, :, ,, !, &&, ||, ?, void, typeof, case, else, if(cond), block }",
      `(async () => {
        const r1 = ( /["']alpha_beta_gamma["']/u );
        const r2 = /["']alpha_beta_gamma["']/msy;
        const obj = { r: /["']alpha_beta_gamma["']/dg };
        const arr = [1, /["']alpha_beta_gamma["']/i];
        const b1 = !/["']alpha_beta_gamma["']/.test("z");
        const b2 = true && /["']alpha_beta_gamma["']/.test('"alpha_beta_gamma"');
        const b3 = false || /["']alpha_beta_gamma["']/.test("'alpha_beta_gamma'");
        const r3 = b2 ? /["']alpha_beta_gamma["']/g : /["']beta_gamma_delta["']/i;
        const t = typeof /["']alpha_beta_gamma["']/;
        const v = void /["']alpha_beta_gamma["']/;
        let w = 0;
        switch (1) { case 1: w = /["']alpha_beta_gamma["']/.test('"alpha_beta_gamma"') ? 1 : 0; break; }
        let e = false;
        if (false) e = false; else e = /["']alpha_beta_gamma["']/.test("'alpha_beta_gamma'");
        let f = false;
        if (true) /["']alpha_beta_gamma["']/.test("x");
        { f = true; } /["']alpha_beta_gamma["']/.test("x");
        const s1 = "alpha_beta_gamma";
        const s2 = "alpha_beta_gamma";
        const s3 = "alpha_beta_gamma";
        return [r1.source, r2.flags, obj.r.flags, arr[1].source, b1, b2, b3, r3.flags, t, v, w, e, f, s1, s2, s3];
      })()`
    ],
    [
      "regex with escaped slash, complex char class [\"'/\\]\\\\], and flags",
      `(async () => {
        const f = () => { return /["'\\/\\]\\\\]alpha_beta_gamma(?:\\/v1)?/gimsuy; };
        const g = () => /[[a-z]--[q]]/v;
        const s1 = "alpha_beta_gamma";
        const s2 = "alpha_beta_gamma";
        const s3 = "alpha_beta_gamma";
        return [f().source, f().flags, f().test('\\\\alpha_beta_gamma/v1'), g().flags, g().test("a"), g().test("q"), s1, s2, s3];
      })()`
    ]
  ];

  for (const [name, src] of fixtures) {
    await verifyFixtureEquivalence(name, src, { expectCompressed: true });
  }
});

test("AUD-30.3 (2): Division (/ and /=) vs regex literals across ambiguous contexts", async () => {
  const src = `(async () => {
    let x = 20;
    const d1 = x / 2;
    x /= 4;
    const d2 = (10 + 2) / 3;
    const d3 = { valueOf() { return 12; } } / 3;
    let p = 8;
    const d4 = p++ / 2;
    const d5 = 100 / /["']alpha_beta_gamma["']/.source.length;
    const d6 = 100 - /["']alpha_beta_gamma["']/.source.length;
    const d7 = 2 * /["']alpha_beta_gamma["']/.source.length;
    const a = "alpha_beta_gamma";
    const b = "alpha_beta_gamma";
    const c = "alpha_beta_gamma";
    return [x, d1, d2, d3, d4, p, d5, d6, d7, a, b, c];
  })()`;
  await verifyFixtureEquivalence("division vs regex", src, { expectCompressed: true });
});

test("AUD-30.3 (3): Strings with escaped quotes, backslashes, line continuations, BMP & surrogate pairs, and code-point escapes", async () => {
  const src = `(async () => {
    const q1 = "hello \\"alpha_beta_gamma\\" world";
    const q2 = "hello \\"alpha_beta_gamma\\" world";
    const bs1 = "C:\\\\path\\\\to\\\\alpha_beta_gamma\\\\file";
    const bs2 = "C:\\\\path\\\\to\\\\alpha_beta_gamma\\\\file";
    const bmp1 = "Điểm trung bình tích lũy học kỳ";
    const bmp2 = "Điểm trung bình tích lũy học kỳ";
    const bmp3 = "Điểm trung bình tích lũy học kỳ";
    const sur1 = "prefix_😀_🎯_alpha_beta_gamma_suffix";
    const sur2 = "prefix_😀_🎯_alpha_beta_gamma_suffix";
    const cp1 = "123456789012345678901234567890123456789012\\u{1F600}";
    const cp2 = "123456789012345678901234567890123456789012\\u{1F600}";
    const cp3 = "123456789012345678901234567890123456789012\\u{1F600}";
    const hx1 = "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\\x41y";
    const hx2 = "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\\x41y";
    const hx3 = "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\\x41y";
    const lone1 = "lone_surr_\\ud800_alpha_beta_gamma";
    const lone2 = "lone_surr_\\ud800_alpha_beta_gamma";
    const lc = "alpha_beta_\\
gamma_delta";
    return [q1, q2, bs1, bs2, bmp1, bmp2, bmp3, sur1, sur2, cp1, cp2, cp3, hx1, hx2, hx3, lone1, lone2, lc];
  })()`;
  await verifyFixtureEquivalence("escapes & unicode", src, { expectCompressed: true });
});

test("AUD-30.3 (4): Escaped delimiter chars (\\u007e, \\x7e, \\u{7e}, \\u005e, \\x5e, \\u{5e}) are skipped safely", async () => {
  const src = `(async () => {
    const t1 = "\\u007ealpha_beta_gamma";
    const t2 = "\\x7ealpha_beta_gamma";
    const t3 = "\\u{7e}alpha_beta_gamma";
    const c1 = "\\u005e0alpha_beta_gamma";
    const c2 = "\\x5e0alpha_beta_gamma";
    const c3 = "\\u{5e}0alpha_beta_gamma";
    const rawT = "~alpha_beta_gamma";
    const rawC = "^0alpha_beta_gamma";
    const ok1 = "safe_alpha_beta_gamma";
    const ok2 = "safe_alpha_beta_gamma";
    const ok3 = "safe_alpha_beta_gamma";
    return [t1, t2, t3, c1, c2, c3, rawT, rawC, ok1, ok2, ok3];
  })()`;
  const { transformed } = await verifyFixtureEquivalence("escaped delimiters", src, { expectCompressed: true });
  // None of the escaped ~ or ^ literals may be rewritten to __TDY_S
  assert(transformed.includes('"\\u007ealpha_beta_gamma"'));
  assert(transformed.includes('"\\x7ealpha_beta_gamma"'));
  assert(transformed.includes('"\\u{7e}alpha_beta_gamma"'));
  assert(transformed.includes('"\\u005e0alpha_beta_gamma"'));
  assert(transformed.includes('"\\x5e0alpha_beta_gamma"'));
  assert(transformed.includes('"\\u{5e}0alpha_beta_gamma"'));
});

test("AUD-30.3 (5): Template literals with interpolation, nested templates, quoted backticks, and comments", async () => {
  const src =
    `(async () => {\n` +
    `  // Line comment with "alpha_beta_gamma" and /["']/\n` +
    `  /* Block comment with \`backtick\`, "alpha_beta_gamma", and /["']/ */\n` +
    "  const nested = `outer ${`inner ${\"alpha_beta_gamma\"} ${(() => /[\"'`\\\\]alpha_beta_gamma/i.source)()}`} ${\"x`y\"} end`;\n" +
    `  const s1 = "alpha_beta_gamma";\n` +
    `  const s2 = "alpha_beta_gamma";\n` +
    `  const s3 = "alpha_beta_gamma";\n` +
    `  return [nested, s1, s2, s3];\n` +
    `})()`;
  await verifyFixtureEquivalence("templates & comments", src, { expectCompressed: true });
});

test("AUD-30.3 (6): Object keys (including comments before ':'), computed properties, class keys, labels, and directive prologues", async () => {
  const src = `(async () => {
    "use strict";
    function strictCheck() {
      "use strict";
      return this === undefined;
    }
    const obj = {
      a: 1,
      "alpha_beta_gamma" /* key comment */ : 10,
      ["alpha_beta_gamma" + "_comp"]: 20,
      "plain_key_name_1": "alpha_beta_gamma"
    };
    class Sample {
      "alpha_beta_gamma"() { return "alpha_beta_gamma"; }
      ["computed_alpha_beta_gamma"]() { return "alpha_beta_gamma"; }
    }
    let out = "";
    myLabel: {
      out = "alpha_beta_gamma";
      break myLabel;
    }
    const inst = new Sample();
    const s1 = "use strict";
    const s2 = "use strict";
    const s3 = "use strict";
    return [strictCheck(), obj.a, obj.alpha_beta_gamma, obj.alpha_beta_gamma_comp, obj.plain_key_name_1, inst.alpha_beta_gamma(), inst.computed_alpha_beta_gamma(), out, s1, s2, s3];
  })()`;
  const { transformed } = await verifyFixtureEquivalence("object keys, computed, directives", src, {
    expectCompressed: true
  });
  // Verify outer directive prologue remains BEFORE injected helper
  assert(
    transformed.indexOf('"use strict";') < transformed.indexOf("const __TDY_D="),
    'Outer "use strict" directive must precede __TDY_D helper'
  );
  // Verify non-computed object key with comment before ':' is NOT rewritten
  assert(transformed.includes('"alpha_beta_gamma" /* key comment */ : 10'));
});

test("AUD-30.3 (7): Identifier collision guard refuses unsafe transformation", () => {
  const srcD = `(async () => { const __TDY_D = 1; const a = "alpha_beta_gamma"; const b = "alpha_beta_gamma"; return [__TDY_D, a, b]; })()`;
  assert.throws(() => compressBookmarkletUnicodeStrings(srcD), /collision.*__TDY_D/i);
  const srcS = `(async () => { const __TDY_S = () => ""; const a = "alpha_beta_gamma"; const b = "alpha_beta_gamma"; return [__TDY_S(), a, b]; })()`;
  assert.throws(() => compressBookmarkletUnicodeStrings(srcS), /collision.*__TDY_S/i);
});

test("AUD-30.4: Full production core AST equivalence (all 1,615 strings & 85 regexes identical)", () => {
  const pkgVer = JSON.parse(fs.readFileSync(path.join(ROOT, "version.json"), "utf8"));
  const core = fs.readFileSync(path.join(ROOT, "src/core/ums-grade-helper.js"), "utf8");
  const bmSrc = core
    .replaceAll("__TDY_VERSION_NAME__", pkgVer.version_name)
    .replaceAll("__TDY_TITLE_PREFIX__", "\u2705 TdyTools - UMS Grade Helper")
    .replaceAll("__TDY_ENABLE_MARK_VIEW__", "false")
    .replaceAll("__TDY_ENABLE_DEPT_SYNC__", "false")
    .replace('.replace(/~/g, ".tdy-")', '.replace(/~/g, ".t-")');

  const origAst = parseAst(bmSrc);
  const transformed = compressBookmarkletUnicodeStrings(bmSrc);
  const outAst = parseAst(transformed);
  new vm.Script(transformed);

  // Every regex literal (including quote-containing UMS login detection regexes) must match 1:1
  const origRegexes = collectRegexLiterals(origAst);
  const outRegexes = collectRegexLiterals(outAst, { excludeHelper: true });
  assert.deepEqual(outRegexes, origRegexes);

  // Check quote-containing regexes are explicitly intact
  const quotedRegexes = origRegexes.filter((r) => r.pattern.includes('"') || r.pattern.includes("'"));
  assert(quotedRegexes.length >= 3, "Expected quote-containing regexes in core");
  for (const r of quotedRegexes) {
    assert(outRegexes.some((o) => o.pattern === r.pattern && o.flags === r.flags));
  }

  // Dictionary integrity + 0 unresolved tokens + exact string expansion parity
  const { dict, calls } = inspectDictionaryAndCalls(outAst);
  assert(calls.length > 0, "Expected compression to occur on production core");
  const origStrings = collectAllExpandedStrings(origAst, []);
  const outStrings = collectAllExpandedStrings(outAst, dict);
  assert.deepEqual(outStrings, origStrings);
});
