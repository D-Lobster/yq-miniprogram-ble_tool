/**
 * @file command-codec.ts
 * @brief 自定义控件命令模板编译器
 * @date 2026-07-14
 */

import { createDefaultProtocol } from './custom-card-types'
import type {
  CommandTemplate,
  ControlConfig,
  NumericType,
  ProtocolConfig,
} from './custom-card-types'
import { calculateChecksum, checksumSize, orderChecksum, verifyAndStripChecksum } from './protocol-checksum'

export { verifyAndStripChecksum } from './protocol-checksum'

export type CommandVariableValue = number | string | number[]
export type CommandVariables = Record<string, CommandVariableValue>

const TYPE_BYTES: Record<NumericType, number> = {
  uint8: 1,
  int8: 1,
  uint16_le: 2,
  uint16_be: 2,
  int16_le: 2,
  int16_be: 2,
}

function encodeNumber(value: number, type: NumericType): number[] {
  if (!Number.isInteger(value)) throw new Error('协议值必须是整数')
  const signed = type.startsWith('int')
  const bits = TYPE_BYTES[type] * 8
  const min = signed ? -(2 ** (bits - 1)) : 0
  const max = signed ? 2 ** (bits - 1) - 1 : 2 ** bits - 1
  if (value < min || value > max) throw new Error(`${value} 超出 ${type} 范围`)
  const normalized = value < 0 ? 2 ** bits + value : value
  if (TYPE_BYTES[type] === 1) return [normalized & 0xFF]
  const low = normalized & 0xFF
  const high = (normalized >> 8) & 0xFF
  return type.endsWith('_le') ? [low, high] : [high, low]
}

function parseHexByte(token: string): number {
  if (!/^[0-9A-Fa-f]{2}$/.test(token)) throw new Error(`非法 HEX 字节：${token}`)
  return parseInt(token, 16)
}

export function parseHexBuffer(value: string): ArrayBuffer {
  const compact = value.trim()
  if (!compact) return new ArrayBuffer(0)
  const tokens = compact.split(/[\s,]+/).filter(Boolean)
  const bytes = tokens.map(parseHexByte)
  return Uint8Array.from(bytes).buffer
}

function toArrayBuffer(bytes: number[]): ArrayBuffer {
  return new Uint8Array(bytes).buffer
}

function encodeUtf8(text: string): number[] {
  const encoded = encodeURIComponent(text)
  const bytes: number[] = []
  for (let index = 0; index < encoded.length; index += 1) {
    if (encoded[index] === '%') {
      bytes.push(parseInt(encoded.slice(index + 1, index + 3), 16))
      index += 2
    } else {
      bytes.push(encoded.charCodeAt(index))
    }
  }
  return bytes
}


function normalizeVariables(value?: CommandVariableValue | CommandVariables): CommandVariables {
  if (value === undefined) return {}
  if (typeof value === 'object' && !Array.isArray(value)) return value
  return { value }
}

function encodeVariable(name: string, type: NumericType | undefined, variables: CommandVariables): number[] {
  const value = variables[name]
  if (value === undefined) throw new Error(`模板变量缺少值：${name}`)
  if (Array.isArray(value)) return value.map(byte => {
    if (!Number.isInteger(byte) || byte < 0 || byte > 255) throw new Error(`${name} 包含非法字节`)
    return byte
  })
  if (typeof value !== 'number') throw new Error(`${name} 必须是数值`)
  if (!type || !(type in TYPE_BYTES)) throw new Error(`${name} 缺少有效数值类型`)
  return encodeNumber(value, type)
}

function applyProtocol(bytes: number[], protocol: ProtocolConfig): number[] {
  const config = protocol.checksum
  const size = checksumSize(config.algorithm)
  const totalLength = bytes.length + size + protocol.lengthAdjustment
  const withLength = bytes.map(byte => byte)
  for (let index = 0; index < withLength.length; index += 1) {
    if (withLength[index] !== -1) continue
    if (totalLength < 0 || totalLength > 255) throw new Error(`自动长度 ${totalLength} 超出 uint8 范围`)
    withLength[index] = totalLength
  }
  if (size === 0) return withLength
  const end = withLength.length - config.excludeTail
  if (config.startOffset > end) throw new Error('校验范围无效')
  const checksum = orderChecksum(calculateChecksum(withLength.slice(config.startOffset, end), config.algorithm), config)
  if (config.placement === 'append') return [...withLength, ...checksum]
  if (config.insertOffset > withLength.length) throw new Error('校验插入位置超出命令长度')
  return [...withLength.slice(0, config.insertOffset), ...checksum, ...withLength.slice(config.insertOffset)]
}

export function compileCommand(
  command: CommandTemplate,
  value?: CommandVariableValue | CommandVariables,
  protocol: ProtocolConfig = createDefaultProtocol(),
): ArrayBuffer {
  const template = (command.template || '').trim()
  if (!template) throw new Error('命令模板不能为空')
  if (command.encoding !== 'hex' && command.encoding !== 'utf8') throw new Error('命令编码仅支持 hex 或 utf8')

  if (command.encoding === 'utf8') {
    const matches = template.match(/\{value\}/g) || []
    if (matches.length > 1) throw new Error('文本模板最多只能有一个 {value}')
    if (/[{}]/.test(template.replace('{value}', ''))) throw new Error('文本模板包含未知变量')
    const variables = normalizeVariables(value)
    const text = matches.length === 1 ? template.replace('{value}', String(variables.value ?? '')) : template
    return toArrayBuffer(applyProtocol(encodeUtf8(text), protocol))
  }

  const tokens = template.split(/\s+/)
  const bytes: number[] = []
  const variables = normalizeVariables(value)
  for (const token of tokens) {
    if (/^\{length(?::uint8)?\}$/i.test(token)) {
      bytes.push(-1)
      continue
    }
    const variable = token.match(/^\{([a-z][a-z0-9_]*)(?::([a-z0-9_]+))?\}$/i)
    if (!variable) {
      if (token.includes('{') || token.includes('}')) throw new Error(`非法模板变量：${token}`)
      bytes.push(parseHexByte(token))
      continue
    }
    const name = variable[1].toLowerCase()
    const configuredType = variable[2] || (name === 'value' ? command.valueType : undefined)
    const type = configuredType?.toLowerCase() as NumericType | undefined
    bytes.push(...encodeVariable(name, type, variables))
  }
  return toArrayBuffer(applyProtocol(bytes, protocol))
}

export function validateControlCommand(control: ControlConfig, protocol: ProtocolConfig): void {
  if (control.type === 'button') compileCommand(control.command, undefined, protocol)
  else if (control.type === 'toggle') {
    compileCommand(control.onCommand, undefined, protocol)
    compileCommand(control.offCommand, undefined, protocol)
  } else if (control.type === 'slider') {
    compileCommand(control.command, control.protocolMin, protocol)
    compileCommand(control.command, control.protocolMax, protocol)
  } else if (control.type === 'choice') {
    compileCommand(control.command, control.options[0]?.value, protocol)
  } else if (control.type === 'color') {
    compileCommand(control.command, { r: 255, g: 255, b: 255 }, protocol)
  } else if (control.type === 'text') {
    compileCommand(control.command, 'TEST', protocol)
  }
}

export function mapSliderValue(
  displayValue: number,
  displayMin: number,
  displayMax: number,
  protocolMin: number,
  protocolMax: number,
): number {
  if (!(displayMin < displayMax)) throw new Error('滑条显示范围无效')
  const clamped = Math.max(displayMin, Math.min(displayMax, displayValue))
  const ratio = (clamped - displayMin) / (displayMax - displayMin)
  return Math.round(protocolMin + ratio * (protocolMax - protocolMin))
}

export function bufferToHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const result = new Array<string>(bytes.length)
  for (let index = 0; index < bytes.length; index += 1) {
    result[index] = bytes[index].toString(16).padStart(2, '0').toUpperCase()
  }
  return result.join(' ')
}
