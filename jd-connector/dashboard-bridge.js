(() => {
  if (window.__daogouDashboardBridgeLoaded) return;
  window.__daogouDashboardBridgeLoaded = true;
  const bridgeId = crypto.randomUUID();
  const extensionId = chrome.runtime.id;

  function post(type, payload) {
    window.postMessage({ type, payload, bridgeId, extensionId }, window.location.origin);
  }

  function bridgePing() {
    post("DAOGOU_EXTENSION_READY", { version: chrome.runtime.getManifest().version });
  }

  function handleData(data) {
    if (!data || data.targetBridgeId && data.targetBridgeId !== bridgeId) return;
    if (data.type === "DAOGOU_EXTENSION_PING") {
      bridgePing();
      return;
    }
    if (data.type === "DAOGOU_QR_START") {
      chrome.runtime.sendMessage({ type: "DAOGOU_QR_START", addAccount: Boolean(data.addAccount) }).catch((error) => {
        post("DAOGOU_JD_QR_EVENT", { phase: "error", message: error instanceof Error ? error.message : String(error) });
      });
      return;
    }
    if (data.type === "DAOGOU_QR_CANCEL") {
      chrome.runtime.sendMessage({ type: "DAOGOU_QR_CANCEL" }).catch(() => {});
      return;
    }
    if (data.type === "DAOGOU_QR_QUERY") {
      chrome.runtime.sendMessage({ type: "DAOGOU_QR_STATE" }).then((response) => {
        if (response?.state && response.state.phase !== "idle") post("DAOGOU_JD_QR_EVENT", response.state);
      }).catch(() => {});
      return;
    }
    if (data.type === "DAOGOU_ACCOUNTS_COMMAND") {
      chrome.runtime.sendMessage({
        type: "DAOGOU_ACCOUNTS_BG",
        action: data.action,
        accountId: data.accountId,
        label: data.label,
      }).then((response) => {
        post("DAOGOU_ACCOUNTS_RESPONSE", { requestId: String(data.requestId || ""), ...(response || { ok: false, error: "账号操作无返回" }) });
      }).catch((error) => {
        const msg = error instanceof Error ? error.message : String(error);
        const hint = /context invalidated|Receiving end/i.test(msg) ? "京东助手连接已失效，请按 Ctrl+F5 刷新本页后重试" : msg;
        post("DAOGOU_ACCOUNTS_RESPONSE", { requestId: String(data.requestId || ""), ok: false, error: hint });
      });
      return;
    }
    if (data.type === "DAOGOU_DIAGNOSTICS_REQUEST") {
      const requestId = String(data.requestId || "");
      chrome.runtime.sendMessage({ type: "DAOGOU_GET_DIAGNOSTICS" }).then((response) => {
        post("DAOGOU_DIAGNOSTICS_RESPONSE", { requestId, extensionVersion: chrome.runtime.getManifest().version, diagnostics: response?.diagnostics || [] });
      }).catch((error) => {
        post("DAOGOU_DIAGNOSTICS_RESPONSE", { requestId, error: error instanceof Error ? error.message : String(error) });
      });
      return;
    }
    if (data.type === "DAOGOU_REFUND_FETCH") {
      chrome.runtime.sendMessage({ type: "DAOGOU_FETCH_REFUNDS", options: data.options || {} }).then((response) => {
        post("DAOGOU_REFUND_RESULT", response || { ok: false, error: "退款查询无返回" });
      }).catch((error) => {
        post("DAOGOU_REFUND_RESULT", { ok: false, error: error instanceof Error ? error.message : String(error) });
      });
      return;
    }
    if (data.type === "DAOGOU_ORDER_API") {
      chrome.runtime.sendMessage({ type: "DAOGOU_DASHBOARD_ORDER_API", accountId: data.accountId, functionId: data.functionId, method: data.method, data: data.data, extraParams: data.extraParams, calls: data.calls, parallel: data.parallel, concurrency: data.concurrency, pacingMs: data.pacingMs, jitterMs: data.jitterMs, closeWorker: data.closeWorker }).then((response) => {
        post("DAOGOU_ORDER_API_RESULT", { ok: true, ...(response || { ok: false, error: "订单接口无返回" }), requestId: data.requestId });
      }).catch((error) => {
        post("DAOGOU_ORDER_API_RESULT", { requestId: data.requestId, ok: false, error: error instanceof Error ? error.message : String(error) });
      });
      return;
    }
    if (data.type === "DAOGOU_JD_SYNC_CANCEL") {
      try {
        chrome.runtime.sendMessage({ type: "DAOGOU_SYNC_CANCEL" }).catch(() => {});
      } catch (_error) { /* extension context invalidated */ }
      return;
    }
    if (data.type !== "DAOGOU_JD_SYNC_REQUEST") return;
    try {
      if (!chrome.runtime?.id) {
        post("DAOGOU_JD_SYNC_EVENT", { phase: "error", message: "京东助手已被重新加载或刷新，请按 Ctrl+F5 刷新本页后再同步。" });
        return;
      }
      chrome.runtime.sendMessage({ type: "DAOGOU_SYNC_START", options: data.options }).then((response) => {
        if (!response?.ok) post("DAOGOU_JD_SYNC_EVENT", { phase: "error", message: response?.error || "无法启动同步，请按 Ctrl+F5 刷新页面后重试。" });
      }).catch((error) => {
        const msg = error instanceof Error ? error.message : String(error);
        const hint = /context invalidated|Receiving end/i.test(msg) ? "京东助手连接已失效，请按 Ctrl+F5 刷新本页后重试" : `启动同步失败：${msg}`;
        post("DAOGOU_JD_SYNC_EVENT", { phase: "error", message: hint });
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      post("DAOGOU_JD_SYNC_EVENT", { phase: "error", message: `同步请求异常：${msg}，请按 Ctrl+F5 刷新本页后重试。` });
    }
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    handleData(event.data);
  });
  window.addEventListener("DAOGOU_BRIDGE_COMMAND", (event) => handleData(event.detail));

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "DAOGOU_JD_SYNC_EVENT") post("DAOGOU_JD_SYNC_EVENT", message.payload);
    if (message?.type === "DAOGOU_JD_QR_EVENT") post("DAOGOU_JD_QR_EVENT", message.payload);
    if (message?.type === "DAOGOU_ACCOUNTS_CHANGED") post("DAOGOU_ACCOUNTS_CHANGED", { accounts: message.accounts || [] });
  });

  bridgePing();
})();
