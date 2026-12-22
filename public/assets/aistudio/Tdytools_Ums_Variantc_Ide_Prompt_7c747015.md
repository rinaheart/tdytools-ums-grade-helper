# IDE Handoff Prompt — TdyTools UMS Grade Helper (Variant C: TdyTools Hybrid)

Copy and paste the prompt below directly into your IDE coding agent (Cursor / Windsurf / Antigravity / Claude Code) at the root of `tdytools-ums-grade-helper`.

---

```markdown
You are implementing the approved **Variant C — TdyTools Hybrid** UI/UX redesign for **TdyTools - UMS Grade Helper** (`rinaheart/tdytools-ums-grade-helper`), approved on Google Stitch project `18154517315118145405` (Row 4: `C1_CourseList_Hybrid`, `C2_GradeInput_Hybrid`, `C3_Preview_Hybrid`, `C4_Summary_Hybrid`).

First, place the accompanying `TdyTools_UMS_VariantC_DESIGN.md` at `/DESIGN.md` as the sole visual source of truth, then execute Phases 0 through 3 in order.

---

### Phase 0 — Repo Audit, Protected Contracts & 64KB Bookmarklet Budget

Inspect `package.json`, `version.json`, `scripts/build.mjs`, `scripts/verify.mjs`, `src/core/ums-grade-helper.js`, and `preview/preview.css` before editing.

**Protected Production Contracts (MUST NOT BREAK):**
1. **Zero Unsafe DOM/Code Sinks (`scripts/verify.mjs`):** NEVER introduce `.innerHTML =`, `.outerHTML =`, `insertAdjacentHTML(`, `document.write(`, `eval(`, or `new Function(` anywhere in `src/core/ums-grade-helper.js` or `src/adapters/extension/background.js`. All inline SVGs (such as the TdyTools `d>` circular emblem) MUST be built via `document.createElementNS("http://www.w3.org/2000/svg", ...)`.
2. **Explicit Zero Score Semantics (`scripts/verify.mjs`):** Do **NOT** re-introduce `status = "zero_conflict"` or `skipZeroChk` even if seen in early Stitch mockups. In production `v2026.12.22.2150+`, explicit `0` in Excel intentionally assigns `0` points, and only blank Excel cells are skipped (`verify.mjs` explicitly asserts their absence).
3. **Hard-Lock & Security Guards:** Preserve `location.origin !== ALLOWED_ORIGIN`, `MAX_XLSX_BYTES`, `MAX_XML_BYTES`, `MAX_XLSX_COLS`, `< 80%` wrong-class hard block (`matchRate < 0.8`), `MSSV (File)` column, `skippedDisabledKts`, `noChanges` Save lock, `changedCols` POST filter, and exact `excelRowNum` reporting.
4. **Bookmarklet 64KB Safety Budget (`< 65,536` chars):** The current minified ASCII bookmarklet is ~63.2KB. Keep CSS rules concise and helper functions compact so `dist/NhapDiem_*_Bookmarklet.js` remains strictly `< 65,536` chars, 1 line, 0 `%XX` sequences, and pure printable ASCII.
5. **CWS Minimal Permissions & CSP Safety:** Keep `manifest.template.json` permissions strictly `["activeTab", "scripting"]` with **no** `host_permissions` and **no** external CDN/Google Fonts `<link>` injections inside `src/core/ums-grade-helper.js`.
6. **CWS Version Format:** Update `version.json` using valid 1–4 dot-separated integers (`0..65535`, no leading zeros), e.g., `"2026.12.22.2306"` / `"file_tag": "v2026.12.22.2306"`, and log the release in `CHANGELOG.md`.
7. **Zero Preview/Privacy Leaks:** Never reference `__TDY_PREVIEW_` inside `src/core/ums-grade-helper.js` or commit any personal email, private Drive URL, or real `9digits.7digits` student ID.

---

### Phase 1 — Design Tokens, Inline SVG Emblem & 25-Line Hardcoded Hex Sweep

In `src/core/ums-grade-helper.js`:
1. **Replace `THEME_CSS` (lines ~84–150)** with the exact Variant C (*TdyTools Hybrid*) palette from `/DESIGN.md`:
   - Modal box `.tdy-box`: `background:#f8fafc; border:1px solid #cbd5e1; border-top:3px solid #0b5d56; border-radius:8px; box-shadow:0 12px 32px rgba(15,23,42,.22)`.
   - Light Header `.tdy-head`: `background:#fff; color:#0f172a; border-bottom:1px solid #e2e8f0; padding:12px 16px`.
   - Semester badge `.tdy-year`: keep UMS `#aa4400` text on `#fff7ed` background with `1px solid #fdba74`, `border-radius:4px`.
   - Close button `.tdy-x`: `32×32px`, `color:#475569`, hover `background:#f1f5f9; color:#0f172a; border:1px solid #cbd5e1`.
   - Primary CTA `.tdy-btn-primary`: `#0b5d56` (hover `#094a44`). Secondary `.tdy-btn`: `#fff`, `border:1px solid #cbd5e1`, `color:#334155`, hover `#f1f5f9`. Semantic buttons: `success` `#15803d`, `warn` `#d97706`, `danger` `#dc2626`.
   - Full-grid bordered tables `.tdy-tbl`: `th, td` with `border:1px solid #cbd5e1; padding:6px 9px`, sticky `thead th` with `background:#e2e8f0; color:#0f172a; border-bottom:1px solid #94a3b8`, zebra `#fff` / `#f8fafc`, hover `#f0fdfa`.
   - CSP-safe font stack: `'Be Vietnam Pro', -apple-system, BlinkMacSystemFont, 'Segoe UI', Tahoma, Arial, sans-serif` and `'JetBrains Mono', Consolas, Menlo, monospace`.
   - Add compact utility classes: `.tdy-brand-svg`, `.tdy-stepper` / `.tdy-step` / `.tdy-step-num` / `.tdy-step-sep`, `.tdy-grid-2` (2-col with `@media(max-width:640px)` 1-col fallback), `.tdy-kpi-grid` / `.tdy-kpi`, `.tdy-prog-track` / `.tdy-prog-fill`.
2. **Add `mkBrandSvg()`** right before `mkModal` using `document.createElementNS("http://www.w3.org/2000/svg", ...)` to render the `22×22px` circular `#0b5d56` TdyTools `d>` emblem (`viewBox="0 0 100 100"`), and prepend it to `titleRow` in `mkModal`.
3. **Sweep all 25 inline hex strings outside `THEME_CSS`** (lines ~648–2219: scan progress bar, `syncMsg`, `footerCount`, subject card titles/hints/chips, dropzone title/sub, column mapping chips, `footNote`, `tdF`, summary progress colors) using the 1-to-1 Old Hex → New Hex table in `/DESIGN.md`.

---

### Phase 2 — Per-Screen Structural Layout Upgrades (`C1`–`C4`)

Keep all business logic, event handlers, and DOM selectors intact while applying these non-breaking layout upgrades:
- **C1 (CourseList Modal — `m` at ~L693):** Inherits light header + `d>` emblem + `#AA4400` semester badge + `#0B5D56` primary CTA + crisp `#CBD5E1` cards & preset chips.
- **C2 (Grade Input Modal — `pm` at ~L1448):**
  - Add `mkStepper(1)` at the top of `pm.body` (`1. Nạp dữ liệu` active → `2. Xem trước & Đối chiếu` → `3. Lưu lên UMS`).
  - Wrap `dropZone` (left) and `pasteCard` (right) in `.tdy-grid-2` with `dropZone.style.marginBottom = "0"` so both input modes sit side-by-side on desktop and stack cleanly below `640px`.
- **C3 (Preview Modal — `vm` at ~L1742):**
  - Add `mkStepper(2)` at the top of `vm.body` (Step 1 done `✓`, Step 2 active).
  - Keep existing column mapping bar, `Chỉ điền ô trống` checkbox, stat badges, and full-grid bordered table styled with Variant C tokens. (Optional if under 64KB budget: add lightweight filter pills `Tất cả` / `Chỉ ô thay đổi` / `Lỗi` that toggle `tr.style.display` without changing `currentPlan` or save logic.)
- **C4 (Summary Modal — `m` at ~L2187):**
  - Add a 3-card `.tdy-kpi-grid` above the progress table (`Sĩ số lớp`, `Cột KT đang mở`, `Tiến độ trung bình` in `#0B5D56`).
  - Render an inline `.tdy-prog-track` / `.tdy-prog-fill` bar next to `filled/total SV (pct%)` in each table row.
- **Optional Companion Sync:** If `preview/preview.css` or `docs/index.html` references old `#365f91` / `#337ab7` header/button colors, align them with `#0B5D56` so the local preview sandbox and GitHub Pages landing page match Variant C.

---

### Phase 3 — Exact Repo Verification Gates

Run all repository checks and report exact **PASS / FAIL** results:
1. `npm run test:preview`
2. `npm run release` (runs `npm run build && npm run verify`)
3. Confirm in the build output:
   - `dist/TdyTools-UMS-Grade-Helper-v*.zip` built cleanly.
   - `dist/NhapDiem_v*_Bookmarklet.js` is `< 65,536` chars, 1 line, 0 `%XX`, pure printable ASCII.
   - `ALL VERIFICATION CHECKS PASSED!` from `scripts/verify.mjs`.
4. Visually inspect all 4 modals (`C1`–`C4`) in `npm run preview` (`http://localhost:...`) at `1280×800` and verify zero text clipping, crisp full-grid borders, `#0B5D56` CTAs, `#AA4400` semester badge, and no console errors.
```
