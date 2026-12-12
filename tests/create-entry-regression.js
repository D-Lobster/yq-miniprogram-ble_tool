const assert = require('assert')
const fs = require('fs')
const path = require('path')
const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

const pageTs = read('subpkg-custom/pages/create/index.ts')
const pageWxml = read('subpkg-custom/pages/create/index.wxml')
const pageScss = read('subpkg-custom/pages/create/index.scss')
const configRules = read('common/framework/device-config-rules.ts')

for (const title of ['手动创建配置', '导入设备配置 JSON', '查看配置规则']) {
  assert.ok(pageWxml.includes(title), 'Create page must expose the path: ' + title)
}
assert.ok(pageWxml.includes('bindtap="onCreateBlank"'), 'Manual creation must remain available')
assert.ok(pageWxml.includes('bindtap="onToggleImport"'))
assert.ok(pageWxml.includes('wx:if="{{importExpanded}}"'))
assert.ok(pageWxml.includes('bindtap="onToggleSpec"'))
assert.ok(pageWxml.includes('wx:if="{{specExpanded}}"'))
assert.ok(pageWxml.includes('bindtap="onExportConfigRules"'))
assert.ok(pageWxml.includes('bindtap="onChooseConfigFile"'))
assert.ok(pageWxml.includes('bindinput="onImportConfigInput"'))
assert.ok(pageWxml.includes('bindtap="onConfirmImport"'))
assert.ok(pageWxml.includes('bindtap="onConfirmImport"') && pageWxml.includes('bindtap="onCancelImport"'))
assert.ok(pageWxml.includes('设备配置规则') && pageWxml.includes('导出配置规则'))
assert.ok(pageWxml.includes('本工具仅处理本地配置文件和 BLE 通信'))
assert.ok(pageTs.includes('onExportConfigRules()'))
assert.ok(pageTs.includes("from '../../../common/framework/device-config-rules'"))
assert.ok(!pageTs.includes('onCopyAiPrompt') && !pageTs.includes('onCopyGeneratePrompt') && !pageTs.includes('onExportAiRules'))
assert.ok(!pageTs.includes('onToggleAiGuide') && !pageTs.includes('smart-device-config-rules'))
assert.ok(!pageTs.includes('wx.setClipboardData') && !pageTs.includes('wx.request'),
  'Personal-review version must not expose prompt copying or remote model calls')
assert.ok(!/\bAI\b|人工智能|提示词|大模型/.test(pageWxml + pageTs + pageScss),
  'Create page must not advertise AI generation or prompts')
assert.ok(!/\bV4\b|\bV5\b|Device Profile/.test(pageWxml),
  'Create page must present one user-facing configuration-rule format without version labels')
assert.ok(!/\bAI\b|人工智能|提示词|\bV4\b|\bV5\b/.test(configRules),
  'Exported configuration rules must stay neutral and version-free for users')
assert.ok(configRules.includes('## 7. 最小结构示例') && configRules.includes('"controlPanel"') &&
  configRules.includes('"variants"') && configRules.includes('"gatt"'),
  'Exported configuration rules must include a complete structural example')

assert.ok(pageTs.includes('wx.redirectTo({'),
  'Confirm import must replace the one-shot import page with the scanner page, avoiding navigateTo page-stack failures')
assert.ok(pageTs.includes("'/subpkg-custom/pages/device-profile/index?profileId=' + encodeURIComponent(profileId)"),
  'Successful import must navigate to the scanner for the exact saved profile')
assert.ok(pageTs.includes("title: '设备配置已保存'"),
  'A navigation failure must explicitly report that saving succeeded and preserve a recovery path')
assert.ok(pageWxml.includes('previewTemplateText'), 'Preview must not dereference an optional nested UI object')

assert.ok(pageTs.includes("this.previewRevision += 1"), 'Changing or cancelling input must invalidate prior previews')
assert.ok(pageTs.includes('previewProfile: null'), 'Editing input must immediately clear the old preview')
assert.ok(pageTs.includes('countRenderableControls(result.profile)'), 'Preview count must exclude group and hidden legacy pairing markers')
assert.ok(pageTs.includes('if (revision !== this.previewRevision) return'), 'Late file reads/parses must not overwrite a newer import')
assert.ok(pageTs.includes('this.data.previewProfile !== preview'), 'Confirm must re-check that the preview is still the confirmed object after async prompts')
assert.ok(pageTs.includes('this.setData({ importConfigText: text })'), 'Selected file content must become the visible import source')
assert.ok(!pageTs.includes('aiImportExpanded'), 'Old single-panel import state must be removed')
assert.ok(!pageTs.includes('previewProfile?.controlPanel.ui.template'), 'Preview must handle profiles without an optional UI template')

assert.ok(pageScss.includes('min-height: 126rpx;'), 'Entry cards must be compact enough for a single-screen choice')
assert.ok(pageScss.includes('.spec-actions') && pageScss.includes('.file-import-button'))
assert.ok(!pageScss.includes('ai-rule') && !pageScss.includes('option-icon--ai'),
  'Removed AI guide styles must not remain in the create page')
console.log('Create entry, configuration rules, import lifecycle and preview regression tests PASS')
