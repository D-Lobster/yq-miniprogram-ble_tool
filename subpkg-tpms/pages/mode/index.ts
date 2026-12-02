Page({
  onConnect() {
    wx.navigateTo({ url: '/subpkg-tpms/pages/list/index' })
  },
  onScan() {
    wx.navigateTo({ url: '/subpkg-tpms/pages/broadcast/index' })
  },
})
