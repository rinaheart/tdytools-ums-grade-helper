(async () => {
  const HS_ALLOWED = [1, 2];
  const ALLOWED_ORIGIN = "https://cd.huemed-univ.edu.vn";
  const MAX_XLSX_BYTES = 15 * 1024 * 1024;
  const MAX_XML_BYTES = 20 * 1024 * 1024;
  const MAX_XLSX_TOTAL_XML_BYTES = 24 * 1024 * 1024;
  const MAX_XLSX_COLS = 500;
  const MAX_XLSX_ROWS = 5000;
  const MAX_XLSX_CELLS = 100000;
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

  const fetchWithTimeout = async (url, opts = {}, timeoutMs = 20000, expectJson = null) => {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const mkErr = (isTo, msg) => {
      const e = new Error(isTo ? "Qu\u00e1 th\u1eddi gian ch\u1edd ph\u1ea3n h\u1ed3i m\u00e1y ch\u1ee7 (" + Math.round(timeoutMs / 1000) + "s)" : "L\u1ed7i k\u1ebft n\u1ed1i m\u1ea1ng: " + (msg || "kh\u00f4ng x\u00e1c \u0111\u1ecbnh"));
      e.kind = isTo ? "timeout" : "network_error";
      e.isTimeout = isTo;
      e.isNetworkError = !isTo;
      e.isNetworkOrTimeout = true;
      return e;
    };
    let timedOut = false;
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        if (ctrl) { try { ctrl.abort(); } catch (_) {} }
        reject(mkErr(true));
      }, timeoutMs);
    });
    try {
      const res = await Promise.race([
        (async () => await fetch(url, ctrl ? { ...opts, signal: ctrl.signal } : opts))(),
        timeoutPromise,
      ]);
      const text = await Promise.race([res.text(), timeoutPromise]);
      return { res, text, chk: expectJson === null ? null : classifyHttpResponse(res, text, expectJson) };
    } catch (err) {
      if (err && err.kind === "timeout") throw err;
      throw mkErr(timedOut, err && err.message);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const classifyHttpResponse = (res, text, expectJson) => {
    const status = res ? res.status : 0;
    const url = res && res.url ? String(res.url) : "";
    if (
      /\/Account\/Login/i.test(url) ||
      (typeof text === "string" &&
        (/action=["'][^"']*\/Account\/Login/i.test(text) ||
          (/name=["']Password["']/i.test(text) && /name=["']UserName["']/i.test(text))))
    ) {
      return { ok: false, kind: "session_expired", status, message: "H\u1ebft phi\u00ean \u0111\u0103ng nh\u1eadp UMS \u2014 h\u00e3y \u0111\u0103ng nh\u1eadp l\u1ea1i r\u1ed3i ch\u1ea1y l\u1ea1i tool." };
    }
    if (!res || !res.ok) {
      const is4xx = status >= 400 && status < 500;
      return {
        ok: false,
        kind: is4xx ? "http_4xx" : "http_5xx",
        status,
        message: (is4xx ? "L\u1ed7i y\u00eau c\u1ea7u HTTP " : "L\u1ed7i m\u00e1y ch\u1ee7 HTTP ") + (status || "?"),
      };
    }
    if (!expectJson) return { ok: true, kind: "ok", status, data: null };
    let data = null;
    try {
      data = JSON.parse(text);
    } catch (_) {
      return { ok: false, kind: "json_parse_error", status, message: "Ph\u1ea3n h\u1ed3i m\u00e1y ch\u1ee7 kh\u00f4ng \u0111\u00fang \u0111\u1ecbnh d\u1ea1ng JSON (HTTP " + status + ")" };
    }
    if (!data || typeof data !== "object" || !("Code" in data)) {
      return { ok: false, kind: "invalid_schema", status, message: "Ph\u1ea3n h\u1ed3i m\u00e1y ch\u1ee7 thi\u1ebfu tr\u01b0\u1eddng tr\u1ea1ng th\u00e1i Code (HTTP " + status + ")" };
    }
    if (data.Code !== 1) {
      return {
        ok: false,
        kind: "business_error",
        status,
        code: data.Code,
        data,
        message: String(data.Msg || "M\u00e1y ch\u1ee7 t\u1eeb ch\u1ed1i thao t\u00e1c (Code " + data.Code + ")").slice(0, 140),
      };
    }
    return { ok: true, kind: "ok", status, data };
  };

  const detectDuplicateMsvs = (matrix, msvColIdx, activeCols, normMsvFn, normScoreFn, skippedHeader) => {
    const groups = new Map();
    (matrix || []).forEach((r, rIdx) => {
      const key = normMsvFn(r[msvColIdx]);
      if (!key) return;
      const excelRow = rIdx + 1 + (skippedHeader ? 1 : 0);
      const scores = (activeCols || []).map((ac) => {
        const ns = normScoreFn(r[ac.srcIdx]);
        return { colCode: ac.colCode, empty: Boolean(ns.empty), ok: Boolean(ns.ok), val: ns.ok ? ns.val : String(r[ac.srcIdx] || "").trim() };
      });
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ rIdx, excelRow, scores });
    });
    const duplicates = [];
    groups.forEach((occ, msv) => {
      if (occ.length < 2) return;
      const hasAnyEmpty = occ.some((o) => o.scores.some((s) => s.empty));
      const sigs = occ.map((o) => o.scores.map((s) => (s.empty ? "" : s.ok ? String(Number(s.val)) : "ERR:" + s.val)).join("|"));
      const allSame = sigs.every((sg) => sg === sigs[0]);
      const kind = hasAnyEmpty ? "partial_empty" : allSame ? "same_score" : "diff_score";
      const kindLabel =
        kind === "same_score"
          ? "tr\u00f9ng MSSV, c\u00f9ng \u0111i\u1ec3m"
          : kind === "diff_score"
          ? "tr\u00f9ng MSSV, kh\u00e1c \u0111i\u1ec3m"
          : "tr\u00f9ng MSSV, c\u00f3 d\u00f2ng tr\u1ed1ng \u0111i\u1ec3m";
      const detail = occ
        .map((o) => "D\u00f2ng " + o.excelRow + " (" + (o.scores.map((s) => (s.empty ? "tr\u1ed1ng" : s.val)).join("/") || "-") + ")")
        .join(" vs ");
      duplicates.push({
        msv,
        kind,
        excelRows: occ.map((o) => o.excelRow),
        occurrences: occ,
        summary: "Tr\u00f9ng MSSV " + msv + " [" + kindLabel + "]: " + detail + ".",
      });
    });
    return { hasDuplicates: duplicates.length > 0, duplicates };
  };

  const extractUmsFormRows = (formEl, normMsvFn) => {
    if (!formEl) return { ok: false, code: "dom_malformed", error: "Kh\u00f4ng t\u00ecm th\u1ea5y bi\u1ec3u m\u1eabu nh\u1eadp \u0111i\u1ec3m (#formDiemQTHT)." };
    const totalSv = formEl.querySelectorAll('input[name="sinhvien[]"]').length;
    const totalD = formEl.querySelectorAll('input[name="diem[]"]').length;
    if (totalSv === 0 || totalSv !== totalD) {
      return { ok: false, code: "dom_malformed", error: "L\u1ed7i c\u1ea5u tr\u00fac b\u1ea3ng UMS: s\u1ed1 \u00f4 sinhvien[] (" + totalSv + ") kh\u00f4ng kh\u1edbp s\u1ed1 \u00f4 diem[] (" + totalD + ")." };
    }
    const pairs = [];
    const seenRows = new Map();
    const duplicates = [];
    const trs = [...formEl.querySelectorAll("tr")];
    for (let i = 0; i < trs.length; i++) {
      const tr = trs[i];
      const svs = [...tr.querySelectorAll('input[name="sinhvien[]"]')];
      const ds = [...tr.querySelectorAll('input[name="diem[]"]')];
      if (!svs.length && !ds.length) continue;
      if (svs.length !== 1 || ds.length !== 1) {
        return { ok: false, code: "dom_malformed", error: "L\u1ed7i c\u1ea5u tr\u00fac h\u00e0ng b\u1ea3ng UMS (h\u00e0ng #" + (i + 1) + "): thi\u1ebfu ho\u1eb7c d\u01b0 c\u1eb7p input sinhvien[]/diem[]." };
      }
      const msv = normMsvFn(svs[0].value);
      if (!msv) return { ok: false, code: "dom_malformed", error: "L\u1ed7i c\u1ea5u tr\u00fac h\u00e0ng b\u1ea3ng UMS (h\u00e0ng #" + (i + 1) + "): MSSV tr\u1ed1ng." };
      if (seenRows.has(msv)) {
        duplicates.push({ msv, firstRow: seenRows.get(msv), dupRow: i + 1 });
      } else {
        seenRows.set(msv, i + 1);
      }
      pairs.push({
        tr,
        svEl: svs[0],
        dEl: ds[0],
        svRaw: svs[0].value,
        msv,
        locked: Boolean(ds[0].disabled || ds[0].readOnly),
      });
    }
    if (pairs.length !== totalSv || pairs.length !== totalD) {
      return { ok: false, code: "dom_malformed", error: "L\u1ed7i c\u1ea5u tr\u00fac DOM UMS: c\u00f3 input sinhvien[]/diem[] n\u1eb1m ngo\u00e0i <tr> h\u1ee3p l\u1ec7." };
    }
    if (duplicates.length) {
      const detail = duplicates.slice(0, 5).map((d) => d.msv + " (h\u00e0ng #" + d.firstRow + " & #" + d.dupRow + ")").join(", ");
      return {
        ok: false,
        code: "dom_duplicate_msv",
        duplicates,
        error: "L\u1ed7i d\u1eef li\u1ec7u b\u1ea3ng UMS: ph\u00e1t hi\u1ec7n MSSV b\u1ecb tr\u00f9ng trong DOM: " + detail + ". \u0110\u00e3 ch\u1eb7n ghi \u0111\u1ec3 tr\u00e1nh ghi nh\u1ea7m sinh vi\u00ean.",
      };
    }
    return { ok: true, code: "ok", pairs };
  };

  const buildUmsDomModel = (formEl, normMsvFn) => {
    const domCheck = extractUmsFormRows(formEl, normMsvFn);
    if (!domCheck.ok) {
      return { ok: false, code: domCheck.code, error: domCheck.error, duplicates: domCheck.duplicates || [], rows: [], msvMap: new Map() };
    }
    const rows = [];
    const msvMap = new Map();
    for (let idx = 0; idx < domCheck.pairs.length; idx++) {
      const p = domCheck.pairs[idx];
      if (msvMap.has(p.msv)) {
        return {
          ok: false,
          code: "dom_duplicate_msv",
          duplicates: [{ msv: p.msv }],
          error: "L\u1ed7i d\u1eef li\u1ec7u b\u1ea3ng UMS: ph\u00e1t hi\u1ec7n MSSV tr\u00f9ng " + p.msv + ".",
          rows: [],
          msvMap: new Map(),
        };
      }
      const tr = p.tr;
      const name = tr && tr.cells && tr.cells[2] ? tr.cells[2].textContent.replace(/\s+/g, " ").trim() : "";
      const row = {
        idx,
        inp: p.dEl,
        msv: p.msv,
        name,
        oldVal: (p.dEl.value || "").trim(),
        locked: p.locked,
      };
      rows.push(row);
      msvMap.set(p.msv, row);
    }
    return { ok: true, code: "ok", rows, msvMap };
  };

  const createMultiColSaveSession = (fingerprint, colCodes) => {
    const states = new Map();
    (colCodes || []).forEach((c) => states.set(c, { state: "pending", detail: "" }));
    return {
      fingerprint,
      isValidFor: (fp) => fp === fingerprint,
      getState: (c) => (states.get(c) ? states.get(c).state : "pending"),
      getDetail: (c) => (states.get(c) ? states.get(c).detail : ""),
      setState: (c, state, detail = "") => {
        if (states.has(c)) states.set(c, { state, detail });
      },
      getRunnableCols: () => [...states.entries()].filter(([, v]) => v.state === "pending" || v.state === "failed").map(([c]) => c),
      hasUnknown: () => [...states.values()].some((v) => v.state === "unknown"),
      allSucceeded: () => states.size > 0 && [...states.values()].every((v) => v.state === "succeeded"),
      entries: () => [...states.entries()].map(([colCode, v]) => ({ colCode, state: v.state, detail: v.detail })),
    };
  };

  const createSaveGuard = () => {
    let active = false;
    return {
      isSaving: () => active,
      tryEnter: () => {
        if (active) return false;
        active = true;
        return true;
      },
      exit: () => {
        active = false;
      },
    };
  };

  const buildSavePlanFingerprint = ({ semLabel, lopHP, hasMsv, startRowIdx, onlyEmpty, colMapping, activeCols, colAssignments }) =>
    JSON.stringify({
      sem: String(semLabel || ""),
      lop: String(lopHP || ""),
      hasMsv: Boolean(hasMsv),
      startRowIdx: Number(startRowIdx) || 0,
      onlyEmpty: Boolean(onlyEmpty),
      colMapping: Array.isArray(colMapping) ? colMapping.map((v) => String(v || "")) : [],
      cols: (activeCols || []).map((a) => ({
        c: String(a.colCode),
        s: Number(a.srcIdx),
        rows: [...(colAssignments.get(a.colCode)?.entries() || [])]
          .map(([k, v]) => [String(k), String(v.val)])
          .sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)),
      })),
    });

  const buildMarkInputPayload = (formEl, lopHP, colCode, assign, onlyEmpty, normMsvFn, isEmptyFn) => {
    if (!formEl) return { ok: false, error: "Kh\u00f4ng l\u1ea5y \u0111\u01b0\u1ee3c bi\u1ec3u m\u1eabu nh\u1eadp \u0111i\u1ec3m (#formDiemQTHT)." };
    const domCheck = extractUmsFormRows(formEl, normMsvFn);
    if (!domCheck.ok) return { ok: false, error: domCheck.error };
    const fd = new URLSearchParams();
    const token = formEl.querySelector('input[name="__RequestVerificationToken"]')?.value || "";
    if (token) fd.append("__RequestVerificationToken", token);
    fd.append("lophocphan", lopHP);
    fd.append("cotdiem", colCode);
    let filledHere = 0,
      keptOld = 0,
      keptLocked = 0;
    domCheck.pairs.forEach(({ svRaw, msv, dEl }) => {
      const oldVal = (dEl?.value || "").trim();
      const isLocked = Boolean(dEl && (dEl.disabled || dEl.readOnly));
      let newVal = oldVal;
      if (assign.has(msv)) {
        if (isLocked) {
          keptLocked++;
        } else if (onlyEmpty && !isEmptyFn(oldVal)) {
          keptOld++;
        } else {
          newVal = assign.get(msv).val;
          filledHere++;
        }
      }
      fd.append("sinhvien[]", svRaw);
      fd.append("diem[]", newVal);
    });
    return { ok: true, fd, filledHere, keptOld, keptLocked, hasToken: Boolean(token) };
  };

  const PASTE_KEY = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "") ? "\u2318+V" : "Ctrl+V";
  const O = "#" + OVERLAY_ID;
  const THEME_CSS = (`@{--b:#0b5d56;--bd:#cbd5e1;--tx:#0f172a;--mu:#475569;--f:system-ui,-apple-system,"Segoe UI",Arial,sans-serif;--m:"JetBrains Mono",Consolas,Menlo,monospace;position:fixed;inset:0;$grgba(15,23,42,.45);z-index:999999;$f;justify-content:center;$p14px;$o13px/1.45 $6;$k$3;box-sizing:border-box}@ *,@ *::before,@ *::after{box-sizing:border-box}@ button,@ input,@ select,@ textarea{font-family:inherit}@ ~box,@ ~panel,@ ~tbl-wrap,@ ~stepper,@ ~kpi{$d$2;$r8px;$g#fff}@ ~box{$g#f8fafc;border-top:3px solid $1;width:100%;max-height:92vh;display:flex;flex-direction:column;box-shadow:0 12px 32px rgba(15,23,42,.22);overflow:hidden}@ ~head{$p12px 16px;border-bottom:1px solid #e2e8f0;display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:10px 12px;$g#fff;flex-shrink:0}@ ~head-l{min-width:0;flex:1}@ ~head-r{$f;gap:8px;flex-shrink:0}@ ~title-row{$f;flex-wrap:wrap;gap:8px}@ ~brand-svg{width:26px;height:26px;flex-shrink:0;display:block}@ ~title{$o700 15.5px/1.3 $6;margin:0;letter-spacing:-.01em}@ ~year{display:inline-block;$p2px 8px;$r4px;$g#fff7ed;$d#fdba74;$k#aa4400;$o700 11.5px/1.35 $6;white-space:nowrap}@ ~sub{$s12px;$k$4;$t4px;line-height:1.4}@ ~x{$dtransparent;$gtransparent;$k$4;width:32px;height:32px;$r6px;$u;$o600 20px/1 Arial,sans-serif;flex-shrink:0;$p0;display:inline-flex;align-items:center;justify-content:center}@ ~x:hover:not(:disabled){$g#f1f5f9;$k$3;$c$2}@ ~x:disabled,@ ~btn:disabled{opacity:.45;cursor:not-allowed}@ ~body{$p14px 16px;overflow-y:auto;flex:1;min-height:0;$g#f8fafc}@ ~foot{$p11px 16px;border-top:1px solid #e2e8f0;$g#fff;display:none;flex-shrink:0}@ ~sec-title{$o700 13.5px/1.3 $6;border-bottom:1px solid #e2e8f0;padding-bottom:6px;margin:0 0 10px}@ ~panel{$p12px 14px;$b10px}@ ~note{$p9px 12px;$r6px;$b10px;$s12.5px;line-height:1.45;$d$2;$g#fff}@ ~note-ok,@ ~b-ok{$g#ecfdf5;$c#a7f3d0;$k#15803d}@ ~note-warn,@ ~b-ow,@ ~b-warn{$g#fffbeb;$c#fde68a;$k#b45309}@ ~note-err,@ ~b-err{$g#fef2f2;$c#fecaca;$k#b91c1c}@ ~note-info,@ ~b-new,@ ~b-info{$g#f0fdfa;$c#99f6e4;$k$1}@ ~btn,@ ~inp,@ ~ta,@ ~sel{$d$2;$r6px;$g#fff}@ ~btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;$p6px 13px;$k#334155;$u;$o600 12.5px/1.35 $6;white-space:nowrap}@ ~btn:hover:not(:disabled){filter:brightness(.95)}@ ~btn-sm{$p4px 10px;$s12px}@ ~btn-xs{$p2px 8px;$s11.5px}@ ~btn-primary,@ ~btn-success,@ ~btn-warn,@ ~btn-danger{$k#fff}@ ~btn-primary{$g$1;$c$1}@ ~btn-success{$g#15803d;$c#15803d}@ ~btn-warn{$g#d97706;$c#d97706}@ ~btn-danger{$g#dc2626;$c#dc2626}@ ~inp,@ ~ta,@ ~sel{$k$3;$o13px/1.4 $6;$p5px 9px}@ ~inp:focus,@ ~ta:focus,@ ~sel:focus{outline:0;$c$1;box-shadow:0 0 0 2px rgba(11,93,86,.18)}@ ~inp::placeholder,@ ~ta::placeholder{$k#94a3b8}@ ~ta{width:100%;$o12.5px/1.45 $5;resize:vertical}@ ~sel{$p3px 7px;$s12.5px}@ ~mono{font-family:$5;font-variant-numeric:tabular-nums}@ ~dz{border:1.5px dashed $1;$g#f0fdfa;$r8px;$p18px 14px;text-align:center;$u;display:flex;flex-direction:column;align-items:center;justify-content:center}@ ~dz:hover,@ ~dz.is-over{$g#ccfbf1}@ ~tbl-wrap{overflow:auto;max-height:min(50vh,440px)}@ ~tbl{width:100%;border-collapse:collapse;$s12.5px;line-height:1.45;font-variant-numeric:tabular-nums}@ ~tbl th,@ ~tbl td{$d$2;$r0;$p6px 9px;text-align:left;vertical-align:middle}@ ~tbl thead th{$g#e2e8f0;$w;position:sticky;top:0;z-index:2;border-bottom:1px solid #94a3b8}@ ~tbl tbody tr:nth-child(even){$g#f8fafc}@ ~tbl tbody tr:hover{$g#f0fdfa}@ ~stats{display:flex;flex-wrap:wrap;gap:6px;$b8px;font-variant-numeric:tabular-nums}@ ~badge{display:inline-block;$p2px 8px;$r4px;$s11.5px;$w;$dtransparent;white-space:nowrap}@ ~b-zc{$k#aa4400;$g#fff7ed;$c#fdba74}@ ~b-neu{$k$4;$g#f1f5f9;$c$2}@ ~c-new{$k$1;$g#f0fdfa;$w}@ ~c-ow{$k#b45309;$g#fffbeb;$w}@ ~c-err{$k#b91c1c;$g#fef2f2;$w}@ ~c-neu{$k#64748b}@ ~log{display:none;$t10px;$p10px 12px;$g#0f172a;$k#e2e8f0;$d#1e293b;$r6px;$o12px/1.5 $5;max-height:200px;overflow-y:auto;white-space:pre-wrap}@ ~row{$f;flex-wrap:wrap;gap:8px}@ ~between{$f;flex-wrap:wrap;justify-content:space-between;gap:8px}@ ~chk-lbl{$f;gap:6px;$s12.5px;margin:4px 0;$u}@ ~chk-lbl input{margin:0;accent-$k$1}@ ~stepper{$f;gap:8px;$p8px 12px;$b10px;$s12px;$k#64748b;flex-wrap:wrap}@ ~step{display:inline-flex;align-items:center;gap:6px;font-weight:600}@ ~step-num{width:20px;height:20px;$r999px;display:inline-flex;align-items:center;justify-content:center;$s11px;$w;$g#e2e8f0;$k$4}@ ~step.is-active{$k$1}@ ~step.is-active ~step-num{$g$1;$k#fff}@ ~step.is-done{$k#15803d}@ ~step.is-done ~step-num{$g#15803d;$k#fff}@ ~step-sep{flex:1;min-width:16px;height:1px;$g$2}@ ~grid-2{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:stretch}@ ~pills{display:inline-flex;flex-wrap:wrap;gap:4px;$g#f1f5f9;$p3px;$r6px;$d$2}@ ~pill{border:0;$gtransparent;$k$4;$p4px 10px;$r4px;$o600 12px/1.3 $6;$u;white-space:nowrap}@ ~pill.is-active,@ ~chip-on{$g$1!important;$c$1!important;$k#fff!important}@ ~pill.is-err{$k#b91c1c;$g#fef2f2}@ ~pill.is-err.is-active{$g#dc2626!important;$k#fff!important}@ ~dz-badge{display:inline-block;$p2px 8px;$r999px;$g#fff;$d#99f6e4;$k$1;$o700 11px/1.4 $6;$b8px}@ ~kbd{display:inline-block;$p1px 6px;$r4px;$g#f1f5f9;$d$2;$k$4;$o600 11px/1.4 $5}@ ~hints{$t8px;$s11.5px;$k$4;display:flex;flex-direction:column;gap:2px}` + (__TDY_ENABLE_MARK_VIEW__ ? `@ ~kpi-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;$b10px}@ ~kpi{$p10px 12px}@ ~kpi-lbl{$s11.5px;$k#64748b;font-weight:600}@ ~kpi-val{$o700 18px/1.25 $5;$t3px}@ ~prog-track{width:84px;height:6px;$g#e2e8f0;$r999px;overflow:hidden;display:inline-block;vertical-align:middle;margin-right:8px}@ ~prog-fill{display:block;height:100%;$g$1;$r999px}@ ~muted-it{$k#64748b;font-style:italic}` : "")).replace(/@/g, O).replace(/~/g, ".tdy-").replace(/\^media/g, "@media").replace(/\$f/g, "display:flex;align-items:center").replace(/\$r/g, "border-radius:").replace(/\$g/g, "background:").replace(/\$c/g, "border-color:").replace(/\$d/g, "border:1px solid ").replace(/\$s/g, "font-size:").replace(/\$w/g, "font-weight:700").replace(/\$t/g, "margin-top:").replace(/\$b/g, "margin-bottom:").replace(/\$1/g, "var(--b)").replace(/\$2/g, "var(--bd)").replace(/\$3/g, "var(--tx)").replace(/\$4/g, "var(--mu)").replace(/\$5/g, "var(--m)").replace(/\$6/g, "var(--f)").replace(/\$p/g, "padding:").replace(/\$k/g, "color:").replace(/\$o/g, "font:").replace(/\$u/g, "cursor:pointer");

  const ce = (t) => document.createElement(t);
  const tn = (s) => document.createTextNode(s);
  const mkEl = (tag, css, text) => {
    const el = ce(tag);
    if (css) el.style.cssText = css;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const mkCls = (tag, cls, text) => {
    const el = ce(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const mkBtn = (cls, text, onClick) => {
    const b = mkCls("button", "tdy-btn " + (cls || ""), text);
    b.type = "button";
    if (onClick) b.onclick = onClick;
    return b;
  };

  const mkSvg = (vb, attrs, elems) => {
    const ns = "http://www.w3.org/2000/svg";
    const mk = (t, a, p) => {
      const e = document.createElementNS(ns, t);
      for (const [k, v] of Object.entries(a)) e.setAttribute(k, v);
      if (p) p.append(e);
      return e;
    };
    const s = mk("svg", { viewBox: vb, "aria-hidden": "true", ...attrs });
    elems(mk, s);
    return s;
  };
  const mkBrandSvg = () =>
    mkSvg("0 0 100 100", { class: "tdy-brand-svg" }, (mk, s) => {
      mk("circle", { cx: "50", cy: "50", r: "44", fill: "#fff" }, s);
      mk("circle", { cx: "50", cy: "50", r: "47", fill: "none", stroke: "#0b5d56", "stroke-width": "6" }, s);
      mk("circle", { cx: "50", cy: "50", r: "39", fill: "#0b5d56" }, s);
      const g = mk("g", { fill: "none", stroke: "#fff", "stroke-width": "5.6", "stroke-linecap": "round", "stroke-linejoin": "round" }, s);
      mk("circle", { cx: "40", cy: "55", r: "9.6" }, g);
      mk("path", { d: "M49.6 34.4v30.2M59 45.4l9.6 9.6-9.6 9.6" }, g);
    });
  const mkUploadSvg = () =>
    mkSvg("0 0 24 24", { width: "28", height: "28", style: "margin-bottom:6px;color:#0b5d56" }, (mk, s) => {
      const g = mk("g", { fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round" }, s);
      ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "M17 8l-5-5-5 5", "M12 3v12"].forEach((d) => mk("path", { d }, g));
    });

  const mkSemesterSwitcher = () => {
    const origForm = document.getElementById("formThietLapHocKy");
    const origYear = origForm && origForm.querySelector("#namhoc, select[name='namhoc']");
    const origSem = origForm && origForm.querySelector("#hocky, select[name='hocky']");
    if (!origForm || !origYear || !origSem) return null;

    const wrap = mkCls("div", "tdy-panel");
    wrap.style.cssText = "display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 12px;margin-bottom:10px;background:#fffbeb;border-color:#fde68a";
    const lbl = mkEl("span", "font-size:12px;font-weight:700;color:#92400e", "\u0110\u1ed5i h\u1ecdc k\u1ef3:");

    const mSem = SEM_LABEL.match(/H\u1ecdc k\u1ef3\s*:\s*([^,]+)/i);
    const mYear = SEM_LABEL.match(/\b(\d{4}-\d{4})\b/);
    const rawSem = mSem ? mSem[1].trim().toLowerCase() : "";
    const curSemVal = rawSem === "1" || rawSem === "2" || rawSem === "3" ? rawSem : /h\u00e8/.test(rawSem) ? "3" : origSem.value;
    const curYearVal = mYear ? mYear[1] : origYear.value;

    const cloneSel = (orig, preferredVal) => {
      const s = mkCls("select", "tdy-sel");
      s.style.cssText = "padding:4px 8px;font-size:12px;min-width:110px";
      const hasPref = [...orig.options].some((o) => o.value === preferredVal);
      const targetVal = hasPref ? preferredVal : orig.value;
      [...orig.options].forEach((o) => {
        const opt = ce("option");
        opt.value = o.value;
        opt.textContent = o.textContent.trim();
        if (o.value === targetVal) opt.selected = true;
        s.append(opt);
      });
      return s;
    };
    const selYear = cloneSel(origYear, curYearVal);
    const selSem = cloneSel(origSem, curSemVal);
    const initY = selYear.value;
    const initS = selSem.value;

    const bApply = mkBtn("tdy-btn-sm tdy-btn-primary", "\u00c1p d\u1ee5ng");
    const syncApply = () => {
      const changed = selYear.value !== initY || selSem.value !== initS;
      bApply.disabled = !changed;
      bApply.textContent = changed ? "\u00c1p d\u1ee5ng h\u1ecdc k\u1ef3" : "\u0110ang ch\u1ecdn";
    };
    selYear.onchange = syncApply;
    selSem.onchange = syncApply;
    syncApply();

    bApply.onclick = () => {
      bApply.disabled = true;
      bApply.textContent = "\u0110ang chuy\u1ec3n...";
      origYear.value = selYear.value;
      origSem.value = selSem.value;
      const subBtn = origForm.querySelector('button[type="submit"], input[type="submit"]');
      if (origForm.requestSubmit) origForm.requestSubmit(subBtn || undefined);
      else origForm.submit();
    };

    wrap.append(lbl, selSem, selYear, bApply);
    return wrap;
  };

  const mkStepper = (activeStep) => {
    const wrap = mkCls("div", "tdy-stepper");
    const labels = ["N\u1ea1p d\u1eef li\u1ec7u", "Xem tr\u01b0\u1edbc & \u0110\u1ed1i chi\u1ebfu", "L\u01b0u l\u00ean UMS"];
    labels.forEach((lbl, idx) => {
      const num = idx + 1;
      const step = mkCls("span", "tdy-step" + (num === activeStep ? " is-active" : num < activeStep ? " is-done" : ""));
      step.append(mkCls("span", "tdy-step-num", num < activeStep ? "\u2713" : String(num)), tn(lbl));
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

    const ov = ce("div");
    ov.id = OVERLAY_ID;
    const styleEl = ce("style");
    styleEl.id = "tdy-ums-theme";
    styleEl.textContent = THEME_CSS;
    const box = mkCls("div", "tdy-box");
    box.style.maxWidth = maxW + "px";
    const head = mkCls("div", "tdy-head");
    const headLeft = mkCls("div", "tdy-head-l");
    const titleRow = mkCls("div", "tdy-title-row");
    const hTitle = mkCls("div", "tdy-title", TITLE);
    titleRow.append(mkBrandSvg(), hTitle);
    const hSub = mkCls("div", "tdy-sub", subtitle || "");
    headLeft.append(titleRow, hSub);

    const headRight = mkCls("div", "tdy-head-r");
    if (SEM_LABEL) {
      const semTag = mkCls("span", "tdy-year", SEM_LABEL + (opts.onSemClick ? " \u25be" : ""));
      if (opts.onSemClick) {
        semTag.style.cursor = "pointer";
        semTag.title = "B\u1ea5m \u0111\u1ec3 \u0111\u1ed5i h\u1ecdc k\u1ef3 / n\u0103m h\u1ecdc";
        semTag.onclick = opts.onSemClick;
      }
      headRight.append(semTag);
    }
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

  // Pure-browser hardened XLSX reader (ZIP CD/LFH/DD/overlap/encoding + incremental CRC32 + selective streaming deflate-raw + OOXML rels + quotas)
  const parseXlsxBuffer = async (arrayBuffer) => {
    const fail = (m) => { throw new Error("XLSX: " + m); };
    if (typeof DecompressionStream !== "function") fail("Thi\u1ebfu DecompressionStream.");
    if (!arrayBuffer || arrayBuffer.byteLength > MAX_XLSX_BYTES) fail("V\u01b0\u1ee3t gi\u1edbi h\u1ea1n 15 MB.");
    const bytes = new Uint8Array(arrayBuffer);
    if (bytes.length < 22) fail("T\u1ec7p kh\u00f4ng h\u1ee3p l\u1ec7.");
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = (o) => dv.getUint16(o, true);
    const u32 = (o) => dv.getUint32(o, true);
    const byTag = (n, t) => [...n.getElementsByTagNameNS("*", t)];
    const getA = (n, k) => (n.getAttribute(k) || "").trim();

    // Incremental IEEE 802.3 CRC32 (zero full-buffer copy)
    const crcTbl = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTbl[i] = c >>> 0;
    }
    const crcStep = (c, buf) => {
      for (let i = 0; i < buf.length; i++) c = crcTbl[(c ^ buf[i]) & 255] ^ (c >>> 8);
      return c;
    };
    const crcOf = (buf) => (crcStep(0xffffffff, buf) ^ 0xffffffff) >>> 0;

    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
      if (u32(i) === 0x06054b50 && i + 22 + u16(i + 20) === bytes.length) { eocd = i; break; }
    }
    if (eocd < 0) fail("ZIP thi\u1ebfu EOCD.");
    const cdCount = u16(eocd + 10);
    const cdSize = u32(eocd + 12);
    const cdOffset = u32(eocd + 16);
    const cdEnd = cdOffset + cdSize;
    if (
      u16(eocd + 4) || u16(eocd + 6) || u16(eocd + 8) !== cdCount ||
      cdCount < 1 || cdCount > 4096 ||
      cdCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff ||
      cdOffset > eocd || cdEnd > eocd
    ) fail("ZIP Central Directory kh\u00f4ng h\u1ee3p l\u1ec7.");

    const decFatal = new TextDecoder("utf-8", { fatal: true });
    const decodeEntryName = (rawName, flag) => {
      if (!rawName.length) fail("ZIP tr\u00f9ng/r\u1ed7ng.");
      const isUtf8 = (flag & 0x0800) !== 0;
      for (let k = 0; k < rawName.length; k++) {
        const b = rawName[k];
        if (b < 0x20 || b === 0x7f || b === 0x5c || (!isUtf8 && b > 0x7f)) fail("ZIP encoding t\u00ean t\u1ec7p kh\u00f4ng h\u1ed7 tr\u1ee3.");
      }
      try {
        return decFatal.decode(rawName);
      } catch {
        fail("ZIP encoding t\u00ean t\u1ec7p kh\u00f4ng h\u1ee3p l\u1ec7.");
      }
    };
    const checkExtra = (start, len, rawName, expectedName) => {
      const end = start + len;
      let ep = start;
      while (ep < end) {
        if (ep + 4 > end) fail("ZIP extra field l\u1ed7i.");
        const hid = u16(ep);
        const esz = u16(ep + 2);
        const dOff = ep + 4;
        if (dOff + esz > end) fail("ZIP extra field v\u01b0\u1ee3t bi\u00ean.");
        if (hid === 0x0001) fail("ZIP64 kh\u00f4ng h\u1ed7 tr\u1ee3.");
        if (hid === 0x7075) {
          if (esz < 5 || bytes[dOff] !== 1 || u32(dOff + 1) !== crcOf(rawName)) fail("ZIP Unicode extra l\u1ed7i.");
          let uName;
          try { uName = decFatal.decode(bytes.subarray(dOff + 5, dOff + esz)); } catch { fail("ZIP Unicode extra encoding l\u1ed7i."); }
          if (uName !== expectedName) fail("ZIP Unicode extra kh\u00f4ng kh\u1edbp.");
        }
        ep = dOff + esz;
      }
    };

    const zipIndex = new Map();
    const seenLower = new Set();
    const spans = [];
    const LFH_ERR = "ZIP LFH/CD kh\u00f4ng kh\u1edbp: ";
    let pos = cdOffset;
    for (let i = 0; i < cdCount; i++) {
      if (pos + 46 > cdEnd || u32(pos) !== 0x02014b50) fail("ZIP CD l\u1ed7i.");
      const gp = u16(pos + 8);
      const mth = u16(pos + 10);
      const crc = u32(pos + 16);
      const cs = u32(pos + 20);
      const us = u32(pos + 24);
      const nl = u16(pos + 28);
      const el = u16(pos + 30);
      const lo = u32(pos + 42);
      const next = pos + 46 + nl + el + u16(pos + 32);
      if (next > cdEnd) fail("ZIP CD v\u01b0\u1ee3t bi\u00ean.");
      if (gp & 1) fail("T\u1ec7p m\u00e3 h\u00f3a kh\u00f4ng h\u1ed7 tr\u1ee3.");
      if (cs === 0xffffffff || us === 0xffffffff || lo === 0xffffffff) fail("ZIP64 kh\u00f4ng h\u1ed7 tr\u1ee3.");
      const rawName = bytes.subarray(pos + 46, pos + 46 + nl);
      const name = decodeEntryName(rawName, gp);
      checkExtra(pos + 46 + nl, el, rawName, name);
      pos = next;
      const low = name.toLowerCase();
      if (zipIndex.has(name) || seenLower.has(low)) fail("ZIP tr\u00f9ng/r\u1ed7ng: " + name);
      seenLower.add(low);

      // Validate LFH, Data Descriptor (bit 3), and entry span boundaries before decompression
      if (lo + 30 > cdOffset || u32(lo) !== 0x04034b50) fail("ZIP LFH l\u1ed7i: " + name);
      const lf = u16(lo + 6);
      const lfhNl = u16(lo + 26);
      const lfhEl = u16(lo + 28);
      const dsOff = lo + 30 + lfhNl + lfhEl;
      if ((lf & 1) || u16(lo + 8) !== mth || lo + 30 + lfhNl > cdOffset || dsOff > cdOffset || dsOff + cs > cdOffset) {
        fail("ZIP metadata l\u1ed7i: " + name);
      }
      if ((lf & 8) !== (gp & 8) || (lf & 0x0800) !== (gp & 0x0800) || lfhNl !== nl) fail(LFH_ERR + name);
      const lfhRawName = bytes.subarray(lo + 30, lo + 30 + lfhNl);
      for (let k = 0; k < nl; k++) if (lfhRawName[k] !== rawName[k]) fail(LFH_ERR + name);
      checkExtra(lo + 30 + lfhNl, lfhEl, lfhRawName, name);

      const lCrc = u32(lo + 14);
      const lCs = u32(lo + 18);
      const lUs = u32(lo + 22);
      const ddOff = dsOff + cs;
      let entryEnd = ddOff;
      if (gp & 8) {
        if ((lCrc && lCrc !== crc) || (lCs && lCs !== cs) || (lUs && lUs !== us)) fail(LFH_ERR + name);
        if (ddOff + 16 <= cdOffset && u32(ddOff) === 0x08074b50 && u32(ddOff + 4) === crc && u32(ddOff + 8) === cs && u32(ddOff + 12) === us) {
          entryEnd = ddOff + 16;
        } else if (ddOff + 12 <= cdOffset && u32(ddOff) === crc && u32(ddOff + 4) === cs && u32(ddOff + 8) === us) {
          entryEnd = ddOff + 12;
        } else {
          fail("ZIP Data Descriptor l\u1ed7i: " + name);
        }
      } else if (lCs !== cs || lUs !== us || lCrc !== crc) {
        fail(LFH_ERR + name);
      }
      if (entryEnd > cdOffset) fail("ZIP v\u01b0\u1ee3t bi\u00ean CD: " + name);
      spans.push([lo, entryEnd]);
      zipIndex.set(name, [mth, crc, cs, us, dsOff]);
    }
    if (pos !== cdEnd) fail("ZIP CD kh\u00f4ng kh\u1edbp.");
    spans.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < spans.length; i++) {
      if (spans[i][0] < spans[i - 1][1]) fail("ZIP entry ch\u1ed3ng l\u1ea5n.");
    }

    const U_ERR = "XML UTF-8 l\u1ed7i: ";
    const Q_ERR = "XML v\u01b0\u1ee3t gi\u1edbi h\u1ea1n an to\u00e0n.";
    const X_ERR = "XML l\u1ed7i: ";
    const decU = (dec, buf, nm, opt, onErr) => {
      try { return opt ? dec.decode(buf, opt) : dec.decode(buf); } catch { if (onErr) onErr(); fail(U_ERR + nm); }
    };
    const CL_ORD = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
    const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
    const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
    const mkHuff = (lens, type, entryName) => {
      const cnt = new Uint16Array(16);
      let max = 0;
      for (let i = 0; i < lens.length; i++) {
        const l = lens[i];
        if (l > 15) fail("ZIP deflate l\u1ed7i: " + entryName);
        if (l) { cnt[l]++; if (l > max) max = l; }
      }
      if (!max) {
        if (type === 2) return { cnt, sym: [], max: 0 };
        fail("ZIP deflate l\u1ed7i: " + entryName);
      }
      let left = 1;
      for (let b = 1; b <= max; b++) {
        left = (left << 1) - cnt[b];
        if (left < 0) fail("ZIP deflate l\u1ed7i: " + entryName);
      }
      if (left > 0 && (type === 0 || max !== 1)) fail("ZIP deflate l\u1ed7i: " + entryName);
      if (type === 1 && !lens[256]) fail("ZIP deflate l\u1ed7i: " + entryName);
      const offs = new Uint16Array(16);
      for (let b = 1; b < max; b++) offs[b + 1] = offs[b] + cnt[b];
      const sym = new Uint16Array(lens.length);
      for (let s = 0; s < lens.length; s++) if (lens[s]) sym[offs[lens[s]]++] = s;
      return { cnt, sym, max };
    };
    let fixLit = null;
    let fixDist = null;
    const verifyDeflateBoundary = (raw, expectedOut, entryName, fallback) => {
      let bp = 0, bb = 0, bc = 0, outLen = 0, bfinal = 0, extDist = false;
      const maxTot = fallback ? MAX_XLSX_TOTAL_XML_BYTES - totalXmlBytes : MAX_XML_BYTES;
      const win = fallback ? new Uint8Array(32768) : null;
      const fDec = fallback ? new TextDecoder("utf-8", { fatal: true }) : null;
      const fParts = fallback ? [] : null;
      let wp = 0, fCrc = 0xffffffff;
      const flushWin = (n) => {
        if (!n) return;
        const sl = win.subarray(0, n);
        fCrc = crcStep(fCrc, sl);
        fParts.push(decU(fDec, sl, entryName, { stream: true }, () => { fParts.length = 0; }));
        wp = 0;
      };
      const putByte = (b) => {
        win[wp++] = b;
        if (wp === 32768) flushWin(32768);
      };
      const trunc = () => fail("ZIP deflate c\u1eaft c\u1ee5t: " + entryName);
      const bad = () => fail("ZIP deflate l\u1ed7i: " + entryName);
      const take = (n) => {
        while (bc < n) {
          if (bp >= raw.length) trunc();
          bb |= raw[bp++] << bc;
          bc += 8;
        }
        const v = bb & ((1 << n) - 1);
        bb >>>= n;
        bc -= n;
        return v;
      };
      const decSym = (t) => {
        let code = 0, first = 0, idx = 0;
        for (let l = 1; l <= t.max; l++) {
          code |= take(1);
          const c = t.cnt[l];
          if (code - c < first) return t.sym[idx + (code - first)];
          idx += c;
          first = (first + c) << 1;
          code <<= 1;
        }
        bad();
      };
      while (!bfinal) {
        bfinal = take(1);
        const btype = take(2);
        if (btype === 3) bad();
        if (btype === 0) {
          bp -= bc >> 3;
          bb = 0;
          bc = 0;
          if (bp + 4 > raw.length) trunc();
          const len = raw[bp] | (raw[bp + 1] << 8);
          const nlen = raw[bp + 2] | (raw[bp + 3] << 8);
          bp += 4;
          if ((len ^ nlen) !== 0xffff) bad();
          if (bp + len > raw.length) trunc();
          outLen += len;
          if (outLen > MAX_XML_BYTES || outLen > maxTot) fail(Q_ERR);
          if (fallback) for (let i = 0; i < len; i++) putByte(raw[bp + i]);
          bp += len;
          continue;
        }
        let lTbl, dTbl;
        if (btype === 1) {
          if (!fixLit) {
            const fl = new Uint8Array(288);
            fl.fill(8, 0, 144);
            fl.fill(9, 144, 256);
            fl.fill(7, 256, 280);
            fl.fill(8, 280, 288);
            const fd = new Uint8Array(32).fill(5);
            fixLit = mkHuff(fl, 1, entryName);
            fixDist = mkHuff(fd, 2, entryName);
          }
          lTbl = fixLit;
          dTbl = fixDist;
        } else {
          const hlit = take(5) + 257;
          const hdist = take(5) + 1;
          const hclen = take(4) + 4;
          if (hlit > 286 || hdist > 32) bad();
          if (hdist > 30) extDist = true;
          const clLens = new Uint8Array(19);
          for (let i = 0; i < hclen; i++) clLens[CL_ORD[i]] = take(3);
          const clTbl = mkHuff(clLens, 0, entryName);
          const allLens = new Uint8Array(hlit + hdist);
          let idx = 0;
          while (idx < allLens.length) {
            const s = decSym(clTbl);
            if (s < 16) {
              allLens[idx++] = s;
            } else {
              let rep = 0, val = 0;
              if (s === 16) {
                if (!idx) bad();
                val = allLens[idx - 1];
                rep = 3 + take(2);
              } else if (s === 17) {
                rep = 3 + take(3);
              } else {
                rep = 11 + take(7);
              }
              if (idx + rep > allLens.length) bad();
              allLens.fill(val, idx, idx + rep);
              idx += rep;
            }
          }
          lTbl = mkHuff(allLens.subarray(0, hlit), 1, entryName);
          dTbl = mkHuff(allLens.subarray(hlit), 2, entryName);
        }
        while (true) {
          const s = decSym(lTbl);
          if (s < 256) {
            outLen++;
            if (outLen > MAX_XML_BYTES || outLen > maxTot) fail(Q_ERR);
            if (fallback) putByte(s);
          } else if (s === 256) {
            break;
          } else {
            if (s > 285) bad();
            const li = s - 257;
            const le = li >= 4 && li < 28 ? (li - 4) >> 2 : 0;
            const ml = LEN_BASE[li] + (le ? take(le) : 0);
            const ds = decSym(dTbl);
            if (ds > 29) bad();
            const de = ds >= 4 ? (ds - 2) >> 1 : 0;
            const dist = DIST_BASE[ds] + (de ? take(de) : 0);
            if (dist > outLen || dist > 32768) bad();
            outLen += ml;
            if (outLen > MAX_XML_BYTES || outLen > maxTot) fail(Q_ERR);
            if (fallback) for (let i = 0; i < ml; i++) putByte(win[(wp - dist) & 32767]);
          }
        }
      }
      const consumed = bp - (bc >> 3);
      if (consumed < raw.length) fail("ZIP deflate d\u01b0 d\u1eef li\u1ec7u (trailing bytes): " + entryName);
      if (outLen !== expectedOut) bad();
      if (!fallback) return null;
      if (!extDist) bad();
      flushWin(wp);
      fParts.push(decU(fDec, undefined, entryName, 0, () => { fParts.length = 0; }));
      return { xml: fParts.join(""), crc: (fCrc ^ 0xffffffff) >>> 0, bytes: outLen };
    };

    let totalXmlBytes = 0;
    const readZipXml = async (entryName) => {
      const ent = zipIndex.get(entryName);
      if (!ent) return null;
      const [mth, crc, cs, us, dsOff] = ent;
      if (mth !== 0 && mth !== 8) fail("ZIP method kh\u00f4ng h\u1ed7 tr\u1ee3: " + mth);
      if (us > MAX_XML_BYTES || totalXmlBytes + us > MAX_XLSX_TOTAL_XML_BYTES) fail(Q_ERR);
      const raw = bytes.subarray(dsOff, dsOff + cs);
      if (mth === 0) {
        if (raw.length !== us || raw.length > MAX_XML_BYTES || totalXmlBytes + raw.length > MAX_XLSX_TOTAL_XML_BYTES) fail(Q_ERR);
        if (crcOf(raw) !== crc) fail("ZIP CRC32 sai: " + entryName);
        const s = decU(decFatal, raw, entryName);
        totalXmlBytes += raw.length;
        return s;
      }
      const startTotal = totalXmlBytes;
      const ds = new DecompressionStream("deflate-raw");
      const w = ds.writable.getWriter();
      const rd = ds.readable.getReader();
      let writeErr = null;
      const writeDone = w.write(raw).then(() => w.close()).catch((e) => { writeErr = e; });
      const sDec = new TextDecoder("utf-8", { fatal: true });
      const parts = [];
      let entryBytes = 0;
      let crcAcc = 0xffffffff;
      const abortStreams = async () => {
        parts.length = 0;
        await rd.cancel().catch(() => {});
        await w.abort().catch(() => {});
      };
      try {
        while (true) {
          const { value, done } = await rd.read();
          if (done) break;
          entryBytes += value.length;
          totalXmlBytes += value.length;
          if (entryBytes > MAX_XML_BYTES || totalXmlBytes > MAX_XLSX_TOTAL_XML_BYTES) {
            await abortStreams();
            fail(Q_ERR);
          }
          crcAcc = crcStep(crcAcc, value);
          try { parts.push(sDec.decode(value, { stream: true })); } catch { await abortStreams(); fail(U_ERR + entryName); }
        }
        try { parts.push(sDec.decode()); } catch { await abortStreams(); fail(U_ERR + entryName); }
        await writeDone;
        if (writeErr) throw writeErr;
      } catch (e) {
        await abortStreams();
        totalXmlBytes = startTotal;
        if (e && (e.message === "XLSX: " + Q_ERR || e.message.startsWith("XLSX: " + U_ERR))) throw e;
        const fb = verifyDeflateBoundary(raw, us, entryName, true);
        if (fb) {
          if (fb.crc !== crc) fail("ZIP CRC32 sai: " + entryName);
          totalXmlBytes += fb.bytes;
          return fb.xml;
        }
        fail("ZIP deflate l\u1ed7i: " + entryName);
      }
      try {
        verifyDeflateBoundary(raw, us, entryName);
      } catch (e) {
        parts.length = 0;
        throw e;
      }
      if (entryBytes !== us) {
        parts.length = 0;
        fail("ZIP deflate l\u1ed7i: " + entryName);
      }
      if (((crcAcc ^ 0xffffffff) >>> 0) !== crc) {
        parts.length = 0;
        fail("ZIP CRC32 sai: " + entryName);
      }
      return parts.join("");
    };

    const parser = new DOMParser();
    const OO = "http://schemas.openxmlformats.org/";
    const PO = "http://purl.oclc.org/ooxml/";
    const SNS = [OO + "spreadsheetml/2006/main", PO + "spreadsheetml/main"];
    const RPKG = [OO + "package/2006/relationships"];
    const byNs = (n, ns, t) => [...n.getElementsByTagNameNS(ns, t)];
    const checkXmlSafe = (xml, label) => {
      const xl = xml.length;
      let nodes = 0, depth = 0, p = 0;
      while (p < xl) {
        const lt = xml.indexOf("<", p);
        if (lt < 0) break;
        const c1 = xml[lt + 1];
        if (c1 === "!") {
          if (xml.startsWith("<!--", lt) || xml.startsWith("<![CDATA[", lt)) {
            const isC = xml[lt + 2] === "-";
            const ce = xml.indexOf(isC ? "-->" : "]]>", lt + (isC ? 4 : 9));
            if (ce < 0) fail(X_ERR + label);
            p = ce + 3;
            continue;
          }
          if (/^<!\s*(?:DOCTYPE|ENTITY|ATTLIST|NOTATION)\b/i.test(xml.slice(lt, lt + 24))) fail("XML DTD: " + label);
          p = lt + 2;
          continue;
        }
        if (c1 === "?") {
          const pe = xml.indexOf("?>", lt + 2);
          if (pe < 0) fail(X_ERR + label);
          p = pe + 2;
          continue;
        }
        let j = lt + 1, q = "", attrs = 0;
        while (j < xl) {
          const ch = xml[j++];
          if (q) { if (ch === q) q = ""; }
          else if (ch === '"' || ch === "'") { q = ch; if (++attrs > 128) fail(Q_ERR); }
          else if (ch === ">") break;
        }
        if (q || xml[j - 1] !== ">") fail(X_ERR + label);
        if (c1 === "/") {
          if (--depth < 0) fail(X_ERR + label);
        } else if (++nodes > 500000 || (xml[j - 2] !== "/" && ++depth > 64)) fail(Q_ERR);
        p = j;
      }
      if (depth) fail(X_ERR + label);
    };
    const parseXmlStrict = (xml, label, expRoot, expNs) => {
      checkXmlSafe(xml, label);
      const d = parser.parseFromString(xml, "application/xml");
      if (d.getElementsByTagName("parsererror").length || byTag(d, "parsererror").length) fail(X_ERR + label);
      const root = d.documentElement || (d.children && d.children[0]) || null;
      if (!root || root.localName !== expRoot || (root.namespaceURI !== null && !expNs.includes(root.namespaceURI))) fail("XML ns/root: " + label);
      return { doc: d, ns: root.namespaceURI };
    };

    // XLSX-03: Resolve target worksheet via xl/workbook.xml + xl/_rels/workbook.xml.rels
    const WB = "xl/workbook.xml";
    const RELS = "xl/_rels/workbook.xml.rels";
    const SS = "xl/sharedStrings.xml";
    const wbXml = await readZipXml(WB);
    if (!wbXml) fail("Thi\u1ebfu " + WB);
    const relsXml = await readZipXml(RELS);
    if (!relsXml) fail("Thi\u1ebfu " + RELS);
    const wbP = parseXmlStrict(wbXml, WB, "workbook", SNS);
    const sheets = byNs(wbP.doc, wbP.ns, "sheet");
    if (!sheets.length) fail("Kh\u00f4ng c\u00f3 worksheet.");
    const targetSheet = sheets.find((s) => !/^(very)?hidden$/i.test(getA(s, "state"))) || sheets[0];
    const RNS1 = OO + "officeDocument/2006/relationships";
    const RNS2 = PO + "officeDocument/relationships";
    let rid = "";
    if (targetSheet.attributes) {
      for (const a of targetSheet.attributes) {
        if (a.localName === "id" && (a.namespaceURI === RNS1 || a.namespaceURI === RNS2 || a.name === "r:id")) {
          rid = (a.value || "").trim();
          break;
        }
      }
    }
    if (!rid && targetSheet.getAttributeNS) {
      rid = (targetSheet.getAttributeNS(RNS1, "id") || targetSheet.getAttributeNS(RNS2, "id") || "").trim();
    }
    if (!rid) fail("Sheet thi\u1ebfu r:id.");

    const relP = parseXmlStrict(relsXml, RELS, "Relationships", RPKG);
    const relMatches = byNs(relP.doc, relP.ns, "Relationship").filter((r) => getA(r, "Id") === rid);
    if (relMatches.length > 1) fail("Relationship tr\u00f9ng: " + rid);
    const relEl = relMatches[0];
    if (!relEl) fail("Thi\u1ebfu relationship: " + rid);
    if (getA(relEl, "TargetMode").toLowerCase() === "external") fail("External target.");
    const rawTarget = getA(relEl, "Target");
    if (!rawTarget || /^[a-z][a-z0-9+.-]*:/i.test(rawTarget) || rawTarget.includes("\\") || rawTarget.includes("\0")) {
      fail("Target kh\u00f4ng h\u1ee3p l\u1ec7.");
    }
    const normSegs = [];
    for (const seg of (rawTarget.startsWith("/") ? rawTarget.slice(1) : "xl/" + rawTarget).split("/")) {
      if (!seg || seg === ".") continue;
      if (seg === "..") fail("Path traversal (..).");
      normSegs.push(seg);
    }
    const shKey = normSegs.join("/");
    if (!shKey.startsWith("xl/") || !/\.xml$/i.test(shKey) || shKey === WB || shKey === SS || !zipIndex.has(shKey)) {
      fail("Thi\u1ebfu worksheet \u0111\u00edch: " + (shKey || rawTarget));
    }

    // Read both XML payloads before DOM parsing so aggregate 24 MiB quota fails fast
    const shXml = await readZipXml(shKey);
    const hasSs = zipIndex.has(SS);
    const ssXml = hasSs ? await readZipXml(SS) : null;
    const shP = parseXmlStrict(shXml, shKey, "worksheet", SNS);
    const shNs = shP.ns;
    if (byNs(shP.doc, shNs, "sheetData").length !== 1) fail(X_ERR + shKey);
    const shared = [];
    if (hasSs) {
      const ssP = parseXmlStrict(ssXml, SS, "sst", SNS);
      const siEls = byNs(ssP.doc, ssP.ns, "si");
      if (siEls.length > MAX_XLSX_CELLS) fail(Q_ERR);
      for (const si of siEls) shared.push(byNs(si, ssP.ns, "t").map((t) => t.textContent || "").join(""));
    }

    // XLSX-01 & XLSX-02: Enforce row & total cell quotas before building matrix
    const xmlRows = byNs(shP.doc, shNs, "row");
    if (xmlRows.length > MAX_XLSX_ROWS) fail("V\u01b0\u1ee3t " + MAX_XLSX_ROWS + " d\u00f2ng (" + xmlRows.length + ").");
    const totalCells = byNs(shP.doc, shNs, "c").length;
    if (totalCells > MAX_XLSX_CELLS) fail("V\u01b0\u1ee3t " + MAX_XLSX_CELLS + " \u00f4 (" + totalCells + ").");

    const parseRef = (ref) => {
      const m = String(ref || "").match(/^([A-Z]{1,3})([1-9]\d*)$/i);
      if (!m) return null;
      let n = 0;
      for (const ch of m[1].toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
      const row = Number(m[2]);
      return n > 0 && n <= MAX_XLSX_COLS && Number.isSafeInteger(row) ? [n - 1, row] : null;
    };
    const EXCEL_ERR_RX = /^#(NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|GETTING_DATA|SPILL!|CALC!|FIELD!|BLOCKED!|CONNECT!|EXTERNAL!|UNKNOWN!)$/;
    const matrix = [];
    const seenRows = new Set();
    let maxCols = 0;
    let seenCells = 0;
    for (let rIdx = 0; rIdx < xmlRows.length; rIdx++) {
      const xr = xmlRows[rIdx];
      const rawRn = getA(xr, "r");
      let rn = 0;
      if (rawRn) {
        if (!/^[1-9]\d*$/.test(rawRn) || !Number.isSafeInteger(rn = Number(rawRn)) || seenRows.has(rn)) fail("D\u00f2ng XML: " + rawRn);
        seenRows.add(rn);
      }
      const rowArr = [];
      const seenCols = new Set();
      for (const c of byNs(xr, shNs, "c")) {
        if (++seenCells > MAX_XLSX_CELLS) fail("V\u01b0\u1ee3t " + MAX_XLSX_CELLS + " \u00f4.");
        const rawRef = getA(c, "r");
        const ce = "\u00d4 " + (rawRef || ("R" + (rawRn || (rIdx + 1)))) + " ";
        const rc = parseRef(rawRef);
        if (!rc || (rn && rc[1] !== rn) || seenCols.has(rc[0])) fail(ce + "ref");
        const idx = rc[0];
        seenCols.add(idx);
        const t = getA(c, "t");
        const fEls = byNs(c, shNs, "f");
        const vEls = byNs(c, shNs, "v");
        if (fEls.length > 1 || vEls.length > 1) fail(ce + "XML");
        const fEl = fEls[0];
        const vEl = vEls[0];
        const rawV = vEl ? (vEl.textContent || "").trim() : "";
        // XLSX-04: Reject Excel error cells
        if (t === "e") fail(ce + "l\u1ed7i Excel (" + (rawV || "#ERROR!") + ").");
        // XLSX-05: Reject formula missing cached <v> (distinguish <v/> empty from missing <v>)
        if (fEl && !vEl) fail(ce + "c\u00f4ng th\u1ee9c thi\u1ebfu <v>.");
        let val = "";
        if (t === "inlineStr") {
          const isEl = !fEl && !vEl && byNs(c, shNs, "is")[0];
          if (!isEl) fail(ce + "inlineStr");
          val = byNs(isEl, shNs, "t").map((el) => el.textContent || "").join("");
        } else if (t === "s") {
          const si = !fEl && hasSs && vEl && /^\d+$/.test(rawV) ? Number(rawV) : -1;
          if (!Number.isSafeInteger(si) || si < 0 || si >= shared.length) fail(ce + "sharedString");
          val = shared[si];
        } else if (t === "b") {
          if (vEl && rawV !== "1" && rawV !== "0") fail(ce + "bool");
          val = vEl ? (rawV === "1" ? "TRUE" : "FALSE") : "";
        } else if (t === "" || t === "n" || t === "str" || t === "d") {
          // XLSX-06: Preserve raw XML numeric/string values without premature toFixed(2)
          val = vEl ? vEl.textContent || "" : "";
        } else {
          fail(ce + "type: " + t);
        }
        const trimmed = String(val).trim();
        if (EXCEL_ERR_RX.test(trimmed)) fail(ce + "l\u1ed7i Excel (" + trimmed + ").");
        rowArr[idx] = trimmed;
        if (idx + 1 > maxCols) maxCols = idx + 1;
      }
      if (rowArr.some((x) => x !== undefined && x !== "")) matrix.push(rowArr);
    }
    if (seenCells !== totalCells) fail(X_ERR + shKey);
    matrix.forEach((r) => {
      for (let i = 0; i < maxCols; i++) if (r[i] === undefined) r[i] = "";
    });
    return { matrix, maxCols };
  };

  try {
    if (location.origin !== ALLOWED_ORIGIN) {
      const wm = mkModal("Ch\u1ec9 h\u1ed7 tr\u1ee3 tr\u00ean c\u1ed5ng Gi\u1ea3ng vi\u00ean UMS", 580);
      wm.showFooter();
      wm.body.append(
        mkCls(
          "div",
          "tdy-note tdy-note-warn",
          "Trang hi\u1ec7n t\u1ea1i (" + location.origin + ") kh\u00f4ng ph\u1ea3i c\u1ed5ng UMS (" + ALLOWED_ORIGIN + "). B\u1ea5m n\u00fat b\u00ean d\u01b0\u1edbi \u0111\u1ec3 m\u1edf th\u1eb3ng c\u1ed5ng UMS."
        )
      );
      const wBtns = mkCls("div", "tdy-row");
      wBtns.style.justifyContent = "flex-end";
      wBtns.append(
        mkBtn("", "\u0110\u00f3ng", () => wm.close(false)),
        mkBtn("tdy-btn-primary", "M\u1edf c\u1ed5ng UMS \u2192", () => {
          window.open(ALLOWED_ORIGIN + "/giangvien/Teaching/CourseList", "_blank", "noopener,noreferrer");
          wm.close(true);
        })
      );
      wm.footer.append(wBtns);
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
        const { res: dRes, chk: dChk } = await fetchWithTimeout("/giangvien/Course/Details/" + enc + "/", { credentials: "include" }, 20000, false);
        if (!dChk.ok) throw new Error(dChk.message);
        if (dRes.url && !dRes.url.includes("/Course/Details/")) {
          throw new Error("Kh\u00f4ng m\u1edf \u0111\u01b0\u1ee3c chi ti\u1ebft l\u1edbp HP (b\u1ecb chuy\u1ec3n h\u01b0\u1edbng)");
        }

        const { res: mRes, text: mHtml, chk: mChk } = await fetchWithTimeout("/giangvien/Teaching/MiddleCourseMark/" + enc + "/", { credentials: "include" }, 20000, false);
        if (!mChk.ok) throw new Error(mChk.message);
        if (mRes.url && !/\/Teaching\/MiddleCourseMark/i.test(mRes.url)) {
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
      const semBar = mkSemesterSwitcher();
      if (semBar) semBar.style.display = "none";
      const m = mkModal(
        __TDY_ENABLE_DEPT_SYNC__
          ? "Nh\u1eadp h\u1ec7 s\u1ed1 " + HS_ALLOWED_TEXT + " (t\u1ed1i \u0111a 5 c\u1ed9t) ho\u1eb7c d\u00f9ng \u0110\u1ed3ng b\u1ed9 B\u1ed9 m\u00f4n."
          : "Xem tr\u1ea1ng th\u00e1i l\u1edbp, c\u00e0i h\u1ec7 s\u1ed1 QTHT ho\u1eb7c b\u1ea5m Nh\u1eadp \u2192 \u0111\u1ec3 v\u00e0o nh\u1eadp \u0111i\u1ec3m.",
        1020,
        semBar
          ? {
              onSemClick: () => {
                semBar.style.display = semBar.style.display === "none" ? "flex" : "none";
              },
            }
          : {}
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
            " \u00b7 B\u1ea5m Nh\u1eadp \u2192 \u1edf t\u1eebng l\u1edbp \u0111\u1ec3 v\u00e0o nh\u1eadp \u0111i\u1ec3m.";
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
        const r = ce("input");
        r.type = "radio";
        r.name = "tdy_hs_mode";
        r.value = val;
        r.checked = val === currentMode;
        r.onchange = () => {
          currentMode = val;
          syncAllStates();
        };
        l.append(r, tn(lbl));
        modeBox.append(l);
      });

      // Top Filter Pills + Department Sync Bar (Variant C — stripped in Bookmarklet via AST flag)
      let c1Filter = "all";
      let syncBar = null, pillAll = null, pillUnset = null, pillSet = null;
      let bExpTsv = null, bExpZalo = null, bImpToggle = null, syncMsg = null, impBox = null, impTa = null, bImpApply = null, bImpCancel = null;
      let allExpanded = false, syncExpAllBtn = null;
      if (__TDY_ENABLE_DEPT_SYNC__) {
        syncBar = mkCls("div", "tdy-panel");
        const toolbarTop = mkCls("div", "tdy-between");
        const filterPills = mkCls("div", "tdy-pills");
        const mkFilterPill = (key, label) => {
          const b = mkCls("button", "tdy-pill" + (key === "all" ? " is-active" : ""), label);
          b.type = "button";
          b.dataset.f = key;
          b.onclick = () => {
            c1Filter = key;
            [...filterPills.children].forEach((el) => el.classList.toggle("is-active", el.dataset.f === key));
            syncAllStates();
          };
          return b;
        };
        pillAll = mkFilterPill("all", "T\u1ea5t c\u1ea3");
        pillUnset = mkFilterPill("unset", "Ch\u01b0a c\u00e0i");
        pillSet = mkFilterPill("set", "\u0110\u00e3 c\u00e0i");
        filterPills.append(pillAll, pillUnset, pillSet);
        const syncTop = mkCls("div", "tdy-row");
        syncTop.style.gap = "6px";
        allExpanded = list.length <= 4;
        syncExpAllBtn = () => {
          bExpAll.textContent = allExpanded ? "Thu g\u1ecdn t\u1ea5t c\u1ea3" : "M\u1edf t\u1ea5t c\u1ea3";
        };
        const bExpAll = mkBtn("tdy-btn-sm", "", () => {
          allExpanded = !allExpanded;
          syncExpAllBtn();
          inputs.forEach((it) => it.setExpanded && it.setExpanded(allExpanded));
        });
        syncExpAllBtn();
        bExpTsv = mkBtn("tdy-btn-sm", "Copy Excel");
        bExpZalo = mkBtn("tdy-btn-sm", "Copy Zalo");
        bImpToggle = mkBtn("tdy-btn-sm", "D\u00e1n quy \u0111\u1ecbnh chung");
        syncTop.append(bExpAll, bExpTsv, bExpZalo, bImpToggle);
        toolbarTop.append(filterPills, syncTop);
        syncMsg = mkEl("div", "font-size:12px;margin-top:6px;color:#0b5d56;display:none");
        impBox = mkEl("div", "margin-top:8px;display:none");
        impTa = mkCls("textarea", "tdy-ta");
        impTa.style.height = "92px";
        impTa.placeholder = "D\u00e1n b\u1ea3ng Excel (TSV), Zalo (|), ho\u1eb7c d\u1ea1ng M\u00e3M\u00f4n=1,2 ho\u1eb7c M\u00e3M\u00f4n;1,2...";
        const impBtnRow = mkCls("div", "tdy-row");
        impBtnRow.style.marginTop = "6px";
        bImpApply = mkBtn("tdy-btn-sm tdy-btn-success", "\u0110i\u1ec1n theo M\u00e3 m\u00f4n");
        bImpCancel = mkBtn("tdy-btn-sm", "\u1ea8n");
        impBtnRow.append(bImpApply, bImpCancel);
        impBox.append(impTa, impBtnRow);
        syncBar.append(toolbarTop, syncMsg, impBox);
      }

      const showSyncMsg = (txt, isErr) => {
        if (__TDY_ENABLE_DEPT_SYNC__ && syncMsg) {
          syncMsg.style.display = "block";
          syncMsg.style.color = isErr ? "#b91c1c" : "#0b5d56";
          syncMsg.textContent = txt;
        } else {
          appendLog(txt);
        }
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
          willSkip = 0;
        for (const it of inputs) {
          const parsed = parseHsStrict(it.inp.value);
          const targetNums = parsed.ok && !parsed.skip ? parsed.nums : null;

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

            const hasHs = !cls.err && cls.cur && cls.cur.some((v) => v > 0);
            cls.cfgSpan.textContent = cls.err
              ? "L\u1ed7i"
              : hasHs
                ? cls.cur.filter((v) => v > 0).join(",")
                : "Ch\u01b0a c\u00e0i";
            if (targetNums) {
              cls.badge.textContent = ev.badge;
              cls.badge.className = "tdy-badge " + ev.cls;
            } else if (cls.err) {
              cls.badge.textContent = "L\u1ed7i \u0111\u1ecdc";
              cls.badge.className = "tdy-badge tdy-b-err";
            } else if (!hasHs) {
              cls.badge.textContent = "Ch\u01b0a c\u00e0i HS";
              cls.badge.className = "tdy-badge tdy-b-warn";
            } else if (cls.scoreStatus === "yes") {
              cls.badge.textContent = "\u0110\u00e3 c\u00f3 \u0111i\u1ec3m";
              cls.badge.className = "tdy-badge tdy-b-ok";
            } else if (cls.scoreStatus === "unknown") {
              cls.badge.textContent = "Ch\u01b0a r\u00f5 \u0111i\u1ec3m";
              cls.badge.className = "tdy-badge tdy-b-warn";
            } else {
              cls.badge.textContent = "Ch\u01b0a c\u00f3 \u0111i\u1ec3m";
              cls.badge.className = "tdy-badge tdy-b-neu";
            }
            if (cls.bGo) {
              cls.bGo.className = "tdy-btn tdy-btn-sm" + (hasHs ? " tdy-btn-primary" : "");
            }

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
          if (it.chips) {
            const normVal = it.inp.value.replace(/\s+/g, "");
            it.chips.forEach(({ btn, val }) => btn.classList.toggle("tdy-chip-on", normVal === val));
          }
          if (it.card) {
            const showCard = c1Filter === "all" || (c1Filter === "unset" ? unsetC > 0 : setC > 0);
            it.card.style.display = showCard ? "" : "none";
          }
        }
        const totalAll = allCls.length;
        const totalSet = allCls.filter((c) => !c.err && c.cur && c.cur.some((v) => v > 0)).length;
        const totalUnset = allCls.filter((c) => !c.err && c.cur && !c.cur.some((v) => v > 0)).length;
        if (__TDY_ENABLE_DEPT_SYNC__) {
          pillAll.textContent = "T\u1ea5t c\u1ea3 (" + totalAll + ")";
          pillUnset.textContent = "Ch\u01b0a c\u00e0i (" + totalUnset + ")";
          pillSet.textContent = "\u0110\u00e3 c\u00e0i (" + totalSet + ")";
        }
        footerCount.textContent = "S\u1ebd \u0111\u1ed5i: " + willChange + " l\u1edbp \u00b7 B\u1ecf qua: " + willSkip;
        if (typeof bRun !== "undefined" && !isBusy) {
          bRun.textContent = "\u00c1p d\u1ee5ng h\u1ec7 s\u1ed1" + (willChange > 0 ? " (" + willChange + " l\u1edbp)" : "");
        }
      };

      list.forEach((g, idx) => {
        const card = mkCls("div", "tdy-panel");
        card.style.marginBottom = "0";
        const topRow = mkCls("div", "tdy-between");
        const titleEl = mkEl("div", "font-weight:700;font-size:13px;line-height:1.3;font-family:inherit;color:#0f172a", (idx + 1) + ". " + g.subjectName + " (" + g.subjectCode + ")");
        const topBtns = mkCls("div", "tdy-row");
        topBtns.style.gap = "5px";
        const bToggleCls = mkBtn("tdy-btn-xs", "\u25b6 Xem " + g.classes.length + " l\u1edbp");
        const bResetSub = mkBtn("tdy-btn-xs", "\u0110\u1eb7t l\u1ea1i 0");
        bResetSub.style.cssText = "border-color:#fca5a5;color:#b91c1c;background:#fff";
        topBtns.append(bToggleCls, bResetSub);
        topRow.append(titleEl, topBtns);

        const subSummary = mkEl("div", "font-size:12px;margin-top:3px;color:#475569");
        let expanded = list.length <= 4;
        bToggleCls.textContent = (expanded ? "\u25bc \u1ea8n " : "\u25b6 Xem ") + g.classes.length + " l\u1edbp";
        const clsList = mkCls("div", "tdy-tbl-wrap");
        clsList.style.cssText = "margin-top:8px;max-height:190px;display:" + (expanded ? "block" : "none");
        const cTbl = mkCls("table", "tdy-tbl");
        const cHead = ce("thead");
        const cHTr = ce("tr");
        const thChk = mkCls("th", "", "Ch\u1ecdn");
        thChk.style.width = "48px";
        const thAct = mkCls("th", "", "Thao t\u00e1c");
        thAct.style.textAlign = "right";
        cHTr.append(thChk, mkCls("th", "", "M\u00e3 l\u1edbp HP"), mkCls("th", "", "H\u1ec7 s\u1ed1"), mkCls("th", "", "Tr\u1ea1ng th\u00e1i"), thAct);
        cHead.append(cHTr);
        const cBody = ce("tbody");
        g.classes.forEach((cls) => {
          const tr = ce("tr");
          const tdC = ce("td");
          tdC.style.textAlign = "center";
          const chk = ce("input");
          chk.type = "checkbox";
          chk.checked = !cls.err;
          chk.style.accentColor = "#0b5d56";
          chk.onchange = syncAllStates;
          tdC.append(chk);
          const tdCode = mkCls("td", "tdy-mono", cls.code);
          tdCode.style.cssText = "font-weight:700;color:#0b5d56";
          const tdCfg = mkCls("td", "tdy-mono");
          tdCfg.style.cssText = "color:#475569;font-size:11.5px";
          const tdSt = ce("td");
          const badge = mkCls("span", "tdy-badge tdy-b-neu");
          tdSt.append(badge);
          cls.chk = chk;
          cls.badge = badge;
          cls.cfgSpan = tdCfg;
          const tdGo = ce("td");
          tdGo.style.textAlign = "right";
          const bGo = mkBtn("tdy-btn-sm", "Nh\u1eadp \u2192", async () => {
            bGo.disabled = true;
            bGo.textContent = "...";
            const enc = encodeURIComponent(cls.code);
            try { await fetchWithTimeout("/giangvien/Course/Details/" + enc + "/", { credentials: "include" }); } catch (_) {}
            location.href = "/giangvien/Teaching/MiddleCourseMarkInput/" + enc + "/";
          });
          cls.bGo = bGo;
          cls.tdC = tdC;
          tdGo.append(bGo);
          tr.append(tdC, tdCode, tdCfg, tdSt, tdGo);
          cBody.append(tr);
        });
        cTbl.append(cHead, cBody);
        clsList.append(cTbl);

        const setExpanded = (v) => {
          expanded = v;
          clsList.style.display = expanded ? "block" : "none";
          bToggleCls.textContent = (expanded ? "\u25bc \u1ea8n " : "\u25b6 Xem ") + g.classes.length + " l\u1edbp";
        };
        bToggleCls.onclick = () => {
          setExpanded(!expanded);
          if (__TDY_ENABLE_DEPT_SYNC__) {
            allExpanded = inputs.every((it) => it.isExpanded());
            syncExpAllBtn && syncExpAllBtn();
          }
        };

        const inp = mkCls("input", "tdy-inp tdy-mono");
        inp.style.cssText = "width:175px";
        inp.placeholder = "VD: 1,1,2";
        inp.oninput = syncAllStates;

        const chipRow = mkCls("div", "tdy-row");
        chipRow.style.cssText = "gap:5px;margin-top:8px";
        chipRow.append(mkEl("span", "font-size:11.5px;color:#475569", "H\u1ec7 s\u1ed1:"));
        const chips = [];
        ["1,2", "1,1,2", "1,1,1,2", "1,2,2"].forEach((preset) => {
          const ch = mkBtn("tdy-btn-xs tdy-mono", preset, () => {
            inp.value = preset;
            syncAllStates();
          });
          ch.style.color = "#0b5d56";
          chips.push({ btn: ch, val: preset });
          chipRow.append(ch);
        });
        chipRow.append(inp);
        if (Object.prototype.hasOwnProperty.call(historyMap, g.subjectCode)) {
          const hVal = historyMap[g.subjectCode];
          if (parseHsStrict(hVal).ok && !parseHsStrict(hVal).skip) {
            const chLast = mkBtn("tdy-btn-xs", "L\u1ea7n tr\u01b0\u1edbc: " + hVal, () => {
              inp.value = hVal;
              syncAllStates();
            });
            chLast.style.cssText = "border-color:#99f6e4;background:#f0fdfa;color:#0b5d56;font-weight:700";
            chipRow.append(chLast);
          }
        }

        const hint = mkEl("div", "font-size:12px;margin-top:5px");

        // Dedicated Reset 0 button (works regardless of only_unset mode, still protects scored/unknown unless overwrite_all)
        const resetConfirmBox = mkCls("div", "tdy-note tdy-note-err");
        resetConfirmBox.style.cssText = "display:none;margin:8px 0 0";
        const rcTxt = mkEl("div", "margin-bottom:6px;font-weight:700");
        const bRcDo = mkBtn("tdy-btn-sm tdy-btn-danger", "X\u00e1c nh\u1eadn x\u00f3a h\u1ec7 s\u1ed1");
        bRcDo.style.marginRight = "6px";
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
                const { chk: dChk } = await fetchWithTimeout("/giangvien/Course/Details/" + enc + "/", { credentials: "include" }, 20000, false);
                if (!dChk.ok) throw new Error(dChk.message);
                const fd = new URLSearchParams();
                for (let k = 1; k <= 5; k++) fd.set("hsDiemKT" + k, "0");
                const { chk: pChk } = await fetchWithTimeout("/giangvien/Teaching/SaveMiddleCoureMarkConfig/" + enc + "/", {
                  method: "POST",
                  credentials: "include",
                  headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
                  body: fd.toString(),
                }, 20000, true);
                if (pChk.ok) {
                  cls.cur = [0, 0, 0, 0, 0];
                  appendLog("\u2705 RESET " + cls.code + ": [" + before + "] \u2192 [0,0,0,0,0]");
                } else {
                  appendLog("\u274c L\u1ed6I RESET " + cls.code + ": " + pChk.message);
                  if (pChk.kind === "session_expired") break;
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

        card.append(topRow, subSummary, chipRow, hint, resetConfirmBox, clsList);
        formWrap.append(card);
        inputs.push({ group: g, inp, hint, subSummary, card, chips, setExpanded, isExpanded: () => expanded, chipRow, bResetSub, thChk, clsList });
      });

      if (__TDY_ENABLE_DEPT_SYNC__) {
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

      }

      // Sticky Footer
      const confirmLbl = mkCls("label", "tdy-chk-lbl");
      confirmLbl.style.cssText = "font-weight:700;margin:0 0 8px";
      const confirmChk = ce("input");
      confirmChk.type = "checkbox";
      confirmLbl.append(confirmChk, tn("X\u00e1c nh\u1eadn thay \u0111\u1ed5i h\u1ec7 s\u1ed1 \u0111i\u1ec3m QTHT"));

      const footBar = mkCls("div", "tdy-between");
      const footBtns = mkCls("div", "tdy-row");
      footBtns.style.gap = "6px";
      const bRun = mkBtn("tdy-btn-primary", "\u00c1p d\u1ee5ng h\u1ec7 s\u1ed1");
      const bStopRun = mkBtn("tdy-btn-warn", "D\u1eebng");
      bStopRun.style.display = "none";
      const bRescan = mkBtn("tdy-btn-success", "Qu\u00e9t l\u1ea1i x\u00e1c minh");
      bRescan.style.display = "none";
      const bCopyLog = mkBtn("", "Copy log");
      bCopyLog.style.display = "none";
      const bClose = mkBtn("", "\u0110\u00f3ng", () => m.close(false));
      footBtns.append(bClose, bCopyLog, bRescan, bStopRun, bRun);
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
                const { res: dRes, chk: dChk } = await fetchWithTimeout("/giangvien/Course/Details/" + enc + "/", { credentials: "include" }, 20000, false);
                if (!dChk.ok) throw new Error(dChk.message);
                if (dRes.url && !dRes.url.includes("/Course/Details/")) {
                  throw new Error("Kh\u00f4ng m\u1edf \u0111\u01b0\u1ee3c chi ti\u1ebft l\u1edbp HP");
                }
                const fd = new URLSearchParams();
                for (let k = 1; k <= 5; k++) fd.set("hsDiemKT" + k, String(t.nums[k - 1]));
                const { chk: pChk } = await fetchWithTimeout("/giangvien/Teaching/SaveMiddleCoureMarkConfig/" + enc + "/", {
                  method: "POST",
                  credentials: "include",
                  headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
                  body: fd.toString(),
                }, 20000, true);
                if (pChk.ok) {
                  cls.cur = t.nums.slice();
                  newHist[t.group.subjectCode] = fmtHsCsv(t.nums);
                  appendLog("\u2705 OK " + cls.code + ": [" + before + "] \u2192 [" + t.nums.join(",") + "]");
                  ok++;
                } else {
                  appendLog("\u274c L\u1ed6I " + cls.code + ": " + pChk.message);
                  fail++;
                  if (pChk.kind === "session_expired") break outer;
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

      const allConfigured = allCls.length > 0 && allCls.every((c) => !c.err && c.cur && c.cur.some((v) => v > 0));
      let editWeightsMode = !allConfigured;
      const bEditWeights = mkBtn("tdy-btn-sm", "");
      const applyEditWeightsMode = () => {
        modeBox.style.display = editWeightsMode ? "block" : "none";
        confirmLbl.style.display = editWeightsMode ? "flex" : "none";
        footerCount.style.display = editWeightsMode ? "inline" : "none";
        bRun.style.display = editWeightsMode ? "inline-flex" : "none";
        bEditWeights.textContent = editWeightsMode ? "\u2715 \u1ea8n s\u1eeda h\u1ec7 s\u1ed1" : "\u2699 S\u1eeda / \u0110\u1eb7t l\u1ea1i h\u1ec7 s\u1ed1";
        inputs.forEach((it) => {
          it.chipRow.style.display = editWeightsMode ? "flex" : "none";
          it.bResetSub.style.display = editWeightsMode ? "inline-flex" : "none";
          it.thChk.style.display = editWeightsMode ? "" : "none";
          it.clsList.style.maxHeight = editWeightsMode ? "210px" : "380px";
          it.group.classes.forEach((c) => { if (c.tdC) c.tdC.style.display = editWeightsMode ? "" : "none"; });
        });
      };
      bEditWeights.onclick = () => { editWeightsMode = !editWeightsMode; applyEditWeightsMode(); };
      footBar.insertBefore(bEditWeights, footBar.firstChild);
      applyEditWeightsMode();

      if (semBar) m.body.append(semBar);
      if (__TDY_ENABLE_DEPT_SYNC__) m.body.append(banner, rescanBar, modeBox, syncBar, formWrap, logBox);
      else m.body.append(banner, rescanBar, modeBox, formWrap, logBox);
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

      const domModel = buildUmsDomModel(form, normMsvKey);
      if (!domModel.ok) {
        alert(TITLE + "\n\n" + domModel.error);
        return;
      }
      const rows = domModel.rows;
      const msvMap = domModel.msvMap;

      const mClsCode = path.match(/\/MiddleCourseMarkInput\/([^/?#]+)/i);
      const clsCodeLbl = mClsCode ? decodeURIComponent(mClsCode[1]).trim() : "";
      const pm = mkModal(
        (clsCodeLbl ? "L\u1edbp " + clsCodeLbl + " \u00b7 " : "") +
          "\u0110ang m\u1edf: " +
          colLabel(curCol) +
          " \u00b7 C\u1ed9t b\u1eadt: " +
          colList.map(colLabel).join(", ") +
          " \u00b7 " +
          rows.length +
          " SV" +
          (startRowIdx > 0 ? " \u00b7 T\u1eeb SV " + (startRowIdx + 1) : ""),
        820
      );
      pm.showFooter();
      const dropZone = mkCls("div", "tdy-dz");
      const dzBadge = mkCls("span", "tdy-dz-badge", "Khuy\u00ean d\u00f9ng \u00b7 Nhanh & ch\u00ednh x\u00e1c 1:1");
      const dzTitle = mkEl("div", "font:inherit;font-weight:700;font-size:13.5px;line-height:1.3;color:#0f172a", "K\u00e9o th\u1ea3 t\u1ec7p Excel (.xlsx) t\u1eeb UMS");
      const dzSub = mkEl("div", "font-size:12px;color:#475569;margin:4px 0 12px", "H\u1ed7 tr\u1ee3 tr\u1ef1c ti\u1ebfp DSSV_*.xlsx \u00b7 t\u1ef1 nh\u1eadn di\u1ec7n MSSV & KT1\u2013KT5");
      const dzBtn = mkBtn("tdy-btn-sm tdy-btn-primary", "Ch\u1ecdn t\u1ec7p .xlsx t\u1eeb m\u00e1y");
      const fileInp = mkEl("input", "display:none");
      fileInp.type = "file";
      fileInp.accept = ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      dropZone.append(mkUploadSvg(), dzBadge, dzTitle, dzSub, dzBtn, fileInp);
      dropZone.onclick = (ev) => {
        if (ev.target !== fileInp) fileInp.click();
      };
      dropZone.ondragover = (ev) => { ev.preventDefault(); dropZone.classList.add("is-over"); };
      dropZone.ondragleave = () => { dropZone.classList.remove("is-over"); };

      const pasteCard = mkCls("div", "tdy-panel");
      pasteCard.style.marginBottom = "0";
      const pHead = mkCls("div", "tdy-between");
      pHead.style.cssText = "border-bottom:1px solid #e2e8f0;padding-bottom:6px;margin-bottom:8px";
      const pTitle = mkEl("div", "font:inherit;font-weight:700;font-size:13.5px;line-height:1.3;color:#0f172a", "Ho\u1eb7c d\u00e1n t\u1eeb Excel / Google Sheets");
      pHead.append(pTitle, mkCls("span", "tdy-kbd", PASTE_KEY));
      const pTa = mkCls("textarea", "tdy-ta");
      pTa.style.height = "132px";
      pTa.placeholder = "D\u00e1n d\u1eef li\u1ec7u t\u1eeb Excel (" + PASTE_KEY + "), n\u00ean k\u00e8m d\u00f2ng ti\u00eau \u0111\u1ec1 MSSV v\u00e0 KT1\u2013KT5...";
      const pHints = mkCls("div", "tdy-hints");
      pHints.append(
        mkEl("div", "", "\u2713 Ch\u1eb7n c\u1ee9ng n\u1ebfu kh\u1edbp MSSV < 80%"),
        mkEl("div", "", "\u2713 T\u1ef1 l\u00e0m s\u1ea1ch sai s\u1ed1 th\u1eadp ph\u00e2n Excel")
      );
      const pErr = mkCls("div", "tdy-note tdy-note-err");
      pErr.style.cssText = "display:none;margin:8px 0 0";
      pasteCard.append(pHead, pTa, pHints, pErr);
      const inputGrid = mkCls("div", "tdy-grid-2");
      dropZone.style.marginBottom = "0";
      inputGrid.append(dropZone, pasteCard);
      pm.body.append(mkStepper(1), inputGrid);

      const pFoot = mkCls("div", "tdy-between");
      const pLeft = mkCls("div", "tdy-row");
      pLeft.style.gap = "10px";
      const bToList1 = mkBtn("", "\u2190 DS l\u1edbp", () => { location.href = "/giangvien/Teaching/CourseList"; });
      const pPriv = mkEl("div", "font-size:11.5px;color:#64748b", "X\u1eed l\u00fd 100% c\u1ee5c b\u1ed9");
      pLeft.append(bToList1, pPriv);
      const pBtns = mkCls("div", "tdy-row");
      const bCancelPaste = mkBtn("", "\u0110\u00f3ng", () => pm.close(false));
      const bNext = mkBtn("tdy-btn-primary", "Xem tr\u01b0\u1edbc \u2192");
      pBtns.append(bCancelPaste, bNext);
      pFoot.append(pLeft, pBtns);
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
        const { chk: dChk } = await fetchWithTimeout("/giangvien/Course/Details/" + encLop + "/", { credentials: "include" }, 20000, false);
        if (!dChk.ok) throw new Error(dChk.message);
        const { text: gHtml, chk: gChk } = await fetchWithTimeout(
          "/giangvien/Teaching/MiddleCourseMarkInput/" + encLop + "/?col=" + encodeURIComponent(colCode),
          { credentials: "include" },
          20000,
          false
        );
        if (!gChk.ok) throw new Error(gChk.message);
        const doc = new DOMParser().parseFromString(gHtml, "text/html");
        const f = doc.querySelector("#formDiemQTHT");
        const domCheck = extractUmsFormRows(f, normMsvKey);
        if (!domCheck.ok) throw new Error(domCheck.error);
        const map = new Map();
        domCheck.pairs.forEach(({ msv, dEl }) => {
          map.set(msv, { val: (dEl?.value || "").trim(), locked: Boolean(dEl && (dEl.disabled || dEl.readOnly)) });
        });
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
            bNext.textContent = "Xem tr\u01b0\u1edbc \u2192";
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
          (clsCodeLbl ? "L\u1edbp " + clsCodeLbl + " \u00b7 " : "") + (st.hasMsv
            ? "Kh\u1edbp MSSV: " + st.bestHits + "/" + st.matrix.length + " d\u00f2ng (c\u1ed9t " + (st.msvColIdx + 1) + ")"
            : "Theo th\u1ee9 t\u1ef1 t\u1eeb SV th\u1ee9 " + (startRowIdx + 1)),
          1040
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
        mapBar.style.padding = "9px 12px";
        const mapHdrRow = mkCls("div", "tdy-between");
        mapHdrRow.style.cssText = "border-bottom:1px solid #e2e8f0;padding-bottom:5px;margin-bottom:7px";
        const mapTitle = mkEl("div", "font-weight:700;font-size:13px;line-height:1.3;font-family:inherit;color:#0f172a", "Gh\u00e9p c\u1ed9t \u0111i\u1ec3m");
        const onlyEmptyLbl = mkCls("label", "tdy-chk-lbl");
        onlyEmptyLbl.style.margin = "0";
        onlyEmptyLbl.title = "Kh\u00f4ng ghi \u0111\u00e8 \u0111i\u1ec3m \u0111\u00e3 c\u00f3 tr\u00ean UMS";
        const saveGuard = createSaveGuard();
        const onlyEmptyChk = ce("input");
        onlyEmptyChk.type = "checkbox";
        onlyEmptyChk.onchange = () => {
          if (saveGuard.isSaving()) return;
          rebuildPreview();
        };
        onlyEmptyLbl.append(onlyEmptyChk, tn("Ch\u1ec9 \u0111i\u1ec1n \u00f4 tr\u1ed1ng"));
        mapHdrRow.append(mapTitle, onlyEmptyLbl);
        mapBar.append(mapHdrRow);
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
              if (saveGuard.isSaving()) {
                sel.value = st.colMapping[c] || "SKIP";
                return;
              }
              st.colMapping[c] = sel.value;
              if (sel.value !== "SKIP" && !colCache.has(sel.value)) {
                sel.disabled = true;
                try {
                  await prefetchColumn(sel.value);
                } catch (err) {
                  alert(err.message);
                } finally {
                  sel.disabled = saveGuard.isSaving();
                }
              }
              if (!saveGuard.isSaving()) rebuildPreview();
            };
            item.append(sel);
          }
          mapGrid.append(item);
        }
        mapBar.append(mapGrid);



        let noMsvChk = null;
        if (!st.hasMsv) {
          const warnNoMsv = mkCls("label", "tdy-note tdy-note-warn tdy-chk-lbl");
          warnNoMsv.style.cssText = "margin:8px 0 0;font-weight:700";
          noMsvChk = ce("input");
          noMsvChk.type = "checkbox";
          noMsvChk.onchange = () => {
            if (saveGuard.isSaving()) return;
            rebuildPreview();
          };
          warnNoMsv.append(noMsvChk, tn("D\u1eef li\u1ec7u KH\u00d4NG c\u00f3 M\u00e3 SV \u2014 t\u00f4i \u0111\u00e3 ki\u1ec3m tra kh\u1edbp \u0111\u00fang th\u1ee9 t\u1ef1 t\u1eeb SV th\u1ee9 " + (startRowIdx + 1) + " trong b\u1ea3ng xem tr\u01b0\u1edbc."));
          mapBar.append(warnNoMsv);
        }

        let c3Filter = "all";
        const c3FilterBar = mkCls("div", "tdy-between");
        c3FilterBar.style.marginBottom = "8px";
        const c3Pills = mkCls("div", "tdy-pills");
        const mkC3Pill = (key, lbl) => {
          const b = mkCls("button", "tdy-pill" + (key === "all" ? " is-active" : ""), lbl);
          b.type = "button";
          b.dataset.f = key;
          b.onclick = () => {
            c3Filter = key;
            [...c3Pills.children].forEach((el) => el.classList.toggle("is-active", el.dataset.f === key));
            applyC3Filter();
          };
          return b;
        };
        const p3All = mkC3Pill("all", "T\u1ea5t c\u1ea3");
        const p3Chg = mkC3Pill("chg", "Thay \u0111\u1ed5i");
        const p3Ow = mkC3Pill("ow", "Ghi \u0111\u00e8");
        const p3Err = mkC3Pill("err", "L\u1ed7i");
        c3Pills.append(p3All, p3Chg, p3Ow, p3Err);
        const statsBar = mkCls("div", "tdy-stats");
        statsBar.style.marginBottom = "0";
        c3FilterBar.append(c3Pills, statsBar);
        const errBox = mkCls("div", "tdy-note tdy-note-err");
        errBox.style.cssText = "display:none;white-space:pre-wrap";
        const tblWrap = mkCls("div", "tdy-tbl-wrap");
        const logBox = mkCls("pre", "tdy-log");
        const applyC3Filter = () => {
          tblWrap.querySelectorAll("tbody tr").forEach((tr) => {
            const ok = c3Filter === "all" || (c3Filter === "chg" ? tr.dataset.chg === "1" : c3Filter === "ow" ? tr.dataset.ow === "1" : tr.dataset.err === "1");
            tr.style.display = ok ? "" : "none";
          });
        };

        const footWrap = mkCls("div", "tdy-between");
        const footNote = mkEl("div", "font-size:12.5px;color:#334155");
        const footBtns = mkCls("div", "tdy-row");
        const bBack = mkBtn("", "\u2190 Quay l\u1ea1i", () => {
          if (saveGuard.isSaving()) return;
          vm.close(true);
          document.body.append(pm.ov);
        });
        const bCancel = mkBtn("", "\u0110\u00f3ng", () => {
          if (saveGuard.isSaving()) return;
          vm.close(false);
        });
        const setSaveControlsLocked = (locked) => {
          vm.setLocked(locked);
          onlyEmptyChk.disabled = locked;
          if (noMsvChk) noMsvChk.disabled = locked;
          mapBar.querySelectorAll("select").forEach((el) => { el.disabled = locked; });
          bBack.disabled = locked;
          bCancel.disabled = locked;
          bToList2.disabled = locked;
        };
        const bStop = mkBtn("tdy-btn-warn", "D\u1eebng");
        bStop.style.display = "none";
        const bToList2 = mkBtn("", "\u2190 DS l\u1edbp", () => { if (!saveGuard.isSaving()) location.href = "/giangvien/Teaching/CourseList"; });
        const bSave = mkBtn("tdy-btn-primary", "L\u01b0u \u0111i\u1ec3m");
        footBtns.append(bToList2, bBack, bCancel, bStop, bSave);
        footWrap.append(footNote, footBtns);
        vm.footer.append(footWrap);

        let currentPlan = null;
        let saveSession = null;

        const rebuildPreview = () => {
          if (saveGuard.isSaving()) return;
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
          const dupMsvRes = st.hasMsv
            ? detectDuplicateMsvs(st.matrix, st.msvColIdx, activeCols, normMsvKey, normScore, st.skippedHeader)
            : { hasDuplicates: false, duplicates: [] };
          const dupMsvSet = new Set(dupMsvRes.duplicates.map((d) => d.msv));
          dupMsvRes.duplicates.forEach((d) => errors.push(d.summary));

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
              if ((status === "new" || status === "overwrite") && !dupMsvSet.has(targetRow.msv)) {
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
          const thead = ce("thead");
          const hTr = ce("tr");
          const thIdx = mkCls("th", "", "#");
          thIdx.style.width = "38px";
          hTr.append(thIdx);
          if (st.hasMsv) hTr.append(mkCls("th", "", "MSSV (File)"));
          hTr.append(mkCls("th", "", "MSSV (UMS)"), mkCls("th", "", "H\u1ecd t\u00ean"));
          activeCols.forEach((ac) => hTr.append(mkCls("th", "", colLabel(ac.colCode))));
          thead.append(hTr);

          const tbody = ce("tbody");
          const frag = document.createDocumentFragment();
          previewRows.forEach((pr, i) => {
            const tr = ce("tr");
            const tdIdx = mkCls("td", "tdy-c-neu", String(i + 1));
            tr.append(tdIdx);
            if (st.hasMsv) {
              const tdF = mkCls("td", "tdy-mono", pr.fileMsv || "\u2014");
              tdF.style.color = "#0b5d56";
              tr.append(tdF);
            }
            const tdMsv = mkCls("td", "tdy-mono");
            tdMsv.style.fontWeight = "700";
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
            const hasOw = pr.cells.some((c) => c.status === "overwrite");
            const hasErr = !pr.targetRow || pr.cells.some((c) => c.status === "err" || c.status === "unmatched" || c.multiDec);
            tr.dataset.chg = hasChg ? "1" : "0";
            tr.dataset.ow = hasOw ? "1" : "0";
            tr.dataset.err = hasErr ? "1" : "0";
            frag.append(tr);
          });
          tbody.append(frag);
          tbl.append(thead, tbody);
          tblWrap.replaceChildren(tbl);
          const chgRowCnt = previewRows.filter((pr) => pr.cells.some((c) => c.status === "new" || c.status === "overwrite")).length;
          const owRowCnt = previewRows.filter((pr) => pr.cells.some((c) => c.status === "overwrite")).length;
          const errRowCnt = previewRows.filter((pr) => !pr.targetRow || pr.cells.some((c) => c.status === "err" || c.status === "unmatched" || c.multiDec)).length;
          p3All.textContent = "T\u1ea5t c\u1ea3 (" + previewRows.length + ")";
          p3Chg.textContent = "Thay \u0111\u1ed5i (" + chgRowCnt + ")";
          p3Ow.textContent = "Ghi \u0111\u00e8 (" + owRowCnt + ")";
          p3Err.textContent = "L\u1ed7i (" + errRowCnt + ")";
          p3Err.classList.toggle("is-err", errRowCnt > 0);
          applyC3Filter();

          const changedCols = activeCols.filter((ac) => (colAssignments.get(ac.colCode)?.size || 0) > 0);
          const isSingleCurCol = changedCols.length === 1 && changedCols[0].colCode === curCol;
          footNote.textContent =
            changedCols.length === 0
              ? "Kh\u00f4ng c\u00f3 \u00f4 \u0111i\u1ec3m thay \u0111\u1ed5i."
              : isSingleCurCol
              ? "S\u1ebd \u0111i\u1ec1n v\u00e0 l\u01b0u c\u1ed9t " + colLabel(curCol) + "."
              : "S\u1ebd l\u01b0u " + changedCols.length + " c\u1ed9t: " + changedCols.map((a) => colLabel(a.colCode)).join(", ") + ".";

          bSave.textContent = changedCols.length
            ? "L\u01b0u " + changedCols.length + " c\u1ed9t (" + (cntNew + cntOverwrite) + " \u00f4) l\u00ean UMS"
            : "L\u01b0u \u0111i\u1ec3m";
          const fingerprint = buildSavePlanFingerprint({
            semLabel: SEM_LABEL,
            lopHP,
            hasMsv: st.hasMsv,
            startRowIdx,
            onlyEmpty,
            colMapping: st.colMapping,
            activeCols: changedCols,
            colAssignments,
          });
          if (errors.length || !changedCols.length) {
            currentPlan = null;
            if (!saveGuard.isSaving()) saveSession = null;
          } else {
            if (!saveGuard.isSaving() && (!saveSession || !saveSession.isValidFor(fingerprint))) {
              saveSession = createMultiColSaveSession(fingerprint, changedCols.map((a) => a.colCode));
            }
            currentPlan = { activeCols: changedCols, colAssignments, isSingleCurCol, onlyEmpty, fingerprint };
          }
        };
        let stopSave = false;
        bStop.onclick = () => {
          stopSave = true;
          bStop.disabled = true;
        };

        bSave.onclick = async () => {
          if (!currentPlan || !saveGuard.tryEnter()) return;
          const plan = currentPlan;
          if (plan.isSingleCurCol) {
            setSaveControlsLocked(true);
            bSave.disabled = true;
            try {
              const liveDom = extractUmsFormRows(form, normMsvKey);
              if (!liveDom.ok) {
                errBox.style.display = "block";
                errBox.textContent = liveDom.error;
                return;
              }
              const assign = plan.colAssignments.get(curCol);
              liveDom.pairs.forEach(({ msv, dEl, locked }) => {
                if (!assign.has(msv) || locked || dEl.disabled || dEl.readOnly) return;
                const oldVal = (dEl.value || "").trim();
                if (plan.onlyEmpty && !isExistingScoreEmpty(oldVal)) return;
                dEl.value = assign.get(msv).val;
                dEl.dispatchEvent(new Event("input", { bubbles: true }));
                dEl.dispatchEvent(new Event("change", { bubbles: true }));
              });
              vm.close(true);
              if (typeof teaching_LuuDiemQTHT === "function") {
                teaching_LuuDiemQTHT();
              } else {
                const btn = document.querySelector('button[onclick*="teaching_LuuDiemQTHT"]');
                if (btn) btn.click();
                else alert("Kh\u00f4ng t\u00ecm th\u1ea5y n\u00fat L\u01b0u \u0111i\u1ec3m QTHT.");
              }
            } finally {
              saveGuard.exit();
              setSaveControlsLocked(false);
              bSave.disabled = false;
            }
            return;
          }

          if (!saveSession || !saveSession.isValidFor(plan.fingerprint)) {
            saveSession = createMultiColSaveSession(plan.fingerprint, plan.activeCols.map((a) => a.colCode));
          }
          const session = saveSession;
          const runnableCodes = new Set(session.getRunnableCols());
          if (!runnableCodes.size) {
            if (session.hasUnknown()) {
              logBox.style.display = "block";
              logBox.textContent += "\n\u26a0\ufe0f C\u00f3 c\u1ed9t \u1edf tr\u1ea1ng th\u00e1i ch\u01b0a r\u00f5 (timeout/m\u1ea5t m\u1ea1ng sau khi g\u1eedi). H\u00e3y t\u1ea3i l\u1ea1i trang UMS \u0111\u1ec3 x\u00e1c minh d\u1eef li\u1ec7u tr\u01b0\u1edbc khi th\u1eed l\u1ea1i.\n";
            }
            saveGuard.exit();
            return;
          }

          stopSave = false;
          setSaveControlsLocked(true);
          bSave.disabled = true;
          bSave.textContent = "\u0110ang l\u01b0u...";
          bStop.style.display = "inline-block";
          bStop.disabled = false;
          logBox.style.display = "block";
          vm.body.scrollTop = vm.body.scrollHeight;
          const log = (s) => {
            logBox.textContent += s + "\n";
            logBox.scrollTop = logBox.scrollHeight;
          };

          const encLop = encodeURIComponent(lopHP);
          const parser = new DOMParser();

          try {
            for (const ac of plan.activeCols) {
              const colCode = ac.colCode;
              if (!runnableCodes.has(colCode)) {
                log("\u23ed\ufe0f B\u1ecf qua " + colLabel(colCode) + " (tr\u1ea1ng th\u00e1i: " + session.getState(colCode) + ").");
                continue;
              }
              if (stopSave) {
                log("\u23f9\ufe0f \u0110\u00e3 d\u1eebng theo y\u00eau c\u1ea7u.");
                break;
              }
              const assign = plan.colAssignments.get(colCode);
              session.setState(colCode, "running");
              log("\u23f3 \u0110ang \u0111\u1ed3ng b\u1ed9 phi\u00ean l\u1edbp & t\u1ea3i token c\u1ed9t " + colLabel(colCode) + "...");
              let posted = false;
              try {
                const { chk: dChk } = await fetchWithTimeout("/giangvien/Course/Details/" + encLop + "/", { credentials: "include" }, 20000, false);
                if (!dChk.ok) throw new Error(dChk.message);
                const { text: gHtml, chk: gChk } = await fetchWithTimeout(
                  "/giangvien/Teaching/MiddleCourseMarkInput/" + encLop + "/?col=" + encodeURIComponent(colCode),
                  { credentials: "include" },
                  20000,
                  false
                );
                if (!gChk.ok) throw new Error(gChk.message);
                const doc = parser.parseFromString(gHtml, "text/html");
                const f = doc.querySelector("#formDiemQTHT");
                const built = buildMarkInputPayload(f, lopHP, colCode, assign, plan.onlyEmpty, normMsvKey, isExistingScoreEmpty);
                if (!built.ok) throw new Error(built.error);
                const { fd, filledHere, keptOld, keptLocked } = built;

                posted = true;
                const { chk: pChk } = await fetchWithTimeout("/giangvien/Teaching/MiddleCourseMarkInput/", {
                  method: "POST",
                  credentials: "include",
                  headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
                  body: fd.toString(),
                }, 20000, true);
                if (pChk.ok) {
                  session.setState(colCode, "succeeded");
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
                } else {
                  session.setState(colCode, "failed", pChk.message);
                  log("\u274c L\u1ed7i l\u01b0u " + colLabel(colCode) + ": " + pChk.message);
                  if (pChk.kind === "session_expired") break;
                }
              } catch (err) {
                if (posted && err && err.isNetworkOrTimeout) {
                  session.setState(colCode, "unknown", err.message);
                  log("\u26a0\ufe0f CH\u01afA R\u00d5 TR\u1ea0NG TH\u00c1I " + colLabel(colCode) + ": " + err.message + " (C\u1ea7n ki\u1ec3m tra tr\u00ean UMS tr\u01b0\u1edbc khi th\u1eed l\u1ea1i).");
                } else {
                  session.setState(colCode, "failed", err && err.message ? err.message : String(err));
                  log("\u274c L\u1ed7i " + colLabel(colCode) + ": " + (err && err.message ? err.message : String(err)));
                  if (/H\u1ebft phi\u00ean/i.test(err && err.message ? err.message : "")) break;
                }
              }
              await sleep(250);
            }
          } finally {
            saveGuard.exit();
            setSaveControlsLocked(false);
            bStop.style.display = "none";
            bStop.disabled = false;
            const statusSummary = session.entries().map((e) => colLabel(e.colCode) + "=" + e.state).join(" | ");
            log("\nTR\u1ea0NG TH\u00c1I T\u1eeaNG C\u1ed8T: " + statusSummary);
            if (session.allSucceeded() && !stopSave) {
              log("\u{1F504} T\u1ef1 \u0111\u1ed9ng t\u1ea3i l\u1ea1i trang sau 1.5 gi\u00e2y...");
              setTimeout(() => location.reload(), 1500);
            } else {
              const rem = session.getRunnableCols().length;
              bSave.disabled = rem === 0;
              bSave.textContent = rem > 0 ? "Th\u1eed l\u1ea1i " + rem + " c\u1ed9t ch\u01b0a xong" : "C\u1ea7n ki\u1ec3m tra UMS";
            }
          }
        };

        vm.body.append(mapBar, c3FilterBar, errBox, tblWrap, logBox);
        rebuildPreview();
      };
      return;
    }

    // =========================================================================
    // 3. MIDDLECOURSEMARK FLOW
    // =========================================================================
    if (__TDY_ENABLE_MARK_VIEW__ && /\/Teaching\/MiddleCourseMark\/?/i.test(path)) {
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
        800
      );
      m.showFooter();

      if (info.colStats.length) {
        const kpiGrid = mkCls("div", "tdy-kpi-grid");
        const totalSv = info.colStats[0] ? info.colStats[0].total : info.totalSv || 0;
        const avgPct = Math.round(
          info.colStats.reduce((sum, c) => sum + (c.total ? (c.filled / c.total) * 100 : 0), 0) / info.colStats.length
        );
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
          mkKpi("C\u1ed9t KT \u0111ang m\u1edf", info.colStats.length + " / 5 c\u1ed9t", false),
          mkKpi("Ti\u1ebfn \u0111\u1ed9 trung b\u00ecnh", avgPct + "%", true)
        );

        const statBox = mkCls("div", "tdy-tbl-wrap");
        const stTbl = mkCls("table", "tdy-tbl");
        const stHead = ce("thead");
        const stHTr = ce("tr");
        ["C\u1ed9t \u0111i\u1ec3m", "H\u1ec7 s\u1ed1", "\u0110\u00e3 nh\u1eadp (>0)", "Ch\u01b0a nh\u1eadp (0.0)", "Ti\u1ebfn \u0111\u1ed9"].forEach((h, i) => {
          const th = mkCls("th", "", h);
          if (i >= 1) th.style.textAlign = i === 4 ? "right" : "center";
          stHTr.append(th);
        });
        stHead.append(stHTr);
        const stBody = ce("tbody");
        const statByKt = new Map();
        info.colStats.forEach((c) => {
          const mm = String(c.label || "").match(/KT\s*(\d)/i);
          if (mm) statByKt.set(Number(mm[1]), c);
        });
        for (let kt = 1; kt <= 5; kt++) {
          const hs = (info.cur && info.cur[kt - 1]) || 0;
          const c = statByKt.get(kt);
          const tr = ce("tr");
          const tdLbl = mkCls("td", "tdy-mono", "KT" + kt);
          tdLbl.style.fontWeight = "700";
          tr.append(tdLbl);
          if (hs > 0 && c) {
            const pct = c.total ? Math.round((c.filled / c.total) * 100) : 0;
            const color = pct === 100 ? "#15803d" : pct > 0 ? "#0b5d56" : "#64748b";
            const tdHs = mkCls("td", "tdy-mono", "\u00d7" + hs);
            tdHs.style.cssText = "text-align:center;font-weight:700";
            const tdF = mkCls("td", "tdy-mono", c.filled + " / " + c.total + " SV");
            tdF.style.cssText = "text-align:center;font-weight:700;color:" + color;
            const tdU = mkCls("td", "tdy-mono", Math.max(0, c.total - c.filled) + " SV");
            tdU.style.cssText = "text-align:center;color:#475569";
            const tdVal = mkCls("td", "tdy-mono");
            tdVal.style.cssText = "text-align:right;font-weight:700;color:" + color;
            const track = mkCls("span", "tdy-prog-track");
            const fill = mkCls("span", "tdy-prog-fill");
            fill.style.width = pct + "%";
            fill.style.background = color;
            track.append(fill);
            tdVal.append(track, tn(pct + "%"));
            tr.append(tdHs, tdF, tdU, tdVal);
          } else {
            const tdDash = mkCls("td", "tdy-mono tdy-c-neu", "\u2014");
            tdDash.style.textAlign = "center";
            const tdOff = mkCls("td", "tdy-muted-it", "Ch\u01b0a m\u1edf h\u1ec7 s\u1ed1");
            tdOff.colSpan = 3;
            tr.append(tdDash, tdOff);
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

      const btns = mkCls("div", "tdy-row");
      btns.style.justifyContent = "flex-end";
      btns.append(mkBtn("", "\u0110\u00f3ng", () => m.close(false)));
      const cfgBtn = document.querySelector('[onclick*="teaching_NhapCauHinhDiem"]');
      if (typeof teaching_NhapCauHinhDiem === "function" || cfgBtn) {
        btns.append(mkBtn("", "C\u00e0i \u0111\u1eb7t h\u1ec7 s\u1ed1 QTHT", () => {
          m.close(true);
          if (typeof teaching_NhapCauHinhDiem === "function") teaching_NhapCauHinhDiem();
          else if (cfgBtn) cfgBtn.click();
        }));
      }
      if (hasCfg && safeInputHref) {
        btns.append(mkBtn("tdy-btn-primary", "M\u1edf trang Nh\u1eadp \u0111i\u1ec3m \u2192", () => {
          m.close(true);
          location.href = safeInputHref;
        }));
      }
      m.footer.append(btns);
      return;
    }

    // =========================================================================
    // 4. OTHER PAGES (TimeTable, Home, etc.)
    // =========================================================================
    const m = mkModal(
      "\u0110i\u1ec1u h\u01b0\u1edbng nhanh tr\u00ean c\u1ed5ng Gi\u1ea3ng vi\u00ean UMS",
      600
    );
    m.showFooter();
    const semSw = mkSemesterSwitcher();
    if (semSw) m.body.append(semSw);
    const tip = mkCls(
      "div",
      "tdy-panel",
      "M\u1edf Danh s\u00e1ch l\u1edbp HP \u0111\u1ec3 xem tr\u1ea1ng th\u00e1i, c\u00e0i h\u1ec7 s\u1ed1 QTHT v\u00e0 v\u00e0o th\u1eb3ng trang nh\u1eadp \u0111i\u1ec3m."
    );
    tip.style.cssText = "line-height:1.55;margin:0";
    m.body.append(tip);
    const btns = mkCls("div", "tdy-row");
    btns.style.justifyContent = "flex-end";
    btns.append(mkBtn("", "\u0110\u00f3ng", () => m.close(false)));
    if (location.origin === ALLOWED_ORIGIN) {
      btns.append(mkBtn("tdy-btn-primary", "M\u1edf Danh s\u00e1ch l\u1edbp HP \u2192", () => {
        m.close(true);
        location.href = "/giangvien/Teaching/CourseList";
      }));
    }
    m.footer.append(btns);
  } catch (e) {
    if (e === "CANCEL") return;
    console.error(e);
    alert("\u0110\u00e3 x\u1ea3y ra l\u1ed7i: " + (e && e.message ? e.message : e));
  }
})();
