const assert = require('assert')

const types = require('../tmp/framework-test/custom-card-types.js')
const codec = require('../tmp/framework-test/command-codec.js')
const parser = require('../tmp/framework-test/frame-parser.js')
const colors = require('../tmp/framework-test/color-utils.js')
const textDecoder = require('../tmp/framework-test/text-stream-decoder.js')
const transfer = require('../tmp/framework-test/card-config-transfer.js')

function checksumConfig(algorithm = 'sum8_twos_complement') {
  return {
    algorithm,
    startOffset: 0,
    excludeTail: 0,
    placement: 'append',
    insertOffset: 0,
    byteOrder: 'little',
  }
}

function field(name, kind, options = {}) {
  return {
    id: `field_${name}`,
    name,
    kind,
    byteLength: 1,
    scale: 1,
    offset: 0,
    ...options,
  }
}

function heatSchema() {
  return {
    direction: 'rx',
    mode: 'fixed-frame',
    maxFrameLength: 64,
    lengthAdjustment: 0,
    checksum: checksumConfig(),
    fields: [
      field('header', 'header', { byteLength: 2, fixedBytes: [0x55, 0xAA] }),
      field('power', 'value', { valueType: 'uint8', enumValues: [
        { label: '关闭', value: 0 }, { label: '开启', value: 1 }, { label: '充电', value: 0x80 },
      ] }),
      field('reserved1', 'fixed', { fixedBytes: [0] }),
      field('timerState', 'value', { valueType: 'uint8' }),
      field('timerValue', 'value', { byteLength: 2, valueType: 'uint16_be' }),
      field('heatLevel', 'value', { valueType: 'uint8' }),
      field('temperature', 'value', { valueType: 'uint8' }),
      field('targetTemperature', 'value', { valueType: 'uint8' }),
      field('vibrationLevel', 'value', { valueType: 'uint8' }),
      field('battery', 'value', { valueType: 'uint8', unit: '%' }),
      field('reserved2', 'fixed', { fixedBytes: [0] }),
      field('checksum', 'checksum'),
    ],
  }
}

function withComplement(bytes) {
  const sum = bytes.reduce((result, byte) => (result + byte) & 0xFF, 0)
  return Uint8Array.from([...bytes, (-sum) & 0xFF])
}

function withSum8(bytes) {
  return Uint8Array.from([...bytes, bytes.reduce((sum, byte) => (sum + byte) & 0xFF, 0)])
}

function testCommandCodec() {
  const protocol = types.createDefaultProtocol()
  protocol.checksum = checksumConfig()
  const cases = [
    ['AA 55 00 03 00 00 00', 'AA 55 00 03 00 00 00 FE'],
    ['AA 55 00 03 01 00 00', 'AA 55 00 03 01 00 00 FD'],
    ['AA 55 03 03 02 58 00', 'AA 55 03 03 02 58 00 A1'],
  ]
  for (const [template, expected] of cases) {
    const actual = codec.bufferToHex(codec.compileCommand({ encoding: 'hex', template }, undefined, protocol))
    assert.strictEqual(actual, expected)
  }
  assert.strictEqual(codec.bufferToHex(codec.parseHexBuffer('55, AA 01')), '55 AA 01')
  assert.throws(() => codec.parseHexBuffer('55 GG'), /HEX/)

  protocol.receiveText.encoding = 'ascii'
  const realtimeSlider = types.createDefaultControl('slider', 0)
  realtimeSlider.sendMode = 'realtime'
  realtimeSlider.command.response = { match: 'exact', success: ['OK'], timeoutMs: 1000 }
  assert.throws(() => codec.validateControlCommand(realtimeSlider, protocol), /实时滑条/)
  realtimeSlider.sendMode = 'release'
  assert.doesNotThrow(() => codec.validateControlCommand(realtimeSlider, protocol))
}

function testAsciiCodec() {
  const protocol = types.createDefaultProtocol()
  const payload = codec.compileCommand({ encoding: 'ascii', template: 'AT+STATUS?', lineEnding: 'crlf' }, undefined, protocol)
  assert.strictEqual(codec.bufferToHex(payload), '41 54 2B 53 54 41 54 55 53 3F 0D 0A')
  assert.strictEqual(codec.bufferToText(payload), 'AT+STATUS?\\r\\n')

  const alreadyTerminated = codec.compileCommand({ encoding: 'ascii', template: 'AT+LOCK\r\n', lineEnding: 'crlf' }, undefined, protocol)
  assert.strictEqual(codec.bufferToHex(alreadyTerminated), '41 54 2B 4C 4F 43 4B 0D 0A')
  assert.throws(() => codec.compileCommand({ encoding: 'ascii', template: '开锁' }, undefined, protocol), /ASCII/)
  assert.throws(() => codec.compileCommand({ encoding: 'hex', template: 'AA', lineEnding: 'crlf' }, undefined, protocol), /HEX/)

  const decoder = new textDecoder.TextStreamDecoder('ascii', 'crlf', 32)
  let result = decoder.push(Uint8Array.from([0x41, 0x54, 0x2B, 0x53, 0x54]).buffer)
  assert.deepStrictEqual(result.frames, [])
  result = decoder.push(Uint8Array.from([0x41, 0x54, 0x55, 0x53, 0x3F, 0x0D]).buffer)
  assert.deepStrictEqual(result.frames, [])
  result = decoder.push(Uint8Array.from([0x0A, 0x41, 0x54, 0x2B, 0x4C, 0x4F, 0x43, 0x4B, 0x0D, 0x0A]).buffer)
  assert.deepStrictEqual(result.frames, ['AT+STATUS?', 'AT+LOCK'])

  // The peripheral may split one AT line across multiple FFF2 Notify packets
  // when the negotiated ATT MTU only allows 20 user-data bytes.
  const statusBytes = Uint8Array.from(Buffer.from('AT+STATUS=CONNECTED,BONDED\r\n', 'ascii'))
  const statusDecoder = new textDecoder.TextStreamDecoder('ascii', 'crlf', 1024)
  result = statusDecoder.push(statusBytes.slice(0, 20).buffer)
  assert.deepStrictEqual(result.frames, [])
  result = statusDecoder.push(statusBytes.slice(20).buffer)
  assert.deepStrictEqual(result.frames, ['AT+STATUS=CONNECTED,BONDED'])

  // Legacy firmware may send one complete AT response without CRLF.
  const legacyStatusDecoder = new textDecoder.TextStreamDecoder('ascii', 'crlf', 1024)
  const legacyStatusBytes = Buffer.from('AT+STATUS=CONNECTED', 'ascii')
  result = legacyStatusDecoder.push(legacyStatusBytes.buffer.slice(
    legacyStatusBytes.byteOffset,
    legacyStatusBytes.byteOffset + legacyStatusBytes.byteLength,
  ))
  assert.deepStrictEqual(result.frames, [])
  result = legacyStatusDecoder.flush()
  assert.deepStrictEqual(result.frames, ['AT+STATUS=CONNECTED'])
  assert.deepStrictEqual(legacyStatusDecoder.flush().frames, [])

  const trailingCrDecoder = new textDecoder.TextStreamDecoder('ascii', 'crlf', 1024)
  const trailingCrBytes = Buffer.from('AT+STATUS=CONNECTED\r', 'ascii')
  trailingCrDecoder.push(trailingCrBytes.buffer.slice(
    trailingCrBytes.byteOffset,
    trailingCrBytes.byteOffset + trailingCrBytes.byteLength,
  ))
  assert.deepStrictEqual(trailingCrDecoder.flush().frames, ['AT+STATUS=CONNECTED'])

  const invalidAscii = decoder.push(Uint8Array.from([0x80, 0x0D, 0x0A]).buffer)
  assert(invalidAscii.errors.some(error => error.includes('非 ASCII')))

  const utf8Decoder = new textDecoder.TextStreamDecoder('utf8', 'crlf', 64)
  const utf8Bytes = Uint8Array.from(Buffer.from('温度=25\r\n', 'utf8'))
  result = utf8Decoder.push(utf8Bytes.buffer)
  assert.deepStrictEqual(result.frames, ['温度=25'])

  const overflow = new textDecoder.TextStreamDecoder('ascii', 'crlf', 16)
  result = overflow.push(new Uint8Array(17).fill(0x41).buffer)
  assert(result.errors.some(error => error.includes('缓存超过')))
}

async function testTextTransactions() {
  const { TextTransaction, extractText, resolveTextResponseRule } = require('../tmp/framework-test/text-transaction.js')
  const { WriteQueue } = require('../tmp/framework-test/write-queue.js')
  const tick = () => new Promise(resolve => setTimeout(resolve, 0))
  const rule = { match: 'exact', success: ['OK'], failure: ['ERROR'], timeoutMs: 200 }
  const statusRule = {
    match: 'exact',
    success: ['AT+STATUS=CONNECTED,BONDED', 'AT+STATUS=CONNECTED,UNBONDED'],
    failure: [],
    timeoutMs: 3000,
  }
  const resolvedStatusRule = resolveTextResponseRule({
    template: 'AT+STATUS?',
    response: statusRule,
  })
  assert.deepStrictEqual(resolvedStatusRule.success, [
    'AT+STATUS=CONNECTED,BONDED',
    'AT+STATUS=CONNECTED,UNBONDED',
    'AT+STATUS=CONNECTED',
  ])
  assert.deepStrictEqual(
    resolveTextResponseRule({ template: 'AT+PAIR=1', response: statusRule }),
    statusRule,
  )
  const transaction = new TextTransaction()
  let writes = 0

  const success = transaction.run(async () => { writes += 1 }, rule)
  await tick()
  transaction.receive('OK')
  await success
  assert.strictEqual(writes, 1)
  assert.strictEqual(transaction.requiresReconnect, false)

  const failure = transaction.run(async () => {}, rule)
  await tick()
  transaction.receive('ERROR')
  await assert.rejects(failure, /设备返回失败/)
  assert.strictEqual(transaction.requiresReconnect, false)

  const timeout = transaction.run(async () => {}, { ...rule, timeoutMs: 20 })
  await assert.rejects(timeout, /超时/)
  assert.strictEqual(transaction.requiresReconnect, true)
  let staleWriteExecuted = false
  await assert.rejects(
    transaction.run(async () => { staleWriteExecuted = true }, rule),
    /请断开并重新连接/,
  )
  assert.strictEqual(staleWriteExecuted, false)

  transaction.reset()
  let releasePreflight
  const preflight = new Promise(resolve => { releasePreflight = resolve })
  let completed = false
  const afterReset = transaction.run(async () => { writes += 1 }, rule, () => preflight)
    .then(() => { completed = true })
  transaction.receive('OK') // stale frame before the command is armed
  await tick()
  releasePreflight()
  await tick()
  assert.strictEqual(completed, false)
  transaction.receive('OK')
  await afterReset
  assert.strictEqual(completed, true)

  transaction.reset()
  let releaseCancelledPreflight
  const cancelledPreflight = new Promise(resolve => { releaseCancelledPreflight = resolve })
  let cancelledWriteExecuted = false
  const cancelledRun = transaction.run(
    async () => { cancelledWriteExecuted = true },
    rule,
    () => cancelledPreflight,
  )
  await tick()
  transaction.cancel('页面隐藏，取消待发命令')
  releaseCancelledPreflight()
  await assert.rejects(cancelledRun, /页面隐藏/)
  assert.strictEqual(cancelledWriteExecuted, false)
  assert.strictEqual(transaction.requiresReconnect, true)

  transaction.reset()
  let releaseWriteAfterAck
  const cancelledAfterAck = transaction.run(
    () => new Promise(resolve => { releaseWriteAfterAck = resolve }),
    rule,
  )
  await tick()
  transaction.receive('OK')
  transaction.cancel('页面隐藏，取消未完成写入')
  releaseWriteAfterAck()
  await assert.rejects(cancelledAfterAck, /页面隐藏/)
  assert.strictEqual(transaction.requiresReconnect, true)

  transaction.reset()
  await assert.rejects(
    transaction.run(async () => { throw new Error('write failed') }, rule),
    /write failed/,
  )
  assert.strictEqual(transaction.requiresReconnect, true)
  transaction.reset()

  let releaseWrite
  const slow = transaction.run(() => new Promise(resolve => { releaseWrite = resolve }))
  await tick()
  assert.throws(() => transaction.assertAvailable(), /等待上一条命令/)
  releaseWrite()
  await slow

  assert.strictEqual(
    extractText('AT+BOND=1', {
      prefix: 'AT+BOND=',
      mapping: [{ value: '0', label: '未绑定' }, { value: '1', label: '已绑定' }],
    }),
    '已绑定',
  )

  let releaseQueue
  let firstWrite = true
  const queue = new WriteQueue(async () => {
    if (firstWrite) {
      firstWrite = false
      await new Promise(resolve => { releaseQueue = resolve })
    }
  })
  const queuedFirst = queue.enqueue(new ArrayBuffer(1))
  await tick()
  let idleResolved = false
  const idle = queue.waitForIdle().then(() => { idleResolved = true })
  const queuedSecond = queue.enqueue(new ArrayBuffer(1))
  releaseQueue()
  await Promise.all([queuedFirst, queuedSecond, idle])
  assert.strictEqual(idleResolved, true)
  console.log('Text transaction regression tests PASS')
}

function testColorConversion() {
  const hueCases = [
    [0, '#FF0000'], [60, '#FFFF00'], [120, '#00FF00'],
    [180, '#00FFFF'], [240, '#0000FF'], [300, '#FF00FF'],
  ]
  for (const [hue, hex] of hueCases) {
    assert.strictEqual(colors.hueToHex(hue), hex)
    assert.strictEqual(colors.hexToHue(hex), hue)
  }
  assert.deepStrictEqual(colors.hexToRgb('#12A0FF'), { r: 0x12, g: 0xA0, b: 0xFF })
  assert.strictEqual(colors.hexToHue('#FFFFFF'), 0)
  assert.throws(() => colors.hexToRgb('red'), /颜色格式无效/)
}

function testFixedFrameParser() {
  const schema = heatSchema()
  const payload = [0x55, 0xAA, 0x80, 0, 1, 0x02, 0x58, 3, 41, 55, 2, 86, 0]
  const frame = withComplement(payload)
  const result = parser.parseFrame(frame.buffer, schema)
  assert.strictEqual(result.fields.power.value, 0x80)
  assert.strictEqual(result.fields.power.label, '充电')
  assert.strictEqual(result.fields.timerValue.value, 600)
  assert.strictEqual(result.fields.temperature.value, 41)
  assert.strictEqual(result.fields.battery.unit, '%')

  const wrongHeader = new Uint8Array(frame)
  wrongHeader[0] = 0x54
  const corrected = withComplement(Array.from(wrongHeader.slice(0, -1)))
  wrongHeader[wrongHeader.length - 1] = corrected[corrected.length - 1]
  assert.throws(() => parser.parseFrame(wrongHeader.buffer, schema), /header 不匹配/)

  const wrongChecksum = new Uint8Array(frame)
  wrongChecksum[wrongChecksum.length - 1] ^= 0x01
  assert.throws(() => parser.parseFrame(wrongChecksum.buffer, schema), /接收校验失败/)
  assert.throws(() => parser.parseFrame(frame.buffer.slice(0, -1), schema), /帧长度错误/)

  const decoder = new parser.FrameStreamDecoder(schema)
  let decoded = decoder.push(frame.slice(0, 5).buffer)
  assert.strictEqual(decoded.frames.length, 0)
  decoded = decoder.push(Uint8Array.from([...frame.slice(5), ...frame]).buffer)
  assert.strictEqual(decoded.frames.length, 2)
  assert.strictEqual(decoded.frames[0].parsed.fields.timerValue.value, 600)
}

function testSchemaValidation() {
  const schema = heatSchema()
  assert.deepStrictEqual(parser.validateFrameSchema(schema), [])
  schema.fields[2].name = 'power'
  assert(parser.validateFrameSchema(schema).some(error => error.includes('字段名重复')))

  const misplacedChecksum = heatSchema()
  const checksum = misplacedChecksum.fields.pop()
  misplacedChecksum.fields.splice(1, 0, checksum)
  assert(parser.validateFrameSchema(misplacedChecksum).some(error => error.includes('必须位于帧尾')))

  const invalidBits = heatSchema()
  invalidBits.fields[1].mask = 0x100
  invalidBits.fields[1].bitShift = 8
  const bitErrors = parser.validateFrameSchema(invalidBits)
  assert(bitErrors.some(error => error.includes('位掩码超出字段位宽')))
  assert(bitErrors.some(error => error.includes('位移超出字段位宽')))

  const raw = types.createDefaultFrameSchema(checksumConfig('sum8'))
  raw.mode = 'raw'
  assert.deepStrictEqual(parser.validateFrameSchema(raw), [])

  const legacyNotify = types.createDefaultFrameSchema(checksumConfig('sum8'))
  assert.deepStrictEqual(parser.validateFrameSchema(legacyNotify), [])
}

function lengthSchema() {
  return {
    direction: 'rx',
    mode: 'length-field-frame',
    maxFrameLength: 32,
    lengthFieldId: 'field_length',
    lengthAdjustment: 0,
    checksum: checksumConfig('sum8'),
    fields: [
      field('header', 'header', { byteLength: 2, fixedBytes: [0xAA, 0x55] }),
      { ...field('length', 'length', { valueType: 'uint8' }), id: 'field_length' },
      field('command', 'value', { valueType: 'uint8' }),
      field('payload', 'array', { byteLength: 0, variableLength: true }),
      field('checksum', 'checksum'),
    ],
  }
}

function testLengthFrameStream() {
  const schema = lengthSchema()
  const first = withSum8([0xAA, 0x55, 7, 1, 0x10, 0x11])
  const second = withSum8([0xAA, 0x55, 6, 2, 0x20])
  const parsed = parser.parseFrame(first.buffer, schema)
  assert.deepStrictEqual(parsed.fields.payload.value, [0x10, 0x11])

  const decoder = new parser.FrameStreamDecoder(schema)
  let result = decoder.push(first.slice(0, 3).buffer)
  assert.strictEqual(result.frames.length, 0)
  result = decoder.push(Uint8Array.from([...first.slice(3), ...second]).buffer)
  assert.strictEqual(result.frames.length, 2)
  assert.strictEqual(result.frames[1].parsed.fields.command.value, 2)

  const damaged = new Uint8Array(first)
  damaged[damaged.length - 1] ^= 1
  result = decoder.push(Uint8Array.from([0, 1, ...damaged, ...second]).buffer)
  assert.strictEqual(result.frames.length, 1)
  assert(result.errors.some(error => error.includes('丢弃帧头前')))
  assert(result.errors.some(error => error.includes('校验失败')))

  const badLength = Uint8Array.from([0xAA, 0x55, 0xFF, ...second])
  result = decoder.push(badLength.buffer)
  assert.strictEqual(result.frames.length, 1)
  assert(result.errors.some(error => error.includes('帧长 255 无效')))

  const inserted = lengthSchema()
  inserted.checksum = { ...checksumConfig('sum8'), placement: 'insert', insertOffset: 4 }
  inserted.fields.push(field('tail', 'tail', { fixedBytes: [0xEE] }))
  const insertedPayload = [0xAA, 0x55, 8, 3, 0x30, 0x31, 0xEE]
  const checksum = insertedPayload.reduce((sum, byte) => (sum + byte) & 0xFF, 0)
  const insertedFrame = Uint8Array.from([...insertedPayload.slice(0, 6), checksum, 0xEE])
  insertedFrame[2] = insertedFrame.length
  const correctedChecksum = Array.from(insertedFrame)
    .filter((_byte, index) => index !== 6)
    .reduce((sum, byte) => (sum + byte) & 0xFF, 0)
  insertedFrame[6] = correctedChecksum
  assert.deepStrictEqual(parser.parseFrame(insertedFrame.buffer, inserted).fields.payload.value, [0x30, 0x31])
}

function testGattPropertyResolution() {
  const gatt = require('../tmp/framework-test/gatt-properties.js')
  const actual = {
    read: true,
    write: false,
    writeDefault: false,
    writeNoResponse: true,
    notify: true,
    indicate: false,
  }
  assert.strictEqual(gatt.resolveGattProperty(['write', 'writeNoResponse'], actual), 'writeNoResponse')
  assert.strictEqual(gatt.resolveGattProperty(['writeNoResponse', 'write'], {
    ...actual, write: true,
  }), 'writeNoResponse')
  assert.strictEqual(gatt.resolveGattProperty(['write', 'writeNoResponse'], {
    ...actual, write: true,
  }), 'write')
  assert.strictEqual(gatt.resolveGattProperty(['indicate', 'notify'], actual), 'notify')
  assert.strictEqual(gatt.resolveGattProperty(['write'], actual), undefined)
  assert.deepStrictEqual(gatt.listActualGattProperties(actual), ['writeNoResponse', 'notify', 'read'])
}

function testFieldBindingValidation() {
  const card = types.createEmptyCard()
  card.protocol.receiveFrame = heatSchema()
  const display = types.createDefaultControl('display', 0)
  display.fieldName = 'temperature'
  card.controls = [display]
  card.gatt = {
    write: { serviceUuid: 'FFF0', characteristicUuid: 'FFF1', properties: ['write', 'writeNoResponse'] },
    rx: { serviceUuid: 'FFF0', characteristicUuid: 'FFF2', properties: ['notify', 'indicate'] },
    read: { serviceUuid: 'FFF0', characteristicUuid: 'FFF3', properties: ['read'] },
  }
  assert.strictEqual(types.validateCard(card).valid, true)
  card.gatt.write.properties = ['notify']
  assert(types.validateCard(card).errors.some(error => error.includes('写入端点只允许配置')))
  card.gatt.write = { serviceUuid: 'FFF0', characteristicUuid: 'FFF1', expected: 'writeNoResponse' }
  assert.strictEqual(types.validateCard(card).valid, true)
  display.fieldName = 'missing'
  assert(types.validateCard(card).errors.some(error => error.includes('绑定的接收字段')))
}

function testCardConfigTransfer() {
  const storage = {}
  global.wx = {
    getStorageSync(key) { return storage[key] ?? '' },
    setStorageSync(key, value) { storage[key] = value },
  }
  const source = types.createEmptyCard()
  source.name = 'AI 导入样例'
  source.device = {
    deviceId: 'private-device-id',
    name: '原设备',
    advertisedServiceUuids: ['FFF0'],
    lastSeenAt: 123,
  }
  source.controls = [types.createDefaultControl('pairing', 0)]
  source.gatt = {
    write: { serviceUuid: 'FFF0', characteristicUuid: 'FFF1', expected: 'writeNoResponse' },
    rx: { serviceUuid: 'FFF0', characteristicUuid: 'FFF2', expected: 'notify' },
  }
  const exported = transfer.serializeCardConfig(source)
  assert(!exported.includes('private-device-id'))
  const parsed = transfer.parseCardConfigText(exported)
  const store = new (require('../tmp/framework-test/custom-card-store.js').CustomCardStore)()
  const imported = store.importCard(parsed)
  assert.notStrictEqual(imported.id, source.id)
  assert.strictEqual(imported.status, 'draft')
  assert.strictEqual(imported.device, undefined)
  assert.strictEqual(imported.controls[0].type, 'pairing')
  assert.notStrictEqual(imported.controls[0].id, source.controls[0].id)
  assert.deepStrictEqual(imported.gatt.write.properties, ['writeNoResponse'])
  assert.deepStrictEqual(imported.gatt.rx.properties, ['notify'])
  assert.strictEqual(imported.gatt.write.expected, undefined)
  const preview = store.previewImport(parsed)
  const previewId = preview.id
  const previewControlId = preview.controls[0].id
  const committedPreview = store.commitImportPreview(preview)
  assert.strictEqual(committedPreview.id, previewId)
  assert.strictEqual(committedPreview.controls[0].id, previewControlId)
  assert.throws(() => store.commitImportPreview(preview), /已存在/)
  assert.throws(() => transfer.parseCardConfigText('{bad json'), /JSON/)
}

function testJumpRopeSportDashboardCard() {
  const fs = require('fs')
  const path = require('path')
  const text = fs.readFileSync(path.join(__dirname,
    '../test-cards/BLE_JumpRope_Sport_Dashboard_V1.json'), 'utf8')
  const card = transfer.parseCardConfigText(text)
  assert.strictEqual(card.ui.template, 'sport-dashboard')
  assert.strictEqual(card.controls.length, 18)
  assert.strictEqual(types.validateCard(card).valid, true)

  const txButtons = card.controls.filter(control => control.type === 'button')
  assert.strictEqual(txButtons.length, 8)
  for (const control of txButtons) {
    const bytes = Array.from(new Uint8Array(codec.compileCommand(control.command, undefined, card.protocol)))
    const expectedChecksum = bytes.slice(0, -1)
      .reduce((sum, byte) => (sum + byte) & 0xFF, 0)
    assert.strictEqual(bytes[1], bytes.length, control.label + ' length byte mismatch')
    assert.strictEqual(bytes[bytes.length - 1], expectedChecksum, control.label + ' sum8 checksum mismatch')
  }

  const raw = [
    0x5A, 0x14, 0x03, 100,
    0x01, 0xF4,
    0x03, 0xE8,
    0x00, 0x3C,
    0x00, 0x1E,
    2,
    0x00, 0x09,
    0,
    60,
    0x00, 0x64,
  ]
  const checksum = raw.reduce((sum, byte) => (sum + byte) & 0xFF, 0)
  const parsed = parser.parseFrame(Uint8Array.from([...raw, checksum]).buffer, card.protocol.receiveFrame)
  const receive = require('../tmp/framework-test/receive-parser.js')
  const expected = {
    current_count: 500,
    runtime: 60,
    battery: 100,
    calories_raw: 100,
    rope_failures: 2,
    consecutive_count: 9,
  }
  for (const [id, value] of Object.entries(expected)) {
    const control = card.controls.find(item => item.id === id)
    assert(control && control.type === 'display', 'Missing sport metric ' + id)
    assert.strictEqual(receive.decodeNumeric(parsed.payload, control.byteOffset, control.valueType), value,
      id + ' receive offset mismatch')
    assert.strictEqual(control.commandOffset, 2)
    assert.strictEqual(control.commandValue, 3)
  }
  assert(!txButtons.some(control => /开始训练|暂停|结束训练/.test(control.label)),
    'Unconfirmed training lifecycle commands must not be exposed as executable controls')
}

function testVersion2Migration() {
  const storage = {}
  global.wx = {
    getStorageSync(key) { return storage[key] ?? '' },
    setStorageSync(key, value) { storage[key] = value },
  }
  storage.ble_custom_cards_v1 = {
    schemaVersion: 2,
    cards: [{
      schemaVersion: 2,
      id: 'legacy_card',
      status: 'draft',
      name: 'Legacy',
      icon: 'control',
      color: '#0EA5A0',
      description: '',
      gatt: {},
      protocol: {
        checksum: checksumConfig('none'),
        receiveChecksum: checksumConfig('none'),
        lengthAdjustment: 0,
      },
      controls: [],
      createdAt: 1,
      updatedAt: 1,
    }],
  }
  const store = require('../tmp/framework-test/custom-card-store.js').customCardStore
  const cards = store.list()
  assert.strictEqual(cards.length, 1)
  assert.strictEqual(cards[0].schemaVersion, 4)
  assert.strictEqual(cards[0].protocol.receiveFrame.mode, 'single-notify-frame')
  assert.strictEqual(cards[0].protocol.receiveText.encoding, 'hex')
  assert.deepStrictEqual(cards[0].protocol.receiveFrame.fields, [])

  const v3Card = {
    ...cards[0],
    schemaVersion: 3,
    protocol: {
      checksum: cards[0].protocol.checksum,
      receiveChecksum: cards[0].protocol.receiveChecksum,
      receiveFrame: cards[0].protocol.receiveFrame,
      lengthAdjustment: 0,
    },
  }
  storage.ble_custom_cards_v1 = { schemaVersion: 3, cards: [v3Card] }
  const migratedV3 = store.list()
  assert.strictEqual(migratedV3[0].schemaVersion, 4)
  assert.strictEqual(migratedV3[0].protocol.receiveText.encoding, 'hex')
}

async function run() {
  testCommandCodec()
  testAsciiCodec()
  await testTextTransactions()
  testColorConversion()
  testFixedFrameParser()
  testSchemaValidation()
  testLengthFrameStream()
  testFieldBindingValidation()
  testGattPropertyResolution()
  testCardConfigTransfer()
  testJumpRopeSportDashboardCard()
  testVersion2Migration()
  console.log('Framework regression tests PASS')
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
