const assert = require('assert')
const {
  buildControlUiLayout,
  buildAdaptiveControlUiLayout,
  buildSportDashboardLayout,
  buildSportDashboardFallbackLayout,
  matchesExpectedControlFeedback,
} = require('../tmp/control-ui-test/common/framework/control-ui.js')
const {
  createEmptyCard,
  createDefaultControl,
  cloneControl,
  cloneCard,
  validateCard,
} = require('../tmp/control-ui-test/common/framework/custom-card-types.js')

const display = (id, ui) => ({
  id, label: id, order: 0, type: 'display',
  commandOffset: -1, commandValue: 0, byteOffset: 0,
  valueType: 'uint8', scale: 1, offset: 0, ui,
})
const button = (id, ui) => ({
  id, label: id, order: 0, type: 'button',
  command: { encoding: 'hex', template: 'AA' }, ui,
})
const group = (label, description, order = 0) => ({
  id: label, label, order, type: 'group', description,
})
const pairing = {
  id: 'legacy-pair', label: '旧配对请求', order: 0, type: 'pairing',
  command: { encoding: 'ascii', template: 'AT+PAIR=1' },
}
const toggle = {
  id: 'power', label: '电源', order: 0, type: 'toggle',
  onCommand: { encoding: 'hex', template: '01' },
  offCommand: { encoding: 'hex', template: '00' },
}

let result = buildControlUiLayout([])
assert.deepStrictEqual(result.sections, [])
assert.strictEqual(result.hiddenLegacyPairingCount, 0)

const adaptiveControls = [
  display('voltage', { role: 'hero-metric' }),
  display('temperature', { role: 'status' }),
  button('read-status', { role: 'quick-action' }),
  { ...toggle, id: 'power', label: '电源', ui: { role: 'setting' } },
  { id: 'level', label: '亮度', order: 4, type: 'slider', min: 0, max: 100, step: 1,
    protocolMin: 0, protocolMax: 255, sendMode: 'release', throttleMs: 100,
    command: { encoding: 'hex', template: '{value:uint8}' }, ui: { role: 'setting' } },
  { id: 'mode-choice', label: '工作模式', order: 5, type: 'choice', options: [],
    command: { encoding: 'hex', template: '{value:uint8}' }, ui: { role: 'setting' } },
  { id: 'hue', label: '颜色', order: 6, type: 'color', initialValue: '#FFFFFF',
    command: { encoding: 'hex', template: 'AA' }, ui: { role: 'setting' } },
  { id: 'text-cmd', label: '文本命令', order: 7, type: 'text', maxLength: 32,
    command: { encoding: 'ascii', template: '{value}' }, ui: { role: 'setting' } },
  { ...button('preset'), label: '预设模式', ui: { role: 'mode' } },
  { ...button('tool'), label: '读取信息', ui: { role: 'advanced' } },
  { ...button('future-role'), label: '未来角色动作', ui: { role: 'future-role' } },
]
const adaptive = buildAdaptiveControlUiLayout(adaptiveControls)
assert.deepStrictEqual(adaptive.regions.map(region => region.kind),
  ['status', 'actions', 'settings', 'modes', 'advanced'],
  'Adaptive layout must create stable semantic regions for every supported control type')
assert.deepStrictEqual(adaptive.regions.map(region => region.title),
  ['实时状态', '快捷操作', '参数设置', '工作模式', '设备工具'])
assert.deepStrictEqual(adaptive.regions.map(region => region.controls.map(control => control.id)), [
  ['voltage', 'temperature'],
  ['read-status', 'future-role'],
  ['power', 'level', 'mode-choice', 'hue', 'text-cmd'],
  ['preset'],
  ['tool'],
])
assert.strictEqual(adaptive.hiddenLegacyPairingCount, 0)

const explicitAdaptive = buildAdaptiveControlUiLayout([
  group('设备运行', '用户显式定义的区域'),
  button('start'),
  { ...toggle, id: 'run-state', label: '运行开关' },
  group('数据监测', '设备上报数据'),
  display('runtime'),
])
assert.deepStrictEqual(explicitAdaptive.regions.map(region => [region.kind, region.title]), [
  ['custom', '设备运行'],
  ['custom', '数据监测'],
], 'Explicit groups must retain their authored boundaries and titles')

const singleWideMetric = buildAdaptiveControlUiLayout([
  display('main-reading', { role: 'metric', layout: 'grid', span: 2 }),
])
assert.strictEqual(singleWideMetric.regions[0].layout, 'grid',
  'AI may request a full-width metric even when it is the only control in its region')
assert.strictEqual(singleWideMetric.regions[0].items[0].span, 2)

const fallbackAdaptive = buildAdaptiveControlUiLayout([
  button('known-action'),
  { ...pairing, order: 1 },
])
assert.deepStrictEqual(fallbackAdaptive.regions.map(region => region.kind), ['actions'])
assert.strictEqual(fallbackAdaptive.hiddenLegacyPairingCount, 1,
  'Adaptive layout must preserve legacy pairing hiding behavior')

result = buildControlUiLayout([button('a'), button('b'), display('voltage'), display('temperature')])
assert.deepStrictEqual(result.sections.map(section => section.title), ['设备操作', '设备数据'])
assert.strictEqual(result.sections[0].layout, 'grid')
assert.strictEqual(result.sections[1].layout, 'grid')
assert.deepStrictEqual(result.sections[0].items.map(item => item.presentation), ['action', 'action'])
assert.deepStrictEqual(result.sections[1].items.map(item => item.presentation), ['metric', 'metric'])
assert.deepStrictEqual(result.sections[0].items.map(item => item.span), [1, 1])
assert.deepStrictEqual(result.sections[1].items.map(item => item.span), [1, 1])
const iconControls = [
  button('unlock'), button('lock'), button('refresh'),
  { ...button('manual-mode'), label: '手动模式' },
  { ...button('proximity-mode'), label: '无感模式' },
  button('pair'), button('search'), button('reset'), button('start'),
  button('stop'), button('light'), button('custom-action'), toggle,
  { id: 'level', label: '亮度', order: 0, type: 'slider', min: 0, max: 100, step: 1,
    protocolMin: 0, protocolMax: 255, sendMode: 'release', throttleMs: 100,
    command: { encoding: 'hex', template: '{value:uint8}' } },
  { id: 'mode', label: '模式', order: 0, type: 'choice', options: [],
    command: { encoding: 'hex', template: '{value:uint8}' } },
  { id: 'hue', label: '颜色', order: 0, type: 'color' },
  { id: 'command-text', label: '指令', order: 0, type: 'text' },
  display('voltage'),
  { ...display('current-mode'), label: '当前模式' },
  { ...display('connection-auth'), label: '当前连接认证' },
]
const renderedIcons = buildControlUiLayout(iconControls).sections.flatMap(section =>
  section.items.map(item => item.icon),
)
assert.deepStrictEqual(renderedIcons, [
  'unlock', 'lock', 'refresh', 'slider', 'radar', 'bluetooth', 'search',
  'reset', 'play', 'stop', 'light', 'command', 'toggle', 'slider',
  'choice', 'color', 'text', 'metric', 'mode-state', 'shield-check',
], 'Control UI engine must distinguish semantic action and status icons')

result = buildControlUiLayout([
  button('unlock', { layout: 'grid' }),
  toggle,
  { id: 'level', label: '亮度', order: 2, type: 'slider', min: 0, max: 100, step: 1,
    protocolMin: 0, protocolMax: 255, sendMode: 'release', throttleMs: 100,
    command: { encoding: 'hex', template: '{value:uint8}' }, ui: { layout: 'grid' } },
])
assert.strictEqual(result.sections[0].layout, 'list',
  'mixed controls default to list unless every control explicitly requests grid')

result = buildControlUiLayout([group('基础操作', '常用功能'), toggle, button('unlock')])
assert.strictEqual(result.sections.length, 1)
assert.strictEqual(result.sections[0].title, '基础操作')
assert.strictEqual(result.sections[0].description, '常用功能')
assert.deepStrictEqual(result.sections[0].controls.map(control => control.id), ['power', 'unlock'])

result = buildControlUiLayout([button('a', { group: '灯光' }), button('b', { group: '灯光' })])
assert.strictEqual(result.sections.length, 1)
assert.strictEqual(result.sections[0].title, '灯光')
assert.strictEqual(result.sections[0].layout, 'grid')

result = buildControlUiLayout([button('a', { layout: 'list' }), button('b', { layout: 'list' })])
assert.strictEqual(result.sections[0].layout, 'list')
assert.deepStrictEqual(result.sections[0].items.map(item => item.presentation), ['action', 'action'])

result = buildControlUiLayout([
  button('unlock', { layout: 'grid' }),
  { ...toggle, ui: { layout: 'grid' } },
  { id: 'level', label: '亮度', order: 2, type: 'slider', min: 0, max: 100, step: 1,
    protocolMin: 0, protocolMax: 255, sendMode: 'release', throttleMs: 100,
    command: { encoding: 'hex', template: '{value:uint8}' }, ui: { layout: 'grid' } },
])
assert.strictEqual(result.sections[0].layout, 'grid')
assert.deepStrictEqual(result.sections[0].items.map(item => item.presentation), ['action', 'row', 'panel'])
assert.deepStrictEqual(result.sections[0].items.map(item => item.span), [1, 2, 2],
  'complex controls span the full grid width by default')

result = buildControlUiLayout([pairing, button('unlock'), display('voltage')])
assert.strictEqual(result.hiddenLegacyPairingCount, 1)
assert.deepStrictEqual(result.sections.map(section => section.title), ['设备操作', '设备数据'])
assert.ok(result.sections.every(section => section.controls.every(control => control.type !== 'pairing')))

const validCard = createEmptyCard()
const configuredButton = createDefaultControl('button', 0)
configuredButton.ui = { group: '照明', layout: 'grid', emphasis: 'primary', span: 2 }
configuredButton.description = '切换照明输出'
validCard.controls = [configuredButton]
assert.strictEqual(validateCard(validCard).valid, true)
const clonedButton = cloneControl(configuredButton)
assert.deepStrictEqual(clonedButton.ui, configuredButton.ui)
assert.notStrictEqual(clonedButton.ui, configuredButton.ui)

const invalidCard = createEmptyCard()
const invalidButton = createDefaultControl('button', 0)
invalidButton.ui = { span: 3 }
invalidCard.controls = [invalidButton]
assert.strictEqual(validateCard(invalidCard).valid, false)

const sportControls = [
  group('训练数据', '本次训练统计', 0),
  { ...display('jump-count', { role: 'hero-metric' }), order: 1 },
  { ...display('duration', { role: 'duration-metric' }), order: 2 },
  { ...display('battery', { role: 'metric' }), order: 3 },
  group('训练模式', '按设备协议选择预设', 4),
  { ...button('free-jump', { role: 'mode' }), order: 5 },
  { ...button('refresh', { role: 'primary-action' }), order: 6 },
  group('设备工具', '认证和状态读取', 7),
  { ...button('auth', { role: 'utility' }), order: 8 },
  { ...display('auth-result', { role: 'utility' }), order: 9 },
  group('扩展功能', '未分配运动角色的控件仍需呈现', 10),
  { ...toggle, id: 'extra-power', label: '辅助电源', order: 11 },
  { ...button('extra-command'), label: '辅助命令', order: 12 },
  { ...display('extra-value'), label: '辅助读数', order: 13 },
  { ...pairing, order: 14 },
]
const sportLayout = buildSportDashboardLayout(sportControls)
assert.strictEqual(sportLayout.heroMetric.id, 'jump-count')
assert.strictEqual(sportLayout.durationMetric.id, 'duration')
assert.deepStrictEqual(sportLayout.metrics.map(control => control.id), ['battery'])
assert.deepStrictEqual(sportLayout.modes.map(control => control.id), ['free-jump'])
assert.strictEqual(sportLayout.primaryAction.id, 'refresh')
assert.deepStrictEqual(sportLayout.utilities.map(control => control.id), ['auth', 'auth-result'])
assert.strictEqual(sportLayout.heroTitle, '训练数据')
assert.strictEqual(sportLayout.modeTitle, '训练模式')
assert.strictEqual(sportLayout.modeDescription, '按设备协议选择预设')
assert.strictEqual(sportLayout.utilityTitle, '设备工具')
const sportFallback = buildSportDashboardFallbackLayout(sportControls, sportLayout)
assert.deepStrictEqual(sportFallback.sections.map(section => section.title), ['扩展功能'])
assert.deepStrictEqual(sportFallback.sections[0].controls.map(control => control.id),
  ['extra-power', 'extra-command', 'extra-value'])
assert.strictEqual(sportFallback.hiddenLegacyPairingCount, 1,
  'Legacy pairing must remain hidden in the fallback renderer')

const sportCard = createEmptyCard()
sportCard.ui = { template: 'sport-dashboard' }
sportCard.controls = sportControls
assert.strictEqual(validateCard(sportCard).valid, true,
  'Sport Dashboard card with semantic control roles must validate')
const clonedSportCard = cloneCard(sportCard)
assert.deepStrictEqual(clonedSportCard.ui, sportCard.ui)
assert.notStrictEqual(clonedSportCard.ui, sportCard.ui)

const invalidSportCard = createEmptyCard()
invalidSportCard.ui = { template: 'sport-dashboard' }
invalidSportCard.controls = [display('jump-count', { role: 'hero-metric' })]
assert.strictEqual(validateCard(invalidSportCard).valid, false,
  'Sport Dashboard must require at least one mode control')

const invalidRoleCard = createEmptyCard()
invalidRoleCard.controls = [button('bad-hero', { role: 'hero-metric' })]
assert.strictEqual(validateCard(invalidRoleCard).valid, false,
  'Metric roles must only be assigned to display controls')

const semanticRoleCard = createEmptyCard()
const semanticAction = createDefaultControl('button', 0)
semanticAction.ui = { role: 'quick-action' }
const semanticSetting = createDefaultControl('slider', 1)
semanticSetting.ui = { role: 'setting' }
const semanticStatus = createDefaultControl('display', 2)
semanticStatus.ui = { role: 'status' }
semanticRoleCard.controls = [semanticAction, semanticSetting, semanticStatus]
assert.strictEqual(validateCard(semanticRoleCard).valid, true,
  'AI-authored quick action, setting and status roles must validate')

const invalidSettingRoleCard = createEmptyCard()
const invalidSettingToggle = createDefaultControl('toggle', 0)
invalidSettingToggle.ui = { role: 'quick-action' }
invalidSettingRoleCard.controls = [invalidSettingToggle]
assert.strictEqual(validateCard(invalidSettingRoleCard).valid, false,
  'quick-action must only be assigned to button controls')

const toggleFeedback = {
  id: 'power', label: '电源', order: 0, type: 'toggle',
  onCommand: { encoding: 'hex', template: '01' },
  offCommand: { encoding: 'hex', template: '00' },
}
assert.strictEqual(matchesExpectedControlFeedback(toggleFeedback, 1, true), true)
assert.strictEqual(matchesExpectedControlFeedback(toggleFeedback, 0, true), false)

const slider = {
  id: 'level', label: '亮度', order: 0, type: 'slider',
  min: 0, max: 100, step: 2, protocolMin: 0, protocolMax: 255,
  sendMode: 'release', throttleMs: 100,
  command: { encoding: 'hex', template: '{value:uint8}' },
}
assert.strictEqual(matchesExpectedControlFeedback(slider, 51, 50), true)
assert.strictEqual(matchesExpectedControlFeedback(slider, 54, 50), false)

const choice = {
  id: 'mode', label: '模式', order: 0, type: 'choice',
  options: [{ label: '自动', value: 0 }, { label: '手动', value: 1 }],
  command: { encoding: 'hex', template: '{value:uint8}' },
}
assert.strictEqual(matchesExpectedControlFeedback(choice, 1, 1), true)
assert.strictEqual(matchesExpectedControlFeedback(choice, 0, 1), false)

console.log('Control UI layout, schema and feedback regression tests PASS')
