import { useCallback, useEffect, useRef, useState } from 'react'
import type { JdAccount } from '@/types/order'
import { chooseBridge, isFromBridge, postToBridge, type BridgeInfo } from '@/lib/bridge'
import { runBatchAccountCheck, supportsMultiAccountVersion, type BatchCheckSummary } from '@/lib/accounts'

interface AccountsCommandResponse {
  ok?: boolean
  accounts?: JdAccount[]
  account?: JdAccount | null
  isNew?: boolean
  error?: string
}

export function useJdAccounts() {
  const [accounts, setAccounts] = useState<JdAccount[]>([])
  const [supported, setSupported] = useState(false)
  const [bridgeVersion, setBridgeVersion] = useState('')
  const [loading, setLoading] = useState(false)
  const [busyKeys, setBusyKeys] = useState<string[]>([])
  const [batchCheck, setBatchCheck] = useState<{ done: number; total: number } | null>(null)
  const batchCancelRef = useRef<{ cancelled: boolean } | null>(null)
  const bridgeRef = useRef<BridgeInfo | null>(null)

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return
      if (event.data?.type === 'DAOGOU_EXTENSION_READY') {
        const version = String(event.data.payload?.version || event.data.version || '')
        setBridgeVersion((cur) => (version ? version : cur))
        if (!event.data.bridgeId) {
          setSupported(supportsMultiAccountVersion(version))
          return
        }
        const candidate: BridgeInfo = { id: String(event.data.bridgeId), extensionId: String(event.data.extensionId || ''), version }
        const next = chooseBridge(bridgeRef.current, candidate)
        bridgeRef.current = next
        setBridgeVersion(next.version)
        setSupported(supportsMultiAccountVersion(next.version))
        return
      }
      if (event.data?.type === 'DAOGOU_ACCOUNTS_CHANGED' && isFromBridge(event, bridgeRef.current)) {
        const list = Array.isArray(event.data.payload?.accounts) ? (event.data.payload.accounts as JdAccount[]) : null
        if (list) setAccounts(list)
      }
    }
    window.addEventListener('message', handleMessage)
    postToBridge({ type: 'DAOGOU_EXTENSION_PING' }, bridgeRef.current)
    return () => window.removeEventListener('message', handleMessage)
  }, [])

  const requestAccounts = useCallback((action: string, payload: Record<string, unknown> = {}, timeoutMs = 20000): Promise<AccountsCommandResponse> => {
    const requestId = crypto.randomUUID()
    return new Promise<AccountsCommandResponse>((resolve, reject) => {
      const cleanup = () => {
        window.removeEventListener('message', onMessage)
        window.clearTimeout(timer)
      }
      const onMessage = (event: MessageEvent) => {
        if (event.source !== window || event.origin !== window.location.origin) return
        if (event.data?.type !== 'DAOGOU_ACCOUNTS_RESPONSE') return
        if (!isFromBridge(event, bridgeRef.current)) return
        const body = event.data.payload as AccountsCommandResponse & { requestId?: string }
        if (body?.requestId !== requestId) return
        cleanup()
        if (body.ok === false) reject(new Error(body.error || '账号操作失败'))
        else resolve(body)
      }
      const timer = window.setTimeout(() => {
        cleanup()
        reject(new Error('账号管理请求超时：请确认助手已升级到 0.6.0 并刷新本页'))
      }, timeoutMs)
      window.addEventListener('message', onMessage)
      postToBridge({ type: 'DAOGOU_ACCOUNTS_COMMAND', requestId, action, ...payload }, bridgeRef.current)
    })
  }, [])

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const res = await requestAccounts('list', {}, 8000)
      if (Array.isArray(res.accounts)) setAccounts(res.accounts)
    } catch {
      // Bridge may still be 0.5.1 before user reloads the extension; UI shows version hint.
    } finally {
      setLoading(false)
    }
  }, [requestAccounts])

  useEffect(() => {
    if (supported) void refresh()
  }, [supported, refresh])

  const runBusy = useCallback(async <T,>(key: string, fn: () => Promise<T>): Promise<T> => {
    setBusyKeys((cur) => (cur.includes(key) ? cur : [...cur, key]))
    try { return await fn() } finally {
      setBusyKeys((cur) => cur.filter((k) => k !== key))
    }
  }, [])

  const captureCurrent = useCallback((label?: string) => runBusy('capture', async () => {
    const res = await requestAccounts('captureCurrent', label ? { label } : {}, 30000)
    if (Array.isArray(res.accounts)) setAccounts(res.accounts)
    if (!res.account) throw new Error('未能保存当前浏览器京东账号')
    return { account: res.account, isNew: Boolean(res.isNew) }
  }), [requestAccounts, runBusy])

  const renameAccount = useCallback((accountId: string, label: string) => runBusy(`rename-${accountId}`, async () => {
    const res = await requestAccounts('rename', { accountId, label }, 10000)
    if (Array.isArray(res.accounts)) setAccounts(res.accounts)
  }), [requestAccounts, runBusy])

  const removeAccount = useCallback((accountId: string) => runBusy(`remove-${accountId}`, async () => {
    const res = await requestAccounts('remove', { accountId }, 15000)
    if (Array.isArray(res.accounts)) setAccounts(res.accounts)
  }), [requestAccounts, runBusy])

  const checkAccount = useCallback((accountId: string) => runBusy(`check-${accountId}`, async () => {
    const res = await requestAccounts('check', { accountId }, 70000)
    if (Array.isArray(res.accounts)) setAccounts(res.accounts)
    return res.account || null
  }), [requestAccounts, runBusy])

  const checkAccounts = useCallback(async (targets: Array<{ id: string; label: string }>): Promise<BatchCheckSummary | null> => {
    if (batchCancelRef.current) return null
    const signal = { cancelled: false }
    batchCancelRef.current = signal
    setBatchCheck({ done: 0, total: targets.length })
    try {
      return await runBatchAccountCheck(targets, (item) => checkAccount(item.id), (acc) => (acc?.lastStatus === 'ok' ? 'ok' : 'abnormal'), {
        concurrency: 2,
        minDelayMs: 400,
        maxDelayMs: 900,
        signal,
        onProgress: ({ done, total }) => setBatchCheck({ done, total }),
      })
    } finally {
      batchCancelRef.current = null
      setBatchCheck(null)
    }
  }, [checkAccount])

  const stopBatchCheck = useCallback(() => {
    if (batchCancelRef.current) batchCancelRef.current.cancelled = true
  }, [])

  const busyAction = busyKeys[0] ?? null

  return {
    accounts, supported, bridgeVersion, loading, busyAction, busyKeys, batchCheck,
    refresh, captureCurrent, renameAccount, removeAccount, checkAccount, checkAccounts, stopBatchCheck,
  }
}
