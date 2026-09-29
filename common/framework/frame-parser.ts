/**
 * @file frame-parser.ts
 * @brief 自定义 BLE 协议帧校验与命名字段解析
 * @date 2026-07-15
 */

import type { FrameField, FrameSchema, NumericType } from './custom-card-types'
import { checksumSize, verifyAndStripChecksum } from './protocol-checksum'
import { decodeNumeric } from './receive-parser'

export interface ParsedField {
  name: string
  offset: number
  byteLength: number
  raw: number | number[]
  value: number | number[]
  label?: string
  unit?: string
}

export interface ParsedFrame {
  bytes: number[]
  payload: ArrayBuffer
  fields: Record<string, ParsedField>
}

const NUMERIC_BYTES: Record<NumericType, number> = {
  uint8: 1,
  int8: 1,
  uint16_le: 2,
  uint16_be: 2,
  int16_le: 2,
  int16_be: 2,
}

export function frameFieldLength(field: FrameField, schema: FrameSchema): number {
  if (field.kind === 'header' || field.kind === 'fixed' || field.kind === 'tail') {
    return field.fixedBytes?.length || 0
  }
  if (field.kind === 'checksum') return checksumSize(schema.checksum.algorithm)
  if (field.valueType) return NUMERIC_BYTES[field.valueType]
  if (field.kind === 'array' && field.variableLength) return 0
  return field.byteLength
}

export function frameByteLength(schema: FrameSchema): number {
  return schema.fields.reduce((total, field) => total + frameFieldLength(field, schema), 0)
}

function decimalPlaces(n: number): number {
  if (!isFinite(n) || Number.isInteger(n)) return 0
  const str = String(n)
  const dot = str.indexOf('.')
  if (dot < 0) return 0
  return str.length - dot - 1
}

/** Round to the max decimal places among the given precision sources, eliminating floating-point artifacts. */
export function roundValue(value: number, ...precSources: number[]): number {
  const prec = precSources.reduce((max, n) => Math.max(max, decimalPlaces(n)), 0)
  if (prec === 0) return Math.round(value)
  return Number(value.toFixed(prec))
}

function parseNumericField(buffer: ArrayBuffer, field: FrameField, offset: number): ParsedField {
  if (!field.valueType) throw new Error(`${field.name} 缺少数值类型`)
  const raw = decodeNumeric(buffer, offset, field.valueType)
  const masked = field.mask === undefined ? raw : raw & field.mask
  const shifted = field.bitShift ? masked >>> field.bitShift : masked
  const value = roundValue(shifted * field.scale + field.offset, field.scale, field.offset)
  const option = field.enumValues?.find(item => item.value === value)
  return { name: field.name, offset, byteLength: NUMERIC_BYTES[field.valueType], raw, value,
    label: option?.label, unit: field.unit }
}

function validateFixedField(bytes: number[], field: FrameField, offset: number): void {
  const expected = field.fixedBytes || []
  const mismatch = expected.findIndex((byte, index) => bytes[offset + index] !== byte)
  if (mismatch >= 0) throw new Error(`${field.name} 不匹配，偏移 ${offset + mismatch}`)
}

export function parseFrame(buffer: ArrayBuffer, schema: FrameSchema): ParsedFrame {
  if (schema.mode === 'raw') throw new Error('原始模式不执行字段解析')
  const errors = validateFrameSchema(schema)
  if (errors.length > 0) throw new Error(errors.join('\n'))
  const staticLength = frameByteLength(schema)
  let variableLength = 0
  if (schema.mode === 'length-field-frame') {
    const lengthField = schema.fields.find(field => field.id === schema.lengthFieldId) as FrameField
    const lengthOffset = schema.fields.slice(0, schema.fields.indexOf(lengthField))
      .reduce((total, field) => total + frameFieldLength(field, schema), 0)
    const declaredLength = decodeNumeric(buffer, lengthOffset, lengthField.valueType as NumericType) +
      schema.lengthAdjustment
    if (buffer.byteLength !== declaredLength) {
      throw new Error(`帧长度错误：收到 ${buffer.byteLength}，长度字段声明 ${declaredLength}`)
    }
    variableLength = buffer.byteLength - staticLength
    if (variableLength < 0) throw new Error('帧长度小于固定字段总长')
  } else if (buffer.byteLength !== staticLength) {
    throw new Error(`帧长度错误：收到 ${buffer.byteLength}，期望 ${staticLength}`)
  }
  const checksumFieldIndex = schema.fields.findIndex(field => field.kind === 'checksum')
  const variableFieldIndex = schema.fields.findIndex(field => field.variableLength)
  const runtimeChecksumOffset = checksumFieldIndex < 0 ? schema.checksum.insertOffset :
    schema.fields.slice(0, checksumFieldIndex).reduce((total, field, index) =>
      total + (index === variableFieldIndex ? variableLength : frameFieldLength(field, schema)), 0)
  const checksumConfig = schema.checksum.placement === 'insert'
    ? { ...schema.checksum, insertOffset: runtimeChecksumOffset }
    : schema.checksum
  const payload = verifyAndStripChecksum(buffer, checksumConfig)
  const bytes = Array.from(new Uint8Array(buffer))
  const fields: Record<string, ParsedField> = {}
  let offset = 0
  for (const field of schema.fields) {
    const length = field.kind === 'array' && field.variableLength
      ? variableLength
      : frameFieldLength(field, schema)
    if (['header', 'fixed', 'tail'].includes(field.kind)) validateFixedField(bytes, field, offset)
    else if (field.kind === 'value' || field.kind === 'length') {
      fields[field.name] = parseNumericField(buffer, field, offset)
    } else if (field.kind === 'array') {
      const raw = bytes.slice(offset, offset + length)
      fields[field.name] = { name: field.name, offset, byteLength: length, raw, value: raw }
    }
    offset += length
  }
  return { bytes, payload, fields }
}

function validateField(field: FrameField, schema: FrameSchema, errors: string[]): void {
  if (!field.id) errors.push('字段 ID 不能为空')
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(field.name)) errors.push(`${field.name || '未命名字段'}：字段名格式无效`)
  if (!Number.isInteger(field.byteLength) || field.byteLength < 0) errors.push(`${field.name}：字节长度无效`)
  if (!Number.isFinite(field.scale) || !Number.isFinite(field.offset)) errors.push(`${field.name}：换算参数无效`)
  if (field.mask !== undefined && (!Number.isInteger(field.mask) || field.mask < 0)) {
    errors.push(`${field.name}：位掩码无效`)
  }
  if (field.bitShift !== undefined && (!Number.isInteger(field.bitShift) || field.bitShift < 0)) {
    errors.push(`${field.name}：位移无效`)
  }
  const fixed = field.kind === 'header' || field.kind === 'fixed' || field.kind === 'tail'
  if (fixed && (!field.fixedBytes?.length || field.fixedBytes.some(byte => !Number.isInteger(byte) || byte < 0 || byte > 255))) {
    errors.push(`${field.name}：固定字节无效`)
  }
  if ((field.kind === 'value' || field.kind === 'length') && !field.valueType) {
    errors.push(`${field.name}：缺少数值类型`)
  }
  if ((field.kind === 'value' || field.kind === 'length') && field.valueType &&
    field.byteLength !== NUMERIC_BYTES[field.valueType]) {
    errors.push(`${field.name}：字节长度与数值类型不一致`)
  }
  if (field.valueType) {
    const bits = NUMERIC_BYTES[field.valueType] * 8
    if (field.mask !== undefined && field.mask >= 2 ** bits) errors.push(`${field.name}：位掩码超出字段位宽`)
    if (field.bitShift !== undefined && field.bitShift >= bits) errors.push(`${field.name}：位移超出字段位宽`)
  }
  if (field.kind === 'checksum' && frameFieldLength(field, schema) === 0) {
    errors.push(`${field.name}：校验算法不能为 none`)
  }
  if (field.variableLength && field.kind !== 'array') errors.push(`${field.name}：只有数组可设为变长`)
  if (field.kind === 'array' && !field.variableLength && field.byteLength < 1) {
    errors.push(`${field.name}：定长数组至少需要 1 个字节`)
  }
  if (field.enumValues && (new Set(field.enumValues.map(option => option.value)).size !==
    field.enumValues.length || field.enumValues.some(option => !Number.isFinite(option.value) || !option.label.trim()))) {
    errors.push(`${field.name}：枚举值必须唯一且名称不能为空`)
  }
  if ((field.enumValues?.length || 0) > 256) errors.push(`${field.name}：枚举选项不能超过 256 个`)
}

function validateChecksumLayout(schema: FrameSchema, variableFields: FrameField[], errors: string[]): void {
  const checksumFields = schema.fields.filter(field => field.kind === 'checksum')
  if (schema.checksum.algorithm === 'none' && checksumFields.length > 0) {
    errors.push('无校验模式不能添加校验字段')
  }
  if (schema.checksum.algorithm !== 'none' && checksumFields.length !== 1) {
    errors.push('启用校验时必须有且只有一个校验字段')
  }
  if (checksumFields.length !== 1) return
  const checksumIndex = schema.fields.indexOf(checksumFields[0])
  const checksumOffset = schema.fields.slice(0, checksumIndex)
    .reduce((total, field) => total + frameFieldLength(field, schema), 0)
  const checksumEnd = checksumOffset + frameFieldLength(checksumFields[0], schema)
  if (schema.checksum.placement === 'append' && checksumEnd !== frameByteLength(schema)) {
    errors.push('追加校验字段必须位于帧尾')
  }
  const hasVariableBeforeChecksum = variableFields.some(field =>
    schema.fields.indexOf(field) < checksumIndex)
  if (schema.checksum.placement === 'insert' && !hasVariableBeforeChecksum &&
    checksumOffset !== schema.checksum.insertOffset) {
    errors.push('校验字段位置与插入偏移不一致')
  }
}

function validateLengthMode(schema: FrameSchema, variableFields: FrameField[], errors: string[]): void {
  if (schema.mode !== 'length-field-frame') return
  const lengthField = schema.fields.find(field => field.id === schema.lengthFieldId)
  if (!lengthField || lengthField.kind !== 'length') errors.push('长度帧必须指定长度字段')
  if (lengthField?.valueType && !['uint8', 'uint16_le', 'uint16_be'].includes(lengthField.valueType)) {
    errors.push('长度字段必须使用无符号数值类型')
  }
  const variableField = variableFields[0]
  if (lengthField && variableField && schema.fields.indexOf(lengthField) > schema.fields.indexOf(variableField)) {
    errors.push('长度字段必须位于变长数组之前')
  }
}

export function validateFrameSchema(schema: FrameSchema): string[] {
  const errors: string[] = []
  if (!schema || schema.direction !== 'rx') return ['接收帧配置无效']
  if (!['raw', 'single-notify-frame', 'fixed-frame', 'length-field-frame'].includes(schema.mode)) {
    errors.push('接收帧模式无效')
  }
  if (!Number.isInteger(schema.maxFrameLength) || schema.maxFrameLength < 1 || schema.maxFrameLength > 4096) {
    errors.push('最大帧长度必须在 1~4096 字节')
  }
  if (!Number.isInteger(schema.lengthAdjustment)) errors.push('帧长度修正值必须是整数')
  if (schema.mode === 'raw' && schema.fields.length > 0) errors.push('原始模式不能配置解析字段')
  if (schema.mode === 'raw') return errors
  if (schema.fields.length === 0) {
    if (schema.mode === 'fixed-frame' || schema.mode === 'length-field-frame') {
      errors.push('固定帧和长度帧至少需要一个字段')
    }
    return errors
  }
  if (schema.fields.length > 64) errors.push('每帧最多只能配置 64 个字段')
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const field of schema.fields) {
    validateField(field, schema, errors)
    if (ids.has(field.id)) errors.push(`字段 ID 重复：${field.id}`)
    if (names.has(field.name)) errors.push(`字段名重复：${field.name}`)
    ids.add(field.id)
    names.add(field.name)
  }
  if (schema.fields.filter(field => field.kind === 'header').length > 1) errors.push('每帧最多只能有一个帧头字段')
  if (schema.fields.filter(field => field.kind === 'tail').length > 1) errors.push('每帧最多只能有一个帧尾字段')
  const headerIndex = schema.fields.findIndex(field => field.kind === 'header')
  if (headerIndex > 0) errors.push('帧头字段必须位于第一个位置')
  const variableFields = schema.fields.filter(field => field.variableLength)
  if (variableFields.length > 1) errors.push('每帧最多只能有一个变长数组')
  if (variableFields.length === 1 && schema.mode !== 'length-field-frame') {
    errors.push('变长数组只能用于长度字段帧')
  }
  validateChecksumLayout(schema, variableFields, errors)
  if (frameByteLength(schema) > schema.maxFrameLength) errors.push('字段总长度超过最大帧长度')
  validateLengthMode(schema, variableFields, errors)
  return errors
}

export interface FrameDecodeResult {
  frames: Array<{ buffer: ArrayBuffer; parsed: ParsedFrame }>
  errors: string[]
}

export class FrameStreamDecoder {
  private bytes: number[] = []

  constructor(private readonly schema: FrameSchema) {}

  reset(): void {
    this.bytes = []
  }

  push(chunk: ArrayBuffer): FrameDecodeResult {
    for (const byte of new Uint8Array(chunk)) this.bytes.push(byte)
    const result: FrameDecodeResult = { frames: [], errors: [] }
    while (this.bytes.length > 0) {
      this.alignHeader(result.errors)
      const frameLength = this.nextFrameLength(result.errors)
      if (frameLength === -1) continue
      if (frameLength === null || this.bytes.length < frameLength) break
      const candidate = Uint8Array.from(this.bytes.slice(0, frameLength)).buffer
      try {
        const parsed = parseFrame(candidate, this.schema)
        result.frames.push({ buffer: candidate, parsed })
        this.bytes.splice(0, frameLength)
      } catch (error) {
        result.errors.push((error as Error).message)
        this.bytes.splice(0, this.headerBytes().length ? 1 : frameLength)
      }
    }
    if (this.bytes.length > this.schema.maxFrameLength) {
      result.errors.push(`接收缓冲区超过 ${this.schema.maxFrameLength} 字节，已清空`)
      this.bytes = []
    }
    return result
  }

  private headerBytes(): number[] {
    const first = this.schema.fields[0]
    return first?.kind === 'header' ? first.fixedBytes || [] : []
  }

  private alignHeader(errors: string[]): void {
    const header = this.headerBytes()
    if (header.length === 0 || this.bytes.length < header.length) return
    let index = 0
    while (index <= this.bytes.length - header.length &&
      header.some((byte, offset) => this.bytes[index + offset] !== byte)) index++
    if (index > 0) {
      errors.push(`丢弃帧头前的 ${index} 个无效字节`)
      this.bytes.splice(0, index)
    }
  }

  private nextFrameLength(errors: string[]): number | null {
    if (this.schema.mode === 'fixed-frame') return frameByteLength(this.schema)
    const lengthField = this.schema.fields.find(field => field.id === this.schema.lengthFieldId)
    if (!lengthField?.valueType) return null
    const fieldIndex = this.schema.fields.indexOf(lengthField)
    const offset = this.schema.fields.slice(0, fieldIndex)
      .reduce((total, field) => total + frameFieldLength(field, this.schema), 0)
    const required = offset + frameFieldLength(lengthField, this.schema)
    if (this.bytes.length < required) return null
    const source = Uint8Array.from(this.bytes).buffer
    const length = decodeNumeric(source, offset, lengthField.valueType) + this.schema.lengthAdjustment
    if (!Number.isInteger(length) || length < frameByteLength(this.schema) ||
      length > this.schema.maxFrameLength) {
      errors.push(`长度字段给出的帧长 ${length} 无效`)
      this.bytes.splice(0, this.headerBytes().length ? 1 : required)
      return -1
    }
    return length
  }
}
