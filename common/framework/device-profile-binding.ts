/**
 * @file device-profile-binding.ts
 * @brief V5 advertisement matching and temporary GATT inspection/binding.
 *
 * V4 CustomBleCard and its manual device-bind page remain independent.
 * This service returns a transient GattProfile for the later P5 runtime layer;
 * it does not persist device IDs or alter either profile store.
 */

import { BleConnector } from '../ble/ble-connector'
import { normalizeUuid } from './custom-card-types'
import type { GattProfile } from './custom-card-types'
import {
  buildGattInventory,
} from './gatt-inventory'
import type {
  GattInventory,
  GattInventoryCharacteristic,
  GattInventoryService,
  GattInventoryConnector,
} from './gatt-inventory'
import {
  matchDeviceIdentity,
  resolveDeviceGattEndpoints,
  selectDeviceProfileVariant,
  toGattProfile,
} from './device-profile-matcher'
import type {
  AdvertisedDeviceEvidence,
  DeviceGattEndpointResolution,
  FirmwareVersionEvidence,
  VariantSelectionResult,
} from './device-profile-matcher'
import { validateDeviceProfile } from './device-profile-types'
import type {
  DeviceProfileV5,
  FirmwareVersionReadRule,
} from './device-profile-types'

export interface ScannedDeviceAdvertisement {
  deviceId: string
  name?: string
  localName?: string
  advertisServiceUUIDs?: string[]
}

export interface ProfileAdvertisementCandidate {
  profileId: string
  profileName: string
  status: 'matched' | 'not-matched' | 'insufficient-evidence' | 'manual-selection-required' | 'invalid-profile'
  reason: string
}

export type ProfileAdvertisementSelectionStatus =
  | 'auto-selected'
  | 'ambiguous'
  | 'insufficient-evidence'
  | 'manual-selection-required'
  | 'not-matched'

export interface ProfileAdvertisementSelection {
  status: ProfileAdvertisementSelectionStatus
  selectedProfileId?: string
  candidates: ProfileAdvertisementCandidate[]
  reason: string
}

/**
 * Match all V5 profiles against one scan result.
 *
 * A unique positive match is auto-selected only when no other profile has
 * unresolved identity evidence. Empty matchRules never auto-match.
 */
export function matchProfilesForAdvertisement(
  profiles: DeviceProfileV5[],
  device: ScannedDeviceAdvertisement,
): ProfileAdvertisementSelection {
  const evidence: AdvertisedDeviceEvidence = {
    name: (device.localName || device.name || '').trim() || undefined,
    advertisedServiceUuids: device.advertisServiceUUIDs || [],
  }

  const candidates: ProfileAdvertisementCandidate[] = profiles.map(profile => {
    const validation = validateDeviceProfile(profile)
    if (!validation.valid) {
      return {
        profileId: profile && typeof profile.id === 'string' ? profile.id : '',
        profileName: profile && typeof profile.name === 'string' ? profile.name : '',
        status: 'invalid-profile',
        reason: 'Profile 校验失败：' + validation.errors.join('；'),
      }
    }

    const result = matchDeviceIdentity(profile.matchRules, evidence)
    return {
      profileId: profile.id,
      profileName: profile.name,
      status: result.status,
      reason: result.status === 'matched'
        ? '广播身份规则全部命中'
        : result.status === 'not-matched'
          ? '广播证据与身份规则不匹配'
          : result.status === 'insufficient-evidence'
            ? '缺少身份匹配所需的广播字段'
            : 'Profile 未配置自动身份规则，需要用户选择',
    }
  })

  const matched = candidates.filter(item => item.status === 'matched')
  const indeterminate = candidates.filter(item => item.status === 'insufficient-evidence')

  if (matched.length > 1) {
    return {
      status: 'ambiguous',
      candidates,
      reason: '多个 Device Profile 同时命中，必须由用户明确选择',
    }
  }

  if (matched.length === 1 && indeterminate.length > 0) {
    return {
      status: 'insufficient-evidence',
      candidates,
      reason: '虽然有一个 Profile 命中，但其他 Profile 仍缺少证据，暂不自动绑定',
    }
  }

  if (matched.length === 1) {
    return {
      status: 'auto-selected',
      selectedProfileId: matched[0].profileId,
      candidates,
      reason: '唯一 Profile 命中广播身份规则',
    }
  }

  if (indeterminate.length > 0) {
    return {
      status: 'insufficient-evidence',
      candidates,
      reason: '存在尚未完成判断的 Profile，不能断言设备不匹配',
    }
  }

  if (candidates.some(item => item.status === 'manual-selection-required')) {
    return {
      status: 'manual-selection-required',
      candidates,
      reason: '没有自动身份规则命中；请由用户选择设备配置',
    }
  }

  return {
    status: 'not-matched',
    candidates,
    reason: '没有 Device Profile 命中该设备的广播身份',
  }
}

export interface DeviceProfileBindingConnector extends GattInventoryConnector {
  connect(deviceId: string): Promise<void>
  read(serviceId: string, characteristicId: string, timeout?: number): Promise<ArrayBuffer>
  disconnect(): Promise<void>
}

export type DeviceProfileBindingConnectorFactory = () => DeviceProfileBindingConnector

export class DeviceBindingCancelledError extends Error {
  constructor() {
    super('设备绑定检查已取消')
    this.name = 'DeviceBindingCancelledError'
  }
}

export type FirmwareReadFailureReason =
  | 'service-not-found'
  | 'service-discovery-failed'
  | 'duplicate-service'
  | 'characteristic-not-found'
  | 'duplicate-characteristic'
  | 'not-readable'
  | 'read-failed'
  | 'decode-failed'

export interface FirmwareReadFailure {
  serviceUuid: string
  characteristicUuid: string
  reason: FirmwareReadFailureReason
  message: string
}

export interface DeviceProfileInspectionResult {
  status: 'ready' | 'variant-unresolved' | 'endpoints-unresolved'
  deviceId: string
  profileId: string
  inventory: GattInventory
  firmwareEvidence: FirmwareVersionEvidence[]
  firmwareReadFailures: FirmwareReadFailure[]
  variantSelection: VariantSelectionResult
  selectedVariantId?: string
  endpointResolution?: DeviceGattEndpointResolution
  gattProfile?: GattProfile
  reason: string
}

interface FirmwareEndpoint {
  service: GattInventoryService
  characteristic: GattInventoryCharacteristic
}

interface FirmwareReadCacheEntry {
  bytes?: ArrayBuffer
  failure?: FirmwareReadFailure
}

/**
 * Connects temporarily, discovers a deterministic GATT inventory, reads only
 * explicitly configured firmware-version characteristics, and resolves the
 * selected Variant's endpoint candidates. The temporary connection is always
 * closed before the result is returned.
 */
export class DeviceProfileBindingEngine {
  private activeConnector: DeviceProfileBindingConnector | null = null
  private generation = 0
  private busy = false

  constructor(
    private readonly connectorFactory: DeviceProfileBindingConnectorFactory =
      () => new BleConnector(),
  ) {}

  async inspectDevice(
    profile: DeviceProfileV5,
    deviceId: string,
  ): Promise<DeviceProfileInspectionResult> {
    if (this.busy) throw new Error('已有设备绑定检查正在进行，请先完成或取消')
    if (!deviceId || !deviceId.trim()) throw new Error('缺少待检查设备的 deviceId')

    const validation = validateDeviceProfile(profile)
    if (!validation.valid) {
      throw new Error('Device Profile 无效：' + validation.errors.join('；'))
    }

    const connector = this.connectorFactory()
    this.busy = true
    const generation = ++this.generation
    this.activeConnector = connector

    try {
      await connector.connect(deviceId)
      this.assertActive(generation, connector)

      const discovered = await connector.discoverGattServicesDetailed()
      this.assertActive(generation, connector)
      const inventory = buildGattInventory(discovered)

      const firmware = await this.readFirmwareEvidence(profile, inventory, connector, generation)
      this.assertActive(generation, connector)

      const variantSelection = selectDeviceProfileVariant(
        profile,
        inventory,
        firmware.evidence,
      )
      if (variantSelection.status !== 'selected' || !variantSelection.selectedVariant) {
        return {
          status: 'variant-unresolved',
          deviceId,
          profileId: profile.id,
          inventory,
          firmwareEvidence: firmware.evidence,
          firmwareReadFailures: firmware.failures,
          variantSelection,
          reason: variantSelection.reason,
        }
      }

      const selectedVariant = variantSelection.selectedVariant
      const endpointResolution = resolveDeviceGattEndpoints(selectedVariant, inventory)
      if (endpointResolution.status !== 'resolved') {
        return {
          status: 'endpoints-unresolved',
          deviceId,
          profileId: profile.id,
          inventory,
          firmwareEvidence: firmware.evidence,
          firmwareReadFailures: firmware.failures,
          variantSelection,
          selectedVariantId: selectedVariant.id,
          endpointResolution,
          reason: 'Variant 已确定，但 GATT 端点未全部确定',
        }
      }

      const gattProfile = toGattProfile(selectedVariant, endpointResolution)
      return {
        status: 'ready',
        deviceId,
        profileId: profile.id,
        inventory,
        firmwareEvidence: firmware.evidence,
        firmwareReadFailures: firmware.failures,
        variantSelection,
        selectedVariantId: selectedVariant.id,
        endpointResolution,
        gattProfile,
        reason: '设备身份、Variant 和 GATT 候选端点均已确定，可交给 P5 Runtime',
      }
    } finally {
      try { await connector.disconnect() } catch (_error) { /* Preserve inspection result/error. */ }
      if (this.activeConnector === connector) {
        this.activeConnector = null
        this.busy = false
      }
    }
  }

  /** Cancel the active inspection; a late connect/read result cannot be used. */
  async cancel(): Promise<void> {
    this.generation += 1
    const connector = this.activeConnector
    if (connector) {
      try { await connector.disconnect() } catch (_error) { /* Cancellation still invalidates the result. */ }
    }
  }

  private assertActive(
    generation: number,
    connector: DeviceProfileBindingConnector,
  ): void {
    if (generation !== this.generation || this.activeConnector !== connector) {
      throw new DeviceBindingCancelledError()
    }
  }

  private async readFirmwareEvidence(
    profile: DeviceProfileV5,
    inventory: GattInventory,
    connector: DeviceProfileBindingConnector,
    generation: number,
  ): Promise<{ evidence: FirmwareVersionEvidence[]; failures: FirmwareReadFailure[] }> {
    const evidence: FirmwareVersionEvidence[] = []
    const failures: FirmwareReadFailure[] = []
    const cache = new Map<string, FirmwareReadCacheEntry>()

    for (const variant of profile.variants) {
      const rule = variant.match?.firmwareVersion
      if (!rule) continue
      this.assertActive(generation, connector)

      const serviceUuid = safeNormalizeUuid(rule.serviceUuid)
      const characteristicUuid = safeNormalizeUuid(rule.characteristicUuid)
      if (!serviceUuid || !characteristicUuid) continue
      const key = serviceUuid + '/' + characteristicUuid

      let entry = cache.get(key)
      if (!entry) {
        const located = locateFirmwareEndpoint(inventory, rule)
        if ('reason' in located) {
          entry = {
            failure: {
              serviceUuid: rule.serviceUuid,
              characteristicUuid: rule.characteristicUuid,
              reason: located.reason,
              message: located.message,
            },
          }
        } else {
          try {
            const bytes = await connector.read(
              located.service.uuid,
              located.characteristic.uuid,
              5000,
            )
            this.assertActive(generation, connector)
            entry = { bytes }
          } catch (error) {
            if (generation !== this.generation || this.activeConnector !== connector) {
              throw new DeviceBindingCancelledError()
            }
            entry = {
              failure: {
                serviceUuid: rule.serviceUuid,
                characteristicUuid: rule.characteristicUuid,
                reason: 'read-failed',
                message: (error as Error).message || String(error),
              },
            }
          }
        }
        cache.set(key, entry)
      }

      if (entry.failure) {
        if (!failures.some(item =>
          safeNormalizeUuid(item.serviceUuid) === serviceUuid &&
          safeNormalizeUuid(item.characteristicUuid) === characteristicUuid,
        )) failures.push(entry.failure)
        continue
      }

      try {
        evidence.push({
          serviceUuid: rule.serviceUuid,
          characteristicUuid: rule.characteristicUuid,
          encoding: rule.encoding,
          value: decodeFirmwareVersion(entry.bytes as ArrayBuffer, rule.encoding),
        })
      } catch (error) {
        if (!failures.some(item =>
          safeNormalizeUuid(item.serviceUuid) === serviceUuid &&
          safeNormalizeUuid(item.characteristicUuid) === characteristicUuid,
        )) {
          failures.push({
            serviceUuid: rule.serviceUuid,
            characteristicUuid: rule.characteristicUuid,
            reason: 'decode-failed',
            message: (error as Error).message || String(error),
          })
        }
      }
    }

    return { evidence, failures }
  }
}

function safeNormalizeUuid(value: string): string | null {
  try { return normalizeUuid(value) } catch (_error) { return null }
}

function locateFirmwareEndpoint(
  inventory: GattInventory,
  rule: FirmwareVersionReadRule,
): FirmwareEndpoint | { reason: FirmwareReadFailureReason; message: string } {
  const serviceUuid = safeNormalizeUuid(rule.serviceUuid)
  const characteristicUuid = safeNormalizeUuid(rule.characteristicUuid)
  if (!serviceUuid || !characteristicUuid) {
    return { reason: 'service-not-found', message: '固件版本规则中的 UUID 无效' }
  }

  const services = inventory.services.filter(item => item.normalizedUuid === serviceUuid)
  if (services.length === 0) {
    return { reason: 'service-not-found', message: '未发现固件版本读取 Service' }
  }
  if (services.length > 1 || services.some(item => item.duplicateUuid)) {
    return { reason: 'duplicate-service', message: '固件版本读取 Service UUID 重复' }
  }

  const service = services[0]
  if (service.discoveryStatus === 'error') {
    return {
      reason: 'service-discovery-failed',
      message: '固件版本读取 Service 的 Characteristics 发现失败：' + (service.error || '未知错误'),
    }
  }

  const characteristics = service.characteristics.filter(item => item.normalizedUuid === characteristicUuid)
  if (characteristics.length === 0) {
    return { reason: 'characteristic-not-found', message: '未发现固件版本读取 Characteristic' }
  }
  if (characteristics.length > 1 || characteristics.some(item => item.duplicateUuid)) {
    return { reason: 'duplicate-characteristic', message: '固件版本读取 Characteristic UUID 重复' }
  }

  const characteristic = characteristics[0]
  if (!characteristic.properties.read) {
    return { reason: 'not-readable', message: '固件版本 Characteristic 不支持 Read' }
  }

  return { service, characteristic }
}

/** Decode exactly the bytes returned by the documented firmware-version endpoint. */
export function decodeFirmwareVersion(
  buffer: ArrayBuffer,
  encoding: FirmwareVersionReadRule['encoding'],
): string {
  const bytes = new Uint8Array(buffer)
  if (encoding === 'hex') {
    return Array.from(bytes).map(value => value.toString(16).padStart(2, '0')).join('').toUpperCase()
  }
  if (encoding === 'ascii') {
    let result = ''
    for (const value of bytes) {
      if (value > 0x7F) throw new Error('固件版本数据包含非 ASCII 字节')
      result += String.fromCharCode(value)
    }
    return result
  }

  const encoded = Array.from(bytes)
    .map(value => '%' + value.toString(16).padStart(2, '0'))
    .join('')
  try {
    return decodeURIComponent(encoded)
  } catch (_error) {
    throw new Error('固件版本数据不是有效的 UTF-8')
  }
}
