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
import { serializeCardConfig } from '../../common/framework/card-config-transfer'
import { deviceProfileStore } from '../../common/framework/device-profile-store'
import { deviceProfileBindingStore } from '../../common/framework/device-profile-binding-store'
import type { DeviceProfileV5 } from '../../common/framework/device-profile-types'
import { deviceProfileRuntimeSession } from '../../common/framework/device-profile-runtime'
import { shareTextFileFromTap } from '../../common/framework/share-file'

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

/** 基础库环境版本转文案 */
const ENV_TEXT: Record<string, string> = {
  develop: '开发版',
  trial: '体验版',
  release: '正式版',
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
    deviceProfiles: [] as DeviceProfileV5[],
    bleReady: false,
    /** 蓝牙初始化失败原因（隐私未声明等平台限制会在这里体现） */
    bleError: '',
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
    let customCards: CustomBleCard[] = []
    let deviceProfiles: DeviceProfileV5[] = []
    try { customCards = customCardStore.list() }
    catch (e) { wx.showToast({ title: (e as Error).message, icon: 'none' }) }
    try { deviceProfiles = deviceProfileStore.list() }
    catch (e) { wx.showToast({ title: (e as Error).message, icon: 'none' }) }
    this.setData({ customCards, deviceProfiles })
  },

  async onCreateCard() {
    try {
      await navigateToCustomPage('/subpkg-custom/pages/create/index')
    } catch (e) {
      wx.showModal({ title: '无法打开新建设备', content: (e as Error).message, showCancel: false })
    }
  },

  async onDeviceProfileTap(e: WechatMiniprogram.BaseEvent) {
    const id = e.currentTarget.dataset.id as string
    const url = '/subpkg-custom/pages/control/index?profileId=' + encodeURIComponent(id)
    try { await navigateToCustomPage(url) }
    catch (error) {
      wx.showModal({ title: '无法打开设备', content: (error as Error).message, showCancel: false })
    }
  },

  onDeviceProfileLongPress(e: WechatMiniprogram.BaseEvent) {
    const id = e.currentTarget.dataset.id as string
    let hasBinding = false
    try { hasBinding = Boolean(deviceProfileBindingStore.get(id)) }
    catch (error) {
      wx.showToast({ title: (error as Error).message, icon: 'none' })
    }
    const itemList = hasBinding
      ? ['打开控制台', '分享配置', '解除设备绑定', '删除配置']
      : ['打开控制台', '分享配置', '删除配置']
    wx.showActionSheet({
      itemList,
      success: ({ tapIndex }) => {
        if (tapIndex === 0) this.onDeviceProfileTap(e)
        else if (tapIndex === 1) this.onShareDeviceProfile(id)
        else if (hasBinding && tapIndex === 2) this.onUnbindDeviceProfile(id)
        else if (tapIndex === (hasBinding ? 3 : 2)) this.onDeleteDeviceProfile(id)
      },
    })
  },

  async onUnbindDeviceProfile(id: string) {
    const binding = deviceProfileBindingStore.get(id)
    if (!binding) {
      wx.showToast({ title: '该设备配置尚未绑定具体设备', icon: 'none' })
      return
    }
    const profile = deviceProfileStore.get(id)
    const result = await wx.showModal({
      title: '解除设备绑定',
      content: '确定解除「' + (profile?.name || binding.deviceName || '该设备') +
        '」与当前 BLE 设备的绑定关系吗？设备配置会保留，下次使用需要重新扫描绑定。',
      confirmText: '解除绑定',
      cancelText: '取消',
    })
    if (!result.confirm) return

    try {
      await deviceProfileRuntimeSession.disconnectProfile(id, 'user')
      const removed = deviceProfileBindingStore.remove(id)
      if (!removed) throw new Error('本地设备绑定记录不存在或已变化')
      this.loadCustomCards()
      wx.showToast({ title: '设备绑定已解除', icon: 'success' })
    } catch (error) {
      wx.showModal({
        title: '解除设备绑定失败',
        content: (error as Error).message,
        showCancel: false,
      })
    }
  },

  async onDeleteDeviceProfile(id: string) {
    const profile = deviceProfileStore.get(id)
    if (!profile) {
      wx.showToast({ title: '设备配置不存在或已删除', icon: 'none' })
      this.loadCustomCards()
      return
    }

    const result = await wx.showModal({
      title: '删除设备配置',
      content: '确定删除「' + profile.name + '」？此操作只删除小程序内的配置，不会清除手机系统中的 BLE 配对 / Bonding 记录。',
      confirmText: '删除',
      confirmColor: '#D94848',
      cancelText: '取消',
    })
    if (!result.confirm) return

    try {
      // Disconnect only this profile if it currently owns the GATT session.
      await deviceProfileRuntimeSession.disconnectProfile(id, 'user')
      const removed = deviceProfileStore.remove(id)
      if (!removed) throw new Error('设备配置不存在或已被删除')
      try { deviceProfileBindingStore.remove(id) } catch (_bindingError) {
        wx.showToast({ title: '配置已删除，但绑定记录清理失败', icon: 'none' })
      }
      this.loadCustomCards()
      wx.showToast({ title: '设备配置已删除', icon: 'success' })
    } catch (error) {
      wx.showModal({
        title: '删除设备配置失败',
        content: (error as Error).message,
        showCancel: false,
      })
    }
  },

  onShareDeviceProfile(id: string) {
    try {
      const profile = deviceProfileStore.get(id)
      if (!profile) throw new Error('找不到要分享的设备配置')
      const filePath = wx.env.USER_DATA_PATH + '/yq-device-config-' + profile.id + '.json'
      shareTextFileFromTap({
        filePath,
        fileName: profile.name.replace(/[\\\\/:*?"<>|]/g, '_') + '.json',
        data: deviceProfileStore.exportText(id),
        success: () => wx.showToast({ title: '已打开分享面板', icon: 'success' }),
        fail: error => wx.showToast({ title: error.errMsg || '分享失败', icon: 'none' }),
      })
    } catch (error) {
      wx.showToast({ title: (error as Error).message, icon: 'none' })
    }
  },

  onShareCustomCard(id: string) {
    try {
      const card = customCardStore.get(id)
      if (!card) throw new Error('找不到要分享的卡片')
      const filePath = wx.env.USER_DATA_PATH + '/yq-ble-card-' + card.id + '.json'
      shareTextFileFromTap({
        filePath,
        fileName: card.name.replace(/[\\/:*?"<>|]/g, '_') + '.json',
        data: serializeCardConfig(card),
        success: () => wx.showToast({ title: '已打开分享面板', icon: 'success' }),
        fail: error => wx.showToast({ title: error.errMsg || '分享失败', icon: 'none' }),
      })
    } catch (error) {
      wx.showToast({ title: (error as Error).message, icon: 'none' })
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
      itemList: ['编辑', '复制', '分享', '删除'],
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
          this.onShareCustomCard(id)
        } else if (tapIndex === 3) {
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
      this.setData({ bleReady: true, bleError: '' })
    } catch (e: any) {
      // 保留失败原因：隐私未声明等平台限制只能提示用户，不能再静默失败
      this.setData({ bleReady: false, bleError: e?.message || '' })
    }
  },

  /** 蓝牙状态行点击 — 未就绪时引导用户开启蓝牙 */
  onBleRowTap() {
    if (!this.data.bleReady) {
      this.onRequestBlePermission()
    }
  },

  /**
   * 长按蓝牙状态行 → 蓝牙/隐私诊断
   *
   * 小程序没有"申请蓝牙权限"的接口（scope 里没有 bluetooth），蓝牙能不能调，
   * 取决于 1) 后台《用户隐私保护指引》是否声明「蓝牙」 2) 微信 App 的系统权限。
   * 正式版出问题时没有控制台，用这个弹窗把关键状态直接显示出来。
   */
  async onBleRowLongPress() {
    const lines: string[] = []

    let env = '未知'
    let appId = '-'
    try {
      const info = wx.getAccountInfoSync()
      appId = info.miniProgram.appId || '-'
      env = ENV_TEXT[info.miniProgram.envVersion] || info.miniProgram.envVersion || '未知'
    } catch (_e) {
      // 基础库过旧时忽略
    }
    lines.push(`环境：${env}（${appId}）`)

    const privacy: any = await new Promise(resolve => {
      const getPrivacySetting = (wx as any).getPrivacySetting
      if (typeof getPrivacySetting !== 'function') {
        resolve(null)
        return
      }
      getPrivacySetting({
        success: (res: any) => resolve(res),
        fail: () => resolve(null),
      })
    })
    if (!privacy) {
      lines.push('隐私协议：当前基础库不支持查询')
    } else {
      const state = privacy.needAuthorization ? '用户尚未同意' : '已同意'
      const name = privacy.privacyContractName ? `《${privacy.privacyContractName}》` : '未配置'
      lines.push(`隐私协议：${state} ${name}`)
    }

    const adapter: any = await new Promise(resolve => {
      wx.getBluetoothAdapterState({
        success: res => resolve({ available: res.available }),
        fail: (e: any) => resolve({ available: false, err: e?.errMsg || '读取失败' }),
      })
    })
    lines.push(`蓝牙适配器：${adapter.available ? '可用' : '不可用'}${adapter.err ? `（${adapter.err}）` : ''}`)

    if (this.data.bleError) lines.push(`最近错误：${this.data.bleError}`)

    lines.push('')
    lines.push('提示：出现 appidprivacy api banned 说明后台《用户隐私保护指引》未声明「蓝牙」，与手机蓝牙开关、系统权限无关。')

    await wx.showModal({
      title: '蓝牙 / 隐私诊断',
      content: lines.join('\n'),
      showCancel: false,
      confirmText: '知道了',
    })
  },

  /** 用户点击蓝牙状态按钮 → 打开系统设置页（平台限制时只提示，去设置无效） */
  async onRequestBlePermission() {
    const err = this.data.bleError || ''
    if (err.includes('隐私') || /privacy/i.test(err)) {
      await wx.showModal({
        title: '蓝牙被平台限制',
        content: err,
        showCancel: false,
        confirmText: '知道了',
      })
      return
    }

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
