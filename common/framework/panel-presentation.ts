import type { ButtonControl, ControlConfig, ToggleControl } from './custom-card-types'

export function needsConfirmation(c: ControlConfig): boolean {
  return c.type === 'button' && (c.ui?.confirm === true ||
    /恢复出厂|恢复默认|清空|擦除|格式化|删除全部|取消.{0,4}授权|解除绑定|开锁|解锁|^复位$|^重置$|factory[ _-]?reset|erase all|format storage|unlock/i.test(c.label))
}

// Only pair unambiguous adjacent outputs within the same authored group.
// Keep command objects intact, including response matching and line endings.
function switchPart(button: ButtonControl) {
  if (button.disabled || button.feedback || button.ui?.role || needsConfirmation(button)) return
  const label = button.label.trim()
  const exact = /^(开启|打开|关闭|开|关|ON|OFF)$/i.exec(label)
  if (exact) return { name: '开关', on: /^(开|打开|ON)/i.test(label) }
  const parts = /^(开启|打开|关闭|开|关)\s*(.+)$/i.exec(label)
  const suffix = /^(.+?)\s*(开启|打开|关闭|开|关|ON|OFF)$/i.exec(label)
  const name = parts?.[2] || suffix?.[1]
  const verb = parts?.[1] || suffix?.[2]
  if (!name || !verb || !/^(灯|灯光|照明|电源|风扇|蜂鸣器|背光|LED灯?\d*|灯带|蓝灯|红灯|绿灯|继电器\d*|通道\d*|power|light)$/i.test(name)) return
  return { name, on: /^(开|打开|ON)/i.test(verb) }
}

function pair(a: ControlConfig, b?: ControlConfig): ToggleControl | undefined {
  if (a.type !== 'button' || b?.type !== 'button' || a.ui?.group !== b.ui?.group) return
  const first = switchPart(a)
  const second = switchPart(b)
  if (!first || !second || first.name !== second.name || first.on === second.on) return
  return {
    id: a.id, type: 'toggle', order: a.order, label: first.name === '灯' ? '灯光' : first.name,
    ui: { ...a.ui, span: 2 },
    onCommand: first.on ? a.command : b.command,
    offCommand: first.on ? b.command : a.command,
  }
}

/** View projection only. Editors, exports and persistence use the original controls. */
export function compactPanelControls(source: ControlConfig[]): ControlConfig[] {
  const sorted = [...source].sort((a, b) => a.order - b.order)
  const result: ControlConfig[] = []
  for (let i = 0; i < sorted.length; i++) {
    const combined = pair(sorted[i], sorted[i + 1])
    result.push(combined || sorted[i])
    if (combined) i++
  }
  return result
}

export function shortChoices(options: { label: string }[]): boolean {
  return options.length >= 2 && options.length <= 4 &&
    options.every(o => o.label.length <= (options.length === 4 ? 3 : 5))
}
