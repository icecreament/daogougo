import { SlidersHorizontal } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { CostSettings } from '@/types/order'

interface CostSettingsPopoverProps {
  settings: CostSettings
  onChange: (settings: CostSettings) => void
}

export function CostSettingsPopover({ settings, onChange }: CostSettingsPopoverProps) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-[#d8ded7] bg-[#fbfcf9] px-4 text-sm font-medium text-[#4d5a52] transition-colors hover:bg-[#edf1ec] focus-visible:outline-2 focus-visible:outline-[#ef6848] sm:flex-none">
          <SlidersHorizontal size={16} />
          {settings.mode === 'true' ? '真实成本口径' : '在线实付口径'}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="z-[60] w-80 rounded-xl border border-[#dde4dc] bg-[#fbfcf9] p-5 shadow-xl outline-none">
        <p className="font-display text-sm font-bold text-[#26322c]">成本计算口径</p>
        <div className="mt-3 space-y-2">
          {([
            { value: 'true', title: '真实成本（推荐）', desc: '在线实付 + 京东E卡/礼品卡 + 购物金' },
            { value: 'paid', title: '仅在线实付', desc: '只看现金支付部分，按资金流出时间统计' },
          ] as const).map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => onChange({ ...settings, mode: option.value })}
              className={`w-full cursor-pointer rounded-lg border p-3 text-left transition-colors ${settings.mode === option.value ? 'border-[#5b836b] bg-[#edf5ef]' : 'border-[#e1e6e0] bg-white hover:bg-[#f5f7f4]'}`}
            >
              <p className="text-sm font-semibold text-[#2c3932]">{option.title}</p>
              <p className="mt-0.5 text-xs text-[#77837b]">{option.desc}</p>
            </button>
          ))}
        </div>
        <div className="mt-4 space-y-2.5 border-t border-[#e6eae5] pt-3 text-sm text-[#46534b]">
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={settings.includeBeans} onChange={(event) => onChange({ ...settings, includeBeans: event.target.checked })} className="size-4 accent-[#315c4b]" />
            京豆抵扣也计入成本
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={settings.includeRedPackets} onChange={(event) => onChange({ ...settings, includeRedPackets: event.target.checked })} className="size-4 accent-[#315c4b]" />
            红包抵扣也计入成本
          </label>
        </div>
        <p className="mt-3 text-xs leading-5 text-[#859089]">
          {settings.mode === 'true'
            ? '真实成本口径下，单独购买京东E卡或充值购物金的订单会标记为“购卡充值”且不重复计入合计，费用在后续用卡消费时计入商品。'
            : '在线实付口径下，购卡充值订单按实际现金支出计入，用卡消费时不再重复加回。'}
        </p>
      </PopoverContent>
    </Popover>
  )
}
