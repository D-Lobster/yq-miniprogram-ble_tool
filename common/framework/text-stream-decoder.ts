/**
 * @file text-stream-decoder.ts
 * @brief ASCII / UTF-8 BLE 文本流分帧
 */

import { bufferToText } from './command-codec'
import type { TextDelimiter, TextEncoding } from './custom-card-types'

export interface TextDecodeResult {
  frames: string[]
  errors: string[]
}

function delimiterBytes(delimiter: TextDelimiter): number[] {
  if (delimiter === 'cr') return [0x0D]
  if (delimiter === 'lf') return [0x0A]
  if (delimiter === 'crlf') return [0x0D, 0x0A]
  return []
}

function findSequence(source: number[], sequence: number[]): number {
  if (sequence.length === 0) return -1
  for (let index = 0; index <= source.length - sequence.length; index += 1) {
    if (sequence.every((byte, offset) => source[index + offset] === byte)) return index
  }
  return -1
}

function toArrayBuffer(bytes: number[]): ArrayBuffer {
  return Uint8Array.from(bytes).buffer
}

function decodeFrame(bytes: number[], encoding: TextEncoding): string {
  if (encoding === 'ascii' && bytes.some(byte => byte > 0x7F)) {
    throw new Error('接收数据包含非 ASCII 字节')
  }
  return bufferToText(toArrayBuffer(bytes), encoding)
}

export class TextStreamDecoder {
  private buffer: number[] = []

  constructor(
    private readonly encoding: TextEncoding,
    private readonly delimiter: TextDelimiter,
    private readonly maxBufferLength = 1024,
  ) {}

  reset(): void {
    this.buffer = []
  }

  push(data: ArrayBuffer): TextDecodeResult {
    const incoming = Array.from(new Uint8Array(data))
    if (this.delimiter === 'none') {
      if (incoming.length === 0) return { frames: [], errors: [] }
      if (incoming.length > this.maxBufferLength) return { frames: [], errors: ['文本帧超过缓存上限'] }
      try {
        return { frames: [decodeFrame(incoming, this.encoding)], errors: [] }
      } catch (error) {
        return { frames: [], errors: [(error as Error).message] }
      }
    }

    this.buffer.push(...incoming)
    const separator = delimiterBytes(this.delimiter)
    const frames: string[] = []
    const errors: string[] = []
    let position = findSequence(this.buffer, separator)

    while (position >= 0) {
      const frame = this.buffer.slice(0, position)
      this.buffer.splice(0, position + separator.length)
      if (frame.length > this.maxBufferLength) {
        errors.push('文本帧超过缓存上限')
      } else if (frame.length > 0) {
        try {
          frames.push(decodeFrame(frame, this.encoding))
        } catch (error) {
          errors.push((error as Error).message)
        }
      }
      position = findSequence(this.buffer, separator)
    }

    if (this.buffer.length > this.maxBufferLength) {
      errors.push('文本接收缓存超过 ' + this.maxBufferLength + ' 字节，已清空等待下一帧')
      this.buffer = []
    }
    return { frames, errors }
  }
}
