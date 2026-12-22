const ALLOWED_ORIGIN = "https://cd.huemed-univ.edu.vn";
const DEFAULT_TITLE = "M\u1edf TdyTools - UMS Grade Helper";

function isAllowedTabUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) return false;
  try {
    return new URL(rawUrl).origin === ALLOWED_ORIGIN;
  } catch (_) {
    return false;
  }
}

async function showWrongSiteBadge(tabId) {
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: "#b91c1c" });
    await chrome.action.setBadgeText({ tabId, text: "!" });
    await chrome.action.setTitle({
      tabId,
      title: "TdyTools ch\u1ec9 ho\u1ea1t \u0111\u1ed9ng tr\u00ean https://cd.huemed-univ.edu.vn"
    });
    setTimeout(() => {
      chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
      chrome.action.setTitle({ tabId, title: DEFAULT_TITLE }).catch(() => {});
    }, 4200);
  } catch (_) {
    // Tab may have closed before the badge update completed.
  }
}

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || !tab.id) return;

  if (!isAllowedTabUrl(tab.url)) {
    await showWrongSiteBadge(tab.id);
    return;
  }

  try {
    await chrome.action.setBadgeText({ tabId: tab.id, text: "" });
    await chrome.action.setTitle({ tabId: tab.id, title: DEFAULT_TITLE });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"]
    });
  } catch (err) {
    console.error("[TdyTools] Failed to inject content.js:", err);
  }
});
