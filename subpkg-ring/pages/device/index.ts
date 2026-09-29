/**
 * @file subpkg-ring/pages/device/index.ts
 * @brief 智能戒指设备管理页 — 扫描/绑定/连接/PPG控制
 * @date 2026-07-01
 */

import { ScanSession, ScanSessionState } from '../../../common/framework/scan-session'
import { ScanDevice } from '../../../common/ble/ble-scanner'
import { BleConnector } from '../../../common/ble/ble-connector'
import {
  PROTOCOL, parseKVFrame,
  buildPPGStateCommand,
} from '../../gkvu-protocol'
import {
  discoverGKVU, switchPPGMode, sendCommand,
  setRingConnector, getRingConnector, getRingHandles, GKVUHandles,
  addRingPageRef, removeRingPageRef,
} from '../../ring-connect'
import { getStorage, setStorage, removeStorage } from '../../../common/utils/storage'

interface RingDevice {
  deviceId: string
  name: string
  rssi: number
}

/** 根据绑定状态计算操作按钮文案 */
function getActionText(status: string): string {
  switch (status) {
    case '未绑定': return '寻找设备'
    case '已绑定': return '连接设备'
    case '已连接': return '断开连接'
    case '绑定中':
    case '连接中': return '连接中...'
    default: return '寻找设备'
  }
}

/** 根据绑定状态计算 CSS class */
function getStatusClass(status: string): string {
  switch (status) {
    case '已连接': return 'status-ok'
    case '已绑定': return 'status-bound'
    case '连接中':
    case '绑定中': return 'status-busy'
    default: return 'status-idle'
  }
}

Page({
  data: {
    bindingStatus: '未绑定',
    actionText: '寻找设备',
    statusClass: 'status-idle',
    boundDeviceId: '',
    boundDeviceMac: '',
    boundDeviceName: '',
    scanning: false,
    devices: [] as RingDevice[],
    ppgEnabled: false,
    ppgMode: 0,
    userCancelled: false,
  },

  session: null as ScanSession | null,

  /** 统一更新绑定状态 + 按钮文案 + CSS class */
  updateBindingStatus(status: string, extra?: Record<string, any>): void {
    this.setData({
      bindingStatus: status,
      actionText: getActionText(status),
      statusClass: getStatusClass(status),
      ...extra,
    } as any)
  },

  onLoad() {
    addRingPageRef()
    this.session = new ScanSession()

    // 设备发现 → 追加到列表（ScanSession 已按 nameContains 预过滤）
    this.session.onDeviceFound = (_device: ScanDevice) => {
      const all = this.session?.getDevices() || []
      const devices: RingDevice[] = all.map(d => ({
        deviceId: d.deviceId,
        name: d.localName || d.name,
        rssi: d.RSSI,
      }))
      this.setData({ devices })
    }

    // 状态变更 → 同步 UI
    this.session.onStateChange = (state: ScanSessionState, reason?: string) => {
      this.setData({ scanning: state === ScanSessionState.SCANNING })
      if (state === ScanSessionState.STOPPED) {
        // 仅在"绑定中"状态回退到"未绑定"（非连接中/已连接）
        if (this.data.bindingStatus === '绑定中') {
          this.updateBindingStatus('未绑定')
          if (reason === 'timeout' && this.data.devices.length === 0) {
            wx.showToast({
              title: '未发现戒指，请确认戒指有电且处于可连接状态',
              icon: 'none',
              duration: 3000,
            })
          }
        }
      }
    }

    this.checkBinding()

    if (getRingConnector()?.isConnected()) {
      this.updateBindingStatus('已连接')
    }
  },

  onShow() {
    // 从 data/pages 返回时同步连接状态（data 页可能已通过 setRingConnector 断开/重连）
    const connector = getRingConnector()
    if (connector?.isConnected()) {
      this.updateBindingStatus('已连接')
    } else if (!connector && this.data.bindingStatus === '已连接') {
      // 连接已在别处被释放，回退到绑定状态
      this.checkBinding()
    }
  },

  onUnload() {
    this.session?.destroy()
    this.session = null
    // 最后一页退出时自动断开连接
    removeRingPageRef()
  },

  checkBinding() {
    const bound = getStorage<any>('ring_boundDevice', null)
    if (bound) {
      this.updateBindingStatus('已绑定', {
        boundDeviceId: bound.deviceId,
        boundDeviceMac: bound.deviceMac,
        boundDeviceName: bound.deviceName || '智能戒指',
      })
    }
  },

  /** 操作按钮 */
  onActionTap() {
    switch (this.data.bindingStatus) {
      case '未绑定': this.startScan(); break
      case '已绑定': this.connectBound(); break
      case '已连接': this.disconnect(); break
    }
  },

  // ====== 扫描 ======

  async startScan() {
    this.updateBindingStatus('绑定中', { scanning: true, devices: [], userCancelled: false })

    try {
      // ScanSession 已在 onLoad 中配置回调，直接 start
      await this.session?.start({ filter: { nameContains: 'Ring' }, timeout: 10, throttleMs: 300 })
    } catch (e: any) {
      console.error('[Ring] 扫描失败', e)
      this.updateBindingStatus('未绑定', { scanning: false })
      wx.showToast({ title: '请开启手机蓝牙', icon: 'none' })
    }
  },

  async onConnectDevice(e: any) {
    const device = e.currentTarget.dataset.device as RingDevice
    // 先停扫描，再设状态（onStateChange 的 guard 不会覆盖"连接中"）
    await this.session?.stop()
    this.updateBindingStatus('连接中')
    await this.connectDevice(device.deviceId)
  },

  // ====== 连接 ======

  async connectBound() {
    if (!this.data.boundDeviceId) return
    await this.connectDevice(this.data.boundDeviceId)
  },

  async connectDevice(deviceId: string) {
    this.updateBindingStatus('连接中', { userCancelled: false })

    wx.showToast({ title: '正在连接...', icon: 'loading', duration: 10000 })

    try {
      const connector = new BleConnector()
      await connector.connect(deviceId)

      // 发现 GKVU 服务 + 订阅（由 ring-connect 统一处理）
      const handles = await discoverGKVU(connector)
      await setRingConnector(connector, handles)

      // 是新设备则绑定
      if (deviceId !== this.data.boundDeviceId) {
        const device = this.data.devices.find(d => d.deviceId === deviceId)
        const bound = {
          deviceId,
          deviceMac: '', // 微信 BLE 不暴露 MAC，以 deviceId 为唯一标识
          deviceName: device?.name || '智能戒指',
          bindTime: Date.now(),
        }
        setStorage('ring_boundDevice', bound)
        this.setData({
          boundDeviceId: deviceId,
          boundDeviceMac: bound.deviceMac,
          boundDeviceName: bound.deviceName,
        })
      }

      wx.hideToast()
      this.updateBindingStatus('已连接')
      wx.showToast({ title: '连接成功，可返回数据页查看实时数据', icon: 'success', duration: 2000 })

    } catch (e: any) {
      wx.hideToast()
      console.error('[Ring] 连接失败:', e)
      this.updateBindingStatus('已绑定')
      wx.showModal({ title: '连接失败', content: e.message, showCancel: false })
    }
  },

  async disconnect() {
    wx.showModal({
      title: '断开连接',
      content: '确定要断开与设备的连接吗？',
      confirmColor: '#EE0A24',
      success: async (res) => {
        if (res.confirm) {
          try {
            await setRingConnector(null, null)
          } catch (_e) {
            // 忽略断开过程中的错误，UI 状态仍需更新
          }
          this.updateBindingStatus('已绑定', { ppgEnabled: false })
          wx.showToast({ title: '已断开', icon: 'success' })
        }
      }
    })
  },

  onUnbind() {
    wx.showModal({
      title: '确认解除绑定',
      content: '解绑后将清空本地设备数据',
      confirmColor: '#EE0A24',
      success: async (res) => {
        if (res.confirm) {
          await setRingConnector(null, null)
          removeStorage('ring_boundDevice')
          this.updateBindingStatus('未绑定', {
            boundDeviceId: '', boundDeviceMac: '', boundDeviceName: '',
            devices: [], ppgEnabled: false,
          })
          wx.showToast({ title: '已解绑', icon: 'success' })
        }
      }
    })
  },

  // ====== PPG 控制 ======

  async onPPGToggle(e: any) {
    const enabled = e.detail.value
    this.setData({ ppgEnabled: enabled })
    try {
      await sendCommand(buildPPGStateCommand(enabled))
    } catch (e: any) {
      this.setData({ ppgEnabled: !enabled })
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

  // ====== 更多 ======

  onMoreTap(e: any) {
    const action = e.currentTarget.dataset.action
    if (action === 'about') {
      wx.showModal({
        title: '关于',
        content: '智能戒指 v1.0.0\n© 2026 Ring Bracelets',
        showCancel: false,
      })
    } else {
      wx.showToast({ title: '帮助文档开发中', icon: 'none' })
    }
  },
})
