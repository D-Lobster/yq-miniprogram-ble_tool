/**
 * @file subpkg-custom/pages/create/index.ts
 * @brief 自定义 BLE 设备创建入口
 */

import { customCardStore } from '../../../common/framework/custom-card-store'
import { parseCardConfigText } from '../../../common/framework/card-config-transfer'
import { AI_CONFIG_RULES_TEXT } from '../../../common/framework/ai-config-rules'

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

Page({
  data: {
    aiImportExpanded: false,
    importConfigText: '',
    importing: false,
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

  importCardText(text: string) {
    if (this.data.importing) return
    this.setData({ importing: true })
    try {
      const config = parseCardConfigText(text)
      const card = customCardStore.importCard(config)
      this.setData({
        aiImportExpanded: false,
        importConfigText: '',
        importing: false,
      })
      wx.showModal({
        title: 'AI 配置导入成功',
        content: '已创建“' + card.name + '”。请检查配置并绑定实际设备。',
        success: result => {
          if (result.confirm) {
            navigateToEditor(card.id).catch(error => {
              wx.showToast({ title: (error as Error).message || '无法打开编辑器', icon: 'none' })
            })
          }
        },
      })
    } catch (error) {
      this.setData({ importing: false })
      wx.showModal({
        title: '配置导入失败',
        content: (error as Error).message,
        showCancel: false,
      })
    }
  },

  onImportConfigTap() {
    this.importCardText(this.data.importConfigText)
  },

  onExportAiRules() {
    if (this.data.exportingRules) return
    this.setData({ exportingRules: true })
    const filePath = wx.env.USER_DATA_PATH + '/YQ_BLE_AI_Config_Rules_V4.txt'
    wx.showLoading({ title: '正在生成规则文件' })
    wx.getFileSystemManager().writeFile({
      filePath,
      data: AI_CONFIG_RULES_TEXT,
      encoding: 'utf8',
      success: () => {
        wx.hideLoading()
        this.setData({ exportingRules: false })
        wx.shareFileMessage({
          filePath,
          fileName: 'YQ_BLE_AI_Config_Rules_V4.txt',
          success: () => wx.showToast({ title: '规则文件已打开分享', icon: 'success' }),
          fail: error => {
            if (!error.errMsg?.toLowerCase().includes('cancel')) {
              wx.showModal({
                title: '分享规则文件失败',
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
          title: '生成规则文件失败',
          content: error.errMsg || '请检查小程序存储空间',
          showCancel: false,
        })
      },
    })
  },

  onChooseCardFile() {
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
          success: data => this.importCardText(String(data.data)),
          fail: error => wx.showModal({
            title: '读取配置文件失败',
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
