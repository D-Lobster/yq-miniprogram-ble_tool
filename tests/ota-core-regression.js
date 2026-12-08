const assert = require('assert')
const otaCore = require('../tmp/ota-test/subpkg-ota/ota-core.js')

assert.strictEqual(
  otaCore.supportsOtaControlProperties({ writeDefault: true, indicate: true }),
  true,
  'OTA control characteristic must accept response-write + indicate',
)
assert.strictEqual(
  otaCore.supportsOtaControlProperties({ writeNoResponse: true, indicate: true }),
  false,
  'write-without-response alone must not pass control-channel validation',
)
assert.strictEqual(
  otaCore.supportsOtaControlProperties({ writeDefault: true, notify: true }),
  false,
  'notify alone must not replace the OTA protocol indicate property',
)

assert.strictEqual(
  otaCore.resolveOtaDataWriteType({ writeNoResponse: true, writeDefault: true }),
  'writeNoResponse',
  'OTA data channel must prefer the protocol-defined write-without-response mode',
)
assert.strictEqual(
  otaCore.resolveOtaDataWriteType({ writeDefault: true }),
  'write',
  'response-write is the fallback only when write-without-response is absent',
)
assert.throws(
  () => otaCore.resolveOtaDataWriteType({ read: true }),
  /不支持写入/,
)

const platformPath = require.resolve('../tmp/ota-test/common/utils/platform.js')
function assertHuaweiDetection(systemInfo, expected, label) {
  global.wx = { getSystemInfoSync: () => systemInfo }
  delete require.cache[platformPath]
  const platform = require(platformPath)
  assert.strictEqual(platform.isHuaweiAndroidPlatform(), expected, label)
}

assertHuaweiDetection(
  { platform: 'android', brand: 'HUAWEI', model: 'ELS-NX9', system: 'Android 10' },
  true,
  'Huawei P40 Pro model must activate compatibility mode',
)
assertHuaweiDetection(
  { platform: 'android', brand: 'HUAWEI', model: 'ELE-AL00', system: 'Android 10' },
  true,
  'Huawei P30 model must activate compatibility mode',
)
assertHuaweiDetection(
  { platform: 'android', brand: 'Xiaomi', model: 'M2102K1AC', system: 'Android 13' },
  false,
  'other Android devices must retain the normal BLE schedule',
)
assertHuaweiDetection(
  { platform: 'ios', brand: 'HUAWEI', model: 'P40 Pro', system: 'iOS' },
  false,
  'Huawei compatibility mode must remain Android-only',
)

console.log('OTA regression PASS: GATT property policy + Huawei P40/P30 detection')
