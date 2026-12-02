/**
 * @file subpkg-tpms/pages/scan/index.ts
 * @brief TPMS 扫描添加设备页 — 识别 YQ-BLETY / FY-BLETY 广播并绑定
 * @date 2026-08-15
 *
 * 真实设备（YQ 通用版 YQ-BLETY 系列 / 飞阳 FY-BLETY 系列）广播不含胎压数据，仅用于识别：
 * - 完整名称：(YQ|FY)-BLETY + MAC 后 4 字节十进制 6 位数字
 * - ServiceData（UUID 0x180A）：MAC(6B) + 轮号(1B) + 车辆类型(1B)，部分机型可取到
 * 广播间隔 4s（上电 60s 内 300ms），扫描需耐心等待。
 * 绑定后跳转监测页，由监测页建立 GATT 连接获取数据。
 *
 * 固件把名称与 0x16 服务数据都放在扫描响应里（ADV 为空），
 * 因此不能只按名称过滤——没有被回扫描响应的包只有空 ADV，靠 0x180A 段也能识别。
 */

import { ScanSession, ScanSessionState } from '../../../common/framework/scan-session'
import { ScanDevice } from '../../../common/ble/ble-scanner'
import {
  TPMSParser,
  TPMSServiceInfo,
  wheelNumLabel,
  vehicleTypeLabel,
} from '../../tpms-parser'
import { getBoundDevices, normalizeMac, upsertBoundDevice } from '../../tpms-bind'
import { arrayBufferToHex } from '../../../common/utils/format'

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
  /** 广播原始 AD 字节（十六进制，空格分隔），用于核对 MAC/轮位/车型 */
  adHex: string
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
    /** 是否展开广播原始数据（核对 MAC 字段用） */
    showAdRaw: false,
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
      const isScanning = state === ScanSessionState.SCANNING
      // 蓝牙开启后自动重扫成功时，清除错误提示
      this.setData(isScanning ? { isScanning, errorMsg: '' } : { isScanning })
      if (state === ScanSessionState.STOPPED && reason === 'timeout') {
        if (this.data.foundDevices.length > 0) return
        wx.showToast({
          title: '未发现胎压设备，请靠近后重试',
          icon: 'none',
          duration: 3000,
        })
      }
    }

    this.onStartScan()
  },

  onUnload() {
    this.session?.destroy()
  },

  /** 展开/收起广播原始数据 */
  onToggleAdRaw() {
    this.setData({ showAdRaw: !this.data.showAdRaw })
  },

  /** 复制广播原始数据（贴给开发定位 MAC/轮位/车型字节） */
  onCopyAd(e: any) {
    const adHex = e.currentTarget.dataset.ad
    if (!adHex) return
    wx.setClipboardData({
      data: adHex,
      success: () => wx.showToast({ title: '广播数据已复制', icon: 'none' }),
    })
  },

  /** 开始扫描 */
  async onStartScan() {
    if (!this.session) return

    // 乐观更新：立即显示扫描状态，清空旧设备
    this.setData({ isScanning: true, foundDevices: [], isEmpty: true, errorMsg: '' })

    try {
      // 不加名称过滤：固件把名称与 0x16 服务数据都放在扫描响应里，
      // 名称可能为空；识别交给 onDeviceFound（名称前缀 or 0x180A 段）。
      // 常态广播间隔 4s（上电 60s 内 300ms），扫描 20s 保证收到若干包。
      await this.session.start({ timeout: 20, throttleMs: 300 })
    } catch (e: any) {
      console.error('[TPMS] 扫描启动失败', e)
      this.setData({
        isScanning: false,
        errorMsg: e.errCode === 10001 ? '请开启手机蓝牙，开启后将自动扫描' : '扫描启动失败',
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

    // ServiceData（UUID 0x180A）含 MAC + 轮号 + 车辆类型
    // 微信 serviceData 对象在多数机型不回传，同时从 advertisData 原始字节解析
    const svcInfo = this.parser.parseServiceData(
      (device as ScanDevice & { serviceData?: Record<string, ArrayBuffer> }).serviceData,
      device.advertisData
    )

    // 固件 TPMS_ADV_PUT_ALL_IN_ADV=0：名称与 0x16 服务数据全部放在扫描响应里，
    // 未被回扫描响应的广告包只有空 ADV。因此不能只靠名称前缀过滤
    // （否则这类设备整台消失），只要有 0x180A 服务数据段也认。
    const nameMatched = /^(YQ|FY)-BLETY/i.test(name)
    if (!nameMatched && !svcInfo) return

    if (!svcInfo) {
      console.log('[TPMS] 未能从广播解析 ServiceData，serviceData 对象与 advertisData 均无 0x180A 段',
        'advertisData len=', device.advertisData?.byteLength || 0)
    }

    const displayName = name
      || (svcInfo ? `胎压传感器 ${svcInfo.mac.replace(/:/g, '').slice(-4)}` : '')

    const devices = [...this.data.foundDevices]
    const idx = devices.findIndex(d => d.deviceId === device.deviceId)
    const boundDevices = getBoundDevices()
    const deviceMac = svcInfo?.mac || macFromDeviceId(device.deviceId)
    // 已绑定判断同时看 deviceId 与 MAC：二维码绑定的记录可能还是 mac: 占位值
    const bound = boundDevices.some(
      b => b.deviceId === device.deviceId
        || (!!deviceMac && !!b.mac && normalizeMac(b.mac) === normalizeMac(deviceMac)),
    )

    const bars = this.calcSignalBars(device.RSSI)
    const wheelNum = svcInfo?.wheelNum
    const wheelText = wheelNum
      ? `${wheelNumLabel(wheelNum)} · ${vehicleTypeLabel(svcInfo!.vehicleType)}`
      : '轮位待连接后确认'
    const adHex = device.advertisData?.byteLength
      ? arrayBufferToHex(device.advertisData, ' ')
      : ''

    const found: FoundDevice = {
      deviceId: device.deviceId,
      name: displayName,
      mac: deviceMac,
      RSSI: device.RSSI,
      signalBars: Array.from({ length: bars }, (_, i) => (i + 1) * 8),
      svcInfo,
      wheelText: wheelText || '轮位待连接后确认',
      bound,
      adHex,
    }

    // 首次发现时打印原始广播，便于核对 AD 里的 0x16 0A 18 段与 MAC
    if (idx < 0) {
      console.log(
        '[TPMS] 广播数据', displayName,
        '| AD:', adHex || '(空)',
        '| svc:', device.advertisServiceUUIDs?.join(',') || '-',
        '| 解析:', svcInfo ? `MAC=${svcInfo.mac} 轮号=${svcInfo.wheelNum} 车型=${svcInfo.vehicleType}` : '无 0x180A 段',
      )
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

    // 绑定记录按 deviceId 去重；旧记录缺车型/轮位（早期版本绑定）时用本次广播补全
    const { created, updated } = upsertBoundDevice({
      deviceId: device.deviceId,
      name: device.name,
      mac: device.mac || device.svcInfo?.mac,
      wheelNum: device.svcInfo?.wheelNum,
      vehicleType: device.svcInfo?.vehicleType,
    })
    if (!created && updated) {
      wx.showToast({ title: '设备信息已更新', icon: 'none', duration: 1000 })
    }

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
