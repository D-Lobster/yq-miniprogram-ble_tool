/**
 * @file gatt-session.ts
 * @brief 自定义卡片的单活动 GATT 会话与端点验证
 * @date 2026-07-14
 */

import { BleConnector } from '../ble/ble-connector'
import type { BLECharacteristic, BLEService } from '../ble/ble-connector'
import { normalizeUuid } from './custom-card-types'
import type { GattEndpoint, GattProfile } from './custom-card-types'
import { WriteQueue } from './write-queue'

export type GattSessionState = 'idle' | 'connecting' | 'discovering' | 'ready' | 'disconnected' | 'error'
export type DisconnectReason = 'user' | 'switch' | 'pageUnload' | 'error' | 'background'
export type BleConnectorFactory = () => BleConnector

export class GattOperationCancelledError extends Error {
  constructor() {
    super('连接操作已取消')
    this.name = 'GattOperationCancelledError'
  }
}

interface NormalizedGattProfile extends GattProfile {
  write: GattEndpoint
}

function normalizeEndpoint(endpoint: GattEndpoint): GattEndpoint {
  return {
    ...endpoint,
    serviceUuid: normalizeUuid(endpoint.serviceUuid),
    characteristicUuid: normalizeUuid(endpoint.characteristicUuid),
  }
}

function normalizeProfile(profile: GattProfile): NormalizedGattProfile {
  if (!profile.write) throw new Error('请先配置写入端点')
  return {
    ...profile,
    write: normalizeEndpoint(profile.write),
    rx: profile.rx ? normalizeEndpoint(profile.rx) : undefined,
    read: profile.read ? normalizeEndpoint(profile.read) : undefined,
  }
}

function sameEndpoint(left: GattEndpoint | undefined, right: GattEndpoint | undefined): boolean {
  return Boolean(left && right &&
    left.serviceUuid === right.serviceUuid &&
    left.characteristicUuid === right.characteristicUuid)
}

function findCharacteristic(services: BLEService[], endpoint: GattEndpoint): BLECharacteristic | undefined {
  const serviceId = normalizeUuid(endpoint.serviceUuid)
  const characteristicId = normalizeUuid(endpoint.characteristicUuid)
  const service = services.find(item => normalizeUuid(item.uuid) === serviceId)
  return service?.characteristics.find(item => normalizeUuid(item.uuid) === characteristicId)
}

function supports(characteristic: BLECharacteristic, expected: GattEndpoint['expected']): boolean {
  if (expected === 'write') return characteristic.properties.write || characteristic.properties.writeDefault
  return characteristic.properties[expected]
}

export class CustomGattSession {
  private connector: BleConnector | null = null
  private queue: WriteQueue | null = null
  private profile: NormalizedGattProfile | null = null
  private cardId = ''
  private generation = 0
  private maxPayload = 20
  private state: GattSessionState = 'idle'
  private stateCallbacks: Array<(state: GattSessionState, message: string | undefined, cardId: string) => void> = []
  private rxCallbacks: Array<(data: ArrayBuffer, cardId: string) => void> = []

  constructor(private connectorFactory: BleConnectorFactory = () => new BleConnector()) {}

  get currentCardId(): string { return this.cardId }
  get currentState(): GattSessionState { return this.state }

  async connect(cardId: string, deviceId: string, profile: GattProfile): Promise<void> {
    const normalizedProfile = normalizeProfile(profile)
    await this.disconnect('switch')
    const generation = ++this.generation
    this.cardId = cardId
    this.profile = normalizedProfile
    this.setState('connecting')
    const connector = this.connectorFactory()
    this.connector = connector
    connector.onDisconnected(() => {
      if (generation !== this.generation) return
      this.queue?.cancel('设备已断开')
      this.setState('disconnected', '设备连接已断开', cardId)
    })
    try {
      await connector.connect(deviceId)
      await this.assertActive(generation, connector)
      this.setState('discovering')
      const services = await connector.discoverAllServices()
      await this.assertActive(generation, connector)
      this.validateProfile(services, normalizedProfile)
      this.maxPayload = normalizedProfile.mtu ? await connector.setMtu(normalizedProfile.mtu) : 20
      await this.assertActive(generation, connector)

      const write = normalizedProfile.write
      this.queue = new WriteQueue(payload => connector.write(
        write.serviceUuid,
        write.characteristicUuid,
        payload,
        write.expected === 'writeNoResponse' ? 'writeNoResponse' : 'write',
      ))

      connector.onNotify((characteristicId, data, serviceId) => {
        if (generation !== this.generation) return
        if (!normalizedProfile.rx ||
          normalizeUuid(serviceId) !== normalizedProfile.rx.serviceUuid ||
          normalizeUuid(characteristicId) !== normalizedProfile.rx.characteristicUuid) return
        this.emitReceive(data)
      })
      if (normalizedProfile.rx) {
        await connector.subscribeNotify(
          normalizedProfile.rx.serviceUuid,
          normalizedProfile.rx.characteristicUuid,
        )
        await this.assertActive(generation, connector)
      }
      this.setState('ready')
    } catch (e) {
      if (generation === this.generation) this.setState('error', (e as Error).message, cardId)
      await connector.disconnect()
      if (this.connector === connector) {
        this.queue?.cancel('连接初始化失败')
        this.connector = null
        this.queue = null
        this.profile = null
        this.maxPayload = 20
        this.cardId = ''
      }
      throw e
    }
  }

  async write(payload: ArrayBuffer, mergeKey?: string): Promise<void> {
    if (this.state !== 'ready' || !this.queue) throw new Error('设备尚未连接')
    if (payload.byteLength > this.maxPayload) {
      throw new Error(`数据 ${payload.byteLength} 字节，超过当前 BLE 负载 ${this.maxPayload} 字节`)
    }
    return this.queue.enqueue(payload, mergeKey)
  }

  async read(): Promise<ArrayBuffer> {
    if (this.state !== 'ready' || !this.connector || !this.profile?.read) throw new Error('未配置读取端点')
    const data = await this.connector.read(
      this.profile.read.serviceUuid,
      this.profile.read.characteristicUuid,
    )
    if (!sameEndpoint(this.profile.rx, this.profile.read)) this.emitReceive(data)
    return data
  }

  async disconnect(reason: DisconnectReason): Promise<void> {
    const generation = ++this.generation
    const disconnectedCardId = this.cardId
    this.queue?.cancel(`会话已结束：${reason}`)
    this.queue = null
    const connector = this.connector
    this.connector = null
    this.profile = null
    this.maxPayload = 20
    this.cardId = ''
    if (connector) await connector.disconnect()
    if (generation === this.generation) {
      this.setState(reason === 'error' ? 'error' : 'idle', undefined, disconnectedCardId)
    }
  }

  async disconnectCard(cardId: string, reason: DisconnectReason): Promise<boolean> {
    if (!cardId || this.cardId !== cardId) return false
    await this.disconnect(reason)
    return true
  }

  onStateChange(
    callback: (state: GattSessionState, message: string | undefined, cardId: string) => void,
  ): () => void {
    this.stateCallbacks.push(callback)
    return () => { this.stateCallbacks = this.stateCallbacks.filter(item => item !== callback) }
  }

  onReceive(callback: (data: ArrayBuffer, cardId: string) => void): () => void {
    this.rxCallbacks.push(callback)
    return () => { this.rxCallbacks = this.rxCallbacks.filter(item => item !== callback) }
  }

  private validateProfile(services: BLEService[], profile: GattProfile): void {
    const endpoints = [profile.write, profile.rx, profile.read].filter(Boolean) as GattEndpoint[]
    for (const endpoint of endpoints) {
      const characteristic = findCharacteristic(services, endpoint)
      if (!characteristic) throw new Error(`未发现特征 ${endpoint.characteristicUuid}`)
      if (!supports(characteristic, endpoint.expected)) {
        throw new Error(`特征不支持 ${endpoint.expected}：${endpoint.characteristicUuid}`)
      }
    }
  }

  private async assertActive(generation: number, connector: BleConnector): Promise<void> {
    if (generation === this.generation && this.connector === connector) return
    await connector.disconnect()
    throw new GattOperationCancelledError()
  }

  private emitReceive(data: ArrayBuffer): void {
    for (const callback of [...this.rxCallbacks]) {
      try { callback(data, this.cardId) } catch (_error) { /* 隔离业务回调异常 */ }
    }
  }

  private setState(state: GattSessionState, message?: string, cardId = this.cardId): void {
    this.state = state
    for (const callback of [...this.stateCallbacks]) {
      try { callback(state, message, cardId) } catch (_error) { /* 隔离业务回调异常 */ }
    }
  }
}

export const customGattSession = new CustomGattSession()
