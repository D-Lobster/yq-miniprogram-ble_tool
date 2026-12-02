/**
 * TPMS 绑定记录回归测试
 *
 * 背景：绑定入口有两个（扫描绑定 / 二维码绑定），都写同一份 tpms_devices：
 * - 扫描绑定：iOS 的 deviceId 是系统 UUID，重装/重扫可能变化，但 MAC 不变
 * - 二维码绑定：标签给出 MAC + 轮位 + 车型，信息权威，Android 直接用 MAC 当 deviceId
 * 这里锁定去重规则：同一 deviceId 不重复建记录、同一 MAC 换了 deviceId 时沿用原记录、
 * 补全空缺会被持久化、解绑只删目标记录。
 *
 * 运行方式（先编译到 tmp）：
 *   npx tsc subpkg-tpms/tpms-bind.ts subpkg-tpms/tpms-parser.ts common/utils/storage.ts \
 *     --outDir tmp/tpms-bind-test --module commonjs --target ES2020 --skipLibCheck \
 *     --types miniprogram-api-typings
 *   node tests/tpms-bind.js
 */

const assert = require('assert')

// ---- 最小 wx storage 桩（模块加载时就会用到 wx） ----
const memory = {}
global.wx = {
  getStorageSync(key) {
    return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : ''
  },
  setStorageSync(key, value) {
    memory[key] = value
  },
  removeStorageSync(key) {
    delete memory[key]
  },
  clearStorageSync() {
    for (const key of Object.keys(memory)) delete memory[key]
  },
}

const bind = require('../tmp/tpms-bind-test/subpkg-tpms/tpms-bind.js')

const MAC = 'E0:00:00:00:00:D6'

function reset() {
  memory.tpms_devices = []
}

function run() {
  // 1. 二维码绑定（Android 路径）：MAC 直接当 deviceId，轮位/车型来自标签
  reset()
  const created = bind.upsertBoundDevice({
    deviceId: MAC,
    mac: MAC,
    name: bind.defaultDeviceName(1),
    wheelNum: 1,
    vehicleType: 1,
    override: true,
  })
  assert.strictEqual(created.created, true, '首次绑定应新建记录')
  assert.strictEqual(created.device.name, '前轮传感器')
  assert.strictEqual(bind.getBoundDevices().length, 1)
  assert.strictEqual(bind.findBoundByMac('e0-00-00-00-00-d6').deviceId, MAC, 'MAC 比对应忽略格式/大小写')
  console.log('  PASS 二维码绑定新建记录')

  // 2. 重复绑定同一设备：不新增、不重复写
  const again = bind.upsertBoundDevice({ deviceId: MAC, mac: MAC, wheelNum: 1, vehicleType: 1, override: true })
  assert.strictEqual(again.created, false)
  assert.strictEqual(again.updated, false, '信息一致时不应标记更新')
  assert.strictEqual(bind.getBoundDevices().length, 1, '不应产生重复记录')
  console.log('  PASS 重复绑定去重')

  // 3. 扫描绑定旧记录（缺轮位/车型）：补全并持久化，名称保持广播名
  reset()
  memory.tpms_devices = [
    { deviceId: MAC, name: 'YQ-BLETY000214', mac: '', wheelNum: 0, vehicleType: 0, bindTime: 1 },
  ]
  const filled = bind.upsertBoundDevice({
    deviceId: MAC,
    name: 'YQ-BLETY000214',
    mac: MAC,
    wheelNum: 2,
    vehicleType: 3,
  })
  assert.strictEqual(filled.updated, true, '补全信息应标记更新')
  assert.strictEqual(filled.device.wheelNum, 2)
  assert.strictEqual(filled.device.vehicleType, 3)
  assert.strictEqual(filled.device.mac, MAC, '缺失的 MAC 应被补上')
  assert.strictEqual(filled.device.name, 'YQ-BLETY000214', '名称不应被覆盖')
  console.log('  PASS 扫描绑定补全旧记录')

  // 4. iOS：同一传感器 UUID 变化 → 沿用原记录并改指新 deviceId
  reset()
  memory.tpms_devices = [
    { deviceId: 'IOS-UUID-OLD', name: '后轮传感器', mac: MAC, wheelNum: 2, vehicleType: 1, bindTime: 1 },
  ]
  const repointed = bind.upsertBoundDevice({
    deviceId: 'IOS-UUID-NEW',
    mac: MAC,
    name: 'YQ-BLETY000214',
    wheelNum: 2,
    vehicleType: 1,
    override: true,
  })
  assert.strictEqual(repointed.created, false, '同一 MAC 不应新建记录')
  assert.strictEqual(repointed.updated, true)
  assert.strictEqual(repointed.device.deviceId, 'IOS-UUID-NEW', 'deviceId 应改指本次扫描结果')
  assert.strictEqual(repointed.device.name, '后轮传感器', '原有名称应保留')
  assert.strictEqual(bind.getBoundDevices().length, 1)
  console.log('  PASS iOS 重扫沿用原记录')

  // 5. 解绑只删目标记录
  reset()
  memory.tpms_devices = [
    { deviceId: 'A', name: 'a', mac: '', wheelNum: 0, vehicleType: 0, bindTime: 1 },
    { deviceId: 'B', name: 'b', mac: '', wheelNum: 0, vehicleType: 0, bindTime: 2 },
  ]
  bind.removeBoundDevice('A')
  assert.deepStrictEqual(bind.getBoundDevices().map(d => d.deviceId), ['B'])
  console.log('  PASS 解绑只删目标记录')

  // 6. 占位 deviceId：二维码绑定（iOS）先落库，首次连接再换成真实 deviceId
  assert.strictEqual(bind.macPlaceholder(MAC), 'mac:E000000000D6')
  assert.strictEqual(bind.macPlaceholder('不是MAC'), '')
  assert.strictEqual(bind.isPlaceholderDeviceId('mac:E000000000D6'), true)
  assert.strictEqual(bind.isPlaceholderDeviceId(MAC), false)
  assert.strictEqual(bind.macFromPlaceholder('mac:E000000000D6'), MAC)
  assert.strictEqual(bind.macFromPlaceholder(MAC), '')

  reset()
  const ph = bind.upsertBoundDevice({
    deviceId: bind.macPlaceholder(MAC),
    mac: MAC,
    name: bind.defaultDeviceName(1),
    wheelNum: 1,
    vehicleType: 1,
    override: true,
  })
  assert.strictEqual(ph.created, true, '占位值应能直接建记录')
  assert.strictEqual(ph.device.deviceId, 'mac:E000000000D6')
  assert.strictEqual(bind.findBoundByMac(MAC).deviceId, 'mac:E000000000D6', '按 MAC 能找到占位记录')

  const resolved = bind.upsertBoundDevice({ deviceId: 'IOS-UUID-X', mac: MAC })
  assert.strictEqual(resolved.created, false, '拿到真实 deviceId 时应复用原记录')
  assert.strictEqual(resolved.device.deviceId, 'IOS-UUID-X')
  assert.strictEqual(bind.getBoundDevices().length, 1, '占位值 → 真实 deviceId 不应产生第二条')
  assert.strictEqual(bind.findBoundByMac(MAC).deviceId, 'IOS-UUID-X')
  console.log('  PASS 占位值 → 真实 deviceId')

  // 占位值不能当去重键：两个不同 MAC 的占位记录必须各自独立
  reset()
  bind.upsertBoundDevice({ deviceId: bind.macPlaceholder('E0:00:00:00:00:D6'), mac: 'E0:00:00:00:00:D6' })
  bind.upsertBoundDevice({ deviceId: bind.macPlaceholder('C1:42:3E:81:C5:3E'), mac: 'C1:42:3E:81:C5:3E' })
  assert.strictEqual(bind.getBoundDevices().length, 2, '不同 MAC 的占位记录不能互相覆盖')
  console.log('  PASS 占位记录按 MAC 区分')

  // 7. 未知轮位回落通用名；空 MAC 不参与 MAC 去重
  assert.strictEqual(bind.defaultDeviceName(0), '胎压传感器')
  assert.strictEqual(bind.defaultDeviceName(3), '左后轮传感器')
  reset()
  bind.upsertBoundDevice({ deviceId: 'X1', mac: '' })
  bind.upsertBoundDevice({ deviceId: 'X2', mac: '' })
  assert.strictEqual(bind.getBoundDevices().length, 2, '无 MAC 的设备不应互相合并')
  console.log('  PASS 默认名称与空 MAC 处理')

  console.log('tpms bind tests PASS')
}

run()
