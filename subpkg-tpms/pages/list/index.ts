/**
 * @file subpkg-tpms/pages/list/index.ts
 * @brief TPMS 设备列表页 — 展示已绑定设备
 * @date 2026-08-15
 */

import { TPMSResult, vehicleTypeLabel } from '../../tpms-parser'
import { getStorage, setStorage } from '../../../common/utils/storage'

interface BoundDevice {
  deviceId: string
  name: string
  mac: string
  bindTime: number
  onlineStatus: 'online' | 'offline'
  pressureText: string
  tempText: string
  voltageText: string
  wheelLabel: string
  vehicleLabel: string
  pressureStatus?: string
}

Page({
  data: {
    devices: [] as BoundDevice[],
    isEmpty: true,
  },
  onShow() {
    this.loadDevices()
  },

  /** 加载本地缓存的设备列表 */
  loadDevices() {
    const devices: BoundDevice[] = getStorage('tpms_devices', [])

    // 检查实时数据（从全局缓存获取）
    const liveData: Record<string, TPMSResult> = getApp().globalData?.tpmsLiveData || {}

    devices.forEach(device => {
      device.onlineStatus = 'offline'
      device.pressureText = '--'
      device.tempText = '--'
      device.voltageText = '--'
      device.wheelLabel = '--'

      if (liveData[device.deviceId]) {
        const data = liveData[device.deviceId]
        device.onlineStatus = 'online'
        device.pressureText = data.pressureBar.toFixed(2) + ' bar'
        device.tempText = data.temperatureC.toFixed(1) + ' °C'
        device.voltageText = (data.voltageMv / 1000).toFixed(2) + ' V'
        device.wheelLabel = data.wheelLabel || '--'
      }
    })

    // 车型来自绑定记录（广播 ServiceData），与在线状态无关
    const raw = getStorage<any[]>('tpms_devices', [])
    const vehicleMap: Record<string, string> = {}
    for (const d of raw) {
      if (d?.vehicleType) vehicleMap[d.deviceId] = vehicleTypeLabel(d.vehicleType)
    }
    devices.forEach(d => { d.vehicleLabel = vehicleMap[d.deviceId] || '' })

    this.setData({ devices, isEmpty: devices.length === 0 })
  },

  /** 进入设备详情 */
  onDeviceTap(e: any) {
    const deviceId = e.currentTarget.dataset.deviceid
    wx.navigateTo({
      url: `/subpkg-tpms/pages/control/index?deviceId=${deviceId}`
    })
  },

  /** 解绑设备 */
  onDeleteDevice(e: any) {
    const deviceId = e.currentTarget.dataset.deviceid
    const device = this.data.devices.find(d => d.deviceId === deviceId)

    wx.showModal({
      title: '确认解绑',
      content: `确定要解绑胎压传感器 "${device?.name || deviceId}" 吗？`,
      confirmColor: '#e74c3c',
      success: (res) => {
        if (res.confirm) {
          const devices = this.data.devices.filter(d => d.deviceId !== deviceId)
          setStorage('tpms_devices', devices)
          this.setData({ devices, isEmpty: devices.length === 0 })
          wx.showToast({ title: '解绑成功', icon: 'success' })
        }
      }
    })
  },

  /** 进入扫描页 */
  onScan() {
    wx.navigateTo({ url: '/subpkg-tpms/pages/scan/index' })
  },

  /** 进入设置页 */
  onSettings() {
    wx.navigateTo({ url: '/subpkg-tpms/pages/settings/index' })
  },

  /** 分享：列表页无设备依赖可安全分享，路径统一回首页 */
  onShareAppMessage(): WechatMiniprogram.Page.ICustomShareContent {
    return {
      title: 'YQ BLE 工具 — 胎压监测',
      path: '/pages/home/index',
    }
  },
})
