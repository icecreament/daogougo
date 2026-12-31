(function attachAccountsManager(root) {
  root.JdAccountsManager = { create };

  function create(deps) {
    const core = root.JdAccountsCore;
    const STORAGE_KEY = "jdAccounts";
    const SESSION_MAP_KEY = "accountWorkerSessions";
    const SW_RULE_IDS = [49001, 49002];
    // 公开京东首页无需登录即可加载 PSign/getJsToken；Cookie 只注入到该页的 XHR/fetch 接口请求，主框架不碰 Cookie。
    const ORDER_WORKER_URL = "https://www.jd.com/";
    const RULE_ID_MIN = 50000;
    const RULE_ID_MAX = 99000;

    const workers = new Map(); // accountId -> { tabId, ruleIds, cookieHeader, closeTimer }
    const ownedTabIds = new Set();
    const queues = new Map(); // accountId -> Promise chain (survives tab recreation)
    let swQueue = Promise.resolve();
    let createQueue = Promise.resolve();
    let qrSessionActive = false;
    let initPromise = null;

    function delay(ms) { return deps.delay(ms); }

    function getAllLocal() {
      return chrome.storage.local.get(STORAGE_KEY).then((data) => (Array.isArray(data?.[STORAGE_KEY]) ? data[STORAGE_KEY] : [])).catch(() => []);
    }

    async function saveAccounts(list, notify = true) {
      await chrome.storage.local.set({ [STORAGE_KEY]: list });
      if (notify) await broadcast();
    }

    async function broadcast() {
      try { await deps.broadcastAccounts(core.toPublicAccount ? (await getAllLocal()).map(core.toPublicAccount) : []); }
      catch (_error) { /* ignore broadcast failures */ }
    }

    async function listPublic() {
      return (await getAllLocal()).map(core.toPublicAccount);
    }

    async function getAccount(accountId) {
      if (!accountId) return null;
      const list = await getAllLocal();
      return list.find((a) => a.id === accountId) || null;
    }

    async function persistAccountPatch(accountId, patch, notify = true) {
      const list = await getAllLocal();
      const idx = list.findIndex((a) => a.id === accountId);
      if (idx === -1) return null;
      list[idx] = { ...list[idx], ...patch, updatedAt: new Date().toISOString() };
      await saveAccounts(list, notify);
      return list[idx];
    }

    function cookieRemove(c) {
      const details = { url: core.cookieRemoveUrl(c), name: c.name };
      if (c.storeId) details.storeId = c.storeId;
      return chrome.cookies.remove(details).catch(() => null);
    }

    async function snapshotAllJdCookies() {
      return chrome.cookies.getAll({ domain: "jd.com" });
    }

    async function restoreAllJdCookies(before) {
      const after = await chrome.cookies.getAll({ domain: "jd.com" });
      const { toRemove, toSet } = core.planCookieRestore(before || [], after);
      const settledRemove = [];
      for (let i = 0; i < toRemove.length; i += 20) {
        settledRemove.push(...await Promise.allSettled(toRemove.slice(i, i + 20).map(cookieRemove)));
      }
      const settledSet = [];
      for (let i = 0; i < toSet.length; i += 20) {
        settledSet.push(...await Promise.allSettled(toSet.slice(i, i + 20).map((c) => chrome.cookies.set(core.cookieSetDetails(c)))));
      }
      const failedSet = settledSet.filter((r) => r.status === "rejected" || !r.value);
      if (failedSet.length) deps.logDiagnostic("cookie-restore-warn", { failedSets: failedSet.length });
      return toRemove.length + toSet.length;
    }

    async function upsertAccountFromCookies(cookies, customLabel) {
      if (!core.hasSessionCookies(cookies)) {
        throw new Error("当前浏览器尚未登录京东（未检测到登录 Cookie），请先扫码登录或在浏览器中登录京东");
      }
      const pin = core.extractPin(cookies);
      if (!pin) throw new Error("未能识别京东账号标识，请刷新京东页面后重试");
      const now = new Date().toISOString();
      const list = await getAllLocal();
      const cookieList = core.dedupeCookieList(cookies);
      const cookieHeader = core.serializeCookieHeader(cookieList);
      const existing = list.find((a) => String(a.pin || "").toLowerCase() === pin.toLowerCase());
      let saved;
      let isNew = false;
      if (existing) {
        existing.cookies = cookieList;
        existing.cookieHeader = cookieHeader;
        existing.pin = pin;
        if (customLabel !== undefined && String(customLabel).trim()) existing.label = core.sanitizeLabel(customLabel, pin);
        existing.updatedAt = now;
        existing.lastStatus = "unknown";
        existing.lastMessage = "";
        saved = existing;
      } else {
        saved = {
          id: crypto.randomUUID(),
          pin,
          label: core.sanitizeLabel(customLabel, pin),
          cookies: cookieList,
          cookieHeader,
          createdAt: now,
          updatedAt: now,
          lastStatus: "unknown",
          lastCheckedAt: "",
          lastMessage: "",
        };
        list.push(saved);
        isNew = true;
      }
      await saveAccounts(list, true);
      return { account: core.toPublicAccount(saved), isNew };
    }

    async function captureCurrentBrowserAccount(customLabel) {
      const cookies = await snapshotAllJdCookies();
      return upsertAccountFromCookies(cookies, customLabel);
    }

    async function renameAccount(accountId, label) {
      const clean = core.sanitizeLabel(label, "");
      if (!clean) throw new Error("账号备注不能为空");
      const updated = await persistAccountPatch(accountId, { label: clean });
      if (!updated) throw new Error("未找到该京东账号");
      return core.toPublicAccount(updated);
    }

    async function removeAccount(accountId) {
      await closeAccountWorker(accountId);
      const list = await getAllLocal();
      await saveAccounts(list.filter((a) => a.id !== accountId), true);
    }

    async function readSessionMap() {
      try { return (await chrome.storage.session.get(SESSION_MAP_KEY))?.[SESSION_MAP_KEY] || {}; } catch (_e) { return {}; }
    }

    async function writeSessionMap() {
      const map = {};
      for (const [accountId, w] of workers.entries()) {
        if (w && w.tabId !== null && w.tabId !== undefined) map[accountId] = { tabId: w.tabId, ruleIds: w.ruleIds, awaitingVerification: Boolean(w.awaitingVerification) };
      }
      try { await chrome.storage.session.set({ [SESSION_MAP_KEY]: map }); } catch (_e) { /* ignore */ }
    }

    async function removeRules(ruleIds) {
      if (!ruleIds || !ruleIds.length) return;
      try { await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ruleIds }); } catch (_e) { /* ignore */ }
    }

    async function installWorkerRules(tabId, ruleIds, cookieHeader) {
      await removeRules(ruleIds);
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: ruleIds,
        addRules: core.buildWorkerRules(ruleIds, tabId, cookieHeader),
      });
    }

    async function init() {
      if (initPromise) return initPromise;
      initPromise = (async () => {
        // Clean up orphaned session rules / worker tabs left by an interrupted service worker run.
        const prevMap = await readSessionMap();
        const ruleIdsToClear = [SW_RULE_IDS[0], SW_RULE_IDS[1]];
        for (const item of Object.values(prevMap)) {
          if (Array.isArray(item?.ruleIds)) ruleIdsToClear.push(...item.ruleIds);
        }
        try {
          const existingRules = await chrome.declarativeNetRequest.getSessionRules();
          for (const r of existingRules) {
            if ((r.id >= RULE_ID_MIN && r.id <= RULE_ID_MAX) || SW_RULE_IDS.includes(r.id)) ruleIdsToClear.push(r.id);
          }
        } catch (_e) { /* ignore */ }
        await removeRules(Array.from(new Set(ruleIdsToClear)));
        for (const item of Object.values(prevMap)) {
          if (item?.tabId !== undefined && item?.tabId !== null && !item?.awaitingVerification) {
            try { await chrome.tabs.remove(item.tabId); } catch (_e) { /* already closed */ }
          }
        }
        await writeSessionMap();
      })();
      return initPromise;
    }

    function isOrderPageUrl(url) {
      return core.classifyWorkerLanding(url).kind === "ready" && !deps.isLoginPageUrl(url);
    }

    async function surfaceWorkerVerificationTab(accountId, tabId, kind, cookieHeader) {
      const w = workers.get(accountId) || { tabId, ruleIds: [], cookieHeader: "", closeTimer: null };
      if (w.closeTimer) { clearTimeout(w.closeTimer); w.closeTimer = null; }
      w.tabId = tabId;
      w.cookieHeader = cookieHeader;
      w.awaitingVerification = true;
      workers.set(accountId, w);
      try { await chrome.tabs.update(tabId, { active: true }); } catch (_e) { /* ignore */ }
      await writeSessionMap();
      const isLogin = kind === "login";
      const shortMsg = isLogin
        ? "后台签名页被跳转到京东登录页，登录态未生效或已失效，请重新扫码登录该账号"
        : "京东安全验证拦截（当前网络/IP 或新设备环境触发风控）。已为你打开「京东验证」标签页，请在该页完成滑块/安全验证并回到京东后，再重新点击同步";
      await markAccountStatus(accountId, isLogin ? "expired" : "risk", shortMsg).catch(() => {});
      const err = new Error(shortMsg);
      err.code = isLogin ? "ACCOUNT_LOGIN_EXPIRED" : "ACCOUNT_RISK_VERIFY";
      err.keepWorkerTab = true;
      throw err;
    }

    function waitTabComplete(tabId, timeoutMs = 20000) {
      return new Promise((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try { chrome.tabs.onUpdated.removeListener(listener); } catch (_e) { /* ignore */ }
          resolve();
        };
        const listener = (id, info) => {
          if (id === tabId && info.status === "complete") finish();
        };
        const timer = setTimeout(finish, timeoutMs);
        chrome.tabs.onUpdated.addListener(listener);
        chrome.tabs.get(tabId).then((t) => {
          if (t?.status === "complete") finish();
          if (deps.isLoginPageUrl(t?.url)) finish();
        }).catch(finish);
      });
    }

    async function createWorkerTabLocked(accountId, cookieHeader) {
      if (qrSessionActive) throw new Error("正在扫码添加京东账号，请先完成或取消扫码后再同步");
      const w = workers.get(accountId) || { tabId: null, ruleIds: [], cookieHeader: "", closeTimer: null };
      if (w.closeTimer) { clearTimeout(w.closeTimer); w.closeTimer = null; }

      // Reuse existing worker tab when possible; keep verification tabs open for the user to finish sliders.
      if (w.tabId !== null) {
        let existingTab = null;
        try { existingTab = await chrome.tabs.get(w.tabId); } catch (_error) { existingTab = null; }
        if (existingTab && isOrderPageUrl(existingTab.url)) {
          if (w.cookieHeader !== cookieHeader || w.awaitingVerification) await installWorkerRules(w.tabId, w.ruleIds, cookieHeader);
          w.cookieHeader = cookieHeader;
          w.awaitingVerification = false;
          workers.set(accountId, w);
          await writeSessionMap();
          return w.tabId;
        }
        if (existingTab) {
          const landing = core.classifyWorkerLanding(existingTab.url);
          if (landing.kind === "risk" || landing.kind === "login") {
            return await surfaceWorkerVerificationTab(accountId, w.tabId, landing.kind, cookieHeader);
          }
        }
        // Tab was closed or navigated elsewhere by user: clean it up before creating a fresh one.
        await destroyWorkerTab(accountId, w.tabId, w.ruleIds);
      }

      const usedRuleIds = new Set(SW_RULE_IDS);
      for (const other of workers.values()) for (const id of other.ruleIds || []) usedRuleIds.add(id);
      const ruleIds = core.allocateRulePair(usedRuleIds);

      let tabId = null;
      try {
        const created = await chrome.tabs.create({ url: "about:blank", active: false });
        tabId = created.id;
        if (tabId === undefined) throw new Error("无法创建账号后台工作页");
        ownedTabIds.add(tabId);
        workers.set(accountId, { tabId, ruleIds, cookieHeader: "", closeTimer: null });
        await installWorkerRules(tabId, ruleIds, cookieHeader);
        await chrome.tabs.update(tabId, { url: ORDER_WORKER_URL });
        await waitTabComplete(tabId, 20000);
        await delay(300);

        const tab = await chrome.tabs.get(tabId).catch(() => null);
        const landed = tab?.url || "";
        const landingKind = core.classifyWorkerLanding(landed).kind;
        if (!tab || !isOrderPageUrl(landed)) {
          if (landingKind === "risk" || landingKind === "login") {
            return await surfaceWorkerVerificationTab(accountId, tabId, landingKind, cookieHeader);
          }
          throw new Error(`账号后台签名页未正常打开（当前地址：${String(landed || "空白页").slice(0, 60)}）。请检查能否正常访问京东首页后重试`);
        }

        const w2 = workers.get(accountId);
        w2.cookieHeader = cookieHeader;
        w2.awaitingVerification = false;
        await writeSessionMap();
        return tabId;
      } catch (error) {
        if (tabId !== null && !error?.keepWorkerTab) await destroyWorkerTab(accountId, tabId, ruleIds);
        throw error;
      } finally {
        // 主框架不注入 Cookie，浏览器默认 Cookie 罐不会被工作页改动。
      }
    }

    async function getWorkerTab(accountId, cookieHeader) {
      await init();
      const task = () => createWorkerTabLocked(accountId, cookieHeader);
      const next = createQueue.then(task, task);
      createQueue = next.then(() => undefined, () => undefined);
      return next;
    }

    async function destroyWorkerTab(accountId, tabId, ruleIds) {
      const targetTabId = tabId ?? workers.get(accountId)?.tabId;
      const targetRuleIds = ruleIds || workers.get(accountId)?.ruleIds || [];
      if (targetTabId !== undefined && targetTabId !== null) {
        const isOurs = ownedTabIds.has(targetTabId);
        ownedTabIds.delete(targetTabId);
        if (isOurs) {
          try { await chrome.tabs.remove(targetTabId); } catch (_error) { /* already gone */ }
        }
      }
      await removeRules(targetRuleIds);
      const current = workers.get(accountId);
      if (current && (targetTabId === undefined || current.tabId === targetTabId)) workers.delete(accountId);
      await writeSessionMap();
    }

    async function closeAccountWorker(accountId, options = {}) {
      const w = workers.get(accountId);
      if (w?.awaitingVerification && options.preserveVerification) return;
      if (w?.closeTimer) clearTimeout(w.closeTimer);
      await destroyWorkerTab(accountId, w?.tabId, w?.ruleIds);
    }

    function scheduleClose(accountId, ms = 30000) {
      const w = workers.get(accountId);
      if (!w) return;
      if (w.closeTimer) clearTimeout(w.closeTimer);
      w.closeTimer = setTimeout(() => { closeAccountWorker(accountId).catch(() => {}); }, ms);
    }

    async function closeAllAccountWorkers() {
      const ids = Array.from(workers.keys());
      await Promise.allSettled(ids.map((id) => closeAccountWorker(id)));
      await removeRules(SW_RULE_IDS);
    }

    function runApiBatch(accountId, calls, concurrency, pacingMs, jitterMs, options = {}) {
      const execute = async () => {
        if (options.assertActive) options.assertActive();
        const account = await getAccount(accountId);
        if (!account) throw new Error("所选京东账号已被删除，请刷新账号列表后重试");
        const tabId = await Promise.race([
          getWorkerTab(accountId, account.cookieHeader),
          delay(35000).then(() => { throw new Error("账号后台签名页准备超时（35秒未完成）"); }),
        ]);
        const w = workers.get(accountId);
        if (w?.closeTimer) { clearTimeout(w.closeTimer); w.closeTimer = null; }

        // x-api-eid-token 与 uuid 与该账号自己的 Cookie 对齐，避免浏览器默认 Cookie 被还原后签名设备不一致。
        const eidTokenHint = core.cookieHeaderValue(account.cookieHeader, "3AB9D23F7A4B3CSS");
        const uuidHint = core.cookieHeaderValue(account.cookieHeader, "__jda") || core.cookieHeaderValue(account.cookieHeader, "__jdu");
        const poolConcurrency = Math.max(1, Math.min(10, Number(concurrency) || 2));
        const timeoutMs = Math.max(20000, Number(options.timeoutMs) || 90000);
        let timeoutHandle = null;
        const execPromise = chrome.scripting.executeScript({
          target: { tabId },
          world: "MAIN",
          func: deps.pageFetchOrderApiBatch,
          args: [calls, poolConcurrency, Math.max(0, Number(pacingMs) || 0), Math.max(0, Number(jitterMs) || 0), { credentialsMode: "omit", eidTokenHint, uuidHint }],
        });
        const timeoutPromise = new Promise((_resolve, reject) => {
          timeoutHandle = setTimeout(() => reject(new Error(`${account.label} 接口批量请求超时`)), timeoutMs);
        });
        let results;
        try {
          const execResults = await Promise.race([execPromise, timeoutPromise]);
          results = (execResults && execResults[0] && execResults[0].result) || {};
        } catch (error) {
          // Recreate worker tab on next attempt (page might have navigated or crashed).
          await closeAccountWorker(accountId).catch(() => {});
          throw error;
        } finally {
          if (timeoutHandle) clearTimeout(timeoutHandle);
        }
        if (options.assertActive) options.assertActive();

        let loginRejected = false;
        const out = {};
        for (const call of calls) {
          const key = String(call.id);
          const value = results[key];
          if (value && value.loginRequired) loginRejected = true;
          if (value && (value.json !== undefined || value.rawText !== undefined)) out[key] = { ok: true, result: value };
          else out[key] = { ok: false, error: (value && value.error) || "接口无返回" };
        }
        if (loginRejected) {
          await markAccountStatus(accountId, "expired", "登录状态已失效，请重新扫码登录");
          await closeAccountWorker(accountId).catch(() => {});
          throw new Error(`京东账号「${account.label}」登录已失效，请重新扫码登录后再同步`);
        }
        scheduleClose(accountId, 45000);
        return out;
      };
      const prev = queues.get(accountId) || Promise.resolve();
      const next = prev.then(execute, execute);
      queues.set(accountId, next.then(() => undefined, () => undefined));
      return next;
    }

    async function markAccountStatus(accountId, status, message) {
      await persistAccountPatch(accountId, {
        lastStatus: status,
        lastMessage: message || "",
        lastCheckedAt: new Date().toISOString(),
      }, true);
    }

    async function verifyAccount(accountId) {
      const apiCore = root.JdApiSyncCore;
      const res = await runApiBatch(accountId, [{
        id: "verify",
        functionId: "pcorder_center_list",
        method: "POST",
        data: { page: 1, d: 1, s: "4096" },
        extraParams: { source: "pc_order_center" },
      }], 1, 250, 250, { timeoutMs: 35000 });
      const parsed = apiCore.parseOrderListApiResult(res.verify);
      if (parsed.ok) {
        await markAccountStatus(accountId, "ok", "登录正常");
      } else if (parsed.kind === "login") {
        await markAccountStatus(accountId, "expired", "登录已过期，请重新扫码登录");
      } else {
        await markAccountStatus(accountId, parsed.kind === "risk" ? "risk" : "unknown", parsed.message);
      }
      return (await listPublic()).find((a) => a.id === accountId) || null;
    }

    // Run service-worker fetch with account cookies isolated under a single global slot.
    function withSwCookieContext(accountId, fn) {
      const task = async () => {
        const account = await getAccount(accountId);
        if (!account) throw new Error("未找到该京东账号的登录会话");
        await removeRules(SW_RULE_IDS);
        await chrome.declarativeNetRequest.updateSessionRules({
          removeRuleIds: SW_RULE_IDS,
          addRules: core.buildServiceWorkerRules(SW_RULE_IDS, account.cookieHeader),
        });
        try {
          return await fn(account);
        } finally {
          await removeRules(SW_RULE_IDS);
        }
      };
      const next = swQueue.then(task, task);
      swQueue = next.then(() => undefined, () => undefined);
      return next;
    }

    return {
      init,
      listPublic,
      getAccount,
      captureCurrentBrowserAccount,
      renameAccount,
      removeAccount,
      verifyAccount,
      runApiBatch,
      markAccountStatus,
      closeAccountWorker,
      closeAllAccountWorkers,
      scheduleClose,
      withSwCookieContext,
      snapshotAllJdCookies,
      restoreAllJdCookies,
      upsertAccountFromCookies,
      setQrSessionActive: (value) => { qrSessionActive = Boolean(value); },
      isQrSessionActive: () => qrSessionActive,
      isOwnedTab: (tabId) => ownedTabIds.has(tabId),
      handleTabRemoved: async (tabId) => {
        for (const [accountId, w] of workers.entries()) {
          if (w?.tabId === tabId) {
            if (w.closeTimer) clearTimeout(w.closeTimer);
            workers.delete(accountId);
            await removeRules(w.ruleIds);
            await writeSessionMap();
            break;
          }
        }
      },
    };
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
