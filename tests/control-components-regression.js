const assert = require('assert')
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const pageRoot = path.join(root, 'subpkg-custom', 'pages', 'control')
const pageConfig = JSON.parse(fs.readFileSync(path.join(pageRoot, 'index.json'), 'utf8'))
const pageWxml = fs.readFileSync(path.join(pageRoot, 'index.wxml'), 'utf8')
const pageTs = fs.readFileSync(path.join(pageRoot, 'index.ts'), 'utf8')

const contracts = {
  'control-button': [['action', 'onButtonTap']],
  'control-toggle': [['change', 'onToggleChange']],
  'control-slider': [['changing', 'onSliderChanging'], ['change', 'onSliderChange']],
  'control-choice': [['change', 'onChoiceChange']],
  'control-color': [['huechange', 'onColorHueChange'], ['preset', 'onColorPreset'], ['send', 'onColorSend']],
  'control-text': [['input', 'onTextInput'], ['send', 'onTextSend']],
  'control-metric': [],
}

for (const [name, events] of Object.entries(contracts)) {
  const registeredPath = pageConfig.usingComponents[name]
  assert.ok(registeredPath, name + ' must be registered by the control page')
  const componentBase = path.join(root, registeredPath.replace(/^\//, ''))
  assert.ok(fs.existsSync(componentBase + '.json'), name + ' component JSON must exist')
  const componentConfig = JSON.parse(fs.readFileSync(componentBase + '.json', 'utf8'))
  assert.strictEqual(componentConfig.component, true, name + ' must declare component: true')
  assert.strictEqual(componentConfig.usingComponents['control-icon'], '/common/components/control-icon/index',
    name + ' must reuse the shared icon component')
  assert.ok(pageWxml.includes('icon-name="{{item.icon}}"'),
    name + ' must receive its semantic icon from the renderer')

  const componentDir = path.dirname(componentBase)
  const componentWxml = fs.readFileSync(componentBase + '.wxml', 'utf8')
  const componentTs = fs.readFileSync(componentBase + '.ts', 'utf8')
  const componentScss = fs.readFileSync(componentBase + '.scss', 'utf8')
  assert.ok(componentWxml.length > 0 && componentScss.length > 0, name + ' must have view and style')
  assert.ok(pageWxml.includes('<' + name + ' '), name + ' must be used by the page')

  for (const [event, handler] of events) {
    assert.ok(pageWxml.includes('bind:' + event + '="' + handler + '"'),
      name + ' must bind ' + event + ' to ' + handler)
    assert.ok(componentTs.includes("triggerEvent('" + event + "'"),
      name + ' must emit ' + event)
    assert.ok(pageTs.includes(handler + '(e: WechatMiniprogram.CustomEvent<{ id: string'),
      handler + ' must receive the component control id')
  }
}

assert.doesNotMatch(pageWxml, /<(switch|slider|picker|input)\b/,
  'Native control widgets must live inside reusable components')
assert.ok(pageWxml.includes('controlSections'), 'Page must render the UI layout engine output')
assert.ok(pageWxml.includes('wx:for="{{section.items}}"'),
  'Page must render semantic ControlUiRenderItem entries')
assert.ok(pageWxml.includes('control-surface--{{item.presentation}}'),
  'Page must apply the renderer presentation class')
const sliderWxml = fs.readFileSync(path.join(root, 'common/components/control-slider/index.wxml'), 'utf8')
const sliderScss = fs.readFileSync(path.join(root, 'common/components/control-slider/index.scss'), 'utf8')
assert.ok(sliderWxml.includes('class="control-range-inset"'),
  'All profile sliders must use the shared inset touch/track wrapper')
assert.ok(sliderWxml.includes('block-size="28"'),
  'All profile sliders must use the larger thumb for easier touch')
assert.ok(sliderScss.includes('padding: 0 44rpx;'),
  'Slider track must be inset from card edges to avoid edge-touch problems')
assert.ok(sliderScss.includes('width: 100%;') && sliderScss.includes('margin: 10rpx 0 2rpx;'),
  'Slider must fill the inset area without reverting to edge-aligned native margins')
assert.ok(pageTs.includes('buildAdaptiveControlUiLayout(this.panelControls)') && pageTs.includes('compactPanelControls(card.controls)'), 'Page must use the shared UI layout engine')
const buttonWxml = fs.readFileSync(path.join(root, 'common/components/control-button/index.wxml'), 'utf8')
assert.ok(buttonWxml.includes(': control.label}}'),
  'Action buttons must display the configured action label instead of generic 执行')

console.log('Reusable BLE control component contract tests PASS (7 components)')
const iconPath = '/common/components/control-icon/index'
assert.strictEqual(pageConfig.usingComponents['control-icon'], iconPath,
  'Control page must register the shared icon component')
const iconBase = path.join(root, 'common/components/control-icon/index')
const iconConfig = JSON.parse(fs.readFileSync(iconBase + '.json', 'utf8'))
assert.strictEqual(iconConfig.component, true, 'Shared icon must be a reusable component')
for (const extension of ['.ts', '.wxml', '.scss']) {
  assert.ok(fs.existsSync(iconBase + extension), 'Shared icon asset missing: ' + extension)
}
assert.ok(fs.readFileSync(iconBase + '.scss', 'utf8').includes('.control-icon--unlock'),
  'Shared icon component must provide semantic action glyphs')
