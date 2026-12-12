/**
 * @file control-ui.ts
 * @brief Deterministic UI schema and layout engine for YQ Smart BLE controls.
 *
 * UI hints are optional and backward-compatible with existing V4/V5 profiles.
 */
import { needsConfirmation } from './panel-presentation'
import type {
  ButtonControl,
  ControlConfig,
  ControlUiHints,
  DisplayControl,
} from './custom-card-types'
export type { ControlUiHints } from './custom-card-types'

export const CONTROL_UI_SCHEMA_VERSION = 1 as const
export const CONTROL_UI_ENGINE_VERSION = 2 as const

export type ControlUiLayoutMode = 'auto' | 'list' | 'grid'

export type ControlSectionKind = 'operations' | 'data' | 'custom'
export type ControlSectionLayout = 'list' | 'grid'

export type ControlUiPresentation = 'action' | 'metric' | 'row' | 'panel'
export type ControlUiIconName = 'unlock' | 'lock' | 'refresh' | 'mode' | 'mode-state' | 'radar' | 'shield-check' | 'bluetooth' | 'search' | 'reset' | 'play' | 'stop' | 'light' | 'command' | 'toggle' | 'slider' | 'choice' | 'color' | 'text' | 'metric'

export interface ControlUiRenderItem {
  id: string
  control: ControlConfig
  presentation: ControlUiPresentation
  /** Semantic icon selected from control type and action label; presentation-only. */
  icon: ControlUiIconName
  /** 1 = half width in a grid; 2 = full width. */
  span: 1 | 2
}

export interface ControlUiSection {
  folded?: boolean
  id: string
  title: string
  description: string
  kind: ControlSectionKind
  layout: ControlSectionLayout
  controls: ControlConfig[]
  /** Stable presentation items consumed by the WXML renderer. */
  items: ControlUiRenderItem[]
}

export interface ControlUiLayoutResult {
  sections: ControlUiSection[]
  /** Legacy application-level pairing controls are kept in storage for import compatibility, but never rendered. */
  hiddenLegacyPairingCount: number
}

export type AdaptiveRegionKind = 'status' | 'actions' | 'settings' | 'modes' | 'advanced' | 'custom'

export interface AdaptiveControlUiRegion extends Omit<ControlUiSection, 'kind'> {
  kind: AdaptiveRegionKind
}

export interface AdaptiveControlUiLayoutResult {
  regions: AdaptiveControlUiRegion[]
  hiddenLegacyPairingCount: number
}

export interface SportDashboardLayout {
  heroMetric: DisplayControl | null
  durationMetric: DisplayControl | null
  metrics: DisplayControl[]
  modes: ButtonControl[]
  primaryAction: ButtonControl | null
  utilities: Array<ButtonControl | DisplayControl>
  heroTitle: string
  modeTitle: string
  modeDescription: string
  utilityTitle: string
  utilityDescription: string
}

function sectionLayout(controls: ControlConfig[]): ControlSectionLayout {
  const requested = controls
    .map(control => control.ui?.layout)
    .filter((layout): layout is Exclude<ControlUiLayoutMode, 'auto'> =>
      layout === 'list' || layout === 'grid',
    )
  if (requested.length === controls.length && requested.length > 0 && requested.every(layout => layout === requested[0])) {
    return requested[0]
  }
  if (controls.length < 2) return 'list'
  if (controls.length > 1 && controls.every(control =>
    control.type === 'display' || control.type === 'button',
  )) return 'grid'
  return 'list'
}

function resolveControlIcon(control: ControlConfig): ControlUiIconName {
  const identity = (control.id + ' ' + control.label).toLowerCase()

  if (control.type === 'display') {
    if (/(连接认证|认证状态|认证|connection.?auth|auth.?status)/.test(identity)) return 'shield-check'
    if (/(当前模式|模式状态|current.?mode|mode.?state)/.test(identity)) return 'mode-state'
    return 'metric'
  }

  if (control.type === 'button') {
    if (/(unlock|开锁|解锁)/.test(identity)) return 'unlock'
    if (/(lock|闭锁|上锁)/.test(identity)) return 'lock'
    if (/(refresh|刷新|重试)/.test(identity)) return 'refresh'
    if (/(无感|无钥匙|接近|感应|proximity|radar)/.test(identity)) return 'radar'
    if (/(手动|manual)/.test(identity)) return 'slider'
    if (/(pair|配对|蓝牙|bond)/.test(identity)) return 'bluetooth'
    if (/(查询|读取|read|query|search)/.test(identity)) return 'search'
    if (/(复位|重置|reset|清除)/.test(identity)) return 'reset'
    if (/(启动|开始|start)/.test(identity)) return 'play'
    if (/(停止|暂停|stop)/.test(identity)) return 'stop'
    if (/(灯|照明|light)/.test(identity)) return 'light'
    if (/(模式|mode)/.test(identity)) return 'mode-state'
    return 'command'
  }

  switch (control.type) {
    case 'toggle': return 'toggle'
    case 'slider': return 'slider'
    case 'choice': return 'choice'
    case 'color': return 'color'
    case 'text': return 'text'
    default: return 'command'
  }
}

function makeSection(
  id: string,
  title: string,
  description: string,
  kind: ControlSectionKind,
  controls: ControlConfig[],
): ControlUiSection | null {
  if (controls.length === 0) return null
  const layout = sectionLayout(controls)
  const items = controls.map(control => {
    const presentation: ControlUiPresentation = control.type === 'button'
      ? 'action'
      : control.type === 'display'
        ? 'metric'
        : control.type === 'toggle' || control.type === 'choice'
          ? 'row'
          : 'panel'
    const span: 1 | 2 = control.ui?.span === 2 ||
      (control.ui?.span === undefined && (control.label.replace(/[^\x00-\x7F]/g, 'xx').length > 16 || control.ui?.emphasis === 'primary'))
      ? 2
      : control.ui?.span === 1
        ? 1
        : (presentation === 'action' || presentation === 'metric' ? 1 : 2)
    return { id: control.id, control, presentation, icon: resolveControlIcon(control), span }
  })
  return {
    id,
    title,
    description,
    kind,
    layout,
    controls,
    items,
  }
}

function buildExplicitSections(controls: ControlConfig[]): ControlUiSection[] {
  const sections: ControlUiSection[] = []
  let title = '设备操作'
  let description = '设备功能控制'
  let kind: ControlSectionKind = 'operations'
  let current: ControlConfig[] = []
  let index = 0

  const flush = () => {
    const section = makeSection(
      'section-' + index,
      title,
      description,
      kind,
      current,
    )
    if (section) {
      sections.push(section)
      index += 1
    }
    current = []
  }

  for (const control of controls) {
    if (control.type === 'group') {
      flush()
      title = control.label
      description = control.description || ''
      kind = 'custom'
      continue
    }
    current.push(control)
  }
  flush()
  return sections
}

function buildAutomaticSections(controls: ControlConfig[]): ControlUiSection[] {
  const groups = new Map<string, {
    title: string
    description: string
    kind: ControlSectionKind
    controls: ControlConfig[]
  }>()

  for (const control of controls) {
    const hintedGroup = control.ui?.group?.trim()
    const isData = control.type === 'display'
    const title = hintedGroup || (isData ? '设备数据' : '设备操作')
    const kind: ControlSectionKind = hintedGroup ? 'custom' : (isData ? 'data' : 'operations')
    const description = hintedGroup
      ? ''
      : (isData ? '设备反馈与实时测量数据' : '设备功能控制')
    let group = groups.get(title)
    if (!group) {
      group = { title, description, kind, controls: [] }
      groups.set(title, group)
    }
    group.controls.push(control)
  }

  const sections: ControlUiSection[] = []
  let index = 0
  groups.forEach(group => {
    const section = makeSection(
      'section-' + index,
      group.title,
      group.description,
      group.kind,
      group.controls,
    )
    if (section) {
      sections.push(section)
      index += 1
    }
  })
  return sections
}

/**
 * Builds a stable presentation model without changing the source profile/card.
 *
 * Explicit GroupControl markers have priority. Otherwise controls are grouped
 * by optional ui.group hints, falling back to operations/data semantics.
 */
export function buildControlUiLayout(controls: ControlConfig[]): ControlUiLayoutResult {
  const hiddenLegacyPairingCount = controls.filter(control => control.type === 'pairing').length
  const visibleControls = controls.filter(control =>
    control.type !== 'pairing' && control.type !== 'group',
  )
  const hasExplicitGroups = controls.some(control => control.type === 'group')
  const sections = hasExplicitGroups
    ? buildExplicitSections(visibleControlsWithGroupMarkers(controls))
    : buildAutomaticSections(visibleControls)

  return { sections, hiddenLegacyPairingCount }
}

/**
 * Builds a device-agnostic semantic page model from the existing V4/V5 controls.
 * Explicit groups and ui.group hints remain authoritative; ungrouped controls
 * are placed into stable status/action/setting/mode/tool regions.
 */
export function buildAdaptiveControlUiLayout(
  controls: ControlConfig[],
): AdaptiveControlUiLayoutResult {
  const orderedControls = [...controls].sort((a, b) => a.order - b.order)
  const base = buildControlUiLayout(orderedControls)
  const regions: AdaptiveControlUiRegion[] = []
  const titles: Record<Exclude<AdaptiveRegionKind, 'custom'>, string> = {
    status: '实时状态',
    actions: '快捷操作',
    settings: '参数设置',
    modes: '工作模式',
    advanced: '设备工具',
  }
  const rank: Record<AdaptiveRegionKind, number> = {
    status: 0, actions: 1, settings: 2, modes: 3, advanced: 4, custom: 5,
  }

  for (const section of base.sections) {
    // Explicit group / ui.group is user-authored semantic intent. Do not split it.
    if (section.kind === 'custom') {
      regions.push({ ...section, kind: 'custom' })
      continue
    }

    const buckets = new Map<AdaptiveRegionKind, ControlConfig[]>()
    for (const item of section.items) {
      const control = item.control
      const role = control.ui?.role
      let kind: AdaptiveRegionKind
      if (role === 'advanced' || role === 'utility') kind = 'advanced'
      else if (role === 'mode') kind = 'modes'
      else if (role === 'status' || role === 'hero-metric' || role === 'duration-metric' ||
        role === 'metric' || control.type === 'display') kind = 'status'
      else if (role === 'setting') kind = 'settings'
      else if (role === 'primary-action' || role === 'quick-action' || control.type === 'button') kind = 'actions'
      else kind = 'settings'

      const bucket = buckets.get(kind) || []
      bucket.push(control)
      buckets.set(kind, bucket)
    }

    for (const [kind, bucket] of buckets) {
      const sectionKind: ControlSectionKind = kind === 'status' ? 'data' : 'operations'
      const region = makeSection(
        section.id + '-' + kind,
        titles[kind],
        '',
        sectionKind,
        bucket,
      )
      if (region) regions.push({ ...region, kind })
    }
  }

  const hasAuthoredGrouping = controls.some(control =>
    control.type === 'group' || Boolean(control.ui?.group?.trim()),
  )
  if (!hasAuthoredGrouping) {
    regions.sort((a, b) => rank[a.kind] - rank[b.kind])
  }

  return {
    regions,
    hiddenLegacyPairingCount: base.hiddenLegacyPairingCount,
  }
}

/** Separate maintenance and irreversible operations without reordering normal groups. */
export function organizePanelSections<T extends ControlUiSection | AdaptiveControlUiRegion>(sections: T[]): T[] {
  const tools: ControlConfig[] = []
  const guarded: ControlConfig[] = []
  const visible: T[] = []
  for (const section of sections) {
    const normal = section.controls.filter(control => {
      if (needsConfirmation(control)) guarded.push(control)
      else if (['advanced', 'utility'].includes(control.ui?.role || '')) tools.push(control)
      else return true
      return false
    })
    if (!normal.length) continue
    const base = makeSection(section.id, section.title, section.description, 'custom', normal)
    if (base) visible.push({ ...section, ...base, kind: section.kind })
  }
  for (const [id, title, items] of [['maintenance', '设备工具', tools], ['guarded', '重要操作', guarded]] as const) {
    const extra = makeSection(id, title, '', 'custom', items)
    if (extra) visible.push({ ...extra, folded: true } as T)
  }
  return visible
}

function visibleControlsWithGroupMarkers(controls: ControlConfig[]): ControlConfig[] {
  return controls.filter(control => control.type !== 'pairing')
}

/**
 * Resolves the explicit group marker that precedes a role-based control.
 * This keeps sport section headings and descriptions configuration-driven.
 */
function groupContextForControl(
  ordered: ControlConfig[],
  target: ControlConfig | null,
  fallbackTitle: string,
  fallbackDescription: string,
): { title: string; description: string } {
  if (!target) return { title: fallbackTitle, description: fallbackDescription }
  let context = { title: fallbackTitle, description: fallbackDescription }
  for (const control of ordered) {
    if (control.type === 'group') {
      context = { title: control.label, description: control.description || '' }
    }
    if (control.id === target.id) return context
  }
  return context
}

/**
 * Builds a sport-specific presentation model from semantic UI roles.
 * The returned controls remain the original protocol controls; this function
 * does not alter commands, feedback bindings, or BLE behavior.
 */
export function buildSportDashboardLayout(controls: ControlConfig[]): SportDashboardLayout {
  const ordered = controls.filter(c => !needsConfirmation(c)).sort((a, b) => a.order - b.order)
  const heroMetric = ordered.find((control): control is DisplayControl =>
    control.type === 'display' && control.ui?.role === 'hero-metric',
  ) || null
  const durationMetric = ordered.find((control): control is DisplayControl =>
    control.type === 'display' && control.ui?.role === 'duration-metric',
  ) || null
  const metrics = ordered.filter((control): control is DisplayControl =>
    control.type === 'display' && control.ui?.role === 'metric',
  )
  const modes = ordered.filter((control): control is ButtonControl =>
    control.type === 'button' && control.ui?.role === 'mode',
  )
  const primaryAction = ordered.find((control): control is ButtonControl =>
    control.type === 'button' && control.ui?.role === 'primary-action',
  ) || null
  const utilities = ordered.filter((control): control is ButtonControl | DisplayControl =>
    control.ui?.role === 'utility' &&
    (control.type === 'button' || control.type === 'display'),
  )
  const heroContext = groupContextForControl(ordered, heroMetric, '本次训练', '')
  const modeContext = groupContextForControl(ordered, modes[0] || null, '训练模式', '选择训练预设')
  const utilityContext = groupContextForControl(ordered, utilities[0] || null, '设备工具', '设备功能与状态')
  return {
    heroMetric,
    durationMetric,
    metrics,
    modes,
    primaryAction,
    utilities,
    heroTitle: heroContext.title,
    modeTitle: modeContext.title,
    modeDescription: modeContext.description,
    utilityTitle: utilityContext.title,
    utilityDescription: utilityContext.description,
  }
}

/**
 * Returns every valid control not already placed in a dedicated sport region.
 * Unassigned controls remain accessible through the standard control renderer.
 */
export function buildSportDashboardFallbackLayout(
  controls: ControlConfig[],
  sportLayout: SportDashboardLayout,
): ControlUiLayoutResult {
  const representedIds = new Set<string>()
  if (sportLayout.heroMetric) representedIds.add(sportLayout.heroMetric.id)
  if (sportLayout.durationMetric) representedIds.add(sportLayout.durationMetric.id)
  sportLayout.metrics.forEach(control => representedIds.add(control.id))
  sportLayout.modes.forEach(control => representedIds.add(control.id))
  if (sportLayout.primaryAction) representedIds.add(sportLayout.primaryAction.id)
  sportLayout.utilities.forEach(control => representedIds.add(control.id))

  const remaining = controls.filter(control =>
    control.type === 'group' || control.type === 'pairing' || !representedIds.has(control.id),
  )
  return buildControlUiLayout(remaining)
}

/**
 * Confirms a control only when the decoded device value matches the requested value.
 * Slider feedback is compared using half of its configured display step.
 */
export function matchesExpectedControlFeedback(
  control: ControlConfig,
  receivedValue: number,
  expectedValue: number | boolean,
): boolean {
  if (control.type === 'toggle') return (receivedValue !== 0) === Boolean(expectedValue)
  if (control.type === 'slider') {
    return Math.abs(receivedValue - Number(expectedValue)) <= Math.max(control.step / 2, 0.001)
  }
  if (control.type === 'choice') return receivedValue === Number(expectedValue)
  return false
}
