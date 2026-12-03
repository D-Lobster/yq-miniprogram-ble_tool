const assert = require('assert')
const {
  buildGattInventory,
  discoverGattInventory,
  getGattInventoryStructureKey,
} = require('../tmp/gatt-inventory-test/common/framework/gatt-inventory.js')

const LONG_FFF0 = '0000FFF0-0000-1000-8000-00805F9B34FB'
const LONG_FFF1 = '0000FFF1-0000-1000-8000-00805F9B34FB'
const LONG_FFF2 = '0000FFF2-0000-1000-8000-00805F9B34FB'

function props(overrides = {}) {
  return {
    read: false,
    write: false,
    writeDefault: false,
    writeNoResponse: false,
    notify: false,
    indicate: false,
    ...overrides,
  }
}

function testInventoryNormalizationAndStableOrder() {
  const input = [
    {
      uuid: 'FFF1',
      isPrimary: false,
      characteristics: [
        { uuid: 'FFF3', properties: props({ indicate: true }) },
        { uuid: 'FFF2', properties: props({ notify: true, read: true }) },
      ],
    },
    {
      uuid: 'FFF0',
      isPrimary: true,
      characteristics: [
        { uuid: 'FFF1', properties: props({ write: true, writeDefault: true, writeNoResponse: true }) },
      ],
    },
  ]

  const inventory = buildGattInventory(input, 100)
  assert.strictEqual(inventory.schemaVersion, 1)
  assert.strictEqual(inventory.status, 'complete')
  assert.strictEqual(inventory.serviceCount, 2)
  assert.strictEqual(inventory.characteristicCount, 3)
  assert.strictEqual(inventory.services[0].normalizedUuid, LONG_FFF0)
  assert.strictEqual(inventory.services[1].normalizedUuid, '0000FFF1-0000-1000-8000-00805F9B34FB')
  assert.deepStrictEqual(inventory.services[0].characteristics[0].propertyNames, [
    'write', 'writeDefault', 'writeNoResponse',
  ])
  assert.deepStrictEqual(inventory.services[1].characteristics.map(c => c.normalizedUuid), [
    LONG_FFF2,
    '0000FFF3-0000-1000-8000-00805F9B34FB',
  ])

  const reversed = buildGattInventory([...input].reverse(), 999)
  assert.strictEqual(
    getGattInventoryStructureKey(inventory),
    getGattInventoryStructureKey(reversed),
    'service order and discovery timestamp must not change structural key',
  )

  const duplicateServiceOrderA = [
    { uuid: 'FFF0', isPrimary: true, characteristics: [
      { uuid: 'FFF1', properties: props({ read: true }) },
      { uuid: 'FFF1', properties: props({ notify: true }) },
    ] },
    { uuid: 'FFF0', isPrimary: false, characteristics: [
      { uuid: 'FFF2', properties: props({ indicate: true }) },
    ] },
  ]
  const duplicateServiceOrderB = [...duplicateServiceOrderA].reverse().map(service => ({
    ...service,
    characteristics: [...service.characteristics].reverse(),
  }))
  assert.strictEqual(
    getGattInventoryStructureKey(buildGattInventory(duplicateServiceOrderA, 1)),
    getGattInventoryStructureKey(buildGattInventory(duplicateServiceOrderB, 2)),
    'duplicate UUID entries must also sort deterministically',
  )
}

function testDuplicateAndInvalidUuidDiagnostics() {
  const inventory = buildGattInventory([
    {
      uuid: 'FFF0',
      isPrimary: true,
      characteristics: [
        { uuid: 'FFF1', properties: props({ read: true }) },
        { uuid: LONG_FFF1, properties: props({ notify: true }) },
        { uuid: 'not-a-uuid', properties: props() },
      ],
    },
    {
      uuid: LONG_FFF0,
      isPrimary: true,
      characteristics: [],
    },
    {
      uuid: 'also-not-a-uuid',
      isPrimary: false,
      characteristics: [],
    },
  ], 200)

  assert(inventory.services.filter(service => service.duplicateUuid).length === 2)
  const serviceWithCharacteristics = inventory.services.find(service => service.characteristics.length === 3)
  assert(serviceWithCharacteristics)
  assert(serviceWithCharacteristics.characteristics[0].duplicateUuid)
  assert(serviceWithCharacteristics.characteristics[1].duplicateUuid)
  assert(inventory.diagnostics.some(d => d.code === 'DUPLICATE_SERVICE_UUID'))
  assert(inventory.diagnostics.some(d => d.code === 'DUPLICATE_CHARACTERISTIC_UUID'))
  assert(inventory.diagnostics.some(d => d.code === 'INVALID_SERVICE_UUID'))
  assert(inventory.diagnostics.some(d => d.code === 'INVALID_CHARACTERISTIC_UUID'))
}

function testPartialAndEmptyInventory() {
  const partial = buildGattInventory([
    { uuid: 'FFF0', isPrimary: true, characteristics: null, error: 'service read failed' },
    { uuid: 'FFF1', isPrimary: true, characteristics: [] },
  ], 300)
  assert.strictEqual(partial.status, 'partial')
  assert.strictEqual(partial.services[0].discoveryStatus, 'error')
  assert.strictEqual(partial.services[0].error, 'service read failed')
  assert(partial.diagnostics.some(d => d.code === 'CHARACTERISTIC_DISCOVERY_FAILED'))

  const empty = buildGattInventory([], 400)
  assert.strictEqual(empty.status, 'complete')
  assert.strictEqual(empty.serviceCount, 0)
  assert(empty.diagnostics.some(d => d.code === 'NO_SERVICES'))
}

async function testConnectorContinuesAfterOneServiceFails() {
  global.wx = {
    getSystemInfoSync() { return { platform: 'ios' } },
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
    getBLEDeviceServices({ success }) {
      success({
        services: [
          { uuid: 'FFF0', isPrimary: true },
          { uuid: 'FFF1', isPrimary: true },
          { uuid: 'FFF2', isPrimary: false },
        ],
      })
    },
    getBLEDeviceCharacteristics({ serviceId, success, fail }) {
      if (serviceId === 'FFF0') {
        fail({ errCode: 10004, errMsg: 'getBLEDeviceCharacteristics:fail service unavailable' })
        return
      }
      if (serviceId === 'FFF1') {
        success({
          characteristics: [{
            uuid: 'FFF2',
            properties: props({ write: true, writeDefault: true, writeNoResponse: true }),
          }],
        })
        return
      }
      success({
        characteristics: [{
          uuid: 'FFF3',
          properties: props({ notify: true, indicate: true }),
        }],
      })
    },
  }

  const { BleConnector } = require('../tmp/gatt-inventory-test/common/ble/ble-connector.js')
  const connector = new BleConnector()
  await connector.connect('inventory-device')

  const detailed = await connector.discoverGattServicesDetailed()
  assert.strictEqual(detailed.length, 3)
  assert.strictEqual(detailed[0].uuid, 'FFF0')
  assert.strictEqual(detailed[0].characteristics, null)
  assert(detailed[0].error)
  assert.strictEqual(detailed[1].characteristics.length, 1)
  assert.strictEqual(detailed[2].characteristics.length, 1)

  const inventory = await discoverGattInventory(connector)
  assert.strictEqual(inventory.status, 'partial')
  assert.strictEqual(inventory.serviceCount, 3)
  assert.strictEqual(inventory.characteristicCount, 2)
  assert(inventory.diagnostics.some(d => d.code === 'CHARACTERISTIC_DISCOVERY_FAILED'))

  await connector.disconnect()
  await assert.rejects(discoverGattInventory(connector), /尚未连接/)
}

async function run() {
  testInventoryNormalizationAndStableOrder()
  testDuplicateAndInvalidUuidDiagnostics()
  testPartialAndEmptyInventory()
  await testConnectorContinuesAfterOneServiceFails()
  console.log('GATT Inventory regression tests PASS')
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
