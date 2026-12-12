/**
 * @file subpkg-custom/pages/editor/index.ts
 * @brief 自定义 BLE 卡片编辑器
 * @date 2026-07-14
 */

import {
  createDefaultFrameField,
  createDefaultControl,
  createId,
} from '../../../common/framework/custom-card-types'
import type {
  ControlConfig,
  CustomBleCard,
  DisplayControl,
  FrameField,
  FrameFieldKind,
  FrameMode,
  NumericType,
} from '../../../common/framework/custom-card-types'
import { customCardStore } from '../../../common/framework/custom-card-store'
import { deviceProfileStore } from '../../../common/framework/device-profile-store'
import type { DeviceProfileV5 } from '../../../common/framework/device-profile-types'
import { mergeProfileEdits, profileToEditorCard } from '../../profile-editor'
import { createTemplateCard } from '../../device-templates'
import { safeNavigateBack } from '../../../common/utils/nav'
import {
  bufferToHex,
  bufferToText,
  compileCommand,
  parseHexBuffer,
  verifyAndStripChecksum,
} from '../../../common/framework/command-codec'
import { frameByteLength, parseFrame, roundValue, validateFrameSchema } from '../../../common/framework/frame-parser'
import { decodeNumeric } from '../../../common/framework/receive-parser'
import { hexToHue, hexToRgb, hueToHex } from '../../../common/framework/color-utils'

type InputEvent = WechatMiniprogram.CustomEvent<{ value: string }>

function replaceFieldBindings(controls: ControlConfig[], oldName: string | undefined,
  newName = ''): ControlConfig[] {
  return controls.map(control => {
    const displayMatch = control.type === 'display' && (!oldName || control.fieldName === oldName)
    const feedbackMatch = control.feedback && (!oldName || control.feedback.fieldName === oldName)
    if (!displayMatch && !feedbackMatch) return control
    return {
      ...control,
      ...(displayMatch ? { fieldName: newName } : {}),
      feedback: feedbackMatch ? { ...control.feedback, fieldName: newName } : control.feedback,
    } as ControlConfig
  })
}

Page({
  data: {
    card: null as CustomBleCard | null,
    profile: null as DeviceProfileV5 | null,
    variantIndex: 0,
    variantLabels: [] as string[],
    templateDraft: false,
    setupGuideVisible: false,
    showSetupGuideHelp: false,
    previewText: '',
    endpointKeys: ['write', 'rx', 'read'],
    numericTypes: ['uint8', 'int8', 'uint16_le', 'uint16_be', 'int16_le', 'int16_be'],
    sendModeLabels: ['松手发送', '实时发送'],
    checksumLabels: [
      '无校验', 'SUM8', 'SUM8 补码', 'XOR8', 'CRC-8/MAXIM', 'CRC-8/ATM',
      'CRC-16/MODBUS', 'CRC-16/CCITT-FALSE',
    ],
    checksumValues: [
      'none', 'sum8', 'sum8_twos_complement', 'xor8', 'crc8_maxim', 'crc8_atm',
      'crc16_modbus', 'crc16_ccitt_false',
    ],
    checksumDisplay: '无校验',
    receiveChecksumDisplay: '无校验',
    placementLabels: ['追加到末尾', '插入指定位置'],
    byteOrderLabels: ['低字节在前', '高字节在前'],
    protocolAdvanced: false,
    frameModeLabels: ['原始透传', '单通知一帧', '固定长度帧', '长度字段帧'],
    frameModeValues: ['raw', 'single-notify-frame', 'fixed-frame', 'length-field-frame'],
    commandEncodingLabels: ['HEX', 'UTF-8', 'ASCII'],
    commandEncodingValues: ['hex', 'utf8', 'ascii'],
    lineEndingLabels: ['无', 'CR', 'LF', 'CRLF'],
    lineEndingValues: ['none', 'cr', 'lf', 'crlf'],
    receiveEncodingLabels: ['HEX / 二进制帧', 'ASCII 文本', 'UTF-8 文本'],
    receiveEncodingValues: ['hex', 'ascii', 'utf8'],
    textDelimiterLabels: ['不分帧（每次 Notify 一帧）', 'CR', 'LF', 'CRLF'],
    textDelimiterValues: ['none', 'cr', 'lf', 'crlf'],
    frameKindLabels: ['帧头', '长度', '固定值', '数值', '数组', '校验', '帧尾'],
    frameKindValues: ['header', 'length', 'fixed', 'value', 'array', 'checksum', 'tail'],
    frameFixedTexts: {} as Record<string, string>,
    frameEnumTexts: {} as Record<string, string>,
    framePreviewInput: '',
    framePreviewText: '',
    frameEditError: '',
    frameLength: 0,
    receiveFieldNames: ['按字节偏移（兼容）'],
    displayAdvanced: {} as Record<string, boolean>,
    displayPreviewInputs: {} as Record<string, string>,
    displayPreviewResults: {} as Record<string, string>,
    fieldInputTexts: {} as Record<string, { scale: string; offset: string }>,
    controlInputTexts: {} as Record<string, string>,
    cardColorHue: 0,
    colorHues: {} as Record<string, number>,
    controlTypeLabels: {
      button: '按钮', pairing: '旧版配对（已停用）', toggle: '开关', slider: '滑条', choice: '模式选择',
      color: '颜色', text: '文本', display: '数据显示', group: '分组',
    },
  },

  cardId: '',
  profileId: '',

  onLoad(options: Record<string, string>) {
    this.cardId = options.cardId || ''
    const showGuide = options.showGuide === '1'
    this.setData({ setupGuideVisible: showGuide, showSetupGuideHelp: showGuide })
    this.profileId = options.profileId || ''
    this.loadCard(options)
  },

  onTextRuleEdit(e: WechatMiniprogram.BaseEvent) {
    const card = this.data.card
    if (!card) return
    const index = card.controls.findIndex(c => c.id === e.currentTarget.dataset.id)
    if (index < 0) return
    const field = String(e.currentTarget.dataset.field)
    const control = card.controls[index]
    if (field === 'textBinding' && control.type !== 'display') return
    if (!['textBinding', 'command', 'onCommand', 'offCommand'].includes(field)) return
    const target = control as unknown as Record<string, any>
    if (field !== 'textBinding' && !target[field]) return
    const old = field === 'textBinding' ? target[field] : target[field].response
    const example = field === 'textBinding' ? { prefix: 'AT+BOND=', mapping: [{value:'0',label:'未绑定'},{value:'1',label:'已绑定'}] } :
      { match:'exact', success: ['OK'], failure: ['ERROR'], timeoutMs: 3000 }
    wx.showModal({
      title: field === 'textBinding' ? '文本提取规则（JSON）' : '命令响应规则（JSON）',
      editable: true,
      content: JSON.stringify(old || example),
      confirmText: '应用',
      success: result => {
        if (!result.confirm) return
        try {
          const value = result.content.trim() ? JSON.parse(result.content) : undefined
          if (value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value))) throw new Error('请输入 JSON 对象')
          const next = {...control} as unknown as Record<string, any>
          if (field === 'textBinding') next[field] = value
          else next[field] = {...next[field], response: value}
          this.setData({ ['card.controls[' + index + ']']: next })
        } catch (error) {
          wx.showToast({ title: '规则格式错误', icon:'none' })
        }
      },
    })
  },

  onToggleSetupGuide() {
    this.setData({ setupGuideVisible: !this.data.setupGuideVisible })
  },

  loadCard(options: Record<string, string> = {}): boolean {
    try {
      const profile = this.profileId ? deviceProfileStore.get(this.profileId) : null
      if (this.profileId && !profile) throw new Error('设备配置不存在')
      const card = profile ? profileToEditorCard(profile)
        : this.cardId ? customCardStore.get(this.cardId)
        : options.template ? createTemplateCard(options.template)
        : options.new === '1' ? customCardStore.create() : null
      if (!card) throw new Error('卡片不存在')
      this.cardId = card.id
      const checksumIndex = this.data.checksumValues.indexOf(card.protocol.checksum.algorithm)
      const receiveChecksumIndex = this.data.checksumValues.indexOf(card.protocol.receiveChecksum.algorithm)
      this.setData({
        card,
        profile,
        variantLabels: profile ? profile.variants.map(v => (v.label || v.id) + (v.fallback ? '（默认）' : '')) : [],
        templateDraft: Boolean(options.template),
        checksumDisplay: this.data.checksumLabels[Math.max(0, checksumIndex)],
        receiveChecksumDisplay: this.data.checksumLabels[Math.max(0, receiveChecksumIndex)],
        frameFixedTexts: this.buildFixedTexts(card.protocol.receiveFrame.fields),
        frameEnumTexts: this.buildEnumTexts(card.protocol.receiveFrame.fields),
        fieldInputTexts: this.buildFieldInputTexts(card.protocol.receiveFrame.fields),
        controlInputTexts: this.buildControlInputTexts(card.controls),
        frameLength: frameByteLength(card.protocol.receiveFrame),
        receiveFieldNames: this.buildReceiveFieldNames(card.protocol.receiveFrame.fields),
        frameEditError: '',
        displayAdvanced: {},
        displayPreviewInputs: {},
        displayPreviewResults: {},
        cardColorHue: hexToHue(card.color),
        colorHues: Object.fromEntries(card.controls.flatMap(control => control.type === 'color'
          ? [[control.id, hexToHue(control.initialValue)]]
          : [])),
      })
      return true
    } catch (error) {
      wx.showModal({
        title: '无法读取卡片',
        content: (error as Error).message,
        showCancel: false,
        success: () => safeNavigateBack(),
      })
      return false
    }
  },

  buildFixedTexts(fields: FrameField[]): Record<string, string> {
    return Object.fromEntries(fields.map(field => [
      field.id,
      (field.fixedBytes || []).map(byte => byte.toString(16).padStart(2, '0').toUpperCase()).join(' '),
    ]))
  },

  buildEnumTexts(fields: FrameField[]): Record<string, string> {
    return Object.fromEntries(fields.map(field => [
      field.id,
      (field.enumValues || []).map(option => `${option.value}=${option.label}`).join('; '),
    ]))
  },

  buildFieldInputTexts(fields: FrameField[]): Record<string, { scale: string; offset: string }> {
    return Object.fromEntries(fields.map(field => [
      field.id,
      { scale: String(field.scale), offset: String(field.offset) },
    ]))
  },

  buildControlInputTexts(controls: ControlConfig[]): Record<string, string> {
    const result: Record<string, string> = {}
    for (const control of controls) {
      if (control.type === 'display') {
        result[`${control.id}|scale`] = String(control.scale)
        result[`${control.id}|offset`] = String(control.offset)
      }
      if (control.feedback) {
        result[`${control.id}|feedback.scale`] = String(control.feedback.scale)
        result[`${control.id}|feedback.offset`] = String(control.feedback.offset)
      }
    }
    return result
  },

  buildReceiveFieldNames(fields: FrameField[]): string[] {
    return ['按字节偏移（兼容）', ...fields
      .filter(field => field.kind === 'value' || field.kind === 'length')
      .map(field => field.name)]
  },

  parseEnumText(value: string) {
    if (!value.trim()) return undefined
    return value.split(';').map(entry => {
      const separator = entry.indexOf('=')
      if (separator <= 0) throw new Error('枚举格式错误')
      const number = Number(entry.slice(0, separator).trim())
      const label = entry.slice(separator + 1).trim()
      if (!Number.isFinite(number) || !label) throw new Error('枚举格式错误')
      return { value: number, label }
    })
  },

  validateFrameEditorInputs(fields: FrameField[]): string {
    for (const field of fields) {
      try {
        if (field.kind === 'header' || field.kind === 'fixed' || field.kind === 'tail') {
          parseHexBuffer(this.data.frameFixedTexts[field.id] || '')
        }
        this.parseEnumText(this.data.frameEnumTexts[field.id] || '')
      } catch (_error) {
        return `${field.name}：HEX 或枚举输入格式错误`
      }
    }
    return ''
  },

  onBasicInput(e: InputEvent) {
    const field = e.currentTarget.dataset.field as string
    this.setData({ [`card.${field}`]: e.detail.value })
  },

  onCardColorHueChange(e: WechatMiniprogram.CustomEvent<{ value: number }>) {
    const hue = Math.round(e.detail.value)
    this.setData({ cardColorHue: hue, 'card.color': hueToHex(hue) })
  },

  onVariantChange(e: InputEvent) {
    this.setData({ variantIndex: Number(e.detail.value) })
  },

  onCandidateMenu(e: WechatMiniprogram.BaseEvent) {
    const endpoint = e.currentTarget.dataset.endpoint as 'write' | 'rx' | 'read'
    const index = e.currentTarget.dataset.index as number | undefined
    const { profile, variantIndex } = this.data
    if (!profile) return
    const candidates = profile.variants[variantIndex].gatt[endpoint]
    const path = 'profile.variants[' + variantIndex + '].gatt.' + endpoint
    const choices = endpoint === 'write'
      ? ['write', 'writeNoResponse', 'write / writeNoResponse', 'writeNoResponse / write']
      : endpoint === 'rx' ? ['notify', 'indicate', 'notify / indicate', 'indicate / notify'] : ['read']
    const adding = index === undefined
    if (adding && candidates.length >= 8) return
    wx.showActionSheet({
      itemList: adding ? choices : [...choices, '移除此端点'],
      success: ({ tapIndex }) => {
        if (tapIndex === choices.length) {
          this.setData({ [path]: candidates.filter((_, i) => i !== index) })
          return
        }
        const properties = choices[tapIndex].split(' / ')
        if (adding) {
          this.setData({ [path]: [...candidates, { serviceUuid: '', characteristicUuid: '', properties }] })
        } else {
          this.setData({ [path + '[' + index + '].properties']: properties })
        }
      },
    })
  },

  onCandidateInput(e: InputEvent) {
    const { endpoint, index, field } = e.currentTarget.dataset
    const path = 'profile.variants[' + this.data.variantIndex + '].gatt.' + endpoint + '[' + index + '].' + field
    this.setData({ [path]: e.detail.value.trim() })
  },

  onGattInput(e: InputEvent) {
    const field = e.currentTarget.dataset.field as 'serviceUuid' | 'characteristicUuid'
    const endpoint = e.currentTarget.dataset.endpoint as 'write' | 'rx' | 'read'
    const card = this.data.card
    if (!card) return
    const defaultProperties = endpoint === 'write'
      ? ['write', 'writeNoResponse']
      : endpoint === 'rx' ? ['notify', 'indicate'] : ['read']
    const current = card.gatt[endpoint] || {
      serviceUuid: '',
      characteristicUuid: '',
      properties: defaultProperties,
    }
    this.setData({ [`card.gatt.${endpoint}`]: { ...current, [field]: e.detail.value } })
  },

  onChecksumChange(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const index = Number(e.detail.value)
    const receive = e.currentTarget.dataset.direction === 'receive'
    const path = receive ? 'card.protocol.receiveChecksum.algorithm' : 'card.protocol.checksum.algorithm'
    const display = receive ? 'receiveChecksumDisplay' : 'checksumDisplay'
    const algorithm = this.data.checksumValues[index]
    const updates: Record<string, unknown> = {
      [path]: algorithm,
      [display]: this.data.checksumLabels[index],
    }
    if (receive && this.data.card) {
      const fields = [...this.data.card.protocol.receiveFrame.fields]
      const checksumIndex = fields.findIndex(field => field.kind === 'checksum')
      if (algorithm === 'none' && checksumIndex >= 0) fields.splice(checksumIndex, 1)
      updates['card.protocol.receiveFrame.checksum.algorithm'] = algorithm
      updates['card.protocol.receiveFrame.fields'] = fields
      updates.frameLength = frameByteLength({
        ...this.data.card.protocol.receiveFrame,
        checksum: { ...this.data.card.protocol.receiveFrame.checksum, algorithm },
        fields,
      })
    }
    this.setData(updates)
  },

  onCommandEncodingChange(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const card = this.data.card
    if (!card) return
    const id = e.currentTarget.dataset.id as string
    const commandField = e.currentTarget.dataset.command as 'command' | 'onCommand' | 'offCommand'
    const index = card.controls.findIndex(control => control.id === id)
    if (index < 0) return
    const encoding = this.data.commandEncodingValues[Number(e.detail.value)] as 'hex' | 'utf8' | 'ascii'
    const updates: Record<string, unknown> = { [`card.controls[${index}].${commandField}.encoding`]: encoding }
    if (encoding === 'hex') updates[`card.controls[${index}].${commandField}.lineEnding`] = 'none'
    this.setData(updates)
  },

  onCommandLineEndingChange(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const card = this.data.card
    if (!card) return
    const id = e.currentTarget.dataset.id as string
    const commandField = e.currentTarget.dataset.command as 'command' | 'onCommand' | 'offCommand'
    const index = card.controls.findIndex(control => control.id === id)
    if (index < 0) return
    const lineEnding = this.data.lineEndingValues[Number(e.detail.value)]
    this.setData({ [`card.controls[${index}].${commandField}.lineEnding`]: lineEnding })
  },

  onReceiveEncodingChange(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const encoding = this.data.receiveEncodingValues[Number(e.detail.value)] as 'hex' | 'ascii' | 'utf8'
    const current = this.data.card.protocol.receiveText || { delimiter: 'crlf', maxBufferLength: 1024 }
    this.setData({ 'card.protocol.receiveText': { ...current, encoding } })
  },

  onReceiveDelimiterChange(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const delimiter = this.data.textDelimiterValues[Number(e.detail.value)] as 'none' | 'cr' | 'lf' | 'crlf'
    this.setData({ 'card.protocol.receiveText.delimiter': delimiter })
  },

  onReceiveBufferLengthInput(e: InputEvent) {
    this.setData({ 'card.protocol.receiveText.maxBufferLength': Number(e.detail.value) })
  },

  onProtocolPicker(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const field = e.currentTarget.dataset.field as string
    const values = (e.currentTarget.dataset.values as string).split(',')
    const group = e.currentTarget.dataset.group === 'receive' ? 'receiveChecksum' : 'checksum'
    const value = values[Number(e.detail.value)]
    const updates: Record<string, unknown> = { [`card.protocol.${group}.${field}`]: value }
    if (group === 'receiveChecksum') updates[`card.protocol.receiveFrame.checksum.${field}`] = value
    this.setData(updates)
  },

  onProtocolInput(e: InputEvent) {
    const field = e.currentTarget.dataset.field as string
    const target = e.currentTarget.dataset.scope
    const scope = target === 'protocol'
      ? 'card.protocol'
      : target === 'receive' ? 'card.protocol.receiveChecksum' : 'card.protocol.checksum'
    const value = Number(e.detail.value)
    const updates: Record<string, unknown> = { [`${scope}.${field}`]: value }
    if (target === 'receive') updates[`card.protocol.receiveFrame.checksum.${field}`] = value
    this.setData(updates)
  },

  onToggleProtocolAdvanced() {
    this.setData({ protocolAdvanced: !this.data.protocolAdvanced })
  },

  onFrameModeChange(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const mode = this.data.frameModeValues[Number(e.detail.value)] as FrameMode
    const updates: Record<string, unknown> = { 'card.protocol.receiveFrame.mode': mode }
    if (mode === 'raw') {
      updates['card.protocol.receiveFrame.fields'] = []
      updates['card.controls'] = replaceFieldBindings(this.data.card?.controls || [], undefined)
      updates.frameFixedTexts = {}
      updates.frameEnumTexts = {}
      updates.frameLength = 0
      updates.receiveFieldNames = ['按字节偏移（兼容）']
    }
    const hasFields = (this.data.card?.protocol.receiveFrame.fields.length || 0) > 0
    if (mode === 'raw' && hasFields) {
      wx.showModal({
        title: '切换原始透传模式？',
        content: '现有接收字段会被清空，字段绑定将回退为字节偏移。',
        success: result => { if (result.confirm) this.setData(updates) },
      })
      return
    }
    this.setData(updates)
  },

  onFrameSchemaInput(e: InputEvent) {
    const field = e.currentTarget.dataset.field as 'maxFrameLength' | 'lengthAdjustment'
    this.setData({ [`card.protocol.receiveFrame.${field}`]: Number(e.detail.value) })
  },

  onAddFrameField(e: WechatMiniprogram.BaseEvent) {
    const card = this.data.card
    if (!card || card.protocol.receiveFrame.mode === 'raw') return
    const fields = card.protocol.receiveFrame.fields
    if (fields.length >= 64) {
      wx.showToast({ title: '每帧最多 64 个字段', icon: 'none' })
      return
    }
    const kind = e.currentTarget.dataset.kind as FrameFieldKind
    if (kind === 'checksum' && card.protocol.receiveFrame.checksum.algorithm === 'none') {
      wx.showToast({ title: '请先选择接收校验算法', icon: 'none' })
      return
    }
    const variable = kind === 'array' && e.currentTarget.dataset.variable === 'true'
    const uniqueKindExists = ['checksum', 'header', 'tail'].includes(kind) &&
      fields.some(field => field.kind === kind)
    if (uniqueKindExists || (variable && fields.some(field => field.variableLength))) {
      wx.showToast({ title: '该字段每帧只能添加一个', icon: 'none' })
      return
    }
    const field = createDefaultFrameField(kind, fields.length)
    field.variableLength = variable
    if (field.variableLength) field.byteLength = 0
    const next = [...fields, field]
    this.setData({
      'card.protocol.receiveFrame.fields': next,
      [`frameFixedTexts.${field.id}`]: field.fixedBytes ? '00' : '',
      [`frameEnumTexts.${field.id}`]: '',
      [`fieldInputTexts.${field.id}`]: { scale: String(field.scale), offset: String(field.offset) },
      frameLength: frameByteLength({ ...card.protocol.receiveFrame, fields: next }),
      receiveFieldNames: this.buildReceiveFieldNames(next),
    })
  },

  onFrameFieldInput(e: InputEvent) {
    const card = this.data.card
    if (!card) return
    const id = e.currentTarget.dataset.id as string
    const property = e.currentTarget.dataset.field as keyof FrameField
    const index = card.protocol.receiveFrame.fields.findIndex(field => field.id === id)
    if (index < 0) return
    const current = card.protocol.receiveFrame.fields[index]
    let next: FrameField = { ...current }
    if (property === 'fixedBytes') {
      try {
        const buffer = parseHexBuffer(e.detail.value)
        next.fixedBytes = Array.from(new Uint8Array(buffer))
        next.byteLength = next.fixedBytes.length
        this.setData({ [`frameFixedTexts.${id}`]: e.detail.value })
      } catch (_error) {
        this.setData({ [`frameFixedTexts.${id}`]: e.detail.value, frameEditError: `${current.name}：固定值 HEX 格式错误` })
        return
      }
    } else if (property === 'enumValues') {
      try {
        next.enumValues = this.parseEnumText(e.detail.value)
        this.setData({ [`frameEnumTexts.${id}`]: e.detail.value })
      } catch (_error) {
        this.setData({ [`frameEnumTexts.${id}`]: e.detail.value, frameEditError: `${current.name}：枚举应使用 0=关闭; 1=开启 格式` })
        return
      }
    } else if (['byteLength', 'scale', 'offset', 'mask', 'bitShift'].includes(property)) {
      const value = e.detail.value.trim()
      if ((property === 'mask' || property === 'bitShift') && !value) {
        delete next[property]
      } else {
        (next as unknown as Record<string, unknown>)[property] = Number(value)
      }
    } else {
      (next as unknown as Record<string, unknown>)[property] = e.detail.value
    }
    const fields = [...card.protocol.receiveFrame.fields]
    fields[index] = next
    const updates: Record<string, unknown> = {
      'card.protocol.receiveFrame.fields': fields,
      frameLength: frameByteLength({ ...card.protocol.receiveFrame, fields }),
      receiveFieldNames: this.buildReceiveFieldNames(fields),
      frameEditError: '',
    }
    if (property === 'scale' || property === 'offset') {
      updates[`fieldInputTexts.${id}.${property}`] = e.detail.value.trim()
    }
    if (property === 'name' && next.name !== current.name) {
      updates['card.controls'] = replaceFieldBindings(card.controls, current.name, next.name)
    }
    this.setData(updates)
  },

  onFrameFieldTypeChange(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const card = this.data.card
    if (!card) return
    const index = card.protocol.receiveFrame.fields.findIndex(field => field.id === e.currentTarget.dataset.id)
    if (index < 0) return
    const valueType = this.data.numericTypes[Number(e.detail.value)] as NumericType
    const byteLength = valueType.includes('16') ? 2 : 1
    this.setData({
      [`card.protocol.receiveFrame.fields[${index}].valueType`]: valueType,
      [`card.protocol.receiveFrame.fields[${index}].byteLength`]: byteLength,
      frameLength: frameByteLength({
        ...card.protocol.receiveFrame,
        fields: card.protocol.receiveFrame.fields.map((field, fieldIndex) =>
          fieldIndex === index ? { ...field, valueType, byteLength } : field),
      }),
    })
  },

  onMoveFrameField(e: WechatMiniprogram.BaseEvent) {
    const card = this.data.card
    if (!card) return
    const fields = [...card.protocol.receiveFrame.fields]
    const index = fields.findIndex(field => field.id === e.currentTarget.dataset.id)
    const target = index + Number(e.currentTarget.dataset.delta)
    if (index < 0 || target < 0 || target >= fields.length) return
    const [field] = fields.splice(index, 1)
    fields.splice(target, 0, field)
    this.setData({ 'card.protocol.receiveFrame.fields': fields })
  },

  onDuplicateFrameField(e: WechatMiniprogram.BaseEvent) {
    const card = this.data.card
    if (!card) return
    const fields = [...card.protocol.receiveFrame.fields]
    const index = fields.findIndex(field => field.id === e.currentTarget.dataset.id)
    if (index < 0 || fields.length >= 64) return
    const source = fields[index]
    if (['checksum', 'header', 'tail'].includes(source.kind) || source.variableLength) {
      wx.showToast({ title: '该字段不能复制', icon: 'none' })
      return
    }
    const copy: FrameField = {
      ...source,
      id: createId('field'),
      name: `${source.name}_copy`,
      fixedBytes: source.fixedBytes ? [...source.fixedBytes] : undefined,
      enumValues: source.enumValues?.map(option => ({ ...option })),
    }
    fields.splice(index + 1, 0, copy)
    this.setData({
      'card.protocol.receiveFrame.fields': fields,
      frameFixedTexts: this.buildFixedTexts(fields),
      frameEnumTexts: this.buildEnumTexts(fields),
      fieldInputTexts: this.buildFieldInputTexts(fields),
      receiveFieldNames: this.buildReceiveFieldNames(fields),
      frameLength: frameByteLength({ ...card.protocol.receiveFrame, fields }),
    })
  },

  onRemoveFrameField(e: WechatMiniprogram.BaseEvent) {
    const card = this.data.card
    if (!card) return
    const removed = card.protocol.receiveFrame.fields.find(field => field.id === e.currentTarget.dataset.id)
    const fields = card.protocol.receiveFrame.fields.filter(field => field.id !== e.currentTarget.dataset.id)
    this.setData({
      'card.protocol.receiveFrame.fields': fields,
      'card.controls': removed ? replaceFieldBindings(card.controls, removed.name) : card.controls,
      fieldInputTexts: this.buildFieldInputTexts(fields),
      frameLength: frameByteLength({ ...card.protocol.receiveFrame, fields }),
      receiveFieldNames: this.buildReceiveFieldNames(fields),
    })
  },

  onSelectLengthField(e: WechatMiniprogram.BaseEvent) {
    this.setData({ 'card.protocol.receiveFrame.lengthFieldId': e.currentTarget.dataset.id as string })
  },

  onControlFieldChange(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const card = this.data.card
    if (!card) return
    const controlIndex = card.controls.findIndex(control => control.id === e.currentTarget.dataset.id)
    if (controlIndex < 0) return
    const fieldName = Number(e.detail.value) === 0 ? '' : this.data.receiveFieldNames[Number(e.detail.value)]
    const scope = e.currentTarget.dataset.scope === 'feedback' ? 'feedback.fieldName' : 'fieldName'
    this.setData({
      [`card.controls[${controlIndex}].${scope}`]: fieldName,
      [`displayPreviewResults.${e.currentTarget.dataset.id}`]: '',
    })
  },

  onToggleDisplayAdvanced(e: WechatMiniprogram.BaseEvent) {
    const id = e.currentTarget.dataset.id as string
    this.setData({ [`displayAdvanced.${id}`]: !this.data.displayAdvanced[id] })
  },

  onDisplayPreviewInput(e: InputEvent) {
    const id = e.currentTarget.dataset.id as string
    this.setData({
      [`displayPreviewInputs.${id}`]: e.detail.value,
      [`displayPreviewResults.${id}`]: '',
    })
  },

  onPreviewDisplay(e: WechatMiniprogram.BaseEvent) {
    const card = this.data.card
    if (!card) return
    const control = card.controls.find(item => item.id === e.currentTarget.dataset.id)
    if (!control || control.type !== 'display') return
    try {
      const buffer = parseHexBuffer(this.data.displayPreviewInputs[control.id] || '')
      let value: number
      if (control.fieldName) {
        const field = parseFrame(buffer, card.protocol.receiveFrame).fields[control.fieldName]
        if (!field || Array.isArray(field.value)) throw new Error(`字段 ${control.fieldName} 不是数值`)
        value = field.value
      } else {
        const payload = verifyAndStripChecksum(buffer, card.protocol.receiveChecksum)
        const bytes = new Uint8Array(payload)
        if (control.commandOffset >= 0 && bytes[control.commandOffset] !== control.commandValue) {
          throw new Error('数据不符合命令筛选条件')
        }
        value = roundValue(
          decodeNumeric(payload, control.byteOffset, control.valueType) * control.scale + control.offset,
          control.scale,
          control.offset,
        )
      }
      this.setData({ [`displayPreviewResults.${control.id}`]: `显示结果：${value}${control.unit || ''}` })
    } catch (error) {
      this.setData({ [`displayPreviewResults.${control.id}`]: `无法解析：${(error as Error).message}` })
    }
  },

  onFramePreviewInput(e: InputEvent) {
    this.setData({ framePreviewInput: e.detail.value })
  },

  onPreviewFrame() {
    const schema = this.data.card?.protocol.receiveFrame
    if (!schema) return
    try {
      const validation = validateFrameSchema(schema)
      if (validation.length) throw new Error(validation.join('\n'))
      const result = parseFrame(parseHexBuffer(this.data.framePreviewInput), schema)
      const lines = Object.values(result.fields).map(field =>
        `${field.name}: ${field.label || (Array.isArray(field.value) ? field.value.join(' ') : field.value)}${field.unit || ''}`)
      this.setData({ framePreviewText: lines.length ? lines.join('\n') : '帧校验通过，无可显示字段' })
    } catch (error) {
      this.setData({ framePreviewText: `解析失败：${(error as Error).message}` })
    }
  },

  onBindDevice() {
    const card = this.data.card
    if (!card || this.profileId) return
    let draft: CustomBleCard
    try {
      const error = this.validateFrameEditorInputs(card.protocol.receiveFrame.fields)
      if (error) throw new Error(error)
      draft = customCardStore.validateDraft(card)
    } catch (error) {
      wx.showModal({ title: '请检查配置', content: (error as Error).message, showCancel: false })
      return
    }
    wx.navigateTo({
      url: '/subpkg-custom/pages/device-bind/index?draft=1',
      events: {
        bound: (saved: CustomBleCard) => {
          if (saved.id === this.cardId) this.setData({ card: saved })
        },
      },
      success: result => result.eventChannel.emit('draft', draft),
      fail: error => wx.showModal({ title: '无法打开绑定页', content: error.errMsg, showCancel: false }),
    })
  },

  onDesignPanel() {
    const card = this.data.card
    if (!card) return
    wx.navigateTo({
      url: '/subpkg-custom/pages/designer/index',
      success: result => result.eventChannel.emit('panel', {
        controls: card.controls, ui: card.ui || { template: 'standard' }, color: card.color,
      }),
      events: {
        applyPanel: ({ controls, ui }: Pick<CustomBleCard, 'controls' | 'ui'>) => {
          this.setData({
            'card.controls': controls, 'card.ui': ui,
            controlInputTexts: this.buildControlInputTexts(controls),
            colorHues: Object.fromEntries(controls.flatMap(c =>
              c.type === 'color' ? [[c.id, hexToHue(c.initialValue)]] : [])),
          })
          wx.showToast({ title: '已应用，请保存卡片', icon: 'none' })
        },
      },
      fail: error => wx.showModal({ title: '无法打开面板编辑器', content: error.errMsg, showCancel: false }),
    })
  },

  onAddControl(e: WechatMiniprogram.BaseEvent) {
    const card = this.data.card
    if (!card || card.controls.length >= 20) {
      wx.showToast({ title: '每张卡片最多 20 个控件', icon: 'none' })
      return
    }
    const type = e.currentTarget.dataset.type as ControlConfig['type']
    if (type === 'pairing') {
      wx.showToast({ title: '小程序不再提供配对请求控件', icon: 'none' })
      return
    }
    const control = createDefaultControl(type, card.controls.length)
    const controlInputTexts = { ...this.data.controlInputTexts }
    if (control.type === 'display') {
      controlInputTexts[`${control.id}|scale`] = String((control as DisplayControl).scale)
      controlInputTexts[`${control.id}|offset`] = String((control as DisplayControl).offset)
    }
    if (control.feedback) {
      controlInputTexts[`${control.id}|feedback.scale`] = String(control.feedback.scale)
      controlInputTexts[`${control.id}|feedback.offset`] = String(control.feedback.offset)
    }
    const updates: Record<string, unknown> = {
      'card.controls': [...card.controls, control].map((item, order) => ({ ...item, order })),
      controlInputTexts,
    }
    if (control.type === 'color') updates[`colorHues.${control.id}`] = hexToHue(control.initialValue)
    this.setData(updates)
  },

  onColorHueChange(e: WechatMiniprogram.CustomEvent<{ value: number }>) {
    const card = this.data.card
    if (!card) return
    const id = e.currentTarget.dataset.id as string
    const index = card.controls.findIndex(control => control.id === id)
    if (index < 0 || card.controls[index].type !== 'color') return
    const hue = Math.round(e.detail.value)
    this.setData({
      [`colorHues.${id}`]: hue,
      [`card.controls[${index}].initialValue`]: hueToHex(hue),
    })
  },

  onColorPreset(e: WechatMiniprogram.BaseEvent) {
    const card = this.data.card
    if (!card) return
    const id = e.currentTarget.dataset.id as string
    const color = e.currentTarget.dataset.color as string
    const index = card.controls.findIndex(control => control.id === id)
    if (index < 0 || card.controls[index].type !== 'color') return
    this.setData({
      [`colorHues.${id}`]: hexToHue(color),
      [`card.controls[${index}].initialValue`]: color,
    })
  },

  onControlInput(e: InputEvent) {
    const card = this.data.card
    if (!card) return
    const id = e.currentTarget.dataset.id as string
    const field = e.currentTarget.dataset.field as string
    const index = card.controls.findIndex(control => control.id === id)
    if (index < 0) return
    const numericFields = [
      'min', 'max', 'step', 'protocolMin', 'protocolMax', 'throttleMs', 'maxLength',
      'commandOffset', 'commandValue', 'byteOffset', 'scale', 'offset',
    ]
    const leafField = field.split('.').pop() || field
    const value: string | number = numericFields.includes(leafField) ? Number(e.detail.value) : e.detail.value
    const updates: Record<string, unknown> = { [`card.controls[${index}].${field}`]: value }
    if (card.controls[index].type === 'display') updates[`displayPreviewResults.${id}`] = ''
    if (leafField === 'scale' || leafField === 'offset') {
      updates[`controlInputTexts.${id}|${field}`] = e.detail.value
    }
    this.setData(updates)
  },

  onConfirmToggle(e: WechatMiniprogram.CustomEvent<{ value: boolean }>) {
    const controls = this.data.card?.controls || []
    const index = controls.findIndex(c => c.id === e.currentTarget.dataset.id && c.type === 'button')
    if (index < 0) return
    this.setData({ ['card.controls[' + index + '].ui']: { ...controls[index].ui, confirm: e.detail.value } })
  },

  onFeedbackToggle(e: WechatMiniprogram.CustomEvent<{ value: boolean }>) {
    const card = this.data.card
    if (!card) return
    const controlId = e.currentTarget.dataset.id as string
    const index = card.controls.findIndex(control => control.id === controlId)
    if (index < 0) return
    const feedback = e.detail.value
      ? { commandOffset: -1, commandValue: 0, byteOffset: 0, valueType: 'uint8', scale: 1, offset: 0 }
      : undefined
    const controlInputTexts = { ...this.data.controlInputTexts }
    if (feedback) {
      controlInputTexts[`${controlId}|feedback.scale`] = String(feedback.scale)
      controlInputTexts[`${controlId}|feedback.offset`] = String(feedback.offset)
    } else {
      delete controlInputTexts[`${controlId}|feedback.scale`]
      delete controlInputTexts[`${controlId}|feedback.offset`]
    }
    this.setData({
      [`card.controls[${index}].feedback`]: feedback,
      controlInputTexts,
    })
  },

  onControlPicker(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const card = this.data.card
    if (!card) return
    const id = e.currentTarget.dataset.id as string
    const field = e.currentTarget.dataset.field as string
    const values = (e.currentTarget.dataset.values as string).split(',')
    const index = card.controls.findIndex(control => control.id === id)
    if (index < 0) return
    const updates: Record<string, unknown> = {
      [`card.controls[${index}].${field}`]: values[Number(e.detail.value)],
    }
    if (card.controls[index].type === 'display') updates[`displayPreviewResults.${id}`] = ''
    this.setData(updates)
  },

  onCommandInput(e: InputEvent) {
    const card = this.data.card
    if (!card) return
    const id = e.currentTarget.dataset.id as string
    const commandField = e.currentTarget.dataset.command as 'command' | 'onCommand' | 'offCommand'
    const index = card.controls.findIndex(control => control.id === id)
    if (index < 0) return
    this.setData({ [`card.controls[${index}].${commandField}.template`]: e.detail.value })
  },

  onChoiceOptionInput(e: InputEvent) {
    const card = this.data.card
    if (!card) return
    const controlIndex = card.controls.findIndex(control => control.id === e.currentTarget.dataset.id)
    const optionIndex = Number(e.currentTarget.dataset.optionIndex)
    const field = e.currentTarget.dataset.field as 'label' | 'value'
    if (controlIndex < 0) return
    const value = field === 'value' ? Number(e.detail.value) : e.detail.value
    this.setData({ [`card.controls[${controlIndex}].options[${optionIndex}].${field}`]: value })
  },

  onAddChoiceOption(e: WechatMiniprogram.BaseEvent) {
    const card = this.data.card
    if (!card) return
    const index = card.controls.findIndex(control => control.id === e.currentTarget.dataset.id)
    const control = card.controls[index]
    if (index < 0 || control.type !== 'choice' || control.options.length >= 20) return
    const value = control.options.length ? Math.max(...control.options.map(option => option.value)) + 1 : 0
    const options = [...control.options, { label: `模式 ${control.options.length + 1}`, value }]
    this.setData({ [`card.controls[${index}].options`]: options })
  },

  onRemoveChoiceOption(e: WechatMiniprogram.BaseEvent) {
    const card = this.data.card
    if (!card) return
    const index = card.controls.findIndex(control => control.id === e.currentTarget.dataset.id)
    const control = card.controls[index]
    if (index < 0 || control.type !== 'choice' || control.options.length <= 1) return
    const optionIndex = Number(e.currentTarget.dataset.optionIndex)
    this.setData({ [`card.controls[${index}].options`]: control.options.filter((_option, i) => i !== optionIndex) })
  },

  onPreviewCommand(e: WechatMiniprogram.BaseEvent) {
    const card = this.data.card
    if (!card) return
    const control = card.controls.find(item => item.id === e.currentTarget.dataset.id)
    if (!control || !('command' in control)) return
    try {
      let value: Parameters<typeof compileCommand>[1]
      if (control.type === 'slider') value = control.protocolMin
      else if (control.type === 'text') value = 'TEST'
      else if (control.type === 'choice') value = control.options[0]?.value
      else if (control.type === 'color') value = hexToRgb(control.initialValue)
      const payload = compileCommand(control.command, value, card.protocol)
      const textPreview = control.command.encoding === 'ascii' || control.command.encoding === 'utf8'
        ? `；文本：${bufferToText(payload, control.command.encoding)}` : ''
      this.setData({ previewText: `示例字节：${bufferToHex(payload)}${textPreview}` })
    } catch (error) {
      this.setData({ previewText: `配置错误：${(error as Error).message}` })
    }
  },

  onRemoveControl(e: WechatMiniprogram.BaseEvent) {
    const card = this.data.card
    if (!card) return
    const id = e.currentTarget.dataset.id as string
    const controls = card.controls.filter(control => control.id !== id).map((control, order) => ({ ...control, order }))
    this.setData({
      'card.controls': controls,
      controlInputTexts: this.buildControlInputTexts(controls),
    })
  },

  onSaveTap() {
    this.saveCard(true)
  },

  saveCard(showToast: boolean) {
    const card = this.data.card
    if (!card) return false
    const frameInputError = this.validateFrameEditorInputs(card.protocol.receiveFrame.fields)
    if (frameInputError) {
      this.setData({ frameEditError: frameInputError })
      wx.showModal({ title: '接收帧配置有误', content: frameInputError, showCancel: false })
      return false
    }
    try {
      if (this.data.profile) {
        const saved = deviceProfileStore.save(mergeProfileEdits(this.data.profile, card))
        this.setData({ profile: saved, card: profileToEditorCard(saved) })
      } else {
        const saved = customCardStore.save({ ...card, status: 'draft' })
        this.setData({ card: saved })
      }
      if (showToast) wx.showToast({ title: '已保存', icon: 'success' })
      return true
    } catch (e) {
      wx.showModal({ title: '无法保存', content: (e as Error).message, showCancel: false })
      return false
    }
  },
})
