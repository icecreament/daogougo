import { Search, Settings2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { JdAccount } from '@/types/order'
import { accountStatusBadge, toggleAllFiltered } from '@/lib/accounts'

interface AccountsCardProps {
  accounts: JdAccount[]
  selectedIds?: string[]
  disabled?: boolean
  onSelectionChange: (ids: string[]) => void
  onManage: () => void
}

export function AccountsCard({ accounts, selectedIds, disabled, onSelectionChange, onManage }: AccountsCardProps) {
  const [query, setQuery] = useState('')
  const [onlySelected, setOnlySelected] = useState(false)
  const allIds = useMemo(() => accounts.map((a) => a.id), [accounts])
  const isSelected = (id: string) => (selectedIds === undefined ? true : selectedIds.includes(id))
  const selectedCount = accounts.filter((a) => isSelected(a.id)).length

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return accounts.filter((a) => {
      if (onlySelected && !isSelected(a.id)) return false
      return !q || `${a.label} ${a.pin}`.toLowerCase().includes(q)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts, query, onlySelected, selectedIds])
  const visibleIds = visible.map((a) => a.id)
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => isSelected(id))

  return (
    <section aria-label="本次同步账号范围" className="mt-5 rounded-xl border border-[#e1e6e0] bg-[#f7f9f5] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-semibold text-[#2d3a33]">本次同步账号范围</span>
          {accounts.length > 0 && (
            <span className="rounded-full bg-[#e4efe6] px-2 py-0.5 font-medium text-[#336548]">已勾选 {selectedCount} / {accounts.length}</span>
          )}
        </div>
        <div className="flex items-center gap-3 text-xs">
          {accounts.length > 0 && (
            <>
              <button type="button" disabled={disabled} onClick={() => onSelectionChange(allIds)} className="cursor-pointer text-[#35644c] hover:underline disabled:opacity-50">全选</button>
              <button type="button" disabled={disabled} onClick={() => onSelectionChange([])} className="cursor-pointer text-[#7c8781] hover:underline disabled:opacity-50">清空</button>
            </>
          )}
          <button type="button" onClick={onManage} className="inline-flex cursor-pointer items-center gap-1 font-medium text-[#35644c] hover:underline">
            <Settings2 size={12} />管理账号
          </button>
        </div>
      </div>

      {accounts.length === 0 ? (
        <p className="mt-2.5 text-xs leading-5 text-[#7b8780]">
          尚未添加多账号，本次将同步当前浏览器默认登录的京东账号。需要批量同步多个号请点右上角「管理账号」扫码添加。
        </p>
      ) : (
        <>
          {(accounts.length > 4 || query || onlySelected) && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:max-w-56">
                <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#8a958e]" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  aria-label="搜索同步范围账号"
                  placeholder="筛选备注或 pin…"
                  className="h-8 w-full rounded-md border border-[#d8e0d8] bg-white pl-7 pr-2 text-xs outline-none focus:border-[#59816b]"
                />
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[#66736b]">
                <input type="checkbox" checked={onlySelected} onChange={(e) => setOnlySelected(e.target.checked)} className="size-3.5 accent-[#315c4b]" />
                只看已勾选
              </label>
            </div>
          )}
          <div className="mt-2.5 max-h-40 overflow-y-auto rounded-lg border border-[#e6ebe5] bg-white p-2">
            <div className="flex flex-wrap gap-1.5">
              {visible.map((account) => {
                const badge = accountStatusBadge(account)
                return (
                  <label key={account.id} title={`${account.pin} · ${badge.text}`} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs ${isSelected(account.id) ? 'border-[#c4d8c9] bg-[#f2f8f3] text-[#2d4437]' : 'border-[#e6eae5] bg-white text-[#8a948e]'}`}>
                    <input
                      type="checkbox"
                      aria-label={`同步范围包含 ${account.label}`}
                      checked={isSelected(account.id)}
                      disabled={disabled}
                      onChange={(e) => {
                        const next = accounts.filter((a) => (a.id === account.id ? e.target.checked : isSelected(a.id))).map((a) => a.id)
                        onSelectionChange(next)
                      }}
                      className="size-3 accent-[#315c4b]"
                    />
                    <span className={`size-1.5 rounded-full ${badge.dot}`} />
                    <span className="max-w-32 truncate">{account.label}</span>
                  </label>
                )
              })}
              {visible.length === 0 && <span className="px-1 text-xs text-[#8a948e]">无匹配账号</span>}
            </div>
          </div>
          {visible.length > 1 && (
            <label className="mt-2 inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#7c8781]">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                disabled={disabled}
                onChange={(e) => onSelectionChange(toggleAllFiltered(accounts.filter((a) => isSelected(a.id)).map((a) => a.id), allIds, visibleIds, e.target.checked))}
                className="size-3 accent-[#315c4b]"
              />
              选中当前显示的 {visible.length} 个
            </label>
          )}
        </>
      )}
    </section>
  )
}
