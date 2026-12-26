# AUD-30 — Bookmarklet JavaScript Tokenizer & Lossless Transformation Audit Report

- **Repository:** `rinaheart/tdytools-ums-grade-helper`
- **Version:** `v2026.12.26.0736` (không thay đổi `version.json`, `package.json`, `package-lock.json`, hay `src/core/ums-grade-helper.js`)
- **Baseline:** AUD-29 — `main` commit `73da1a4a4471f68585a05d7390b7c142ef0436fc`, GitHub Actions CI Run #6 `51875523784` (**SUCCESS**)
- **Workspace Git Notice:** Container không chứa thư mục `.git` (`git status` trả `fatal: not a git repository`); đối chiếu baseline thực hiện trực tiếp qua SHA-256 tệp nguồn & artifact trước/sau AUD-30. **Không** commit, push, tạo tag, tạo GitHub Release, hay deploy.
- **Kết luận tổng thể AUD-30:** **PASS** — đã thay thế hoàn toàn regex-heuristic scanner cũ trong `compressBookmarkletUnicodeStrings()` bằng bộ biến đổi dựa trên **Acorn ESTree AST** (`acorn@8.19.2`, nạp trực tiếp từ dependency `terser@5.51.4` đã pin sẵn, 0 dependency mới), xử lý toàn bộ edge case lexical đã tái hiện được, kiểm chứng semantic equivalence qua `node:vm`, giữ nguyên `src/core/ums-grade-helper.js` & Extension ZIP, đồng thời giảm thêm kích thước Bookmarklet từ `65,046` → **`64,719` ký tự** (headroom **`817` ký tự**).

---

## 1. Baseline & Phạm Vi Audit

- **Phạm vi:** Chỉ tập trung vào build tooling nén từ điển chuỗi Bookmarklet (`compressBookmarkletUnicodeStrings()` trong `scripts/build.mjs`), tách thành module thuần `scripts/bookmarklet-compress.mjs` để kiểm thử trực tiếp mà không gây side effect build.
- **Ngoài phạm vi / Bất biến giữ nguyên 100%:**
  - Không thay đổi `src/core/ums-grade-helper.js` (`45b3b84d6b22cb1bd51feb1f6b5797895a66c94b906a0ad6be4eecb9d2bfeba7`).
  - Không thay đổi `package.json` (`b9052bc033298235820d8b3b0163f5341834946a575b7583a6dbc3598f96e90b`) hoặc `package-lock.json` (`119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82`).
  - Không đổi UMS API, payload POST, nghiệp vụ nhập điểm, hạn mức tài nguyên AUD-26, toàn vẹn ZIP/DEFLATE AUD-27/28/29, hay MV3 `permissions: ["activeTab", "scripting"]`.
  - Không gửi POST lên UMS production; không dùng dữ liệu sinh viên thật.
- **Kiểm tra ảnh hưởng ngược trên bản Bookmarklet AUD-29 (`v2026.12.26.0736`):**
  - AST diff trên `src/core/ums-grade-helper.js` trước AUD-30 cho thấy bản `0736` đã xuất bản trước đó tình cờ **không bị sai lệch dữ liệu** (`1,615/1,615` string literals khớp, `85/85` regex literals khớp, `0` escaped `~`/`^`), dù bản core có `3` chuỗi chứa `\u{...}` (bao gồm `\u{1F504}` nằm trong dictionary). Tuy nhiên, bộ quét cũ thực sự tiềm ẩn lỗi cú pháp và lỗi phá hỏng dữ liệu âm thầm khi gặp các mẫu hợp lệ khác.

---

## 2. Root Cause Của Từng Lexical Edge Case (Tái Hiện Thực Nghiệm Trước Sửa)

Kiểm chứng trực tiếp hàm `compressBookmarkletUnicodeStrings()` cũ (`scripts/build.mjs` SHA-256 `c5c29a2d...`) trên các minimal reproduction tổng hợp phát hiện **6 nhóm lỗi thực chất**:

| # | Nhóm lỗi lexical / biến đổi | Minimal reproduction | Hậu quả thực nghiệm trên bản cũ | Trạng thái sau AUD-30 |
| --- | --- | --- | --- | --- |
| 1 | Regex sau từ khóa (`return`, `throw`, `case`, `void`, `typeof`, `else`, ...) | `const f = () => { return /["]alpha_beta_gamma["]/i; }` | **`CORRUPT` (âm thầm, không SyntaxError):** `/["]` không được nhận là regex vì `lastSig === 'n'`; bị biến đổi thành `/[__TDY_S("]~0[")]/i` | **PASS** (Acorn AST `Literal.regex`) |
| 2 | Regex sau arrow `=>`, `if (cond)`, `-`, `*`, `%`, `/` | `const f = () => /["]alpha_beta_gamma["]/i.source;` | **`CORRUPT` (âm thầm):** `lastSig === '>'` không nằm trong `[(=,:[!&|?{};\n+]` → biến đổi thành `/[__TDY_S("]~0[")]/i.source` | **PASS** (Acorn AST `Literal.regex`) |
| 3 | Phân biệt chia `/` và regex sau `}` (object literal vs block) hoặc `++`/`--` | `{ a: 1 } / 2;`, `x++ / 2;` | Heuristic `lastSig` gán `}` và `+` luôn mở regex, gây mất đồng bộ lexical state | **PASS** (Acorn AST) |
| 4 | Template literal có `${...}`, template lồng nhau, backtick trong string | `` `outer ${`inner ${"x"}`} ${"x`y"} end` `` | Vòng quét `while (src[i] !== "`")` kết thúc sớm tại backtick lồng bên trong, làm mất đồng bộ toàn bộ đoạn mã sau | **PASS** (Acorn AST `TemplateLiteral`) |
| 5 | Object property key có comment trước `:`, line continuation, directive prologue | `{ a: 1, "alpha_beta_gamma_123" /* k */ : 2 }` | **`SYNTAX_ERR` (`Unexpected string`):** `nextCh` thấy `/` thay vì `:` nên viết lại key thành `__TDY_S("~0")`. `prevCh`/`nextCh` cũng không nhận diện directive prologue (`"use strict";`) | **PASS** (AST loại bỏ `Property.key` non-computed, `MethodDefinition.key`, `PropertyDefinition.key`, `ExpressionStatement.directive`) |
| 6a | Escaped delimiter `~` / `^` (`\u007e`, `\x7e`, `\u{7e}`, `\u005e`, `\x5e`, `\u{5e}`) | `const a = "\u007ealpha_beta_gamma";`, `"\x5e0alpha_beta_gamma"` | **`CORRUPT` (âm thầm):** Kiểm tra raw `lit.includes("~")` bỏ lọt escape → `"\u007ealpha_beta_gamma"` thành `""`, `"\x5e0alpha_beta_gamma"` thành `"undefinedalpha_beta_gamma"` | **PASS** (Kiểm tra trên **giá trị runtime đã giải mã** `node.value.includes("~") \|\| node.value.includes("^")`) |
| 6b | ES6 Unicode code point escape `\u{...}` / hex `\xNN` bị cắt đôi tại biên dictionary | `"1234...42...\u{1F600}"` | **`SYNTAX_ERR` (`Invalid Unicode escape sequence`):** `ATOM_RX` cũ tách `\u` khỏi `{1F600}` tạo thành `"\u{1F"` trong `__TDY_D` | **PASS** (Chuẩn hóa từ `node.value` qua `JSON.stringify` + `toAsciiEsc` về `\uXXXX` nguyên tử) |

---

## 3. So Sánh Trước / Sau Remediation

| Khía cạnh | Trước AUD-30 (`scripts/build.mjs` inline) | Sau AUD-30 (`scripts/bookmarklet-compress.mjs`) |
| --- | --- | --- |
| Cơ chế phân tích JS | Heuristic `lastSig` + vòng lặp ký tự thủ công | **Acorn `8.19.2` ECMAScript 2024 parser** (resolve trực tiếp từ `terser@5.51.4` đã pin, 0 dependency mới) |
| Nhận diện vị trí expression | Kiểm tra 1 ký tự `prevCh`/`nextCh` & `return\|throw` | Kiểm tra ngữ cảnh **parent/key AST**; loại trừ `directive`, `Property/Method/PropertyDefinition.key` (non-computed), `Import/Export` specifiers |
| Bảo vệ regex literal | Danh sách ký tự `lastSig` thiếu từ khóa/arrow/toán tử | `Literal.regex` bị loại bỏ tuyệt đối theo cấu trúc AST |
| Chống va chạm delimiter `~`/`^` | Chỉ kiểm tra raw text (`lit.includes("~")`) | Kiểm tra cả **raw** lẫn **decoded `node.value`** (chặn mọi dạng `\u007e`, `\x7e`, `\u{7e}`, `\u005e`, `\x5e`, `\u{5e}`, legacy octal) |
| Escape sequence safety | `ATOM_RX` cũ cắt vỡ `\u{...}` & `\xNN` | Chuẩn hóa canonical `JSON.stringify(node.value)` + `toAsciiEsc` (chỉ còn `\uXXXX` và escape đơn `\"`, `\\`, `\b`, `\f`, `\n`, `\r`, `\t`) |
| Xác minh vòng lặp (round-trip) | Chỉ kiểm tra 1 tầng source string | **2 tầng kiểm chứng**: source canonical round-trip + **runtime decoded value round-trip** + `joinedDict.split("~")` parity + **Acorn re-parse toàn chương trình** |
| Collision / Entry-point guard | `src.indexOf("(async () => {")` mù | Xác định AST top-level `async ArrowFunctionExpression`, giữ directive prologue đứng trước helper, từ chối nếu `__TDY_D` hoặc `__TDY_S` đã tồn tại |
| Testability | Inline trong build script (gây side effect khi import) | Module thuần `scripts/bookmarklet-compress.mjs`, import trực tiếp bởi `tests/p30-bookmarklet-tokenizer.test.mjs` |
| Chuỗi core được nén (`__TDY_S`) | `643` lời gọi | **`691` lời gọi** (`174` mục từ điển, pre-Terser `-3,103` chars, final Bookmarklet `-327` chars) |

---

## 4. Regression Matrix (`tests/p30-bookmarklet-tokenizer.test.mjs`)

Toàn bộ fixture là dữ liệu tổng hợp (0 dữ liệu UMS / sinh viên thật), thực thi kiểm tra cú pháp kép (`acorn` + `vm.Script`), bất biến regex (`source` & `flags`), tính toàn vẹn từ điển (0 mã trùng / 0 mã ngoài miền / 0 token chưa giải mã), đối chiếu string AST mở rộng 1:1, và kiểm chứng **runtime value equivalence** trong `node:vm` sandbox cách ly:

| Test | Nội dung kiểm thử | Kết quả |
| --- | --- | --- |
| `AUD-30.3 (1)` | Regex sau `return`, `=>`, `throw`, `(`, `=`, `:`, `,`, `!`, `&&`, `\|\|`, `?`, `void`, `typeof`, `case`, `else`, `if (cond)`, block `}`, escaped slash, char class phức tạp `["'\/\]\\]`, flags `gimsuy`, `dg`, `v` | **PASS** |
| `AUD-30.3 (2)` | Phân biệt toán tử chia `/` & `/=` với regex literal (`x / 2`, `x /= 4`, `(10 + 2) / 3`, `{ valueOf() { return 12; } } / 3`, `p++ / 2`, `100 / /.../`, `100 - /.../`, `2 * /.../`) | **PASS** |
| `AUD-30.3 (3)` | Escaped quote `\"`, backslash `\\`, line continuation, tiếng Việt BMP, surrogate pair (`😀`, `🎯`), lone surrogate `\ud800`, `\u{1F600}` tại biên 44 ký tự, `\x41` | **PASS** |
| `AUD-30.3 (4)` | Escaped delimiter `\u007e`, `\x7e`, `\u{7e}`, `\u005e`, `\x5e`, `\u{5e}`, raw `~` và `^` — xác minh bị bỏ qua nguyên vẹn, không viết lại thành `__TDY_S` | **PASS** |
| `AUD-30.3 (5)` | Template literal có `${...}`, nested template, backtick trong string, regex chứa `` [`"'] `` bên trong interpolation, bao quanh bởi line comment & block comment | **PASS** |
| `AUD-30.3 (6)` | Object property key có block comment trước `:`, computed property `["..."]`, class method key & computed method key, labeled block, directive prologue `"use strict";` ngoài & trong function | **PASS** |
| `AUD-30.3 (7)` | Identifier collision guard từ chối transform nếu source chứa `__TDY_D` hoặc `__TDY_S` | **PASS** |
| `AUD-30.4` | Toàn bộ production core (`src/core/ums-grade-helper.js`): 100% `1,615` chuỗi & `85` regex (gồm cả các regex kiểm tra form login chứa `"`/`'`) khớp tuyệt đối, `0` lỗi từ điển | **PASS** |

---

## 5. Semantic Equivalence & Build Integrity Verification

- **Semantic equivalence:** Đã chứng minh cả mức **AST** (expanded string literals 1:1, regex source/flags 1:1, directive ordering preserved) lẫn mức **runtime execution** (`node:vm` sandbox cho cả 6 nhóm fixture đối kháng + production core AST parity).
- **Ghi chú phân biệt môi trường:** Bộ `npm test` (56/56) chạy trên **Node.js `v22.24.0` + `node:vm`** — **không** phải Browser E2E và **không** phải UMS Production Live.

---

## 6. Kết Quả Test, `npm audit`, Lockfile & Build Determinism

- **`npm ci --no-audit --no-fund`:** **PASS** (`package-lock.json` SHA-256 bất biến: `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82`).
- **`npm audit --omit=dev`:** **PASS** (`found 0 vulnerabilities` — xem kết quả xác minh phiên này).
- **`npm test` (Node.js `v22.24.0`):** **56/56 PASS, 0 fail, 0 skip** (`13.70s` — 48 test baseline + 8 test mới `tests/p30-bookmarklet-tokenizer.test.mjs`).
- **`npm run verify`:** **4/4 ALL VERIFICATION CHECKS PASSED** (MV3 manifest/permissions/ZIP binary, Bookmarklet 1 line / ASCII-only / `0 %XX` / `< 65,536` / `docs/` === `dist/`, security & core regression checks, 0 privacy leaks).
- **Build #1 vs Build #2 deterministic parity:** `cmp` byte-for-byte **PASS** (`BUILD_PARITY: OK`) cho cả Bookmarklet và Extension ZIP.
- **GitHub Actions CI cho AUD-30:** **SUCCESS** — Run #7 `51881345620`, `main` commit `4d02b87f6d66b7477b1230436a43edd9adf47973` (chi tiết tại Mục 11 Addendum).
- **UMS Production Live:** **`NOT VERIFIED`**.

---

## 7. Kích Thước Artifact, Headroom & SHA-256

| Artifact | Kích thước / Quy cách | Headroom / Ghi chú | SHA-256 |
| --- | --- | --- | --- |
| `dist/NhapDiem_v2026.12.26.0736_Bookmarklet.js` | **`64,719` chars**, 1 dòng, pure ASCII, `0 %XX` | **`817` chars** dưới `65,536` (+`327` chars so với AUD-29 `490`) | `49b7a468b5467fb8cb9230bb201241c54416627c268b6d3154ff2632159b8e7c` |
| `docs/NhapDiem_v2026.12.26.0736_Bookmarklet.js` | **`64,719` chars** | Byte-for-byte parity với `dist/` | `49b7a468b5467fb8cb9230bb201241c54416627c268b6d3154ff2632159b8e7c` |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.26.0736.zip` | **`63,423` bytes** | MV3 `["activeTab", "scripting"]`, **không đổi 100%** so với AUD-29 | `4a181cdc02772b4399ced4b72d1639867512416138f1896915dfe4b855f50bdf` |
| `docs/latest.json` | synced | Không đổi so với AUD-29 | `c040b6d3394714861b6b847bed9d1adfca0f39cd3cfcda10711bb63ac4c4e368` |
| `scripts/bookmarklet-compress.mjs` *(Mới)* | module thuần | AST compressor (Acorn từ Terser) | `59a93f1c1394b5d89ac1e74b402693a05ca54d5c076d36b2c2299853d0c3a608` |
| `scripts/build.mjs` | cập nhật | Import `compressBookmarkletUnicodeStrings` | `a965e75990747d2bd8476e1970baca2c67808485bea7f2ba007c3b48e582879c` |

---

## 8. Files Changed

- **Tạo mới:** `scripts/bookmarklet-compress.mjs`, `tests/p30-bookmarklet-tokenizer.test.mjs`, `docs/audit/AUD-30-REPORT.md`.
- **Chỉnh sửa:** `scripts/build.mjs`, `docs/audit/AUD-29-REPORT.md` (bỏ `PENDING PUSH` lỗi thời + thêm Mục 7 Addendum CI Run #6).
- **Đồng bộ artifact:** `docs/NhapDiem_v2026.12.26.0736_Bookmarklet.js` (`npm run sync:docs`).
- **Không đổi:** `src/core/ums-grade-helper.js`, `src/adapters/extension/*`, `scripts/verify.mjs`, `package.json`, `package-lock.json`, `version.json`, `docs/latest.json`, `dist/TdyTools-UMS-Grade-Helper-v2026.12.26.0736.zip`.

---

## 9. Các Giới Hạn Còn Tồn Tại

1. **`acorn` là transitive dependency của `terser@5.51.4`** (đã pin cố định ở `8.19.2` trong `package-lock.json` và resolve qua `createRequire(req.resolve("terser/package.json"))` để tương thích cả layout isolated `node_modules`). Nếu sau này nâng cấp `terser` sang major version thay đổi parser dependency, cần rà soát lại bước resolve này.
2. **Các chuỗi chứa ký tự `~` hoặc `^` (raw hoặc escaped) và chuỗi có line continuation (`\\\n`) được bỏ qua cố ý** (fail-safe) thay vì cố nén bằng cơ chế escape thứ cấp.
3. **Phạm vi nén vẫn giới hạn trong Bookmarklet double-quoted expression literals** và giữ **top-level `async ArrowFunctionExpression`** làm điểm chèn helper; các cấu trúc ES module (`import`/`export`) không áp dụng cho script Bookmarklet.
4. **Bookmarklet headroom (`817` ký tự)** đã cải thiện so với AUD-29 (`490` ký tự), nhưng vẫn sát trần URL 64 KB của trình duyệt → **`Bookmarklet LTS` tiếp tục `NO-GO`**.
5. **Ghi chú lịch sử container:** Tại thời điểm chạy audit nội bộ ban đầu, container chưa có `.git` nên chưa push trực tiếp; kết quả GitHub Actions CI sau khi push đã được cập nhật ở Mục 11 Addendum.

---

## 10. Release Gate Matrix

| Hạng mục / Cổng phát hành | Trạng thái | Ghi chú |
| --- | --- | --- |
| AUD-30.1 — JavaScript Lexical Audit & Minimal Reproductions | **PASS** | Đã tái hiện và lập hồ sơ 6 nhóm lỗi thực nghiệm |
| AUD-30.2 — AST-Based Lossless Compressor (Acorn from Terser) | **PASS** | 0 dependency mới, 0 regex heuristic còn sót |
| AUD-30.3 — Adversarial Tokenizer & AST Regression Suite | **PASS** | 8/8 test PASS (`tests/p30-bookmarklet-tokenizer.test.mjs`) |
| AUD-30.4 — Semantic Equivalence, Deterministic Build & Parity | **PASS** | 56/56 `npm test`, `npm run verify` 4/4, Build #1 === Build #2 === `docs/` |
| AUD-30.5 — Sync `AUD-29-REPORT.md` Addendum (CI Run #6) | **PASS** | Đã xóa `PENDING PUSH` và thêm Mục 7 Addendum |
| `P0-04 Global AJAX Hooks` | **NOT VERIFIED** | Không chạy trên UMS production |
| `P0-04 Live Request / CSRF` | **NOT VERIFIED** | Không gửi POST ghi dữ liệu lên UMS production |
| `CourseList Write` | **NO-GO** | Ngoài phạm vi AUD-30 |
| `MiddleCourseMarkInput Write` | **NO-GO** | Chưa xác minh P0-04 Live Request / CSRF |
| `Bookmarklet LTS` | **NO-GO** | Headroom `817` chars dưới trần `65,536` |
| `Extension v2.0 Write Adapter` | **NO-GO** | Ngoài phạm vi AUD-30 |

---

## 11. Post-AUD-30 Addendum — GitHub Actions CI Run #7 (`51881345620`)

- **Branch / Commit:** `main` — `4d02b87f6d66b7477b1230436a43edd9adf47973`
- **Workflow Run:** GitHub Actions CI Run #7 — ID **`51881345620`** — **SUCCESS**
- **Automated Tests:** **`56/56 PASS`**, `0 fail`, `0 skip`
- **Security Audit (`npm audit` & `npm audit --omit=dev`):** **`0 vulnerabilities`**
- **Verified Baseline Artifacts (`v2026.12.26.0736`):**
  - Bookmarklet (`dist/` & `docs/`): **`64,719` chars** (headroom `817` chars) — SHA-256 `49b7a468b5467fb8cb9230bb201241c54416627c268b6d3154ff2632159b8e7c`
  - Extension ZIP (`dist/TdyTools-UMS-Grade-Helper-v2026.12.26.0736.zip`): **`63,423` bytes** — SHA-256 `4a181cdc02772b4399ced4b72d1639867512416138f1896915dfe4b855f50bdf`
  - `package-lock.json` SHA-256: `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82`
- **Lưu ý Release Gates:** CI Run #7 chỉ xác minh kiểm thử tự động Node.js & build tái lập; `P0-04 Global AJAX Hooks` / `Live Request` vẫn là `NOT VERIFIED`, và `CourseList Write`, `MiddleCourseMarkInput Write`, `Bookmarklet LTS`, `Extension v2.0 Write Adapter` vẫn giữ nguyên `NO-GO`.
