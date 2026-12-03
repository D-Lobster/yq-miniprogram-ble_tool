/**
 * @file gatt-session.ts
 * @brief 自定义卡片的单活动 GATT 会话与端点验证
 * @date 2026-07-14
 */

import { BleConnector } from '../ble/ble-connector'
import type { BLECharacteristic, BLEService, BleWriteType } from '../ble/ble-connector'
import { getEndpointProperties, normalizeUuid } from './custom-card-types'
import type { EndpointCapability, GattEndpoint, GattProfile } from './custom-card-types'
import { listActualGattProperties, resolveGattProperty } from './gatt-properties'
import { WriteQueue } from './write-queue'
import { bleSecurityManager } from '../ble/ble-security-manager'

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
    properties: getEndpointProperties(endpoint),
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

interface ResolvedWriteEndpoint {
  writeType: BleWriteType
  characteristic: BLECharacteristic
  preferredProperties: EndpointCapability[]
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
  get currentDeviceId(): string { return this.connector?.getDeviceId() || '' }
  get currentState(): GattSessionState { return this.state }

  async connect(cardId: string, deviceId: string, profile: GattProfile): Promise<void> {
    const normalizedProfile = normalizeProfile(profile)
    await this.disconnect('switch')
    const generation = ++this.generation
    bleSecurityManager.beginSession(deviceId)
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
      const resolvedWrite = this.validateProfile(services, normalizedProfile)
      this.maxPayload = normalizedProfile.mtu ? await connector.setMtu(normalizedProfile.mtu) : 20
      await this.assertActive(generation, connector)

      const write = normalizedProfile.write
      const writeSecurityEndpoint = write.serviceUuid + '/' + write.characteristicUuid
      this.queue = new WriteQueue(async payload => {
        try {
          await connector.write(
            write.serviceUuid,
            write.characteristicUuid,
            payload,
            resolvedWrite.writeType,
          )
          bleSecurityManager.observeOperationSuccess(deviceId, 'write', writeSecurityEndpoint)
        } catch (error) {
          const security = bleSecurityManager.observeOperationFailure(deviceId, 'write', error, writeSecurityEndpoint)
          if (security) {
            throw new Error((error as Error).message + '；' + security.message)
          }
          if ((error as { code?: number }).code === 10007) {
            const actual = listActualGattProperties(resolvedWrite.characteristic.properties).join(', ') || '无'
            const preferred = resolvedWrite.preferredProperties.join(', ') || '未配置'
            throw new Error(
              `[10007] 系统拒绝 GATT 写入。规则允许属性：${preferred}；设备发现属性：${actual}；本次使用：${resolvedWrite.writeType === 'write' ? 'Write' : 'Write Without Response'}。为避免重复执行控制命令，未自动重试。请断开重连后重新发现 GATT。`,
            )
          }
          throw error
        }
      })

      connector.onNotify((characteristicId, data, serviceId) => {
        if (generation !== this.generation) return
        if (!normalizedProfile.rx ||
          normalizeUuid(serviceId) !== normalizedProfile.rx.serviceUuid ||
          normalizeUuid(characteristicId) !== normalizedProfile.rx.characteristicUuid) return
        this.emitReceive(data)
      })
      if (normalizedProfile.rx) {
        const notifySecurityEndpoint = normalizedProfile.rx.serviceUuid + '/' + normalizedProfile.rx.characteristicUuid
        try {
          await connector.subscribeNotify(
            normalizedProfile.rx.serviceUuid,
            normalizedProfile.rx.characteristicUuid,
          )
          bleSecurityManager.observeOperationSuccess(deviceId, 'notify', notifySecurityEndpoint)
        } catch (error) {
          const security = bleSecurityManager.observeOperationFailure(deviceId, 'notify', error, notifySecurityEndpoint)
          if (security) throw new Error((error as Error).message + '；' + security.message)
          throw error
        }
        await this.assertActive(generation, connector)
      }
      const selectedLabel = resolvedWrite.writeType === 'write' ? 'Write' : 'Write Without Response'
      const actualWriteProperties = listActualGattProperties(resolvedWrite.characteristic.properties).join(', ')
      this.setState('ready', `GATT 属性匹配成功：写入采用 ${selectedLabel}；设备实际属性：${actualWriteProperties}`)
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

  async waitForWrites(): Promise<void> {
    const queue = this.queue
    if (this.state !== 'ready' || !queue) throw new Error('设备尚未连接')
    await queue.waitForIdle()
    if (this.state !== 'ready' || this.queue !== queue) {
      throw new Error('等待写入完成期间 BLE 连接已变化')
    }
  }

  async read(): Promise<ArrayBuffer> {
    if (this.state !== 'ready' || !this.connector || !this.profile?.read) throw new Error('未配置读取端点')
    const deviceId = this.connector.getDeviceId()
    let data: ArrayBuffer
    try {
      data = await this.connector.read(
        this.profile.read.serviceUuid,
        this.profile.read.characteristicUuid,
      )
      const readSecurityEndpoint = this.profile.read.serviceUuid + '/' + this.profile.read.characteristicUuid
      bleSecurityManager.observeOperationSuccess(deviceId, 'read', readSecurityEndpoint)
    } catch (error) {
      const readSecurityEndpoint = this.profile.read.serviceUuid + '/' + this.profile.read.characteristicUuid
      const security = bleSecurityManager.observeOperationFailure(deviceId, 'read', error, readSecurityEndpoint)
      if (security) throw new Error((error as Error).message + '；' + security.message)
      throw error
    }
    if (!sameEndpoint(this.profile.rx, this.profile.read)) this.emitReceive(data)
    return data
  }

  async disconnect(reason: DisconnectReason): Promise<void> {
    const generation = ++this.generation
    const disconnectedCardId = this.cardId
    const disconnectedDeviceId = this.connector?.getDeviceId() || ''
    this.queue?.cancel(`会话已结束：${reason}`)
    this.queue = null
    const connector = this.connector
    this.connector = null
    this.profile = null
    this.maxPayload = 20
    this.cardId = ''
    if (connector) await connector.disconnect()
    if (disconnectedDeviceId) bleSecurityManager.clear(disconnectedDeviceId)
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

  private validateProfile(services: BLEService[], profile: GattProfile): ResolvedWriteEndpoint {
    const writeEndpoint = profile.write
    if (!writeEndpoint) throw new Error('缺少写入端点配置')
    const endpoints: Array<{ endpoint: GattEndpoint; label: string }> = [
      { endpoint: writeEndpoint, label: '写入' },
      ...(profile.rx ? [{ endpoint: profile.rx, label: '接收' }] : []),
      ...(profile.read ? [{ endpoint: profile.read, label: '读取' }] : []),
    ]

    let resolvedWrite: ResolvedWriteEndpoint | undefined
    for (const { endpoint, label } of endpoints) {
      const characteristic = findCharacteristic(services, endpoint)
      if (!characteristic) throw new Error(`未发现${label}特征 ${endpoint.characteristicUuid}`)
      const preferredProperties = getEndpointProperties(endpoint)
      const selected = resolveGattProperty(preferredProperties, characteristic.properties)
      if (!selected) {
        const actual = listActualGattProperties(characteristic.properties)
        throw new Error(
          `${label}特征 ${endpoint.characteristicUuid} 的 GATT 属性不匹配。规则要求：${preferredProperties.join(' / ') || '未配置'}；设备实际支持：${actual.join(' / ') || '无'}。请检查 AI 配置中的 Properties 或设备固件。`,
        )
      }
      if (endpoint === writeEndpoint) {
        if (selected !== 'write' && selected !== 'writeNoResponse') {
          throw new Error(`写入特征 ${endpoint.characteristicUuid} 未配置可用的写入属性`)
        }
        resolvedWrite = {
          writeType: selected === 'writeNoResponse' ? 'writeNoResponse' : 'write',
          characteristic,
          preferredProperties,
        }
      }
    }
    if (!resolvedWrite) throw new Error('无法解析写入特征属性')
    return resolvedWrite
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
