const assert = require('assert')
const fs = require('fs')
const path = require('path')
const root = path.resolve(__dirname, '..')

function read(file) {
  return fs.readFileSync(path.join(root, file), 'utf8')
}

const tokens = read('app.scss')
assert.ok(
  /--color-bg:\s+#F5F5F0;/.test(tokens) &&
  /--color-surface:\s+#F8F8F4;/.test(tokens) &&
  /--color-border:\s+#E4E2DC;/.test(tokens) &&
  !tokens.includes('#EEF3F6') && !tokens.includes('#F2F7F6'),
  'Legacy pages must share the V3.2 warm-white canvas, soft surface and warm-neutral border'
)
for (const token of [
  '--control-primary-soft',
  '--control-primary-border',
  '--control-disabled-bg',
  '--control-disabled-border',
  '--control-disabled-text',
  '--control-hint',
  '--control-surface-radius',
]) {
  assert.ok(tokens.includes(token), 'Missing shared control design token: ' + token)
}

const homeWxml = read('pages/home/index.wxml')
const homeScss = read('pages/home/index.scss')
assert.ok(homeWxml.includes('wx:for="{{tools}}"') && homeWxml.includes('onToolTap'), 'Home must retain all registered tool routes')
assert.ok(homeWxml.includes('wx:for="{{devices}}"') && homeWxml.includes('wx:key="key"'), 'Both device formats must use a shared uniquely keyed list')
assert.ok(homeWxml.includes('我的设备') && homeWxml.includes('bind:tap="onCreateCard"'), 'My devices must retain the create route')
assert.ok(!homeWxml.includes('BLE DEVICE LAB') && !homeWxml.includes('YQ · DEVICE LAB'), 'Home must not show decorative English labels')
assert.ok(homeScss.includes('background: #FDFEFF;') && homeScss.includes('#0EA5A0') && homeScss.includes('grid-template-columns: repeat(2, minmax(0, 1fr));'), 'Home must use cool-white surfaces, original YQ teal and a two-column tool grid')
assert.ok(!homeWxml.includes('导入配置</text>'), 'Import remains inside the new-device flow; do not add a duplicate home entry')
assert.ok(/class="header-topline">\s*<text class="page-title">YQ BLE<\/text>/.test(homeWxml), 'Title and Bluetooth status must share the compact header row')
assert.ok(!homeWxml.includes('class="section-mark"'), 'Avoid redundant decorative section markers')
assert.ok(!homeWxml.includes('tool-description') && !homeWxml.includes('config-help'), 'Keep the home screen free of redundant hints')
assert.ok(homeWxml.includes('tool-icon--{{item.id}}'), 'Tool icons must retain a semantic per-tool hook')
for (const icon of ['tpms', 'ring', 'ota', 'file-transfer']) {
  assert.ok(homeWxml.includes('/images/home/' + icon + '.png'), 'Missing home tool icon route: ' + icon)
  assert.ok(fs.existsSync(path.join(root, 'images/home/' + icon + '.png')), 'Missing local home tool icon asset: ' + icon)
}
for (const [colorClass, background] of [
  ['.tool-icon--tpms', '#FBF0E4'],
  ['.tool-icon--ring', '#E9F4EE'],
  ['.tool-icon--ota', '#EBF2F9'],
  ['.tool-icon--debug', '#F1ECF7'],
]) {
  assert.ok(homeScss.includes(colorClass) && homeScss.includes('background: ' + background + ';'), 'Missing low-saturation tool color: ' + colorClass)
}
const homeCardRuleStart = homeScss.indexOf('.tool-card,')
const homeCardRuleEnd = homeScss.indexOf('}', homeCardRuleStart)
const homeCardRule = homeScss.slice(homeCardRuleStart, homeCardRuleEnd)
assert.ok(homeCardRuleStart >= 0 && !homeCardRule.includes('gradient') && homeCardRule.includes('background: #FDFEFF;'), 'Home work cards must retain solid cool-white surfaces without decorative gradients')
assert.ok(!homeScss.includes('repeating-radial-gradient') && !homeScss.includes('.page::before'), 'Home must not regress to decorative background rings')
assert.ok(!homeWxml.includes('onSearchTap') && !homeWxml.includes('onMoreTap'), 'Home must not add fake search or menu actions')
assert.ok(homeWxml.includes('create-card--empty') && homeWxml.includes('创建或导入设备'), 'Make import discoverable on an empty home')
assert.ok(/\.device-list\s*\{[^}]*flex-direction: column/.test(homeScss) && !homeWxml.includes('config-grid'), 'Use one row per saved device')
assert.ok(homeScss.includes('background-color: #EFF4FB;') &&
  homeScss.includes('radial-gradient(ellipse 50% 32% at 62% 48%, rgba(130, 184, 242, .18)') &&
  homeScss.includes('linear-gradient(152deg, #EDF3FC') &&
  homeScss.includes('background: #FDFEFF;'),
  'Home must separate the cool blue gradient canvas from cool-white work cards')
assert.ok(!homeScss.includes('radial-gradient(circle, rgba(74, 82, 111'),
  'Home background must avoid repeating dot textures that alias into visible grid lines')
assert.ok(!homeScss.includes('data:image/png;base64,'),
  'Home background must not regress to an extra chip watermark')
assert.ok(homeScss.includes('min-height: 200rpx;') && homeScss.includes('border-radius: 20rpx;'), 'Tool cards need a comfortable touch target')
assert.ok(/\.tool-symbol\s*\{[^}]*width: 60rpx/.test(homeScss) && homeScss.includes('font-size: 32rpx;'), 'Tool pictograms and titles must be legible')
assert.ok(/\.create-card\s*\{[^}]*background: #E8F7F3/.test(homeScss) && homeScss.includes('.plus::after'), 'Use a pale teal add button with a plus')
assert.ok(homeScss.includes('padding-bottom: calc(env(safe-area-inset-bottom) + 40rpx);'), 'Retain safe area at the end of the list')
assert.ok(homeWxml.includes('catch:tap="onDeviceMenu"') && homeWxml.includes('bind:longpress="onDeviceMenu"') && homeWxml.includes('bind:tap="onDeviceTap"'), 'Menu taps must not open the control page, and long press must still work')
assert.ok(homeWxml.includes('connectedKey === item.key') && homeWxml.includes('{{item.status}}') && homeWxml.includes('{{item.detail}}'), 'Show connection state independently of saved configuration state')
assert.ok(homeScss.includes('text-overflow: ellipsis;') && homeScss.includes('min-width: 0;'), 'Long names must leave room for the status and menu')
for (const icon of ['light', 'sport', 'temperature', 'fan', 'lock', 'switch', 'bluetooth']) {
  assert.ok(fs.existsSync(path.join(root, 'images/home/' + icon + '.svg')), 'Missing device icon: ' + icon)
}

const page = read('subpkg-custom/pages/control/index.scss')
assert.ok(page.includes('.control-surface--action') && page.includes('.control-surface--metric'),
  'Action and metric surfaces must have distinct presentation styles')
assert.ok(page.includes('.connection-hint'), 'Disconnected/connecting state needs a visible explanation')
assert.ok(page.includes('background: var(--yq-canvas, #F5F5F0);') &&
  tokens.includes('--yq-canvas: #F5F5F0;') &&
  (tokens.match(/--yq-canvas:/g) || []).length === 1,
  'All standard and sport card pages must share the single warm-white canvas token')
assert.ok(tokens.includes('--yq-primary: #0EA5A0;') &&
  tokens.includes('--yq-surface-glass: #FFFFFF;') &&
  tokens.includes('--yq-text: #1A1A2E;'),
  'All dynamic cards must use the original YQ teal brand palette and opaque white surfaces')
assert.ok(page.includes('.sport-hero') &&
  page.includes('background: var(--yq-surface, #FFFFFF);') &&
  page.includes('color: var(--yq-primary, #0EA5A0);'),
  'Sport dashboard hero must share the warm-white surface and original teal accent')
assert.ok(page.includes('-webkit-line-clamp: 2;'),
  'Device descriptions must be limited to two lines')
const metricRuleStart = page.lastIndexOf('.control-surface--metric {')
const metricRuleEnd = page.indexOf('}', metricRuleStart)
const metricRule = page.slice(metricRuleStart, metricRuleEnd)
assert.ok(metricRule.includes('background: var(--yq-surface, #FFFFFF);') &&
  metricRule.includes('border-color: var(--yq-border, #E4E2DC);'),
  'Read-only metric cards must use solid white surfaces and neutral borders')
assert.ok(page.includes('.control-slider .control-range-inset') && page.includes('padding-right: 44rpx;'),
  'Slider thumbs must have safe horizontal inset on every device profile')

assert.ok(read('common/components/control-metric/index.scss').includes('background: var(--yq-icon-bg, #F3F2ED);'),
  'Metric icons must use a neutral icon well instead of a mint tile')
assert.ok(page.includes('.device-header') && page.includes('background: #FFFFFF;'),
  'Device header must use a solid white surface')

const componentStyles = [
  'control-button',
  'control-toggle',
  'control-slider',
  'control-choice',
  'control-color',
  'control-text',
  'control-metric',
]
for (const name of componentStyles) {
  const scss = read('common/components/' + name + '/index.scss')
  assert.ok(scss.includes('var(--control-hint)'), name + ' must use shared hint typography')
}

const themedComponents = [
  'control-button', 'control-choice', 'control-color', 'control-icon',
  'control-metric', 'control-slider', 'control-text', 'control-toggle',
]
const obsoleteThemeFallbacks = [
  '#16A892', '#168F7B', '#117A69', '#128778', '#DCE6E9',
  '#F2F7F6', '#687782', '#E3E6EA', '#F7F8F9',
]
for (const name of themedComponents) {
  const scss = read('common/components/' + name + '/index.scss')
  for (const obsolete of obsoleteThemeFallbacks) {
    assert.ok(!scss.includes(obsolete),
      name + ' must not retain obsolete V3.1 fallback color ' + obsolete)
  }
}
assert.ok(read('common/components/control-button/index.scss').includes('.action-button--disabled'),
  'Buttons must keep readable disabled contrast')
assert.ok(read('common/components/control-button/index.scss').includes('button.action-button.action-button--disabled') &&
  read('common/components/control-button/index.scss').includes('color: var(--control-disabled-text) !important'),
  'Native WeChat disabled button styles must not wash out action text')
const actionButtonStyles = read('common/components/control-button/index.scss')
assert.ok(/\.action-button--disabled \{\r?\n  border-color: var\(--yq-disabled-border/.test(actionButtonStyles) &&
  actionButtonStyles.includes('background: var(--yq-surface, #FFFFFF);'),
  'Disconnected action tiles must retain a white, clearly separated surface')
assert.ok(actionButtonStyles.includes('.action-button--disabled .action-label { color: var(--control-disabled-text); }'),
  'Disabled action labels must use the readable disabled-text token')
assert.ok(actionButtonStyles.includes('.action-button--disabled .action-icon') &&
  actionButtonStyles.includes('color: var(--yq-text-secondary, #787C8E);'),
  'Disabled action icons must remain legible in a muted teal tone')
const prototype = read('design-prototype/ui-v3/pke-smart-ble-control-v3.html')
assert.ok(prototype.includes('PKE 智能钥匙 · 控制台 V3.0'),
  'The approved PKE prototype must be versioned as V3.0')
assert.ok(prototype.includes('设备身份优先') && prototype.includes('连接信息只说一次'),
  'The prototype must document the device identity and connection hierarchy')
const prototypeDisabledStyle = prototype.match(/\.action:disabled\{[^}]*\}/)
assert.ok(prototypeDisabledStyle && prototypeDisabledStyle[0].includes('background:#fff') &&
  prototypeDisabledStyle[0].includes('color:#53635D'),
  'HTML prototype disabled tiles must match the readable runtime disabled state')
const pageWxml = read('subpkg-custom/pages/control/index.wxml')
assert.ok(pageWxml.includes('class="device-header"') && pageWxml.includes('class="device-heading-row"'),
  'Runtime must use the same device-header hierarchy as the V3 prototype')
assert.ok(read('common/components/control-button/index.wxml').includes('action-button--{{iconName}}'),
  'Action tile must expose semantic styling hooks for unlock/lock and other action icons')

assert.ok(read('common/components/control-text/index.scss').includes('button.action-button.action-button--disabled'),
  'Text send button must override native disabled styling')
assert.ok(read('common/components/control-color/index.scss').includes('button.color-send-button.color-send-button--disabled'),
  'Color send button must override native disabled styling')
assert.ok(read('common/components/control-choice/index.scss').includes('.choice-field--disabled'),
  'Choice picker must visually identify its disabled state')
assert.ok(read('common/components/control-color/index.scss').includes('.color-send-button--disabled'),
  'Color send button must visually identify its disabled state')
assert.ok(read('common/components/control-text/index.scss').includes('.action-button--disabled'),
  'Text send button must visually identify its disabled state')

const toggleWxml = read('common/components/control-toggle/index.wxml')
assert.ok(toggleWxml.includes('control-input--disabled'), 'Toggle must expose disabled styling hook')
const sliderWxml = read('common/components/control-slider/index.wxml')
assert.ok(sliderWxml.includes('control-range--disabled'), 'Slider must expose disabled styling hook')
const choiceWxml = read('common/components/control-choice/index.wxml')
assert.ok(choiceWxml.includes('choice-field--disabled'), 'Choice must expose disabled styling hook')

const iconWxml = read('common/components/control-icon/index.wxml')
const iconScss = read('common/components/control-icon/index.scss')
for (const name of ['bluetooth', 'settings', 'unlock', 'lock', 'refresh', 'mode', 'mode-state', 'radar', 'shield-check', 'toggle', 'slider', 'choice', 'color', 'text', 'metric', 'chevron-right']) {
  assert.ok(iconScss.includes('.control-icon--' + name), 'Missing semantic icon style: ' + name)
}
assert.ok(iconWxml.includes('icon-part--four'), 'Shared icon must use the common shape structure')
assert.ok(iconScss.includes('four-tooth gear'), 'Settings must render as a gear, not a crosshair')
assert.ok(iconScss.includes('Radar / proximity'), 'No-feel mode must have a proximity/radar glyph')
assert.ok(iconScss.includes('Connection authentication'), 'Authentication status must have a shield/check glyph')
assert.ok(read('subpkg-custom/pages/control/index.wxml').includes('control-icon name="settings"'),
  'Device management must use the shared settings icon')
assert.ok(!read('subpkg-custom/pages/control/index.wxml').includes('⚙'),
  'Emoji gear must be removed from the control page')
assert.ok(!read('common/components/control-button/index.wxml').includes('↗'),
  'Generic arrow glyph must be removed from action buttons')

const sportPage = read('subpkg-custom/pages/control/index.wxml')
for (const hook of [
  'class="sport-dashboard"',
  'class="sport-hero"',
  'class="sport-metric-grid"',
  'class="sport-mode-grid"',
  'onSportButtonTap',
  'onToggleSportTools',
]) {
  assert.ok(sportPage.includes(hook), 'Sport Dashboard WXML is missing: ' + hook)
}
const sportStyles = read('subpkg-custom/pages/control/index.scss')
for (const selector of [
  '.page--sport',
  '.sport-hero-value',
  '.sport-metric-card',
  '.sport-mode-card',
  '.sport-tools',
]) {
  assert.ok(sportStyles.includes(selector), 'Sport Dashboard styling is missing: ' + selector)
}
const sportCard = JSON.parse(read('test-cards/BLE_JumpRope_Sport_Dashboard_V1.json')).card
assert.strictEqual(sportCard.ui.template, 'sport-dashboard')
assert.ok(sportCard.controls.length <= 20, 'Sport card must stay within the schema control limit')
assert.strictEqual(sportCard.controls.filter(control => control.ui && control.ui.role === 'hero-metric').length, 1)
assert.ok(sportCard.controls.some(control => control.ui && control.ui.role === 'mode'))
assert.ok(sportCard.controls.some(control => control.ui && control.ui.role === 'primary-action'))
assert.ok(sportPage.includes('wx:else'), 'Standard control page must remain available for cards without a sport template')
assert.ok(sportPage.includes('sportFallbackSections') && sportPage.includes('class="sport-fallback-controls"'),
  'Valid controls without a sport semantic role must fall back to the standard renderer')
assert.ok(sportPage.includes('sportLayout.heroTitle') && sportPage.includes('sportLayout.modeTitle') &&
  sportPage.includes('sportLayout.utilityTitle') && sportPage.includes('sportLayout.primaryAction.label'),
  'Sport section headings and primary action labels must come from the imported configuration')
assert.ok(!sportPage.includes('刷新数据') && !sportPage.includes('连接跳绳设备') &&
  !sportPage.includes('DEVICE ONLINE') && !sportPage.includes('DEVICE OFFLINE'),
  'Sport template must not hard-code device-specific labels or repeat the connection state')

console.log('Dynamic UI design-token and visual-state regression tests PASS')
