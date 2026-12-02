/**
 * TPMS 二维码标签解析回归测试
 *
 * 背景：胎压传感器贴纸二维码内容 = MAC(6B) + 轮号(1B) + 车辆类型(1B) 的十六进制，
 * 例如 "E0 00 00 00 00 D6 01 01" → MAC E0:00:00:00:00:D6 / 轮号 1 / 车型 1。
 * 打印、扫码软件、手工录入的写法不统一（空格/冒号/0x 前缀/大小写/无分隔），
 * 这里锁定各种写法都能解析出同一结果，且非法内容必须返回 null（不能误绑定）。
 *
 * 运行方式（先编译解析器到 tmp）：
 *   npx tsc subpkg-tpms/tpms-parser.ts --outDir tmp/tpms-qr-test --module commonjs --target ES2020
 *   node tests/tpms-qr-parse.js
 */

const assert = require('assert')

const {
  parseTpmsQrPayload,
  tpmsNameSuffixFromMac,
} = require('../tmp/tpms-qr-test/tpms-parser.js')

const EXPECT_MAC = 'E0:00:00:00:00:D6'

function expectSame(label, text) {
  const info = parseTpmsQrPayload(text)
  assert.ok(info, `${label}：应解析成功，实际为 null（输入 ${JSON.stringify(text)}）`)
  assert.strictEqual(info.mac, EXPECT_MAC, `${label}：MAC 解析错误`)
  assert.strictEqual(info.wheelNum, 1, `${label}：轮号应为 1`)
  assert.strictEqual(info.vehicleType, 1, `${label}：车型应为 1`)
  assert.strictEqual(info.hex, 'E000000000D60101', `${label}：归一化十六进制错误`)
  console.log(`  PASS ${label}`)
}

function run() {
  // 1. 各种书写格式 → 同一结果
  expectSame('空格分隔（现场示例）', 'E0 00 00 00 00 D6 01 01')
  expectSame('冒号分隔小写', 'e0:00:00:00:00:d6:01:01')
  expectSame('连续无分隔', 'E000000000D60101')
  expectSame('0x 前缀 + 逗号', '0xE0, 0x00, 0x00, 0x00, 0x00, 0xD6, 0x01, 0x01')
  expectSame('短横线分隔 + 前后空白', '  E0-00-00-00-00-D6-01-01\n')

  // 2. 仅含 MAC 的 12 位标签：轮号/车型未知记 0
  const macOnly = parseTpmsQrPayload('E0 00 00 00 00 D6')
  assert.ok(macOnly, '仅 MAC 的标签应解析成功')
  assert.strictEqual(macOnly.mac, EXPECT_MAC)
  assert.strictEqual(macOnly.wheelNum, 0, '缺轮号时应为 0')
  assert.strictEqual(macOnly.vehicleType, 0, '缺车型时应为 0')
  console.log('  PASS 仅 MAC 标签')

  // 3. 非法内容必须拒绝：非十六进制 / 长度不符 / MAC 全 0
  const rejects = [
    ['空字符串', ''],
    ['null', null],
    ['普通文本', 'MAC:E000000000D6'],
    ['URL', 'https://example.com/tpms?mac=E000000000D6'],
    ['长度不足', 'E0 00 00 00 00'],
    ['长度超出', 'E0 00 00 00 00 D6 01 01 02'],
    ['MAC 全 0', '00 00 00 00 00 00 01 01'],
  ]
  for (const [label, input] of rejects) {
    assert.strictEqual(parseTpmsQrPayload(input), null, `${label}：应返回 null`)
  }
  console.log('  PASS 非法内容全部拒绝')

  // 4. 广播名后缀：固件算法 = (mac[2..5] 大端 % 1000000) 六位十进制
  //    参考 tire_pressure_fy/APP/source/user_slave.c: user_slave_build_name()
  assert.strictEqual(
    tpmsNameSuffixFromMac(EXPECT_MAC),
    '000214',
    'E0:00:00:00:00:D6 → mac[2..5]=0x000000D6=214',
  )
  // 固件默认 MAC 示例 C1:42:3E:81:C5:3E → 0x3E81C53E % 1000000 = 692030
  assert.strictEqual(tpmsNameSuffixFromMac('C1:42:3E:81:C5:3E'), '692030')
  // 0x38123456 = 940717142，取后 6 位 = 717142
  assert.strictEqual(tpmsNameSuffixFromMac('A4:C1:38:12:34:56'), '717142')
  assert.strictEqual(tpmsNameSuffixFromMac(''), '', '空 MAC 应返回空串')
  assert.strictEqual(tpmsNameSuffixFromMac('E0:00'), '', 'MAC 不完整应返回空串')
  console.log('  PASS 广播名后缀（固件算法）')

  console.log('tpms QR parse tests PASS')
}

run()
