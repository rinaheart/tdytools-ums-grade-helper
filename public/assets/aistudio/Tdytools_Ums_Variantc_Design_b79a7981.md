---
name: tdytools-ums-grade-helper-variant-c
version: "2026.12.22.2306"
theme: "Variant C — TdyTools Hybrid (Minimal Light Header + UMS Full-Grid Data Tables)"
stitch_project_id: "18154517315118145405"
stitch_screens:
  C1_CourseList_Hybrid: "343d84d79d9f4c2f9fd85fb5060d89dd"
  C2_GradeInput_Hybrid: "66d410cdfb164c80964d84166a418fab"
  C3_Preview_Hybrid: "367202524f074161ba6133a25f4daa1a"
  C4_Summary_Hybrid: "a004058c23074a8fb8565f19308bfd19"
target_host: "https://cd.huemed-univ.edu.vn"
primary_brand: "#0B5D56"
primary_brand_hover: "#094A44"
ums_semester_accent: "#AA4400"
canvas_surface: "#F8FAFC"
card_surface: "#FFFFFF"
border_default: "#CBD5E1"
border_subtle: "#E2E8F0"
table_header_bg: "#E2E8F0"
table_header_border: "#94A3B8"
text_primary: "#0F172A"
text_secondary: "#475569"
text_muted: "#64748B"
font_sans: "'Be Vietnam Pro', -apple-system, BlinkMacSystemFont, 'Segoe UI', Tahoma, Arial, sans-serif"
font_mono: "'JetBrains Mono', Consolas, Menlo, monospace"
radius_modal: "8px"
radius_control: "6px"
radius_badge: "4px"
---

# DESIGN.md — TdyTools UMS Grade Helper (Variant C: TdyTools Hybrid)

This document is the single source of truth for the **Variant C (TdyTools Hybrid)** design system of **TdyTools - UMS Grade Helper (Trợ lý Nhập điểm Tín chỉ)** (`src/core/ums-grade-helper.js`, `preview/preview.css`, `docs/index.html`).

## 1. Design Philosophy

Variant C combines the strongest ergonomics of two worlds:
- **From Academic Minimal Modern (Variant B):** Light `#FFFFFF` modal header with a crisp `3px solid #0B5D56` top accent bar, circular `#0B5D56` TdyTools `d>` vector emblem, `#0B5D56` primary CTAs, `#F8FAFC` airy modal canvas, and generous `8px`/`6px` functional radii.
- **From UMS Native Pro (Variant A):** High-legibility **full-grid bordered tables** (`1px solid #CBD5E1` on all cells, sticky `#E2E8F0` headers with `#94A3B8` bottom divider, `#FFFFFF`/`#F8FAFC` zebra striping) and the recognizable **UMS `#AA4400` semester badge** (`#FFF7ED` fill, `#FDBA74` border) so lecturers scan wide score tables accurately without visual drift.

## 2. Color Tokens & WCAG 2.1 Contrast

| Role | Token / Selector | Hex | Contrast vs Surface | Usage |
| :--- | :--- | :--- | :--- | :--- |
| Brand Primary | `.tdy-btn-primary`, top accent | `#0B5D56` | `7.9:1` vs `#FFFFFF` (AAA) | Primary CTAs, top `3px` modal accent, `d>` emblem, active steps, focus ring |
| Brand Hover | `.tdy-btn-primary:hover` | `#094A44` | `10.1:1` vs `#FFFFFF` (AAA) | Hover state for primary buttons |
| Brand Soft Tint | `.tdy-note-info`, `.tdy-dz`, row hover | `#F0FDFA` | — | Info callouts, Excel dropzone fill, new score cells, table row hover |
| Brand Soft Border | `.tdy-note-info`, `.tdy-b-new` | `#99F6E4` | — | Border for teal badges & callouts |
| UMS Semester Accent | `.tdy-year`, `.tdy-b-zc` | `#AA4400` | `5.8:1` vs `#FFF7ED` (AA) | Semester pill text (`Học kỳ 1 · 2026–2027`) |
| UMS Semester Fill | `.tdy-year` background / border | `#FFF7ED` / `#FDBA74` | — | Semester pill surface & border |
| Modal Backdrop | `#tdy-nhapdiem-overlay` | `rgba(15, 23, 42, 0.45)` | — | Dimmed backdrop over UMS page |
| Modal Canvas | `.tdy-body`, `.tdy-box` | `#F8FAFC` | — | Main scrollable modal workspace |
| Card / Header / Footer | `.tdy-head`, `.tdy-panel`, `.tdy-foot` | `#FFFFFF` | — | Elevated clean containers |
| Border Default | `.tdy-panel`, `.tdy-tbl th/td`, inputs | `#CBD5E1` | `1.5:1` subtle grid / crisp 1px | Full-grid table borders, cards, buttons |
| Border Subtle | `.tdy-head` bottom, `.tdy-foot` top | `#E2E8F0` | — | Structural dividers |
| Sticky Table Header | `.tdy-tbl thead th` | `#E2E8F0` (bottom `#94A3B8`) | `14.1:1` (`#0F172A` text) | Sticky header row in data tables |
| Text Primary | Body, titles, table cells | `#0F172A` | `17.8:1` vs `#FFFFFF` (AAA) | Headings, MSSV, scores, primary labels |
| Text Secondary | `.tdy-sub`, secondary buttons | `#475569` / `#334155` | `7.6:1` / `10.4:1` (AAA) | Subtitles, helper notes, secondary labels |
| Text Muted | `.tdy-c-neu`, `.tdy-kpi-lbl` | `#64748B` | `4.7:1` vs `#FFFFFF` (AA) | Unchanged cells, placeholders, *"Chưa mở hệ số"* |
| Semantic Success | `.tdy-note-ok`, `.tdy-btn-success` | `#15803D` (`#ECFDF5` / `#A7F3D0`) | `5.1:1` vs `#FFFFFF` (AA) | Saved status, 100% progress, completed steps |
| Semantic Warning | `.tdy-note-warn`, `.tdy-b-ow` | `#B45309` (`#FFFBEB` / `#FDE68A`) | `5.0:1` vs `#FFFBEB` (AA) | Overwrite badges, mixed weight warnings |
| Semantic Danger | `.tdy-note-err`, `.tdy-btn-danger` | `#B91C1C` / `#DC2626` (`#FEF2F2` / `#FECACA`) | `6.4:1` vs `#FEF2F2` (AA) | Validation errors, `<80%` wrong-class block |
| Log Console | `.tdy-log` | `#0F172A` bg / `#E2E8F0` text | `14.1:1` (AAA) | Live batch-save log output |

## 3. 1-to-1 Legacy Hex Migration Map (`src/core/ums-grade-helper.js`)

| Legacy UMS Hex | Variant C Replacement | Scope |
| :--- | :--- | :--- |
| `#365f91` / `#2b4c75` (dark blue modal header) | `#ffffff` header + `border-top: 3px solid #0b5d56` + `border-bottom: 1px solid #e2e8f0` | `.tdy-head`, `.tdy-box` |
| `#337ab7` / `#2e6da4` / `#286090` / `#204d74` | `#0b5d56` (hover `#094a44`) | `.tdy-btn-primary`, progress bar, dropzone border |
| `#004275` | `#0b5d56` (accent/links/chips) or `#0f172a` (section headings) | `.tdy-sec-title`, `.tdy-note-info`, inline styles |
| `#5cb85c` / `#4cae4c` / `#449d44` | `#15803d` (hover `#166534`) | `.tdy-btn-success` |
| `#f0ad4e` / `#eea236` / `#ec971f` | `#d97706` (hover `#b45309`) | `.tdy-btn-warn` |
| `#d9534f` / `#d43f3a` / `#c9302c` | `#dc2626` (hover `#b91c1c`) | `.tdy-btn-danger` |
| `#f2f2f2` / `#f3f3f3` / `#f9f9f9` | `#f8fafc` | `.tdy-body`, zebra even row, subtle containers |
| `#d9d9d9` / `#dddddd` / `#cccccc` / `#999999` | `#cbd5e1` (borders), `#e2e8f0` (dividers) | `.tdy-panel`, `.tdy-tbl th/td`, `.tdy-inp` |
| `#d2d2d2` / `#bbbbbb` | `#e2e8f0` / `#94a3b8` | `.tdy-tbl thead th` |
| `#000000` / `#333333` / `#555555` | `#0f172a` / `#334155` / `#475569` | Text hierarchy |
| `#eaf3fb` / `#bcd7ee` | `#f0fdfa` / `#99f6e4` | Info notes, dropzone hover, table row hover |
| `#eef9f0` / `#b7dfb9` / `#1e6b34` | `#ecfdf5` / `#a7f3d0` / `#15803d` | Success notes & chips |
| `#fcf8e3` / `#faebcc` / `#8a5300` / `#b84400` | `#fffbeb` / `#fde68a` / `#b45309` | Warning notes & overwrite cells |
| `#f2dede` / `#ebccd1` / `#a94442` | `#fef2f2` / `#fecaca` / `#b91c1c` | Error notes & invalid score cells |
| `#062f3c` / `#04212b` | `#0f172a` / `#1e293b` | `.tdy-log` console |

## 4. Typography, Radii & CSP Rules

- **CSP-Safe Font Stack (CRITICAL):** Inside `src/core/ums-grade-helper.js` (injected into `cd.huemed-univ.edu.vn`), **never** inject external `<link href="https://fonts.googleapis.com/...">` tags. Use system-fallback stacks that pick up local fonts if present without external network calls:
  - Sans: `'Be Vietnam Pro', -apple-system, BlinkMacSystemFont, 'Segoe UI', Tahoma, Arial, sans-serif`
  - Mono: `'JetBrains Mono', Consolas, Menlo, monospace` (`font-variant-numeric: tabular-nums` on all scores, MSSV, and counters).
- **Google Fonts Allowed Only In:** `preview/index.html`, `preview/sandbox.html`, and `docs/index.html` (static site/sandbox).
- **Functional Radii:** `8px` (modal shell, panels, dropzone, table wrapper, KPI cards), `6px` (buttons, inputs, selects, close button, notes), `4px` (status & semester badges), `0px` (inner `td`/`th` cells for crisp grid intersections).
- **Inline SVG Safety Rule:** All inline SVG icons (such as the `22×22px` TdyTools `d>` circular emblem in `mkModal`) **MUST** be constructed using `document.createElementNS("http://www.w3.org/2000/svg", ...)`. Never use `.innerHTML =` or `.insertAdjacentHTML(...)` (strictly enforced by `scripts/verify.mjs`).

## 5. Core Modal Specifications (`C1`–`C4`)

- **Shared Modal Shell (`mkModal`):** White header (`#FFFFFF`), `3px solid #0B5D56` top border on `.tdy-box`, `22×22px` TdyTools `d>` SVG emblem left of bold `#0F172A` title, `#AA4400` semester badge `.tdy-year`, `#475569` subtitle, `32×32px` close `×` button, `#F8FAFC` scrollable body, `#FFFFFF` sticky footer.
- **C1 — CourseList (Cấu hình Hệ số QTHT):** Filter controls (`Tất cả` / `Chưa cài` / `Đã cài`), utility actions (`Copy Excel`, `Copy Zalo`, `Dán quy định chung`), per-subject cards with quick preset chips (`1, 2`, `1, 1, 2`, `1, 1, 1, 2`) + input, full-grid bordered class list, safety checkboxes (`Bảo vệ lớp đã có điểm`, `Chỉ lớp chưa cài`, `Xác nhận thay đổi`), primary `#0B5D56` CTA.
- **C2 — Grade Input (Nạp điểm QTHT):** 3-step Stepper (`1. Nạp dữ liệu` active) + 2-column `.tdy-grid-2` layout (`1fr 1fr`, collapses to `1fr` below `640px`): dashed `#0B5D56` / `#F0FDFA` Excel `.xlsx` dropzone on the left, monospace paste textarea on the right, primary `#0B5D56` CTA (`Xem trước →`).
- **C3 — Preview & Reconciliation (Xem trước & Đối chiếu):** 3-step Stepper (`2. Xem trước & Đối chiếu` active), column mapping panel, `Chỉ điền ô trống` checkbox, stat badges (`Điền mới`, `Ghi đè`, `Giữ cũ`, `Lỗi`), full-grid bordered preview table (`MSSV (File)`, `MSSV (UMS)`, `Họ tên`, dynamic KT columns) with `#F0FDFA` new-score cells and `#FFFBEB` overwrite cells, primary `#0B5D56` Save CTA locked when `noChanges === true`.
- **C4 — Summary (Tiến độ Nhập điểm QTHT):** 3-card `.tdy-kpi-grid` (`Sĩ số lớp`, `Cột KT đang mở`, `Tiến độ trung bình` in `#0B5D56`), full-grid bordered progress table with inline `.tdy-prog-track` / `.tdy-prog-fill` bars, primary `#0B5D56` CTA (`Mở trang Nhập điểm`).

## 6. Delivery Gate

Before any release or PR merge, all of the following MUST pass:
1. `npm run test:preview` — Preview logic unit tests pass.
2. `npm run build` — Generates Chrome Extension ZIP, single-line ASCII Bookmarklet, and synced `docs/latest.json`.
3. `npm run verify` — Passes Manifest V3 audit, `< 65,536`-char Bookmarklet budget, zero `innerHTML`/`eval` sinks, core regression assertions, and zero privacy leaks.
