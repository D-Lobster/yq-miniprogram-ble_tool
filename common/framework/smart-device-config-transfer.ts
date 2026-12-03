/**
 * @file smart-device-config-transfer.ts
 * @brief Version-agnostic import adapter for all supported YQ BLE device configurations.
 *
 * The UI imports one concept: a device configuration. Legacy card JSON and
 * current smart-device profile JSON are normalized into the same runtime model.
 */
import type { CustomBleCard } from './custom-card-types'
import { parseCardConfigText } from './card-config-transfer'
import { migrateV4CardToDeviceProfile } from './device-profile-migration'
import {
  DEVICE_PROFILE_FORMAT,
  DEVICE_PROFILE_SCHEMA_VERSION,
  validateDeviceProfile,
} from './device-profile-types'
import type { DeviceProfileV5 } from './device-profile-types'
import { parseDeviceProfileText } from './device-profile-transfer'

export interface SmartDeviceConfigImportResult {
  profile: DeviceProfileV5
  /** Kept for diagnostics/tests only; never show schema generations in the UI. */
  sourceKind: 'legacy-card' | 'device-profile'
}

export const MAX_SMART_DEVICE_CONFIG_TEXT_LENGTH = 256 * 1024

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isLegacyCard(root: Record<string, unknown>): boolean {
  if (root.format === 'yq-ble-card') return true
  if (root.schemaVersion === 4) return true
  return isRecord(root.card) && root.card.schemaVersion === 4
}

function isDeviceProfile(root: Record<string, unknown>): boolean {
  if (root.format === DEVICE_PROFILE_FORMAT) return true
  if (root.schemaVersion === DEVICE_PROFILE_SCHEMA_VERSION) return true
  return isRecord(root.profile) && root.profile.schemaVersion === DEVICE_PROFILE_SCHEMA_VERSION
}

/**
 * Parse, validate and normalize supported input shapes into the single
 * DeviceProfile runtime model. No user-facing V4/V5 choice is required.
 */
export function parseSmartDeviceConfigText(text: string): SmartDeviceConfigImportResult {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('设备配置不能为空，请粘贴完整 JSON 或选择配置文件')
  }
  if (text.length > MAX_SMART_DEVICE_CONFIG_TEXT_LENGTH) {
    throw new Error('设备配置超过 256 KB，请检查文件内容')
  }

  let parsed: unknown
  try { parsed = JSON.parse(text) }
  catch (error) { throw new Error('JSON 格式错误：' + (error as Error).message) }

  if (!isRecord(parsed)) throw new Error('配置根节点必须是 JSON 对象')

  if (isDeviceProfile(parsed)) {
    const profileText = parsed.format === DEVICE_PROFILE_FORMAT || parsed.schemaVersion === DEVICE_PROFILE_SCHEMA_VERSION
      ? text
      : JSON.stringify(parsed.profile)
    const profile = parseDeviceProfileText(profileText)
    if (!profile.controlPanel) {
      throw new Error('设备配置缺少控制界面定义，请补充 controlPanel.protocol 和 controlPanel.controls')
    }
    return { profile, sourceKind: 'device-profile' }
  }

  if (isLegacyCard(parsed)) {
    const cardText = parsed.format === 'yq-ble-card' || parsed.schemaVersion === 4
      ? text
      : JSON.stringify(parsed.card)
    const card = parseCardConfigText(cardText) as CustomBleCard
    if (!card || card.schemaVersion !== 4) {
      throw new Error('无法识别设备卡片结构，请检查配置文件')
    }
    const profile = migrateV4CardToDeviceProfile(card)
    const validation = validateDeviceProfile(profile)
    if (!validation.valid) throw new Error('设备配置校验失败：' + validation.errors.join('；'))
    return { profile, sourceKind: 'legacy-card' }
  }

  if (typeof parsed.format === 'string') {
    throw new Error('无法识别该配置文件类型，请使用本工具导出的设备配置 JSON')
  }
  throw new Error('无法识别设备配置格式：请提供完整设备配置 JSON')
}
