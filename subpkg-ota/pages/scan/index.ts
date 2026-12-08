/**
 * @file subpkg-ota/pages/scan/index.ts
 * @brief OTA 设备扫描页 — 使用 ScanSession 统一状态管理
 * @date 2026-07-06
 */

import { ScanSession, ScanSessionState } from '../../../common/framework/scan-session'
import { ScanDevice } from '../../../common/ble/ble-scanner'
import { OTA_SRV_UUID } from '../../ota-core'
import { BleCore } from '../../../common/ble/ble-core'
import { parseBleError } from '../../../common/ble/ble-errors'

Page({
  data: {
    isScanning: false,
    devices: [] as ScanDevice[],
    mtu: '500',

    // 过滤参数
    filterName: '',
    filterDeviceId: '',

    // 设置弹窗
    modalSettingsVisible: false,
    settingsFilterName: '',
    settingsFilterDeviceId: '',
    settingsMtu: '500',
  },

  session: null as ScanSession | null,

  onLoad() {
    this.session = new ScanSession()

    // 设备发现 → 过滤后刷新列表
    this.session.onDeviceFound = (_dev: ScanDevice) => {
      this.refreshDeviceList()
    }

    // 状态变更 → 同步 UI + 超时提示
    this.session.onStateChange = (state: ScanSessionState, reason?: string) => {
      this.setData({ isScanning: state === ScanSessionState.SCANNING })
      if (state === ScanSessionState.STOPPED && reason === 'timeout') {
        if (this.session!.getDevices().length === 0) {
          wx.showToast({
            title: '未发现OTA设备，请确认设备已进入升级模式',
            icon: 'none',
            duration: 3000,
          })
        }
      }
    }
  },

  onUnload() {
    this.session?.destroy()
    // 清理验证中的连接（使用实例变量，避免多实例共享问题）
    const vid = (this as any)._validatingDeviceId as string | null
    if (vid) {
      wx.closeBLEConnection({
        deviceId: vid,
        success: () => {},
        fail: () => {},
      })
      ;(this as any)._validatingDeviceId = null
    }
  },

  /** 根据当前过滤条件刷新设备列表 */
  refreshDeviceList() {
    const all = this.session!.getDevices()
    const nameFilter = this.data.filterName.trim().toLowerCase()
    const idFilter = this.data.filterDeviceId.trim().toLowerCase()

    const filtered = all.filter(d => {
      // 过滤无名称设备（参考项目行为：无 localName 的设备不显示）
      const displayName = d.localName || d.name || ''
      if (!displayName) return false

      if (nameFilter) {
        if (!displayName.toLowerCase().includes(nameFilter)) return false
      }
      if (idFilter) {
        if (!d.deviceId.toLowerCase().includes(idFilter)) return false
      }
      return true
    })

    this.setData({ devices: filtered })
  },

  async onStartScan() {
    this.setData({ isScanning: true, devices: [] })
    try {
      await this.session!.start({ timeout: 15, throttleMs: 300 })
    } catch (e: any) {
      this.setData({ isScanning: false })
      wx.showToast({ title: e.message || '扫描启动失败', icon: 'none' })
    }
  },

  async onStopScan() {
    this.setData({ isScanning: false })
    try {
      await this.session!.stop()
    } catch (_e) {
      // stop 失败 UI 也已更新
    }
  },

  // ====== 设置弹窗 ======

  onClickSettings() {
    this.setData({
      settingsFilterName: this.data.filterName,
      settingsFilterDeviceId: this.data.filterDeviceId,
      settingsMtu: this.data.mtu,
      modalSettingsVisible: true,
    })
  },

  onSettingsSubmit() {
    const mtuVal = this.data.settingsMtu.trim()

    if (mtuVal.length !== 0) {
      const num = parseInt(mtuVal, 10)
      if (isNaN(num)) {
        wx.showToast({ title: '请输入整数 MTU 值', icon: 'none' })
        return
      }
      if (num < 23 || num > 512) {
        wx.showToast({ title: 'MTU 值需在 23~512 之间', icon: 'none' })
        return
      }
    }

    this.setData({
      filterName: this.data.settingsFilterName,
      filterDeviceId: this.data.settingsFilterDeviceId,
      mtu: this.data.settingsMtu,
      modalSettingsVisible: false,
    })

    // 过滤条件变更后立即刷新设备列表
    if (this.data.isScanning) {
      this.refreshDeviceList()
    }
  },

  onSettingsCancel() {
    this.setData({ modalSettingsVisible: false })
  },

  onInputSettingsFilterName(e: any) {
    this.setData({ settingsFilterName: e.detail.value })
  },

  onInputSettingsFilterDeviceId(e: any) {
    this.setData({ settingsFilterDeviceId: e.detail.value })
  },

  onInputSettingsMtu(e: any) {
    this.setData({ settingsMtu: e.detail.value })
  },

  // ====== 设备连接 ======

  async onDeviceTap(e: any) {
    const deviceId = e.currentTarget.dataset.id as string
    if (!deviceId) return

    // 防重入守卫（快速双击、多次点击）
    if ((this as any)._validatingLock) return
    ;(this as any)._validatingLock = true

    // 参考项目做法：先连接设备检查 OTA 服务，通过后再跳转烧录页
    wx.showLoading({ title: '正在验证 OTA 服务…', mask: true })
    let connected = false
    let navigateToFlash = false
    try {
      if (this.data.isScanning) {
        await this.session!.stop()
      }

      await BleCore.getInstance().init()
      ;(this as any)._validatingDeviceId = deviceId

      // 连接并检查 OTA 主服务
      await new Promise<void>((resolve, reject) => {
        wx.createBLEConnection({
          deviceId,
          success: () => {
            connected = true
            resolve()
          },
          fail: (res) => {
            reject(new Error(parseBleError(res) || res.errMsg || '连接失败'))
          },
        })
      })

      const { services } = await new Promise<WechatMiniprogram.GetBLEDeviceServicesSuccessCallbackResult>((resolve, reject) => {
        wx.getBLEDeviceServices({
          deviceId,
          success: (res) => resolve(res),
          fail: (res) => reject(new Error(`获取服务失败: ${res.errMsg}`)),
        })
      })

      const hasOtaService = services.some(s => s.uuid.toUpperCase() === OTA_SRV_UUID)

      if (!hasOtaService) {
        throw new Error('该设备不是受支持的 OTA 设备（未找到 OTA 服务）')
      }

      wx.hideLoading()
      ;(this as any)._validatingDeviceId = null
      // 先完成验证连接的关闭与 Android GATT 栈恢复，再进入真正的 OTA 会话。
      navigateToFlash = true

    } catch (e: any) {
      wx.hideLoading()
      ;(this as any)._validatingDeviceId = null
      wx.showModal({
        title: '设备验证失败',
        content: e.message,
        showCancel: false,
      })
    } finally {
      ;(this as any)._validatingDeviceId = null
      if (connected) {
        await new Promise<void>((resolve) => {
          wx.closeBLEConnection({
            deviceId,
            success: () => resolve(),
            fail: () => resolve(),
          })
        })
        if (wx.getSystemInfoSync().platform === 'android') {
          // Android 尤其是部分 Huawei GATT 栈，在验证连接关闭后需要恢复窗口。
          await new Promise<void>(resolve => setTimeout(resolve, 500))
        }
      }
      ;(this as any)._validatingLock = false
    }

    if (navigateToFlash) {
      wx.navigateTo({
        url: `/subpkg-ota/pages/flash/index?deviceId=${deviceId}&mtu=${this.data.mtu}`,
      })
    }
  },

  /** 分享：深链页面对朋友不可用（无绑定数据），路径统一回首页 */
  onShareAppMessage(): WechatMiniprogram.Page.ICustomShareContent {
    return {
      title: 'YQ BLE 工具',
      path: '/pages/home/index',
    }
  },
})
