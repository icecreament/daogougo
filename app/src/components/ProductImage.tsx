import { ImageOff, PackageOpen, RotateCw } from 'lucide-react'
import { useState } from 'react'

interface ProductImageProps {
  src?: string
  alt: string
  className?: string
  onPreview?: (src: string) => void
  showHint?: boolean
}

export function ProductImage({ src, alt, className = '', onPreview, showHint = false }: ProductImageProps) {
  const [failedSrc, setFailedSrc] = useState('')
  const [retryCount, setRetryCount] = useState(0)
  const failed = failedSrc === src

  if (src && !failed) {
    const image = <img key={retryCount} src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedSrc(src)} className={`bg-white object-contain ${className}`} />
    return onPreview
      ? <button type="button" onClick={(event) => { event.stopPropagation(); onPreview(src) }} aria-label={`查看大图：${alt}`} className="cursor-zoom-in rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ef6848]">{image}</button>
      : image
  }

  if (src) {
    return (
      <button type="button" title="图片加载失败，点击重新加载" aria-label={`图片加载失败，重试：${alt}`} onClick={(event) => { event.stopPropagation(); setFailedSrc(''); setRetryCount((value) => value + 1) }} className={`flex flex-col items-center justify-center gap-1 bg-[#f7efec] text-[#b46b51] ${className}`}>
        <RotateCw size={16} />{showHint && <span className="text-[10px]">点击重试</span>}
      </button>
    )
  }

  return (
    <div title="订单页未提供可读取的商品图片" className={`flex flex-col items-center justify-center gap-1 bg-[#eef1ed] text-[#85918a] ${className}`} role="img" aria-label={`${alt}（未提取到商品图片）`}>
      {showHint ? <ImageOff size={18} /> : <PackageOpen size={20} />}{showHint && <span className="text-[10px]">未提取到图</span>}
    </div>
  )
}
