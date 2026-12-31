const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../jd-api-sync-core.js");
const plan = require("../jd-sync-plan.js");

test("orderRecordFromApi 映射金额、图片、外卖、PassKey 链接与父订单", () => {
  const rec = core.orderRecordFromApi({
    orderId: 3667405007756316,
    parentId: 3667405000000000,
    dateSubmit: "2026-12-28 10:00:00",
    shipmentTypeName: "同城速配",
    shopInfo: { shopName: "测试门店" },
    itemPayInfo: { fistPrice: "959.23", shouldPay: 959.23, price: 1502.97, paymentTypeName: "在线支付" },
    statusInfo: { orderStateName: "已完成" },
    itemDetail: { itemUrl: "//details.jd.com/normal/item.action?orderid=1&PassKey=ABC" },
    wareList: [{ productId: 10211690437805, name: "商品A", num: 2, imgPath: "//img10.360buyimg.com/n0/a.jpg" }]
  }, "近三个月订单");

  assert.equal(rec["订单编号"], "3667405007756316");
  assert.equal(rec["父订单编号"], "3667405000000000");
  assert.equal(rec["实付金额"], 959.23);
  assert.equal(rec["商品总价"], "");
  assert.equal(rec["订单类型"], "京东外卖");
  assert.equal(rec["订单详情链接"], "https://details.jd.com/normal/item.action?orderid=1&PassKey=ABC");
  const items = JSON.parse(rec["商品明细JSON"]);
  assert.equal(items[0]["商品图片"], "https://img10.360buyimg.com/n0/a.jpg");
  assert.equal(items[0]["数量"], "2");
  assert.equal(items[0]["商品链接"], "", "外卖订单不应写 item.jd.com 标准链接以免类型回退误判");
  assert.equal(core.orderRecordFromApi({}, "x"), null);
});

test("orderRecordFromApi 普通商品使用 item.jd.com 链接", () => {
  const rec = core.orderRecordFromApi({
    orderId: "12345",
    shipmentTypeName: "京东快递",
    wareList: [{ productId: 1001, name: "牙膏", num: 1, imgPath: "https://img10.360buyimg.com/a.jpg" }]
  });
  const items = JSON.parse(rec["商品明细JSON"]);
  assert.equal(items[0]["商品链接"], "https://item.jd.com/1001.html");
  assert.equal(rec["父订单编号"], "");
});

test("parseOrderListApiResult 识别正常分页、totalNum 与字符串 data", () => {
  const ok = core.parseOrderListApiResult({
    ok: true,
    result: { status: 200, json: { code: "0", data: { orderList: [{ orderId: "1" }], totalNum: 25 } } }
  });
  assert.deepEqual(ok, { ok: true, orders: [{ orderId: "1" }], totalNum: 25 });

  const strData = core.parseOrderListApiResult({
    ok: true,
    result: { status: 200, json: JSON.stringify({ data: { orderList: [], totalNum: 0 } }) }
  });
  assert.equal(strData.ok, true);
  assert.equal(strData.totalNum, 0);
});

test("parseOrderListApiResult 绝不把登录失效或风控响应当成空订单", () => {
  const login = core.parseOrderListApiResult({
    ok: true,
    result: { status: 200, finalUrl: "https://passport.jd.com/new/login.aspx", rawText: "<title>京东-欢迎登录</title>" }
  });
  assert.equal(login.ok, false);
  assert.equal(login.kind, "login");

  const risk = core.parseOrderListApiResult({
    ok: true,
    result: { status: 200, json: { code: "403", message: "操作过于频繁，请稍后重试", data: null } }
  });
  assert.equal(risk.ok, false);
  assert.equal(risk.kind, "risk");

  const nullData = core.parseOrderListApiResult({
    ok: true,
    result: { status: 200, json: { code: "E001", data: null } }
  });
  assert.equal(nullData.ok, false);
});

test("parsePayDetailApiResult 提取 E卡、购物金、京豆、红包并正确处理空数组与失败", () => {
  const ok = core.parsePayDetailApiResult({
    ok: true,
    result: {
      status: 200,
      json: [
        { payType: 4, payMoney: 14.6 },
        { payType: 332, payMoney: 5 },
        { payType: 333, payMoney: 2.5 },
        { payType: 18, payMoney: 1 },
        { payType: 5, payMoney: 0.5 },
        { payType: 6, payMoney: 10 }
      ]
    }
  });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.summary, { 京东E卡支付: "14.6", 购物金支付: "7.5", 京豆抵扣金额: "1", 红包抵扣金额: "0.5" });

  const empty = core.parsePayDetailApiResult({ ok: true, result: { status: 200, json: [] } });
  assert.equal(empty.ok, true);
  assert.equal(empty.summary, null, "空数组不应生成 summary 以免覆盖旧记录");

  const fail = core.parsePayDetailApiResult({ ok: true, result: { status: 200, json: { code: "1", message: "系统繁忙" } } });
  assert.equal(fail.ok, false);
});

test("extractDetailInfoFromHtml 提取商品总额、运费、付款时间", () => {
  const html = "<html><head><title>订单详情</title><style>body{color:red}</style></head><body>" +
    "<div>商品总额：¥1,502.97</div><div>运费：¥6.00</div><div>付款时间：2026-12-28 10:05:00</div>" +
    "<script>var x = '商品总额：¥999';</script></body></html>";
  const info = core.extractDetailInfoFromHtml(html);
  assert.equal(info.ok, true);
  assert.equal(info.productTotal, "1502.97");
  assert.equal(info.shipping, "6");
  assert.equal(info.paymentTime, "2026-12-28 10:05:00");
});

test("日期范围计划包含近三个月、今年与全量分段", () => {
  assert.equal(plan.buildDateRanges("recent3m").length, 1);
  assert.equal(plan.buildDateRanges("currentYear")[0].value, "2");
  assert.ok(plan.buildDateRanges("all", 2026).some((r) => r.value === "3"));
});

test("classifyApiError / parseOrderListApiResult 正确识别京东 code 3 与 risk_handler", () => {
  const code3 = core.parseOrderListApiResult({ ok: true, result: { status: 200, json: { code: 3 } } });
  assert.equal(code3.ok, false);
  assert.equal(code3.kind, "login");
  const riskHtml = core.parseOrderListApiResult({ ok: true, result: { status: 200, rawText: '<html><head><title>京东安全</title></head><body>cfe.m.jd.com/privatedomain/risk_handler/03101900/</body></html>' } });
  assert.equal(riskHtml.ok, false);
  assert.equal(riskHtml.kind, "risk");
});
