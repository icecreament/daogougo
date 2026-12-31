(function attachLoginCore(root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.JdLoginCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createLoginCore() {
  const QR_SELECTORS = [
    "#passport-main-qrcode-img",
    ".qrcode-img-warp img",
    ".qrcode-img img",
    "img[src*='qr.m.jd.com/show']",
    "[class*='qrcode'] img",
    "[class*='qrCode'] img"
  ];

  function visible(node) {
    let current = node;
    while (current && current.nodeType === 1) {
      if (current.hidden || current.classList?.contains("hide")) return false;
      const computed = current.ownerDocument?.defaultView?.getComputedStyle(current);
      const display = computed?.display || current.style?.display;
      const visibility = computed?.visibility || current.style?.visibility;
      if (display === "none" || visibility === "hidden") return false;
      current = current.parentElement;
    }
    return Boolean(node);
  }

  function findQrImage(document) {
    for (const selector of QR_SELECTORS) {
      const images = Array.from(document.querySelectorAll(selector));
      const found = images.find((img) => visible(img) && visible(img.parentElement) && Boolean(img.getAttribute("src")));
      if (found) return found;
    }
    return null;
  }

  function visibleText(node) {
    let result = "";
    for (const child of node?.childNodes || []) {
      if (child.nodeType === 3) result += ` ${child.textContent}`;
      else if (child.nodeType === 1 && !["SCRIPT", "STYLE", "NOSCRIPT"].includes(child.tagName) && visible(child)) result += visibleText(child);
    }
    return result;
  }

  function inspect(document) {
    const image = findQrImage(document);
    const errorNode = document.querySelector("#J-qrcoderror, [class*='qrcodeError'], [class*='qrCodeError']");
    const text = visibleText(document.body);
    const isLoginPage = Boolean(image || document.querySelector("#loginname, #nloginpwd, #loginsubmit, .login-form")) || /passport\.jd\.com\/(new\/)?(uc\/)?(login|login\.aspx)/i.test(document.location?.href || "");

    if (visible(errorNode) || /二维码.{0,8}(已过期|失效)|请刷新二维码/.test(text)) {
      return { isLoginPage, status: "expired", message: "二维码已过期，正在自动刷新", src: image ? image.src : "" };
    }
    if (/登录已取消|您取消了登录|已取消此次登录/.test(text)) {
      return { isLoginPage, status: "cancelled", message: "本次扫码登录已取消", src: image ? image.src : "" };
    }
    if (/扫描成功|扫码成功|已扫码|请在手机.{0,10}(确认|登录)/.test(text)) {
      return { isLoginPage, status: "scanned", message: "已扫码，请在手机京东上确认登录", src: image ? image.src : "" };
    }
    if (image && image.getAttribute("src")) return { isLoginPage, status: "waiting", message: "请使用手机京东 App 扫码", src: image.src };
    return { isLoginPage, status: "loading", message: "正在生成京东官方二维码…", src: "" };
  }

  return { inspect, findQrImage };
});
