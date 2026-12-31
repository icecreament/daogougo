import type { CostSettings, Order, SyncOptions } from '@/types/order'
import { applyPaymentRawToOrder, defaultCostSettings, orderTypeOf } from '@/lib/orders'

export const ORDERS_KEY = 'daogougo.orders.v1'
const OPTIONS_KEY = 'daogougo.sync-options.v2'
const COST_SETTINGS_KEY = 'daogougo.cost-settings.v1'

export function loadCostSettings(): CostSettings {
  try {
    return { ...defaultCostSettings, ...JSON.parse(localStorage.getItem(COST_SETTINGS_KEY) ?? '{}') }
  } catch {
    return defaultCostSettings
  }
}

export function saveCostSettings(settings: CostSettings) {
  try { localStorage.setItem(COST_SETTINGS_KEY, JSON.stringify(settings)) } catch { /* ignore storage failures */ }
}

export function loadOrders(): Order[] | null {
  try {
    const raw = localStorage.getItem(ORDERS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Order[]
    if (!Array.isArray(parsed)) return null
    return parsed
      .filter((order) => order && order.source !== 'demo')
      .map((order) => applyPaymentRawToOrder({ ...order, orderType: orderTypeOf(order) }))
  } catch {
    return null
  }
}

export function saveOrders(orders: Order[]) {
  localStorage.setItem(ORDERS_KEY, JSON.stringify(orders))
}

export function loadSyncOptions(): SyncOptions {
  const fallback: SyncOptions = { dateMode: 'recent3m', status: '4096', includeDetails: true, autoCheckRefunds: true }
  try {
    const saved = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? 'null')
    if (!saved) return fallback
    // Existing saved settings used includeDetails=false before E-card/shopping-fund support;
    // keep explicit user choice when they already had v3 settings, otherwise enable details once.
    return { ...fallback, ...saved, autoCheckRefunds: saved.autoCheckRefunds !== false, includeDetails: localStorage.getItem(`${OPTIONS_KEY}.details-defaulted-v3`) ? Boolean(saved.includeDetails) : true }
  } catch {
    return fallback
  }
}

export function saveSyncOptions(options: SyncOptions) {
  localStorage.setItem(OPTIONS_KEY, JSON.stringify(options))
  localStorage.setItem(`${OPTIONS_KEY}.details-defaulted-v3`, '1')
}
