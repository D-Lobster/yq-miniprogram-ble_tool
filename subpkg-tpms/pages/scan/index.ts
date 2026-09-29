/**
 * @file subpkg-tpms/pages/scan/index.ts
 * @brief TPMS 扫描添加设备页 — 识别 YQ-BLETY / FY-BLETY 广播并绑定
 * @date 2026-08-15
 *
 * 真实设备（YQ 通用版 YQ-BLETY 系列 / 飞阳 FY-BLETY 系列）广播不含胎压数据，仅用于识别：
 * - 完整名称：(YQ|FY)-BLETY + MAC 后 4 字节十进制 6 位数字
 * - ServiceData（UUID 0x180A）：MAC(6B) + 轮号(1B) + 车辆类型(1B)，部分机型可取到
 * 广播间隔 2s，扫描需耐心等待。
 * 绑定后跳转监测页，由监测页建立 GATT 连接获取数据。
 */

import { ScanSession, ScanSessionState } from '../../../common/framework/scan-session'
import { ScanDevice } from '../../../common/ble/ble-scanner'
import { TPMSParser, TPMSServiceInfo, wheelNumLabel, vehicleTypeLabel } from '../../tpms-parser'
import { getStorage, setStorage } from '../../../common/utils/storage'

interface FoundDevice {
  deviceId: string
  name: string
  /** 展示用 MAC（来自 ServiceData 或 Android deviceId），取不到为空 */
  mac: string
  RSSI: number
  signalBars: number[]
  /** 广播 ServiceData 解析信息（部分机型取不到为 null） */
  svcInfo: TPMSServiceInfo | null
  wheelText: string
  bound: boolean
}

/** Android 微信 deviceId 即 MAC 地址；iOS 为 UUID。仅 Android 可显示。 */
function macFromDeviceId(deviceId: string): string {
  if (/^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}$/.test(deviceId)) {
    return deviceId.toUpperCase()
  }
  return ''
}

Page({
  data: {
    isScanning: false,
    foundDevices: [] as FoundDevice[],
    isEmpty: true,
    errorMsg: '',
  },

  session: null as ScanSession | null,
  parser: new TPMSParser(),

  onLoad() {
    this.session = new ScanSession()

    // 设备发现 → 全量处理（节流模式下只回调一个 device，用 getDevices 补全）
    this.session.onDeviceFound = (_device: ScanDevice) => {
      const all = this.session?.getDevices() || []
      for (const d of all) {
        this.onDeviceFound(d)
      }
    }

    // 状态变更 → 同步 UI + 超时提示
    this.session.onStateChange = (state: ScanSessionState, reason?: string) => {
      this.setData({ isScanning: state === ScanSessionState.SCANNING })
      if (state === ScanSessionState.STOPPED && reason === 'timeout') {
        if (this.data.foundDevices.length === 0) {
          wx.showToast({
            title: '未发现胎压设备，请靠近后重试',
            icon: 'none',
            duration: 3000,
          })
        }
      }
    }

    this.onStartScan()
  },

  onUnload() {
    this.session?.destroy()
  },

  /** 开始扫描 */
  async onStartScan() {
    if (!this.session) return

    // 乐观更新：立即显示扫描状态，清空旧设备
    this.setData({ isScanning: true, foundDevices: [], isEmpty: true, errorMsg: '' })

    try {
      // 设备名称前缀 YQ-BLETY（YQ 通用版）或 FY-BLETY（飞阳旧版）；广播间隔 2s，扫描 15s
      await this.session.start({ filter: { nameContains: 'BLETY' }, timeout: 15, throttleMs: 300 })
    } catch (e: any) {
      console.error('[TPMS] 扫描启动失败', e)
      this.setData({
        isScanning: false,
        errorMsg: e.errCode === 10001 ? '请开启手机蓝牙' : '扫描启动失败',
      })
    }
  },

  /** 停止扫描 */
  async onStopScan() {
    // 乐观更新：立即切换按钮状态
    this.setData({ isScanning: false })
    try {
      await this.session?.stop()
    } catch (_e) {
      // stop 失败 UI 也已更新
    }
  },

  /** 发现设备回调 — 按名称/ServiceData 识别 YQ-BLETY / FY-BLETY 胎压传感器 */
  onDeviceFound(device: ScanDevice) {
    const name = device.localName || device.name || ''
    // 双重校验前缀，防止系统过滤失效（YQ 通用版 + 飞阳旧版双兼容）
    if (!/^(YQ|FY)-BLETY/i.test(name)) return

    // ServiceData（UUID 0x180A）含 MAC + 轮号 + 车辆类型
    // 微信 serviceData 对象在多数机型不回传，同时从 advertisData 原始字节解析
    const svcInfo = this.parser.parseServiceData(
      (device as ScanDevice & { serviceData?: Record<string, ArrayBuffer> }).serviceData,
      device.advertisData
    )

    if (!svcInfo) {
      console.log('[TPMS] 未能从广播解析 ServiceData，serviceData 对象与 advertisData 均无 0x180A 段',
        'advertisData len=', device.advertisData?.byteLength || 0)
    }

    const devices = [...this.data.foundDevices]
    const idx = devices.findIndex(d => d.deviceId === device.deviceId)
    const boundIds = getStorage<any[]>('tpms_devices', []).map((d: any) => d.deviceId)

    const bars = this.calcSignalBars(device.RSSI)
    const wheelNum = svcInfo?.wheelNum
    const wheelText = wheelNum
      ? `${wheelNumLabel(wheelNum)} · ${vehicleTypeLabel(svcInfo!.vehicleType)}`
      : '轮位待连接后确认'

    const found: FoundDevice = {
      deviceId: device.deviceId,
      name,
      mac: svcInfo?.mac || macFromDeviceId(device.deviceId),
      RSSI: device.RSSI,
      signalBars: Array.from({ length: bars }, (_, i) => (i + 1) * 8),
      svcInfo,
      wheelText: wheelText || '轮位待连接后确认',
      bound: boundIds.includes(device.deviceId),
    }

    if (idx >= 0) {
      devices[idx] = found
    } else {
      devices.push(found)
    }

    this.setData({ foundDevices: devices, isEmpty: devices.length === 0 })
  },

  /** 选择绑定设备 → 补全旧记录缺失的车型/轮位 → 停止扫描 → 跳转监测页建立连接 */
  async onBindDevice(e: any) {
    const deviceId = e.currentTarget.dataset.deviceid
    const device = this.data.foundDevices.find(d => d.deviceId === deviceId)
    if (!device) return

    const devices: any[] = getStorage('tpms_devices', [])
    const existing = devices.find((d: any) => d.deviceId === deviceId)

    if (!existing) {
      devices.push({
        deviceId: device.deviceId,
        name: device.name,
        mac: device.mac,
        wheelNum: device.svcInfo?.wheelNum || 0,
        vehicleType: device.svcInfo?.vehicleType || 0,
        bindTime: Date.now(),
      })
    } else {
      // 旧绑定记录缺车型/轮位（早期版本绑定）：用本次广播解析到的 ServiceData 补全
      let changed = false
      if ((!existing.vehicleType || existing.vehicleType === 0) && device.svcInfo?.vehicleType) {
        existing.vehicleType = device.svcInfo.vehicleType
        changed = true
      }
      if ((!existing.wheelNum || existing.wheelNum === 0) && device.svcInfo?.wheelNum) {
        existing.wheelNum = device.svcInfo.wheelNum
        changed = true
      }
      // MAC 缺失也一并补上（早期 iOS 绑定可能没存到）
      if (!existing.mac && device.mac) {
        existing.mac = device.mac
        changed = true
      }
      if (changed) {
        wx.showToast({ title: '设备信息已更新', icon: 'none', duration: 1000 })
      }
    }

    setStorage('tpms_devices', devices)

    await this.session?.stop()
    this.setData({ isScanning: false })

    // 绑定后直接进入监测页连接设备（广播已确认设备在场）
    wx.redirectTo({
      url: `/subpkg-tpms/pages/control/index?deviceId=${deviceId}&autoConnect=1`,
    })
  },

  /** 计算信号条数（1-4） */
  calcSignalBars(rssi: number): number {
    if (rssi >= -50) return 4
    if (rssi >= -60) return 3
    if (rssi >= -70) return 2
    if (rssi >= -80) return 1
    return 0
  },
})
