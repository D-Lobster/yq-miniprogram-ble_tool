/**
 * @file device-profile-store.ts
 * @brief Independent local storage for YQ Smart BLE Engine V5 profiles.
 */

import { cloneDeviceProfile, validateDeviceProfile } from './device-profile-types'
import type { DeviceProfileV5 } from './device-profile-types'
import { migrateV4CardToDeviceProfile } from './device-profile-migration'
import { createId } from './custom-card-types'
import type { CustomBleCard } from './custom-card-types'
import { parseDeviceProfileText, serializeDeviceProfile } from './device-profile-transfer'

const STORAGE_KEY = 'yq_smart_ble_device_profiles_v5'
const BACKUP_KEY = 'yq_smart_ble_device_profiles_v5_backup'

interface DeviceProfileEnvelope {
  schemaVersion: 5
  profiles: DeviceProfileV5[]
}

function readRaw(key: string): unknown {
  try { return wx.getStorageSync(key) }
  catch (error) { throw new Error('读取设备配置失败：' + (error as Error).message) }
}

function parseEnvelope(raw: unknown): DeviceProfileEnvelope {
  if (raw === '' || raw === undefined || raw === null) {
    return { schemaVersion: 5, profiles: [] }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('设备配置存储数据已损坏')
  }
  const envelope = raw as Partial<DeviceProfileEnvelope>
  if (envelope.schemaVersion !== 5 || !Array.isArray(envelope.profiles)) {
    throw new Error('设备配置存储版本不受支持')
  }
  const ids = new Set<string>()
  const profiles = envelope.profiles.map(profile => {
    const validation = validateDeviceProfile(profile)
    if (!validation.valid) throw new Error(validation.errors.join('；'))
    if (ids.has(profile.id)) throw new Error('发现重复设备配置 ID：' + profile.id)
    ids.add(profile.id)
    return cloneDeviceProfile(profile)
  })
  return { schemaVersion: 5, profiles }
}

function writeEnvelope(envelope: DeviceProfileEnvelope): void {
  const previous = readRaw(STORAGE_KEY)
  try {
    if (previous !== '' && previous !== undefined) wx.setStorageSync(BACKUP_KEY, previous)
    wx.setStorageSync(STORAGE_KEY, envelope)
  } catch (error) {
    try {
      if (previous !== '' && previous !== undefined) wx.setStorageSync(STORAGE_KEY, previous)
    } catch (_rollbackError) { /* Preserve the original write error. */ }
    throw new Error('保存设备配置失败：' + (error as Error).message)
  }
}

function sortProfiles(profiles: DeviceProfileV5[]): DeviceProfileV5[] {
  return profiles.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

export class DeviceProfileStore {
  list(): DeviceProfileV5[] {
    try {
      return sortProfiles(parseEnvelope(readRaw(STORAGE_KEY)).profiles)
    } catch (primaryError) {
      const backup = readRaw(BACKUP_KEY)
      if (backup !== '' && backup !== undefined) {
        try {
          const recovered = parseEnvelope(backup)
          try { wx.setStorageSync(STORAGE_KEY, recovered) } catch (_restoreError) { /* Use recovered memory copy. */ }
          return sortProfiles(recovered.profiles)
        } catch (_backupError) { /* Keep the primary storage error. */ }
      }
      throw primaryError
    }
  }

  get(id: string): DeviceProfileV5 | undefined {
    const profile = this.list().find(item => item.id === id)
    return profile ? cloneDeviceProfile(profile) : undefined
  }

  save(input: DeviceProfileV5): DeviceProfileV5 {
    const validation = validateDeviceProfile(input)
    if (!validation.valid) throw new Error(validation.errors.join('\n'))
    const profile = cloneDeviceProfile(input)
    const profiles = this.list().filter(item => item.id !== profile.id)
    profiles.push(profile)
    writeEnvelope({ schemaVersion: 5, profiles })
    return cloneDeviceProfile(profile)
  }

  duplicate(id: string): DeviceProfileV5 {
    const profiles = this.list()
    const source = profiles.find(profile => profile.id === id)
    if (!source) throw new Error('找不到要复制的设备配置')
    const copy = cloneDeviceProfile(source)
    copy.id = createId('profile')
    if (profiles.some(profile => profile.id === copy.id)) throw new Error('配置 ID 冲突，请重试')
    copy.name = source.name.slice(0, 61).replace(/[\uD800-\uDBFF]$/, '') + ' 副本'
    delete copy.observedDevice
    return this.save(copy)
  }

  /** Explicitly migrate and persist one existing V4 card without changing that card. */
  importLegacyCard(card: CustomBleCard): DeviceProfileV5 {
    return this.save(migrateV4CardToDeviceProfile(card))
  }

  importText(text: string): DeviceProfileV5 {
    return this.save(parseDeviceProfileText(text))
  }

  /** Remove only the local device configuration; system BLE bonding records are untouched. */
  remove(id: string): boolean {
    const profiles = this.list()
    if (!profiles.some(item => item.id === id)) return false
    writeEnvelope({ schemaVersion: 5, profiles: profiles.filter(item => item.id !== id) })
    return true
  }

  exportText(id: string): string {
    const profile = this.get(id)
    if (!profile) throw new Error('设备配置不存在：' + id)
    return serializeDeviceProfile(profile)
  }
}

export const deviceProfileStore = new DeviceProfileStore()
