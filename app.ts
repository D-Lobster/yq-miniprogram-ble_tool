/**
 * @file app.ts
 * @brief BLE 工具平台 — 应用入口
 * @date 2026-06-30
 */

import { customGattSession } from './common/framework/gatt-session'

interface IAppOption {
  globalData: {
    bleReady: boolean
  }
}

App<IAppOption>({
  globalData: {
    bleReady: false,
  },

  onHide() {
    customGattSession.disconnect('background').catch(() => { /* 后台清理失败不阻塞生命周期 */ })
  },
})
