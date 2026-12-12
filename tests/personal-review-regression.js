const assert = require('assert')
const fs = require('fs')
const path = require('path')
const root = path.resolve(__dirname, '..')

const userFacingRoots = [
  'pages',
  'subpkg-custom',
  'subpkg-debug',
  'subpkg-ota',
  'subpkg-ring',
  'subpkg-tpms',
  'common/components',
]
const userFacingExtensions = new Set(['.wxml', '.wxss', '.scss', '.json', '.ts'])
const forbidden = /\bAI\b|人工智能|生成式|提示词|AI\s*问答|AI\s*绘画|AI\s*换脸|人脸替换|大模型|OpenAI|GPT|DeepSeek|Claude|文心一言|通义千问/i

function walk(relativeDir, output) {
  const absoluteDir = path.join(root, relativeDir)
  for (const entry of fs.readdirSync(absoluteDir, { withFileTypes: true })) {
    const relative = path.join(relativeDir, entry.name)
    if (entry.isDirectory()) {
      walk(relative, output)
    } else if (userFacingExtensions.has(path.extname(entry.name).toLowerCase())) {
      output.push(relative)
    }
  }
}

const userFacingFiles = ['app.json', 'app.ts', 'app.scss']
for (const dir of userFacingRoots) walk(dir, userFacingFiles)
for (const file of userFacingFiles) {
  const text = fs.readFileSync(path.join(root, file), 'utf8')
  assert.ok(!forbidden.test(text), 'User-facing AI service wording must not remain in ' + file)
}

const projectConfig = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'))
const packagedIgnore = (projectConfig.packOptions?.ignore || []).map(item => item.value)
for (const file of ['common/framework/ai-config-rules.ts', 'common/framework/smart-device-config-rules.ts']) {
  assert.ok(fs.existsSync(path.join(root, file)), 'Internal R&D rule source must be preserved: ' + file)
  assert.ok(packagedIgnore.includes(file), 'Internal prompt source must not be packaged into the review build: ' + file)
}
for (const dir of ['docs', 'scripts', 'tests', 'test-cards']) {
  assert.ok(packagedIgnore.includes(dir), 'Internal R&D folder must not be packaged: ' + dir)
}

const createTs = fs.readFileSync(path.join(root, 'subpkg-custom/pages/create/index.ts'), 'utf8')
const createWxml = fs.readFileSync(path.join(root, 'subpkg-custom/pages/create/index.wxml'), 'utf8')
const configRules = fs.readFileSync(path.join(root, 'common/framework/device-config-rules.ts'), 'utf8')
assert.ok(!createTs.includes('wx.request(') && !createTs.includes('uploadFile(') && !createTs.includes('cloud.callFunction'),
  'Create page must not call remote AI or cloud generation endpoints')
assert.ok(createWxml.includes('手动创建配置') && createWxml.includes('导入设备配置 JSON') && createWxml.includes('查看配置规则'))
assert.ok(!/\bV4\b|\bV5\b|Device Profile/.test(createWxml), 'User-facing configuration copy must not expose internal schema versions')
assert.ok(!/\bAI\b|人工智能|提示词|\bV4\b|\bV5\b/.test(configRules), 'Exported configuration rules must stay neutral and version-free')

const appJson = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
const customPackage = (appJson.subpackages || []).find(pkg => pkg.root === 'subpkg-custom')
assert.ok(customPackage, 'Custom BLE subpackage must remain registered')
for (const page of ['pages/create/index', 'pages/editor/index', 'pages/device-profile/index']) {
  assert.ok(customPackage.pages.includes(page), 'Required configuration page must remain registered: ' + page)
}
assert.ok(fs.existsSync(path.join(root, 'images/home/tpms.png')) && fs.existsSync(path.join(root, 'subpkg-ota/ota-core.ts')),
  'BLE tool features and local assets must remain present')

console.log('Personal-review compliance, packaging and configuration-rule tests PASS')
