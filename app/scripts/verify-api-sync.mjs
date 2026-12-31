import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const distDir = path.join(appRoot, 'dist')
const prodConnector = path.resolve(appRoot, '../jd-connector')
const profile = path.join(appRoot, '.verification', `api-sync-profile-${Date.now()}`)
fs.mkdirSync(profile, { recursive: true })

let syncMode = 'normal' // normal | empty | login
const payFailAttempts = new Map()
const apiStats = {
  listCalls: 0,
  payCalls: 0,
  maxListInflight: 0,
  maxPayInflight: 0,
  missingH5st: 0,
  missingEidToken: 0,
}
let orderPageLoads = 0
let listInflight = 0
let payInflight = 0

const signerHtml = `<!doctype html><html><head><meta charset="utf-8"><title>我的订单</title></head><body><div id="app"></div><script>
window.SHA256 = (s) => 'sha256-' + String(s).length;
window.getJsToken = (cb) => { window.__tokenCalls = (window.__tokenCalls || 0) + 1; setTimeout(() => cb({ jsToken: 'eid-token-' + window.__tokenCalls, fp: 'fp-' + window.__tokenCalls }), 10); };
window.PSign = { sign: async (input) => { await new Promise((r) => setTimeout(r, 20)); return { h5st: 'h5st-' + input.functionId + '-' + input.t }; } };
</script></body></html>`

// 本地模拟签名页 + 前端静态产物服务器
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' }
let signerOrigin = ''
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1')
  if (u.hostname === '127.0.0.1' && u.pathname.startsWith('/center/list.action')) {
    if (req.headers['sec-fetch-dest'] === 'document') orderPageLoads += 1
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    if (syncMode === 'login') res.end('<html><head><title>京东-欢迎登录</title></head><body><form id="loginsubmit"></form></body></html>')
    else res.end(signerHtml)
    return
  }
  const rel = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname)
  const filePath = path.join(distDir, rel)
  if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(fs.readFileSync(path.join(distDir, 'index.html')))
    return
  }
  res.writeHead(200, { 'content-type': mime[path.extname(filePath)] || 'application/octet-stream' })
  res.end(fs.readFileSync(filePath))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const mockOrigin = `http://127.0.0.1:${server.address().port}`
signerOrigin = mockOrigin
const appUrl = `http://localhost:${server.address().port}/`

// 复制一份测试用扩展，仅把后台签名工作页地址替换为本地模拟页，不访问真实 order.jd.com
const connector = path.join(appRoot, '.verification', `test-api-connector-${server.address().port}`)
fs.mkdirSync(connector, { recursive: true })
for (const file of fs.readdirSync(prodConnector)) {
  if (file.endsWith('.js') || file.endsWith('.html')) fs.copyFileSync(path.join(prodConnector, file), path.join(connector, file))
}
const bgCode = fs.readFileSync(path.join(prodConnector, 'background.js'), 'utf8')
  .replaceAll('https://order.jd.com/center/list.action', `${mockOrigin}/center/list.action`)
  .replace('chrome.tabs.query({ url: "https://order.jd.com/*" })', `chrome.tabs.query({ url: "${mockOrigin}/*" })`)
  .replaceAll('/^https:\\/\\/(www\\.)?order\\.jd\\.com\\//', '/^https?:\\/\\/127\\.0\\.0\\.1:/')
  .replaceAll('/^https:\\/\\/order\\.jd\\.com\\//', '/^https?:\\/\\/127\\.0\\.0\\.1:/')
fs.writeFileSync(path.join(connector, 'background.js'), bgCode)
const planCode = fs.readFileSync(path.join(prodConnector, 'jd-sync-plan.js'), 'utf8')
  .replaceAll('https://order.jd.com/center/list.action', `${mockOrigin}/center/list.action`)
fs.writeFileSync(path.join(connector, 'jd-sync-plan.js'), planCode)
const manifest = JSON.parse(fs.readFileSync(path.join(prodConnector, 'manifest.json'), 'utf8'))
manifest.host_permissions.push(`${mockOrigin}/*`)
fs.writeFileSync(path.join(connector, 'manifest.json'), JSON.stringify(manifest, null, 2))

function makeApiOrder(i) {
  const orderId = String(38800000000000 + i)
  const takeout = i === 3
  return {
    orderId,
    parentId: '0',
    dateSubmit: `2026-12-${String(10 + (i % 15)).padStart(2, '0')} 10:00:00`,
    shipmentTypeName: takeout ? '同城速配' : '京东快递',
    shopInfo: { shopName: takeout ? '测试外卖门店' : '京东自营测试店' },
    itemPayInfo: { fistPrice: String(10 + i), shouldPay: 10 + i, price: 30 + i, paymentTypeName: '在线支付' },
    statusInfo: { orderStateName: '已完成' },
    itemDetail: { itemUrl: `//details.jd.com/normal/item.action?orderid=${orderId}&PassKey=PK${i}` },
    wareList: [{ productId: 100000 + i, name: `接口商品${i + 1}`, num: 1, imgPath: '//img10.360buyimg.com/n0/test.jpg' }],
  }
}

const edgePath = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const context = await chromium.launchPersistentContext(profile, {
  ...(fs.existsSync(edgePath) ? { executablePath: edgePath } : { channel: 'chromium' }),
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  viewport: { width: 1366, height: 900 },
  args: [`--disable-extensions-except=${connector}`, `--load-extension=${connector}`],
})

let dashboardPage
try {
  await context.route('https://api.m.jd.com/**', async (route) => {
    const req = route.request()
    const u = new URL(req.url())
    const fn = u.searchParams.get('functionId') || ''
    const rawBody = req.method() === 'POST' ? (new URLSearchParams(req.postData() || '').get('body') || '{}') : (u.searchParams.get('body') || '{}')
    let body = {}
    try { body = JSON.parse(rawBody) } catch { body = {} }

    if (!u.searchParams.get('h5st')) apiStats.missingH5st += 1
    if (!u.searchParams.get('x-api-eid-token')) apiStats.missingEidToken += 1

    const corsHeaders = {
      'access-control-allow-origin': req.headers()['origin'] || mockOrigin,
      'access-control-allow-credentials': 'true',
    }
    if (req.method() === 'OPTIONS') {
      return await route.fulfill({ status: 204, headers: { ...corsHeaders, 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': '*' } })
    }
    const respond = async (payload) => {
      await new Promise((r) => setTimeout(r, 100))
      await route.fulfill({ status: 200, headers: { ...corsHeaders, 'content-type': 'application/json; charset=utf-8' }, body: typeof payload === 'string' ? payload : JSON.stringify(payload) })
    }

    if (fn === 'pcorder_center_list') {
      listInflight += 1
      apiStats.listCalls += 1
      apiStats.maxListInflight = Math.max(apiStats.maxListInflight, listInflight)
      try {
        if (syncMode === 'slow') await new Promise((r) => setTimeout(r, 25000))
        if (String(body.s) !== '4096') return await respond({ data: { orderList: [], totalNum: 0 } })
        if (syncMode === 'login' || syncMode === 'api-login') return await route.fulfill({ status: 200, headers: { ...corsHeaders, 'content-type': 'text/html; charset=utf-8' }, body: '<html><head><title>京东-欢迎登录</title></head><body><form id="loginsubmit"></form></body></html>' })
        if (syncMode === 'empty') return await respond({ data: { orderList: [], totalNum: 0 } })
        const all = Array.from({ length: 25 }, (_, i) => makeApiOrder(i))
        const page = Number(body.page) || 1
        const slice = all.slice((page - 1) * 10, page * 10)
        return await respond({ code: '0', data: { orderList: slice, totalNum: 25 } })
      } finally {
        listInflight -= 1
      }
    }
    if (fn === 'pcorderop_getPayDetail') {
      payInflight += 1
      apiStats.payCalls += 1
      apiStats.maxPayInflight = Math.max(apiStats.maxPayInflight, payInflight)
      try {
        const oid = String(body.orderid || '')
        if (oid === String(38800000000005)) {
          const tries = (payFailAttempts.get(oid) || 0) + 1
          payFailAttempts.set(oid, tries)
          if (tries === 1) return await respond({ code: 'E1', message: '操作过于频繁，请稍后重试' })
        }
        if (oid === String(38800000000002)) return await respond([])
        return await respond([{ payType: 6, payMoney: 10 }, { payType: 4, payMoney: 3.5 }, { payType: 332, payMoney: 2 }, { payType: 333, payMoney: 1 }])
      } finally {
        payInflight -= 1
      }
    }
    return await respond({ data: { orderList: [], totalNum: 0 } })
  })

  dashboardPage = await context.newPage()
  await dashboardPage.goto(appUrl, { waitUntil: 'networkidle' })
  await dashboardPage.getByRole('button', { name: '数据同步', exact: true }).click()
  await dashboardPage.getByText('助手已连接').waitFor({ timeout: 15000 })
  await dashboardPage.getByText(/当前助手 0\.6\.1/).waitFor({ timeout: 5000 })

  const autoRefundBox = dashboardPage.getByRole('checkbox', { name: /同步完成后自动核对退款/ })
  if (await autoRefundBox.isChecked()) await autoRefundBox.uncheck()

  await dashboardPage.getByRole('button', { name: '一键同步京东订单' }).click()
  await dashboardPage.getByText(/同步完成：25 个订单（耗时/).waitFor({ timeout: 60000 })

  let stored = await dashboardPage.evaluate(() => JSON.parse(localStorage.getItem('daogougo.orders.v1') || '[]'))
  assert.equal(stored.length, 25, '应同步入库 25 笔订单')
  const byId = new Map(stored.map((o) => [o.id, o]))
  const o0 = byId.get('38800000000000')
  assert.equal(o0.actualPayment, 10)
  assert.equal(o0.eCardPayment, 3.5)
  assert.equal(o0.fundPayment, 3)
  assert.equal(o0.items[0].imageUrl, 'https://img10.360buyimg.com/n0/test.jpg')
  assert.equal(o0.detailUrl, 'https://details.jd.com/normal/item.action?orderid=38800000000000&PassKey=PK0')
  assert.equal(byId.get('38800000000003').orderType, 'takeout')
  assert.equal(byId.get('38800000000002').paymentRaw || '', '', '空支付明细数组不应生成 paymentRaw')
  assert.equal(byId.get('38800000000005').eCardPayment, 3.5, '首次限流失败的支付明细应在冷却后重试成功')
  assert.ok(payFailAttempts.get('38800000000005') >= 2, '未触发失败重试')

  assert.ok(apiStats.maxListInflight <= 2, `订单列表并发超限：${apiStats.maxListInflight}`)
  assert.ok(apiStats.maxPayInflight <= 2, `支付明细并发超限：${apiStats.maxPayInflight}`)
  assert.equal(apiStats.missingH5st, 0, '存在未携带 h5st 的接口请求')
  assert.equal(apiStats.missingEidToken, 0, '存在未携带 eid-token 的接口请求')
  assert.equal(orderPageLoads, 1, `后台签名页不应逐页跳转，实际文档加载次数：${orderPageLoads}`)

  // 场景 2：已打开的模拟订单页直接复用，且不关闭用户页签
  const userJdTab = await context.newPage()
  await userJdTab.goto(`${mockOrigin}/center/list.action?d=1`, { waitUntil: 'load' })
  const loadsBeforeSecond = orderPageLoads
  await dashboardPage.bringToFront()
  await dashboardPage.getByRole('button', { name: '一键同步京东订单' }).click()
  await dashboardPage.getByText(/同步完成：25 个订单（耗时/).last().waitFor({ timeout: 60000 })
  assert.equal(orderPageLoads, loadsBeforeSecond, '存在已打开订单页时不应再新开签名页')
  await dashboardPage.evaluate(() => {
    window.postMessage({ type: 'DAOGOU_ORDER_API', requestId: 'close-owned-only', calls: [], parallel: true, closeWorker: true }, window.location.origin)
  })
  await dashboardPage.waitForTimeout(800)
  assert.equal(userJdTab.isClosed(), false, '助手不得关闭用户自己打开的页签')

  // 场景 3：空结果不覆盖旧订单
  syncMode = 'empty'
  await dashboardPage.getByRole('button', { name: '一键同步京东订单' }).click()
  await dashboardPage.getByText('所选范围确实没有订单，原有成本数据未改动').first().waitFor({ timeout: 30000 })
  stored = await dashboardPage.evaluate(() => JSON.parse(localStorage.getItem('daogougo.orders.v1') || '[]'))
  assert.equal(stored.length, 25)

  // 场景 4A：预检即发现未登录 -> 几秒内明确报错，不创建任何工作标签页
  const workerTabsNow = () => context.pages().filter((p) => p !== userJdTab && p !== dashboardPage && p.url().startsWith(`${mockOrigin}/center/list.action`) && !p.isClosed()).length
  const preflightWorkerPagesBefore = context.pages().filter((p) => p.url().startsWith(`${mockOrigin}/center/list.action`)).length
  syncMode = 'login'
  const loginStart = Date.now()
  await dashboardPage.getByRole('button', { name: '一键同步京东订单' }).click()
  await dashboardPage.getByText(/同步失败：.*京东尚未登录或登录已失效/).first().waitFor({ timeout: 15000 })
  const loginElapsed = Date.now() - loginStart
  assert.ok(loginElapsed < 10000, `登录失效应快速失败，实际耗时 ${loginElapsed}ms`)
  await dashboardPage.waitForTimeout(600)
  assert.equal(context.pages().filter((p) => p.url().startsWith(`${mockOrigin}/center/list.action`)).length, preflightWorkerPagesBefore, '预检发现未登录时不应新建后台工作页')
  stored = await dashboardPage.evaluate(() => JSON.parse(localStorage.getItem('daogougo.orders.v1') || '[]'))
  assert.equal(stored.length, 25)

  // 场景 4B：预检通过但接口层返回登录页 -> 报错并自动关闭已打开的后台签名页
  syncMode = 'api-login'
  await dashboardPage.getByRole('button', { name: '一键同步京东订单' }).click()
  await dashboardPage.getByText(/同步失败：.*登录状态已失效/).first().waitFor({ timeout: 20000 })
  await dashboardPage.waitForFunction(() => true)
  await dashboardPage.waitForTimeout(1500)
  assert.equal(workerTabsNow(), 0, '接口层登录失效后不应残留后台签名标签页')
  stored = await dashboardPage.evaluate(() => JSON.parse(localStorage.getItem('daogougo.orders.v1') || '[]'))
  assert.equal(stored.length, 25)

  // 场景 5：请求长时间挂起 -> 手动「取消同步」立即恢复可点击，并清理后台标签页
  syncMode = 'slow'
  await dashboardPage.getByRole('button', { name: '一键同步京东订单' }).click()
  await dashboardPage.getByRole('button', { name: '取消同步' }).waitFor({ timeout: 10000 })
  await dashboardPage.waitForTimeout(1200)
  await dashboardPage.getByRole('button', { name: '取消同步' }).click()
  await dashboardPage.getByText(/已取消同步/).waitFor({ timeout: 3000 })
  await dashboardPage.getByRole('button', { name: '一键同步京东订单' }).waitFor({ state: 'visible', timeout: 5000 })
  await dashboardPage.waitForTimeout(1500)
  assert.equal(workerTabsNow(), 0, '手动取消后不应残留后台签名标签页')
  syncMode = 'normal'

  const tokenCalls = await userJdTab.evaluate(() => window.__tokenCalls || 0)
  console.log(JSON.stringify({
    ok: true,
    checks: [
      '真实加载 0.6.1 扩展与后台签名页',
      '纯接口读取 3 页 25 单且全程仅加载 1 次页面文档（无逐页跳转/滚动）',
      '支付明细限速批量读取与首次限流冷却重试成功',
      '列表与支付明细并发均 <= 2，h5st 与 eid-token 全部携带',
      '复用已打开订单页且不关闭该页签',
      '空结果保留原有 25 单',
      '预检发现未登录秒级报错且不新建标签页',
      '接口返回登录页报错并自动关闭后台签名页',
      '请求挂起时可手动取消并立即恢复、清理标签页',
    ],
    stats: { ...apiStats, getJsTokenCalls: tokenCalls },
  }, null, 2))
} catch (error) {
  console.error('当前页面状态：', (await dashboardPage?.locator('body').innerText().catch(() => '')).slice(-1200))
  console.error('API 统计：', JSON.stringify(apiStats), '签名页文档加载次数：', orderPageLoads)
  console.error('标签页：', context.pages().map((p) => p.url()))
  throw error
} finally {
  await context.close()
  server.close()
}
