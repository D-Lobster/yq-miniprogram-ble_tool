/**
 * @file subpkg-ota/pages/flash/index.ts
 * @brief OTA 烧录页 — 只做 UI 绑定 + 调用 OtaSession
 * @date 2026-07-06
 */

import { BleConnector } from '../../../common/ble/ble-connector'
import { OtaSession, OtaConfig } from '../../ota-session'
import { pickFirmwareFile, pickSignatureFile, readBinaryFile, deleteFile, FileInfo } from '../../ota-file'
import { safeNavigateBack } from '../../../common/utils/nav'

const BOOT_ADDR = 0x10000000
const OTA_MIN_ADDR = 0x10002000
const MAX_FIRMWARE_SIZE = 0x00FFFFFF

Page({
  data: {
    deviceId: '',
    mtu: 500,
    otaAddr: '0x10002000',
    backupAddr: '0x10020000',
    bootAddr: '0x' + BOOT_ADDR.toString(16).toUpperCase(),
    firmwareFile: null as FileInfo | null,
    signatureFile: null as FileInfo | null,
    autoReboot: false,
    isFlashing: false,
    progress: 0,
    statusText: '就绪',
  },

  session: null as OtaSession | null,
  connector: null as BleConnector | null,
  /** 防止 wx.showModal 重复弹出 */
  _flashLock: false,

  onLoad(query: Record<string, string>) {
    // 重置 alive 标志：同实例可能被小程序缓存复用，onUnload 置 false 后必须重置
    this._isAlive = true
    this.setData({
      deviceId: query.deviceId || '',
      mtu: parseInt(query.mtu, 10) || 500,
    })
  },

  onUnload() {
    this._isAlive = false
    // 不 await abort()：WeChat onUnload 不支持 async，且页面销毁后系统自动清理 pending BLE 回调
    this.session?.abort()
  },

  _isAlive: true,

  // ====== 表单事件 ======

  onInputOtaAddr(e: any) { this.setData({ otaAddr: e.detail.value }) },
  onInputBackupAddr(e: any) { this.setData({ backupAddr: e.detail.value }) },
  onInputBootAddr(e: any) { this.setData({ bootAddr: e.detail.value }) },
  onToggleAutoReboot(e: any) { this.setData({ autoReboot: e.detail.value }) },

  async onSelectFirmware() {
    try {
      const file = await pickFirmwareFile()
      this.setData({ firmwareFile: file })
    } catch (e: any) {
      wx.showToast({ title: e.message, icon: 'none' })
    }
  },

  async onSelectSignature() {
    try {
      const file = await pickSignatureFile()
      this.setData({ signatureFile: file })
    } catch (e: any) {
      wx.showToast({ title: e.message, icon: 'none' })
    }
  },

  onClearFirmware() {
    if (this.data.firmwareFile) {
      deleteFile(this.data.firmwareFile.path)
      this.setData({ firmwareFile: null })
    }
  },

  onClearSignature() {
    if (this.data.signatureFile) {
      deleteFile(this.data.signatureFile.path)
      this.setData({ signatureFile: null })
    }
  },

  // ====== 校验函数 ======

  /** 校验十六进制地址（必须以 0x 开头，8 位十六进制，4KB 对齐） */
  validateAddress(value: string, fieldName: string): number | null {
    if (!/^0x[0-9a-fA-F]{1,8}$/.test(value)) {
      wx.showToast({ title: `${fieldName}格式无效，请输入如 0x10002000`, icon: 'none' })
      return null
    }
    const addr = parseInt(value, 16)
    if (isNaN(addr)) {
      wx.showToast({ title: `${fieldName}解析失败`, icon: 'none' })
      return null
    }
    // 4KB Flash sector 对齐
    if (addr % 0x1000 !== 0) {
      wx.showToast({ title: `${fieldName}需4KB对齐（末3位为000）`, icon: 'none' })
      return null
    }
    return addr
  },

  validateFlashLayout(otaAddr: number, backupAddr: number, bootAddr: number): boolean {
    if (bootAddr !== BOOT_ADDR) {
      wx.showToast({ title: 'Boot地址必须为0x10000000', icon: 'none' })
      return false
    }
    if (otaAddr < OTA_MIN_ADDR || backupAddr < OTA_MIN_ADDR) {
      wx.showToast({ title: 'OTA/备份地址不能覆盖Boot区', icon: 'none' })
      return false
    }
    if (backupAddr <= otaAddr) {
      wx.showToast({ title: '备份地址必须大于OTA地址', icon: 'none' })
      return false
    }
    return true
  },

  // ====== 烧录入口 ======

  async onStartFlash() {
    // 防重复点击
    if (this._flashLock) return
    this._flashLock = true
    try {

    // --- 表单字段级校验 ---
    if (!this.data.deviceId) {
      wx.showToast({ title: '请先选择OTA设备', icon: 'none' })
      return
    }

    if (!this.data.firmwareFile) {
      wx.showToast({ title: '请先选择固件文件', icon: 'none' })
      return
    }

    const otaAddr = this.validateAddress(this.data.otaAddr, 'OTA地址')
    if (otaAddr === null) return
    const backupAddr = this.validateAddress(this.data.backupAddr, '备份地址')
    if (backupAddr === null) return
    const bootAddr = this.validateAddress(this.data.bootAddr, 'Boot地址')
    if (bootAddr === null) return
    if (!this.validateFlashLayout(otaAddr, backupAddr, bootAddr)) return

    // 固件大小校验
    if (this.data.firmwareFile.size === 0) {
      wx.showToast({ title: '固件文件为空，请重新选择', icon: 'none' })
      return
    }
    if (this.data.firmwareFile.size > MAX_FIRMWARE_SIZE) {
      wx.showToast({ title: '固件文件超过协议大小上限', icon: 'none' })
      return
    }
    const maxFwSize = backupAddr - otaAddr
    if (maxFwSize > 0 && this.data.firmwareFile.size > maxFwSize) {
      wx.showToast({
        title: `固件(${this.data.firmwareFile.size}B)超过目标区(${maxFwSize}B)`,
        icon: 'none',
      })
      return
    }

    if (this.data.signatureFile && this.data.signatureFile.size !== 64) {
      wx.showToast({ title: '签名文件必须为64字节', icon: 'none' })
      return
    }

    const mtu = this.data.mtu
    if (mtu < 23 || mtu > 512) {
      wx.showToast({ title: 'MTU 需在 23-512 之间', icon: 'none' })
      return
    }

    // --- 确认弹窗 ---
    const deviceIdShort = this.data.deviceId.length > 20
      ? this.data.deviceId.slice(0, 17) + '…'
      : this.data.deviceId
    const summary = [
      `[固件] ${this.data.firmwareFile.name}`,
      `  大小 ${(this.data.firmwareFile.size / 1024).toFixed(1)} KB`,
      `[映射] OTA: ${this.data.otaAddr}  |  备份: ${this.data.backupAddr}`,
      `[配置] 自动重启: ${this.data.autoReboot ? '是' : '否'}`,
      `[链路] MTU: ${mtu}`,
    ].join('\n')

    const confirmed = await new Promise<boolean>((resolve) => {
      wx.showModal({
        title: '确认烧录',
        content: summary,
        confirmText: '开始烧录',
        cancelText: '取消',
        confirmColor: '#DC2626',
        success: (res) => resolve(res.confirm),
        fail: () => resolve(false),
      })
    })

    if (!confirmed) return

    // --- 弹窗已关闭，执行烧录 ---
    try {
      wx.showLoading({ title: '准备烧录...', mask: true })
      this.setData({ isFlashing: true, progress: 0, statusText: '准备中...' })

      const firmware = await readBinaryFile(this.data.firmwareFile.path)
      let signature: ArrayBuffer | undefined
      if (this.data.signatureFile) {
        signature = await readBinaryFile(this.data.signatureFile.path)
      }

      const config: OtaConfig = {
        deviceId: this.data.deviceId,
        otaAddr,
        backupAddr,
        bootAddr,
        firmware,
        signature,
        mtu,
        autoReboot: this.data.autoReboot,
      }

      wx.hideLoading()

      this.connector = new BleConnector()
      this.session = new OtaSession(this.connector, {
        onProgress: (pct, msg) => {
          if (!this._isAlive) return
          this.setData({ progress: pct, statusText: msg })
        },
        onDone: () => {
          if (!this._isAlive) return
          this.setData({ isFlashing: false, progress: 100, statusText: '烧录成功' })
          wx.showModal({
            title: '烧录成功',
            content: '固件已写入设备',
            showCancel: false,
            success: () => safeNavigateBack(),
          })
        },
        onError: (err) => {
          if (!this._isAlive) return
          this.setData({ isFlashing: false, statusText: '烧录失败' })
          wx.showModal({
            title: '烧录失败',
            content: err.message + '\n已断开连接',
            showCancel: false,
            success: () => safeNavigateBack(),
          })
        },
      })

      await this.session.start(config)

    } catch (e: any) {
      wx.hideLoading()
      this.setData({ isFlashing: false, statusText: '异常' })
      wx.showModal({ title: '出错了', content: e.message, showCancel: false })
    }
    } finally {
      this._flashLock = false
    }
  },

  onBack() {
    safeNavigateBack()
  },
})
