/**
 * @file subpkg-custom/pages/device-profile/index.ts
 * @brief Unified device configuration scanner, automatic GATT binding and runtime entry.
 * Configuration format compatibility is handled before this page is opened.
 */
import { ScanSession } from '../../../common/framework/scan-session'
import type { ScanDevice } from '../../../common/ble/ble-scanner'
import { deviceProfileStore } from '../../../common/framework/device-profile-store'
import { deviceProfileBindingStore } from '../../../common/framework/device-profile-binding-store'
import type { DeviceProfileV5 } from '../../../common/framework/device-profile-types'
import {
  matchProfilesForAdvertisement,
  DeviceProfileBindingEngine,
} from '../../../common/framework/device-profile-binding'
import type {
  ProfileAdvertisementCandidate,
  ProfileAdvertisementSelectionStatus,
} from '../../../common/framework/device-profile-binding'
import { deviceProfileRuntimeSession } from '../../../common/framework/device-profile-runtime'
import { shareTextFileFromTap } from '../../../common/framework/share-file'
import { customGattSession } from '../../../common/framework/gatt-session'
import type { GattSessionState } from '../../../common/framework/gatt-session'
import {
  buildGattDiagnosisSummary,
  formatGattEndpointSummary,
  formatGattInventoryDetails,
  formatGattInventoryDiagnostics,
} from '../../../common/framework/gatt-diagnostics'

interface ProfileOption {
  id: string
  label: string
  status: ProfileAdvertisementCandidate['status']
}
interface ProfileRow {
  id: string
  name: string
  variantCount: number
  nameRuleCount: number
  hasServiceUuidRule: boolean
}
interface DeviceRow {
  deviceId: string
  name: string
  RSSI: number
  matchStatus: ProfileAdvertisementSelectionStatus
  matchLabel: string
  profileLabel: string
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map(value => value.toString(16).padStart(2, '0'))
    .join(' ')
    .toUpperCase()
}

function matchStatusLabel(status: ProfileAdvertisementSelectionStatus): string {
  const labels: Record<ProfileAdvertisementSelectionStatus, string> = {
    'auto-selected': '唯一匹配',
    ambiguous: '多个配置匹配',
    'insufficient-evidence': '证据不足',
    'manual-selection-required': '需要手动选择',
    'not-matched': '无匹配配置',
  }
  return labels[status]
}

function candidateStatusLabel(status: ProfileAdvertisementCandidate['status']): string {
  const labels: Record<ProfileAdvertisementCandidate['status'], string> = {
    matched: '匹配',
    'not-matched': '不匹配',
    'insufficient-evidence': '证据不足',
    'manual-selection-required': '手动选择',
    'invalid-profile': '配置无效',
  }
  return labels[status]
}

function targetCandidateStatusLabel(status?: ProfileAdvertisementCandidate['status']): string {
  if (!status) return '配置不可用'
  const labels: Record<ProfileAdvertisementCandidate['status'], string> = {
    matched: '广播匹配',
    'not-matched': '广播不匹配',
    'insufficient-evidence': '证据不足',
    'manual-selection-required': '待 GATT 验证',
    'invalid-profile': '配置无效',
  }
  return labels[status]
}

function targetCandidateProfileLabel(
  profileName: string,
  status?: ProfileAdvertisementCandidate['status'],
): string {
  if (status === 'matched') return profileName + ' · 广播匹配'
  if (status === 'not-matched') return '与导入配置不匹配'
  if (status === 'insufficient-evidence') return '广播证据不足 · 连接后核验 GATT'
  if (status === 'manual-selection-required') return '身份未识别 · 连接后核验 GATT'
  if (status === 'invalid-profile') return '导入配置无效'
  return '配置不可用'
}

function runtimeStateLabel(state: GattSessionState): string {
  const labels: Record<GattSessionState, string> = {
    idle: '未连接', connecting: '正在建立连接', discovering: '正在发现服务',
    ready: '已连接', disconnected: '连接已断开', error: '连接失败',
  }
  return labels[state]
}

function inspectionStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    inspecting: '正在检查设备', ready: 'GATT 匹配成功',
    'variant-unresolved': '设备版本无法确定',
    'endpoints-unresolved': 'GATT 不匹配',
  }
  return labels[status] || status
}

Page({
  data: {
    profiles: [] as DeviceProfileV5[],
    profileRows: [] as ProfileRow[],
    profileCount: 0,
    targetProfileId: '',
    nameFilterOptions: [] as Array<{ value: string; label: string; type: 'all' | 'exact' | 'prefix' }>,
    nameFilterIndex: 0,
    nameFilterValue: 'all',
    nameFilterLabel: '全部设备',
    devices: [] as DeviceRow[],
    scanning: false,
    stopping: false,
    showDeviceList: true,
    selectedDevice: null as DeviceRow | null,
    selectedMatchReason: '',
    selectedMatchLabel: '',
    profileOptions: [] as ProfileOption[],
    profileIndex: 0,
    selectedProfileId: '',
    selectedProfileStatus: '',
    inspecting: false,
    inspectionStatus: '',
    inspectionStatusText: '',
    inspectionReason: '',
    connectionProgressText: '',
    selectedVariantId: '',
    inventorySummary: '',
    gattDiagnosisSummary: '',
    showGattDetails: false,
    inventoryDetailSummary: [] as string[],
    inventoryDiagnosticSummary: [] as string[],
    endpointSummary: [] as string[],
    firmwareFailureSummary: '',
    runtimeState: 'idle' as GattSessionState,
    runtimeStateText: '未连接',
    runtimeMessage: '',
    showDisconnect: false,
    lastRxHex: '',
  },

  scanSession: null as ScanSession | null,
  bindingEngine: new DeviceProfileBindingEngine(),
  selectedScanDevice: null as ScanDevice | null,
  activeProfileId: '',
  targetProfileId: '',
  returnToControl: false,
  operationId: 0,
  removeRuntimeState: null as (() => void) | null,
  removeRuntimeReceive: null as (() => void) | null,

  onLoad(options: Record<string, string>) {
    this.targetProfileId = options.profileId || ''
    this.returnToControl = options.returnToControl === '1'
    this.setData({ targetProfileId: this.targetProfileId })
    this.loadProfiles()
    this.removeRuntimeState = deviceProfileRuntimeSession.onStateChange((state, message, profileId) => {
      if (profileId !== this.activeProfileId) return
      this.setData({
        runtimeState: state,
        runtimeStateText: runtimeStateLabel(state),
        runtimeMessage: message || '',
        connectionProgressText: state === 'connecting'
          ? '正在建立正式 BLE 连接…'
          : state === 'discovering'
            ? '正在发现并订阅 GATT 特征…'
            : state === 'ready'
              ? '连接成功，正在打开控制界面…'
              : state === 'error' || state === 'disconnected'
                ? (message || '连接中断，请检查设备后重试')
                : this.data.connectionProgressText,
        showDisconnect: state !== 'idle',
      })
    })
    this.removeRuntimeReceive = deviceProfileRuntimeSession.onReceive((data, profileId) => {
      if (profileId !== this.activeProfileId) return
      this.setData({ lastRxHex: toHex(data) || '(空数据)' })
    })
    if (this.targetProfileId) {
      const target = deviceProfileStore.get(this.targetProfileId)
      if (!target) {
        wx.showModal({ title: '设备配置不存在', content: '请返回新建设备页面重新导入配置。', showCancel: false })
        return
      }
      this.setData({}, () => this.startScan())
    }
  },

  onShow() {
    this.loadProfiles()
    const currentProfileId = deviceProfileRuntimeSession.currentProfileId
    if (currentProfileId) {
      this.activeProfileId = currentProfileId
      this.setData({
        runtimeState: deviceProfileRuntimeSession.currentState,
        runtimeStateText: runtimeStateLabel(deviceProfileRuntimeSession.currentState),
        showDisconnect: true,
      })
    } else {
      this.activeProfileId = ''
      this.setData({ runtimeState: 'idle', runtimeStateText: '未连接', showDisconnect: false })
    }
  },

  loadProfiles() {
    try {
      const profiles = deviceProfileStore.list()
      const profileRows: ProfileRow[] = profiles.map(profile => ({
        id: profile.id,
        name: profile.name,
        variantCount: profile.variants.length,
        nameRuleCount: (profile.matchRules.advertisedName?.exact?.length || 0) +
          (profile.matchRules.advertisedName?.prefixes?.length || 0),
        hasServiceUuidRule: (profile.matchRules.advertisedServiceUuidsAnyOf?.length || 0) > 0,
      }))
      const nameFilterOptions: Array<{ value: string; label: string; type: 'all' | 'exact' | 'prefix' }> = [
        { value: 'all', label: '全部设备', type: 'all' },
      ]
      const seenNameFilters = new Set<string>()
      const filterProfiles = this.targetProfileId
        ? profiles.filter(profile => profile.id === this.targetProfileId)
        : profiles
      filterProfiles.forEach(profile => {
        const nameRule = profile.matchRules.advertisedName
        ;(nameRule?.exact || []).forEach(name => {
          const value = 'exact:' + name
          if (seenNameFilters.has(value)) return
          seenNameFilters.add(value)
          nameFilterOptions.push({ value, label: name, type: 'exact' })
        })
        ;(nameRule?.prefixes || []).forEach(prefix => {
          const value = 'prefix:' + prefix
          if (seenNameFilters.has(value)) return
          seenNameFilters.add(value)
          nameFilterOptions.push({ value, label: prefix + '…', type: 'prefix' })
        })
      })
      const currentFilterIndex = nameFilterOptions.findIndex(item => item.value === this.data.nameFilterValue)
      const nameFilterIndex = currentFilterIndex >= 0 ? currentFilterIndex : 0
      this.setData({
        profiles,
        profileRows,
        profileCount: profiles.length,
        nameFilterOptions,
        nameFilterIndex,
        nameFilterValue: nameFilterOptions[nameFilterIndex].value,
        nameFilterLabel: nameFilterOptions[nameFilterIndex].label,
      }, () => {
        if (this.scanSession) this.refreshDeviceRows(this.scanSession)
      })
    } catch (error) {
      wx.showModal({
        title: '读取设备配置失败',
        content: (error as Error).message,
        showCancel: false,
      })
    }
  },

  onExportProfile(e: WechatMiniprogram.BaseEvent) {
    const profileId = e.currentTarget.dataset.id as string
    try {
      const profile = deviceProfileStore.get(profileId)
      if (!profile) throw new Error('设备配置不存在')
      const text = deviceProfileStore.exportText(profileId)
      const safeName = profile.name.replace(/[\\/:*?"<>|]/g, '_')
      const filePath = wx.env.USER_DATA_PATH + '/yq-device-config-' + profile.id + '.json'
      shareTextFileFromTap({
        filePath,
        fileName: safeName + '.json',
        data: text,
        success: () => wx.showToast({ title: '已打开分享面板', icon: 'success' }),
        fail: error => wx.showToast({ title: error.errMsg || '分享失败', icon: 'none' }),
      })
    } catch (error) {
      wx.showModal({ title: '导出设备配置失败', content: (error as Error).message, showCancel: false })
    }
  },

  async onScanAction() {
    if (this.data.inspecting || this.data.stopping) return
    if (this.activeProfileId && !deviceProfileRuntimeSession.currentProfileId) {
      await deviceProfileRuntimeSession.disconnectProfile(this.activeProfileId, 'user')
      this.activeProfileId = ''
    }
    if (deviceProfileRuntimeSession.currentProfileId) {
      wx.showToast({ title: '请先断开当前设备，再扫描其他设备', icon: 'none' })
      return
    }
    if (!this.data.scanning) {
      await this.startScan()
      return
    }
    await this.stopScan()
  },

  async startScan() {
    const operationId = ++this.operationId
    this.scanSession?.destroy()
    this.scanSession = null
    this.selectedScanDevice = null

    const session = new ScanSession()
    this.scanSession = session
    session.onDeviceFound = () => {
      if (this.scanSession === session) this.refreshDeviceRows(session)
    }
    session.onStateChange = state => {
      if (this.scanSession === session) {
        this.setData({ scanning: state === 'scanning', stopping: false })
      }
    }

    this.setData({
      devices: [],
      scanning: true,
      stopping: false,
      showDeviceList: true,
      selectedDevice: null,
      selectedMatchReason: '',
      selectedMatchLabel: '',
      profileOptions: [],
      selectedProfileId: '',
      selectedProfileStatus: '',
      inspectionStatus: '',
      inspectionStatusText: '',
      inspectionReason: '',
      connectionProgressText: '',
      selectedVariantId: '',
      inventorySummary: '',
      gattDiagnosisSummary: '',
      showGattDetails: false,
      inventoryDetailSummary: [],
      inventoryDiagnosticSummary: [],
      endpointSummary: [],
      firmwareFailureSummary: '',
      lastRxHex: '',
    })

    try {
      await session.start({ timeout: 20, throttleMs: 250 })
      if (operationId !== this.operationId) {
        session.destroy()
        return
      }
    } catch (error) {
      if (this.scanSession === session) {
        this.setData({ scanning: false })
        wx.showModal({ title: '无法扫描设备', content: (error as Error).message, showCancel: false })
      }
    }
  },

  async stopScan() {
    const session = this.scanSession
    if (!session) {
      this.setData({ scanning: false })
      return
    }
    session.onDeviceFound = null
    this.setData({ stopping: true })
    try {
      const stopped = await session.stop()
      if (!stopped) throw new Error('系统未能确认停止蓝牙扫描，请稍后重试')
      this.refreshDeviceRows(session)
    } catch (error) {
      wx.showModal({ title: '停止扫描失败', content: (error as Error).message, showCancel: false })
    } finally {
      if (this.scanSession === session) {
        this.setData({ scanning: session.state === 'scanning', stopping: false })
      }
    }
  },

  onNameFilterChange(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const index = Number(e.detail.value)
    const option = this.data.nameFilterOptions[index]
    if (!option) return
    this.setData({
      nameFilterIndex: index,
      nameFilterValue: option.value,
      nameFilterLabel: option.label,
    }, () => {
      if (this.scanSession) this.refreshDeviceRows(this.scanSession)
    })
  },

  onToggleDeviceList() {
    const showDeviceList = !this.data.showDeviceList
    this.setData({ showDeviceList }, () => {
      wx.pageScrollTo({
        selector: showDeviceList || !this.data.selectedDevice
          ? '#scan-device-section'
          : '#selected-device-section',
        duration: 220,
      })
    })
  },

  onReselectDevice() {
    if (this.data.inspecting || this.data.scanning || this.data.stopping) return
    if (deviceProfileRuntimeSession.currentProfileId) {
      wx.showToast({ title: '请先断开当前设备，再选择其他设备', icon: 'none' })
      return
    }
    this.selectedScanDevice = null
    this.setData({
      showDeviceList: true,
      selectedDevice: null,
      selectedMatchReason: '',
      selectedMatchLabel: '',
      profileOptions: [],
      profileIndex: 0,
      selectedProfileId: '',
      selectedProfileStatus: '',
      inspectionStatus: '',
      inspectionStatusText: '',
      inspectionReason: '',
      connectionProgressText: '',
      selectedVariantId: '',
      inventorySummary: '',
      gattDiagnosisSummary: '',
      showGattDetails: false,
      inventoryDetailSummary: [],
      inventoryDiagnosticSummary: [],
      endpointSummary: [],
      firmwareFailureSummary: '',
      runtimeMessage: '',
      lastRxHex: '',
    }, () => {
      wx.pageScrollTo({ selector: '#scan-device-section', duration: 220 })
    })
  },

  onToggleGattDetails() {
    this.setData({ showGattDetails: !this.data.showGattDetails })
  },

  onCopyGattDiagnostics() {
    const selected = this.data.selectedDevice
    const lines = [
      'YQ Smart BLE GATT 诊断',
      '设备：' + (selected?.name || '-'),
      'Device ID：' + (selected?.deviceId || '-'),
      '配置：' + (this.data.profiles.find(item => item.id === this.data.selectedProfileId)?.name || '-'),
      '检查状态：' + (this.data.inspectionStatusText || '-'),
      '诊断结论：' + (this.data.gattDiagnosisSummary || this.data.inspectionReason || '-'),
      'Inventory：' + (this.data.inventorySummary || '-'),
      '',
      '实际 GATT 清单',
      ...this.data.inventoryDetailSummary,
      '',
      '端点匹配详情',
      ...this.data.endpointSummary,
      '',
      'GATT 发现诊断',
      ...this.data.inventoryDiagnosticSummary,
      '',
      '固件版本读取诊断',
      this.data.firmwareFailureSummary || '-',
    ]
    wx.setClipboardData({
      data: lines.join('\n'),
      success: () => wx.showToast({ title: '诊断信息已复制', icon: 'success' }),
    })
  },

  refreshDeviceRows(session: ScanSession) {
    const profiles = this.data.profiles
    // BLE 广播未携带本地名称的设备不展示，避免用「未命名设备」填满列表。
    // 设备仍保留在底层扫描缓存中，但不进入可点击的设备候选列表。
    const devices: DeviceRow[] = session.getDevices().flatMap(device => {
      const name = (device.localName || device.name || '').trim()
      if (!name) return []
      const selectedFilter = this.data.nameFilterOptions.find(item => item.value === this.data.nameFilterValue)
      if (selectedFilter?.type === 'exact' && name !== selectedFilter.value.slice(6)) return []
      if (selectedFilter?.type === 'prefix' && !name.startsWith(selectedFilter.value.slice(7))) return []

      const selection = matchProfilesForAdvertisement(profiles, device)
      const selectedProfile = selection.selectedProfileId
        ? profiles.find(profile => profile.id === selection.selectedProfileId)
        : undefined
      const targetCandidate = this.targetProfileId
        ? selection.candidates.find(item => item.profileId === this.targetProfileId)
        : undefined
      const targetCandidateLabel = targetCandidateStatusLabel(targetCandidate?.status)
      const matched = selection.candidates.filter(item => item.status === 'matched')
      const profileLabel = selectedProfile
        ? selectedProfile.name
        : matched.length > 1
          ? matched.length + ' 个配置'
          : selection.status === 'manual-selection-required'
            ? '待手动选择'
            : '未确定'
      return [{
        deviceId: device.deviceId,
        name,
        RSSI: device.RSSI,
        matchStatus: selection.status,
        // Never hide a definite advertisement mismatch behind the imported-profile shortcut.
        matchLabel: this.targetProfileId ? targetCandidateLabel : matchStatusLabel(selection.status),
        profileLabel: this.targetProfileId
          ? targetCandidateProfileLabel(
            profiles.find(profile => profile.id === this.targetProfileId)?.name || '已导入配置',
            targetCandidate?.status,
          )
          : profileLabel,
      }]
    })
    this.setData({ devices })
  },

  async onSelectDevice(e: WechatMiniprogram.BaseEvent) {
    if (this.data.inspecting) return
    if (this.data.scanning || this.data.stopping) {
      await this.stopScan()
      if (this.data.scanning || this.data.stopping) return
    }

    const deviceId = e.currentTarget.dataset.id as string
    const device = this.scanSession?.getDevices().find(item => item.deviceId === deviceId)
    if (!device) {
      wx.showToast({ title: '扫描结果已失效，请重新扫描', icon: 'none' })
      return
    }
    const deviceName = (device.localName || device.name || '').trim()
    if (!deviceName) {
      wx.showToast({ title: '该设备未广播名称，已从候选列表隐藏', icon: 'none' })
      return
    }

    const selection = matchProfilesForAdvertisement(this.data.profiles, device)
    const allowed = selection.candidates.filter(item =>
      item.status === 'matched' ||
      item.status === 'insufficient-evidence' ||
      item.status === 'manual-selection-required',
    )
    const options: ProfileOption[] = allowed.map(item => ({
      id: item.profileId,
      label: item.profileName + '（' + candidateStatusLabel(item.status) + '）',
      status: item.status,
    }))
    const targetCandidate = this.targetProfileId
      ? selection.candidates.find(item => item.profileId === this.targetProfileId)
      : undefined
    if (this.targetProfileId && (!targetCandidate || targetCandidate.status === 'not-matched' || targetCandidate.status === 'invalid-profile')) {
      this.selectedScanDevice = device
      wx.showModal({
        title: '设备不匹配',
        content: '当前设备与刚导入配置中的明确身份规则不匹配。请确认设备型号，或重新导入正确配置。',
        showCancel: false,
      })
      return
    }
    const autoId = this.targetProfileId || selection.selectedProfileId
    const selectedIndex = Math.max(0, options.findIndex(item => item.id === autoId))
    const selectedOption = options[selectedIndex]

    this.selectedScanDevice = device
    this.setData({
      showDeviceList: false,
      selectedDevice: {
        deviceId,
        name: deviceName,
        RSSI: device.RSSI,
        matchStatus: selection.status,
        matchLabel: matchStatusLabel(selection.status),
        profileLabel: selectedOption?.label || '无可用 Profile',
      },
      selectedMatchReason: this.targetProfileId
        ? '当前配置尚无足够的广播身份信息，将通过实际 GATT 服务和特征完成验证'
        : selection.reason,
      selectedMatchLabel: this.targetProfileId && selectedOption
        ? '配置已选择，待 GATT 验证'
        : matchStatusLabel(selection.status),
      profileOptions: options,
      profileIndex: selectedIndex,
      selectedProfileId: selectedOption?.id || '',
      selectedProfileStatus: selectedOption ? candidateStatusLabel(selectedOption.status) : '',
      inspectionStatus: '',
      inspectionStatusText: '',
      inspectionReason: '',
      connectionProgressText: '',
      selectedVariantId: '',
      inventorySummary: '',
      gattDiagnosisSummary: '',
      showGattDetails: false,
      inventoryDetailSummary: [],
      inventoryDiagnosticSummary: [],
      endpointSummary: [],
      firmwareFailureSummary: '',
    }, () => {
      wx.pageScrollTo({ selector: '#selected-device-section', duration: 260 })
      // The user already selected the imported config before scanning; one device tap
      // is enough to begin GATT validation when no explicit identity rule contradicts it.
      if (selectedOption && (this.targetProfileId || selection.status === 'auto-selected')) {
        this.onInspectAndConnect()
      }
    })

    if (options.length === 0) {
      wx.showToast({ title: '没有可用于该设备的配置，请返回新建设备导入配置', icon: 'none' })
    }
  },

  onProfilePickerChange(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const index = Number(e.detail.value)
    const option = this.data.profileOptions[index]
    if (!option) return
    this.setData({
      profileIndex: index,
      selectedProfileId: option.id,
      selectedProfileStatus: candidateStatusLabel(option.status),
      selectedDevice: this.data.selectedDevice
        ? { ...this.data.selectedDevice, profileLabel: option.label }
        : null,
      inspectionStatus: '',
      inspectionStatusText: '',
      inspectionReason: '',
      gattDiagnosisSummary: '',
      showGattDetails: false,
      connectionProgressText: '',
      selectedVariantId: '',
      inventorySummary: '',
      inventoryDetailSummary: [],
      inventoryDiagnosticSummary: [],
      endpointSummary: [],
      firmwareFailureSummary: '',
      selectedMatchLabel: matchStatusLabel(this.data.selectedDevice?.matchStatus || 'manual-selection-required'),
      selectedMatchReason: '配置已切换，需要重新验证设备 GATT 服务和特征。',
    })
  },

  async onInspectAndConnect() {
    if (this.data.inspecting || this.data.scanning || this.data.stopping) return
    const device = this.selectedScanDevice
    const profileId = this.data.selectedProfileId
    const option = this.data.profileOptions.find(item => item.id === profileId)
    if (!device || !profileId || !option) {
      wx.showToast({ title: '请先选择设备配置', icon: 'none' })
      return
    }
    if (option.status === 'not-matched' || option.status === 'invalid-profile') {
      wx.showToast({ title: '所选配置与设备不匹配或配置无效', icon: 'none' })
      return
    }

    const profile = deviceProfileStore.get(profileId)
    if (!profile) {
      wx.showToast({ title: '设备配置不存在，请刷新配置列表', icon: 'none' })
      return
    }

    const currentOwner = customGattSession.currentCardId
    const currentState = customGattSession.currentState
    const currentV5ProfileId = deviceProfileRuntimeSession.currentProfileId
    const sessionActive = Boolean(currentOwner && (
      currentState === 'connecting' || currentState === 'discovering' || currentState === 'ready'
    ))
    if (sessionActive) {
      if (currentV5ProfileId === profileId &&
        deviceProfileRuntimeSession.currentDeviceId === device.deviceId) {
        if (this.returnToControl) this.handoffToControl()
        else wx.showToast({ title: '当前设备已连接', icon: 'none' })
        return
      }
      const confirm = await wx.showModal({
        title: '切换 GATT 会话',
        content: '当前 GATT 会话（' + currentOwner + '）将被断开，再检查并连接所选设备。是否继续？',
        confirmText: '断开并继续',
        cancelText: '取消',
      })
      if (!confirm.confirm) return
    }

    if (currentOwner) {
      const profileToRelease = currentV5ProfileId || this.activeProfileId
      const released = profileToRelease
        ? await deviceProfileRuntimeSession.disconnectProfile(profileToRelease, 'switch')
        : false
      if (!released) await customGattSession.disconnect('switch')
      if (this.activeProfileId === profileToRelease) this.activeProfileId = ''
    }

    const operationId = ++this.operationId
    this.setData({
      inspecting: true,
      inspectionStatus: 'inspecting',
      inspectionStatusText: '正在检查设备',
      inspectionReason: '正在建立临时连接，读取设备服务和特征…',
      connectionProgressText: '第 1 步 / 3：正在连接设备并读取 GATT 服务…',
      selectedVariantId: '',
      inventorySummary: '',
      gattDiagnosisSummary: '',
      showGattDetails: false,
      inventoryDetailSummary: [],
      inventoryDiagnosticSummary: [],
      endpointSummary: [],
      firmwareFailureSummary: '',
    })

    let inspectionCompleted = false
    try {
      const inspection = await this.bindingEngine.inspectDevice(profile, device.deviceId)
      inspectionCompleted = true
      if (operationId !== this.operationId) return
      const diagnosis = inspection.endpointResolution
        ? buildGattDiagnosisSummary(inspection.inventory, inspection.endpointResolution)
        : inspection.reason
      const matched = inspection.status === 'ready'
      this.setData({
        inspectionStatus: inspection.status,
        inspectionStatusText: matched
          ? 'GATT 匹配成功'
          : inspection.status === 'endpoints-unresolved'
            ? '设备与配置不匹配'
            : inspectionStatusLabel(inspection.status),
        inspectionReason: inspection.reason,
        gattDiagnosisSummary: diagnosis,
        selectedMatchLabel: matched
          ? 'GATT 匹配成功'
          : inspection.status === 'endpoints-unresolved'
            ? 'GATT 不匹配'
            : '设备版本待确认',
        selectedMatchReason: matched ? '设备服务、特征和通信属性均符合配置' : diagnosis,
        connectionProgressText: matched
          ? '第 2 步 / 3：GATT 匹配成功，正在建立正式连接…'
          : '第 2 步 / 3：GATT 验证未通过，请重新选择符合配置的设备。',
        selectedVariantId: inspection.selectedVariantId || '',
        inventorySummary: 'Service ' + inspection.inventory.serviceCount + ' 个 · Characteristic ' +
          inspection.inventory.characteristicCount + ' 个 · ' + inspection.inventory.status,
        inventoryDetailSummary: formatGattInventoryDetails(inspection.inventory),
        inventoryDiagnosticSummary: formatGattInventoryDiagnostics(inspection.inventory),
        endpointSummary: formatGattEndpointSummary(inspection.endpointResolution),
        showGattDetails: false,
        firmwareFailureSummary: inspection.firmwareReadFailures.length
          ? inspection.firmwareReadFailures.map(item => item.reason + '：' + item.message).join('\n')
          : '',
      }, () => {
        if (!matched) wx.pageScrollTo({ selector: '#inspection-result-section', duration: 260 })
      })

      if (!matched) return

      this.activeProfileId = profile.id
      await deviceProfileRuntimeSession.connect(inspection, device.localName || device.name || profile.name)
      if (operationId !== this.operationId) return
      try {
        deviceProfileBindingStore.save({
          profileId: profile.id,
          deviceId: device.deviceId,
          deviceName: device.localName || device.name || profile.name,
          advertisedServiceUuids: device.advertisServiceUUIDs || [],
          boundAt: Date.now(),
          lastConnectedAt: Date.now(),
        })
      } catch (storageError) {
        wx.showModal({
          title: '设备已连接，但绑定记录保存失败',
          content: (storageError as Error).message + '。下次进入时可能需要重新扫描绑定。',
          showCancel: false,
        })
      }
      this.setData({
        runtimeState: deviceProfileRuntimeSession.currentState,
        runtimeStateText: '已连接',
        runtimeMessage: '正式 GATT Session 已就绪',
        connectionProgressText: '第 3 步 / 3：连接成功，正在打开控制界面…',
        showDisconnect: true,
      })
      wx.showToast({ title: '设备连接成功', icon: 'success' })
      if (this.returnToControl) {
        this.handoffToControl()
      } else {
        wx.navigateTo({
          url: '/subpkg-custom/pages/control/index?profileId=' + encodeURIComponent(profile.id),
          fail: error => wx.showModal({
            title: '已连接，但无法打开控制界面',
            content: error.errMsg || '请返回设备配置页面重新连接',
            showCancel: false,
          }),
        })
      }
    } catch (error) {
      if (operationId === this.operationId) {
        this.activeProfileId = ''
        const errorMessage = (error as Error).message || String(error)
        this.setData({
          inspectionStatus: inspectionCompleted ? this.data.inspectionStatus : 'connection-failed',
          inspectionStatusText: inspectionCompleted ? this.data.inspectionStatusText : '连接失败',
          gattDiagnosisSummary: inspectionCompleted
            ? this.data.gattDiagnosisSummary
            : '无法建立临时 BLE 连接，尚未读取 GATT 服务：' + errorMessage,
          selectedMatchLabel: inspectionCompleted ? this.data.selectedMatchLabel : '连接失败',
          selectedMatchReason: inspectionCompleted ? this.data.selectedMatchReason : errorMessage,
          runtimeState: deviceProfileRuntimeSession.currentState,
          runtimeStateText: runtimeStateLabel(deviceProfileRuntimeSession.currentState),
          runtimeMessage: errorMessage,
          connectionProgressText: '连接失败：' + errorMessage,
          showDisconnect: false,
        }, () => {
          if (!inspectionCompleted) wx.pageScrollTo({ selector: '#inspection-result-section', duration: 260 })
        })
        wx.showModal({ title: '设备检查 / 连接失败', content: (error as Error).message, showCancel: false })
      }
    } finally {
      if (operationId === this.operationId) this.setData({ inspecting: false })
    }
  },

  handoffToControl() {
    const profileId = this.targetProfileId || this.data.selectedProfileId
    if (!profileId) return
    const url = '/subpkg-custom/pages/control/index?profileId=' + encodeURIComponent(profileId)
    // The existing control page resumes ownership of the live V5 session.
    // Clear this scanner page's cleanup ownership before it is unloaded.
    this.activeProfileId = ''
    wx.navigateBack({
      delta: 1,
      fail: () => wx.redirectTo({
        url,
        fail: error => wx.showModal({
          title: '已连接，但无法返回控制界面',
          content: error.errMsg || '请重新打开设备控制台',
          showCancel: false,
        }),
      }),
    })
  },

  async onDisconnect() {
    const profileId = this.activeProfileId || this.data.selectedProfileId
    if (!profileId) return
    try {
      await deviceProfileRuntimeSession.disconnectProfile(profileId, 'user')
    } catch (error) {
      wx.showToast({ title: (error as Error).message, icon: 'none' })
    } finally {
      this.activeProfileId = ''
      this.setData({
        runtimeState: deviceProfileRuntimeSession.currentState,
        runtimeStateText: runtimeStateLabel(deviceProfileRuntimeSession.currentState),
        runtimeMessage: '设备已断开',
        connectionProgressText: '设备已断开，可以重新扫描连接。',
        showDisconnect: false,
      })
    }
  },

  onHide() {
    if (this.data.scanning || this.data.stopping) this.stopScan()
  },

  onUnload() {
    this.operationId += 1
    this.scanSession?.destroy()
    this.scanSession = null
    this.bindingEngine.cancel().catch(() => { /* 离页时仅释放临时检查连接 */ })
    this.removeRuntimeState?.()
    this.removeRuntimeReceive?.()
    this.removeRuntimeState = null
    this.removeRuntimeReceive = null
    const profileId = this.activeProfileId
    this.activeProfileId = ''
    if (profileId) {
      deviceProfileRuntimeSession.disconnectProfile(profileId, 'pageUnload').catch(() => {
        /* 离页时不阻塞页面销毁 */
      })
    }
  },
})
