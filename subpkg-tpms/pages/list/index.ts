/**
 * @file subpkg-tpms/pages/list/index.ts
 * @brief TPMS 设备列表页 — 展示已绑定设备，支持扫描添加与扫码绑定
 * @date 2026-08-15
 *
 * 绑定入口：
 * - 扫描添加：搜索附近广播（YQ-BLETY / FY-BLETY），点选设备绑定
 * - 扫码绑定：扫描传感器标签二维码（MAC + 轮位 + 车型 的十六进制，如
 *   "E0 00 00 00 00 D6 01 01" → MAC E0:00:00:00:00:D6），当场落库，不用等广播
 *
 * 扫码绑定分平台：
 * - Android：deviceId 就是 MAC，落库后直接连
 * - iOS：不能用 MAC 建连接，先存 "mac:<MAC>" 占位 deviceId；进入监测页点连接时，
 *   监测页按 MAC（广播 0x180A 段/广播名）自动扫到设备、换回系统 UUID 再连
 */

import { TPMSResult, vehicleTypeLabel, gaugeDisplayBar, parseTpmsQrPayload, wheelNumLabel } from '../../tpms-parser'
import { isAndroidPlatform } from '../../../common/utils/platform'
import {
  BoundTpmsDevice,
  defaultDeviceName,
  findBoundByMac,
  getBoundDevices,
  macPlaceholder,
  removeBoundDevice,
  upsertBoundDevice,
} from '../../tpms-bind'

interface BoundDevice extends BoundTpmsDevice {
  onlineStatus: 'online' | 'offline'
  pressureText: string
  tempText: string
  voltageText: string
  wheelLabel: string
  vehicleLabel: string
}

Page({
  data: {
    devices: [] as BoundDevice[],
    isEmpty: true,
  },
  onShow() {
    this.loadDevices()
  },

  /** 加载本地缓存的设备列表 + 合并监测页写入的实时数据 */
  loadDevices() {
    // 检查实时数据（从全局缓存获取）
    const liveData: Record<string, TPMSResult> = getApp().globalData?.tpmsLiveData || {}

    const devices: BoundDevice[] = getBoundDevices().map(record => {
      const data = liveData[record.deviceId]
      return {
        ...record,
        onlineStatus: data ? 'online' : 'offline',
        pressureText: data ? gaugeDisplayBar(data.pressureBar).toFixed(2) + ' bar' : '--',
        tempText: data ? data.temperatureC.toFixed(1) + ' °C' : '--',
        voltageText: data ? (data.voltageMv / 1000).toFixed(2) + ' V' : '--',
        wheelLabel: data ? data.wheelLabel || '--' : '--',
        // 车型来自绑定记录（广播 ServiceData 或二维码标签），与在线状态无关
        vehicleLabel: record.vehicleType ? vehicleTypeLabel(record.vehicleType) : '',
      }
    })

    this.setData({ devices, isEmpty: devices.length === 0 })
  },

  /** 进入设备详情 */
  onDeviceTap(e: any) {
    const deviceId = e.currentTarget.dataset.deviceid
    this.openControl(deviceId)
  },

  /**
   * 打开监测页；autoConnect=true 时进入即连接
   * @param mac 一并带上，监测页在 deviceId 失效/为占位值时用它重新定位设备
   */
  openControl(deviceId: string, autoConnect = false, mac = '') {
    const params = [`deviceId=${deviceId}`]
    if (mac) params.push(`mac=${mac}`)
    if (autoConnect) params.push('autoConnect=1')
    wx.navigateTo({
      url: `/subpkg-tpms/pages/control/index?${params.join('&')}`,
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
        if (!res.confirm) return
        removeBoundDevice(deviceId)
        this.loadDevices()
        wx.showToast({ title: '解绑成功', icon: 'success' })
      },
    })
  },

  /** 进入扫描页 */
  onScan() {
    wx.navigateTo({ url: '/subpkg-tpms/pages/scan/index' })
  },

  /** 扫码绑定：扫传感器标签二维码 → 解析 MAC/轮位/车型 → 确认后绑定 */
  onScanQr() {
    wx.scanCode({
      scanType: ['qrCode'],
      success: (res) => {
        this.bindByQrText(res.result).catch((e: any) => {
          console.error('[TPMS] 扫码绑定失败', e)
          wx.showToast({ title: '绑定失败，请重试', icon: 'none' })
        })
      },
      fail: (err) => {
        // 用户主动取消不提示
        if (/cancel/i.test(err?.errMsg || '')) return
        wx.showToast({ title: '扫码失败，请重试', icon: 'none' })
      },
    })
  },

  /** 处理二维码文本：识别 → 查重 → 确认 → 绑定 */
  async bindByQrText(text: string) {
    const payload = parseTpmsQrPayload(text)
    if (!payload) {
      wx.showModal({
        title: '二维码无法识别',
        content: '请扫描胎压传感器标签上的二维码，内容应为 MAC + 轮位 + 车型 的十六进制，例如 E0 00 00 00 00 D6 01 01。',
        showCancel: false,
      })
      return
    }

    // 同一 MAC 已绑定：不产生重复记录，直接进入监测页
    const bound = findBoundByMac(payload.mac)
    if (bound) {
      const res = await wx.showModal({
        title: '该传感器已绑定',
        content: `MAC：${payload.mac}\n名称：${bound.name}`,
        confirmText: '进入监测',
        cancelText: '取消',
      })
      if (res.confirm) this.openControl(bound.deviceId, true, bound.mac)
      return
    }

    const android = isAndroidPlatform()
    const actionTip = android
      ? '绑定后直接进入监测页连接。请确保传感器已装电池并靠近手机。'
      : '绑定后进入监测页，小程序会自动搜索这台设备（按 MAC 匹配广播）再连接。'
    const res = await wx.showModal({
      title: '确认绑定胎压传感器',
      content: `MAC：${payload.mac}\n轮位：${wheelNumLabel(payload.wheelNum)}\n车型：${vehicleTypeLabel(payload.vehicleType)}\n\n${actionTip}`,
      confirmText: '绑定',
      cancelText: '取消',
    })
    if (!res.confirm) return

    // Android：微信 deviceId 就是 MAC，落库即可直接连（大写、冒号分隔）
    // iOS：不能用 MAC 建连接，先写 mac: 占位值，首次进监测页时按 MAC 找到系统 UUID 再回写
    const { device } = upsertBoundDevice({
      deviceId: android ? payload.mac : macPlaceholder(payload.mac),
      mac: payload.mac,
      name: defaultDeviceName(payload.wheelNum),
      wheelNum: payload.wheelNum,
      vehicleType: payload.vehicleType,
      override: true,
    })

    this.loadDevices()
    wx.showToast({ title: '绑定成功', icon: 'success' })
    this.openControl(device.deviceId, true, device.mac)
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
