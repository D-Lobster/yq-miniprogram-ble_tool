/**
 * @file device-profile-migration.ts
 * @brief Convert an existing Custom BLE Card V4 into an independent Engine Profile V5.
 */

import {
  CUSTOM_CARD_SCHEMA_VERSION,
  getEndpointProperties,
  normalizeUuid,
} from './custom-card-types'
import type { CustomBleCard, GattEndpoint } from './custom-card-types'
import { validateDeviceProfile } from './device-profile-types'
import type { DeviceProfileV5, GattEndpointCandidate } from './device-profile-types'

function migrateEndpoint(endpoint?: GattEndpoint): GattEndpointCandidate[] {
  if (!endpoint) return []
  const properties = getEndpointProperties(endpoint)
  if (properties.length === 0) {
    throw new Error('V4 GATT 端点缺少 properties / expected，无法安全迁移')
  }
  return [{
    serviceUuid: normalizeUuid(endpoint.serviceUuid),
    characteristicUuid: normalizeUuid(endpoint.characteristicUuid),
    properties,
  }]
}

function migrateObservedDevice(card: CustomBleCard): DeviceProfileV5['observedDevice'] {
  if (!card.device) return undefined
  const uuids = (card.device.advertisedServiceUuids || []).flatMap(value => {
    try { return [normalizeUuid(value)] } catch (_error) { return [] }
  })
  const uniqueUuids = Array.from(new Set(uuids))
  const name = (card.device.name || '').trim() || undefined
  if (!name && uniqueUuids.length === 0) return undefined
  return {
    name,
    advertisedServiceUuids: uniqueUuids.length ? uniqueUuids : undefined,
  }
}

/**
 * This migration intentionally does not infer identity rules from the last
 * connected device snapshot. A historical name/advertisement is evidence,
 * not a reliable model identity rule.
 */
export function migrateV4CardToDeviceProfile(card: CustomBleCard): DeviceProfileV5 {
  if (!card || card.schemaVersion !== CUSTOM_CARD_SCHEMA_VERSION) {
    throw new Error('仅支持从 Custom BLE Card Schema V4 迁移')
  }
  if (!card.id || !card.name) throw new Error('V4 卡片缺少 id 或 name')

  const profile: DeviceProfileV5 = {
    schemaVersion: 5,
    id: 'profile_' + card.id,
    name: card.name,
    description: card.description,
    controlPanel: {
      icon: card.icon,
      color: card.color,
      ...(card.ui ? { ui: { ...card.ui } } : {}),
      protocol: JSON.parse(JSON.stringify(card.protocol)),
      controls: JSON.parse(JSON.stringify(card.controls)),
    },
    matchRules: {},
    variants: [{
      id: 'default',
      label: 'V4 legacy GATT',
      priority: 0,
      fallback: true,
      gatt: {
        write: migrateEndpoint(card.gatt && card.gatt.write),
        rx: migrateEndpoint(card.gatt && card.gatt.rx),
        read: migrateEndpoint(card.gatt && card.gatt.read),
        mtu: card.gatt && card.gatt.mtu,
      },
    }],
    observedDevice: migrateObservedDevice(card),
    source: {
      kind: 'migrated-v4-card',
      sourceCardId: card.id,
      sourceCardSchemaVersion: 4,
    },
  }

  const validation = validateDeviceProfile(profile)
  if (!validation.valid) {
    throw new Error('V4 → V5 迁移结果校验失败：' + validation.errors.join('；'))
  }
  return profile
}
