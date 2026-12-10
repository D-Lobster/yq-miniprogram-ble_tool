const assert = require('assert')
const fs = require('fs')
const path = require('path')
const root = path.resolve(__dirname, '..')

function read(file) {
  return fs.readFileSync(path.join(root, file), 'utf8')
}

const home = read('pages/home/index.ts')
assert.ok(home.includes("const url = '/subpkg-custom/pages/control/index?profileId=' + encodeURIComponent(id)"),
  'A saved V5 profile must always open its control page')
assert.ok(!home.includes("'/subpkg-custom/pages/device-profile/index?profileId=' + encodeURIComponent(id)"),
  'The home profile tap must not send an unconnected profile back to the scanner')

const controlTs = read('subpkg-custom/pages/control/index.ts')
assert.ok(controlTs.includes("status: connected ? 'verified' : 'draft'"),
  'An offline profile control card must be marked draft, not falsely verified')
assert.ok(controlTs.includes('const runtimeGatt = connected ? deviceProfileRuntimeSession.currentGattProfile : null'),
  'A connected runtime must use its verified live GATT endpoints')
assert.ok(controlTs.includes("this.openDeviceProfileScanner()"),
  'The connection status chip must open the existing profile scanner when offline')
assert.ok(controlTs.includes('onDeviceManagementTap()'),
  'The management entry must have a dedicated handler')

const controlWxml = read('subpkg-custom/pages/control/index.wxml')
assert.ok(controlWxml.includes('class="device-header"'), 'Control page must use the unified device header')
assert.ok(controlWxml.includes('class="device-heading-row"'), 'Device title and management entry must share one identity row')
assert.ok(controlWxml.includes('class="connection-toolbar"'), 'Control page must render the full-width connection entry')
assert.ok(controlWxml.includes('bindtap="onConnectTap"'), 'Connection entry must remain interactive')
assert.ok(controlWxml.includes('bindtap="onDeviceManagementTap"'), 'Device management must remain independently accessible')
assert.ok(controlWxml.includes('connection-status-subtext'), 'Connection entry must show a concise second-line action/status hint')
assert.ok(controlWxml.includes('<view class="connection-symbol">'), 'Connection entry must retain its Bluetooth icon')
assert.ok(controlWxml.includes('<view class="connection-arrow-slot">'), 'The chevron must remain a clear visual affordance')
const identityPosition = controlWxml.indexOf('class="control-page-identity"')
const managementPosition = controlWxml.indexOf('class="device-management"')
const toolbarPosition = controlWxml.indexOf('class="connection-toolbar"')
const sectionsPosition = controlWxml.indexOf('class="controls"')
assert.ok(identityPosition >= 0 && managementPosition > identityPosition && toolbarPosition > managementPosition && sectionsPosition > toolbarPosition,
  'Device identity and management must precede the full-width connection entry and control sections')

const controlScss = read('subpkg-custom/pages/control/index.scss')
const headerStyle = controlScss.match(/\.device-header \{\r?\n  box-sizing: border-box;[\s\S]*?\r?\n\}/)
assert.ok(headerStyle && headerStyle[0].includes('background: linear-gradient') &&
  headerStyle[0].includes('rgba(255,255,255'),
  'The device header must be a distinct translucent white-glass summary surface')
const connectionStatusStyle = [...controlScss.matchAll(/\.connection-status \{[\s\S]*?\n\}/g)]
  .find(match => /background:\s*var\(--yq-surface-soft/.test(match[0]))
assert.ok(connectionStatusStyle,
  'The full-width connection entry must use the soft teal surface')
assert.ok(controlScss.includes('.connection-main {') && controlScss.includes('width: 100%;'),
  'Connection status content must use the complete row width')
assert.ok(controlScss.includes('.connection-arrow-slot {'),
  'The chevron must remain independently aligned inside the connection entry')
assert.ok(controlScss.includes('.connection-status--idle .connection-symbol'),
  'Idle connection state must retain its status-specific icon styling')
assert.ok(controlScss.includes('.device-management {') && controlScss.includes('min-width: 126rpx;'),
  'Device management must remain a compact secondary action')
assert.ok(!controlScss.includes('.device-head {'),
  'The old oversized header card must be removed')
assert.ok(controlScss.includes('min-height: 92rpx;'),
  'The primary connection entry must meet the 46px touch target')
assert.ok(controlScss.includes('width: 54rpx;') && controlScss.includes('height: 54rpx;'),
  'Connection Bluetooth icon must use a consistent 27px tile')
assert.ok(controlWxml.indexOf('<control-button wx:if=') < controlWxml.indexOf('<view wx:else class="control-surface'),
  'Action tiles must own their surface rather than be nested inside a generic control card')
assert.ok(read('common/components/control-button/index.scss').includes('min-height: 138rpx;'),
  'Action tiles must use the compact but comfortable 69px touch target')
assert.ok(controlWxml.includes('class="device-header"') && controlWxml.includes('class="connection-hint'),
  'The device header must retain its concise state-dependent helper line')

const scanner = read('subpkg-custom/pages/device-profile/index.ts')
assert.ok(scanner.includes("this.returnToControl = options.returnToControl === '1'"),
  'Scanner page must recognize control-page handoff mode')
assert.ok(scanner.includes('handoffToControl()'), 'Scanner page must hand off after a successful connect')
const handoffStart = scanner.indexOf('  handoffToControl() {')
const handoffEnd = scanner.indexOf('  async onDisconnect()', handoffStart)
assert.ok(handoffStart >= 0 && handoffEnd > handoffStart, 'Handoff method must be present')
const handoff = scanner.slice(handoffStart, handoffEnd)
assert.ok(handoff.indexOf("this.activeProfileId = ''") < handoff.indexOf('wx.navigateBack('),
  'Scanner page must relinquish cleanup ownership before returning, preserving the live GATT session')

const bindingStore = read('common/framework/device-profile-binding-store.ts')
assert.ok(bindingStore.includes("const STORAGE_KEY = 'yq_smart_ble_device_bindings_v1'"),
  'V5 BLE device binding must be stored locally and separately from shareable profiles')
assert.ok(controlTs.includes('reconnectBindingEngine.inspectDevice(profile, binding.deviceId)'),
  'A previously bound device must reconnect by its saved platform device ID and pass GATT inspection')
assert.ok(controlTs.includes('deviceProfileBindingStore.touchConnected(this.profileId)'),
  'Successful automatic reconnect must update the local binding record')
assert.ok(controlTs.includes('this.userDisconnected = true'),
  'A manual disconnect must suppress automatic reconnect without removing the binding')
assert.ok(controlWxml.includes('bindtap="onReconnectScanTap"'),
  'A failed reconnect must expose an explicit manual scan / rebind fallback')
assert.ok(scanner.includes('deviceProfileBindingStore.save({'),
  'The first successful GATT binding must persist the local device association')
assert.ok(home.includes('onUnbindDeviceProfile(id)'),
  'Unbinding must be a separate explicit action from disconnecting')

console.log('Control entry, offline Profile, local binding and auto-reconnect regression tests PASS')
