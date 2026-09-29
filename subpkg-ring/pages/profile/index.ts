/**
 * @file subpkg-ring/pages/profile/index.ts
 * @brief 智能戒指个人中心页（占位）
 * @date 2026-06-30
 */

Page({
  data: {},

  onMyData() {
    wx.showToast({ title: '我的数据功能开发中', icon: 'none' })
  },

  onSettings() {
    wx.showToast({ title: '设置功能开发中', icon: 'none' })
  },

  onHelp() {
    wx.showToast({ title: '帮助文档开发中', icon: 'none' })
  },

  onAbout() {
    wx.showModal({
      title: '关于',
      content: '智能戒指 v1.0.0\n© 2026 Ring Bracelets',
      showCancel: false,
    })
  },
})
