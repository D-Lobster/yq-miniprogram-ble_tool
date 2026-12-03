const assert = require('assert')
const binding = require('../tmp/device-profile-binding-test/common/framework/device-profile-binding.js')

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

function services() {
  return [{
    uuid: 'FFF0',
    isPrimary: true,
    characteristics: [
      { uuid: 'FFF1', properties: flags({ writeNoResponse: true }) },
      { uuid: 'FFF2', properties: flags({ notify: true }) },
      { uuid: 'FFF3', properties: flags({ read: true }) },
    ],
  }]
}

function makeProfile(id = 'profile_binding') {
  return {
    schemaVersion: 5,
    id,
    name: 'YQ BLE Device',
    matchRules: {
      advertisedName: { prefixes: ['YQ-'] },
      advertisedServiceUuidsAnyOf: ['FFF0'],
    },
    variants: [
      {
        id: 'gatt_v2',
        label: 'GATT V2',
        priority: 10,
        fallback: false,
        match: {
          gattFingerprint: {
            requiredServiceUuids: ['FFF0'],
            requiredCharacteristics: [{
              serviceUuid: 'FFF0',
              characteristicUuid: 'FFF1',
              propertiesAnyOf: ['writeNoResponse'],
            }],
          },
        },
        gatt: {
          write: [{ serviceUuid: 'FFF0', characteristicUuid: 'FFF1', properties: ['writeNoResponse'] }],
          rx: [{ serviceUuid: 'FFF0', characteristicUuid: 'FFF2', properties: ['notify'] }],
          read: [{ serviceUuid: 'FFF0', characteristicUuid: 'FFF3', properties: ['read'] }],
          mtu: 247,
        },
      },
      {
        id: 'fallback',
        label: 'Fallback',
        priority: 0,
        fallback: true,
        gatt: { write: [], rx: [], read: [] },
      },
    ],
  }
}

function asciiBuffer(text) {
  return Uint8Array.from(Array.from(text).map(ch => ch.charCodeAt(0))).buffer
}

class FakeConnector {
  constructor(discovered = services(), readBuffer = asciiBuffer('2.1.0')) {
    this.discovered = discovered
    this.readBuffer = readBuffer
    this.connected = false
    this.connectCalls = []
    this.readCalls = []
    this.disconnectCalls = 0
    this.readError = null
    this.connectError = null
  }

  async connect(deviceId) {
    this.connectCalls.push(deviceId)
    if (this.connectError) throw this.connectError
    this.connected = true
  }

  isConnected() {
    return this.connected
  }

  async discoverGattServicesDetailed() {
    if (!this.connected) throw new Error('not connected')
    return this.discovered
  }

  async read(serviceUuid, characteristicUuid, timeout) {
    this.readCalls.push({ serviceUuid, characteristicUuid, timeout })
    if (this.readError) throw this.readError
    return this.readBuffer
  }

  async disconnect() {
    this.disconnectCalls += 1
    this.connected = false
  }
}

function testAdvertisementMatching() {
  const profile = makeProfile()
  const device = {
    deviceId: 'device-1',
    name: 'YQ',
    localName: 'YQ-Scale-01',
    advertisServiceUUIDs: ['0000FFF0-0000-1000-8000-00805F9B34FB'],
  }

  const selected = binding.matchProfilesForAdvertisement([profile], device)
  assert.strictEqual(selected.status, 'auto-selected')
  assert.strictEqual(selected.selectedProfileId, profile.id)

  const ambiguous = binding.matchProfilesForAdvertisement(
    [profile, makeProfile('profile_duplicate')],
    device,
  )
  assert.strictEqual(ambiguous.status, 'ambiguous')
  assert.strictEqual(ambiguous.selectedProfileId, undefined)

  const missingName = binding.matchProfilesForAdvertisement([profile], {
    deviceId: 'device-2',
    advertisServiceUUIDs: ['FFF0'],
  })
  assert.strictEqual(missingName.status, 'insufficient-evidence')

  const noMatch = binding.matchProfilesForAdvertisement([profile], {
    deviceId: 'device-3',
    name: 'Other Device',
    advertisServiceUUIDs: ['ABCD'],
  })
  assert.strictEqual(noMatch.status, 'not-matched')

  const manualProfile = makeProfile('profile_manual')
  manualProfile.matchRules = {}
  const manual = binding.matchProfilesForAdvertisement([manualProfile], device)
  assert.strictEqual(manual.status, 'manual-selection-required')
  assert.strictEqual(manual.candidates[0].status, 'manual-selection-required')
}

function testFirmwareDecoding() {
  assert.strictEqual(binding.decodeFirmwareVersion(asciiBuffer('2.1.0'), 'ascii'), '2.1.0')
  assert.strictEqual(binding.decodeFirmwareVersion(
    Uint8Array.from([0x2, 0xAF, 0x00]).buffer,
    'hex',
  ), '02AF00')
  assert.strictEqual(binding.decodeFirmwareVersion(
    Uint8Array.from([0xE4, 0xB8, 0xAD]).buffer,
    'utf8',
  ), '中')
  assert.throws(() => binding.decodeFirmwareVersion(
    Uint8Array.from([0xFF]).buffer,
    'utf8',
  ), /UTF-8/)
  assert.throws(() => binding.decodeFirmwareVersion(
    Uint8Array.from([0x80]).buffer,
    'ascii',
  ), /ASCII/)
}

async function testGattFingerprintInspection() {
  const profile = makeProfile()
  const connector = new FakeConnector()
  const engine = new binding.DeviceProfileBindingEngine(() => connector)
  const result = await engine.inspectDevice(profile, 'device-1')

  assert.strictEqual(result.status, 'ready')
  assert.strictEqual(result.profileId, profile.id)
  assert.strictEqual(result.selectedVariantId, 'gatt_v2')
  assert.strictEqual(result.gattProfile.write.properties[0], 'writeNoResponse')
  assert.strictEqual(result.gattProfile.rx.properties[0], 'notify')
  assert.strictEqual(result.gattProfile.read.properties[0], 'read')
  assert.strictEqual(result.gattProfile.mtu, 247)
  assert.strictEqual(connector.connectCalls.length, 1)
  assert.strictEqual(connector.readCalls.length, 0)
  assert.strictEqual(connector.disconnectCalls, 1)
  assert.strictEqual(connector.connected, false)
}

async function testExplicitFirmwareVersionRead() {
  const profile = makeProfile()
  profile.variants[0].match = {
    firmwareVersion: {
      serviceUuid: 'FFF0',
      characteristicUuid: 'FFF3',
      encoding: 'ascii',
      exact: ['2.1.0'],
    },
  }

  const connector = new FakeConnector()
  const engine = new binding.DeviceProfileBindingEngine(() => connector)
  const result = await engine.inspectDevice(profile, 'device-2')

  assert.strictEqual(result.status, 'ready')
  assert.strictEqual(result.selectedVariantId, 'gatt_v2')
  assert.deepStrictEqual(result.firmwareEvidence, [{
    serviceUuid: 'FFF0',
    characteristicUuid: 'FFF3',
    encoding: 'ascii',
    value: '2.1.0',
  }])
  assert.strictEqual(connector.readCalls.length, 1)
  assert.strictEqual(connector.readCalls[0].timeout, 5000)
  assert.strictEqual(connector.disconnectCalls, 1)
}

async function testSameFirmwareEndpointReadOnceAcrossEncodings() {
  const profile = makeProfile()
  profile.variants[0].match = {
    firmwareVersion: {
      serviceUuid: 'FFF0',
      characteristicUuid: 'FFF3',
      encoding: 'ascii',
      prefixes: ['2.'],
    },
  }
  profile.variants.unshift({
    id: 'hex_variant',
    label: 'Hex version branch',
    priority: 20,
    fallback: false,
    match: {
      firmwareVersion: {
        serviceUuid: 'FFF0',
        characteristicUuid: 'FFF3',
        encoding: 'hex',
        exact: ['FF'],
      },
    },
    gatt: JSON.parse(JSON.stringify(profile.variants[0].gatt)),
  })

  const connector = new FakeConnector()
  const engine = new binding.DeviceProfileBindingEngine(() => connector)
  const result = await engine.inspectDevice(profile, 'device-2b')

  assert.strictEqual(result.status, 'ready')
  assert.strictEqual(result.selectedVariantId, 'gatt_v2')
  assert.strictEqual(connector.readCalls.length, 1)
  assert.strictEqual(result.firmwareEvidence.length, 2)
  assert(result.firmwareEvidence.some(item => item.encoding === 'ascii' && item.value === '2.1.0'))
  assert(result.firmwareEvidence.some(item => item.encoding === 'hex' && item.value === '322E312E30'))
}

async function testFirmwareReadFailureDoesNotGuess() {
  const profile = makeProfile()
  profile.variants[0].match = {
    firmwareVersion: {
      serviceUuid: 'FFF0',
      characteristicUuid: 'FFF3',
      encoding: 'ascii',
      prefixes: ['2.'],
    },
  }

  const connector = new FakeConnector()
  connector.readError = new Error('mock read timeout')
  const engine = new binding.DeviceProfileBindingEngine(() => connector)
  const result = await engine.inspectDevice(profile, 'device-3')

  assert.strictEqual(result.status, 'variant-unresolved')
  assert.strictEqual(result.variantSelection.status, 'indeterminate')
  assert.strictEqual(result.firmwareEvidence.length, 0)
  assert.strictEqual(result.firmwareReadFailures[0].reason, 'read-failed')
  assert.strictEqual(connector.disconnectCalls, 1)
}

async function testMissingFirmwareEndpointFallsBackDeterministically() {
  const profile = makeProfile()
  profile.variants[0].match = {
    firmwareVersion: {
      serviceUuid: 'FFF0',
      characteristicUuid: 'FFFF',
      encoding: 'ascii',
      exact: ['2.1.0'],
    },
  }
  profile.variants[0].gatt.read = [
    { serviceUuid: 'FFF0', characteristicUuid: 'FFFF', properties: ['read'] },
  ]

  const connector = new FakeConnector()
  const engine = new binding.DeviceProfileBindingEngine(() => connector)
  const result = await engine.inspectDevice(profile, 'device-4')

  assert.strictEqual(result.status, 'endpoints-unresolved')
  assert.strictEqual(result.variantSelection.selectedVariant.id, 'fallback')
  assert.strictEqual(result.firmwareReadFailures[0].reason, 'characteristic-not-found')
  assert.strictEqual(connector.readCalls.length, 0)
  assert.strictEqual(connector.disconnectCalls, 1)
}

async function testDiscoveryErrorAndConnectionErrorCleanup() {
  const profile = makeProfile()
  const discoveryErrorConnector = new FakeConnector()
  discoveryErrorConnector.discovered = []
  discoveryErrorConnector.discoverGattServicesDetailed = async () => {
    throw new Error('mock discovery failure')
  }
  const discoveryEngine = new binding.DeviceProfileBindingEngine(() => discoveryErrorConnector)
  await assert.rejects(discoveryEngine.inspectDevice(profile, 'device-5'), /mock discovery failure/)
  assert.strictEqual(discoveryErrorConnector.disconnectCalls, 1)

  const connectionErrorConnector = new FakeConnector()
  connectionErrorConnector.connectError = new Error('mock connection failure')
  const connectionEngine = new binding.DeviceProfileBindingEngine(() => connectionErrorConnector)
  await assert.rejects(connectionEngine.inspectDevice(profile, 'device-6'), /mock connection failure/)
  assert.strictEqual(connectionErrorConnector.disconnectCalls, 1)
}

async function testCancelInvalidatesLateConnectAndReleasesEngine() {
  const profile = makeProfile()
  const connector = new FakeConnector()
  let finishConnect
  connector.connect = () => new Promise(resolve => {
    finishConnect = () => {
      connector.connected = true
      resolve()
    }
  })

  let factoryCalls = 0
  const nextConnector = new FakeConnector()
  const engine = new binding.DeviceProfileBindingEngine(() => {
    factoryCalls += 1
    return factoryCalls === 1 ? connector : nextConnector
  })
  const pending = engine.inspectDevice(profile, 'device-7')
  await Promise.resolve()
  await Promise.resolve()
  assert.strictEqual(typeof finishConnect, 'function')

  await engine.cancel()
  finishConnect()
  await assert.rejects(pending, /已取消/)
  assert.strictEqual(connector.connected, false)

  // Cancellation must release the same engine's busy guard once the late connect settles.
  const next = await engine.inspectDevice(profile, 'device-8')
  assert.strictEqual(next.status, 'ready')
  assert.strictEqual(nextConnector.disconnectCalls, 1)
}

async function run() {
  testAdvertisementMatching()
  testFirmwareDecoding()
  await testGattFingerprintInspection()
  await testExplicitFirmwareVersionRead()
  await testSameFirmwareEndpointReadOnceAcrossEncodings()
  await testFirmwareReadFailureDoesNotGuess()
  await testMissingFirmwareEndpointFallsBackDeterministically()
  await testDiscoveryErrorAndConnectionErrorCleanup()
  await testCancelInvalidatesLateConnectAndReleasesEngine()
  console.log('Device Profile Binding regression tests PASS')
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
