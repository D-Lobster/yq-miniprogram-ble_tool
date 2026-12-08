/**
 * @file device-profile-types.ts
 * @brief YQ Smart BLE Engine V5 device profile model and validation.
 *
 * This schema is deliberately independent from CustomBleCard schema V4.
 */

import { createDefaultProtocol, normalizeUuid, validateCard } from './custom-card-types'
import type { CardUiConfig, ControlConfig, CustomBleCard, EndpointCapability, ProtocolConfig } from './custom-card-types'
import { validateControlCommand } from './command-codec'
import { validateFrameSchema } from './frame-parser'

export const DEVICE_PROFILE_SCHEMA_VERSION = 5 as const
export const DEVICE_PROFILE_FORMAT = 'yq-ble-device-profile' as const
export const DEVICE_PROFILE_FORMAT_VERSION = 1 as const

export type DeviceProfileEncoding = 'hex' | 'ascii' | 'utf8'

export interface AdvertisedNameRule {
  exact?: string[]
  prefixes?: string[]
}

export interface DeviceIdentityRules {
  /** If configured, the advertised local/name must match one of these values. */
  advertisedName?: AdvertisedNameRule
  /** If configured, at least one advertised Service UUID must match. */
  advertisedServiceUuidsAnyOf?: string[]
}

export interface FirmwareVersionReadRule {
  /** Firmware version is obtained only from an explicitly documented readable characteristic. */
  serviceUuid: string
  characteristicUuid: string
  encoding: DeviceProfileEncoding
  exact?: string[]
  prefixes?: string[]
}

export interface GattFingerprintCharacteristic {
  serviceUuid: string
  characteristicUuid: string
  propertiesAnyOf?: EndpointCapability[]
}

export interface GattFingerprintRule {
  /** Every listed Service UUID must be present. */
  requiredServiceUuids?: string[]
  /** Every listed characteristic signature must be present. */
  requiredCharacteristics?: GattFingerprintCharacteristic[]
}

export interface DeviceProfileVariantMatch {
  firmwareVersion?: FirmwareVersionReadRule
  gattFingerprint?: GattFingerprintRule
}

export interface GattEndpointCandidate {
  serviceUuid: string
  characteristicUuid: string
  /** Supported properties in preference order; not a claim that every property exists. */
  properties: EndpointCapability[]
}

export interface DeviceGattCandidates {
  /** Candidate array order is the explicit preference order. */
  write: GattEndpointCandidate[]
  rx: GattEndpointCandidate[]
  read: GattEndpointCandidate[]
  mtu?: number
}

export interface DeviceProfileVariant {
  id: string
  label?: string
  /** 0 is reserved for the fallback variant; other variants use 1..10000. */
  priority: number
  /** Exactly one fallback variant is required. */
  fallback: boolean
  /** Non-fallback variants must provide at least one deterministic match condition. */
  match?: DeviceProfileVariantMatch
  gatt: DeviceGattCandidates
}

export interface ObservedDeviceEvidence {
  /** Historical observation only. It is not automatically promoted to an identity rule. */
  name?: string
  advertisedServiceUuids?: string[]
}

export interface DeviceProfileSource {
  kind: 'manual' | 'ai-generated' | 'migrated-v4-card'
  /** Optional provenance text, preserved when importing early AI-generated profiles. */
  description?: string
  sourceCardId?: string
  sourceCardSchemaVersion?: 4
}

export interface DeviceProfileControlPanel {
  /** Optional presentation hints; controls are rendered by the V5 runtime, not stored as a V4 card. */
  icon?: string
  color?: string
  ui?: CardUiConfig
  protocol: ProtocolConfig
  controls: ControlConfig[]
}

export interface DeviceProfileV5 {
  schemaVersion: typeof DEVICE_PROFILE_SCHEMA_VERSION
  id: string
  name: string
  description?: string
  /** Complete application protocol and control definitions for scan-connect-use. */
  controlPanel?: DeviceProfileControlPanel
  matchRules: DeviceIdentityRules
  variants: DeviceProfileVariant[]
  observedDevice?: ObservedDeviceEvidence
  source?: DeviceProfileSource
}

export interface DeviceProfileValidationResult {
  valid: boolean
  errors: string[]
}

const ALL_PROPERTIES: EndpointCapability[] = [
  'write', 'writeNoResponse', 'notify', 'indicate', 'read',
]

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function validateTextList(
  values: unknown,
  label: string,
  errors: string[],
  maxItems = 32,
): void {
  if (!Array.isArray(values) || values.length === 0 || values.length > maxItems) {
    errors.push(label + ' 必须是 1~' + maxItems + ' 项的数组')
    return
  }
  const seen = new Set<string>()
  for (const value of values) {
    if (typeof value !== 'string' || !value.trim()) {
      errors.push(label + ' 包含空字符串或非字符串')
      continue
    }
    const key = value.trim().toLowerCase()
    if (seen.has(key)) errors.push(label + ' 存在重复项：' + value)
    seen.add(key)
  }
}

function validateUuidList(values: unknown, label: string, errors: string[]): void {
  if (!Array.isArray(values) || values.length === 0 || values.length > 32) {
    errors.push(label + ' 必须是 1~32 项的 UUID 数组')
    return
  }
  const seen = new Set<string>()
  for (const value of values) {
    try {
      const uuid = normalizeUuid(String(value))
      if (seen.has(uuid)) errors.push(label + ' 存在重复 UUID：' + String(value))
      seen.add(uuid)
    } catch (error) {
      errors.push(label + ' ' + (error as Error).message)
    }
  }
}

function validateIdentityRules(rules: DeviceIdentityRules, errors: string[]): void {
  if (!isObject(rules)) {
    errors.push('matchRules 必须是对象')
    return
  }
  const nameRule = rules.advertisedName
  if (nameRule !== undefined) {
    if (!isObject(nameRule)) {
      errors.push('advertisedName 必须是对象')
    } else {
      if (nameRule.exact !== undefined) validateTextList(nameRule.exact, 'advertisedName.exact', errors)
      if (nameRule.prefixes !== undefined) validateTextList(nameRule.prefixes, 'advertisedName.prefixes', errors)
      if (nameRule.exact === undefined && nameRule.prefixes === undefined) {
        errors.push('advertisedName 至少配置 exact 或 prefixes')
      }
    }
  }
  if (rules.advertisedServiceUuidsAnyOf !== undefined) {
    validateUuidList(rules.advertisedServiceUuidsAnyOf, 'advertisedServiceUuidsAnyOf', errors)
  }
}

function validateEndpointCandidates(
  values: unknown,
  role: 'write' | 'rx' | 'read',
  errors: string[],
): void {
  if (!Array.isArray(values) || values.length > 8) {
    errors.push(role + ' 候选端点必须是 0~8 项的数组')
    return
  }
  const allowed = role === 'write'
    ? ['write', 'writeNoResponse']
    : role === 'rx'
      ? ['notify', 'indicate']
      : ['read']
  const seen = new Set<string>()

  values.forEach((candidate, index) => {
    const label = role + '[' + index + ']'
    if (!isObject(candidate)) {
      errors.push(label + ' 必须是对象')
      return
    }
    let serviceUuid = ''
    let characteristicUuid = ''
    try { serviceUuid = normalizeUuid(String(candidate.serviceUuid || '')) }
    catch (error) { errors.push(label + ' Service ' + (error as Error).message) }
    try { characteristicUuid = normalizeUuid(String(candidate.characteristicUuid || '')) }
    catch (error) { errors.push(label + ' Characteristic ' + (error as Error).message) }

    if (serviceUuid && characteristicUuid) {
      const key = serviceUuid + '/' + characteristicUuid
      if (seen.has(key)) errors.push(label + ' 与同角色其他候选端点重复：' + key)
      seen.add(key)
    }

    const properties = candidate.properties
    if (!Array.isArray(properties) || properties.length === 0 || properties.length > 2) {
      errors.push(label + ' properties 必须包含 1~2 个有序属性')
      return
    }
    const propertySeen = new Set<string>()
    for (const property of properties) {
      if (typeof property !== 'string' || !allowed.includes(property)) {
        errors.push(label + ' 不允许属性：' + String(property))
      }
      if (propertySeen.has(String(property))) errors.push(label + ' properties 存在重复项')
      propertySeen.add(String(property))
    }
  })
}

function validateFirmwareRule(rule: FirmwareVersionReadRule, label: string, errors: string[]): void {
  if (!isObject(rule)) {
    errors.push(label + ' 必须是对象')
    return
  }
  try { normalizeUuid(String(rule.serviceUuid || '')) }
  catch (error) { errors.push(label + ' Service ' + (error as Error).message) }
  try { normalizeUuid(String(rule.characteristicUuid || '')) }
  catch (error) { errors.push(label + ' Characteristic ' + (error as Error).message) }
  if (!['hex', 'ascii', 'utf8'].includes(String(rule.encoding))) {
    errors.push(label + ' encoding 无效')
  }
  if (rule.exact !== undefined) validateTextList(rule.exact, label + '.exact', errors)
  if (rule.prefixes !== undefined) validateTextList(rule.prefixes, label + '.prefixes', errors)
  if (rule.exact === undefined && rule.prefixes === undefined) {
    errors.push(label + ' 必须配置 exact 或 prefixes')
  }
}

function validateFingerprint(rule: GattFingerprintRule, label: string, errors: string[]): void {
  if (!isObject(rule)) {
    errors.push(label + ' 必须是对象')
    return
  }
  let conditionCount = 0
  if (rule.requiredServiceUuids !== undefined) {
    validateUuidList(rule.requiredServiceUuids, label + '.requiredServiceUuids', errors)
    conditionCount += Array.isArray(rule.requiredServiceUuids) ? rule.requiredServiceUuids.length : 0
  }
  if (rule.requiredCharacteristics !== undefined) {
    const chars = rule.requiredCharacteristics
    if (!Array.isArray(chars) || chars.length === 0 || chars.length > 32) {
      errors.push(label + '.requiredCharacteristics 必须是 1~32 项数组')
    } else {
      conditionCount += chars.length
      chars.forEach((item, index) => {
        const itemLabel = label + '.requiredCharacteristics[' + index + ']'
        if (!isObject(item)) {
          errors.push(itemLabel + ' 必须是对象')
          return
        }
        try { normalizeUuid(String(item.serviceUuid || '')) }
        catch (error) { errors.push(itemLabel + ' Service ' + (error as Error).message) }
        try { normalizeUuid(String(item.characteristicUuid || '')) }
        catch (error) { errors.push(itemLabel + ' Characteristic ' + (error as Error).message) }
        if (item.propertiesAnyOf !== undefined) {
          if (!Array.isArray(item.propertiesAnyOf) || item.propertiesAnyOf.length === 0 ||
            item.propertiesAnyOf.some(p => !ALL_PROPERTIES.includes(p as EndpointCapability))) {
            errors.push(itemLabel + ' propertiesAnyOf 无效')
          }
        }
      })
    }
  }
  if (conditionCount === 0) errors.push(label + ' 至少需要一个 GATT 指纹条件')
}

function validateVariantMatch(match: DeviceProfileVariantMatch | undefined, label: string, errors: string[]): void {
  if (!isObject(match)) {
    errors.push(label + ' 必须配置匹配条件')
    return
  }
  let conditionCount = 0
  if (match.firmwareVersion !== undefined) {
    validateFirmwareRule(match.firmwareVersion as FirmwareVersionReadRule, label + '.firmwareVersion', errors)
    conditionCount += 1
  }
  if (match.gattFingerprint !== undefined) {
    validateFingerprint(match.gattFingerprint, label + '.gattFingerprint', errors)
    conditionCount += 1
  }
  if (conditionCount === 0) errors.push(label + ' 至少需要 firmwareVersion 或 gattFingerprint')
}

export function validateDeviceProfile(profile: DeviceProfileV5): DeviceProfileValidationResult {
  const errors: string[] = []
  if (!isObject(profile)) return { valid: false, errors: ['设备配置必须是 JSON 对象'] }

  const source = profile as unknown as Record<string, unknown>
  if (source.schemaVersion !== DEVICE_PROFILE_SCHEMA_VERSION) {
    errors.push('设备配置版本必须为 ' + DEVICE_PROFILE_SCHEMA_VERSION)
  }
  if (typeof source.id !== 'string' || !source.id.trim() || source.id.length > 128) {
    errors.push('设备配置 id 必须是 1~128 个字符')
  }
  if (typeof source.name !== 'string' || !source.name.trim() || source.name.length > 64) {
    errors.push('设备名称必须是 1~64 个字符')
  }
  if (source.description !== undefined &&
    (typeof source.description !== 'string' || source.description.length > 256)) {
    errors.push('description 不能超过 256 个字符')
  }

  validateIdentityRules(source.matchRules as DeviceIdentityRules, errors)

  const variants = source.variants
  if (!Array.isArray(variants) || variants.length < 1 || variants.length > 16) {
    errors.push('variants 必须包含 1~16 个配置分支')
  } else {
    const ids = new Set<string>()
    const priorities = new Set<number>()
    let fallbackCount = 0
    variants.forEach((variant, index) => {
      const label = 'variants[' + index + ']'
      if (!isObject(variant)) {
        errors.push(label + ' 必须是对象')
        return
      }
      if (typeof variant.id !== 'string' || !variant.id.trim() || variant.id.length > 64) {
        errors.push(label + ' id 必须是 1~64 个字符')
      } else if (ids.has(variant.id)) {
        errors.push('配置分支 id 重复：' + variant.id)
      } else {
        ids.add(variant.id)
      }
      if (variant.label !== undefined &&
        (typeof variant.label !== 'string' || variant.label.length > 64)) {
        errors.push(label + ' label 不能超过 64 个字符')
      }
      if (!Number.isInteger(variant.priority) || Number(variant.priority) < 0 ||
        Number(variant.priority) > 10000) {
        errors.push(label + ' priority 必须是 0~10000 的整数')
      } else if (priorities.has(Number(variant.priority))) {
        errors.push('配置分支 priority 重复：' + String(variant.priority))
      } else {
        priorities.add(Number(variant.priority))
      }

      if (typeof variant.fallback !== 'boolean') errors.push(label + ' fallback 必须是布尔值')
      if (variant.fallback === true) {
        fallbackCount += 1
        if (variant.priority !== 0) errors.push(label + ' fallback 分支 priority 必须为 0')
        if (variant.match !== undefined) errors.push(label + ' fallback 分支不能配置 match')
      } else {
        if (variant.priority === 0) errors.push(label + ' 非 fallback 分支 priority 必须大于 0')
        validateVariantMatch(variant.match as DeviceProfileVariantMatch, label + '.match', errors)
      }

      if (!isObject(variant.gatt)) {
        errors.push(label + ' 缺少 gatt 对象')
      } else {
        const gatt = variant.gatt as unknown as Record<string, unknown>
        validateEndpointCandidates(gatt.write, 'write', errors)
        validateEndpointCandidates(gatt.rx, 'rx', errors)
        validateEndpointCandidates(gatt.read, 'read', errors)
        if (gatt.mtu !== undefined &&
          (!Number.isInteger(gatt.mtu) || Number(gatt.mtu) < 23 || Number(gatt.mtu) > 517)) {
          errors.push(label + ' mtu 必须在 23~517')
        }
        const match = variant.match
        if (variant.fallback !== true && isObject(match) && isObject(match.firmwareVersion)) {
          const reader = match.firmwareVersion
          const readCandidates = Array.isArray(gatt.read) ? gatt.read : []
          let readerDeclared = false
          for (const candidate of readCandidates) {
            if (!isObject(candidate)) continue
            try {
              if (normalizeUuid(String(candidate.serviceUuid || '')) === normalizeUuid(String(reader.serviceUuid || '')) &&
                normalizeUuid(String(candidate.characteristicUuid || '')) === normalizeUuid(String(reader.characteristicUuid || '')) &&
                Array.isArray(candidate.properties) && candidate.properties.includes('read')) {
                readerDeclared = true
                break
              }
            } catch (_error) { /* UUID validation reports the detailed error above. */ }
          }
          if (!readerDeclared) {
            errors.push(label + ' firmwareVersion 读取特征必须同时声明在 gatt.read 中')
          }
        }
      }
    })
    if (fallbackCount !== 1) errors.push('必须且只能有一个 fallback 配置分支')
  }

  if (source.controlPanel !== undefined) {
    if (!isObject(source.controlPanel)) {
      errors.push('controlPanel 必须是对象')
    } else {
      const panel = source.controlPanel
      if (panel.icon !== undefined && (typeof panel.icon !== 'string' || panel.icon.length > 32)) {
        errors.push('controlPanel.icon 无效')
      }
      if (panel.color !== undefined &&
        (typeof panel.color !== 'string' || !/^#[0-9A-F]{6}$/i.test(panel.color))) {
        errors.push('controlPanel.color 必须是 #RRGGBB')
      }
      const protocol = (panel.protocol || createDefaultProtocol()) as ProtocolConfig
      const controls = (panel.controls === undefined ? [] : panel.controls) as ControlConfig[]
      const cardForValidation: CustomBleCard = {
        schemaVersion: 4,
        id: typeof source.id === 'string' ? source.id : 'profile-validation',
        status: 'verified',
        name: typeof source.name === 'string' ? source.name.slice(0, 24) : 'Device Profile',
        icon: typeof panel.icon === 'string' ? panel.icon : 'bluetooth',
        color: typeof panel.color === 'string' ? panel.color : '#0EA5A0',
        description: typeof source.description === 'string' ? source.description : '',
        ui: panel.ui as CardUiConfig | undefined,
        gatt: {},
        protocol,
        controls,
        createdAt: 0,
        updatedAt: 0,
      }
      const businessValidation = validateCard(cardForValidation)
      businessValidation.errors.forEach(error => errors.push('controlPanel：' + error))
      if (!isObject(panel.protocol) || !Array.isArray(panel.controls)) {
        errors.push('controlPanel 必须同时包含 protocol 和 controls')
      } else {
        if (!isObject(panel.protocol.receiveFrame)) {
          errors.push('controlPanel.protocol 缺少 receiveFrame')
        } else {
          const frameErrors = validateFrameSchema(protocol.receiveFrame)
          frameErrors.forEach(error => errors.push('controlPanel.receiveFrame：' + error))
        }
        controls.forEach((control, index) => {
          try { validateControlCommand(control, protocol) }
          catch (error) { errors.push('controlPanel.controls[' + index + ']：' + (error as Error).message) }
        })
      }
    }
  }

  if (source.observedDevice !== undefined) {
    if (!isObject(source.observedDevice)) {
      errors.push('observedDevice 必须是对象')
    } else {
      const observed = source.observedDevice as Record<string, unknown>
      if (observed.name !== undefined &&
        (typeof observed.name !== 'string' || observed.name.length > 128)) {
        errors.push('observedDevice.name 无效')
      }
      if (observed.advertisedServiceUuids !== undefined) {
        validateUuidList(observed.advertisedServiceUuids, 'observedDevice.advertisedServiceUuids', errors)
      }
      if ('deviceId' in observed) errors.push('observedDevice 不允许包含 deviceId')
    }
  }

  if (source.source !== undefined) {
    if (!isObject(source.source)) {
      errors.push('source 必须是对象')
    } else {
      const sourceKind = String(source.source.kind)
      const supportedSourceKinds = ['manual', 'ai-generated', 'migrated-v4-card']
      if (!supportedSourceKinds.includes(sourceKind)) {
        errors.push('source.kind 无效：' + sourceKind + '；允许值：manual、ai-generated、migrated-v4-card')
      } else {
        if (source.source.description !== undefined &&
          (typeof source.source.description !== 'string' || source.source.description.length > 512)) {
          errors.push('source.description 无效（最多 512 个字符）')
        }
        if (sourceKind === 'migrated-v4-card' &&
          (typeof source.source.sourceCardId !== 'string' || !source.source.sourceCardId.trim() ||
            source.source.sourceCardSchemaVersion !== 4)) {
          errors.push('V4 迁移来源必须包含 sourceCardId 和 sourceCardSchemaVersion=4')
        }
      }
    }
  }

  return { valid: errors.length === 0, errors }
}

export function cloneDeviceProfile(profile: DeviceProfileV5): DeviceProfileV5 {
  return JSON.parse(JSON.stringify(profile)) as DeviceProfileV5
}
