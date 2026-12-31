(() => {
  if (window.__daogouLoginContentLoaded) return;
  window.__daogouLoginContentLoaded = true;
  let scanTabClicked = false;

  function ensureQrMode() {
    if (scanTabClicked || window.JdLoginCore.findQrImage(document)) return;
    scanTabClicked = true;
    const selectors = [".login-tab-r", ".login-tab-ra"];
    for (const selector of selectors) {
      const target = document.querySelector(selector);
      if (target) {
        target.click();
        return;
      }
    }
    const textTarget = Array.from(document.querySelectorAll("a, button, span, div"))
      .find((node) => ["扫码登录", "二维码登录"].includes(String(node.textContent || "").trim()) && node.children.length <= 1);
    textTarget?.click();
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "DAOGOU_QR_INSPECT") return false;
    ensureQrMode();
    const result = window.JdLoginCore.inspect(document);
    sendResponse({ ok: true, ...result });
    return false;
  });
})();
