(function attachCore(root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.JdLocalOrderCore = Object.assign(root.JdLocalOrderCore || {}, api);
})(typeof globalThis !== "undefined" ? globalThis : this, function createCore() {
  function clean(value) {
    return String(value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  }

  function textOf(node, selector) {
    const target = node && node.querySelector ? node.querySelector(selector) : null;
    return target ? clean(target.textContent) : "";
  }

  function allText(node, selector) {
    return node ? Array.from(node.querySelectorAll(selector)).map((item) => clean(item.textContent)).filter(Boolean) : [];
  }

  function absoluteUrl(href, document) {
    if (!href) return "";
    try {
      return new URL(href, document.location.href).href;
    } catch (_error) {
      return "";
    }
  }

  function hrefOf(node, selectors, document) {
    for (const selector of selectors) {
      const target = node.querySelector(selector);
      if (target) {
        const href = absoluteUrl(target.getAttribute("href"), document);
        if (href) return href;
      }
    }
    return "";
  }

  function productIdFrom(url) {
    const text = String(url || "");
    const match = text.match(/item\.jd\.com\/(\d+)/i) || text.match(/(\d{5,})\.html/) || text.match(/[?&](?:wareId|skuId|sku_id|productId)=(\d+)/i) || text.match(/\/(?:product|ware)\/(\d+)/i);
    return match ? match[1] : "";
  }

  function hasStandardGoodsLink(item) {
    return Boolean(item.id) || /\.html(?:[?#]|$)/i.test(item.url || "");
  }

  const TAKEOUT_TEXT_RE = /京东外卖|品质外卖|外卖订单|^外卖$|京东秒送|秒送/;
  const TAKEOUT_TAG_EXACT_RE = /^(?:京东外卖|品质外卖|京东秒送|秒送|外卖)$/;
  const TAKEOUT_URL_RE = /(?:\/\/(?:[^/]*\.)?(?:ms\.jd\.com|daojia\.jd\.com|jddj\.com)(?:[/:]|$)|waimai|takeout)/i;

  function detectTakeout(node, shopName, detailUrl, items) {
    if (TAKEOUT_TEXT_RE.test(clean(shopName)) || TAKEOUT_URL_RE.test(String(detailUrl || ""))) return true;
    if (node && node.querySelectorAll) {
      const tagSelector = '[class*="tag"], [class*="Tag"], [class*="label"], [class*="Label"], [class*="badge"], [class*="Badge"], [class*="shopNames-"], [class*="order-shop"], .order-shop, .shop-txt';
      for (const el of node.querySelectorAll(tagSelector)) {
        const text = clean(el.textContent);
        if (text && text.length <= 40 && TAKEOUT_TEXT_RE.test(text)) return true;
      }
      for (const el of node.querySelectorAll("span, em, i, div, a, img")) {
        const text = clean(el.getAttribute?.("alt") || (el.children && el.children.length ? "" : el.textContent));
        if (TAKEOUT_TAG_EXACT_RE.test(text)) return true;
      }
      for (const anchor of node.querySelectorAll("a[href]")) {
        if (TAKEOUT_URL_RE.test(anchor.getAttribute("href") || "")) return true;
      }
    }
    if ((items || []).some((item) => TAKEOUT_URL_RE.test(item.url || ""))) return true;
    // 京东 PC 列表的外卖/即时生活订单通常没有 item.jd.com 或 .html 商品链接，且店铺为门店名。
    return Boolean(items && items.length && shopName !== "京东" && !shopName.includes("京东自营") && items.every((item) => !hasStandardGoodsLink(item)));
  }

  function detailUrlFromCard(card, document) {
    const direct = hrefOf(card, ['a[class*="detailLink-"]', '[class*="detailLink-"] a[href]', 'a[href*="orderid" i]', 'a[href*="/normal/item"]'], document);
    if (direct) return direct;
    for (const anchor of card.querySelectorAll("a[href]")) {
      const text = clean(anchor.textContent);
      const href = anchor.getAttribute("href") || "";
      if ((/详情/.test(text) || /orderid=|order_id=|detail/i.test(href)) && !/item\.jd\.com/i.test(href)) {
        const abs = absoluteUrl(href, document);
        if (abs) return abs;
      }
    }
    return "";
  }

  function imageFrom(item, document) {
    const image = item.querySelector('[class*="productImg-"] img, [class*="productImage-"] img, [class*="imgBox-"] img, .p-img img') || item.querySelector("img");
    if (image) {
      const raw = image.getAttribute("data-lazy-src") || image.getAttribute("data-src") || image.getAttribute("data-original") || image.getAttribute("data-lazyload") || image.currentSrc || image.getAttribute("src") || "";
      if (raw && !raw.startsWith("data:image/gif")) return absoluteUrl(raw, document);
    }
    for (const node of [item, ...item.querySelectorAll("*")].slice(0, 80)) {
      for (const attr of node.attributes || []) {
        const match = String(attr.value).match(/(?:https?:)?\/\/img\d+\.360buyimg\.com\/[^"'\s<>]+?\.(?:jpg|png|webp)/i);
        if (match) return absoluteUrl(match[0], document);
      }
    }
    const backgroundHost = item.querySelector('[style*="background-image"], [class*="productImg-"], [class*="productImage-"], [class*="imgBox-"]');
    if (backgroundHost) {
      let background = backgroundHost.style?.backgroundImage || "";
      try { background = background || document.defaultView.getComputedStyle(backgroundHost).backgroundImage || ""; } catch (_error) { /* ignore computed style failures */ }
      const match = background.match(/url\(\s*["']?(.*?)["']?\s*\)/);
      if (match?.[1] && !match[1].startsWith("data:image/gif")) return absoluteUrl(match[1], document);
    }
    const fallback = image && (image.getAttribute("src") || "");
    return fallback && !fallback.startsWith("data:image/gif") ? absoluteUrl(fallback, document) : "";
  }

  function productFromLegacy(item, document) {
    const link = item.querySelector(".p-name a, .p-name a.a-link");
    const url = link ? absoluteUrl(link.getAttribute("href"), document) : "";
    const sku = item.getAttribute("data-sku") || item.getAttribute("data-productid") || "";
    return {
      id: sku || productIdFrom(url),
      name: clean(link ? link.textContent : textOf(item, ".p-name")),
      quantity: Math.max(1, Number(clean(textOf(item, ".goods-number")).replace(/^[xX×]\s*/, "")) || 1),
      url: url ? url.split("?")[0] : "",
      image: imageFrom(item, document)
    };
  }

  function productFromCard(item, document) {
    let url = hrefOf(item, ['a[href*="item.jd.com"]', 'a[href*=".html"]'], document);
    if (!url) {
      const link = Array.from(item.querySelectorAll("a[href]")).find((a) => {
        const href = a.getAttribute("href") || "";
        return href && !/^javascript:/i.test(href) && href !== "#";
      });
      if (link) url = absoluteUrl(link.getAttribute("href"), document);
    }
    const title = textOf(item, '[class*="productTitle-"]') || textOf(item, 'a[href*="item.jd.com"]') || textOf(item, "h3");
    const countText = textOf(item, '[class*="countNum-"]') || textOf(item, '[class*="productCount-"]');
    const quantityMatch = countText.match(/\d+/);
    return {
      id: productIdFrom(url),
      name: title,
      quantity: Math.max(1, Number(quantityMatch ? quantityMatch[0] : 1) || 1),
      url: url || "",
      image: imageFrom(item, document)
    };
  }

  function legacyAmount(row) {
    const parts = allText(row, ".amount span");
    const amount = parts.find((part) => /[¥￥]/.test(part)) || clean(textOf(row, ".amount")).match(/[¥￥]\s*[\d,.]+/)?.[0] || "";
    const method = parts.find((part) => !/[¥￥]/.test(part)) || "";
    return { amount, method };
  }

  function parseLegacyGroups(document) {
    const groups = Array.from(document.querySelectorAll("table.order-tb tbody, tbody[id^='tb-'], .td-void > tbody"));
    const seen = new Set();
    const orders = [];
    for (const group of groups) {
      if (seen.has(group) || group.getAttribute("id")?.startsWith("parent-")) continue;
      seen.add(group);
      const header = group.querySelector(".tr-th") || group.querySelector("tr:first-child");
      const bodyRows = Array.from(group.querySelectorAll("tr.tr-bd")).length
        ? Array.from(group.querySelectorAll("tr.tr-bd"))
        : Array.from(group.querySelectorAll("tr")).filter((row) => row.querySelector(".goods-item"));
      if (!header || !bodyRows.length) continue;
      const numberText = clean(textOf(header, ".number")) || clean(textOf(header, '[name="orderIdLinks"]'));
      const orderId = numberText.match(/\d{6,}/)?.[0] || group.getAttribute("id")?.replace(/^tb-/, "") || "";
      if (!orderId || !/\d{6,}/.test(orderId)) continue;
      const orderedAt = textOf(header, ".dealtime") || clean(textOf(header, ".tr-th td")).match(/\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2}:\d{2})?/)?.[0] || "";
      const shopName = textOf(header, ".order-shop") || textOf(header, ".shop-txt") || "京东";
      const items = [];
      let amount = "";
      let method = "";
      let status = "";
      let detailUrl = hrefOf(header, ['a[href*="orderid"]'], document);
      let inherited = { amount: "", method: "", status: "" };
      for (const row of bodyRows) {
        const rowAmount = legacyAmount(row);
        const statusParts = allText(row, ".status span, .status em, .status b");
        const rowStatus = statusParts.find((part) => !/^[+＋]/.test(part)) || textOf(row, ".order-status");
        inherited = { amount: rowAmount.amount || inherited.amount, method: rowAmount.method || inherited.method, status: rowStatus || inherited.status };
        amount = amount || inherited.amount;
        method = method || inherited.method;
        status = status || inherited.status;
        detailUrl = detailUrl || hrefOf(row, [".status a[href*='orderid']", 'a[href*="orderid"]'], document);
        for (const productNode of row.querySelectorAll(".goods-item")) items.push(productFromLegacy(productNode, document));
      }
      if (items.length) orders.push({ orderId, orderedAt, shopName, amount, method, status, detailUrl, items, isTakeout: detectTakeout(group, shopName, detailUrl, items) });
    }
    return orders;
  }

  function parseModernCards(document) {
    const cards = Array.from(document.querySelectorAll('[class*="orderCard-"]'));
    const orders = [];
    for (const card of cards) {
      const productNodes = Array.from(card.querySelectorAll('[class*="productItem-"]')).filter((node) => !node.parentElement?.closest('[class*="productItem-"]'));
      if (!productNodes.length) continue;
      const idText = textOf(card, '[class*="orderMetas-"] [class*="metaValue-"]') || clean(card.textContent).match(/订单号\s*[:：]?\s*(\d{6,})/)?.[0] || "";
      const orderId = idText.match(/\d{6,}/)?.[0] || "";
      if (!orderId) continue;
      const price = card.querySelector('[class*="priceRow-"]');
      let amount = "";
      if (price) {
        const pieces = ["priceSymbol-", "priceInteger-", "priceDecimal-"].map((part) => textOf(price, `[class*="${part}"]`));
        amount = pieces.join("") || clean(price.textContent).match(/[¥￥]?\s*[\d,.]+/)?.[0] || "";
      }
      const detailUrl = detailUrlFromCard(card, document);
      const items = productNodes.map((node) => productFromCard(node, document)).filter((item) => item.name);
      const shopName = textOf(card, '[class*="shopNames-"]') || "京东";
      orders.push({
        orderId,
        orderedAt: textOf(card, '[class*="orderTime-"] [class*="metaValue-"]') || clean(card.textContent).match(/\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}/)?.[0] || "",
        shopName,
        amount,
        method: textOf(card, '[class*="paymentTypeName-"]'),
        status: textOf(card, '[class*="statusText-"]') || textOf(card, '[class*="orderStatus-"]'),
        detailUrl,
        items,
        isTakeout: detectTakeout(card, shopName, detailUrl, items)
      });
    }
    return orders;
  }

  function parseMoney(value) {
    const match = String(value || "").replace(/,/g, "").match(/[-+－]?\s*[¥￥]?\s*(\d+(?:\.\d+)?)/);
    return match ? match[1] : "";
  }

  function deductionByLabels(text, labels) {
    const compact = String(text || "").replace(/\s+/g, " ");
    for (const label of labels) {
      const pattern = new RegExp(`${label}(?!\\s*(?:余额|面值|数量|张数|充值|可|满))(?:\\([^)]{0,20}\\))?\\s*(?:抵扣|支付)?\\s*[：:]?\\s*([+－-]?\\s*[¥￥]\\s*[\\d,]+(?:\\.\\d+)?)`);
      const match = compact.match(pattern);
      if (match?.[1]) return parseMoney(match[1]);
    }
    return "";
  }

  function toRecord(order, rangeLabel) {
    const products = order.items;
    return {
      日期范围: rangeLabel || "",
      订单编号: order.orderId,
      父订单编号: "",
      店铺名称: order.shopName,
      订单类型: order.isTakeout ? "京东外卖" : "普通商品",
      商品编号: products.map((item) => item.id).join("\n"),
      商品名称: products.map((item) => item.name).join("\n"),
      商品数量: products.map((item) => String(item.quantity)).join("\n"),
      商品图片: products.map((item) => item.image || "").join("\n"),
      实付金额: parseMoney(order.amount),
      支付方式: order.method,
      付款时间: "",
      京豆抵扣金额: "",
      下单时间: order.orderedAt,
      订单状态: order.status,
      商品总价: "",
      运费: "",
      详情补充状态: "未请求",
      订单详情链接: order.detailUrl || "",
      商品明细JSON: JSON.stringify(products.map((item) => ({ 商品编号: item.id, 商品名称: item.name, 数量: String(item.quantity), 商品链接: item.url, 商品图片: item.image || "" }))),
      _detailUrl: order.detailUrl || ""
    };
  }

  function getPageInfo(document, currentUrl) {
    const currentPage = Number(new URL(currentUrl).searchParams.get("page") || 1) || 1;
    const bodyText = clean(document.body?.textContent);
    const fromText = Number(bodyText.match(/共\s*(\d+)\s*页/)?.[1] || 0);
    const linkPages = Array.from(document.querySelectorAll("a[href]")).map((anchor) => {
      try { return Number(new URL(anchor.getAttribute("href"), currentUrl).searchParams.get("page") || 0); } catch (_error) { return 0; }
    }).filter(Boolean);
    const totalPages = fromText || linkPages.length ? Math.max(fromText, currentPage, ...linkPages) : null;
    const nextNode = Array.from(document.querySelectorAll("a, button")).find((node) => clean(node.textContent) === "下一页");
    const nextDisabled = Boolean(document.querySelector(".next-disabled, [class*='paginationNext'] [class*='disabled-']")) || Boolean(nextNode?.matches("[disabled], .disabled, [aria-disabled='true']"));
    return {
      currentPage,
      totalPages,
      hasNext: totalPages ? totalPages > currentPage : !nextDisabled && Boolean(nextNode || document.querySelector(".next, [class*='next-']")),
      hasEmptyState: Boolean(document.querySelector(".empty-box, [class*='empty-'], [class*='Empty-']")) || /暂无订单|没有相关订单|您还没有.*订单|暂无相关订单/.test(bodyText)
    };
  }

  function parsePage(document, currentUrl, rangeLabel) {
    const legacy = parseLegacyGroups(document);
    const modern = modernCardsOrEmpty(document, legacy);
    const byId = new Map();
    for (const order of [...legacy, ...modern]) if (!byId.has(order.orderId)) byId.set(order.orderId, order);
    const info = getPageInfo(document, currentUrl);
    return {
      ...info,
      pageUrl: currentUrl,
      title: document.title || "",
      orders: Array.from(byId.values()).map((order) => toRecord(order, rangeLabel)),
      diagnostics: {
        legacyGroups: document.querySelectorAll("table.order-tb tbody, tbody[id^='tb-'], .td-void > tbody").length,
        modernCards: document.querySelectorAll('[class*="orderCard-"]').length,
        parsedOrders: byId.size,
        productCount: Array.from(byId.values()).reduce((sum, order) => sum + order.items.length, 0),
        withImageCount: Array.from(byId.values()).reduce((sum, order) => sum + order.items.filter((item) => item.image).length, 0),
        bodyLength: clean(document.body?.textContent).length,
        hasEmptyState: info.hasEmptyState
      }
    };
  }

  function modernCardsOrEmpty(document, legacy) {
    const modern = parseModernCards(document);
    return modern.length || legacy.length ? modern : [];
  }

  return { parsePage, parseMoney, deductionByLabels };
});
