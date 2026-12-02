/**
 * @file app.ts
 * @brief BLE 工具平台 — 应用入口
 * @date 2026-06-30
 */

import { customGattSession } from './common/framework/gatt-session'

const HOME_PAGE = 'pages/home/index'

// 扫码类进入场景（1011/1012/1013 二维码、1025/1031/1032 一维码、1047/1048/1049 小程序码）：
// 无论新旧二维码指向哪个页面都直达主页；分享卡片（1007/1008 等）不在此列，保留原直达能力
const SCAN_SCENES = [1011, 1012, 1013, 1025, 1031, 1032, 1047, 1048, 1049]

interface IAppOption {
  globalData: {
    bleReady: boolean
  }
}

App<IAppOption>({
  globalData: {
    bleReady: false,
  },

  onLaunch(options) {
    if (SCAN_SCENES.includes(options.scene) && options.path !== HOME_PAGE) {
      console.warn('[app] QR entry, relaunch home:', options.path, options.query)
      wx.reLaunch({ url: `/${HOME_PAGE}` })
    }
  },

  onPageNotFound(res) {
    // 扫码/外部跳转的目标路径已失效（如旧版页面迁移到分包）时直接回首页，不停留在默认错误页
    console.warn('[app] page not found, relaunch home:', res.path, res.query)
    wx.reLaunch({ url: `/${HOME_PAGE}` })
  },

  onHide() {
    customGattSession.disconnect('background').catch(() => { /* 后台清理失败不阻塞生命周期 */ })
  },
})
