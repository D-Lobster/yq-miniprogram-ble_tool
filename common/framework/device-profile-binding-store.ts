/**
 * @file device-profile-binding-store.ts
 * @brief Local-only binding records for V5 Device Profiles.
 *
 * Device IDs are platform-local identifiers. They must not be embedded in
 * shareable Device Profile JSON, so bindings live in a separate storage key.
 */

export interface DeviceProfileBindingRecord {
  profileId: string
  deviceId: string
  deviceName: string
  advertisedServiceUuids: string[]
  boundAt: number
  lastConnectedAt: number
}

export interface SaveDeviceProfileBindingInput {
  profileId: string
  deviceId: string
  deviceName?: string
  advertisedServiceUuids?: string[]
  boundAt?: number
  lastConnectedAt?: number
}

interface DeviceProfileBindingEnvelope {
  schemaVersion: 1
  bindings: DeviceProfileBindingRecord[]
}

const STORAGE_KEY = 'yq_smart_ble_device_bindings_v1'
const BACKUP_KEY = 'yq_smart_ble_device_bindings_v1_backup'

function readRaw(key: string): unknown {
  try { return wx.getStorageSync(key) }
  catch (error) { throw new Error('读取本地设备绑定失败：' + (error as Error).message) }
}

function cloneBinding(binding: DeviceProfileBindingRecord): DeviceProfileBindingRecord {
  return {
    ...binding,
    advertisedServiceUuids: [...binding.advertisedServiceUuids],
  }
}

function normalizeServiceUuids(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  const result: string[] = []
  values.forEach(value => {
    if (typeof value !== 'string') return
    const normalized = value.trim().toUpperCase()
    if (!normalized || result.includes(normalized) || result.length >= 32) return
    result.push(normalized)
  })
  return result
}

function parseEnvelope(raw: unknown): DeviceProfileBindingEnvelope {
  if (raw === '' || raw === undefined || raw === null) {
    return { schemaVersion: 1, bindings: [] }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('本地设备绑定数据已损坏')
  }

  const envelope = raw as Partial<DeviceProfileBindingEnvelope>
  if (envelope.schemaVersion !== 1 || !Array.isArray(envelope.bindings)) {
    throw new Error('本地设备绑定数据版本不受支持')
  }

  const profileIds = new Set<string>()
  const bindings = envelope.bindings.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('本地设备绑定记录 ' + index + ' 格式无效')
    }
    const record = item as DeviceProfileBindingRecord
    if (typeof record.profileId !== 'string' || !record.profileId.trim() || record.profileId.length > 128) {
      throw new Error('本地设备绑定记录 ' + index + ' 缺少有效 profileId')
    }
    if (typeof record.deviceId !== 'string' || !record.deviceId.trim() || record.deviceId.length > 256) {
      throw new Error('本地设备绑定记录 ' + index + ' 缺少有效 deviceId')
    }
    if (record.deviceName !== undefined &&
      (typeof record.deviceName !== 'string' || record.deviceName.length > 128)) {
      throw new Error('本地设备绑定记录 ' + index + ' 的设备名称无效')
    }
    if (!Number.isFinite(record.boundAt) || record.boundAt < 0 ||
      !Number.isFinite(record.lastConnectedAt) || record.lastConnectedAt < 0) {
      throw new Error('本地设备绑定记录 ' + index + ' 的时间字段无效')
    }
    if (profileIds.has(record.profileId)) {
      throw new Error('本地设备绑定记录存在重复 profileId：' + record.profileId)
    }
    profileIds.add(record.profileId)
    return {
      profileId: record.profileId,
      deviceId: record.deviceId,
      deviceName: record.deviceName || '',
      advertisedServiceUuids: normalizeServiceUuids(record.advertisedServiceUuids),
      boundAt: record.boundAt,
      lastConnectedAt: record.lastConnectedAt,
    }
  })

  return { schemaVersion: 1, bindings }
}

function writeEnvelope(envelope: DeviceProfileBindingEnvelope): void {
  const previous = readRaw(STORAGE_KEY)
  try {
    if (previous !== '' && previous !== undefined) wx.setStorageSync(BACKUP_KEY, previous)
    wx.setStorageSync(STORAGE_KEY, envelope)
  } catch (error) {
    try {
      if (previous !== '' && previous !== undefined) wx.setStorageSync(STORAGE_KEY, previous)
    } catch (_rollbackError) { /* Preserve the original write error. */ }
    throw new Error('保存本地设备绑定失败：' + (error as Error).message)
  }
}

export class DeviceProfileBindingStore {
  list(): DeviceProfileBindingRecord[] {
    try {
      return parseEnvelope(readRaw(STORAGE_KEY)).bindings
        .map(cloneBinding)
        .sort((a, b) => a.profileId.localeCompare(b.profileId))
    } catch (primaryError) {
      const backup = readRaw(BACKUP_KEY)
      if (backup !== '' && backup !== undefined) {
        try {
          const recovered = parseEnvelope(backup)
          try { wx.setStorageSync(STORAGE_KEY, recovered) } catch (_restoreError) { /* Use recovered memory copy. */ }
          return recovered.bindings.map(cloneBinding)
            .sort((a, b) => a.profileId.localeCompare(b.profileId))
        } catch (_backupError) { /* Keep the primary storage error. */ }
      }
      throw primaryError
    }
  }

  get(profileId: string): DeviceProfileBindingRecord | undefined {
    const binding = this.list().find(item => item.profileId === profileId)
    return binding ? cloneBinding(binding) : undefined
  }

  save(input: SaveDeviceProfileBindingInput): DeviceProfileBindingRecord {
    if (!input || typeof input.profileId !== 'string' || !input.profileId.trim() || input.profileId.length > 128) {
      throw new Error('保存设备绑定时缺少有效 profileId')
    }
    if (typeof input.deviceId !== 'string' || !input.deviceId.trim() || input.deviceId.length > 256) {
      throw new Error('保存设备绑定时缺少有效 deviceId')
    }
    const now = Date.now()
    const binding: DeviceProfileBindingRecord = {
      profileId: input.profileId,
      deviceId: input.deviceId,
      deviceName: (input.deviceName || '').trim().slice(0, 128),
      advertisedServiceUuids: normalizeServiceUuids(input.advertisedServiceUuids),
      boundAt: Number.isFinite(input.boundAt) && (input.boundAt as number) >= 0
        ? input.boundAt as number
        : now,
      lastConnectedAt: Number.isFinite(input.lastConnectedAt) && (input.lastConnectedAt as number) >= 0
        ? input.lastConnectedAt as number
        : now,
    }
    const bindings = this.list().filter(item => item.profileId !== binding.profileId)
    bindings.push(binding)
    writeEnvelope({ schemaVersion: 1, bindings })
    return cloneBinding(binding)
  }

  touchConnected(profileId: string, timestamp = Date.now()): boolean {
    const binding = this.get(profileId)
    if (!binding) return false
    this.save({ ...binding, lastConnectedAt: timestamp })
    return true
  }

  remove(profileId: string): boolean {
    const bindings = this.list()
    if (!bindings.some(item => item.profileId === profileId)) return false
    writeEnvelope({
      schemaVersion: 1,
      bindings: bindings.filter(item => item.profileId !== profileId),
    })
    return true
  }
}

export const deviceProfileBindingStore = new DeviceProfileBindingStore()
