const assert = require('assert')
const {
  classifySystemBondingQuery,
  queryBleSystemBonding,
} = require('../tmp/ble-system-pairing-test/common/ble/ble-system-pairing.js')

async function run() {
  let result = classifySystemBondingQuery('ios', 'success', { errMsg: 'ok' })
  assert.strictEqual(result.status, 'unsupported')
  assert.match(result.message, /iOS/)

  result = classifySystemBondingQuery('android', 'success', { errMsg: 'isBluetoothDevicePaired:ok' })
  assert.strictEqual(result.status, 'paired')

  result = classifySystemBondingQuery('android', 'success', { isPaired: false })
  assert.strictEqual(result.status, 'not-paired')

  result = classifySystemBondingQuery('android', 'success', { paired: true })
  assert.strictEqual(result.status, 'paired')

  result = classifySystemBondingQuery('android', 'fail', {
    errMsg: 'isBluetoothDevicePaired:fail device is not paired',
  })
  assert.strictEqual(result.status, 'not-paired')

  result = classifySystemBondingQuery('android', 'fail', {
    errMsg: 'isBluetoothDevicePaired:fail system error',
    errCode: 10008,
  })
  assert.strictEqual(result.status, 'query-failed')
  assert.match(result.message, /不能据此判断设备未配对/)

  result = classifySystemBondingQuery('devtools', 'fail')
  assert.strictEqual(result.status, 'unsupported')

  // Exercise the actual Android API adapter with a mocked WeChat runtime.
  let apiCalls = 0
  global.wx = {
    getSystemInfoSync: () => ({ platform: 'android' }),
    isBluetoothDevicePaired(options) {
      apiCalls += 1
      options.success({ errMsg: 'isBluetoothDevicePaired:ok' })
    },
  }
  result = await queryBleSystemBonding('device-A')
  assert.strictEqual(result.status, 'paired')
  assert.strictEqual(apiCalls, 1)

  // A failed query only means unpaired when the native error explicitly says so.
  global.wx.isBluetoothDevicePaired = options => {
    apiCalls += 1
    options.fail({ errMsg: 'isBluetoothDevicePaired:fail device is not paired' })
  }
  result = await queryBleSystemBonding('device-A')
  assert.strictEqual(result.status, 'not-paired')
  assert.strictEqual(apiCalls, 2)

  // iOS must not call the Android-only API.
  global.wx.getSystemInfoSync = () => ({ platform: 'ios' })
  global.wx.isBluetoothDevicePaired = () => {
    throw new Error('Android-only API must not be called on iOS')
  }
  result = await queryBleSystemBonding('device-IOS')
  assert.strictEqual(result.status, 'unsupported')

  console.log('BLE system pairing regression tests PASS')
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
