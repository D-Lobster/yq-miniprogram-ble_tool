const assert = require('assert').strict
const base = '../tmp/config-editor-test/'
const framework = file => require(base + 'common/framework/' + file)
const { DEVICE_CONFIG_RULES_TEXT } = framework('device-config-rules')
const { parseSmartDeviceConfigText: parse } = framework('smart-device-config-transfer')
const { serializeDeviceProfile } = framework('device-profile-transfer')
const { serializeCardConfig } = framework('card-config-transfer')
const { customCardStore: cards } = framework('custom-card-store')
const { deviceProfileStore: profiles } = framework('device-profile-store')
const { countRenderableControls: count } = framework('custom-card-types')
const { DEVICE_TEMPLATES, createTemplateCard } = require(base + 'subpkg-custom/device-templates')
const { EventEmitter } = require('events')
const storage = new Map()
const copy = obj => JSON.parse(JSON.stringify(obj))
let navigation
global.wx = {
  getStorageSync: key => storage.has(key) ? copy(storage.get(key)) : '',
  setStorageSync: (key, data) => storage.set(key, copy(data)),
  showModal: opt => { throw Error(opt.content) },
  showToast() {},
  setNavigationBarTitle() {},
  showActionSheet: opt => { navigation = opt },
  navigateTo: opt => { navigation = opt },
  redirectTo: opt => { navigation = opt; opt.success() },
  navigateBack() {},
}
global.getCurrentPages = () => [{}, {}]

function page(name, args, channel) {
  let instance
  global.Page = def => { instance = def }
  const file = require.resolve(base + 'subpkg-custom/pages/' + name + '/index')
  delete require.cache[file]
  require(file)
  instance.getOpenerEventChannel = () => channel
  instance.setData = updates => {
    for (const [key, value] of Object.entries(updates)) {
      const fields = key.replace(/\[(\d+)\]/g, '.$1').split('.')
      const end = fields.pop()
      const parent = fields.reduce((obj, k) => obj[k], instance.data)
      parent[end] = value
    }
  }
  instance.onLoad?.(args)
  return instance
}
function designer(editor) {
  editor.onDesignPanel()
  const channel = new EventEmitter()
  channel.on('applyPanel', navigation.events.applyPanel)
  const panel = page('designer', {}, channel)
  navigation.success({ eventChannel: channel })
  return panel
}
const tap = dataset => ({ currentTarget: { dataset } })
const input = value => ({ detail: { value } })

const example = DEVICE_CONFIG_RULES_TEXT.split('~~~json')[1].split('~~~')[0]
const { profile } = parse(example)
assert.deepEqual(parse(serializeDeviceProfile(profile)).profile, profile)
assert.equal(count(profile), 3)
const lightProfile = copy(profile)
profile.id = 'profile_multi_variant'
profile.controlPanel.controls = [profile.controlPanel.controls[0], {
  id: 'example_action', type: 'button', label: '查询状态', order: 1,
  command: { encoding: 'ascii', template: 'AT+STATE?', lineEnding: 'crlf' },
}]
assert.equal(count({ controls: [...profile.controlPanel.controls, { type: 'pairing' }] }), 1)

const blank = page('editor', { new: '1' })
assert.equal(cards.list().length, 0)
blank.onBindDevice()
assert.equal(cards.list().length, 0, 'Entering and cancelling binding must not write a draft')
let draft
navigation.success({ eventChannel: { emit: (name, card) => { draft = card } } })
assert.equal(draft.id, blank.data.card.id)
const binding = { deviceId: 'test', advertisedServiceUuids: [], name: 'Device', lastSeenAt: 1 }
navigation.events.bound(cards.save({ ...draft, device: binding }))
assert.equal(blank.data.card.device.deviceId, 'test')
blank.onSaveTap()
assert.equal(cards.list().length, 1)
assert.equal(cards.duplicate(draft.id).device, undefined)

for (const template of DEVICE_TEMPLATES) {
  const before = cards.list().length
  const editor = page('editor', { template: template.id })
  const card = editor.data.card
  assert.equal(cards.list().length, before)
  const other = createTemplateCard(template.id)
  assert.notEqual(other.id, card.id)
  assert.notEqual(other.controls[0].id, card.controls[0].id)
  assert.equal(card.device, undefined)
  assert.deepEqual(card.gatt, {})
  assert.ok(count(card) >= 2)
  const panel = designer(editor)
  if (template.id === 'sport') {
    assert.ok(panel.data.sport.heroMetric && panel.data.sport.modes.length)
  }
  panel.onApply()
  editor.onSaveTap()
  const saved = cards.get(card.id)
  assert.equal(count(parse(serializeCardConfig(saved)).profile), count(saved))
  assert.equal(cards.list().length, before + 1)
}
profile.observedDevice = { name: 'test' }
profile.name = '测'.repeat(64)
profile.matchRules = { advertisedName: { prefixes: ['TS'] } }
profile.variants.push({
  ...copy(profile.variants[0]), id: 'other', priority: 1, fallback: false,
  match: { gattFingerprint: { requiredServiceUuids: ['FFF0'] } },
})
profiles.save(profile)
const editor = page('editor', { profileId: profile.id })
const original = copy(editor.data.card.controls)
const panel = designer(editor)
panel.onSelect(tap({ id: original[1].id }))
panel.onRename(input('动作'))
panel.onCopy()
panel.onMove(tap({ delta: -1 }))
panel.onLayout(tap({ mode: 'wide' }))
panel.onEmphasis()
assert.equal(panel.data.sections[0].layout, 'grid')
assert.equal(panel.data.sections[0].items[0].span, 2)
assert.deepEqual(editor.data.card.controls, original, 'Unapplied changes must be isolated')
panel.onApply()
assert.equal(count(editor.data.card), 2)
assert.equal(count(profiles.get(profile.id)), 1)
editor.onSaveTap()
const updated = profiles.get(profile.id)
assert.deepEqual(updated.variants, profile.variants)
assert.deepEqual(updated.matchRules, profile.matchRules)
assert.deepEqual(updated.controlPanel.controls[1].command, original[1].command)
assert.equal(updated.controlPanel.controls[1].ui.emphasis, 'primary')
assert.equal(updated.name.length, 64)
const duplicate = profiles.duplicate(profile.id)
assert.notEqual(duplicate.id, profile.id)
assert.equal(duplicate.observedDevice, undefined)
assert.deepEqual(duplicate.variants, updated.variants)
assert.equal(profiles.get(profile.id).observedDevice.name, 'test')
editor.onVariantChange(input('1'))
editor.onCandidateMenu(tap({ endpoint: 'read' }))
navigation.success({ tapIndex: 0 })
for (const [field, value] of [['serviceUuid', 'FFF0'], ['characteristicUuid', 'FFF3']]) {
  editor.onCandidateInput({ ...tap({ endpoint: 'read', index: 0, field }), ...input(value) })
}
editor.onReceiveEncodingChange(input('2'))
editor.onSaveTap()
assert.deepEqual(profiles.get(profile.id).variants[0], profile.variants[0])
assert.deepEqual(profiles.get(profile.id).variants[1].gatt.read[0].properties, ['read'])
assert.equal(profiles.get(profile.id).controlPanel.protocol.receiveText.encoding, 'utf8')
editor.onCandidateMenu(tap({ endpoint: 'read', index: 0 }))
navigation.success({ tapIndex: 1 })
assert.deepEqual(editor.data.profile.variants[1].gatt.read, [])
const next = designer(editor)
next.onAdd(input(0))
assert.equal(next.data.controls.length, 4)
next.onRemove()
assert.equal(next.data.controls.length, 3)
console.log('Configuration examples, drafts, templates, visual editing and profile round-trips PASS')

// Exercise the same event-channel entry as the import page with no active BLE device.
async function testPanel() {
  const { compactPanelControls, shortChoices, needsConfirmation } = framework('panel-presentation')
  const { organizePanelSections, buildAdaptiveControlUiLayout } = framework('control-ui')
  const { profileToEditorCard } = require(base + 'subpkg-custom/profile-editor')
  const controls = lightProfile.controlPanel.controls
  const command = (id, label, template, order) => ({
    type: 'button', id, label, command: { encoding: 'hex', template }, order,
  })
  const off = command('off', '关灯', 'AA 00', 1)
  const on = command('on', '开灯', 'AA 01', 2)
  const danger = command('reset', '恢复出厂设置', 'FF', 5)
  const tool = { ...command('tool', '校准', 'EE', 4), ui: { role: 'advanced' } }
  const data = [off, on, controls[3], tool, danger]
  const raw = copy(data)
  const compact = compactPanelControls(data)
  assert.equal(compact.length, 4)
  assert.equal(count({ controls: data }), 4)
  assert.equal(compact[0].type, 'toggle')
  assert.equal(compact[0].label, '灯光')
  for (const [start, stop] of [['打开LED灯', '关闭LED灯'], ['风扇开启', '风扇关闭'], ['Power ON', 'Power OFF']]) {
    const merged = compactPanelControls([{ ...on, label: start }, { ...off, label: stop }])
    assert.equal(merged.length, 1)
    assert.equal(merged[0].onCommand, on.command)
  }
  assert.equal(compact[0].onCommand, on.command)
  assert.equal(compact[0].offCommand, off.command)
  assert.deepEqual(data, raw)
  for (const unrelated of [
    { ...on, disabled: true }, { ...on, label: '开风扇' },
    { ...on, ui: { group: '客厅' } }, { ...on, ui: { confirm: true } },
  ]) assert.equal(compactPanelControls([off, unrelated]).length, 2)
  assert.ok(shortChoices(controls[3].options))
  assert.ok(!shortChoices(Array.from({ length: 5 }, () => ({ label: '短' }))))
  assert.ok(!shortChoices([{ label: '选项' }, { label: '特别长的选项名称' }]))
  assert.ok(needsConfirmation({ ...tool, ui: { confirm: true } }))
  const sections = organizePanelSections(buildAdaptiveControlUiLayout(compact).regions)
  assert.deepEqual(sections.filter(s => s.folded).map(s => s.id), ['maintenance', 'guarded'])
  assert.equal(sections.flatMap(s => s.items).length, 4)
  const create = page('create', {})
  create.previewConfigText(example)
  assert.equal(create.data.previewControlCount, 3)
  const storeBefore = JSON.stringify([...storage])
  create.onOpenPreview()
  const channel = new EventEmitter()
  const offline = page('control', { preview: '1' }, channel)
  navigation.success({ eventChannel: channel })
  assert.equal(offline.data.previewOnly, true)
  assert.equal(offline.data.sampleMode, true)
  assert.equal(offline.transaction, null)
  await offline.onConnectTap()
  await offline.onReadTap()
  await offline.onChoiceChange({ detail: { id: 'mode', value: 2 } })
  assert.equal(offline.data.choiceIndexes.mode, 2)
  offline.onSampleToggle()
  assert.equal(offline.data.state, 'idle')
  assert.equal(offline.data.choiceIndexes.mode, -1)
  await offline.onUnload()
  create.onAdjustPreview()
  const designEvents = new EventEmitter()
  designEvents.on('applyPanel', navigation.events.applyPanel)
  const layout = page('designer', {}, designEvents)
  navigation.success({ eventChannel: designEvents })
  layout.onSelect(tap({ id: 'power' }))
  layout.onRename(input('总电源'))
  layout.onApply()
  assert.equal(create.data.previewProfile.controlPanel.controls[1].label, '总电源')
  assert.deepEqual(parse(create.data.importConfigText).profile, create.data.previewProfile)
  assert.equal(JSON.stringify([...storage]), storeBefore)

  await create.onConfirmImport()
  assert.equal(profiles.get(lightProfile.id).controlPanel.controls[1].label, '总电源')
  assert.equal(navigation.url, '/subpkg-custom/pages/device-profile/index?profileId=' + lightProfile.id)
  assert.deepEqual(profiles.get(lightProfile.id).variants, lightProfile.variants)
  const profileCard = profileToEditorCard(lightProfile)
  const feedback = { commandOffset: -1, commandValue: 0, byteOffset: 0, valueType: 'uint8', scale: 1, offset: 0 }
  profileCard.controls = [...data, { ...controls[1], order: 6, feedback }]
  const saved = cards.save(profileCard)
  const runtime = page('control', { cardId: saved.id })
  const session = framework('gatt-session').customGattSession
  const writes = []
  const write = session.write
  session.write = async payload => { writes.push([...new Uint8Array(payload)]) }
  try {
    runtime.setData({ state: 'ready' })
    await runtime.onToggleChange({ detail: { id: 'off', value: true } })
    assert.equal(runtime.data.controlStates.off, 'sent')
    await runtime.onToggleChange({ detail: { id: 'off', value: false } })
    await runtime.onChoiceChange({ detail: { id: 'mode', value: 2 } })
    assert.equal(runtime.data.controlStates.mode, 'sent')
    assert.deepEqual(writes, [[170, 1], [170, 0], [170, 3, 2, 85]])
    await runtime.onToggleChange({ detail: { id: 'power', value: true } })
    assert.equal(runtime.data.controlStates.power, 'waiting')
    runtime.applyReceive(Uint8Array.of(1).buffer)
    assert.equal(runtime.data.controlStates.power, 'success')
    assert.equal(runtime.data.confirmedToggles.power, true)
    wx.showModal = async () => ({ confirm: false })
    await runtime.runButton('reset')
    assert.equal(writes.length, 4)
    wx.showModal = async () => ({ confirm: true })
    await runtime.runButton('reset')
    assert.deepEqual(writes[4], [255])
    runtime.resetPanelState()
    assert.equal(runtime.data.confirmedToggles.power, undefined)
    assert.deepEqual(copy(cards.get(saved.id).controls), copy(saved.controls))
  } finally {
    session.write = write
    await runtime.onUnload()
  }
  console.log('Control pairing, mode selection, local preview, feedback and confirmation PASS')
}
testPanel().catch(error => { console.error(error); process.exitCode = 1 })
