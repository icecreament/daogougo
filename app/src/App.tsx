import { AlertCircle, CheckCircle2, CloudDownload, FileDown, FileUp, QrCode, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AccountsCard } from '@/components/AccountsCard'
import { AccountsView } from '@/components/AccountsView'
import { AppSidebar, type ViewKey } from '@/components/AppSidebar'
import { CostSettingsPopover } from '@/components/CostSettingsPopover'
import { Overview } from '@/components/Overview'
import { QrLoginDialog } from '@/components/QrLoginDialog'
import { OrderDetail } from '@/components/OrderDetail'
import { OrdersView, type RefundCheckViewState } from '@/components/OrdersView'
import { defaultFilters, filterOrders, type OrderFilters } from '@/lib/orderFilters'
import { SetupDialog } from '@/components/SetupDialog'
import { SyncPanel } from '@/components/SyncPanel'
import { useJdAccounts } from '@/hooks/useJdAccounts'
import { useJdQrLogin } from '@/hooks/useJdQrLogin'
import { useJdSync } from '@/hooks/useJdSync'
import { costBasisLabel, mergeOrders, money, orderCost, orderTypeOf, validCostOrders } from '@/lib/orders'
import { runRefundReconciliation } from '@/lib/refunds'
import { loadCostSettings, loadOrders, loadSyncOptions, ORDERS_KEY, saveCostSettings, saveOrders, saveSyncOptions } from '@/lib/storage'
import { exportOrders, parseOrderFile } from '@/lib/transfer'
import type { CostSettings, JdAccount, Order, OrderType, SyncOptions } from '@/types/order'

const viewMeta: Record<ViewKey, { title: string; subtitle: string }> = {
  overview: { title: '成本总览', subtitle: '把每一笔采购，都算得清清楚楚。' },
  orders: { title: '订单成本', subtitle: '按真实成本归集支出，取消订单自动排除。' },
  accounts: { title: '账号管理', subtitle: '集中管理多个京东账号的登录态、备注与批量同步范围。' },
  sync: { title: '数据同步', subtitle: '从京东账号获取订单，数据只留在本机。' },
}

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

export default function App() {
  const [view, setView] = useState<ViewKey>('overview')
  const [orders, setOrders] = useState<Order[]>(() => loadOrders() ?? [])
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null)
  const [filters, setFilters] = useState<OrderFilters>(defaultFilters)
  const [options, setOptions] = useState<SyncOptions>(loadSyncOptions)
  const [costSettings, setCostSettings] = useState<CostSettings>(loadCostSettings)
  const [setupOpen, setSetupOpen] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)
  const [autoSyncAfterLogin, setAutoSyncAfterLogin] = useState(true)
  const [qrContextHint, setQrContextHint] = useState('')
  const [qrContinueAdd, setQrContinueAdd] = useState(false)
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [refundState, setRefundState] = useState<RefundCheckViewState>({ phase: 'idle', message: '', done: 0, total: 0 })
  const refundRunningRef = useRef(false)
  const refundCancelRef = useRef<{ cancelled: boolean }>({ cancelled: false })
  const latestOrdersRef = useRef(orders)
  latestOrdersRef.current = orders
  const fileInput = useRef<HTMLInputElement>(null)
  const { installed, state: syncState, startSync, cancelSync, downloadDiagnostics, bridgeCount } = useJdSync(setOrders)
  const { qrSupported, qrState, attempt: qrAttempt, startQrLogin, closeQrLogin } = useJdQrLogin()
  const {
    accounts, supported: accountsSupported, bridgeVersion, loading: accountsLoading,
    busyKeys: accountsBusyKeys, batchCheck, refresh: refreshAccounts, captureCurrent,
    renameAccount, removeAccount, checkAccount, checkAccounts, stopBatchCheck,
  } = useJdAccounts()
  const handledQrAttempt = useRef(0)
  const qrAddModeRef = useRef(false)
  const allAccountIdsRef = useRef<string[]>([])
  allAccountIdsRef.current = accounts.map((a) => a.id)
  const filteredOrders = useMemo(() => filterOrders(orders, filters), [orders, filters])

  useEffect(() => saveOrders(orders), [orders])
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== ORDERS_KEY || !event.newValue) return
      const loaded = loadOrders()
      if (loaded?.length) {
        setOrders(loaded)
        setSelectedOrder((current) => (current ? loaded.find((o) => o.id === current.id) ?? current : current))
        setNotice({ type: 'success', text: '已更新京东订单及 E卡/购物金/退款明细。' })
      }
    }
    window.addEventListener('storage', handleStorage)
    return () => window.removeEventListener('storage', handleStorage)
  }, [])
  useEffect(() => saveSyncOptions(options), [options])
  useEffect(() => saveCostSettings(costSettings), [costSettings])

  // 账号列表加载后，默认全选账号参与批量同步；账号被移除时自动清理勾选列表
  useEffect(() => {
    if (!accountsSupported) return
    setOptions((cur) => {
      if (accounts.length === 0) return cur.accountIds === undefined ? cur : { ...cur, accountIds: undefined }
      if (cur.accountIds === undefined) return { ...cur, accountIds: accounts.map((a) => a.id) }
      const valid = new Set(accounts.map((a) => a.id))
      const pruned = cur.accountIds.filter((id) => valid.has(id))
      return pruned.length === cur.accountIds.length ? cur : { ...cur, accountIds: pruned }
    })
  }, [accounts, accountsSupported])

  const addAccountToSelection = (accountId: string) => {
    setOptions((cur) => {
      const base = cur.accountIds ?? allAccountIdsRef.current
      return base.includes(accountId) ? cur : { ...cur, accountIds: [...base, accountId] }
    })
  }

  const autoRefundActionRef = useRef<(source?: 'manual' | 'sync') => Promise<void>>(async () => {})
  const prevSyncPhaseRef = useRef(syncState.phase)
  useEffect(() => {
    const prev = prevSyncPhaseRef.current
    prevSyncPhaseRef.current = syncState.phase
    if (syncState.phase === 'starting' && prev !== 'starting') {
      setRefundState({ phase: 'idle', message: '', done: 0, total: 0 })
      return
    }
    if (syncState.phase === 'done' && (prev === 'running' || prev === 'starting') && options.autoCheckRefunds !== false) {
      void autoRefundActionRef.current('sync')
    }
  }, [syncState.phase, options.autoCheckRefunds])
  useEffect(() => {
    if (syncState.phase === 'done') setNotice({ type: 'success', text: syncState.count > 0 ? `同步完成，已更新 ${syncState.count} 笔京东订单。` : syncState.message })
    if (syncState.phase === 'error') setNotice({ type: 'error', text: syncState.message })
  }, [syncState.phase, syncState.count, syncState.message])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 6000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const startWithSelection = (singleAccountId?: string) => {
    setView('sync')
    if (!installed) {
      setSetupOpen(true)
      return
    }
    if (singleAccountId) {
      startSync({ ...options, accountIds: [singleAccountId] }, latestOrdersRef.current)
      return
    }
    if (accountsSupported && accounts.length > 0) {
      const ids = options.accountIds === undefined ? accounts.map((a) => a.id) : options.accountIds
      if (!ids.length) {
        setNotice({ type: 'error', text: '请先在「数据同步」或「账号管理」勾选至少 1 个要同步的京东账号。' })
        return
      }
      startSync({ ...options, accountIds: ids }, latestOrdersRef.current)
      return
    }
    startSync({ ...options, accountIds: undefined }, latestOrdersRef.current)
  }

  const handleSync = () => startWithSelection()

  useEffect(() => {
    if (!qrOpen || qrState.phase !== 'success' || qrAttempt === 0 || handledQrAttempt.current === qrAttempt) return
    handledQrAttempt.current = qrAttempt
    if (qrState.accountId) {
      addAccountToSelection(qrState.accountId)
      void refreshAccounts()
      if (!autoSyncAfterLogin) {
        setNotice({ type: 'success', text: `已保存京东账号「${qrState.accountLabel || ''}」的登录态并加入勾选${qrContinueAdd ? '，可点「继续添加下一个」连续扫码加号' : ''}。` })
      }
      if (autoSyncAfterLogin) {
        setView('sync')
        startSync({ ...options, accountIds: [qrState.accountId] }, latestOrdersRef.current)
        const timer = window.setTimeout(() => {
          setQrOpen(false)
          closeQrLogin(false)
        }, 1500)
        return () => window.clearTimeout(timer)
      }
      return
    }
    if (autoSyncAfterLogin) {
      setView('sync')
      startSync({ ...options, accountIds: undefined }, latestOrdersRef.current)
      const timer = window.setTimeout(() => {
        setQrOpen(false)
        closeQrLogin(false)
      }, 1200)
      return () => window.clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrOpen, qrState.phase, qrState.accountId, qrState.accountLabel, qrAttempt, autoSyncAfterLogin, qrContinueAdd, options, startSync, closeQrLogin])

  const handleQrLogin = () => {
    if (!qrSupported) {
      setSetupOpen(true)
      return
    }
    const addMode = accountsSupported
    qrAddModeRef.current = addMode
    setQrContextHint('')
    setQrContinueAdd(false)
    setQrOpen(true)
    startQrLogin({ addAccount: addMode })
  }

  const handleAddAccountByQr = () => {
    if (!qrSupported) {
      setSetupOpen(true)
      return
    }
    qrAddModeRef.current = true
    setAutoSyncAfterLogin(false)
    setQrContextHint('')
    setQrContinueAdd(true)
    setQrOpen(true)
    startQrLogin({ addAccount: true })
  }

  const handleReloginAccount = (account: JdAccount) => {
    if (!qrSupported) {
      setSetupOpen(true)
      return
    }
    qrAddModeRef.current = true
    setAutoSyncAfterLogin(false)
    setQrContextHint(`正在为「${account.label}」更新登录态：请先用手机京东 App 切换到该账号，再扫码确认。相同账号会自动更新原登录态并保留备注。`)
    setQrContinueAdd(false)
    setQrOpen(true)
    startQrLogin({ addAccount: true })
  }

  const handleRemoveManyAccounts = async (ids: string[]) => {
    let removed = 0
    for (const id of ids) {
      try { await removeAccount(id); removed += 1 } catch { /* keep removing others */ }
    }
    setNotice({ type: removed === ids.length ? 'success' : 'error', text: `已移除 ${removed}/${ids.length} 个账号的登录态（本地已同步订单保留，可继续查看）。` })
  }

  const handleViewAccountOrders = (accountId: string) => {
    setFilters({ ...defaultFilters, account: accountId })
    setView('orders')
  }

  const handleCloseQr = () => {
    setQrOpen(false)
    closeQrLogin(qrState.phase !== 'success')
  }

  const handleCaptureCurrent = async () => {
    try {
      const { account, isNew } = await captureCurrent()
      addAccountToSelection(account.id)
      setNotice({ type: 'success', text: `${isNew ? '已添加' : '已更新'}京东账号「${account.label}」的独立登录态，可直接勾选批量同步。` })
    } catch (error) {
      setNotice({ type: 'error', text: error instanceof Error ? error.message : '添加当前浏览器账号失败。' })
    }
  }

  const handleRenameAccount = async (id: string, label: string) => {
    try {
      await renameAccount(id, label)
      // 同步更新本地订单上的账号标签快照，列表与导出立即显示新备注
      setOrders((current) => current.map((o) => (o.accountId === id ? { ...o, accountLabel: label } : o)))
    } catch (error) {
      setNotice({ type: 'error', text: error instanceof Error ? error.message : '修改备注失败。' })
    }
  }

  const handleRemoveAccount = async (id: string) => {
    try {
      await removeAccount(id)
      setNotice({ type: 'success', text: '已移除该账号的登录态（本地已同步订单保留，可在列表中继续查看）。' })
    } catch (error) {
      setNotice({ type: 'error', text: error instanceof Error ? error.message : '移除账号失败。' })
    }
  }

  const handleCheckAccount = async (id: string) => {
    try {
      const acc = await checkAccount(id)
      if (acc) {
        setNotice(acc.lastStatus === 'ok'
          ? { type: 'success', text: `账号「${acc.label}」登录状态正常，可以直接同步。` }
          : { type: 'error', text: `账号「${acc.label}」：${acc.lastMessage || '状态异常'}，请通过扫码添加新账号重新登录该账号。` })
      }
    } catch (error) {
      setNotice({ type: 'error', text: error instanceof Error ? error.message : '检测账号状态失败。' })
    }
  }

  const handleImportClick = () => fileInput.current?.click()

  const handleFile = async (file: File | undefined) => {
    if (!file) return
    try {
      const imported = await parseOrderFile(file)
      setOrders((current) => mergeOrders(current, imported))
      setNotice({ type: 'success', text: `已从 ${file.name} 导入 ${imported.length} 笔订单。` })
    } catch (error) {
      setNotice({ type: 'error', text: error instanceof Error ? error.message : '订单文件导入失败。' })
    } finally {
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  const handleDiagnostics = async () => {
    const ok = await downloadDiagnostics()
    setNotice({ type: ok ? 'success' : 'error', text: ok ? '同步诊断文件已下载，可发送给开发者定位问题。' : '未能从助手读取诊断。请先重新加载助手并刷新本页。' })
  }

  const handleSetOrderType = (orderId: string, override: OrderType | null) => {
    const apply = (order: Order) => {
      if (order.id !== orderId) return order
      const next = { ...order, orderTypeOverride: override ?? undefined }
      next.orderType = orderTypeOf(next)
      return next
    }
    setOrders((current) => current.map(apply))
    setSelectedOrder((current) => (current ? apply(current) : null))
  }

  const handleUpdatePayments = (orderId: string, patch: { eCardPayment?: number; fundPayment?: number; refundAmount?: number; refundedSkus?: string[] }) => {
    const apply = (order: Order): Order => {
      if (order.id !== orderId) return order
      const next = { ...order, ...patch }
      if (patch.refundAmount !== undefined || patch.refundedSkus !== undefined) next.refundManual = true
      if (patch.eCardPayment !== undefined || patch.fundPayment !== undefined) next.paymentManual = true
      return next
    }
    setOrders((current) => current.map(apply))
    setSelectedOrder((current) => (current ? apply(current) : null))
  }

  const handleAutoRefund = async (source: 'manual' | 'sync' = 'manual') => {
    if (refundRunningRef.current) return
    if (!installed) {
      if (source === 'sync') return
      setSetupOpen(true)
      setNotice({ type: 'error', text: '请先安装并连接京东助手（0.6.0），再使用自动核对退款。' })
      return
    }
    const allOrders = latestOrdersRef.current
    const hasTagged = allOrders.some((o) => Boolean(o.accountId))
    const usePerAccount = accountsSupported && (accounts.length > 0 || hasTagged)
    const signal = { cancelled: false }
    refundRunningRef.current = true
    refundCancelRef.current = signal
    const beforeCost = validCostOrders(allOrders, costSettings).reduce((sum, o) => sum + orderCost(o, costSettings), 0)

    try {
      if (!usePerAccount) {
        setRefundState({ phase: 'running', message: source === 'sync' ? '订单同步完成，正在自动核对退款…' : '准备自动核对退款…', done: 0, total: Math.max(1, orders.length) })
        const result = await runRefundReconciliation({
          orders: allOrders,
          signal,
          onProgress: (p) => {
            setRefundState({
              phase: 'running',
              message: `${p.phase}${p.total > 0 && p.done < p.total ? `（${p.done}/${p.total}）` : ''}…`,
              done: p.done,
              total: p.total,
            })
          },
        })
        setOrders(result.orders)
        const afterCost = validCostOrders(result.orders, costSettings).reduce((sum, o) => sum + orderCost(o, costSettings), 0)
        const delta = Math.round((beforeCost - afterCost) * 100) / 100
        const deltaText = Math.abs(delta) >= 0.01 ? `，总成本减少 ${money(delta)}` : '，总成本无变化'
        const finalText = `${result.message.replace(/。$/, '')}，${deltaText.replace(/^，/, '')}（当前成本口径）。手动改过的退款金额未覆盖。`
        setRefundState({ phase: 'done', message: finalText, done: result.checkedOrderCount, total: result.checkedOrderCount })
        setNotice({ type: 'success', text: `${source === 'sync' ? '同步与退款核对完成' : '退款核对完成'}：${result.refundOrdersCount} 笔有退款${deltaText}，当前总成本 ${money(afterCost)}。` })
        return
      }

      // 多账号模式：按账号各自独立 Cookie 串行核对，单个账号掉登录不影响其他账号
      const nonDemo = allOrders.filter((o) => o.source !== 'demo')
      const groups: Array<{ key: string; label: string; orders: Order[]; accountId?: string; missing?: boolean }> = []
      const accountedIds = new Set<string>()
      for (const acc of accounts) {
        const list = nonDemo.filter((o) => o.accountId === acc.id)
        if (list.length) {
          groups.push({ key: acc.id, label: acc.label, orders: list, accountId: acc.id })
          accountedIds.add(acc.id)
        }
      }
      const orphanById = new Map<string, Order[]>()
      for (const o of nonDemo) {
        if (o.accountId && !accountedIds.has(o.accountId)) {
          const arr = orphanById.get(o.accountId) || []
          arr.push(o)
          orphanById.set(o.accountId, arr)
        }
      }
      for (const [oid, list] of orphanById.entries()) {
        groups.push({ key: oid, label: list[0].accountLabel || '已移除账号', orders: list, missing: true })
      }
      const untagged = nonDemo.filter((o) => !o.accountId)
      if (untagged.length) groups.push({ key: '', label: '默认浏览器账号', orders: untagged })

      let working = allOrders
      let totalChecked = 0
      let totalRefundOrders = 0
      const groupSummaries: string[] = []
      const failures: string[] = []
      let cancelled = false

      for (let gi = 0; gi < groups.length; gi += 1) {
        if (signal.cancelled) { cancelled = true; break }
        const group = groups[gi]
        if (group.missing) {
          failures.push(`${group.label}（登录态已移除，仅保留本地订单）`)
          continue
        }
        try {
          const result = await runRefundReconciliation({
            orders: group.orders,
            accountId: group.accountId,
            signal,
            onProgress: (p) => {
              setRefundState({
                phase: 'running',
                message: `【${group.label}】(${gi + 1}/${groups.length}) ${p.phase}${p.total > 0 && p.done < p.total ? `（${p.done}/${p.total}）` : ''}…`,
                done: p.done,
                total: Math.max(1, p.total),
              })
            },
          })
          const updatedMap = new Map(result.orders.map((o) => [o.id, o]))
          working = working.map((o) => updatedMap.get(o.id) || o)
          setOrders(working)
          totalChecked += result.checkedOrderCount
          totalRefundOrders += result.refundOrdersCount
          groupSummaries.push(`${group.label}：${result.refundOrdersCount} 笔退款`)
        } catch (error) {
          if (signal.cancelled || /已取消退款核对/.test(String(error instanceof Error ? error.message : error))) { cancelled = true; break }
          const text = error instanceof Error ? error.message : String(error)
          failures.push(`${group.label}（${text}）`)
        }
        if (gi < groups.length - 1 && !signal.cancelled) await sleep(700)
      }

      const afterCost = validCostOrders(working, costSettings).reduce((sum, o) => sum + orderCost(o, costSettings), 0)
      const delta = Math.round((beforeCost - afterCost) * 100) / 100
      const deltaText = Math.abs(delta) >= 0.01 ? `总成本减少 ${money(delta)}` : '总成本无变化'
      const detailText = groupSummaries.length ? `；分账号：${groupSummaries.join('、')}` : ''
      const failText = failures.length ? `；未完成：${failures.join('；')}` : ''

      if (cancelled) {
        setRefundState({ phase: 'done', message: `退款核对已手动停止（已完成部分已保存），已核对 ${totalChecked} 笔，${deltaText}。`, done: totalChecked, total: totalChecked })
        setNotice({ type: 'success', text: `已停止退款核对，已完成账号的结果已保存（当前总成本 ${money(afterCost)}）。` })
      } else if (totalChecked === 0 && failures.length) {
        setRefundState({ phase: 'error', message: `自动核对退款未完成：${failures.join('；')}`, done: 0, total: 0 })
        setNotice({ type: 'error', text: `自动核对退款失败：${failures[0]}。请对登录过期的账号重新扫码后再试。` })
      } else {
        setRefundState({
          phase: 'done',
          message: `按账号独立核对完成：核对 ${totalChecked} 笔订单，${totalRefundOrders} 笔有退款，${deltaText}（当前口径）${detailText}${failText}。手动改过的不覆盖。`,
          done: totalChecked,
          total: Math.max(1, totalChecked),
        })
        setNotice({ type: failures.length ? 'error' : 'success', text: `退款核对完成：${deltaText}，当前总成本 ${money(afterCost)}${failures.length ? '（部分账号未完成，详见同步/筛选页提示）' : ''}。` })
      }
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      setRefundState({ phase: 'error', message: `自动核对退款未完成：${text}`, done: 0, total: 0 })
      setNotice({ type: 'error', text: `自动核对退款失败：${text}` })
    } finally {
      refundRunningRef.current = false
    }
  }

  autoRefundActionRef.current = handleAutoRefund

  const handleCancelRefund = () => {
    refundCancelRef.current.cancelled = true
    setRefundState((s) => ({ ...s, message: '正在停止退款核对并关闭临时标签页…' }))
  }

  const handleExport = async () => {
    try {
      await exportOrders(view === 'orders' ? filteredOrders : orders, costSettings)
      setNotice({ type: 'success', text: 'Excel 成本清单已生成。' })
    } catch (error) {
      setNotice({ type: 'error', text: error instanceof Error ? error.message : '导出失败。' })
    }
  }

  const accountOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = []
    const seen = new Set<string>()
    for (const a of accounts) {
      opts.push({ value: a.id, label: a.label })
      seen.add(a.id)
    }
    for (const o of orders) {
      if (!o.accountId || seen.has(o.accountId)) continue
      opts.push({ value: o.accountId, label: o.accountLabel || '已移除账号' })
      seen.add(o.accountId)
    }
    if (orders.some((o) => !o.accountId) && opts.length > 0) {
      opts.push({ value: '', label: '默认浏览器账号 / 未标记' })
    }
    return opts
  }, [accounts, orders])

  const syncDisabledExtra = accountsSupported && accounts.length > 0 && options.accountIds !== undefined && options.accountIds.length === 0
  const syncScopeHint = syncDisabledExtra
    ? '请先在上方「本次同步账号范围」或「账号管理」页勾选至少 1 个要同步的京东账号。'
    : accountsSupported && accounts.length > 0 && options.accountIds?.length
      ? `本次将批量同步已勾选的 ${options.accountIds.length} 个京东账号（最多 2 个并行，全部合并计算成本；已同步过的支付明细与详情自动增量跳过）。`
      : accountsSupported && accounts.length === 0
        ? '尚未添加多账号，本次将同步当前浏览器默认登录的京东账号（也可在左侧「账号管理」添加多个账号实现批量同步）。'
        : undefined

  const accountsPanel = installed ? (
    <AccountsCard
      accounts={accounts}
      selectedIds={options.accountIds}
      disabled={syncState.phase === 'starting' || syncState.phase === 'running'}
      onSelectionChange={(ids) => setOptions({ ...options, accountIds: ids })}
      onManage={() => setView('accounts')}
    />
  ) : undefined

  const abnormalAccountCount = accounts.filter((acc) => acc.lastStatus === 'expired' || acc.lastStatus === 'risk').length

  return (
    <div className="min-h-dvh bg-[#f3f5f1] text-[#28332d] md:flex">
      <AppSidebar view={view} onChange={setView} accountCount={accounts.length} abnormalCount={abnormalAccountCount} />
      <main className="min-w-0 flex-1">
        <header className="border-b border-[#dfe4de] bg-[#f8faf6] px-4 py-5 md:px-8 md:py-6 xl:px-10">
          <div className="mx-auto flex max-w-[1600px] flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-[#202c26]">{viewMeta[view].title}</h1>
              <p className="mt-1.5 text-sm text-[#7b8780]">{viewMeta[view].subtitle}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <CostSettingsPopover settings={costSettings} onChange={setCostSettings} />
              <button type="button" onClick={handleQrLogin} className="inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-[#cfd9d1] bg-[#edf4ef] px-4 text-sm font-semibold text-[#35634b] transition-colors hover:bg-[#e1ece4] focus-visible:outline-2 focus-visible:outline-[#ef6848] sm:flex-none"><QrCode size={17} />扫码登录</button>
              <button type="button" onClick={handleImportClick} className="inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-[#d8ded7] bg-[#fbfcf9] px-4 text-sm font-medium text-[#4d5a52] transition-colors hover:bg-[#edf1ec] focus-visible:outline-2 focus-visible:outline-[#ef6848] sm:flex-none"><FileUp size={16} />导入</button>
              <button type="button" onClick={handleExport} className="inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-[#d8ded7] bg-[#fbfcf9] px-4 text-sm font-medium text-[#4d5a52] transition-colors hover:bg-[#edf1ec] focus-visible:outline-2 focus-visible:outline-[#ef6848] sm:flex-none"><FileDown size={16} />导出 Excel</button>
              <button type="button" onClick={handleSync} disabled={syncState.phase === 'starting' || syncState.phase === 'running' || syncDisabledExtra} className="inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#ef6848] px-5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#dc593a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ef6848] disabled:cursor-not-allowed disabled:opacity-55 sm:flex-none"><CloudDownload size={17} />同步京东订单</button>
            </div>
          </div>
        </header>

        <div className="mx-auto max-w-[1600px] p-4 md:p-8 xl:px-10">
          {bridgeCount > 1 && (
            <div className="mb-5 flex items-start gap-2 rounded-lg border border-[#e8cbbf] bg-[#fff4ef] px-4 py-3 text-sm text-[#85472f]" role="alert"><AlertCircle size={18} className="mt-0.5 shrink-0" /><p><span className="font-semibold">检测到 {bridgeCount} 个助手同时注入。</span> 系统已锁定其中一个，但建议在扩展管理页只保留一个“倒货记 · 京东订单同步助手”，删除重复安装项。</p></div>
          )}
          {view === 'overview' && <Overview orders={orders} onSelect={setSelectedOrder} onViewOrders={() => setView('orders')} costSettings={costSettings} accounts={accounts} />}
          {view === 'accounts' && (
            <AccountsView
              accounts={accounts}
              orders={orders}
              costSettings={costSettings}
              supported={accountsSupported}
              installed={installed}
              bridgeVersion={bridgeVersion}
              loading={accountsLoading}
              busyKeys={accountsBusyKeys}
              batchCheck={batchCheck}
              selectedIds={options.accountIds}
              syncing={syncState.phase === 'starting' || syncState.phase === 'running'}
              syncState={syncState}
              onSelectionChange={(ids) => setOptions({ ...options, accountIds: ids })}
              onCaptureCurrent={handleCaptureCurrent}
              onAddByQr={handleAddAccountByQr}
              onRelogin={handleReloginAccount}
              onRename={handleRenameAccount}
              onRemove={handleRemoveAccount}
              onRemoveMany={handleRemoveManyAccounts}
              onCheckAccount={handleCheckAccount}
              onCheckAccounts={checkAccounts}
              onStopBatchCheck={stopBatchCheck}
              onSyncSelected={() => startWithSelection()}
              onSyncSingle={(id) => startWithSelection(id)}
              onViewOrders={handleViewAccountOrders}
              onGoSync={() => setView('sync')}
              onRefreshList={() => { void refreshAccounts(); window.dispatchEvent(new CustomEvent('DAOGOU_BRIDGE_COMMAND', { detail: { type: 'DAOGOU_EXTENSION_PING' } })) }}
              onNotify={(type, text) => setNotice({ type, text })}
            />
          )}
          {view === 'orders' && <OrdersView orders={filteredOrders} filters={filters} onFilters={setFilters} onSelect={setSelectedOrder} costSettings={costSettings} refundState={refundState} onAutoRefund={() => { void handleAutoRefund('manual') }} onCancelRefund={handleCancelRefund} accountOptions={accountOptions} />}
          {view === 'sync' && <SyncPanel installed={installed} extensionVersion={bridgeVersion} state={syncState} options={options} onOptions={setOptions} onStart={() => startWithSelection()} onCancelSync={cancelSync} onSetup={() => setSetupOpen(true)} onImport={handleImportClick} onDownloadDiagnostics={handleDiagnostics} onQrLogin={handleQrLogin} refundState={refundState} onCancelRefund={handleCancelRefund} accountsPanel={accountsPanel} startDisabledExtra={syncDisabledExtra} startScopeHint={syncScopeHint} />}

          <footer className="mt-8 flex flex-col gap-2 border-t border-[#e0e4df] py-5 text-xs text-[#8b958f] sm:flex-row sm:items-center sm:justify-between">
            <span>倒货记 · 个人采购成本管理</span>
            <span>成本口径：{costBasisLabel(costSettings)} · 数据存储于当前浏览器</span>
          </footer>
        </div>
      </main>

      <input ref={fileInput} type="file" accept=".csv,.jsonl,.ndjson,.json" className="hidden" onChange={(event) => handleFile(event.target.files?.[0])} />
      <OrderDetail order={selectedOrder} onClose={() => setSelectedOrder(null)} onSetOrderType={handleSetOrderType} costSettings={costSettings} onUpdatePayments={handleUpdatePayments} />
      <QrLoginDialog open={qrOpen} state={qrState} autoSync={autoSyncAfterLogin} onAutoSync={setAutoSyncAfterLogin} onClose={handleCloseQr} onRefresh={() => startQrLogin({ addAccount: qrAddModeRef.current })} multiAccountMode={qrAddModeRef.current} continueAdd={qrContinueAdd} contextHint={qrContextHint} />
      <SetupDialog open={setupOpen} onClose={() => setSetupOpen(false)} onImport={handleImportClick} />

      {notice && (
        <div className={`fixed bottom-5 left-1/2 z-[60] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-start gap-3 rounded-lg border bg-[#fbfcf9] p-4 shadow-xl ${notice.type === 'success' ? 'border-[#c9ddcf]' : 'border-[#edccbf]'}`} role="alert">
          {notice.type === 'success' ? <CheckCircle2 size={19} className="mt-0.5 shrink-0 text-[#3f7e57]" /> : <AlertCircle size={19} className="mt-0.5 shrink-0 text-[#bd6040]" />}
          <p className="flex-1 text-sm leading-5 text-[#435047]">{notice.text}</p>
          <button type="button" aria-label="关闭提示" onClick={() => setNotice(null)} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-md text-[#7e8982] hover:bg-[#edf1ec]"><X size={15} /></button>
        </div>
      )}
    </div>
  )
}
