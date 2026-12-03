const assert = require('assert')
const { CustomGattSession } = require('../tmp/gatt-session-test/common/framework/gatt-session.js')

function makeConnector(properties, options = {}) {
  const writes = []
  let disconnected
  let activeDeviceId = ''
  return {
    writes,
    onDisconnected(callback) { disconnected = callback },
    async connect(deviceId) { activeDeviceId = deviceId },
    getDeviceId() { return activeDeviceId },
    async discoverAllServices() {
      return [{
        uuid: 'FFF0',
        isPrimary: true,
        characteristics: [
          { uuid: 'FFF1', properties },
          { uuid: 'FFF2', properties: { read: false, write: false, writeDefault: false, writeNoResponse: false, notify: true, indicate: false } },
        ],
      }]
    },
    async setMtu() { return 20 },
    async write(service, characteristic, payload, writeType) {
      writes.push({ service, characteristic, payload, writeType })
      if (options.writeError) throw options.writeError
    },
    async subscribeNotify() {},
    onNotify() {},
    async disconnect() { activeDeviceId = '' },
    async read() { return new ArrayBuffer(0) },
    triggerDisconnect() { if (disconnected) disconnected() },
  }
}

async function run() {
  const baseProperties = {
    read: false,
    write: false,
    writeDefault: false,
    writeNoResponse: true,
    notify: false,
    indicate: false,
  }

  let connector = makeConnector(baseProperties)
  let session = new CustomGattSession(() => connector)
  let readyMessage = ''
  session.onStateChange((state, message) => {
    if (state === 'ready') readyMessage = message || ''
  })
  await session.connect('card-1', 'device-1', {
    write: { serviceUuid: 'FFF0', characteristicUuid: 'FFF1', properties: ['write', 'writeNoResponse'] },
  })
  assert(readyMessage.includes('Write Without Response'))
  assert(readyMessage.includes('writeNoResponse'))
  await session.write(new ArrayBuffer(2))
  assert.strictEqual(connector.writes.length, 1)
  assert.strictEqual(connector.writes[0].writeType, 'writeNoResponse')
  await session.disconnect('user')

  connector = makeConnector({ ...baseProperties, write: true })
  session = new CustomGattSession(() => connector)
  await session.connect('card-2', 'device-2', {
    write: { serviceUuid: 'FFF0', characteristicUuid: 'FFF1', properties: ['writeNoResponse', 'write'] },
  })
  await session.write(new ArrayBuffer(1))
  assert.strictEqual(connector.writes[0].writeType, 'writeNoResponse')
  await session.disconnect('user')

  connector = makeConnector({ ...baseProperties, write: true })
  session = new CustomGattSession(() => connector)
  await session.connect('card-3', 'device-3', {
    write: { serviceUuid: 'FFF0', characteristicUuid: 'FFF1', expected: 'write' },
  })
  await session.write(new ArrayBuffer(1))
  assert.strictEqual(connector.writes[0].writeType, 'write')
  await session.disconnect('user')

  connector = makeConnector(baseProperties)
  session = new CustomGattSession(() => connector)
  await assert.rejects(
    session.connect('card-4', 'device-4', {
      write: { serviceUuid: 'FFF0', characteristicUuid: 'FFF1', properties: ['write'] },
    }),
    /规则要求：write；设备实际支持：writeNoResponse/,
  )
  assert.strictEqual(connector.writes.length, 0)

  connector = makeConnector(baseProperties, { writeError: { code: 10007 } })
  session = new CustomGattSession(() => connector)
  await session.connect('card-5', 'device-5', {
    write: { serviceUuid: 'FFF0', characteristicUuid: 'FFF1', properties: ['writeNoResponse'] },
  })
  await assert.rejects(session.write(new ArrayBuffer(1)), /\[10007\].*规则允许属性.*设备发现属性.*未自动重试/)
  assert.strictEqual(connector.writes.length, 1)
  await session.disconnect('user')

  // Security-required ATT failures are surfaced to the OS-managed security flow;
  // the GATT session must never retry a potentially non-idempotent control write.
  const securityModule = require('../tmp/gatt-session-test/common/ble/ble-security-manager.js')
  connector = makeConnector(baseProperties, {
    writeError: { message: 'GATT_INSUFFICIENT_AUTHENTICATION', rawMessage: 'GATT_INSUFFICIENT_AUTHENTICATION' },
  })
  session = new CustomGattSession(() => connector)
  await session.connect('card-security', 'device-security', {
    write: { serviceUuid: 'FFF0', characteristicUuid: 'FFF1', properties: ['writeNoResponse'] },
  })
  await assert.rejects(session.write(new ArrayBuffer(1)), /设备要求 BLE 身份认证/)
  assert.strictEqual(connector.writes.length, 1, 'security failure must not auto-retry control writes')
  assert.strictEqual(securityModule.bleSecurityManager.getSnapshot('device-security').state, 'security-required')
  await session.disconnect('user')

  console.log('GATT session auto-property + security regression tests PASS')
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
