import { ScanSession, ScanSessionState } from '../../../common/framework/scan-session'
import { BleCore } from '../../../common/ble/ble-core'
import { AdvTpmsData, parseTpmsAdvertisement } from '../../tpms-adv-parser'
import { parseTpmsQrPayload } from '../../tpms-parser'
import { normalizeMac } from '../../tpms-bind'

type Unit = 'kPa' | 'bar' | 'psi'
interface DeviceRow extends AdvTpmsData {
  rx: number
  lastSeen: number
  pressureText: string
  tempText: string
  batteryText: string
  identityText: string
  stateText: string
}
const MAX_DEVICES = 100
function displayPressure(p: number | null, unit: Unit): string {
  if (p === null) return '--'
  return unit === 'bar' ? (p / 100).toFixed(2) : unit === 'psi' ? (p / 6.894757).toFixed(2) : p.toFixed(2)
}

Page({
  data: {
    devices: [] as DeviceRow[],
    unit: 'kPa' as Unit,
    units: ['kPa', 'bar', 'psi'],
    isScanning: false,
    busy: false,
    errorMsg: '',
    limitReached: false,
    totalRx: 0,
    tpmsRx: 0,
    lastRxText: '--',
    filterMac: '',
  },
  session: null as ScanSession | null,
  rows: new Map<string, DeviceRow>(),
  flushTimer: null as ReturnType<typeof setTimeout> | null,
  active: false,
  generation: 0,
  stateTimer: null as ReturnType<typeof setInterval> | null,
  stateHandler: null as WechatMiniprogram.OnBluetoothAdapterStateChangeCallback | null,
  stateCheckPending: false,
  totalRxCount: 0,
  tpmsRxCount: 0,
  lastRxAt: 0,
  diagTimer: null as ReturnType<typeof setTimeout> | null,
  knownMetadata: new Map<string, { name: string, localName: string, advertisServiceUUIDs: string[] }>(),

  onShow() {
    this.active = true
    this.stateHandler = res => {
      if (!res.available || !res.discovering) this.syncScanState()
    }
    wx.onBluetoothAdapterStateChange(this.stateHandler)
    this.stateTimer = setInterval(() => {
      this.syncScanState()
      this.flushDiagnostics()
    }, 2000)
    this.onStartScan()
  },

  /** 以系统 discovering 为准；没有收到广播不等于扫描停止。 */
  async syncScanState() {
    if (!this.active || this.data.busy || !this.data.isScanning || this.stateCheckPending) return
    const gen = this.generation
    this.stateCheckPending = true
    try {
      const state = await BleCore.getInstance().getState()
      if (!this.active || gen !== this.generation || this.data.busy || !this.data.isScanning) return
      if (!state.available || !state.discovering) {
        this.session?.reconcileStopped()
        this.setData({ isScanning: false, busy: false,
          errorMsg: state.available ? '' : '蓝牙不可用，请开启蓝牙后重新扫描' })
      }
    } catch (_e) {
      // 查询失败不代表已停止，保留上次确认状态，下一轮再查。
    } finally {
      if (gen === this.generation) this.stateCheckPending = false
    }
  },
  onHide() {
    this.disposeScan()
  },
  onUnload() {
    this.disposeScan()
  },
  disposeScan() {
    this.active = false
    this.generation++
    if (this.stateTimer) clearInterval(this.stateTimer)
    this.stateTimer = null
    if (this.stateHandler) (wx.offBluetoothAdapterStateChange as any)(this.stateHandler)
    this.stateHandler = null
    this.stateCheckPending = false
    if (this.diagTimer) clearTimeout(this.diagTimer)
    this.diagTimer = null
    this.session?.destroy()
    this.session = null
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
    this.setData({ isScanning: false, busy: false, devices: Array.from(this.rows.values()) })
  },
  async onStartScan() {
    if (!this.active || this.data.busy || this.data.isScanning) return
    // 复用已停止会话，避免 destroy 的异步停止影响新一轮扫描。
    const session = this.session || new ScanSession()
    this.session = session
    const gen = ++this.generation
    this.stateCheckPending = false
    this.setData({ busy: true, errorMsg: '' })
    session.onDeviceFound = d => {
      if (this.active && gen === this.generation) this.receive(d)
    }
    session.onStateChange = state => {
      if (!this.active || gen !== this.generation) return
      this.setData({ isScanning: state === ScanSessionState.SCANNING, busy: false,
        ...(state === ScanSessionState.SCANNING ? { errorMsg: '' } : {}) })
    }
    try {
      // 不节流扫描事件；仅合并 UI 刷新，避免 RX 少计。
      await session.start({ timeout: 0, throttleMs: 0 })
      if (this.active && gen === this.generation) await this.syncScanState()
    } catch (e: any) {
      if (this.active && gen === this.generation) {
        const locationPermissionDenied = /location permission is denied|location.*permission.*denied/i.test(e?.message || '')
        this.setData({ isScanning: false, busy: false,
          errorMsg: locationPermissionDenied ? '位置权限未开启，无法扫描胎压设备' : e?.message || '扫描失败，请检查蓝牙权限' })
        if (locationPermissionDenied) {
          wx.showModal({
            title: '需要位置权限',
            content: '华为等 Android 手机扫描蓝牙设备需要位置权限。请检查：\n1. 手机“位置信息”已开启；\n2. 系统设置中允许微信使用位置；\n3. 微信小程序设置中允许本程序使用位置。\n完成后返回此页，点击“开始扫描”。',
            showCancel: false,
            confirmText: '知道了',
          })
        }
      }
    }
  },
  async onStopScan() {
    if (this.data.busy) return
    this.setData({ busy: true })
    const gen = this.generation
    let stopped = await this.session?.stop()
    if (gen !== this.generation || !this.active) return
    if (stopped === false) {
      try {
        const state = await BleCore.getInstance().getState()
        if (!state.available || !state.discovering) stopped = true
      } catch (_e) { /* 保留未确认停止状态 */ }
    }
    if (gen !== this.generation || !this.active) return
    if (stopped !== false) this.session?.reconcileStopped()
    this.setData({ busy: false, isScanning: stopped === false, errorMsg: stopped === false ? '停止扫描失败，请重试' : '' })
  },
  onToggleScan() {
    if (this.data.isScanning) this.onStopScan()
    else this.onStartScan()
  },
  flushDiagnostics() {
    const elapsed = this.lastRxAt ? Math.max(0, Math.floor((Date.now() - this.lastRxAt) / 1000)) : -1
    this.setData({ totalRx: this.totalRxCount, tpmsRx: this.tpmsRxCount,
      lastRxText: elapsed < 0 ? '--' : elapsed + 's 前' })
  },
  receive(input: Parameters<typeof parseTpmsAdvertisement>[0]) {
    this.totalRxCount++
    this.lastRxAt = Date.now()
    if (!this.diagTimer) this.diagTimer = setTimeout(() => {
      this.diagTimer = null
      if (this.active) this.flushDiagnostics()
    }, 500)
    // 名称与 UUID 可能由不同回调提供。只补齐识别元数据，不复用旧广播载荷。
    const previous = this.knownMetadata.get(input.deviceId)
    const metadata = {
      name: input.name || previous?.name || '',
      localName: input.localName || previous?.localName || '',
      advertisServiceUUIDs: input.advertisServiceUUIDs?.length ? input.advertisServiceUUIDs : previous?.advertisServiceUUIDs || [],
    }
    if (input.deviceId && (metadata.name || metadata.localName || metadata.advertisServiceUUIDs.length)) {
      if (this.knownMetadata.size >= 1024 && !previous) this.knownMetadata.delete(this.knownMetadata.keys().next().value)
      this.knownMetadata.set(input.deviceId, metadata)
    }
    const d = parseTpmsAdvertisement({ ...input, ...metadata })
    if (!d) return
    this.tpmsRxCount++
    if (this.data.filterMac && normalizeMac(d.mac) !== normalizeMac(this.data.filterMac)) return
    const old = this.rows.get(d.key)
    if (!old && this.rows.size >= MAX_DEVICES) {
      if (!this.data.limitReached) this.setData({ limitReached: true })
      return
    }
    const row: DeviceRow = {
      ...d,
      rx: (old?.rx || 0) + 1,
      lastSeen: Date.now(),
      pressureText: displayPressure(d.pressureKpa, this.data.unit),
      tempText: d.temperatureC === null ? '--' : d.temperatureC.toFixed(2),
      batteryText: d.battery === null ? '--' : d.battery + '%',
      identityText: d.mac || '设备 ' + String(old ? Array.from(this.rows.keys()).indexOf(d.key) + 1 : this.rows.size + 1).padStart(2, '0'),
      stateText: d.pressureKpa === null || d.temperatureC === null ? '传感器异常' : d.leak ? '漏气' : '',
    }
    this.rows.set(d.key, row)
    if (!this.flushTimer) this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      if (this.active) this.setData({ devices: Array.from(this.rows.values()) })
    }, 200)
  },
  onClear() {
    this.rows.clear()
    this.totalRxCount = 0
    this.tpmsRxCount = 0
    this.lastRxAt = 0
    this.flushDiagnostics()
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
    this.setData({ devices: [], limitReached: false })
  },
  onScanQrFilter() {
    wx.scanCode({
      scanType: ['qrCode'],
      success: res => {
        const payload = parseTpmsQrPayload(res.result)
        if (!payload) {
          wx.showToast({ title: '无法识别胎压传感器二维码', icon: 'none' })
          return
        }
        this.rows.clear()
        if (this.flushTimer) clearTimeout(this.flushTimer)
        this.flushTimer = null
        this.setData({ filterMac: payload.mac, devices: [], limitReached: false })
      },
      fail: err => {
        if (!/cancel/i.test(err?.errMsg || '')) wx.showToast({ title: '扫码失败，请重试', icon: 'none' })
      },
    })
  },
  onClearFilter() {
    this.rows.clear()
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
    this.setData({ filterMac: '', devices: [], limitReached: false })
  },
  onUnit(e: WechatMiniprogram.BaseEvent) {
    const unit = e.currentTarget.dataset.unit as Unit
    if (!['kPa', 'bar', 'psi'].includes(unit)) return
    this.rows.forEach(d => { d.pressureText = displayPressure(d.pressureKpa, unit) })
    this.setData({ unit, devices: Array.from(this.rows.values()) })
  },
  onDetail(e: WechatMiniprogram.BaseEvent) {
    const d = this.rows.get(e.currentTarget.dataset.key as string)
    if (!d) return
    const content = [
      '协议：' + d.protocol,
      'MAC：' + (d.mac || '不可获取'),
      '设备 ID：' + d.deviceId,
      '传感器状态：' + (d.pressureKpa === null || d.temperatureC === null ? '传感器异常' : '数据有效'),
      '原始压力：' + (d.pressurePaRaw === null ? '无效' : d.pressurePaRaw + ' Pa'),
      '上报压力：' + displayPressure(d.pressureKpa, 'kPa') + ' kPa',
      '温度：' + d.tempText + ' ℃',
      '电量：' + d.batteryText,
      '漏气：' + (d.leak === null ? '不支持/未知' : d.leak ? '是' : '否'),
      'RX：' + d.rx + '（实际接收回调次数）',
      '最后接收：' + new Date(d.lastSeen).toLocaleString(),
      '厂商数据：' + d.rawHex,
    ].join('\n')
    wx.showModal({ title: d.name, content, confirmText: '复制数据', cancelText: '关闭',
      success: res => { if (res.confirm) wx.setClipboardData({ data: d.rawHex }) } })
  },
})
