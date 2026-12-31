(function attachApiSyncCore(root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.JdApiSyncCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createApiSyncCore() {
  function unwrap(value) {
    let current = value;
    for (let i = 0; i < 2 && typeof current === "string"; i += 1) {
      const text = current.trim();
      if (!text || (!text.startsWith("{") && !text.startsWith("["))) break;
      try { current = JSON.parse(text); } catch (_error) { break; }
    }
    return current;
  }

  function parseMoneyNumber(value) {
    const num = Number(String(value ?? "").replace(/[,¥￥\s]/g, "").replace("－", "-"));
    return Number.isFinite(num) ? Math.round(Math.abs(num) * 100) / 100 : 0;
  }

  function parseLabeledMoney(text, labels) {
    const compact = String(text || "").replace(/\s+/g, " ");
    for (const label of labels) {
      const re = new RegExp(`${label}(?!\\s*(?:余额|面值|数量|张数|充值|可|满))(?:\\([^)]{0,20}\\))?\\s*(?:抵扣|支付)?\\s*[：:]?\\s*([+－-]?\\s*[¥￥]\\s*[\\d,]+(?:\\.\\d+)?)`);
      const match = compact.match(re);
      if (match?.[1]) return String(parseMoneyNumber(match[1]));
    }
    return "";
  }

  function apiAssetUrl(raw) {
    const s = String(raw || "").trim();
    if (!s) return "";
    return s.startsWith("//") ? `https:${s}` : s;
  }

  function isTakeoutApiOrder(apiOrder) {
    const shipName = String(apiOrder?.shipmentTypeName || "");
    return /速配|秒送|外卖/.test(shipName);
  }

  function orderRecordFromApi(apiOrder, rangeLabel) {
    if (!apiOrder || typeof apiOrder !== "object" || apiOrder.orderId === undefined || apiOrder.orderId === null || String(apiOrder.orderId) === "") {
      return null;
    }
    const shipName = String(apiOrder.shipmentTypeName || "");
    const takeout = isTakeoutApiOrder(apiOrder);
    const payInfo = apiOrder.itemPayInfo && typeof apiOrder.itemPayInfo === "object" ? apiOrder.itemPayInfo : {};
    const statusInfo = apiOrder.statusInfo && typeof apiOrder.statusInfo === "object" ? apiOrder.statusInfo : {};
    const shopInfo = apiOrder.shopInfo && typeof apiOrder.shopInfo === "object" ? apiOrder.shopInfo : {};
    const wares = Array.isArray(apiOrder.wareList) ? apiOrder.wareList : [];
    const items = wares.map((w) => {
      const productId = w && w.productId !== undefined && w.productId !== null ? String(w.productId) : "";
      return {
        商品编号: productId,
        商品名称: String(w?.name || "未识别商品"),
        数量: String(Math.max(1, Number(w?.num) || 1)),
        商品链接: productId && !takeout ? `https://item.jd.com/${productId}.html` : "",
        商品图片: apiAssetUrl(w?.imgPath)
      };
    });
    const parentId = apiOrder.parentId !== undefined && apiOrder.parentId !== null ? String(apiOrder.parentId) : "";
    const itemUrl = apiAssetUrl(apiOrder.itemDetail?.itemUrl);
    return {
      日期范围: rangeLabel || "",
      订单编号: String(apiOrder.orderId),
      父订单编号: parentId && parentId !== "0" ? parentId : "",
      店铺名称: String(shopInfo.shopName || "京东"),
      订单类型: takeout ? "京东外卖" : "普通商品",
      配送方式: shipName,
      商品编号: items.map((item) => item["商品编号"]).join("\n"),
      商品名称: items.map((item) => item["商品名称"]).join("\n"),
      商品数量: items.map((item) => item["数量"]).join("\n"),
      商品图片: items.map((item) => item["商品图片"]).join("\n"),
      商品明细JSON: JSON.stringify(items),
      实付金额: parseMoneyNumber(payInfo.fistPrice ?? payInfo.shouldPay ?? payInfo.price ?? 0),
      支付方式: String(payInfo.paymentTypeName || ""),
      付款时间: "",
      京豆抵扣金额: "",
      京东E卡支付: "",
      购物金支付: "",
      红包抵扣金额: "",
      下单时间: String(apiOrder.dateSubmit || ""),
      订单状态: String(statusInfo.orderStateName || "未知"),
      商品总价: "",
      运费: "",
      详情补充状态: "未请求",
      订单详情链接: itemUrl,
      _detailUrl: itemUrl
    };
  }

  function findOrderListInJson(node, depth = 0) {
    if (!node || typeof node !== "object" || depth > 5) return null;
    if (Array.isArray(node.orderList)) return node;
    for (const key of Object.keys(node)) {
      const child = node[key];
      if (child && typeof child === "object" && !Array.isArray(child)) {
        const found = findOrderListInJson(child, depth + 1);
        if (found) return found;
      }
    }
    return null;
  }

  function classifyApiError(json, rawText, httpStatus) {
    const text = String(rawText || "");
    const msg = String(json?.message || json?.msg || json?.msgTip || json?.data?.message || json?.data?.msg || "");
    const code = json?.code ?? json?.resultCode ?? json?.data?.code;
    if (/risk_handler|cfe\.m\.jd\.com\/privatedomain/.test(text)) {
      return { kind: "risk", message: "京东返回了安全验证页（risk_handler），请先完成京东滑块/安全验证后重试" };
    }
    if (Number(httpStatus) === 401 || String(code) === "3") {
      const suffix = String(code) === "3" ? "（code 3）" : "（HTTP 401）";
      return { kind: "login", message: msg || `京东登录态或设备会话校验未通过${suffix}，请重新扫码登录该账号` };
    }
    if (/passport\.jd\.com/.test(text) || /京东-欢迎登录|欢迎登录/.test(text) || /id=["']loginsubmit["']/.test(text) || /未登录|请先登录|登录已失效|登录过期/.test(msg)) {
      return { kind: "login", message: msg || "京东登录状态已失效，请先在浏览器登录京东后重试" };
    }
    if (Number(httpStatus) === 403 || Number(httpStatus) === 412 || /安全验证|滑块验证|风控|操作过于频繁|请求过于频繁|访问受限|稍后重试|风险/.test(msg) || (json && json.data === null && code !== undefined && String(code) !== "0" && String(code) !== "200")) {
      return { kind: "risk", message: msg ? `京东接口返回异常：${msg}` : `京东接口暂时拒绝请求（HTTP ${httpStatus || code || "未知"}），可能触发限流或安全验证` };
    }
    return { kind: "error", message: msg || (httpStatus ? `接口 HTTP ${httpStatus}` : "接口未返回订单数据") };
  }

  function parseOrderListApiResult(entry) {
    if (!entry || entry.ok === false) {
      return { ok: false, kind: "network", message: entry?.error || "订单列表接口请求失败" };
    }
    const result = entry.result || entry;
    const httpStatus = Number(result.status) || 200;
    const json = unwrap(result.json !== undefined ? result.json : result.rawText);
    const rawText = typeof result.rawText === "string" ? result.rawText : (typeof json === "string" ? json : "");
    if (/passport\.jd\.com/.test(String(result.finalUrl || ""))) {
      return { ok: false, kind: "login", message: "京东登录状态已失效，请先在浏览器登录京东后重试" };
    }
    if (httpStatus >= 400) {
      const err = classifyApiError(json, rawText, httpStatus);
      return { ok: false, ...err };
    }
    const obj = unwrap(json);
    if (obj && typeof obj === "object") {
      const data = unwrap(obj.data);
      const container = (data && typeof data === "object" && Array.isArray(data.orderList)) ? data : findOrderListInJson(obj);
      if (container && Array.isArray(container.orderList)) {
        const totalNum = Number(container.totalNum);
        return {
          ok: true,
          orders: container.orderList,
          totalNum: Number.isFinite(totalNum) && totalNum >= 0 ? totalNum : container.orderList.length
        };
      }
      const err = classifyApiError(obj, rawText, httpStatus);
      return { ok: false, ...err };
    }
    const err = classifyApiError(obj, rawText, httpStatus);
    return { ok: false, ...err };
  }

  function parsePayDetailApiResult(entry) {
    if (!entry || entry.ok === false) {
      return { ok: false, kind: "network", message: entry?.error || "支付明细接口请求失败" };
    }
    const result = entry.result || entry;
    const httpStatus = Number(result.status) || 200;
    const json = unwrap(result.json !== undefined ? result.json : result.rawText);
    if (httpStatus >= 400) {
      return { ok: false, ...classifyApiError(json, result.rawText, httpStatus) };
    }
    if (!Array.isArray(json)) {
      return { ok: false, ...classifyApiError(json, result.rawText, httpStatus) };
    }
    const legs = json.map((l) => {
      const leg = { t: Number(l?.payType), b: Number(l?.businessType) || 0, m: Number(l?.payMoney) || 0 };
      if (l?.payEnum !== undefined && l?.payEnum !== null) leg.e = Number(l.payEnum) || 0;
      return leg;
    }).filter((l) => Number.isFinite(l.t));
    const sumOf = (codes) => Math.round(legs.filter((l) => codes.includes(l.t)).reduce((s, l) => s + l.m, 0) * 100) / 100;
    return {
      ok: true,
      legs,
      summary: legs.length ? {
        京东E卡支付: String(sumOf([4])),
        购物金支付: String(sumOf([332, 333])),
        京豆抵扣金额: String(sumOf([18])),
        红包抵扣金额: String(sumOf([5]))
      } : null
    };
  }

  function extractDetailInfoFromHtml(html) {
    const raw = String(html || "");
    if (/京东-欢迎登录|欢迎登录/.test(raw) && /loginsubmit/.test(raw)) {
      return { ok: false, kind: "login", message: "京东登录状态已失效" };
    }
    const withoutScripts = raw.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ");
    const text = withoutScripts.replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/&yen;/gi, "¥").replace(/&amp;/gi, "&").replace(/ /g, " ").replace(/\s+/g, " ");
    const productTotal = parseLabeledMoney(text, ["商品总额", "商品总价"]);
    let shipping = parseLabeledMoney(text, ["运费"]);
    if (!shipping && /运费\s*[：:]?\s*(?:免运费|已免|0\s*元)/.test(text)) shipping = "0";
    const timeMatch = text.match(/付款时间[：:]\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})/);
    return { ok: true, productTotal, shipping, paymentTime: timeMatch ? timeMatch[1] : "" };
  }

  function newPvid() {
    return "xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = Math.random() * 16 | 0;
      return (c === "x" ? r : (r & 3 | 8)).toString(16);
    });
  }

  return {
    parseMoneyNumber,
    orderRecordFromApi,
    parseOrderListApiResult,
    parsePayDetailApiResult,
    extractDetailInfoFromHtml,
    newPvid
  };
});
