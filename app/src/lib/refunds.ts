import type { Order } from '@/types/order'
import { compareVersion, postToBridge, type BridgeInfo } from '@/lib/bridge'
import { orderCost } from '@/lib/orders'

export const REFUND_QUERY_FUNCTION_ID = 'pcdetail_queryRefundOrderInfo'
const REFUND_QUERY_APPID = 'details-jd-com'
const ORDER_LIST_EXTRA = { source: 'pc_order_center' }

export interface AfsTicket {
  serviceId: string
  orderId: string
  wareId: string
  status: string
  date: string
  productName: string
}

export interface ChildRefundContribution {
  childId: string
  parentId: string
  skus: string[]
  refundAmount: number
}

export interface ApplyRefundInput {
  orderIds: string[]
  refundByOrderId: Map<string, number>
  afsTickets: AfsTicket[]
  childContributions: ChildRefundContribution[]
  childIdsByParent: Map<string, string[]>
  paidCashBaseByOrderId?: Map<string, number>
}

export interface RefundProgress {
  phase: string
  done: number
  total: number
}

export interface RefundRunOptions {
  orders: Order[]
  accountId?: string
  orderIds?: string[]
  includeAfsScan?: boolean
  includeCancelledScan?: boolean
  includeSiblingScan?: boolean
  includeRepairOrderScan?: boolean
  includePaidLegs?: boolean
  concurrency?: number
  signal?: { cancelled: boolean }
  onProgress?: (progress: RefundProgress) => void
}

export interface RefundRunResult {
  orders: Order[]
  changedCount: number
  checkedOrderCount: number
  refundOrdersCount: number
  totalAutoRefund: number
  message: string
}

type ApiResultEntry = { ok: boolean; result?: { status?: number; json?: unknown; rawText?: string }; error?: string }
type ApiBatchResponse = Record<string, ApiResultEntry>

interface OrderApiCall {
  id: string
  functionId: string
  method?: string
  data?: Record<string, unknown>
  extraParams?: Record<string, unknown>
}

interface RefundFetchPage {
  requestedUrl?: string
  finalUrl?: string
  status?: number
  html?: string
  error?: string
}

let activeBridge: BridgeInfo | null = null
let bridgeListenerStarted = false

function ensureBridgeListener() {
  if (bridgeListenerStarted || typeof window === 'undefined') return
  bridgeListenerStarted = true
  window.addEventListener('message', (event) => {
    if (event.origin !== window.location.origin || event.source !== window) return
    const data = event.data
    if (data?.type === 'DAOGOU_EXTENSION_READY' && data.bridgeId && data.payload?.version) {
      const candidate: BridgeInfo = { id: String(data.bridgeId), extensionId: String(data.extensionId || ''), version: String(data.payload.version) }
      if (!activeBridge || compareVersion(candidate.version, activeBridge.version) >= 0) activeBridge = candidate
    }
  })
}

function sendBridgeCommand(detail: Record<string, unknown>) {
  if (activeBridge) postToBridge(detail, activeBridge)
  else window.dispatchEvent(new CustomEvent('DAOGOU_BRIDGE_COMMAND', { detail }))
}

function ensureBridgeReady(timeoutMs = 5000): Promise<BridgeInfo> {
  ensureBridgeListener()
  if (activeBridge) return Promise.resolve(activeBridge)
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const timer = window.setInterval(() => {
      if (activeBridge) {
        window.clearInterval(timer)
        resolve(activeBridge)
        return
      }
      if (Date.now() - started > timeoutMs) {
        window.clearInterval(timer)
        reject(new Error('未检测到京东助手扩展，请先安装/重载助手并刷新本页。'))
        return
      }
      window.dispatchEvent(new CustomEvent('DAOGOU_BRIDGE_COMMAND', { detail: { type: 'DAOGOU_EXTENSION_PING' } }))
    }, 500)
  })
}

function unwrapObject(value: unknown): Record<string, unknown> | null {
  let current = value
  for (let i = 0; i < 3 && typeof current === 'string'; i += 1) {
    try { current = JSON.parse(current) } catch { return null }
  }
  return current && typeof current === 'object' && !Array.isArray(current) ? (current as Record<string, unknown>) : null
}

/** 只统计「退款完成（refundStatus=2）」且属于真钱/资产退回的腿；排除优惠券、限时补贴等不退现金的优惠科目。 */
export function sumCompletedCashRefunds(json: unknown): number {
  const obj = unwrapObject(json)
  if (!obj) return 0
  let legs: unknown[] = Array.isArray(obj.newRefundDetailList) ? obj.newRefundDetailList : []
  if (!legs.length && Array.isArray(obj.payAndRefundDetails)) {
    for (const part of obj.payAndRefundDetails) {
      const p = unwrapObject(part)
      if (p && Array.isArray(p.newRefundDetailList)) legs = legs.concat(p.newRefundDetailList)
    }
  }
  if (!legs.length) {
    const nested = unwrapObject(obj.data)
    if (nested && nested !== obj) return sumCompletedCashRefunds(nested)
  }
  let sum = 0
  for (const rawLeg of legs) {
    const leg = unwrapObject(rawLeg)
    if (!leg) continue
    if (Number(leg.refundStatus) !== 2) continue
    const amount = Number(leg.refundAmount)
    if (!Number.isFinite(amount) || amount <= 0) continue
    const payType = Number(leg.payType)
    if (payType === 42 || payType === 505) continue
    const payWay = String(leg.payWay || '')
    if (/优惠券|限时补贴|补贴|红包|京豆|支付优惠/.test(payWay)) continue
    sum += amount
  }
  return Math.round(sum * 100) / 100
}

function decodeHtmlText(text: string) {
  return text
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

export function parseAllRepairsPage(html: string): { tickets: AfsTicket[]; maxPage: number } {
  let maxPage = 1
  for (const match of html.matchAll(/page=(\d+)/g)) {
    const n = Number(match[1]) || 1
    if (n > maxPage) maxPage = n
  }
  const tickets: AfsTicket[] = []
  const seen = new Set<string>()
  const chunks = html.split(/<tr\b/i).slice(1)
  for (const chunk of chunks) {
    const end = chunk.search(/<\/tr>/i)
    const rowHtml = end >= 0 ? chunk.slice(0, end) : chunk
    if (!/name=["']serviceIdArr["']/i.test(rowHtml)) continue
    const inputTag = rowHtml.match(/<input\b[^>]*name=["']serviceIdArr["'][^>]*>/i)?.[0] || ''
    const attrs: Record<string, string> = {}
    for (const m of inputTag.matchAll(/([\w-]+)\s*=\s*["']([^"']*)["']/g)) attrs[m[1]] = m[2]
    const serviceId = attrs.value || ''
    let orderId = attrs['data-orderid'] || attrs['data-orderId'] || ''
    let wareId = attrs['data-wareid'] || attrs['data-wareId'] || ''
    if (!orderId) orderId = rowHtml.match(/[?&]orderid=(\d+)/i)?.[1] || ''
    if (!wareId) wareId = rowHtml.match(/item\.jd\.com\/(\d+)\.html/)?.[1] || ''
    if (!orderId || !serviceId || seen.has(serviceId)) continue
    seen.add(serviceId)
    const cells = Array.from(rowHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)).map((m) => decodeHtmlText(m[1]))
    tickets.push({
      serviceId,
      orderId,
      wareId,
      status: cells[4] || '',
      date: cells[3] || '',
      productName: cells[2] || '',
    })
  }
  return { tickets, maxPage }
}

export function isEffectiveAfsTicket(ticket: AfsTicket) {
  return !/服务单取消|订单取消|已取消|退款关闭|服务关闭/.test(ticket.status || '')
}

export interface RepairOrderRow {
  orderId: string
  skus: string[]
  date: string
}

/** 解析「申请售后订单列表」repair/orderlist.action 页面：拆分子单会作为独立行出现，行内带 name="orderId" 隐藏域和 id="<orderId>-<SKU>" 商品块。 */
export function parseRepairOrderListPage(html: string): { rows: RepairOrderRow[]; maxPage: number } {
  const rows: RepairOrderRow[] = []
  const byId = new Map<string, RepairOrderRow>()
  const chunks = String(html || '').split(/<tr\b/i).slice(1)
  for (const chunk of chunks) {
    const end = chunk.search(/<\/tr>/i)
    const rowHtml = end >= 0 ? chunk.slice(0, end) : chunk
    const inputTags = rowHtml.match(/<input\b[^>]*>/gi) || []
    let orderId = ''
    for (const tag of inputTags) {
      const name = tag.match(/\bname\s*=\s*["']([^"']*)["']/i)?.[1] || ''
      if (name !== 'orderId') continue
      const value = tag.match(/\bvalue\s*=\s*["'](\d{5,})["']/i)?.[1] || ''
      if (value) { orderId = value; break }
    }
    if (!orderId) continue
    const skus = new Set<string>()
    for (const m of rowHtml.matchAll(/[?&]wareId=(\d{4,})/gi)) skus.add(m[1])
    for (const m of rowHtml.matchAll(new RegExp('id=["\']' + orderId + '-(\\d{4,})(?=[-"\'])', 'g'))) skus.add(m[1])
    const date = rowHtml.match(/class=["'][^"']*ftx03[^"']*["'][^>]*>\s*(\d{4}-\d{2}-\d{2})/i)?.[1]
      || rowHtml.match(/\b(20\d{2}-\d{2}-\d{2})\b/)?.[1] || ''
    const existing = byId.get(orderId)
    if (existing) {
      for (const s of skus) if (!existing.skus.includes(s)) existing.skus.push(s)
      if (!existing.date && date) existing.date = date
    } else {
      const row = { orderId, skus: Array.from(skus), date }
      byId.set(orderId, row)
      rows.push(row)
    }
  }
  let maxPage = 1
  for (const m of String(html || '').matchAll(/href=["']([^"']*orderlist\.action[^"']*)["']/gi)) {
    const p = m[1].replace(/&amp;/g, '&').match(/[?&]page=(\d+)/i)?.[1]
    const n = p ? Number(p) : 1
    if (n > maxPage) maxPage = n
  }
  return { rows, maxPage }
}

export function parseOrderListOrders(json: unknown): { orders: Array<{ orderId: string; parentId: string; skus: string[] }>; totalNum: number } {
  const obj = unwrapObject(json)
  const data = obj ? unwrapObject(obj.data) : null
  const rawList = data && Array.isArray(data.orderList) ? data.orderList : []
  const list: Array<{ orderId: string; parentId: string; skus: string[] }> = []
  for (const item of rawList) {
    const o = unwrapObject(item)
    if (!o || o.orderId === undefined || o.orderId === null) continue
    const skus: string[] = []
    if (Array.isArray(o.wareList)) {
      for (const w of o.wareList) {
        const ware = unwrapObject(w)
        if (ware && ware.productId !== undefined && ware.productId !== null) skus.push(String(ware.productId))
      }
    }
    list.push({ orderId: String(o.orderId), parentId: String(o.parentId ?? '0'), skus })
  }
  const totalNum = Number(data?.totalNum) || list.length
  return { orders: list, totalNum }
}

export function parseGetOrderInfo(json: unknown): { id: string; parentId: string; splitType: number } | null {
  const obj = unwrapObject(json)
  if (!obj || obj.id === undefined || obj.id === null) return null
  return { id: String(obj.id), parentId: String(obj.parentId ?? '0'), splitType: Number(obj.splitType) || 0 }
}

/** pcorderop_getPayDetail 返回数组里 payType=6 是银行卡/快捷真实现金腿；42(券)、19(支付立减)、505(限时补贴/促销补贴) 都不是用户掏的现金。 */
export function parseCashPaidFromPayDetail(json: unknown): number | null {
  let value = json
  for (let i = 0; i < 2 && typeof value === 'string'; i += 1) {
    try { value = JSON.parse(value) } catch { return null }
  }
  if (!Array.isArray(value)) return null
  let sum = 0
  for (const leg of value) {
    if (leg && typeof leg === 'object' && Number((leg as Record<string, unknown>).payType ?? (leg as Record<string, unknown>).t) === 6) {
      const m = Number((leg as Record<string, unknown>).payMoney ?? (leg as Record<string, unknown>).m)
      if (Number.isFinite(m)) sum += m
    }
  }
  return Math.round(sum * 100) / 100
}

function newPvid() {
  return 'xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16)
    return (c === 'x' ? r : (r & 3) | 8).toString(16)
  })
}

/** 纯函数：把官方退款明细与售后 SKU 结果写回订单，不覆盖手动退款，也不清空已有退款金额。 */
export function applyRefundReconciliation(orders: Order[], input: ApplyRefundInput) {
  const orderById = new Map(orders.map((o) => [o.id, o]))
  const checkedSet = new Set(input.orderIds)
  const activeTicketsByOrder = new Map<string, AfsTicket[]>()
  for (const t of input.afsTickets) {
    if (!isEffectiveAfsTicket(t)) continue
    const list = activeTicketsByOrder.get(t.orderId) || []
    list.push(t)
    activeTicketsByOrder.set(t.orderId, list)
  }
  const childByParent = new Map<string, ChildRefundContribution[]>()
  for (const c of input.childContributions) {
    if (orderById.has(c.childId)) continue // 子单本身已在列表中独立计费时，由子单自身退款抵扣，避免重复扣减
    const list = childByParent.get(c.parentId) || []
    list.push(c)
    childByParent.set(c.parentId, list)
  }

  let changedCount = 0
  let refundOrdersCount = 0
  let totalAutoRefund = 0
  const beforeCostById = new Map(orders.map((o) => [o.id, orderCost(o)]))

  const nextOrders = orders.map((order) => {
    if (order.source === 'demo' || order.refundManual) return order
    const next: Order = { ...order }

    const paidCashBase = input.paidCashBaseByOrderId?.get(order.id)
    if (paidCashBase !== undefined && Number.isFinite(paidCashBase) && paidCashBase >= 0) next.paidCashAmount = Math.round(paidCashBase * 100) / 100

    const extraSubs = input.childIdsByParent.get(order.id)
    if (extraSubs?.length) {
      const mergedSubs = Array.from(new Set([...(order.subOrderIds || []), ...extraSubs])).filter((id) => id && id !== order.id)
      if (mergedSubs.length) next.subOrderIds = mergedSubs
    }

    const childList = childByParent.get(order.id) || []
    const childSum = Math.round(childList.reduce((sum, c) => sum + Math.max(0, Number(c.refundAmount) || 0), 0) * 100) / 100
    const ownChecked = checkedSet.has(order.id) && input.refundByOrderId.has(order.id)
    const ownRefund = ownChecked ? (input.refundByOrderId.get(order.id) || 0) : 0

    const autoTotal = ownChecked || childSum > 0 ? Math.round((ownRefund + childSum) * 100) / 100 : null
    if (autoTotal === null || autoTotal <= 0) {
      if (next.paidCashAmount !== undefined && Math.abs(orderCost(next) - (beforeCostById.get(order.id) || 0)) > 0.004) changedCount += 1
      return next
    }

    next.refundAmount = autoTotal
    next.refundAuto = true
    next.refundManual = false

    const itemIds = new Set(order.items.map((item) => item.productId))
    const skuSet = new Set<string>()
    for (const sku of order.refundedSkus || []) if (itemIds.has(sku)) skuSet.add(sku)
    for (const t of activeTicketsByOrder.get(order.id) || []) if (t.wareId && itemIds.has(t.wareId)) skuSet.add(t.wareId)
    for (const c of childList) {
      if (c.refundAmount > 0) {
        for (const sku of c.skus) if (itemIds.has(sku)) skuSet.add(sku)
        for (const t of activeTicketsByOrder.get(c.childId) || []) if (t.wareId && itemIds.has(t.wareId)) skuSet.add(t.wareId)
      }
    }
    if (skuSet.size) next.refundedSkus = Array.from(skuSet)

    if (Math.abs(orderCost(next) - (beforeCostById.get(order.id) || 0)) > 0.004) changedCount += 1
    if (checkedSet.has(order.id)) {
      refundOrdersCount += 1
      totalAutoRefund = Math.round((totalAutoRefund + autoTotal) * 100) / 100
    }
    return next
  })

  return { orders: nextOrders, changedCount, refundOrdersCount, totalAutoRefund }
}

async function callOrderApiBatch(calls: OrderApiCall[], options: { parallel: boolean; concurrency?: number; closeWorker?: boolean; timeoutMs?: number }, accountId?: string): Promise<ApiBatchResponse> {
  await ensureBridgeReady()
  const requestId = `refund-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  return new Promise<ApiBatchResponse>((resolve, reject) => {
    const timeoutMs = options.timeoutMs || 150000
    const cleanup = () => {
      window.removeEventListener('message', onMessage)
      window.clearTimeout(timer)
    }
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window) return
      const outer = event.data
      if (outer?.type !== 'DAOGOU_ORDER_API_RESULT') return
      const data = outer.payload && typeof outer.payload === 'object' ? outer.payload : outer
      if (data.requestId !== requestId) return
      if (activeBridge && outer.bridgeId && outer.bridgeId !== activeBridge.id) return
      cleanup()
      if (data.ok === false && !data.batchResults) {
        reject(new Error(data.error || '订单接口批量请求失败'))
        return
      }
      resolve((data.batchResults || {}) as ApiBatchResponse)
    }
    const timer = window.setTimeout(() => {
      cleanup()
      reject(new Error('退款接口批量请求超时'))
    }, timeoutMs)
    window.addEventListener('message', onMessage)
    sendBridgeCommand({
      type: 'DAOGOU_ORDER_API',
      requestId,
      calls,
      parallel: options.parallel,
      concurrency: options.concurrency,
      pacingMs: 100,
      jitterMs: 200,
      closeWorker: options.closeWorker,
      ...(accountId ? { accountId } : {}),
    })
  })
}

async function fetchJdHtmlPages(urls: string[], accountId?: string): Promise<RefundFetchPage[]> {
  const out: RefundFetchPage[] = []
  for (let i = 0; i < urls.length; i += 6) {
    const chunk = urls.slice(i, i + 6)
    await ensureBridgeReady()
    const pages = await new Promise<RefundFetchPage[]>((resolve, reject) => {
      const cleanup = () => {
        window.removeEventListener('message', onMessage)
        window.clearTimeout(timer)
      }
      const onMessage = (event: MessageEvent) => {
        if (event.origin !== window.location.origin || event.source !== window) return
        const data = event.data
        if (data?.type !== 'DAOGOU_REFUND_RESULT') return
        if (activeBridge && data.bridgeId && data.bridgeId !== activeBridge.id) return
        cleanup()
        const payload = data.payload || {}
        resolve(Array.isArray(payload.pages) ? (payload.pages as RefundFetchPage[]) : [])
      }
      const timer = window.setTimeout(() => {
        cleanup()
        reject(new Error('售后页面抓取超时'))
      }, 120000)
      window.addEventListener('message', onMessage)
      sendBridgeCommand({ type: 'DAOGOU_REFUND_FETCH', options: { urls: chunk, maxPagesPerPath: 1, ...(accountId ? { accountId } : {}) } })
    })
    out.push(...pages)
  }
  return out
}

async function closeWorkerTabQuietly(accountId?: string) {
  try {
    const bridge = await ensureBridgeReady(1500)
    if (compareVersion(bridge.version, '0.4.22') < 0) return
    await callOrderApiBatch([], { parallel: true, closeWorker: true, timeoutMs: 15000 }, accountId)
  } catch { /* ignore cleanup errors */ }
}

function checkAborted(signal?: { cancelled: boolean }) {
  if (signal?.cancelled) throw new Error('已取消退款核对')
}

export async function runRefundReconciliation(options: RefundRunOptions): Promise<RefundRunResult> {
  const concurrency = Math.max(1, Math.min(10, options.concurrency || 3))
  const targetOrders = options.orders.filter((o) => o.source !== 'demo' && !o.refundManual && (!options.orderIds || options.orderIds.includes(o.id)))
  const targetIdSet = new Set(targetOrders.map((o) => o.id))
  const orderById = new Map(options.orders.map((o) => [o.id, o]))
  const progress = options.onProgress || (() => {})
  const accountId = options.accountId || undefined
  const parallelSupported = compareVersion((await ensureBridgeReady()).version, '0.4.22') >= 0

  const runApiCalls = async (calls: OrderApiCall[], closeWorker: boolean): Promise<ApiBatchResponse> => {
    const out: ApiBatchResponse = {}
    const step = parallelSupported ? 40 : 10
    for (let i = 0; i < calls.length; i += step) {
      checkAborted(options.signal)
      const chunk = calls.slice(i, i + step)
      const lastChunk = closeWorker && i + step >= calls.length
      const res = await callOrderApiBatch(chunk, {
        parallel: parallelSupported,
        concurrency,
        closeWorker: parallelSupported ? lastChunk : false,
      }, accountId)
      Object.assign(out, res)
    }
    return out
  }

  const afsTickets: AfsTicket[] = []
  const childMeta = new Map<string, { parentId: string; skus: string[] }>()

  try {
    if (options.includeAfsScan !== false) {
      progress({ phase: '正在读取京东售后记录', done: 0, total: targetOrders.length })
      const page1Url = 'https://myjd.jd.com/afs/list/allRepairs.action?dateType=0&stateType=0&page=1'
      const firstPages = await fetchJdHtmlPages([page1Url], accountId)
      const firstHtml = firstPages[0]?.html || ''
      const firstParsed = parseAllRepairsPage(firstHtml)
      afsTickets.push(...firstParsed.tickets)
      const maxPage = Math.min(12, Math.max(1, firstParsed.maxPage))
      if (maxPage > 1) {
        const restUrls = Array.from({ length: maxPage - 1 }, (_, idx) => `https://myjd.jd.com/afs/list/allRepairs.action?dateType=0&stateType=0&page=${idx + 2}`)
        const restPages = await fetchJdHtmlPages(restUrls, accountId)
        for (const p of restPages) afsTickets.push(...parseAllRepairsPage(p.html || '').tickets)
      }
    }

    if (options.includeCancelledScan !== false) {
      checkAborted(options.signal)
      progress({ phase: '正在扫描已取消订单与拆分子单', done: 0, total: targetOrders.length })
      const listCall = (id: string, fn: string, page: number): OrderApiCall => ({
        id,
        functionId: fn,
        method: 'GET',
        data: { page, d: 2, s: fn === 'pcorder_center_list' ? '-1' : '4096' },
        extraParams: ORDER_LIST_EXTRA,
      })
      const firstBatch = await runApiCalls([
        listCall('canc_1', 'pcorder_center_list', 1),
        listCall('rec_1', 'pcorder_center_recycle', 1),
      ], false)
      const collectPage = (entry: ApiResultEntry | undefined) => {
        if (!entry?.ok || !entry.result) return
        const parsed = parseOrderListOrders(entry.result.json ?? entry.result.rawText)
        for (const row of parsed.orders) {
          if (!childMeta.has(row.orderId)) childMeta.set(row.orderId, { parentId: row.parentId, skus: row.skus })
        }
        return parsed
      }
      collectPage(firstBatch.canc_1)
      collectPage(firstBatch.rec_1)
      // 翻页补齐近一年取消单（totalNum 超过单页条数时）
      const extraPageCalls: OrderApiCall[] = []
      for (const [key, fn] of [['canc', 'pcorder_center_list'], ['rec', 'pcorder_center_recycle']] as const) {
        const entry = firstBatch[`${key}_1`]
        const parsed = entry?.ok && entry.result ? parseOrderListOrders(entry.result.json ?? entry.result.rawText) : { totalNum: 0, orders: [] }
        const pageSize = Math.max(1, parsed.orders.length || 10)
        const pages = Math.min(8, Math.ceil(parsed.totalNum / pageSize))
        for (let p = 2; p <= pages; p += 1) extraPageCalls.push(listCall(`${key}_${p}`, fn, p))
      }
      if (extraPageCalls.length) {
        const extraRes = await runApiCalls(extraPageCalls, false)
        for (const entry of Object.values(extraRes)) collectPage(entry)
      }
    }

    // 补充本地订单自身的 parentId 关系（列表接口直接返回子单 parentId 的场景）
    for (const order of options.orders) {
      const pid = String(order.parentId || '')
      if (!pid || pid === '0') continue
      const prev = childMeta.get(order.id)
      const skus = order.items.map((item) => item.productId).filter(Boolean)
      childMeta.set(order.id, { parentId: prev?.parentId || pid, skus: Array.from(new Set([...(prev?.skus || []), ...skus])) })
    }

    // 从「申请售后订单列表」发现隐藏拆分子单（不依赖本地 subOrderIds，也不盲猜订单号）
    if (options.includeRepairOrderScan !== false) {
      checkAborted(options.signal)
      progress({ phase: '正在扫描售后订单列表发现拆分子单', done: 0, total: 1 })
      try {
        const baseRepairUrl = 'https://myjd.jd.com/repair/orderlist.action?date=0&page='
        const firstPages = await fetchJdHtmlPages([`${baseRepairUrl}1`], accountId)
        const firstParsed = parseRepairOrderListPage(firstPages[0]?.html || '')
        const repairRows: RepairOrderRow[] = [...firstParsed.rows]
        let maxPage = Math.min(30, Math.max(1, firstParsed.maxPage))

        // 本地目标订单最早下单时间（行内日期即下单时间，超出该范围的老页直接停抓）
        const orderedTimes = targetOrders.map((o) => Date.parse(String(o.orderedAt || '').replace(/-/g, '/'))).filter((t) => Number.isFinite(t))
        const oldestTargetTime = orderedTimes.length ? Math.min(...orderedTimes) - 10 * 86400000 : 0

        let stopScan = firstParsed.rows.length === 0
        for (let batchStart = 2; batchStart <= maxPage && !stopScan; batchStart += 6) {
          checkAborted(options.signal)
          const pagesToFetch: number[] = []
          for (let p = batchStart; p < batchStart + 6 && p <= maxPage; p += 1) pagesToFetch.push(p)
          const morePages = await fetchJdHtmlPages(pagesToFetch.map((p) => `${baseRepairUrl}${p}`), accountId)
          for (const pg of morePages) {
            const parsed = parseRepairOrderListPage(pg.html || '')
            maxPage = Math.min(30, Math.max(maxPage, parsed.maxPage))
            if (!parsed.rows.length) { stopScan = true; break }
            repairRows.push(...parsed.rows)
            if (oldestTargetTime) {
              const pageTimes = parsed.rows.map((r) => Date.parse(r.date.replace(/-/g, '/'))).filter((t) => Number.isFinite(t))
              if (pageTimes.length && Math.max(...pageTimes) < oldestTargetTime) { stopScan = true; break }
            }
          }
          progress({ phase: '正在扫描售后订单列表发现拆分子单', done: Math.min(maxPage, batchStart + 5), total: maxPage })
        }

        const localSkuSet = new Set<string>()
        for (const o of options.orders) for (const item of o.items) if (item.productId) localSkuSet.add(item.productId)

        const byRepairOrderId = new Map<string, RepairOrderRow>()
        for (const row of repairRows) {
          const prev = byRepairOrderId.get(row.orderId)
          if (!prev) byRepairOrderId.set(row.orderId, { ...row, skus: [...row.skus] })
          else {
            for (const s of row.skus) if (!prev.skus.includes(s)) prev.skus.push(s)
            if (!prev.date && row.date) prev.date = row.date
          }
        }

        // 已出现在 childMeta 的补 SKU
        for (const [cid, row] of byRepairOrderId) {
          const prev = childMeta.get(cid)
          if (prev) childMeta.set(cid, { parentId: prev.parentId, skus: Array.from(new Set([...prev.skus, ...row.skus])) })
        }

        // 只对本机订单 SKU 能交叉匹配上的非列表行调用 getOrderInfo 校验真实 parentId（严格限流、最多 80 个候选）
        const candidates = Array.from(byRepairOrderId.values())
          .filter((row) => !orderById.has(row.orderId) && !childMeta.has(row.orderId))
          .filter((row) => !localSkuSet.size || row.skus.some((sku) => localSkuSet.has(sku)))
          .slice(0, 80)
        if (candidates.length) {
          progress({ phase: '正在确认拆分子单归属', done: 0, total: candidates.length })
          const infoCalls: OrderApiCall[] = candidates.map((row, idx) => ({
            id: `rop_${idx}`,
            functionId: 'pcorderop_getOrderInfo',
            method: 'GET',
            data: { orderid: row.orderId },
            extraParams: { appid: 'orderop-jd-com' },
          }))
          const infoRes = await runApiCalls(infoCalls, false)
          candidates.forEach((row, idx) => {
            const entry = infoRes[`rop_${idx}`]
            const info = entry?.ok && entry.result ? parseGetOrderInfo(entry.result.json ?? entry.result.rawText) : null
            if (info && info.id === row.orderId && info.parentId && info.parentId !== '0' && targetIdSet.has(info.parentId)) {
              const prev = childMeta.get(info.id)
              childMeta.set(info.id, { parentId: info.parentId, skus: Array.from(new Set([...(prev?.skus || []), ...row.skus])) })
            }
          })
        }
      } catch (error) {
        checkAborted(options.signal)
        // 子单列表扫描失败不阻断已有来源的核对
        void error
      }
      progress({ phase: '售后订单子单扫描完成', done: 1, total: 1 })
    }

    // 相邻子单号探测放在所有子单来源汇总之后：未退货子单可在售后订单列表找到，其 ±1 兄弟往往就是已退款的隐藏子单（严格校验 parentId 归属）
    if (options.includeSiblingScan !== false) {
      checkAborted(options.signal)
      const knownChildIds = new Set(childMeta.keys())
      const candidates: Array<{ childId: string; parentId: string }> = []
      for (const [childId, meta] of Array.from(childMeta.entries())) {
        if (!meta.parentId || meta.parentId === '0' || meta.parentId === childId) continue
        if (!targetIdSet.has(meta.parentId) && !targetIdSet.has(childId)) continue
        for (const delta of [1, -1, 2, -2]) {
          const cand = String(BigInt(childId) + BigInt(delta))
          if (knownChildIds.has(cand) || candidates.some((c) => c.childId === cand)) continue
          candidates.push({ childId: cand, parentId: meta.parentId })
          if (candidates.length >= 80) break
        }
        if (candidates.length >= 80) break
      }
      if (candidates.length) {
        progress({ phase: '正在探测已发现子单的相邻子单归属', done: 0, total: candidates.length })
        const infoCalls: OrderApiCall[] = candidates.map((c, idx) => ({
          id: `sib_${idx}`,
          functionId: 'pcorderop_getOrderInfo',
          method: 'GET',
          data: { orderid: c.childId },
          extraParams: { appid: 'orderop-jd-com' },
        }))
        const infoRes = await runApiCalls(infoCalls, false)
        candidates.forEach((c, idx) => {
          const entry = infoRes[`sib_${idx}`]
          const info = entry?.ok && entry.result ? parseGetOrderInfo(entry.result.json ?? entry.result.rawText) : null
          if (info && info.id === c.childId && info.parentId === c.parentId) {
            const prevSkus = childMeta.get(c.childId)?.skus || []
            // 同一兄弟行能确定的 SKU 不重复占，无 SKU 时保留空（refundAmount 扣减不依赖 SKU 标记）
            childMeta.set(c.childId, { parentId: c.parentId, skus: prevSkus })
          }
        })
      }
    }

    // 汇总需要查询官方退款明细的订单 ID（本地目标单 + 属于这些父单的子单 + 已记录子单号）
    const queryIds: string[] = []
    const querySet = new Set<string>()
    const addQueryId = (id: string) => {
      if (!id || querySet.has(id)) return
      querySet.add(id)
      queryIds.push(id)
    }
    for (const id of targetIdSet) addQueryId(id)
    for (const order of targetOrders) {
      for (const sid of order.subOrderIds || []) {
        if (sid && sid !== order.id) {
          addQueryId(sid)
          if (!childMeta.has(sid)) childMeta.set(sid, { parentId: order.id, skus: [] })
          else childMeta.get(sid)!.parentId = order.id
        }
      }
    }
    for (const [cid, meta] of childMeta.entries()) {
      if (meta.parentId && meta.parentId !== '0' && meta.parentId !== cid && targetIdSet.has(meta.parentId)) addQueryId(cid)
    }

    // 拆分父单的隐藏子单现金支付基数：拉取子单支付明细的 payType=6 银行卡真实现金腿（不含券/立减/平台补贴科目）
    const hiddenChildIds = Array.from(new Set(Array.from(childMeta.keys()).filter((cid) => !orderById.has(cid) && childMeta.get(cid)?.parentId && targetIdSet.has(childMeta.get(cid)!.parentId))))
    const payDetailCashMap = new Map<string, number | null>()
    if (hiddenChildIds.length && options.includePaidLegs !== false) {
      progress({ phase: '正在核对子单现金支付明细', done: 0, total: hiddenChildIds.length })
      const pdCalls: OrderApiCall[] = hiddenChildIds.map((cid, idx) => ({
        id: `pd_${idx}`,
        functionId: 'pcorderop_getPayDetail',
        method: 'GET',
        data: { orderid: cid },
        extraParams: { pvid: newPvid() },
      }))
      const pdRes = await runApiCalls(pdCalls, false)
      hiddenChildIds.forEach((cid, idx) => {
        const entry = pdRes[`pd_${idx}`]
        payDetailCashMap.set(cid, entry?.ok && entry.result ? parseCashPaidFromPayDetail(entry.result.json ?? entry.result.rawText) : null)
      })
      progress({ phase: '正在核对子单现金支付明细', done: hiddenChildIds.length, total: hiddenChildIds.length })
    }

    const refundByOrderId = new Map<string, number>()
    const calls: OrderApiCall[] = queryIds.map((id) => ({
      id: `qr_${id}`,
      functionId: REFUND_QUERY_FUNCTION_ID,
      method: 'GET',
      data: { orderId: id },
      extraParams: { appid: REFUND_QUERY_APPID },
    }))
    for (let i = 0; i < calls.length; i += (parallelSupported ? 40 : 10)) {
      checkAborted(options.signal)
      const step = parallelSupported ? 40 : 10
      const chunk = calls.slice(i, i + step)
      const lastChunk = i + step >= calls.length
      progress({ phase: '正在核对官方退款明细', done: i, total: calls.length })
      const res = parallelSupported
        ? await callOrderApiBatch(chunk, { parallel: true, concurrency, closeWorker: lastChunk }, accountId)
        : await runApiCalls(chunk, false)
      for (const call of chunk) {
        const qid = call.data?.orderId as string
        const entry = res[call.id]
        if (entry?.ok && entry.result) refundByOrderId.set(qid, sumCompletedCashRefunds(entry.result.json ?? entry.result.rawText))
      }
      progress({ phase: '正在核对官方退款明细', done: Math.min(queryIds.length, i + chunk.length), total: Math.max(1, calls.length) })
    }

    const childContributions: ChildRefundContribution[] = []
    const childIdsByParent = new Map<string, string[]>()
    for (const [cid, meta] of childMeta.entries()) {
      if (!meta.parentId || meta.parentId === '0' || meta.parentId === cid) continue
      if (!targetIdSet.has(meta.parentId)) continue
      const list = childIdsByParent.get(meta.parentId) || []
      list.push(cid)
      childIdsByParent.set(meta.parentId, list)
      if (refundByOrderId.has(cid)) {
        childContributions.push({ childId: cid, parentId: meta.parentId, skus: meta.skus, refundAmount: refundByOrderId.get(cid) || 0 })
      }
    }

    const paidCashBaseByOrderId = new Map<string, number>()
    for (const [parentId, childIds] of childIdsByParent.entries()) {
      const hiddenKids = childIds.filter((cid) => !orderById.has(cid))
      if (!hiddenKids.length) continue
      let childNetCashSum = 0
      let childRefundSum = 0
      let allAccounted = true
      let anyLegs = false
      for (const cid of hiddenKids) {
        const childRefund = refundByOrderId.get(cid) || 0
        childRefundSum = Math.round((childRefundSum + childRefund) * 100) / 100
        const cashPaid = payDetailCashMap.get(cid)
        if (cashPaid !== undefined && cashPaid !== null) {
          anyLegs = true
          childNetCashSum += Math.max(0, Math.round((cashPaid - Math.min(cashPaid, childRefund)) * 100) / 100)
        } else if (childRefund > 0) {
          // 子单支付明细已隐藏但官方现金退款已退回：该子单现金已全额退回，净现金成本为 0
          childNetCashSum += 0
        } else {
          allAccounted = false
        }
      }
      const ownRefund = refundByOrderId.get(parentId) || 0
      const autoRefundTotal = Math.round((ownRefund + childRefundSum) * 100) / 100
      if (allAccounted && anyLegs && autoRefundTotal > 0) {
        // 使 orderCost = paidCashAmount + cardFund − autoRefundTotal = 保留子单真实现金净支出合计
        paidCashBaseByOrderId.set(parentId, Math.round((childNetCashSum + autoRefundTotal) * 100) / 100)
      }
    }

    const applied = applyRefundReconciliation(options.orders, {
      orderIds: Array.from(targetIdSet).filter((id) => orderById.has(id)),
      refundByOrderId,
      afsTickets,
      childContributions,
      childIdsByParent,
      paidCashBaseByOrderId,
    })
    progress({ phase: '核对完成', done: calls.length, total: calls.length })
    const message = `自动核对完成：核对 ${targetOrders.length} 笔本地订单，${applied.refundOrdersCount} 笔有真实退款，本次更新 ${applied.changedCount} 笔。`
    return {
      orders: applied.orders,
      changedCount: applied.changedCount,
      checkedOrderCount: targetOrders.length,
      refundOrdersCount: applied.refundOrdersCount,
      totalAutoRefund: applied.totalAutoRefund,
      message,
    }
  } finally {
    await closeWorkerTabQuietly(accountId)
  }
}
