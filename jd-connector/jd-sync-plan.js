(function attachPlan(root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.JdSyncPlan = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createPlan() {
  function buildDateRanges(mode, nowYear = new Date().getFullYear()) {
    if (mode === "recent3m") return [{ label: "近三个月订单", value: "1" }];
    if (mode === "currentYear") return [{ label: "今年内订单", value: "2" }];
    const ranges = [{ label: "今年内订单", value: "2" }];
    for (let year = nowYear - 1; year >= 2014; year -= 1) ranges.push({ label: `${year}年订单`, value: String(year) });
    ranges.push({ label: "2014年以前订单", value: "3" });
    return ranges;
  }

  function buildOrderUrl(dateValue, status, page) {
    const url = new URL("https://order.jd.com/center/list.action");
    url.searchParams.set("d", String(dateValue));
    url.searchParams.set("s", String(status || "4096"));
    url.searchParams.set("page", String(page));
    return url.href;
  }

  function buildQrLoginUrl() {
    const url = new URL("https://passport.jd.com/new/login.aspx");
    url.searchParams.set("ReturnUrl", "https://order.jd.com/center/list.action");
    return url.href;
  }

  return { buildDateRanges, buildOrderUrl, buildQrLoginUrl };
});
