import { BarChart3, CloudDownload, ListOrdered, PackageCheck, ShieldCheck, Users } from 'lucide-react'

export type ViewKey = 'overview' | 'orders' | 'accounts' | 'sync'

interface AppSidebarProps {
  view: ViewKey
  onChange: (view: ViewKey) => void
  accountCount?: number
  abnormalCount?: number
}

const navigation = [
  { key: 'overview' as const, label: '成本总览', icon: BarChart3 },
  { key: 'orders' as const, label: '订单成本', icon: ListOrdered },
  { key: 'accounts' as const, label: '账号管理', icon: Users },
  { key: 'sync' as const, label: '数据同步', icon: CloudDownload },
]

export function AppSidebar({ view, onChange, accountCount = 0, abnormalCount = 0 }: AppSidebarProps) {
  return (
    <aside className="flex shrink-0 flex-col bg-[#17211e] text-[#f2f5f1] md:min-h-dvh md:w-60">
      <div className="flex h-20 items-center gap-3 px-5 md:px-7">
        <span className="grid size-10 place-items-center rounded-xl bg-[#ef6848] text-white shadow-lg shadow-black/10">
          <PackageCheck size={21} strokeWidth={2.2} />
        </span>
        <div>
          <div className="font-display text-lg font-bold tracking-tight">倒货记</div>
          <div className="text-[11px] tracking-[0.18em] text-[#9faea8]">DAOHUO LEDGER</div>
        </div>
      </div>

      <nav aria-label="主导航" className="flex gap-1 overflow-x-auto px-3 pb-3 md:mt-7 md:flex-col md:overflow-visible md:px-4 md:pb-0">
        {navigation.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => onChange(key)}
            aria-current={view === key ? 'page' : undefined}
            className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg px-4 text-sm font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ef6848] md:flex-none md:justify-start md:gap-3 md:px-4 ${
              view === key ? 'bg-[#2b3833] text-white' : 'text-[#aebbb5] hover:bg-[#202d28] hover:text-white'
            }`}
          >
            <Icon size={18} />
            <span>{label}</span>
            {key === 'accounts' && accountCount > 0 && (
              <span aria-hidden="true" className="inline-flex items-center gap-1 rounded-full bg-[#2b3833] px-1.5 py-0.5 text-[10px] font-semibold text-[#cbd8d0]">
                {accountCount}
                {abnormalCount > 0 && <span title={`${abnormalCount} 个账号异常`} className="size-1.5 rounded-full bg-[#ef6848]" />}
              </span>
            )}
          </button>
        ))}
      </nav>

      <div className="mt-auto hidden px-5 pb-7 md:block">
        <div className="border-t border-[#33413b] pt-5">
          <div className="flex items-center gap-2 text-xs font-medium text-[#c8d2cd]">
            <ShieldCheck size={15} className="text-[#83aa94]" />
            数据仅保存在本机
          </div>
          <p className="mt-2 text-xs leading-5 text-[#899a92]">不保存京东密码，不向第三方服务器上传订单。</p>
        </div>
      </div>
    </aside>
  )
}
