/**
 * @file subpkg-custom/pages/device-bind/index.ts
 * @brief 扫描设备、发现 GATT 并选择通信端点
 * @date 2026-07-14
 */

import { BleConnector } from '../../../common/ble/ble-connector'
import type { BLEService } from '../../../common/ble/ble-connector'
import type { ScanDevice } from '../../../common/ble/ble-scanner'
import { ScanSession } from '../../../common/framework/scan-session'
import { safeNavigateBack } from '../../../common/utils/nav'
import type { CustomBleCard, EndpointCapability, GattEndpoint } from '../../../common/framework/custom-card-types'
import { customCardStore } from '../../../common/framework/custom-card-store'

interface CharacteristicOption {
  label: string
  serviceUuid: string
  characteristicUuid: string
  capabilities: EndpointCapability[]
}

function buildCharacteristicOptions(services: BLEService[]): CharacteristicOption[] {
  const result: CharacteristicOption[] = []
  for (const service of services) {
    for (const characteristic of service.characteristics) {
      const capabilities: EndpointCapability[] = []
      if (characteristic.properties.read) capabilities.push('read')
      if (characteristic.properties.write || characteristic.properties.writeDefault) capabilities.push('write')
      if (characteristic.properties.writeNoResponse) capabilities.push('writeNoResponse')
      if (characteristic.properties.notify) capabilities.push('notify')
      if (characteristic.properties.indicate) capabilities.push('indicate')
      result.push({
        label: `${characteristic.uuid.slice(0, 8)} [${capabilities.join('/')}]`,
        serviceUuid: service.uuid,
        characteristicUuid: characteristic.uuid,
        capabilities,
      })
    }
  }
  return result
}

function toEndpoint(option: CharacteristicOption, expected: EndpointCapability): GattEndpoint {
  return {
    serviceUuid: option.serviceUuid,
    characteristicUuid: option.characteristicUuid,
    expected,
  }
}

function getNamedDevices(devices: ScanDevice[]): ScanDevice[] {
  return devices.flatMap(device => {
    const localName = device.localName.trim()
    const name = device.name.trim()
    return localName || name ? [{ ...device, localName, name }] : []
  })
}

Page({
  data: {
    card: null as CustomBleCard | null,
    devices: [] as ScanDevice[],
    scanning: false,
    stopping: false,
    connecting: false,
    selectedDevice: null as ScanDevice | null,
    gattReady: false,
    writeOptions: [] as CharacteristicOption[],
    rxOptions: [] as CharacteristicOption[],
    readOptions: [] as CharacteristicOption[],
    writeIndex: 0,
    rxIndex: 0,
    readIndex: 0,
    useRx: true,
    useRead: false,
    saving: false,
  },

  scanSession: null as ScanSession | null,
  connector: null as BleConnector | null,
  operationId: 0,

  onLoad(options: Record<string, string>) {
    if (options.draft === '1') {
      this.getOpenerEventChannel().once('draft', (card: CustomBleCard) => {
        this.setData({ card })
        this.startScan()
      })
      return
    }
    try {
      const card = customCardStore.get(options.cardId || '')
      if (!card) throw new Error('卡片不存在')
      this.setData({ card })
    } catch (error) {
      wx.showModal({
        title: '无法读取卡片',
        content: (error as Error).message,
        showCancel: false,
        success: () => safeNavigateBack(),
      })
      return
    }
    this.startScan()
  },

  async startScan() {
    const operationId = ++this.operationId
    this.scanSession?.destroy()
    this.scanSession = null
    const previousConnector = this.connector
    this.connector = null
    if (previousConnector) await previousConnector.disconnect()
    if (operationId !== this.operationId) return

    const session = new ScanSession()
    this.scanSession = session
    session.onDeviceFound = () => {
      if (this.scanSession === session) this.setData({ devices: getNamedDevices(session.getDevices()) })
    }
    session.onStateChange = state => {
      if (this.scanSession === session) this.setData({ scanning: state === 'scanning' })
    }
    this.setData({
      devices: [],
      scanning: true,
      stopping: false,
      connecting: false,
      selectedDevice: null,
      gattReady: false,
      writeOptions: [],
      rxOptions: [],
      readOptions: [],
      writeIndex: 0,
      rxIndex: 0,
      readIndex: 0,
      useRx: true,
      useRead: false,
    })
    try { await session.start({ timeout: 15, throttleMs: 250 }) }
    catch (e) {
      if (this.scanSession === session) {
        wx.showModal({ title: '无法扫描', content: (e as Error).message, showCancel: false })
      }
    }
  },

  async onScanAction() {
    if (this.data.connecting || this.data.saving || this.data.stopping) return
    if (!this.data.scanning) {
      await this.startScan()
      return
    }
    const session = this.scanSession
    if (!session) {
      this.setData({ scanning: false })
      return
    }
    session.onDeviceFound = null
    this.setData({ stopping: true })
    try {
      const stopped = await session.stop()
      if (!stopped) throw new Error('系统未能停止蓝牙扫描，请稍后重试。')
    } catch (error) {
      wx.showModal({ title: '停止扫描失败', content: (error as Error).message, showCancel: false })
    } finally {
      if (this.scanSession === session) {
        this.setData({ scanning: session.state === 'scanning', stopping: false })
      }
    }
  },

  async onSelectDevice(e: WechatMiniprogram.BaseEvent) {
    const device = this.data.devices.find(item => item.deviceId === e.currentTarget.dataset.id)
    if (!device || this.data.connecting) return
    if (this.data.scanning || this.data.stopping) {
      wx.showToast({ title: '请先停止扫描，再选择设备', icon: 'none' })
      return
    }
    const operationId = ++this.operationId
    this.scanSession?.destroy()
    this.scanSession = null
    this.setData({ connecting: true, scanning: false, selectedDevice: device, gattReady: false })
    const connector = new BleConnector()
    this.connector = connector
    try {
      await connector.connect(device.deviceId)
      if (!this.isOperationActive(operationId, connector)) { await connector.disconnect(); return }
      const services = await connector.discoverAllServices()
      if (!this.isOperationActive(operationId, connector)) { await connector.disconnect(); return }
      const options = buildCharacteristicOptions(services)
      const writeOptions = options.filter(item => item.capabilities.includes('write') || item.capabilities.includes('writeNoResponse'))
      const rxOptions = options.filter(item => item.capabilities.includes('notify') || item.capabilities.includes('indicate'))
      const readOptions = options.filter(item => item.capabilities.includes('read'))
      if (writeOptions.length === 0) throw new Error('该设备没有可写特征')
      this.setData({
        gattReady: true,
        writeOptions,
        rxOptions,
        readOptions,
        writeIndex: 0,
        rxIndex: 0,
        readIndex: 0,
        useRx: rxOptions.length > 0,
        useRead: false,
        connecting: false,
      })
    } catch (error) {
      await connector.disconnect()
      if (this.connector === connector) {
        this.connector = null
        this.setData({ connecting: false })
        wx.showModal({ title: '连接失败', content: (error as Error).message, showCancel: false })
      }
    }
  },

  onPickerChange(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const field = e.currentTarget.dataset.field as string
    this.setData({ [field]: Number(e.detail.value) })
  },

  onEndpointSwitch(e: WechatMiniprogram.CustomEvent<{ value: boolean }>) {
    const field = e.currentTarget.dataset.field as 'useRx' | 'useRead'
    this.setData({ [field]: e.detail.value })
  },

  async onConfirmBind() {
    if (this.data.saving) return
    const { card, selectedDevice, writeOptions, rxOptions, readOptions } = this.data
    if (!card || !selectedDevice || writeOptions.length === 0) return
    const writeOption = writeOptions[this.data.writeIndex]
    if (!writeOption) {
      wx.showModal({ title: '绑定失败', content: '写入特征选择已失效，请重新选择设备。', showCancel: false })
      return
    }
    const writeExpected: EndpointCapability = writeOption.capabilities.includes('write') ? 'write' : 'writeNoResponse'
    const rxOption = rxOptions[this.data.rxIndex]
    const readOption = readOptions[this.data.readIndex]
    const connector = this.connector
    const operationId = ++this.operationId
    let savedCard: CustomBleCard | null = null
    this.setData({ saving: true })
    try {
      savedCard = customCardStore.save({
        ...card,
        status: 'draft',
        device: {
          deviceId: selectedDevice.deviceId,
          name: selectedDevice.localName || selectedDevice.name || '未命名设备',
          advertisedServiceUuids: selectedDevice.advertisServiceUUIDs,
          lastSeenAt: Date.now(),
        },
        gatt: {
          ...card.gatt,
          write: toEndpoint(writeOption, writeExpected),
          rx: this.data.useRx && rxOption ? toEndpoint(rxOption, rxOption.capabilities.includes('notify') ? 'notify' : 'indicate') : undefined,
          read: this.data.useRead && readOption ? toEndpoint(readOption, 'read') : undefined,
        },
      })
    } catch (error) {
      wx.showModal({ title: '保存绑定失败', content: (error as Error).message, showCancel: false })
    } finally {
      await connector?.disconnect()
      if (this.connector === connector) this.connector = null
      if (operationId === this.operationId) this.setData({ saving: false })
    }
    if (savedCard && operationId === this.operationId) {
      this.setData({ card: savedCard })
      this.getOpenerEventChannel().emit('bound', savedCard)
      wx.showToast({ title: '绑定成功', icon: 'success' })
      setTimeout(() => safeNavigateBack(), 500)
    }
  },

  isOperationActive(operationId: number, connector: BleConnector): boolean {
    return operationId === this.operationId && this.connector === connector
  },

  cleanup() {
    this.operationId += 1
    this.scanSession?.destroy()
    this.scanSession = null
    this.connector?.disconnect().catch(() => { /* 离页时仅做资源回收 */ })
    this.connector = null
    this.setData({ scanning: false, stopping: false, connecting: false, gattReady: false, saving: false })
  },

  onHide() { this.cleanup() },
  onUnload() { this.cleanup() },
})
