/**
 * @file subpkg-custom/pages/control/index.ts
 * @brief 自定义卡片动态控制台
 * @date 2026-07-14
 */

import type {
  CommandTemplate,
  CustomBleCard,
  FeedbackBinding,
  DisplayControl,
  SliderControl,
} from '../../../common/framework/custom-card-types'
import { customCardStore } from '../../../common/framework/custom-card-store'
import { deviceProfileStore } from '../../../common/framework/device-profile-store'
import { deviceProfileRuntimeSession } from '../../../common/framework/device-profile-runtime'
import { createDefaultProtocol } from '../../../common/framework/custom-card-types'
import {
  bufferToHex,
  bufferToText,
  compileCommand,
  mapSliderValue,
  verifyAndStripChecksum,
} from '../../../common/framework/command-codec'
import {
  GattOperationCancelledError,
  customGattSession,
} from '../../../common/framework/gatt-session'
import type { GattSessionState } from '../../../common/framework/gatt-session'
import { decodeNumeric } from '../../../common/framework/receive-parser'
import { FrameStreamDecoder, parseFrame, roundValue } from '../../../common/framework/frame-parser'
import type { ParsedFrame } from '../../../common/framework/frame-parser'
import { TextStreamDecoder } from '../../../common/framework/text-stream-decoder'
import { TextTransaction, extractText } from '../../../common/framework/text-transaction'
import { WriteSupersededError } from '../../../common/framework/write-queue'
import { hexToHue, hexToRgb, hueToHex } from '../../../common/framework/color-utils'
import { safeNavigateBack } from '../../../common/utils/nav'
import { bleSecurityManager } from '../../../common/ble/ble-security-manager'
import type { BleSecuritySnapshot } from '../../../common/ble/ble-security-manager'
import { queryBleSystemBonding } from '../../../common/ble/ble-system-pairing'

interface LogEntry {
  id: number
  type: 'TX' | 'RX' | 'SYS' | 'ERR'
  time: string
  text: string
}

function formatTime(): string {
  const date = new Date()
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map(value => String(value).padStart(2, '0')).join(':')
}

function stateText(state: GattSessionState): string {
  const labels: Record<GattSessionState, string> = {
    idle: '未连接', connecting: '正在连接', discovering: '正在验证服务',
    ready: '已连接', disconnected: '连接已断开', error: '连接失败',
  }
  return labels[state]
}

function buildControlValues(card: CustomBleCard): Record<string, string | number | boolean> {
  const values: Record<string, string | number | boolean> = {}
  for (const control of card.controls) {
    if (control.type === 'slider') values[control.id] = control.min
    else if (control.type === 'toggle') values[control.id] = control.initialValue || false
    else if (control.type === 'display') values[control.id] = '--'
  }
  return values
}

type ReceiveBinding = FeedbackBinding | DisplayControl

function readBoundValue(payload: ArrayBuffer, frame: ParsedFrame | undefined,
  binding: ReceiveBinding): number | undefined {
  if (binding.fieldName) {
    const field = frame?.fields[binding.fieldName]
    if (!field) throw new Error(`接收字段 ${binding.fieldName} 不存在`)
    if (Array.isArray(field.value)) throw new Error(`接收字段 ${binding.fieldName} 不是数值`)
    return field.value
  }
  const bytes = new Uint8Array(payload)
  if (binding.commandOffset >= 0 && (binding.commandOffset >= bytes.length ||
    bytes[binding.commandOffset] !== binding.commandValue)) return undefined
  return roundValue(
    decodeNumeric(payload, binding.byteOffset, binding.valueType) * binding.scale + binding.offset,
    binding.scale,
    binding.offset,
  )
}

Page({
  data: {
    card: null as CustomBleCard | null,
    isV5Profile: false,
    state: 'idle' as GattSessionState,
    statusText: '未连接',
    controlValues: {} as Record<string, string | number | boolean>,
    textValues: {} as Record<string, string>,
    choiceIndexes: {} as Record<string, number>,
    colorValues: {} as Record<string, string>,
    colorHues: {} as Record<string, number>,
    logs: [] as LogEntry[],
    lastLogId: '',
    logExpanded: false,
    securityVisible: false,
    securityState: 'idle',
    securityTitle: '',
    securityPairingText: '',
    securityEncryptionText: '',
    securityLinkText: '',
    securityBondText: '',
    securitySystemBondText: '',
    securityMessage: '',
    pairingBusy: false,
  },

  active: false,
  transaction: new TextTransaction(),
  removeStateListener: null as (() => void) | null,
  removeRxListener: null as (() => void) | null,
  removeSecurityListener: null as (() => void) | null,
  logId: 0,
  sliderTimers: {} as Record<string, number>,
  sliderPending: {} as Record<string, number>,
  sliderDragging: {} as Record<string, boolean>,
  pendingLogs: [] as LogEntry[],
  logFlushTimer: null as number | null,
  displayErrors: {} as Record<string, string>,
  cardId: '',
  profileId: '',
  isV5Profile: false,
  reloadAfterEdit: false,
  frameDecoder: null as FrameStreamDecoder | null,
  textDecoder: null as TextStreamDecoder | null,

  onLoad(options: Record<string, string>) {
    this.profileId = options.profileId || ''
    this.isV5Profile = Boolean(this.profileId)
    this.cardId = options.cardId || (this.isV5Profile ? 'yq-v5:' + this.profileId : '')
    if (!this.loadCard()) return
    this.active = true
    this.removeSecurityListener = bleSecurityManager.onChange(snapshot => {
      if (!this.active || snapshot.deviceId !== this.currentBleDeviceId()) return
      this.applySecuritySnapshot(snapshot)
      if (snapshot.state === 'security-required' || snapshot.state === 'pairing-failed') {
        this.addLog('ERR', snapshot.message)
      } else if (snapshot.state !== 'idle') {
        this.addLog('SYS', snapshot.message)
      }
    })
    this.refreshSecuritySnapshot()
    if (this.isV5Profile) {
      this.removeStateListener = deviceProfileRuntimeSession.onStateChange((state, message, profileId) => {
        if (!this.active || profileId !== this.profileId) return
        this.setData({ state, statusText: stateText(state) })
        if (state === 'idle' || state === 'disconnected' || state === 'error') {
          this.frameDecoder?.reset()
          this.textDecoder?.reset()
          this.transaction.reset()
        }
        if (message) this.addLog(state === 'error' ? 'ERR' : 'SYS', message)
      })
      this.removeRxListener = deviceProfileRuntimeSession.onReceive((data, profileId) => {
        if (!this.active || profileId !== this.profileId) return
        this.handleReceive(data)
      })
    } else {
      this.removeStateListener = customGattSession.onStateChange((state, message, cardId) => {
        if (!this.active || cardId !== this.cardId) return
        this.setData({ state, statusText: stateText(state) })
        if (state === 'idle' || state === 'disconnected' || state === 'error') {
          this.frameDecoder?.reset()
          this.textDecoder?.reset()
          this.transaction.reset()
        }
        if (message) this.addLog(state === 'error' ? 'ERR' : 'SYS', message)
      })
      this.removeRxListener = customGattSession.onReceive((data, cardId) => {
        if (!this.active || cardId !== this.cardId) return
        this.handleReceive(data)
      })
    }
  },

  onShow() {
    this.active = true
    if (this.reloadAfterEdit) {
      this.reloadAfterEdit = false
      this.loadCard()
    }
    const ownsSession = this.isV5Profile
      ? deviceProfileRuntimeSession.currentProfileId === this.profileId
      : customGattSession.currentCardId === this.cardId
    const state = ownsSession
      ? (this.isV5Profile ? deviceProfileRuntimeSession.currentState : customGattSession.currentState)
      : 'idle'
    if (state === 'idle' || state === 'disconnected' || state === 'error') {
      this.transaction.reset()
    }
    this.setData({ state, statusText: stateText(state) })
    this.refreshSecuritySnapshot()
  },

  onHide() {
    this.active = false
    this.setData({ pairingBusy: false })
    this.transaction.cancel('页面离开，命令响应已取消；请重新连接设备后再操作')
    this.resetSliderState()
    this.frameDecoder?.reset()
    this.textDecoder?.reset()
  },

  currentBleDeviceId(): string {
    const runtimeDeviceId = this.isV5Profile
      ? deviceProfileRuntimeSession.currentDeviceId
      : customGattSession.currentDeviceId
    return runtimeDeviceId || this.data.card?.device?.deviceId || ''
  },

  refreshSecuritySnapshot() {
    const deviceId = this.currentBleDeviceId()
    const snapshot = deviceId ? bleSecurityManager.getSnapshot(deviceId) : null
    if (snapshot) this.applySecuritySnapshot(snapshot)
    else this.setData({
      securityVisible: false,
      securityState: 'idle',
      securityTitle: '',
      securityPairingText: '',
      securityEncryptionText: '',
      securityLinkText: '',
      securityBondText: '',
      securitySystemBondText: '',
      securityMessage: '',
    })
    void this.refreshSystemBondingStatus()
  },

  async refreshSystemBondingStatus() {
    const deviceId = this.currentBleDeviceId()
    if (!deviceId) return
    const result = await queryBleSystemBonding(deviceId)
    if (!this.active || deviceId !== this.currentBleDeviceId()) return
    bleSecurityManager.observeSystemBondingStatus(
      deviceId,
      result.status,
      result.message,
      result.rawMessage,
    )
  },

  applySecuritySnapshot(snapshot: BleSecuritySnapshot) {
    const titles: Record<BleSecuritySnapshot['state'], string> = {
      idle: 'BLE 安全状态',
      'application-requested': '等待设备配对响应',
      'pairing-ready': '设备已准备配对',
      'pairing-success': '设备报告配对成功',
      'pairing-failed': '设备报告配对失败',
      bonded: '设备已绑定',
      unbonded: '设备尚未绑定',
      'security-required': '设备要求安全访问',
      'access-verified': '受保护 GATT 访问已验证',
      'encryption-enabled': '链路加密已启用',
      'encryption-disabled': '链路加密未启用',
      'encryption-failed': '链路加密失败',
    }
    const pairingLabels: Record<BleSecuritySnapshot['pairingStatus'], string> = {
      'not-started': '未观察到',
      requested: '请求已发送',
      ready: '设备已就绪',
      success: '成功',
      failed: '失败',
      'already-bonded': '已存在绑定',
    }
    const linkLabels: Record<BleSecuritySnapshot['linkSecurityStatus'], string> = {
      unknown: '未触发 / 未确认',
      'authentication-required': '需要身份认证',
      'encryption-required': '需要链路加密',
      'authorization-required': '需要访问授权',
      'access-verified': '受保护端点访问已验证',
    }
    const encryptionLabels: Record<BleSecuritySnapshot['linkEncryptionStatus'], string> = {
      unknown: '未收到设备加密事件',
      enabled: '已启用',
      disabled: '未启用',
      failed: '失败',
    }
    const bondLabels: Record<BleSecuritySnapshot['bondingStatus'], string> = {
      unknown: '未确认',
      bonded: '已绑定',
      unbonded: '未绑定',
    }
    const systemBondLabels: Record<BleSecuritySnapshot['systemBondingStatus'], string> = {
      unknown: '未查询',
      paired: '已配对',
      'not-paired': '未配对',
      unsupported: '由系统管理 / 不可查询',
      'query-failed': '查询失败',
    }
    this.setData({
      securityVisible: snapshot.state !== 'idle' ||
        snapshot.systemBondingStatus === 'paired' ||
        snapshot.systemBondingStatus === 'not-paired' ||
        snapshot.systemBondingStatus === 'query-failed',
      securityState: snapshot.state,
      securityTitle: titles[snapshot.state],
      securityPairingText: pairingLabels[snapshot.pairingStatus],
      securityEncryptionText: encryptionLabels[snapshot.linkEncryptionStatus],
      securityLinkText: linkLabels[snapshot.linkSecurityStatus],
      securityBondText: bondLabels[snapshot.bondingStatus],
      securitySystemBondText: systemBondLabels[snapshot.systemBondingStatus],
      securityMessage: snapshot.systemBondingStatus !== 'unknown' && snapshot.systemBondingMessage
        ? snapshot.message + ' · ' + snapshot.systemBondingMessage
        : snapshot.message,
    })
  },

  buildProfileCard(): CustomBleCard {
    const profile = deviceProfileStore.get(this.profileId)
    if (!profile) throw new Error('V5 Device Profile 不存在')
    if (deviceProfileRuntimeSession.currentProfileId !== this.profileId ||
      deviceProfileRuntimeSession.currentState !== 'ready') {
      throw new Error('V5 设备连接已失效，请返回扫描页面重新连接')
    }
    const gatt = deviceProfileRuntimeSession.currentGattProfile
    const deviceId = deviceProfileRuntimeSession.currentDeviceId
    if (!gatt || !deviceId) throw new Error('V5 Runtime 未提供已验证的 GATT 端点')
    const panel = profile.controlPanel
    return {
      schemaVersion: 4,
      id: this.cardId,
      status: 'verified',
      name: profile.name.slice(0, 24),
      icon: panel?.icon || 'bluetooth',
      color: panel?.color || '#0EA5A0',
      description: profile.description || '',
      device: {
        deviceId,
        name: deviceProfileRuntimeSession.currentDeviceName || profile.name,
        advertisedServiceUuids: [],
        lastSeenAt: Date.now(),
      },
      gatt,
      protocol: panel?.protocol || createDefaultProtocol(),
      controls: panel?.controls || [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
  },

  loadCard(): boolean {
    try {
      const card = this.isV5Profile ? this.buildProfileCard() : customCardStore.get(this.cardId)
      if (!card) throw new Error('卡片不存在')
      this.displayErrors = {}
      const choiceIndexes: Record<string, number> = {}
      const colorValues: Record<string, string> = {}
      const colorHues: Record<string, number> = {}
      for (const control of card.controls) {
        if (control.type === 'choice') choiceIndexes[control.id] = 0
        else if (control.type === 'color') {
          colorValues[control.id] = control.initialValue
          colorHues[control.id] = hexToHue(control.initialValue)
        }
      }
      const receiveText = card.protocol.receiveText
      this.textDecoder = receiveText && receiveText.encoding !== 'hex'
        ? new TextStreamDecoder(receiveText.encoding, receiveText.delimiter, receiveText.maxBufferLength)
        : null
      this.frameDecoder = !this.textDecoder && ['fixed-frame', 'length-field-frame'].includes(card.protocol.receiveFrame.mode)
        ? new FrameStreamDecoder(card.protocol.receiveFrame)
        : null
      this.setData({
        card,
        isV5Profile: this.isV5Profile,
        controlValues: buildControlValues(card),
        textValues: {},
        choiceIndexes,
        colorValues,
        colorHues,
      })
      return true
    } catch (error) {
      wx.showModal({
        title: '无法读取卡片',
        content: (error as Error).message,
        showCancel: false,
        success: () => safeNavigateBack(),
      })
      return false
    }
  },

  async onConnectTap() {
    const card = this.data.card
    if (!card) return
    if (this.isV5Profile) {
      if (this.data.state === 'ready') {
        await deviceProfileRuntimeSession.disconnectProfile(this.profileId, 'user')
      } else {
        wx.navigateBack()
      }
      return
    }
    if (this.data.state === 'ready') {
      await customGattSession.disconnectCard(card.id, 'user')
      return
    }
    if (!card.device) {
      wx.showModal({ title: '尚未绑定设备', content: '请先编辑卡片并扫描绑定设备。', showCancel: false })
      return
    }
    if (!card.gatt.write) {
      wx.showModal({ title: '缺少写入端点', content: '请先配置 Write Service 与 Characteristic UUID。', showCancel: false })
      return
    }
    try {
      this.addLog('SYS', `连接 ${card.device.name}`)
      this.frameDecoder?.reset()
      await customGattSession.connect(card.id, card.device.deviceId, card.gatt)
      if (this.active && customGattSession.currentCardId === card.id) {
        try {
          const verified = customCardStore.save({ ...card, status: 'verified' })
          this.setData({ card: verified })
        } catch (storageError) {
          wx.showModal({
            title: '设备已连接，但状态保存失败',
            content: (storageError as Error).message,
            showCancel: false,
          })
        }
      }
    } catch (e) {
      if (this.active && !(e instanceof GattOperationCancelledError)) {
        wx.showModal({ title: '连接失败', content: (e as Error).message, showCancel: false })
      }
    }
  },

  async onEditTap() {
    if (this.isV5Profile) return
    const card = this.data.card
    if (!card) return
    await customGattSession.disconnectCard(card.id, 'switch')
    this.reloadAfterEdit = true
    wx.navigateTo({
      url: `/subpkg-custom/pages/editor/index?cardId=${card.id}`,
      fail: error => {
        this.reloadAfterEdit = false
        wx.showModal({ title: '无法打开编辑器', content: error.errMsg, showCancel: false })
      },
    })
  },

  async onButtonTap(e: WechatMiniprogram.BaseEvent) {
    const control = this.findControl(e.currentTarget.dataset.id)
    if (!control || control.type !== 'button') return
    await this.sendCommand(control.command)
  },

  async onPairingTap(e: WechatMiniprogram.BaseEvent) {
    const control = this.findControl(e.currentTarget.dataset.id)
    if (!control || control.type !== 'pairing') return
    if (this.data.state !== 'ready') {
      wx.showToast({ title: '请先连接设备', icon: 'none' })
      return
    }
    if (this.data.pairingBusy) return
    this.setData({ pairingBusy: true })
    const deviceId = this.currentBleDeviceId()
    try {
      if (deviceId) bleSecurityManager.markApplicationPairingRequested(deviceId)
      const sent = await this.sendCommand(control.command)
      if (!sent && deviceId) {
        bleSecurityManager.markApplicationPairingRequestFailed(
          deviceId,
          '配对请求未能完成发送或等待设备响应超时，请检查连接和设备状态后重试。',
        )
      }
      if (sent) {
        wx.showToast({ title: control.command.response ? '设备响应已收到' : '请求已发送', icon: 'success' })
      }
      // Refresh the Android OS bond database after the peripheral pairing flow.
      // iOS returns an explicit system-managed / query-unavailable state.
      await this.refreshSystemBondingStatus()
    } finally {
      if (this.active) this.setData({ pairingBusy: false })
    }
  },

  async onToggleChange(e: WechatMiniprogram.CustomEvent<{ value: boolean }>) {
    const control = this.findControl(e.currentTarget.dataset.id)
    if (!control || control.type !== 'toggle') return
    const value = e.detail.value
    this.setData({ [`controlValues.${control.id}`]: value })
    const sent = await this.sendCommand(value ? control.onCommand : control.offCommand)
    if (!sent) this.setData({ [`controlValues.${control.id}`]: !value })
  },

  onSliderChanging(e: WechatMiniprogram.CustomEvent<{ value: number }>) {
    const control = this.findControl(e.currentTarget.dataset.id)
    if (!control || control.type !== 'slider') return
    this.sliderDragging[control.id] = true
    this.setData({ [`controlValues.${control.id}`]: e.detail.value })
    if (control.sendMode === 'realtime') {
      this.scheduleSlider(control, e.detail.value)
    }
  },

  onSliderChange(e: WechatMiniprogram.CustomEvent<{ value: number }>) {
    const control = this.findControl(e.currentTarget.dataset.id)
    if (!control || control.type !== 'slider') return
    this.sliderDragging[control.id] = false
    this.setData({ [`controlValues.${control.id}`]: e.detail.value })
    if (control.sendMode === 'release') {
      this.sendSlider(control, e.detail.value).catch(() => { /* 错误已写入日志 */ })
    } else {
      if (this.sliderTimers[control.id]) clearTimeout(this.sliderTimers[control.id])
      delete this.sliderTimers[control.id]
      delete this.sliderPending[control.id]
      this.sendSlider(control, e.detail.value, `slider:${control.id}`)
        .catch(() => { /* 错误已写入日志 */ })
    }
  },

  onTextInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const id = e.currentTarget.dataset.id as string
    this.setData({ [`textValues.${id}`]: e.detail.value })
  },

  async onTextSend(e: WechatMiniprogram.BaseEvent) {
    const control = this.findControl(e.currentTarget.dataset.id)
    if (!control || control.type !== 'text') return
    await this.sendCommand(control.command, this.data.textValues[control.id] || '')
  },

  async onChoiceChange(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const control = this.findControl(e.currentTarget.dataset.id)
    if (!control || control.type !== 'choice') return
    const index = Number(e.detail.value)
    const previous = this.data.choiceIndexes[control.id] || 0
    this.setData({ [`choiceIndexes.${control.id}`]: index })
    const sent = await this.sendCommand(control.command, control.options[index].value)
    if (!sent) this.setData({ [`choiceIndexes.${control.id}`]: previous })
  },

  onColorHueChange(e: WechatMiniprogram.CustomEvent<{ value: number }>) {
    const id = e.currentTarget.dataset.id as string
    const hue = Math.round(e.detail.value)
    this.setData({ [`colorHues.${id}`]: hue, [`colorValues.${id}`]: hueToHex(hue) })
  },

  onColorPreset(e: WechatMiniprogram.BaseEvent) {
    const id = e.currentTarget.dataset.id as string
    const color = e.currentTarget.dataset.color as string
    this.setData({ [`colorHues.${id}`]: hexToHue(color), [`colorValues.${id}`]: color })
  },

  async onColorSend(e: WechatMiniprogram.BaseEvent) {
    const control = this.findControl(e.currentTarget.dataset.id)
    if (!control || control.type !== 'color') return
    await this.sendCommand(control.command, hexToRgb(this.data.colorValues[control.id]))
  },

  async onReadTap() {
    try {
      if (this.isV5Profile) await deviceProfileRuntimeSession.read()
      else await customGattSession.read()
    } catch (e) {
      this.addLog('ERR', (e as Error).message)
    }
  },

  onToggleLogs() { this.setData({ logExpanded: !this.data.logExpanded }) },

  onCopyLogs() {
    const entries = [...this.data.logs, ...this.pendingLogs]
    if (entries.length === 0) {
      wx.showToast({ title: '暂无可复制的日志', icon: 'none' })
      return
    }
    const text = entries
      .map(item => `[${item.time}] [${item.type}] ${item.text}`)
      .join('\n')
    wx.setClipboardData({
      data: text,
      success: () => wx.showToast({ title: '日志已复制', icon: 'success' }),
      fail: error => wx.showToast({ title: error.errMsg || '复制日志失败', icon: 'none' }),
    })
  },

  onClearLogs() {
    if (this.logFlushTimer !== null) clearTimeout(this.logFlushTimer)
    this.logFlushTimer = null
    this.pendingLogs = []
    this.setData({ logs: [], lastLogId: '' })
  },

  findControl(id: string) {
    return this.data.card?.controls.find(control => control.id === id)
  },

  async sendSlider(control: SliderControl, displayValue: number, mergeKey?: string) {
    const protocolValue = mapSliderValue(
      displayValue, control.min, control.max, control.protocolMin, control.protocolMax,
    )
    return this.sendCommand(control.command, protocolValue, mergeKey)
  },

  scheduleSlider(control: SliderControl, displayValue: number) {
    this.sliderPending[control.id] = displayValue
    if (this.sliderTimers[control.id]) return
    this.sliderTimers[control.id] = setTimeout(() => {
      delete this.sliderTimers[control.id]
      const latest = this.sliderPending[control.id]
      delete this.sliderPending[control.id]
      this.sendSlider(control, latest, `slider:${control.id}`).catch(() => { /* 错误已写入日志 */ })
    }, Math.max(50, control.throttleMs)) as unknown as number
  },

  resetSliderState() {
    Object.keys(this.sliderTimers).forEach(id => clearTimeout(this.sliderTimers[id]))
    this.sliderTimers = {}
    this.sliderPending = {}
    this.sliderDragging = {}
  },

  async sendCommand(
    command: CommandTemplate,
    value?: Parameters<typeof compileCommand>[1],
    mergeKey?: string,
  ) {
    try {
      const card = this.data.card
      if (!card) throw new Error('卡片配置未加载')
      const payload = compileCommand(command, value, card.protocol)
      const rawHex = bufferToHex(payload)
      const text = command.encoding === 'ascii' || command.encoding === 'utf8'
        ? bufferToText(payload, command.encoding) : ''
      const txLog = text ? `${text} | HEX: ${rawHex}` : rawHex

      if (command.response) {
        await this.transaction.run(
          async () => {
            // Log at the point the GATT write is issued, not after waiting for RX.
            // This keeps TX/RX chronology correct even for fast Notify responses.
            this.addLog('TX', txLog)
            if (this.isV5Profile) await deviceProfileRuntimeSession.write(payload, mergeKey)
            else await customGattSession.write(payload, mergeKey)
          },
          command.response,
          () => this.isV5Profile
            ? deviceProfileRuntimeSession.waitForWrites()
            : customGattSession.waitForWrites(),
        )
        this.addLog('SYS', '设备响应匹配成功')
      } else {
        this.transaction.assertAvailable()
        this.addLog('TX', txLog)
        if (this.isV5Profile) await deviceProfileRuntimeSession.write(payload, mergeKey)
        else await customGattSession.write(payload, mergeKey)
      }
      return true
    } catch (e) {
      if (!(e instanceof WriteSupersededError)) {
        const message = (e as Error).message
        this.addLog('ERR', message)
        if (!mergeKey) wx.showToast({ title: message, icon: 'none' })
      }
      return false
    }
  },

  handleReceive(data: ArrayBuffer) {
    if (this.textDecoder) {
      this.addLog('RX', `HEX: ${bufferToHex(data)}`)
      const result = this.textDecoder.push(data)
      result.errors.forEach(error => this.addLog('ERR', `文本组帧：${error}`))
      const encoding = this.data.card?.protocol.receiveText?.encoding || 'ascii'
      result.frames.forEach(frame => {
        this.addLog('RX', encoding.toUpperCase() + ': ' + frame)
        const deviceId = this.currentBleDeviceId()
        if (deviceId) bleSecurityManager.observeDeviceMessage(deviceId, frame)
        this.transaction.receive(frame)
        const updates: Record<string, string> = {}
        for (const control of this.data.card?.controls || []) {
          if (control.type !== 'display' || !control.textBinding) continue
          const value = extractText(frame, control.textBinding)
          if (value !== undefined) updates['controlValues.' + control.id] = value
        }
        if (Object.keys(updates).length) this.setData(updates)
      })
      return
    }
    this.addLog('RX', bufferToHex(data))
    if (this.frameDecoder) {
      const result = this.frameDecoder.push(data)
      result.errors.forEach(error => this.addLog('ERR', `组帧：${error}`))
      result.frames.forEach(frame => this.applyReceive(frame.buffer, frame.parsed))
      return
    }
    this.applyReceive(data)
  },

  applyReceive(data: ArrayBuffer, parsedFrame?: ParsedFrame) {
    const card = this.data.card
    if (!card) return
    const frameSchema = card.protocol.receiveFrame
    if (!parsedFrame && frameSchema.mode !== 'raw' && frameSchema.fields.length > 0) {
      try {
        parsedFrame = parseFrame(data, frameSchema)
        delete this.displayErrors.__frame
      } catch (e) {
        const message = `接收帧：${(e as Error).message}`
        if (this.displayErrors.__frame !== message) this.addLog('ERR', message)
        this.displayErrors.__frame = message
        return
      }
    }
    let payload: ArrayBuffer
    if (parsedFrame) payload = parsedFrame.payload
    else {
      try {
        payload = verifyAndStripChecksum(data, card.protocol.receiveChecksum)
      } catch (e) {
        this.addLog('ERR', (e as Error).message)
        return
      }
    }
    const updates: Record<string, number | boolean> = {}
    for (const control of card.controls) {
      try {
        if (control.type === 'display') {
          const value = readBoundValue(payload, parsedFrame, control)
          if (value === undefined) continue
          updates[`controlValues.${control.id}`] = value
          delete this.displayErrors[control.id]
          continue
        }
        const feedback = control.feedback
        if (!feedback || !['toggle', 'slider', 'choice'].includes(control.type)) continue
        const value = readBoundValue(payload, parsedFrame, feedback)
        if (value === undefined) continue
        if (control.type === 'toggle') updates[`controlValues.${control.id}`] = value !== 0
        else if (control.type === 'slider') {
          if (!this.sliderDragging[control.id]) updates[`controlValues.${control.id}`] = value
        }
        else {
          const index = control.options.findIndex(option => option.value === value)
          if (index >= 0) updates[`choiceIndexes.${control.id}`] = index
        }
        delete this.displayErrors[control.id]
      } catch (e) {
        const message = `${control.label}: ${(e as Error).message}`
        if (this.displayErrors[control.id] !== message) this.addLog('ERR', message)
        this.displayErrors[control.id] = message
      }
    }
    if (Object.keys(updates).length > 0) this.setData(updates)
  },

  addLog(type: LogEntry['type'], text: string) {
    if (!this.active) return
    this.pendingLogs.push({ id: ++this.logId, type, time: formatTime(), text })
    if (this.logFlushTimer !== null) return
    this.logFlushTimer = setTimeout(() => this.flushLogs(), 50) as unknown as number
  },

  flushLogs() {
    this.logFlushTimer = null
    if (!this.active || this.pendingLogs.length === 0) return
    const pending = this.pendingLogs.splice(0)
    const logs = [...this.data.logs, ...pending].slice(-200)
    this.setData({ logs, lastLogId: `log-${logs[logs.length - 1].id}` })
  },

  async onUnload() {
    this.active = false
    this.transaction.cancel()
    this.resetSliderState()
    if (this.logFlushTimer !== null) clearTimeout(this.logFlushTimer)
    this.logFlushTimer = null
    this.pendingLogs = []
    this.displayErrors = {}
    this.frameDecoder = null
    this.textDecoder = null
    this.removeStateListener?.()
    this.removeRxListener?.()
    this.removeSecurityListener?.()
    if (this.isV5Profile) {
      await deviceProfileRuntimeSession.disconnectProfile(this.profileId, 'pageUnload')
    } else {
      await customGattSession.disconnectCard(this.cardId, 'pageUnload')
    }
  },
})
