/**
 * @file custom-card-types.ts
 * @brief 通用 BLE 自定义卡片的数据模型
 * @date 2026-07-14
 */

import { compactPanelControls } from './panel-presentation'

export const CUSTOM_CARD_SCHEMA_VERSION = 4 as const

export type CardStatus = 'draft' | 'verified'
export type EndpointCapability = 'write' | 'writeNoResponse' | 'notify' | 'indicate' | 'read'
export type CommandEncoding = 'hex' | 'utf8' | 'ascii'
export type TextEncoding = 'ascii' | 'utf8'
export type ReceiveEncoding = 'hex' | TextEncoding
export type TextDelimiter = 'none' | 'cr' | 'lf' | 'crlf'
export type CommandLineEnding = TextDelimiter
export type NumericType = 'uint8' | 'int8' | 'uint16_le' | 'uint16_be' | 'int16_le' | 'int16_be'
export type ChecksumAlgorithm =
  | 'none'
  | 'sum8'
  | 'sum8_twos_complement'
  | 'xor8'
  | 'crc8_maxim'
  | 'crc8_atm'
  | 'crc16_modbus'
  | 'crc16_ccitt_false'

export interface ChecksumConfig {
  algorithm: ChecksumAlgorithm
  startOffset: number
  excludeTail: number
  placement: 'append' | 'insert'
  insertOffset: number
  byteOrder: 'little' | 'big'
}

export type FrameMode = 'raw' | 'single-notify-frame' | 'fixed-frame' | 'length-field-frame'
export type FrameFieldKind = 'header' | 'length' | 'fixed' | 'value' | 'array' | 'checksum' | 'tail'

export interface FrameEnumValue {
  label: string
  value: number
}

export interface FrameField {
  id: string
  name: string
  kind: FrameFieldKind
  byteLength: number
  valueType?: NumericType
  fixedBytes?: number[]
  variableLength?: boolean
  enumValues?: FrameEnumValue[]
  mask?: number
  bitShift?: number
  scale: number
  offset: number
  unit?: string
}

export interface FrameSchema {
  direction: 'rx'
  mode: FrameMode
  fields: FrameField[]
  maxFrameLength: number
  lengthFieldId?: string
  lengthAdjustment: number
  checksum: ChecksumConfig
}

export interface TextReceiveConfig {
  encoding: ReceiveEncoding
  delimiter: TextDelimiter
  maxBufferLength: number
}

export interface ProtocolConfig {
  checksum: ChecksumConfig
  receiveChecksum: ChecksumConfig
  receiveFrame: FrameSchema
  lengthAdjustment: number
  receiveText?: TextReceiveConfig
}

export interface GattEndpoint {
  serviceUuid: string
  characteristicUuid: string
  /** Preferred/allowed Characteristic Properties, ordered by preference. */
  properties?: EndpointCapability[]
  /** @deprecated V4 legacy field. Imported cards are normalized to properties[]. */
  expected?: EndpointCapability
}

export function getEndpointProperties(endpoint: GattEndpoint): EndpointCapability[] {
  if (Array.isArray(endpoint.properties) && endpoint.properties.length > 0) {
    return [...endpoint.properties]
  }
  return endpoint.expected ? [endpoint.expected] : []
}

export interface GattProfile {
  write?: GattEndpoint
  rx?: GattEndpoint
  read?: GattEndpoint
  mtu?: number
}

export interface BoundDeviceSnapshot {
  deviceId: string
  name: string
  advertisedServiceUuids: string[]
  lastSeenAt: number
}

export interface TextResponseRule {
  match: 'exact' | 'prefix'
  success: string[]
  failure?: string[]
  timeoutMs: number
}
export interface TextBinding {
  prefix: string
  suffix?: string
  separator?: string
  index?: number
  mapping?: { value: string; label: string }[]
}
export interface CommandTemplate {
  response?: TextResponseRule
  encoding: CommandEncoding
  template: string
  valueType?: NumericType
  lineEnding?: CommandLineEnding
}

export type ControlUiRole =
  | 'hero-metric'
  | 'duration-metric'
  | 'metric'
  | 'status'
  | 'mode'
  | 'primary-action'
  | 'quick-action'
  | 'setting'
  | 'utility'
  | 'advanced'

export interface ControlUiHints {
  confirm?: boolean
  group?: string
  layout?: 'auto' | 'list' | 'grid'
  emphasis?: 'normal' | 'primary'
  span?: 1 | 2
  /** Semantic role used by an optional device-specific layout template. */
  role?: ControlUiRole
}

export type CardUiTemplate = 'standard' | 'sport-dashboard'

export interface CardUiConfig {
  /** Selects a presentation template only; it never changes BLE behavior. */
  template: CardUiTemplate
}

interface BaseControl {
  id: string
  label: string
  order: number
  description?: string
  disabled?: boolean
  feedback?: FeedbackBinding
  /** Optional presentation-only hints; never affect BLE protocol semantics. */
  ui?: ControlUiHints
}

export interface FeedbackBinding {
  fieldName?: string
  commandOffset: number
  commandValue: number
  byteOffset: number
  valueType: NumericType
  scale: number
  offset: number
}

export interface ButtonControl extends BaseControl {
  type: 'button'
  command: CommandTemplate
}

export interface PairingControl extends BaseControl {
  type: 'pairing'
  command: CommandTemplate
}

export interface ToggleControl extends BaseControl {
  type: 'toggle'
  onCommand: CommandTemplate
  offCommand: CommandTemplate
  initialValue?: boolean
}

export interface SliderControl extends BaseControl {
  type: 'slider'
  min: number
  max: number
  step: number
  unit?: string
  protocolMin: number
  protocolMax: number
  sendMode: 'release' | 'realtime'
  throttleMs: number
  command: CommandTemplate
}

export interface ChoiceOption {
  label: string
  value: number
}

export interface ChoiceControl extends BaseControl {
  type: 'choice'
  options: ChoiceOption[]
  command: CommandTemplate
}

export interface ColorControl extends BaseControl {
  type: 'color'
  initialValue: string
  command: CommandTemplate
}

export interface TextInputControl extends BaseControl {
  type: 'text'
  placeholder?: string
  maxLength: number
  command: CommandTemplate
}

export interface DisplayControl extends BaseControl {
  textBinding?: TextBinding
  type: 'display'
  unit?: string
  fieldName?: string
  commandOffset: number
  commandValue: number
  byteOffset: number
  valueType: NumericType
  scale: number
  offset: number
}

export interface GroupControl extends BaseControl {
  type: 'group'
  description?: string
}

export type ControlConfig =
  | ButtonControl
  | PairingControl
  | ToggleControl
  | SliderControl
  | ChoiceControl
  | ColorControl
  | TextInputControl
  | DisplayControl
  | GroupControl

export interface CustomBleCard {
  schemaVersion: typeof CUSTOM_CARD_SCHEMA_VERSION
  id: string
  status: CardStatus
  name: string
  icon: string
  color: string
  description?: string
  /** Optional page-level presentation template; omitted cards use the standard layout. */
  ui?: CardUiConfig
  device?: BoundDeviceSnapshot
  gatt: GattProfile
  protocol: ProtocolConfig
  controls: ControlConfig[]
  pinned?: boolean
  createdAt: number
  updatedAt: number
}

export interface CardValidationResult {
  valid: boolean
  errors: string[]
}

export type ControlType = ControlConfig['type']

const CONTROL_TYPES: ControlType[] = [
  'button', 'pairing', 'toggle', 'slider', 'choice', 'color', 'text', 'display', 'group',
]

export function createDefaultProtocol(): ProtocolConfig {
  const checksum: ChecksumConfig = {
    algorithm: 'none',
    startOffset: 0,
    excludeTail: 0,
    placement: 'append',
    insertOffset: 0,
    byteOrder: 'little',
  }
  return {
    checksum,
    receiveChecksum: { ...checksum },
    receiveFrame: createDefaultFrameSchema(checksum),
    lengthAdjustment: 0,
    receiveText: { encoding: 'hex', delimiter: 'crlf', maxBufferLength: 1024 },
  }
}

export function createDefaultFrameSchema(checksum: ChecksumConfig): FrameSchema {
  return {
    direction: 'rx',
    mode: 'single-notify-frame',
    fields: [],
    maxFrameLength: 512,
    lengthAdjustment: 0,
    checksum: { ...checksum },
  }
}

export function createDefaultFrameField(kind: FrameFieldKind, order: number): FrameField {
  const fixedKind = kind === 'header' || kind === 'fixed' || kind === 'tail'
  return {
    id: createId('field'),
    name: `${kind}_${order + 1}`,
    kind,
    byteLength: 1,
    valueType: kind === 'value' || kind === 'length' ? 'uint8' : undefined,
    fixedBytes: fixedKind ? [0] : undefined,
    scale: 1,
    offset: 0,
  }
}

export function createId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

export function countRenderableControls(source: { controls?: ControlConfig[]; controlPanel?: { controls: ControlConfig[] } }): number {
  return compactPanelControls(source.controlPanel?.controls || source.controls || []).filter(
    control => control.type !== 'group' && control.type !== 'pairing',
  ).length
}

export function createEmptyCard(): CustomBleCard {
  const now = Date.now()
  return {
    schemaVersion: CUSTOM_CARD_SCHEMA_VERSION,
    id: createId('card'),
    status: 'draft',
    name: '新控制卡片',
    icon: 'control',
    color: '#0EA5A0',
    description: '',
    gatt: {},
    protocol: createDefaultProtocol(),
    controls: [],
    createdAt: now,
    updatedAt: now,
  }
}

export function createDefaultControl(type: ControlType, order: number): ControlConfig {
  const base = { id: createId('control'), label: '新控件', order }
  if (type === 'button') {
    return { ...base, type, label: '按钮', command: { encoding: 'hex', template: 'AA 01 01 55' } }
  }
  if (type === 'pairing') {
    return { ...base, type, label: '发起配对', command: { encoding: 'ascii', template: 'AT+PAIR=1', lineEnding: 'crlf' } }
  }
  if (type === 'toggle') {
    return {
      ...base, type, label: '开关',
      onCommand: { encoding: 'hex', template: 'AA 01 01 55' },
      offCommand: { encoding: 'hex', template: 'AA 01 00 55' },
    }
  }
  if (type === 'slider') {
    return {
      ...base, type, label: '滑条',
      min: 0, max: 100, step: 1, unit: '%',
      protocolMin: 0, protocolMax: 255,
      sendMode: 'release', throttleMs: 100,
      command: { encoding: 'hex', template: 'AA 02 {value} 55', valueType: 'uint8' },
    }
  }
  if (type === 'choice') {
    return {
      ...base, type, label: '模式选择',
      options: [{ label: '模式 1', value: 0 }, { label: '模式 2', value: 1 }],
      command: { encoding: 'hex', template: 'AA 03 {value:uint8} 55', valueType: 'uint8' },
    }
  }
  if (type === 'color') {
    return {
      ...base, type, label: '颜色', initialValue: '#FFFFFF',
      command: { encoding: 'hex', template: 'AA 04 {r:uint8} {g:uint8} {b:uint8} 55' },
    }
  }
  if (type === 'text') {
    return {
      ...base, type, label: '文本发送', placeholder: '输入内容', maxLength: 64,
      command: { encoding: 'utf8', template: '{value}' },
    }
  }
  if (type === 'display') {
    return {
      ...base, type, label: '数据显示',
      commandOffset: -1, commandValue: 0,
      byteOffset: 0, valueType: 'uint8', scale: 1, offset: 0,
    }
  }
  return { ...base, type: 'group', label: '分组标题', description: '' }
}

export function cloneControl(control: ControlConfig): ControlConfig {
  const feedback = control.feedback ? { ...control.feedback } : undefined
  const ui = control.ui ? { ...control.ui } : undefined
  if (control.type === 'toggle') {
    return {
      ...control,
      feedback,
      ui,
      onCommand: { ...control.onCommand },
      offCommand: { ...control.offCommand },
    }
  }
  if (control.type === 'button' || control.type === 'pairing' || control.type === 'slider' || control.type === 'text' || control.type === 'color') {
    return { ...control, feedback, ui, command: { ...control.command } }
  }
  if (control.type === 'choice') {
    return {
      ...control,
      feedback,
      ui,
      options: control.options.map(option => ({ ...option })),
      command: { ...control.command },
    }
  }
  return { ...control, feedback, ui }
}

export function cloneCard(card: CustomBleCard): CustomBleCard {
  return {
    ...card,
    ...(card.ui ? { ui: { ...card.ui } } : {}),
    device: card.device
      ? { ...card.device, advertisedServiceUuids: [...card.device.advertisedServiceUuids] }
      : undefined,
    gatt: {
      ...card.gatt,
      write: card.gatt.write ? {
        ...card.gatt.write,
        properties: card.gatt.write.properties ? [...card.gatt.write.properties] : undefined,
      } : undefined,
      rx: card.gatt.rx ? {
        ...card.gatt.rx,
        properties: card.gatt.rx.properties ? [...card.gatt.rx.properties] : undefined,
      } : undefined,
      read: card.gatt.read ? {
        ...card.gatt.read,
        properties: card.gatt.read.properties ? [...card.gatt.read.properties] : undefined,
      } : undefined,
    },
    protocol: {
      ...card.protocol,
      checksum: { ...card.protocol.checksum },
      receiveChecksum: { ...card.protocol.receiveChecksum },
      receiveFrame: cloneFrameSchema(card.protocol.receiveFrame),
      receiveText: card.protocol.receiveText ? { ...card.protocol.receiveText } : undefined,
    },
    controls: card.controls.map(cloneControl),
  }
}

export function cloneFrameSchema(schema: FrameSchema): FrameSchema {
  return {
    ...schema,
    checksum: { ...schema.checksum },
    fields: schema.fields.map(field => ({
      ...field,
      fixedBytes: field.fixedBytes ? [...field.fixedBytes] : undefined,
      enumValues: field.enumValues?.map(option => ({ ...option })),
    })),
  }
}

export function normalizeUuid(value: string): string {
  const compact = (value || '').trim().replace(/^0x/i, '').replace(/-/g, '').toUpperCase()
  if (/^[0-9A-F]{4}$/.test(compact)) {
    return `0000${compact}-0000-1000-8000-00805F9B34FB`
  }
  if (/^[0-9A-F]{8}$/.test(compact)) {
    return `${compact}-0000-1000-8000-00805F9B34FB`
  }
  if (/^[0-9A-F]{32}$/.test(compact)) {
    return `${compact.slice(0, 8)}-${compact.slice(8, 12)}-${compact.slice(12, 16)}-` +
      `${compact.slice(16, 20)}-${compact.slice(20)}`
  }
  throw new Error(`UUID 格式无效：${value || '空值'}`)
}

function validateEndpoint(endpoint: GattEndpoint | undefined, label: string, errors: string[]): void {
  if (!endpoint) return
  try { normalizeUuid(endpoint.serviceUuid) } catch (e) {
    errors.push(`${label} Service ${(e as Error).message}`)
  }
  try { normalizeUuid(endpoint.characteristicUuid) } catch (e) {
    errors.push(`${label} Characteristic ${(e as Error).message}`)
  }
  const properties = getEndpointProperties(endpoint)
  const allowed: EndpointCapability[] = ['write', 'writeNoResponse', 'notify', 'indicate', 'read']
  if (!properties.length || properties.some(property => !allowed.includes(property)) ||
    new Set(properties).size !== properties.length) {
    errors.push(`${label} 必须配置有效且不重复的 Characteristic Properties`)
  }
}

const CHECKSUM_ALGORITHMS: ChecksumAlgorithm[] = [
  'none', 'sum8', 'sum8_twos_complement', 'xor8',
  'crc8_maxim', 'crc8_atm', 'crc16_modbus', 'crc16_ccitt_false',
]

function validateProtocol(protocol: ProtocolConfig | undefined, errors: string[]): void {
  if (!protocol?.checksum || !protocol.receiveChecksum) {
    errors.push('缺少协议校验配置')
    return
  }
  for (const [label, config] of [
    ['发送', protocol.checksum],
    ['接收', protocol.receiveChecksum],
  ] as const) {
    if (!CHECKSUM_ALGORITHMS.includes(config.algorithm)) errors.push(`${label}不支持的校验算法`)
    if (!Number.isInteger(config.startOffset) || config.startOffset < 0) {
      errors.push(`${label}校验起始位置必须是非负整数`)
    }
    if (!Number.isInteger(config.excludeTail) || config.excludeTail < 0) {
      errors.push(`${label}校验排除尾部字节数必须是非负整数`)
    }
    if (!Number.isInteger(config.insertOffset) || config.insertOffset < 0) {
      errors.push(`${label}校验插入位置必须是非负整数`)
    }
    if (!['append', 'insert'].includes(config.placement)) errors.push(`${label}校验位置无效`)
    if (!['little', 'big'].includes(config.byteOrder)) errors.push(`${label}CRC 字节序无效`)
  }
  if (!Number.isInteger(protocol.lengthAdjustment)) errors.push('长度修正值必须是整数')
  const receiveText = protocol.receiveText
  if (receiveText) {
    if (!['hex', 'ascii', 'utf8'].includes(receiveText.encoding)) errors.push('接收编码无效')
    if (!['none', 'cr', 'lf', 'crlf'].includes(receiveText.delimiter)) errors.push('文本分帧结束符无效')
    if (!Number.isInteger(receiveText.maxBufferLength) || receiveText.maxBufferLength < 16 ||
      receiveText.maxBufferLength > 4096) errors.push('文本接收缓存长度必须在 16~4096 字节')
  }
}

function validateGatt(gatt: GattProfile | undefined, errors: string[]): void {
  validateEndpoint(gatt?.write, '写入端点', errors)
  validateEndpoint(gatt?.rx, '接收端点', errors)
  validateEndpoint(gatt?.read, '读取端点', errors)
  const writeProperties = gatt?.write ? getEndpointProperties(gatt.write) : []
  if (gatt?.write && (!writeProperties.length ||
    writeProperties.some(property => property !== 'write' && property !== 'writeNoResponse'))) {
    errors.push('写入端点只允许配置 write / writeNoResponse')
  }
  const rxProperties = gatt?.rx ? getEndpointProperties(gatt.rx) : []
  if (gatt?.rx && (!rxProperties.length ||
    rxProperties.some(property => property !== 'notify' && property !== 'indicate'))) {
    errors.push('接收端点只允许配置 notify / indicate')
  }
  const readProperties = gatt?.read ? getEndpointProperties(gatt.read) : []
  if (gatt?.read && (readProperties.length !== 1 || readProperties[0] !== 'read')) {
    errors.push('读取端点必须配置 read')
  }
}

function validateControl(control: ControlConfig, errors: string[]): void {
  if (!control || typeof control !== 'object') {
    errors.push('控件配置格式无效')
    return
  }
  if (typeof control.label !== 'string' || !control.label.trim()) errors.push('控件名称不能为空')
  if (control.description !== undefined &&
    (typeof control.description !== 'string' || control.description.length > 120)) {
    errors.push(control.label + '：description 不能超过 120 个字符')
  }
  if (control.ui !== undefined) {
    const ui = control.ui
    if (!ui || typeof ui !== 'object' || Array.isArray(ui)) {
      errors.push(control.label + '：ui 必须是对象')
    } else {
      if (ui.confirm !== undefined && (control.type !== 'button' || typeof ui.confirm !== 'boolean')) {
        errors.push(control.label + '：ui.confirm 仅支持按钮，且必须为布尔值')
      }
      if (ui.group !== undefined &&
        (typeof ui.group !== 'string' || !ui.group.trim() || ui.group.length > 32)) {
        errors.push(control.label + '：ui.group 必须是 1~32 个字符')
      }
      if (ui.layout !== undefined && !['auto', 'list', 'grid'].includes(ui.layout)) {
        errors.push(control.label + '：ui.layout 无效')
      }
      if (ui.emphasis !== undefined && !['normal', 'primary'].includes(ui.emphasis)) {
        errors.push(control.label + '：ui.emphasis 无效')
      }
      if (ui.span !== undefined && ui.span !== 1 && ui.span !== 2) {
        errors.push(control.label + '：ui.span 只能为 1 或 2')
      }
      const roles: ControlUiRole[] = [
        'hero-metric', 'duration-metric', 'metric', 'status', 'mode',
        'primary-action', 'quick-action', 'setting', 'utility', 'advanced',
      ]
      if (ui.role !== undefined && !roles.includes(ui.role)) {
        errors.push(control.label + '：ui.role 无效')
      }
      if (['status', 'hero-metric', 'duration-metric', 'metric'].includes(ui.role || '') &&
        control.type !== 'display') {
        errors.push(control.label + '：状态/指标角色只能用于 display 控件')
      }
      if (['mode', 'primary-action', 'quick-action'].includes(ui.role || '') && control.type !== 'button') {
        errors.push(control.label + '：操作角色只能用于 button 控件')
      }
      if (ui.role === 'setting' && !['toggle', 'slider', 'choice', 'color', 'text'].includes(control.type)) {
        errors.push(control.label + '：setting 角色只支持 toggle / slider / choice / color / text')
      }
      if (['utility', 'advanced'].includes(ui.role || '') && !['button', 'display'].includes(control.type)) {
        errors.push(control.label + '：utility / advanced 角色只支持 button / display 控件')
      }
    }
  }
  if (control.type === 'slider') {
    if (!(control.min < control.max)) errors.push(`${control.label}：最小值必须小于最大值`)
    if (!(control.step > 0)) errors.push(`${control.label}：步长必须大于 0`)
    if (control.throttleMs < 50) errors.push(`${control.label}：实时发送间隔不能小于 50ms`)
    const values = [control.min, control.max, control.step, control.protocolMin,
      control.protocolMax, control.throttleMs]
    if (!values.every(Number.isFinite)) errors.push(`${control.label}：滑条参数必须是有效数字`)
  }
  if (control.type === 'text' && (control.maxLength < 1 || control.maxLength > 512)) {
    errors.push(`${control.label}：文本长度必须在 1~512`)
  }
  if (control.type === 'choice' && (control.options.length < 1 || control.options.length > 20 ||
    control.options.some(option => !option.label.trim() || !Number.isInteger(option.value)) ||
    new Set(control.options.map(option => option.value)).size !== control.options.length)) {
    errors.push(`${control.label}：选项应为 1~20 个，名称不能为空且协议值必须是唯一整数`)
  }
  if (control.type === 'color' && !/^#[0-9A-F]{6}$/i.test(control.initialValue)) {
    errors.push(`${control.label}：默认颜色必须是 #RRGGBB`)
  }
  if (control.type === 'display' && (!Number.isInteger(control.byteOffset) || control.byteOffset < 0 ||
    !Number.isFinite(control.scale) || !Number.isFinite(control.offset))) {
    errors.push(`${control.label}：显示解析参数无效`)
  }
  if (control.type === 'display' && (!Number.isInteger(control.commandOffset) ||
    control.commandOffset < -1 || !Number.isInteger(control.commandValue) ||
    control.commandValue < 0 || control.commandValue > 255)) {
    errors.push(`${control.label}：接收命令筛选参数无效`)
  }
  if (control.type === 'display' && control.textBinding) {
    const b = control.textBinding
    if (typeof b.prefix !== 'string' || !b.prefix.length || b.prefix.length > 256 ||
      (b.suffix !== undefined && typeof b.suffix !== 'string') ||
      (b.separator !== undefined && (typeof b.separator !== 'string' || !b.separator.length)) ||
      (b.index !== undefined && (!Number.isInteger(b.index) || b.index < 0 || b.index > 63)) ||
      (b.mapping !== undefined && (!Array.isArray(b.mapping) || b.mapping.length > 64 ||
        b.mapping.some(x => !x || typeof x.value !== 'string' || typeof x.label !== 'string')))) {
      errors.push(control.label + '：文本绑定参数无效')
    }
  }
  const feedback = control.feedback
  if (feedback && (!Number.isInteger(feedback.commandOffset) || feedback.commandOffset < -1 ||
    !Number.isInteger(feedback.commandValue) || feedback.commandValue < 0 ||
    feedback.commandValue > 255 || !Number.isInteger(feedback.byteOffset) ||
    feedback.byteOffset < 0 || !Number.isFinite(feedback.scale) || !Number.isFinite(feedback.offset))) {
    errors.push(`${control.label}：反馈同步参数无效`)
  }
}

export function validateCard(card: CustomBleCard): CardValidationResult {
  const errors: string[] = []
  if (!card || card.schemaVersion !== CUSTOM_CARD_SCHEMA_VERSION) errors.push('配置版本不受支持')
  if (!card?.id) errors.push('卡片 ID 不能为空')
  if (!card?.name?.trim()) errors.push('卡片名称不能为空')
  if ((card?.name || '').trim().length > 24) errors.push('卡片名称不能超过 24 个字符')
  if (!/^#[0-9A-F]{6}$/i.test(card?.color || '')) errors.push('主题色必须是 #RRGGBB')
  if (!Array.isArray(card?.controls)) errors.push('控件列表必须是数组')
  if ((card?.controls?.length || 0) > 20) errors.push('每张卡片最多 20 个控件')
  if (card?.ui !== undefined) {
    if (!card.ui || typeof card.ui !== 'object' || Array.isArray(card.ui)) {
      errors.push('卡片 ui 必须是对象')
    } else if (!['standard', 'sport-dashboard'].includes(card.ui.template)) {
      errors.push('卡片 ui.template 不受支持')
    }
  }

  validateProtocol(card?.protocol, errors)
  validateGatt(card?.gatt, errors)

  const ids = new Set<string>()
  const receiveFieldNames = new Set((card?.protocol?.receiveFrame?.fields || [])
    .filter(field => field.kind === 'value' || field.kind === 'length')
    .map(field => field.name))
  const controls = Array.isArray(card?.controls) ? card.controls : []
  for (const control of controls) {
    if (!control || typeof control !== 'object') {
      errors.push('控件配置格式无效')
      continue
    }
    if (!CONTROL_TYPES.includes(control.type)) {
      errors.push(`不支持的控件类型：${String(control.type)}`)
      continue
    }
    if (!control.id || ids.has(control.id)) errors.push('控件 ID 不能为空或重复')
    ids.add(control.id)
    validateControl(control, errors)
    const fieldName = control.type === 'display' ? control.fieldName : control.feedback?.fieldName
    if (fieldName && !receiveFieldNames.has(fieldName)) {
      errors.push(`${control.label}：绑定的接收字段 ${fieldName} 不存在或不是数值字段`)
    }
  }
  if (card?.ui?.template === 'sport-dashboard') {
    const roles = controls
      .map(control => control?.ui?.role)
      .filter((role): role is ControlUiRole => Boolean(role))
    if (!roles.includes('hero-metric')) errors.push('运动仪表盘必须配置 hero-metric 主指标')
    if (!roles.includes('mode')) errors.push('运动仪表盘必须配置至少一个 mode 训练模式')
    if (roles.filter(role => role === 'hero-metric').length > 1) {
      errors.push('运动仪表盘只能配置一个 hero-metric 主指标')
    }
    if (roles.filter(role => role === 'duration-metric').length > 1) {
      errors.push('运动仪表盘最多配置一个 duration-metric 时间指标')
    }
    if (roles.filter(role => role === 'primary-action').length > 1) {
      errors.push('运动仪表盘最多配置一个 primary-action 主操作')
    }
  }
  return { valid: errors.length === 0, errors }
}
