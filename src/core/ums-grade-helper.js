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

  const PASTE_KEY = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "") ? "\u2318+V" : "Ctrl+V";
  const O = "#" + OVERLAY_ID;
  const THEME_CSS = (
    "~{--fm:'JetBrains Mono',Consolas,Menlo,monospace;position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:999999;display:flex;align-items:center;justify-content:center;padding:14px;font:13px/1.45 'Be Vietnam Pro',-apple-system,BlinkMacSystemFont,'Segoe UI',Tahoma,Arial,sans-serif;color:#0f172a;box-sizing:border-box}" +
    "~ *,~ *::before,~ *::after{box-sizing:border-box}" +
    "^box,^panel,^tbl-wrap,^stepper,^kpi{border:1px solid #cbd5e1;border-radius:8px}" +
    "^panel,^tbl-wrap,^stepper,^kpi,^head,^foot,^btn,^inp,^ta,^sel,^pill,^note{background:#fff}" +
    "^head-r,^title-row,^x,^btn,^row,^between,^chk-lbl,^stepper,^step,^step-num{display:flex;align-items:center}" +
    "^btn,^inp,^ta,^sel,^pill{font-family:inherit;border:1px solid #cbd5e1}" +
    "^x,^note,^btn,^inp,^ta,^sel,^log{border-radius:6px}" +
    "^pill,^step-num,^prog-track,^prog-fill{border-radius:999px}" +
    "^year,^btn,^pill,^badge{white-space:nowrap}" +
    "^head,^head-r,^brand-svg,^x,^foot,^dz-ico{flex-shrink:0}" +
    "^x,^btn,^dz,^pill,^chk-lbl{cursor:pointer}" +
    "^mono,^tbl,^stats{font-variant-numeric:tabular-nums}" +
    "^ta,^mono,^log,^kpi-val{font-family:var(--fm)}" +
    "^sec-title,^panel,^note,^stepper,^kpi-grid{margin-bottom:10px}" +
    "^title,^year,^sec-title,^tbl thead th,^badge,^c-new,^c-ow,^c-err,^step-num,^kpi-val{font-weight:700}" +
    "^btn,^pill,^step,^kpi-lbl{font-weight:600}" +
    "^sub,^pill,^log,^stepper{font-size:12px}" +
    "^note,^btn,^tbl,^chk-lbl{font-size:12.5px}" +
    "^year,^badge,^kpi-lbl{font-size:11.5px}" +
    "^sub,^x,^pill,^b-neu,^step-num{color:#475569}" +
    "^c-neu,^stepper,^kpi-lbl{color:#64748b}" +
    "^box{background:#f8fafc;border-top:3px solid #0b5d56;width:100%;max-height:92vh;display:flex;flex-direction:column;box-shadow:0 12px 32px rgba(15,23,42,.22);overflow:hidden}" +
    "^head{padding:12px 16px;border-bottom:1px solid #e2e8f0;display:flex;align-items:flex-start;justify-content:space-between;gap:12px}" +
    "^head-l{min-width:0;flex:1}" +
    "^head-r{gap:8px}" +
    "^title-row{flex-wrap:wrap;gap:8px}" +
    "^brand-svg{width:22px;height:22px;display:block}" +
    "^title{font-size:15px;line-height:1.3;margin:0;letter-spacing:-.01em}" +
    "^year{display:inline-block;padding:2px 8px;border-radius:4px;background:#fff7ed;border:1px solid #fdba74;color:#aa4400;line-height:1.35}" +
    "^sub{margin-top:4px;line-height:1.4}" +
    "^x{border:1px solid transparent;background:transparent;width:32px;height:32px;font:600 20px/1 Arial,sans-serif;padding:0;justify-content:center}" +
    "^x:hover:not(:disabled){background:#f1f5f9;color:#0f172a;border-color:#cbd5e1}" +
    "^x:disabled{opacity:.4;cursor:not-allowed}" +
    "^body{padding:14px 16px;overflow-y:auto;flex:1;min-height:0;background:#f8fafc}" +
    "^foot{padding:11px 16px;border-top:1px solid #e2e8f0;display:none}" +
    "^sec-title{font-size:13.5px;line-height:1.3;border-bottom:1px solid #e2e8f0;padding-bottom:6px;margin-top:0}" +
    "^panel{padding:12px 14px}" +
    "^note{padding:9px 12px;line-height:1.45;border:1px solid #cbd5e1}" +
    "^note-ok{background:#ecfdf5;border-color:#a7f3d0;color:#15803d}" +
    "^note-warn,^b-ow{background:#fffbeb;border-color:#fde68a;color:#b45309}" +
    "^note-err,^b-err{background:#fef2f2;border-color:#fecaca;color:#b91c1c}" +
    "^note-info,^b-new,^b-info{background:#f0fdfa;border-color:#99f6e4;color:#0b5d56}" +
    "^btn{display:inline-flex;justify-content:center;gap:5px;padding:6px 13px;color:#334155;line-height:1.35}" +
    "^btn:hover:not(:disabled){background:#f1f5f9;border-color:#94a3b8;color:#0f172a}" +
    "^btn:disabled{opacity:.5;cursor:not-allowed}" +
    "^btn-sm{padding:4px 10px;font-size:12px}" +
    "^btn-xs{padding:2px 8px;font-size:11.5px}" +
    "^btn-primary{background:#0b5d56;border-color:#0b5d56}" +
    "^btn-primary:hover:not(:disabled){background:#094a44;border-color:#094a44;color:#fff}" +
    "^btn-success{background:#15803d;border-color:#15803d}" +
    "^btn-success:hover:not(:disabled){background:#166534;border-color:#166534;color:#fff}" +
    "^btn-warn{background:#d97706;border-color:#d97706}" +
    "^btn-warn:hover:not(:disabled){background:#b45309;border-color:#b45309;color:#fff}" +
    "^btn-danger{background:#dc2626;border-color:#dc2626}" +
    "^btn-danger:hover:not(:disabled){background:#b91c1c;border-color:#b91c1c;color:#fff}" +
    "^inp,^ta,^sel{color:#0f172a;font-size:13px;line-height:1.4;padding:5px 9px}" +
    "^inp:focus,^ta:focus,^sel:focus{outline:0;border-color:#0b5d56;box-shadow:0 0 0 2px rgba(11,93,86,.18)}" +
    "^inp::placeholder,^ta::placeholder{font-family:inherit;color:#94a3b8}" +
    "^ta{width:100%;font-size:12.5px;line-height:1.45;resize:vertical}" +
    "^sel{padding:3px 7px;font-size:12.5px}" +
    "^dz{border:1.5px dashed #0b5d56;background:#f0fdfa;border-radius:8px;padding:18px 14px;text-align:center;display:flex;flex-direction:column;align-items:center;justify-content:center}" +
    "^dz:hover,^dz.is-over{background:#ccfbf1;border-color:#094a44}" +
    "^dz-ico{width:34px;height:34px;color:#0b5d56;margin-bottom:6px}" +
    "^tbl-wrap{overflow:auto;max-height:340px}" +
    "^tbl{width:100%;border-collapse:collapse;line-height:1.45}" +
    "^tbl th,^tbl td{border:1px solid #cbd5e1;border-radius:0;padding:6px 9px;text-align:left;vertical-align:middle}" +
    "^tbl thead th{background:#e2e8f0;position:sticky;top:0;z-index:2;border-bottom:1px solid #94a3b8}" +
    "^tbl tbody tr:nth-child(odd){background:#fff}" +
    "^tbl tbody tr:nth-child(even){background:#f8fafc}" +
    "^tbl tbody tr:hover{background:#f0fdfa}" +
    "^stats{display:flex;flex-wrap:wrap;gap:6px}" +
    "^pills{display:inline-flex;flex-wrap:wrap;gap:4px}" +
    "^pill{padding:3px 10px;line-height:1.35}" +
    "^pill:hover{border-color:#94a3b8;color:#0f172a}" +
    "^pill.is-active,^chip-on{background:#0b5d56!important;border-color:#0b5d56!important;color:#fff!important}" +
    "^badge{display:inline-block;padding:2px 8px;border-radius:4px;border:1px solid transparent}" +
    "^b-zc{color:#aa4400;background:#fff7ed;border-color:#fdba74}" +
    "^b-neu{background:#f1f5f9;border-color:#cbd5e1}" +
    "^c-new{color:#0b5d56;background:#f0fdfa}" +
    "^c-ow{color:#b45309;background:#fffbeb}" +
    "^c-err{color:#b91c1c;background:#fef2f2}" +
    "^log{display:none;margin-top:10px;padding:10px 12px;background:#0f172a;color:#e2e8f0;border:1px solid #1e293b;line-height:1.5;max-height:200px;overflow-y:auto;white-space:pre-wrap}" +
    "^row{flex-wrap:wrap;gap:8px}" +
    "^between{flex-wrap:wrap;justify-content:space-between;gap:8px}" +
    "^chk-lbl{gap:6px;margin:4px 0}" +
    "^chk-lbl input,^tbl input[type=checkbox]{margin:0;accent-color:#0b5d56}" +
    "^stepper{gap:8px;padding:8px 12px;flex-wrap:wrap}" +
    "^step{display:inline-flex;gap:6px}" +
    "^step-num{width:20px;height:20px;display:inline-flex;justify-content:center;font-size:11px;background:#e2e8f0}" +
    "^step.is-active{color:#0b5d56}" +
    "^step.is-active ^step-num,^prog-fill{background:#0b5d56}" +
    "^step.is-done{color:#15803d}" +
    "^step.is-done ^step-num{background:#15803d}" +
    "^step-sep{flex:1;min-width:16px;height:1px;background:#cbd5e1}" +
    "^btn-primary,^btn-success,^btn-warn,^btn-danger,^step.is-active ^step-num,^step.is-done ^step-num{color:#fff}" +
    "^grid-2{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:stretch}" +
    "@media(max-width:640px){^grid-2{grid-template-columns:1fr}}" +
    "^kpi-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}" +
    "^kpi{padding:10px 12px}" +
    "^kpi-val{font-size:18px;line-height:1.25;margin-top:3px}" +
    "^prog-track{width:84px;height:6px;background:#e2e8f0;overflow:hidden;display:inline-block;vertical-align:middle;margin-right:8px}" +
    "^prog-fill{display:block;height:100%}"
  ).replace(/\^/g, O + " .tdy-").replace(/~/g, O);

  const mk = (t) => document.createElement(t);
  const mkTxt = (s) => document.createTextNode(s);
  const mkCls = (tag, cls, text, css) => {
    const el = mk(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    if (css) el.style.cssText = css;
    return el;
  };
  const mkEl = (tag, css, text) => mkCls(tag, "", text, css);
  const mkBtn = (cls, text, onClick, css) => {
    const b = mkCls("button", "tdy-btn " + (cls || ""), text, css);
    b.type = "button";
    if (onClick) b.onclick = onClick;
    return b;
  };

  const mkSvg = (vb, cls, items) => {
    const ns = "http://www.w3.org/2000/svg";
    const mk = (tag, attrs, kids) => {
      const n = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      if (kids) kids.forEach((c) => n.append(mk(c[0], c[1], c[2])));
      return n;
    };
    return mk("svg", { viewBox: vb, class: cls, "aria-hidden": "true" }, items);
  };
  const mkBrandSvg = () =>
    mkSvg("0 0 100 100", "tdy-brand-svg", [
      ["circle", { cx: "50", cy: "50", r: "46", fill: "#0b5d56" }],
      ["g", { fill: "none", stroke: "#fff", "stroke-width": "6.2", "stroke-linecap": "round", "stroke-linejoin": "round" }, [
        ["circle", { cx: "40", cy: "55", r: "9.6" }],
        ["path", { d: "M49.6 34.4v30.2M59 45.4l9.6 9.6-9.6 9.6" }],
      ]],
    ]);
  const mkUploadSvg = () =>
    mkSvg("0 0 24 24", "tdy-dz-ico", [
      ["g", { fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round" }, [
        ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }],
        ["polyline", { points: "17 8 12 3 7 8" }],
        ["line", { x1: "12", y1: "3", x2: "12", y2: "15" }],
      ]],
    ]);

  const mkStepper = (activeStep) => {
    const wrap = mkCls("div", "tdy-stepper");
    const labels = ["N\u1ea1p d\u1eef li\u1ec7u", "Xem tr\u01b0\u1edbc & \u0110\u1ed1i chi\u1ebfu", "L\u01b0u l\u00ean UMS"];
    labels.forEach((lbl, idx) => {
      const num = idx + 1;
      const step = mkCls("span", "tdy-step" + (num === activeStep ? " is-active" : num < activeStep ? " is-done" : ""));
      step.append(mkCls("span", "tdy-step-num", num < activeStep ? "\u2713" : String(num)), mkTxt(lbl));
      wrap.append(step);
      if (idx < labels.length - 1) wrap.append(mkCls("span", "tdy-step-sep"));
    });
    return wrap;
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

    const ov = mk("div");
    ov.id = OVERLAY_ID;
    const styleEl = mk("style");
    styleEl.id = "tdy-ums-theme";
    styleEl.textContent = THEME_CSS;
    const box = mkCls("div", "tdy-box", undefined, "max-width:" + maxW + "px");
    const head = mkCls("div", "tdy-head");
    const headLeft = mkCls("div", "tdy-head-l");
    const titleRow = mkCls("div", "tdy-title-row");
    const hTitle = mkCls("div", "tdy-title", TITLE);
    titleRow.append(mkBrandSvg(), hTitle);
    const hSub = mkCls("div", "tdy-sub", subtitle || "");
    headLeft.append(titleRow, hSub);

    const headRight = mkCls("div", "tdy-head-r");
    if (SEM_LABEL) headRight.append(mkCls("span", "tdy-year", SEM_LABEL));
    const closeBtn = mkCls("button", "tdy-x", "\u00d7");
    closeBtn.type = "button";
    closeBtn.title = "\u0110\u00f3ng (Esc)";
    headRight.append(closeBtn);
    head.append(headLeft, headRight);

    const body = mkCls("div", "tdy-body");
    const footer = mkCls("div", "tdy-foot");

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
    ov.append(styleEl, box);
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
        mkCls(
          "div",
          "tdy-note tdy-note-warn",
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
        const progTxt = mkEl("div", "font-size:13px;color:#0f172a;margin-bottom:8px", "Chu\u1ea9n b\u1ecb qu\u00e9t tu\u1ea7n t\u1ef1 (b\u1ea3o \u0111\u1ea3m \u0111\u00fang phi\u00ean UMS)...");
        const barWrap = mkEl("div", "height:8px;background:#e2e8f0;border:1px solid #cbd5e1;border-radius:999px;overflow:hidden;margin-bottom:12px");
        const bar = mkEl("div", "height:100%;width:0%;background:#0b5d56;transition:width .15s");
        barWrap.append(bar);
        const bStop = mkBtn("tdy-btn-sm", "H\u1ee7y qu\u00e9t", () => {
          cancelScan = true;
          sm.close(true);
        });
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
        "Nh\u1eadp h\u1ec7 s\u1ed1 " + HS_ALLOWED_TEXT + " (t\u1ed1i \u0111a 5 c\u1ed9t) ho\u1eb7c d\u00f9ng \u0110\u1ed3ng b\u1ed9 B\u1ed9 m\u00f4n.",
        920
      );
      m.showFooter();

      const banner = mkCls("div", "tdy-note");
      const rescanBar = mkCls("div", "tdy-note tdy-note-info");
      rescanBar.style.display = "none";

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
        if (unsetCnt === 0 && errCnt === 0) {
          banner.className = "tdy-note tdy-note-ok";
          banner.textContent =
            "T\u1ea5t c\u1ea3 " +
            allCls.length +
            " l\u1edbp HP (" +
            list.length +
            " m\u00f4n) \u0111\u00e3 c\u00e0i h\u1ec7 s\u1ed1 QTHT" +
            (scoreCnt ? " (" + scoreCnt + " \u0111\u00e3 c\u00f3 \u0111i\u1ec3m)" : "") +
            (unkCnt ? " \u00b7 " + unkCnt + " ch\u01b0a r\u00f5 \u0111i\u1ec3m" : "") +
            ".";
        } else {
          banner.className = "tdy-note tdy-note-warn";
          banner.textContent =
            list.length +
            " m\u00f4n \u00b7 " +
            allCls.length +
            " l\u1edbp HP: " +
            unsetCnt +
            " ch\u01b0a c\u00e0i, " +
            setCnt +
            " \u0111\u00e3 c\u00e0i" +
            (scoreCnt ? " (" + scoreCnt + " \u0111\u00e3 c\u00f3 \u0111i\u1ec3m)" : "") +
            (unkCnt ? " \u00b7 " + unkCnt + " ch\u01b0a r\u00f5 \u0111i\u1ec3m" : "") +
            (errCnt ? " \u00b7 " + errCnt + " l\u1ed7i \u0111\u1ecdc" : "") +
            ".";
        }
      };
      updateBanner();

      // Mode Radio Group
      const modeBox = mkCls("div", "tdy-panel");
      modeBox.append(mkCls("div", "tdy-sec-title", "Ch\u1ebf \u0111\u1ed9 \u00e1p d\u1ee5ng h\u1ec7 s\u1ed1"));
      const modeDefs = [
        ["only_unset", "Ch\u1ec9 c\u00e0i l\u1edbp ch\u01b0a c\u00f3 h\u1ec7 s\u1ed1 (khuy\u1ebfn ngh\u1ecb)"],
        ["overwrite_noscore", "S\u1eeda c\u1ea3 l\u1edbp \u0111\u00e3 c\u00e0i (kh\u00f3a l\u1edbp \u0111\u00e3 c\u00f3 ho\u1eb7c ch\u01b0a r\u00f5 \u0111i\u1ec3m)"],
        ["overwrite_all", "Ghi \u0111\u00e8 t\u1ea5t c\u1ea3, k\u1ec3 c\u1ea3 l\u1edbp \u0111\u00e3 c\u00f3 \u0111i\u1ec3m (c\u1ea9n tr\u1ecdng)"],
      ];
      let currentMode = "only_unset";
      modeDefs.forEach(([val, lbl]) => {
        const l = mkCls("label", "tdy-chk-lbl");
        const r = mk("input");
        r.type = "radio";
        r.name = "tdy_hs_mode";
        r.value = val;
        r.checked = val === currentMode;
        r.onchange = () => {
          currentMode = val;
          syncAllStates();
        };
        l.append(r, mkTxt(lbl));
        modeBox.append(l);
      });

      // Unified Toolbar: Filter Pills (Left) + Department Sync Actions (Right)
      const syncBar = mkCls("div", "tdy-panel");
      const toolbarRow = mkCls("div", "tdy-between");
      const filterPills = mkCls("div", "tdy-pills");
      let subFilter = "all";
      const mkPill = (key) => {
        const b = mkCls("button", "tdy-pill" + (key === "all" ? " is-active" : ""));
        b.type = "button";
        b.onclick = () => {
          subFilter = key;
          syncAllStates();
        };
        return b;
      };
      const pillAll = mkPill("all");
      const pillUnset = mkPill("unset");
      const pillSet = mkPill("set");
      filterPills.append(pillAll, pillUnset, pillSet);
      const syncTop = mkCls("div", "tdy-row", undefined, "gap:6px");
      const bExpTsv = mkBtn("tdy-btn-sm", "Copy Excel");
      const bExpZalo = mkBtn("tdy-btn-sm", "Copy Zalo");
      const bImpToggle = mkBtn("tdy-btn-sm tdy-btn-primary", "D\u00e1n quy \u0111\u1ecbnh chung");
      syncTop.append(bExpTsv, bExpZalo, bImpToggle);
      toolbarRow.append(filterPills, syncTop);
      const syncMsg = mkEl("div", "font-size:12px;margin-top:6px;color:#0b5d56;display:none");
      const impBox = mkEl("div", "margin-top:8px;display:none");
      const impTa = mkCls("textarea", "tdy-ta", undefined, "height:92px");
      impTa.placeholder = "D\u00e1n b\u1ea3ng Excel (TSV), Zalo (|), ho\u1eb7c d\u1ea1ng M\u00e3M\u00f4n=1,2 ho\u1eb7c M\u00e3M\u00f4n;1,2...";
      const impBtnRow = mkCls("div", "tdy-row", undefined, "margin-top:6px");
      const bImpApply = mkBtn("tdy-btn-sm tdy-btn-success", "\u0110i\u1ec1n theo M\u00e3 m\u00f4n");
      const bImpCancel = mkBtn("tdy-btn-sm", "\u1ea8n");
      impBtnRow.append(bImpApply, bImpCancel);
      impBox.append(impTa, impBtnRow);
      syncBar.append(toolbarRow, syncMsg, impBox);

      const showSyncMsg = (txt, isErr) => {
        syncMsg.style.display = "block";
        syncMsg.style.color = isErr ? "#b91c1c" : "#0b5d56";
        syncMsg.textContent = txt;
      };

      const formWrap = mkEl("div", "display:flex;flex-direction:column;gap:8px");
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
        if (cls.err) return { allowed: false, code: "err", badge: "L\u1ed7i \u0111\u1ecdc", cls: "tdy-b-err" };
        const isSet = cls.cur && cls.cur.some((v) => v > 0);
        const curCsv = isSet ? fmtHsCsv(cls.cur) : "";
        if (currentMode === "only_unset" && isSet) {
          return { allowed: false, code: "already_set", badge: "\u0110\u00e3 c\u00e0i " + curCsv, cls: "tdy-b-neu" };
        }
        if (currentMode === "overwrite_noscore") {
          if (cls.scoreStatus === "yes") return { allowed: false, code: "locked_score", badge: "Kh\u00f3a \u00b7 c\u00f3 \u0111i\u1ec3m", cls: "tdy-b-ow" };
          if (cls.scoreStatus === "unknown") return { allowed: false, code: "locked_unk", badge: "Kh\u00f3a \u00b7 ch\u01b0a r\u00f5 \u0111i\u1ec3m", cls: "tdy-b-ow" };
        }
        if (targetNums && targetNums.length === 5) {
          if (cls.cur && cls.cur.join(",") === targetNums.join(",")) {
            return { allowed: true, willSkipMatch: true, code: "matched", badge: "\u0110\u00e3 kh\u1edbp", cls: "tdy-b-new" };
          }
          return { allowed: true, code: "will_change", badge: "S\u1ebd \u0111\u1ed5i", cls: "tdy-b-info" };
        }
        return {
          allowed: true,
          code: isSet ? "ready_edit" : "ready_new",
          badge: isSet ? curCsv : "Ch\u01b0a c\u00e0i",
          cls: isSet ? "tdy-b-new" : "tdy-b-neu",
        };
      };

      const footerCount = mkEl("div", "font-size:12.5px;font-weight:700;color:#0b5d56;font-variant-numeric:tabular-nums");
      const logBox = mkCls("pre", "tdy-log");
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
          willSkip = 0,
          fUnset = 0,
          fSet = 0;
        for (const it of inputs) {
          const parsed = parseHsStrict(it.inp.value);
          const targetNums = parsed.ok && !parsed.skip ? parsed.nums : null;
          const normVal = targetNums ? fmtHsCsv(targetNums) : (it.inp.value || "").trim().replace(/\s+/g, "");
          it.chips.forEach((ch) => ch.btn.classList.toggle("tdy-chip-on", Boolean(normVal) && normVal === ch.val));

          if (!parsed.ok) {
            it.hint.style.display = "block";
            it.hint.textContent = parsed.err;
            it.hint.style.color = "#b91c1c";
          } else if (parsed.skip) {
            it.hint.style.display = "none";
            it.hint.textContent = "";
          } else {
            it.hint.style.display = "block";
            it.hint.textContent = "S\u1ebd \u00e1p d\u1ee5ng: " + fmtHsCompact(parsed.nums);
            it.hint.style.color = "#15803d";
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
            cls.badge.className = "tdy-badge " + ev.cls;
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
            it.hint.style.display = "block";
            it.hint.textContent = "Kh\u00e1c hi\u1ec7n t\u1ea1i nh\u01b0ng s\u1ebd KH\u00d4NG \u0111\u1ed5i v\u00ec \u0111ang ch\u1ecdn 'Ch\u1ec9 c\u00e0i l\u1edbp ch\u01b0a c\u00f3 h\u1ec7 s\u1ed1'.";
            it.hint.style.color = "#b45309";
          }

          const setC = it.group.classes.filter((c) => !c.err && c.cur && c.cur.some((v) => v > 0)).length;
          const unsetC = it.group.classes.filter((c) => !c.err && c.cur && !c.cur.some((v) => v > 0)).length;
          const errC = it.group.classes.filter((c) => c.err).length;
          const isSubUnset = unsetC > 0;
          const isSubSet = unsetC === 0 && setC > 0;
          if (isSubUnset) fUnset++;
          else if (isSubSet) fSet++;
          it.card.style.display =
            subFilter === "all" || (subFilter === "unset" && isSubUnset) || (subFilter === "set" && isSubSet) ? "" : "none";

          const distinct = getSubjectConsistency(it.group);
          it.subSummary.textContent =
            it.group.classes.length +
            " l\u1edbp: " +
            unsetC +
            " ch\u01b0a c\u00e0i, " +
            setC +
            " \u0111\u00e3 c\u00e0i" +
            (distinct.length === 1 ? " [" + distinct[0] + "]" : "") +
            (distinct.length > 1 ? " \u00b7 L\u1ec6CH H\u1ec6 S\u1ed0 (" + distinct.join(" vs ") + ")" : "") +
            (errC ? " \u00b7 " + errC + " l\u1ed7i" : "");
          it.subSummary.style.color = distinct.length > 1 ? "#b45309" : "#475569";
        }
        pillAll.textContent = "T\u1ea5t c\u1ea3 (" + inputs.length + ")";
        pillUnset.textContent = "Ch\u01b0a c\u00e0i (" + fUnset + ")";
        pillSet.textContent = "\u0110\u00e3 c\u00e0i (" + fSet + ")";
        pillAll.classList.toggle("is-active", subFilter === "all");
        pillUnset.classList.toggle("is-active", subFilter === "unset");
        pillSet.classList.toggle("is-active", subFilter === "set");
        footerCount.textContent = "S\u1ebd \u0111\u1ed5i: " + willChange + " l\u1edbp \u00b7 B\u1ecf qua: " + willSkip;
      };

      list.forEach((g, idx) => {
        const card = mkCls("div", "tdy-panel", undefined, "margin-bottom:0");
        const topRow = mkCls("div", "tdy-between");
        const titleEl = mkEl("div", "font-weight:700;font-size:13px", (idx + 1) + ". " + g.subjectName + " (" + g.subjectCode + ")");
        const topBtns = mkCls("div", "tdy-row", undefined, "gap:5px");
        const bToggleCls = mkBtn("tdy-btn-xs", "\u25b6 Xem " + g.classes.length + " l\u1edbp");
        const bResetSub = mkBtn("tdy-btn-xs tdy-btn-danger", "\u0110\u1eb7t l\u1ea1i 0");
        topBtns.append(bToggleCls, bResetSub);
        topRow.append(titleEl, topBtns);

        const subSummary = mkEl("div", "font-size:12px;margin-top:3px;color:#475569");
        const clsList = mkCls("div", "tdy-tbl-wrap", undefined, "display:none;margin-top:8px;max-height:190px");
        const clsTbl = mkCls("table", "tdy-tbl");
        const cHead = mk("thead");
        const cHTr = mk("tr");
        cHTr.append(
          mkEl("th", "width:46px;text-align:center", "Ch\u1ecdn"),
          mkCls("th", "", "M\u00e3 l\u1edbp h\u1ecdc ph\u1ea7n"),
          mkCls("th", "", "H\u1ec7 s\u1ed1 hi\u1ec7n t\u1ea1i"),
          mkCls("th", "", "Tr\u1ea1ng th\u00e1i")
        );
        cHead.append(cHTr);
        const cBody = mk("tbody");
        g.classes.forEach((cls) => {
          const tr = mk("tr");
          const tdChk = mkEl("td", "text-align:center");
          const chk = mk("input");
          chk.type = "checkbox";
          chk.checked = !cls.err;
          chk.onchange = syncAllStates;
          tdChk.append(chk);
          const tdCode = mkCls("td", "tdy-mono", cls.code, "font-weight:700;color:#0b5d56");
          const tdCfg = mkCls("td", "tdy-mono", undefined, "color:#475569;font-size:11.5px");
          const tdSt = mk("td");
          const badge = mkCls("span", "tdy-badge tdy-b-neu");
          tdSt.append(badge);
          cls.chk = chk;
          cls.badge = badge;
          cls.cfgSpan = tdCfg;
          tr.append(tdChk, tdCode, tdCfg, tdSt);
          cBody.append(tr);
        });
        clsTbl.append(cHead, cBody);
        clsList.append(clsTbl);

        let expanded = false;
        bToggleCls.onclick = () => {
          expanded = !expanded;
          clsList.style.display = expanded ? "block" : "none";
          bToggleCls.textContent = (expanded ? "\u25bc \u1ea8n " : "\u25b6 Xem ") + g.classes.length + " l\u1edbp";
        };

        const inpRow = mkCls("div", "tdy-row", undefined, "gap:6px;margin-top:8px");
        const inp = mkCls("input", "tdy-inp tdy-mono", undefined, "flex:1;min-width:190px");
        inp.placeholder = "Nh\u1eadp h\u1ec7 s\u1ed1 " + HS_ALLOWED_TEXT + " (VD: 1,2 ho\u1eb7c 1,1,2) \u2014 tr\u1ed1ng = b\u1ecf qua";
        inp.oninput = syncAllStates;

        const chips = [];
        const chipGroup = mkCls("div", "tdy-row", undefined, "gap:4px");
        ["1,2", "1,1,2", "1,1,1,2"].forEach((preset) => {
          const ch = mkBtn("tdy-btn-xs tdy-mono", preset, () => {
            inp.value = preset;
            syncAllStates();
          }, "color:#0b5d56");
          chips.push({ val: preset, btn: ch });
          chipGroup.append(ch);
        });
        if (Object.prototype.hasOwnProperty.call(historyMap, g.subjectCode)) {
          const hVal = historyMap[g.subjectCode];
          const hParsed = parseHsStrict(hVal);
          if (hParsed.ok && !hParsed.skip) {
            const hNorm = fmtHsCsv(hParsed.nums);
            const chLast = mkBtn("tdy-btn-xs", "L\u1ea7n tr\u01b0\u1edbc: " + hVal, () => {
              inp.value = hVal;
              syncAllStates();
            }, "border-color:#99f6e4;background:#f0fdfa;color:#0b5d56;font-weight:700");
            chips.push({ val: hNorm, btn: chLast });
            chipGroup.append(chLast);
          }
        }
        inpRow.append(inp, chipGroup);

        const hint = mkEl("div", "font-size:12px;margin-top:5px");

        // Dedicated Reset 0 button (works regardless of only_unset mode, still protects scored/unknown unless overwrite_all)
        const resetConfirmBox = mkCls("div", "tdy-note tdy-note-err", undefined, "display:none;margin:8px 0 0");
        const rcTxt = mkEl("div", "margin-bottom:6px;font-weight:700");
        const bRcDo = mkBtn("tdy-btn-sm tdy-btn-danger", "X\u00e1c nh\u1eadn x\u00f3a h\u1ec7 s\u1ed1", null, "margin-right:6px");
        const bRcNo = mkBtn("tdy-btn-sm", "H\u1ee7y", () => {
          resetConfirmBox.style.display = "none";
        });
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

        card.append(topRow, subSummary, clsList, inpRow, hint, resetConfirmBox);
        formWrap.append(card);
        inputs.push({ group: g, card, inp, chips, hint, subSummary });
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
      const confirmLbl = mkCls("label", "tdy-chk-lbl", undefined, "font-weight:700;margin:0 0 8px");
      const confirmChk = mk("input");
      confirmChk.type = "checkbox";
      confirmLbl.append(confirmChk, mkTxt("X\u00e1c nh\u1eadn thay \u0111\u1ed5i h\u1ec7 s\u1ed1 \u0111i\u1ec3m QTHT"));

      const footBar = mkCls("div", "tdy-between");
      const footBtns = mkCls("div", "tdy-row", undefined, "gap:6px");
      const bRun = mkBtn("tdy-btn-primary", "\u00c1p d\u1ee5ng h\u1ec7 s\u1ed1");
      const bStopRun = mkBtn("tdy-btn-warn", "D\u1eebng", null, "display:none");
      const bRescan = mkBtn("tdy-btn-success", "Qu\u00e9t l\u1ea1i x\u00e1c minh", null, "display:none");
      const bCopyLog = mkBtn("", "Copy log", null, "display:none");
      const bClose = mkBtn("", "\u0110\u00f3ng", () => m.close(false));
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

      m.body.append(banner, rescanBar, syncBar, modeBox, formWrap, logBox);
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

      let pm, pTa, pErr, dzTitle, bNext;
      const openInputModal = (initialPaste = "") => {
        pm = mkModal(
          "\u0110ang m\u1edf: " +
            colLabel(curCol) +
            " \u00b7 C\u1ed9t b\u1eadt: " +
            colList.map(colLabel).join(", ") +
            " \u00b7 " +
            rows.length +
            " SV" +
            (startRowIdx > 0 ? " \u00b7 T\u1eeb SV " + (startRowIdx + 1) : ""),
          780
        );
        pm.showFooter();
        const dropZone = mkCls("div", "tdy-dz", undefined, "margin-bottom:0");
        const dzBadge = mkCls("span", "tdy-badge tdy-b-new", "Khuy\u00ean d\u00f9ng \u00b7 Nhanh & ch\u00ednh x\u00e1c 1:1", "margin-bottom:6px");
        dzTitle = mkEl("div", "font-weight:700;font-size:13.5px;color:#0b5d56", "Ch\u1ecdn ho\u1eb7c k\u00e9o th\u1ea3 t\u1ec7p Excel (.xlsx) t\u1eeb UMS");
        const dzSub = mkEl("div", "font-size:12px;color:#475569;margin-top:4px", "T\u1ef1 nh\u1eadn di\u1ec7n MSSV, c\u1ed9t KT1\u2013KT5 v\u00e0 ki\u1ec3m tra m\u00e3 l\u1edbp h\u1ecdc ph\u1ea7n");
        const fileInp = mkEl("input", "display:none");
        fileInp.type = "file";
        fileInp.accept = ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        const dzBtn = mkBtn("tdy-btn-primary tdy-btn-sm", "Ch\u1ecdn t\u1ec7p .xlsx t\u1eeb m\u00e1y", (ev) => {
          ev.stopPropagation();
          fileInp.click();
        }, "margin-top:10px");
        dropZone.append(mkUploadSvg(), dzBadge, dzTitle, dzSub, dzBtn, fileInp);
        dropZone.onclick = () => fileInp.click();
        dropZone.ondragover = (ev) => { ev.preventDefault(); dropZone.classList.add("is-over"); };
        dropZone.ondragleave = () => { dropZone.classList.remove("is-over"); };
        fileInp.onchange = () => {
          if (fileInp.files && fileInp.files[0]) handleXlsxFile(fileInp.files[0]);
          fileInp.value = "";
        };
        dropZone.ondrop = (ev) => {
          ev.preventDefault();
          dropZone.classList.remove("is-over");
          const f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
          if (f) handleXlsxFile(f);
        };

        const pasteCard = mkCls("div", "tdy-panel", undefined, "margin-bottom:0");
        const pHead = mkCls("div", "tdy-between", undefined, "border-bottom:1px solid #e2e8f0;padding-bottom:6px;margin-bottom:10px");
        pHead.append(
          mkEl("div", "font-weight:700;font-size:13.5px", "Ho\u1eb7c d\u00e1n t\u1eeb Excel"),
          mkCls("span", "tdy-badge tdy-b-neu tdy-mono", PASTE_KEY)
        );
        pTa = mkCls("textarea", "tdy-ta", undefined, "height:132px");
        pTa.placeholder = "D\u00e1n d\u1eef li\u1ec7u t\u1eeb Excel (" + PASTE_KEY + "), n\u00ean k\u00e8m d\u00f2ng ti\u00eau \u0111\u1ec1 MSSV v\u00e0 KT1\u2013KT5...";
        if (initialPaste) pTa.value = initialPaste;
        const pHints = mkEl("div", "font-size:11.5px;color:#475569;margin-top:6px;line-height:1.5");
        pHints.append(
          mkEl("div", "", "\u2713 Ch\u1eb7n c\u1ee9ng n\u1ebfu kh\u1edbp MSSV < 80%"),
          mkEl("div", "", "\u2713 T\u1ef1 l\u00e0m s\u1ea1ch sai s\u1ed1 th\u1eadp ph\u00e2n Excel")
        );
        pErr = mkCls("div", "tdy-note tdy-note-err", undefined, "display:none;margin:8px 0 0");
        pasteCard.append(pHead, pTa, pHints, pErr);
        const inputGrid = mkCls("div", "tdy-grid-2");
        inputGrid.append(dropZone, pasteCard);
        pm.body.append(mkStepper(1), inputGrid);

        const pFoot = mkCls("div", "tdy-between");
        const pNote = mkEl("div", "font-size:12px;color:#475569", "X\u1eed l\u00fd 100% c\u1ee5c b\u1ed9 \u00b7 Kh\u00f4ng g\u1eedi d\u1eef li\u1ec7u ra ngo\u00e0i");
        const pBtns = mkCls("div", "tdy-row");
        const bCancelPaste = mkBtn("", "\u0110\u00f3ng", () => pm.close(false));
        bNext = mkBtn("tdy-btn-primary", "Ph\u00e2n t\u00edch & Xem tr\u01b0\u1edbc \u2192", async () => {
          const rawPaste = pTa.value || "";
          const parsed = parseMatrix(rawPaste);
          if (parsed.err) {
            pErr.style.display = "block";
            pErr.textContent = parsed.err;
            return;
          }
          await processMatrix(parsed.matrix, parsed.maxCols, { fromXlsx: false, rawPaste });
        });
        pBtns.append(bCancelPaste, bNext);
        pFoot.append(pNote, pBtns);
        pm.footer.append(pFoot);
        pTa.focus();
      };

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
          rawPaste: meta.rawPaste || "",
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
        dzTitle.textContent = "\u0110ang \u0111\u1ecdc t\u1ec7p: " + file.name + "...";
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
          dzTitle.textContent = "Ch\u1ecdn ho\u1eb7c k\u00e9o th\u1ea3 t\u1ec7p Excel (.xlsx) t\u1eeb UMS";
          pErr.style.display = "block";
          pErr.textContent = "L\u1ed7i \u0111\u1ecdc t\u1ec7p .xlsx: " + (err && err.message ? err.message : err);
        }
      };

      const openPreviewModal = (st) => {
        const vm = mkModal(
          st.hasMsv
            ? "Kh\u1edbp MSSV: " + st.bestHits + "/" + st.matrix.length + " d\u00f2ng (c\u1ed9t " + (st.msvColIdx + 1) + ")"
            : "Theo th\u1ee9 t\u1ef1 t\u1eeb SV th\u1ee9 " + (startRowIdx + 1),
          940
        );
        vm.showFooter();
        vm.body.append(mkStepper(2));

        if (st.fileClassMismatch) {
          vm.body.append(
            mkCls(
              "div",
              "tdy-note tdy-note-err",
              "C\u1ea2NH B\u00c1O NH\u1ea6M L\u1edaP: T\u00ean file ch\u1ee9a m\u00e3 " + st.fileClassMismatch + " nh\u01b0ng l\u1edbp HP \u0111ang m\u1edf l\u00e0 " + lopHP + "! H\u00e3y ki\u1ec3m tra k\u1ef9 tr\u01b0\u1edbc khi l\u01b0u."
            )
          );
        } else if (st.fromXlsx) {
          vm.body.append(
            mkCls(
              "div",
              "tdy-note tdy-note-ok",
              "\u0110\u00e3 n\u1ea1p: " + st.fileName + (st.skippedDisabledKts && st.skippedDisabledKts.length ? " \u00b7 B\u1ecf qua c\u1ed9t ch\u01b0a b\u1eadt: " + st.skippedDisabledKts.join(", ") + "." : "")
            )
          );
        }
        const mapBar = mkCls("div", "tdy-panel");
        mapBar.append(mkCls("div", "tdy-sec-title", "Gh\u00e9p c\u1ed9t \u0111i\u1ec3m"));
        const mapGrid = mkCls("div", "tdy-row");
        mapGrid.style.gap = "6px";
        for (let c = 0; c < st.maxCols; c++) {
          const item = mkEl("div", "display:flex;align-items:center;gap:5px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;padding:3px 7px;font-size:12px");
          const hdr = (st.headerRow && st.headerRow[c]) || (st.matrix[0] && st.matrix[0][c]) || "";
          item.append(mkEl("span", "color:#475569", (hdr ? hdr.slice(0, 18) : "C\u1ed9t " + (c + 1)) + ":"));
          if (c === st.msvColIdx) {
            item.append(mkCls("span", "tdy-badge tdy-b-new", "MSSV"));
          } else {
            const sel = mkCls("select", "tdy-sel");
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

        const optRow = mkCls("div", "tdy-row", undefined, "gap:4px 16px;margin-top:8px");
        const onlyEmptyLbl = mkCls("label", "tdy-chk-lbl");
        onlyEmptyLbl.title = "Kh\u00f4ng ghi \u0111\u00e8 \u0111i\u1ec3m \u0111\u00e3 c\u00f3 tr\u00ean UMS";
        const onlyEmptyChk = mk("input");
        onlyEmptyChk.type = "checkbox";
        onlyEmptyChk.onchange = () => rebuildPreview();
        onlyEmptyLbl.append(onlyEmptyChk, mkTxt("Ch\u1ec9 \u0111i\u1ec1n \u00f4 tr\u1ed1ng"));
        optRow.append(onlyEmptyLbl);
        mapBar.append(optRow);

        let noMsvChk = null;
        if (!st.hasMsv) {
          const warnNoMsv = mkCls("label", "tdy-note tdy-note-warn tdy-chk-lbl", undefined, "margin:8px 0 0;font-weight:700");
          noMsvChk = mk("input");
          noMsvChk.type = "checkbox";
          noMsvChk.onchange = () => rebuildPreview();
          warnNoMsv.append(noMsvChk, mkTxt("D\u1eef li\u1ec7u KH\u00d4NG c\u00f3 M\u00e3 SV \u2014 t\u00f4i \u0111\u00e3 ki\u1ec3m tra kh\u1edbp \u0111\u00fang th\u1ee9 t\u1ef1 t\u1eeb SV th\u1ee9 " + (startRowIdx + 1) + " trong b\u1ea3ng xem tr\u01b0\u1edbc."));
          mapBar.append(warnNoMsv);
        }

        const statsRow = mkCls("div", "tdy-between", undefined, "margin-bottom:8px");
        const statsBar = mkCls("div", "tdy-stats");
        const filterPills = mkCls("div", "tdy-pills");
        let rowFilter = "all";
        let renderedRows = [];
        const applyRowFilter = () => {
          tabAll.classList.toggle("is-active", rowFilter === "all");
          tabChg.classList.toggle("is-active", rowFilter === "changed");
          tabErr.classList.toggle("is-active", rowFilter === "err");
          renderedRows.forEach((r) => {
            r.tr.style.display =
              rowFilter === "all" || (rowFilter === "changed" && r.hasChg) || (rowFilter === "err" && r.hasErr) ? "" : "none";
          });
        };
        const mkTab = (key) => {
          const b = mkCls("button", "tdy-pill" + (key === "all" ? " is-active" : ""));
          b.type = "button";
          b.onclick = () => {
            rowFilter = key;
            applyRowFilter();
          };
          return b;
        };
        const tabAll = mkTab("all");
        const tabChg = mkTab("changed");
        const tabErr = mkTab("err");
        filterPills.append(tabAll, tabChg, tabErr);
        statsRow.append(statsBar, filterPills);

        const errBox = mkCls("div", "tdy-note tdy-note-err", undefined, "display:none;white-space:pre-wrap");
        const tblWrap = mkCls("div", "tdy-tbl-wrap");
        const logBox = mkCls("pre", "tdy-log");

        const footWrap = mkCls("div", "tdy-between");
        const footNote = mkEl("div", "font-size:12.5px;color:#334155");
        const footBtns = mkCls("div", "tdy-row");
        const bBack = mkBtn("", "\u2190 Quay l\u1ea1i", () => {
          vm.close(true);
          openInputModal(st.rawPaste || "");
        });
        const bCancel = mkBtn("", "\u0110\u00f3ng", () => vm.close(false));
        const bStop = mkBtn("tdy-btn-warn", "D\u1eebng", null, "display:none");
        const bSave = mkBtn("tdy-btn-primary", "L\u01b0u \u0111i\u1ec3m");
        footBtns.append(bBack, bCancel, bStop, bSave);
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
            cntMultiDec = 0;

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
              let status = "new";
              if (ns.empty) {
                status = "skip";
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

          const addStat = (txt, cls) => {
            statsBar.append(mkCls("span", "tdy-badge " + cls, txt));
          };
          statsBar.replaceChildren();
          if (cntNew) addStat("\u0110i\u1ec1n m\u1edbi: " + cntNew, "tdy-b-new");
          if (cntOverwrite) addStat("Ghi \u0111\u00e8: " + cntOverwrite, "tdy-b-ow");
          if (cntSame) addStat("Kh\u00f4ng \u0111\u1ed5i: " + cntSame, "tdy-b-neu");
          if (cntLocked) addStat("\u00d4 kh\u00f3a: " + cntLocked, "tdy-b-neu");
          if (cntUnmatched) addStat("Kh\u00f4ng kh\u1edbp: " + cntUnmatched, "tdy-b-err");
          if (cntMultiDec) addStat(cntMultiDec + " \u00f4 \u22652 th\u1eadp ph\u00e2n", "tdy-b-zc");
          if (!statsBar.childNodes.length) addStat("Kh\u00f4ng c\u00f3 thay \u0111\u1ed5i", "tdy-b-neu");

          if (errors.length) {
            errBox.style.display = "block";
            errBox.textContent =
              "Ph\u00e1t hi\u1ec7n " + errors.length + " l\u1ed7i (ch\u01b0a ghi b\u1ea5t k\u1ef3 \u00f4 n\u00e0o):\n" +
              errors.slice(0, 10).join("\n") +
              (errors.length > 10 ? "\n... v\u00e0 " + (errors.length - 10) + " l\u1ed7i kh\u00e1c." : "");
            bSave.disabled = true;
          } else {
            errBox.style.display = "none";
            const needNoMsvConfirm = noMsvChk && !noMsvChk.checked;
            const noChanges = cntNew + cntOverwrite === 0;
            bSave.disabled = Boolean(needNoMsvConfirm || noChanges);
          }

          const tbl = mkCls("table", "tdy-tbl");
          const thead = mk("thead");
          const hTr = mk("tr");
          hTr.append(mkEl("th", "width:38px", "#"));
          if (st.hasMsv) hTr.append(mkCls("th", "", "MSSV (File)"));
          hTr.append(mkCls("th", "", "MSSV (UMS)"), mkCls("th", "", "H\u1ecd t\u00ean"));
          activeCols.forEach((ac) => hTr.append(mkCls("th", "", colLabel(ac.colCode))));
          thead.append(hTr);

          const tbody = mk("tbody");
          const frag = document.createDocumentFragment();
          renderedRows = [];
          let rowChgCnt = 0,
            rowErrCnt = 0;
          previewRows.forEach((pr, i) => {
            const tr = mk("tr");
            tr.append(mkCls("td", "tdy-c-neu", String(i + 1)));
            if (st.hasMsv) tr.append(mkCls("td", "tdy-mono", pr.fileMsv || "\u2014", "color:#0b5d56"));
            const tdMsv = mkCls("td", "tdy-mono", undefined, "font-weight:700");
            if (pr.targetRow) tdMsv.textContent = pr.targetRow.msv;
            else tdMsv.append(mkCls("span", "tdy-c-err", st.hasMsv ? "Ch\u01b0a c\u00f3 trong l\u1edbp" : "Kh\u00f4ng kh\u1edbp: " + pr.unmatchedKey));
            tr.append(tdMsv, mkCls("td", "", pr.targetRow ? pr.targetRow.name : "\u2014"));
            pr.cells.forEach((c) => {
              let cls = "tdy-c-new";
              let txt = c.val + (c.multiDec ? " (!)" : "");
              let tip = "\u0110i\u1ec1n m\u1edbi";
              if (c.status === "err") { cls = "tdy-c-err"; txt = "L\u1ed7i: " + c.val; tip = "\u0110i\u1ec3m kh\u00f4ng h\u1ee3p l\u1ec7"; }
              else if (c.status === "unmatched") { cls = "tdy-c-neu"; txt = "\u2014"; tip = "Kh\u00f4ng kh\u1edbp MSSV"; }
              else if (c.status === "skip") { cls = "tdy-c-neu"; txt = "\u2014"; tip = c.oldVal ? "\u00d4 tr\u1ed1ng trong file, gi\u1eef nguy\u00ean (" + c.oldVal + ")" : "\u00d4 tr\u1ed1ng trong file, b\u1ecf qua"; }
              else if (c.status === "locked") { cls = "tdy-c-neu"; txt = c.oldVal ? "Kh\u00f3a \u00b7 " + c.oldVal : "Kh\u00f3a"; tip = "\u00d4 \u0111ang kh\u00f3a tr\u00ean UMS"; }
              else if (c.status === "skip_filled") { cls = "tdy-c-neu"; txt = "Gi\u1eef " + c.oldVal; tip = "B\u1ecf qua do \u0111\u00e3 c\u00f3 \u0111i\u1ec3m"; }
              else if (c.status === "same") { cls = "tdy-c-neu"; txt = c.val; tip = "Kh\u00f4ng \u0111\u1ed5i"; }
              else if (c.status === "overwrite") { cls = "tdy-c-ow"; txt = c.oldVal + " \u2192 " + c.val + (c.multiDec ? " (!)" : ""); tip = "Ghi \u0111\u00e8 \u0111i\u1ec3m c\u0169"; }
              const td = mkCls("td", cls, txt);
              td.title = tip;
              tr.append(td);
            });
            const hasChg = pr.cells.some((c) => c.status === "new" || c.status === "overwrite");
            const hasErr = !pr.targetRow || pr.cells.some((c) => c.status === "err");
            if (hasChg) rowChgCnt++;
            if (hasErr) rowErrCnt++;
            renderedRows.push({ tr, hasChg, hasErr });
            frag.append(tr);
          });
          tbody.append(frag);
          tbl.append(thead, tbody);
          tblWrap.replaceChildren(tbl);
          tabAll.textContent = "T\u1ea5t c\u1ea3 (" + previewRows.length + ")";
          tabChg.textContent = "Ch\u1ec9 \u00f4 thay \u0111\u1ed5i (" + rowChgCnt + ")";
          tabErr.textContent = "L\u1ed7i (" + rowErrCnt + ")";
          applyRowFilter();

          const changedCols = activeCols.filter((ac) => (colAssignments.get(ac.colCode)?.size || 0) > 0);
          const isSingleCurCol = changedCols.length === 1 && changedCols[0].colCode === curCol;
          footNote.textContent =
            changedCols.length === 0
              ? "Kh\u00f4ng c\u00f3 \u00f4 \u0111i\u1ec3m thay \u0111\u1ed5i."
              : isSingleCurCol
              ? "S\u1ebd \u0111i\u1ec1n v\u00e0 l\u01b0u c\u1ed9t " + colLabel(curCol) + "."
              : "S\u1ebd l\u01b0u " + changedCols.length + " c\u1ed9t: " + changedCols.map((a) => colLabel(a.colCode)).join(", ") + ".";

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

        vm.body.append(mapBar, statsRow, errBox, tblWrap, logBox);
        rebuildPreview();
      };
      openInputModal("");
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
          ? "H\u1ec7 s\u1ed1 hi\u1ec7n t\u1ea1i: " + fmtHsCompact(info.cur)
          : "L\u1edbp n\u00e0y ch\u01b0a c\u00e0i h\u1ec7 s\u1ed1.",
        720
      );
      m.showFooter();

      if (info.colStats.length) {
        const ktStatMap = new Map();
        info.colStats.forEach((c) => {
          const mm = normText(c.label).match(/(?:kt|kiem\s*tra)\s*([1-5])\b/);
          if (mm && !ktStatMap.has(Number(mm[1]))) ktStatMap.set(Number(mm[1]), c);
        });
        const totalSv = info.colStats[0] ? info.colStats[0].total : info.totalSv || 0;
        const openKts = [1, 2, 3, 4, 5].filter((k) => (info.cur[k - 1] || 0) > 0);
        const openStats = openKts.map((k) => ktStatMap.get(k)).filter(Boolean);
        const avgSrc = openStats.length ? openStats : info.colStats;
        const avgPct = avgSrc.length
          ? Math.round(avgSrc.reduce((sum, c) => sum + (c.total ? (c.filled / c.total) * 100 : 0), 0) / avgSrc.length)
          : 0;
        const kpiGrid = mkCls("div", "tdy-kpi-grid");
        const mkKpi = (lbl, val, accent) => {
          const card = mkCls("div", "tdy-kpi");
          card.append(mkCls("div", "tdy-kpi-lbl", lbl));
          const valEl = mkCls("div", "tdy-kpi-val", val);
          if (accent) valEl.style.color = "#0b5d56";
          card.append(valEl);
          return card;
        };
        kpiGrid.append(
          mkKpi("S\u0129 s\u1ed1 l\u1edbp", totalSv + " SV", false),
          mkKpi("C\u1ed9t KT \u0111ang m\u1edf", (openKts.length || info.colStats.length) + " / 5 c\u1ed9t", false),
          mkKpi("Ti\u1ebfn \u0111\u1ed9 trung b\u00ecnh", avgPct + "%", true)
        );

        const statBox = mkCls("div", "tdy-tbl-wrap");
        const stTbl = mkCls("table", "tdy-tbl");
        const stHead = mk("thead");
        const stHTr = mk("tr");
        const mkTh = (txt, align) => mkEl("th", align ? "text-align:" + align : "", txt);
        stHTr.append(
          mkTh("C\u1ed9t \u0111i\u1ec3m"),
          mkTh("H\u1ec7 s\u1ed1", "center"),
          mkTh("\u0110\u00e3 nh\u1eadp (>0)", "right"),
          mkTh("Ch\u01b0a nh\u1eadp (0.0)", "right"),
          mkTh("Ti\u1ebfn \u0111\u1ed9", "right")
        );
        stHead.append(stHTr);
        const stBody = mk("tbody");
        for (let i = 0; i < 5; i++) {
          const k = i + 1;
          const weight = info.cur[i] || 0;
          const tr = mk("tr");
          if (weight === 0) {
            const tdOff = mkEl("td", "color:#64748b;font-style:italic", "Ch\u01b0a m\u1edf h\u1ec7 s\u1ed1");
            tdOff.colSpan = 3;
            tr.append(
              mkEl("td", "font-weight:600;color:#64748b", "\u0110i\u1ec3m KT" + k),
              mkCls("td", "tdy-mono", "\u2014", "text-align:center;color:#94a3b8"),
              tdOff
            );
          } else {
            const stat = ktStatMap.get(k) || { label: "\u0110i\u1ec3m KT" + k, filled: 0, total: totalSv };
            const total = stat.total || totalSv;
            const unfill = Math.max(0, total - stat.filled);
            const pct = total ? Math.round((stat.filled / total) * 100) : 0;
            const color = pct === 100 ? "#15803d" : pct > 0 ? "#0b5d56" : "#64748b";
            const tdVal = mkCls("td", "tdy-mono", undefined, "text-align:right;font-weight:700;color:" + color + ";white-space:nowrap");
            const track = mkCls("span", "tdy-prog-track");
            track.append(mkCls("span", "tdy-prog-fill", undefined, "width:" + pct + "%;background:" + color));
            tdVal.append(track, mkTxt(pct + "%"));
            tr.append(
              mkEl("td", "font-weight:700", stat.label || "\u0110i\u1ec3m KT" + k),
              mkCls("td", "tdy-mono", "\u00d7" + weight, "text-align:center;font-weight:700"),
              mkCls("td", "tdy-mono", stat.filled + " SV", "text-align:right;font-weight:700;color:" + color),
              mkCls("td", "tdy-mono", unfill + " SV", "text-align:right;color:#475569"),
              tdVal
            );
          }
          stBody.append(tr);
        }
        stTbl.append(stHead, stBody);
        statBox.append(stTbl);
        m.body.append(kpiGrid, statBox, mkEl("div", "font-size:12px;color:#475569;margin-top:8px", "Ghi ch\u00fa: Ch\u1ec9 \u0111\u1ebfm \u00f4 c\u00f3 \u0111i\u1ec3m > 0 (UMS hi\u1ec3n th\u1ecb 0.0 cho c\u1ea3 \u00f4 ch\u01b0a nh\u1eadp)."));
      } else {
        m.body.append(
          mkCls(
            "div",
            "tdy-note tdy-note-info",
            info.totalSv === 0 ? "L\u1edbp h\u1ecdc ph\u1ea7n n\u00e0y hi\u1ec7n ch\u01b0a c\u00f3 sinh vi\u00ean \u0111\u0103ng k\u00fd (0 SV)." : info.reason || "Ch\u01b0a c\u00f3 d\u1eef li\u1ec7u b\u1ea3ng \u0111i\u1ec3m."
          )
        );
      }

      const btns = mkCls("div", "tdy-row", undefined, "justify-content:flex-end");
      if (hasCfg && safeInputHref) {
        btns.append(mkBtn("tdy-btn-primary", "M\u1edf trang Nh\u1eadp \u0111i\u1ec3m", () => {
          m.close(true);
          location.href = safeInputHref;
        }));
      }
      const cfgBtn = document.querySelector('[onclick*="teaching_NhapCauHinhDiem"]');
      if (typeof teaching_NhapCauHinhDiem === "function" || cfgBtn) {
        btns.append(mkBtn("", "C\u00e0i \u0111\u1eb7t h\u1ec7 s\u1ed1 QTHT", () => {
          m.close(true);
          if (typeof teaching_NhapCauHinhDiem === "function") teaching_NhapCauHinhDiem();
          else if (cfgBtn) cfgBtn.click();
        }));
      }
      btns.append(mkBtn("", "\u0110\u00f3ng", () => m.close(false)));
      m.footer.append(btns);
      return;
    }

    // =========================================================================
    // 4. OTHER PAGES (TimeTable, Home, etc.)
    // =========================================================================
    const m = mkModal(
      "Trang hi\u1ec7n t\u1ea1i (" + path + ") kh\u00f4ng h\u1ed7 tr\u1ee3 nh\u1eadp \u0111i\u1ec3m tr\u1ef1c ti\u1ebfp.",
      580
    );
    m.showFooter();
    const tip = mkCls(
      "div",
      "tdy-panel",
      "1. K\u1ebf ho\u1ea1ch gi\u1ea3ng d\u1ea1y (/Teaching/CourseList) \u2192 C\u00e0i \u0111\u1eb7t & \u0111\u1ed3ng b\u1ed9 h\u1ec7 s\u1ed1 QTHT.\n2. Nh\u1eadp \u0111i\u1ec3m QTHT (/Teaching/MiddleCourseMarkInput/...) \u2192 N\u1ea1p .xlsx ho\u1eb7c d\u00e1n \u0111i\u1ec3m nhi\u1ec1u c\u1ed9t.",
      "white-space:pre-wrap;line-height:1.6;margin:0"
    );
    m.body.append(tip);
    const btns = mkCls("div", "tdy-row", undefined, "justify-content:flex-end");
    if (location.origin === ALLOWED_ORIGIN) {
      btns.append(mkBtn("tdy-btn-primary", "M\u1edf K\u1ebf ho\u1ea1ch gi\u1ea3ng d\u1ea1y", () => {
        m.close(true);
        location.href = "/giangvien/Teaching/CourseList";
      }));
    }
    btns.append(mkBtn("", "\u0110\u00f3ng", () => m.close(false)));
    m.footer.append(btns);
  } catch (e) {
    if (e === "CANCEL") return;
    console.error(e);
    alert("\u0110\u00e3 x\u1ea3y ra l\u1ed7i: " + (e && e.message ? e.message : e));
  }
})();
