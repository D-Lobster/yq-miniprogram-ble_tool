const assert = require('assert')
const { buildGattInventory } = require('../tmp/gatt-diagnostics-test/common/framework/gatt-inventory.js')
const matcher = require('../tmp/gatt-diagnostics-test/common/framework/device-profile-matcher.js')
const diagnostics = require('../tmp/gatt-diagnostics-test/common/framework/gatt-diagnostics.js')

function flags(overrides = {}) {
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

function makeProfileVariant() {
  return {
    id: 'default',
    label: 'V4 legacy GATT',
    priority: 0,
    fallback: true,
    match: {},
    gatt: {
      write: [{ serviceUuid: 'FFF0', characteristicUuid: 'FFF1', properties: ['writeNoResponse'] }],
      rx: [{ serviceUuid: 'FFF0', characteristicUuid: 'FFF2', properties: ['notify'] }],
      read: [],
    },
  }
}

// Reproduces the real-device inventory shown in the user screenshot:
// Device Information (180A), Heart Rate (180D), Battery Service (180F).
function makeScreenshotInventory() {
  return buildGattInventory([
    {
      uuid: '0000180A-0000-1000-8000-00805F9B34FB',
      isPrimary: true,
      characteristics: [
        { uuid: '00002A23-0000-1000-8000-00805F9B34FB', properties: flags({ read: true }) },
        { uuid: '00002A24-0000-1000-8000-00805F9B34FB', properties: flags({ read: true }) },
        { uuid: '00002A25-0000-1000-8000-00805F9B34FB', properties: flags({ read: true }) },
        { uuid: '00002A26-0000-1000-8000-00805F9B34FB', properties: flags({ read: true }) },
        { uuid: '00002A27-0000-1000-8000-00805F9B34FB', properties: flags({ read: true }) },
        { uuid: '00002A28-0000-1000-8000-00805F9B34FB', properties: flags({ read: true }) },
        { uuid: '00002A29-0000-1000-8000-00805F9B34FB', properties: flags({ read: true }) },
      ],
    },
    {
      uuid: '0000180D-0000-1000-8000-00805F9B34FB',
      isPrimary: true,
      characteristics: [
        { uuid: '00002A37-0000-1000-8000-00805F9B34FB', properties: flags({ notify: true }) },
        { uuid: '00002A38-0000-1000-8000-00805F9B34FB', properties: flags({ read: true }) },
      ],
    },
    {
      uuid: '0000180F-0000-1000-8000-00805F9B34FB',
      isPrimary: true,
      characteristics: [
        { uuid: '00002A19-0000-1000-8000-00805F9B34FB', properties: flags({ read: true, notify: true }) },
      ],
    },
  ], 123456)
}

function testScreenshotDeviceIsRejectedWithActionableReason() {
  const inventory = makeScreenshotInventory()
  const resolution = matcher.resolveDeviceGattEndpoints(makeProfileVariant(), inventory)

  assert.strictEqual(inventory.status, 'complete')
  assert.strictEqual(inventory.serviceCount, 3)
  assert.strictEqual(inventory.characteristicCount, 10)
  assert.strictEqual(resolution.status, 'unresolved')
  assert.strictEqual(resolution.write.status, 'not-found')
  assert.strictEqual(resolution.rx.status, 'not-found')
  assert(resolution.write.attempts.every(item => item.status === 'service-not-found'))
  assert(resolution.rx.attempts.every(item => item.status === 'service-not-found'))

  const summary = diagnostics.buildGattDiagnosisSummary(inventory, resolution)
  assert(summary.includes('未发现配置要求的 Service：FFF0'))
  assert(summary.includes('180A、180D、180F'))
  assert(summary.includes('请重新选择目标设备'))

  const detail = diagnostics.formatGattInventoryDetails(inventory).join('\n')
  assert(detail.includes('Service 1：180A'))
  assert(detail.includes('Characteristic：2A23'))
  assert(detail.includes('Service 2：180D'))
  assert(detail.includes('Characteristic：2A37'))
  assert(detail.includes('Service 3：180F'))
  assert(detail.includes('Characteristic：2A19'))
  assert(!detail.includes('0000180A-0000-1000-8000-00805F9B34FB'))

  const endpoints = diagnostics.formatGattEndpointSummary(resolution).join('\n')
  assert(endpoints.includes('FFF0 / FFF1'))
  assert(endpoints.includes('FFF0 / FFF2'))
  assert(endpoints.includes('未发现目标 Service'))
}

function testPropertyMismatchIsNotReportedAsMissingService() {
  const inventory = buildGattInventory([{
    uuid: 'FFF0',
    isPrimary: true,
    characteristics: [
      { uuid: 'FFF1', properties: flags({ write: true }) },
      { uuid: 'FFF2', properties: flags({ indicate: true }) },
    ],
  }], 123457)
  const resolution = matcher.resolveDeviceGattEndpoints(makeProfileVariant(), inventory)

  assert.strictEqual(resolution.write.status, 'not-found')
  assert.strictEqual(resolution.rx.status, 'not-found')
  assert(resolution.write.attempts.every(item => item.status === 'property-mismatch'))
  assert(resolution.rx.attempts.every(item => item.status === 'property-mismatch'))

  const summary = diagnostics.buildGattDiagnosisSummary(inventory, resolution)
  assert(summary.includes('Properties 不符合要求'))
  assert(summary.includes('writeNoResponse'))
  assert(summary.includes('设备实际支持 write'))
  assert(!summary.includes('未发现配置要求的 Service'))
}

function testCharacteristicMissingIsSpecific() {
  const inventory = buildGattInventory([{
    uuid: 'FFF0',
    isPrimary: true,
    characteristics: [{ uuid: 'FFF3', properties: flags({ read: true }) }],
  }], 123458)
  const resolution = matcher.resolveDeviceGattEndpoints(makeProfileVariant(), inventory)
  const summary = diagnostics.buildGattDiagnosisSummary(inventory, resolution)

  assert(summary.includes('已发现 Service FFF0'))
  assert(summary.includes('未发现所需 Characteristic FFF1'))
}

function testDuplicateServiceIsNotSilentlyAccepted() {
  const inventory = buildGattInventory([
    {
      uuid: 'FFF0',
      isPrimary: true,
      characteristics: [{ uuid: 'FFF1', properties: flags({ writeNoResponse: true }) }],
    },
    {
      uuid: '0000FFF0-0000-1000-8000-00805F9B34FB',
      isPrimary: true,
      characteristics: [{ uuid: 'FFF1', properties: flags({ writeNoResponse: true }) }],
    },
  ], 123459)
  const resolution = matcher.resolveDeviceGattEndpoints(makeProfileVariant(), inventory)
  const summary = diagnostics.buildGattDiagnosisSummary(inventory, resolution)

  assert.strictEqual(resolution.write.status, 'indeterminate')
  assert(summary.includes('重复的 GATT UUID'))
}

function run() {
  testScreenshotDeviceIsRejectedWithActionableReason()
  testPropertyMismatchIsNotReportedAsMissingService()
  testCharacteristicMissingIsSpecific()
  testDuplicateServiceIsNotSilentlyAccepted()
  console.log('GATT diagnostics regression tests PASS')
}

run()
