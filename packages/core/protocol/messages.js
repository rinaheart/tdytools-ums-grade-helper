export const PROTOCOL = "tdytools.ext";
export const PROTOCOL_VERSION = 1;
export const ALLOWED_ORIGIN = "https://cd.huemed-univ.edu.vn";
export const EXTRACT_TIMEOUT_MS = 8000;

export const MESSAGE_TYPES = Object.freeze({
  PING_CONTEXT: "PING_CONTEXT",
  EXTRACT_PAGE_REQUEST: "EXTRACT_PAGE_REQUEST",
  EXTRACT_PAGE_RESPONSE: "EXTRACT_PAGE_RESPONSE",
  TAB_CONTEXT_CHANGED: "TAB_CONTEXT_CHANGED",
  CLEAR_SESSION_ACK: "CLEAR_SESSION_ACK",
});

export const ERROR_CODES = Object.freeze({
  ORIGIN_NOT_ALLOWED: "ORIGIN_NOT_ALLOWED",
  TAB_NOT_FOUND: "TAB_NOT_FOUND",
  PERMISSION_REQUIRED: "PERMISSION_REQUIRED",
  EXTRACTION_TIMEOUT: "EXTRACTION_TIMEOUT",
  UNSUPPORTED_PAGE: "UNSUPPORTED_PAGE",
  DOM_SCHEMA_CHANGED: "DOM_SCHEMA_CHANGED",
  CONTENT_SCRIPT_DISCONNECTED: "CONTENT_SCRIPT_DISCONNECTED",
  PROTOCOL_MISMATCH: "PROTOCOL_MISMATCH",
  UNAUTHORIZED_SENDER: "UNAUTHORIZED_SENDER",
});

const ALLOWED_TYPES = new Set(Object.values(MESSAGE_TYPES));
const FORBIDDEN_KEYS = new Set([
  "cookie",
  "cookies",
  "authorization",
  "__requestverificationtoken",
  "rawhtml",
]);

let seq = 0;
function nextCorrelationId() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  seq += 1;
  return `tdy-${Date.now()}-${seq}`;
}

export function isAllowedOrigin(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) return false;
  try {
    return new URL(rawUrl).origin === ALLOWED_ORIGIN;
  } catch (_) {
    return false;
  }
}

export function detectUmsPageHint(pathname) {
  if (typeof pathname !== "string") return "Unsupported";
  const p = pathname.toLowerCase();
  if (p.startsWith("/giangvien/teaching/middlecoursemarkinput")) return "MiddleCourseMarkInput";
  if (p.startsWith("/giangvien/teaching/middlecoursemark")) return "MiddleCourseMark";
  if (p.startsWith("/giangvien/teaching/courselist")) return "CourseList";
  return "Unsupported";
}

export function createMessage(type, payload = {}, { targetTabId = null, correlationId } = {}) {
  return {
    protocol: PROTOCOL,
    version: PROTOCOL_VERSION,
    type,
    correlationId: correlationId || nextCorrelationId(),
    timestamp: Date.now(),
    targetTabId,
    payload,
  };
}

export function createResponse(type, correlationId, { ok, data = null, error = null }) {
  return {
    protocol: PROTOCOL,
    version: PROTOCOL_VERSION,
    type,
    correlationId,
    ok: Boolean(ok),
    data: ok ? data : null,
    error: ok ? null : error,
  };
}

export function makeError(code, message, recoverable = true) {
  return { code, message, recoverable };
}

function hasForbiddenKey(value, seen = new Set()) {
  if (!value || typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKey(item, seen));
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key.toLowerCase())) return true;
    if (hasForbiddenKey(value[key], seen)) return true;
  }
  return false;
}

export function validateIncomingMessage(
  msg,
  sender,
  expectedRuntimeId,
  { requireContentTab = false, forbidContentTab = false, expectedTabId = null } = {}
) {
  if (!expectedRuntimeId || !sender || sender.id !== expectedRuntimeId) {
    return { ok: false, error: makeError(ERROR_CODES.UNAUTHORIZED_SENDER, "Nguồn gửi không hợp lệ.", false) };
  }
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
    return { ok: false, error: makeError(ERROR_CODES.PROTOCOL_MISMATCH, "Thông điệp không đúng định dạng.", false) };
  }
  if (msg.protocol !== PROTOCOL || msg.version !== PROTOCOL_VERSION || !ALLOWED_TYPES.has(msg.type)) {
    return { ok: false, error: makeError(ERROR_CODES.PROTOCOL_MISMATCH, "Phiên bản giao thức không khớp.", false) };
  }
  if (hasForbiddenKey(msg.payload) || hasForbiddenKey(msg.data) || hasForbiddenKey(msg.error)) {
    return { ok: false, error: makeError(ERROR_CODES.UNAUTHORIZED_SENDER, "Phát hiện trường dữ liệu nhạy cảm bị cấm.", false) };
  }
  if (forbidContentTab && sender.tab) {
    return { ok: false, error: makeError(ERROR_CODES.UNAUTHORIZED_SENDER, "Content script không được phép gửi lệnh này.", false) };
  }
  if (requireContentTab) {
    if (!sender.tab || sender.tab.id !== expectedTabId) {
      return { ok: false, error: makeError(ERROR_CODES.UNAUTHORIZED_SENDER, "Tab phản hồi không khớp phiên hiện tại.", true) };
    }
    if (!isAllowedOrigin(sender.url)) {
      return { ok: false, error: makeError(ERROR_CODES.ORIGIN_NOT_ALLOWED, "Chỉ hỗ trợ cổng https://cd.huemed-univ.edu.vn.", true) };
    }
  }
  return { ok: true, error: null };
}
