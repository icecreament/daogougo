import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const distDir = path.join(appRoot, 'dist')
const prodConnector = path.resolve(appRoot, '../jd-connector')
const profile = path.join(appRoot, '.verification', `multi-acc-e2e-${Date.now()}`)
fs.mkdirSync(profile, { recursive: true })

const KEY_A = 'PTKEY_ALICE_A'
const KEY_B = 'PTKEY_BOB_B'
const JAR_SENTINEL = 'JAR_BROWSER_SENTINEL_SHOULD_NOT_BE_SENT_BY_ACCOUNT_CALLS'
const PIN_A = 'alice_pin'
const PIN_B = 'bob_pin'

const A1 = '39100000000001'
const A2 = '39100000000002'
const A3 = '39100000000003'
const B1 = '39100000000011'
const B2 = '39100000000012'
const B3_CANCELLED = '39100000000013'
const A_EXTRAS = ['39100000000021', '39100000000022', '39100000000023', '39100000000024']
const B_EXTRAS = ['39100000000031', '39100000000032', '39100000000033', '39100000000034']
const isAOrderId = (oid) => new Set([A1, A2, A3, ...A_EXTRAS]).has(String(oid))

let accountBExpired = false
let includeExtraA = false
let syncPass = 1

const stats = {
  listCallsByKey: {}, payCallsByKey: {}, detailCallsByKey: {}, refundQueryByKey: {},
  violations: [], secondRunPayCalls: 0, secondRunDetailCalls: 0,
  maxConcurrentAccountsInList: 0, maxConcurrentAccountsInApi: 0, maxListInflightPerKey: {}, maxPayInflightPerKey: {},
  inFlightListKeys: new Set(), inFlightHttpCount: {}, maxConcurrentAccountsHttp: 0, inFlightListCount: {}, inFlightPayCount: {},
  missingH5st: 0, missingEid: 0,
  swProbeCookieByKey: {},
}

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' }

const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0ioAAAAASUVORK5CYII=', 'base64')

function signerHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><title>我的订单</title></head><body><div id="app"></div><script>
window.SHA256 = (s) => 'sha256-' + String(s).length;
window.getJsToken = (cb) => { setTimeout(() => cb({ jsToken: 'eid-' + Math.random().toString(36).slice(2), fp: 'fp-mock' }), 10); };
window.PSign = { sign: async (input) => { await new Promise((r) => setTimeout(r, 15)); return { h5st: 'h5st-' + input.functionId + '-' + input.t }; } };
</script></body></html>`
}

function makeApiOrder(origin, orderId, price, statusName = '已完成') {
  return {
    orderId,
    parentId: '0',
    dateSubmit: '2026-12-20 10:00:00',
    shipmentTypeName: '京东快递',
    shopInfo: { shopName: '测试自营店' },
    itemPayInfo: { fistPrice: String(price), shouldPay: price, price: price + 20, paymentTypeName: '在线支付' },
    statusInfo: { orderStateName: statusName },
    itemDetail: { itemUrl: `${origin}/detail?orderid=${orderId}` },
    wareList: [{ productId: Number(orderId.slice(-6)) + 100000, name: `商品${orderId.slice(-4)}`, num: 1, imgPath: '' }],
  }
}

function ordersForKey(origin, key) {
  if (key === KEY_A) {
    const list = [makeApiOrder(origin, A1, 100), makeApiOrder(origin, A2, 200), ...A_EXTRAS.map((id) => makeApiOrder(origin, id, 60))]
    if (includeExtraA) list.push(makeApiOrder(origin, A3, 80))
    return list
  }
  if (key === KEY_B) return [makeApiOrder(origin, B1, 300), makeApiOrder(origin, B2, 150), ...B_EXTRAS.map((id) => makeApiOrder(origin, id, 70)), makeApiOrder(origin, B3_CANCELLED, 0, '已取消')]
  return []
}

function extractPtKey(cookieHeader) {
  const m = String(cookieHeader || '').match(/(?:^|;\s*)pt_key=([^;]+)/)
  return m ? m[1] : ''
}

function decodeURIComponentSafe(s) {
  try { return decodeURIComponent(s) } catch { return s }
}

// Real local HTTP server: req.headers.cookie is the exact wire header (post-DNR, post-cookie-monster).
let mockOrigin = ''
const server = http.createServer((req, res) => {
  const u = new URL(req.url || '/', 'http://127.0.0.1')
  const cookieHeader = req.headers.cookie || ''
  const curKey = extractPtKey(cookieHeader) || 'none'
  const key = extractPtKey(cookieHeader)
  const isSentinel = key === JAR_SENTINEL
  if (u.pathname === '/api' || u.pathname === '/detail') {
    stats.inFlightHttpCount[curKey] = (stats.inFlightHttpCount[curKey] || 0) + 1
    const active = Object.entries(stats.inFlightHttpCount).filter(([k, v]) => (k === KEY_A || k === KEY_B) && v > 0).length
    stats.maxConcurrentAccountsHttp = Math.max(stats.maxConcurrentAccountsHttp, active)
    res.on('close', () => { stats.inFlightHttpCount[curKey] = Math.max(0, (stats.inFlightHttpCount[curKey] || 1) - 1) })
  }

  const json = (obj, status = 200) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
    res.end(typeof obj === 'string' ? obj : JSON.stringify(obj))
  }

  if (u.pathname === '/worker-home') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(signerHtml())
    return
  }

  if (u.pathname === '/center/list.action') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    if (!key || isSentinel) {
      res.end('<html><head><title>京东-欢迎登录</title></head><body><form id="loginsubmit"></form></body></html>')
    } else {
      res.end(signerHtml())
    }
    return
  }

  if (u.pathname === '/detail') {
    const oid = String(u.searchParams.get('orderid') || '')
    if (syncPass !== 2) stats.detailCallsByKey[key || 'none'] = (stats.detailCallsByKey[key || 'none'] || 0) + 1
    else stats.secondRunDetailCalls += 1
    const isA = isAOrderId(oid)
    if ((isA && key !== KEY_A) || (!isA && key !== KEY_B)) stats.violations.push(`详情页跨账号：${oid} 收到 pt_key=${key || '无'}`)
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    setTimeout(() => res.end('<html><body>商品总额：<span>¥120.00</span> 运费：¥6.00 付款时间：2026-12-20 10:01:00</body></html>'), 120)
    return
  }

  if (u.pathname === '/sw-probe') {
    stats.swProbeCookieByKey[u.searchParams.get('tag') || ''] = cookieHeader
    json({ ok: true, tag: u.searchParams.get('tag') })
    return
  }

  if (u.pathname === '/qr.png') {
    res.writeHead(200, { 'content-type': 'image/png' })
    res.end(tinyPng)
    return
  }

  if (u.pathname === '/api') {
    const fn = u.searchParams.get('functionId') || ''
    let rawBody = u.searchParams.get('body') || '{}'
    if (req.method === 'POST') {
      // collect form body synchronously via buffer
    }
    const handleBody = (bodyStr) => {
      try { rawBody = new URLSearchParams(bodyStr || '').get('body') || rawBody } catch { /* ignore */ }
      let body = {}
      try { body = JSON.parse(rawBody) } catch { body = {} }

      if (!u.searchParams.get('h5st')) stats.missingH5st += 1
      if (!u.searchParams.get('x-api-eid-token')) stats.missingEid += 1

      if (fn === 'pcorder_center_list') {
        const s = String(body.s || '4096')
        stats.listCallsByKey[key || 'none'] = (stats.listCallsByKey[key || 'none'] || 0) + 1
        stats.inFlightListKeys.add(key || 'none')
        stats.inFlightListCount[key || 'none'] = (stats.inFlightListCount[key || 'none'] || 0) + 1
        stats.maxListInflightPerKey[key || 'none'] = Math.max(stats.maxListInflightPerKey[key || 'none'] || 0, stats.inFlightListCount[key || 'none'])
        stats.maxConcurrentAccountsInList = Math.max(stats.maxConcurrentAccountsInList, [...stats.inFlightListKeys].filter(Boolean).length)
        const done = () => {
          stats.inFlightListCount[key || 'none'] -= 1
          if (stats.inFlightListCount[key || 'none'] <= 0) stats.inFlightListKeys.delete(key || 'none')
        }
        setTimeout(() => {
          try {
            if (isSentinel || !key) stats.violations.push(`列表接口收到非账号 Cookie（pt_key=${key || '空'}）`)
            if (s === '-1') { done(); json({ code: '0', data: { orderList: [], totalNum: 0 } }); return }
            if (key === KEY_B && accountBExpired) { done(); json({ code: 'E1', message: '请先登录' }); return }
            const list = ordersForKey(mockOrigin, key)
            const pageNum = Number(body.page) || 1
            const slice = pageNum === 1 ? list.slice(0, 2) : list.slice((pageNum - 1) * 2, pageNum * 2)
            done()
            json({ code: '0', data: { orderList: slice, totalNum: list.length } })
          } catch (e) { done(); json({ error: String(e) }, 500) }
        }, 150)
        return
      }

      if (fn === 'pcorderop_getPayDetail') {
        const oid = String(body.orderid || '')
        if (syncPass === 2) stats.secondRunPayCalls += 1
        else stats.payCallsByKey[key || 'none'] = (stats.payCallsByKey[key || 'none'] || 0) + 1
        stats.inFlightPayCount[key || 'none'] = (stats.inFlightPayCount[key || 'none'] || 0) + 1
        stats.maxPayInflightPerKey[key || 'none'] = Math.max(stats.maxPayInflightPerKey[key || 'none'] || 0, stats.inFlightPayCount[key || 'none'])
        setTimeout(() => {
          stats.inFlightPayCount[key || 'none'] -= 1
          const isAOrder = isAOrderId(oid)
          if ((isAOrder && key !== KEY_A) || (!isAOrder && key !== KEY_B)) stats.violations.push(`支付明细跨账号：订单 ${oid} 收到 pt_key=${key || '空'}`)
          if (oid === B3_CANCELLED) stats.violations.push('已取消订单不应请求支付明细接口')
          if (oid === A1) json([{ payType: 6, payMoney: 50 }, { payType: 4, payMoney: 50 }])
          else if (oid === A2 || oid === A3) json([{ payType: 6, payMoney: 100 }])
          else if (oid === B1) json([{ payType: 6, payMoney: 201 }, { payType: 4, payMoney: 99 }])
          else if (oid === B2) json([{ payType: 6, payMoney: 110 }, { payType: 4, payMoney: 40 }])
          else json([{ payType: 6, payMoney: 10 }])
        }, 120)
        return
      }

      if (fn === 'pcdetail_queryRefundOrderInfo') {
        const oid = String(body.orderId || '')
        stats.refundQueryByKey[key || 'none'] = (stats.refundQueryByKey[key || 'none'] || 0) + 1
        if (isAOrderId(oid) && key !== KEY_A) stats.violations.push(`退款查询跨账号：A订单 ${oid} 收到 pt_key=${key || '空'}`)
        if (!isAOrderId(oid) && key !== KEY_B) stats.violations.push(`退款查询跨账号：B订单 ${oid} 收到 pt_key=${key || '空'}`)
        if (oid === A1) json({ newRefundDetailList: [{ orderId: A1, payType: 6, payWay: '快捷', refundAmount: '30.00', refundStatus: 2 }] })
        else if (oid === B1) json({ newRefundDetailList: [{ orderId: B1, payType: 6, payWay: '快捷', refundAmount: '15.00', refundStatus: 2 }] })
        else json({ flag: true, newRefundDetailList: [] })
        return
      }

      if (fn === 'pcorderop_getOrderInfo') { json({ id: decodeURIComponentSafe(String(body.orderid || '')), parentId: '0', splitType: 0 }); return }
      if (fn === 'pcorder_center_recycle') { json({ code: '0', data: { orderList: [], totalNum: 0 } }); return }
      json({ code: '0', data: {} })
    }

    if (req.method === 'POST') {
      let raw = ''
      req.on('data', (c) => { raw += c })
      req.on('end', () => handleBody(raw))
    } else {
      handleBody('')
    }
    return
  }

  // Static app files (also reachable via http://localhost:<port>)
  const rel = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname)
  const filePath = path.join(distDir, rel)
  if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(200, { 'content-type': mime['.html'] })
    res.end(fs.readFileSync(path.join(distDir, 'index.html')))
    return
  }
  res.writeHead(200, { 'content-type': mime[path.extname(filePath)] || 'application/octet-stream' })
  res.end(fs.readFileSync(filePath))
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
mockOrigin = `http://127.0.0.1:${port}`
const appUrl = `http://localhost:${port}/`

// Build test copy of extension with domain mapping ONLY (business logic untouched).
const connector = path.join(appRoot, '.verification', `multi-acc-conn-${port}`)
fs.mkdirSync(connector, { recursive: true })
for (const file of fs.readdirSync(prodConnector)) {
  if (file.endsWith('.js') || file.endsWith('.html')) fs.copyFileSync(path.join(prodConnector, file), path.join(connector, file))
}
{
  let bg = fs.readFileSync(path.join(prodConnector, 'background.js'), 'utf8')
  bg = bg.replaceAll('https://order.jd.com/center/list.action', `${mockOrigin}/center/list.action`)
    .replaceAll('chrome.tabs.query({ url: "https://order.jd.com/*" })', `chrome.tabs.query({ url: "${mockOrigin}/*" })`)
    .replaceAll('/^https:\\/\\/(www\\.)?order\\.jd\\.com\\//', '/^https?:\\/\\/127\\.0\\.0\\.1:/')
    .replaceAll('/^https:\\/\\/order\\.jd\\.com\\//', '/^https?:\\/\\/127\\.0\\.0\\.1:/')
    .replaceAll('return /^https:\\/\\/(?:order|details)\\.(?:jd\\.com|yiyaojd\\.com)\\//.test(String(url || ""));', 'return /^https?:\\/\\/127\\.0\\.0\\.1:/.test(String(url || ""));')
    .replaceAll('fetch(`https://api.m.jd.com/api?${query}`, init)', 'fetch(`${location.origin}/api?${query}`, init)')
    .replace('return parsed.protocol === "https:" && (parsed.hostname === "jd.com" || parsed.hostname.endsWith(".jd.com"));', 'return parsed.hostname === "127.0.0.1" || (parsed.protocol === "https:" && (parsed.hostname === "jd.com" || parsed.hostname.endsWith(".jd.com")));')
  fs.writeFileSync(path.join(connector, 'background.js'), bg)

  const plan = fs.readFileSync(path.join(prodConnector, 'jd-sync-plan.js'), 'utf8').replaceAll('https://order.jd.com/center/list.action', `${mockOrigin}/center/list.action`)
  fs.writeFileSync(path.join(connector, 'jd-sync-plan.js'), plan)

  const mgrRaw = fs.readFileSync(path.join(prodConnector, 'jd-accounts-manager.js'), 'utf8')
  const mgr = mgrRaw
    .split('"https://www.jd.com/"').join(JSON.stringify(`${mockOrigin}/worker-home`))
    .replace(/function isOrderPageUrl\(url\) \{[^}]*\}/, `function isOrderPageUrl(url) { return String(url || "").indexOf(${JSON.stringify(mockOrigin)}) === 0; }`)
  fs.writeFileSync(path.join(connector, 'jd-accounts-manager.js'), mgr)

  const core = fs.readFileSync(path.join(prodConnector, 'jd-accounts-core.js'), 'utf8')
    .replace('requestDomains: ["jd.com"], ', '')
  fs.writeFileSync(path.join(connector, 'jd-accounts-core.js'), core)

  const manifest = JSON.parse(fs.readFileSync(path.join(prodConnector, 'manifest.json'), 'utf8'))
  manifest.host_permissions.push(`${mockOrigin}/*`, 'http://127.0.0.1/*')
  fs.writeFileSync(path.join(connector, 'manifest.json'), JSON.stringify(manifest, null, 2))
}

const edgePath = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const context = await chromium.launchPersistentContext(profile, {
  ...(fs.existsSync(edgePath) ? { executablePath: edgePath } : { channel: 'chromium' }),
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  viewport: { width: 1440, height: 1000 },
  args: [`--disable-extensions-except=${connector}`, `--load-extension=${connector}`],
})

let sw = null
for (let i = 0; i < 40 && !sw; i += 1) {
  sw = context.serviceWorkers()[0]
  if (!sw) await new Promise((r) => setTimeout(r, 200))
}
assert.ok(sw, '扩展后台 Service Worker 未启动')

// Only passport.jd.com login page HTML & QR image come from Playwright route (cookie checks all happen on real local HTTP server).
await context.route('https://passport.jd.com/**', async (route) => {
  await route.fulfill({
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    body: `<!doctype html><html><head><meta charset="utf-8"><title>京东登录</title></head><body>
      <div class="login-form"><form><input id="loginname" type="text"><button id="loginsubmit">登录</button></form></div>
      <div class="login-tab-r">扫码登录</div>
      <div class="qrcode-img-warp"><img id="passport-main-qrcode-img" src="https://qr.m.jd.com/show?appid=133&t=${Date.now()}" alt="qr"></div>
      <div id="J-qrcoderror"></div>
    </body></html>`,
  })
})
await context.route('https://qr.m.jd.com/**', async (route) => {
  await route.fulfill({ status: 200, headers: { 'content-type': 'image/png' }, body: tinyPng })
})
// myjd.jd.com HTML pages for refund list pages (assert their account-cookie isolation separately via /sw-probe on real wire)
await context.route('https://myjd.jd.com/**', async (route) => {
  await route.fulfill({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: '<html><head><meta charset="utf-8"></head><body><div>暂无售后记录</div></body></html>' })
})

const setBrowserAccount = async (key, pin) => {
  await sw.evaluate(async ({ key, pin }) => {
    for (const c of [{ name: 'pt_key', value: key }, { name: 'pt_pin', value: pin }, { name: 'pin', value: pin }]) {
      await chrome.cookies.set({ url: 'https://www.jd.com/', name: c.name, value: c.value, domain: '.jd.com', path: '/', secure: true, sameSite: 'no_restriction' })
    }
  }, { key, pin })
}

const setMockOriginJarCookie = async (key) => {
  await sw.evaluate(async ({ key, origin }) => {
    await chrome.cookies.set({ url: origin + '/', name: 'pt_key', value: key, path: '/' })
  }, { key, origin: mockOrigin })
}

const getBrowserJdCookies = async () => {
  return sw.evaluate(async () => {
    const all = await chrome.cookies.getAll({ domain: 'jd.com' })
    const pick = (n) => all.find((c) => c.name === n)?.value || ''
    return { ptKey: pick('pt_key'), ptPin: pick('pt_pin') }
  })
}

let page
try {
  page = await context.newPage()
  await page.goto(appUrl, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: '数据同步', exact: true }).click()
  await page.getByText('助手已连接').waitFor({ timeout: 15000 })
  await page.getByText(/当前助手 0\.6\.1/).waitFor({ timeout: 5000 })

  const autoRefundBox = page.getByRole('checkbox', { name: /同步完成后自动核对退款/ })
  if (await autoRefundBox.isChecked()) await autoRefundBox.uncheck()

  // 账号管理独立模块入口检查
  await page.getByRole('button', { name: '账号管理', exact: true }).click()
  await page.getByText('京东账号总数').waitFor({ timeout: 5000 })

  // 1. Capture browser account A and rename it
  await setBrowserAccount(KEY_A, PIN_A)
  await page.getByRole('button', { name: '添加当前浏览器账号' }).click()
  await page.getByText(PIN_A, { exact: true }).first().waitFor({ timeout: 15000 })

  await page.getByRole('button', { name: `修改 ${PIN_A} 备注` }).click()
  await page.getByRole('textbox', { name: '账号备注' }).fill('主号A')
  await page.getByRole('textbox', { name: '账号备注' }).press('Enter')
  await page.getByText('主号A', { exact: true }).first().waitFor({ timeout: 5000 })

  // 2. Add account B via QR (turn off auto-sync to keep test steps deterministic)
  await page.getByRole('button', { name: '扫码添加新账号' }).click()
  await page.getByAltText('京东官方登录二维码').waitFor({ timeout: 20000 })
  const autoSyncBox = page.getByRole('checkbox', { name: /添加成功后自动同步该账号订单/ })
  if (await autoSyncBox.isChecked()) await autoSyncBox.uncheck()

  // QR login page uses 127.0.0.1 cookie jar for verifyOrderSession (SW include fetch); set it to B temporarily.
  await setBrowserAccount(KEY_B, PIN_B)
  await setMockOriginJarCookie(KEY_B)
  const passportTab = context.pages().find((p) => p.url().includes('passport.jd.com/'))
  assert.ok(passportTab, '应已打开京东官方登录页标签')
  await passportTab.evaluate(() => {
    const div = document.createElement('div')
    div.textContent = '扫描成功，请在手机京东上确认登录'
    document.body.appendChild(div)
  })

  await page.getByText('账号添加成功').waitFor({ timeout: 20000 })
  const browserJarAfterQr = await getBrowserJdCookies()
  assert.equal(browserJarAfterQr.ptKey, KEY_A, '扫码添加 B 后 .jd.com 浏览器 Cookie 必须恢复为 A 的 pt_key')
  assert.equal(browserJarAfterQr.ptPin, PIN_A, '扫码添加 B 后 .jd.com 浏览器 pt_pin 必须恢复为 A')

  // Close dialog via 完成 button
  await page.getByRole('button', { name: '完成', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })

  // Set mock-origin browser jar pt_key to a unique sentinel: ANY account sync/refund call that accidentally leaks browser jar cookies will show this sentinel!
  await setMockOriginJarCookie(JAR_SENTINEL)

  // Page must never see raw cookie secrets
  const secretLeak = await page.evaluate(() => {
    const ls = JSON.stringify(localStorage)
    return ls.includes('PTKEY_') || document.documentElement.innerHTML.includes('PTKEY_')
  })
  assert.equal(secretLeak, false, '页面 localStorage 或 DOM 中绝不能出现账号 Cookie 密钥')

  // Verify SW HTML fetch isolation (withSwCookieContext) directly on real wire via DAOGOU_FETCH_REFUNDS with accountId
  await page.getByText(PIN_B, { exact: true }).first().waitFor({ timeout: 5000 })
  const listRes = await page.evaluate(() => new Promise((resolve) => {
    const onMsg = (e) => { if (e.data?.type === 'DAOGOU_ACCOUNTS_RESPONSE') { window.removeEventListener('message', onMsg); resolve(e.data.payload) } }
    window.addEventListener('message', onMsg)
    window.dispatchEvent(new CustomEvent('DAOGOU_BRIDGE_COMMAND', { detail: { type: 'DAOGOU_ACCOUNTS_COMMAND', action: 'list', requestId: 'lst-1' } }))
  }))
  const accA = listRes.accounts.find((a) => a.pin === PIN_A)
  const accB = listRes.accounts.find((a) => a.pin === PIN_B)
  assert.ok(accA && accB, '列表接口应返回 A 与 B 两个账号')
  assert.ok(!('cookieHeader' in accA) && !('cookies' in accA), '返回给页面的账号元信息不能含 Cookie')

  const probeResults = await page.evaluate(async ({ origin, idA, idB }) => {
    const call = (tag, accountId) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('probe timeout')), 30000)
      const onMsg = (e) => {
        if (e.data?.type !== 'DAOGOU_REFUND_RESULT') return
        clearTimeout(timer)
        window.removeEventListener('message', onMsg)
        resolve(e.data.payload)
      }
      window.addEventListener('message', onMsg)
      window.dispatchEvent(new CustomEvent('DAOGOU_BRIDGE_COMMAND', { detail: { type: 'DAOGOU_REFUND_FETCH', options: { urls: [`${origin}/sw-probe?tag=${tag}`], maxPagesPerPath: 1, accountId } } }))
    })
    return [await call('probeA', idA), await call('probeB', idB)]
  }, { origin: mockOrigin, idA: accA.id, idB: accB.id })
  assert.ok(probeResults.every((r) => r?.ok), 'SW HTML 隔离抓取应成功返回')
  assert.ok(stats.swProbeCookieByKey.probeA.includes(`pt_key=${KEY_A}`), `SW 账号 A 抓取收到 Cookie 不正确：${stats.swProbeCookieByKey.probeA}`)
  assert.ok(stats.swProbeCookieByKey.probeB.includes(`pt_key=${KEY_B}`), `SW 账号 B 抓取收到 Cookie 不正确：${stats.swProbeCookieByKey.probeB}`)

  // 账号管理模块搜索筛选与同步范围卡片跳转
  await page.getByLabel('搜索账号').fill('bob')
  await page.getByText(PIN_B, { exact: true }).first().waitFor({ timeout: 5000 })
  assert.ok(!(await page.locator('tbody').innerText()).includes('主号A'), '账号管理搜索 bob 时只应显示 B 账号')
  await page.getByLabel('搜索账号').fill('')

  // 3. Batch sync A + B (from SyncPanel with compact scope card)
  await page.getByRole('button', { name: '数据同步', exact: true }).click()
  await page.getByText('本次同步账号范围').waitFor({ timeout: 5000 })
  syncPass = 1
  await page.getByRole('button', { name: '一键同步京东订单' }).click()
  await page.getByText(/批量同步完成：2\/2 个账号成功/).first().waitFor({ timeout: 90000 })
  await page.waitForTimeout(1500)

  let stored = await page.evaluate(() => JSON.parse(localStorage.getItem('daogougo.orders.v1') || '[]'))
  let byId = new Map(stored.map((o) => [o.id, o]))
  for (const id of [A1, A2, B1, B2, B3_CANCELLED]) assert.ok(byId.has(id), `批量同步后缺少订单 ${id}`)
  assert.equal(byId.get(A1).accountId, accA.id)
  assert.equal(byId.get(B1).accountId, accB.id)
  assert.equal(byId.get(A1).accountLabel, '主号A')
  assert.equal(byId.get(B1).accountLabel, PIN_B)
  assert.equal(byId.get(A1).eCardPayment, 50)
  assert.equal(byId.get(B1).eCardPayment, 99)
  assert.equal(byId.get(A1).productTotal, 120)
  assert.equal(byId.get(B1).productTotal, 120)
  assert.equal(stats.violations.length, 0, `首次批量同步发现 Cookie 串号或泄露浏览器 Cookie：${stats.violations.join(' | ')}`)
  assert.ok((stats.maxListInflightPerKey[KEY_A] || 0) <= 2, `A 列表并发超限：${stats.maxListInflightPerKey[KEY_A]}`)
  assert.ok((stats.maxListInflightPerKey[KEY_B] || 0) <= 2, `B 列表并发超限：${stats.maxListInflightPerKey[KEY_B]}`)
  assert.ok((stats.maxPayInflightPerKey[KEY_A] || 0) <= 2, `A 支付明细并发超限：${stats.maxPayInflightPerKey[KEY_A]}`)
  assert.ok((stats.maxPayInflightPerKey[KEY_B] || 0) <= 2, `B 支付明细并发超限：${stats.maxPayInflightPerKey[KEY_B]}`)
  assert.ok(stats.maxConcurrentAccountsHttp >= 2, `两账号请求应出现并行重叠，实际 ${stats.maxConcurrentAccountsHttp}`)
  assert.equal(stats.missingH5st, 0, '存在未带 h5st 的请求')
  assert.equal(stats.missingEid, 0, '存在未带 eid-token 的请求')
  // Extension-owned account worker tabs must be closed after idle (no leftover orphan tabs on 127.0.0.1 besides passport)
  await page.waitForTimeout(300)

  // 4. Incremental second sync -> 0 pay/detail network calls
  syncPass = 2
  await page.getByRole('button', { name: '一键同步京东订单' }).click()
  await page.getByText(/批量同步完成：2\/2 个账号成功/).last().waitFor({ timeout: 60000 })
  await page.waitForTimeout(1500)
  assert.equal(stats.secondRunPayCalls, 0, `二次增量同步不应请求支付明细接口，实际 ${stats.secondRunPayCalls} 次`)
  assert.equal(stats.secondRunDetailCalls, 0, `二次增量同步不应请求详情页，实际 ${stats.secondRunDetailCalls} 次`)
  stored = await page.evaluate(() => JSON.parse(localStorage.getItem('daogougo.orders.v1') || '[]'))
  byId = new Map(stored.map((o) => [o.id, o]))
  assert.equal(byId.get(A1).eCardPayment, 50)
  assert.equal(byId.get(B1).eCardPayment, 99)

  // 5. Partial failure isolation (B login expired, A gets extra order)
  accountBExpired = true
  includeExtraA = true
  syncPass = 3
  await page.getByRole('button', { name: '一键同步京东订单' }).click()
  await page.getByText(/批量同步完成：1\/2 个账号成功/).first().waitFor({ timeout: 90000 })
  await page.waitForTimeout(1500)
  stored = await page.evaluate(() => JSON.parse(localStorage.getItem('daogougo.orders.v1') || '[]'))
  byId = new Map(stored.map((o) => [o.id, o]))
  assert.ok(byId.has(A3), 'A 新增订单应在部分失败批次中正常入库')
  assert.ok(byId.has(B1), 'B 掉登录后其历史订单不得被清空')
  await page.getByRole('button', { name: '账号管理', exact: true }).click()
  await page.getByText('登录过期', { exact: true }).first().waitFor({ timeout: 5000 })
  accountBExpired = false

  // 6. Per-account refund reconciliation via UI
  await page.getByRole('button', { name: '订单成本', exact: true }).click()
  await page.getByRole('button', { name: '自动核对退款', exact: true }).click()
  await page.getByText(/按账号独立核对完成/).first().waitFor({ timeout: 120000 })
  await page.waitForTimeout(500)
  stored = await page.evaluate(() => JSON.parse(localStorage.getItem('daogougo.orders.v1') || '[]'))
  byId = new Map(stored.map((o) => [o.id, o]))
  assert.equal(byId.get(A1).refundAmount, 30, 'A1 应按 A 账号官方接口查到 30 元退款')
  assert.equal(byId.get(B1).refundAmount, 15, 'B1 应按 B 账号官方接口查到 15 元退款')
  assert.equal(stats.violations.length, 0, `出现 Cookie 串号/泄露：${stats.violations.join(' | ')}`)

  // Filter by account A
  await page.getByLabel('筛选所属账号').selectOption(accA.id)
  await page.waitForTimeout(300)
  const visibleText = await page.locator('tbody').innerText()
  assert.ok(visibleText.includes(A1), '筛选账号 A 后应显示 A1')
  assert.ok(!visibleText.includes(B1), '筛选账号 A 后不应显示 B1')

  // Overview per-account summary
  await page.getByRole('button', { name: '成本总览', exact: true }).click()
  await page.getByText('分账号成本汇总').waitFor({ timeout: 5000 })
  const summaryText = await page.getByLabel('分账号成本').innerText()
  assert.ok(summaryText.includes('主号A') && summaryText.includes(PIN_B), '总览分账号成本应包含两个账号')

  // Browser default .jd.com session must STILL be A after all worker tabs closed
  const finalJar = await getBrowserJdCookies()
  assert.equal(finalJar.ptKey, KEY_A, '全部批量同步与退款核对后，浏览器默认 .jd.com 登录态仍必须是 A')

  // Check worker tabs are closed (no leftover about:blank/127.0.0.1 worker pages except user/app)
  const leftoverWorkerTabs = context.pages().filter((p) => p.url().startsWith(mockOrigin)).length
  assert.equal(leftoverWorkerTabs, 0, `同步与退款完成后不应残留后台工作页，实际剩余 ${leftoverWorkerTabs}`)

  console.log(JSON.stringify({
    ok: true,
    checks: [
      '收录当前浏览器账号 A 并通过 UI 修改备注为「主号A」',
      '扫码添加账号 B 自动恢复浏览器原 .jd.com Cookie 快照（浏览器仍为 A），且 Cookie 密钥零泄露到页面',
      '后台 Service Worker 售后 HTML 抓取按 accountId 隔离 Cookie（真实 HTTP 服务器线上收到 A/B 各自 Cookie）',
      '双账号批量同步成功（订单按各自 accountId/accountLabel 归属且 E卡/详情金额正确）',
      `两账号请求真实并行重叠（maxConcurrentAccountsHttp=${stats.maxConcurrentAccountsHttp}），每账号列表/支付明细并发均 <=2，h5st/eid 全携带`,
      `二次增量同步跳过全部已缓存支付明细与详情页请求（payCalls=${stats.secondRunPayCalls}, detailCalls=${stats.secondRunDetailCalls}）且金额保留`,
      '单账号 B 登录过期不阻塞 A 同步，B 历史订单不丢，UI 标记登录过期',
      '自动核对退款按各账号独立 Cookie 查询官方退款接口（A1 退 30、B1 退 15，零跨号零浏览器默认 Cookie 泄漏）',
      '按账号筛选与总览分账号成本汇总正常，后台工作标签页全部自动关闭',
      '浏览器默认 .jd.com 京东登录态全程保持为 A 未被覆盖',
    ],
    stats: {
      maxConcurrentAccountsHttp: stats.maxConcurrentAccountsHttp,
      maxListInflightPerKey: stats.maxListInflightPerKey,
      maxPayInflightPerKey: stats.maxPayInflightPerKey,
      secondRunPayCalls: stats.secondRunPayCalls,
      secondRunDetailCalls: stats.secondRunDetailCalls,
    },
  }, null, 2))
} catch (error) {
  console.error('测试失败：', error)
  console.error('当前标签页：', context.pages().map((p) => p.url()))
  for (const p of context.pages()) {
    if (p.url().startsWith(appUrl)) console.error('页面状态摘要：', (await p.locator('body').innerText().catch(() => '')).slice(-1800))
  }
  console.error('违规记录：', JSON.stringify(stats.violations, null, 2))
  try {
    const diags = await sw.evaluate(async () => { const s = await chrome.storage.session.get('diagnostics'); return (s.diagnostics || []).slice(-25) })
    console.error('扩展诊断：', JSON.stringify(diags, null, 2))
  } catch (e) { console.error('diag err', e) }
  process.exitCode = 1
} finally {
  await context.close()
  server.close()
  try { fs.rmSync(profile, { recursive: true, force: true }) } catch { /* ignore */ }
  try { fs.rmSync(connector, { recursive: true, force: true }) } catch { /* ignore */ }
}
