/**
 * @file common/utils/platform.ts
 * @brief 平台检测工具
 * @date 2026-07-08
 */

interface RuntimePlatformInfo {
  platform?: string
  brand?: string
  model?: string
  system?: string
}

let _cachedSystemInfo: RuntimePlatformInfo | null = null

function getSystemInfo(): RuntimePlatformInfo {
  if (!_cachedSystemInfo) {
    _cachedSystemInfo = wx.getSystemInfoSync() as RuntimePlatformInfo
  }
  return _cachedSystemInfo
}

function getPlatform(): string {
  return getSystemInfo().platform || ''
}

export function isAndroidPlatform(): boolean {
  return getPlatform() === 'android'
}

/** Huawei/Honor Android devices need a conservative GATT CCCD/first-write schedule. */
export function isHuaweiAndroidPlatform(): boolean {
  const info = getSystemInfo()
  if (info.platform !== 'android') return false

  const brand = (info.brand || '').toLowerCase()
  const model = (info.model || '').toLowerCase()
  return /huawei|honor/.test(brand + ' ' + model) ||
    /(^|[^a-z])(els|ele)[-_]/i.test(model)
}

export function isIOSPlatform(): boolean {
  return getPlatform() === 'ios'
}

export function isDevTools(): boolean {
  return getPlatform() === 'devtools'
}
