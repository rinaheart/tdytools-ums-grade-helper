// Local-only in-memory mock of UMS endpoints & demo dataset (15 students) for UI/UX Preview Studio.
// Never packaged into dist/ extension or bookmarklet builds.

const DEMO_STUDENTS = [
  { msv: "24Y1001", name: "Nguyễn Minh Anh", dob: "14/03/2006", lopSh: "CĐ ĐD K18A" },
  { msv: "24Y1002", name: "Trần Quốc Bảo", dob: "22/07/2006", lopSh: "CĐ ĐD K18A" },
  { msv: "24Y1003", name: "Lê Thị Hồng Châu", dob: "05/11/2006", lopSh: "CĐ ĐD K18A" },
  { msv: "24Y1004", name: "Phạm Đức Duy", dob: "19/01/2006", lopSh: "CĐ ĐD K18A" },
  { msv: "24Y1005", name: "Hoàng Thảo Nguyên", dob: "30/05/2006", lopSh: "CĐ ĐD K18A" },
  { msv: "24Y1006", name: "Vũ Gia Huy", dob: "11/09/2006", lopSh: "CĐ ĐD K18A" },
  { msv: "24Y1007", name: "Đặng Khánh Linh", dob: "08/02/2006", lopSh: "CĐ ĐD K18A" },
  { msv: "24Y1008", name: "Bùi Thanh Tùng", dob: "27/08/2006", lopSh: "CĐ ĐD K18A" },
  { msv: "24Y1009", name: "Đỗ Ngọc Trâm", dob: "16/04/2006", lopSh: "CĐ ĐD K18A" },
  { msv: "24Y1010", name: "Ngô Hoàng Nam", dob: "03/12/2006", lopSh: "CĐ ĐD K18A" },
  { msv: "24Y1011", name: "Phan Thị Mỹ Duyên", dob: "25/06/2006", lopSh: "CĐ ĐD K18A" },
  { msv: "24Y1012", name: "Lý Tuấn Kiệt", dob: "09/10/2006", lopSh: "CĐ ĐD K18A" },
  { msv: "24Y1013", name: "Tôn Nữ Bảo Ngọc", dob: "18/05/2006", lopSh: "CĐ ĐD K18A" },
  { msv: "24Y1014", name: "Huỳnh Công Minh", dob: "02/09/2006", lopSh: "CĐ ĐD K18A" },
  { msv: "24Y1015", name: "Võ Thị Phương Thảo", dob: "21/11/2006", lopSh: "CĐ ĐD K18A" },
];

const INITIAL_CLASSES = [
  {
    code: "2026-2027.1.YCS101.001",
    subjectCode: "YCS101",
    subjectName: "Giải phẫu học đại cương",
    groupName: "Nhóm 01",
    lopSh: "CĐ ĐD K18A",
    credits: 3,
    weights: [0, 0, 0, 0, 0],
    scores: { "1": {}, "2": {}, "3": {} },
    lockedMsvs: [],
  },
  {
    code: "2026-2027.1.YCS101.002",
    subjectCode: "YCS101",
    subjectName: "Giải phẫu học đại cương",
    groupName: "Nhóm 02",
    lopSh: "CĐ ĐD K18B",
    credits: 3,
    weights: [0, 0, 0, 0, 0],
    scores: { "1": {}, "2": {}, "3": {} },
    lockedMsvs: [],
  },
  {
    code: "2026-2027.1.SIN204.001",
    subjectCode: "SIN204",
    subjectName: "Sinh lý học cơ sở",
    groupName: "Nhóm 01",
    lopSh: "CĐ ĐD K18A",
    credits: 3,
    weights: [1, 2, 1, 0, 0],
    scores: {
      "1": {
        "24Y1001": "8.0",
        "24Y1002": "7.5",
        "24Y1003": "0.0",
        "24Y1004": "9.0",
        "24Y1005": "6.5",
        "24Y1006": "0.0",
        "24Y1007": "8.5",
        "24Y1008": "7.0",
        "24Y1009": "8.0",
        "24Y1010": "0.0",
        "24Y1011": "7.5",
        "24Y1012": "0.0",
        "24Y1013": "9.0",
        "24Y1014": "0.0",
        "24Y1015": "8.5",
      },
      "2": {
        "24Y1001": "8.5",
        "24Y1002": "0.0",
        "24Y1003": "0.0",
        "24Y1004": "9.5",
        "24Y1005": "0.0",
        "24Y1006": "0.0",
        "24Y1007": "7.5",
        "24Y1008": "0.0",
        "24Y1009": "8.0",
        "24Y1010": "0.0",
        "24Y1011": "0.0",
        "24Y1012": "7.0",
        "24Y1013": "0.0",
        "24Y1014": "0.0",
        "24Y1015": "8.0",
      },
      "3": {
        "24Y1001": "8.0",
        "24Y1004": "9.0",
        "24Y1013": "8.5",
      },
    },
    lockedMsvs: [],
  },
  {
    code: "2026-2027.1.SIN204.002",
    subjectCode: "SIN204",
    subjectName: "Sinh lý học cơ sở",
    groupName: "Nhóm 02",
    lopSh: "CĐ ĐD K18B",
    credits: 3,
    weights: [1, 1, 0, 0, 0],
    scores: { "1": {}, "2": {}, "3": {} },
    lockedMsvs: [],
  },
  {
    code: "2026-2027.1.DLS302.001",
    subjectCode: "DLS302",
    subjectName: "Dược lý lâm sàng",
    groupName: "Nhóm 01",
    lopSh: "CĐ DS K18A",
    credits: 2,
    weights: [1, 2, 0, 0, 0],
    scores: { "1": {}, "2": {}, "3": {} },
    lockedMsvs: [],
  },
  {
    code: "2026-2027.1.DLS302.002",
    subjectCode: "DLS302",
    subjectName: "Dược lý lâm sàng",
    groupName: "Nhóm 02",
    lopSh: "CĐ DS K18B",
    credits: 2,
    weights: [0, 0, 0, 0, 0],
    scores: { "1": {}, "2": {}, "3": {} },
    lockedMsvs: [],
  },
];

function cloneClasses() {
  return JSON.parse(JSON.stringify(INITIAL_CLASSES));
}

function escapeXml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function createMockUmsStore() {
  let classes = cloneClasses();
  let delayMs = 20;

  const getClass = (code) => classes.find((c) => c.code === code) || classes[2];
  const listClasses = () => classes;
  const reset = () => {
    classes = cloneClasses();
  };
  const setDelay = (ms) => {
    delayMs = Math.max(0, Math.min(500, Number(ms) || 0));
  };

  function buildMiddleCourseMarkHtml(cls) {
    const inputs = cls.weights
      .map((w, idx) => `<input type="hidden" name="hsDiemKT${idx + 1}" value="${w}" />`)
      .join("");
    const rows = DEMO_STUDENTS.map((sv, idx) => {
      const k1 = cls.scores["1"]?.[sv.msv] || "0.0";
      const k2 = cls.scores["2"]?.[sv.msv] || "0.0";
      const k3 = cls.scores["3"]?.[sv.msv] || "0.0";
      return `<tr><td>${idx + 1}</td><td>${escapeXml(sv.msv)}</td><td>${escapeXml(sv.name)}</td><td>${escapeXml(k1)}</td><td>${escapeXml(k2)}</td><td>${escapeXml(k3)}</td></tr>`;
    }).join("");
    return `<!doctype html><html><body>${inputs}<table class="table table-bordered"><thead><tr><th>STT</th><th>Mã SV</th><th>Họ và tên</th><th>Điểm KT1</th><th>Điểm KT2</th><th>Điểm KT3</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
  }

  function buildMiddleCourseMarkInputHtml(cls, col) {
    const colScores = cls.scores[col] || {};
    const rows = DEMO_STUDENTS.map((sv, idx) => {
      const val = colScores[sv.msv] ?? "0.0";
      return `<tr><td>${idx + 1}</td><td>${escapeXml(sv.msv)}<input type="hidden" name="sinhvien[]" value="${escapeXml(sv.msv)}" /></td><td>${escapeXml(sv.name)}</td><td><input type="text" class="input-diem" name="diem[]" value="${escapeXml(val)}" /></td></tr>`;
    }).join("");
    return `<!doctype html><html><body><form id="formDiemQTHT"><input type="hidden" name="__RequestVerificationToken" value="preview-demo-token" /><input type="hidden" name="lophocphan" value="${escapeXml(cls.code)}" /><input type="hidden" name="cotdiem" value="${escapeXml(col)}" /><table class="table table-bordered"><tbody>${rows}</tbody></table></form></body></html>`;
  }

  function installFetchInterceptor() {
    const nativeFetch =
      typeof window.fetch === "function" ? window.fetch.bind(window) : null;

    const mockFetch = async (input, init = {}) => {
      const urlStr = typeof input === "string" ? input : input?.url || "";
      let parsed;
      try {
        parsed = new URL(urlStr, window.location.origin);
      } catch (_) {
        if (nativeFetch) return nativeFetch(input, init);
        return new Response("Invalid URL", { status: 400 });
      }

      const isMockTarget =
        parsed.pathname.startsWith("/giangvien/") &&
        (urlStr.startsWith("/giangvien/") || parsed.origin === window.location.origin);

      if (!isMockTarget) {
        if (nativeFetch) return nativeFetch(input, init);
        return new Response("Network unavailable in sandbox", { status: 503 });
      }
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));

      const p = parsed.pathname;
      const method = (init.method || "GET").toUpperCase();

      // 1. Course Details session bootstrap
      if (/^\/giangvien\/Course\/Details\/([^/]+)\/?$/i.test(p)) {
        return new Response("<html><body>Course Details OK</body></html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }

      // 2. MiddleCourseMark inspect
      const mMark = p.match(/^\/giangvien\/Teaching\/MiddleCourseMark\/([^/]+)\/?$/i);
      if (mMark) {
        const cls = getClass(decodeURIComponent(mMark[1]));
        return new Response(buildMiddleCourseMarkHtml(cls), {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }

      // 3. Save weights config
      const mCfg = p.match(/^\/giangvien\/Teaching\/SaveMiddleCoureMarkConfig\/([^/]+)\/?$/i);
      if (mCfg && method === "POST") {
        const cls = getClass(decodeURIComponent(mCfg[1]));
        const params = new URLSearchParams(String(init.body || ""));
        cls.weights = [1, 2, 3, 4, 5].map((k) => parseInt(params.get("hsDiemKT" + k) || "0", 10) || 0);
        return new Response(JSON.stringify({ Code: 1, Msg: "Đã lưu cấu hình hệ số (Mock)" }), {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }

      // 4. MiddleCourseMarkInput GET column
      const mInputGet = p.match(/^\/giangvien\/Teaching\/MiddleCourseMarkInput\/([^/]+)\/?$/i);
      if (mInputGet && method === "GET") {
        const cls = getClass(decodeURIComponent(mInputGet[1]));
        const col = parsed.searchParams.get("col") || "1";
        return new Response(buildMiddleCourseMarkInputHtml(cls, col), {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }

      // 5. MiddleCourseMarkInput POST save
      if (/^\/giangvien\/Teaching\/MiddleCourseMarkInput\/?$/i.test(p) && method === "POST") {
        const params = new URLSearchParams(String(init.body || ""));
        const lop = params.get("lophocphan") || "";
        const col = params.get("cotdiem") || "1";
        const svs = params.getAll("sinhvien[]");
        const diems = params.getAll("diem[]");
        const cls = getClass(lop);
        if (!cls.scores[col]) cls.scores[col] = {};
        svs.forEach((sv, idx) => {
          cls.scores[col][sv] = diems[idx] ?? "";
        });
        return new Response(JSON.stringify({ Code: 1, Msg: "Đã lưu điểm thành công (Mock)" }), {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }

      return new Response(JSON.stringify({ Code: 0, Msg: "Unknown mock endpoint: " + p }), { status: 404 });
    };

    window.__TDY_PREVIEW_FETCH__ = mockFetch;

    try {
      window.fetch = mockFetch;
    } catch (_) {
      try {
        const desc = Object.getOwnPropertyDescriptor(window, "fetch");
        if (!desc || desc.configurable) {
          Object.defineProperty(window, "fetch", {
            value: mockFetch,
            writable: true,
            configurable: true,
          });
        }
      } catch (__) {
        // Host locked window.fetch; core preview script uses window.__TDY_PREVIEW_FETCH__ instead.
      }
    }
  }

  return {
    students: DEMO_STUDENTS,
    getClass,
    listClasses,
    reset,
    setDelay,
    installFetchInterceptor,
  };
}

// Build a minimal real valid uncompressed .xlsx File in-browser (15 demo students) for drag-and-drop testing
export function createDemoXlsxFile(fileName = "DSSV_2026-2027.1.SIN204.001.xlsx") {
  const rowsXml = [
    ["STT", "Mã sinh viên", "Họ và tên", "Điểm KT1", "Điểm KT2", "Điểm KT3", "Điểm KT4"],
    ["1", "24Y1001", "Nguyễn Minh Anh", "8.0", "9.0", "8.5", "7.0"],
    ["2", "24Y1002", "Trần Quốc Bảo", "8.1999999999999993", "7.5", "8.0", "6.5"],
    ["3", "24Y1003", "Lê Thị Hồng Châu", "7.5", "8.0", "7.0", "8.0"],
    ["4", "24Y1004", "Phạm Đức Duy", "9.5", "9.0", "9.0", "9.0"],
    ["5", "24Y1005", "Hoàng Thảo Nguyên", "0", "7.0", "7.5", "7.0"],
    ["6", "24Y1006", "Vũ Gia Huy", "8.5", "8.0", "8.0", "8.0"],
    ["7", "24Y1007", "Đặng Khánh Linh", "", "8.5", "9.0", "8.5"],
    ["8", "24Y1008", "Bùi Thanh Tùng", "7.5", "7.0", "7.5", "7.5"],
    ["9", "24Y1009", "Đỗ Ngọc Trâm", "8.0", "8.5", "8.0", "8.0"],
    ["10", "24Y1010", "Ngô Hoàng Nam", "7.0", "7.5", "8.0", "7.5"],
    ["11", "24Y1011", "Phan Thị Mỹ Duyên", "8.5", "8.0", "8.5", "8.0"],
    ["12", "24Y1012", "Lý Tuấn Kiệt", "6.5", "7.0", "7.5", "7.0"],
    ["13", "24Y1013", "Tôn Nữ Bảo Ngọc", "9.0", "9.0", "8.5", "9.0"],
    ["14", "24Y1014", "Huỳnh Công Minh", "7.5", "8.0", "7.5", "8.0"],
    ["15", "24Y1015", "Võ Thị Phương Thảo", "8.5", "8.0", "9.0", "8.5"],
  ]
    .map((cols, rIdx) => {
      const cells = cols
        .map((val, cIdx) => {
          if (val === "") return "";
          const ref = String.fromCharCode(65 + cIdx) + (rIdx + 1);
          const isNumeric = rIdx > 0 && cIdx >= 3 && /^\d+(\.\d+)?$/.test(val);
          if (isNumeric) return `<c r="${ref}"><v>${val}</v></c>`;
          return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(val)}</t></is></c>`;
        })
        .join("");
      return `<row r="${rIdx + 1}">${cells}</row>`;
    })
    .join("");

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`;
  const enc = new TextEncoder();
  const entries = [{ name: "xl/worksheets/sheet1.xml", data: enc.encode(sheetXml) }];

  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  const parts = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const crc = crc32(e.data);
    const lh = new Uint8Array(30);
    const ldv = new DataView(lh.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true);
    ldv.setUint16(6, 0x0800, true);
    ldv.setUint16(8, 0, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, e.data.length, true);
    ldv.setUint32(22, e.data.length, true);
    ldv.setUint16(26, nameBytes.length, true);
    parts.push(lh, nameBytes, e.data);

    const ch = new Uint8Array(46);
    const cdv = new DataView(ch.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0800, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, e.data.length, true);
    cdv.setUint32(24, e.data.length, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint32(42, offset, true);
    centrals.push(ch, nameBytes);
    offset += lh.length + nameBytes.length + e.data.length;
  }

  const centralSize = centrals.reduce((sum, b) => sum + b.length, 0);
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(8, entries.length, true);
  edv.setUint16(10, entries.length, true);
  edv.setUint32(12, centralSize, true);
  edv.setUint32(16, offset, true);

  return new File([...parts, ...centrals, eocd], fileName, {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}
