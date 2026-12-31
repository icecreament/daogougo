importScripts("jd-sync-plan.js", "jd-api-sync-core.js", "jd-accounts-core.js", "jd-accounts-manager.js");

const ALLOWED_HOSTS = new Set(["order.jd.com", "details.jd.com", "details.yiyaojd.com"]);
const ORDER_URL = "https://order.jd.com/center/list.action";
const ALLOWED_STATUSES = new Set(["4096", "1024", "-1", "128", "1"]);
const diagnostics = [];
let dashboardTabId = null;
const dashboardTabIds = new Set();
let syncActive = false;
let lastSyncProgressMessage = "";
let lastSyncProgressCount = 0;

function setDashboardTab(tabId) {
  dashboardTabId = tabId ?? null;
  if (tabId !== null && tabId !== undefined) dashboardTabIds.add(tabId);
  chrome.storage?.session?.set({ dashboardTabId }).catch(() => {});
}

async function broadcastAccounts(accounts) {
  const targets = new Set(dashboardTabIds);
  if (dashboardTabId !== null) targets.add(dashboardTabId);
  await Promise.allSettled(Array.from(targets).map((tabId) => chrome.tabs.sendMessage(tabId, { type: "DAOGOU_ACCOUNTS_CHANGED", accounts }).catch(() => {
    dashboardTabIds.delete(tabId);
  })));
}

function logDiagnostic(event, detail = {}) {
  diagnostics.push({ time: new Date().toISOString(), event, ...detail });
  if (diagnostics.length > 120) diagnostics.splice(0, diagnostics.length - 120);
  chrome.storage?.session?.set({ diagnostics }).catch(() => {});
}

async function sendToDashboard(payload) {
  let target = dashboardTabId;
  if (target === null) {
    try {
      const stored = await chrome.storage?.session?.get("dashboardTabId");
      if (stored && stored.dashboardTabId !== undefined && stored.dashboardTabId !== null) {
        target = stored.dashboardTabId;
        dashboardTabId = target;
      }
    } catch (_error) { /* ignore session storage errors */ }
  }
  if (payload && (payload.phase === "starting" || payload.phase === "running") && !payload.heartbeat) {
    lastSyncProgressMessage = payload.message || lastSyncProgressMessage;
    lastSyncProgressCount = Number(payload.count) || 0;
  }
  if (target === null) return;
  chrome.tabs.sendMessage(target, { type: "DAOGOU_JD_SYNC_EVENT", payload }).catch((error) => {
    logDiagnostic("dashboard-send-failed", { target, phase: payload?.phase, message: String(error?.message || error) });
    dashboardTabIds.delete(target);
    // 原标签页已关闭时，尝试推给其他仍打开的本地页面，避免前端干等看门狗。
    for (const otherId of dashboardTabIds) {
      chrome.tabs.sendMessage(otherId, { type: "DAOGOU_JD_SYNC_EVENT", payload }).catch(() => {});
    }
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTimeout(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error(`${label}超时`)), ms); })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

let dashboardSyncRunId = 0;

function isLoginPageUrl(url) {
  return /passport\.jd\.com/.test(String(url || ""));
}

async function runOrderApiBatchInWorker(calls, concurrency, pacingMs, jitterMs, expectedRunId) {
  const assertRunActive = () => {
    if (expectedRunId !== undefined && expectedRunId !== dashboardSyncRunId) throw new Error("同步已取消");
  };
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    assertRunActive();
    try {
      const tabId = await getParallelWorkerTab(attempt > 0 && !parallelWorkerTabOwned);
      const tabInfo = await chrome.tabs.get(tabId);
      if (isLoginPageUrl(tabInfo.url)) {
        await discardParallelWorkerTab();
        throw new Error("京东尚未登录或登录已失效（订单页被跳转到登录页），请点击「扫码登录」完成京东登录后再同步");
      }
      if (parallelWorkerCloseTimer) { clearTimeout(parallelWorkerCloseTimer); parallelWorkerCloseTimer = null; }
      const execPromise = chrome.scripting.executeScript({
        target: { tabId },
        world: "MAIN",
        func: pageFetchOrderApiBatch,
        args: [calls, concurrency, pacingMs, jitterMs]
      });
      const results = await withTimeout(execPromise, 45000, "订单接口批量请求");
      const map = (results && results[0] && results[0].result) || {};
      let loginRejected = false;
      const out = {};
      for (const call of calls) {
        const key = String(call.id);
        const value = map[key];
        if (value && value.loginRequired) loginRejected = true;
        if (value && (value.json !== undefined || value.rawText !== undefined)) out[key] = { ok: true, result: value };
        else out[key] = { ok: false, error: (value && value.error) || "接口无返回" };
      }
      if (loginRejected) {
        await discardParallelWorkerTab();
        throw new Error("京东登录状态已失效，请点击「扫码登录」完成京东登录后再同步");
      }
      return out;
    } catch (error) {
      assertRunActive();
      lastError = error;
      parallelWorkerTabId = null;
      const msg = error instanceof Error ? error.message : String(error);
      if (/登录状态已失效|尚未登录|扫码登录|同步已取消/.test(msg)) {
        await discardParallelWorkerTab().catch(() => {});
        throw error;
      }
      await delay(800);
    }
  }
  throw lastError || new Error("订单接口批量执行失败");
}

function isAllowedSyncDetailUrl(url) {
  return /^https:\/\/(?:order|details)\.(?:jd\.com|yiyaojd\.com)\//.test(String(url || ""));
}

async function fetchDetailHtmlThrottled(url, accountId) {
  const doFetch = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, { credentials: accountId ? "omit" : "include", redirect: "follow", signal: controller.signal });
      const text = await response.text();
      return { ok: response.ok, status: response.status, finalUrl: response.url, text };
    } finally {
      clearTimeout(timer);
    }
  };
  if (accountId) return accountsManager.withSwCookieContext(accountId, doFetch);
  return doFetch();
}

async function runTargetSync(target, rawOptions, runId) {
  const assertCurrent = () => {
    if (runId !== dashboardSyncRunId) throw new Error("同步已取消");
  };
  const accountId = target.accountId || "";
  const label = target.label || "当前浏览器账号";
  const tag = accountId ? `【${label}】` : "";
  const apiCore = self.JdApiSyncCore;
  const mode = ["recent3m", "currentYear", "all"].includes(rawOptions.dateMode) ? rawOptions.dateMode : "recent3m";
  const status = ALLOWED_STATUSES.has(String(rawOptions.status)) ? String(rawOptions.status) : "4096";
  const includeDetails = Boolean(rawOptions.includeDetails);
  const collectPayments = rawOptions.collectPayments !== false;
  const knownPaySet = new Set((Array.isArray(rawOptions.knownPayOrderIds) ? rawOptions.knownPayOrderIds : []).map(String));
  const knownDetailSet = new Set((Array.isArray(rawOptions.knownDetailOrderIds) ? rawOptions.knownDetailOrderIds : []).map(String));
  const ranges = self.JdSyncPlan.buildDateRanges(mode);
  const ordersById = new Map();
  const startedAtMs = Date.now();
  const emitProgress = (payload) => sendToDashboard({ ...payload, accountId: accountId || undefined, accountLabel: accountId ? label : undefined });

  logDiagnostic("sync-target-start", { accountId, mode, status, includeDetails, collectPayments, transport: "api" });

  const runApiBatchLocal = (calls, concurrency, pacingMs, jitterMs) => {
    if (accountId) {
      return accountsManager.runApiBatch(accountId, calls, concurrency, pacingMs, jitterMs, { assertActive: assertCurrent, timeoutMs: 60000 });
    }
    return runOrderApiBatchInWorker(calls, concurrency, pacingMs, jitterMs, runId);
  };

  const fetchListPageWithRetry = async (range, pageNum) => {
    let lastFail = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      assertCurrent();
      let parsed = null;
      try {
        const res = await runApiBatchLocal([{
          id: "page",
          functionId: "pcorder_center_list",
          method: "POST",
          data: { page: pageNum, d: Number(range.value), s: status },
          extraParams: { source: "pc_order_center" }
        }], 1, 200, 200);
        parsed = apiCore.parseOrderListApiResult(res.page);
      } catch (error) {
        assertCurrent();
        const msg = error instanceof Error ? error.message : String(error);
        if (error?.code === "ACCOUNT_RISK_VERIFY") {
          throw Object.assign(new Error(`${label}：${msg}`), { code: "ACCOUNT_RISK_VERIFY" });
        }
        parsed = { ok: false, kind: "network", message: msg };
      }
      if (parsed.ok) return parsed;
      lastFail = parsed;
      logDiagnostic("list-api-retry", { accountId, range: range.value, page: pageNum, attempt, kind: parsed.kind, message: parsed.message });
      if (parsed.kind === "login") {
        if (accountId) await accountsManager.markAccountStatus(accountId, "expired", "登录已过期，请重新扫码登录").catch(() => {});
        throw Object.assign(new Error(`${label}：${parsed.message}，请重新扫码登录该账号后再同步`), { code: "ACCOUNT_LOGIN_EXPIRED" });
      }
      if (attempt < 3) {
        const cooldown = parsed.kind === "risk" && accountId ? (attempt === 1 ? 6 : 12) : (attempt === 1 ? 3 : 6);
        emitProgress({ phase: "running", message: `${tag}${range.label} 第 ${pageNum} 页请求未成功（${String(parsed.message || "").slice(0, 40)}），冷却 ${cooldown} 秒后重试（第 ${attempt + 1}/3 次）…`, count: ordersById.size });
        await delay(cooldown * 1000);
      }
    }
    throw new Error(`${tag}${lastFail?.message || `${range.label} 第 ${pageNum} 页读取失败`}（请确认京东登录状态正常、已完成安全验证后重试）`);
  };

  const addApiOrders = (apiOrders, rangeLabel) => {
    let added = 0;
    for (const item of apiOrders) {
      const rec = apiCore.orderRecordFromApi(item, rangeLabel);
      if (!rec || !rec["订单编号"]) continue;
      if (!ordersById.has(rec["订单编号"])) {
        ordersById.set(rec["订单编号"], rec);
        added += 1;
      }
    }
    return added;
  };

  // 清理旧版本（<=0.4.22）遗留的逐页跳转工作页
  try {
    const prev = await chrome.storage?.session?.get("activeSyncWorkerTabId");
    if (prev?.activeSyncWorkerTabId) {
      await chrome.tabs.remove(prev.activeSyncWorkerTabId).catch(() => {});
      await chrome.storage?.session?.set({ activeSyncWorkerTabId: null });
    }
  } catch (_error) { /* ignore */ }

  if (!accountId) {
    // 默认浏览器会话保留原有轻量预检，不建标签页即可秒级识别未登录
    const preflight = await (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const resp = await fetch(self.JdSyncPlan.buildOrderUrl("1", "4096", 1), { credentials: "include", redirect: "follow", signal: controller.signal });
        const html = await resp.text();
        if (/passport\.jd\.com/.test(resp.url) || /京东-欢迎登录/.test(html) || /id=["']loginsubmit["']/.test(html)) return "login";
        return resp.ok ? "ok" : "network";
      } catch (_error) {
        return "network";
      } finally {
        clearTimeout(timer);
      }
    })();
    assertCurrent();
    if (preflight === "login") {
      throw new Error("京东尚未登录或登录已失效。请点击下方「扫码登录」完成京东登录后再同步（无需手动打开京东页）");
    }
  }

  for (const range of ranges) {
    assertCurrent();
    emitProgress({ phase: "running", message: `${tag}正在读取 ${range.label}…`, count: ordersById.size });
    const first = await fetchListPageWithRetry(range, 1);
    addApiOrders(first.orders, range.label);
    if (accountId && first.orders) {
      accountsManager.markAccountStatus(accountId, "ok", "登录正常").catch(() => {});
    }
    if (!first.orders.length) continue;

    const pageSize = Math.max(1, first.orders.length);
    const estimatedPages = first.totalNum > first.orders.length
      ? Math.min(200, Math.ceil(first.totalNum / pageSize))
      : (first.orders.length >= 10 ? 2 : 1);
    let donePages = 1;
    for (let startPage = 2; startPage <= estimatedPages; startPage += 6) {
      assertCurrent();
      const pageNums = [];
      for (let p = startPage; p < startPage + 6 && p <= estimatedPages; p += 1) pageNums.push(p);
      const calls = pageNums.map((p) => ({
        id: `p_${p}`,
        functionId: "pcorder_center_list",
        method: "POST",
        data: { page: p, d: Number(range.value), s: status },
        extraParams: { source: "pc_order_center" }
      }));
      const batchRes = await runApiBatchLocal(calls, 2, 350, 400);
      const retryPages = [];
      let stoppedEmpty = false;
      for (const p of pageNums) {
        assertCurrent();
        const parsed = apiCore.parseOrderListApiResult(batchRes[`p_${p}`]);
        if (!parsed.ok) {
          logDiagnostic("list-page-batch-miss", { accountId, range: range.value, page: p, kind: parsed.kind, message: parsed.message });
          retryPages.push(p);
          continue;
        }
        addApiOrders(parsed.orders, range.label);
        donePages = Math.max(donePages, p);
        if (!parsed.orders.length) { stoppedEmpty = true; break; }
      }
      for (const p of retryPages) {
        const parsed = await fetchListPageWithRetry(range, p);
        addApiOrders(parsed.orders, range.label);
        donePages = Math.max(donePages, p);
        if (!parsed.orders.length) { stoppedEmpty = true; break; }
      }
      emitProgress({ phase: "running", message: `${tag}已读取 ${range.label} 第 ${donePages}/${estimatedPages} 页`, count: ordersById.size });
      if (stoppedEmpty) break;
    }
  }

  assertCurrent();
  let payOkCount = 0;
  let payFailCount = 0;
  let paySkippedCount = 0;
  const allRecords = Array.from(ordersById.values());
  if (collectPayments && allRecords.length) {
    const payTargets = allRecords.filter((rec) => {
      const oid = String(rec["订单编号"]);
      if (knownPaySet.has(oid)) { paySkippedCount += 1; return false; }
      if (/取消|关闭|无效/.test(String(rec["订单状态"] || ""))) { paySkippedCount += 1; return false; }
      return true;
    });
    const failedIds = new Set();
    const applyPayBatch = (records, map) => {
      records.forEach((rec, idx) => {
        const key = `pay_${idx}`;
        const parsed = apiCore.parsePayDetailApiResult(map[key]);
        if (parsed.kind === "login") throw new Error(`${label}：${parsed.message}`);
        if (parsed.ok) {
          failedIds.delete(rec["订单编号"]);
          rec["支付明细补充状态"] = "成功";
          if (parsed.summary && parsed.legs.length) {
            rec["支付明细原文"] = JSON.stringify(parsed.legs);
            Object.assign(rec, parsed.summary);
          }
          payOkCount += 1;
        } else {
          failedIds.add(rec["订单编号"]);
          rec["支付明细补充状态"] = `未获取：${parsed.message}`;
          logDiagnostic("pay-detail-miss", { accountId, orderId: rec["订单编号"], kind: parsed.kind, message: parsed.message });
        }
      });
    };

    const runPayChunks = async (list, chunkSize, concurrency, pacingMs, jitterMs, stageLabel) => {
      for (let i = 0; i < list.length; i += chunkSize) {
        assertCurrent();
        const chunk = list.slice(i, i + chunkSize);
        const calls = chunk.map((rec, idx) => ({
          id: `pay_${idx}`,
          functionId: "pcorderop_getPayDetail",
          method: "GET",
          data: { orderid: String(rec["订单编号"]) },
          extraParams: { pvid: apiCore.newPvid() }
        }));
        let map = null;
        try {
          map = await runApiBatchLocal(calls, concurrency, pacingMs, jitterMs);
        } catch (error) {
          assertCurrent();
          const msg = error instanceof Error ? error.message : String(error);
          logDiagnostic("pay-batch-error", { accountId, stageLabel, message: msg });
          for (const rec of chunk) {
            failedIds.add(rec["订单编号"]);
            rec["支付明细补充状态"] = `未获取：${msg.slice(0, 60)}`;
          }
          emitProgress({
            phase: "running",
            message: `${tag}${stageLabel}本批未成功（${msg.slice(0, 30)}），保留原支付构成继续处理…`,
            count: allRecords.length
          });
          await delay(1500);
          continue;
        }
        applyPayBatch(chunk, map);
        emitProgress({
          phase: "running",
          message: `${tag}${stageLabel} ${Math.min(list.length, i + chunk.length)}/${list.length}`,
          count: allRecords.length
        });
      }
    };

    if (payTargets.length) {
      await runPayChunks(payTargets, 20, 2, 350, 450, "正在限速读取 E卡/购物金支付明细");
      if (failedIds.size) {
        emitProgress({ phase: "running", message: `${tag}支付明细冷却重试（剩余 ${failedIds.size} 笔）…`, count: allRecords.length });
        await delay(3000);
        const retryRecords = payTargets.filter((rec) => failedIds.has(rec["订单编号"]));
        await runPayChunks(retryRecords, 10, 1, 700, 600, "正在补查支付明细");
      }
      payFailCount = payTargets.length - payOkCount;
      if (payTargets.length >= 3 && payOkCount === 0 && paySkippedCount === 0) {
        throw new Error(`${tag}支付明细接口请求失败（多笔重试后仍全部未成功），请在浏览器打开京东订单页确认登录状态或完成安全验证后重试`);
      }
    }
    logDiagnostic("pay-target-summary", { accountId, total: allRecords.length, fetched: payTargets.length, skipped: paySkippedCount });
  }

  if (includeDetails && allRecords.length) {
    const targets = allRecords.filter((rec) => isAllowedSyncDetailUrl(rec._detailUrl) && !knownDetailSet.has(String(rec["订单编号"])));
    const detailSkipped = allRecords.length - targets.length;
    if (targets.length) {
      let cursor = 0;
      let detailDone = 0;
      const workers = Array.from({ length: Math.min(2, targets.length) }, async () => {
        while (cursor < targets.length) {
          assertCurrent();
          const rec = targets[cursor];
          cursor += 1;
          try {
            const res = await fetchDetailHtmlThrottled(rec._detailUrl, accountId || undefined);
            if (!res.ok) throw new Error(`详情页 HTTP ${res.status}`);
            const info = apiCore.extractDetailInfoFromHtml(res.text);
            if (!info.ok) throw new Error(info.message);
            if (info.productTotal) rec["商品总价"] = info.productTotal;
            if (info.shipping !== "") rec["运费"] = info.shipping;
            if (info.paymentTime) rec["付款时间"] = info.paymentTime;
            rec["详情补充状态"] = "成功";
          } catch (error) {
            rec["详情补充状态"] = `失败：${error instanceof Error ? error.message : String(error)}`;
          }
          detailDone += 1;
          if (detailDone % 3 === 0 || detailDone === targets.length) {
            emitProgress({ phase: "running", message: `${tag}正在补充运费与商品总额 ${detailDone}/${targets.length}`, count: allRecords.length });
          }
          await delay(400 + Math.random() * 500);
        }
      });
      await Promise.all(workers);
    }
    logDiagnostic("detail-target-summary", { accountId, total: allRecords.length, fetched: targets.length, skipped: detailSkipped });
  }

  assertCurrent();
  const finalOrders = Array.from(ordersById.values()).map((rec) => {
    const clean = { ...rec };
    delete clean._detailUrl;
    if (accountId) {
      clean.accountId = accountId;
      clean.accountLabel = label;
    }
    return clean;
  });
  const seconds = ((Date.now() - startedAtMs) / 1000).toFixed(1);
  logDiagnostic("sync-target-done", { accountId, count: finalOrders.length, durationMs: Date.now() - startedAtMs });
  return { orders: finalOrders, seconds, count: finalOrders.length };
}

async function startDashboardSync(rawOptions) {
  const runId = ++dashboardSyncRunId;
  const assertCurrent = () => {
    if (runId !== dashboardSyncRunId) throw new Error("同步已取消");
  };
  syncActive = true;
  let syncSucceeded = false;
  const keepAlive = setInterval(() => {
    try { chrome.runtime.getPlatformInfo(() => {}); } catch (_error) { /* keep worker active */ }
  }, 15000);
  // 15 秒一次轻量心跳只刷新前端看门狗，不覆盖页面上的进度文案，避免长请求/排队期间 90 秒误停。
  const progressHeartbeat = setInterval(() => {
    if (runId !== dashboardSyncRunId) return;
    sendToDashboard({ phase: "running", heartbeat: true, message: lastSyncProgressMessage, count: lastSyncProgressCount });
  }, 15000);
  const requestedIds = Array.isArray(rawOptions.accountIds)
    ? rawOptions.accountIds.map(String).filter(Boolean).slice(0, 20)
    : [];

  try {
    if (!requestedIds.length) {
      sendToDashboard({ phase: "starting", message: "正在检查京东登录状态…", count: 0 });
      const result = await runTargetSync({ accountId: "", label: "当前浏览器" }, rawOptions, runId);
      assertCurrent();
      const startedSec = result.seconds;
      logDiagnostic("sync-done", { count: result.count, transport: "api", legacy: true });
      sendToDashboard({
        phase: "done",
        message: result.count
          ? `同步完成：${result.count} 个订单（耗时 ${startedSec}s）`
          : "所选范围确实没有订单，原有成本数据未改动",
        count: result.count,
        orders: result.orders,
        finishedAt: new Date().toISOString()
      });
      syncSucceeded = true;
    } else {
      const targets = [];
      for (const id of requestedIds) {
        const acc = await accountsManager.getAccount(id);
        if (acc) targets.push({ accountId: acc.id, label: acc.label || acc.pin || acc.id });
      }
      if (!targets.length) throw new Error("所选京东账号不存在或已被删除，请重新选择账号后再同步");

      const accountResults = [];
      const allOrders = [];
      const startedAtMs = Date.now();
      logDiagnostic("batch-sync-start", { accountIds: targets.map((t) => t.accountId), dateMode: rawOptions.dateMode, includeDetails: Boolean(rawOptions.includeDetails) });

      let cursor = 0;
      const poolSize = Math.min(2, targets.length); // 最多 2 个账号并行；单账号内部限速不变，防风控
      const perAccountOrders = new Map();
      const workerLoop = async () => {
        while (cursor < targets.length) {
          assertCurrent();
          const index = cursor;
          cursor += 1;
          const target = targets[index];
          if (index >= 1) {
            // 错开账号启动时间，避免同一毫秒并发请求京东
            await delay(1500 + Math.random() * 1500);
          }
          assertCurrent();
          sendToDashboard({
            phase: "running",
            message: `正在同步账号「${target.label}」（共 ${targets.length} 个账号，已完成 ${accountResults.length} 个）`,
            count: allOrders.length,
            accountsDone: accountResults.length,
            accountsTotal: targets.length,
            accountResults: [...accountResults],
          });
          let entry = null;
          let ordersForAccount = [];
          try {
            const res = await runTargetSync(target, rawOptions, runId);
            entry = { accountId: target.accountId, label: target.label, status: "ok", count: res.count, message: `同步成功 ${res.count} 笔` };
            accountResults.push(entry);
            ordersForAccount = res.orders;
            perAccountOrders.set(target.accountId, res.orders);
            for (const rec of res.orders) allOrders.push(rec);
            accountsManager.scheduleClose(target.accountId, 30000);
          } catch (error) {
            if (runId !== dashboardSyncRunId || /同步已取消/.test(String(error?.message || error))) throw error;
            const msg = error instanceof Error ? error.message : String(error);
            const isLogin = error?.code === "ACCOUNT_LOGIN_EXPIRED" || /登录已失效|尚未登录|登录已过期|登录态未生效|重新扫码/.test(msg);
            entry = { accountId: target.accountId, label: target.label, status: isLogin ? "login-expired" : "error", count: 0, message: msg };
            accountResults.push(entry);
            logDiagnostic("batch-account-failed", { accountId: target.accountId, status: entry.status, message: msg });
            await accountsManager.closeAccountWorker(target.accountId, { preserveVerification: true }).catch(() => {});
            if (isLogin) await accountsManager.markAccountStatus(target.accountId, "expired", "登录已过期，请重新扫码登录").catch(() => {});
          }
          // 每完成一个账号立即把该账号结果推送落库，后续账号失败或用户取消也不会丢已完成结果
          sendToDashboard({
            phase: "running",
            message: `账号「${target.label}」${entry.status === "ok" ? `完成（${entry.count} 笔）` : `未完成（${entry.message}）`}，进度 ${accountResults.length}/${targets.length}`,
            count: allOrders.length,
            orders: ordersForAccount,
            accountsDone: accountResults.length,
            accountsTotal: targets.length,
            accountResults: [...accountResults],
          });
          if (cursor < targets.length) await delay(800 + Math.random() * 1200);
        }
      };

      await Promise.all(Array.from({ length: poolSize }, () => workerLoop()));
      assertCurrent();

      const seconds = ((Date.now() - startedAtMs) / 1000).toFixed(1);
      const okList = accountResults.filter((r) => r.status === "ok");
      const failList = accountResults.filter((r) => r.status !== "ok");
      const dedupOrders = Array.from(new Map(allOrders.map((o) => [String(o["订单编号"] || o.id || ""), o])).values());
      const failText = failList.length
        ? `；未成功 ${failList.length} 个账号：${failList.map((f) => `${f.label}（${f.status === "login-expired" ? "登录已过期，请重新扫码" : "读取失败"}）`).join("、")}`
        : "";
      logDiagnostic("batch-sync-done", { ok: okList.length, failed: failList.length, count: dedupOrders.length, durationMs: Date.now() - startedAtMs });

      if (!okList.length && failList.length) {
        sendToDashboard({
          phase: "error",
          message: `批量同步失败：${failList.map((f) => `${f.label}：${f.message}`).join("；")}`,
          count: 0,
          orders: [],
          accountResults,
          finishedAt: new Date().toISOString(),
        });
      } else {
        sendToDashboard({
          phase: "done",
          message: dedupOrders.length
            ? `批量同步完成：${okList.length}/${targets.length} 个账号成功，共 ${dedupOrders.length} 笔订单（耗时 ${seconds}s）${failText}`
            : `所选账号在所选范围确实没有订单，原有成本数据未改动${failText}`,
          count: dedupOrders.length,
          orders: dedupOrders,
          accountResults,
          finishedAt: new Date().toISOString(),
        });
      }
      syncSucceeded = true;
    }
  } finally {
    clearInterval(keepAlive);
    clearInterval(progressHeartbeat);
    syncActive = false;
    if (!requestedIds.length) {
      if (syncSucceeded) scheduleParallelWorkerClose(25000);
      else await closeParallelWorkerTab().catch(() => {});
    } else if (!syncSucceeded) {
      await accountsManager.closeAllAccountWorkers().catch(() => {});
    }
  }
}
let qrRunId = 0;
let qrTabId = null;
let latestQrState = { phase: "idle", message: "尚未开始扫码登录" };
let qrAddAccountMode = false;
let qrCookieSnapshot = null;

function sendQrToDashboard(payload) {
  latestQrState = { ...payload, updatedAt: new Date().toISOString() };
  if (dashboardTabId === null) return;
  chrome.tabs.sendMessage(dashboardTabId, { type: "DAOGOU_JD_QR_EVENT", payload: latestQrState }).catch(() => {});
}

function closeQrTab(tabId) {
  const target = tabId ?? qrTabId;
  if (target !== null && target !== undefined) return chrome.tabs.remove(target).catch(() => {});
  return Promise.resolve();
}

function imageBufferToDataUrl(buffer, contentType) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return `data:${contentType || "image/png"};base64,${btoa(binary)}`;
}

async function fetchQrImage(src) {
  if (!src) return latestQrState.qrImage || "";
  const url = new URL(src);
  const localTest = ["127.0.0.1", "localhost"].includes(url.hostname) && url.protocol === "http:";
  if (url.protocol !== "https:" && !localTest) throw new Error("二维码图片地址不安全，已拒绝加载。");
  const response = await fetch(url.href, { credentials: "include", redirect: "follow", referrer: "https://passport.jd.com/new/login.aspx", cache: "no-store" });
  if (!response.ok) throw new Error(`二维码图片加载失败（HTTP ${response.status}）`);
  return imageBufferToDataUrl(await response.arrayBuffer(), response.headers.get("content-type"));
}

async function verifyOrderSession() {
  try {
    const response = await fetch(self.JdSyncPlan.buildOrderUrl("1", "4096", 1), { credentials: "include", redirect: "follow" });
    if (!response.ok) return false;
    const html = await response.text();
    const loginPage = /京东-欢迎登录|欢迎登录/.test(html) || /id=["']loginsubmit["']/.test(html);
    const redirectedToLogin = /passport\.jd\.com/.test(response.url);
    return !loginPage && !redirectedToLogin;
  } catch (_error) {
    return false;
  }
}

async function finalizeQrSessionWithoutCapture() {
  const snap = qrCookieSnapshot;
  const wasAdd = qrAddAccountMode;
  qrCookieSnapshot = null;
  qrAddAccountMode = false;
  try {
    if (wasAdd && snap) await accountsManager.restoreAllJdCookies(snap);
  } catch (error) {
    logDiagnostic("qr-restore-failed", { message: String(error?.message || error) });
  } finally {
    accountsManager.setQrSessionActive(false);
  }
}

async function captureQrAccountAndRestore() {
  const snap = qrCookieSnapshot || [];
  try {
    const after = await accountsManager.snapshotAllJdCookies();
    return await accountsManager.upsertAccountFromCookies(after);
  } finally {
    try { await accountsManager.restoreAllJdCookies(snap); } catch (error) { logDiagnostic("qr-restore-failed", { message: String(error?.message || error) }); }
    qrCookieSnapshot = null;
    qrAddAccountMode = false;
    accountsManager.setQrSessionActive(false);
  }
}

async function cancelQrLogin() {
  qrRunId += 1;
  await closeQrTab(qrTabId);
  qrTabId = null;
  await finalizeQrSessionWithoutCapture();
  logDiagnostic("qr-cancel", {});
  sendQrToDashboard({ phase: "cancelled", message: "已取消扫码登录", qrImage: latestQrState.qrImage || "" });
}

async function pollQrLogin(runId, tabId, initialUrl) {
  const startedAt = Date.now();
  let lastExpiredRefresh = 0;
  let lastVerify = 0;
  let lastSignature = "";
  let qrImage = "";
  let lastQrSource = "";
  const isCurrent = () => runId === qrRunId;
  const emit = (phase, message, image = qrImage, extra = {}) => {
    if (!isCurrent()) return;
    const signature = `${phase}|${message}|${image.slice(-80)}|${image.length}|${extra.accountId || ""}`;
    if (signature === lastSignature) return;
    lastSignature = signature;
    sendQrToDashboard({ phase, message, qrImage: image, ...extra });
  };
  const succeed = async (mode) => {
    if (!isCurrent()) return "stale";
    if (qrAddAccountMode) {
      try {
        const captured = await captureQrAccountAndRestore();
        if (!isCurrent()) return "stale";
        const accLabel = captured.account.label;
        emit("success", `已添加京东账号「${accLabel}」${captured.isNew ? "" : "（已更新登录态）"}，原浏览器登录态已保留`, qrImage, { accountId: captured.account.id, accountLabel: accLabel });
        logDiagnostic("qr-add-account-success", { accountId: captured.account.id, isNew: captured.isNew });
      } catch (error) {
        if (isCurrent()) emit("error", `扫码成功但保存账号失败：${String(error?.message || error)}`, qrImage);
        logDiagnostic("qr-add-account-save-failed", { message: String(error?.message || error) });
        return "error";
      } finally {
        await closeQrTab(tabId);
        if (qrTabId === tabId) qrTabId = null;
      }
      return "success";
    }
    emit("success", "京东扫码登录成功，登录态已生效");
    logDiagnostic("qr-success", { mode });
    await closeQrTab(tabId);
    if (qrTabId === tabId) qrTabId = null;
    return "success";
  };

  while (isCurrent() && Date.now() - startedAt < 5 * 60 * 1000) {
    let tab;
    try { tab = await chrome.tabs.get(tabId); } catch (_error) { tab = null; }
    if (!isCurrent()) return "stale";
    if (!tab) {
      logDiagnostic("qr-tab-missing", { hadQrImage: Boolean(qrImage), addAccount: qrAddAccountMode });
      if (qrAddAccountMode) await finalizeQrSessionWithoutCapture();
      return qrImage ? "closed-after-qr" : "closed-before-qr";
    }
    const currentUrl = tab.url || initialUrl;
    let result = null;
    try { result = await chrome.tabs.sendMessage(tabId, { type: "DAOGOU_QR_INSPECT" }); } catch (_error) { result = null; }
    if (!isCurrent()) return "stale";

    if (result?.ok) {
      if (!result.isLoginPage) {
        if (Date.now() - lastVerify > 1200) {
          lastVerify = Date.now();
          if (await verifyOrderSession() && isCurrent()) return await succeed("page-verified");
        }
      } else if (result.status === "expired") {
        emit("expired", result.message, qrImage);
        if (Date.now() - lastExpiredRefresh > 5000) {
          lastExpiredRefresh = Date.now();
          await chrome.tabs.reload(tabId).catch(() => {});
          await delay(1200);
        }
      } else {
        if (result.src && result.src !== lastQrSource) {
          try {
            qrImage = await fetchQrImage(result.src);
            lastQrSource = result.src;
            logDiagnostic("qr-image-loaded", { sourceChanged: true });
          } catch (error) {
            logDiagnostic("qr-image-retry", { message: error.message });
            emit("loading", "二维码图片刷新中…", "");
            await delay(900);
            continue;
          }
          if (!isCurrent()) return "stale";
        }
        const phase = ["waiting", "scanned", "cancelled"].includes(result.status) ? result.status : "loading";
        emit(phase, result.message || "请使用手机京东 App 扫码");
        if (phase === "cancelled") {
          logDiagnostic("qr-cancelled-remote", {});
          await closeQrTab(tabId);
          await finalizeQrSessionWithoutCapture();
          return "cancelled";
        }
        if (phase === "scanned" && Date.now() - lastVerify > 1200) {
          lastVerify = Date.now();
          if (await verifyOrderSession() && isCurrent()) return await succeed("ticket-verified");
        }
      }
    } else {
      const loginLikeUrl = /passport\.jd\.com\/(new\/)?(uc\/)?(login|login\.aspx)|\/login(?:\.aspx)?(?:[?#]|$)/i.test(currentUrl);
      if (!loginLikeUrl && Date.now() - lastVerify > 1200) {
        lastVerify = Date.now();
        if (await verifyOrderSession() && isCurrent()) return await succeed("redirect-verified");
      }
    }
    await delay(900);
  }

  if (!isCurrent()) return "stale";
  emit("error", "扫码登录等待超时，请点击“重新生成”再试");
  logDiagnostic("qr-timeout", {});
  await finalizeQrSessionWithoutCapture();
  await closeQrTab(tabId);
  if (qrTabId === tabId) qrTabId = null;
  return "timeout";
}

let qrStartLock = false;

async function openQrTabForRun(runId) {
  const url = self.JdSyncPlan.buildQrLoginUrl();
  const tab = await chrome.tabs.create({ url, active: false });
  if (tab.id === undefined) throw new Error("无法创建扫码登录会话");
  if (runId !== qrRunId) {
    await closeQrTab(tab.id);
    return { stale: true, tabId: tab.id, url };
  }
  qrTabId = tab.id;
  return { stale: false, tabId: tab.id, url };
}

async function monitorQrSession(runId, tabId, initialUrl) {
  try {
    let result = await pollQrLogin(runId, tabId, initialUrl);
    if (result === "closed-before-qr" && runId === qrRunId) {
      logDiagnostic("qr-auto-reopen", {});
      sendQrToDashboard({ phase: "loading", message: "登录页初始化中断，正在自动重新打开…", qrImage: "" });
      const reopened = await openQrTabForRun(runId);
      if (!reopened.stale) await pollQrLogin(runId, reopened.tabId, reopened.url);
      result = "reopened";
    }
    if ((result === "closed-after-qr" || result === "timeout") && runId === qrRunId) {
      sendQrToDashboard({ phase: "error", message: result === "timeout" ? "扫码登录等待超时，请点击“重新生成”再试" : "扫码登录页被关闭，请重新生成二维码" });
    }
  } catch (error) {
    if (runId === qrRunId) {
      const message = error instanceof Error ? error.message : String(error);
      logDiagnostic("qr-error", { message });
      await finalizeQrSessionWithoutCapture();
      sendQrToDashboard({ phase: "error", message: `二维码登录失败：${message}`, qrImage: latestQrState.qrImage || "" });
      await closeQrTab(tabId);
      if (qrTabId === tabId) qrTabId = null;
    }
  }
}

async function startQrLogin(options = {}) {
  if (qrStartLock) return;
  const addAccount = Boolean(options?.addAccount);
  if (addAccount && syncActive) {
    sendQrToDashboard({ phase: "error", message: "正在批量同步订单，请等待同步完成或取消同步后再扫码添加账号" });
    return;
  }
  qrStartLock = true;
  try {
    qrRunId += 1;
    const runId = qrRunId;
    const previousTabId = qrTabId;
    qrTabId = null;
    await closeQrTab(previousTabId);
    await finalizeQrSessionWithoutCapture();
    qrAddAccountMode = addAccount;
    if (addAccount) {
      qrCookieSnapshot = await accountsManager.snapshotAllJdCookies();
      accountsManager.setQrSessionActive(true);
    }
    latestQrState = { phase: "loading", message: "正在生成京东官方二维码…", qrImage: "" };
    sendQrToDashboard(latestQrState);
    logDiagnostic("qr-start", { runId });
    const opened = await openQrTabForRun(runId);
    if (!opened.stale) void monitorQrSession(runId, opened.tabId, opened.url);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logDiagnostic("qr-error", { message });
    await finalizeQrSessionWithoutCapture();
    sendQrToDashboard({ phase: "error", message: `二维码登录失败：${message}` });
  } finally {
    qrStartLock = false;
  }
}

async function pageFetchOrderApi(functionId, method, dataObj, extraParams) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const raceTimeout = (p, ms) => Promise.race([Promise.resolve(p), sleep(ms).then(() => null)]);

  for (let i = 0; i < 25; i += 1) {
    if (window.PSign && typeof window.PSign.sign === "function") break;
    await sleep(200);
  }
  const params = {
    appid: "order-jd-com",
    client: "pc",
    clientVersion: "1.0.0",
    uuid: "",
    loginType: "3",
    t: Date.now(),
    functionId,
    ...(extraParams || {})
  };
  const bodyStr = JSON.stringify(dataObj || {});
  try {
    const jdaMatch = String(document.cookie || "").match(/(?:^|;\s*)__jda=([^;]+)/);
    if (jdaMatch && jdaMatch[1]) params.uuid = jdaMatch[1];
  } catch (_e) { /* ignore */ }
  if (window.PSign && typeof window.PSign.sign === "function") {
    const signInput = { appid: params.appid, functionId: params.functionId, client: params.client, clientVersion: params.clientVersion, t: params.t };
    if (dataObj && Object.keys(dataObj).length && window.SHA256) signInput.body = window.SHA256(JSON.stringify(dataObj));
    try {
      const signed = await raceTimeout(window.PSign.sign(signInput), 6000);
      if (signed && signed.h5st) params.h5st = signed.h5st;
    } catch (_e) { /* try without h5st if signing unavailable */ }
  }
  if (typeof window.getJsToken === "function") {
    try {
      const tok = await raceTimeout(new Promise((resolve) => { window.getJsToken((t) => resolve(t), 600); }), 2500);
      const tokenValue = tok ? (typeof tok === "string" ? tok : (tok.jsToken || tok.token || "")) : "";
      if (tokenValue) params["x-api-eid-token"] = tokenValue;
    } catch (_e) { /* optional token */ }
  }
  const isGet = String(method || "GET").toUpperCase() === "GET";
  if (isGet) params.body = bodyStr;
  const query = new URLSearchParams(params).toString();
  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), 12000);
  try {
    const init = { method: isGet ? "GET" : "POST", credentials: "include", signal: controller.signal, headers: {} };
    if (!isGet) {
      init.headers["Content-Type"] = "application/x-www-form-urlencoded";
      init.body = new URLSearchParams({ body: bodyStr }).toString();
    }
    const resp = await fetch(`https://api.m.jd.com/api?${query}`, init);
    const text = await resp.text();
    try {
      return { status: resp.status, json: JSON.parse(text) };
    } catch (_e) {
      return { status: resp.status, rawText: text.slice(0, 50000) };
    }
  } finally {
    clearTimeout(abortTimer);
  }
}

async function pageFetchOrderApiBatch(calls, concurrency, pacingMs, jitterMs, fetchOptions) {
  const credentialsMode = fetchOptions && fetchOptions.credentialsMode === "omit" ? "omit" : "include";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const raceTimeout = (p, ms) => Promise.race([Promise.resolve(p), sleep(ms).then(() => null)]);
  const list = Array.isArray(calls) ? calls : [];
  const results = {};
  const baseDelay = Math.max(0, Number(pacingMs) || 0);
  const jitter = Math.max(0, Number(jitterMs) || 0);

  if (/passport\.jd\.com/.test(String(location.hostname || "")) || (typeof document !== "undefined" && document.querySelector && document.querySelector("#loginsubmit, #loginname, #nloginpwd"))) {
    for (const call of list) {
      const key = String(call?.id || call?.functionId || "");
      results[key] = { loginRequired: true, error: "京东登录已失效，签名页位于登录页" };
    }
    return results;
  }

  for (let i = 0; i < 50; i += 1) {
    if (window.PSign && typeof window.PSign.sign === "function") break;
    await sleep(200);
  }

  // PSign 未加载好时直接报错，不要发送无 h5st 签名的请求去刺激京东风控。
  if (!window.PSign || typeof window.PSign.sign !== "function") {
    for (const call of list) {
      results[String(call?.id || call?.functionId || "")] = { error: "京东签名组件 PSign 未加载完成，请确认京东首页可正常访问或完成安全验证后重试" };
    }
    return results;
  }

  const eidHint = fetchOptions && typeof fetchOptions.eidTokenHint === "string" ? fetchOptions.eidTokenHint.trim() : "";
  const uuidHint = fetchOptions && typeof fetchOptions.uuidHint === "string" ? fetchOptions.uuidHint.trim() : "";

  const readEidToken = async () => {
    if (eidHint) return eidHint;
    const cache = window.__daogouApiEidToken;
    if (cache && cache.token && Date.now() - cache.time < 60000) return cache.token;
    if (typeof window.getJsToken !== "function") return "";
    try {
      const tok = await raceTimeout(new Promise((resolve) => { window.getJsToken((t) => resolve(t), 600); }), 2500);
      // 京东真实页面 getJsToken 回调返回 { jsToken, fp }，旧代码只读 tok.token 导致永远为空。
      const value = tok ? (typeof tok === "string" ? tok : (tok.jsToken || tok.token || "")) : "";
      if (value) window.__daogouApiEidToken = { token: value, time: Date.now() };
      return value;
    } catch (_e) { return ""; }
  };

  const fetchOne = async (functionId, method, dataObj, extraParams) => {
    let pageUuid = uuidHint;
    if (!pageUuid) {
      try { pageUuid = String(document.cookie || "").match(/(?:^|;\s*)__jda=([^;]+)/)?.[1] || ""; } catch (_e) { pageUuid = ""; }
    }
    const params = {
      appid: "order-jd-com",
      client: "pc",
      clientVersion: "1.0.0",
      uuid: pageUuid,
      loginType: "3",
      t: Date.now(),
      functionId,
      ...(extraParams || {})
    };
    const bodyStr = JSON.stringify(dataObj || {});
    if (window.PSign && typeof window.PSign.sign === "function") {
      const signInput = { appid: params.appid, functionId: params.functionId, client: params.client, clientVersion: params.clientVersion, t: params.t };
      if (dataObj && Object.keys(dataObj).length && window.SHA256) signInput.body = window.SHA256(JSON.stringify(dataObj));
      try {
        const signed = await raceTimeout(window.PSign.sign(signInput), 6000);
        if (signed && signed.h5st) params.h5st = signed.h5st;
      } catch (_e) { /* try without h5st */ }
    }
    const eidToken = await readEidToken();
    if (eidToken) params["x-api-eid-token"] = eidToken;
    const isGet = String(method || "GET").toUpperCase() === "GET";
    if (isGet) params.body = bodyStr;
    const query = new URLSearchParams(params).toString();
    const controller = new AbortController();
    const abortTimer = setTimeout(() => controller.abort(), 12000);
    try {
      const init = { method: isGet ? "GET" : "POST", credentials: credentialsMode, signal: controller.signal, headers: {} };
      if (!isGet) {
        init.headers["Content-Type"] = "application/x-www-form-urlencoded";
        init.body = new URLSearchParams({ body: bodyStr }).toString();
      }
      const resp = await fetch(`https://api.m.jd.com/api?${query}`, init);
      const text = await resp.text();
      try {
        return { status: resp.status, finalUrl: resp.url, json: JSON.parse(text) };
      } catch (_e) {
        return { status: resp.status, finalUrl: resp.url, rawText: text.slice(0, 50000) };
      }
    } finally {
      clearTimeout(abortTimer);
    }
  };

  let nextIndex = 0;
  const poolSize = Math.max(1, Math.min(10, Number(concurrency) || 6));
  const worker = async (workerIndex) => {
    let firstCall = true;
    while (nextIndex < list.length) {
      const index = nextIndex;
      nextIndex += 1;
      if (firstCall) {
        await sleep(workerIndex * 120 + Math.random() * 120);
        firstCall = false;
      } else if (baseDelay > 0 || jitter > 0) {
        await sleep(baseDelay + Math.random() * jitter);
      }
      const call = list[index] || {};
      const key = String(call.id || call.functionId || index);
      try {
        const result = await Promise.race([
          fetchOne(call.functionId, call.method || "GET", call.data || {}, call.extraParams || {}),
          sleep(18000).then(() => { throw new Error(`${call.functionId} 超时`); })
        ]);
        results[key] = result;
      } catch (error) {
        results[key] = { error: error instanceof Error ? error.message : String(error) };
      }
    }
  };
  const workers = [];
  for (let i = 0; i < Math.min(poolSize, Math.max(1, list.length)); i += 1) workers.push(worker(i));
  await Promise.all(workers);
  return results;
}

let parallelWorkerTabId = null;
let parallelWorkerTabOwned = false;
let parallelWorkerCloseTimer = null;
let parallelWorkerQueue = Promise.resolve();
const ownedWorkerTabIds = new Set();

function isOrderWorkerUrl(url) {
  return /^https:\/\/(www\.)?order\.jd\.com\//.test(String(url || "")) && !isLoginPageUrl(url);
}

async function discardParallelWorkerTab() {
  if (parallelWorkerCloseTimer) { clearTimeout(parallelWorkerCloseTimer); parallelWorkerCloseTimer = null; }
  const id = parallelWorkerTabId;
  parallelWorkerTabId = null;
  parallelWorkerTabOwned = false;
  if (id !== null && ownedWorkerTabIds.has(id)) {
    ownedWorkerTabIds.delete(id);
    try { await chrome.tabs.remove(id); } catch (_error) { /* ignore */ }
  }
}

async function getParallelWorkerTab(forceCreate) {
  if (parallelWorkerCloseTimer) { clearTimeout(parallelWorkerCloseTimer); parallelWorkerCloseTimer = null; }
  if (!forceCreate && parallelWorkerTabId !== null) {
    try {
      const existing = await chrome.tabs.get(parallelWorkerTabId);
      if (existing && existing.id !== undefined && isOrderWorkerUrl(existing.url)) return existing.id;
    } catch (_error) { /* tab closed */ }
    await discardParallelWorkerTab();
  }
  if (!forceCreate) {
    try {
      const candidates = await chrome.tabs.query({ url: "https://order.jd.com/*" });
      for (const t of candidates) {
        if (t.id !== undefined && isOrderWorkerUrl(t.url)) {
          parallelWorkerTabId = t.id;
          parallelWorkerTabOwned = false;
          return t.id;
        }
      }
    } catch (_error) { /* fall back to creating a hidden tab */ }
  }
  const created = await chrome.tabs.create({ url: "https://order.jd.com/center/list.action", active: false });
  const tabId = created.id;
  if (tabId === undefined) throw new Error("无法创建京东后台签名页");
  ownedWorkerTabIds.add(tabId);
  parallelWorkerTabId = tabId;
  parallelWorkerTabOwned = true;
  const start = Date.now();
  let landedUrl = created.url || "";
  while (Date.now() - start < 12000) {
    try {
      const t = await chrome.tabs.get(tabId);
      landedUrl = t.url || landedUrl;
      if (isLoginPageUrl(landedUrl)) break;
      if (t.status === "complete") break;
    } catch (_error) { break; }
    await new Promise((r) => setTimeout(r, 250));
  }
  // 若创建后立刻被 302 到登录页，直接识别，不再去跑 PSign 或继续重试
  if (isLoginPageUrl(landedUrl)) {
    await discardParallelWorkerTab();
    throw new Error("京东尚未登录（打开订单页被跳转到登录页），请点击「扫码登录」完成登录后再同步");
  }
  await new Promise((r) => setTimeout(r, 800));
  let afterUrl = landedUrl;
  try { afterUrl = (await chrome.tabs.get(tabId)).url || afterUrl; } catch (_error) { /* ignore */ }
  if (!isOrderWorkerUrl(afterUrl)) {
    await discardParallelWorkerTab();
    throw new Error(isLoginPageUrl(afterUrl)
      ? "京东尚未登录（订单页跳转到了登录页），请点击「扫码登录」完成登录后再同步"
      : `京东签名页地址异常（${String(afterUrl).slice(0, 80)}），请检查网络后重试`);
  }
  return tabId;
}

async function closeParallelWorkerTab() {
  if (parallelWorkerCloseTimer) clearTimeout(parallelWorkerCloseTimer);
  parallelWorkerCloseTimer = null;
  try { chrome.alarms?.clear("daogou-close-worker"); } catch (_e) { /* ignore */ }
  parallelWorkerTabId = null;
  parallelWorkerTabOwned = false;
  const ids = Array.from(ownedWorkerTabIds);
  ownedWorkerTabIds.clear();
  for (const id of ids) {
    try { await chrome.tabs.remove(id); } catch (_error) { /* ignore */ }
    logDiagnostic("worker-closed", { tabId: id });
  }
}

function scheduleParallelWorkerClose(ms) {
  if (parallelWorkerCloseTimer) clearTimeout(parallelWorkerCloseTimer);
  parallelWorkerCloseTimer = setTimeout(() => { closeParallelWorkerTab().catch(() => {}); }, ms);
  try { chrome.alarms?.create("daogou-close-worker", { delayInMinutes: 0.5 }); } catch (_e) { /* ignore */ }
}

try {
  chrome.alarms?.onAlarm?.addListener((alarm) => {
    if (alarm?.name === "daogou-close-worker") closeParallelWorkerTab().catch(() => {});
  });
} catch (_e) { /* ignore alarms unavailable */ }

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message?.type) return false;

  if (message.type === "DAOGOU_CALL_ORDER_API") {
    (async () => {
      const tabId = sender.tab?.id;
      if (!tabId) throw new Error("缺少来源标签页");
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        world: "MAIN",
        func: pageFetchOrderApi,
        args: [message.functionId, message.method || "POST", message.data || {}, message.extraParams || {}]
      });
      const value = results && results[0] && results[0].result;
      sendResponse({ ok: true, result: value });
    })().catch((error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }

  if (message.type === "DAOGOU_ACCOUNTS_BG") {
    if (sender.tab?.id !== undefined) setDashboardTab(sender.tab.id);
    (async () => {
      const action = String(message.action || "");
      if (action === "list") {
        sendResponse({ ok: true, accounts: await accountsManager.listPublic() });
        return;
      }
      if (action === "captureCurrent") {
        const captured = await accountsManager.captureCurrentBrowserAccount(message.label);
        sendResponse({ ok: true, account: captured.account, isNew: captured.isNew, accounts: await accountsManager.listPublic() });
        return;
      }
      if (action === "rename") {
        const account = await accountsManager.renameAccount(String(message.accountId || ""), message.label);
        sendResponse({ ok: true, account, accounts: await accountsManager.listPublic() });
        return;
      }
      if (action === "remove") {
        await accountsManager.removeAccount(String(message.accountId || ""));
        sendResponse({ ok: true, accounts: await accountsManager.listPublic() });
        return;
      }
      if (action === "check") {
        const account = await accountsManager.verifyAccount(String(message.accountId || ""));
        sendResponse({ ok: true, account, accounts: await accountsManager.listPublic() });
        return;
      }
      throw new Error(`不支持的账号操作：${action}`);
    })().catch((error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }

  if (message.type === "DAOGOU_DASHBOARD_ORDER_API") {
    (async () => {
      const accountId = message.accountId ? String(message.accountId) : "";
      if (accountId) {
        const acc = await accountsManager.getAccount(accountId);
        if (!acc) throw new Error("指定京东账号不存在或已被删除");
        const calls = (Array.isArray(message.calls) ? message.calls : []).slice(0, 60);
        if (!calls.length) {
          if (message.closeWorker) await accountsManager.closeAccountWorker(accountId);
          sendResponse({ ok: true, batchResults: {} });
          return;
        }
        const concurrency = Math.max(1, Math.min(4, Number(message.concurrency) || 2));
        const pacingMs = Math.max(200, Number(message.pacingMs) || 200);
        const jitterMs = Math.max(200, Number(message.jitterMs) || 200);
        const batchResults = await accountsManager.runApiBatch(accountId, calls, concurrency, pacingMs, jitterMs, { timeoutMs: 120000 });
        if (message.closeWorker) await accountsManager.closeAccountWorker(accountId);
        else accountsManager.scheduleClose(accountId, 45000);
        sendResponse({ ok: true, batchResults });
        return;
      }
      if (message.parallel === true) {
        const calls = (Array.isArray(message.calls) ? message.calls : []).slice(0, 60);
        if (!calls.length && message.closeWorker) {
          await closeParallelWorkerTab();
          sendResponse({ ok: true, batchResults: {} });
          return;
        }
        const concurrency = Math.max(1, Math.min(10, Number(message.concurrency) || 6));
        const runParallelBatch = async () => {
          let resultsMap = null;
          let lastError = null;
          for (let attempt = 0; attempt < 2 && !resultsMap; attempt += 1) {
            try {
              const tabId = await getParallelWorkerTab();
              if (parallelWorkerCloseTimer) clearTimeout(parallelWorkerCloseTimer);
              const execPromise = chrome.scripting.executeScript({
                target: { tabId },
                world: "MAIN",
                func: pageFetchOrderApiBatch,
                args: [calls, concurrency, Math.max(0, Number(message.pacingMs) || 0), Math.max(0, Number(message.jitterMs) || 0)]
              });
              const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error("批量退款接口执行超时")), 120000));
              const results = await Promise.race([execPromise, timeoutPromise]);
              resultsMap = (results && results[0] && results[0].result) || {};
            } catch (error) {
              lastError = error;
              parallelWorkerTabId = null;
            }
          }
          if (!resultsMap) throw lastError || new Error("批量接口执行失败");
          const batchResults = {};
          for (const call of calls) {
            const key = String(call.id || call.functionId);
            const value = resultsMap[key];
            if (value && (value.json !== undefined || value.rawText !== undefined)) {
              batchResults[key] = { ok: true, result: value };
            } else {
              batchResults[key] = { ok: false, error: (value && value.error) || "接口无返回" };
            }
          }
          return batchResults;
        };
        const chained = parallelWorkerQueue.then(runParallelBatch, runParallelBatch);
        parallelWorkerQueue = chained.then(() => undefined, () => undefined);
        try {
          const batchResults = await chained;
          if (message.closeWorker) await closeParallelWorkerTab();
          else scheduleParallelWorkerClose(45000);
          sendResponse({ ok: true, batchResults });
        } catch (error) {
          await closeParallelWorkerTab();
          throw error;
        }
        return;
      }
      const isBatch = Array.isArray(message.calls) && message.calls.length > 0;
      const calls = isBatch ? message.calls.slice(0, 12) : [{ id: "single", functionId: message.functionId, method: message.method, data: message.data, extraParams: message.extraParams }];
      const created = await chrome.tabs.create({ url: "https://order.jd.com/center/list.action", active: false });
      const tabId = created.id;
      try {
        const start = Date.now();
        while (Date.now() - start < 20000) {
          const t = await chrome.tabs.get(tabId);
          if (t.status === "complete") break;
          await new Promise((r) => setTimeout(r, 300));
        }
        await new Promise((r) => setTimeout(r, 1500));
        const runOne = async (call) => {
          try {
            const execPromise = chrome.scripting.executeScript({
              target: { tabId },
              world: "MAIN",
              func: pageFetchOrderApi,
              args: [call.functionId, call.method || "POST", call.data || {}, call.extraParams || {}]
            });
            const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error(`${call.functionId} 执行超时(20s)`)), 20000));
            const results = await Promise.race([execPromise, timeoutPromise]);
            const value = results && results[0] && results[0].result;
            return { ok: true, result: value };
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) };
          }
        };
        if (isBatch) {
          const batchResults = {};
          for (const call of calls) {
            batchResults[call.id || call.functionId] = await runOne(call);
          }
          sendResponse({ ok: true, batchResults });
        } else {
          const single = await runOne(calls[0]);
          if (single.ok) sendResponse({ ok: true, result: single.result });
          else sendResponse({ ok: false, error: single.error });
        }
      } finally {
        try { await chrome.tabs.remove(tabId); } catch (_e) { /* ignore */ }
      }
    })().catch((error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }

  if (message.type === "DAOGOU_QR_START") {
    if (sender.tab?.id !== undefined) setDashboardTab(sender.tab.id);
    startQrLogin({ addAccount: Boolean(message.addAccount) }).catch((error) => sendQrToDashboard({ phase: "error", message: error instanceof Error ? error.message : String(error) }));
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "DAOGOU_QR_CANCEL") {
    cancelQrLogin().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === "DAOGOU_QR_STATE") {
    sendResponse({ ok: true, state: latestQrState });
    return false;
  }

  if (message.type === "DAOGOU_BRIDGE_PING") {
    if (sender.tab?.id !== undefined) setDashboardTab(sender.tab.id);
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "DAOGOU_FETCH_REFUNDS") {
    (async () => {
      const isJdUrl = (u) => {
        try {
          const parsed = new URL(u);
          return parsed.protocol === "https:" && (parsed.hostname === "jd.com" || parsed.hostname.endsWith(".jd.com"));
        } catch (_e) { return false; }
      };
      const defaultSeeds = [
        "https://myjd.jd.com/afs/indexNew.action?entry=8",
        "https://myjd.jd.com/afs/list/allRepairs.action",
        "https://myjd.jd.com/afs/mcs/allMcs.action"
      ];
      const seeds = Array.isArray(message.options?.urls) && message.options.urls.length
        ? message.options.urls.slice(0, 6).map(String).filter((u) => isJdUrl(u))
        : defaultSeeds;
      const perPathPages = Math.min(10, Math.max(1, Number(message.options?.maxPagesPerPath) || 5));
      const refundAccountId = message.options?.accountId ? String(message.options.accountId) : "";
      const doFetchHtml = async (url) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
          const resp = await fetch(url, { credentials: refundAccountId ? "omit" : "include", redirect: "follow", signal: controller.signal });
          const buf = await resp.arrayBuffer();
          const ct = resp.headers.get("content-type") || "";
          let charset = (ct.match(/charset=([a-zA-Z0-9-]+)/i)?.[1] || "").toLowerCase();
          if (!charset) {
            const headAscii = new TextDecoder("ascii").decode(new Uint8Array(buf, 0, Math.min(4096, buf.byteLength)));
            charset = (headAscii.match(/charset\s*=\s*["']?([a-zA-Z0-9-]+)/i)?.[1] || "").toLowerCase();
          }
          let html;
          let usedCharset = charset || "utf-8";
          if (charset.includes("gb")) {
            html = new TextDecoder("gb18030").decode(buf);
          } else {
            html = new TextDecoder("utf-8").decode(buf);
            const bad = (html.match(/\ufffd/g) || []).length;
            if (bad > 20) {
              const gbHtml = new TextDecoder("gb18030").decode(buf);
              if ((gbHtml.match(/\ufffd/g) || []).length < bad) {
                html = gbHtml;
                usedCharset = "gb18030";
              }
            }
          }
          const login = /passport\.jd\.com/.test(resp.url) || /id=["']loginsubmit["']/.test(html);
          if (login) throw new Error("京东登录已失效，请先在浏览器登录京东后重试");
          if (!resp.ok) throw new Error(`售后页 HTTP ${resp.status}`);
          return { requestedUrl: url, finalUrl: resp.url, status: resp.status, charset: usedCharset, html };
        } finally {
          clearTimeout(timer);
        }
      };
      const fetchHtml = (url) => refundAccountId ? accountsManager.withSwCookieContext(refundAccountId, () => doFetchHtml(url)) : doFetchHtml(url);

      const pages = [];
      const pageNumOf = (u) => {
        try { return Number(new URL(u).searchParams.get("page") || new URL(u).searchParams.get("pageNo") || new URL(u).searchParams.get("currentPage") || "1") || 1; }
        catch (_e) { return 1; }
      };
      for (const seed of seeds) {
        try {
          const first = await fetchHtml(seed);
          pages.push(first);
          const baseObj = new URL(first.finalUrl || seed);
          const links = new Set();
          for (const m of first.html.matchAll(/href\s*=\s*["']([^"']+\.action[^"']*)["']/gi)) {
            const decoded = m[1].replace(/&amp;/g, "&");
            try {
              const u = new URL(decoded, baseObj.href);
              if (u.origin === baseObj.origin && u.pathname === baseObj.pathname && /page/i.test(u.search)) links.add(u.href);
            } catch (_e) { /* ignore */ }
          }
          const ordered = Array.from(links).sort((a, b) => pageNumOf(a) - pageNumOf(b));
          let countForSeed = 1;
          for (const link of ordered) {
            if (countForSeed >= perPathPages) break;
            if (pageNumOf(link) <= 1 || pages.some((p) => p.finalUrl === link)) continue;
            try {
              pages.push(await fetchHtml(link));
              countForSeed += 1;
            } catch (error) {
              logDiagnostic("refund-page-error", { link, message: String(error) });
            }
            await delay(400);
          }
        } catch (error) {
          pages.push({ requestedUrl: seed, finalUrl: "", status: 0, charset: "", error: String(error), html: "" });
        }
        await delay(300);
      }
      logDiagnostic("refund-pages-fetched", { count: pages.length });
      sendResponse({ ok: true, pages });
    })().catch((error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }

  if (message.type === "DAOGOU_SYNC_START") {
    if (sender.tab?.id !== undefined) setDashboardTab(sender.tab.id);
    startDashboardSync(message.options || {}).catch((error) => {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logDiagnostic("sync-error", { message: errorMessage });
      sendToDashboard({ phase: "error", message: `同步失败：${errorMessage}` });
    });
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "DAOGOU_SYNC_CANCEL") {
    dashboardSyncRunId += 1;
    Promise.allSettled([closeParallelWorkerTab(), accountsManager.closeAllAccountWorkers()]).then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === "DAOGOU_GET_DIAGNOSTICS") {
    (async () => {
      let stored = [];
      try { stored = (await chrome.storage?.session?.get("diagnostics"))?.diagnostics || []; } catch (_e) { /* ignore */ }
      const merged = [...stored];
      for (const item of diagnostics) if (!merged.some((x) => x.time === item.time && x.event === item.event)) merged.push(item);
      sendResponse({ ok: true, diagnostics: merged.slice(-120) });
    })();
    return true;
  }

  if (message.type === "DAOGOU_JD_SYNC_EVENT") {
    sendToDashboard(message.payload);
    return false;
  }

  if (message.type === "JD_EXPORT_FETCH") {
    (async () => {
      try {
        const url = new URL(message.url);
        if (url.protocol !== "https:" || !ALLOWED_HOSTS.has(url.hostname)) {
          throw new Error(`Blocked non-JD URL: ${url.hostname}`);
        }
        const controller = new AbortController();
        const abortTimer = setTimeout(() => controller.abort(), 15000);
        const response = await fetch(url.href, { credentials: "include", redirect: "follow", signal: controller.signal }).finally(() => clearTimeout(abortTimer));
        const text = await response.text();
        sendResponse({ ok: response.ok, status: response.status, finalUrl: response.url, text });
      } catch (error) {
        sendResponse({ ok: false, status: 0, finalUrl: message.url, error: error instanceof Error ? error.message : String(error) });
      }
    })();
    return true;
  }

  return false;
});

const accountsManager = self.JdAccountsManager.create({
  logDiagnostic,
  delay,
  isLoginPageUrl,
  pageFetchOrderApiBatch,
  broadcastAccounts,
});

try {
  chrome.tabs.onRemoved.addListener((tabId) => {
    dashboardTabIds.delete(tabId);
    accountsManager.handleTabRemoved(tabId).catch(() => {});
  });
  accountsManager.init().catch((error) => logDiagnostic("accounts-init-failed", { message: String(error?.message || error) }));
} catch (_error) { /* ignore startup listener errors */ }
