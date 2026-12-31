import { useCallback, useEffect, useRef, useState } from 'react'
import type { QrState } from '@/types/order'
import { chooseBridge, isFromBridge, postToBridge, type BridgeInfo } from '@/lib/bridge'

function supportsQr(version: string) {
  if (!version || version === '0.0.0') return true
  const [major = 0, minor = 0, patch = 0] = version.split('.').map(Number)
  return major > 0 || minor > 4 || minor === 4 && patch >= 3
}

export function useJdQrLogin() {
  const [qrSupported, setQrSupported] = useState(false)
  const [qrState, setQrState] = useState<QrState>({ phase: 'idle', message: '' })
  const [attempt, setAttempt] = useState(0)
  const startingRef = useRef(false)
  const bridgeRef = useRef<BridgeInfo | null>(null)

  useEffect(() => {
    if (qrState.phase !== 'loading') startingRef.current = false
  }, [qrState.phase])

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return
      if (event.data?.type === 'DAOGOU_EXTENSION_READY') {
        const version = String(event.data.version || event.data.payload?.version || '')
        if (!event.data.bridgeId) {
          setQrSupported(supportsQr(version))
          return
        }
        const candidate: BridgeInfo = { id: String(event.data.bridgeId), extensionId: String(event.data.extensionId || ''), version }
        const next = chooseBridge(bridgeRef.current, candidate)
        bridgeRef.current = next
        setQrSupported(supportsQr(next.version))
        return
      }
      if (event.data?.type === 'DAOGOU_JD_QR_EVENT' && isFromBridge(event, bridgeRef.current)) {
        const next = event.data.payload as QrState
        setQrState((current) => current.phase === next.phase && current.message === next.message && (current.qrImage || '') === (next.qrImage || '') && current.accountId === next.accountId ? current : next)
      }
    }
    window.addEventListener('message', handleMessage)
    postToBridge({ type: 'DAOGOU_EXTENSION_PING' }, bridgeRef.current)
    return () => window.removeEventListener('message', handleMessage)
  }, [])

  const startQrLogin = useCallback((options?: { addAccount?: boolean }) => {
    if (startingRef.current) return
    startingRef.current = true
    setAttempt((value) => value + 1)
    setQrState({ phase: 'loading', message: options?.addAccount ? '正在生成新账号的京东官方二维码…' : '正在生成京东官方二维码…', qrImage: '' })
    postToBridge({ type: 'DAOGOU_QR_START', addAccount: Boolean(options?.addAccount) }, bridgeRef.current)
  }, [])

  const closeQrLogin = useCallback((cancelRemote = true) => {
    startingRef.current = false
    if (cancelRemote) postToBridge({ type: 'DAOGOU_QR_CANCEL' }, bridgeRef.current)
    setQrState({ phase: 'idle', message: '' })
  }, [])

  return { qrSupported, qrState, attempt, startQrLogin, closeQrLogin }
}
