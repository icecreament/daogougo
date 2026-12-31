import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const connector = path.resolve(appRoot, '../jd-connector')
const profile = path.join(appRoot, '.verification', `observe-qr-${Date.now()}`)
const context = await chromium.launchPersistentContext(profile, {
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${connector}`, `--load-extension=${connector}`],
})
const started = Date.now()
const events = []
const requests = []
const samples = []
try {
  context.on('request', (request) => {
    if (/passport\.jd\.com\/new\/login|qr\.m\.jd\.com\/(show|check)/.test(request.url())) requests.push({ t: Date.now() - started, type: request.resourceType(), url: request.url() })
  })
  const page = await context.newPage()
  await page.goto(process.env.BASE_URL || 'http://localhost:7100/', { waitUntil: 'networkidle' })
  await page.evaluate(() => {
    window.__qrEvents = []
    window.addEventListener('message', (event) => {
      if (event.data?.type === 'DAOGOU_JD_QR_EVENT') {
        const p = event.data.payload
        window.__qrEvents.push({ at: Date.now(), phase: p.phase, message: p.message, imageLength: p.qrImage?.length || 0, imageTail: p.qrImage?.slice(-40) || '' })
      }
    })
  })
  await page.locator('header').getByRole('button', { name: '扫码登录', exact: true }).click()
  for (let index = 0; index < 31; index += 1) {
    const loginPages = context.pages().filter((item) => item.url().includes('passport.jd.com'))
    for (const loginPage of loginPages) {
      try {
        samples.push(await loginPage.evaluate(() => {
          const img = document.querySelector('#passport-main-qrcode-img')
          const error = document.querySelector('#J-qrcoderror')
          const chain = []
          let node = error
          while (node && node !== document.body) {
            chain.push({ tag: node.tagName, cls: node.className, display: getComputedStyle(node).display, visibility: getComputedStyle(node).visibility })
            node = node.parentElement
          }
          return {
            url: location.href,
            ready: document.readyState,
            imgSrc: img?.src || '',
            imgComplete: img?.complete,
            errorClass: error?.className || '',
            errorChain: chain,
            textMatches: (document.body.innerText || '').match(/.{0,20}(二维码|扫描成功|过期|失效|刷新).{0,30}/g) || []
          }
        }))
      } catch (error) { samples.push({ error: error.message }) }
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  events.push(...await page.evaluate(() => window.__qrEvents))
  await page.getByRole('button', { name: '取消登录', exact: true }).click()
  const report = { events, requests, samples }
  fs.writeFileSync(path.join(appRoot, '.verification', 'live-qr-trace.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ events, requestSummary: requests.filter((item) => item.type === 'document' || item.resourceType === 'image').slice(0, 60), requestCounts: { documents: requests.filter((item) => item.type === 'document').length, images: requests.filter((item) => item.type === 'image').length, checks: requests.filter((item) => item.url.includes('/check')).length }, sampleSummary: samples.map((sample) => ({ url: sample.url, img: sample.imgSrc?.slice(-32), errorClass: sample.errorClass, texts: sample.textMatches?.slice(0, 3) })) }, null, 2))
} finally {
  await context.close()
}
