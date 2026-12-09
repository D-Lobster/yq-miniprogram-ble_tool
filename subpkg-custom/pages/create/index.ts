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
import { shareTextFileFromTap } from '../../../common/framework/share-file'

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

function countRenderableControls(profile: DeviceProfileV5): number {
  return (profile.controlPanel?.controls || []).filter(control =>
    control.type !== 'group' && control.type !== 'pairing',
  ).length
}

Page({
  data: {
    aiGuideExpanded: false,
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

  onToggleAiGuide() {
    this.setData({
      aiGuideExpanded: !this.data.aiGuideExpanded,
      importExpanded: false,
    })
  },

  onToggleImport() {
    this.setData({
      importExpanded: !this.data.importExpanded,
      aiGuideExpanded: false,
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
      })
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
        aiGuideExpanded: false,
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

  onCopyAiPrompt() {
    const prompt = '请先不要生成 JSON。请严格依据我提供的设备资料和《YQ Smart BLE Device Profile V5 · AI 配置生成规则》，整理设备身份依据、GATT Service/Characteristic/Properties、收发方向、协议帧结构、每条命令及响应、数据字段偏移/类型/大小端/倍率/单位，以及设备真实功能、用户最关心的状态、常用操作、可调参数和低频工具。UI 建议遵循 YQ 统一视觉基线：白色内容卡片、原始 YQ 测量青绿 #0EA5A0，不按设备类型随机换主题色；该颜色只用于小程序界面，不代表设备硬件颜色。为每个候选控件提出面向用户的中文名称、简短说明、建议分组和 UI 语义角色，并说明这些 UI 建议对应的资料依据；区分已确认与推断，不得把推断写成设备能力。每项协议结论注明资料页码、表号或抓包证据。列出缺失信息，并区分阻断配置生成和可留待真机验证的项目。不要猜测。'
    wx.setClipboardData({
      data: prompt,
      success: () => wx.showToast({ title: '资料核对提示词已复制', icon: 'success' }),
      fail: error => wx.showToast({ title: error.errMsg || '复制提示词失败', icon: 'none' }),
    })
  },

  onCopyGeneratePrompt() {
    const prompt = '请根据已核对的设备资料，严格按《YQ Smart BLE Device Profile V5 · AI 配置生成规则》及随附 V5 JSON Schema，生成一份完整、可导入的裸 Device Profile JSON。只输出 JSON，不要 Markdown 围栏，不要附加 JSON 外说明。必须包含 schemaVersion=5、controlPanel.protocol、controlPanel.controls 和 source.kind=ai-generated；controlPanel.color 必须固定为 #0EA5A0（原始 YQ 测量青绿，仅作为 YQ 小程序品牌强调色）。除准确的 BLE 协议配置外，必须认真设计每个控件的用户界面语义：根据真实设备功能、数据含义、单位、上报方式和操作频率设置简洁中文 label、必要的短 description、合理 order、ui.role、ui.group、ui.layout、ui.span 和 ui.emphasis；优先采用标准自适应页面，不要为了视觉效果虚构指标、功能或运动模板。数据指标区分关键读数、普通指标和状态；标准页面可通过 ui.span=2 + ui.layout=grid 突出关键读数，hero-metric 仅用于运动仪表盘；操作区分主要操作、快捷操作、模式和低频工具；参数控件归入设置。描述简洁，不重复协议说明。不得编造资料未确认的 UUID、Properties、命令、字段偏移、CRC、倍率或单位；UI 设计绝不能改变协议语义、命令和时序。若仍有阻断项，请只提出需要补充的问题，不要生成半成品。'
    wx.setClipboardData({
      data: prompt,
      success: () => wx.showToast({ title: 'V5 配置生成提示词已复制', icon: 'success' }),
      fail: error => wx.showToast({ title: error.errMsg || '复制提示词失败', icon: 'none' }),
    })
  },

  onExportAiRules() {
    const filePath = wx.env.USER_DATA_PATH + '/YQ_Smart_BLE_Device_Config_Rules.txt'
    try {
      // 同步写入后立即分享，确保 shareFileMessage 仍处于本次用户点击手势中。
      shareTextFileFromTap({
        filePath,
        fileName: 'YQ_Smart_BLE_Device_Config_Rules.txt',
        data: SMART_DEVICE_CONFIG_RULES_TEXT,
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
