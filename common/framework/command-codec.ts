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

function encodeAscii(text: string): number[] {
  const bytes: number[] = []
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code > 0x7F) throw new Error(`ASCII 不支持非 ASCII 字符（位置 ${index}）`)
    bytes.push(code)
  }
  return bytes
}

function applyLineEnding(text: string, lineEnding: CommandTemplate['lineEnding']): string {
  const suffixes = { none: '', cr: '\r', lf: '\n', crlf: '\r\n' } as const
  const suffix = suffixes[lineEnding || 'none']
  if (!suffix || text.endsWith(suffix)) return text
  return text + suffix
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
  const rule = command.response
  if (rule !== undefined) {
    const validPatterns = (x: unknown): x is string[] => Array.isArray(x) && x.length <= 32 &&
      x.every(v => typeof v === 'string' && v.length > 0 && v.length <= 512)
    if (!rule || !['exact', 'prefix'].includes(rule.match) || !validPatterns(rule.success) ||
      !rule.success.length || (rule.failure !== undefined && !validPatterns(rule.failure)) ||
      !Number.isInteger(rule.timeoutMs) || rule.timeoutMs < 100 || rule.timeoutMs > 60000 ||
      !protocol.receiveText || protocol.receiveText.encoding === 'hex') throw new Error('文本响应规则无效')
  }
  const source = command.template || ''
  if (!source.trim()) throw new Error('命令模板不能为空')
  if (!['hex', 'utf8', 'ascii'].includes(command.encoding)) throw new Error('不支持的命令编码')
  if (command.lineEnding && !['none', 'cr', 'lf', 'crlf'].includes(command.lineEnding)) {
    throw new Error('文本结束符配置无效')
  }

  if (command.encoding === 'utf8' || command.encoding === 'ascii') {
    const matches = source.match(/\{value\}/g) || []
    if (matches.length > 1) throw new Error('文本模板最多只能有一个 {value}')
    if (/[{}]/.test(source.replace('{value}', ''))) throw new Error('文本模板包含未知变量')
    const variables = normalizeVariables(value)
    const text = applyLineEnding(
      matches.length === 1 ? source.replace('{value}', String(variables.value ?? '')) : source,
      command.lineEnding,
    )
    const bytes = command.encoding === 'ascii' ? encodeAscii(text) : encodeUtf8(text)
    return toArrayBuffer(applyProtocol(bytes, protocol))
  }

  const template = source.trim()
  if (command.lineEnding && command.lineEnding !== 'none') {
    throw new Error('HEX 命令不能配置文本结束符')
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
  if (control.type === 'button' || control.type === 'pairing') compileCommand(control.command, undefined, protocol)
  else if (control.type === 'toggle') {
    compileCommand(control.onCommand, undefined, protocol)
    compileCommand(control.offCommand, undefined, protocol)
  } else if (control.type === 'slider') {
    if (control.sendMode === 'realtime' && control.command.response) {
      throw new Error('实时滑条不支持逐条等待文本响应，请改用松手发送或设备反馈同步')
    }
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

export function bufferToText(buffer: ArrayBuffer, encoding: 'ascii' | 'utf8' = 'ascii'): string {
  const bytes = new Uint8Array(buffer)
  if (encoding === 'ascii') {
    return Array.from(bytes, byte => {
      if (byte === 0x0D) return '\\r'
      if (byte === 0x0A) return '\\n'
      if (byte === 0x09) return '\\t'
      if (byte >= 0x20 && byte <= 0x7E) return String.fromCharCode(byte)
      return `\\\\x${byte.toString(16).padStart(2, '0').toUpperCase()}`
    }).join('')
  }
  const encoded = Array.from(bytes, byte => `%${byte.toString(16).padStart(2, '0')}`).join('')
  try {
    const decoded = decodeURIComponent(encoded)
    return decoded
      .split(String.fromCharCode(13)).join('[CR]')
      .split(String.fromCharCode(10)).join('[LF]')
      .split(String.fromCharCode(9)).join('[TAB]')
  } catch (_error) {
    return bufferToHex(buffer)
  }
}
