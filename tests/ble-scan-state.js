const assert = require('assert')
const { BleScanner } = require('../tmp/scan-state-test/common/ble/ble-scanner.js')
let discovering = false
let failStop = false
let failStart = false
let handler
let stopCalls = 0
const core = { init: async () => {}, getState: async () => ({ available: true, discovering }) }
const packet = { devices: [{ deviceId: 'A', RSSI: -42, advertisData: new ArrayBuffer(0) }] }
global.wx = {
  offBluetoothDeviceFound: () => { handler = null },
  onBluetoothDeviceFound: h => { handler = h },
  startBluetoothDevicesDiscovery: o => {
    if (failStart) return o.fail({ errCode: 10001, errMsg: 'adapter unavailable' })
    discovering = true
    handler(packet) // callback may precede success
    o.success()
  },
  stopBluetoothDevicesDiscovery: o => {
    stopCalls++
    if (failStop) return o.fail?.({ errCode: 10008 })
    discovering = false
    o.success?.()
  },
}
;(async () => {
  const s = new BleScanner(core)
  let rx = 0, stops = 0
  s.onDeviceFound(() => rx++)
  s.onStop(() => stops++)
  await s.start({ timeout: 0 })
  assert.strictEqual(rx, 1, 'early discovery must not be lost')
  failStop = true
  assert.strictEqual(await s.stop(), false)
  handler(packet)
  assert.strictEqual(rx, 2, 'failed stop must not discard packets')
  assert.strictEqual(stops, 0)
  discovering = false
  assert.strictEqual(await s.stop(), true, 'system already stopped')
  handler(packet)
  assert.strictEqual(rx, 2)
  assert.strictEqual(stops, 1)
  failStop = false
  await s.start({ timeout: 0 })
  assert.strictEqual(rx, 3)
  discovering = false
  s.reconcileStopped()
  assert.strictEqual(stops, 2)
  handler(packet)
  assert.strictEqual(rx, 3)
  await s.start({ timeout: 0 })
  assert.strictEqual(rx, 4)
  assert.strictEqual(await s.stop(), true)
  const count = stopCalls
  s.destroy()
  assert.strictEqual(stopCalls, count, 'destroy stopped scanner must not issue global stop')
  const next = new BleScanner(core)
  failStart = true
  await assert.rejects(next.start({ timeout: 0 }), e => e.errCode === 10001)
  next.destroy()
  console.log('BLE scan state regression tests PASS')
})().catch(e => { console.error(e); process.exitCode = 1 })
