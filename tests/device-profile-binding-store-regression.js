const assert = require('assert')

const storage = new Map()
global.wx = {
  getStorageSync(key) {
    return storage.has(key) ? storage.get(key) : ''
  },
  setStorageSync(key, value) {
    storage.set(key, value)
  },
}

const { DeviceProfileBindingStore } = require('../tmp/device-profile-binding-store-test/common/framework/device-profile-binding-store.js')

function testSaveAndRead() {
  storage.clear()
  const store = new DeviceProfileBindingStore()
  const saved = store.save({
    profileId: 'profile-a',
    deviceId: 'wx-device-001',
    deviceName: 'YQ Sensor',
    advertisedServiceUuids: ['fff0', 'FFF0', 'ffe0'],
    boundAt: 100,
    lastConnectedAt: 120,
  })

  assert.strictEqual(saved.profileId, 'profile-a')
  assert.strictEqual(saved.deviceId, 'wx-device-001')
  assert.deepStrictEqual(saved.advertisedServiceUuids, ['FFF0', 'FFE0'])
  assert.deepStrictEqual(store.get('profile-a'), saved)
  assert.strictEqual(store.list().length, 1)

  saved.advertisedServiceUuids.push('ABCD')
  assert.deepStrictEqual(store.get('profile-a').advertisedServiceUuids, ['FFF0', 'FFE0'])
}

function testUpsertAndTouchConnected() {
  storage.clear()
  const store = new DeviceProfileBindingStore()
  store.save({ profileId: 'profile-a', deviceId: 'old-id', deviceName: 'Old' })
  store.save({ profileId: 'profile-a', deviceId: 'new-id', deviceName: 'New' })
  store.save({ profileId: 'profile-b', deviceId: 'other-id', deviceName: 'Other' })

  assert.strictEqual(store.list().length, 2)
  assert.strictEqual(store.get('profile-a').deviceId, 'new-id')
  assert.strictEqual(store.touchConnected('profile-a', 999), true)
  assert.strictEqual(store.get('profile-a').lastConnectedAt, 999)
  assert.strictEqual(store.touchConnected('missing'), false)
}

function testBackupRecovery() {
  storage.clear()
  const store = new DeviceProfileBindingStore()
  store.save({ profileId: 'profile-a', deviceId: 'device-a' })
  store.save({ profileId: 'profile-b', deviceId: 'device-b' })

  storage.set('yq_smart_ble_device_bindings_v1', { schemaVersion: 99, bindings: [] })
  const recovered = store.list()
  assert.deepStrictEqual(recovered.map(item => item.profileId), ['profile-a'])
  assert.strictEqual(store.get('profile-a').deviceId, 'device-a')
}

function testRemoveAndValidation() {
  storage.clear()
  const store = new DeviceProfileBindingStore()
  store.save({ profileId: 'profile-a', deviceId: 'device-a' })
  assert.strictEqual(store.remove('profile-a'), true)
  assert.strictEqual(store.remove('profile-a'), false)
  assert.strictEqual(store.get('profile-a'), undefined)
  assert.throws(() => store.save({ profileId: 'profile-a', deviceId: '' }), /deviceId/)
  assert.throws(() => store.save({ profileId: '', deviceId: 'device-a' }), /profileId/)
}

testSaveAndRead()
testUpsertAndTouchConnected()
testBackupRecovery()
testRemoveAndValidation()
console.log('Device Profile binding store regression tests passed.')
