/**
 * @file protocol-checksum.ts
 * @brief BLE 自定义协议的校验计算与验证
 * @date 2026-07-15
 */

import type { ChecksumAlgorithm, ChecksumConfig } from './custom-card-types'

export function checksumSize(algorithm: ChecksumAlgorithm): number {
  if (algorithm === 'none') return 0
  return algorithm.startsWith('crc16_') ? 2 : 1
}

function crc8(bytes: number[], polynomial: number, reflected: boolean): number {
  let crc = 0
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      if (reflected) crc = (crc & 1) ? ((crc >>> 1) ^ polynomial) : (crc >>> 1)
      else crc = (crc & 0x80) ? (((crc << 1) ^ polynomial) & 0xFF) : ((crc << 1) & 0xFF)
    }
  }
  return crc
}

function crc16(bytes: number[], polynomial: number, initial: number, reflected: boolean): number {
  let crc = initial
  for (const byte of bytes) {
    crc ^= reflected ? byte : byte << 8
    for (let bit = 0; bit < 8; bit += 1) {
      if (reflected) crc = (crc & 1) ? ((crc >>> 1) ^ polynomial) : (crc >>> 1)
      else crc = (crc & 0x8000) ? (((crc << 1) ^ polynomial) & 0xFFFF) : ((crc << 1) & 0xFFFF)
    }
  }
  return crc
}

export function calculateChecksum(bytes: number[], algorithm: ChecksumAlgorithm): number[] {
  if (algorithm === 'none') return []
  if (algorithm === 'sum8' || algorithm === 'sum8_twos_complement') {
    const sum = bytes.reduce((result, byte) => (result + byte) & 0xFF, 0)
    return [algorithm === 'sum8' ? sum : (-sum) & 0xFF]
  }
  if (algorithm === 'xor8') return [bytes.reduce((result, byte) => result ^ byte, 0)]
  if (algorithm === 'crc8_maxim') return [crc8(bytes, 0x8C, true)]
  if (algorithm === 'crc8_atm') return [crc8(bytes, 0x07, false)]
  if (algorithm === 'crc16_modbus') {
    const value = crc16(bytes, 0xA001, 0xFFFF, true)
    return [value & 0xFF, (value >>> 8) & 0xFF]
  }
  const value = crc16(bytes, 0x1021, 0xFFFF, false)
  return [(value >>> 8) & 0xFF, value & 0xFF]
}

export function orderChecksum(checksum: number[], config: ChecksumConfig): number[] {
  if (checksum.length !== 2) return checksum
  const nativeLittleEndian = config.algorithm === 'crc16_modbus'
  return nativeLittleEndian === (config.byteOrder === 'little') ? checksum : [...checksum].reverse()
}

function checksumOffset(length: number, config: ChecksumConfig): number {
  return config.placement === 'append' ? length - checksumSize(config.algorithm) : config.insertOffset
}

export function verifyAndStripChecksum(buffer: ArrayBuffer, config: ChecksumConfig): ArrayBuffer {
  const size = checksumSize(config.algorithm)
  if (size === 0) return buffer.slice(0)
  const bytes = Array.from(new Uint8Array(buffer))
  const offset = checksumOffset(bytes.length, config)
  if (offset < 0 || offset + size > bytes.length) throw new Error('接收校验码位置超出数据长度')
  const actual = bytes.slice(offset, offset + size)
  const payload = [...bytes.slice(0, offset), ...bytes.slice(offset + size)]
  const end = payload.length - config.excludeTail
  if (config.startOffset > end) throw new Error('接收校验范围无效')
  const expected = orderChecksum(calculateChecksum(payload.slice(config.startOffset, end), config.algorithm), config)
  if (actual.some((byte, index) => byte !== expected[index])) {
    const format = (values: number[]) => values.map(byte => byte.toString(16).padStart(2, '0').toUpperCase()).join(' ')
    throw new Error(`接收校验失败：收到 ${format(actual)}，期望 ${format(expected)}`)
  }
  return new Uint8Array(payload).buffer
}
