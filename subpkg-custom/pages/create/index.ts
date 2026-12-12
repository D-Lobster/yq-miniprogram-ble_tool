/**
 * @file subpkg-custom/pages/create/index.ts
 * @brief Unified BLE device configuration creation and import entry.
 */

import { profileToEditorCard } from '../../profile-editor'
import type { DeviceProfileControlPanel } from '../../../common/framework/device-profile-types'
import { validateDeviceProfile } from '../../../common/framework/device-profile-types'
import { countRenderableControls } from '../../../common/framework/custom-card-types'
import type { DeviceProfileV5 } from '../../../common/framework/device-profile-types'
import { DEVICE_TEMPLATES } from '../../device-templates'
import { deviceProfileStore } from '../../../common/framework/device-profile-store'
import { MAX_SMART_DEVICE_CONFIG_TEXT_LENGTH, parseSmartDeviceConfigText } from '../../../common/framework/smart-device-config-transfer'
import { DEVICE_CONFIG_RULES_TEXT } from '../../../common/framework/device-config-rules'
import { shareTextFileFromTap } from '../../../common/framework/share-file'

type InputEvent = WechatMiniprogram.CustomEvent<{ value: string }>

function navigateToDeviceConfig(profileId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    // 导入页是一次性流程页：用 redirectTo 替换当前页，避免页面栈已满时
    // navigateTo 静默失败；返回扫描页时也能直接回到首页，而不是回到导入表单。
    wx.redirectTo({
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
    specExpanded: false,
    importExpanded: false,
    importConfigText: '',
    importing: false,
    previewProfile: null as DeviceProfileV5 | null,
    previewGattCount: 0,
    previewControlCount: 0,
    previewTemplateText: '标准控制页',
  },

  previewRevision: 0,

  onCreateBlank() {
    wx.showActionSheet({
      itemList: ['空白配置', ...DEVICE_TEMPLATES.map(template => template.name)],
      success: ({ tapIndex }) => {
        const template = DEVICE_TEMPLATES[tapIndex - 1]
        wx.navigateTo({
          url: '/subpkg-custom/pages/editor/index?' + (template ? 'template=' + template.id : 'new=1&showGuide=1'),
          fail: error => wx.showModal({
            title: '无法打开编辑器', content: error.errMsg || '请稍后重试', showCancel: false,
          }),
        })
      },
    })
  },

  onToggleSpec() {
    this.setData({
      specExpanded: !this.data.specExpanded,
      importExpanded: false,
    })
  },

  onToggleImport() {
    this.setData({
      importExpanded: !this.data.importExpanded,
      specExpanded: false,
    })
  },

  onImportConfigInput(e: InputEvent) {
    // A preview is valid only for the exact text/file revision that produced it.
    this.previewRevision += 1
    this.setData({
      importConfigText: e.detail.value,
      previewProfile: null,
      previewGattCount: 0,
      previewControlCount: 0,
    })
  },

  previewConfigText(text: string, expectedRevision?: number) {
    if (this.data.importing) return
    const revision = expectedRevision === undefined
      ? ++this.previewRevision
      : expectedRevision
    if (revision !== this.previewRevision) return
    this.setData({
      importing: true,
      previewProfile: null,
      previewGattCount: 0,
      previewControlCount: 0,
    })
    try {
      const result = parseSmartDeviceConfigText(text)
      if (revision !== this.previewRevision) return
      this.setData({
        previewProfile: result.profile,
        previewGattCount: countGattCandidates(result.profile),
        previewControlCount: countRenderableControls(result.profile),
        previewTemplateText: result.profile.controlPanel?.ui?.template === 'sport-dashboard'
          ? '运动仪表盘'
          : '标准控制页',
        importing: false,
        importExpanded: false,
      }, () => wx.pageScrollTo({ selector: '.preview-card', duration: 180 }))
    } catch (error) {
      if (revision !== this.previewRevision) return
      this.setData({
        importing: false,
        previewProfile: null,
        previewGattCount: 0,
        previewControlCount: 0,
      })
      wx.showModal({
        title: '设备配置导入失败',
        content: (error as Error).message,
        showCancel: false,
      })
    }
  },

  onOpenPreview() {
    const profile = this.data.previewProfile
    if (!profile || this.data.importing) return
    wx.navigateTo({
      url: '/subpkg-custom/pages/control/index?preview=1',
      success: result => result.eventChannel.emit('offlinePanel', profileToEditorCard(profile)),
      fail: error => wx.showModal({ title: '无法打开预览', content: error.errMsg, showCancel: false }),
    })
  },

  onAdjustPreview() {
    const profile = this.data.previewProfile
    const revision = this.previewRevision
    if (!profile || !profile.controlPanel || this.data.importing) return
    const panel = profile.controlPanel
    wx.navigateTo({
      url: '/subpkg-custom/pages/designer/index',
      success: result => result.eventChannel.emit('panel', {
        controls: panel.controls, ui: panel.ui || { template: 'standard' }, color: panel.color || '#0EA5A0',
      }),
      events: {
        applyPanel: ({ controls, ui }: Pick<DeviceProfileControlPanel, 'controls' | 'ui'>) => {
          if (revision !== this.previewRevision || this.data.importing) return
          const updated = { ...profile, controlPanel: { ...panel, controls, ui } }
          const check = validateDeviceProfile(updated)
          if (!check.valid) {
            wx.showModal({ title: '无法应用调整', content: check.errors.join('；'), showCancel: false })
            return
          }
          const text = JSON.stringify(updated)
          if (text.length > MAX_SMART_DEVICE_CONFIG_TEXT_LENGTH) {
            wx.showToast({ title: '调整后配置过大', icon: 'none' })
            return
          }
          this.setData({ importConfigText: text })
          this.previewConfigText(text)
        },
      },
      fail: error => wx.showModal({ title: '无法打开编辑器', content: error.errMsg, showCancel: false }),
    })
  },

  onCancelImport() {
    this.previewRevision += 1
    this.setData({
      previewProfile: null,
      previewGattCount: 0,
      previewControlCount: 0,
      previewTemplateText: '标准控制页',
      importConfigText: '',
    })
  },

  async onConfirmImport() {
    const preview = this.data.previewProfile
    const revision = this.previewRevision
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

      if (revision !== this.previewRevision || this.data.previewProfile !== preview) {
        this.setData({ importing: false })
        return
      }

      const saved = deviceProfileStore.save(preview)
      this.previewRevision += 1
      this.setData({
        previewProfile: null,
        previewGattCount: 0,
        previewControlCount: 0,
        previewTemplateText: '标准控制页',
        importing: false,
        specExpanded: false,
        importExpanded: false,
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


  onExportConfigRules() {
    const filePath = wx.env.USER_DATA_PATH + '/YQ_BLE_Device_Config_Rules.txt'
    try {
      // 同步写入后立即分享，确保 shareFileMessage 仍处于本次用户点击手势中。
      shareTextFileFromTap({
        filePath,
        fileName: 'YQ_BLE_Device_Config_Rules.txt',
        data: DEVICE_CONFIG_RULES_TEXT,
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
    } catch (error) {
      wx.showModal({
        title: '生成配置规则失败',
        content: (error as Error).message || '请检查小程序存储空间',
        showCancel: false,
      })
    }
  },

  onChooseConfigFile() {
    const revision = ++this.previewRevision
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['json'],
      success: result => {
        if (revision !== this.previewRevision) return
        const file = result.tempFiles[0]
        if (!file) return
        wx.getFileSystemManager().readFile({
          filePath: file.path,
          encoding: 'utf8',
          success: data => {
            if (revision !== this.previewRevision) return
            const text = String(data.data)
            this.setData({ importConfigText: text })
            this.previewConfigText(text, revision)
          },
          fail: error => {
            if (revision !== this.previewRevision) return
            wx.showModal({
              title: '读取设备配置失败',
              content: error.errMsg,
              showCancel: false,
            })
          },
        })
      },
      fail: error => {
        if (revision === this.previewRevision && !error.errMsg?.toLowerCase().includes('cancel')) {
          wx.showToast({ title: error.errMsg || '选择文件失败', icon: 'none' })
        }
      },
    })
  },
})
