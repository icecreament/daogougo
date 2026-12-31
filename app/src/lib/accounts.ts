import type { AccountSessionStatus, CostSettings, JdAccount, Order } from '@/types/order'
import { defaultCostSettings, orderCost, validCostOrders } from '@/lib/orders'

export function supportsMultiAccountVersion(version: string) {
  if (!version || version === '0.0.0') return true
  const [major = 0, minor = 0] = version.split('.').map(Number)
  return (major || 0) > 0 || (major || 0) === 0 && (minor || 0) >= 6
}

export function accountLabelFor(order: Pick<Order, 'accountId' | 'accountLabel'>, accounts: Pick<JdAccount, 'id' | 'label'>[] = []) {
  if (order.accountId) {
    return accounts.find((a) => a.id === order.accountId)?.label || order.accountLabel || '京东账号'
  }
  return order.accountLabel || '默认浏览器账号'
}

export interface AccountCostSummary {
  key: string
  accountId?: string
  label: string
  orderCount: number
  validCount: number
  cost: number
}

export function computeAccountSummaries(
  orders: Order[],
  accounts: Pick<JdAccount, 'id' | 'label'>[] = [],
  settings: CostSettings = defaultCostSettings,
): AccountCostSummary[] {
  const groups = new Map<string, Order[]>()
  for (const order of orders) {
    if (order.source === 'demo') continue
    const key = order.accountId || ''
    const list = groups.get(key) || []
    list.push(order)
    groups.set(key, list)
  }
  const summaries: AccountCostSummary[] = []
  for (const [key, list] of groups.entries()) {
    const first = list[0]
    const valid = validCostOrders(list, settings)
    const cost = Math.round(valid.reduce((sum, o) => sum + orderCost(o, settings), 0) * 100) / 100
    summaries.push({
      key,
      accountId: first.accountId,
      label: accountLabelFor(first, accounts),
      orderCount: list.length,
      validCount: valid.length,
      cost,
    })
  }
  return summaries.sort((a, b) => b.cost - a.cost)
}
export type AccountStatusFilter = 'all' | 'abnormal' | AccountSessionStatus
export type AccountSortKey = 'default' | 'abnormalFirst' | 'label' | 'costDesc'

export interface AccountOrderStats {
  orderCount: number
  cost: number
}

export function isAbnormalAccount(account: Pick<JdAccount, 'lastStatus'>) {
  return account.lastStatus === 'expired' || account.lastStatus === 'risk'
}

export function accountStatusBadge(account: Pick<JdAccount, 'lastStatus'>) {
  if (account.lastStatus === 'ok') return { text: '登录正常', cls: 'bg-[#e6f1e9] text-[#2e6a48]', dot: 'bg-[#4b9268]' }
  if (account.lastStatus === 'expired') return { text: '登录过期', cls: 'bg-[#fbe7e1] text-[#a83c22]', dot: 'bg-[#d45b3d]' }
  if (account.lastStatus === 'risk') return { text: '接口受限', cls: 'bg-[#fff1dc] text-[#9a5a14]', dot: 'bg-[#d9932c]' }
  return { text: '未验证', cls: 'bg-[#eef1ed] text-[#67746c]', dot: 'bg-[#9ca59f]' }
}

export function computeAccountOrderStats(
  orders: Order[],
  settings: CostSettings = defaultCostSettings,
): Map<string, AccountOrderStats> {
  const map = new Map<string, AccountOrderStats>()
  for (const order of orders) {
    if (order.source === 'demo') continue
    const key = order.accountId || ''
    const prev = map.get(key) || { orderCount: 0, cost: 0 }
    map.set(key, { orderCount: prev.orderCount + 1, cost: prev.cost })
  }
  for (const order of validCostOrders(orders, settings)) {
    if (order.source === 'demo') continue
    const key = order.accountId || ''
    const prev = map.get(key) || { orderCount: 0, cost: 0 }
    map.set(key, { orderCount: prev.orderCount, cost: prev.cost + orderCost(order, settings) })
  }
  for (const [key, val] of map.entries()) {
    map.set(key, { orderCount: val.orderCount, cost: Math.round(val.cost * 100) / 100 })
  }
  return map
}

function abnormalRank(status: AccountSessionStatus) {
  if (status === 'expired') return 0
  if (status === 'risk') return 1
  if (status === 'unknown') return 2
  return 3
}

export function filterAndSortAccounts(
  accounts: JdAccount[],
  options: { query?: string; status?: AccountStatusFilter; sortBy?: AccountSortKey } = {},
  statsById?: Map<string, AccountOrderStats>,
): JdAccount[] {
  const query = (options.query || '').trim().toLowerCase()
  const status = options.status || 'all'
  const sortBy = options.sortBy || 'default'
  const filtered = accounts.filter((a) => {
    const matchesQuery = !query || `${a.label} ${a.pin}`.toLowerCase().includes(query)
    const matchesStatus = status === 'all' || (status === 'abnormal' ? isAbnormalAccount(a) : a.lastStatus === status)
    return matchesQuery && matchesStatus
  })
  const byLabel = (a: JdAccount, b: JdAccount) => a.label.localeCompare(b.label, 'zh-CN') || a.pin.localeCompare(b.pin, 'zh-CN')
  if (sortBy === 'label') return [...filtered].sort(byLabel)
  if (sortBy === 'abnormalFirst') return [...filtered].sort((a, b) => abnormalRank(a.lastStatus) - abnormalRank(b.lastStatus) || byLabel(a, b))
  if (sortBy === 'costDesc') {
    return [...filtered].sort((a, b) => (statsById?.get(b.id)?.cost || 0) - (statsById?.get(a.id)?.cost || 0) || byLabel(a, b))
  }
  return filtered
}

export interface BatchCheckSummary {
  total: number
  completed: number
  ok: number
  abnormal: number
  failed: number
  cancelled: boolean
}

export interface BatchCheckRunOptions {
  concurrency?: number
  minDelayMs?: number
  maxDelayMs?: number
  signal?: { cancelled: boolean }
  onProgress?: (info: { done: number; total: number }) => void
  sleep?: (ms: number) => Promise<void>
}

export async function runBatchAccountCheck<T, R>(
  items: T[],
  checkFn: (item: T) => Promise<R>,
  classify: (result: R) => 'ok' | 'abnormal',
  options: BatchCheckRunOptions = {},
): Promise<BatchCheckSummary> {
  const total = items.length
  const signal = options.signal || { cancelled: false }
  const concurrency = Math.max(1, Math.min(4, Math.floor(options.concurrency || 2)))
  const minDelay = Math.max(0, options.minDelayMs ?? 400)
  const maxDelay = Math.max(minDelay, options.maxDelayMs ?? 900)
  const sleepFn = options.sleep || ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  let cursor = 0
  let completed = 0
  let ok = 0
  let abnormal = 0
  let failed = 0

  const worker = async () => {
    while (true) {
      if (signal.cancelled) return
      const idx = cursor
      cursor += 1
      if (idx >= total) return
      try {
        const res = await checkFn(items[idx])
        if (classify(res) === 'ok') ok += 1
        else abnormal += 1
      } catch {
        failed += 1
      }
      completed += 1
      options.onProgress?.({ done: completed, total })
      if (idx + 1 < total && !signal.cancelled && maxDelay > 0) {
        await sleepFn(Math.round(minDelay + Math.random() * (maxDelay - minDelay)))
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()))
  return {
    total,
    completed,
    ok,
    abnormal,
    failed,
    cancelled: signal.cancelled && completed < total,
  }
}

export function toggleAllFiltered(current: string[], allIds: string[], filteredIds: string[], checkAll: boolean): string[] {
  const set = new Set(current)
  if (checkAll) {
    for (const id of filteredIds) set.add(id)
  } else {
    const drop = new Set(filteredIds)
    for (const id of Array.from(set)) if (drop.has(id)) set.delete(id)
  }
  return allIds.filter((id) => set.has(id))
}
