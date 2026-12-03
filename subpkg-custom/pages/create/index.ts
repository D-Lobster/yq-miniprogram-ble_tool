/**
 * @file subpkg-custom/pages/create/index.ts
 * @brief Unified BLE device configuration creation and import entry.
 */

import type { CustomBleCard } from '../../../common/framework/custom-card-types'
import type { DeviceProfileV5 } from '../../../common/framework/device-profile-types'
import { customCardStore } from '../../../common/framework/custom-card-store'
import { deviceProfileStore } from '../../../common/framework/device-profile-store'
import { parseSmartDeviceConfigText } from '../../../common/framework/smart-device-config-transfer'
import { SMART_DEVICE_CONFIG_RULES_TEXT } from '../../../common/framework/smart-device-config-rules'

type InputEvent = WechatMiniprogram.CustomEvent<{ value: string }>

function navigateToEditor(cardId: string, showGuide = false): Promise<void> {
  return new Promise((resolve, reject) => {
    wx.navigateTo({
      url: '/subpkg-custom/pages/editor/index?cardId=' + encodeURIComponent(cardId) + (showGuide ? '&showGuide=1' : ''),
      success: () => resolve(),
      fail: reject,
    })
  })
}

function navigateToDeviceConfig(profileId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    wx.navigateTo({
      url: '/subpkg-custom/pages/device-profile/index?profileId=' + encodeURIComponent(profileId),
      success: () => resolve(),
      fail: reject,
    })
  })
}

function countGattCandidates(profile: DeviceProfileV5): number {
  return profile.variants.reduce((total, variant) =>
    total + variant.gatt.write.length + variant.gatt.rx.length + variant.gatt.read.length, 0)
}

Page({
  data: {
    aiImportExpanded: false,
    importConfigText: '',
    importing: false,
    previewProfile: null as DeviceProfileV5 | null,
    previewGattCount: 0,
    previewControlCount: 0,
    exportingRules: false,
  },

  onCreateBlank() {
    try {
      const card = customCardStore.create()
      navigateToEditor(card.id, true).catch(error => {
        wx.showModal({
          title: '无法打开编辑器',
          content: (error as Error).message || '请稍后重试',
          showCancel: false,
        })
      })
    } catch (error) {
      wx.showModal({
        title: '创建设备失败',
        content: (error as Error).message,
        showCancel: false,
      })
    }
  },

  onToggleAiImport() {
    this.setData({ aiImportExpanded: !this.data.aiImportExpanded })
  },

  onImportConfigInput(e: InputEvent) {
    this.setData({ importConfigText: e.detail.value })
  },

  previewConfigText(text: string) {
    if (this.data.importing) return
    this.setData({ importing: true })
    try {
      const result = parseSmartDeviceConfigText(text)
      this.setData({
        previewProfile: result.profile,
        previewGattCount: countGattCandidates(result.profile),
        previewControlCount: result.profile.controlPanel?.controls.length || 0,
        importing: false,
      })
    } catch (error) {
      this.setData({ importing: false })
      wx.showModal({
        title: '设备配置导入失败',
        content: (error as Error).message,
        showCancel: false,
      })
    }
  },

  onCancelImport() {
    this.setData({ previewProfile: null })
  },

  async onConfirmImport() {
    const preview = this.data.previewProfile
    if (!preview || this.data.importing) return
    this.setData({ importing: true })
    try {
      const existing = deviceProfileStore.get(preview.id)
      if (existing) {
        const result = await wx.showModal({
          title: '设备配置已存在',
          content: '「' + preview.name + '」已经导入，是否用当前文件更新原配置？',
          confirmText: '更新配置',
          cancelText: '保留原配置',
        })
        if (!result.confirm) {
          this.setData({ importing: false })
          return
        }
      }

      const saved = deviceProfileStore.save(preview)
      this.setData({
        previewProfile: null,
        importing: false,
        aiImportExpanded: false,
        importConfigText: '',
      })
      wx.showToast({ title: '设备配置已就绪', icon: 'success' })
      try {
        await navigateToDeviceConfig(saved.id)
      } catch (navigationError) {
        wx.showModal({
          title: '设备配置已保存',
          content: '配置已经保存。请返回首页，在设备配置中点击该设备开始扫描连接。' +
            ((navigationError as Error).message || ''),
          showCancel: false,
        })
      }
    } catch (error) {
      this.setData({ importing: false })
      wx.showModal({
        title: '保存设备配置失败',
        content: (error as Error).message,
        showCancel: false,
      })
    }
  },

  onImportConfigTap() {
    this.previewConfigText(this.data.importConfigText)
  },

  onExportAiRules() {
    if (this.data.exportingRules) return
    this.setData({ exportingRules: true })
    const filePath = wx.env.USER_DATA_PATH + '/YQ_Smart_BLE_Device_Config_Rules.txt'
    wx.showLoading({ title: '正在生成配置规则' })
    wx.getFileSystemManager().writeFile({
      filePath,
      data: SMART_DEVICE_CONFIG_RULES_TEXT,
      encoding: 'utf8',
      success: () => {
        wx.hideLoading()
        this.setData({ exportingRules: false })
        wx.shareFileMessage({
          filePath,
          fileName: 'YQ_Smart_BLE_Device_Config_Rules.txt',
          success: () => wx.showToast({ title: '配置规则已打开分享', icon: 'success' }),
          fail: error => {
            if (!error.errMsg?.toLowerCase().includes('cancel')) {
              wx.showModal({
                title: '分享配置规则失败',
                content: error.errMsg || '请稍后重试',
                showCancel: false,
              })
            }
          },
        })
      },
      fail: error => {
        wx.hideLoading()
        this.setData({ exportingRules: false })
        wx.showModal({
          title: '生成配置规则失败',
          content: error.errMsg || '请检查小程序存储空间',
          showCancel: false,
        })
      },
    })
  },

  onChooseConfigFile() {
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['json'],
      success: result => {
        const file = result.tempFiles[0]
        if (!file) return
        wx.getFileSystemManager().readFile({
          filePath: file.path,
          encoding: 'utf8',
          success: data => this.previewConfigText(String(data.data)),
          fail: error => wx.showModal({
            title: '读取设备配置失败',
            content: error.errMsg,
            showCancel: false,
          }),
        })
      },
      fail: error => {
        if (!error.errMsg?.toLowerCase().includes('cancel')) {
          wx.showToast({ title: error.errMsg || '选择文件失败', icon: 'none' })
        }
      },
    })
  },
})
