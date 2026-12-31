import * as Dialog from '@radix-ui/react-dialog'
import { Check, Copy, FileUp, FolderOpen, X } from 'lucide-react'
import { useState } from 'react'

interface SetupDialogProps {
  open: boolean
  onClose: () => void
  onImport: () => void
}

const isMacPlatform = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent)
const defaultConnectorPath = isMacPlatform ? '/Users/你的用户名/daogougo/jd-connector' : 'D:\\daoGouGo\\jd-connector'
const CONNECTOR_PATH_KEY = 'daogougo.connectorPath.v1'

export function SetupDialog({ open, onClose, onImport }: SetupDialogProps) {
  const [connectorPath, setConnectorPath] = useState(() => {
    try { return localStorage.getItem(CONNECTOR_PATH_KEY) || defaultConnectorPath } catch { return defaultConnectorPath }
  })
  const [copied, setCopied] = useState(false)
  const updatePath = (value: string) => {
    setConnectorPath(value)
    try { localStorage.setItem(CONNECTOR_PATH_KEY, value) } catch { /* ignore */ }
  }
  const copyPath = async () => {
    await navigator.clipboard.writeText(connectorPath)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  return (
    <Dialog.Root open={open} onOpenChange={(value) => { if (!value) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-[#111a16]/50 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl bg-[#fbfcf9] p-6 shadow-2xl focus:outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 md:p-7">
          <div className="flex items-start justify-between">
            <div>
              <Dialog.Title className="font-display text-xl font-bold text-[#243029]">连接本机同步助手</Dialog.Title>
              <Dialog.Description className="mt-2 text-sm leading-6 text-[#7b8680]">首次使用需要加载一次浏览器扩展，之后即可从本系统一键同步。</Dialog.Description>
            </div>
            <Dialog.Close asChild><button type="button" aria-label="关闭连接帮助" className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg text-[#6b7770] hover:bg-[#edf1ec]"><X size={20} /></button></Dialog.Close>
          </div>

          <ol className="mt-6 space-y-5">
            <li className="flex gap-3"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#263d32] font-display text-xs font-bold text-white">1</span><div><p className="text-sm font-medium text-[#3c4941]">打开扩展管理页并重新加载助手</p><p className="mt-1 text-xs leading-5 text-[#7d8881]">已安装过助手时，请点击“倒货记”卡片上的“重新加载”，确认版本为 0.6.1（含多账号 Cookie 隔离与签名/风控验证修复），再刷新成本网页。在 Chrome 或 Edge 地址栏输入 <code className="rounded bg-[#edf0ec] px-1.5 py-0.5 font-mono">chrome://extensions</code>，开启“开发者模式”。</p></div></li>
            <li className="flex gap-3"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#263d32] font-display text-xs font-bold text-white">2</span><div className="min-w-0 flex-1"><p className="text-sm font-medium text-[#3c4941]">加载已解压的扩展程序</p><p className="mt-1 text-xs text-[#7d8881]">选择本项目中的同步助手目录（路径可直接修改后复制；Mac 上右键文件夹可拷贝完整路径）：</p><div className="mt-2 flex items-center gap-2 rounded-lg border border-[#dfe5de] bg-white p-2 pl-3"><FolderOpen size={16} className="shrink-0 text-[#6c7a71]" /><input value={connectorPath} onChange={(e) => updatePath(e.target.value)} aria-label="助手目录路径" className="h-8 min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 font-mono text-xs text-[#46534b] outline-none focus:border-[#9db8a6] focus:bg-white" /><button type="button" onClick={copyPath} aria-label="复制助手目录" className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-md text-[#50665a] hover:bg-[#edf2ed]">{copied ? <Check size={16} /> : <Copy size={16} />}</button></div></div></li>
            <li className="flex gap-3"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#263d32] font-display text-xs font-bold text-white">3</span><div><p className="text-sm font-medium text-[#3c4941]">刷新本页面并开始同步</p><p className="mt-1 text-xs leading-5 text-[#7d8881]">如果京东尚未登录，同步助手会打开登录页。登录完成后，回到这里重新点击同步。</p></div></li>
          </ol>

          <div className="mt-6 rounded-lg bg-[#eef3ed] p-4 text-xs leading-5 text-[#637269]">暂时不安装助手，也可以先用其他京东订单导出工具生成 CSV / JSONL，再导入本系统。</div>
          <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => { onClose(); onImport() }} className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-[#d8ded7] px-4 text-sm font-medium text-[#4b5850] hover:bg-[#edf1ec]"><FileUp size={16} />改为导入文件</button>
            <Dialog.Close asChild><button type="button" className="min-h-11 cursor-pointer rounded-lg bg-[#ef6848] px-5 text-sm font-semibold text-white hover:bg-[#dc593a]">我已了解</button></Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
