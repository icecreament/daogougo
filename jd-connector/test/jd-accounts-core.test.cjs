const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../jd-accounts-core.js");

test("serializeCookieHeader 按名称去重并优先 .jd.com 域，pin 解码正确", () => {
  const cookies = [
    { name: "pt_key", value: "K1", domain: "api.m.jd.com", path: "/" },
    { name: "pt_key", value: "K-BROAD", domain: ".jd.com", path: "/" },
    { name: "pt_pin", value: "alice%40test", domain: ".jd.com", path: "/" },
  ];
  const header = core.serializeCookieHeader(cookies);
  assert.equal(header, "pt_key=K-BROAD; pt_pin=alice%40test");
  assert.equal(core.extractPin(cookies), "alice@test");
  assert.equal(core.hasSessionCookies(cookies), true);
  assert.equal(core.hasSessionCookies([{ name: "pin", value: "x", domain: ".jd.com" }]), false);
});

test("cookieSetDetails 正确处理 hostOnly 与过期时间", () => {
  const hostOnly = { name: "a", value: "1", domain: "order.jd.com", path: "/", hostOnly: true, secure: true, session: true, httpOnly: true };
  const d1 = core.cookieSetDetails(hostOnly);
  assert.equal(d1.domain, undefined);
  assert.equal(d1.url, "https://order.jd.com/");
  assert.equal(d1.expirationDate, undefined);

  const domainCookie = { name: "pt_key", value: "abc", domain: ".jd.com", path: "/", hostOnly: false, secure: true, session: false, expirationDate: 1800000000, httpOnly: true, sameSite: "no_restriction" };
  const d2 = core.cookieSetDetails(domainCookie);
  assert.equal(d2.domain, ".jd.com");
  assert.equal(d2.expirationDate, 1800000000);
  assert.equal(d2.sameSite, "no_restriction");
});

test("planCookieRestore 清除扫码新增的账号凭证并恢复原凭证", () => {
  const before = [
    { name: "pt_key", value: "OLD_A", domain: ".jd.com", path: "/" },
    { name: "pt_pin", value: "accA", domain: ".jd.com", path: "/" },
    { name: "__jda", value: "dev1", domain: ".jd.com", path: "/" },
  ];
  const after = [
    { name: "pt_key", value: "NEW_B", domain: ".jd.com", path: "/" },
    { name: "pt_pin", value: "accB", domain: ".jd.com", path: "/" },
    { name: "wlfstk_smdl", value: "tmp", domain: "passport.jd.com", path: "/" },
    { name: "__jda", value: "dev1", domain: ".jd.com", path: "/" },
  ];
  const plan = core.planCookieRestore(before, after);
  assert.deepEqual(plan.toRemove.map((c) => `${c.name}=${c.value}`).sort(), ["pt_key=NEW_B", "pt_pin=accB", "wlfstk_smdl=tmp"].sort());
  assert.deepEqual(plan.toSet.map((c) => `${c.name}=${c.value}`).sort(), ["pt_key=OLD_A", "pt_pin=accA"].sort());
});

test("DNR 规则按 tabId 或后台 [-1] 隔离 Cookie 头", () => {
  const rA = core.buildWorkerRules([50000, 50001, 50002], 111, "pt_key=AAA");
  const rB = core.buildWorkerRules([50002, 50003], 222, "pt_key=BBB");
  assert.deepEqual(rA[0].condition.tabIds, [111]);
  assert.deepEqual(rB[0].condition.tabIds, [222]);
  assert.equal(rA[0].action.requestHeaders[0].value, "pt_key=AAA");
  assert.equal(rA[1].action.responseHeaders[0].header, "set-cookie");
  assert.ok(rA[0].condition.requestDomains.includes("jd.com"));
  assert.deepEqual(rA[0].condition.resourceTypes, ["xmlhttprequest", "other"]);

  const sw = core.buildServiceWorkerRules([49001, 49002], "pt_key=CCC");
  assert.deepEqual(sw[0].condition.tabIds, [-1]);
  assert.equal(sw[0].action.requestHeaders[0].value, "pt_key=CCC");

  assert.deepEqual(core.allocateRulePair(new Set([50000, 50001, 50002])), [50004, 50005, 50006]);
  assert.equal(rA.length, 3);
  assert.equal(rA[2].action.type, "block");
});

test("toPublicAccount 绝不泄露 Cookie 内容到页面上下文", () => {
  const pub = core.toPublicAccount({
    id: "a1", pin: "accA", label: "主号", cookieHeader: "pt_key=SECRET", cookies: [{ name: "pt_key", value: "SECRET" }],
    createdAt: "t", updatedAt: "t", lastStatus: "ok",
  });
  assert.equal(pub.label, "主号");
  assert.equal("cookieHeader" in pub, false);
  assert.equal("cookies" in pub, false);
  assert.equal(JSON.stringify(pub).includes("SECRET"), false);
});

test("cookieHeaderValue 提取指定 Cookie 且不受空格干扰", () => {
  const header = "pt_key=K1; 3AB9D23F7A4B3CSS=jdd03ABC123; __jda=76161171.abc.123";
  assert.equal(core.cookieHeaderValue(header, "3AB9D23F7A4B3CSS"), "jdd03ABC123");
  assert.equal(core.cookieHeaderValue(header, "__jda"), "76161171.abc.123");
  assert.equal(core.cookieHeaderValue(header, "missing"), "");
});

test("classifyWorkerLanding 区分签名页、风控验证页、登录页与其他跳转", () => {
  assert.equal(core.classifyWorkerLanding("https://www.jd.com/").kind, "ready");
  assert.equal(core.classifyWorkerLanding("https://www.jd.com/?from=pc").kind, "ready");
  assert.equal(core.classifyWorkerLanding("https://cfe.m.jd.com/privatedomain/risk_handler/03101900/?ev").kind, "risk");
  assert.equal(core.classifyWorkerLanding("https://passport.jd.com/new/login.aspx?ReturnUrl=x").kind, "login");
  assert.equal(core.classifyWorkerLanding("about:blank").kind, "other");
  assert.equal(core.classifyWorkerLanding("").kind, "other");
});
