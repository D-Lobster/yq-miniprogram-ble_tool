const assert = require('assert').strict
const base = '../tmp/home-test/common/'
const { BleCore } = require(base + 'ble/ble-core')
const { customGattSession } = require(base + 'framework/gatt-session')
const { deviceProfileRuntimeSession } = require(base + 'framework/device-profile-runtime')
const { customCardStore } = require(base + 'framework/custom-card-store')
const { deviceProfileStore } = require(base + 'framework/device-profile-store')
const { deviceProfileBindingStore } = require(base + 'framework/device-profile-binding-store')
const { deviceRow } = require('../tmp/home-test/pages/home/device-row')

let home, menu, url, adapterListener, sessionListener
global.Page = page => { home = page }
global.wx = {
  onBluetoothAdapterStateChange() {},
  offBluetoothAdapterStateChange() {},
  getMenuButtonBoundingClientRect: () => ({ bottom: 60 }),
  showActionSheet: options => { menu = options.itemList },
  navigateTo: options => { url = options.url; options.success?.() },
}
require('../tmp/home-test/pages/home/index')
home.setData = data => Object.assign(home.data, data)
const adapter = BleCore.getInstance()
adapter.init = async () => {}
adapter.onStateChange = cb => { assert.ok(!adapterListener); adapterListener = cb }
adapter.offStateChange = cb => { assert.equal(cb, adapterListener); adapterListener = null }
customGattSession.onStateChange = cb => {
  assert.ok(!sessionListener)
  sessionListener = cb
  return () => { sessionListener = null }
}
const card = { schemaVersion: 4, id: 'same', name: '客厅灯', status: 'draft', icon: 'control', controls: [] }
const profile = { schemaVersion: 5, id: 'same', name: '温湿度计', controlPanel: {
  icon: 'bluetooth', color: '#0055dd', controls: [{ type: 'display', id: 'temp' }, { type: 'group' }],
} }
const binding = { profileId: profile.id, deviceId: 'ble-1', deviceName: 'Sensor', advertisedServiceUuids: [] }
customCardStore.list = () => [card]
deviceProfileStore.list = () => [profile]
deviceProfileBindingStore.list = () => [binding]

async function test() {
  home.onLoad()
  home.onShow()
  await Promise.resolve()
  assert.equal(home.data.bleReady, true)
  const [manual, imported] = home.data.devices
  assert.notEqual(manual.key, imported.key)
  assert.equal(manual.icon, 'light')
  assert.equal(manual.status, '草稿')
  assert.equal(manual.detail, '')
  assert.equal(imported.icon, 'temperature')
  assert.equal(imported.detail, 'Sensor · 1 个控件')
  assert.equal(imported.status, '未连接')
  assert.equal(imported.tint, '#0055dd')
  assert.equal(deviceRow(profile).status, '未绑定')
  assert.equal(deviceRow({ ...card, status: 'verified' }).status, '未绑定')
  assert.equal(deviceRow({ ...card, icon: 'fan' }).icon, 'fan')
  const other = deviceRow({ ...card, name: 'ABC', icon: '../x', color: 'red;display:none' })
  assert.equal(other.icon, 'bluetooth')
  assert.equal(other.tint, '')
  for (const row of [manual, imported]) {
    const event = { currentTarget: { dataset: { profile: row.isProfile, id: row.id } } }
    url = ''
    home.onDeviceMenu(event)
    assert.equal(url, '')
    assert.equal(menu.includes('解除设备绑定'), row.isProfile)
    await home.onDeviceTap(event)
    assert.equal(url, '/subpkg-custom/pages/control/index?' + (row.isProfile ? 'profileId=' : 'cardId=') + row.id)
  }
  await home.onCreateCard()
  assert.equal(url, '/subpkg-custom/pages/create/index')
  for (const tool of home.data.tools) {
    home.onToolTap({ currentTarget: { dataset: { id: tool.id } } })
    assert.match(url, /^\/subpkg-[^/]+\/pages\//)
  }

  Object.defineProperty(customGattSession, 'currentCardId', { value: 'same' })
  Object.defineProperty(customGattSession, 'currentState', { value: 'ready', writable: true })
  sessionListener()
  assert.equal(home.data.connectedKey, manual.key)
  Object.defineProperty(deviceProfileRuntimeSession, 'currentProfileId', { value: 'same' })
  sessionListener()
  assert.equal(home.data.connectedKey, imported.key)
  adapterListener(false)
  assert.equal(home.data.connectedKey, '')
  customGattSession.currentState = 'disconnected'
  adapterListener(true)
  assert.equal(home.data.connectedKey, '')
  home.onShow()
  home.onHide()
  home.onUnload()
  assert.ok(!adapterListener && !sessionListener)
  console.log('Home device list, state and navigation tests PASS')
}
test().catch(error => { console.error(error); process.exitCode = 1 })
