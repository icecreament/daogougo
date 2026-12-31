import { AlertCircle, Check, CheckCircle2, Chrome, CloudDownload, Download, FileUp, LoaderCircle, LockKeyhole, QrCode, ReceiptText, RefreshCw, ShieldCheck, XCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import type { SyncOptions, SyncState } from '@/types/order'
import type { RefundCheckViewState } from '@/components/OrdersView'

interface SyncPanelProps {
  installed: boolean
  state: SyncState
  options: SyncOptions
  onOptions: (options: SyncOptions) => void
  onStart: () => void
  onCancelSync: () => void
  onSetup: () => void
  onImport: () => void
  onDownloadDiagnostics: () => void
  onQrLogin: () => void
  refundState: RefundCheckViewState
  onCancelRefund: () => void
  accountsPanel?: ReactNode
  startDisabledExtra?: boolean
  startScopeHint?: string
  extensionVersion?: string
}

function isBefore061(version?: string) {
  if (!version || version === '0.0.0') return false
  const [major = 0, minor = 0, patch = 0] = version.split('.').map(Number)
  return major === 0 && (minor < 6 || (minor === 6 && patch < 1))
}

export function SyncPanel({ installed, state, options, onOptions, onStart, onCancelSync, onSetup, onImport, onDownloadDiagnostics, onQrLogin, refundState, onCancelRefund, accountsPanel, startDisabledExtra, startScopeHint, extensionVersion }: SyncPanelProps) {
  const needReload061 = installed && isBefore061(extensionVersion)
  const running = state.phase === 'starting' || state.phase === 'running'
  return (
    <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
      <section className="rounded-xl border border-[#e0e5df] bg-[#fbfcf9] p-5 md:p-7">
        <div className="flex flex-col justify-between gap-4 border-b border-[#e4e8e3] pb-6 sm:flex-row sm:items-start">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-display text-lg font-bold text-[#26322c]">京东订单同步</h2>
              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium ${installed ? 'bg-[#e6f1e9] text-[#2e6a48]' : 'bg-[#f0f1ee] text-[#737d77]'}`}>
                <span className={`size-1.5 rounded-full ${installed ? 'bg-[#4b9268]' : 'bg-[#9ca49f]'}`} />
                {installed ? '助手已连接' : '助手未连接'}
              </span>
            </div>
            <p className="mt-2 max-w-lg text-sm leading-6 text-[#78847d]">通过京东官方接口读取订单，支持多账号独立登录态与批量合并计算成本，无需手动打开京东页签。</p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-1">
            <button type="button" onClick={onDownloadDiagnostics} className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-left text-xs font-medium text-[#68766d] hover:bg-[#edf2ed]"><Download size={14} />下载诊断</button>
            <button type="button" onClick={onSetup} className="min-h-11 cursor-pointer rounded-lg px-3 text-left text-sm font-medium text-[#3a6a53] hover:bg-[#edf2ed] sm:text-right">安装与连接帮助</button>
          </div>
        </div>

        {accountsPanel}

        <div className="mt-6 grid gap-5 sm:grid-cols-2">
          <label className="block text-sm font-medium text-[#46534c]">
            订单时间范围
            <select value={options.dateMode} disabled={running} onChange={(event) => onOptions({ ...options, dateMode: event.target.value as SyncOptions['dateMode'] })} className="mt-2 min-h-11 w-full cursor-pointer rounded-lg border border-[#d9dfd8] bg-white px-3 text-sm text-[#354139] outline-none focus:border-[#59816b] focus:ring-2 focus:ring-[#dce9df] disabled:opacity-60">
              <option value="recent3m">近三个月订单</option>
              <option value="currentYear">今年内订单</option>
              <option value="all">全部历史订单</option>
            </select>
          </label>
          <label className="block text-sm font-medium text-[#46534c]">
            订单状态
            <select value={options.status} disabled={running} onChange={(event) => onOptions({ ...options, status: event.target.value })} className="mt-2 min-h-11 w-full cursor-pointer rounded-lg border border-[#d9dfd8] bg-white px-3 text-sm text-[#354139] outline-none focus:border-[#59816b] focus:ring-2 focus:ring-[#dce9df] disabled:opacity-60">
              <option value="4096">全部状态</option>
              <option value="1024">已完成</option>
              <option value="128">等待收货</option>
              <option value="-1">已取消</option>
            </select>
          </label>
        </div>

        <label className={`mt-5 flex min-h-14 items-start gap-3 rounded-lg border border-[#e1e6e0] p-4 ${running ? 'opacity-60' : 'cursor-pointer hover:bg-[#f5f7f3]'}`}>
          <input type="checkbox" checked={options.includeDetails} disabled={running} onChange={(event) => onOptions({ ...options, includeDetails: event.target.checked })} className="mt-1 size-4 accent-[#315c4b]" />
          <span>
            <span className="block text-sm font-medium text-[#3c4941]">补充运费与商品总额（详情页）</span>
            <span className="mt-1 block text-xs leading-5 text-[#87918b]">E卡、购物金、京豆、红包抵扣默认已通过接口读取，无需勾选。勾选此项会额外请求尚未补过的订单详情页补齐运费和商品总额（已补过的自动跳过）。</span>
          </span>
        </label>

        <label className={`mt-3 flex min-h-14 items-start gap-3 rounded-lg border border-[#e1e6e0] p-4 ${running ? 'opacity-60' : 'cursor-pointer hover:bg-[#f5f7f3]'}`}>
          <input type="checkbox" checked={options.autoCheckRefunds !== false} disabled={running} onChange={(event) => onOptions({ ...options, autoCheckRefunds: event.target.checked })} className="mt-1 size-4 accent-[#315c4b]" />
          <span>
            <span className="block text-sm font-medium text-[#3c4941]">同步完成后自动核对退款</span>
            <span className="mt-1 block text-xs leading-5 text-[#87918b]">订单同步完自动按各账号独立登录态依次读取官方售后记录和退款明细，扣除真实退款（含拆分子单退款归并、剔除不退补贴），直接算出真实成本。</span>
          </span>
        </label>

        {(state.phase !== 'idle' || state.message.startsWith('已取消同步')) && (
          <div className={`mt-5 rounded-lg border p-4 ${state.phase === 'error' ? 'border-[#efcfc4] bg-[#fff4ef]' : state.phase === 'done' ? 'border-[#cfe1d4] bg-[#eef6ef]' : 'border-[#dce3dd] bg-[#f3f6f2]'}`} role="status" aria-live="polite">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                {running ? <LoaderCircle size={19} className="mt-0.5 shrink-0 animate-spin text-[#486d59]" /> : state.phase === 'done' ? <CheckCircle2 size={19} className="mt-0.5 shrink-0 text-[#3f7b57]" /> : state.phase === 'error' ? <AlertCircle size={19} className="mt-0.5 shrink-0 text-[#b65d3d]" /> : <Check size={19} />}
                <div>
                  <p className="text-sm font-medium text-[#3c4941]">{state.message}</p>
                  {running && <p className="mt-1 text-xs text-[#7e8982]">{state.accountsTotal ? `批量进度 ${state.accountsDone || 0}/${state.accountsTotal} 个账号 · ` : ''}已累计读取 {state.count} 个订单；已完成账号的订单会先落库保存。</p>}
                </div>
              </div>
              {running && (
                <button type="button" onClick={onCancelSync} className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[#d8ded7] bg-white px-3 py-1.5 text-xs font-medium text-[#5f6d64] hover:bg-[#f0f3ef]"><XCircle size={14} />取消同步</button>
              )}
            </div>
            {state.accountResults && state.accountResults.length > 0 && (
              <ul className="mt-3 space-y-1.5 border-t border-[#e3e8e3] pt-3 text-xs">
                {state.accountResults.map((item) => (
                  <li key={item.accountId} className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[#3d4b43]">{item.label}</span>
                    <span className={item.status === 'ok' ? 'text-[#2e6a48]' : 'text-[#a6462c]'}>
                      {item.status === 'ok' ? `成功 ${item.count} 笔` : item.status === 'login-expired' ? '登录过期（需重新扫码添加）' : `失败：${item.message}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {refundState.phase !== 'idle' && (
          <div className={`mt-3 rounded-lg border p-4 ${refundState.phase === 'error' ? 'border-[#efcfc4] bg-[#fff4ef]' : refundState.phase === 'done' ? 'border-[#cfe1d4] bg-[#eef6ef]' : 'border-[#dce3dd] bg-[#f3f7f3]'}`} role="status" aria-live="polite">
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="inline-flex items-center gap-2 font-medium text-[#3c4941]">
                {refundState.phase === 'running' ? <LoaderCircle size={15} className="animate-spin text-[#486d59]" /> : <ReceiptText size={15} className="text-[#486d59]" />}
                {refundState.message}
              </span>
              {refundState.phase === 'running' && (
                <button type="button" onClick={onCancelRefund} className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-2 py-1 text-xs text-[#6b7770] hover:bg-[#e5ece6]"><XCircle size={14} />取消</button>
              )}
            </div>
            {refundState.phase === 'running' && refundState.total > 0 && (
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#dde6de]">
                <div className="h-full rounded-full bg-[#4b8a64] transition-all duration-300" style={{ width: `${Math.min(100, Math.round((refundState.done / refundState.total) * 100))}%` }} />
              </div>
            )}
          </div>
        )}

        {startScopeHint && <p className="mt-5 text-xs font-medium text-[#5c6b62]">{startScopeHint}</p>}
        <div className={`${startScopeHint ? 'mt-2' : 'mt-6'} flex flex-col gap-3 sm:flex-row`}>
          <button type="button" onClick={onQrLogin} className="inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-lg border border-[#cdd9d0] bg-[#eef5ef] px-4 text-sm font-semibold text-[#35644c] hover:bg-[#e2eee5]"><QrCode size={17} />扫码登录</button>
          <button type="button" onClick={installed ? onStart : onSetup} disabled={running || Boolean(startDisabledExtra)} className="inline-flex min-h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#ef6848] px-5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#dc593a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ef6848] disabled:cursor-not-allowed disabled:opacity-55">
            {running ? <LoaderCircle size={18} className="animate-spin" /> : <CloudDownload size={18} />}
            {running ? '正在同步订单' : '一键同步京东订单'}
          </button>
          <button type="button" onClick={onImport} disabled={running} className="inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-lg border border-[#d8ded7] bg-white px-5 text-sm font-medium text-[#4a5750] hover:bg-[#f0f3ef] disabled:cursor-not-allowed disabled:opacity-55"><FileUp size={17} />导入订单文件</button>
        </div>
      </section>

      <div className="space-y-5">
        <section className="rounded-xl bg-[#21352c] p-5 text-[#eef4ef] md:p-6">
          <div className="flex items-center gap-2"><LockKeyhole size={18} className="text-[#a5c3b1]" /><h2 className="font-display text-base font-bold">本机隐私边界</h2></div>
          <ul className="mt-5 space-y-4 text-sm leading-6 text-[#c1d0c7]">
            <li className="flex gap-3"><Check size={16} className="mt-1 shrink-0 text-[#91b59f]" />不输入、不保存京东账号密码</li>
            <li className="flex gap-3"><Check size={16} className="mt-1 shrink-0 text-[#91b59f]" />登录凭证只存本机扩展隔离使用，绝不上传</li>
            <li className="flex gap-3"><Check size={16} className="mt-1 shrink-0 text-[#91b59f]" />订单仅存本机浏览器，可随时删除导出</li>
          </ul>
        </section>

        <section className="rounded-xl border border-[#e0e5df] bg-[#fbfcf9] p-5 md:p-6">
          <h2 className="font-display text-base font-bold text-[#26322c]">同步前确认</h2>
          <ol className="mt-5 space-y-5">
            {[
              {
                icon: Chrome,
                title: `Chrome 或 Edge · 当前助手 ${extensionVersion || '版本未知'}${needReload061 ? '（请升级到 0.6.1）' : ''}`,
                text: needReload061 ? '当前助手版本过旧，缺少风控验证页与签名兼容修复：请到 chrome://extensions 点击助手“重新加载”，再按 Ctrl+F5 刷新本页。' : '换电脑或解压到新目录后，需在扩展管理页重新加载/更新到 0.6.1 并刷新本页。',
              },
              { icon: ShieldCheck, title: 'Cookie 隔离不顶号', text: '每个账号在独立后台签名页携带各自 Cookie 请求接口，不影响浏览器里正在用的京东账号。' },
              { icon: RefreshCw, title: '增量提速 + 限速防风控', text: '已有支付腿和已补详情的订单不重复请求；最多 2 个账号并行且请求带随机间隔，触发限流自动冷却。' },
            ].map(({ icon: Icon, title, text }, index) => (
              <li key={title} className="flex gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#edf2ed] text-[#4b6b59]"><Icon size={17} /></span>
                <div><p className="text-sm font-medium text-[#46534b]">{index + 1}. {title}</p><p className="mt-1 text-xs leading-5 text-[#87918b]">{text}</p></div>
              </li>
            ))}
          </ol>
          <a href="https://order.jd.com/center/list.action" target="_blank" rel="noreferrer" className="mt-6 flex min-h-11 items-center justify-center rounded-lg border border-[#dbe2da] text-sm font-medium text-[#39644e] hover:bg-[#edf2ed]">打开京东“我的订单”</a>
        </section>
      </div>
    </div>
  )
}
