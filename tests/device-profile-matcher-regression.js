const assert = require('assert')
const { buildGattInventory } = require('../tmp/device-profile-matcher-test/common/framework/gatt-inventory.js')
const matcher = require('../tmp/device-profile-matcher-test/common/framework/device-profile-matcher.js')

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

function inventoryWithMainServices(options = {}) {
  const services = [
    {
      uuid: 'FFF0',
      isPrimary: true,
      characteristics: options.failFff0
        ? null
        : [
            { uuid: 'FFF1', properties: flags({ writeNoResponse: true }) },
            { uuid: 'FFF2', properties: flags({ notify: true }) },
            { uuid: 'FFF3', properties: flags({ read: true }) },
          ],
      ...(options.failFff0 ? { error: 'mock characteristic discovery failure' } : {}),
    },
  ]
  if (options.includeFff1) {
    services.push({
      uuid: 'FFF1',
      isPrimary: true,
      characteristics: options.failFff1
        ? null
        : [{ uuid: 'FFF4', properties: flags({ read: true }) }],
      ...(options.failFff1 ? { error: 'mock higher-priority branch discovery failure' } : {}),
    })
  }
  if (options.duplicateFff0) {
    services.push({
      uuid: '0000FFF0-0000-1000-8000-00805F9B34FB',
      isPrimary: true,
      characteristics: [{ uuid: 'FFF1', properties: flags({ write: true }) }],
    })
  }
  return buildGattInventory(services, 123)
}

function makeProfile() {
  return {
    schemaVersion: 5,
    id: 'profile_matcher_test',
    name: 'Matcher Test Device',
    matchRules: {
      advertisedName: { exact: ['YQ Sensor'], prefixes: ['YQ-'] },
      advertisedServiceUuidsAnyOf: ['180A', 'FFF0'],
    },
    variants: [
      {
        id: 'variant_v2',
        label: 'GATT v2',
        priority: 20,
        fallback: false,
        match: {
          gattFingerprint: {
            requiredServiceUuids: ['FFF0'],
            requiredCharacteristics: [{
              serviceUuid: 'FFF0',
              characteristicUuid: 'FFF1',
              propertiesAnyOf: ['write', 'writeNoResponse'],
            }],
          },
        },
        gatt: {
          write: [
            { serviceUuid: 'FEE0', characteristicUuid: 'FEE1', properties: ['write'] },
            { serviceUuid: 'FFF0', characteristicUuid: 'FFF1', properties: ['write', 'writeNoResponse'] },
          ],
          rx: [{ serviceUuid: 'FFF0', characteristicUuid: 'FFF2', properties: ['notify', 'indicate'] }],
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

function testIdentityRules() {
  const rules = makeProfile().matchRules
  const match = matcher.matchDeviceIdentity(rules, {
    name: 'YQ-Scale-01',
    advertisedServiceUuids: ['180A', 'FFF0'],
  })
  assert.strictEqual(match.status, 'matched')
  assert.deepStrictEqual(match.matchedRules, ['advertisedName', 'advertisedServiceUuidsAnyOf'])

  const mismatch = matcher.matchDeviceIdentity(rules, {
    name: 'Unknown Device',
    advertisedServiceUuids: ['180A'],
  })
  assert.strictEqual(mismatch.status, 'not-matched')
  assert.deepStrictEqual(mismatch.failedRules, ['advertisedName'])

  const missing = matcher.matchDeviceIdentity(rules, { name: 'YQ Sensor' })
  assert.strictEqual(missing.status, 'insufficient-evidence')
  assert.deepStrictEqual(missing.missingEvidence, ['advertisedServiceUuidsAnyOf'])

  const manual = matcher.matchDeviceIdentity({}, {})
  assert.strictEqual(manual.status, 'manual-selection-required')

  const caseSensitive = matcher.matchDeviceIdentity(
    { advertisedName: { exact: ['YQ Sensor'] } },
    { name: 'yq sensor' },
  )
  assert.strictEqual(caseSensitive.status, 'not-matched')
}

function testVariantSelectionAndFallback() {
  const profile = makeProfile()
  const selected = matcher.selectDeviceProfileVariant(profile, inventoryWithMainServices())
  assert.strictEqual(selected.status, 'selected')
  assert.strictEqual(selected.selectedVariant.id, 'variant_v2')

  const noMatchInventory = buildGattInventory([{
    uuid: 'FFF0',
    isPrimary: true,
    characteristics: [{ uuid: 'ABCD', properties: flags({ notify: true }) }],
  }], 124)
  const fallback = matcher.selectDeviceProfileVariant(profile, noMatchInventory)
  assert.strictEqual(fallback.status, 'selected')
  assert.strictEqual(fallback.selectedVariant.id, 'fallback')

  const partial = matcher.selectDeviceProfileVariant(
    profile,
    inventoryWithMainServices({ failFff0: true }),
  )
  assert.strictEqual(partial.status, 'indeterminate')
  assert.strictEqual(partial.selectedVariant, undefined)
}

function testHigherPriorityIndeterminateBlocksLowerMatch() {
  const profile = makeProfile()
  profile.variants.unshift({
    id: 'variant_v3',
    label: 'Higher priority but unknown',
    priority: 30,
    fallback: false,
    match: {
      gattFingerprint: {
        requiredCharacteristics: [{
          serviceUuid: 'FFF1',
          characteristicUuid: 'FFF4',
          propertiesAnyOf: ['read'],
        }],
      },
    },
    gatt: { write: [], rx: [], read: [] },
  })

  const inventory = inventoryWithMainServices({ includeFff1: true, failFff1: true })
  const result = matcher.selectDeviceProfileVariant(profile, inventory)
  assert.strictEqual(result.status, 'indeterminate')
  assert.strictEqual(result.selectedVariant, undefined)
  assert(result.reason.includes('优先级'))
}

function testFirmwareVersionEvidence() {
  const profile = makeProfile()
  profile.variants[0].match = {
    firmwareVersion: {
      serviceUuid: 'FFF0',
      characteristicUuid: 'FFF3',
      encoding: 'ascii',
      prefixes: ['2.'],
    },
  }

  const noRead = matcher.selectDeviceProfileVariant(profile, inventoryWithMainServices())
  assert.strictEqual(noRead.status, 'indeterminate')

  const wrongVersion = matcher.selectDeviceProfileVariant(
    profile,
    inventoryWithMainServices(),
    [{ serviceUuid: 'FFF0', characteristicUuid: 'FFF3', encoding: 'ascii', value: '1.9.0' }],
  )
  assert.strictEqual(wrongVersion.selectedVariant.id, 'fallback')

  const matchingVersion = matcher.selectDeviceProfileVariant(
    profile,
    inventoryWithMainServices(),
    [{ serviceUuid: '0000FFF0-0000-1000-8000-00805F9B34FB', characteristicUuid: 'FFF3', encoding: 'ascii', value: '2.1.0' }],
  )
  assert.strictEqual(matchingVersion.selectedVariant.id, 'variant_v2')

  const wrongEncoding = matcher.selectDeviceProfileVariant(
    profile,
    inventoryWithMainServices(),
    [{ serviceUuid: 'FFF0', characteristicUuid: 'FFF3', encoding: 'utf8', value: '2.1.0' }],
  )
  assert.strictEqual(wrongEncoding.status, 'indeterminate')

  const mixedEncodingProfile = makeProfile()
  mixedEncodingProfile.variants[0].match = {
    firmwareVersion: {
      serviceUuid: 'FFF0',
      characteristicUuid: 'FFF3',
      encoding: 'ascii',
      prefixes: ['2.'],
    },
  }
  mixedEncodingProfile.variants.unshift({
    id: 'hex_variant',
    label: 'Hex version branch',
    priority: 30,
    fallback: false,
    match: {
      firmwareVersion: {
        serviceUuid: 'FFF0',
        characteristicUuid: 'FFF3',
        encoding: 'hex',
        exact: ['FF'],
      },
    },
    gatt: JSON.parse(JSON.stringify(mixedEncodingProfile.variants[0].gatt)),
  })
  const mixedEncoding = matcher.selectDeviceProfileVariant(
    mixedEncodingProfile,
    inventoryWithMainServices(),
    [
      { serviceUuid: 'FFF0', characteristicUuid: 'FFF3', encoding: 'ascii', value: '2.1.0' },
      { serviceUuid: 'FFF0', characteristicUuid: 'FFF3', encoding: 'hex', value: '322E312E30' },
    ],
  )
  assert.strictEqual(mixedEncoding.status, 'selected')
  assert.strictEqual(mixedEncoding.selectedVariant.id, 'variant_v2')

  const notReadableInventory = buildGattInventory([{
    uuid: 'FFF0',
    isPrimary: true,
    characteristics: [{ uuid: 'FFF3', properties: flags() }],
  }], 127)
  const notReadable = matcher.selectDeviceProfileVariant(
    profile,
    notReadableInventory,
    [{ serviceUuid: 'FFF0', characteristicUuid: 'FFF3', encoding: 'ascii', value: '2.1.0' }],
  )
  assert.strictEqual(notReadable.selectedVariant.id, 'fallback')

  const readerDiscoveryFailed = matcher.selectDeviceProfileVariant(
    profile,
    buildGattInventory([{
      uuid: 'FFF0',
      isPrimary: true,
      characteristics: null,
      error: 'reader service unavailable',
    }], 128),
    [{ serviceUuid: 'FFF0', characteristicUuid: 'FFF3', encoding: 'ascii', value: '2.1.0' }],
  )
  assert.strictEqual(readerDiscoveryFailed.status, 'indeterminate')
}

function testOrderedEndpointResolutionAndSessionAdapter() {
  const profile = makeProfile()
  const variant = profile.variants[0]
  const result = matcher.resolveDeviceGattEndpoints(variant, inventoryWithMainServices())

  assert.strictEqual(result.status, 'resolved')
  assert.strictEqual(result.write.status, 'selected')
  assert.strictEqual(result.write.selected.candidateIndex, 1)
  assert.strictEqual(result.write.selected.selectedProperty, 'writeNoResponse')
  assert.strictEqual(result.write.attempts[0].status, 'service-not-found')
  assert.strictEqual(result.rx.selected.selectedProperty, 'notify')
  assert.strictEqual(result.read.selected.selectedProperty, 'read')

  const gatt = matcher.toGattProfile(variant, result)
  assert.deepStrictEqual(gatt.write.properties, ['writeNoResponse'])
  assert.deepStrictEqual(gatt.rx.properties, ['notify'])
  assert.deepStrictEqual(gatt.read.properties, ['read'])
  assert.strictEqual(gatt.mtu, 247)
}

function testPropertyMismatchCanAdvanceToNextCandidate() {
  const variant = makeProfile().variants[0]
  variant.gatt.write = [
    { serviceUuid: 'FFF0', characteristicUuid: 'FFF2', properties: ['write'] },
    { serviceUuid: 'FFF0', characteristicUuid: 'FFF1', properties: ['writeNoResponse'] },
  ]
  const result = matcher.resolveDeviceGattEndpoints(variant, inventoryWithMainServices())
  assert.strictEqual(result.write.status, 'selected')
  assert.strictEqual(result.write.attempts[0].status, 'property-mismatch')
  assert.strictEqual(result.write.selected.candidateIndex, 1)
}

function testUnknownPreferredCandidateBlocksFallbackCandidate() {
  const variant = makeProfile().variants[0]
  variant.gatt.write = [
    { serviceUuid: 'FFF0', characteristicUuid: 'FFF1', properties: ['write'] },
    { serviceUuid: 'FFF0', characteristicUuid: 'FFF2', properties: ['notify'] },
  ]
  const result = matcher.resolveDeviceGattEndpoints(
    variant,
    inventoryWithMainServices({ failFff0: true }),
  )
  assert.strictEqual(result.status, 'incomplete')
  assert.strictEqual(result.write.status, 'indeterminate')
  assert.strictEqual(result.write.attempts[0].status, 'service-discovery-failed')
  assert.strictEqual(result.write.attempts.length, 1)
}

function testDuplicateEndpointIsRejected() {
  const variant = makeProfile().variants[0]
  variant.gatt.write = [
    { serviceUuid: 'FFF0', characteristicUuid: 'FFF1', properties: ['writeNoResponse'] },
  ]
  const result = matcher.resolveDeviceGattEndpoints(
    variant,
    inventoryWithMainServices({ duplicateFff0: true }),
  )
  assert.strictEqual(result.write.status, 'indeterminate')
  assert.strictEqual(result.write.attempts[0].status, 'duplicate-service')
  assert.throws(() => matcher.toGattProfile(variant, result), /尚未全部确定/)
}

function testDuplicateCharacteristicAndWriteDefaultSemantics() {
  const variant = makeProfile().variants[0]
  variant.gatt.write = [
    { serviceUuid: 'FFF0', characteristicUuid: 'FFF1', properties: ['write'] },
  ]

  const duplicateCharacteristicInventory = buildGattInventory([{
    uuid: 'FFF0',
    isPrimary: true,
    characteristics: [
      { uuid: 'FFF1', properties: flags({ write: true }) },
      { uuid: '0000FFF1-0000-1000-8000-00805F9B34FB', properties: flags({ writeNoResponse: true }) },
    ],
  }], 125)
  const duplicate = matcher.resolveDeviceGattEndpoints(variant, duplicateCharacteristicInventory)
  assert.strictEqual(duplicate.write.status, 'indeterminate')
  assert.strictEqual(duplicate.write.attempts[0].status, 'duplicate-characteristic')

  const writeDefaultInventory = buildGattInventory([{
    uuid: 'FFF0',
    isPrimary: true,
    characteristics: [{ uuid: 'FFF1', properties: flags({ writeDefault: true }) }],
  }], 126)
  const writeDefault = matcher.resolveDeviceGattEndpoints(variant, writeDefaultInventory)
  assert.strictEqual(writeDefault.write.status, 'selected')
  assert.strictEqual(writeDefault.write.selected.selectedProperty, 'write')
}

function testUnconfiguredAndNotFoundEndpoints() {
  const variant = makeProfile().variants[0]
  variant.gatt.write = []
  variant.gatt.rx = []
  variant.gatt.read = []
  const empty = matcher.resolveDeviceGattEndpoints(variant, inventoryWithMainServices())
  assert.strictEqual(empty.status, 'unresolved')
  assert.strictEqual(empty.write.status, 'unconfigured')

  variant.gatt.write = [
    { serviceUuid: 'ABCD', characteristicUuid: 'ABCE', properties: ['write'] },
  ]
  const missing = matcher.resolveDeviceGattEndpoints(variant, inventoryWithMainServices())
  assert.strictEqual(missing.write.status, 'not-found')
  assert.strictEqual(missing.status, 'unresolved')
  assert.throws(() => matcher.toGattProfile(variant, missing), /尚未全部确定/)
}

function testInvalidProfileIsRejected() {
  const profile = makeProfile()
  profile.variants[0].gatt.write[0].properties = ['notify']
  const result = matcher.selectDeviceProfileVariant(profile, inventoryWithMainServices())
  assert.strictEqual(result.status, 'invalid-profile')
}

function run() {
  testIdentityRules()
  testVariantSelectionAndFallback()
  testHigherPriorityIndeterminateBlocksLowerMatch()
  testFirmwareVersionEvidence()
  testOrderedEndpointResolutionAndSessionAdapter()
  testPropertyMismatchCanAdvanceToNextCandidate()
  testUnknownPreferredCandidateBlocksFallbackCandidate()
  testDuplicateEndpointIsRejected()
  testDuplicateCharacteristicAndWriteDefaultSemantics()
  testUnconfiguredAndNotFoundEndpoints()
  testInvalidProfileIsRejected()
  console.log('Device Profile Matcher regression tests PASS')
}

run()
