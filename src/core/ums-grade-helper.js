(async () => {
  const HS_ALLOWED = [1, 2];
  const ALLOWED_ORIGIN = "https://cd.huemed-univ.edu.vn";
  const MAX_XLSX_BYTES = 15 * 1024 * 1024;
  const MAX_XML_BYTES = 20 * 1024 * 1024;
  const MAX_XLSX_COLS = 500;
  const VER = "v__TDY_VERSION_NAME__";
  const TITLE = "__TDY_TITLE_PREFIX__ | " + VER;
  const OVERLAY_ID = "tdy-nhapdiem-overlay";
  const LS_KEY = "tdy_ums_hs_history_v1";
  const path = location.pathname;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const parseJsonSafe = (res, txt) => {
    try {
      return JSON.parse(txt);
    } catch (_) {
      throw new Error("Ph\u1ea3n h\u1ed3i m\u00e1y ch\u1ee7 kh\u00f4ng h\u1ee3p l\u1ec7 (HTTP " + (res ? res.status : "?") + ")");
    }
  };

  const normText = (s) =>
    String(s || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\u0111/g, "d")
      .replace(/\u0110/g, "d")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();

  const getSemesterLabel = () => {
    const span = document.querySelector("#divThietLapHocKy .hitec-year, .hitec-year");
    if (span) {
      const txt = (span.textContent || "").replace(/\s+/g, " ").trim();
      if (txt) return txt;
    }
    const hk = document.querySelector("#hocky, select[name='hocky']");
    const nh = document.querySelector("#namhoc, select[name='namhoc']");
    if (hk || nh) {
      const hkTxt = hk && hk.options && hk.selectedIndex >= 0 ? hk.options[hk.selectedIndex].textContent.trim() : "";
      const nhTxt = nh && nh.options && nh.selectedIndex >= 0 ? nh.options[nh.selectedIndex].textContent.trim() : "";
      const joined = [hkTxt, nhTxt ? "n\u0103m h\u1ecdc: " + nhTxt : ""].filter(Boolean).join(", ");
      if (joined) return joined;
    }
    return "";
  };

  const SEM_LABEL = getSemesterLabel();

  const lsLoad = () => {
    const out = Object.create(null);
    try {
      const parsed = JSON.parse(localStorage.getItem(LS_KEY) || "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const k of Object.keys(parsed)) {
          if (typeof parsed[k] === "string") out[k] = parsed[k];
        }
      }
    } catch (_) {}
    return out;
  };
  const lsSave = (map) => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(map));
    } catch (_) {}
  };

  const checkSession = (res, html) => {
    if (res && res.url && /\/Account\/Login/i.test(res.url)) {
      throw new Error("H\u1ebft phi\u00ean \u0111\u0103ng nh\u1eadp UMS \u2014 h\u00e3y \u0111\u0103ng nh\u1eadp l\u1ea1i r\u1ed3i ch\u1ea1y l\u1ea1i tool.");
    }
    if (
      typeof html === "string" &&
      (/action=["'][^"']*\/Account\/Login/i.test(html) ||
        (/name=["']Password["']/i.test(html) && /name=["']UserName["']/i.test(html)))
    ) {
      throw new Error("H\u1ebft phi\u00ean \u0111\u0103ng nh\u1eadp UMS \u2014 h\u00e3y \u0111\u0103ng nh\u1eadp l\u1ea1i r\u1ed3i ch\u1ea1y l\u1ea1i tool.");
    }
  };

  const mkEl = (tag, css, text) => {
    const el = document.createElement(tag);
    if (css) el.style.cssText = css;
    if (text !== undefined) el.textContent = text;
    return el;
  };

  const closeExistingModal = () => {
    const prev = document.getElementById(OVERLAY_ID);
    if (prev) {
      if (typeof prev._cleanup === "function") prev._cleanup();
      prev.remove();
    }
  };

  const mkModal = (subtitle, maxW = 860, opts = {}) => {
    closeExistingModal();
    let locked = Boolean(opts.locked);
    let mdOnOv = false;

    const ov = mkEl(
      "div",
      "position:fixed;inset:0;background:rgba(20,25,35,.48);z-index:999999;display:flex;align-items:center;justify-content:center;padding:16px;font-family:system-ui,-apple-system,Segoe UI,sans-serif"
    );
    ov.id = OVERLAY_ID;
    const box = mkEl(
      "div",
      "background:#fff;color:#141923;border:1px solid #cbd5e1;border-radius:4px;width:100%;max-width:" +
        maxW +
        "px;max-height:92vh;display:flex;flex-direction:column;box-shadow:0 12px 32px rgba(15,23,42,.18);overflow:hidden;font-size:13px"
    );
    const head = mkEl(
      "div",
      "padding:14px 20px 12px;border-bottom:1px solid #dce1e7;display:flex;align-items:flex-start;justify-content:space-between;gap:16px;background:#fff;flex-shrink:0"
    );
    const headLeft = mkEl("div", "min-width:0;flex:1");
    const titleRow = mkEl("div", "display:flex;flex-wrap:wrap;align-items:baseline;gap:8px");
    const hTitle = mkEl("div", "font-size:15px;font-weight:700;color:#1b365d;letter-spacing:-0.01em;line-height:1.3", TITLE);
    titleRow.append(hTitle);
    if (SEM_LABEL) {
      const semMeta = mkEl(
        "span",
        "color:#525c6b;font-size:12px;font-weight:400;white-space:nowrap",
        "\u00b7 " + SEM_LABEL
      );
      titleRow.append(semMeta);
    }
    const hSub = mkEl("div", "font-size:12px;color:#525c6b;margin-top:3px;line-height:1.45", subtitle || "");
    headLeft.append(titleRow, hSub);

    const closeBtn = mkEl(
      "button",
      "border:1px solid #dce1e7;background:#fff;color:#525c6b;width:28px;height:28px;border-radius:2px;cursor:pointer;font-size:16px;font-weight:400;line-height:1;flex-shrink:0",
      "\u00d7"
    );
    closeBtn.title = "\u0110\u00f3ng (Esc)";
    head.append(headLeft, closeBtn);

    const body = mkEl("div", "padding:16px 20px;overflow-y:auto;flex:1;min-height:0");
    const footer = mkEl(
      "div",
      "padding:12px 20px;border-top:1px solid #dce1e7;background:#f8f9fa;display:none;flex-shrink:0"
    );

    const onKey = (ev) => {
      if (ev.key === "Escape" && !locked && !opts.lockEsc) close(false);
    };
    const close = (silent = false) => {
      if (!silent && locked) return;
      document.removeEventListener("keydown", onKey);
      if (!silent && typeof opts.onClose === "function") opts.onClose();
      ov.remove();
    };
    ov._cleanup = () => document.removeEventListener("keydown", onKey);
    document.addEventListener("keydown", onKey);
    closeBtn.onclick = () => close(false);
    ov.addEventListener("mousedown", (ev) => {
      mdOnOv = ev.target === ov;
    });
    ov.addEventListener("click", (ev) => {
      if (mdOnOv && ev.target === ov && !locked && !opts.lockBackdrop) close(false);
      mdOnOv = false;
    });

    box.append(head, body, footer);
    ov.append(box);
    document.body.append(ov);
    return {
      ov,
      box,
      body,
      footer,
      sub: hSub,
      showFooter: () => {
        footer.style.display = "block";
      },
      setLocked: (v) => {
        locked = Boolean(v);
        closeBtn.disabled = locked;
        closeBtn.style.opacity = locked ? "0.4" : "1";
        closeBtn.style.cursor = locked ? "not-allowed" : "pointer";
      },
      close,
    };
  };

  const copyToClipboard = async (text, onStatus) => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        if (onStatus) onStatus(true);
        return true;
      }
    } catch (_) {}
    const ta = mkEl("textarea", "position:fixed;opacity:0;pointer-events:none");
    ta.value = text;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (_) {}
    ta.remove();
    if (onStatus) onStatus(ok);
    return ok;
  };

  const HS_ALLOWED_TEXT = HS_ALLOWED.join(" ho\u1eb7c ");

  const parseHsStrict = (raw) => {
    const s = String(raw || "").trim();
    if (!s) return { ok: true, skip: true, nums: [] };
    const parts = s.split(/[\s,;]+/).filter(Boolean);
    if (parts.some((p) => p === "0")) {
      return {
        ok: false,
        err: "H\u1ec7 s\u1ed1 ch\u1ec9 nh\u1eadn " + HS_ALLOWED_TEXT + ". Mu\u1ed1n x\u00f3a c\u1ea5u h\u00ecnh, d\u00f9ng n\u00fat '\u0110\u1eb7t l\u1ea1i 0' ri\u00eang.",
      };
    }
    if (parts.length < 1 || parts.length > 5) {
      return { ok: false, err: "Nh\u1eadp t\u1eeb 1 \u0111\u1ebfn 5 c\u1ed9t h\u1ec7 s\u1ed1 (ch\u1ec9 nh\u1eadn " + HS_ALLOWED_TEXT + ")." };
    }
    const nums = [];
    for (const p of parts) {
      const n = Number(p);
      if (!/^\d+$/.test(p) || !HS_ALLOWED.includes(n)) {
        return { ok: false, err: "H\u1ec7 s\u1ed1 b\u00e0i ki\u1ec3m tra ch\u1ec9 nh\u1eadn gi\u00e1 tr\u1ecb " + HS_ALLOWED_TEXT + "." };
      }
      nums.push(n);
    }
    while (nums.length < 5) nums.push(0);
    return { ok: true, skip: false, nums };
  };

  const fmtHsCompact = (arr) => {
    const nonZero = (arr || []).filter((v) => v > 0);
    if (!nonZero.length) return "0,0,0,0,0";
    return nonZero.map((v, i) => "KT" + (i + 1) + "\u00d7" + v).join(", ");
  };

  const fmtHsCsv = (arr) => (arr || []).filter((v) => v > 0).join(",");

  const isCellFilledScore = (val) => {
    const t = String(val ?? "").trim();
    if (!t || t === "-" || t === "--") return false;
    const dot = t.replace(",", ".");
    if (!/^-?\d+(\.\d+)?$/.test(dot)) return false;
    const n = Number(dot);
    if (isNaN(n) || n <= 0) return false; // UMS renders "0.0" for ungraded KT & QTHT cells
    return true;
  };

  const inspectMiddleCourseMarkDoc = (doc) => {
    const cur = [1, 2, 3, 4, 5].map((k) => {
      const el = doc.querySelector('input[name="hsDiemKT' + k + '"]');
      return parseInt((el && el.value ? el.value : "0").trim(), 10) || 0;
    });

    const table = doc.querySelector("table.table");
    if (!table) {
      return { cur, scoreStatus: "unknown", totalSv: 0, colStats: [], reason: "Kh\u00f4ng th\u1ea5y b\u1ea3ng \u0111i\u1ec3m" };
    }

    const bodyRows = [...table.querySelectorAll("tbody tr")].filter((r) => r.cells && r.cells.length >= 3);
    const totalSv = bodyRows.length;
    if (!totalSv) {
      return { cur, scoreStatus: "no", totalSv: 0, colStats: [] };
    }

    const headRows = [...table.querySelectorAll("thead tr")];
    const grid = [];
    headRows.forEach((tr, rIdx) => {
      if (!grid[rIdx]) grid[rIdx] = [];
      let cIdx = 0;
      [...tr.cells].forEach((cell) => {
        while (grid[rIdx][cIdx] !== undefined) cIdx++;
        const rs = cell.rowSpan || 1;
        const cs = cell.colSpan || 1;
        const txt = (cell.textContent || "").replace(/\s+/g, " ").trim();
        for (let r = 0; r < rs; r++) {
          if (!grid[rIdx + r]) grid[rIdx + r] = [];
          for (let c = 0; c < cs; c++) {
            grid[rIdx + r][cIdx + c] = txt;
          }
        }
        cIdx += cs;
      });
    });

    const maxCols = Math.max(...bodyRows.map((r) => r.cells.length), ...grid.map((g) => g.length));
    const leafHeaders = [];
    for (let c = 0; c < maxCols; c++) {
      const parts = [];
      for (let r = 0; r < grid.length; r++) {
        const v = grid[r] && grid[r][c];
        if (v && parts[parts.length - 1] !== v) parts.push(v);
      }
      leafHeaders.push(parts.join(" ").trim());
    }

    const nonScoreRx = /^(stt|ma\s*sv|msv|ma\s*sinh\s*vien|ho(\s*va)?\s*ten|ho\s*dem|ten|ngay\s*sinh|lop|gioi\s*tinh|ghi\s*chu)$/i;
    const scoreRx = /(kt\s*[1-5]|kiem\s*tra|diem|qtht|dtb|tb\s*kt|chuyen\s*can|\bcc\b)/i;
    const ktRx = /(kt\s*[1-5]|kiem\s*tra)/i;
    const scoreCols = [];
    leafHeaders.forEach((h, idx) => {
      const nh = normText(h);
      if (!nh || nonScoreRx.test(nh)) return;
      if (scoreRx.test(nh)) scoreCols.push({ idx, label: h, isKt: ktRx.test(nh) });
    });

    if (!scoreCols.length) {
      return {
        cur,
        scoreStatus: "unknown",
        totalSv,
        colStats: [],
        reason: "Kh\u00f4ng nh\u1eadn di\u1ec7n \u0111\u01b0\u1ee3c ti\u00eau \u0111\u1ec1 c\u1ed9t \u0111i\u1ec3m",
      };
    }

    let anyScore = false;
    const colStats = scoreCols.map((sc) => {
      let filled = 0;
      for (const r of bodyRows) {
        const td = r.cells[sc.idx];
        const val = td ? (td.textContent || "").trim() : "";
        if (isCellFilledScore(val, sc.isKt)) {
          filled++;
          anyScore = true;
        }
      }
      return { label: sc.label, filled, total: totalSv };
    });

    return {
      cur,
      scoreStatus: anyScore ? "yes" : "no",
      totalSv,
      colStats,
    };
  };

  // Pure-browser XLSX reader (DecompressionStream 'deflate-raw' + XML NS-safe parser)
  const parseXlsxBuffer = async (arrayBuffer) => {
    if (typeof DecompressionStream !== "function") {
      throw new Error("Tr\u00ecnh duy\u1ec7t kh\u00f4ng h\u1ed7 tr\u1ee3 \u0111\u1ecdc .xlsx tr\u1ef1c ti\u1ebfp. H\u00e3y c\u1eadp nh\u1eadt Chrome/Edge ho\u1eb7c copy-d\u00e1n t\u1eeb Excel.");
    }
    if (!arrayBuffer || arrayBuffer.byteLength > MAX_XLSX_BYTES) {
      throw new Error("T\u1ec7p .xlsx v\u01b0\u1ee3t qu\u00e1 gi\u1edbi h\u1ea1n an to\u00e0n (15 MB).");
    }
    const bytes = new Uint8Array(arrayBuffer);
    if (bytes.length < 22) throw new Error("T\u1ec7p kh\u00f4ng \u0111\u00fang \u0111\u1ecbnh d\u1ea1ng .xlsx h\u1ee3p l\u1ec7.");
    const dv = new DataView(arrayBuffer);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("T\u1ec7p kh\u00f4ng \u0111\u00fang \u0111\u1ecbnh d\u1ea1ng .xlsx h\u1ee3p l\u1ec7.");
    const cdCount = dv.getUint16(eocd + 10, true);
    const cdOffset = dv.getUint32(eocd + 16, true);
    if (cdCount > 4096 || cdOffset >= bytes.length) {
      throw new Error("C\u1ea5u tr\u00fac ZIP c\u1ee7a t\u1ec7p .xlsx kh\u00f4ng h\u1ee3p l\u1ec7.");
    }
    const dec = new TextDecoder("utf-8");
    const files = new Map();
    let pos = cdOffset;
    for (let i = 0; i < cdCount; i++) {
      if (pos + 46 > bytes.length || dv.getUint32(pos, true) !== 0x02014b50) break;
      const method = dv.getUint16(pos + 10, true);
      const compSize = dv.getUint32(pos + 20, true);
      const uncompSize = dv.getUint32(pos + 24, true);
      const nameLen = dv.getUint16(pos + 28, true);
      const extraLen = dv.getUint16(pos + 30, true);
      const commLen = dv.getUint16(pos + 32, true);
      const lfhOffset = dv.getUint32(pos + 42, true);
      if (pos + 46 + nameLen > bytes.length) break;
      const name = dec.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
      pos += 46 + nameLen + extraLen + commLen;
      if (name === "xl/sharedStrings.xml" || /^xl\/worksheets\/sheet\d+\.xml$/i.test(name)) {
        if (uncompSize > MAX_XML_BYTES || lfhOffset + 30 > bytes.length || dv.getUint32(lfhOffset, true) !== 0x04034b50) {
          throw new Error("T\u1ec7p .xlsx kh\u00f4ng h\u1ee3p l\u1ec7 ho\u1eb7c qu\u00e1 l\u1edbn \u0111\u1ec3 x\u1eed l\u00fd an to\u00e0n.");
        }
        const lfhNameLen = dv.getUint16(lfhOffset + 26, true);
        const lfhExtraLen = dv.getUint16(lfhOffset + 28, true);
        const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
        if (dataStart + compSize > bytes.length) {
          throw new Error("D\u1eef li\u1ec7u n\u00e9n trong t\u1ec7p .xlsx b\u1ecb l\u1ed7i.");
        }
        const raw = bytes.subarray(dataStart, dataStart + compSize);
        let outBytes;
        if (method === 0) {
          if (raw.length > MAX_XML_BYTES) throw new Error("D\u1eef li\u1ec7u trang t\u00ednh v\u01b0\u1ee3t gi\u1edbi h\u1ea1n an to\u00e0n.");
          outBytes = raw;
        } else if (method === 8) {
          const ds = new DecompressionStream("deflate-raw");
          const w = ds.writable.getWriter();
          const writeDone = w.write(raw).then(() => w.close()).catch(() => {});
          const chunks = [];
          let total = 0;
          const rd = ds.readable.getReader();
          while (true) {
            const { value, done } = await rd.read();
            if (done) break;
            total += value.length;
            if (total > MAX_XML_BYTES) {
              await rd.cancel().catch(() => {});
              throw new Error("D\u1eef li\u1ec7u gi\u1ea3i n\u00e9n v\u01b0\u1ee3t qu\u00e1 gi\u1edbi h\u1ea1n an to\u00e0n (20 MB).");
            }
            chunks.push(value);
          }
          await writeDone;
          outBytes = new Uint8Array(total);
          let off = 0;
          for (const ch of chunks) { outBytes.set(ch, off); off += ch.length; }
        } else {
          throw new Error("Kh\u00f4ng h\u1ed7 tr\u1ee3 chu\u1ea9n n\u00e9n ZIP: " + method);
        }
        files.set(name, dec.decode(outBytes));
      }
    }
    const shKey = files.has("xl/worksheets/sheet1.xml")
      ? "xl/worksheets/sheet1.xml"
      : [...files.keys()].find((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k));
    const shXml = shKey ? files.get(shKey) : null;
    if (!shXml) throw new Error("Kh\u00f4ng t\u00ecm th\u1ea5y trang t\u00ednh (worksheet) trong t\u1ec7p .xlsx.");
    const parser = new DOMParser();
    const shared = [];
    const ssXml = files.get("xl/sharedStrings.xml");
    if (ssXml) {
      const ssDoc = parser.parseFromString(ssXml, "application/xml");
      if (ssDoc.getElementsByTagName("parsererror").length) {
        throw new Error("Kh\u00f4ng \u0111\u1ecdc \u0111\u01b0\u1ee3c chu\u1ed7i d\u1eef li\u1ec7u (sharedStrings.xml) trong t\u1ec7p .xlsx.");
      }
      const sis = [...ssDoc.getElementsByTagNameNS("*", "si")];
      sis.forEach((si) => {
        const ts = [...si.getElementsByTagNameNS("*", "t")];
        shared.push(ts.map((t) => t.textContent || "").join(""));
      });
    }
    const colIdx = (ref) => {
      const m = String(ref || "").match(/^([A-Z]{1,3})\d+$/i);
      if (!m) return -1;
      let n = 0;
      for (const ch of m[1].toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
      const idx = n - 1;
      return idx >= 0 && idx < MAX_XLSX_COLS ? idx : -1;
    };
    const shDoc = parser.parseFromString(shXml, "application/xml");
    if (shDoc.getElementsByTagName("parsererror").length) {
      throw new Error("Kh\u00f4ng \u0111\u1ecdc \u0111\u01b0\u1ee3c n\u1ed9i dung XML trang t\u00ednh trong t\u1ec7p .xlsx.");
    }
    const xmlRows = [...shDoc.getElementsByTagNameNS("*", "row")];
    const matrix = [];
    let maxCols = 0;
    xmlRows.forEach((xr) => {
      const rowArr = [];
      const cells = [...xr.getElementsByTagNameNS("*", "c")];
      cells.forEach((c) => {
        const idx = colIdx(c.getAttribute("r"));
        if (idx < 0) return;
        const t = c.getAttribute("t") || "";
        let val = "";
        if (t === "inlineStr") {
          const ts = [...c.getElementsByTagNameNS("*", "t")];
          val = ts.map((el) => el.textContent || "").join("");
        } else {
          const vEl = c.getElementsByTagNameNS("*", "v")[0];
          const rawV = vEl ? vEl.textContent || "" : "";
          if (t === "s") {
            val = shared[Number(rawV)] ?? "";
          } else if ((t === "" || t === "n") && (/^-?\d+\.\d{3,}$/.test(rawV) || /^-?\d+(\.\d+)?e[+-]?\d+$/i.test(rawV))) {
            const num = Number(rawV);
            val = isNaN(num) ? rawV : String(Number(num.toFixed(2)));
          } else {
            val = rawV;
          }
        }
        rowArr[idx] = String(val).trim();
        if (idx + 1 > maxCols) maxCols = idx + 1;
      });
      if (rowArr.some((x) => x !== undefined && x !== "")) {
        matrix.push(rowArr);
      }
    });
    matrix.forEach((r) => {
      for (let i = 0; i < maxCols; i++) if (r[i] === undefined) r[i] = "";
    });
    return { matrix, maxCols };
  };

  try {
    if (location.origin !== ALLOWED_ORIGIN) {
      const wm = mkModal("TdyTools - UMS Grade Helper ch\u1ec9 ho\u1ea1t \u0111\u1ed9ng tr\u00ean c\u1ed5ng " + ALLOWED_ORIGIN + ".", 520);
      wm.body.append(
        mkEl(
          "div",
          "font-size:13px;color:#374151;line-height:1.55",
          "Trang hi\u1ec7n t\u1ea1i (" + location.origin + ") kh\u00f4ng ph\u1ea3i c\u1ed5ng \u0111\u00e0o t\u1ea1o UMS \u0111\u01b0\u1ee3c h\u1ed7 tr\u1ee3. H\u00e3y m\u1edf \u0111\u00fang " + ALLOWED_ORIGIN + " r\u1ed3i b\u1ea5m l\u1ea1i."
        )
      );
      return;
    }
    // =========================================================================
    // 1. COURSELIST FLOW
    // =========================================================================
    if (/\/Teaching\/CourseList\/?$/i.test(path)) {
      const rows = [...document.querySelectorAll("table.table tbody tr")];
      const groups = new Map();
      const seenCodes = new Set();

      for (const tr of rows) {
        const link = tr.querySelector('a[href*="/Course/Details/"]');
        if (!link) continue;
        const mCode = (link.getAttribute("href") || "").match(/\/Course\/Details\/([^/?#]+)/i);
        if (!mCode) continue;
        const code = decodeURIComponent(mCode[1]).trim();
        if (!code || seenCodes.has(code)) continue;
        seenCodes.add(code);

        const linkText = (link.textContent || "").replace(/\s+/g, " ").trim();
        const strongText = (tr.querySelector("strong")?.textContent || "").replace(/\s+/g, " ").trim();
        const rawName = strongText || linkText || code;
        const parts = code.split(".");
        const subjectCode = parts.length >= 3 ? parts[2] : parts.length === 2 ? parts[1] : code;
        const subjectName =
          rawName
            .replace(/\s+-\s+Nh\u00f3m.*$/i, "")
            .replace(/\s*\([^)]*\)\s*$/, "")
            .trim() || subjectCode;

        if (!groups.has(subjectCode)) {
          groups.set(subjectCode, { subjectCode, subjectName, classes: [] });
        }
        groups.get(subjectCode).classes.push({
          code,
          cur: null,
          scoreStatus: "unknown",
          totalSv: 0,
          err: null,
          chk: null,
          badge: null,
          cfgSpan: null,
        });
      }

      if (!groups.size) {
        alert(TITLE + "\n\nKh\u00f4ng t\u00ecm th\u1ea5y l\u1edbp h\u1ecdc ph\u1ea7n n\u00e0o tr\u00ean trang K\u1ebf ho\u1ea1ch gi\u1ea3ng d\u1ea1y.");
        return;
      }

      const list = [...groups.values()];
      const allCls = list.flatMap((g) => g.classes);

      const scanSingleClass = async (cls, parser) => {
        const enc = encodeURIComponent(cls.code);
        const dRes = await fetch("/giangvien/Course/Details/" + enc + "/", { credentials: "include" });
        const dHtml = await dRes.text();
        checkSession(dRes, dHtml);
        if (!dRes.ok || (dRes.url && !dRes.url.includes("/Course/Details/"))) {
          throw new Error("Kh\u00f4ng m\u1edf \u0111\u01b0\u1ee3c chi ti\u1ebft l\u1edbp HP (b\u1ecb chuy\u1ec3n h\u01b0\u1edbng)");
        }

        const mRes = await fetch("/giangvien/Teaching/MiddleCourseMark/" + enc + "/", { credentials: "include" });
        const mHtml = await mRes.text();
        checkSession(mRes, mHtml);
        if (!mRes.ok || (mRes.url && !/\/Teaching\/MiddleCourseMark/i.test(mRes.url))) {
          throw new Error("B\u1ecb chuy\u1ec3n h\u01b0\u1edbng kh\u1ecfi trang \u0111i\u1ec3m QTHT");
        }

        const doc = parser.parseFromString(mHtml, "text/html");
        const info = inspectMiddleCourseMarkDoc(doc);
        cls.cur = info.cur;
        cls.scoreStatus = info.scoreStatus;
        cls.totalSv = info.totalSv;
        cls.err = null;
      };

      const scanInitial = async (targetClasses) => {
        let cancelScan = false;
        const sm = mkModal(
          "\u0110ang qu\u00e9t tr\u1ea1ng th\u00e1i h\u1ec7 s\u1ed1 & \u0111i\u1ec3m c\u1ee7a " + targetClasses.length + " l\u1edbp HP...",
          620,
          { lockBackdrop: true, onClose: () => { cancelScan = true; } }
        );
        const progTxt = mkEl("div", "font-size:13px;color:#374151;margin-bottom:8px", "Chu\u1ea9n b\u1ecb qu\u00e9t tu\u1ea7n t\u1ef1 (b\u1ea3o \u0111\u1ea3m \u0111\u00fang phi\u00ean UMS)...");
        const barWrap = mkEl("div", "height:4px;background:#e2e8f0;border-radius:2px;overflow:hidden;margin-bottom:12px");
        const bar = mkEl("div", "height:100%;width:0%;background:#1b365d;transition:width .15s");
        barWrap.append(bar);
        const bStop = mkEl("button", "padding:6px 14px;border:1px solid #cbd5e1;background:#fff;color:#141923;border-radius:2px;cursor:pointer;font-size:12px", "H\u1ee7y qu\u00e9t");
        bStop.onclick = () => {
          cancelScan = true;
          sm.close(true);
        };
        sm.body.append(progTxt, barWrap, bStop);

        const parser = new DOMParser();
        for (let i = 0; i < targetClasses.length; i++) {
          if (cancelScan) return false;
          const cls = targetClasses[i];
          progTxt.textContent = "\u0110ang ki\u1ec3m tra (" + (i + 1) + "/" + targetClasses.length + "): " + cls.code;
          bar.style.width = Math.round(((i + 1) / targetClasses.length) * 100) + "%";
          try {
            await scanSingleClass(cls, parser);
          } catch (err) {
            cls.err = err && err.message ? err.message : String(err);
            cls.scoreStatus = "unknown";
            if (/H\u1ebft phi\u00ean/i.test(cls.err)) {
              sm.close(true);
              alert(TITLE + "\n\n" + cls.err);
              return false;
            }
          }
          await sleep(160);
        }
        const ok = !cancelScan;
        sm.close(true);
        return ok;
      };

      const scanOk = await scanInitial(allCls);
      if (!scanOk) return;

      // Sort subjects: unset first
      list.sort((a, b) => {
        const aUnset = a.classes.some((c) => !c.err && c.cur && !c.cur.some((v) => v > 0));
        const bUnset = b.classes.some((c) => !c.err && c.cur && !c.cur.some((v) => v > 0));
        return Number(bUnset) - Number(aUnset);
      });

      const historyMap = lsLoad();
      const m = mkModal(
        "Nh\u1eadp h\u1ec7 s\u1ed1 " + HS_ALLOWED_TEXT + " (1\u20135 c\u1ed9t), ho\u1eb7c d\u00f9ng thanh \u0110\u1ed3ng b\u1ed9 B\u1ed9 m\u00f4n \u0111\u1ec3 copy/paste theo M\u00e3 m\u00f4n h\u1ecdc.",
        920
      );
      m.showFooter();

      const banner = mkEl("div", "padding:9px 12px;border-radius:3px;margin-bottom:10px;font-size:12.5px;line-height:1.45");
      const rescanBar = mkEl("div", "display:none;padding:8px 12px;border-radius:3px;margin-bottom:10px;background:#f4f6f9;border:1px solid #cbd5e1;font-size:12px;color:#1b365d");

      const updateBanner = () => {
        let setCnt = 0,
          unsetCnt = 0,
          scoreCnt = 0,
          unkCnt = 0,
          errCnt = 0;
        for (const c of allCls) {
          if (c.err) {
            errCnt++;
            continue;
          }
          if (c.cur && c.cur.some((v) => v > 0)) setCnt++;
          else unsetCnt++;
          if (c.scoreStatus === "yes") scoreCnt++;
          else if (c.scoreStatus === "unknown") unkCnt++;
        }
        const prefix = SEM_LABEL ? "[" + SEM_LABEL + "] " : "";
        if (unsetCnt === 0 && errCnt === 0) {
          banner.style.background = "#ecfdf5";
          banner.style.border = "1px solid #86efac";
          banner.style.color = "#14532d";
          banner.textContent =
            "\u2705 " +
            prefix +
            "T\u1ea5t c\u1ea3 " +
            allCls.length +
            "/" +
            allCls.length +
            " l\u1edbp HP (" +
            list.length +
            " m\u00f4n) \u0111\u00e3 \u0111\u01b0\u1ee3c c\u00e0i h\u1ec7 s\u1ed1 QTHT" +
            (scoreCnt ? " (" + scoreCnt + " l\u1edbp \u0111\u00e3 c\u00f3 \u0111i\u1ec3m)" : "") +
            (unkCnt ? " | \u2753 " + unkCnt + " ch\u01b0a r\u00f5 \u0111i\u1ec3m" : "") +
            ".";
        } else {
          banner.style.background = "#fffbeb";
          banner.style.border = "1px solid #fcd34d";
          banner.style.color = "#78350f";
          banner.textContent =
            "\u2139\ufe0f " +
            prefix +
            list.length +
            " m\u00f4n / " +
            allCls.length +
            " l\u1edbp HP: " +
            unsetCnt +
            " ch\u01b0a c\u00e0i | " +
            setCnt +
            " \u0111\u00e3 c\u00e0i" +
            (scoreCnt ? " (" + scoreCnt + " \u0111\u00e3 c\u00f3 \u0111i\u1ec3m)" : "") +
            (unkCnt ? " | \u2753 " + unkCnt + " ch\u01b0a r\u00f5 \u0111i\u1ec3m" : "") +
            (errCnt ? " | \u26a0\ufe0f " + errCnt + " l\u1ed7i \u0111\u1ecdc" : "") +
            ".";
        }
      };
      updateBanner();

      // Mode Radio Group
      const modeBox = mkEl("div", "padding:10px 12px;border:1px solid #dce1e7;border-radius:3px;background:#f8f9fa;margin-bottom:12px");
      modeBox.append(mkEl("div", "font-weight:700;font-size:12.5px;color:#1f2937;margin-bottom:6px", "Ch\u1ebf \u0111\u1ed9 \u00e1p d\u1ee5ng h\u1ec7 s\u1ed1:"));
      const modeDefs = [
        ["only_unset", "Ch\u1ec9 c\u00e0i cho l\u1edbp CH\u01afA c\u00e0i h\u1ec7 s\u1ed1 (khuy\u1ebfn ngh\u1ecb \u2014 an to\u00e0n nh\u1ea5t)"],
        ["overwrite_noscore", "Cho ph\u00e9p s\u1eeda l\u1edbp \u0110\u00c3 c\u00e0i (t\u1ef1 \u0111\u1ed9ng KH\u00d3A l\u1edbp \u0111\u00e3 c\u00f3 \u0111i\u1ec3m ho\u1eb7c ch\u01b0a r\u00f5 \u0111i\u1ec3m)"],
        ["overwrite_all", "Ghi \u0111\u00e8 T\u1ea4T C\u1ea2 k\u1ec3 c\u1ea3 l\u1edbp \u0111\u00e3 c\u00f3 \u0111i\u1ec3m (c\u1ea9n tr\u1ecdng)"],
      ];
      let currentMode = "only_unset";
      modeDefs.forEach(([val, lbl]) => {
        const l = mkEl("label", "display:flex;align-items:center;gap:7px;font-size:12.5px;margin:4px 0;cursor:pointer;color:#1f2937");
        const r = mkEl("input");
        r.type = "radio";
        r.name = "tdy_hs_mode";
        r.value = val;
        r.checked = val === currentMode;
        r.onchange = () => {
          currentMode = val;
          syncAllStates();
        };
        l.append(r, document.createTextNode(lbl));
        modeBox.append(l);
      });

      // Department Sync Bar
      const syncBar = mkEl("div", "padding:10px 12px;border:1px solid #dce1e7;background:#f8f9fa;border-radius:3px;margin-bottom:12px");
      const syncTop = mkEl("div", "display:flex;flex-wrap:wrap;align-items:center;gap:8px");
      syncTop.append(mkEl("span", "font-weight:600;color:#141923;font-size:12px", "\u0110\u1ed3ng b\u1ed9 B\u1ed9 m\u00f4n:"));
      const bExpTsv = mkEl("button", "padding:5px 10px;border:1px solid #cbd5e1;background:#fff;color:#141923;border-radius:2px;cursor:pointer;font-size:12px;font-weight:500", "Copy danh s\u00e1ch m\u00f4n + h\u1ec7 s\u1ed1");
      const bExpZalo = mkEl("button", "padding:5px 10px;border:1px solid #cbd5e1;background:#fff;color:#141923;border-radius:2px;cursor:pointer;font-size:12px;font-weight:500", "Copy g\u1eedi Zalo");
      const bImpToggle = mkEl("button", "padding:5px 10px;border:0;background:#1b365d;color:#fff;border-radius:2px;cursor:pointer;font-size:12px;font-weight:600", "D\u00e1n quy \u0111\u1ecbnh chung");
      syncTop.append(bExpTsv, bExpZalo, bImpToggle);
      const syncMsg = mkEl("div", "font-size:12px;margin-top:6px;color:#1b365d;display:none");
      const impBox = mkEl("div", "margin-top:8px;display:none");
      const impTa = mkEl("textarea", "width:100%;height:96px;padding:8px;border:1px solid #cbd5e1;border-radius:2px;font-family:monospace;font-size:12px;box-sizing:border-box");
      impTa.placeholder = "D\u00e1n b\u1ea3ng Excel (TSV), Zalo (|), ho\u1eb7c d\u1ea1ng M\u00e3M\u00f4n=1,2 ho\u1eb7c M\u00e3M\u00f4n;1,2...";
      const impBtnRow = mkEl("div", "margin-top:6px;display:flex;gap:8px;align-items:center");
      const bImpApply = mkEl("button", "padding:5px 12px;border:0;background:#166534;color:#fff;border-radius:2px;cursor:pointer;font-size:12px;font-weight:600", "Kh\u1edbp theo M\u00e3 m\u00f4n & \u0110i\u1ec1n");
      const bImpCancel = mkEl("button", "padding:5px 10px;border:1px solid #cbd5e1;background:#fff;border-radius:2px;cursor:pointer;font-size:12px", "\u1ea8n");
      impBtnRow.append(bImpApply, bImpCancel);
      impBox.append(impTa, impBtnRow);
      syncBar.append(syncTop, syncMsg, impBox);

      const showSyncMsg = (txt, isErr) => {
        syncMsg.style.display = "block";
        syncMsg.style.color = isErr ? "#b91c1c" : "#1e40af";
        syncMsg.textContent = txt;
      };

      const formWrap = mkEl("div", "display:flex;flex-direction:column;gap:10px");
      const inputs = [];
      let isBusy = false;

      const getSubjectConsistency = (g) => {
        const distinct = new Set();
        g.classes.forEach((c) => {
          if (!c.err && c.cur && c.cur.some((v) => v > 0)) distinct.add(fmtHsCsv(c.cur));
        });
        return [...distinct];
      };

      const evaluateClassEligibility = (cls, targetNums) => {
        if (cls.err) return { allowed: false, code: "err", badge: "\u26a0\ufe0f L\u1ed7i \u0111\u1ecdc", bg: "#fee2e2", fg: "#991b1b" };
        const isSet = cls.cur && cls.cur.some((v) => v > 0);
        const curCsv = isSet ? fmtHsCsv(cls.cur) : "";
        if (currentMode === "only_unset" && isSet) {
          return { allowed: false, code: "already_set", badge: "\u23ed\ufe0f \u0110\u00e3 c\u00e0i [" + curCsv + "]", bg: "#f3f4f6", fg: "#4b5563" };
        }
        if (currentMode === "overwrite_noscore") {
          if (cls.scoreStatus === "yes") return { allowed: false, code: "locked_score", badge: "\u{1F512} \u0110\u00e3 c\u00f3 \u0111i\u1ec3m", bg: "#fef3c7", fg: "#92400e" };
          if (cls.scoreStatus === "unknown") return { allowed: false, code: "locked_unk", badge: "\u2753 Ch\u01b0a r\u00f5 \u0111i\u1ec3m", bg: "#fef3c7", fg: "#92400e" };
        }
        if (targetNums && targetNums.length === 5) {
          if (cls.cur && cls.cur.join(",") === targetNums.join(",")) {
            return { allowed: true, willSkipMatch: true, code: "matched", badge: "\u2705 \u0110\u00e3 kh\u1edbp", bg: "#dcfce7", fg: "#166534" };
          }
          return { allowed: true, code: "will_change", badge: "\u270f\ufe0f S\u1ebd \u0111\u1ed5i", bg: "#dbeafe", fg: "#1e40af" };
        }
        return {
          allowed: true,
          code: isSet ? "ready_edit" : "ready_new",
          badge: isSet ? "\u2705 [" + curCsv + "]" : "\u26aa Ch\u01b0a c\u00e0i",
          bg: isSet ? "#ecfdf5" : "#f3f4f6",
          fg: isSet ? "#166534" : "#374151",
        };
      };

      const footerCount = mkEl("div", "font-size:12px;font-weight:600;color:#1b365d;font-variant-numeric:tabular-nums");
      const logBox = mkEl(
        "pre",
        "display:none;margin-top:12px;padding:10px;background:#141923;color:#e2e8f0;border-radius:3px;font-size:12px;max-height:220px;overflow-y:auto;white-space:pre-wrap;line-height:1.5"
      );
      const appendLog = (line) => {
        logBox.style.display = "block";
        logBox.textContent += line + "\n";
        logBox.scrollTop = logBox.scrollHeight;
      };
      const scrollToLog = () => {
        logBox.style.display = "block";
        m.body.scrollTop = m.body.scrollHeight;
      };

      const syncAllStates = () => {
        let willChange = 0,
          willSkip = 0;
        for (const it of inputs) {
          const parsed = parseHsStrict(it.inp.value);
          const targetNums = parsed.ok && !parsed.skip ? parsed.nums : null;

          if (!parsed.ok) {
            it.hint.textContent = "\u274c " + parsed.err;
            it.hint.style.color = "#b91c1c";
          } else if (parsed.skip) {
            it.hint.textContent = "B\u1ecf qua m\u00f4n n\u00e0y";
            it.hint.style.color = "#6b7280";
          } else {
            it.hint.textContent = "S\u1ebd \u00e1p d\u1ee5ng: " + fmtHsCompact(parsed.nums);
            it.hint.style.color = "#047857";
          }

          let subChange = 0,
            subBlockedByMode = 0;
          for (const cls of it.group.classes) {
            const ev = evaluateClassEligibility(cls, targetNums);
            cls.chk.disabled = !ev.allowed;
            if (!ev.allowed) cls.chk.checked = false;
            else if (cls._wasLocked) cls.chk.checked = true;
            cls._wasLocked = !ev.allowed;

            cls.badge.textContent = ev.badge;
            cls.badge.style.background = ev.bg;
            cls.badge.style.color = ev.fg;
            cls.cfgSpan.textContent = cls.err
              ? "L\u1ed7i: " + cls.err
              : "[" + (cls.cur ? cls.cur.join(",") : "?") + "]" + (cls.scoreStatus === "yes" ? " \u2022 c\u00f3 \u0111i\u1ec3m" : "");

            if (targetNums) {
              if (ev.allowed && cls.chk.checked && !ev.willSkipMatch) {
                willChange++;
                subChange++;
              } else {
                willSkip++;
                if (ev.code === "already_set") subBlockedByMode++;
              }
            }
          }

          if (targetNums && subChange === 0 && subBlockedByMode > 0) {
            it.hint.textContent = "\u26a0\ufe0f Kh\u00e1c hi\u1ec7n t\u1ea1i nh\u01b0ng s\u1ebd KH\u00d4NG \u0111\u1ed5i v\u00ec \u0111ang ch\u1ecdn 'Ch\u1ec9 l\u1edbp ch\u01b0a c\u00e0i'.";
            it.hint.style.color = "#b45309";
          }

          const setC = it.group.classes.filter((c) => !c.err && c.cur && c.cur.some((v) => v > 0)).length;
          const unsetC = it.group.classes.filter((c) => !c.err && c.cur && !c.cur.some((v) => v > 0)).length;
          const errC = it.group.classes.filter((c) => c.err).length;
          const distinct = getSubjectConsistency(it.group);
          it.subSummary.textContent =
            it.group.classes.length +
            " l\u1edbp: " +
            unsetC +
            " ch\u01b0a c\u00e0i, " +
            setC +
            " \u0111\u00e3 c\u00e0i" +
            (distinct.length === 1 ? " [" + distinct[0] + "]" : "") +
            (distinct.length > 1 ? " \u26a0\ufe0f L\u1ec6CH H\u1ec6 S\u1ed0 (" + distinct.join(" vs ") + ")" : "") +
            (errC ? " | " + errC + " l\u1ed7i" : "");
          it.subSummary.style.color = distinct.length > 1 ? "#b45309" : "#4b5563";
        }
        footerCount.textContent = "D\u1ef1 ki\u1ebfn: S\u1ebd \u0111\u1ed5i " + willChange + " l\u1edbp \u00b7 B\u1ecf qua " + willSkip;
      };

      list.forEach((g, idx) => {
        const card = mkEl("div", "border:1px solid #dce1e7;border-radius:3px;padding:12px 14px;background:#fff");
        const topRow = mkEl("div", "display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px");
        const titleEl = mkEl("div", "font-weight:600;font-size:13px;color:#141923", (idx + 1) + ". " + g.subjectName + " (" + g.subjectCode + ")");
        const topBtns = mkEl("div", "display:flex;align-items:center;gap:6px");
        const bToggleCls = mkEl("button", "padding:3px 8px;border:1px solid #cbd5e1;background:#f8f9fa;border-radius:2px;cursor:pointer;font-size:11.5px;color:#334155", "\u25b6 Xem " + g.classes.length + " l\u1edbp");
        const bResetSub = mkEl("button", "padding:3px 8px;border:1px solid #fecaca;background:#fff;border-radius:2px;cursor:pointer;font-size:11.5px;color:#991b1b", "\u0110\u1eb7t l\u1ea1i 0");
        topBtns.append(bToggleCls, bResetSub);
        topRow.append(titleEl, topBtns);

        const subSummary = mkEl("div", "font-size:12px;margin-top:3px;color:#525c6b");
        const clsList = mkEl("div", "display:none;margin-top:8px;padding:6px 8px;background:#f8f9fa;border:1px solid #dce1e7;border-radius:2px;max-height:170px;overflow-y:auto");
        g.classes.forEach((cls) => {
          const row = mkEl("label", "display:flex;align-items:center;gap:8px;padding:3px 2px;font-size:12px;cursor:pointer");
          const chk = mkEl("input");
          chk.type = "checkbox";
          chk.checked = !cls.err;
          chk.onchange = syncAllStates;
          const badge = mkEl("span", "padding:1px 6px;border-radius:2px;font-size:11px;font-weight:600;white-space:nowrap");
          const codeSpan = mkEl("span", "font-family:monospace;font-weight:600;color:#1b365d;font-variant-numeric:tabular-nums", cls.code);
          const cfgSpan = mkEl("span", "font-family:monospace;color:#525c6b;font-size:11.5px;font-variant-numeric:tabular-nums");
          cls.chk = chk;
          cls.badge = badge;
          cls.cfgSpan = cfgSpan;
          row.append(chk, badge, codeSpan, cfgSpan);
          clsList.append(row);
        });

        let expanded = false;
        bToggleCls.onclick = () => {
          expanded = !expanded;
          clsList.style.display = expanded ? "block" : "none";
          bToggleCls.textContent = (expanded ? "\u25bc \u1ea8n " : "\u25b6 Xem ") + g.classes.length + " l\u1edbp";
        };

        const inp = mkEl("input", "width:100%;margin-top:8px;padding:6px 10px;border:1px solid #cbd5e1;border-radius:2px;font-size:12.5px;box-sizing:border-box;font-family:monospace");
        inp.placeholder = "Nh\u1eadp h\u1ec7 s\u1ed1 " + HS_ALLOWED_TEXT + " (VD: 1,2 ho\u1eb7c 1,1,2) \u2014 \u0111\u1ec3 tr\u1ed1ng \u0111\u1ec3 b\u1ecf qua";
        inp.oninput = syncAllStates;

        const chipRow = mkEl("div", "display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin-top:6px");
        chipRow.append(mkEl("span", "font-size:11.5px;color:#525c6b", "G\u1ee3i \u00fd:"));
        ["1,1", "1,2", "1,1,2", "1,2,2"].forEach((preset) => {
          const ch = mkEl("button", "padding:2px 7px;border:1px solid #cbd5e1;background:#f8f9fa;border-radius:2px;font-size:11.5px;font-family:monospace;cursor:pointer;color:#1b365d", preset);
          ch.onclick = () => {
            inp.value = preset;
            syncAllStates();
          };
          chipRow.append(ch);
        });
        if (Object.prototype.hasOwnProperty.call(historyMap, g.subjectCode)) {
          const hVal = historyMap[g.subjectCode];
          if (parseHsStrict(hVal).ok && !parseHsStrict(hVal).skip) {
            const chLast = mkEl("button", "padding:2px 8px;border:1px solid #bbf7d0;background:#f0fdf4;border-radius:2px;font-size:11.5px;cursor:pointer;color:#166534;font-weight:600", "L\u1ea7n tr\u01b0\u1edbc: " + hVal);
            chLast.onclick = () => {
              inp.value = hVal;
              syncAllStates();
            };
            chipRow.append(chLast);
          }
        }

        const hint = mkEl("div", "font-size:12px;margin-top:5px");

        // Dedicated Reset 0 button (works regardless of only_unset mode, still protects scored/unknown unless overwrite_all)
        const resetConfirmBox = mkEl("div", "display:none;margin-top:8px;padding:8px 10px;background:#fef2f2;border:1px solid #fca5a5;border-radius:2px;font-size:12px;color:#991b1b");
        const rcTxt = mkEl("div", "margin-bottom:6px;font-weight:600");
        const bRcDo = mkEl("button", "padding:4px 10px;border:0;background:#991b1b;color:#fff;border-radius:2px;cursor:pointer;font-size:12px;font-weight:600;margin-right:6px", "X\u00e1c nh\u1eadn x\u00f3a h\u1ec7 s\u1ed1");
        const bRcNo = mkEl("button", "padding:4px 10px;border:1px solid #cbd5e1;background:#fff;border-radius:2px;cursor:pointer;font-size:12px", "H\u1ee7y");
        bRcNo.onclick = () => {
          resetConfirmBox.style.display = "none";
        };
        const getResetTargets = () =>
          g.classes.filter(
            (c) =>
              !c.err &&
              c.cur &&
              c.cur.some((v) => v > 0) &&
              (currentMode === "overwrite_all" || c.scoreStatus === "no")
          );
        bResetSub.onclick = () => {
          const targets = getResetTargets();
          rcTxt.textContent = targets.length
            ? "X\u00e1c nh\u1eadn \u0111\u1eb7t l\u1ea1i [0,0,0,0,0] cho " + targets.length + " l\u1edbp ch\u01b0a c\u00f3 \u0111i\u1ec3m c\u1ee7a m\u00f4n n\u00e0y?"
            : "Kh\u00f4ng c\u00f3 l\u1edbp n\u00e0o \u0111\u1ee7 \u0111i\u1ec1u ki\u1ec7n \u0111\u1ec3 \u0111\u1eb7t l\u1ea1i 0 (ch\u01b0a c\u00e0i ho\u1eb7c \u0111ang kh\u00f3a b\u1ea3o v\u1ec7 \u0111i\u1ec3m).";
          bRcDo.style.display = targets.length ? "inline-block" : "none";
          resetConfirmBox.style.display = resetConfirmBox.style.display === "none" ? "block" : "none";
        };
        bRcDo.onclick = async () => {
          if (isBusy) return;
          resetConfirmBox.style.display = "none";
          const targets = getResetTargets();
          if (!targets.length) return;
          isBusy = true;
          m.setLocked(true);
          bRcDo.disabled = true;
          try {
            scrollToLog();
            appendLog("=== \u0110\u1eb6T L\u1ea0I 0: " + g.subjectName + " ===");
            for (const cls of targets) {
              const before = cls.cur ? cls.cur.join(",") : "?";
              const enc = encodeURIComponent(cls.code);
              try {
                const dRes = await fetch("/giangvien/Course/Details/" + enc + "/", { credentials: "include" });
                checkSession(dRes, await dRes.text());
                const fd = new URLSearchParams();
                for (let k = 1; k <= 5; k++) fd.set("hsDiemKT" + k, "0");
                const pRes = await fetch("/giangvien/Teaching/SaveMiddleCoureMarkConfig/" + enc + "/", {
                  method: "POST",
                  credentials: "include",
                  headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
                  body: fd.toString(),
                });
                const pTxt = await pRes.text();
                checkSession(pRes, pTxt);
                const data = parseJsonSafe(pRes, pTxt);
                if (data && data.Code === 1) {
                  cls.cur = [0, 0, 0, 0, 0];
                  appendLog("\u2705 RESET " + cls.code + ": [" + before + "] \u2192 [0,0,0,0,0]");
                } else {
                  appendLog("\u274c L\u1ed6I RESET " + cls.code + ": " + (data?.Msg || pTxt.slice(0, 120)));
                }
              } catch (err) {
                appendLog("\u274c L\u1ed6I RESET " + cls.code + ": " + err.message);
                if (/H\u1ebft phi\u00ean/i.test(err.message)) break;
              }
              await sleep(220);
            }
          } finally {
            isBusy = false;
            bRcDo.disabled = false;
            m.setLocked(false);
            updateBanner();
            syncAllStates();
          }
        };
        resetConfirmBox.append(rcTxt, bRcDo, bRcNo);

        card.append(topRow, subSummary, clsList, inp, chipRow, hint, resetConfirmBox);
        formWrap.append(card);
        inputs.push({ group: g, inp, hint, subSummary });
      });

      // Department Export & Import (supports |, \t, ;, =)
      const buildExport = (sep) => {
        const semTag = SEM_LABEL ? " — " + SEM_LABEL : "";
        const header =
          sep === "\t"
            ? "STT\tM\u00e3 m\u00f4n h\u1ecdc\tH\u1ec7 s\u1ed1\tT\u00ean m\u00f4n h\u1ecdc"
            : "# Quy \u0111\u1ecbnh h\u1ec7 s\u1ed1 QTHT" + semTag + " (STT | M\u00e3 m\u00f4n h\u1ecdc | H\u1ec7 s\u1ed1 | T\u00ean m\u00f4n h\u1ecdc)";
        const warns = [];
        const lines = inputs.map((it, idx) => {
          let hs = (it.inp.value || "").trim();
          if (!hs) {
            const distinct = getSubjectConsistency(it.group);
            if (distinct.length === 1) hs = distinct[0];
            else if (distinct.length > 1) {
              hs = distinct[0];
              warns.push(it.group.subjectCode + " (" + distinct.join(" vs ") + ")");
            }
          }
          return [idx + 1, it.group.subjectCode, hs, it.group.subjectName].join(sep);
        });
        return { text: [header, ...lines].join("\n"), warns };
      };

      bExpTsv.onclick = () => {
        const out = buildExport("\t");
        copyToClipboard(out.text, (ok) => {
          const w = out.warns.length ? " | \u26a0\ufe0f M\u00f4n l\u1ec7ch h\u1ec7 s\u1ed1: " + out.warns.join(", ") : "";
          showSyncMsg(ok ? "\u2705 \u0110\u00e3 copy danh s\u00e1ch Excel (4 c\u1ed9t c\u00f3 STT, " + inputs.length + " m\u00f4n)!" + w : "\u26a0\ufe0f Tr\u00ecnh duy\u1ec7t ch\u1eb7n copy t\u1ef1 \u0111\u1ed9ng.", !ok);
        });
      };
      bExpZalo.onclick = () => {
        const out = buildExport(" | ");
        copyToClipboard(out.text, (ok) => {
          const w = out.warns.length ? " | \u26a0\ufe0f L\u1ec7ch h\u1ec7 s\u1ed1: " + out.warns.join(", ") : "";
          showSyncMsg(ok ? "\u2705 \u0110\u00e3 copy danh s\u00e1ch g\u1eedi Zalo (" + inputs.length + " m\u00f4n)!" + w : "\u26a0\ufe0f Tr\u00ecnh duy\u1ec7t ch\u1eb7n copy t\u1ef1 \u0111\u1ed9ng.", !ok);
        });
      };
      bImpToggle.onclick = () => {
        impBox.style.display = impBox.style.display === "none" ? "block" : "none";
        if (impBox.style.display === "block") impTa.focus();
      };
      bImpCancel.onclick = () => {
        impBox.style.display = "none";
      };

      bImpApply.onclick = () => {
        const raw = (impTa.value || "").trim();
        if (!raw) {
          showSyncMsg("H\u00e3y d\u00e1n d\u1eef li\u1ec7u v\u00e0o khung tr\u01b0\u1edbc.", true);
          return;
        }
        const byCode = new Map(inputs.map((it) => [it.group.subjectCode.toUpperCase(), it]));
        const matched = new Map();
        const conflicts = [];
        const badHs = [];
        let ignored = 0,
          emptyHs = 0,
          skippedZero = 0,
          unparsed = 0;

        for (const line of raw.replace(/\r\n/g, "\n").split("\n")) {
          const t = line.trim();
          if (!t || t.startsWith("#")) continue;
          let cols = [];
          if (t.includes("|")) cols = t.split("|").map((c) => c.trim());
          else if (t.includes("\t")) cols = t.split("\t").map((c) => c.trim());
          else if (t.includes(";")) cols = t.split(";").map((c) => c.trim());
          else if (t.includes("=")) cols = t.split("=").map((c) => c.trim());
          else {
            unparsed++;
            continue;
          }
          if (cols.length < 2) {
            unparsed++;
            continue;
          }
          if (/^(stt|m\u00e3\s*m\u00f4n)/i.test(cols[0]) || /^m\u00e3\s*m\u00f4n/i.test(cols[1] || "")) continue;

          let code = "",
            hs = "";
          if (cols.length >= 3 && /^\d+$/.test(cols[0])) {
            code = cols[1];
            hs = cols[2];
          } else {
            code = cols[0];
            hs = cols[1];
          }
          const key = code.trim().toUpperCase();
          if (!byCode.has(key)) {
            ignored++;
            continue;
          }
          if (!hs || /^ch\u01b0a\s*quy\s*\u0111\u1ecbnh$/i.test(hs)) {
            emptyHs++;
            continue;
          }
          if (/^0([\s,;]+0)*$/.test(hs)) {
            skippedZero++;
            continue;
          }
          const pr = parseHsStrict(hs);
          if (!pr.ok) {
            badHs.push(code + ": " + pr.err);
            continue;
          }
          const clean = fmtHsCsv(pr.nums);
          if (matched.has(key) && matched.get(key) !== clean) {
            conflicts.push(code + " (" + matched.get(key) + " vs " + clean + ")");
          } else {
            matched.set(key, clean);
          }
        }

        if (conflicts.length || badHs.length) {
          showSyncMsg(
            "\u274c Ch\u01b0a \u0111i\u1ec1n do l\u1ed7i: " +
              [...conflicts.map((c) => "Tr\u00f9ng kh\u00e1c h\u1ec7 s\u1ed1: " + c), ...badHs].join(" | "),
            true
          );
          return;
        }
        matched.forEach((clean, key) => {
          byCode.get(key).inp.value = clean;
        });
        syncAllStates();
        const missingOwn = inputs.length - matched.size;
        showSyncMsg(
          "\u2705 \u0110\u00e3 kh\u1edbp theo M\u00e3 m\u00f4n & \u0111i\u1ec1n " +
            matched.size +
            "/" +
            inputs.length +
            " m\u00f4n" +
            (ignored ? " | B\u1ecf qua " + ignored + " d\u00f2ng ngo\u00e0i CourseList" : "") +
            (unparsed ? " | " + unparsed + " d\u00f2ng sai c\u00fa ph\u00e1p" : "") +
            (skippedZero ? " | \u26a0\ufe0f B\u1ecf qua " + skippedZero + " d\u00f2ng ghi 0" : "") +
            (emptyHs ? " | " + emptyHs + " d\u00f2ng tr\u1ed1ng" : "") +
            (missingOwn ? " | \u26a0\ufe0f " + missingOwn + " m\u00f4n ch\u01b0a c\u00f3 trong b\u1ea3n d\u00e1n" : "") +
            ".",
          false
        );
      };

      // Sticky Footer
      const confirmLbl = mkEl("label", "display:flex;align-items:center;gap:7px;font-size:12.5px;font-weight:600;color:#111827;margin-bottom:8px;cursor:pointer");
      const confirmChk = mkEl("input");
      confirmChk.type = "checkbox";
      confirmLbl.append(confirmChk, document.createTextNode("X\u00e1c nh\u1eadn \u0111\u1ed3ng \u00fd thay \u0111\u1ed5i c\u00e1ch t\u00ednh \u0111i\u1ec3m qu\u00e1 tr\u00ecnh h\u1ecdc t\u1eadp"));

      const footBar = mkEl("div", "display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px");
      const footBtns = mkEl("div", "display:flex;flex-wrap:wrap;gap:6px");
      const bRun = mkEl("button", "padding:7px 16px;background:#1b365d;color:#fff;border:0;border-radius:2px;cursor:pointer;font-weight:600;font-size:12.5px", "\u00c1p d\u1ee5ng h\u1ec7 s\u1ed1");
      const bStopRun = mkEl("button", "display:none;padding:7px 14px;background:#991b1b;color:#fff;border:0;border-radius:2px;cursor:pointer;font-weight:600;font-size:12px", "D\u1eebng");
      const bRescan = mkEl("button", "display:none;padding:7px 12px;background:#166534;color:#fff;border:0;border-radius:2px;cursor:pointer;font-weight:600;font-size:12px", "Qu\u00e9t l\u1ea1i x\u00e1c minh");
      const bCopyLog = mkEl("button", "display:none;padding:7px 12px;background:#fff;color:#1b365d;border:1px solid #cbd5e1;border-radius:2px;cursor:pointer;font-weight:600;font-size:12px", "Copy log");
      const bClose = mkEl("button", "padding:7px 14px;background:#fff;color:#141923;border:1px solid #cbd5e1;border-radius:2px;cursor:pointer;font-size:12px", "\u0110\u00f3ng");
      bClose.onclick = () => m.close(false);
      footBtns.append(bRun, bStopRun, bRescan, bCopyLog, bClose);
      footBar.append(footerCount, footBtns);
      m.footer.append(confirmLbl, footBar);

      let stopFlag = false;
      bStopRun.onclick = () => {
        stopFlag = true;
        bStopRun.disabled = true;
        bStopRun.textContent = "\u0110ang d\u1eebng...";
      };

      bCopyLog.onclick = () => {
        copyToClipboard(logBox.textContent, (ok) => {
          showSyncMsg(ok ? "\u2705 \u0110\u00e3 copy to\u00e0n b\u1ed9 nh\u1eadt k\u00fd [tr\u01b0\u1edbc \u2192 sau]!" : "\u26a0\ufe0f Kh\u00f4ng copy \u0111\u01b0\u1ee3c log.", !ok);
        });
      };

      // In-place Re-scan Verify (does NOT destroy main modal!)
      bRescan.onclick = async () => {
        if (isBusy) return;
        isBusy = true;
        stopFlag = false;
        m.setLocked(true);
        bRescan.disabled = true;
        bRun.disabled = true;
        bStopRun.style.display = "inline-block";
        bStopRun.disabled = false;
        bStopRun.textContent = "D\u1eebng";
        rescanBar.style.display = "block";
        const parser = new DOMParser();
        let okCnt = 0;
        try {
          for (let i = 0; i < allCls.length; i++) {
            if (stopFlag) break;
            const cls = allCls[i];
            rescanBar.textContent = "\u{1F504} \u0110ang qu\u00e9t l\u1ea1i x\u00e1c minh (" + (i + 1) + "/" + allCls.length + "): " + cls.code;
            try {
              await scanSingleClass(cls, parser);
              okCnt++;
            } catch (err) {
              cls.err = err && err.message ? err.message : String(err);
              cls.scoreStatus = "unknown";
              if (/H\u1ebft phi\u00ean/i.test(cls.err)) {
                appendLog("\u274c " + cls.err);
                break;
              }
            }
            await sleep(160);
          }
        } finally {
          isBusy = false;
          rescanBar.style.display = "none";
          bStopRun.style.display = "none";
          bRescan.disabled = false;
          bRun.disabled = false;
          m.setLocked(false);
          updateBanner();
          syncAllStates();
          appendLog("\u{1F504} Qu\u00e9t l\u1ea1i x\u00e1c minh xong: " + okCnt + "/" + allCls.length + " l\u1edbp HP.");
        }
      };

      bRun.onclick = async () => {
        if (isBusy) return;
        const tasks = [];
        for (const it of inputs) {
          const r = parseHsStrict(it.inp.value);
          if (!r.ok) {
            alert('M\u00f4n "' + it.group.subjectName + '": ' + r.err);
            it.inp.focus();
            return;
          }
          if (!r.skip) tasks.push({ group: it.group, nums: r.nums });
        }
        if (!tasks.length) {
          alert("B\u1ea1n ch\u01b0a nh\u1eadp h\u1ec7 s\u1ed1 cho m\u00f4n n\u00e0o.");
          return;
        }
        if (!confirmChk.checked) {
          alert("Vui l\u00f2ng tick \u00f4 X\u00e1c nh\u1eadn \u0111\u1ed3ng \u00fd thay \u0111\u1ed5i c\u00e1ch t\u00ednh \u0111i\u1ec3m qu\u00e1 tr\u00ecnh h\u1ecdc t\u1eadp.");
          return;
        }

        isBusy = true;
        stopFlag = false;
        m.setLocked(true);
        bRun.disabled = true;
        bRun.textContent = "\u0110ang x\u1eed l\u00fd...";
        bStopRun.style.display = "inline-block";
        bStopRun.disabled = false;
        bStopRun.textContent = "D\u1eebng";
        logBox.textContent = "";
        scrollToLog();

        let ok = 0,
          skip = 0,
          fail = 0;
        const newHist = lsLoad();

        try {
          outer: for (const t of tasks) {
            appendLog("=== " + t.group.subjectName + " (" + t.group.subjectCode + ") \u2192 [" + t.nums.join(",") + "] ===");
            for (const cls of t.group.classes) {
              if (stopFlag) {
                appendLog("\u23f9\ufe0f \u0110\u00e3 d\u1eebng theo y\u00eau c\u1ea7u ng\u01b0\u1eddi d\u00f9ng.");
                break outer;
              }
              const ev = evaluateClassEligibility(cls, t.nums);
              if (!ev.allowed || !cls.chk.checked) {
                appendLog("\u23ed\ufe0f B\u1ece QUA " + cls.code + " (" + ev.badge + ")");
                skip++;
                continue;
              }
              if (ev.willSkipMatch) {
                appendLog("\u23ed\ufe0f B\u1ece QUA " + cls.code + " (\u0111\u00e3 kh\u1edbp [" + cls.cur.join(",") + "])");
                skip++;
                continue;
              }
              const before = cls.cur ? cls.cur.join(",") : "?";
              const enc = encodeURIComponent(cls.code);
              try {
                const dRes = await fetch("/giangvien/Course/Details/" + enc + "/", { credentials: "include" });
                checkSession(dRes, await dRes.text());
                if (!dRes.ok || (dRes.url && !dRes.url.includes("/Course/Details/"))) {
                  throw new Error("Kh\u00f4ng m\u1edf \u0111\u01b0\u1ee3c chi ti\u1ebft l\u1edbp HP");
                }
                const fd = new URLSearchParams();
                for (let k = 1; k <= 5; k++) fd.set("hsDiemKT" + k, String(t.nums[k - 1]));
                const pRes = await fetch("/giangvien/Teaching/SaveMiddleCoureMarkConfig/" + enc + "/", {
                  method: "POST",
                  credentials: "include",
                  headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
                  body: fd.toString(),
                });
                const pTxt = await pRes.text();
                checkSession(pRes, pTxt);
                const data = parseJsonSafe(pRes, pTxt);
                if (data && data.Code === 1) {
                  cls.cur = t.nums.slice();
                  newHist[t.group.subjectCode] = fmtHsCsv(t.nums);
                  appendLog("\u2705 OK " + cls.code + ": [" + before + "] \u2192 [" + t.nums.join(",") + "]");
                  ok++;
                } else {
                  appendLog("\u274c L\u1ed6I " + cls.code + ": " + (data?.Msg || pTxt.slice(0, 140)));
                  fail++;
                }
              } catch (err) {
                appendLog("\u274c L\u1ed6I " + cls.code + ": " + err.message);
                fail++;
                if (/H\u1ebft phi\u00ean/i.test(err.message)) break outer;
              }
              await sleep(220);
            }
          }
        } finally {
          lsSave(newHist);
          appendLog("\nHO\u00c0N T\u1ea4T \u2014 Th\u00e0nh c\u00f4ng: " + ok + " | B\u1ecf qua: " + skip + " | L\u1ed7i: " + fail);
          isBusy = false;
          m.setLocked(false);
          bRun.disabled = false;
          bRun.textContent = "Ch\u1ea1y l\u1ea1i";
          bStopRun.style.display = "none";
          bRescan.style.display = "inline-block";
          bCopyLog.style.display = "inline-block";
          updateBanner();
          syncAllStates();
        }
      };

      m.body.append(banner, rescanBar, modeBox, syncBar, formWrap, logBox);
      syncAllStates();
      return;
    }

    // =========================================================================
    // 2. MIDDLECOURSEMARKINPUT FLOW (Smart Paste + Multi-Col Prefetch Preview)
    // =========================================================================
    if (/\/Teaching\/MiddleCourseMarkInput\b/i.test(path)) {
      const form = document.querySelector("#formDiemQTHT");
      const scoreInputs = [...document.querySelectorAll("input.input-diem")];
      if (!form || !scoreInputs.length) {
        alert(TITLE + "\n\nKh\u00f4ng t\u00ecm th\u1ea5y b\u1ea3ng nh\u1eadp \u0111i\u1ec3m (#formDiemQTHT / input.input-diem).");
        return;
      }

      const activeInputIdx = scoreInputs.indexOf(document.activeElement);
      const startRowIdx = activeInputIdx >= 0 ? activeInputIdx : 0;

      const lopHP = (form.querySelector('input[name="lophocphan"]')?.value || "").trim();
      const curCol = (form.querySelector('input[name="cotdiem"]')?.value || "1").trim();
      const colList = [
        ...new Set([
          curCol,
          ...[...document.querySelectorAll("input.input-cotdiem")].map((el) => (el.value || "").trim()).filter(Boolean),
        ]),
      ].sort((a, b) => Number(a) - Number(b));
      const colLabel = (c) => "KT" + c;
      const normMsvKey = (raw) => String(raw || "").trim().split(".")[0].trim().toUpperCase();
      const isExistingScoreEmpty = (val) => {
        const t = String(val ?? "").trim();
        if (!t) return true;
        const n = Number(t.replace(",", "."));
        return !isNaN(n) && n <= 0;
      };

      const rows = scoreInputs.map((inp, idx) => {
        const tr = inp.closest("tr");
        const msvInp = tr ? tr.querySelector('input[name="sinhvien[]"]') || tr.querySelector("input.input-obj") : null;
        const msvRaw = msvInp ? msvInp.value : tr && tr.cells[1] ? tr.cells[1].textContent : "";
        const msv = normMsvKey(msvRaw);
        const name = tr && tr.cells[2] ? tr.cells[2].textContent.replace(/\s+/g, " ").trim() : "";
        return { idx, inp, msv, name, oldVal: (inp.value || "").trim(), locked: Boolean(inp.disabled || inp.readOnly) };
      });
      const msvMap = new Map();
      rows.forEach((r) => {
        if (r.msv) msvMap.set(r.msv, r);
      });

      const pm = mkModal(
        "C\u1ed9t \u0111ang m\u1edf: " +
          colLabel(curCol) +
          " | T\u1ed5ng c\u1ed9t b\u1eadt: " +
          colList.map(colLabel).join(", ") +
          " | S\u0129 s\u1ed1: " +
          rows.length +
          " SV" +
          (startRowIdx > 0 ? " | \u00d4 \u0111ang ch\u1ecdn: SV th\u1ee9 " + (startRowIdx + 1) : ""),
        760
      );
      pm.showFooter();
      const dropZone = mkEl(
        "div",
        "border:1px dashed #94a3b8;background:#f8f9fa;border-radius:3px;padding:18px 16px;text-align:center;cursor:pointer;margin-bottom:14px;transition:background .15s"
      );
      const dzTitle = mkEl("div", "font-weight:600;color:#1b365d;font-size:13px", "Ch\u1ecdn t\u1ec7p Excel (.xlsx) xu\u1ea5t t\u1eeb UMS ho\u1eb7c k\u00e9o th\u1ea3 v\u00e0o \u0111\u00e2y");
      const dzSub = mkEl("div", "font-size:12px;color:#525c6b;margin-top:4px", "T\u1ef1 nh\u1eadn di\u1ec7n M\u00e3 sinh vi\u00ean + \u0110i\u1ec3m KT1..KT5 & ki\u1ec3m tra ch\u00e9o m\u00e3 l\u1edbp HP trong t\u00ean t\u1ec7p");
      const fileInp = mkEl("input", "display:none");
      fileInp.type = "file";
      fileInp.accept = ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      dropZone.append(dzTitle, dzSub, fileInp);
      dropZone.onclick = () => fileInp.click();
      dropZone.ondragover = (ev) => { ev.preventDefault(); dropZone.style.background = "#eef2f6"; };
      dropZone.ondragleave = () => { dropZone.style.background = "#f8f9fa"; };

      const pHint = mkEl(
        "div",
        "font-size:12px;color:#525c6b;margin-bottom:6px;line-height:1.45",
        "Ho\u1eb7c d\u00e1n th\u1ee7 c\u00f4ng t\u1eeb Excel (k\u00e8m d\u00f2ng ti\u00eau \u0111\u1ec1 M\u00e3 sinh vi\u00ean + \u0110i\u1ec3m KT1, KT2...):"
      );
      const pTa = mkEl("textarea", "width:100%;height:152px;padding:10px;border:1px solid #cbd5e1;border-radius:2px;font-family:monospace;font-size:12px;box-sizing:border-box;font-variant-numeric:tabular-nums");
      pTa.placeholder = "D\u00e1n d\u1eef li\u1ec7u t\u1eeb Excel v\u00e0o \u0111\u00e2y (Ctrl+V)...";
      const pErr = mkEl("div", "font-size:12px;color:#991b1b;margin-top:6px;display:none");
      pm.body.append(dropZone, pHint, pTa, pErr);

      const pFoot = mkEl("div", "display:flex;justify-content:flex-end;gap:8px");
      const bNext = mkEl("button", "padding:7px 16px;background:#1b365d;color:#fff;border:0;border-radius:2px;cursor:pointer;font-weight:600;font-size:12.5px", "Ph\u00e2n t\u00edch & Xem tr\u01b0\u1edbc \u2192");
      const bCancelPaste = mkEl("button", "padding:7px 14px;background:#fff;color:#141923;border:1px solid #cbd5e1;border-radius:2px;cursor:pointer;font-size:12px", "\u0110\u00f3ng");
      bCancelPaste.onclick = () => pm.close(false);
      pFoot.append(bNext, bCancelPaste);
      pm.footer.append(pFoot);
      pTa.focus();

      const normScore = (raw) => {
        const s = String(raw ?? "").trim();
        if (!s) return { ok: true, empty: true, val: "", multiDec: false };
        const dot = s.replace(",", ".");
        if (!/^\d+(\.\d+)?$/.test(dot)) return { ok: false, err: 'Kh\u00f4ng ph\u1ea3i s\u1ed1 h\u1ee3p l\u1ec7: "' + s + '"' };
        const n = Number(dot);
        if (isNaN(n) || n < 0 || n > 10) return { ok: false, err: "\u0110i\u1ec3m ngo\u00e0i [0..10]: " + s };
        const decPart = dot.split(".")[1] || "";
        return { ok: true, empty: false, val: dot, multiDec: decPart.length >= 2 };
      };

      const parseMatrix = (rawText) => {
        let lines = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
        while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
        if (!lines.length) return { err: "Kh\u00f4ng c\u00f3 d\u1eef li\u1ec7u \u0111\u1ec3 x\u1eed l\u00fd." };
        const hasTab = lines.some((l) => l.includes("\t"));
        const hasSemi = !hasTab && lines.some((l) => l.includes(";"));
        const sepRx = hasTab ? /\t/ : hasSemi ? /;/ : /\s+/;
        const matrix = lines.map((l) => l.split(sepRx).map((c) => c.trim()));
        const maxCols = Math.max(...matrix.map((r) => r.length));
        matrix.forEach((r) => {
          while (r.length < maxCols) r.push("");
        });
        return { matrix, maxCols };
      };

      // Cache of existing values per column: Map<colCode, Map<msv, {val, locked}>>
      const colCache = new Map();
      const curMap = new Map();
      rows.forEach((r) => curMap.set(r.msv, { val: r.oldVal, locked: r.locked }));
      colCache.set(curCol, curMap);

      const prefetchColumn = async (colCode) => {
        if (colCache.has(colCode)) return;
        const encLop = encodeURIComponent(lopHP);
        const dRes = await fetch("/giangvien/Course/Details/" + encLop + "/", { credentials: "include" });
        checkSession(dRes, await dRes.text());
        const gRes = await fetch(
          "/giangvien/Teaching/MiddleCourseMarkInput/" + encLop + "/?col=" + encodeURIComponent(colCode),
          { credentials: "include" }
        );
        const gHtml = await gRes.text();
        checkSession(gRes, gHtml);
        const doc = new DOMParser().parseFromString(gHtml, "text/html");
        const f = doc.querySelector("#formDiemQTHT");
        const map = new Map();
        if (f) {
          const svEls = [...f.querySelectorAll('input[name="sinhvien[]"]')];
          const dEls = [...f.querySelectorAll('input[name="diem[]"]')];
          svEls.forEach((svEl, idx) => {
            const key = normMsvKey(svEl.value);
            const dEl = dEls[idx];
            if (key) map.set(key, { val: (dEl?.value || "").trim(), locked: Boolean(dEl && (dEl.disabled || dEl.readOnly)) });
          });
        }
        colCache.set(colCode, map);
      };

      const detectKtHeader = (h) => {
        const nh = normText(h);
        if (!nh) return null;
        if (/^(diem\s*)?kt\s*([1-5])$/i.test(nh)) return nh.match(/([1-5])$/)[1];
        if (/^kiem\s*tra\s*([1-5])$/i.test(nh)) return nh.match(/([1-5])$/)[1];
        return null;
      };
      const isMsvHeader = (h) => /^(ma\s*sinh\s*vien|ma\s*sv|mssv|msv)$/i.test(normText(h));
      const isIgnoredHeader = (h) =>
        /^(stt|ho|ten|ho\s*(va\s*)?ten|ho\s*dem|ngay\s*sinh|khoa\s*hoc|nganh\s*hoc|thoi\s*diem\s*dang\s*ky|lan\s*hoc|diem\s*cc|cc|chuyen\s*can|diem\s*qtht|qtht|ghi\s*chu|lop)$/i.test(normText(h));

      const processMatrix = async (matrix, maxCols, meta = {}) => {
        pErr.style.display = "none";
        if (!matrix || !matrix.length) {
          pErr.style.display = "block";
          pErr.textContent = "Kh\u00f4ng c\u00f3 d\u1eef li\u1ec7u \u0111\u1ec3 x\u1eed l\u00fd.";
          return;
        }

        // Check if row 0 is a header row (either by recognized header names or non-numeric text)
        const r0 = matrix[0] || [];
        let headerMsvCol = -1;
        const headerKtMap = new Map();
        let recognizedHeaders = 0;
        r0.forEach((cell, cIdx) => {
          if (isMsvHeader(cell)) { headerMsvCol = cIdx; recognizedHeaders++; }
          const kt = detectKtHeader(cell);
          if (kt) { headerKtMap.set(cIdx, kt); recognizedHeaders++; }
          else if (isIgnoredHeader(cell)) recognizedHeaders++;
        });

        let skippedHeader = false;
        let headerRow = null;
        if (matrix.length > 1 && recognizedHeaders >= 1) {
          headerRow = r0;
          matrix = matrix.slice(1);
          skippedHeader = true;
        }

        // Detect MSSV column by value hit-rate across ALL columns
        let msvColIdx = -1, bestHits = 0;
        for (let c = 0; c < maxCols; c++) {
          let hits = 0;
          for (const r of matrix) {
            if (msvMap.has(normMsvKey(r[c]))) hits++;
          }
          if (hits > bestHits) { bestHits = hits; msvColIdx = c; }
        }
        const nonEmptyRows = matrix.filter((r) => r.some((x) => String(x || "").trim() !== "")).length || 1;
        const matchRate = bestHits / nonEmptyRows;

        // Hard-block wrong class if data declares an MSSV column or comes from .xlsx but matches < 80%
        if ((headerMsvCol >= 0 || meta.fromXlsx) && matchRate < 0.8) {
          const sampleCol = headerMsvCol >= 0 ? headerMsvCol : (msvColIdx >= 0 ? msvColIdx : 1);
          const samples = matrix.slice(0, 3).map((r) => r[sampleCol]).filter(Boolean).join(", ");
          pErr.style.display = "block";
          pErr.textContent =
            "\u274c CH\u1eb6N NH\u1eacP NH\u1ea6M L\u1edaP: D\u1eef li\u1ec7u ch\u1ec9 kh\u1edbp " +
            bestHits + "/" + nonEmptyRows + " SV (" + Math.round(matchRate * 100) + "%, y\u00eau c\u1ea7u \u226580%) v\u1edbi l\u1edbp " + lopHP + "." +
            (samples ? " M\u00e3 SV trong file/b\u1ea3n d\u00e1n: " + samples + "." : "") +
            " H\u00e3y ki\u1ec3m tra l\u1ea1i \u0111\u00fang l\u1edbp h\u1ecdc ph\u1ea7n!";
          return;
        }

        const hasMsv = bestHits >= 1 && (bestHits >= 2 || matchRate >= 0.3);
        if (!hasMsv) msvColIdx = -1;

        // Fallback generic header skip if no recognized header names
        if (!skippedHeader && matrix.length > 1) {
          const f0 = matrix[0];
          const r0HasMsv = hasMsv && msvMap.has(normMsvKey(f0[msvColIdx]));
          if (!r0HasMsv) {
            const nonEmptyCells = f0.filter(Boolean);
            const allNonScoreText = nonEmptyCells.length > 0 && nonEmptyCells.every((cell) => !normScore(cell).ok || normScore(cell).empty);
            if (allNonScoreText) {
              headerRow = f0;
              matrix = matrix.slice(1);
              skippedHeader = true;
            }
          }
        }

        const colMapping = [];
        const skippedDisabledKts = [];
        let usedHeaderKt = false;
        if (headerKtMap.size > 0) {
          for (let c = 0; c < maxCols; c++) {
            if (c === msvColIdx) { colMapping.push("MSSV"); continue; }
            const kt = headerKtMap.get(c);
            if (kt && colList.includes(kt)) {
              colMapping.push(kt);
              usedHeaderKt = true;
            } else {
              if (kt && !colList.includes(kt)) skippedDisabledKts.push(colLabel(kt));
              colMapping.push("SKIP");
            }
          }
        } else {
          let nextKtIdx = Math.max(0, colList.indexOf(curCol));
          for (let c = 0; c < maxCols; c++) {
            if (c === msvColIdx) { colMapping.push("MSSV"); continue; }
            if (headerRow && isIgnoredHeader(headerRow[c])) { colMapping.push("SKIP"); continue; }
            const vals = matrix.map((r) => r[c]).filter(Boolean);
            const numericRate = vals.length ? vals.filter((v) => normScore(v).ok && !normScore(v).empty).length / vals.length : 0;
            const isSttLeftOfMsv = hasMsv && c < msvColIdx && vals.length >= 2 && vals.every((v, i) => Number(v) === i + 1);
            if (isSttLeftOfMsv || numericRate < 0.5) colMapping.push("SKIP");
            else if (nextKtIdx < colList.length) colMapping.push(colList[nextKtIdx++]);
            else colMapping.push("SKIP");
          }
        }

        const toPrefetch = [...new Set(colMapping.filter((t) => t !== "SKIP" && t !== "MSSV" && t !== curCol))];
        if (toPrefetch.length) {
          bNext.disabled = true;
          bNext.textContent = "\u0110ang t\u1ea3i \u0111i\u1ec3m c\u0169 c\u00e1c c\u1ed9t \u0111\u00edch...";
          try {
            for (const colCode of toPrefetch) {
              await prefetchColumn(colCode);
              await sleep(150);
            }
          } catch (err) {
            bNext.disabled = false;
            bNext.textContent = "Ph\u00e2n t\u00edch & Xem tr\u01b0\u1edbc \u2192";
            pErr.style.display = "block";
            pErr.textContent = err.message;
            return;
          }
        }

        pm.close(true);
        openPreviewModal({
          matrix,
          maxCols,
          hasMsv,
          msvColIdx,
          bestHits,
          skippedHeader,
          headerRow,
          usedHeaderKt,
          colMapping,
          fromXlsx: Boolean(meta.fromXlsx),
          fileName: meta.fileName || "",
          fileClassMismatch: meta.fileClassMismatch || "",
          skippedDisabledKts,
        });
      };

      const handleXlsxFile = async (file) => {
        if (!file) return;
        pErr.style.display = "none";
        if (file.size > MAX_XLSX_BYTES) {
          pErr.style.display = "block";
          pErr.textContent = "\u274c T\u1ec7p .xlsx v\u01b0\u1ee3t qu\u00e1 gi\u1edbi h\u1ea1n an to\u00e0n (15 MB).";
          return;
        }
        dzTitle.textContent = "\u23f3 \u0110ang \u0111\u1ecdc t\u1ec7p: " + file.name + "...";
        try {
          const ab = await file.arrayBuffer();
          const { matrix, maxCols } = await parseXlsxBuffer(ab);
          let mismatch = "";
          const mLop = file.name.match(/(20\d\d-20\d\d\.\d+\.[^.\s]+\.\d+)/i);
          if (mLop && lopHP && mLop[1].toUpperCase() !== lopHP.toUpperCase()) {
            mismatch = mLop[1];
          }
          await processMatrix(matrix, maxCols, { fromXlsx: true, fileName: file.name, fileClassMismatch: mismatch });
        } catch (err) {
          dzTitle.textContent = "\u{1F4C2} Ch\u1ecdn t\u1ec7p Excel (.xlsx) xu\u1ea5t t\u1eeb UMS ho\u1eb7c k\u00e9o th\u1ea3 v\u00e0o \u0111\u00e2y";
          pErr.style.display = "block";
          pErr.textContent = "\u274c L\u1ed7i \u0111\u1ecdc t\u1ec7p .xlsx: " + (err && err.message ? err.message : err);
        }
      };

      fileInp.onchange = () => {
        if (fileInp.files && fileInp.files[0]) handleXlsxFile(fileInp.files[0]);
        fileInp.value = "";
      };
      dropZone.ondrop = (ev) => {
        ev.preventDefault();
        dropZone.style.background = "#eff6ff";
        const f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
        if (f) handleXlsxFile(f);
      };

      bNext.onclick = async () => {
        const parsed = parseMatrix(pTa.value || "");
        if (parsed.err) {
          pErr.style.display = "block";
          pErr.textContent = parsed.err;
          return;
        }
        await processMatrix(parsed.matrix, parsed.maxCols, { fromXlsx: false });
      };

      const openPreviewModal = (st) => {
        const vm = mkModal(
          (st.hasMsv
            ? "Ch\u1ebf \u0111\u1ed9 kh\u1edbp MSSV (c\u1ed9t " + (st.msvColIdx + 1) + ", kh\u1edbp " + st.bestHits + "/" + st.matrix.length + " d\u00f2ng)"
            : "Ch\u1ebf \u0111\u1ed9 theo th\u1ee9 t\u1ef1 danh s\u00e1ch \u2014 B\u1eaft \u0111\u1ea7u t\u1eeb SV th\u1ee9 " + (startRowIdx + 1)) +
            (st.skippedHeader ? " \u2022 \u0110\u00e3 t\u1ef1 b\u1ecf 1 d\u00f2ng ti\u00eau \u0111\u1ec1" : ""),
          940
        );
        vm.showFooter();

        if (st.fileClassMismatch) {
          vm.body.append(
            mkEl(
              "div",
              "padding:9px 12px;border-radius:3px;background:#fef2f2;border:1px solid #fca5a5;color:#991b1b;font-size:12px;font-weight:600;margin-bottom:10px",
              "\u26a0\ufe0f C\u1ea2NH B\u00c1O NH\u1ea6M L\u1edaP: T\u00ean file ch\u1ee9a m\u00e3 " + st.fileClassMismatch + " nh\u01b0ng l\u1edbp HP \u0111ang m\u1edf l\u00e0 " + lopHP + "! H\u00e3y ki\u1ec3m tra k\u1ef9 tr\u01b0\u1edbc khi l\u01b0u."
            )
          );
        } else if (st.fromXlsx) {
          vm.body.append(
            mkEl(
              "div",
              "padding:8px 12px;border-radius:3px;background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;font-size:12px;margin-bottom:10px",
              "\u0110\u00e3 n\u1ea1p t\u1ec7p Excel: " + st.fileName + (st.usedHeaderKt ? " \u00b7 T\u1ef1 kh\u1edbp ti\u00eau \u0111\u1ec1 c\u1ed9t." : "") + (st.skippedDisabledKts && st.skippedDisabledKts.length ? " \u00b7 B\u1ecf qua c\u1ed9t ch\u01b0a b\u1eadt: " + st.skippedDisabledKts.join(", ") + "." : "")
            )
          );
        }
        const mapBar = mkEl("div", "padding:10px 12px;background:#f8f9fa;border:1px solid #dce1e7;border-radius:3px;margin-bottom:12px");
        mapBar.append(mkEl("div", "font-weight:600;font-size:12px;margin-bottom:6px;color:#1b365d", "\u00c1nh x\u1ea1 c\u1ed9t d\u1eef li\u1ec7u \u2192 C\u1ed9t \u0111i\u1ec3m UMS"));
        const mapGrid = mkEl("div", "display:flex;flex-wrap:wrap;gap:6px");
        for (let c = 0; c < st.maxCols; c++) {
          const item = mkEl("div", "display:flex;align-items:center;gap:5px;background:#fff;border:1px solid #cbd5e1;border-radius:2px;padding:3px 7px;font-size:12px");
          const hdr = (st.headerRow && st.headerRow[c]) || (st.matrix[0] && st.matrix[0][c]) || "";
          item.append(mkEl("span", "color:#525c6b", "C" + (c + 1) + (hdr ? ' ("' + hdr.slice(0, 14) + '")' : "") + ":"));
          if (c === st.msvColIdx) {
            item.append(mkEl("span", "font-weight:600;color:#166534", "MSSV"));
          } else {
            const sel = mkEl("select", "border:1px solid #cbd5e1;border-radius:2px;padding:2px 4px;font-size:12px;background:#fff;color:#141923");
            const optSkip = mkEl("option", "", "B\u1ecf qua");
            optSkip.value = "SKIP";
            sel.append(optSkip);
            colList.forEach((k) => {
              const o = mkEl("option", "", colLabel(k));
              o.value = k;
              sel.append(o);
            });
            sel.value = st.colMapping[c] || "SKIP";
            sel.onchange = async () => {
              st.colMapping[c] = sel.value;
              if (sel.value !== "SKIP" && !colCache.has(sel.value)) {
                sel.disabled = true;
                try {
                  await prefetchColumn(sel.value);
                } catch (err) {
                  alert(err.message);
                }
                sel.disabled = false;
              }
              rebuildPreview();
            };
            item.append(sel);
          }
          mapGrid.append(item);
        }
        mapBar.append(mapGrid);

        const onlyEmptyLbl = mkEl("label", "display:inline-flex;align-items:center;gap:6px;font-size:12px;margin-top:8px;cursor:pointer;font-weight:500;color:#141923");
        const onlyEmptyChk = mkEl("input");
        onlyEmptyChk.type = "checkbox";
        onlyEmptyChk.onchange = () => rebuildPreview();
        onlyEmptyLbl.append(onlyEmptyChk, document.createTextNode("Ch\u1ec9 \u0111i\u1ec1n \u00f4 tr\u1ed1ng (kh\u00f4ng ghi \u0111\u00e8 \u0111i\u1ec3m \u0111\u00e3 c\u00f3)"));
        const skipZeroLbl = mkEl("label", "display:inline-flex;align-items:center;gap:6px;font-size:12px;margin-top:8px;margin-left:16px;cursor:pointer;font-weight:500;color:#141923");
        const skipZeroChk = mkEl("input");
        skipZeroChk.type = "checkbox";
        skipZeroChk.checked = Boolean(st.fromXlsx);
        skipZeroChk.onchange = () => rebuildPreview();
        skipZeroLbl.append(skipZeroChk, document.createTextNode("B\u1ecf qua \u00f4 0 trong Excel (m\u1eb7c \u0111\u1ecbnh UMS khi ch\u01b0a nh\u1eadp)"));
        mapBar.append(mkEl("div", "display:flex;flex-wrap:wrap;align-items:center"), onlyEmptyLbl, skipZeroLbl);

        let noMsvChk = null;
        if (!st.hasMsv) {
          const warnNoMsv = mkEl("label", "display:flex;align-items:center;gap:7px;padding:8px 10px;margin-top:8px;border-radius:2px;background:#fffbeb;border:1px solid #fcd34d;color:#92400e;font-size:12px;font-weight:600;cursor:pointer");
          noMsvChk = mkEl("input");
          noMsvChk.type = "checkbox";
          noMsvChk.onchange = () => rebuildPreview();
          warnNoMsv.append(noMsvChk, document.createTextNode("D\u1eef li\u1ec7u KH\u00d4NG c\u00f3 M\u00e3 SV \u2014 t\u00f4i \u0111\u00e3 ki\u1ec3m tra kh\u1edbp \u0111\u00fang th\u1ee9 t\u1ef1 t\u1eeb SV th\u1ee9 " + (startRowIdx + 1) + " trong b\u1ea3ng xem tr\u01b0\u1edbc."));
          mapBar.append(warnNoMsv);
        }

        const statsBar = mkEl("div", "display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin-bottom:8px;font-size:12px;font-variant-numeric:tabular-nums");
        const errBox = mkEl("div", "display:none;padding:8px 10px;background:#fef2f2;border:1px solid #fca5a5;border-radius:2px;color:#991b1b;font-size:12px;margin-bottom:10px;white-space:pre-wrap");
        const tblWrap = mkEl("div", "border:1px solid #dce1e7;border-radius:3px;overflow:auto;max-height:320px");
        const logBox = mkEl("pre", "display:none;margin-top:10px;padding:10px;background:#141923;color:#e2e8f0;border-radius:3px;font-size:12px;max-height:160px;overflow-y:auto;white-space:pre-wrap");

        const footWrap = mkEl("div", "display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px");
        const footNote = mkEl("div", "font-size:12px;color:#525c6b");
        const footBtns = mkEl("div", "display:flex;gap:8px");
        const bSave = mkEl("button", "padding:7px 16px;background:#1b365d;color:#fff;border:0;border-radius:2px;cursor:pointer;font-weight:600;font-size:12.5px", "X\u00e1c nh\u1eadn & L\u01b0u \u0111i\u1ec3m");
        const bStop = mkEl("button", "display:none;padding:7px 14px;background:#991b1b;color:#fff;border:0;border-radius:2px;cursor:pointer;font-weight:600;font-size:12px", "D\u1eebng");
        const bCancel = mkEl("button", "padding:7px 14px;background:#fff;color:#141923;border:1px solid #cbd5e1;border-radius:2px;cursor:pointer;font-size:12px", "H\u1ee7y");
        bCancel.onclick = () => vm.close(false);
        footBtns.append(bSave, bStop, bCancel);
        footWrap.append(footNote, footBtns);
        vm.footer.append(footWrap);

        let currentPlan = null;

        const rebuildPreview = () => {
          const activeCols = [];
          const dupCheck = new Set();
          let dupErr = "";
          st.colMapping.forEach((target, cIdx) => {
            if (target !== "SKIP" && target !== "MSSV") {
              if (dupCheck.has(target)) dupErr = "C\u1ed9t " + colLabel(target) + " \u0111ang \u0111\u01b0\u1ee3c ch\u1ecdn tr\u00f9ng 2 l\u1ea7n.";
              dupCheck.add(target);
              activeCols.push({ srcIdx: cIdx, colCode: target });
            }
          });

          const errors = [];
          if (dupErr) errors.push(dupErr);
          if (!activeCols.length) errors.push("Ch\u01b0a ch\u1ecdn c\u1ed9t \u0111i\u1ec3m n\u00e0o \u0111\u1ec3 nh\u1eadp.");

          const onlyEmpty = onlyEmptyChk.checked;
          const previewRows = [];
          let cntNew = 0,
            cntOverwrite = 0,
            cntSame = 0,
            cntLocked = 0,
            cntUnmatched = 0,
            cntMultiDec = 0,
            cntZeroConflict = 0;

          const colAssignments = new Map();
          activeCols.forEach((ac) => colAssignments.set(ac.colCode, new Map()));

          st.matrix.forEach((r, rIdx) => {
            let targetRow = null;
            let unmatchedKey = "";
            if (st.hasMsv) {
              const key = normMsvKey(r[st.msvColIdx]);
              targetRow = msvMap.get(key) || null;
              if (!targetRow) {
                cntUnmatched++;
                unmatchedKey = key || "(tr\u1ed1ng)";
              }
            } else {
              const idx = startRowIdx + rIdx;
              targetRow = rows[idx] || null;
              if (!targetRow) {
                cntUnmatched++;
                unmatchedKey = "D\u00f2ng " + (rIdx + 1) + " v\u01b0\u1ee3t s\u0129 s\u1ed1";
              }
            }

            const fileMsv = st.hasMsv ? normMsvKey(r[st.msvColIdx]) : "";
            const excelRowNum = rIdx + 1 + (st.skippedHeader ? 1 : 0);
            const rowRefLabel = (st.skippedHeader || st.fromXlsx ? "D\u00f2ng Excel " : "D\u00f2ng ") + excelRowNum + (fileMsv ? " \u00b7 MSSV " + fileMsv : "");
            const cells = [];
            activeCols.forEach((ac) => {
              const ns = normScore(r[ac.srcIdx]);
              if (!ns.ok) {
                errors.push(rowRefLabel + " (" + colLabel(ac.colCode) + "): " + ns.err);
                cells.push({ val: r[ac.srcIdx], status: "err" });
                return;
              }
              if (ns.multiDec) cntMultiDec++;
              if (!targetRow) {
                cells.push({ val: ns.val, status: "unmatched" });
                return;
              }
              const cached = colCache.get(ac.colCode)?.get(targetRow.msv) || { val: "", locked: false };
              const oldVal = cached.val;
              const skipZero = skipZeroChk.checked && !ns.empty && Number(ns.val) === 0;
              let status = "new";
              if (ns.empty) {
                status = "skip";
              } else if (skipZero) {
                if (!isExistingScoreEmpty(oldVal)) {
                  status = "zero_conflict";
                  cntZeroConflict++;
                } else {
                  status = "skip";
                }
              } else if (cached.locked) {
                status = "locked";
                cntLocked++;
              } else if (oldVal !== "" && Number(oldVal.replace(",", ".")) === Number(ns.val)) {
                status = "same";
                cntSame++;
              } else if (!isExistingScoreEmpty(oldVal)) {
                status = onlyEmpty ? "skip_filled" : "overwrite";
                if (status === "overwrite") cntOverwrite++;
              } else {
                status = "new";
                cntNew++;
              }
              if (status === "new" || status === "overwrite") {
                colAssignments.get(ac.colCode).set(targetRow.msv, { row: targetRow, val: ns.val });
              }
              cells.push({ oldVal, val: ns.val, status, multiDec: ns.multiDec });
            });
            previewRows.push({ rIdx, targetRow, fileMsv, unmatchedKey, cells });
          });

          const addStat = (txt, color) => {
            if (statsBar.childNodes.length) statsBar.append(mkEl("span", "color:#cbd5e1", "\u00b7"));
            statsBar.append(mkEl("span", "font-weight:600;color:" + color, txt));
          };
          statsBar.replaceChildren();
          addStat("\u0110i\u1ec1n m\u1edbi: " + cntNew, "#166534");
          addStat("Ghi \u0111\u00e8: " + cntOverwrite, "#92400e");
          addStat("Kh\u00f4ng \u0111\u1ed5i: " + cntSame, "#525c6b");
          if (cntLocked) addStat("\u00d4 kh\u00f3a: " + cntLocked, "#525c6b");
          if (cntUnmatched) addStat("Kh\u00f4ng kh\u1edbp: " + cntUnmatched, "#991b1b");
          if (cntZeroConflict) addStat("File = 0 (gi\u1eef c\u0169): " + cntZeroConflict, "#9a3412");
          if (cntMultiDec) addStat(cntMultiDec + " \u00f4 \u22652 th\u1eadp ph\u00e2n", "#9a3412");

          if (errors.length) {
            errBox.style.display = "block";
            errBox.textContent =
              "Ph\u00e1t hi\u1ec7n " + errors.length + " l\u1ed7i (ch\u01b0a ghi b\u1ea5t k\u1ef3 \u00f4 n\u00e0o):\n" +
              errors.slice(0, 10).join("\n") +
              (errors.length > 10 ? "\n... v\u00e0 " + (errors.length - 10) + " l\u1ed7i kh\u00e1c." : "");
            bSave.disabled = true;
            bSave.style.opacity = "0.5";
          } else {
            errBox.style.display = "none";
            const needNoMsvConfirm = noMsvChk && !noMsvChk.checked;
            const noChanges = cntNew + cntOverwrite === 0;
            bSave.disabled = Boolean(needNoMsvConfirm || noChanges);
            bSave.style.opacity = needNoMsvConfirm || noChanges ? "0.5" : "1";
          }

          const tbl = mkEl("table", "width:100%;border-collapse:collapse;font-size:12px;font-variant-numeric:tabular-nums");
          const thead = document.createElement("thead");
          const hTr = mkEl("tr", "background:#f8f9fa;position:sticky;top:0");
          const thCss = "padding:7px 9px;border-bottom:1px solid #cbd5e1;text-align:left;font-weight:600;color:#334155";
          hTr.append(mkEl("th", thCss + ";width:34px", "#"));
          if (st.hasMsv) hTr.append(mkEl("th", thCss, "MSSV (File)"));
          hTr.append(mkEl("th", thCss, "MSSV (UMS)"), mkEl("th", thCss, "H\u1ecd t\u00ean"));
          activeCols.forEach((ac) => hTr.append(mkEl("th", thCss, colLabel(ac.colCode))));
          thead.append(hTr);

          const tbody = document.createElement("tbody");
          const frag = document.createDocumentFragment();
          previewRows.forEach((pr, i) => {
            const tr = mkEl("tr", "border-bottom:1px solid #eef1f4");
            tr.append(mkEl("td", "padding:6px 9px;color:#64748b", String(i + 1)));
            if (st.hasMsv) tr.append(mkEl("td", "padding:6px 9px;font-family:monospace;color:#1b365d", pr.fileMsv || "\u2014"));
            const tdMsv = mkEl("td", "padding:6px 9px;font-family:monospace;font-weight:600;color:#141923");
            if (pr.targetRow) tdMsv.textContent = pr.targetRow.msv;
            else tdMsv.append(mkEl("span", "color:#991b1b", "Kh\u00f4ng kh\u1edbp: " + pr.unmatchedKey));
            tr.append(tdMsv, mkEl("td", "padding:6px 9px;color:#141923", pr.targetRow ? pr.targetRow.name : "\u2014"));
            pr.cells.forEach((c) => {
              let css = "padding:6px 9px;color:#166534;background:#f0fdf4;font-weight:600";
              let txt = "M\u1edbi: " + c.val + (c.multiDec ? " (!)" : "");
              if (c.status === "err") { css = "padding:6px 9px;color:#991b1b;background:#fef2f2;font-weight:600"; txt = "L\u1ed7i: " + c.val; }
              else if (c.status === "unmatched") { css = "padding:6px 9px;color:#94a3b8"; txt = "\u2014"; }
              else if (c.status === "skip") { css = "padding:6px 9px;color:#94a3b8"; txt = "(tr\u1ed1ng)"; }
              else if (c.status === "zero_conflict") { css = "padding:6px 9px;background:#fff7ed;color:#9a3412;font-weight:600"; txt = "File = 0, gi\u1eef " + c.oldVal; }
              else if (c.status === "locked") { css = "padding:6px 9px;color:#64748b"; txt = "Kh\u00f3a (" + (c.oldVal || "tr\u1ed1ng") + ")"; }
              else if (c.status === "skip_filled") { css = "padding:6px 9px;color:#64748b"; txt = "Gi\u1eef " + c.oldVal; }
              else if (c.status === "same") { css = "padding:6px 9px;color:#525c6b"; txt = "= " + c.val; }
              else if (c.status === "overwrite") { css = "padding:6px 9px;background:#fffbeb;color:#92400e;font-weight:600"; txt = c.oldVal + " \u2192 " + c.val + (c.multiDec ? " (!)" : ""); }
              tr.append(mkEl("td", css, txt));
            });
            frag.append(tr);
          });
          tbody.append(frag);
          tbl.append(thead, tbody);
          tblWrap.replaceChildren(tbl);

          const changedCols = activeCols.filter((ac) => (colAssignments.get(ac.colCode)?.size || 0) > 0);
          const isSingleCurCol = changedCols.length === 1 && changedCols[0].colCode === curCol;
          footNote.textContent =
            changedCols.length === 0
              ? "Kh\u00f4ng c\u00f3 \u00f4 \u0111i\u1ec3m n\u00e0o thay \u0111\u1ed5i \u0111\u1ec3 l\u01b0u." + (cntZeroConflict ? " (B\u1ecf tick 'B\u1ecf qua \u00f4 0' n\u1ebfu mu\u1ed1n ghi \u0111\u00e8 v\u1ec1 0.)" : "")
              : isSingleCurCol
              ? "S\u1ebd \u0111i\u1ec1n tr\u1ef1c ti\u1ebfp v\u00e0o c\u1ed9t " + colLabel(curCol) + " v\u00e0 b\u1ea5m L\u01b0u \u0111i\u1ec3m QTHT."
              : "S\u1ebd l\u01b0u tu\u1ea7n t\u1ef1 " + changedCols.length + " c\u1ed9t c\u00f3 thay \u0111\u1ed5i (" + changedCols.map((a) => colLabel(a.colCode)).join(" + ") + ") l\u00ean UMS (c\u00f3 g\u1ecdi l\u1ea1i Details tr\u01b0\u1edbc m\u1ed7i c\u1ed9t).";

          currentPlan = { activeCols: changedCols, colAssignments, isSingleCurCol, onlyEmpty };
        };

        let stopSave = false;
        bStop.onclick = () => {
          stopSave = true;
          bStop.disabled = true;
        };

        bSave.onclick = async () => {
          if (!currentPlan) return;
          if (currentPlan.isSingleCurCol) {
            const assign = currentPlan.colAssignments.get(curCol);
            assign.forEach(({ row, val }) => {
              if (row.inp.disabled || row.inp.readOnly) return;
              row.inp.value = val;
              row.inp.dispatchEvent(new Event("input", { bubbles: true }));
              row.inp.dispatchEvent(new Event("change", { bubbles: true }));
            });
            vm.close(true);
            if (typeof teaching_LuuDiemQTHT === "function") {
              teaching_LuuDiemQTHT();
            } else {
              const btn = document.querySelector('button[onclick*="teaching_LuuDiemQTHT"]');
              if (btn) btn.click();
              else alert("Kh\u00f4ng t\u00ecm th\u1ea5y n\u00fat L\u01b0u \u0111i\u1ec3m QTHT.");
            }
            return;
          }

          stopSave = false;
          vm.setLocked(true);
          bSave.disabled = true;
          bSave.textContent = "\u0110ang l\u01b0u...";
          bStop.style.display = "inline-block";
          logBox.style.display = "block";
          logBox.textContent = "";
          vm.body.scrollTop = vm.body.scrollHeight;
          const log = (s) => {
            logBox.textContent += s + "\n";
            logBox.scrollTop = logBox.scrollHeight;
          };

          const encLop = encodeURIComponent(lopHP);
          const parser = new DOMParser();
          let okCols = 0,
            failCols = 0;

          for (const ac of currentPlan.activeCols) {
            if (stopSave) {
              log("\u23f9\ufe0f \u0110\u00e3 d\u1eebng theo y\u00eau c\u1ea7u.");
              break;
            }
            const colCode = ac.colCode;
            const assign = currentPlan.colAssignments.get(colCode);
            log("\u23f3 \u0110ang \u0111\u1ed3ng b\u1ed9 phi\u00ean l\u1edbp & t\u1ea3i token c\u1ed9t " + colLabel(colCode) + "...");
            try {
              const dRes = await fetch("/giangvien/Course/Details/" + encLop + "/", { credentials: "include" });
              checkSession(dRes, await dRes.text());
              const gRes = await fetch(
                "/giangvien/Teaching/MiddleCourseMarkInput/" + encLop + "/?col=" + encodeURIComponent(colCode),
                { credentials: "include" }
              );
              const gHtml = await gRes.text();
              checkSession(gRes, gHtml);
              const doc = parser.parseFromString(gHtml, "text/html");
              const f = doc.querySelector("#formDiemQTHT");
              const token = f?.querySelector('input[name="__RequestVerificationToken"]')?.value;
              if (!f || !token) throw new Error("Kh\u00f4ng l\u1ea5y \u0111\u01b0\u1ee3c form/token c\u1ed9t " + colLabel(colCode));

              const svEls = [...f.querySelectorAll('input[name="sinhvien[]"]')];
              const dEls = [...f.querySelectorAll('input[name="diem[]"]')];
              const fd = new URLSearchParams();
              fd.append("__RequestVerificationToken", token);
              fd.append("lophocphan", lopHP);
              fd.append("cotdiem", colCode);

              let filledHere = 0,
                keptOld = 0,
                keptLocked = 0;
              svEls.forEach((svEl, idx) => {
                const svKey = normMsvKey(svEl.value);
                const dEl = dEls[idx];
                const oldVal = (dEl?.value || "").trim();
                const isLocked = Boolean(dEl && (dEl.disabled || dEl.readOnly));
                let newVal = oldVal;
                if (assign.has(svKey)) {
                  if (isLocked) {
                    keptLocked++;
                  } else if (currentPlan.onlyEmpty && !isExistingScoreEmpty(oldVal)) {
                    keptOld++;
                  } else {
                    newVal = assign.get(svKey).val;
                    filledHere++;
                  }
                }
                fd.append("sinhvien[]", svEl.value);
                fd.append("diem[]", newVal);
              });

              const pRes = await fetch("/giangvien/Teaching/MiddleCourseMarkInput/", {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
                body: fd.toString(),
              });
              const pTxt = await pRes.text();
              checkSession(pRes, pTxt);
              const resJson = parseJsonSafe(pRes, pTxt);
              if (resJson && resJson.Code === 1) {
                log(
                  "\u2705 L\u01b0u xong " +
                    colLabel(colCode) +
                    ": ghi " +
                    filledHere +
                    " SV" +
                    (keptOld ? " | gi\u1eef " + keptOld + " \u00f4 c\u00f3 \u0111i\u1ec3m" : "") +
                    (keptLocked ? " | gi\u1eef " + keptLocked + " \u00f4 kh\u00f3a" : "") +
                    "."
                );
                okCols++;
              } else {
                log("\u274c L\u1ed7i l\u01b0u " + colLabel(colCode) + ": " + (resJson?.Msg || pTxt.slice(0, 140)));
                failCols++;
              }
            } catch (err) {
              log("\u274c L\u1ed7i " + colLabel(colCode) + ": " + err.message);
              failCols++;
              if (/H\u1ebft phi\u00ean/i.test(err.message)) break;
            }
            await sleep(250);
          }

          vm.setLocked(false);
          bStop.style.display = "none";
          log("\nHO\u00c0N T\u1ea4T \u2014 Th\u00e0nh c\u00f4ng: " + okCols + "/" + currentPlan.activeCols.length + " c\u1ed9t" + (failCols ? " | L\u1ed7i: " + failCols : ""));
          if (okCols > 0 && failCols === 0 && !stopSave) {
            log("\u{1F504} T\u1ef1 \u0111\u1ed9ng t\u1ea3i l\u1ea1i trang sau 1.5 gi\u00e2y...");
            setTimeout(() => location.reload(), 1500);
          } else {
            bSave.disabled = false;
            bSave.textContent = "Th\u1eed l\u1ea1i";
          }
        };

        vm.body.append(mapBar, statsBar, errBox, tblWrap, logBox);
        rebuildPreview();
      };
      return;
    }

    // =========================================================================
    // 3. MIDDLECOURSEMARK FLOW
    // =========================================================================
    if (/\/Teaching\/MiddleCourseMark\/?/i.test(path)) {
      const info = inspectMiddleCourseMarkDoc(document);
      const hasCfg = info.cur.some((v) => v > 0);
      const inputLink = document.querySelector('a[href*="/Teaching/MiddleCourseMarkInput/"]');
      let safeInputHref = "";
      if (inputLink) {
        try {
          const parsedHref = new URL(inputLink.href, location.origin);
          if (parsedHref.origin === ALLOWED_ORIGIN && /\/Teaching\/MiddleCourseMarkInput\//i.test(parsedHref.pathname)) {
            safeInputHref = parsedHref.href;
          }
        } catch (_) {}
      }
      const m = mkModal(
        hasCfg
          ? "Trang Xem \u0111i\u1ec3m QTHT \u2014 H\u1ec7 s\u1ed1 hi\u1ec7n t\u1ea1i: " + fmtHsCompact(info.cur) + " ([" + info.cur.join(",") + "])"
          : "Trang Xem \u0111i\u1ec3m QTHT \u2014 L\u1edbp n\u00e0y ch\u01b0a c\u00e0i h\u1ec7 s\u1ed1 (0,0,0,0,0).",
        620
      );
      m.showFooter();

      if (info.colStats.length) {
        const statBox = mkEl("div", "border:1px solid #dce1e7;border-radius:3px;overflow:hidden;font-variant-numeric:tabular-nums");
        const stTbl = mkEl("table", "width:100%;border-collapse:collapse;font-size:13px");
        const stHead = document.createElement("thead");
        const stHTr = mkEl("tr", "background:#f8fafc");
        stHTr.append(
          mkEl("th", "padding:7px 10px;text-align:left;border-bottom:1px solid #e5e7eb", "C\u1ed9t \u0111i\u1ec3m"),
          mkEl("th", "padding:7px 10px;text-align:right;border-bottom:1px solid #e5e7eb", "Ti\u1ebfn \u0111\u1ed9 nh\u1eadp")
        );
        stHead.append(stHTr);
        const stBody = document.createElement("tbody");
        info.colStats.forEach((c) => {
          const pct = c.total ? Math.round((c.filled / c.total) * 100) : 0;
          const color = pct === 100 ? "#166534" : pct > 0 ? "#b45309" : "#6b7280";
          const tr = mkEl("tr", "border-bottom:1px solid #f1f5f9");
          tr.append(
            mkEl("td", "padding:7px 10px;font-weight:600", c.label),
            mkEl("td", "padding:7px 10px;text-align:right;font-family:monospace;color:" + color + ";font-weight:700", c.filled + "/" + c.total + " SV (" + pct + "%)")
          );
          stBody.append(tr);
        });
        stTbl.append(stHead, stBody);
        statBox.append(stTbl);
        m.body.append(statBox, mkEl("div", "font-size:11.5px;color:#6b7280;margin-top:8px", "L\u01b0u \u00fd: UMS hi\u1ec3n th\u1ecb 0.0 cho c\u1ea3 \u00f4 ch\u01b0a nh\u1eadp l\u1eabn \u0111i\u1ec3m 0; b\u1ea3ng tr\u00ean \u0111\u1ebfm c\u00e1c \u00f4 c\u00f3 \u0111i\u1ec3m > 0."));
      } else {
        m.body.append(
          mkEl(
            "div",
            "font-size:13px;color:#4b5563",
            info.totalSv === 0 ? "L\u1edbp h\u1ecdc ph\u1ea7n n\u00e0y hi\u1ec7n ch\u01b0a c\u00f3 sinh vi\u00ean \u0111\u0103ng k\u00fd (0 SV)." : info.reason || "Ch\u01b0a c\u00f3 d\u1eef li\u1ec7u b\u1ea3ng \u0111i\u1ec3m."
          )
        );
      }

      const btns = mkEl("div", "display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px");
      if (hasCfg && safeInputHref) {
        const b = mkEl("button", "padding:7px 16px;background:#1b365d;color:#fff;border:0;border-radius:2px;cursor:pointer;font-weight:600;font-size:12.5px", "Sang trang Nh\u1eadp \u0111i\u1ec3m QTHT");
        b.onclick = () => {
          m.close(true);
          location.href = safeInputHref;
        };
        btns.append(b);
      }
      const cfgBtn = document.querySelector('[onclick*="teaching_NhapCauHinhDiem"]');
      if (typeof teaching_NhapCauHinhDiem === "function" || cfgBtn) {
        const b2 = mkEl("button", "padding:7px 14px;background:#fff;color:#1b365d;border:1px solid #cbd5e1;border-radius:2px;cursor:pointer;font-weight:600;font-size:12.5px", "M\u1edf Qui \u0111\u1ecbnh h\u1ec7 s\u1ed1 QTHT");
        b2.onclick = () => {
          m.close(true);
          if (typeof teaching_NhapCauHinhDiem === "function") teaching_NhapCauHinhDiem();
          else if (cfgBtn) cfgBtn.click();
        };
        btns.append(b2);
      }
      const b3 = mkEl("button", "padding:7px 14px;background:#fff;color:#141923;border:1px solid #cbd5e1;border-radius:2px;cursor:pointer;font-size:12px", "\u0110\u00f3ng");
      b3.onclick = () => m.close(false);
      btns.append(b3);
      m.footer.append(btns);
      return;
    }

    // =========================================================================
    // 4. OTHER PAGES (TimeTable, Home, etc.)
    // =========================================================================
    const m = mkModal(
      "Trang hi\u1ec7n t\u1ea1i (" + path + ") kh\u00f4ng ph\u1ea3i trang h\u1ed7 tr\u1ee3 tr\u1ef1c ti\u1ebfp. H\u00e3y ch\u1ecdn \u0111\u00fang m\u00e0n h\u00ecnh \u0111\u1ec3 s\u1eed d\u1ee5ng:",
      580
    );
    m.showFooter();
    const tip = mkEl(
      "div",
      "white-space:pre-wrap;line-height:1.6;font-size:12.5px;color:#334155",
      "1. K\u1ebf ho\u1ea1ch gi\u1ea3ng d\u1ea1y (/Teaching/CourseList) \u2192 Ki\u1ec3m tra, c\u00e0i \u0111\u1eb7t, s\u1eeda & \u0111\u1ed3ng b\u1ed9 h\u1ec7 s\u1ed1 QTHT.\n2. Nh\u1eadp \u0111i\u1ec3m QTHT (/Teaching/MiddleCourseMarkInput/...) \u2192 D\u00e1n 1 c\u1ed9t ho\u1eb7c nhi\u1ec1u c\u1ed9t \u0111i\u1ec3m (t\u1ef1 nh\u1eadn di\u1ec7n MSSV & xem tr\u01b0\u1edbc)."
    );
    m.body.append(tip);
    const btns = mkEl("div", "display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px");
    if (location.origin === ALLOWED_ORIGIN) {
      const bGo = mkEl("button", "padding:7px 16px;background:#1b365d;color:#fff;border:0;border-radius:2px;cursor:pointer;font-weight:600;font-size:12.5px", "\u0110i t\u1edbi K\u1ebf ho\u1ea1ch gi\u1ea3ng d\u1ea1y (CourseList)");
      bGo.onclick = () => {
        m.close(true);
        location.href = "/giangvien/Teaching/CourseList";
      };
      btns.append(bGo);
    }
    const bClose = mkEl("button", "padding:7px 14px;background:#fff;color:#141923;border:1px solid #cbd5e1;border-radius:2px;cursor:pointer;font-size:12px", "\u0110\u00f3ng");
    bClose.onclick = () => m.close(false);
    btns.append(bClose);
    m.footer.append(btns);
  } catch (e) {
    if (e === "CANCEL") return;
    console.error(e);
    alert("\u0110\u00e3 x\u1ea3y ra l\u1ed7i: " + (e && e.message ? e.message : e));
  }
})();
