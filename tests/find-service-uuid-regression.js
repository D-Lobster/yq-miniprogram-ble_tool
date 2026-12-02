/**
 * findService UUID 格式回归测试
 *
 * 背景：微信 getBLEDeviceServices 返回的服务 UUID 格式与平台/机型有关，
 * 可能是 4 位短格式（FEC0）或 128 位长格式（0000FEC0-...-00805F9B34FB）。
 * 本项目 OTA 卡片用长格式常量，戒指卡片用短格式 'FEC0'，
 * 而 findService 原来做全等比较，导致长格式场景下永远找不到服务
 * （现象：小程序提示「未找到 GKVU 服务 (FEC0)」）。
 *
 * 本测试锁定三种返回格式下都能正确命中，并保证不存在的服务不会误报。
 */

const assert = require('assert')

const FEC_SVC = '0000FEC0-0000-1000-8000-00805F9B34FB'
const FEC1 = '0000FEC1-0000-1000-8000-00805F9B34FB'
const FEC2 = '0000FEC2-0000-1000-8000-00805F9B34FB'
const FEC3 = '0000FEC3-0000-1000-8000-00805F9B34FB'
const FEC4 = '0000FEC4-0000-1000-8000-00805F9B34FB'
const OTA_SRV = '00005453-0000-1000-8000-00805F9B34FB'
const OTA_CHR = '00005454-0000-1000-8000-00805F9B34FB'

let svcFormat = 'long' // 'long' | 'short'
let chrFormat = 'long'

function fmt(uuid128, format) {
  return format === 'short' ? uuid128.slice(4, 8) : uuid128
}

const charProps = (i) => ({
  read: false,
  write: i === 0 || i === 3,
  writeDefault: i === 0 || i === 3,
  writeNoResponse: i === 0 || i === 3,
  notify: i === 1 || i === 2,
  indicate: false,
})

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
  getBLEMTU({ success }) { success({ mtu: 500 }) },
  setBLEMTU({ success }) { success({ mtu: 500 }) },

  getBLEDeviceServices({ success }) {
    success({
      services: [
        { uuid: fmt(OTA_SRV, svcFormat), isPrimary: true },
        { uuid: fmt(FEC_SVC, svcFormat), isPrimary: true },
      ],
    })
  },

  getBLEDeviceCharacteristics({ serviceId, success }) {
    const isOta = serviceId.toUpperCase().includes('5453')
    if (isOta) {
      success({
        characteristics: [{ uuid: fmt(OTA_CHR, chrFormat), properties: charProps(0) }],
      })
      return
    }
    success({
      characteristics: [FEC1, FEC2, FEC3, FEC4].map((u, i) => ({
        uuid: fmt(u, chrFormat),
        properties: charProps(i),
      })),
    })
  },
}

const { BleConnector } = require('../tmp/ble-mtu-test/common/ble/ble-connector.js')

async function expectFecFound(label) {
  const c = new BleConnector()
  await c.connect('dev-' + label)
  const svc = await c.findService('FEC0')
  await c.disconnect()

  assert.ok(svc, `${label}：findService('FEC0') 应命中，实际为 null`)
  assert.ok(
    svc.characteristics.some(x => x.uuid.toUpperCase().includes('FEC4')),
    `${label}：FEC4（写）未匹配`,
  )
  assert.ok(
    svc.characteristics.some(x => x.uuid.toUpperCase().includes('FEC2')),
    `${label}：FEC2（通知）未匹配`,
  )
  console.log(`  PASS ${label}`)
}

async function run() {
  svcFormat = 'long'; chrFormat = 'long'
  await expectFecFound('微信返回长格式')

  svcFormat = 'short'; chrFormat = 'short'
  await expectFecFound('微信返回短格式')

  svcFormat = 'long'; chrFormat = 'short'
  await expectFecFound('服务长格式 + 特征值短格式')

  // OTA 卡片用长格式常量，改动后必须仍然可用（回归保护）
  svcFormat = 'long'
  const c = new BleConnector()
  await c.connect('dev-ota')
  const ota = await c.findService(OTA_SRV)
  await c.disconnect()
  assert.ok(ota, 'OTA 长格式服务查找应仍然成功')
  console.log('  PASS OTA 长格式常量仍可查找')

  // 不存在的服务必须返回 null，不能误报
  const c2 = new BleConnector()
  await c2.connect('dev-missing')
  const none = await c2.findService('ABCD')
  const bad = await c2.findService('这不是UUID')
  await c2.disconnect()
  assert.strictEqual(none, null, '不存在的服务应返回 null')
  assert.strictEqual(bad, null, '非法 UUID 应返回 null 而不是抛异常')
  console.log('  PASS 不存在/非法 UUID 返回 null')

  console.log('findService UUID regression tests PASS')
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
