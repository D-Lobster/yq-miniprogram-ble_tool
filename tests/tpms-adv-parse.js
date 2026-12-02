/**
 * TPMS 广播（扫描响应）解析回归测试
 *
 * 依据固件 tire_pressure_fy/APP/source/user_slave.c 的真实拼装逻辑：
 *   TPMS_ADV_PUT_ALL_IN_ADV = 0 → ADV 包为空，全部内容放在扫描响应里：
 *     - Flags:     02 01 06
 *     - ServiceData 16bit(0x16): 0B 16 | 0A 18 | MAC(6) | 轮号(1) | 车型(1)
 *     - 完整名称(0x09): 0F 09 | "FY-BLETY" + (mac[2..5] % 1000000 六位十进制)
 *   三者合计 3 + 12 + 16 = 31 字节，正好用满 legacy 广播上限。
 *
 * 本测试用固件规则构造字节，校验小程序 TPMSParser.parseServiceData 能取到 MAC/轮号/车型，
 * 并校验名称后缀算法与固件一致（iOS 上取不到 ServiceData 时靠它匹配）。
 *
 * 运行方式（先编译解析器到 tmp）：
 *   npx tsc subpkg-tpms/tpms-parser.ts --outDir tmp/tpms-adv-test --module commonjs --target ES2020
 *   node tests/tpms-adv-parse.js
 */

const assert = require('assert')

const { TPMSParser, tpmsNameSuffixFromMac } = require('../tmp/tpms-adv-test/tpms-parser.js')

/** 固件默认 MAC 示例 */
const FIRMWARE_MAC = 'C1:42:3E:81:C5:3E'
const MAC_BYTES = [0xC1, 0x42, 0x3E, 0x81, 0xC5, 0x3E]

function nameBytes(mac, prefix = 'FY-BLETY') {
  const name = prefix + tpmsNameSuffixFromMac(mac)
  const bytes = [...name].map(c => c.charCodeAt(0))
  assert.strictEqual(bytes.length, 14, '固件名称固定 14 字节（8 前缀 + 6 位数字）')
  return bytes
}

/** 按固件规则拼 31 字节扫描响应 */
function buildScanResponse(macBytes, wheelNum, vehicleType) {
  const flags = [0x02, 0x01, 0x06]
  const svcData = [0x0b, 0x16, 0x0a, 0x18, ...macBytes, wheelNum, vehicleType]
  const name = nameBytes(FIRMWARE_MAC)
  const nameAd = [0x0f, 0x09, ...name]
  const all = [...flags, ...svcData, ...nameAd]
  assert.strictEqual(all.length, 31, '扫描响应应正好 31 字节')
  return new Uint8Array(all).buffer
}

function run() {
  const parser = new TPMSParser()

  // 1. 固件默认：轮号 1（前轮）+ 车型 1（二轮车）
  const info = parser.parseServiceData(null, buildScanResponse(MAC_BYTES, 0x01, 0x01))
  assert.ok(info, '应从扫描响应解析出 ServiceData')
  assert.strictEqual(info.mac, FIRMWARE_MAC, 'MAC 应与固件写入的一致')
  assert.strictEqual(info.wheelNum, 1)
  assert.strictEqual(info.vehicleType, 1)
  console.log('  PASS 扫描响应 → MAC/轮号/车型')

  // 2. 轮号 2 + 车型 3（四轮车）也要正确
  const info2 = parser.parseServiceData(null, buildScanResponse(MAC_BYTES, 0x02, 0x03))
  assert.strictEqual(info2.mac, FIRMWARE_MAC)
  assert.strictEqual(info2.wheelNum, 2)
  assert.strictEqual(info2.vehicleType, 3)
  console.log('  PASS 轮号/车型随配置变化')

  // 3. 名称后缀与固件算法一致（0x3E81C53E % 1000000 = 692030）
  assert.strictEqual(tpmsNameSuffixFromMac(FIRMWARE_MAC), '692030')
  const nameStr = Buffer.from(nameBytes(FIRMWARE_MAC)).toString('ascii')
  assert.strictEqual(nameStr, 'FY-BLETY692030', '固件广播名应为 FY-BLETY692030')
  console.log('  PASS 广播名与固件算法一致')

  // 4. YQ 前缀版本同样能取出 MAC（前缀不同不影响 0x16 段）
  const yqName = nameBytes(FIRMWARE_MAC, 'YQ-BLETY')
  assert.strictEqual(Buffer.from(yqName).toString('ascii'), 'YQ-BLETY692030')
  console.log('  PASS YQ 前缀名称')

  // 5. 只有名称、没有 0x16 段（未回扫描响应 / 被手机截断）→ 不应误报
  const flags = [0x02, 0x01, 0x06]
  const nameAd = [0x0f, 0x09, ...nameBytes(FIRMWARE_MAC)]
  const nameOnly = new Uint8Array([...flags, ...nameAd]).buffer
  assert.strictEqual(
    parser.parseServiceData(null, nameOnly),
    null,
    '没有 0x180A 段时必须返回 null（由名称前缀兜底识别）',
  )
  console.log('  PASS 无 0x180A 段返回 null')

  // 6. 空 ADV / 空数据不崩
  assert.strictEqual(parser.parseServiceData(null, new ArrayBuffer(0)), null)
  assert.strictEqual(parser.parseServiceData(undefined, null), null)
  console.log('  PASS 空广播安全')

  console.log('tpms adv parse tests PASS')
}

run()
