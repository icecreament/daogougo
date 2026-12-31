(function attachAccountsCore(root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.JdAccountsCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createAccountsCore() {
  const AUTH_COOKIE_NAMES = new Set(["pt_key", "pt_pin", "thor", "pin", "pwdt_id", "PTONE", "pt_key_web"]);

  function cookieKey(cookie) {
    return `${String(cookie.name || "")}|${String(cookie.domain || "")}|${String(cookie.path || "/")}`;
  }

  function cookieRemoveUrl(cookie) {
    const host = String(cookie.domain || "jd.com").replace(/^\./, "");
    const protocol = cookie.secure ? "https:" : "http:";
    const rawPath = String(cookie.path || "/");
    const path = rawPath.startsWith("/") ? rawPath : "/";
    return `${protocol}//${host}${path}`;
  }

  function dedupeCookieList(cookies) {
    const list = Array.isArray(cookies) ? cookies : [];
    const chosen = new Map();
    const rank = (c) => {
      let score = 0;
      const domain = String(c.domain || "");
      if (domain === ".jd.com" || domain === "jd.com") score += 100;
      score -= Math.min(50, domain.length) * 0.1;
      if (c.hostOnly === false) score += 5;
      if (c.expirationDate) score += Math.min(1000, Number(c.expirationDate)) / 1000000000;
      return score;
    };
    for (const c of list) {
      if (!c || !c.name || c.value === undefined || c.value === null) continue;
      const prev = chosen.get(c.name);
      if (!prev || rank(c) >= rank(prev)) chosen.set(c.name, c);
    }
    return Array.from(chosen.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  function serializeCookieHeader(cookies) {
    return dedupeCookieList(cookies).map((c) => `${c.name}=${c.value}`).join("; ");
  }

  function cookieHeaderValue(cookieHeader, name) {
    const prefix = `${String(name || "")}=`;
    for (const part of String(cookieHeader || "").split(";")) {
      const item = part.trim();
      if (item.startsWith(prefix)) return item.slice(prefix.length);
    }
    return "";
  }

  // 后台签名页落地结果分类：区分京东安全验证页与登录页，便于保留标签页给用户处理
  function classifyWorkerLanding(url) {
    const u = String(url || "");
    if (/cfe\.m\.jd\.com\/privatedomain\/risk_handler|\/risk_handler\//.test(u)) return { kind: "risk" };
    if (/passport\.jd\.com/.test(u)) return { kind: "login" };
    if (/^https:\/\/www\.jd\.com\//.test(u)) return { kind: "ready" };
    return { kind: "other" };
  }

  function decodeCookieValue(value) {
    const text = String(value || "");
    try { return decodeURIComponent(text); } catch (_error) { return text; }
  }

  function extractPin(cookies) {
    const list = Array.isArray(cookies) ? cookies : [];
    const find = (name) => list.find((c) => c && c.name === name && c.value && String(c.value).trim() !== "");
    const ptPin = find("pt_pin");
    if (ptPin) return decodeCookieValue(ptPin.value).trim();
    const pin = find("pin");
    if (pin) return decodeCookieValue(pin.value).trim();
    const pwdt = find("pwdt_id");
    if (pwdt) return decodeCookieValue(pwdt.value).trim();
    return "";
  }

  function hasSessionCookies(cookies) {
    const list = Array.isArray(cookies) ? cookies : [];
    const names = new Set(list.map((c) => c && c.name));
    return (names.has("pt_key") && (names.has("pt_pin") || names.has("pin"))) || (names.has("thor") && names.has("pin"));
  }

  function pickAuthCookies(cookies) {
    return (Array.isArray(cookies) ? cookies : []).filter((c) => c && AUTH_COOKIE_NAMES.has(c.name));
  }

  function cookieSetDetails(cookie) {
    const details = {
      url: cookieRemoveUrl(cookie),
      name: cookie.name,
      value: String(cookie.value ?? ""),
      path: cookie.path || "/",
      secure: Boolean(cookie.secure),
      httpOnly: Boolean(cookie.httpOnly),
    };
    if (!cookie.hostOnly && cookie.domain) details.domain = cookie.domain;
    if (cookie.sameSite && ["unspecified", "no_restriction", "lax", "strict"].includes(cookie.sameSite)) details.sameSite = cookie.sameSite;
    if (!cookie.session && typeof cookie.expirationDate === "number" && Number.isFinite(cookie.expirationDate)) {
      details.expirationDate = cookie.expirationDate;
    }
    if (cookie.storeId) details.storeId = cookie.storeId;
    return details;
  }

  // Pure plan: which post-login cookies to remove and which pre-login cookies to write back.
  function planCookieRestore(beforeCookies, afterCookies) {
    const beforeMap = new Map();
    const afterMap = new Map();
    for (const c of beforeCookies || []) beforeMap.set(cookieKey(c), c);
    for (const c of afterCookies || []) afterMap.set(cookieKey(c), c);
    const toRemove = [];
    for (const [key, after] of afterMap.entries()) {
      const before = beforeMap.get(key);
      if (!before || before.value !== after.value) toRemove.push(after);
    }
    const toSet = [];
    for (const [key, before] of beforeMap.entries()) {
      const after = afterMap.get(key);
      if (!after || before.value !== after.value) toSet.push(before);
    }
    return { toRemove, toSet };
  }

  function buildCookieHeaderRules(ruleIds, condition, cookieHeader) {
    return [
      {
        id: ruleIds[0],
        priority: 100,
        action: {
          type: "modifyHeaders",
          requestHeaders: [{ header: "cookie", operation: "set", value: String(cookieHeader || "") }],
        },
        condition: { ...condition, requestDomains: ["jd.com"], resourceTypes: ["xmlhttprequest", "other"] },
      },
      {
        id: ruleIds[1],
        priority: 90,
        action: {
          type: "modifyHeaders",
          responseHeaders: [{ header: "set-cookie", operation: "remove" }],
        },
        condition: { ...condition, requestDomains: ["jd.com"], resourceTypes: ["xmlhttprequest", "other"] },
      },
    ];
  }

  function buildWorkerRules(ruleIds, tabId, cookieHeader) {
    const rules = buildCookieHeaderRules(ruleIds, { tabIds: [Number(tabId)] }, cookieHeader);
    if (ruleIds[2] !== undefined) {
      rules.push({
        id: ruleIds[2],
        priority: 80,
        action: { type: "block" },
        condition: { tabIds: [Number(tabId)], resourceTypes: ["image", "media", "font"] },
      });
    }
    return rules;
  }

  function buildServiceWorkerRules(ruleIds, cookieHeader) {
    return buildCookieHeaderRules(ruleIds, { tabIds: [-1] }, cookieHeader);
  }

  function sanitizeLabel(value, fallback) {
    const text = String(value || "").replace(/\s+/g, " ").trim().slice(0, 40);
    return text || String(fallback || "");
  }

  function toPublicAccount(account) {
    if (!account) return null;
    return {
      id: String(account.id),
      pin: String(account.pin || ""),
      label: String(account.label || account.pin || ""),
      createdAt: account.createdAt || "",
      updatedAt: account.updatedAt || "",
      lastStatus: account.lastStatus || "unknown",
      lastCheckedAt: account.lastCheckedAt || "",
      lastMessage: account.lastMessage || "",
    };
  }

  function allocateRulePair(usedIds) {
    const used = usedIds instanceof Set ? usedIds : new Set(usedIds || []);
    for (let base = 50000; base < 99000; base += 4) {
      if (!used.has(base) && !used.has(base + 1) && !used.has(base + 2)) return [base, base + 1, base + 2];
    }
    throw new Error("没有可用的会话规则编号，请重启浏览器后重试");
  }

  return {
    cookieKey,
    cookieRemoveUrl,
    dedupeCookieList,
    serializeCookieHeader,
    cookieHeaderValue,
    classifyWorkerLanding,
    extractPin,
    hasSessionCookies,
    pickAuthCookies,
    cookieSetDetails,
    planCookieRestore,
    buildWorkerRules,
    buildServiceWorkerRules,
    sanitizeLabel,
    toPublicAccount,
    allocateRulePair,
  };
});
