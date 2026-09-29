/**
 * @file nav.ts
 * @brief 导航兜底工具 — 分享深链冷启动时页面栈只有一页，navigateBack 会失败
 * @date 2026-08-15
 */

/** 首页路径（与 app.json entryPagePath 一致） */
const HOME_PATH = '/pages/home/index'

/**
 * 安全返回上一页。
 *
 * 分享卡片被朋友点开时，小程序冷启动直接落在分享页，
 * 页面栈只有当前一页，wx.navigateBack 会静默失败导致页面卡死。
 * 此时降级 reLaunch 到首页，保证始终有可用页面。
 */
export function safeNavigateBack(): void {
  const pages = getCurrentPages()
  if (pages.length > 1) {
    wx.navigateBack({ fail: () => wx.reLaunch({ url: HOME_PATH }) })
  } else {
    wx.reLaunch({ url: HOME_PATH })
  }
}

/** reLaunch 到首页 */
export function relaunchHome(): void {
  wx.reLaunch({ url: HOME_PATH })
}
