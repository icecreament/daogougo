import { JSDOM } from 'jsdom'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const loginCore = require(fileURLToPath(new URL('../../../jd-connector/jd-login-core.js', import.meta.url))) as {
  inspect: (document: Document) => { isLoginPage: boolean; status: string; message: string; src: string }
}
const plan = require(fileURLToPath(new URL('../../../jd-connector/jd-sync-plan.js', import.meta.url))) as {
  buildQrLoginUrl: () => string
}

function pageHtml(body: string, url = 'https://passport.jd.com/new/login.aspx') {
  return new JSDOM(`<!doctype html><html><head><title>京东-欢迎登录</title></head><body>${body}</body></html>`, { url, pretendToBeVisual: true }).window.document
}

describe('京东扫码登录状态识别', () => {
  it('识别官方二维码图片并返回绝对图片地址', () => {
    const result = loginCore.inspect(pageHtml('<div class="qrcode-img-warp"><img id="passport-main-qrcode-img" src="https://qr.m.jd.com/show?appid=133&size=147&t=1"></div>'))
    expect(result).toMatchObject({ isLoginPage: true, status: 'waiting' })
    expect(result.src).toContain('qr.m.jd.com/show')
  })

  it('隐藏的过期层不误报，显示后识别过期并自动换码', () => {
    const base = '<div id="J-qrcoderror" class="hide">二维码已过期</div><img id="passport-main-qrcode-img" src="https://qr.m.jd.com/show?t=2">'
    expect(loginCore.inspect(pageHtml(base)).status).toBe('waiting')
    expect(loginCore.inspect(pageHtml(base.replace(' class="hide"', ''))).status).toBe('expired')
  })

  it('识别扫码后待手机确认状态与密码表单空二维码加载中', () => {
    const scanned = pageHtml('<img id="passport-main-qrcode-img" src="https://qr.m.jd.com/show?t=3"><div>扫描成功，请在手机上确认登录</div>')
    expect(loginCore.inspect(scanned).status).toBe('scanned')
    const loading = pageHtml('<form class="login-form"><input id="loginname"><input id="nloginpwd"></form>')
    expect(loginCore.inspect(loading)).toMatchObject({ isLoginPage: true, status: 'loading' })
  })

  it('登录回跳固定到京东订单列表', () => {
    const url = new URL(plan.buildQrLoginUrl())
    expect(url.origin).toBe('https://passport.jd.com')
    expect(url.pathname).toBe('/new/login.aspx')
    expect(url.searchParams.get('ReturnUrl')).toBe('https://order.jd.com/center/list.action')
  })
})
