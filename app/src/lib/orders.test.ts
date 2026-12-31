import { describe, expect, it } from 'vitest'
import { demoOrders } from '@/data/demo'
import { allocateOrderCost, countsTowardCost, isCancelled, isCardTopUpOrder, mergeOrders, monthlyCosts, normalizeOrder, normalizeOrders, orderCost, orderTypeOf, validCostOrders } from '@/lib/orders'
import { defaultFilters, filterOrders } from '@/lib/orderFilters'

const rawOrder = {
  订单编号: '301234567890',
  店铺名称: '测试自营店',
  实付金额: '￥199.90',
  商品总价: '219.90',
  运费: '0.00',
  下单时间: '2026-12-28 10:00:00',
  订单状态: '已完成',
  商品明细JSON: JSON.stringify([
    { 商品编号: '10001', 商品名称: '商品 A', 数量: '2' },
    { 商品编号: '10002', 商品名称: '商品 B', 数量: '1' },
  ]),
}

describe('京东订单标准化', () => {
  it('读取金额、商品和数量', () => {
    const order = normalizeOrder(rawOrder)
    expect(order.id).toBe('301234567890')
    expect(order.actualPayment).toBe(199.9)
    expect(order.items).toHaveLength(2)
    expect(order.items[0].quantity).toBe(2)
  })

  it('读取商品图片 URL', () => {
    const order = normalizeOrder({ ...rawOrder, 商品明细JSON: JSON.stringify([{ 商品编号: '10001', 商品名称: '带图商品', 数量: '1', 商品图片: 'https://img.example.com/a.jpg' }]) })
    expect(order.items[0].imageUrl).toBe('https://img.example.com/a.jpg')
  })

  it('按订单编号去重', () => {
    expect(normalizeOrders([rawOrder, rawOrder])).toHaveLength(1)
  })

  it('拒绝没有订单号的记录', () => {
    expect(() => normalizeOrder({ 商品名称: '无效记录' })).toThrow('缺少订单编号')
  })
})

describe('成本计算', () => {
  it('商品均摊总额与订单实付金额精确一致', () => {
    const order = normalizeOrder(rawOrder)
    const allocated = allocateOrderCost(order)
    expect(allocated.reduce((sum, item) => sum + (item.allocatedCost ?? 0), 0)).toBeCloseTo(order.actualPayment, 8)
  })

  it('取消订单不计入有效成本', () => {
    const cancelled = normalizeOrder({ ...rawOrder, 订单状态: '已取消' })
    expect(isCancelled(cancelled)).toBe(true)
    expect(validCostOrders([cancelled])).toHaveLength(0)
  })

  it('合并真实订单时移除演示数据', () => {
    const merged = mergeOrders(demoOrders, [normalizeOrder(rawOrder)])
    expect(merged).toHaveLength(1)
    expect(merged[0].id).toBe(rawOrder.订单编号)
  })

  it('按月汇总成本', () => {
    const months = monthlyCosts([normalizeOrder(rawOrder)])
    expect(months).toEqual([{ month: '2026-12', label: '12月', cost: 199.9 }])
  })
})

describe('京东外卖与普通商品区分', () => {
  it('优先使用同步或导入记录里的订单类型字段', () => {
    expect(normalizeOrder({ ...rawOrder, 订单类型: '京东外卖' }).orderType).toBe('takeout')
    expect(normalizeOrder({ ...rawOrder, 订单类型: '普通商品' }).orderType).toBe('normal')
    expect(normalizeOrder({ ...rawOrder, orderType: 'takeout' }).orderType).toBe('takeout')
  })

  it('旧数据缺少类型字段时按店铺名或即时配送链接兜底识别', () => {
    expect(orderTypeOf({ shopName: '麦当劳麦乐送(望京店)', items: [] })).toBe('normal')
    expect(orderTypeOf({ shopName: '京东外卖', items: [] })).toBe('takeout')
    expect(orderTypeOf({ shopName: '某餐饮店', items: [{ productId: '1', name: '套餐', quantity: 1, productUrl: 'https://ms.jd.com/item/1' }] })).toBe('takeout')
    expect(orderTypeOf({ shopName: '普通自营店', items: [{ productId: '1', name: '商品', quantity: 1, productUrl: 'https://item.jd.com/1.html' }] })).toBe('normal')
  })

  it('识别餐饮店无商品编号和链接的真实外卖订单，不被本地缓存的错误 normal 覆盖', () => {
    const legacyTakeout = {
      orderType: 'normal' as const,
      shopName: '饼女婿鸡蛋灌饼（和会街店）',
      items: [{ productId: '', name: '（爆品一口价）鸡蛋灌饼+烤肠 一人份', quantity: 1, productUrl: '' }],
    }
    expect(orderTypeOf(legacyTakeout)).toBe('takeout')
    expect(orderTypeOf({ ...legacyTakeout, shopName: '京东' })).toBe('normal')
    expect(orderTypeOf({ ...legacyTakeout, items: [{ productId: '', name: '商品', quantity: 1, productUrl: 'https://m-tp.jd.com/detail.html' }] })).toBe('normal')
  })

  it('手动指定类型优先于自动识别，且兼容旧的普通商品标签', () => {
    const autoTakeout = { shopName: '蜜雪冰城（新民路店）', items: [{ productId: '', name: '奶茶', quantity: 1 }] }
    expect(orderTypeOf({ ...autoTakeout, orderTypeOverride: 'normal' })).toBe('normal')
    expect(orderTypeOf({ ...autoTakeout, orderTypeOverride: 'takeout' })).toBe('takeout')
    expect(normalizeOrder({ ...rawOrder, 店铺名称: '蜜雪冰城（新民路店）', 订单类型: '普通商品', 商品明细JSON: JSON.stringify([{ 商品编号: '', 商品名称: '黑糖珍珠奶茶 默认', 数量: '1' }]) }).orderType).toBe('takeout')
  })

  it('普通商品购买外卖用品不会被误判为外卖订单', () => {
    const order = normalizeOrder({ ...rawOrder, 商品明细JSON: JSON.stringify([{ 商品编号: '10003', 商品名称: '一次性外卖打包盒', 数量: '1', 商品链接: 'https://item.jd.com/10003.html' }]) })
    expect(order.orderType).toBe('normal')
  })

  it('按订单类型筛选', () => {
    const takeout = normalizeOrder({ ...rawOrder, 订单编号: '301', 订单类型: '京东外卖' })
    const normal = normalizeOrder({ ...rawOrder, 订单编号: '302' })
    expect(filterOrders([takeout, normal], { ...defaultFilters, orderType: 'takeout' }).map((o) => o.id)).toEqual(['301'])
    expect(filterOrders([takeout, normal], { ...defaultFilters, orderType: 'normal' }).map((o) => o.id)).toEqual(['302'])
  })
})

describe('真实成本（含京东E卡、购物金）', () => {
  const settings = { mode: 'true' as const, includeBeans: false, includeRedPackets: false }

  it('把京东E卡和购物金抵扣加回订单成本，并支持京豆红包开关', () => {
    const order = normalizeOrder({ ...rawOrder, 实付金额: '9.9', 京东E卡支付: '-¥100', 购物金支付: '50', 京豆抵扣金额: '5', 红包抵扣金额: '2' })
    expect(order.eCardPayment).toBe(100)
    expect(order.fundPayment).toBe(50)
    expect(orderCost(order, settings)).toBe(159.9)
    expect(orderCost(order, { ...settings, includeBeans: true, includeRedPackets: true })).toBe(166.9)
    expect(orderCost(order, { mode: 'paid', includeBeans: false, includeRedPackets: false })).toBe(9.9)
  })

  it('商品均摊成本与真实成本精确一致', () => {
    const order = normalizeOrder({ ...rawOrder, 实付金额: '9.9', 京东E卡支付: '100' })
    const allocated = allocateOrderCost(order, settings)
    expect(allocated.reduce((sum, item) => sum + (item.allocatedCost ?? 0), 0)).toBeCloseTo(109.9, 8)
  })

  it('购卡充值单在真实成本口径下不重复计入，在在线实付口径下计入现金支出', () => {
    const topup = normalizeOrder({ ...rawOrder, 商品明细JSON: JSON.stringify([{ 商品编号: '', 商品名称: '京东E卡经典卡100元（电子卡）', 数量: '1' }]), 实付金额: '100' })
    const useCard = normalizeOrder({ ...rawOrder, 订单编号: '303', 实付金额: '0', 京东E卡支付: '100' })
    expect(isCardTopUpOrder(topup)).toBe(true)
    expect(validCostOrders([topup, useCard], settings).map((o) => o.id)).toEqual(['303'])
    expect(validCostOrders([topup, useCard], settings).reduce((s, o) => s + orderCost(o, settings), 0)).toBe(100)
    const cashList = validCostOrders([topup, useCard], { mode: 'paid', includeBeans: false, includeRedPackets: false })
    expect(cashList.reduce((s, o) => s + orderCost(o, { mode: 'paid', includeBeans: false, includeRedPackets: false }), 0)).toBe(100)
  })

  it('重新同步不覆盖手动补录的卡金额，且未补详情时保留旧支付明细', () => {
    const prev = normalizeOrder({ ...rawOrder, 实付金额: '0', 京东E卡支付: '80', 购物金支付: '20', 详情补充状态: '成功' })
    const noDetailSync = normalizeOrder({ ...rawOrder, 实付金额: '0', 详情补充状态: '未请求' })
    const kept = mergeOrders([prev], [noDetailSync])[0]
    expect(kept.eCardPayment).toBe(80)
    expect(kept.fundPayment).toBe(20)

    const manual: typeof prev = { ...prev, eCardPayment: 66, fundPayment: 14, paymentManual: true, orderTypeOverride: 'takeout' }
    const detailSync = normalizeOrder({ ...rawOrder, 实付金额: '10', 京东E卡支付: '99', 详情补充状态: '成功' })
    const merged = mergeOrders([manual], [detailSync])[0]
    expect(merged.eCardPayment).toBe(66)
    expect(merged.fundPayment).toBe(14)
    expect(merged.paymentManual).toBe(true)
    expect(merged.orderTypeOverride).toBe('takeout')
    expect(orderTypeOf(merged)).toBe('takeout')
  })

  it('从支付明细接口的 JSON 支付腿区分 E卡和购物金真实成本，忽略优惠券', () => {
    const pureCard = normalizeOrder({ ...rawOrder, 实付金额: '0', 支付明细原文: JSON.stringify([{ t: 4, b: 1, m: 14.6 }]) })
    expect(pureCard.eCardPayment).toBe(14.6)
    expect(pureCard.fundPayment).toBe(0)
    expect(orderCost(pureCard, settings)).toBe(14.6)
    expect(orderCost(pureCard, { ...settings, mode: 'paid' })).toBe(0)

    const mixed = normalizeOrder({ ...rawOrder, 实付金额: '8.1', 支付明细原文: JSON.stringify([{ t: 4, b: 1, m: 7.3 }, { t: 6, b: 20, m: 8.1 }, { t: 31, b: 0, m: 5 }]) })
    expect(mixed.eCardPayment).toBe(7.3)
    expect(orderCost(mixed, settings)).toBe(15.4)

    const fundOrder = normalizeOrder({ ...rawOrder, 实付金额: '3.75', 支付明细原文: JSON.stringify([{ t: 332, b: 22, m: 5.01, e: 0 }, { t: 332, b: 22, m: 0.14, e: 0 }, { t: 6, b: 22, m: 3.75 }, { t: 362, b: 22, m: 3.01 }]) })
    expect(fundOrder.fundPayment).toBe(5.15)
    expect(fundOrder.eCardPayment).toBe(0)
    expect(orderCost(fundOrder, settings)).toBe(8.9)

    const mixedFund = normalizeOrder({ ...rawOrder, 实付金额: '8.16', 支付明细原文: JSON.stringify([{ t: 333, b: 1, m: 2.58 }, { t: 332, b: 1, m: 0.16 }, { t: 6, b: 20, m: 8.16 }]) })
    expect(mixedFund.fundPayment).toBe(2.74)
    expect(orderCost(mixedFund, settings)).toBe(10.9)

    const prevManual = { ...pureCard, eCardPayment: 12, paymentManual: true }
    const mergedManual = mergeOrders([prevManual], [pureCard])[0]
    expect(mergedManual.eCardPayment).toBe(12)
  })

  it('部分退款从成本扣除、已退款商品分摊为 0，全额退款不计入', () => {
    const items = JSON.stringify([
      { 商品编号: 'A1', 商品名称: '主机', 数量: '1' },
      { 商品编号: 'B2', 商品名称: '恒温杯', 数量: '1' },
    ])
    const partial = normalizeOrder({ ...rawOrder, 实付金额: '959.23', 商品明细JSON: items, 已退款金额: 543.74, 退款商品SKU: 'B2' })
    expect(partial.refundAmount).toBe(543.74)
    expect(orderCost(partial, settings)).toBe(415.49)
    const alloc = allocateOrderCost(partial, settings)
    expect(alloc[1].allocatedCost).toBe(0)
    expect(alloc[0].allocatedCost).toBeCloseTo(415.49, 2)

    const fullStatus = normalizeOrder({ ...rawOrder, 实付金额: '100', 订单状态: '退款成功' })
    expect(countsTowardCost(fullStatus, settings)).toBe(false)
    const fullRefund = { ...partial, refundAmount: 959.23 }
    expect(orderCost(fullRefund, settings)).toBe(0)
    expect(countsTowardCost(fullRefund, settings)).toBe(false)

    const nextSync = mergeOrders([partial], [normalizeOrder({ ...rawOrder, 实付金额: '959.23', 商品明细JSON: items })])[0]
    expect(nextSync.refundAmount).toBe(543.74)
    const manualRef = { ...partial, refundAmount: 500, refundManual: true }
    expect(mergeOrders([manualRef], [normalizeOrder({ ...rawOrder, 实付金额: '959.23', 已退款金额: 600 })])[0].refundAmount).toBe(500)
  })

  it('未填精确退款金额时仅标记退款商品也能扣减总成本且重同步保留标记', () => {
    const items = JSON.stringify([
      { 商品编号: 'A1', 商品名称: '主机', 数量: '1' },
      { 商品编号: 'B2', 商品名称: '恒温杯', 数量: '1' },
    ])
    const marked = { ...normalizeOrder({ ...rawOrder, 实付金额: '959.23', 商品明细JSON: items }), refundedSkus: ['B2'] }
    expect(orderCost(marked, settings)).toBe(479.61)
    const alloc = allocateOrderCost(marked, settings)
    expect(alloc[1].allocatedCost).toBe(0)
    expect(alloc[0].allocatedCost).toBe(479.61)
    expect(countsTowardCost(marked, settings)).toBe(true)
    const allMarked = { ...marked, refundedSkus: ['A1', 'B2'] }
    expect(orderCost(allMarked, settings)).toBe(0)
    expect(countsTowardCost(allMarked, settings)).toBe(false)
    const reSynced = mergeOrders([marked], [normalizeOrder({ ...rawOrder, 实付金额: '959.23', 商品明细JSON: items })])[0]
    expect(reSynced.refundedSkus).toEqual(['B2'])
  })
})

describe('支付明细原文二次解析', () => {
  it('从保存的支付明细片段中解析 E卡和购物金，即使扩展阶段字段为空也能补上', () => {
    const snippet = '商品总额：¥89.50 运费：¥0.00 优惠减免：-¥10.00 京东E卡(尾号1234)：-¥79.50 购物金：-¥10.00 应付总额：¥0.00'
    const order = normalizeOrder({ ...rawOrder, 实付金额: '0', 支付明细原文: snippet, 详情补充状态: '成功' })
    expect(order.eCardPayment).toBe(79.5)
    expect(order.fundPayment).toBe(10)
    expect(orderCost(order, { mode: 'true', includeBeans: false, includeRedPackets: false })).toBe(89.5)
  })
})
