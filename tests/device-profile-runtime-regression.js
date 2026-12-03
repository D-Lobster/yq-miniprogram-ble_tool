const assert = require('assert')
const runtimeModule = require('../tmp/device-profile-runtime-test/common/framework/device-profile-runtime.js')

function readyInspection(overrides = {}) {
  return {
    status: 'ready',
    deviceId: 'device-runtime-1',
    profileId: 'profile_runtime_1',
    inventory: {},
    firmwareEvidence: [],
    firmwareReadFailures: [],
    variantSelection: { status: 'selected', reason: 'matched', evaluations: [] },
    selectedVariantId: 'v2',
    endpointResolution: { status: 'resolved' },
    gattProfile: {
      write: {
        serviceUuid: 'FFF0',
        characteristicUuid: 'FFF1',
        properties: ['writeNoResponse'],
      },
      rx: {
        serviceUuid: 'FFF0',
        characteristicUuid: 'FFF2',
        properties: ['notify'],
      },
      read: {
        serviceUuid: 'FFF0',
        characteristicUuid: 'FFF3',
        properties: ['read'],
      },
      mtu: 247,
    },
    ...overrides,
  }
}

class FakeRuntimeTransport {
  constructor() {
    this.currentCardId = ''
    this.currentState = 'idle'
    this.stateListeners = []
    this.receiveListeners = []
    this.connectCalls = []
    this.disconnectCalls = []
    this.writeCalls = []
    this.waitCalls = 0
    this.readCalls = 0
    this.connectError = null
    this.readBuffer = Uint8Array.from([0x11, 0x22]).buffer
  }

  emitState(state, message, ownerId = this.currentCardId) {
    this.currentState = state
    for (const callback of [...this.stateListeners]) callback(state, message, ownerId)
  }

  async connect(ownerId, deviceId, profile) {
    this.connectCalls.push({ ownerId, deviceId, profile })
    this.currentCardId = ownerId
    this.emitState('connecting', undefined, ownerId)
    if (this.connectError) {
      this.emitState('error', this.connectError.message, ownerId)
      this.currentCardId = ''
      throw this.connectError
    }
    this.emitState('discovering', undefined, ownerId)
    this.emitState('ready', 'GATT ready', ownerId)
  }

  async disconnect(reason) {
    this.disconnectCalls.push(reason)
    const ownerId = this.currentCardId
    this.currentCardId = ''
    this.emitState(reason === 'error' ? 'error' : 'idle', undefined, ownerId)
  }

  async write(payload, mergeKey) {
    if (this.currentState !== 'ready') throw new Error('not ready')
    this.writeCalls.push({ payload, mergeKey })
  }

  async waitForWrites() {
    if (this.currentState !== 'ready') throw new Error('not ready')
    this.waitCalls += 1
  }

  async read() {
    if (this.currentState !== 'ready') throw new Error('not ready')
    this.readCalls += 1
    return this.readBuffer
  }

  onStateChange(callback) {
    this.stateListeners.push(callback)
    return () => {
      this.stateListeners = this.stateListeners.filter(item => item !== callback)
    }
  }

  onReceive(callback) {
    this.receiveListeners.push(callback)
    return () => {
      this.receiveListeners = this.receiveListeners.filter(item => item !== callback)
    }
  }

  emitReceive(data, ownerId = this.currentCardId) {
    for (const callback of [...this.receiveListeners]) callback(data, ownerId)
  }
}

async function testOnlyReadyInspectionCanConnect() {
  const transport = new FakeRuntimeTransport()
  const runtime = new runtimeModule.DeviceProfileRuntimeSession(transport)

  await assert.rejects(
    runtime.connect(readyInspection({ status: 'variant-unresolved' })),
    /P4 设备检查未通过/,
  )
  await assert.rejects(
    runtime.connect(readyInspection({ gattProfile: undefined })),
    /P4 设备检查未通过/,
  )
  await assert.rejects(
    runtime.connect(readyInspection({ endpointResolution: { status: 'unresolved' } })),
    /P4 设备检查未通过/,
  )
  await assert.rejects(
    runtime.connect(readyInspection({ variantSelection: { status: 'indeterminate' } })),
    /P4 设备检查未通过/,
  )
  assert.strictEqual(transport.connectCalls.length, 0)
}

async function testConnectUsesProfileIdAndVerifiedGattProfile() {
  const transport = new FakeRuntimeTransport()
  const runtime = new runtimeModule.DeviceProfileRuntimeSession(transport)
  const states = []
  const receives = []
  runtime.onStateChange((state, message, profileId) => states.push({ state, message, profileId }))
  runtime.onReceive((data, profileId) => receives.push({ data, profileId }))

  const inspection = readyInspection()
  await runtime.connect(inspection, 'TS-PKE-1FF0')

  assert.strictEqual(transport.connectCalls.length, 1)
  assert.strictEqual(transport.connectCalls[0].ownerId, 'yq-v5:' + inspection.profileId)
  assert.strictEqual(transport.currentCardId, 'yq-v5:' + inspection.profileId)
  assert.strictEqual(transport.connectCalls[0].deviceId, inspection.deviceId)
  assert.strictEqual(transport.connectCalls[0].profile, inspection.gattProfile)
  assert.strictEqual(runtime.currentProfileId, inspection.profileId)
  assert.strictEqual(runtime.currentDeviceId, inspection.deviceId)
  assert.strictEqual(runtime.currentDeviceName, 'TS-PKE-1FF0')
  assert.deepStrictEqual(runtime.currentGattProfile, inspection.gattProfile)
  assert.strictEqual(runtime.currentState, 'ready')
  assert.deepStrictEqual(states.map(item => item.state), ['connecting', 'discovering', 'ready'])

  const payload = Uint8Array.from([0xAA, 0x55]).buffer
  await runtime.write(payload, 'command-1')
  await runtime.waitForWrites()
  const read = await runtime.read()
  assert.deepStrictEqual(Array.from(new Uint8Array(read)), [0x11, 0x22])
  assert.strictEqual(transport.writeCalls.length, 1)
  assert.strictEqual(transport.writeCalls[0].mergeKey, 'command-1')
  assert.strictEqual(transport.waitCalls, 1)
  assert.strictEqual(transport.readCalls, 1)

  const rx = Uint8Array.from([0x33]).buffer
  transport.emitReceive(rx)
  assert.strictEqual(receives.length, 1)
  assert.strictEqual(receives[0].profileId, inspection.profileId)
  assert.deepStrictEqual(Array.from(new Uint8Array(receives[0].data)), [0x33])
}

async function testProfileScopedDisconnectAndCallbacks() {
  const transport = new FakeRuntimeTransport()
  const runtime = new runtimeModule.DeviceProfileRuntimeSession(transport)
  const states = []
  runtime.onStateChange((state, message, profileId) => states.push({ state, profileId }))

  await runtime.connect(readyInspection())
  const wrong = await runtime.disconnectProfile('profile_other', 'user')
  assert.strictEqual(wrong, false)
  assert.strictEqual(runtime.currentProfileId, 'profile_runtime_1')

  const disconnected = await runtime.disconnectProfile('profile_runtime_1', 'pageUnload')
  assert.strictEqual(disconnected, true)
  assert.strictEqual(transport.disconnectCalls[0], 'pageUnload')
  assert.strictEqual(runtime.currentProfileId, '')
  assert.strictEqual(runtime.currentDeviceId, '')
  assert.strictEqual(runtime.currentDeviceName, '')
  assert.strictEqual(runtime.currentGattProfile, null)
  assert(states.some(item => item.state === 'idle' && item.profileId === 'profile_runtime_1'))
}

async function testConnectFailureReleasesOwnership() {
  const transport = new FakeRuntimeTransport()
  transport.connectError = new Error('mock runtime connection failure')
  const runtime = new runtimeModule.DeviceProfileRuntimeSession(transport)

  await assert.rejects(runtime.connect(readyInspection()), /mock runtime connection failure/)
  assert.strictEqual(runtime.currentProfileId, '')
  assert.strictEqual(runtime.currentDeviceId, '')
}

async function testUnexpectedDisconnectClearsRuntimeOwnership() {
  const transport = new FakeRuntimeTransport()
  const runtime = new runtimeModule.DeviceProfileRuntimeSession(transport)
  await runtime.connect(readyInspection())

  transport.emitState('disconnected', 'device link lost', 'yq-v5:profile_runtime_1')
  assert.strictEqual(runtime.currentProfileId, '')
  assert.strictEqual(runtime.currentDeviceId, '')
  await assert.rejects(runtime.write(new ArrayBuffer(1)), /没有属于此 V5 Profile/)
  const cleaned = await runtime.disconnectProfile('profile_runtime_1', 'user')
  assert.strictEqual(cleaned, true)
  assert.strictEqual(transport.disconnectCalls.length, 1)
  assert.strictEqual(transport.currentCardId, '')
}

async function testV4SessionOwnerIsNotControlledByV5Adapter() {
  const transport = new FakeRuntimeTransport()
  const runtime = new runtimeModule.DeviceProfileRuntimeSession(transport)
  await runtime.connect(readyInspection())

  // Simulate the existing V4 page taking ownership of the shared singleton.
  // Even an accidental V4 cardId == V5 profileId collision must not match the namespaced V5 owner.
  transport.currentCardId = 'profile_runtime_1'
  transport.emitState('ready', undefined, 'profile_runtime_1')

  assert.strictEqual(runtime.currentProfileId, '')
  await assert.rejects(runtime.write(new ArrayBuffer(1)), /没有属于此 V5 Profile/)
  await runtime.disconnect('user')

  assert.strictEqual(transport.currentCardId, 'profile_runtime_1')
  assert.strictEqual(transport.disconnectCalls.length, 0)
}

async function testLateConnectAfterCancelIsClosed() {
  const transport = new FakeRuntimeTransport()
  let finishConnect
  transport.connect = (ownerId, deviceId, profile) => {
    transport.connectCalls.push({ ownerId, deviceId, profile })
    return new Promise(resolve => {
      finishConnect = () => {
        transport.currentCardId = ownerId
        transport.emitState('ready', 'late connect', ownerId)
        resolve()
      }
    })
  }

  const runtime = new runtimeModule.DeviceProfileRuntimeSession(transport)
  const pending = runtime.connect(readyInspection())
  await Promise.resolve()
  assert.strictEqual(typeof finishConnect, 'function')

  await runtime.disconnect('user')
  finishConnect()
  await assert.rejects(pending, /已取消/)
  assert.strictEqual(transport.currentCardId, '')
  assert.strictEqual(runtime.currentProfileId, '')
  assert(transport.disconnectCalls.includes('user'))
}

async function run() {
  await testOnlyReadyInspectionCanConnect()
  await testConnectUsesProfileIdAndVerifiedGattProfile()
  await testProfileScopedDisconnectAndCallbacks()
  await testConnectFailureReleasesOwnership()
  await testUnexpectedDisconnectClearsRuntimeOwnership()
  await testV4SessionOwnerIsNotControlledByV5Adapter()
  await testLateConnectAfterCancelIsClosed()
  console.log('Device Profile Runtime regression tests PASS')
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
