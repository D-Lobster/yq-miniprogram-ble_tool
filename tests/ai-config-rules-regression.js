const assert = require('assert')
const fs = require('fs')
const path = require('path')
const root = path.resolve(__dirname, '..')
const { parseSmartDeviceConfigText } = require('../tmp/device-profile-test/common/framework/smart-device-config-transfer.js')
const { SMART_DEVICE_CONFIG_RULES_TEXT } = require('../tmp/device-profile-test/common/framework/smart-device-config-rules.js')

const schema = JSON.parse(fs.readFileSync(path.join(root, 'docs/yq-device-profile.schema.json'), 'utf8'))
const v4Rules = fs.readFileSync(path.join(root, 'docs/AI_PROTOCOL_CONFIG_RULES.md'), 'utf8')
const v5Rules = fs.readFileSync(path.join(root, 'docs/SMART_DEVICE_CONFIG_RULES_V5.md'), 'utf8')

assert.ok(schema.required.includes('controlPanel'), 'V5 import schema must require controlPanel')
assert.ok(schema.$defs.controlPanel.properties.controls.items.oneOf.length >= 8,
  'V5 Schema must describe concrete control variants, not generic objects')
assert.strictEqual(schema.$defs.pairingControl.deprecated, true,
  'Legacy pairing control must be marked as compatibility-only')
assert.ok(schema.$defs.controlPanel.allOf.length > 0,
  'V5 Schema must express Sport Dashboard cross-field constraints')
for (const role of ['status', 'quick-action', 'setting', 'advanced']) {
  assert.ok(schema.$defs.uiHints.properties.role.enum.includes(role),
    'V5 Schema must accept the AI UI semantic role: ' + role)
}

assert.ok(v4Rules.includes('V4 历史卡片兼容规则（Legacy）'))
assert.ok(v4Rules.includes('不用于生成新配置'))
assert.ok(v5Rules.includes('单个裸 JSON 对象'))
assert.ok(v5Rules.includes('不得附加 Markdown 围栏'))
assert.ok(v5Rules.includes('pairing'))
assert.ok(v5Rules.includes('V5 配置不只是协议映射'))
assert.ok(v5Rules.includes('#0EA5A0'), 'New AI profiles must use the original YQ teal brand accent')
assert.ok(SMART_DEVICE_CONFIG_RULES_TEXT.includes('#0EA5A0'), 'Exported AI rules must include the original YQ teal brand requirement')
for (const role of ['status', 'quick-action', 'setting', 'advanced']) {
  assert.ok(v5Rules.includes('`' + role + '`'), 'V5 AI rules must explain UI role: ' + role)
}

assert.ok(SMART_DEVICE_CONFIG_RULES_TEXT.includes('YQ Smart BLE Device Profile V5'))
assert.ok(SMART_DEVICE_CONFIG_RULES_TEXT.includes('附录 A · 已验证 V5 样例'))
assert.ok(SMART_DEVICE_CONFIG_RULES_TEXT.includes('附录 B · V5 JSON Schema'))
assert.ok(SMART_DEVICE_CONFIG_RULES_TEXT.includes('YQ_Device_Profile_Standard_V5.json'))
assert.ok(SMART_DEVICE_CONFIG_RULES_TEXT.includes('YQ_Device_Profile_Sport_Dashboard_V5.json'))
assert.ok(SMART_DEVICE_CONFIG_RULES_TEXT.includes('页面模板与 UI 语义（AI 必须认真设计）'),
  'The actual exported AI rules must contain the new UI design requirements')
for (const role of ['status', 'quick-action', 'setting', 'advanced']) {
  assert.ok(SMART_DEVICE_CONFIG_RULES_TEXT.includes('`' + role + '`'),
    'The actual exported AI rules must include UI role: ' + role)
}

for (const file of [
  'test-cards/YQ_Device_Profile_Standard_V5.json',
  'test-cards/YQ_Device_Profile_Sport_Dashboard_V5.json',
]) {
  const source = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'))
  const result = parseSmartDeviceConfigText(JSON.stringify(source))
  assert.strictEqual(result.sourceKind, 'device-profile')
  assert.strictEqual(result.profile.schemaVersion, 5)
  assert.ok(result.profile.controlPanel)
  assert.strictEqual(result.profile.source.kind, 'ai-generated')
  assert.strictEqual(result.profile.controlPanel.color, '#0EA5A0', 'V5 examples must use the unified original YQ teal brand color')
  assert.ok(result.profile.controlPanel.controls.length > 0)
  if (file.includes('Sport_Dashboard')) {
    assert.strictEqual(result.profile.controlPanel.ui.template, 'sport-dashboard')
  }
}

console.log('AI V5 rules, generated export, schema and import examples regression tests PASS')
