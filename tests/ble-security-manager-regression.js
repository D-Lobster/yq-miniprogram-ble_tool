const assert = require('assert')
const {
  BleSecurityManager,
  classifyBleSecurityFailure,
} = require('../tmp/ble-security-test/common/ble/ble-security-manager.js')

function run() {
  assert.strictEqual(
    classifyBleSecurityFailure({ rawMessage: 'GATT_INSUFFICIENT_AUTHENTICATION' }),
    'authentication',
  )
  assert.strictEqual(
    classifyBleSecurityFailure({ errMsg: 'write failed: insufficient encryption' }),
    'encryption',
  )
  assert.strictEqual(classifyBleSecurityFailure({ attErrorCode: 0x08 }), 'authorization')
  assert.strictEqual(classifyBleSecurityFailure('ATT Error 0x05'), 'authentication')
  assert.strictEqual(classifyBleSecurityFailure('ATT Error 0x0F'), 'encryption')
  assert.strictEqual(classifyBleSecurityFailure({ code: 10007, message: 'property not supported' }), null)
  assert.strictEqual(classifyBleSecurityFailure({ code: 10008, message: 'Bluetooth module error' }), null)
  assert.strictEqual(classifyBleSecurityFailure(new Error('connection timeout')), null)

  const manager = new BleSecurityManager()
  const updates = []
  manager.onChange(snapshot => updates.push(snapshot))
  manager.beginSession('device-A')
  let snapshot = manager.getSnapshot('device-A')
  assert.strictEqual(snapshot.state, 'idle')
  assert.strictEqual(snapshot.pairingStatus, 'not-started')
  assert.strictEqual(snapshot.linkSecurityStatus, 'unknown')
  assert.strictEqual(snapshot.bondingStatus, 'unknown')
  assert.strictEqual(snapshot.systemBondingStatus, 'unknown')
  assert.strictEqual(snapshot.bondingConfirmed, false)

  // Phone OS Bonding is a separate evidence source from peripheral Bonding.
  manager.observeSystemBondingStatus('device-A', 'paired', 'Android confirms bonded')
  snapshot = manager.getSnapshot('device-A')
  assert.strictEqual(snapshot.systemBondingStatus, 'paired')
  assert.strictEqual(snapshot.bondingStatus, 'unknown')
  assert.strictEqual(snapshot.pairingStatus, 'not-started')

  manager.markApplicationPairingRequested('device-A')
  snapshot = manager.getSnapshot('device-A')
  assert.strictEqual(snapshot.state, 'application-requested')
  assert.strictEqual(snapshot.pairingStatus, 'requested')
  assert.strictEqual(snapshot.bondingConfirmed, false)

  // A documented device READY event advances the state.
  assert.strictEqual(manager.observeDeviceMessage('device-A', 'AT+PAIR=READY\r\n'), true)
  snapshot = manager.getSnapshot('device-A')
  assert.strictEqual(snapshot.state, 'pairing-ready')
  assert.strictEqual(snapshot.pairingStatus, 'ready')

  // A late write callback must not downgrade a faster Notify event.
  manager.markApplicationPairingRequested('device-A')
  assert.strictEqual(manager.getSnapshot('device-A').pairingStatus, 'ready')

  assert.strictEqual(manager.observeDeviceMessage('device-A', 'AT+PAIR=SUCCESS'), true)
  snapshot = manager.getSnapshot('device-A')
  assert.strictEqual(snapshot.state, 'pairing-success')
  assert.strictEqual(snapshot.pairingStatus, 'success')
  assert.strictEqual(snapshot.bondingConfirmed, false, 'PAIR success alone must not claim Bonding')

  assert.strictEqual(manager.observeDeviceMessage('device-A', 'AT+BOND=SUCCESS'), true)
  snapshot = manager.getSnapshot('device-A')
  assert.strictEqual(snapshot.state, 'bonded')
  assert.strictEqual(snapshot.bondingStatus, 'bonded')
  assert.strictEqual(snapshot.bondingConfirmed, true)
  assert.strictEqual(snapshot.systemBondingStatus, 'paired')

  // Query responses can report a stored or absent device-side bond record.
  assert.strictEqual(manager.observeDeviceMessage('device-A', 'AT+BOND=0'), true)
  snapshot = manager.getSnapshot('device-A')
  assert.strictEqual(snapshot.state, 'unbonded')
  assert.strictEqual(snapshot.bondingStatus, 'unbonded')
  assert.strictEqual(snapshot.bondingConfirmed, false)
  assert.strictEqual(manager.observeDeviceMessage('device-A', 'AT+STATUS=CONNECTED,BONDED'), true)
  assert.strictEqual(manager.getSnapshot('device-A').bondingConfirmed, true)
  assert.strictEqual(manager.observeDeviceMessage('device-A', 'AT+PAIR=ALREADY_BONDED'), true)
  assert.strictEqual(manager.getSnapshot('device-A').bondingStatus, 'bonded')
  assert.strictEqual(manager.getSnapshot('device-A').pairingStatus, 'already-bonded')

  // Explicit peripheral encryption callbacks are displayed independently from SMP and Bonding.
  manager.beginSession('device-A')
  manager.observeDeviceMessage('device-A', 'AT+PAIR=SUCCESS')
  manager.observeEncryptionChange('device-A', 'enabled')
  snapshot = manager.getSnapshot('device-A')
  assert.strictEqual(snapshot.linkEncryptionStatus, 'enabled')
  assert.strictEqual(snapshot.pairingStatus, 'success')
  assert.strictEqual(snapshot.bondingConfirmed, false)
  manager.observeEncryptionChange('device-A', 'failed', 'KEY_MISSING')
  snapshot = manager.getSnapshot('device-A')
  assert.strictEqual(snapshot.linkEncryptionStatus, 'failed')
  assert.match(snapshot.message, /KEY_MISSING/)

  // Pairing failure is distinct from a generic transport error.
  manager.beginSession('device-A')
  assert.strictEqual(manager.observeDeviceMessage('device-A', 'AT+PAIR=FAIL,SMP_OR_FDB'), true)
  snapshot = manager.getSnapshot('device-A')
  assert.strictEqual(snapshot.state, 'pairing-failed')
  assert.strictEqual(snapshot.pairingStatus, 'failed')
  assert.match(snapshot.message, /SMP_OR_FDB/)

  // A user can start a fresh pairing attempt after a previous device-reported failure.
  manager.markApplicationPairingRequested('device-A')
  assert.strictEqual(manager.getSnapshot('device-A').pairingStatus, 'requested')
  manager.markApplicationPairingRequestFailed('device-A', 'request write failed')
  assert.strictEqual(manager.getSnapshot('device-A').state, 'pairing-failed')
  assert.match(manager.getSnapshot('device-A').message, /request write failed/)
  manager.markApplicationPairingRequested('device-A')
  assert.strictEqual(manager.getSnapshot('device-A').state, 'application-requested')
  manager.observeDeviceMessage('device-A', 'AT+PAIR=FAIL,SMP_OR_FDB')
  manager.markApplicationPairingRequestFailed('device-A', 'late transport failure')
  assert.strictEqual(
    manager.getSnapshot('device-A').message.includes('SMP_OR_FDB'),
    true,
    'a late write failure must not overwrite a concrete device pairing failure',
  )

  // Security-required GATT failures and successful retry are separate from Bonding.
  snapshot = manager.observeOperationFailure(
    'device-A',
    'write',
    { rawMessage: 'GATT_INSUFFICIENT_AUTHENTICATION' },
    'FFF0/FFF1',
  )
  assert.strictEqual(snapshot.state, 'security-required')
  assert.strictEqual(snapshot.linkSecurityStatus, 'authentication-required')
  assert.strictEqual(snapshot.failureKind, 'authentication')
  assert.strictEqual(snapshot.failedOperation, 'write')
  assert.strictEqual(snapshot.bondingConfirmed, false)

  manager.observeOperationSuccess('device-A', 'write', 'FFF0/FFF2')
  assert.strictEqual(
    manager.getSnapshot('device-A').linkSecurityStatus,
    'authentication-required',
    'success on another endpoint must not verify protected access',
  )
  manager.observeOperationSuccess('device-A', 'write', 'FFF0/FFF1')
  snapshot = manager.getSnapshot('device-A')
  assert.strictEqual(snapshot.state, 'access-verified')
  assert.strictEqual(snapshot.linkSecurityStatus, 'access-verified')
  assert.strictEqual(snapshot.bondingConfirmed, false)
  assert.match(snapshot.message, /不等同于读取手机系统 Bonding/)

  // Pairing event can arrive while a security-required state is active.
  manager.observeOperationFailure('device-A', 'read', { attErrorCode: 0x0f }, 'FFF0/FFF3')
  manager.observeDeviceMessage('device-A', 'AT+PAIR=SUCCESS')
  assert.strictEqual(manager.getSnapshot('device-A').pairingStatus, 'success')
  assert.strictEqual(manager.getSnapshot('device-A').linkSecurityStatus, 'encryption-required')
  manager.observeOperationSuccess('device-A', 'read', 'FFF0/FFF3')
  assert.strictEqual(manager.getSnapshot('device-A').linkSecurityStatus, 'access-verified')
  assert.strictEqual(manager.getSnapshot('device-A').pairingStatus, 'success')

  assert.strictEqual(manager.observeDeviceMessage('device-A', 'AT+SOMETHING=UNKNOWN'), false)
  assert.strictEqual(manager.getSnapshot('device-B'), null)
  manager.clear('device-A')
  assert.strictEqual(manager.getSnapshot('device-A').state, 'idle')
  assert.strictEqual(manager.getSnapshot('device-A').bondingConfirmed, false)
  assert.strictEqual(manager.getSnapshot('device-A').systemBondingStatus, 'unknown')
  assert(updates.length >= 12)

  console.log('BLE Security Manager regression tests PASS')
}

try {
  run()
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
