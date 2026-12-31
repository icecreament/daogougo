import type { CostSettings, Order, OrderItem, OrderType } from '@/types/order'

export const defaultCostSettings: CostSettings = { mode: 'true', includeBeans: false, includeRedPackets: false }

const CARD_TOPUP_RE = /京东\s*[eE]卡|京东卡\s*\d|京东超市卡|超市卡\s*\d+(?:\.\d+)?\s*元|购物金充值|充值.{0,4}购物金|服务E卡/

export function isCardTopUpOrder(order: Pick<Order, 'items'>) {
  return order.items.some((item) => CARD_TOPUP_RE.test(item.name))
}

export function orderCardFundTotal(order: Pick<Order, 'eCardPayment' | 'fundPayment'>) {
  return Math.round(((Number(order.eCardPayment) || 0) + (Number(order.fundPayment) || 0)) * 100) / 100
}

export function orderCost(order: Order, settings: CostSettings = defaultCostSettings): number {
  const cardFund = settings.mode === 'true' ? orderCardFundTotal(order) : 0
  const beans = settings.includeBeans ? Math.abs(Number(order.beanDeduction) || 0) : 0
  const redPacket = settings.includeRedPackets ? Math.abs(Number(order.redPacketDeduction) || 0) : 0
  const cashBase = order.paidCashAmount !== undefined && Number.isFinite(Number(order.paidCashAmount)) ? Math.max(0, Number(order.paidCashAmount)) : Math.max(0, Number(order.actualPayment) || 0)
  const gross = Math.max(0, cashBase + cardFund + beans + redPacket)
  const refund = Math.max(0, Number(order.refundAmount) || 0)
  if (refund > 0) return Math.max(0, Math.round((gross - refund) * 100) / 100)
  if (order.refundedSkus?.length && order.items.length > 0) {
    const refunded = new Set(order.refundedSkus)
    const totalUnits = order.items.reduce((sum, item) => sum + item.quantity, 0)
    const refundedUnits = order.items.filter((item) => refunded.has(item.productId)).reduce((sum, item) => sum + item.quantity, 0)
    if (totalUnits > 0 && refundedUnits > 0) {
      const estimatedRefund = refundedUnits >= totalUnits ? gross : Math.round(((gross * refundedUnits) / totalUnits) * 100) / 100
      return Math.max(0, Math.round((gross - estimatedRefund) * 100) / 100)
    }
  }
  return Math.round(gross * 100) / 100
}

function deductionFromText(text: string, labels: string[]): number | undefined {
  const compact = text.replace(/\s+/g, ' ')
  for (const label of labels) {
    const re = new RegExp(`${label}(?!\\s*(?:余额|面值|数量|张数|充值|可|满))(?:\\([^)]{0,20}\\))?\\s*(?:抵扣|支付)?\\s*[：:]?\\s*([+－-]?\\s*[¥￥]\\s*[\\d,]+(?:\\.\\d+)?)`)
    const match = compact.match(re)
    if (match?.[1]) {
      const n = Number(match[1].replace(/[,¥￥\s]/g, '').replace('－', '-'))
      if (Number.isFinite(n)) return Math.abs(Math.round(n * 100) / 100)
    }
  }
  return undefined
}

// JD pcorderop_getPayDetail leg payType codes.
// 4 = 京东E卡/礼品卡（官方标签「礼品卡/领货码」，与详情页京东E卡标签一致）；
// 332 + 333 = 购物金/超市卡本金与赠送金科目（两者之和已与详情页购物金标签逐分核对一致）。
// 18 = 京豆, 5 = 手机红包; 31~36 为京券/东券，19 为支付优惠立减，107/362 等为券/优惠分摊，均不计入成本。
export const ECARD_PAY_TYPES = new Set<number>([4])
export const FUND_PAY_TYPES = new Set<number>([332, 333])
export const BEAN_PAY_TYPES = new Set([18])
export const RED_PACKET_PAY_TYPES = new Set([5])

export function parsePaymentLegs(text: string) {
  try {
    const parsed = JSON.parse(text)
    if (!Array.isArray(parsed)) return undefined
    const result = { eCardPayment: 0, fundPayment: 0, beanDeduction: 0, redPacketDeduction: 0 }
    let hasLeg = false
    for (const leg of parsed) {
      const t = Number(leg?.t ?? leg?.payType)
      const m = Math.abs(Number(leg?.m ?? leg?.payMoney) || 0)
      if (!Number.isFinite(t)) continue
      hasLeg = true
      if (ECARD_PAY_TYPES.has(t)) result.eCardPayment += m
      else if (FUND_PAY_TYPES.has(t)) result.fundPayment += m
      else if (BEAN_PAY_TYPES.has(t)) result.beanDeduction += m
      else if (RED_PACKET_PAY_TYPES.has(t)) result.redPacketDeduction += m
    }
    if (hasLeg) {
      return Object.fromEntries(Object.entries(result).map(([k, v]) => [k, Math.round(v * 100) / 100])) as { eCardPayment: number; fundPayment: number; beanDeduction: number; redPacketDeduction: number }
    }
  } catch {
    // Not JSON legs; fall back to text snippet parsing.
  }
  return undefined
}

export function parsePaymentSnippet(text: string) {
  const legs = parsePaymentLegs(text)
  if (legs) return { productTotal: undefined, shipping: undefined, ...legs }
  return {
    productTotal: deductionFromText(text, ['商品总额', '商品总价']) as number | undefined,
    shipping: deductionFromText(text, ['运费']) as number | undefined,
    eCardPayment: deductionFromText(text, ['京东E卡', '服务E卡', '京东卡', '礼品卡', 'E卡']),
    fundPayment: deductionFromText(text, ['购物金抵扣', '购物金支付', '京东购物金', '购物金', '京东超市卡', '超市卡', '膨胀金']),
    beanDeduction: deductionFromText(text, ['京豆抵扣', '京豆支付', '京豆']),
    redPacketDeduction: deductionFromText(text, ['红包抵扣', '京享红包', '红包']),
  }
}

export function applyPaymentRawToOrder(order: Order): Order {
  if (!order.paymentRaw || order.paymentManual) return order
  const legs = parsePaymentLegs(order.paymentRaw)
  if (legs) {
    return { ...order, eCardPayment: legs.eCardPayment, fundPayment: legs.fundPayment, beanDeduction: legs.beanDeduction, redPacketDeduction: legs.redPacketDeduction }
  }
  const fromRaw = parsePaymentSnippet(order.paymentRaw)
  return {
    ...order,
    eCardPayment: order.eCardPayment || fromRaw.eCardPayment || 0,
    fundPayment: order.fundPayment || fromRaw.fundPayment || 0,
    beanDeduction: order.beanDeduction || fromRaw.beanDeduction || 0,
    redPacketDeduction: order.redPacketDeduction || fromRaw.redPacketDeduction || 0,
    productTotal: order.productTotal || fromRaw.productTotal || 0,
    shipping: order.shipping || fromRaw.shipping || 0,
  }
}

export function costBasisLabel(settings: CostSettings) {
  const base = settings.mode === 'true' ? '真实成本（实付+E卡+购物金）' : '在线实付'
  const extras = [settings.includeBeans ? '含京豆' : '', settings.includeRedPackets ? '含红包' : ''].filter(Boolean)
  return extras.length ? `${base}·${extras.join('·')}` : base
}

const TAKEOUT_TEXT_RE = /外卖|秒送/
const TAKEOUT_URL_RE = /(?:\/\/(?:[^/]*\.)?(?:ms\.jd\.com|daojia\.jd\.com|jddj\.com)(?:[/:]|$)|waimai|takeout)/i

function parseExplicitOrderType(value: unknown): OrderType | undefined {
  if (typeof value === 'boolean') return value ? 'takeout' : 'normal'
  const text = String(value ?? '').trim()
  if (!text) return undefined
  if (/外卖|秒送|takeout/i.test(text)) return 'takeout'
  if (/普通|商品|normal/i.test(text)) return 'normal'
  return undefined
}

function hasStandardGoodsLink(item: OrderItem) {
  return Boolean(item.productId) || /\.html(?:[?#]|$)/i.test(item.productUrl || '')
}

function detectFallbackType(order: Pick<Order, 'shopName' | 'items' | 'detailUrl' | 'orderTypeTag'>): OrderType {
  if (order.orderTypeTag && /外卖|秒送|takeout/i.test(order.orderTypeTag)) return 'takeout'
  if (TAKEOUT_TEXT_RE.test(order.shopName)) return 'takeout'
  const urls = [order.detailUrl || '', ...order.items.map((item) => item.productUrl || '')]
  if (urls.some((url) => TAKEOUT_URL_RE.test(url))) return 'takeout'
  // JD PC 列表中普通快递商品都有 SKU 编号或 .html 商品链接；
  // 外卖/生活即时服务订单通常没有这类商品链接，且店铺名是餐饮店名而非“京东”。
  if (order.shopName !== '京东' && !order.shopName.includes('京东自营') && order.items.length > 0 && order.items.every((item) => !hasStandardGoodsLink(item))) {
    return 'takeout'
  }
  return 'normal'
}

export function orderTypeOf(order: Pick<Order, 'orderTypeOverride' | 'shopName' | 'items' | 'detailUrl' | 'orderTypeTag'>): OrderType {
  if (order.orderTypeOverride === 'takeout' || order.orderTypeOverride === 'normal') return order.orderTypeOverride
  return detectFallbackType(order)
}

export function orderTypeLabel(type: OrderType) {
  return type === 'takeout' ? '京东外卖' : '普通商品'
}

export const money = (value: number) =>
  new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' }).format(Number.isFinite(value) ? value : 0)

export const number = (value: number) => new Intl.NumberFormat('zh-CN').format(value)

export function toAmount(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  const parsed = Number(String(value ?? '').replace(/[,¥￥\s]/g, '').replace('－', '-'))
  return Number.isFinite(parsed) ? parsed : 0
}

function rawItems(record: Record<string, unknown>): OrderItem[] {
  const raw = record['商品明细JSON']
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (Array.isArray(parsed)) {
      return parsed.map((item) => ({
        productId: String(item['商品编号'] ?? item.productId ?? ''),
        name: String(item['商品名称'] ?? item.name ?? '未识别商品'),
        quantity: Math.max(1, Number(item['数量'] ?? item.quantity ?? 1) || 1),
        productUrl: String(item['商品链接'] ?? item.productUrl ?? ''),
        imageUrl: String(item['商品图片'] ?? item['图片'] ?? item.imageUrl ?? item.image ?? ''),
      }))
    }
  } catch {
    // Fall back to the flat fields below when a legacy export contains invalid JSON.
  }

  const names = String(record['商品名称'] ?? '').split(/\r?\n/).filter(Boolean)
  const ids = String(record['商品编号'] ?? '').split(/\r?\n/)
  const quantities = String(record['商品数量'] ?? '').split(/\r?\n/)
  const images = String(record['商品图片'] ?? '').split(/\r?\n/)
  return names.map((name, index) => ({
    productId: ids[index] ?? '',
    name,
    quantity: Math.max(1, Number(quantities[index]) || 1),
    imageUrl: images[index] || '',
  }))
}

export function normalizeOrder(record: Record<string, unknown>, source: Order['source'] = 'jd'): Order {
  const id = String(record['订单编号'] ?? record.id ?? '').trim()
  if (!id) throw new Error('发现缺少订单编号的记录，已停止导入。')
  const shopName = String(record['店铺名称'] ?? record.shopName ?? '京东订单')
  const items = rawItems(record)
  const rawTypeTag = record['订单类型'] ?? record.orderType ?? record.bizType ?? record.isTakeout
  const orderTypeTag = typeof rawTypeTag === 'string' ? rawTypeTag : undefined
  const explicitType = parseExplicitOrderType(rawTypeTag)
  const detailUrl = String(record['订单详情链接'] ?? record.detailUrl ?? record._detailUrl ?? '')
  const draft = { shopName, items, detailUrl, orderTypeTag }
  const orderType = orderTypeTag && /普通商品|normal/i.test(orderTypeTag)
    ? detectFallbackType(draft)
    : (explicitType === 'takeout' ? 'takeout' : detectFallbackType(draft))
  const paymentRaw = String(record['支付明细原文'] ?? record.paymentRaw ?? '')
  const fromRaw: Partial<ReturnType<typeof parsePaymentSnippet>> = paymentRaw ? parsePaymentSnippet(paymentRaw) : {}
  const base: Order = {
    id,
    parentId: String(record['父订单编号'] ?? record.parentId ?? ''),
    shopName,
    orderType,
    orderTypeTag,
    detailUrl,
    items,
    actualPayment: toAmount(record['实付金额'] ?? record.actualPayment),
    eCardPayment: Math.abs(toAmount(record['京东E卡支付'] ?? record['礼品卡支付'] ?? record.eCardPayment)) || fromRaw.eCardPayment || 0,
    fundPayment: Math.abs(toAmount(record['购物金支付'] ?? record.fundPayment)) || fromRaw.fundPayment || 0,
    redPacketDeduction: Math.abs(toAmount(record['红包抵扣金额'] ?? record.redPacketDeduction)) || fromRaw.redPacketDeduction || 0,
    paymentRaw,
    detailDiag: String(record['详情诊断信息'] ?? record.detailDiag ?? ''),
    accountId: record.accountId ? String(record.accountId) : (record['京东账号ID'] ? String(record['京东账号ID']) : undefined),
    accountLabel: record.accountLabel ? String(record.accountLabel) : (record['所属京东账号'] ? String(record['所属京东账号']) : undefined),
    refundAmount: (record['已退款金额'] !== undefined || record.refundAmount !== undefined) ? Math.abs(toAmount(record['已退款金额'] ?? record.refundAmount)) : undefined,
    refundedSkus: Array.isArray(record.refundedSkus) ? record.refundedSkus.map(String) : (record['退款商品SKU'] ? String(record['退款商品SKU']).split(/\r?\n|,/).filter(Boolean) : undefined),
    productTotal: toAmount(record['商品总价'] ?? record.productTotal) || fromRaw.productTotal || 0,
    shipping: toAmount(record['运费'] ?? record.shipping) || fromRaw.shipping || 0,
    beanDeduction: Math.abs(toAmount(record['京豆抵扣金额'] ?? record.beanDeduction)) || fromRaw.beanDeduction || 0,
    paymentMethod: String(record['支付方式'] ?? record.paymentMethod ?? '—'),
    paymentTime: String(record['付款时间'] ?? record.paymentTime ?? ''),
    orderedAt: String(record['下单时间'] ?? record.orderedAt ?? ''),
    status: String(record['订单状态'] ?? record.status ?? '未知'),
    detailStatus: String(record['详情补充状态'] ?? record.detailStatus ?? '未请求'),
    source,
    updatedAt: new Date().toISOString(),
  }
  return applyPaymentRawToOrder(base)
}

export function normalizeOrders(records: Array<Record<string, unknown>>, source: Order['source'] = 'jd'): Order[] {
  const orders = new Map<string, Order>()
  for (const record of records) {
    const order = normalizeOrder(record, source)
    const previous = orders.get(order.id)
    if (!previous || !previous.items.length || order.items.length) orders.set(order.id, order)
  }
  return Array.from(orders.values())
}

export function mergeOrders(current: Order[], incoming: Order[]): Order[] {
  const merged = new Map(current.filter((order) => order.source !== 'demo').map((order) => [order.id, order]))
  incoming.forEach((order) => {
    const previous = merged.get(order.id)
    if (!previous) {
      merged.set(order.id, { ...order, orderType: orderTypeOf(order) })
      return
    }
    const next: Order = { ...order }
    if (previous.orderTypeOverride) next.orderTypeOverride = previous.orderTypeOverride
    if (!next.accountId && previous.accountId) next.accountId = previous.accountId
    if (!next.accountLabel && previous.accountLabel) next.accountLabel = previous.accountLabel
    next.orderType = orderTypeOf(next)
    if (!next.paymentRaw && previous.paymentRaw) next.paymentRaw = previous.paymentRaw
    if (!next.detailDiag && previous.detailDiag) next.detailDiag = previous.detailDiag
    if (previous.refundManual) {
      next.refundAmount = previous.refundAmount
      next.refundedSkus = previous.refundedSkus
      next.refundManual = true
      next.refundAuto = previous.refundAuto
      next.subOrderIds = previous.subOrderIds
    } else {
      if (order.refundAmount === undefined && previous.refundAmount !== undefined) next.refundAmount = previous.refundAmount
      if (order.refundedSkus === undefined && previous.refundedSkus !== undefined) next.refundedSkus = previous.refundedSkus
      if (previous.refundAuto || order.refundAuto) next.refundAuto = true
      if (previous.subOrderIds?.length || order.subOrderIds?.length) {
        next.subOrderIds = Array.from(new Set([...(previous.subOrderIds || []), ...(order.subOrderIds || [])]))
      }
    }
    if (order.paidCashAmount === undefined && previous.paidCashAmount !== undefined) next.paidCashAmount = previous.paidCashAmount
    if (!order.productTotal && previous.productTotal) next.productTotal = previous.productTotal
    if (!order.shipping && previous.shipping) next.shipping = previous.shipping
    if (!next.paymentTime && previous.paymentTime) next.paymentTime = previous.paymentTime
    if (previous.paymentManual) {
      next.eCardPayment = previous.eCardPayment
      next.fundPayment = previous.fundPayment
      next.paymentManual = true
    } else if (previous.detailStatus === '成功' && order.detailStatus !== '成功' && !order.paymentRaw) {
      next.eCardPayment = previous.eCardPayment
      next.fundPayment = previous.fundPayment
      next.redPacketDeduction = previous.redPacketDeduction
      next.beanDeduction = previous.beanDeduction
      next.productTotal = previous.productTotal
      next.shipping = previous.shipping
    }
    merged.set(order.id, applyPaymentRawToOrder(next))
  })
  return Array.from(merged.values()).sort((a, b) => b.orderedAt.localeCompare(a.orderedAt))
}

export function isCancelled(order: Order) {
  return /取消|关闭|无效|退款成功|退款完成|已退款|全额退款/.test(order.status)
}

export function countsTowardCost(order: Order, settings: CostSettings = defaultCostSettings) {
  if (isCancelled(order)) return false
  if (settings.mode === 'true' && isCardTopUpOrder(order)) return false
  const refund = Number(order.refundAmount) || 0
  if (refund > 0 && refund >= orderCost({ ...order, refundAmount: 0, refundedSkus: undefined }, settings)) return false
  if (refund <= 0 && order.refundedSkus?.length && order.items.length > 0 && order.items.every((item) => order.refundedSkus!.includes(item.productId))) return false
  return true
}

export function validCostOrders(orders: Order[], settings: CostSettings = defaultCostSettings) {
  return orders.filter((order) => countsTowardCost(order, settings))
}

export function orderQuantity(order: Order) {
  return order.items.reduce((sum, item) => sum + item.quantity, 0)
}

/** A transparent fallback only: JD's list export has no item-level paid amounts. */
export function allocateOrderCost(order: Order, settings: CostSettings = defaultCostSettings): OrderItem[] {
  const refunded = new Set(order.refundedSkus || [])
  const nonRefunded = order.items.filter((item) => !refunded.has(item.productId))
  const exactRefund = (Number(order.refundAmount) || 0) > 0
  // 已知精确退款额但商品全被标记退款时（如单品部分退款），按全部商品分摊净额，避免净成本凭空归零。
  const activeItems = exactRefund && !nonRefunded.length ? order.items : nonRefunded
  const activeIds = new Set(activeItems.map((item) => item.productId))
  const units = activeItems.reduce((sum, item) => sum + item.quantity, 0)
  if (!units || !order.items.length) {
    return order.items.map((item) => refunded.has(item.productId) ? { ...item, allocatedCost: 0 } : item)
  }
  let remainingCents = Math.round(orderCost(order, settings) * 100)
  let remainingUnits = units
  let seenActive = 0
  return order.items.map((item) => {
    if (!activeIds.has(item.productId)) return { ...item, allocatedCost: 0 }
    seenActive += 1
    const isLast = seenActive === activeItems.length
    const lineCents = isLast ? remainingCents : Math.round((remainingCents / remainingUnits) * item.quantity)
    remainingCents -= lineCents
    remainingUnits -= item.quantity
    return { ...item, allocatedCost: lineCents / 100 }
  })
}

export function orderMonth(order: Order) {
  const match = order.orderedAt.match(/(\d{4})[-/年](\d{1,2})/)
  return match ? `${match[1]}-${match[2].padStart(2, '0')}` : '未知日期'
}

export function monthLabel(key: string) {
  const [, month] = key.split('-')
  return month ? `${Number(month)}月` : key
}

export function monthlyCosts(orders: Order[], settings: CostSettings = defaultCostSettings) {
  const months = new Map<string, number>()
  validCostOrders(orders, settings).forEach((order) => months.set(orderMonth(order), (months.get(orderMonth(order)) ?? 0) + orderCost(order, settings)))
  return Array.from(months.entries()).sort(([a], [b]) => a.localeCompare(b)).slice(-6).map(([month, cost]) => ({ month, label: monthLabel(month), cost: Math.round(cost * 100) / 100 }))
}

export function topShops(orders: Order[], settings: CostSettings = defaultCostSettings) {
  const shops = new Map<string, number>()
  validCostOrders(orders, settings).forEach((order) => shops.set(order.shopName, (shops.get(order.shopName) ?? 0) + orderCost(order, settings)))
  return Array.from(shops.entries()).map(([name, cost]) => ({ name, cost })).sort((a, b) => b.cost - a.cost).slice(0, 5)
}

export function shortDate(value: string) {
  return value ? value.slice(0, 10).replaceAll('/', '-') : '—'
}

export function orderTitle(order: Order) {
  return order.items[0]?.name || '未识别商品'
}
