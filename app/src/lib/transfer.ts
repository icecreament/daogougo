import Papa from 'papaparse'
import type { CostSettings, Order } from '@/types/order'
import { allocateOrderCost, costBasisLabel, countsTowardCost, defaultCostSettings, isCardTopUpOrder, isCancelled, normalizeOrders, orderCost, orderQuantity, orderTypeLabel, orderTypeOf } from '@/lib/orders'

export async function parseOrderFile(file: File): Promise<Order[]> {
  const extension = file.name.split('.').pop()?.toLowerCase()
  const text = await file.text()
  let records: Array<Record<string, unknown>>

  if (extension === 'jsonl' || extension === 'ndjson') {
    records = text.split(/\r?\n/).filter((line) => line.trim()).map((line, index) => {
      try {
        return JSON.parse(line)
      } catch {
        throw new Error(`JSONL 第 ${index + 1} 行格式不正确。`)
      }
    })
  } else if (extension === 'json') {
    const parsed = JSON.parse(text)
    records = Array.isArray(parsed) ? parsed : [parsed]
  } else if (extension === 'csv') {
    const result = Papa.parse<Record<string, unknown>>(text.replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true })
    if (result.errors.length) throw new Error(`CSV 解析失败：${result.errors[0].message}`)
    records = result.data
  } else {
    throw new Error('请选择京东助手导出的 CSV、JSONL 或 JSON 文件。')
  }

  const orders = normalizeOrders(records, 'import')
  if (!orders.length) throw new Error('文件里没有可导入的订单。')
  return orders
}

function safeText(value: unknown) {
  const text = String(value ?? '')
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
}

export async function exportOrders(orders: Order[], costSettings: CostSettings = defaultCostSettings) {
  const XLSX = await import('xlsx')
  if (!orders.length) throw new Error('当前筛选条件下没有可导出的订单。')
  const basisLabel = costBasisLabel(costSettings)
  const orderRows = orders.map((order) => ({
    订单编号: safeText(order.id),
    所属京东账号: safeText(order.accountLabel || ''),
    订单类型: orderTypeLabel(orderTypeOf(order)),
    下单时间: safeText(order.orderedAt),
    店铺名称: safeText(order.shopName),
    商品摘要: safeText(order.items.map((item) => `${item.name} × ${item.quantity}`).join('\n')),
    商品件数: orderQuantity(order),
    计入总成本: countsTowardCost(order, costSettings) ? orderCost(order, costSettings) : 0,
    现金实付: order.actualPayment,
    京东E卡支付: order.eCardPayment || 0,
    购物金支付: order.fundPayment || 0,
    已退款金额: order.refundAmount || 0,
    商品总价: order.productTotal,
    运费: order.shipping,
    京豆抵扣: order.beanDeduction,
    红包抵扣: order.redPacketDeduction || 0,
    计入成本: isCancelled(order) ? '否（已取消）' : countsTowardCost(order, costSettings) ? '是' : isCardTopUpOrder(order) ? '否（购卡充值，消费时计入）' : '否',
    订单状态: safeText(order.status),
    支付方式: safeText(order.paymentMethod),
    成本口径: basisLabel,
  }))
  const itemRows = orders.flatMap((order) => allocateOrderCost(order, costSettings).map((item) => ({
    订单编号: safeText(order.id),
    下单时间: safeText(order.orderedAt),
    商品编号: safeText(item.productId),
    商品名称: safeText(item.name),
    数量: item.quantity,
    商品图片链接: safeText(item.imageUrl || ''),
    订单现金实付: order.actualPayment,
    订单计入成本: countsTowardCost(order, costSettings) ? orderCost(order, costSettings) : 0,
    均摊成本_估算: item.allocatedCost,
    分摊说明: '同单商品按件数均摊，仅作估算',
  })))

  const workbook = XLSX.utils.book_new()
  const orderSheet = XLSX.utils.json_to_sheet(orderRows)
  orderSheet['!cols'] = [{ wch: 18 }, { wch: 18 }, { wch: 12 }, { wch: 20 }, { wch: 30 }, { wch: 60 }, { wch: 10 }, { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 24 }, { wch: 12 }, { wch: 14 }, { wch: 32 }]
  const itemSheet = XLSX.utils.json_to_sheet(itemRows)
  itemSheet['!cols'] = [{ wch: 18 }, { wch: 20 }, { wch: 18 }, { wch: 60 }, { wch: 8 }, { wch: 42 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 36 }]
  XLSX.utils.book_append_sheet(workbook, orderSheet, '订单成本')
  XLSX.utils.book_append_sheet(workbook, itemSheet, '商品明细')
  XLSX.writeFile(workbook, `倒货成本清单-${new Date().toISOString().slice(0, 10)}.xlsx`)
}
