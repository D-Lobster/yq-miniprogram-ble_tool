/**
 * @file subpkg-ring/pages/data/index.ts
 * @brief 智能戒指数据页 — 健康数据显示 + PPG 控制
 * @date 2026-06-30
 */

import { BleConnector } from '../../../common/ble/ble-connector'
import {
  PROTOCOL, parseKVFrame, KVFrame,
  buildReadStepCommand, buildPPGStateCommand,
} from '../../gkvu-protocol'
import {
  discoverGKVU, switchPPGMode, sendCommand,
  setRingConnector, getRingConnector, getRingHandles,
  addRingPageRef, removeRingPageRef,
} from '../../ring-connect'
import { getStorage } from '../../../common/utils/storage'

Page({
  data: {
    bindingStatus: '未绑定',
    boundDeviceId: '',
    boundDeviceMac: '',

    steps: 0,
    heartRate: 0,
    spo2: 0,
    hrv: 0,
    battery: 0,

    activeCalories: 0,
    standHours: 0,
    exerciseMinutes: 0,

    ppgEnabled: false,
    ppgMode: 0, // 0=心率, 1=血氧, 2=HRV
  },

  onLoad() {
    addRingPageRef()
    this.checkBinding()
    // 继承已有连接时，重新注册数据/断开回调（设备页连接后不会注册）
    const connector = getRingConnector()
    if (connector?.isConnected()) {
      this.setData({ bindingStatus: '已连接' })
      this.bindConnector(connector)
    }
  },

  onUnload() {
    // 页面销毁时移除回调，防止残留回调引用已销毁页面
    this.unbindConnector()
    // 最后一页退出时自动断开连接
    removeRingPageRef()
  },

  /** 绑定连接器：数据回调 + 断开回调（重复调用先解绑旧的） */
  bindConnector(connector: BleConnector) {
    this.unbindConnector()

    const handler = (_charId: string, data: ArrayBuffer) => {
      this.handleData(data)
    }
    const disconnectHandler = () => {
      this.handleDisconnected()
    }
    connector.onNotify(handler)
    connector.onDisconnected(disconnectHandler)
    ;(this as any)._notifyBinding = { connector, handler, disconnectHandler }
  },

  /** 解绑连接器（页面卸载或换连接器时调用） */
  unbindConnector() {
    const binding = (this as any)._notifyBinding
    if (binding?.connector) {
      if (binding.handler) binding.connector.offNotify(binding.handler)
      if (binding.disconnectHandler) {
        binding.connector.offDisconnected(binding.disconnectHandler)
      }
    }
    ;(this as any)._notifyBinding = null
  },

  /** 设备侧断开：清掉连接状态和所有测量显示，避免残留旧数据 */
  handleDisconnected() {
    const bound = getStorage<any>('ring_boundDevice', null)
    this.setData({
      bindingStatus: bound ? '已绑定' : '未绑定',
      ppgEnabled: false,
      ppgMode: 0,
      heartRate: 0,
      spo2: 0,
      hrv: 0,
    })
    wx.showToast({ title: '设备已断开', icon: 'none' })
  },

  onShow() {
    // 刷新连接状态（设备页可能已连接/断开，或连接器已切换）
    const connector = getRingConnector()
    if (connector?.isConnected()) {
      this.setData({ bindingStatus: '已连接' })

      const binding = (this as any)._notifyBinding
      // 连接器切换过才需要重新绑定；未变则原回调仍然有效
      if (!binding || binding.connector !== connector) {
        this.bindConnector(connector)
      }
    } else {
      // 未连接时回退到绑定状态
      const bound = getStorage<any>('ring_boundDevice', null)
      this.setData({ bindingStatus: bound ? '已绑定' : '未绑定' })
    }
  },

  onReady() {
    this.initActivityRing()
  },

  checkBinding() {
    const bound = getStorage<any>('ring_boundDevice', null)
    if (bound) {
      this.setData({
        bindingStatus: '已绑定',
        boundDeviceId: bound.deviceId,
        boundDeviceMac: bound.deviceMac,
      })
    }
  },

  // ====== 连接管理 ======

  async onConnect() {
    if (!this.data.boundDeviceId) return

    this.setData({ bindingStatus: '连接中' })
    wx.showLoading({ title: '连接中...', mask: true })
    try {
      const connector = new BleConnector()
      await connector.connect(this.data.boundDeviceId)

      // 发现 GKVU 服务 + 注册 Notify 回调（由 ring-connect 统一处理）
      const handles = await discoverGKVU(connector)
      this.bindConnector(connector)
      await setRingConnector(connector, handles)

      wx.hideLoading()
      this.setData({ bindingStatus: '已连接' })
      wx.showToast({ title: '连接成功', icon: 'success' })

      // 读取初始数据
      await sendCommand(buildReadStepCommand())

    } catch (e: any) {
      wx.hideLoading()
      console.error('[Ring] 连接失败:', e)
      this.setData({ bindingStatus: '已绑定' })
      wx.showModal({ title: '连接失败', content: e.message, showCancel: false })
    }
  },

  async onDisconnect() {
    ;(this as any)._notifyBinding = null
    await setRingConnector(null, null)
    this.setData({ bindingStatus: '已绑定', ppgEnabled: false })
  },

  onGoDevice() {
    wx.navigateTo({ url: '/subpkg-ring/pages/device/index' })
  },

  // ====== BLE 数据 ======

  handleData(buffer: ArrayBuffer) {
    const frame = parseKVFrame(buffer)
    if (!frame) return

    switch (frame.key) {
      case PROTOCOL.K_STEP_COUNT:
        this.setData({ steps: frame.steps || 0 })
        this.updateActivityStats(frame.steps || 0)
        break
      case PROTOCOL.K_PPG_RESULT_HR:
        this.setData({ heartRate: frame.heartRate || 0 })
        break
      case PROTOCOL.K_PPG_RESULT_SPO2:
        this.setData({ spo2: frame.spo2 || 0 })
        break
      case PROTOCOL.K_PPG_RESULT_HRV:
        this.setData({ hrv: frame.hrv || 0 })
        break
      case PROTOCOL.K_BATTERY:
        this.setData({ battery: frame.battery || 0 })
        break
      case PROTOCOL.K_PPG_STATE:
        // 以设备回报为准：超时、脱手会自动停止，界面跟着变
        this.setData({ ppgEnabled: (frame.ppgState || 0) === 1 })
        break
    }
  },

  // ====== PPG 控制 ======

  async onPPGToggle() {
    const connector = getRingConnector()
    if (!connector?.isConnected()) {
      wx.showToast({ title: '请先连接设备', icon: 'none' })
      return
    }

    const newState = !this.data.ppgEnabled
    this.setData({ ppgEnabled: newState })

    try {
      await sendCommand(buildPPGStateCommand(newState))
    } catch (e) {
      this.setData({ ppgEnabled: !newState })
      wx.showToast({ title: '发送失败', icon: 'none' })
    }
  },

  async onHeartRate() { await this.onSwitchPPG(0) },
  async onSpO2()     { await this.onSwitchPPG(1) },
  async onHRV()      { await this.onSwitchPPG(2) },

  async onSwitchPPG(mode: number) {
    const connector = getRingConnector()
    const handles = getRingHandles()
    if (!connector?.isConnected() || !handles) {
      wx.showToast({ title: '请先连接设备', icon: 'none' })
      return
    }

    this.setData({ ppgMode: mode, ppgEnabled: true })

    try {
      await switchPPGMode(connector, handles, mode)
    } catch (e) {
      wx.showToast({ title: '发送失败', icon: 'none' })
    }
  },

  // ====== 活动统计 ======

  updateActivityStats(steps: number) {
    this.setData({
      activeCalories: Math.floor(steps * 0.04),
      exerciseMinutes: Math.floor(steps / 120),
    })
    this.drawActivityRing()
  },

  // ====== Canvas 活动环 ======

  initActivityRing() {
    const query = wx.createSelectorQuery()
    query.select('#activityRing').fields({ node: true, size: true }).exec((res) => {
      if (res?.[0]) {
        const canvas = res[0].node as any
        const ctx = canvas.getContext('2d')
        const dpr = wx.getSystemInfoSync().pixelRatio

        canvas.width = (res[0].width || 120) * dpr
        canvas.height = (res[0].height || 120) * dpr
        ctx.scale(dpr, dpr)

        ;(this as any)._ringCanvas = { canvas, ctx }
        this.drawActivityRing()
      }
    })
  },

  drawActivityRing() {
    const rc = (this as any)._ringCanvas
    if (!rc) return

    const { ctx } = rc
    const cx = 60, cy = 60

    ctx.clearRect(0, 0, 120, 120)

    const rings = [
      { r: 52, color: '#FFD166', progress: this.data.activeCalories / 400 },
      { r: 40, color: '#4A90E2', progress: 0.5 },
      { r: 28, color: '#FF7D8D', progress: this.data.exerciseMinutes / 30 },
    ]

    rings.forEach(ring => {
      ctx.beginPath()
      ctx.arc(cx, cy, ring.r, 0, 2 * Math.PI)
      ctx.strokeStyle = '#F0F0F0'
      ctx.lineWidth = 8
      ctx.stroke()

      const progress = Math.min(ring.progress, 1)
      if (progress > 0) {
        ctx.beginPath()
        ctx.arc(cx, cy, ring.r, -0.5 * Math.PI, (progress * 2 - 0.5) * Math.PI)
        ctx.strokeStyle = ring.color
        ctx.lineWidth = 8
        ctx.lineCap = 'round'
        ctx.stroke()
      }
    })
  },

  /** 分享：深链页面对朋友不可用（无绑定数据），路径统一回首页 */
  onShareAppMessage(): WechatMiniprogram.Page.ICustomShareContent {
    return {
      title: 'YQ BLE 工具',
      path: '/pages/home/index',
    }
  },
})
