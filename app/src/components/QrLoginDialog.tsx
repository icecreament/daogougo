import * as Dialog from '@radix-ui/react-dialog'
import { AlertCircle, CheckCircle2, LoaderCircle, Plus, QrCode, RefreshCw, ShieldCheck, Smartphone, X } from 'lucide-react'
import type { QrState } from '@/types/order'

interface QrLoginDialogProps {
  open: boolean
  state: QrState
  autoSync: boolean
  onAutoSync: (value: boolean) => void
  onClose: () => void
  onRefresh: () => void
  multiAccountMode?: boolean
  continueAdd?: boolean
  contextHint?: string
}

export function QrLoginDialog({ open, state, autoSync, onAutoSync, onClose, onRefresh, multiAccountMode = false, continueAdd = false, contextHint = '' }: QrLoginDialogProps) {
  const busy = state.phase === 'loading'
  const canRefresh = ['expired', 'error', 'cancelled'].includes(state.phase)

  return (
    <Dialog.Root open={open} onOpenChange={(value) => { if (!value) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-[#111a16]/55 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[92dvh] w-[calc(100%-2rem)] max-w-3xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl bg-[#fbfcf9] p-5 shadow-2xl focus:outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 md:p-7">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="font-display text-xl font-bold text-[#243029]">{contextHint ? '扫码更新登录态' : multiAccountMode ? '扫码添加京东账号' : '京东扫码登录'}</Dialog.Title>
              <Dialog.Description className="mt-1.5 text-sm text-[#7b8680]">{contextHint || (multiAccountMode ? '添加新的独立登录态，不会顶掉浏览器里或其他账号的京东登录。' : '登录态保存在当前浏览器，扫码成功后即可同步订单。')}</Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" aria-label="关闭扫码登录" className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg text-[#6b7770] hover:bg-[#edf1ec] focus-visible:outline-2 focus-visible:outline-[#ef6848]"><X size={20} /></button>
            </Dialog.Close>
          </div>

          <div className="mt-6 grid items-center gap-7 md:grid-cols-[280px_1fr]">
            <div className="mx-auto w-full max-w-[280px]">
              <div className="relative grid aspect-square w-full place-items-center overflow-hidden rounded-xl border border-[#dfe5de] bg-white p-4">
                {state.qrImage && state.phase !== 'idle' ? (
                  <img src={state.qrImage} alt="京东官方登录二维码" className={`size-full object-contain transition-opacity ${state.phase === 'expired' || state.phase === 'scanned' ? 'opacity-20' : ''}`} />
                ) : null}
                {busy && !state.qrImage && (
                  <div className="text-center text-[#7f8b84]"><LoaderCircle className="mx-auto animate-spin" size={30} /><p className="mt-3 text-xs">正在向京东请求二维码</p></div>
                )}
                {state.phase === 'idle' && (
                  <div className="text-center text-[#8a958e]"><QrCode className="mx-auto" size={34} /><p className="mt-3 text-xs">点击重新生成</p></div>
                )}
                {state.phase === 'scanned' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center text-[#2d6847]"><CheckCircle2 size={36} /><p className="mt-3 text-sm font-semibold">已扫码，请在手机确认</p></div>
                )}
                {state.phase === 'expired' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center text-[#ad5436]"><AlertCircle size={34} /><p className="mt-3 text-sm font-semibold">二维码已过期</p><p className="mt-1 text-xs">正在自动换码</p></div>
                )}
                {state.phase === 'success' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-white p-4 text-center text-[#2d6847]"><CheckCircle2 size={44} /><p className="mt-3 text-base font-bold">{contextHint ? '登录态更新成功' : multiAccountMode ? '账号添加成功' : '京东登录成功'}</p>{state.accountLabel && <p className="mt-1 text-xs font-medium">{state.accountLabel}</p>}</div>
                )}
                {state.phase === 'error' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-white p-4 text-center text-[#b05b3d]"><AlertCircle size={36} /><p className="mt-3 text-sm font-semibold">二维码加载失败</p></div>
                )}
              </div>
              <p className="mt-3 text-center font-display text-xs font-medium text-[#76827b]" role="status" aria-live="polite">{state.message}</p>
            </div>

            <div>
              <ol className="space-y-5">
                <li className="flex gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#edf2ed] text-[#3f6b54]"><Smartphone size={18} /></span><div><p className="text-sm font-semibold text-[#3b4840]">1. 打开手机京东 App</p><p className="mt-1 text-xs leading-5 text-[#808c84]">确认手机上已登录你要同步订单的京东账号（多号请切换好手机 App 当前账号再扫码）。</p></div></li>
                <li className="flex gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#edf2ed] text-[#3f6b54]"><QrCode size={18} /></span><div><p className="text-sm font-semibold text-[#3b4840]">2. 使用“扫一扫”</p><p className="mt-1 text-xs leading-5 text-[#808c84]">扫描左侧二维码，并在手机上点击确认登录。</p></div></li>
                <li className="flex gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#edf2ed] text-[#3f6b54]"><CheckCircle2 size={18} /></span><div><p className="text-sm font-semibold text-[#3b4840]">3. {multiAccountMode ? (autoSync ? '独立保存并自动同步' : continueAdd ? '保存后可继续添加下一个' : '独立保存登录态') : '自动开始同步'}</p><p className="mt-1 text-xs leading-5 text-[#808c84]">{multiAccountMode ? (autoSync ? '保存该账号独立登录态并恢复浏览器原登录状态，随后自动同步该账号订单。' : '保存该账号独立登录态并恢复浏览器原登录状态，不会顶号。可稍后统一勾选批量同步。') : '系统验证订单页登录态后，会自动读取你的订单成本。'}</p></div></li>
              </ol>

              <label className="mt-6 flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border border-[#e0e5df] p-3.5">
                <input type="checkbox" checked={autoSync} disabled={state.phase === 'success'} onChange={(event) => onAutoSync(event.target.checked)} className="mt-1 size-4 accent-[#315c4b]" />
                <span><span className="block text-sm font-medium text-[#435047]">{multiAccountMode ? '添加成功后自动同步该账号订单' : '登录成功后自动同步订单'}</span><span className="mt-0.5 block text-xs text-[#89938d]">使用当前的时间范围与状态筛选</span></span>
              </label>

              <div className="mt-4 flex items-start gap-2 text-xs leading-5 text-[#7d8981]"><ShieldCheck size={16} className="mt-0.5 shrink-0 text-[#4f8264]" /><p>二维码来自京东官方登录页。倒货记不收集密码；登录 Cookie 仅保存在本机浏览器扩展内用于隔离登录，不上传、不导出到第三方。</p></div>

              <div className="mt-6 flex flex-wrap gap-3">
                {multiAccountMode && state.phase === 'success' && (
                  <button type="button" onClick={onRefresh} className="inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#ef6848] px-4 text-sm font-semibold text-white hover:bg-[#dc593a]"><Plus size={16} />继续添加下一个</button>
                )}
                {canRefresh && <button type="button" onClick={onRefresh} className="inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#ef6848] px-4 text-sm font-semibold text-white hover:bg-[#dc593a]"><RefreshCw size={16} />重新生成二维码</button>}
                {!canRefresh && state.phase !== 'success' && <button type="button" onClick={onRefresh} disabled={busy} className="inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-[#d8dfd8] bg-white px-4 text-sm font-medium text-[#526159] hover:bg-[#edf1ec] disabled:cursor-not-allowed disabled:opacity-45"><RefreshCw size={16} />刷新二维码</button>}
                <button type="button" onClick={onClose} className="min-h-11 cursor-pointer rounded-lg px-4 text-sm font-medium text-[#65726a] hover:bg-[#edf1ec]">{state.phase === 'success' ? '完成' : '取消登录'}</button>
              </div>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
