import { useCallback, useEffect, useRef, useState } from 'react'
import type { Order, SyncEventPayload, SyncOptions, SyncState } from '@/types/order'
import { chooseBridge, isFromBridge, postToBridge, type BridgeInfo } from '@/lib/bridge'
import { mergeOrders, normalizeOrders } from '@/lib/orders'

const initialState: SyncState = { phase: 'idle', message: '等待同步', count: 0 }

function isSupportedVersion(value: string) {
  if (!value || value === '0.0.0') return true
  const [major, minor] = value.split('.').map(Number)
  return (major || 0) > 0 || (major || 0) === 0 && (minor || 0) >= 3
}

export function useJdSync(onOrders: (updater: (current: Order[]) => Order[]) => void) {
  const [installed, setInstalled] = useState(false)
  const [extensionVersion, setExtensionVersion] = useState('')
  const [bridgeCount, setBridgeCount] = useState(1)
  const [state, setState] = useState<SyncState>(initialState)
  const bridgeRef = useRef<BridgeInfo | null>(null)
  const knownExtensionIds = useRef(new Set<string>())
  const watchdogRef = useRef<number | null>(null)
  const lastSyncEventAtRef = useRef(0)
  const pingSentAtRef = useRef(0)
  const lastBridgeSeenAtRef = useRef(0)
  const activeSyncRef = useRef(false)

  const stopWatchdog = useCallback(() => {
    if (watchdogRef.current !== null) {
      window.clearInterval(watchdogRef.current)
      watchdogRef.current = null
    }
  }, [])

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return
      if (event.data?.type === 'DAOGOU_EXTENSION_READY') {
        const version = String(event.data.payload?.version || event.data.version || '')
        if (!event.data.bridgeId) {
          setExtensionVersion(version)
          setInstalled(isSupportedVersion(version))
          return
        }
        if (event.data.extensionId) knownExtensionIds.current.add(String(event.data.extensionId))
        setBridgeCount(Math.max(1, knownExtensionIds.current.size))
        const candidate: BridgeInfo = { id: String(event.data.bridgeId), extensionId: String(event.data.extensionId || ''), version }
        if (!bridgeRef.current || candidate.id === bridgeRef.current.id) lastBridgeSeenAtRef.current = Date.now()
        const next = chooseBridge(bridgeRef.current, candidate)
        bridgeRef.current = next
        setExtensionVersion(next.version)
        setInstalled(isSupportedVersion(next.version))
        return
      }
      if (event.data?.type !== 'DAOGOU_JD_SYNC_EVENT' || !isFromBridge(event, bridgeRef.current)) return
      const payload = event.data.payload as SyncEventPayload
      lastSyncEventAtRef.current = Date.now()
      // 后台长请求/排队期间的保活心跳只刷新看门狗计时，不覆盖当前进度文案与计数
      if (payload.heartbeat) return
      if (payload.phase === 'done' || payload.phase === 'error') {
        activeSyncRef.current = false
        stopWatchdog()
      }
      setState((current) => ({
        phase: payload.phase,
        message: payload.message,
        count: payload.count ?? 0,
        updatedAt: payload.finishedAt,
        accountsDone: payload.accountsDone ?? current.accountsDone,
        accountsTotal: payload.accountsTotal ?? current.accountsTotal,
        accountResults: payload.accountResults ?? current.accountResults,
      }))
      // 支持批量同步「完成一个账号立即落库一次」，也兼容结束时统一返回
      if ((payload.phase === 'done' || payload.phase === 'running') && payload.orders?.length) {
        const orders = normalizeOrders(payload.orders, 'jd')
        onOrders((current) => mergeOrders(current, orders))
      }
    }
    window.addEventListener('message', handleMessage)
    postToBridge({ type: 'DAOGOU_EXTENSION_PING' }, bridgeRef.current)
    return () => {
      window.removeEventListener('message', handleMessage)
      stopWatchdog()
    }
  }, [onOrders, stopWatchdog])

  const startSync = useCallback((options: SyncOptions, currentOrders: Order[] = []) => {
    stopWatchdog()
    activeSyncRef.current = true
    lastSyncEventAtRef.current = Date.now()
    lastBridgeSeenAtRef.current = Date.now()
    pingSentAtRef.current = 0
    setState({
      phase: 'starting',
      message: options.accountIds?.length ? `正在准备批量同步 ${options.accountIds.length} 个京东账号…` : '正在检查京东登录状态…',
      count: 0,
      accountsDone: 0,
      accountsTotal: options.accountIds?.length || 0,
      accountResults: [],
    })
    // 已有支付腿（paymentRaw）或手动改过卡金的订单无需重复请求支付明细接口；已成功补过详情页的也不再重复抓详情页
    const knownPayOrderIds = currentOrders.filter((o) => o.source !== 'demo' && (Boolean(o.paymentRaw) || o.paymentManual)).slice(0, 6000).map((o) => o.id)
    const knownDetailOrderIds = currentOrders.filter((o) => o.source !== 'demo' && o.detailStatus === '成功').slice(0, 6000).map((o) => o.id)
    postToBridge({
      type: 'DAOGOU_JD_SYNC_REQUEST',
      options: {
        ...options,
        accountIds: options.accountIds?.length ? options.accountIds : undefined,
        knownPayOrderIds,
        knownDetailOrderIds,
        maskSensitive: true,
        collectPayments: true,
        deliverToApp: true,
      },
    }, bridgeRef.current)

    // 看门狗：后台长时间无进度时主动探测桥接存活状态，绝不无限傻等
    watchdogRef.current = window.setInterval(() => {
      if (!activeSyncRef.current) { stopWatchdog(); return }
      const now = Date.now()
      const silentMs = now - lastSyncEventAtRef.current
      if (silentMs > 90000) {
        activeSyncRef.current = false
        stopWatchdog()
        postToBridge({ type: 'DAOGOU_JD_SYNC_CANCEL' }, bridgeRef.current)
        setState({ phase: 'error', message: '同步超过 90 秒没有任何进展，已自动停止（已完成账号的订单已保留）。请检查网络或京东安全验证提示后重试；如某账号掉登录请重新扫码添加该账号。', count: 0 })
        return
      }
      if (silentMs > 25000) {
        if (!pingSentAtRef.current) {
          pingSentAtRef.current = now
          postToBridge({ type: 'DAOGOU_EXTENSION_PING' }, bridgeRef.current)
        } else if (now - pingSentAtRef.current > 5000) {
          if (lastBridgeSeenAtRef.current < pingSentAtRef.current) {
            activeSyncRef.current = false
            stopWatchdog()
            setState({ phase: 'error', message: '与京东助手的连接已断开（重载扩展或清理缓存后，当前页面的桥接脚本可能已失效）。请按 Ctrl+F5 刷新本页后再重试。', count: 0 })
          } else {
            pingSentAtRef.current = 0
          }
        }
      }
    }, 4000)
  }, [stopWatchdog])

  const cancelSync = useCallback(() => {
    activeSyncRef.current = false
    stopWatchdog()
    postToBridge({ type: 'DAOGOU_JD_SYNC_CANCEL' }, bridgeRef.current)
    setState({ phase: 'idle', message: '已取消同步（已完成的账号订单已保留在本地）', count: 0 })
  }, [stopWatchdog])

  const downloadDiagnostics = useCallback(() => {
    return new Promise<boolean>((resolve) => {
      const requestId = crypto.randomUUID()
      let finished = false
      const finish = (result: boolean) => {
        if (finished) return
        finished = true
        window.removeEventListener('message', handleMessage)
        resolve(result)
      }
      const handleMessage = (event: MessageEvent) => {
        if (event.source !== window || event.data?.type !== 'DAOGOU_DIAGNOSTICS_RESPONSE') return
        if (!isFromBridge(event, bridgeRef.current)) return
        if (event.data.payload?.requestId !== requestId) return
        const report = {
          generatedAt: new Date().toISOString(),
          appUrl: window.location.href,
          appSyncState: state,
          extensionVersion: event.data.payload.extensionVersion || extensionVersion || 'unknown',
          diagnostics: event.data.payload.diagnostics || [],
          note: event.data.payload.error || '日志仅包含请求范围、页面统计与错误信息，不包含订单明细。',
        }
        const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json;charset=utf-8' }))
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = `倒货记-同步诊断-${new Date().toISOString().slice(0, 19).replaceAll(':', '')}.json`
        anchor.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 60000)
        finish(true)
      }
      window.addEventListener('message', handleMessage)
      postToBridge({ type: 'DAOGOU_DIAGNOSTICS_REQUEST', requestId }, bridgeRef.current)
      window.setTimeout(() => finish(false), 1500)
    })
  }, [extensionVersion, state])

  return { installed, state, startSync, cancelSync, downloadDiagnostics, bridgeCount }
}
