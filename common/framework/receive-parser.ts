/**
 * @file receive-parser.ts
 * @brief 声明式接收字段解码（单次回调视为一帧）
 * @date 2026-07-14
 */

import type { NumericType } from './custom-card-types'

function byteLength(type: NumericType): number {
  return type === 'uint8' || type === 'int8' ? 1 : 2
}

export function decodeNumeric(buffer: ArrayBuffer, offset: number, type: NumericType): number {
  const length = byteLength(type)
  if (!Number.isInteger(offset) || offset < 0 || offset + length > buffer.byteLength) {
    throw new Error(`数据长度不足，无法读取偏移 ${offset}`)
  }
  const view = new DataView(buffer)
  if (type === 'uint8') return view.getUint8(offset)
  if (type === 'int8') return view.getInt8(offset)
  if (type === 'uint16_le') return view.getUint16(offset, true)
  if (type === 'uint16_be') return view.getUint16(offset, false)
  if (type === 'int16_le') return view.getInt16(offset, true)
  return view.getInt16(offset, false)
}
