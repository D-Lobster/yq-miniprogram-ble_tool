/**
 * BLE 隐私封禁错误识别回归测试
 *
 * 背景：2023-09 起，小程序若未在《用户隐私保护指引》中声明「蓝牙」，
 * wx.openBluetoothAdapter 会被平台直接封禁，errMsg 形如
 *   openBluetoothAdapter:fail:appidprivacy api banned
 * 且 errCode 为 undefined。这类错误与手机蓝牙开关/系统权限无关，
 * 只能在微信公众平台后台补充声明。这里锁定识别规则，避免把普通错误也误判成隐私问题。
 *
 * 运行方式（先编译到 tmp）：
 *   npx tsc common/ble/ble-errors.ts --outDir tmp/ble-privacy-test --module commonjs --target ES2020 --skipLibCheck
 *   node tests/ble-privacy-hint.js
 */

const assert = require('assert')

const { parsePrivacyBanHint, parseBleError } = require('../tmp/ble-privacy-test/ble-errors.js')

const BANNED = [
  ['openBluetoothAdapter:fail:appidprivacy api banned', 'appidprivacy（正式版常见）'],
  ['openBluetoothAdapter:fail:appid privacy api banned', '带空格写法'],
  ['openBluetoothAdapter:fail api scope is not declared in the privacy agreement', 'errno 112'],
  ['authorize:fail privacy permission is not authorized', '用户未同意隐私协议'],
  ['startBluetoothDevicesDiscovery:fail:appidprivacy api banned', '扫描接口同源'],
]

const NOT_PRIVACY = [
  ['openBluetoothAdapter:fail:already opened', '重复初始化'],
  ['openBluetoothAdapter:fail:errCode 10001', '蓝牙未开启'],
  ['createBLEConnection:fail:connection fail error code: 133', '连接失败'],
  ['', '空消息'],
]

function run() {
  for (const [msg, label] of BANNED) {
    const hint = parsePrivacyBanHint(msg)
    assert.ok(hint, `${label}：应识别为隐私封禁（${msg}）`)
    assert.ok(hint.includes('蓝牙'), `${label}：提示应说明缺少「蓝牙」声明`)
    assert.ok(hint.includes('用户隐私保护指引'), `${label}：提示应给出后台修改路径`)
  }
  console.log(`  PASS ${BANNED.length} 种隐私封禁写法都能识别`)

  for (const [msg, label] of NOT_PRIVACY) {
    assert.strictEqual(parsePrivacyBanHint(msg), null, `${label}：不应误判为隐私问题（${msg}）`)
  }
  console.log(`  PASS ${NOT_PRIVACY.length} 种普通错误不被误判`)

  // 原有错误码映射不受影响
  assert.ok(parseBleError({ errCode: 10001, errMsg: '' }).includes('蓝牙未开启'))
  console.log('  PASS 原有错误码映射不变')

  console.log('ble privacy hint tests PASS')
}

run()
