/**
 * @file common/utils/platform.ts
 * @brief 平台检测工具
 * @date 2026-07-08
 */

let _cachedPlatform: string | null = null

function getPlatform(): string {
  if (!_cachedPlatform) {
    _cachedPlatform = wx.getSystemInfoSync().platform
  }
  return _cachedPlatform
}

export function isAndroidPlatform(): boolean {
  return getPlatform() === 'android'
}

export function isIOSPlatform(): boolean {
  return getPlatform() === 'ios'
}

export function isDevTools(): boolean {
  return getPlatform() === 'devtools'
}
