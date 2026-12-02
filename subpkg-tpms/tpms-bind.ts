/**
 * @file subpkg-tpms/tpms-bind.ts
 * @brief TPMS 绑定记录读写 — 扫描绑定与二维码绑定共用
 * @date 2026-11-16
 *
 * 绑定记录存于 storage 键 tpms_devices，列表页 / 监测页直接读取：
 * { deviceId, name, mac, wheelNum, vehicleType, bindTime }
 *
 * 两种入口：
 * - 扫描绑定：deviceId 来自微信扫描结果（Android 即 MAC / iOS 为系统 UUID），
 *   轮位与车型仅广播 ServiceData 携带时才有，缺失就留空（连接后从数据帧补）。
 * - 二维码绑定：标签含 MAC + 轮位 + 车型，当场就能落库，不需要先扫描。
 *   Android 的 deviceId 直接用 MAC；iOS 不能用 MAC 建连接，先写占位值
 *   "mac:<12位十六进制>"，首次连接时按 MAC 从广播里找到系统 UUID 再回写
 *   （见监测页 resolveDeviceId）。
 *   注意标签是出厂贴纸，设备侧若用 A5 命令改过轮位/车型，标签会过期。
 */

import { getStorage, setStorage } from '../common/utils/storage'
import { wheelNumLabel } from './tpms-parser'

const STORAGE_KEY = 'tpms_devices'

/** 占位 deviceId 前缀：二维码绑定后、尚未拿到系统 deviceId 时使用 */
const MAC_PLACEHOLDER_PREFIX = 'mac:'

/** 已绑定的胎压传感器 */
export interface BoundTpmsDevice {
  /**
   * 微信 BLE 设备标识：Android 为 MAC，iOS 为系统分配的 UUID；
   * 二维码绑定且尚未扫描过时为 "mac:<12位十六进制>" 占位值
   */
  deviceId: string
  /** 展示名 */
  name: string
  /** 冒号分隔大写 MAC，取不到为空串 */
  mac: string
  /** 轮号：1 前轮 / 2 后轮 / 3·4 扩展轮位，0=未知 */
  wheelNum: number
  /** 车辆类型：1 二轮 / 2 三轮 / 3 四轮，0=未知 */
  vehicleType: number
  bindTime: number
}

/** 读取全部绑定记录 */
export function getBoundDevices(): BoundTpmsDevice[] {
  return getStorage<BoundTpmsDevice[]>(STORAGE_KEY, [])
}

/** 归一化 MAC：去分隔符转大写，用于二维码 MAC 与绑定记录比对 */
export function normalizeMac(mac: string | null | undefined): string {
  return (mac || '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase()
}

/** 构造占位 deviceId：mac:E000000000D6（MAC 不是 12 位十六进制时返回空串） */
export function macPlaceholder(mac: string): string {
  const hex = normalizeMac(mac)
  return hex.length === 12 ? `${MAC_PLACEHOLDER_PREFIX}${hex}` : ''
}

/** deviceId 是否为占位值 */
export function isPlaceholderDeviceId(deviceId: string): boolean {
  return !!deviceId && deviceId.toLowerCase().startsWith(MAC_PLACEHOLDER_PREFIX)
}

/** 从占位 deviceId 取回冒号分隔 MAC；非占位值返回空串 */
export function macFromPlaceholder(deviceId: string): string {
  if (!isPlaceholderDeviceId(deviceId)) return ''
  return formatMac(deviceId.slice(MAC_PLACEHOLDER_PREFIX.length))
}

/** 按 MAC 查找绑定记录（扫码重复绑定检测） */
export function findBoundByMac(mac: string): BoundTpmsDevice | undefined {
  const target = normalizeMac(mac)
  if (!target) return undefined
  return getBoundDevices().find(d => normalizeMac(d.mac) === target)
}

/** 二维码绑定时的默认名称：优先用轮位，轮位未知回落到通用名 */
export function defaultDeviceName(wheelNum: number): string {
  const label = wheelNumLabel(wheelNum)
  return label && label !== '--' ? `${label}传感器` : '胎压传感器'
}

/** upsertBoundDevice 入参 */
export interface UpsertInput {
  deviceId: string
  mac?: string
  name?: string
  wheelNum?: number
  vehicleType?: number
  /** true=本次信息权威（二维码标签），覆盖已有轮位/车型；false=仅补全空缺 */
  override?: boolean
}

/** upsertBoundDevice 结果 */
export interface UpsertResult {
  device: BoundTpmsDevice
  /** 是否新建记录 */
  created: boolean
  /** 已有记录是否被补全/更新 */
  updated: boolean
}

/**
 * 新增或更新绑定记录（按 deviceId 去重，占位值按 MAC 去重）
 *
 * - 新记录：直接落库（deviceId 可以是 "mac:..." 占位值）
 * - 已有记录且传入真实 deviceId、MAC 相同：沿用原记录并改指新 deviceId，
 *   避免同一颗传感器出现两条绑定记录（二维码绑定 → 首次连接拿到 UUID 时走这里）
 * - 已有记录：override=true 时用入参覆盖轮位/车型/MAC；否则只补空缺字段
 *   名称只在缺失时补，避免二维码标签生成的名称覆盖广播名
 */
export function upsertBoundDevice(input: UpsertInput): UpsertResult {
  const devices = getBoundDevices()
  const mac = normalizeMac(input.mac) ? formatMac(input.mac as string) : ''
  // 占位值不是真实 deviceId，不能用来匹配记录，否则不同传感器会互相覆盖
  const realDeviceId = isPlaceholderDeviceId(input.deviceId) ? '' : input.deviceId
  let idx = realDeviceId ? devices.findIndex(d => d.deviceId === realDeviceId) : -1
  let repointed = false

  if (idx < 0 && mac && realDeviceId) {
    const macIdx = devices.findIndex(d => normalizeMac(d.mac) === normalizeMac(mac))
    if (macIdx >= 0) {
      devices[macIdx].deviceId = realDeviceId
      idx = macIdx
      repointed = true
    }
  }

  if (idx < 0) {
    const device: BoundTpmsDevice = {
      deviceId: input.deviceId,
      name: input.name || defaultDeviceName(input.wheelNum || 0),
      mac,
      wheelNum: input.wheelNum || 0,
      vehicleType: input.vehicleType || 0,
      bindTime: Date.now(),
    }
    devices.push(device)
    setStorage(STORAGE_KEY, devices)
    return { device, created: true, updated: false }
  }

  const existing = devices[idx]
  const override = input.override === true
  let updated = repointed

  // 0 / 空值不参与写入，避免把已被广播补全的信息清空
  if (mac && existing.mac !== mac && (override || !existing.mac)) {
    existing.mac = mac
    updated = true
  }
  if (input.wheelNum && existing.wheelNum !== input.wheelNum && (override || !existing.wheelNum)) {
    existing.wheelNum = input.wheelNum
    updated = true
  }
  if (
    input.vehicleType &&
    existing.vehicleType !== input.vehicleType &&
    (override || !existing.vehicleType)
  ) {
    existing.vehicleType = input.vehicleType
    updated = true
  }
  if (input.name && !existing.name) {
    existing.name = input.name
    updated = true
  }

  if (updated) setStorage(STORAGE_KEY, devices)
  return { device: existing, created: false, updated }
}

/** 解绑设备（列表页删除） */
export function removeBoundDevice(deviceId: string): void {
  setStorage(
    STORAGE_KEY,
    getBoundDevices().filter(d => d.deviceId !== deviceId),
  )
}

/** 规范化 MAC 成冒号分隔大写格式（入参可带任意分隔符） */
function formatMac(mac: string): string {
  const hex = normalizeMac(mac)
  if (hex.length !== 12) return mac.trim().toUpperCase()
  return hex.match(/.{2}/g)!.join(':')
}
