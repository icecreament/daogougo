import type { Order } from '@/types/order'

const baseDemoOrders: Order[] = [
  {
    id: '298417263901', parentId: '', orderType: 'normal' as const, shopName: '京东自营旗舰店', actualPayment: 3299,
    productTotal: 3499, shipping: 0, beanDeduction: 20, paymentMethod: '微信支付',
    paymentTime: '2026-12-26 10:18:22', orderedAt: '2026-12-26 10:16:08', status: '已完成',
    detailStatus: '成功', source: 'demo', updatedAt: '2026-12-28T09:30:00.000Z',
    items: [{ productId: '100084728821', name: '索尼 WH-1000XM5 无线降噪耳机 黑色', quantity: 1 }],
  },
  {
    id: '298390114762', parentId: '', orderType: 'normal' as const, shopName: 'Apple 产品京东自营旗舰店', actualPayment: 5799,
    productTotal: 5999, shipping: 0, beanDeduction: 0, paymentMethod: '在线支付',
    paymentTime: '2026-12-19 21:03:17', orderedAt: '2026-12-19 20:58:41', status: '等待收货',
    detailStatus: '成功', source: 'demo', updatedAt: '2026-12-28T09:30:00.000Z',
    items: [{ productId: '100142879320', name: 'Apple iPad Air 11 英寸 128G 无线局域网版', quantity: 1 }],
  },
  {
    id: '298201774516', parentId: '', orderType: 'normal' as const, shopName: '小米京东自营旗舰店', actualPayment: 1038,
    productTotal: 1098, shipping: 0, beanDeduction: 10, paymentMethod: '白条支付',
    paymentTime: '2026-12-08 12:31:09', orderedAt: '2026-12-08 12:29:55', status: '已完成',
    detailStatus: '成功', source: 'demo', updatedAt: '2026-12-28T09:30:00.000Z',
    items: [
      { productId: '100061860155', name: '小米手环 10 标准版 黑色', quantity: 2 },
      { productId: '100039184211', name: '小米充电宝 10000mAh 22.5W', quantity: 4 },
    ],
  },
  {
    id: '297886420193', parentId: '', orderType: 'normal' as const, shopName: '任天堂 Switch 京东自营店', actualPayment: 2099,
    productTotal: 2199, shipping: 0, beanDeduction: 0, paymentMethod: '微信支付',
    paymentTime: '2026-11-21 08:12:36', orderedAt: '2026-11-21 08:10:02', status: '已完成',
    detailStatus: '成功', source: 'demo', updatedAt: '2026-12-28T09:30:00.000Z',
    items: [{ productId: '100052714983', name: 'Nintendo Switch OLED 游戏机 白色', quantity: 1 }],
  },
  {
    id: '297501883624', parentId: '', orderType: 'normal' as const, shopName: '罗技外设京东自营旗舰店', actualPayment: 1467,
    productTotal: 1536, shipping: 0, beanDeduction: 0, paymentMethod: '银行卡支付',
    paymentTime: '2026-11-03 16:42:11', orderedAt: '2026-11-03 16:40:29', status: '已完成',
    detailStatus: '成功', source: 'demo', updatedAt: '2026-12-28T09:30:00.000Z',
    items: [
      { productId: '100006017825', name: '罗技 MX Master 3S 无线鼠标', quantity: 2 },
      { productId: '100028941775', name: '罗技 K855 无线机械键盘', quantity: 1 },
    ],
  },
  {
    id: '297100638452', parentId: '', orderType: 'normal' as const, shopName: '戴森京东自营官方旗舰店', actualPayment: 2490,
    productTotal: 2590, shipping: 0, beanDeduction: 0, paymentMethod: '在线支付',
    paymentTime: '2026-10-18 11:23:58', orderedAt: '2026-10-18 11:20:17', status: '已完成',
    detailStatus: '成功', source: 'demo', updatedAt: '2026-12-28T09:30:00.000Z',
    items: [{ productId: '100017286341', name: '戴森 V12 Detect Slim 无线吸尘器', quantity: 1 }],
  },
  {
    id: '296882410735', parentId: '', orderType: 'normal' as const, shopName: '华为京东自营官方旗舰店', actualPayment: 4588,
    productTotal: 4699, shipping: 0, beanDeduction: 11, paymentMethod: '微信支付',
    paymentTime: '2026-10-02 09:05:44', orderedAt: '2026-10-02 09:01:03', status: '已完成',
    detailStatus: '成功', source: 'demo', updatedAt: '2026-12-28T09:30:00.000Z',
    items: [{ productId: '100101336209', name: '华为 MatePad Pro 12.2 英寸 12G+256G', quantity: 1 }],
  },
  {
    id: '296271950184', parentId: '', orderType: 'normal' as const, shopName: '联想京东自营旗舰店', actualPayment: 6299,
    productTotal: 6499, shipping: 0, beanDeduction: 0, paymentMethod: '白条支付',
    paymentTime: '2026-09-15 19:36:40', orderedAt: '2026-09-15 19:30:12', status: '已完成',
    detailStatus: '成功', source: 'demo', updatedAt: '2026-12-28T09:30:00.000Z',
    items: [{ productId: '100088215731', name: '联想小新 Pro 14 高性能轻薄本', quantity: 1 }],
  },
  {
    id: '295940627183', parentId: '', orderType: 'normal' as const, shopName: '飞利浦京东自营旗舰店', actualPayment: 1617,
    productTotal: 1698, shipping: 0, beanDeduction: 0, paymentMethod: '在线支付',
    paymentTime: '2026-09-02 14:20:09', orderedAt: '2026-09-02 14:17:36', status: '已取消',
    detailStatus: '成功', source: 'demo', updatedAt: '2026-12-28T09:30:00.000Z',
    items: [{ productId: '100024483901', name: '飞利浦 蜂巢 9 系电动剃须刀', quantity: 2 }],
  },
  {
    id: '295301468820', parentId: '', orderType: 'normal' as const, shopName: '大疆京东自营旗舰店', actualPayment: 4788,
    productTotal: 4788, shipping: 0, beanDeduction: 0, paymentMethod: '微信支付',
    paymentTime: '2026-08-19 20:15:26', orderedAt: '2026-08-19 20:11:54', status: '已完成',
    detailStatus: '成功', source: 'demo', updatedAt: '2026-12-28T09:30:00.000Z',
    items: [{ productId: '100064182031', name: '大疆 DJI Mini 4 Pro 畅飞套装', quantity: 1 }],
  },
  {
    id: '294887120654', parentId: '', orderType: 'normal' as const, shopName: '索尼京东自营官方旗舰店', actualPayment: 7598,
    productTotal: 7798, shipping: 0, beanDeduction: 0, paymentMethod: '银行卡支付',
    paymentTime: '2026-08-03 10:42:18', orderedAt: '2026-08-03 10:37:22', status: '已完成',
    detailStatus: '成功', source: 'demo', updatedAt: '2026-12-28T09:30:00.000Z',
    items: [
      { productId: '100029348810', name: '索尼 Alpha 7C II 全画幅微单相机 单机身', quantity: 1 },
      { productId: '100003822174', name: '索尼 SF-G 系列 TOUGH 存储卡 128G', quantity: 2 },
    ],
  },
  {
    id: '294201773815', parentId: '', orderType: 'normal' as const, shopName: '科沃斯京东自营旗舰店', actualPayment: 3299,
    productTotal: 3599, shipping: 0, beanDeduction: 0, paymentMethod: '在线支付',
    paymentTime: '2026-07-11 18:09:31', orderedAt: '2026-07-11 18:03:27', status: '已完成',
    detailStatus: '成功', source: 'demo', updatedAt: '2026-12-28T09:30:00.000Z',
    items: [{ productId: '100056901887', name: '科沃斯 T50 PRO 扫拖一体机', quantity: 1 }],
  },
]

const extraDemoOrders: Order[] = [
  {
    id: '298530112889', parentId: '', orderType: 'takeout', shopName: '麦当劳麦乐送(望京店)', actualPayment: 56.5,
    productTotal: 68, shipping: 6, beanDeduction: 0, paymentMethod: '微信支付',
    paymentTime: '2026-12-28 12:05:10', orderedAt: '2026-12-28 12:02:45', status: '已完成',
    detailStatus: '成功', source: 'demo', updatedAt: '2026-12-28T09:30:00.000Z',
    items: [{ productId: '', name: '板烧鸡腿堡套餐 + 麦辣鸡翅', quantity: 1, productUrl: 'https://ms.jd.com/' }],
  },
  {
    id: '298519887702', parentId: '', orderType: 'takeout', shopName: '瑞幸咖啡(银河SOHO店)', actualPayment: 19.9,
    productTotal: 32, shipping: 0, beanDeduction: 0, paymentMethod: '京东支付',
    paymentTime: '2026-12-27 09:14:20', orderedAt: '2026-12-27 09:12:03', status: '已完成',
    detailStatus: '成功', source: 'demo', updatedAt: '2026-12-28T09:30:00.000Z',
    items: [{ productId: '', name: '生椰拿铁（大杯）', quantity: 1 }],
  },
]

export const demoOrders: Order[] = [...extraDemoOrders, ...baseDemoOrders]
