export interface OrderItem {
  productId: string
  name: string
  quantity: number
  productUrl?: string
  imageUrl?: string
  allocatedCost?: number
}

export type OrderType = 'takeout' | 'normal'

export interface Order {
  id: string
  parentId: string
  shopName: string
  orderType?: OrderType
  orderTypeOverride?: OrderType
  orderTypeTag?: string
  detailUrl?: string
  accountId?: string
  accountLabel?: string
  items: OrderItem[]
  actualPayment: number
  eCardPayment?: number
  fundPayment?: number
  redPacketDeduction?: number
  paymentRaw?: string
  detailDiag?: string
  paymentManual?: boolean
  refundAmount?: number
  refundedSkus?: string[]
  refundManual?: boolean
  refundAuto?: boolean
  subOrderIds?: string[]
  paidCashAmount?: number
  productTotal: number
  shipping: number
  beanDeduction: number
  paymentMethod: string
  paymentTime: string
  orderedAt: string
  status: string
  detailStatus: string
  source: 'jd' | 'demo' | 'import'
  updatedAt: string
}

export type AccountSessionStatus = 'unknown' | 'ok' | 'expired' | 'risk'

export interface JdAccount {
  id: string
  pin: string
  label: string
  createdAt: string
  updatedAt: string
  lastStatus: AccountSessionStatus
  lastCheckedAt: string
  lastMessage: string
}

export interface AccountSyncResultItem {
  accountId: string
  label: string
  status: 'ok' | 'login-expired' | 'error'
  count: number
  message: string
}

export type SyncPhase = 'idle' | 'starting' | 'running' | 'done' | 'error'

export interface SyncState {
  phase: SyncPhase
  message: string
  count: number
  updatedAt?: string
  accountsDone?: number
  accountsTotal?: number
  accountResults?: AccountSyncResultItem[]
}

export interface SyncOptions {
  dateMode: 'recent3m' | 'currentYear' | 'all'
  status: string
  includeDetails: boolean
  autoCheckRefunds?: boolean
  accountIds?: string[]
}

export interface CostSettings {
  mode: 'true' | 'paid'
  includeBeans: boolean
  includeRedPackets: boolean
}

export type QrPhase = 'idle' | 'loading' | 'waiting' | 'scanned' | 'expired' | 'success' | 'error' | 'cancelled'

export interface QrState {
  phase: QrPhase
  message: string
  qrImage?: string
  updatedAt?: string
  accountId?: string
  accountLabel?: string
}

export interface SyncEventPayload {
  phase: 'starting' | 'running' | 'done' | 'error'
  heartbeat?: boolean
  message: string
  count?: number
  orders?: Array<Record<string, unknown>>
  finishedAt?: string
  accountsDone?: number
  accountsTotal?: number
  accountResults?: AccountSyncResultItem[]
}
