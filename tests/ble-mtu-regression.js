const assert = require('assert')

let currentMtu = 23
let negotiatedMtu = 247
let setMtuCalls = 0
let getMtuCalls = 0

global.wx = {
  getSystemInfoSync() { return { platform: 'android' } },
  openBluetoothAdapter({ success }) { success({}) },
  getBluetoothAdapterState({ success }) { success({ available: true, discovering: false }) },
  onBluetoothAdapterStateChange() {},
  offBluetoothAdapterStateChange() {},
  createBLEConnection({ success }) { success({}) },
  closeBLEConnection({ success }) { success({}) },
  onBLECharacteristicValueChange() {},
  offBLECharacteristicValueChange() {},
  onBLEConnectionStateChange() {},
  offBLEConnectionStateChange() {},
  getBLEMTU({ success }) {
    getMtuCalls += 1
    success({ mtu: currentMtu })
  },
  setBLEMTU({ success }) {
    setMtuCalls += 1
    currentMtu = negotiatedMtu
    success({ mtu: negotiatedMtu })
  },
}

const { BleConnector } = require('../tmp/ble-mtu-test/common/ble/ble-connector.js')

async function testSatisfiedMtuSkipsNegotiation() {
  currentMtu = 500
  setMtuCalls = 0
  getMtuCalls = 0
  const connector = new BleConnector()
  await connector.connect('device-satisfied')

  const payload = await connector.setMtu(500)
  assert.strictEqual(payload, 497)
  assert.strictEqual(getMtuCalls, 1)
  assert.strictEqual(setMtuCalls, 0)

  const cachedPayload = await connector.setMtu(512)
  assert.strictEqual(cachedPayload, 497)
  assert.strictEqual(getMtuCalls, 1)
  assert.strictEqual(setMtuCalls, 0)
  await connector.disconnect()
}

async function testNegotiatesOnlyOnceAndResetsAfterReconnect() {
  currentMtu = 23
  negotiatedMtu = 247
  setMtuCalls = 0
  getMtuCalls = 0
  const connector = new BleConnector()
  await connector.connect('device-negotiate')

  const [first, concurrent] = await Promise.all([
    connector.setMtu(500),
    connector.setMtu(500),
  ])
  assert.strictEqual(first, 244)
  assert.strictEqual(concurrent, 244)
  assert.strictEqual(setMtuCalls, 1)

  await connector.setMtu(512)
  assert.strictEqual(setMtuCalls, 1)

  await connector.disconnect()
  currentMtu = 23
  await connector.connect('device-reconnected')
  await connector.setMtu(500)
  assert.strictEqual(setMtuCalls, 2)
  await connector.disconnect()
}

async function run() {
  await testSatisfiedMtuSkipsNegotiation()
  await testNegotiatesOnlyOnceAndResetsAfterReconnect()
  console.log('BLE MTU regression tests PASS')
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
