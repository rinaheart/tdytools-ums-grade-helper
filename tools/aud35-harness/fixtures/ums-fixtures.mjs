/**
 * In-memory synthetic fixtures for AUD-35A / Phase 2.
 *
 * Strictly synthetic data only:
 * - Zero real student IDs, names, scores, cookies, tokens, or Production data.
 * - Zero external CSS/JS/font/image/iframe subresources.
 * - Zero POST endpoints allowed.
 */

export const SYNTHETIC_UMS_ORIGIN = "https://cd.huemed-univ.edu.vn";
export const SCENARIO_D_URL = "https://example.com/";
export const NEGATIVE_PROBE_URL = "https://blocked.invalid/";

export const SYNTHETIC_CLASS_PRIMARY = "2026-2027.1.AUD35A.001";
export const SYNTHETIC_CLASS_SECONDARY = "2026-2027.1.AUD35A.002";

export const SYNTHETIC_STUDENTS = [
  { msv: "26AUD0001", name: "Sinh Vien Mau 01", kt1: "0.0", kt2: "0.0" },
  { msv: "26AUD0002", name: "Sinh Vien Mau 02", kt1: "7.0", kt2: "0.0" },
  { msv: "26AUD0003", name: "Sinh Vien Mau 03", kt1: "0.0", kt2: "6.5" },
  { msv: "26AUD0004", name: "Sinh Vien Mau 04", kt1: "8.0", kt2: "0.0" },
  { msv: "26AUD0005", name: "Sinh Vien Mau 05", kt1: "0.0", kt2: "0.0" },
];

export const SCENARIO_POLICIES = {
  A: {
    id: "A",
    name: "Scenario A — Strict CSP (No Trusted Types)",
    description: "Synthetic UMS origin with strict CSP header (default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none').",
    csp: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; connect-src 'self'",
    entryUrl: `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/MiddleCourseMarkInput/${SYNTHETIC_CLASS_PRIMARY}/`,
    courseListUrl: `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/CourseList`,
  },
  B: {
    id: "B",
    name: "Scenario B — Trusted Types Enforcement (HTML + XML separation)",
    description: "Synthetic UMS origin enforcing require-trusted-types-for 'script' for Phase 2 read-only observation of DOMParser 1170 (application/xml), 1408 (text/html), and 2479 (text/html).",
    csp: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; connect-src 'self'; require-trusted-types-for 'script'",
    entryUrl: `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/MiddleCourseMarkInput/${SYNTHETIC_CLASS_PRIMARY}/`,
    courseListUrl: `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/CourseList`,
  },
  C: {
    id: "C",
    name: "Scenario C — Strict Trusted Types (trusted-types 'none')",
    description: "Synthetic UMS origin with require-trusted-types-for 'script' and trusted-types 'none' (no policy creation allowed; zero default policy).",
    csp: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; connect-src 'self'; require-trusted-types-for 'script'; trusted-types 'none'",
    entryUrl: `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/CourseList`,
    courseListUrl: `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/CourseList`,
  },
  D: {
    id: "D",
    name: "Scenario D — Wrong-Origin Top-Level Blank Document",
    description: "In-memory minimal blank HTML fulfilled for GET https://example.com/ with zero external subresources for Phase 2 wrong-origin toolbar click check.",
    csp: "default-src 'none'; base-uri 'none'",
    entryUrl: SCENARIO_D_URL,
  },
};

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildCourseListHtml(scenarioId) {
  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>AUD-35A Synthetic UMS CourseList (Scenario ${escapeHtml(scenarioId)})</title>
</head>
<body>
  <div id="divThietLapHocKy">
    <span class="hitec-year">Học kỳ 1 · 2026-2027 (Synthetic Fixture)</span>
  </div>
  <main>
    <h1>Kế hoạch giảng dạy — Synthetic Fixture (Scenario ${escapeHtml(scenarioId)})</h1>
    <p>In-memory fixture only. Do NOT save or submit POST.</p>
    <p>
      <a href="/giangvien/Teaching/MiddleCourseMarkInput/${SYNTHETIC_CLASS_PRIMARY}/">Mở trang Nhập điểm Synthetic (${SYNTHETIC_CLASS_PRIMARY})</a>
    </p>
    <table class="table table-bordered">
      <thead>
        <tr>
          <th>STT</th>
          <th>Lớp học phần</th>
          <th>Nhóm</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>1</td>
          <td><strong>Học phần Mẫu AUD-35A - Nhóm 01</strong><br /><a href="/giangvien/Course/Details/${SYNTHETIC_CLASS_PRIMARY}/">${SYNTHETIC_CLASS_PRIMARY}</a></td>
          <td>Nhóm 01</td>
        </tr>
        <tr>
          <td>2</td>
          <td><strong>Học phần Mẫu AUD-35A - Nhóm 02</strong><br /><a href="/giangvien/Course/Details/${SYNTHETIC_CLASS_SECONDARY}/">${SYNTHETIC_CLASS_SECONDARY}</a></td>
          <td>Nhóm 02</td>
        </tr>
      </tbody>
    </table>
  </main>
</body>
</html>`;
}

function buildCourseDetailsHtml(classCode) {
  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>AUD-35A Synthetic Course Details (${escapeHtml(classCode)})</title>
</head>
<body>
  <h1>Synthetic Course Details: ${escapeHtml(classCode)}</h1>
</body>
</html>`;
}

function buildMiddleCourseMarkHtml(classCode) {
  const weights = classCode === SYNTHETIC_CLASS_PRIMARY ? [1, 2, 0, 0, 0] : [0, 0, 0, 0, 0];
  const hiddenInputs = weights
    .map((w, idx) => `<input type="hidden" name="hsDiemKT${idx + 1}" value="${w}" />`)
    .join("");
  const rows = SYNTHETIC_STUDENTS.map(
    (sv, idx) =>
      `<tr><td>${idx + 1}</td><td>${escapeHtml(sv.msv)}</td><td>${escapeHtml(sv.name)}</td><td>${escapeHtml(sv.kt1)}</td><td>${escapeHtml(sv.kt2)}</td></tr>`
  ).join("");

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>AUD-35A Synthetic MiddleCourseMark (${escapeHtml(classCode)})</title>
</head>
<body>
  ${hiddenInputs}
  <table class="table table-bordered">
    <thead>
      <tr>
        <th>STT</th>
        <th>Mã SV</th>
        <th>Họ và tên</th>
        <th>Điểm KT1</th>
        <th>Điểm KT2</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`;
}

function buildMiddleCourseMarkInputHtml(classCode, col, scenarioId) {
  const rows = SYNTHETIC_STUDENTS.map((sv, idx) => {
    const val = col === "2" ? sv.kt2 : sv.kt1;
    return `<tr>
      <td>${idx + 1}</td>
      <td>${escapeHtml(sv.msv)}<input type="hidden" name="sinhvien[]" value="${escapeHtml(sv.msv)}" /></td>
      <td>${escapeHtml(sv.name)}</td>
      <td><input type="text" class="input-diem" name="diem[]" value="${escapeHtml(val)}" /></td>
    </tr>`;
  }).join("");

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>AUD-35A Synthetic UMS MarkInput KT${escapeHtml(col)} (Scenario ${escapeHtml(scenarioId)})</title>
</head>
<body>
  <div id="divThietLapHocKy">
    <span class="hitec-year">Học kỳ 1 · 2026-2027 (Synthetic Fixture)</span>
  </div>
  <main>
    <h1>Nhập điểm QTHT Synthetic — ${escapeHtml(classCode)} (Cột KT${escapeHtml(col)}, Scenario ${escapeHtml(scenarioId)})</h1>
    <p>Read-only audit fixture. Do NOT click Save (0-POST policy).</p>
    <p><a href="/giangvien/Teaching/CourseList">Quay lại CourseList Synthetic (cho call site 1408)</a></p>
    <form id="formDiemQTHT">
      <input type="hidden" name="lophocphan" value="${escapeHtml(classCode)}" />
      <input type="hidden" name="cotdiem" value="${escapeHtml(col)}" />
      <input type="hidden" class="input-cotdiem" value="1" />
      <input type="hidden" class="input-cotdiem" value="2" />
      <table class="table table-bordered">
        <thead>
          <tr>
            <th>STT</th>
            <th>Mã SV</th>
            <th>Họ và tên</th>
            <th>Điểm KT${escapeHtml(col)}</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </form>
  </main>
</body>
</html>`;
}

function buildScenarioDBlankHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>AUD-35A Wrong-Origin Fixture</title>
</head>
<body>
  <h1>AUD-35A Scenario D — Wrong-Origin Blank Fixture</h1>
  <p>Minimal in-memory HTML document for GET https://example.com/ (no external scripts, CSS, images, iframes, or redirects).</p>
</body>
</html>`;
}

/**
 * Builds the explicit GET-only allowlist map for a scenario.
 * Every entry maps exact URL -> { status, contentType, headers, body }.
 */
export function buildScenarioAllowlist(scenarioId) {
  const policy = SCENARIO_POLICIES[scenarioId];
  if (!policy) {
    throw new Error(`Unknown scenario: ${scenarioId}. Expected A, B, C, or D.`);
  }

  const allowlist = new Map();

  if (scenarioId === "D") {
    allowlist.set(SCENARIO_D_URL, {
      status: 200,
      contentType: "text/html; charset=utf-8",
      headers: {
        "Content-Security-Policy": policy.csp,
        "X-AUD35-Fixture": "scenario-D-in-memory",
      },
      body: buildScenarioDBlankHtml(),
    });
    return allowlist;
  }

  const baseHeaders = {
    "Content-Security-Policy": policy.csp,
    "X-AUD35-Fixture": `scenario-${scenarioId}-in-memory`,
  };

  const htmlEntry = (body) => ({
    status: 200,
    contentType: "text/html; charset=utf-8",
    headers: { ...baseHeaders },
    body,
  });

  // CourseList routes (triggers DOMParser call site 1408 via scanSingleClass in Phase 2)
  allowlist.set(`${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/CourseList`, htmlEntry(buildCourseListHtml(scenarioId)));
  allowlist.set(`${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/CourseList/`, htmlEntry(buildCourseListHtml(scenarioId)));

  // Course Details + MiddleCourseMark routes (read-only GETs)
  for (const code of [SYNTHETIC_CLASS_PRIMARY, SYNTHETIC_CLASS_SECONDARY]) {
    allowlist.set(`${SYNTHETIC_UMS_ORIGIN}/giangvien/Course/Details/${code}/`, htmlEntry(buildCourseDetailsHtml(code)));
    allowlist.set(`${SYNTHETIC_UMS_ORIGIN}/giangvien/Course/Details/${code}`, htmlEntry(buildCourseDetailsHtml(code)));
    allowlist.set(`${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/MiddleCourseMark/${code}/`, htmlEntry(buildMiddleCourseMarkHtml(code)));
    allowlist.set(`${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/MiddleCourseMark/${code}`, htmlEntry(buildMiddleCourseMarkHtml(code)));
  }

  // MiddleCourseMarkInput routes (col 1 & col 2 — triggers DOMParser 1170 on XLSX upload & 2479 on multi-col prefetch in Phase 2)
  allowlist.set(
    `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/MiddleCourseMarkInput/${SYNTHETIC_CLASS_PRIMARY}/`,
    htmlEntry(buildMiddleCourseMarkInputHtml(SYNTHETIC_CLASS_PRIMARY, "1", scenarioId))
  );
  allowlist.set(
    `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/MiddleCourseMarkInput/${SYNTHETIC_CLASS_PRIMARY}/?col=1`,
    htmlEntry(buildMiddleCourseMarkInputHtml(SYNTHETIC_CLASS_PRIMARY, "1", scenarioId))
  );
  allowlist.set(
    `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/MiddleCourseMarkInput/${SYNTHETIC_CLASS_PRIMARY}/?col=2`,
    htmlEntry(buildMiddleCourseMarkInputHtml(SYNTHETIC_CLASS_PRIMARY, "2", scenarioId))
  );

  return allowlist;
}

/**
 * Combined allowlist used exclusively for Phase 1 automated routing verification
 * (covers synthetic UMS HTTPS + Scenario D https://example.com/, while keeping
 * https://blocked.invalid/ strictly outside the allowlist).
 */
export function buildPhase1RoutingAllowlist() {
  const allowlist = buildScenarioAllowlist("A");
  const scenarioD = buildScenarioAllowlist("D");
  for (const [url, res] of scenarioD.entries()) {
    allowlist.set(url, res);
  }
  return allowlist;
}
