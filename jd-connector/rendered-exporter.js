(() => {
  if (window.__daogouRenderedExporterLoaded) return;
  window.__daogouRenderedExporterLoaded = true;

  const core = window.JdLocalOrderCore;

  function clean(value) {
    return String(value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  }

  function compactText(value) {
    return clean(value).replace(/\s*([：:])\s*/g, "$1");
  }

  function valueByPatterns(text, patterns) {
    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match?.[1]) return clean(match[1]);
    }
    return "";
  }

  function parseMoney(value) {
    return core.parseMoney(value);
  }

  const deductionByLabels = (text, labels) => core.deductionByLabels(text, labels);

  function assertReadable(doc, url) {
    const title = clean(doc.title);
    const html = doc.documentElement?.innerHTML || "";
    if (/passport\.jd\.com/.test(url) || title.includes("欢迎登录") || doc.querySelector("#loginname, #nloginpwd, #loginsubmit")) {
      throw new Error("京东登录状态已失效，请在浏览器登录京东后重新同步。");
    }
    if (/安全验证|滑块验证/.test(title) || doc.querySelector("#captcha, .captcha-content")) {
      throw new Error("京东出现安全验证，请在浏览器完成验证后再同步。");
    }
    return html;
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
  }

  async function fetchDetail(url) {
    const response = await chrome.runtime.sendMessage({ type: "JD_EXPORT_FETCH", url });
    if (!response?.ok) throw new Error(response?.error || `详情页 HTTP ${response?.status || 0}`);
    return response.text || "";
  }

  function isAllowedDetailUrl(url) {
    return /^https:\/\/(?:order|details)\.(?:jd\.com|yiyaojd\.com)\//.test(String(url || ""));
  }

  function extractPaymentSnippet(text) {
    let index = text.search(/商品总(?:价|额)/);
    if (index < 0) index = text.search(/应付总额/);
    if (index < 0) return "";
    return text.slice(Math.max(0, index - 10), index + 520);
  }

  function applyDetailText(order, url, text) {
    const snippet = extractPaymentSnippet(text);
    if (!snippet) return false;
    order["订单详情链接"] = url;
    if (!order["支付明细原文"]) order["支付明细原文"] = snippet;
    order["付款时间"] = order["付款时间"] || valueByPatterns(text, [/付款时间：\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})/]);
    order["物流公司"] = valueByPatterns(text, [/承运人：\s*(.*?)(?:快递咨询|货运单号：|$)/, /国内物流承运方：\s*(.*?)\s*货运单号：/]) || order["物流公司"] || "";
    order["快递单号"] = valueByPatterns(text, [/货运单号：\s*([A-Za-z0-9-]+)/, /快递单号：\s*([A-Za-z0-9-]+)/]) || order["快递单号"] || "";
    order["商品总价"] = deductionByLabels(text, ["商品总额", "商品总价"]) || parseMoney(valueByPatterns(text, [/商品总(?:价|额)\s*[：:]?\s*([+－-]?\s*[¥￥]?\s*[\d,.]+)/])) || order["商品总价"];
    order["运费"] = deductionByLabels(text, ["运费"]) || order["运费"] || "";
    order["京豆抵扣金额"] = deductionByLabels(text, ["京豆抵扣", "京豆支付", "京豆"]) || order["京豆抵扣金额"] || "";
    order["京东E卡支付"] = deductionByLabels(text, ["京东E卡", "服务E卡", "京东卡", "礼品卡", "E卡"]) || order["京东E卡支付"] || "";
    order["购物金支付"] = deductionByLabels(text, ["购物金抵扣", "购物金支付", "京东购物金", "购物金", "京东超市卡", "超市卡", "膨胀金"]) || order["购物金支付"] || "";
    order["红包抵扣金额"] = deductionByLabels(text, ["红包抵扣", "京享红包", "红包"]) || order["红包抵扣金额"] || "";
    order["详情补充状态"] = "成功";
    return true;
    // 商品总价、运费等网页补充字段更新完毕
  }

  async function callOrderApi(functionId, method, data, extraParams) {
    let timer;
    try {
      const res = await Promise.race([
        chrome.runtime.sendMessage({ type: "DAOGOU_CALL_ORDER_API", functionId, method, data, extraParams }),
        new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false, error: `${functionId} 请求超时(25s)` }), 25000); })
      ]);
      return res || { ok: false, error: "无返回" };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      clearTimeout(timer);
    }
  }

  function newPvid() {
    return "xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx".replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16); });
  }

  function findOrderListInJson(node, depth = 0) {
    if (!node || typeof node !== "object" || depth > 6) return null;
    if (Array.isArray(node.orderList)) return node.orderList;
    for (const key of Object.keys(node)) {
      if (node[key] && typeof node[key] === "object" && !Array.isArray(node[key])) {
        const found = findOrderListInJson(node[key], depth + 1);
        if (found) return found;
      }
    }
    return null;
  }

  function apiImageUrl(raw) {
    const s = String(raw || "");
    if (!s) return "";
    return s.startsWith("//") ? "https:" + s : s;
  }

  function apiItemUrl(itemUrl) {
    const s = String(itemUrl || "");
    if (!s) return "";
    return s.startsWith("//") ? "https:" + s : s;
  }

  function applyApiOrderToRecord(rec, apiOrder) {
    const shipName = String(apiOrder?.shipmentTypeName || "");
    if (shipName) rec["配送方式"] = shipName;
    if (/速配|秒送|外卖/.test(shipName)) rec["订单类型"] = "京东外卖";
    else if (shipName) rec["订单类型"] = "普通商品";
    const itemUrl = apiItemUrl(apiOrder?.itemDetail?.itemUrl);
    if (itemUrl) {
      rec["订单详情链接"] = itemUrl;
      rec._detailUrl = itemUrl;
    }
    if (String(apiOrder?.parentId || "") && String(apiOrder.parentId) !== "0") rec["父订单编号"] = String(apiOrder.parentId);
    let items = [];
    try { items = JSON.parse(rec["商品明细JSON"] || "[]"); } catch (_e) { items = []; }
    const wares = Array.isArray(apiOrder?.wareList) ? apiOrder.wareList : [];
    if (items.length && wares.length) {
      items.forEach((item, idx) => {
        const ware = wares[idx] || wares.find((w) => String(w?.name || "") && String(item["商品名称"] || "").includes(String(w.name).slice(0, 8)));
        if (!ware) return;
        if (!item["商品编号"] && ware.productId) item["商品编号"] = String(ware.productId);
        if (!item["商品图片"] && ware.imgPath) item["商品图片"] = apiImageUrl(ware.imgPath);
        if (!item["商品链接"] && ware.productId && !/速配|秒送|外卖/.test(shipName)) item["商品链接"] = `https://item.jd.com/${ware.productId}.html`;
      });
      rec["商品明细JSON"] = JSON.stringify(items);
      rec["商品编号"] = items.map((i) => i["商品编号"] || "").join("\n");
      rec["商品图片"] = items.map((i) => i["商品图片"] || "").join("\n");
    } else if (wares.length) {
      items = wares.map((w) => ({
        商品编号: String(w.productId || ""),
        商品名称: String(w.name || "未识别商品"),
        数量: String(w.num || 1),
        商品链接: w.productId && !/速配|秒送|外卖/.test(shipName) ? `https://item.jd.com/${w.productId}.html` : "",
        商品图片: apiImageUrl(w.imgPath)
      }));
      rec["商品明细JSON"] = JSON.stringify(items);
      rec["商品编号"] = items.map((i) => i["商品编号"]).join("\n");
      rec["商品名称"] = items.map((i) => i["商品名称"]).join("\n");
      rec["商品数量"] = items.map((i) => i["数量"]).join("\n");
      rec["商品图片"] = items.map((i) => i["商品图片"]).join("\n");
    }
    if (!rec["店铺名称"] || rec["店铺名称"] === "京东") {
      if (apiOrder?.shopInfo?.shopName) rec["店铺名称"] = String(apiOrder.shopInfo.shopName);
    }
    if (!rec["下单时间"] && apiOrder?.dateSubmit) rec["下单时间"] = String(apiOrder.dateSubmit);
    if ((!rec["订单状态"] || rec["订单状态"] === "未知") && apiOrder?.statusInfo?.orderStateName) rec["订单状态"] = String(apiOrder.statusInfo.orderStateName);
  }

  function recordFromApiOrder(apiOrder, rangeLabel) {
    const rec = {
      日期范围: rangeLabel || "",
      订单编号: String(apiOrder.orderId || ""),
      父订单编号: "",
      店铺名称: String(apiOrder?.shopInfo?.shopName || "京东"),
      订单类型: "普通商品",
      商品编号: "",
      商品名称: "",
      商品数量: "",
      商品图片: "",
      实付金额: parseMoney(String(apiOrder?.itemPayInfo?.fistPrice ?? apiOrder?.itemPayInfo?.shouldPay ?? apiOrder?.itemPayInfo?.price ?? "0")),
      支付方式: String(apiOrder?.itemPayInfo?.paymentTypeName || ""),
      付款时间: "",
      京豆抵扣金额: "",
      下单时间: String(apiOrder.dateSubmit || ""),
      订单状态: String(apiOrder?.statusInfo?.orderStateName || ""),
      商品总价: "",
      运费: "",
      详情补充状态: "未请求",
      订单详情链接: "",
      商品明细JSON: "[]",
      _detailUrl: ""
    };
    applyApiOrderToRecord(rec, apiOrder);
    return rec;
  }

  async function enrichPayments(records, baseCount) {
    let okCount = 0;
    let failCount = 0;
    for (let index = 0; index < records.length; index += 1) {
      const rec = records[index];
      const orderId = String(rec["订单编号"] || "");
      if (orderId) {
        const res = await callOrderApi("pcorderop_getPayDetail", "GET", { orderid: orderId }, { pvid: newPvid() });
        const list = res?.result?.json;
        if (res?.ok && Array.isArray(list)) {
          const legs = list.map((l) => {
            const leg = { t: Number(l.payType), b: Number(l.businessType) || 0, m: Number(l.payMoney) || 0 };
            if (l.payEnum !== undefined && l.payEnum !== null) leg.e = Number(l.payEnum) || 0;
            return leg;
          }).filter((l) => Number.isFinite(l.t));
          rec["支付明细原文"] = JSON.stringify(legs);
          const sumOf = (codes) => Math.round(legs.filter((l) => codes.includes(l.t)).reduce((s, l) => s + l.m, 0) * 100) / 100;
          rec["京东E卡支付"] = String(sumOf([4]));
          rec["京豆抵扣金额"] = String(sumOf([18]));
          rec["红包抵扣金额"] = String(sumOf([5]));
          rec["支付明细补充状态"] = "成功";
          okCount += 1;
        } else {
          rec["支付明细补充状态"] = res?.error || "支付明细接口未返回数据";
          failCount += 1;
        }
      }
      if (index % 5 === 0 || index === records.length - 1) {
        chrome.runtime.sendMessage({
          type: "DAOGOU_JD_SYNC_EVENT",
          payload: { phase: "running", message: `正在读取 E卡/购物金支付明细 ${index + 1}/${records.length}`, count: (baseCount || 0) + index + 1 }
        }).catch(() => {});
      }
      await delay(220);
    }
    if (records.length >= 3 && okCount === 0) {
      throw new Error(`支付明细接口请求失败（${failCount} 笔均未成功），请刷新京东订单页确认登录状态后重试`);
    }
    return { okCount, failCount };
  }

  async function enrich(order, baseCount, index, total) {
    const url = order._detailUrl;
    if (!isAllowedDetailUrl(url)) {
      order["详情补充状态"] = "无带 PassKey 的详情链接";
      delete order["收集诊断"];
      return;
    }
    try {
      const response = await chrome.runtime.sendMessage({ type: "JD_EXPORT_FETCH", url });
      const html = response?.text || "";
      if (!response?.ok) throw new Error(response?.error || `详情页 HTTP ${response?.status || 0}`);
      const doc = new DOMParser().parseFromString(html, "text/html");
      assertReadable(doc, url);
      const text = compactText(doc.body?.textContent || "");
      if (applyDetailText(order, url, text)) {
        order["详情补充状态"] = "成功";
      } else {
        order["详情补充状态"] = "详情页未找到费用汇总";
        order["订单详情链接"] = url;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      order["详情补充状态"] = `失败：${message}`;
      order["订单详情链接"] = url;
    }
    delete order["收集诊断"];
    chrome.runtime.sendMessage({
      type: "DAOGOU_JD_SYNC_EVENT",
      payload: { phase: "running", message: `正在补充商品总额/运费等详情 ${index + 1}/${total}`, count: baseCount + index + 1 }
    }).catch(() => {});
  }

  async function prepareProductImages() {
    const images = Array.from(document.querySelectorAll('[class*="productItem-"] img, .goods-item img')).slice(0, 500);
    images.forEach((img) => { img.loading = "eager"; });
    const originalScroll = window.scrollY;
    const viewport = Math.max(600, window.innerHeight || 800);
    const pageHeight = Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0);
    const maxScroll = Math.max(0, pageHeight - viewport);
    const preloadStats = { imageCount: images.length };
    if (maxScroll > 0) {
      const step = Math.min(viewport * 0.75, maxScroll / 78);
      const positions = [];
      for (let y = 0; y < maxScroll; y += Math.max(200, step)) positions.push(y);
      positions.push(maxScroll);
      for (const y of positions.slice(0, 80)) {
        window.scrollTo(0, y);
        if (document.scrollingElement) document.scrollingElement.scrollTop = y;
        window.dispatchEvent(new Event("scroll"));
        document.dispatchEvent(new Event("scroll", { bubbles: true }));
        await delay(75);
      }
    }
    window.scrollTo(0, originalScroll);
    const decodes = images.map((img) => typeof img.decode === "function" ? img.decode().catch(() => {}) : Promise.resolve());
    await Promise.race([Promise.all(decodes), delay(2000)]);
    await delay(120);
    return preloadStats;
  }

  function extractProductPageImage(html, pageUrl) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const image = doc.querySelector("#spec-img, #spec-n1, .product-img img, [class*='main-img'] img, [class*='mainImage'] img");
    const raw = image && (image.getAttribute("data-src") || image.getAttribute("data-lazy-src") || image.getAttribute("src") || "");
    if (raw) {
      try { return new URL(raw, pageUrl).href; } catch (_error) { /* try regex fallback */ }
    }
    const match = html.match(/https?:\\?\/\\?\/img\d+\.360buyimg\.com\/(?:n0|n1|n7|n12)\/[^"'\s<>\\]+?\.(?:jpg|png|webp)/i) || html.match(/\/\/img\d+\.360buyimg\.com\/(?:n0|n1|n7|n12)\/[^"'\s<>\\]+?\.(?:jpg|png|webp)/i);
    return match ? new URL(match[0].replaceAll("\\/", "/"), pageUrl).href : "";
  }

  function imageFromDetailNode(node, baseUrl) {
    const images = node ? (node.tagName === "IMG" ? [node] : Array.from(node.querySelectorAll("img"))) : [];
    for (const image of images) {
      const raw = image.getAttribute("data-src") || image.getAttribute("data-lazy-src") || image.getAttribute("data-original") || image.currentSrc || image.getAttribute("src") || "";
      if (raw && !raw.startsWith("data:image/gif")) {
        try { return new URL(raw, baseUrl).href; } catch (_error) { /* next candidate */ }
      }
    }
    return "";
  }

  function findImageForItem(doc, item, baseUrl) {
    const sku = String(item["商品编号"] || "");
    const name = clean(item["商品名称"] || "");
    if (sku) {
      const link = Array.from(doc.querySelectorAll("a[href]")).find((anchor) => String(anchor.getAttribute("href") || "").includes(sku));
      let current = link;
      for (let level = 0; current && level < 5; level += 1, current = current.parentElement) {
        const found = imageFromDetailNode(current, baseUrl);
        if (found) return found;
      }
    }
    if (name) {
      const key = name.slice(0, Math.min(14, name.length));
      const candidates = Array.from(doc.querySelectorAll("tr, li, div")).filter((node) => clean(node.textContent).includes(key) && node.querySelector("img")).sort((a, b) => clean(a.textContent).length - clean(b.textContent).length);
      for (const candidate of candidates.slice(0, 5)) {
        const found = imageFromDetailNode(candidate, baseUrl);
        if (found) return found;
      }
    }
    return "";
  }

  async function fillMissingImages(page) {
    let fallbackFilled = 0;
    for (const order of page.orders) {
      let items = [];
      try { items = JSON.parse(order["商品明细JSON"] || "[]"); } catch (_error) { continue; }
      if (!items.some((item) => !item["商品图片"]) || !order._detailUrl) continue;
      try {
        const html = await fetchDetail(order._detailUrl);
        const doc = new DOMParser().parseFromString(html, "text/html");
        const detailImages = Array.from(new Set(Array.from(doc.querySelectorAll("img")).map((img) => imageFromDetailNode(img, order._detailUrl)).filter((url) => url && /360buyimg\.com/.test(url) && !/logo|icon|favicon/i.test(url))));
        let changed = false;
        items.forEach((item, index) => {
          if (item["商品图片"]) return;
          const found = findImageForItem(doc, item, order._detailUrl) || detailImages[index] || detailImages[0] || "";
          if (found) { item["商品图片"] = found; changed = true; fallbackFilled += 1; }
        });
        if (changed) {
          order["商品明细JSON"] = JSON.stringify(items);
          order["商品图片"] = items.map((item) => item["商品图片"] || "").join("\n");
        }
      } catch (_error) { /* leave placeholder when detail is unavailable */ }
      await delay(160);
    }
    page.diagnostics.withImageCount = page.orders.reduce((sum, order) => { try { return sum + JSON.parse(order["商品明细JSON"] || "[]").filter((item) => item["商品图片"]).length; } catch (_error) { return sum; } }, 0);
    page.diagnostics.fallbackImageCount = fallbackFilled;
  }

  async function readRenderedPage(message) {
    assertReadable(document, location.href);
    const urlObj = new URL(location.href);
    const pageNum = Number(urlObj.searchParams.get("page")) || Number(message.expectedPage) || 1;
    const dateVal = Number(urlObj.searchParams.get("d")) || 2;
    const statusVal = urlObj.searchParams.get("s") || "4096";
    const listApi = await callOrderApi("pcorder_center_list", "POST", { page: pageNum, d: dateVal, s: statusVal }, { source: "pc_order_center" });
    const listJson = listApi?.result?.json || {};
    const apiOrders = (Array.isArray(listJson?.data?.orderList) ? listJson.data.orderList : null) || findOrderListInJson(listJson) || [];

    try { await prepareProductImages(); } catch (_error) { /* API data still available */ }
    const page = core.parsePage(document, location.href, message.rangeLabel || "");
    if (!page.diagnostics) page.diagnostics = {};

    const byId = new Map(page.orders.map((o) => [String(o["订单编号"] || ""), o]));
    for (const rec of page.orders) {
      const apiOrder = apiOrders.find((a) => String(a?.orderId || "") === String(rec["订单编号"] || ""));
      if (apiOrder) applyApiOrderToRecord(rec, apiOrder);
      if (!rec._detailUrl && isAllowedDetailUrl(rec["订单详情链接"])) rec._detailUrl = rec["订单详情链接"];
    }
    for (const apiOrder of apiOrders) {
      const id = String(apiOrder?.orderId || "");
      if (id && !byId.has(id)) {
        const rec = recordFromApiOrder(apiOrder, message.rangeLabel || "");
        byId.set(id, rec);
        page.orders.push(rec);
      }
    }
    if (page.orders.length) page.hasEmptyState = false;

    try { await fillMissingImages(page); } catch (_error) { /* images already filled from API where possible */ }

    if (!page.orders.length && !page.hasEmptyState) {
      const d = page.diagnostics;
      const error = new Error(`已打开订单页，但未识别到订单（识别到新版卡片 ${d.modernCards} 个、旧版分组 ${d.legacyGroups} 个，接口订单 ${apiOrders.length} 个，页面正文 ${d.bodyLength} 字）。请确认该页在浏览器中能正常显示订单。`);
      error.diagnostics = d;
      throw error;
    }

    let payStats = { okCount: 0, failCount: 0 };
    if (message.collectPayments !== false && page.orders.length) {
      payStats = await enrichPayments(page.orders, message.baseCount || 0);
    }

    if (message.includeDetails) {
      const withUrl = page.orders.filter((o) => isAllowedDetailUrl(o._detailUrl));
      for (let index = 0; index < withUrl.length; index += 1) {
        await enrich(withUrl[index], message.baseCount || 0, index, withUrl.length);
        await delay(250);
      }
    }
    page.diagnostics.apiOrderCount = apiOrders.length;
    page.diagnostics.payDetailOk = payStats.okCount;
    page.diagnostics.payDetailFail = payStats.failCount;
    page.diagnostics.withImageCount = page.orders.reduce((sum, order) => { try { return sum + JSON.parse(order["商品明细JSON"] || "[]").filter((item) => item["商品图片"]).length; } catch (_error) { return sum; } }, 0);
    page.diagnostics.productCount = page.orders.reduce((sum, order) => { try { return sum + JSON.parse(order["商品明细JSON"] || "[]").length; } catch (_error) { return sum; } }, 0);
    page.orders.forEach((order) => { delete order._detailUrl; });
    return page;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "DAOGOU_READ_RENDERED_PAGE") return false;
    readRenderedPage(message)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        diagnostics: error?.diagnostics || { pageUrl: location.href, title: document.title, bodyLength: clean(document.body?.textContent).length }
      }));
    return true;
  });
})();
