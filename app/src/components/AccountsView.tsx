import {
  Check, ChevronRight, CircleCheck, CircleAlert, CloudDownload, LoaderCircle, Pencil, Plus,
  QrCode, RefreshCw, Search, ShieldCheck, Trash2, UserPlus, Users, X,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import type { CostSettings, JdAccount, Order, SyncState } from '@/types/order'
import {
  accountStatusBadge, computeAccountOrderStats, filterAndSortAccounts, isAbnormalAccount,
  toggleAllFiltered, type AccountSortKey, type AccountStatusFilter, type BatchCheckSummary,
} from '@/lib/accounts'
import { money } from '@/lib/orders'

interface AccountsViewProps {
  accounts: JdAccount[]
  orders: Order[]
  costSettings: CostSettings
  supported: boolean
  installed: boolean
  bridgeVersion: string
  loading: boolean
  busyKeys: string[]
  batchCheck: { done: number; total: number } | null
  selectedIds?: string[]
  syncing: boolean
  syncState: SyncState
  onSelectionChange: (ids: string[]) => void
  onCaptureCurrent: () => Promise<void>
  onAddByQr: () => void
  onRelogin: (account: JdAccount) => void
  onRename: (id: string, label: string) => Promise<void>
  onRemove: (id: string) => Promise<void>
  onRemoveMany: (ids: string[]) => Promise<void>
  onCheckAccount: (id: string) => Promise<unknown>
  onCheckAccounts: (items: Array<{ id: string; label: string }>) => Promise<BatchCheckSummary | null>
  onStopBatchCheck: () => void
  onSyncSelected: () => void
  onSyncSingle: (id: string) => void
  onViewOrders: (accountId: string) => void
  onGoSync: () => void
  onRefreshList: () => void
  onNotify: (type: 'success' | 'error', text: string) => void
}

function formatTime(value: string) {
  if (!value) return '尚未检测'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '尚未检测'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const statusTabs: Array<{ key: AccountStatusFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'ok', label: '登录正常' },
  { key: 'expired', label: '登录过期' },
  { key: 'risk', label: '接口受限' },
  { key: 'unknown', label: '未验证' },
]

export function AccountsView({
  accounts, orders, costSettings, supported, installed, bridgeVersion, loading, busyKeys, batchCheck,
  selectedIds, syncing, syncState, onSelectionChange, onCaptureCurrent, onAddByQr, onRelogin,
  onRename, onRemove, onRemoveMany, onCheckAccount, onCheckAccounts, onStopBatchCheck,
  onSyncSelected, onSyncSingle, onViewOrders, onGoSync, onRefreshList, onNotify,
}: AccountsViewProps) {
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<AccountStatusFilter>('all')
  const [sortBy, setSortBy] = useState<AccountSortKey>('default')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftLabel, setDraftLabel] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [confirmBatchRemove, setConfirmBatchRemove] = useState(false)
  const [batchRemoving, setBatchRemoving] = useState(false)

  const allIds = useMemo(() => accounts.map((a) => a.id), [accounts])
  const isSelected = (id: string) => (selectedIds === undefined ? true : selectedIds.includes(id))
  const selectedCount = accounts.filter((a) => isSelected(a.id)).length
  const selectedAccountIds = accounts.filter((a) => isSelected(a.id)).map((a) => a.id)
  const okCount = accounts.filter((a) => a.lastStatus === 'ok').length
  const abnormalCount = accounts.filter(isAbnormalAccount).length

  const statsById = useMemo(() => computeAccountOrderStats(orders, costSettings), [orders, costSettings])
  const filtered = useMemo(
    () => filterAndSortAccounts(accounts, { query, status: statusFilter, sortBy }, statsById),
    [accounts, query, statusFilter, sortBy, statsById],
  )
  const filteredIds = filtered.map((a) => a.id)
  const allFilteredSelected = filteredIds.length > 0 && filteredIds.every((id) => isSelected(id))
  const someFilteredSelected = filteredIds.some((id) => isSelected(id))

  const knownIds = useMemo(() => new Set(accounts.map((a) => a.id)), [accounts])
  const orphanOrderCount = useMemo(
    () => orders.filter((o) => o.source !== 'demo' && (!o.accountId || !knownIds.has(o.accountId))).length,
    [orders, knownIds],
  )

  const heavyDisabled = syncing || Boolean(batchCheck)
  const busyAny = heavyDisabled || batchRemoving

  const commitRename = async (id: string) => {
    const text = draftLabel.trim()
    if (text) await onRename(id, text)
    setEditingId(null)
  }

  const runBatchCheck = async (targets: JdAccount[]) => {
    if (!targets.length || busyAny) return
    const summary = await onCheckAccounts(targets.map((a) => ({ id: a.id, label: a.label })))
    if (!summary) return
    const bad = summary.abnormal + summary.failed
    const base = summary.cancelled
      ? `已停止批量检测：完成 ${summary.completed}/${summary.total} 个（正常 ${summary.ok} 个，异常 ${bad} 个）。`
      : `批量检测完成：共检测 ${summary.total} 个账号，正常 ${summary.ok} 个，异常/失败 ${bad} 个。`
    const hint = bad > 0 ? '可点击「异常优先」或筛选「登录过期」定位，并用「扫码重登」更新登录态。' : '所有已检测账号均可正常同步。'
    onNotify(bad > 0 ? 'error' : 'success', `${base}${hint}`)
  }

  const runBatchRemove = async () => {
    if (!selectedAccountIds.length || batchRemoving) return
    setBatchRemoving(true)
    try {
      await onRemoveMany(selectedAccountIds)
      setConfirmBatchRemove(false)
    } finally {
      setBatchRemoving(false)
    }
  }

  return (
    <div className="space-y-6">
      {!installed || !supported ? (
        <div className="rounded-xl border border-[#edd3a4] bg-[#fff9ec] p-4 text-xs leading-6 text-[#7a551a]" role="status">
          <p className="font-semibold">多账号独立管理需要同步助手 0.6.0 及以上版本（当前{installed ? ` ${bridgeVersion || '未识别'}` : '未连接'}）。</p>
          <p className="mt-1">
            请在 Chrome / Edge 地址栏打开 <code className="rounded bg-white px-1 font-mono">chrome://extensions</code>，对「倒货记 · 京东订单同步助手」点击一次<strong>「重新加载」</strong>（首次安装则选「加载已解压的扩展程序」加载 <code className="rounded bg-white px-1 font-mono">jd-connector</code> 目录），再回到本页刷新。
          </p>
          <button type="button" onClick={onRefreshList} className="mt-2 inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-[#e5cfa0] bg-white px-3 font-medium text-[#7a551a] hover:bg-[#fff4dc]">
            <RefreshCw size={13} />我已重新加载，刷新状态
          </button>
        </div>
      ) : null}

      {/* 顶部统计卡片 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <div className="rounded-xl border border-[#e0e5df] bg-[#fbfcf9] p-4 md:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[#78847d]"><span>京东账号总数</span><Users size={16} className="text-[#4b6b59]" /></div>
          <p className="mt-2 font-display text-2xl font-bold text-[#26322c]">{accounts.length}</p>
          <p className="mt-1 text-xs text-[#8b958f]">独立保存登录态，互不顶号</p>
        </div>
        <div className="rounded-xl border border-[#e0e5df] bg-[#fbfcf9] p-4 md:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[#78847d]"><span>登录正常</span><CircleCheck size={16} className="text-[#3f7e57]" /></div>
          <p className="mt-2 font-display text-2xl font-bold text-[#2e6a48]">{okCount}</p>
          <p className="mt-1 text-xs text-[#8b958f]">可直接参与同步</p>
        </div>
        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'abnormal' ? 'all' : 'abnormal')}
          className={`rounded-xl border p-4 text-left transition-colors md:p-5 ${statusFilter === 'abnormal' ? 'border-[#e5b39c] bg-[#fff4ef]' : 'border-[#e0e5df] bg-[#fbfcf9] hover:bg-[#fdf8f5]'}`}
          title="点击筛选异常账号"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#78847d]"><span>异常需处理</span><CircleAlert size={16} className="text-[#c46a45]" /></div>
          <p className={`mt-2 font-display text-2xl font-bold ${abnormalCount > 0 ? 'text-[#b84d2c]' : 'text-[#26322c]'}`}>{abnormalCount}</p>
          <p className="mt-1 text-xs text-[#8b958f]">{statusFilter === 'abnormal' ? '正在只看异常（点击恢复）' : '登录过期或接口受限，点击筛选'}</p>
        </button>
        <div className="rounded-xl border border-[#e0e5df] bg-[#fbfcf9] p-4 md:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[#78847d]"><span>已勾选同步</span><CloudDownload size={16} className="text-[#4b6b59]" /></div>
          <p className="mt-2 font-display text-2xl font-bold text-[#35644c]">{selectedCount}<span className="ml-1 text-sm font-normal text-[#8b958f]">/ {accounts.length}</span></p>
          <p className="mt-1 text-xs text-[#8b958f]">参与「同步京东订单」的范围</p>
        </div>
      </div>

      {/* 添加与搜索筛选 */}
      <section aria-label="京东账号列表与操作" className="rounded-xl border border-[#e0e5df] bg-[#fbfcf9] p-4 md:p-6">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div>
            <h2 className="font-display text-lg font-bold text-[#26322c]">账号管理</h2>
            <p className="mt-1 text-xs leading-5 text-[#7b8780]">勾选即代表「参与批量同步」，同时可用于批量检测、批量移除。扫码加号不会顶掉浏览器当前登录。</p>
          </div>
          {accounts.length > 0 && <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onAddByQr}
              disabled={!supported || busyAny}
              className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg border border-[#cdd9d0] bg-white px-3.5 text-xs font-semibold text-[#35644c] hover:bg-[#eef5ef] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus size={14} />扫码添加新账号
            </button>
            <button
              type="button"
              onClick={() => void onCaptureCurrent()}
              disabled={!supported || busyAny || busyKeys.includes('capture')}
              className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg bg-[#315c4b] px-3.5 text-xs font-semibold text-white hover:bg-[#284d3f] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyKeys.includes('capture') ? <LoaderCircle size={14} className="animate-spin" /> : <UserPlus size={14} />}
              {busyKeys.includes('capture') ? '正在读取…' : '添加当前浏览器账号'}
            </button>
          </div>}
        </div>

        {accounts.length > 0 && (
          <>
            <div className="mt-5 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
              <div className="flex flex-wrap items-center gap-1.5">
                {statusTabs.map((tab) => {
                  const active = statusFilter === tab.key
                  const count = tab.key === 'all' ? accounts.length
                    : tab.key === 'abnormal' ? abnormalCount
                      : accounts.filter((a) => a.lastStatus === tab.key).length
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setStatusFilter(tab.key)}
                      className={`min-h-9 cursor-pointer rounded-lg px-3 text-xs font-medium transition-colors ${active ? 'bg-[#2d5445] text-white' : 'bg-[#f1f4f0] text-[#58665d] hover:bg-[#e6ece6]'}`}
                    >
                      {tab.label} <span className={active ? 'text-[#cde0d4]' : 'text-[#98a29b]'}>{count}</span>
                    </button>
                  )
                })}
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative">
                  <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#8a958e]" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜索备注或账号 pin…"
                    aria-label="搜索账号"
                    className="h-10 w-full rounded-lg border border-[#d9e0d8] bg-white pl-8 pr-3 text-xs text-[#334139] outline-none focus:border-[#59816b] sm:w-52"
                  />
                </div>
                <select
                  aria-label="账号排序"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as AccountSortKey)}
                  className="h-10 cursor-pointer rounded-lg border border-[#d9e0d8] bg-white px-2.5 text-xs text-[#435047] outline-none focus:border-[#59816b]"
                >
                  <option value="default">默认顺序</option>
                  <option value="abnormalFirst">异常优先</option>
                  <option value="costDesc">成本从高到低</option>
                  <option value="label">按备注名称</option>
                </select>
              </div>
            </div>

            {/* 勾选与批量操作栏 */}
            <div className="mt-4 flex flex-col gap-3 rounded-lg border border-[#e4e9e3] bg-[#f4f7f3] px-3.5 py-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#55645b]">
                <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-[#334139]">
                  <input
                    ref={(el) => { if (el) el.indeterminate = !allFilteredSelected && someFilteredSelected }}
                    type="checkbox"
                    checked={allFilteredSelected}
                    disabled={filtered.length === 0 || busyAny}
                    onChange={(e) => onSelectionChange(toggleAllFiltered(selectedAccountIds, allIds, filteredIds, e.target.checked))}
                    className="size-4 accent-[#315c4b]"
                  />
                  全选当前筛选结果
                </label>
                <span className="text-[#8a948e]">已勾选 {selectedCount} / {accounts.length}</span>
                <div className="flex gap-3">
                  <button type="button" disabled={busyAny} onClick={() => onSelectionChange(allIds)} className="cursor-pointer text-[#35644c] hover:underline disabled:opacity-50">全选全部</button>
                  <button type="button" disabled={busyAny} onClick={() => onSelectionChange(accounts.filter((a) => a.lastStatus === 'ok').map((a) => a.id))} className="cursor-pointer text-[#35644c] hover:underline disabled:opacity-50">只选正常</button>
                  <button type="button" disabled={busyAny} onClick={() => onSelectionChange([])} className="cursor-pointer text-[#7c8781] hover:underline disabled:opacity-50">清空</button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!supported || busyAny || selectedCount === 0}
                  onClick={() => void runBatchCheck(accounts.filter((a) => isSelected(a.id)))}
                  className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg border border-[#d5dfd6] bg-white px-3 text-xs font-medium text-[#3c5f4b] hover:bg-[#eef5ef] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ShieldCheck size={13} />检测勾选 ({selectedCount})
                </button>
                <button
                  type="button"
                  disabled={!supported || busyAny || accounts.length === 0}
                  onClick={() => void runBatchCheck(accounts)}
                  className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg border border-[#d5dfd6] bg-white px-3 text-xs font-medium text-[#3c5f4b] hover:bg-[#eef5ef] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  检测全部
                </button>
                <button
                  type="button"
                  disabled={!supported || busyAny || selectedCount === 0}
                  onClick={() => { setConfirmBatchRemove(false); onSyncSelected() }}
                  className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-[#ef6848] px-3.5 text-xs font-semibold text-white hover:bg-[#dc593a] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <CloudDownload size={14} />同步勾选 ({selectedCount})
                </button>
                <button
                  type="button"
                  disabled={!supported || busyAny || selectedCount === 0}
                  onClick={() => setConfirmBatchRemove((v) => !v)}
                  className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg border border-[#ecd5cb] bg-white px-3 text-xs font-medium text-[#a94e33] hover:bg-[#fdf1ec] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Trash2 size={13} />移除勾选
                </button>
              </div>
            </div>

            {confirmBatchRemove && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#ebc4b5] bg-[#fff4ef] px-4 py-3 text-xs text-[#8f3d25]" role="alert">
                <span>确认移除勾选的 <strong>{selectedCount}</strong> 个账号登录态？<strong>本地已同步订单会保留</strong>，之后仍可正常查看和导出。</span>
                <div className="flex gap-2">
                  <button type="button" disabled={batchRemoving} onClick={() => void runBatchRemove()} className="min-h-8 cursor-pointer rounded-md bg-[#c44b2f] px-3 font-medium text-white hover:bg-[#a93d24] disabled:opacity-50">
                    {batchRemoving ? '正在移除…' : '确认移除'}
                  </button>
                  <button type="button" onClick={() => setConfirmBatchRemove(false)} className="min-h-8 cursor-pointer rounded-md px-3 text-[#6d7872] hover:bg-[#f3e6e0]">取消</button>
                </div>
              </div>
            )}
          </>
        )}

        {batchCheck && (
          <div className="mt-4 rounded-lg border border-[#cfe1d4] bg-[#eef6ef] p-3.5" role="status" aria-live="polite">
            <div className="flex items-center justify-between gap-3 text-xs text-[#2e5c43]">
              <span className="inline-flex items-center gap-2 font-medium">
                <LoaderCircle size={14} className="animate-spin" />
                正在批量检测登录态：{batchCheck.done} / {batchCheck.total}（最多 2 个并行，随机间隔防风控）
              </span>
              <button type="button" onClick={onStopBatchCheck} className="cursor-pointer rounded px-2 py-1 text-[#a6462c] hover:bg-[#e2efe4]">停止剩余检测</button>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#d8e7dc]">
              <div className="h-full rounded-full bg-[#4b8a64] transition-all duration-300" style={{ width: `${batchCheck.total ? Math.round((batchCheck.done / batchCheck.total) * 100) : 0}%` }} />
            </div>
          </div>
        )}

        {syncing && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#e8ddd0] bg-[#fffaf2] px-3.5 py-2.5 text-xs text-[#6f5235]" role="status">
            <span className="inline-flex items-center gap-2">
              <LoaderCircle size={13} className="animate-spin" />
              订单同步进行中：{syncState.accountsTotal ? `批量进度 ${syncState.accountsDone || 0}/${syncState.accountsTotal} · ` : ''}{syncState.message}
            </span>
            <button type="button" onClick={onGoSync} className="inline-flex cursor-pointer items-center gap-0.5 font-medium text-[#35644c] hover:underline">查看同步详情<ChevronRight size={12} /></button>
          </div>
        )}

        {/* 账号表格 */}
        {accounts.length === 0 && !loading ? (
          <div className="mt-5 rounded-xl border border-dashed border-[#d3ddd4] bg-white px-6 py-12 text-center">
            <Users size={32} className="mx-auto text-[#8ca495]" />
            <p className="mt-3 font-display text-base font-bold text-[#2d3a33]">还没有添加京东账号</p>
            <p className="mx-auto mt-2 max-w-lg text-xs leading-6 text-[#7b8780]">
              建议先点「添加当前浏览器账号」收录当前浏览器已登录的京东号；再点「扫码添加新账号」，用手机京东 App 切换账号后依次扫码（支持连续添加，不会顶掉其他账号）。
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <button type="button" disabled={!supported || busyAny} onClick={onAddByQr} className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg bg-[#315c4b] px-4 text-xs font-semibold text-white hover:bg-[#284d3f] disabled:opacity-50"><QrCode size={14} />扫码添加新账号</button>
              <button type="button" disabled={!supported || busyAny} onClick={() => void onCaptureCurrent()} className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg border border-[#cdd9d0] bg-white px-4 text-xs font-semibold text-[#35644c] hover:bg-[#f1f6f2] disabled:opacity-50"><UserPlus size={14} />添加当前浏览器账号</button>
            </div>
          </div>
        ) : filtered.length === 0 && !loading ? (
          <div className="mt-5 rounded-lg border border-dashed border-[#d8e0d8] bg-white px-4 py-8 text-center text-xs text-[#7b8780]">
            没有符合当前搜索或状态筛选的账号。<button type="button" onClick={() => { setQuery(''); setStatusFilter('all') }} className="ml-1 cursor-pointer font-medium text-[#35644c] hover:underline">清除筛选</button>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-lg border border-[#e5eae4] bg-white">
            <table className="w-full min-w-[900px] text-left">
              <thead>
                <tr className="bg-[#f6f8f5] text-xs font-medium text-[#6d7a72]">
                  <th scope="col" className="w-11 px-3 py-3 text-center"><span className="sr-only">选择</span></th>
                  <th scope="col" className="px-3 py-3">账号备注 / Pin</th>
                  <th scope="col" className="px-3 py-3">登录状态</th>
                  <th scope="col" className="px-3 py-3">本地订单 / 成本</th>
                  <th scope="col" className="px-3 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf0eb]">
                {filtered.map((account) => {
                  const badge = accountStatusBadge(account)
                  const stats = statsById.get(account.id) || { orderCount: 0, cost: 0 }
                  const checking = busyKeys.includes(`check-${account.id}`)
                  const removing = busyKeys.includes(`remove-${account.id}`)
                  return (
                    <tr key={account.id} className={`transition-colors hover:bg-[#fafbf9] ${isSelected(account.id) ? '' : 'bg-[#fcfcfb] opacity-80'}`}>
                      <td className="px-3 py-3.5 text-center">
                        <input
                          type="checkbox"
                          aria-label={`选择账号 ${account.label}`}
                          checked={isSelected(account.id)}
                          disabled={busyAny}
                          onChange={(e) => {
                            const next = accounts.filter((a) => (a.id === account.id ? e.target.checked : isSelected(a.id))).map((a) => a.id)
                            onSelectionChange(next)
                          }}
                          className="size-4 cursor-pointer accent-[#315c4b]"
                        />
                      </td>
                      <td className="px-3 py-3.5">
                        {editingId === account.id ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              value={draftLabel}
                              onChange={(e) => setDraftLabel(e.target.value)}
                              onKeyDown={(e) => { if (e.key === 'Enter') void commitRename(account.id) }}
                              aria-label="账号备注"
                              className="h-8 w-36 rounded border border-[#cdd8ce] px-2 text-xs outline-none focus:border-[#4b7e62]"
                            />
                            <button type="button" aria-label="保存备注" onClick={() => void commitRename(account.id)} className="grid size-7 cursor-pointer place-items-center rounded text-[#2f6a48] hover:bg-[#edf5ef]"><Check size={14} /></button>
                            <button type="button" aria-label="取消改名" onClick={() => setEditingId(null)} className="grid size-7 cursor-pointer place-items-center rounded text-[#7c8781] hover:bg-[#f0f2ef]"><X size={14} /></button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-[#26332c]">{account.label}</span>
                            <button
                              type="button"
                              aria-label={`修改 ${account.label} 备注`}
                              disabled={busyAny}
                              onClick={() => { setEditingId(account.id); setDraftLabel(account.label) }}
                              className="cursor-pointer rounded p-1 text-[#8b958f] hover:bg-[#edf2ed] hover:text-[#3c5a49] disabled:opacity-50"
                            >
                              <Pencil size={12} />
                            </button>
                          </div>
                        )}
                        <p className="mt-1 text-xs text-[#8a948e]">账号：<span className="font-mono text-[#68756d]">{account.pin}</span></p>
                      </td>
                      <td className="px-3 py-3.5">
                        <div className="flex items-center gap-2">
                          <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${badge.cls}`}>
                            <span className={`size-1.5 rounded-full ${badge.dot}`} />{badge.text}
                          </span>
                          <span className="text-[11px] text-[#96a09a]">{formatTime(account.lastCheckedAt)}</span>
                        </div>
                        {account.lastMessage && account.lastStatus !== 'ok' && account.lastStatus !== 'unknown' ? (
                          <p className="mt-1 max-w-[240px] truncate text-xs text-[#a4553c]" title={account.lastMessage}>{account.lastMessage}</p>
                        ) : (
                          <p className="mt-1 text-[11px] text-[#a3aca6]">{account.lastStatus === 'ok' ? '凭证有效' : '点右侧「检测」可验证当前登录态'}</p>
                        )}
                      </td>
                      <td className="px-3 py-3.5">
                        <button
                          type="button"
                          onClick={() => onViewOrders(account.id)}
                          aria-label={`查看 ${account.label} 的订单`}
                          className="group inline-flex flex-col items-start rounded-md px-1.5 py-0.5 text-left hover:bg-[#f0f5f1]"
                          title="在订单成本中查看该账号订单"
                        >
                          <span className="text-xs text-[#5c6b62] group-hover:text-[#2e6344]">{stats.orderCount} 笔订单</span>
                          <span className="mt-0.5 font-display text-sm font-bold text-[#2d3a33] group-hover:text-[#2e6344]">{money(stats.cost)}</span>
                        </button>
                      </td>
                      <td className="px-3 py-3.5">
                        {confirmDeleteId === account.id ? (
                          <div className="flex justify-end gap-1.5">
                            <button type="button" disabled={removing} onClick={() => { void onRemove(account.id); setConfirmDeleteId(null) }} className="min-h-9 cursor-pointer rounded-md bg-[#c44b2f] px-2.5 text-xs font-medium text-white hover:bg-[#a93d24]">确认移除</button>
                            <button type="button" onClick={() => setConfirmDeleteId(null)} className="min-h-9 cursor-pointer rounded-md px-2 text-xs text-[#6d7872] hover:bg-[#f0f2ef]">取消</button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={!supported || busyAny}
                              onClick={() => void onCheckAccount(account.id).catch(() => {})}
                              className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-md border border-[#dce3dc] px-2.5 text-xs text-[#4c5f53] hover:bg-[#f2f6f2] disabled:opacity-50"
                            >
                              {checking ? <LoaderCircle size={12} className="animate-spin" /> : <ShieldCheck size={12} />}检测
                            </button>
                            <button
                              type="button"
                              disabled={!supported || busyAny}
                              onClick={() => onSyncSingle(account.id)}
                              className="min-h-9 cursor-pointer rounded-md border border-[#cdd9d0] bg-[#f2f7f3] px-2.5 text-xs font-medium text-[#2e6344] hover:bg-[#e6f1e8] disabled:opacity-50"
                            >
                              同步此号
                            </button>
                            <button
                              type="button"
                              aria-label={`扫码重登 ${account.label}`}
                              title="用手机京东 App 登录该账号后扫码，自动更新登录态并保留备注"
                              disabled={!supported || busyAny}
                              onClick={() => onRelogin(account)}
                              className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-md border border-[#e6d8c8] bg-[#fffaf3] px-2.5 text-xs font-medium text-[#8a5a24] hover:bg-[#fbf0df] disabled:opacity-50"
                            >
                              <QrCode size={12} />重登
                            </button>
                            <button
                              type="button"
                              aria-label={`移除账号 ${account.label}`}
                              title="移除账号登录态（不删除本地已同步订单）"
                              disabled={busyAny}
                              onClick={() => setConfirmDeleteId(account.id)}
                              className="grid size-9 cursor-pointer place-items-center rounded-md text-[#8b958f] hover:bg-[#fbece7] hover:text-[#b0462c] disabled:opacity-50"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {loading && <p className="mt-3 flex items-center gap-2 text-xs text-[#7b8780]"><LoaderCircle size={13} className="animate-spin" />正在读取账号列表…</p>}

        {orphanOrderCount > 0 && (
          <p className="mt-4 text-xs leading-5 text-[#7b8780]">
            注：本地另有 {orphanOrderCount} 笔订单来自未关联当前列表的账号（已移除的账号或未按账号同步的历史订单），仍保留并计入成本总览。
          </p>
        )}

        <p className="mt-4 border-t border-[#edf0eb] pt-3 text-[11px] leading-5 text-[#8b958f]">
          登录凭证仅保存在本机浏览器扩展私有存储中，不写入网页缓存、不上传服务器；移除账号只清除对应登录态，不删除已同步订单。批量同步与批量检测均限制最多 2 个账号并行并带随机间隔，降低触发风控概率。
        </p>
      </section>
    </div>
  )
}
