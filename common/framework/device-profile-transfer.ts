/**
 * @file device-profile-transfer.ts
 * @brief Import/export for YQ Smart BLE Engine V5 device profiles.
 */

import {
  DEVICE_PROFILE_FORMAT,
  DEVICE_PROFILE_FORMAT_VERSION,
  DEVICE_PROFILE_SCHEMA_VERSION,
  cloneDeviceProfile,
  validateDeviceProfile,
} from './device-profile-types'
import type { DeviceProfileV5 } from './device-profile-types'

export const MAX_DEVICE_PROFILE_TEXT_LENGTH = 256 * 1024

export interface PortableDeviceProfile {
  format: typeof DEVICE_PROFILE_FORMAT
  formatVersion: typeof DEVICE_PROFILE_FORMAT_VERSION
  profile: DeviceProfileV5
}

export function serializeDeviceProfile(source: DeviceProfileV5): string {
  const validation = validateDeviceProfile(source)
  if (!validation.valid) throw new Error(validation.errors.join('\n'))
  const profile = cloneDeviceProfile(source)
  return JSON.stringify({
    format: DEVICE_PROFILE_FORMAT,
    formatVersion: DEVICE_PROFILE_FORMAT_VERSION,
    profile,
  } satisfies PortableDeviceProfile, null, 2)
}

export function parseDeviceProfileText(text: string): DeviceProfileV5 {
  if (typeof text !== 'string' || !text.trim()) throw new Error('设备配置文本不能为空')
  if (text.length > MAX_DEVICE_PROFILE_TEXT_LENGTH) {
    throw new Error('设备配置文本超过 256 KB')
  }

  let parsed: unknown
  try { parsed = JSON.parse(text) }
  catch (error) { throw new Error('JSON 格式错误：' + (error as Error).message) }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('配置根节点必须是 JSON 对象')
  }

  const root = parsed as Record<string, unknown>
  let profile: unknown = parsed
  if (root.format !== undefined) {
    if (root.format !== DEVICE_PROFILE_FORMAT) throw new Error('文件类型不是 YQ Smart BLE Device Profile')
    if (root.formatVersion !== DEVICE_PROFILE_FORMAT_VERSION) {
      throw new Error('设备配置交换格式版本不受支持')
    }
    profile = root.profile
  }

  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
    throw new Error('配置文件缺少 profile 对象')
  }
  const rawCandidate = profile as Record<string, unknown>
  // Compatibility: early AI-generated V5 profiles sometimes emitted source as
  // a free-form string. Normalize it to the typed source object and preserve
  // the original provenance text instead of rejecting an otherwise valid profile.
  const candidate = (typeof rawCandidate.source === 'string'
    ? {
      ...rawCandidate,
      source: {
        kind: 'ai-generated',
        ...(rawCandidate.source.trim() ? { description: rawCandidate.source.trim() } : {}),
      },
    }
    : rawCandidate) as unknown as DeviceProfileV5
  if (candidate.schemaVersion !== DEVICE_PROFILE_SCHEMA_VERSION) {
    throw new Error('设备配置 Schema 版本不受支持')
  }
  const validation = validateDeviceProfile(candidate)
  if (!validation.valid) throw new Error(validation.errors.join('\n'))
  return cloneDeviceProfile(candidate)
}
