const ALLOWED_ORIGIN = "https://cd.huemed-univ.edu.vn";

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || !tab.id || !tab.url) return;

  if (!tab.url.startsWith(ALLOWED_ORIGIN)) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const id = "tdy-wrong-site-toast";
          const existing = document.getElementById(id);
          if (existing) existing.remove();
          const el = document.createElement("div");
          el.id = id;
          el.textContent =
            "TdyTools - UMS Grade Helper chỉ hoạt động trên cổng cd.huemed-univ.edu.vn.";
          el.style.cssText =
            "position:fixed;top:16px;right:16px;z-index:2147483647;background:#0b5d56;color:#fff;" +
            "padding:12px 16px;border-radius:10px;font:600 13px/1.45 system-ui,-apple-system,sans-serif;" +
            "box-shadow:0 10px 25px rgba(0,0,0,.22);max-width:360px;";
          document.body.appendChild(el);
          setTimeout(() => el.remove(), 4200);
        }
      });
    } catch (_) {
      // Restricted browser pages (chrome://, edge://, Chrome Web Store) cannot be scripted.
    }
    return;
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"]
    });
  } catch (err) {
    console.error("[TdyTools] Failed to inject content.js:", err);
  }
});
