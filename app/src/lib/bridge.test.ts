import { describe, expect, it } from 'vitest'
import { chooseBridge, type BridgeInfo } from '@/lib/bridge'

describe('多桥接实例选择', () => {
  it('优先选择版本较高的助手，与发现顺序无关', () => {
    const older: BridgeInfo = { id: 'bridge-z', extensionId: 'ext-old', version: '0.4.2' }
    const newer: BridgeInfo = { id: 'bridge-a', extensionId: 'ext-new', version: '0.4.3' }
    expect(chooseBridge(older, newer).id).toBe('bridge-a')
    expect(chooseBridge(newer, older).id).toBe('bridge-a')
  })

  it('同版本时以 bridgeId 做确定性选择', () => {
    const a: BridgeInfo = { id: 'bridge-a', extensionId: 'ext-1', version: '0.4.3' }
    const z: BridgeInfo = { id: 'bridge-z', extensionId: 'ext-2', version: '0.4.3' }
    expect(chooseBridge(a, z).id).toBe('bridge-z')
    expect(chooseBridge(z, a).id).toBe('bridge-z')
  })
})
