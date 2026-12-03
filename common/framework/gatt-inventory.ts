/**
 * @file gatt-inventory.ts
 * @brief Stable, diagnostic GATT inventory independent from device matching.
 */

import type { BLECharacteristic, BLEServiceDiscoveryResult, BleConnector } from '../ble/ble-connector'
import { normalizeUuid } from './custom-card-types'

export const GATT_INVENTORY_SCHEMA_VERSION = 1 as const

export type GattInventoryStatus = 'complete' | 'partial'
export type GattDiscoveryStatus = 'success' | 'error'
export type GattDiagnosticSeverity = 'info' | 'warning' | 'error'

export type GattDiagnosticCode =
  | 'NO_SERVICES'
  | 'INVALID_SERVICE_UUID'
  | 'DUPLICATE_SERVICE_UUID'
  | 'CHARACTERISTIC_DISCOVERY_FAILED'
  | 'INVALID_CHARACTERISTIC_UUID'
  | 'DUPLICATE_CHARACTERISTIC_UUID'

export interface GattCharacteristicPropertyFlags {
  read: boolean
  write: boolean
  writeDefault: boolean
  writeNoResponse: boolean
  notify: boolean
  indicate: boolean
}

export interface GattInventoryCharacteristic {
  uuid: string
  normalizedUuid: string | null
  properties: GattCharacteristicPropertyFlags
  propertyNames: string[]
  duplicateUuid: boolean
}

export interface GattInventoryService {
  uuid: string
  normalizedUuid: string | null
  isPrimary: boolean
  discoveryStatus: GattDiscoveryStatus
  characteristics: GattInventoryCharacteristic[]
  error?: string
  duplicateUuid: boolean
}

export interface GattInventoryDiagnostic {
  severity: GattDiagnosticSeverity
  code: GattDiagnosticCode
  message: string
  serviceUuid?: string
  characteristicUuid?: string
}

export interface GattInventory {
  schemaVersion: typeof GATT_INVENTORY_SCHEMA_VERSION
  source: 'wechat-miniprogram'
  discoveredAt: number
  status: GattInventoryStatus
  serviceCount: number
  characteristicCount: number
  services: GattInventoryService[]
  diagnostics: GattInventoryDiagnostic[]
}

export interface GattInventoryConnector {
  isConnected(): boolean
  discoverGattServicesDetailed(): Promise<BLEServiceDiscoveryResult[]>
}

function safeNormalizeUuid(uuid: string): string | null {
  try { return normalizeUuid(uuid) }
  catch (_error) { return null }
}

function compareUuid(left: { uuid: string; normalizedUuid: string | null }, right: { uuid: string; normalizedUuid: string | null }): number {
  const a = (left.normalizedUuid || left.uuid).toUpperCase()
  const b = (right.normalizedUuid || right.uuid).toUpperCase()
  return a.localeCompare(b) || left.uuid.localeCompare(right.uuid)
}

function compareCharacteristicSource(left: BLECharacteristic, right: BLECharacteristic): number {
  const uuidOrder = compareUuid(
    { uuid: left.uuid, normalizedUuid: safeNormalizeUuid(left.uuid) },
    { uuid: right.uuid, normalizedUuid: safeNormalizeUuid(right.uuid) },
  )
  if (uuidOrder !== 0) return uuidOrder
  return JSON.stringify(cloneProperties(left.properties))
    .localeCompare(JSON.stringify(cloneProperties(right.properties)))
}

function compareServiceSource(left: BLEServiceDiscoveryResult, right: BLEServiceDiscoveryResult): number {
  const uuidOrder = compareUuid(
    { uuid: left.uuid, normalizedUuid: safeNormalizeUuid(left.uuid) },
    { uuid: right.uuid, normalizedUuid: safeNormalizeUuid(right.uuid) },
  )
  if (uuidOrder !== 0) return uuidOrder

  const serviceKey = (service: BLEServiceDiscoveryResult) => JSON.stringify({
    isPrimary: service.isPrimary,
    discoveryStatus: service.characteristics === null ? 'error' : 'success',
    characteristics: [...(service.characteristics || [])]
      .sort(compareCharacteristicSource)
      .map(characteristic => ({
        uuid: safeNormalizeUuid(characteristic.uuid) || characteristic.uuid.toUpperCase(),
        properties: cloneProperties(characteristic.properties),
      })),
  })
  return serviceKey(left).localeCompare(serviceKey(right))
}

function cloneProperties(source: BLECharacteristic['properties']): GattCharacteristicPropertyFlags {
  return {
    read: source.read === true,
    write: source.write === true,
    writeDefault: source.writeDefault === true,
    writeNoResponse: source.writeNoResponse === true,
    notify: source.notify === true,
    indicate: source.indicate === true,
  }
}

function getPropertyNames(properties: GattCharacteristicPropertyFlags): string[] {
  const names: string[] = []
  if (properties.read) names.push('read')
  if (properties.write) names.push('write')
  if (properties.writeDefault) names.push('writeDefault')
  if (properties.writeNoResponse) names.push('writeNoResponse')
  if (properties.notify) names.push('notify')
  if (properties.indicate) names.push('indicate')
  return names
}

/**
 * Convert platform discovery results into a deterministic, serializable inventory.
 * No deviceId, address, name, or other per-installation identifier is retained.
 */
export function buildGattInventory(
  discovered: BLEServiceDiscoveryResult[],
  discoveredAt = Date.now(),
): GattInventory {
  const sortedInput = [...discovered].sort(compareServiceSource)

  const serviceCounts = new Map<string, number>()
  for (const service of sortedInput) {
    const normalized = safeNormalizeUuid(service.uuid)
    if (normalized) serviceCounts.set(normalized, (serviceCounts.get(normalized) || 0) + 1)
  }

  const diagnostics: GattInventoryDiagnostic[] = []
  if (sortedInput.length === 0) {
    diagnostics.push({
      severity: 'warning',
      code: 'NO_SERVICES',
      message: '平台未返回任何 GATT Service',
    })
  }

  const services: GattInventoryService[] = sortedInput.map(service => {
    const normalizedUuid = safeNormalizeUuid(service.uuid)
    const duplicateUuid = normalizedUuid !== null && (serviceCounts.get(normalizedUuid) || 0) > 1
    if (!normalizedUuid) {
      diagnostics.push({
        severity: 'warning',
        code: 'INVALID_SERVICE_UUID',
        message: 'Service UUID 无法归一化：' + service.uuid,
        serviceUuid: service.uuid,
      })
    }
    if (duplicateUuid) {
      diagnostics.push({
        severity: 'warning',
        code: 'DUPLICATE_SERVICE_UUID',
        message: '发现重复的归一化 Service UUID：' + normalizedUuid,
        serviceUuid: service.uuid,
      })
    }

    if (service.characteristics === null) {
      diagnostics.push({
        severity: 'error',
        code: 'CHARACTERISTIC_DISCOVERY_FAILED',
        message: 'Service ' + service.uuid + ' 的 Characteristics 发现失败：' + (service.error || '未知错误'),
        serviceUuid: service.uuid,
      })
      return {
        uuid: service.uuid,
        normalizedUuid,
        isPrimary: service.isPrimary,
        discoveryStatus: 'error',
        characteristics: [],
        error: service.error || '未知错误',
        duplicateUuid,
      }
    }

    const sortedCharacteristics = [...service.characteristics].map(characteristic => ({
      source: characteristic,
      normalizedUuid: safeNormalizeUuid(characteristic.uuid),
    })).sort((a, b) => {
      const uuidOrder = compareUuid(
        { uuid: a.source.uuid, normalizedUuid: a.normalizedUuid },
        { uuid: b.source.uuid, normalizedUuid: b.normalizedUuid },
      )
      if (uuidOrder !== 0) return uuidOrder
      return JSON.stringify(cloneProperties(a.source.properties))
        .localeCompare(JSON.stringify(cloneProperties(b.source.properties)))
    })

    const characteristicCounts = new Map<string, number>()
    for (const characteristic of sortedCharacteristics) {
      if (characteristic.normalizedUuid) {
        characteristicCounts.set(
          characteristic.normalizedUuid,
          (characteristicCounts.get(characteristic.normalizedUuid) || 0) + 1,
        )
      }
    }

    const characteristics: GattInventoryCharacteristic[] = sortedCharacteristics.map(item => {
      const duplicate = item.normalizedUuid !== null &&
        (characteristicCounts.get(item.normalizedUuid) || 0) > 1
      if (!item.normalizedUuid) {
        diagnostics.push({
          severity: 'warning',
          code: 'INVALID_CHARACTERISTIC_UUID',
          message: 'Characteristic UUID 无法归一化：' + item.source.uuid,
          serviceUuid: service.uuid,
          characteristicUuid: item.source.uuid,
        })
      }
      if (duplicate) {
        diagnostics.push({
          severity: 'warning',
          code: 'DUPLICATE_CHARACTERISTIC_UUID',
          message: 'Service 内发现重复的归一化 Characteristic UUID：' + item.normalizedUuid,
          serviceUuid: service.uuid,
          characteristicUuid: item.source.uuid,
        })
      }
      const properties = cloneProperties(item.source.properties)
      return {
        uuid: item.source.uuid,
        normalizedUuid: item.normalizedUuid,
        properties,
        propertyNames: getPropertyNames(properties),
        duplicateUuid: duplicate,
      }
    })

    return {
      uuid: service.uuid,
      normalizedUuid,
      isPrimary: service.isPrimary,
      discoveryStatus: 'success',
      characteristics,
      duplicateUuid,
    }
  })

  const characteristicCount = services.reduce((count, service) => count + service.characteristics.length, 0)
  const hasFailure = services.some(service => service.discoveryStatus === 'error')

  return {
    schemaVersion: GATT_INVENTORY_SCHEMA_VERSION,
    source: 'wechat-miniprogram',
    discoveredAt,
    status: hasFailure ? 'partial' : 'complete',
    serviceCount: services.length,
    characteristicCount,
    services,
    diagnostics,
  }
}

/** A stable structural key for comparing repeated discoveries; timestamps and error text are excluded. */
export function getGattInventoryStructureKey(inventory: GattInventory): string {
  return JSON.stringify({
    schemaVersion: inventory.schemaVersion,
    services: inventory.services.map(service => ({
      uuid: service.normalizedUuid || service.uuid.toUpperCase(),
      isPrimary: service.isPrimary,
      discoveryStatus: service.discoveryStatus,
      characteristics: service.characteristics.map(characteristic => ({
        uuid: characteristic.normalizedUuid || characteristic.uuid.toUpperCase(),
        properties: characteristic.properties,
      })),
    })),
  })
}

/** Discover a connected device and convert the result into an inventory snapshot. */
export async function discoverGattInventory(
  connector: GattInventoryConnector | BleConnector,
): Promise<GattInventory> {
  if (!connector.isConnected()) throw new Error('设备尚未连接，无法生成 GATT Inventory')
  const discovered = await connector.discoverGattServicesDetailed()
  if (!connector.isConnected()) throw new Error('GATT Inventory 发现期间设备连接已断开')
  return buildGattInventory(discovered)
}
