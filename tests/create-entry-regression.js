const assert = require('assert')
const fs = require('fs')
const path = require('path')
const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

const pageTs = read('subpkg-custom/pages/create/index.ts')
const pageWxml = read('subpkg-custom/pages/create/index.wxml')
const pageScss = read('subpkg-custom/pages/create/index.scss')

for (const title of ['用设备说明书生成', '导入已有配置', '手动创建']) {
  assert.ok(pageWxml.includes(title), 'Create page must expose the path: ' + title)
}
assert.ok(pageWxml.includes('bindtap="onToggleAiGuide"'))
assert.ok(pageWxml.includes('bindtap="onToggleImport"'))
assert.ok(pageWxml.includes('wx:if="{{aiGuideExpanded}}"'))
assert.ok(pageWxml.includes('wx:if="{{importExpanded}}"'))
assert.ok(pageWxml.includes('bindtap="onExportAiRules"'))
assert.ok(pageWxml.includes('bindtap="onCopyAiPrompt"'))
assert.ok(pageWxml.includes('bindtap="onCopyGeneratePrompt"'))
assert.ok(pageWxml.includes('bindtap="onChooseConfigFile"'))
assert.ok(pageTs.includes('onCopyGeneratePrompt()'))
assert.ok(pageWxml.includes('bindinput="onImportConfigInput"'))
assert.ok(pageWxml.includes('bindtap="onConfirmImport"'))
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
assert.ok(pageScss.includes('.guide-actions') && pageScss.includes('.file-import-button'))
console.log('Create entry, AI guide, import lifecycle and preview regression tests PASS')
