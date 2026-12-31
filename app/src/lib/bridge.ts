export interface BridgeInfo {
  id: string
  extensionId: string
  version: string
}

export function compareVersion(a: string, b: string) {
  const left = a.split('.').map((part) => Number(part) || 0)
  const right = b.split('.').map((part) => Number(part) || 0)
  for (let index = 0; index < 3; index += 1) {
    if ((left[index] || 0) !== (right[index] || 0)) return (left[index] || 0) - (right[index] || 0)
  }
  return 0
}

export function chooseBridge(current: BridgeInfo | null, candidate: BridgeInfo) {
  if (!current) return candidate
  const versionDiff = compareVersion(candidate.version, current.version)
  if (versionDiff !== 0) return versionDiff > 0 ? candidate : current
  return candidate.id > current.id ? candidate : current
}

export function postToBridge(message: Record<string, unknown>, bridge: BridgeInfo | null) {
  const detail = bridge ? { ...message, targetBridgeId: bridge.id } : message
  window.dispatchEvent(new CustomEvent('DAOGOU_BRIDGE_COMMAND', { detail }))
}

export function isFromBridge(event: MessageEvent, bridge: BridgeInfo | null) {
  return bridge ? event.data?.bridgeId === bridge.id : true
}
