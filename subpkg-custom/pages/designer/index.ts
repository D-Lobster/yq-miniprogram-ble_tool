import { createDefaultControl, createId } from '../../../common/framework/custom-card-types'
import type { ControlConfig, ControlUiRole, CardUiTemplate, CustomBleCard } from '../../../common/framework/custom-card-types'
import {
  buildAdaptiveControlUiLayout, buildSportDashboardLayout, buildSportDashboardFallbackLayout,
} from '../../../common/framework/control-ui'
import type { ControlUiSection, SportDashboardLayout } from '../../../common/framework/control-ui'
import { safeNavigateBack } from '../../../common/utils/nav'

const types = ['button', 'toggle', 'slider', 'choice', 'color', 'text', 'display', 'group'] as const
const roleNames: Record<ControlUiRole, string> = {
  'hero-metric': '主指标', 'duration-metric': '时长', metric: '指标', status: '状态',
  mode: '模式', 'primary-action': '主操作', 'quick-action': '快捷操作',
  setting: '参数设置', utility: '设备工具', advanced: '高级',
}
function rolesFor(control?: ControlConfig): ControlUiRole[] {
  if (control?.type === 'display') return ['hero-metric', 'duration-metric', 'metric', 'status', 'utility', 'advanced']
  if (control?.type === 'button') return ['mode', 'primary-action', 'quick-action', 'utility', 'advanced']
  if (!control || control.type === 'group' || control.type === 'pairing') return []
  return ['setting', 'advanced']
}

type Tap = WechatMiniprogram.BaseEvent
type Input = WechatMiniprogram.CustomEvent<{ value: string }>

Page({
  data: {
    controls: [] as ControlConfig[],
    sections: [] as Pick<ControlUiSection, 'id' | 'items' | 'layout' | 'title'>[],
    sport: null as SportDashboardLayout | null,
    color: '',
    selected: -1,
    current: null as ControlConfig | null,
    typeLabels: ['按钮', '开关', '滑条', '模式选择', '颜色', '文本', '数据显示', '分组标题'],
    templates: ['标准控制页', '运动仪表盘'],
    roles: [] as string[],
    roleIndex: 0,
    sectionIndex: -1,
    loaded: false,
  },

  onLoad() {
    this.getOpenerEventChannel().once('panel', (panel: Pick<CustomBleCard, 'controls' | 'ui' | 'color'>) => {
      this.setData({ color: panel.color, loaded: true })
      // Changes stay local until Apply. No BLE session or storage is opened here.
      this.renderPanel([...panel.controls].sort((a, b) => a.order - b.order), 0, panel.ui?.template)
    })
  },

  renderPanel(input: ControlConfig[], index: number, template: CardUiTemplate = this.data.sport ? 'sport-dashboard' : 'standard') {
    const controls = input.map((control, order) => ({ ...control, order }))
    const selected = controls.length ? Math.min(Math.max(index, 0), controls.length - 1) : -1
    const current = controls[selected] || null
    const sport = template === 'sport-dashboard' ? buildSportDashboardLayout(controls) : null
    const layout = sport ? buildSportDashboardFallbackLayout(controls, sport).sections
      : buildAdaptiveControlUiLayout(controls).regions
    const sections = layout.map(({ id, title, layout, items }) => ({ id, title, layout, items }))
    const roles = rolesFor(current)
    this.setData({
      controls, selected, current, sections, sport,
      sectionIndex: sections.findIndex(s => s.items.some(i => i.id === current?.id)),
      roles: ['自动', ...roles.map(role => roleNames[role])],
      roleIndex: roles.indexOf(current?.ui?.role) + 1,
    })
  },

  onSelect(e: Tap) {
    const index = this.data.controls.findIndex(c => c.id === e.currentTarget.dataset.id)
    if (index >= 0) this.renderPanel(this.data.controls, index)
  },

  onTemplate(e: Input) {
    this.renderPanel(this.data.controls, this.data.selected, Number(e.detail.value) ? 'sport-dashboard' : 'standard')
  },

  onAdd(e: Input) {
    if (this.data.controls.length >= 20) return
    const controls = [...this.data.controls]
    const at = this.data.selected + 1
    controls.splice(at, 0, createDefaultControl(types[Number(e.detail.value)], at))
    this.renderPanel(controls, at)
  },

  onMove(e: Tap) {
    const { selected } = this.data
    const controls = [...this.data.controls]
    const to = selected + Number(e.currentTarget.dataset.delta)
    if (selected < 0 || to < 0 || to >= controls.length) return
    controls.splice(to, 0, controls.splice(selected, 1)[0])
    this.renderPanel(controls, to)
  },

  onCopy() {
    const { selected, current } = this.data
    if (!current || current.type === 'pairing' || this.data.controls.length >= 20) return
    const controls = [...this.data.controls]
    const copy: ControlConfig = JSON.parse(JSON.stringify(current))
    copy.id = createId('control')
    copy.label += ' 副本'
    if (['hero-metric', 'duration-metric', 'primary-action'].includes(copy.ui?.role || '')) delete copy.ui.role
    controls.splice(selected + 1, 0, copy)
    this.renderPanel(controls, selected + 1)
  },

  onRemove() {
    this.renderPanel(this.data.controls.filter((_, index) => index !== this.data.selected), this.data.selected)
  },

  onRename(e: Input) {
    const { current, selected } = this.data
    const controls = [...this.data.controls]
    controls[selected] = { ...current, label: e.detail.value }
    this.renderPanel(controls, selected)
  },

  onRole(e: Input) {
    const { current, selected } = this.data
    const role = rolesFor(current)[Number(e.detail.value) - 1]
    const controls = this.data.controls.map((control, index) => {
      const exclusive = role && ['hero-metric', 'duration-metric', 'primary-action'].includes(role)
      if (index !== selected && !(exclusive && control.ui?.role === role)) return control
      const ui = { ...control.ui }
      if (index === selected && role) ui.role = role
      else delete ui.role
      return { ...control, ui }
    })
    this.renderPanel(controls, selected)
  },

  onLayout(e: Tap) {
    const { selected, sections, sectionIndex } = this.data
    const section = sections[sectionIndex]
    if (!section) return
    const mode = e.currentTarget.dataset.mode
    // Layout is resolved per section, width is specific to the selected control.
    const members = new Set(section.items.map(item => item.id))
    const controls = this.data.controls.map((control, index) => {
      if (!members.has(control.id)) return control
      const ui = { ...control.ui }
      ui.layout = mode === 'list' ? 'list' : 'grid'
      if (index === selected && mode !== 'list') ui.span = mode === 'wide' ? 2 : 1
      return { ...control, ui }
    })
    this.renderPanel(controls, selected)
  },

  onEmphasis() {
    const { selected, current } = this.data
    const controls = [...this.data.controls]
    const ui = { ...current.ui }
    ui.emphasis = ui.emphasis === 'primary' ? 'normal' : 'primary'
    controls[selected] = { ...current, ui }
    this.renderPanel(controls, selected)
  },

  onApply() {
    if (!this.data.loaded) return
    if (this.data.controls.some(c => !c.label.trim())) {
      wx.showToast({ title: '请填写控件名称', icon: 'none' })
      return
    }
    const { sport, controls } = this.data
    if (sport && (!sport.heroMetric || !sport.modes.length)) {
      wx.showToast({ title: '请指定主指标和模式按钮', icon: 'none' })
      return
    }
    this.getOpenerEventChannel().emit('applyPanel', {
      controls, ui: { template: sport ? 'sport-dashboard' : 'standard' },
    })
    safeNavigateBack()
  },
})
