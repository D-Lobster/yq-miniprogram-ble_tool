const assert = require('assert')
const fs = require('fs')
const path = require('path')
const types = require('../tmp/device-profile-test/common/framework/device-profile-types.js')
const migration = require('../tmp/device-profile-test/common/framework/device-profile-migration.js')
const transfer = require('../tmp/device-profile-test/common/framework/device-profile-transfer.js')
const cardTypes = require('../tmp/device-profile-test/common/framework/custom-card-types.js')
const smartTransfer = require('../tmp/device-profile-test/common/framework/smart-device-config-transfer.js')

function makeV4Card() {
  return {
    schemaVersion: 4,
    id: 'door_card_001',
    status: 'draft',
    name: '测试门锁',
    icon: 'lock',
    color: '#0EA5A0',
    description: 'V4 migration fixture',
    device: {
      deviceId: 'private-device-id-must-not-export',
      name: 'TS-PKE-01',
      advertisedServiceUuids: ['FFF0', '0000FFE0-0000-1000-8000-00805F9B34FB'],
      lastSeenAt: 123456,
    },
    gatt: {
      write: { serviceUuid: 'FFF0', characteristicUuid: 'FFF1', expected: 'writeNoResponse' },
      rx: { serviceUuid: 'FFF0', characteristicUuid: 'FFF2', properties: ['notify', 'indicate'] },
      read: { serviceUuid: 'FFF0', characteristicUuid: 'FFF3', expected: 'read' },
      mtu: 247,
    },
    protocol: cardTypes.createDefaultProtocol(),
    controls: [cardTypes.createDefaultControl('button', 0)],
    createdAt: 1,
    updatedAt: 1,
  }
}

function validProfile() {
  return {
    schemaVersion: 5,
    id: 'profile_door',
    name: '测试设备',
    controlPanel: {
      icon: 'bluetooth',
      color: '#0EA5A0',
      protocol: cardTypes.createDefaultProtocol(),
      controls: [cardTypes.createDefaultControl('button', 0)],
    },
    matchRules: {
      advertisedName: { prefixes: ['TS-PKE'] },
      advertisedServiceUuidsAnyOf: ['FFF0'],
    },
    variants: [
      {
        id: 'v2',
        label: '固件 V2',
        priority: 10,
        fallback: false,
        match: {
          gattFingerprint: {
            requiredServiceUuids: ['FFF0'],
            requiredCharacteristics: [{
              serviceUuid: 'FFF0',
              characteristicUuid: 'FFF2',
              propertiesAnyOf: ['notify'],
            }],
          },
        },
        gatt: {
          write: [{ serviceUuid: 'FFF0', characteristicUuid: 'FFF1', properties: ['writeNoResponse', 'write'] }],
          rx: [{ serviceUuid: 'FFF0', characteristicUuid: 'FFF2', properties: ['notify'] }],
          read: [],
          mtu: 247,
        },
      },
      {
        id: 'fallback',
        label: '默认配置',
        priority: 0,
        fallback: true,
        gatt: { write: [], rx: [], read: [] },
      },
    ],
    source: { kind: 'manual' },
  }
}

function testV4Migration() {
  const card = makeV4Card()
  const original = JSON.stringify(card)
  const profile = migration.migrateV4CardToDeviceProfile(card)
  assert.strictEqual(profile.schemaVersion, 5)
  assert.strictEqual(profile.id, 'profile_door_card_001')
  assert.strictEqual(profile.matchRules.advertisedName, undefined)
  assert.strictEqual(profile.matchRules.advertisedServiceUuidsAnyOf, undefined)
  assert.deepStrictEqual(profile.variants[0].gatt.write[0], {
    serviceUuid: '0000FFF0-0000-1000-8000-00805F9B34FB',
    characteristicUuid: '0000FFF1-0000-1000-8000-00805F9B34FB',
    properties: ['writeNoResponse'],
  })
  assert.deepStrictEqual(profile.variants[0].gatt.rx[0].properties, ['notify', 'indicate'])
  assert.deepStrictEqual(profile.variants[0].gatt.read[0].properties, ['read'])
  assert.strictEqual(profile.variants[0].gatt.mtu, 247)
  assert.strictEqual(profile.controlPanel.icon, 'lock')
  assert.strictEqual(profile.controlPanel.color, '#0EA5A0')
  assert.deepStrictEqual(profile.controlPanel.controls, card.controls)
  assert.deepStrictEqual(profile.controlPanel.protocol, card.protocol)
  assert.strictEqual(profile.observedDevice.name, 'TS-PKE-01')
  assert.strictEqual(profile.observedDevice.advertisedServiceUuids.length, 2)
  assert.strictEqual(JSON.stringify(profile).includes('private-device-id-must-not-export'), false)
  assert.strictEqual(JSON.stringify(card), original, 'migration must not mutate source V4 card')
  assert.strictEqual(types.validateDeviceProfile(profile).valid, true)
  assert.throws(() => migration.migrateV4CardToDeviceProfile({ ...card, schemaVersion: 3 }), /旧版设备配置/)
}

function testV4MigrationPreservesUiTemplate() {
  const card = makeV4Card()
  card.ui = { template: 'sport-dashboard' }
  const hero = cardTypes.createDefaultControl('display', 0)
  hero.ui = { role: 'hero-metric' }
  const mode = cardTypes.createDefaultControl('button', 1)
  mode.ui = { role: 'mode' }
  card.controls = [hero, mode]

  const profile = migration.migrateV4CardToDeviceProfile(card)
  assert.deepStrictEqual(profile.controlPanel.ui, { template: 'sport-dashboard' })
  assert.strictEqual(types.validateDeviceProfile(profile).valid, true)

  const imported = smartTransfer.parseSmartDeviceConfigText(JSON.stringify({
    format: 'yq-ble-card',
    formatVersion: 1,
    card,
  }))
  assert.deepStrictEqual(imported.profile.controlPanel.ui, { template: 'sport-dashboard' })
}

function testEmptyLegacyGattMigration() {
  const card = makeV4Card()
  card.gatt = {}
  card.device = undefined
  const profile = migration.migrateV4CardToDeviceProfile(card)
  assert.deepStrictEqual(profile.variants[0].gatt, { write: [], rx: [], read: [], mtu: undefined })
  assert.strictEqual(types.validateDeviceProfile(profile).valid, true)
}

function testProfileValidation() {
  const profile = validProfile()
  assert.deepStrictEqual(types.validateDeviceProfile(profile), { valid: true, errors: [] })

  const aiGeneratedProfile = JSON.parse(JSON.stringify(profile))
  aiGeneratedProfile.source = { kind: 'ai-generated' }
  assert.deepStrictEqual(types.validateDeviceProfile(aiGeneratedProfile), { valid: true, errors: [] })

  const unsupportedSource = JSON.parse(JSON.stringify(profile))
  unsupportedSource.source = { kind: 'generated-by-ai' }
  assert(types.validateDeviceProfile(unsupportedSource).errors.some(e => /source.kind 无效.*generated-by-ai/.test(e)))

  const profileSchema = JSON.parse(fs.readFileSync(path.join(__dirname, '../docs/yq-device-profile.schema.json'), 'utf8'))
  assert(profileSchema.properties.source.oneOf.some(ref => ref.$ref === '#/$defs/aiGeneratedSource'))
  assert.strictEqual(profileSchema.$defs.aiGeneratedSource.properties.kind.const, 'ai-generated')

  const rulesSource = fs.readFileSync(path.join(__dirname, '../docs/SMART_DEVICE_CONFIG_RULES_V5.md'), 'utf8')
  assert(rulesSource.includes('{"kind":"ai-generated"}'), 'V5 AI rules must define the exact source.kind object')

  const noFallback = JSON.parse(JSON.stringify(profile))
  noFallback.variants = [noFallback.variants[0]]
  assert(types.validateDeviceProfile(noFallback).errors.some(e => /fallback/.test(e)))

  const duplicatePriority = JSON.parse(JSON.stringify(profile))
  duplicatePriority.variants[0].priority = 0
  assert(types.validateDeviceProfile(duplicatePriority).errors.length > 0)

  const badWriteProperty = JSON.parse(JSON.stringify(profile))
  badWriteProperty.variants[0].gatt.write[0].properties = ['notify']
  assert(types.validateDeviceProfile(badWriteProperty).errors.some(e => /不允许属性/.test(e)))

  const duplicateEndpoint = JSON.parse(JSON.stringify(profile))
  duplicateEndpoint.variants[0].gatt.write.push({ ...duplicateEndpoint.variants[0].gatt.write[0] })
  assert(types.validateDeviceProfile(duplicateEndpoint).errors.some(e => /重复/.test(e)))

  const invalidUuid = JSON.parse(JSON.stringify(profile))
  invalidUuid.variants[0].gatt.rx[0].serviceUuid = 'not-a-uuid'
  assert(types.validateDeviceProfile(invalidUuid).errors.some(e => /UUID/.test(e)))

  const noMatchCondition = JSON.parse(JSON.stringify(profile))
  noMatchCondition.variants[0].match = {}
  assert(types.validateDeviceProfile(noMatchCondition).errors.some(e => /至少需要/.test(e)))

  const invalidMtu = JSON.parse(JSON.stringify(profile))
  invalidMtu.variants[0].gatt.mtu = 600
  assert(types.validateDeviceProfile(invalidMtu).errors.some(e => /mtu/.test(e)))

  const deviceIdLeak = JSON.parse(JSON.stringify(profile))
  deviceIdLeak.observedDevice = { name: 'x', deviceId: 'forbidden' }
  assert(types.validateDeviceProfile(deviceIdLeak).errors.some(e => /deviceId/.test(e)))
}

function testControlPanelValidation() {
  const profile = validProfile()
  profile.controlPanel = {
    icon: 'lock',
    color: '#0EA5A0',
    protocol: cardTypes.createDefaultProtocol(),
    controls: [cardTypes.createDefaultControl('button', 0)],
  }
  assert.strictEqual(types.validateDeviceProfile(profile).valid, true)

  const invalidCommand = JSON.parse(JSON.stringify(profile))
  invalidCommand.controlPanel.controls[0].command.template = 'GG'
  assert(types.validateDeviceProfile(invalidCommand).errors.some(e => /非法 HEX/.test(e)))

  const missingProtocol = JSON.parse(JSON.stringify(profile))
  delete missingProtocol.controlPanel.protocol
  assert(types.validateDeviceProfile(missingProtocol).errors.some(e => /同时包含 protocol 和 controls/.test(e)))
}

function testFirmwareVersionRule() {
  const profile = validProfile()
  profile.variants[0].match = {
    firmwareVersion: {
      serviceUuid: 'FFF0',
      characteristicUuid: 'FFF4',
      encoding: 'ascii',
      prefixes: ['2.'],
    },
  }
  assert(types.validateDeviceProfile(profile).errors.some(e => /gatt.read/.test(e)))
  profile.variants[0].gatt.read.push({
    serviceUuid: 'FFF0',
    characteristicUuid: 'FFF4',
    properties: ['read'],
  })
  assert.strictEqual(types.validateDeviceProfile(profile).valid, true)
}

function testTransfer() {
  const profile = migration.migrateV4CardToDeviceProfile(makeV4Card())
  const exported = transfer.serializeDeviceProfile(profile)
  assert(exported.includes('"format": "yq-ble-device-profile"'))
  assert.strictEqual(exported.includes('private-device-id-must-not-export'), false)
  const imported = transfer.parseDeviceProfileText(exported)
  assert.deepStrictEqual(imported, profile)
  assert.deepStrictEqual(transfer.parseDeviceProfileText(JSON.stringify(profile)), profile)

  // Backward compatibility for early AI-generated V5 JSON that used a string source.
  const sourceDescription = 'TS800x ble_app_hids_keyboard V100；现有 MCU 通信协议及 YQ Smart BLE 设备配置生成规则。'
  const legacyAiSourceProfile = { ...profile, source: sourceDescription }
  const normalizedAiSourceProfile = transfer.parseDeviceProfileText(JSON.stringify(legacyAiSourceProfile))
  assert.deepStrictEqual(normalizedAiSourceProfile.source, {
    kind: 'ai-generated',
    description: sourceDescription,
  })
  const wrappedAiSourceProfile = transfer.parseDeviceProfileText(JSON.stringify({
    format: 'yq-ble-device-profile',
    formatVersion: 1,
    profile: legacyAiSourceProfile,
  }))
  assert.deepStrictEqual(wrappedAiSourceProfile.source, normalizedAiSourceProfile.source)

  assert.throws(() => transfer.parseDeviceProfileText('{bad json'), /JSON/)
  assert.throws(() => transfer.parseDeviceProfileText(JSON.stringify({
    format: 'yq-ble-device-profile', formatVersion: 99, profile,
  })), /版本/)
  assert.throws(() => transfer.parseDeviceProfileText('x'.repeat(256 * 1024 + 1)), /256 KB/)
  assert.throws(() => transfer.serializeDeviceProfile({ ...profile, schemaVersion: 4 }), /版本/)
}

function testSmartDeviceConfigImport() {
  const legacyCard = makeV4Card()
  const legacyEnvelope = {
    format: 'yq-ble-card',
    formatVersion: 1,
    card: legacyCard,
  }
  const importedLegacy = smartTransfer.parseSmartDeviceConfigText(JSON.stringify(legacyEnvelope))
  assert.strictEqual(importedLegacy.sourceKind, 'legacy-card')
  assert.strictEqual(importedLegacy.profile.name, legacyCard.name)
  assert.deepStrictEqual(importedLegacy.profile.controlPanel.controls, legacyCard.controls)
  assert.deepStrictEqual(importedLegacy.profile.controlPanel.protocol, legacyCard.protocol)
  assert.strictEqual(importedLegacy.profile.variants[0].gatt.write[0].characteristicUuid,
    '0000FFF1-0000-1000-8000-00805F9B34FB')

  const importedRawLegacy = smartTransfer.parseSmartDeviceConfigText(JSON.stringify(legacyCard))
  assert.strictEqual(importedRawLegacy.sourceKind, 'legacy-card')
  assert.strictEqual(importedRawLegacy.profile.id, importedLegacy.profile.id)
  const importedWrappedLegacy = smartTransfer.parseSmartDeviceConfigText(JSON.stringify({ card: legacyCard }))
  assert.strictEqual(importedWrappedLegacy.sourceKind, 'legacy-card')

  const doorLockText = fs.readFileSync(path.join(__dirname, '../docs/TS8001_TS8801_AI_DoorLock_Card_V1.json'), 'utf8')
  const importedDoorLock = smartTransfer.parseSmartDeviceConfigText(doorLockText)
  assert.strictEqual(importedDoorLock.sourceKind, 'legacy-card')
  assert.strictEqual(importedDoorLock.profile.name, 'TS8001门锁测试')
  assert.strictEqual(importedDoorLock.profile.controlPanel.controls.length, 9)
  assert.strictEqual(importedDoorLock.profile.controlPanel.protocol.receiveText.encoding, 'ascii')

  const aiGeneratedProfile = validProfile()
  aiGeneratedProfile.source = { kind: 'ai-generated' }
  const importedAiGenerated = smartTransfer.parseSmartDeviceConfigText(JSON.stringify(aiGeneratedProfile))
  assert.strictEqual(importedAiGenerated.sourceKind, 'device-profile')
  assert.deepStrictEqual(importedAiGenerated.profile, aiGeneratedProfile)

  const profile = validProfile()
  const currentEnvelope = transfer.serializeDeviceProfile(profile)
  const importedCurrent = smartTransfer.parseSmartDeviceConfigText(currentEnvelope)
  assert.strictEqual(importedCurrent.sourceKind, 'device-profile')
  assert.deepStrictEqual(importedCurrent.profile, profile)
  const importedRawCurrent = smartTransfer.parseSmartDeviceConfigText(JSON.stringify(profile))
  assert.deepStrictEqual(importedRawCurrent.profile, profile)

  const sourceDescription = 'TS800x ble_app_hids_keyboard V100；现有 MCU 通信协议及 YQ Smart BLE 设备配置生成规则。'
  const importedAiSource = smartTransfer.parseSmartDeviceConfigText(JSON.stringify({
    ...profile,
    source: sourceDescription,
  }))
  assert.strictEqual(importedAiSource.profile.source.kind, 'ai-generated')
  assert.strictEqual(importedAiSource.profile.source.description, sourceDescription)

  const importedWrappedCurrent = smartTransfer.parseSmartDeviceConfigText(JSON.stringify({ profile }))
  assert.deepStrictEqual(importedWrappedCurrent.profile, profile)
  const incompleteProfile = JSON.parse(JSON.stringify(profile))
  delete incompleteProfile.controlPanel
  assert.throws(() => smartTransfer.parseSmartDeviceConfigText(JSON.stringify(incompleteProfile)), /控制界面定义/)

  assert.throws(() => smartTransfer.parseSmartDeviceConfigText('{bad json'), /JSON/)
  assert.throws(() => smartTransfer.parseSmartDeviceConfigText(JSON.stringify({ format: 'unknown-format' })), /无法识别/)
}

function testProfileStore() {
  const storage = {}
  global.wx = {
    getStorageSync(key) { return storage[key] === undefined ? '' : storage[key] },
    setStorageSync(key, value) { storage[key] = value },
  }
  const Store = require('../tmp/device-profile-test/common/framework/device-profile-store.js').DeviceProfileStore
  const store = new Store()
  const card = makeV4Card()
  const originalCard = JSON.stringify(card)
  const migrated = store.importLegacyCard(card)
  assert.strictEqual(store.list().length, 1)
  assert.deepStrictEqual(store.get(migrated.id), migrated)
  assert.strictEqual(JSON.stringify(card), originalCard)

  const exported = store.exportText(migrated.id)
  const imported = store.importText(exported)
  assert.strictEqual(imported.id, migrated.id)
  assert.strictEqual(store.list().length, 1, 'same profile ID should update, not duplicate')

  storage.yq_smart_ble_device_profiles_v5 = { damaged: true }
  const recovered = store.list()
  assert.strictEqual(recovered.length, 1, 'backup should recover last valid profile')
  assert.strictEqual(storage.yq_smart_ble_device_profiles_v5.schemaVersion, 5)

  assert.strictEqual(store.remove(migrated.id), true)
  assert.strictEqual(store.list().length, 0, 'remove should delete only the selected profile')
  assert.strictEqual(store.remove(migrated.id), false, 'removing a missing profile should be a no-op')
}

function run() {
  testV4Migration()
  testV4MigrationPreservesUiTemplate()
  testEmptyLegacyGattMigration()
  testProfileValidation()
  testControlPanelValidation()
  testFirmwareVersionRule()
  testTransfer()
  testSmartDeviceConfigImport()
  testProfileStore()
  console.log('YQ Smart BLE Device Profile V5 regression tests PASS')
}

run()
