/**
 * @file subpkg-custom/pages/control/index.ts
 * @brief 自定义卡片动态控制台
 * @date 2026-07-14
 */

import type {
  CommandTemplate,
  ControlConfig,
  CustomBleCard,
  FeedbackBinding,
  DisplayControl,
  SliderControl,
} from '../../../common/framework/custom-card-types'
import { compactPanelControls, needsConfirmation } from '../../../common/framework/panel-presentation'
import { customCardStore } from '../../../common/framework/custom-card-store'
import { deviceProfileStore } from '../../../common/framework/device-profile-store'
import { deviceProfileBindingStore } from '../../../common/framework/device-profile-binding-store'
import { DeviceProfileBindingEngine } from '../../../common/framework/device-profile-binding'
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
import { TextTransaction, extractText, resolveTextResponseRule } from '../../../common/framework/text-transaction'
import { WriteSupersededError } from '../../../common/framework/write-queue'
import { hexToHue, hexToRgb, hueToHex } from '../../../common/framework/color-utils'
import { safeNavigateBack } from '../../../common/utils/nav'
import { bleSecurityManager } from '../../../common/ble/ble-security-manager'
import type { BleSecuritySnapshot } from '../../../common/ble/ble-security-manager'
import { queryBleSystemBonding } from '../../../common/ble/ble-system-pairing'
import {
  buildAdaptiveControlUiLayout,
  buildSportDashboardLayout,
  buildSportDashboardFallbackLayout,
  organizePanelSections,
  matchesExpectedControlFeedback,
} from '../../../common/framework/control-ui'
import type { AdaptiveControlUiRegion, ControlUiSection, SportDashboardLayout } from '../../../common/framework/control-ui'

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

function formatDuration(value: string | number | boolean): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '--:--'
  const total = Math.floor(value)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const pad = (part: number) => String(part).padStart(2, '0')
  return hours > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`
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
    previewOnly: false,
    sampleMode: false,
    confirmedToggles: {} as Record<string, boolean>,
    openSections: {} as Record<string, boolean>,
    panelNotes: [] as { id: string; label: string; text: string }[],
    state: 'idle' as GattSessionState,
    statusText: '未连接',
    hasBoundDevice: false,
    boundDeviceName: '',
    reconnectHint: '',
    controlValues: {} as Record<string, string | number | boolean>,
    textValues: {} as Record<string, string>,
    choiceIndexes: {} as Record<string, number>,
    colorValues: {} as Record<string, string>,
    colorHues: {} as Record<string, number>,
    controlSections: [] as AdaptiveControlUiRegion[],
    isSportDashboard: false,
    sportLayout: {
      heroMetric: null,
      durationMetric: null,
      metrics: [],
      modes: [],
      primaryAction: null,
      utilities: [],
      heroTitle: '本次训练',
      modeTitle: '训练模式',
      modeDescription: '',
      utilityTitle: '设备工具',
      utilityDescription: '',
    } as SportDashboardLayout,
    sportFallbackSections: [] as ControlUiSection[],
    sportRuntimeText: '--:--',
    sportToolsExpanded: false,
    legacyPairingCount: 0,
    controlStates: {} as Record<string, string>,
    controlStateTexts: {} as Record<string, string>,
    advancedExpanded: false,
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
  },

  panelControls: [] as ControlConfig[],
  active: false,
  // Keep Page bootstrap data serializable; initialize the transaction manager in onLoad.
  transaction: null as unknown as TextTransaction,
  removeStateListener: null as (() => void) | null,
  removeRxListener: null as (() => void) | null,
  removeSecurityListener: null as (() => void) | null,
  logId: 0,
  sliderTimers: {} as Record<string, number>,
  sliderPending: {} as Record<string, number>,
  sliderDragging: {} as Record<string, boolean>,
  controlFeedbackTimers: {} as Record<string, number>,
  pendingControlFeedback: {} as Record<string, number | boolean>,
  pendingLogs: [] as LogEntry[],
  logFlushTimer: null as number | null,
  displayErrors: {} as Record<string, string>,
  cardId: '',
  profileId: '',
  isV5Profile: false,
  reloadAfterEdit: false,
  frameDecoder: null as FrameStreamDecoder | null,
  textDecoder: null as TextStreamDecoder | null,
  textFlushTimer: null as number | null,
  reconnectBindingEngine: new DeviceProfileBindingEngine(),
  reconnectGeneration: 0,
  reconnectInFlight: false,
  autoReconnectAttempted: false,
  userDisconnected: false,

  onLoad(options: Record<string, string>) {
    if (options.preview === '1') {
      this.setData({ previewOnly: true })
      wx.setNavigationBarTitle({ title: '控制面板预览' })
      this.getOpenerEventChannel().once('offlinePanel', (card: CustomBleCard) => {
        if (this.loadCard(card)) this.onSampleToggle()
      })
      return
    }
    this.transaction = new TextTransaction()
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
          this.clearTextFlushTimer()
          this.clearControlFeedbackTimers()
          this.resetPanelState()
          this.frameDecoder?.reset()
          this.textDecoder?.reset()
          this.transaction.reset()
        }
        if (message) this.addLog(state === 'error' ? 'ERR' : 'SYS', message)
        if ((state === 'idle' || state === 'disconnected' || state === 'error') &&
          this.data.hasBoundDevice && !this.userDisconnected &&
          !this.reconnectInFlight && !this.autoReconnectAttempted) {
          this.autoReconnectAttempted = true
          void this.reconnectBoundDevice(false)
        }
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
          this.clearTextFlushTimer()
          this.clearControlFeedbackTimers()
          this.resetPanelState()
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
    if (this.data.previewOnly) return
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
      this.resetPanelState()
      this.transaction.reset()
    }
    this.setData({ state, statusText: stateText(state) })
    this.refreshSecuritySnapshot()

    if (this.isV5Profile) {
      let binding: ReturnType<typeof deviceProfileBindingStore.get> = undefined
      try { binding = deviceProfileBindingStore.get(this.profileId) }
      catch (error) { this.addLog('ERR', '读取已绑定设备失败：' + (error as Error).message) }
      this.setData({
        hasBoundDevice: Boolean(binding),
        boundDeviceName: binding?.deviceName || '',
      })
      const sessionBusy = state === 'ready' || state === 'connecting' || state === 'discovering'
      if (binding && !sessionBusy && !this.userDisconnected && !this.autoReconnectAttempted) {
        this.autoReconnectAttempted = true
        void this.reconnectBoundDevice(false)
      }
    }
  },

  async reconnectBoundDevice(showFailureToast = false) {
    if (!this.isV5Profile || !this.profileId || this.reconnectInFlight) return
    let binding: ReturnType<typeof deviceProfileBindingStore.get>
    try {
      binding = deviceProfileBindingStore.get(this.profileId)
    } catch (error) {
      const message = (error as Error).message || String(error)
      this.setData({ state: 'error', statusText: '绑定记录读取失败', reconnectHint: message })
      this.addLog('ERR', '读取本地绑定记录失败：' + message)
      return
    }
    if (!binding) {
      this.setData({ hasBoundDevice: false, boundDeviceName: '', reconnectHint: '尚未绑定具体设备，请先扫描并绑定。' })
      if (showFailureToast) this.openDeviceProfileScanner()
      return
    }

    const profile = deviceProfileStore.get(this.profileId)
    if (!profile) {
      this.setData({ state: 'error', statusText: '设备配置不存在', reconnectHint: '请返回首页重新导入设备配置。' })
      return
    }

    const generation = ++this.reconnectGeneration
    this.reconnectInFlight = true
    this.userDisconnected = false
    this.setData({
      hasBoundDevice: true,
      boundDeviceName: binding.deviceName || profile.name,
      state: 'connecting',
      statusText: '正在恢复连接',
      reconnectHint: '正在连接上次绑定的设备，并重新验证 GATT 服务…',
    })
    this.addLog('SYS', '正在恢复已绑定设备：' + (binding.deviceName || profile.name))

    try {
      const inspection = await this.reconnectBindingEngine.inspectDevice(profile, binding.deviceId)
      if (generation !== this.reconnectGeneration || !this.active) return
      if (inspection.status !== 'ready') {
        throw new Error('已绑定设备 GATT 验证未通过：' + inspection.reason)
      }

      await deviceProfileRuntimeSession.connect(inspection, binding.deviceName || profile.name)
      if (generation !== this.reconnectGeneration || !this.active) {
        await deviceProfileRuntimeSession.disconnectProfile(this.profileId, 'pageUnload')
        return
      }

      try { deviceProfileBindingStore.touchConnected(this.profileId) }
      catch (storageError) {
        this.addLog('ERR', '连接成功，但更新时间保存失败：' + (storageError as Error).message)
      }
      this.setData({
        state: 'ready',
        statusText: '已连接',
        reconnectHint: '已恢复上次绑定设备连接。',
      })
      this.addLog('SYS', '已自动恢复上次绑定设备连接')
      this.refreshSecuritySnapshot()
    } catch (error) {
      if (generation !== this.reconnectGeneration || !this.active) return
      const message = (error as Error).message || String(error)
      this.setData({
        state: 'error',
        statusText: '自动连接失败',
        reconnectHint: '未能连接上次绑定设备。请确认设备已开机，或重新扫描 / 更换设备。',
      })
      this.addLog('ERR', '自动重连失败：' + message)
      if (showFailureToast) wx.showToast({ title: '自动连接失败，请检查设备或重新扫描', icon: 'none' })
    } finally {
      if (generation === this.reconnectGeneration) this.reconnectInFlight = false
    }
  },

  onHide() {
    if (this.data.previewOnly) { this.resetSliderState(); return }
    this.active = false
    this.autoReconnectAttempted = false
    if (this.reconnectInFlight) {
      this.reconnectGeneration += 1
      this.reconnectInFlight = false
      this.reconnectBindingEngine.cancel().catch(() => { /* 离页时释放临时检查连接 */ })
    }
    this.transaction.cancel('页面离开，命令响应已取消；请重新连接设备后再操作')
    this.resetSliderState()
    this.clearTextFlushTimer()
    this.clearControlFeedbackTimers()
    this.pendingControlFeedback = {}
    this.resetPanelState()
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
    if (!profile) throw new Error('设备配置不存在')

    const connected = deviceProfileRuntimeSession.currentProfileId === this.profileId &&
      deviceProfileRuntimeSession.currentState === 'ready'
    const runtimeGatt = connected ? deviceProfileRuntimeSession.currentGattProfile : null
    const endpointFromProfile = (role: 'write' | 'rx' | 'read') => {
      const candidate = profile.variants
        .map(variant => variant.gatt[role][0])
        .find(item => Boolean(item))
      return candidate
        ? {
          serviceUuid: candidate.serviceUuid,
          characteristicUuid: candidate.characteristicUuid,
          properties: [...candidate.properties],
        }
        : undefined
    }
    const fallbackVariant = profile.variants.find(variant => variant.fallback) || profile.variants[0]
    // Before a device is selected these endpoints are display metadata only.
    // V5 writes/reads remain disabled until the runtime owns a verified GATT session.
    const gatt = runtimeGatt || {
      write: endpointFromProfile('write'),
      rx: endpointFromProfile('rx'),
      read: endpointFromProfile('read'),
      mtu: fallbackVariant?.gatt.mtu,
    }
    const panel = profile.controlPanel
    const deviceId = connected ? deviceProfileRuntimeSession.currentDeviceId : ''
    const deviceName = connected
      ? deviceProfileRuntimeSession.currentDeviceName || profile.name
      : profile.observedDevice?.name || profile.name

    return {
      schemaVersion: 4,
      id: this.cardId,
      status: connected ? 'verified' : 'draft',
      name: profile.name.slice(0, 24),
      icon: panel?.icon || 'bluetooth',
      color: panel?.color || '#0EA5A0',
      description: profile.description || '',
      ...(panel?.ui ? { ui: panel.ui } : {}),
      device: connected && deviceId
        ? {
          deviceId,
          name: deviceName,
          advertisedServiceUuids: [],
          lastSeenAt: Date.now(),
        }
        : undefined,
      gatt,
      protocol: panel?.protocol || createDefaultProtocol(),
      controls: panel?.controls || [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
  },

  resetPanelState() {
    const card = this.data.card
    this.setData({
      controlStates: {}, controlStateTexts: {}, confirmedToggles: {},
      choiceIndexes: Object.fromEntries((card?.controls || []).filter(c => c.type === 'choice').map(c => [c.id, -1])),
      controlValues: card ? buildControlValues(card) : {}, sportRuntimeText: '--:--',
    })
  },

  onSampleToggle() {
    if (!this.data.previewOnly || !this.data.card) return
    this.resetSliderState()
    this.resetPanelState()
    const sampleMode = !this.data.sampleMode
    const controlValues = buildControlValues(this.data.card)
    const confirmedToggles: Record<string, boolean> = {}
    const choiceIndexes: Record<string, number> = {}
    for (const c of this.panelControls) {
      if (sampleMode && c.type === 'display') {
        controlValues[c.id] = c.ui?.role === 'hero-metric' ? 1286 :
          c.ui?.role === 'duration-metric' ? 756 : c.unit === '%' ? 86 : c.textBinding ? '示例' : 24
      }
      if (sampleMode && c.type === 'slider') {
        const steps = Math.round(0.6 * (c.max - c.min) / c.step)
        controlValues[c.id] = Math.min(c.max, Number((c.min + steps * c.step).toFixed(6)))
      }
      if (sampleMode && c.type === 'toggle' && c.feedback) {
        confirmedToggles[c.id] = true
        controlValues[c.id] = true
      }
      if (c.type === 'choice') choiceIndexes[c.id] = sampleMode ? 0 : -1
    }
    this.setData({ sampleMode, state: sampleMode ? 'ready' : 'idle', controlValues, choiceIndexes,
      confirmedToggles, sportRuntimeText: sampleMode ? '12:36' : '--:--' })
  },

  onSectionTap(e: WechatMiniprogram.BaseEvent) {
    const id = e.currentTarget.dataset.id
    if (id === 'maintenance' || id === 'guarded') {
      this.setData({ ['openSections.' + id]: !this.data.openSections[id] })
    }
  },

  loadCard(draft?: CustomBleCard): boolean {
    try {
      const card = draft || (this.isV5Profile ? this.buildProfileCard() : customCardStore.get(this.cardId))
      if (!card) throw new Error('卡片不存在')
      this.displayErrors = {}
      const choiceIndexes: Record<string, number> = {}
      const colorValues: Record<string, string> = {}
      const colorHues: Record<string, number> = {}
      for (const control of card.controls) {
        if (control.type === 'choice') choiceIndexes[control.id] = -1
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
      this.panelControls = compactPanelControls(card.controls)
      const uiLayout = buildAdaptiveControlUiLayout(this.panelControls)
      const sportLayout = buildSportDashboardLayout(this.panelControls)
      const sportFallbackLayout = buildSportDashboardFallbackLayout(this.panelControls, sportLayout)
      const controlValues = buildControlValues(card)
      this.setData({
        card,
        isV5Profile: this.isV5Profile,
        isSportDashboard: card.ui?.template === 'sport-dashboard',
        sportLayout,
        sportFallbackSections: organizePanelSections(sportFallbackLayout.sections),
        panelNotes: card.controls.filter(c => c.description).map(c => ({ id: c.id, label: c.label, text: c.description })),
        openSections: {}, confirmedToggles: {},
        sportRuntimeText: sportLayout.durationMetric
          ? formatDuration(controlValues[sportLayout.durationMetric.id])
          : '--:--',
        sportToolsExpanded: false,
        controlValues,
        textValues: {},
        choiceIndexes,
        colorValues,
        colorHues,
        controlSections: organizePanelSections(uiLayout.regions),
        legacyPairingCount: uiLayout.hiddenLegacyPairingCount,
        controlStates: {},
        controlStateTexts: {},
        advancedExpanded: false,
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
    if (this.data.previewOnly) return
    const card = this.data.card
    if (!card) return
    if (this.isV5Profile) {
      if (this.data.state === 'ready') {
        this.userDisconnected = true
        await deviceProfileRuntimeSession.disconnectProfile(this.profileId, 'user')
        this.setData({ reconnectHint: '设备已手动断开，绑定关系仍保留。再次点击可重新连接。' })
      } else if (this.data.state === 'connecting' || this.data.state === 'discovering') {
        wx.showToast({ title: '设备正在连接，请稍候', icon: 'none' })
      } else {
        this.userDisconnected = false
        let hasBinding = false
        try { hasBinding = Boolean(deviceProfileBindingStore.get(this.profileId)) }
        catch (error) {
          wx.showToast({ title: (error as Error).message, icon: 'none' })
          return
        }
        if (hasBinding) {
          this.autoReconnectAttempted = true
          await this.reconnectBoundDevice(true)
        } else {
          this.openDeviceProfileScanner()
        }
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

  openDeviceProfileScanner() {
    if (!this.profileId) return
    this.userDisconnected = false
    const url = '/subpkg-custom/pages/device-profile/index?profileId=' +
      encodeURIComponent(this.profileId) + '&returnToControl=1'
    wx.navigateTo({
      url,
      fail: error => wx.showModal({
        title: '无法打开设备扫描',
        content: error.errMsg || '请稍后重试',
        showCancel: false,
      }),
    })
  },

  onReconnectScanTap() {
    this.userDisconnected = false
    this.openDeviceProfileScanner()
  },

  onDeviceManagementTap() {
    if (this.data.previewOnly) return
    if (this.isV5Profile) this.openDeviceProfileScanner()
    else this.onEditTap()
  },

  async onEditTap() {
    if (this.data.previewOnly) return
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

  async onButtonTap(e: WechatMiniprogram.CustomEvent<{ id: string }>) {
    await this.runButton(e.detail.id)
  },

  async onSportButtonTap(e: WechatMiniprogram.TouchEvent) {
    await this.runButton(String(e.currentTarget.dataset.id || ''))
  },

  async runButton(id: string) {
    const control = this.findControl(id)
    if (!control || control.type !== 'button' || control.disabled || this.data.state !== 'ready' ||
      ['sending', 'waiting'].includes(this.data.controlStates[id])) return
    if (needsConfirmation(control) && !this.data.previewOnly) {
      const answer = await wx.showModal({
        title: '确认重要操作',
        content: '确定对当前设备执行「' + control.label + '」吗？' + (control.description ? '\n' + control.description : ''),
        confirmText: '确认执行', confirmColor: '#CA403E',
      })
      if (!answer.confirm || !this.active || this.data.state !== 'ready' || this.findControl(id) !== control) return
    }
    await this.sendCommand(control.command, undefined, undefined, control.id)
  },

  async onToggleChange(e: WechatMiniprogram.CustomEvent<{ id: string; value: boolean }>) {
    const control = this.findControl(e.detail.id)
    if (!control || control.type !== 'toggle' || control.disabled || this.data.state !== 'ready') return
    const value = e.detail.value
    if (this.data.previewOnly && control.feedback) {
      this.setData({ ['controlValues.' + control.id]: value })
    } else if (control.feedback) {
      // Until a new report arrives neither direction is a confirmed state.
      this.setData({ ['confirmedToggles.' + control.id]: false })
    }
    await this.sendCommand(value ? control.onCommand : control.offCommand, undefined, undefined,
      control.id, control.feedback ? Number(value) : undefined)
  },

  onSliderChanging(e: WechatMiniprogram.CustomEvent<{ id: string; value: number }>) {
    const control = this.findControl(e.detail.id)
    if (!control || control.type !== 'slider') return
    this.sliderDragging[control.id] = true
    this.setData({ [`controlValues.${control.id}`]: e.detail.value })
    if (control.sendMode === 'realtime') {
      this.scheduleSlider(control, e.detail.value)
    }
  },

  onSliderChange(e: WechatMiniprogram.CustomEvent<{ id: string; value: number }>) {
    const control = this.findControl(e.detail.id)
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

  onTextInput(e: WechatMiniprogram.CustomEvent<{ id: string; value: string }>) {
    const id = e.detail.id
    this.setData({ [`textValues.${id}`]: e.detail.value })
  },

  async onTextSend(e: WechatMiniprogram.CustomEvent<{ id: string }>) {
    const control = this.findControl(e.detail.id)
    if (!control || control.type !== 'text') return
    await this.sendCommand(
      control.command,
      this.data.textValues[control.id] || '',
      undefined,
      control.id,
    )
  },

  async onChoiceChange(e: WechatMiniprogram.CustomEvent<{ id: string; value: string | number }>) {
    const control = this.findControl(e.detail.id)
    if (!control || control.type !== 'choice' || control.disabled || this.data.state !== 'ready') return
    const index = Number(e.detail.value)
    if (!Number.isInteger(index) || !control.options[index]) return
    const value = control.options[index].value
    if (this.data.previewOnly || !control.feedback) {
      this.setData({ ['choiceIndexes.' + control.id]: index })
    }
    const sent = await this.sendCommand(control.command, value, undefined, control.id, control.feedback ? value : undefined)
    if (!sent && !control.feedback) this.setData({ ['choiceIndexes.' + control.id]: -1 })
  },

  onColorHueChange(e: WechatMiniprogram.CustomEvent<{ id: string; value: number }>) {
    const id = e.detail.id
    const hue = Math.round(e.detail.value)
    this.setData({ [`colorHues.${id}`]: hue, [`colorValues.${id}`]: hueToHex(hue) })
  },

  onColorPreset(e: WechatMiniprogram.CustomEvent<{ id: string; color: string }>) {
    const id = e.detail.id
    const color = e.detail.color
    this.setData({ [`colorHues.${id}`]: hexToHue(color), [`colorValues.${id}`]: color })
  },

  async onColorSend(e: WechatMiniprogram.CustomEvent<{ id: string }>) {
    const control = this.findControl(e.detail.id)
    if (!control || control.type !== 'color') return
    await this.sendCommand(
      control.command,
      hexToRgb(this.data.colorValues[control.id]),
      undefined,
      control.id,
    )
  },

  async onReadTap() {
    if (this.data.previewOnly) return
    try {
      if (this.isV5Profile) await deviceProfileRuntimeSession.read()
      else await customGattSession.read()
    } catch (e) {
      this.addLog('ERR', (e as Error).message)
    }
  },

  onToggleAdvanced() {
    this.setData({ advancedExpanded: !this.data.advancedExpanded })
  },

  onToggleSportTools() {
    this.setData({ sportToolsExpanded: !this.data.sportToolsExpanded })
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
    return this.panelControls.find(control => control.id === id)
  },

  setControlOperationState(
    id: string,
    state: 'sending' | 'waiting' | 'sent' | 'success' | 'error' | 'timeout',
  ) {
    const labels = {
      sending: '正在发送',
      waiting: '等待响应',
      sent: '已发送，未确认',
      success: '已确认',
      error: '操作失败',
      timeout: '等待设备反馈超时',
    }
    if (state === 'sending') {
      this.clearControlFeedbackTimer(id)
      delete this.pendingControlFeedback[id]
    } else if (state !== 'waiting') {
      this.clearControlFeedbackTimer(id)
    }
    if (state === 'success' || state === 'error' || state === 'timeout' || state === 'sent') {
      delete this.pendingControlFeedback[id]
    }
    if (state === 'sent' || state === 'success') this.clearStatusSoon(id)
    this.setData({
      ['controlStates.' + id]: state,
      ['controlStateTexts.' + id]: labels[state],
    })
  },

  clearStatusSoon(id: string) {
    this.clearControlFeedbackTimer(id)
    this.controlFeedbackTimers[id] = setTimeout(() => {
      delete this.controlFeedbackTimers[id]
      if (!['sent', 'success'].includes(this.data.controlStates[id])) return
      const control = this.findControl(id)
      const resetSelection = control?.type === 'choice' && !control.feedback
      this.setData({
        ['controlStates.' + id]: '',
        ['controlStateTexts.' + id]: '',
        ...(resetSelection ? { ['choiceIndexes.' + id]: -1 } : {}),
      })
    }, 2200) as unknown as number
  },

  clearControlFeedbackTimer(id: string) {
    const timer = this.controlFeedbackTimers[id]
    if (timer !== undefined) clearTimeout(timer)
    delete this.controlFeedbackTimers[id]
  },

  clearControlFeedbackTimers() {
    Object.keys(this.controlFeedbackTimers).forEach(id => this.clearControlFeedbackTimer(id))
    this.pendingControlFeedback = {}
  },

  armControlFeedbackTimeout(id: string) {
    this.clearControlFeedbackTimer(id)
    this.controlFeedbackTimers[id] = setTimeout(() => {
      delete this.controlFeedbackTimers[id]
      if (this.data.controlStates[id] === 'waiting') {
        this.setControlOperationState(id, 'timeout')
      }
    }, 3000) as unknown as number
  },

  async sendSlider(control: SliderControl, displayValue: number, mergeKey?: string) {
    const protocolValue = mapSliderValue(
      displayValue, control.min, control.max, control.protocolMin, control.protocolMax,
    )
    return this.sendCommand(control.command, protocolValue, mergeKey, control.id, control.feedback ? displayValue : undefined)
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
    controlId?: string,
    expectedFeedbackValue?: number | boolean,
  ) {
    try {
      if (this.data.previewOnly) {
        if (this.data.sampleMode && !mergeKey) wx.showToast({ title: '仅预览，未发送', icon: 'none' })
        return this.data.sampleMode
      }
      if (this.data.state !== 'ready') return false
      if (controlId) this.setControlOperationState(controlId, 'sending')
      const card = this.data.card
      if (!card) throw new Error('卡片配置未加载')
      const payload = compileCommand(command, value, card.protocol)
      const rawHex = bufferToHex(payload)
      const text = command.encoding === 'ascii' || command.encoding === 'utf8'
        ? bufferToText(payload, command.encoding) : ''
      const txLog = text ? `${text} | HEX: ${rawHex}` : rawHex

      const responseRule = resolveTextResponseRule(command)
      if (controlId && expectedFeedbackValue !== undefined) {
        this.pendingControlFeedback[controlId] = expectedFeedbackValue
      }
      if (responseRule) {
        await this.transaction.run(
          async () => {
            // Log at the point the GATT write is issued, not after waiting for RX.
            // This keeps TX/RX chronology correct even for fast Notify responses.
            this.addLog('TX', txLog)
            if (this.isV5Profile) await deviceProfileRuntimeSession.write(payload, mergeKey)
            else await customGattSession.write(payload, mergeKey)
            if (controlId) this.setControlOperationState(controlId, 'waiting')
          },
          responseRule,
          () => this.isV5Profile
            ? deviceProfileRuntimeSession.waitForWrites()
            : customGattSession.waitForWrites(),
        )
        this.addLog('SYS', '设备响应匹配成功')
        if (controlId) this.setControlOperationState(controlId, 'success')
      } else {
        this.transaction.assertAvailable()
        this.addLog('TX', txLog)
        if (this.isV5Profile) await deviceProfileRuntimeSession.write(payload, mergeKey)
        else await customGattSession.write(payload, mergeKey)
        if (controlId) {
          if (expectedFeedbackValue !== undefined) {
            if (this.data.controlStates[controlId] !== 'success') {
              this.setControlOperationState(controlId, 'waiting')
              this.armControlFeedbackTimeout(controlId)
            }
          } else {
            this.setControlOperationState(controlId, 'sent')
          }
        }
      }
      return true
    } catch (e) {
      if (e instanceof WriteSupersededError) {
        if (controlId) {
          this.clearControlFeedbackTimer(controlId)
          delete this.pendingControlFeedback[controlId]
        }
      } else {
        if (controlId) this.setControlOperationState(controlId, 'error')
        const message = (e as Error).message
        this.addLog('ERR', message)
        if (!mergeKey) wx.showToast({ title: message, icon: 'none' })
      }
      return false
    }
  },

  clearTextFlushTimer() {
    if (this.textFlushTimer !== null) clearTimeout(this.textFlushTimer)
    this.textFlushTimer = null
  },

  scheduleTextFlush() {
    if (!this.textDecoder) return
    this.clearTextFlushTimer()
    // 250 ms of silence is treated as the end of a legacy text response
    // without CRLF. New Notify fragments restart this timer and are joined.
    this.textFlushTimer = setTimeout(() => {
      this.textFlushTimer = null
      if (!this.active || !this.textDecoder) return
      this.processTextDecodeResult(this.textDecoder.flush())
    }, 250) as unknown as number
  },

  processTextDecodeResult(result: ReturnType<TextStreamDecoder['push']>) {
    result.errors.forEach(error => this.addLog('ERR', `文本组帧：${error}`))
    const encoding = this.data.card?.protocol.receiveText?.encoding || 'ascii'
    result.frames.forEach(frame => {
      this.addLog('RX', encoding.toUpperCase() + ': ' + frame)
      const deviceId = this.currentBleDeviceId()
      if (deviceId) bleSecurityManager.observeDeviceMessage(deviceId, frame)
      if (frame.trim().toUpperCase() === 'AT+STATUS=CONNECTED') {
        this.addLog('SYS', '设备已确认连接；本次响应未包含 Bonding 状态。')
      }
      this.transaction.receive(frame)
      const updates: Record<string, string> = {}
      for (const control of this.data.card?.controls || []) {
        if (control.type !== 'display' || !control.textBinding) continue
        const value = extractText(frame, control.textBinding)
        if (value !== undefined) updates['controlValues.' + control.id] = value
      }
      if (Object.keys(updates).length) this.setData(updates)
    })
  },

  handleReceive(data: ArrayBuffer) {
    if (this.textDecoder) {
      this.addLog('RX', `HEX: ${bufferToHex(data)}`)
      const result = this.textDecoder.push(data)
      this.processTextDecodeResult(result)
      this.scheduleTextFlush()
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
    const updates: Record<string, string | number | boolean> = {}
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
        if (control.type === 'toggle') {
          updates['controlValues.' + control.id] = value !== 0
          updates['confirmedToggles.' + control.id] = true
        }
        else if (control.type === 'slider') {
          if (!this.sliderDragging[control.id]) updates[`controlValues.${control.id}`] = value
        }
        else {
          const index = control.options.findIndex(option => option.value === value)
          if (index >= 0) updates[`choiceIndexes.${control.id}`] = index
        }
        const expected = this.pendingControlFeedback[control.id]
        const matchesExpected = expected !== undefined &&
          matchesExpectedControlFeedback(control, value, expected)
        if (matchesExpected) {
          delete this.pendingControlFeedback[control.id]
          updates[`controlStates.${control.id}`] = 'success'
          updates[`controlStateTexts.${control.id}`] = '已确认'
          this.clearStatusSoon(control.id)
        }
        delete this.displayErrors[control.id]
      } catch (e) {
        const message = `${control.label}: ${(e as Error).message}`
        if (this.displayErrors[control.id] !== message) this.addLog('ERR', message)
        this.displayErrors[control.id] = message
      }
    }
    const durationMetric = this.data.sportLayout.durationMetric
    if (durationMetric) {
      const durationValue = updates['controlValues.' + durationMetric.id] ??
        this.data.controlValues[durationMetric.id]
      if (typeof durationValue === 'number') updates.sportRuntimeText = formatDuration(durationValue)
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
    if (this.data.previewOnly) { this.resetSliderState(); return }
    this.active = false
    this.reconnectGeneration += 1
    this.reconnectInFlight = false
    this.reconnectBindingEngine.cancel().catch(() => { /* 离页时释放临时检查连接 */ })
    this.transaction.cancel()
    this.resetSliderState()
    this.clearControlFeedbackTimers()
    this.pendingControlFeedback = {}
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
