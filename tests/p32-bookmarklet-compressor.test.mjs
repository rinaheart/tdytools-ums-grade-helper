import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { compressBookmarkletUnicodeStrings } from "../scripts/bookmarklet-compress.mjs";

const ROOT = process.cwd();

function cloneToHost(val) {
  if (val === null || typeof val !== "object") return val;
  if (Array.isArray(val)) return Array.from(val, cloneToHost);
  const out = {};
  for (const k of Object.keys(val)) out[k] = cloneToHost(val[k]);
  return out;
}

async function evalAsyncIife(src) {
  let captured;
  const sandbox = {
    __CAPTURE__: (v) => {
      captured = v;
    },
  };
  const promise = vm.runInNewContext(src, sandbox);
  await promise;
  return cloneToHost(captured);
}

test("AUD-32C.1 [1/10]: Unicode BMP, Vietnamese NFC/NFD, supplementary pairs, and lone surrogates round-trip identically", async () => {
  const repeatedVi = "Nhập điểm quá trình học tập học kỳ 2026-2027 — kiểm tra đối chiếu dữ liệu mẫu";
  const nfdWord = "Điểm".normalize("NFD");
  const nfcWord = "Điểm".normalize("NFC");
  const src = `(async()=>{
    const arr = [
      ${JSON.stringify(repeatedVi)},
      ${JSON.stringify(repeatedVi)},
      ${JSON.stringify(repeatedVi)},
      ${JSON.stringify(repeatedVi)},
      ${JSON.stringify(nfdWord + " " + nfcWord + " — Kiểm tra chuẩn hóa NFC/NFD")},
      ${JSON.stringify(nfdWord + " " + nfcWord + " — Kiểm tra chuẩn hóa NFC/NFD")},
      "Emoji supplementary 🎯✅⚠️📌𠀀🚀 — Kiểm tra surrogate pair đúng nguyên vẹn",
      "Emoji supplementary 🎯✅⚠️📌𠀀🚀 — Kiểm tra surrogate pair đúng nguyên vẹn",
      "Lone high \\uD800 and lone low \\uDC00 and tail \\uDFFF — Kiểm tra lone surrogate",
      "Lone high \\uD800 and lone low \\uDC00 and tail \\uDFFF — Kiểm tra lone surrogate"
    ];
    __CAPTURE__({
      arr,
      codesHigh: arr[8].charCodeAt(10),
      codesLow: arr[8].charCodeAt(25),
      codesTail: arr[8].charCodeAt(36),
      emojiLen: [...arr[6]].length
    });
  })();`;

  const out = compressBookmarkletUnicodeStrings(src);
  assert.ok(out.includes("__TDY_D="), "Fixture should trigger dictionary compression");
  const dictMatch = out.match(/const __TDY_D="([^"]*)"\.split\("~"\)/);
  assert.ok(dictMatch && !/[^\x20-\x7E]/.test(dictMatch[1]), "Dictionary must be pure printable ASCII");
  const sCalls = out.match(/__TDY_S\("[^"]*"\)/g) || [];
  assert.ok(sCalls.length >= 6, "Expected compressed __TDY_S() calls across Unicode fixtures");
  for (const call of sCalls) {
    assert.ok(!/[^\x20-\x7E]/.test(call), `Compressed call must be pure printable ASCII: ${call}`);
  }

  const before = await evalAsyncIife(src);
  const after = await evalAsyncIife(out);
  assert.deepEqual(after, before);
  assert.equal(after.codesHigh, 0xd800);
  assert.equal(after.codesLow, 0xdc00);
  assert.equal(after.codesTail, 0xdfff);
});

test("AUD-32C.1 [2/10]: quotes, backslashes, control chars, line separators, and JS replacer metacharacters ($&, $$, $1, $')", async () => {
  const src = `(async()=>{
    const a = "Kiểm tra \\"ngoặc kép\\" và 'ngoặc đơn' và \\\\dấu gạch chéo ngược\\\\ trước chuỗi";
    const b = "Kiểm tra \\"ngoặc kép\\" và 'ngoặc đơn' và \\\\dấu gạch chéo ngược\\\\ trước chuỗi";
    const c = "Kiểm tra \\"ngoặc kép\\" và 'ngoặc đơn' và \\\\dấu gạch chéo ngược\\\\ trước chuỗi";
    const d = "Control chars \\0\\b\\f\\n\\r\\t\\v\\x01\\x1f và line sep \\u2028\\u2029 kiểm tra";
    const e = "Control chars \\0\\b\\f\\n\\r\\t\\v\\x01\\x1f và line sep \\u2028\\u2029 kiểm tra";
    const f = "Replacer traps $& $$ $\` $' $1 $99 Kiểm tra không bị String.prototype.replace nuốt";
    const g = "Replacer traps $& $$ $\` $' $1 $99 Kiểm tra không bị String.prototype.replace nuốt";
    const h = "Replacer traps $& $$ $\` $' $1 $99 Kiểm tra không bị String.prototype.replace nuốt";
    __CAPTURE__([a, b, c, d, e, f, g, h]);
  })();`;

  const out = compressBookmarkletUnicodeStrings(src);
  assert.ok(out.includes("__TDY_D="), "Fixture should trigger dictionary compression");
  assert.ok(!/[\r\n]/.test(out.replace(/\n/g, "")), "No unexpected raw newlines");

  const before = await evalAsyncIife(src);
  const after = await evalAsyncIife(out);
  assert.deepEqual(after, before);
  assert.ok(after[5].includes("$& $$ $` $' $1 $99"));
});

test("AUD-32C.1 [3/10]: \\uXXXX, \\xXX, \\u{...} escaped delimiters and raw ~ / ^ strings are preserved losslessly", async () => {
  const src = `(async()=>{
    const escapedTildeU = "Kiểm tra ký tự \\u007e không được nén nhầm làm delimiter";
    const escapedTildeX = "Kiểm tra ký tự \\x7e không được nén nhầm làm delimiter";
    const escapedTildeBr = "Kiểm tra ký tự \\u{7e} không được nén nhầm làm delimiter";
    const escapedCaretU = "Kiểm tra ký tự \\u005e không được nén nhầm làm delimiter";
    const escapedCaretX = "Kiểm tra ký tự \\x5e không được nén nhầm làm delimiter";
    const escapedCaretBr = "Kiểm tra ký tự \\u{5e} không được nén nhầm làm delimiter";
    const rawTilde = "Chuỗi chứa ~A và ~0 và ~z trực tiếp không được đổi nghĩa";
    const rawCaret = "Chuỗi chứa ^A và ^0 và ^z trực tiếp không được đổi nghĩa";
    const normal1 = "Kiểm tra không được nén nhầm làm delimiter cho dữ liệu mẫu";
    const normal2 = "Kiểm tra không được nén nhầm làm delimiter cho dữ liệu mẫu";
    const normal3 = "Kiểm tra không được nén nhầm làm delimiter cho dữ liệu mẫu";
    const normal4 = "Kiểm tra không được nén nhầm làm delimiter cho dữ liệu mẫu";
    __CAPTURE__([
      escapedTildeU, escapedTildeX, escapedTildeBr,
      escapedCaretU, escapedCaretX, escapedCaretBr,
      rawTilde, rawCaret, normal1, normal2, normal3, normal4
    ]);
  })();`;

  const out = compressBookmarkletUnicodeStrings(src);
  assert.ok(out.includes("__TDY_D="), "Normal repeated strings should still compress");

  const before = await evalAsyncIife(src);
  const after = await evalAsyncIife(out);
  assert.deepEqual(after, before);
});

test("AUD-32C.1 [4/10]: regex literals vs division operators in ambiguous JS grammar contexts", async () => {
  const src = `(async()=>{
    function f1(x){ return /["']Password["']\\s*:\\s*\\d+/i.test(x); }
    const f2 = (x) => /["']UserName["']\\/login/i.test(x);
    function f3(a, b, c){
      const q1 = a / b / c;
      let q2 = (a + b) / c;
      q2 /= 2;
      if (q1 > 0) return /giangvien\\/Teaching/i.test("giangvien/Teaching") ? q1 + q2 : 0;
      return q2;
    }
    const label1 = "Kiểm tra biểu thức chính quy và phép chia dữ liệu mẫu";
    const label2 = "Kiểm tra biểu thức chính quy và phép chia dữ liệu mẫu";
    const label3 = "Kiểm tra biểu thức chính quy và phép chia dữ liệu mẫu";
    const label4 = "Kiểm tra biểu thức chính quy và phép chia dữ liệu mẫu";
    __CAPTURE__({
      r1: f1('"Password": 123'),
      r2: f2("'UserName'/login"),
      r3: f3(20, 2, 5),
      labels: [label1, label2, label3, label4]
    });
  })();`;

  const out = compressBookmarkletUnicodeStrings(src);
  assert.ok(out.includes("__TDY_D="));
  const before = await evalAsyncIife(src);
  const after = await evalAsyncIife(out);
  assert.deepEqual(after, before);
});

test("AUD-32C.1 [5/10]: template literals, nested interpolation, tagged templates, and line/block comments", async () => {
  const src = `(async()=>{
    // Comment with "quotes", \`backticks\`, ~A, ^B, and Vietnamese Kiểm tra
    /* Multi-line block comment
       with "Kiểm tra dữ liệu mẫu" and 'nested' and \`\${1+1}\`
    */
    const tag = (strings, ...vals) => strings.raw.join("|") + "::" + vals.join(",");
    const inner = "Kiểm tra nội suy dữ liệu mẫu";
    const inner2 = "Kiểm tra nội suy dữ liệu mẫu";
    const inner3 = "Kiểm tra nội suy dữ liệu mẫu";
    const inner4 = "Kiểm tra nội suy dữ liệu mẫu";
    const nested = \`Ngoài \${\`Trong \${inner} & \${1 + 2}\`} kết thúc\`;
    const tagged = tag\`Raw\\nline \${inner2} ~A ^B\`;
    __CAPTURE__({ inner, inner2, inner3, inner4, nested, tagged });
  })();`;

  const out = compressBookmarkletUnicodeStrings(src);
  assert.ok(out.includes("__TDY_D="));
  const before = await evalAsyncIife(src);
  const after = await evalAsyncIife(out);
  assert.deepEqual(after, before);
});

test("AUD-32C.1 [6/10]: non-computed object/class keys, computed keys, and directive prologues", async () => {
  const src = `(async()=>{
    "use strict";
    function innerStrict(){
      "use strict";
      return this === undefined;
    }
    const obj = {
      "Kiểm tra khóa tĩnh": "Kiểm tra giá trị chuỗi lặp lại nhiều lần",
      "Khóa có comment" /* comment before colon */ : "Kiểm tra giá trị chuỗi lặp lại nhiều lần",
      ["Kiểm tra giá trị chuỗi lặp lại nhiều lần"]: "Kiểm tra giá trị chuỗi lặp lại nhiều lần"
    };
    class Sample {
      "Phương thức tĩnh"(){ return "Kiểm tra giá trị chuỗi lặp lại nhiều lần"; }
      ["Kiểm tra giá trị chuỗi lặp lại nhiều lần"](){ return 42; }
    }
    const inst = new Sample();
    __CAPTURE__({
      strict: innerStrict(),
      keys: Object.keys(obj),
      vals: Object.values(obj),
      m1: inst["Phương thức tĩnh"](),
      m2: inst["Kiểm tra giá trị chuỗi lặp lại nhiều lần"]()
    });
  })();`;

  const out = compressBookmarkletUnicodeStrings(src);
  assert.ok(out.includes("__TDY_D="));
  // Directive prologues must stay untouched string literals, never wrapped in __TDY_S(...)
  assert.ok(out.includes('"use strict"'));
  assert.ok(!out.includes('__TDY_S("use strict")'));

  const before = await evalAsyncIife(src);
  const after = await evalAsyncIife(out);
  assert.deepEqual(after, before);
  assert.equal(after.strict, true);
});

test("AUD-32C.1 [7/10]: ~X and ^X dictionary codes exercise full 174-entry ceiling (0..86 via ~, 87..173 via ^) without overflow", async () => {
  // Generate 182 distinct 12-char tokens with zero shared 4-char substrings, repeated 5 times each,
  // guaranteeing the greedy dictionary saturates MAX_DICT_WORDS = 174 (87 ~X + 87 ^X) and leaves excess uncompressed.
  const alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const lines = [];
  for (let i = 0; i < 182; i++) {
    const a = alpha[i % 26];
    const b = alpha[Math.floor(i / 26) % 26];
    const c = alpha[(i * 7 + 3) % 26];
    const d = alpha[(i * 11 + 5) % 26];
    const tok = `${a}${b}${i % 10}${c}${d}${Math.floor(i / 10) % 10}${d}${a}${Math.floor(i / 100) % 10}${c}${b}Z`;
    const sentence = `${tok}-${tok}-${tok}-${tok}-${tok}`;
    lines.push(`    ${JSON.stringify(sentence)}`);
  }
  const src = `(async()=>{
    const list = [
${lines.join(",\n")}
    ];
    __CAPTURE__(list);
  })();`;

  const out = compressBookmarkletUnicodeStrings(src);
  const dictMatch = out.match(/const __TDY_D="([^"]*)"\.split\("~"\)/);
  assert.ok(dictMatch, "Expected __TDY_D dictionary declaration");
  const dictEntries = dictMatch[1].split("~");
  assert.equal(dictEntries.length, 174, `Expected dictionary to cap cleanly at 174 entries, got ${dictEntries.length}`);
  assert.ok(/__TDY_S\([^)]*~/.test(out), "Expected ~X codes for dictionary indices 0..86");
  assert.ok(/__TDY_S\([^)]*\^/.test(out), "Expected ^X codes for dictionary indices 87..173");

  const before = await evalAsyncIife(src);
  const after = await evalAsyncIife(out);
  assert.deepEqual(after, before);
  assert.equal(after.length, 182);
});

test("AUD-32C.1 [8/10]: identifier collisions throw; scripts with no async arrow IIFE injection site remain unchanged", () => {
  const repeated = "Chuỗi tiếng Việt lặp lại nhiều lần để kích hoạt từ điển nén";
  const collisionD = `(async()=>{ const __TDY_D = 1; return [${JSON.stringify(repeated)}, ${JSON.stringify(repeated)}, ${JSON.stringify(repeated)}, ${JSON.stringify(repeated)}, __TDY_D]; })();`;
  assert.throws(
    () => compressBookmarkletUnicodeStrings(collisionD),
    /identifier collision.*__TDY_D/i,
    "Collision with __TDY_D must throw"
  );

  const collisionS = `(async()=>{ const __TDY_S = (x) => x; return __TDY_S(${JSON.stringify(repeated)} + ${JSON.stringify(repeated)} + ${JSON.stringify(repeated)} + ${JSON.stringify(repeated)}); })();`;
  assert.throws(
    () => compressBookmarkletUnicodeStrings(collisionS),
    /identifier collision.*__TDY_S/i,
    "Collision with __TDY_S must throw"
  );

  // Sync IIFE (no async arrow entry point) -> returns source unchanged without corrupting
  const syncIife = `(()=>{ const a = ${JSON.stringify(repeated)}; const b = ${JSON.stringify(repeated)}; const c = ${JSON.stringify(repeated)}; return a + b + c; })();`;
  assert.equal(compressBookmarkletUnicodeStrings(syncIife), syncIife);

  // Void-wrapped async IIFE (not a bare CallExpression/ArrowFunctionExpression) -> returns source unchanged
  const voidIife = `void (async()=>{ const a = ${JSON.stringify(repeated)}; const b = ${JSON.stringify(repeated)}; const c = ${JSON.stringify(repeated)}; return a + b + c; })();`;
  assert.equal(compressBookmarkletUnicodeStrings(voidIife), voidIife);

  // Plain script without IIFE -> returns source unchanged
  const plainScript = `const a = ${JSON.stringify(repeated)}; const b = ${JSON.stringify(repeated)};`;
  assert.equal(compressBookmarkletUnicodeStrings(plainScript), plainScript);
});

test("AUD-32C.1 [9/10]: malformed JS syntax and ambiguous multi-IIFE entry points are rejected explicitly", () => {
  assert.throws(
    () => compressBookmarkletUnicodeStrings("(async()=>{ const x = 'unterminated; })();"),
    /SyntaxError|Unterminated/i,
    "Malformed JavaScript must throw a parse error"
  );

  const repeated = "Chuỗi tiếng Việt lặp lại nhiều lần để kiểm tra hai điểm chèn";
  const ambiguous = `
    (async()=>{ const a = ${JSON.stringify(repeated)}; const b = ${JSON.stringify(repeated)}; const c = ${JSON.stringify(repeated)}; return a + b + c; })();
    (async()=>{ const d = ${JSON.stringify(repeated)}; const e = ${JSON.stringify(repeated)}; const f = ${JSON.stringify(repeated)}; return d + e + f; })();
  `;
  assert.throws(
    () => compressBookmarkletUnicodeStrings(ambiguous),
    /Ambiguous Bookmarklet entry point/,
    "Multiple top-level async arrow IIFEs must throw"
  );
});

test("AUD-32C.1 [10/10]: independent synthetic multi-feature runtime equivalence & built 0554 Bookmarklet static invariants", async () => {
  // Synthetic fixture combining Vietnamese strings, regex, template literals, escapes, objects, and arithmetic (zero real UMS/student data)
  const src = `(async()=>{
    "use strict";
    const msgs = [
      "Học kỳ 2026-2027 — Nhập điểm quá trình học tập cho lớp học phần mẫu",
      "Học kỳ 2026-2027 — Nhập điểm quá trình học tập cho lớp học phần mẫu",
      "Học kỳ 2026-2027 — Nhập điểm quá trình học tập cho lớp học phần mẫu",
      "Học kỳ 2026-2027 — Nhập điểm quá trình học tập cho lớp học phần mẫu",
      "Trạng thái kiểm tra: không có lỗi cấu trúc\\nDòng 2 với \\"ngoặc kép\\" và $&",
      "Trạng thái kiểm tra: không có lỗi cấu trúc\\nDòng 2 với \\"ngoặc kép\\" và $&",
      "Giữ nguyên ký tự ~1 và ^2 và biểu tượng 🎯"
    ];
    const checkRx = (s) => /Học kỳ \\d{4}-\\d{4}/u.test(s);
    const ratio = 100 / 4 / 5;
    const summary = \`Kết quả: \${msgs.filter(checkRx).length}/\${msgs.length} | ratio=\${ratio}\`;
    __CAPTURE__({ msgs, summary, ratio });
  })();`;

  const out = compressBookmarkletUnicodeStrings(src);
  assert.ok(out.includes("__TDY_D="));
  const before = await evalAsyncIife(src);
  const after = await evalAsyncIife(out);
  assert.deepEqual(after, before);

  // Verify the built published 0554 Bookmarklet meets every AUD-32C static invariant
  const ver = JSON.parse(fs.readFileSync(path.join(ROOT, "version.json"), "utf8"));
  const docsBmPath = path.join(ROOT, "docs", `NhapDiem_${ver.file_tag}_Bookmarklet.js`);
  assert.ok(fs.existsSync(docsBmPath), `Missing published bookmarklet at ${docsBmPath}`);
  const bm = fs.readFileSync(docsBmPath, "utf8");
  assert.ok(bm.startsWith("javascript:"), "Bookmarklet must start with javascript:");
  assert.ok(bm.length < 65536, `Bookmarklet length ${bm.length} must be < 65536`);
  assert.ok(!/[\r\n]/.test(bm), "Bookmarklet must be single line");
  assert.ok(!/[^\x20-\x7E]/.test(bm), "Bookmarklet must be pure printable ASCII");
  assert.ok(!/%[0-9A-Fa-f]{2}/.test(bm), "Bookmarklet must contain zero %XX sequences");
  assert.ok(!bm.includes("__TDY_"), "Bookmarklet must contain zero unresolved __TDY_ placeholders");
  assert.ok(!/\beval\s*\(/.test(bm), "Bookmarklet must contain zero eval()");
  assert.ok(!/\bnew\s+Function\s*\(/.test(bm), "Bookmarklet must contain zero new Function()");
  assert.ok(!/\bFunction\s*\(/.test(bm), "Bookmarklet must contain zero Function()");
  assert.ok(!/DecompressionStream\s*\(\s*["']deflate["']\s*\)/.test(bm), "Bookmarklet must not use deflate DecompressionStream bootstrap");
  new vm.Script(bm.slice("javascript:".length));
});
