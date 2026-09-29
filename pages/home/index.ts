/**
 * @file pages/home/index.ts
 * @brief 首页 — 工具卡片网格 + BLE 权限初始化
 * @date 2026-07-01
 */

import { getAllTools } from '../../common/tool-registry'
import type { ToolEntry } from '../../common/tool-registry'
import { BleCore } from '../../common/ble/ble-core'
import type { CustomBleCard } from '../../common/framework/custom-card-types'
import { customCardStore } from '../../common/framework/custom-card-store'

type HomeToolEntry = ToolEntry & {
  displayName: string
  displayDescription: string
  badgeText: string
}

const TOOL_CARD_COPY: Record<string, Pick<HomeToolEntry, 'displayName' | 'displayDescription' | 'badgeText'>> = {
  tpms: {
    displayName: '胎压监测',
    displayDescription: '胎压传感器数据监测',
    badgeText: '监测',
  },
  ring: {
    displayName: '智能戒指',
    displayDescription: '心率/血氧/步数健康监测',
    badgeText: '健康',
  },
  ota: {
    displayName: 'OTA 升级',
    displayDescription: '通过 BLE 升级设备固件',
    badgeText: '升级',
  },
  debug: {
    displayName: '文件传输',
    displayDescription: 'JPGU 帧协议图片/文件下发',
    badgeText: '传输',
  },
}

/** 根据微信胶囊按钮计算 Header 起点，避免刘海屏和 Android 状态栏碰撞。 */
function getHeaderTop(): number {
  try {
    const menuRect = wx.getMenuButtonBoundingClientRect()
    if (menuRect?.bottom > 0) return menuRect.bottom + 8
  } catch (_error) {
    // 极旧基础库降级到状态栏高度
  }
  try {
    return (wx.getSystemInfoSync().statusBarHeight || 20) + 44
  } catch (_error) {
    return 72
  }
}

function navigateOnce(url: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    wx.navigateTo({
      url,
      success: () => resolve(),
      fail: error => reject(error),
    })
  })
}

async function navigateToCustomPage(url: string): Promise<void> {
  try {
    await navigateOnce(url)
  } catch (_firstError) {
    await new Promise<void>(resolve => setTimeout(resolve, 200))
    await navigateOnce(url)
  }
}

Page({
  data: {
    tools: [] as HomeToolEntry[],
    customCards: [] as CustomBleCard[],
    bleReady: false,
    headerTop: 72,
  },

  onLoad() {
    const tools = getAllTools().map(tool => {
      const copy = TOOL_CARD_COPY[tool.manifest.id] || {
        displayName: tool.manifest.name,
        displayDescription: tool.manifest.description,
        badgeText: '工具',
      }
      return { ...tool, ...copy }
    })
    this.setData({ tools, headerTop: getHeaderTop() })
  },

  onShow() {
    // 每次回到首页重新检查（用户可能从系统设置返回）
    this.initBluetooth()
    this.loadCustomCards()
  },

  loadCustomCards() {
    try {
      this.setData({ customCards: customCardStore.list() })
    } catch (e) {
      wx.showToast({ title: (e as Error).message, icon: 'none' })
    }
  },

  async onCreateCard() {
    try {
      const card = customCardStore.create()
      await navigateToCustomPage(`/subpkg-custom/pages/editor/index?cardId=${card.id}`)
    } catch (e) {
      wx.showModal({ title: '无法打开卡片', content: (e as Error).message, showCancel: false })
    }
  },

  async onCustomCardTap(e: WechatMiniprogram.BaseEvent) {
    const id = e.currentTarget.dataset.id as string
    try {
      await navigateToCustomPage(`/subpkg-custom/pages/control/index?cardId=${id}`)
    } catch (error) {
      wx.showModal({ title: '无法打开卡片', content: (error as Error).message, showCancel: false })
    }
  },

  onCustomCardLongPress(e: WechatMiniprogram.BaseEvent) {
    const id = e.currentTarget.dataset.id as string
    wx.showActionSheet({
      itemList: ['编辑', '复制', '删除'],
      success: async ({ tapIndex }) => {
        if (tapIndex === 0) {
          try {
            await navigateToCustomPage(`/subpkg-custom/pages/editor/index?cardId=${id}`)
          } catch (error) {
            wx.showModal({ title: '无法打开编辑器', content: (error as Error).message, showCancel: false })
          }
        } else if (tapIndex === 1) {
          try {
            customCardStore.duplicate(id)
            this.loadCustomCards()
          } catch (error) {
            wx.showToast({ title: (error as Error).message, icon: 'none' })
          }
        } else if (tapIndex === 2) {
          const result = await wx.showModal({ title: '删除卡片', content: '卡片配置将被永久删除，确定继续吗？' })
          if (result.confirm) {
            try {
              customCardStore.remove(id)
              this.loadCustomCards()
            } catch (error) {
              wx.showModal({ title: '删除失败', content: (error as Error).message, showCancel: false })
            }
          }
        }
      },
    })
  },

  /** 初始化蓝牙适配器（微信 BLE 无需提前授权，直接 openBluetoothAdapter 即可） */
  async initBluetooth() {
    try {
      await BleCore.getInstance().init()
      this.setData({ bleReady: true })
    } catch (_e) {
      this.setData({ bleReady: false })
    }
  },

  /** 蓝牙状态行点击 — 未就绪时引导用户开启蓝牙 */
  onBleRowTap() {
    if (!this.data.bleReady) {
      this.onRequestBlePermission()
    }
  },

  /** 用户点击蓝牙状态按钮 → 打开系统设置页 */
  async onRequestBlePermission() {
    const res = await wx.showModal({
      title: '蓝牙不可用',
      content: '请确保手机蓝牙已开启。\nAndroid 还需开启「位置信息」才能扫描 BLE 设备。',
      confirmText: '去设置',
      cancelText: '知道了',
    })
    if (res.confirm) {
      wx.openSetting({
        success: () => this.initBluetooth(),
      })
    }
  },

  /** 分享：首页可安全分享（无设备依赖），其他页面分享会导致朋友深链冷启动失败 */
  onShareAppMessage(): WechatMiniprogram.Page.ICustomShareContent {
    return {
      title: 'YQ BLE 工具 — BLE 设备开发、调试与升级',
      path: '/pages/home/index',
    }
  },

  onToolTap(e: WechatMiniprogram.BaseEvent) {
    const id = e.currentTarget.dataset.id as string
    const tool = this.data.tools.find(t => t.manifest.id === id)
    if (!tool) return

    const root = tool.subpackage.replace(/\/$/, '')
    const entry = tool.manifest.entryPage.replace(/^\//, '')

    wx.navigateTo({
      url: `/${root}/${entry}`,
      fail: (err) => {
        console.error('[Home] navigate failed:', err)
        wx.showToast({ title: '工具页面加载失败', icon: 'none' })
      }
    })
  },
})
