/**
 * @file device-profile-runtime.ts
 * @brief P5 adapter from a verified V5 binding result to the existing GATT Session.
 *
 * V5 deliberately reuses the app-wide customGattSession singleton. This keeps
 * the platform's existing single-active-session policy and app onHide cleanup.
 * A namespaced V5 owner ID is used so imported profile IDs cannot collide with V4 card IDs.
 */

import {
  customGattSession,
} from './gatt-session'
import type {
  DisconnectReason,
  GattSessionState,
} from './gatt-session'
import type { GattProfile } from './custom-card-types'
import type { DeviceProfileInspectionResult } from './device-profile-binding'

export interface DeviceProfileRuntimeTransport {
  readonly currentCardId: string
  readonly currentState: GattSessionState
  connect(cardId: string, deviceId: string, profile: GattProfile): Promise<void>
  disconnect(reason: DisconnectReason): Promise<void>
  write(payload: ArrayBuffer, mergeKey?: string): Promise<void>
  waitForWrites(): Promise<void>
  read(): Promise<ArrayBuffer>
  onStateChange(
    callback: (state: GattSessionState, message: string | undefined, cardId: string) => void,
  ): () => void
  onReceive(callback: (data: ArrayBuffer, cardId: string) => void): () => void
}

export class DeviceProfileRuntimeCancelledError extends Error {
  constructor() {
    super('V5 运行连接已取消或被其他 GATT 会话切换')
    this.name = 'DeviceProfileRuntimeCancelledError'
  }
}

/**
 * P5 runtime adapter.
 *
 * It accepts only a ready P4 inspection result. The existing CustomGattSession
 * then reconnects and independently rediscovers/revalidates all endpoints
 * against the live GATT database before MTU negotiation and RX subscription.
 */
export class DeviceProfileRuntimeSession {
  private generation = 0
  private activeProfileId = ''
  private activeOwnerId = ''
  private activeDeviceId = ''
  private activeDeviceName = ''
  private activeGattProfile: GattProfile | null = null
  private connecting = false

  constructor(
    private readonly session: DeviceProfileRuntimeTransport = customGattSession,
  ) {}

  get currentProfileId(): string {
    if (!this.activeProfileId) return ''
    if (!this.activeOwnerId || this.session.currentCardId !== this.activeOwnerId) return ''
    if (this.session.currentState === 'idle' ||
      this.session.currentState === 'disconnected' ||
      this.session.currentState === 'error') return ''
    return this.activeProfileId
  }

  get currentDeviceId(): string {
    return this.currentProfileId ? this.activeDeviceId : ''
  }

  get currentDeviceName(): string {
    return this.currentProfileId ? this.activeDeviceName : ''
  }

  get currentGattProfile(): GattProfile | null {
    return this.currentProfileId ? this.activeGattProfile : null
  }

  get currentState(): GattSessionState {
    return this.session.currentState
  }

  get isConnecting(): boolean {
    return this.connecting && Boolean(this.activeProfileId)
  }

  async connect(inspection: DeviceProfileInspectionResult, deviceName = ''): Promise<void> {
    if (!inspection || inspection.status !== 'ready' || !inspection.gattProfile ||
      inspection.variantSelection?.status !== 'selected' ||
      inspection.endpointResolution?.status !== 'resolved' ||
      !inspection.selectedVariantId) {
      throw new Error('P4 设备检查未通过，不能建立正式 GATT Session')
    }
    if (!inspection.profileId?.trim() || !inspection.deviceId?.trim()) {
      throw new Error('P4 检查结果缺少 profileId 或 deviceId')
    }
    if (!inspection.gattProfile.write || !inspection.gattProfile.write.properties?.length) {
      throw new Error('P4 检查结果缺少已确定的 Write 端点')
    }

    const generation = ++this.generation
    const profileId = inspection.profileId
    const ownerId = 'yq-v5:' + profileId
    this.activeProfileId = profileId
    this.activeOwnerId = ownerId
    this.activeDeviceId = inspection.deviceId
    this.activeDeviceName = deviceName.trim()
    this.activeGattProfile = inspection.gattProfile
    this.connecting = true

    try {
      // The namespaced owner key prevents collisions with V4 CustomBleCard IDs.
      await this.session.connect(ownerId, inspection.deviceId, inspection.gattProfile)
      if (generation !== this.generation) throw new DeviceProfileRuntimeCancelledError()
      if (this.session.currentCardId !== ownerId || this.session.currentState !== 'ready') {
        throw new DeviceProfileRuntimeCancelledError()
      }
    } catch (error) {
      if (generation !== this.generation) {
        // A transport may finish a late connect after cancellation. If it did,
        // close only that profile's session; never tear down a newer V4/V5 owner.
        if (this.session.currentCardId === ownerId) {
          try { await this.session.disconnect('user') } catch (_disconnectError) { /* Keep cancellation as the result. */ }
        }
        throw new DeviceProfileRuntimeCancelledError()
      }
      if (this.session.currentCardId && this.session.currentCardId !== ownerId) {
        if (this.activeProfileId === profileId) {
          this.activeProfileId = ''
          this.activeOwnerId = ''
          this.activeDeviceId = ''
          this.activeDeviceName = ''
        }
        throw new DeviceProfileRuntimeCancelledError()
      }
      if (this.activeProfileId === profileId) {
        this.activeProfileId = ''
        this.activeOwnerId = ''
        this.activeDeviceId = ''
        this.activeDeviceName = ''
      }
      throw error
    } finally {
      if (generation === this.generation) this.connecting = false
    }
  }

  async disconnect(reason: DisconnectReason = 'user'): Promise<void> {
    const profileId = this.activeProfileId
    const ownsSession = Boolean(profileId && (
      this.session.currentCardId === this.activeOwnerId || this.connecting
    ))
    this.generation += 1
    this.connecting = false

    try {
      if (ownsSession) await this.session.disconnect(reason)
    } finally {
      if (this.activeProfileId === profileId) {
        this.activeProfileId = ''
        this.activeOwnerId = ''
        this.activeDeviceId = ''
        this.activeDeviceName = ''
      }
    }
  }

  async disconnectProfile(
    profileId: string,
    reason: DisconnectReason = 'user',
  ): Promise<boolean> {
    if (!profileId || this.activeProfileId !== profileId) return false
    const ownsSession = this.session.currentCardId === this.activeOwnerId || this.connecting
    if (!ownsSession) {
      this.activeProfileId = ''
      this.activeOwnerId = ''
      this.activeDeviceId = ''
      this.activeDeviceName = ''
      return false
    }
    await this.disconnect(reason)
    return true
  }

  async write(payload: ArrayBuffer, mergeKey?: string): Promise<void> {
    this.assertOwnsReadySession()
    return this.session.write(payload, mergeKey)
  }

  async waitForWrites(): Promise<void> {
    this.assertOwnsReadySession()
    return this.session.waitForWrites()
  }

  async read(): Promise<ArrayBuffer> {
    this.assertOwnsReadySession()
    return this.session.read()
  }

  onStateChange(
    callback: (state: GattSessionState, message: string | undefined, profileId: string) => void,
  ): () => void {
    return this.session.onStateChange((state, message, ownerId) => {
      if (!ownerId || ownerId !== this.activeOwnerId) return
      // Keep the owner key until explicit cleanup so disconnectProfile() can
      // release a stale connector/session object after unexpected disconnect.
      callback(state, message, this.activeProfileId)
    })
  }

  onReceive(callback: (data: ArrayBuffer, profileId: string) => void): () => void {
    return this.session.onReceive((data, ownerId) => {
      if (ownerId && ownerId === this.activeOwnerId) callback(data, this.activeProfileId)
    })
  }

  async dispose(): Promise<void> {
    await this.disconnect('pageUnload')
  }

  private assertOwnsReadySession(): void {
    if (!this.currentProfileId || this.session.currentState !== 'ready') {
      throw new Error('当前没有属于此 V5 Profile 的就绪 GATT Session')
    }
  }
}

/** App-wide V5 adapter over the same singleton cleaned up by app.ts onHide(). */
export const deviceProfileRuntimeSession = new DeviceProfileRuntimeSession(
  customGattSession,
)
