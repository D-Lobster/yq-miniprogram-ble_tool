/**
 * @file ota-core.ts
 * @brief OTA 协议常量和指令构建（纯函数，零 wx API 依赖，可单独测试）
 * @date 2026-06-30
 */

import { arrayBufferToHex } from '../common/utils/format'

// ====== 协议常量 ======

/** OTA 主服务 UUID（"TS" = 0x5453） */
export const OTA_SRV_UUID = '00005453-0000-1000-8000-00805F9B34FB'

/** 控制特征 UUID — 指令交互 */
export const OTA_CTRL_CHR = '00005400-0000-1000-8000-00805F9B34FB'

/** 数据特征 UUID — 固件数据传输 */
export const OTA_DATA_CHR = '00005401-0000-1000-8000-00805F9B34FB'

export interface OtaCharacteristicProperties {
  read?: boolean
  write?: boolean
  writeDefault?: boolean
  writeNoResponse?: boolean
  notify?: boolean
  indicate?: boolean
}

/** OTA 控制通道必须支持 Write With Response + Indicate。 */
export function supportsOtaControlProperties(properties: OtaCharacteristicProperties): boolean {
  return Boolean((properties.writeDefault || properties.write) && properties.indicate)
}

/** OTA 数据通道优先使用协议定义的 Write Without Response。 */
export function resolveOtaDataWriteType(
  properties: OtaCharacteristicProperties,
): 'write' | 'writeNoResponse' {
  if (properties.writeNoResponse) return 'writeNoResponse'
  if (properties.writeDefault || properties.write) return 'write'
  throw new Error('OTA 数据特征不支持写入')
}

/** 扇区大小（字节） */
export const SECTOR_SIZE = 4096

// ====== 控制指令枚举 ======

export const CtrlType = {
  SIGNATURE: 0,        // 签名（可选）
  DIGEST: 1,           // 固件摘要
  START_REQ: 2,        // 开始请求
  START_RSP: 3,        // 开始响应（设备→App）
  NEW_SECTOR: 4,       // 新扇区通知
  INTEGRITY_REQ: 5,    // 完整性校验请求
  INTEGRITY_RSP: 6,    // 完整性校验响应（设备→App）
  FINISH: 7,           // 完成
} as const

export type CtrlType = (typeof CtrlType)[keyof typeof CtrlType]

// ====== 指令构建函数 ======

/** 构建 START_REQ 指令包（13 字节）
 *  格式: [ctrlType:1][backupAddr:4][fileSize:4][segMaxSize:4] */
export function buildStartReq(backupAddr: number, fileSize: number, segMaxSize: number): ArrayBuffer {
  const cmd = new Uint8Array(13)
  cmd[0] = CtrlType.START_REQ
  // 小端写入 3 个 uint32
  new DataView(cmd.buffer).setUint32(1, backupAddr, true)
  new DataView(cmd.buffer).setUint32(5, fileSize, true)
  new DataView(cmd.buffer).setUint32(9, segMaxSize, true)
  return cmd.buffer
}

/** 构建 DIGEST 指令包（SHA-256 分 2 包，每包 18 字节）
 *  格式: [ctrlType:1][index:1][data:16] */
export function buildDigest(hash: Uint8Array): ArrayBuffer[] {
  const packets: ArrayBuffer[] = []
  for (let i = 0; i < 2; i++) {
    const cmd = new Uint8Array(18)
    cmd[0] = CtrlType.DIGEST
    cmd[1] = i
    cmd.set(hash.slice(16 * i, 16 * (i + 1)), 2)
    packets.push(cmd.buffer)
  }
  return packets
}

/** 构建 SIGNATURE 指令包（分 4 包，每包 18 字节）
 *  格式: [ctrlType:1][index:1][data:16] */
export function buildSignature(sig: Uint8Array): ArrayBuffer[] {
  if (sig.byteLength !== 64) {
    throw new Error(`签名必须为 64 字节，实际为 ${sig.byteLength} 字节`)
  }
  const packets: ArrayBuffer[] = []
  for (let i = 0; i < 4; i++) {
    const cmd = new Uint8Array(18)
    cmd[0] = CtrlType.SIGNATURE
    cmd[1] = i
    cmd.set(sig.slice(16 * i, 16 * (i + 1)), 2)
    packets.push(cmd.buffer)
  }
  return packets
}

/** 构建 NEW_SECTOR 指令包（3 字节）
 *  格式: [ctrlType:1][sectorIndex:2 LE] */
export function buildNewSector(index: number): ArrayBuffer {
  const cmd = new Uint8Array(3)
  cmd[0] = CtrlType.NEW_SECTOR
  new DataView(cmd.buffer).setUint16(1, index, true)
  return cmd.buffer
}

/** 构建 INTEGRITY_CHECK 指令包（1 字节） */
export function buildIntegrityCheck(): ArrayBuffer {
  return new Uint8Array([CtrlType.INTEGRITY_REQ]).buffer
}

/** 构建 FINISH 指令包（17 字节）
 *  格式: [ctrlType:1][flags:4][backupAddr:4][otaAddr:4][bootAddr:4] */
export function buildFinish(
  flags: number, backupAddr: number, otaAddr: number, bootAddr: number
): ArrayBuffer {
  const cmd = new Uint8Array(17)
  cmd[0] = CtrlType.FINISH
  const dv = new DataView(cmd.buffer)
  dv.setUint32(1, flags, true)
  dv.setUint32(5, backupAddr, true)
  dv.setUint32(9, otaAddr, true)
  dv.setUint32(13, bootAddr, true)
  return cmd.buffer
}

/** 构建数据片段包（1 + N 字节）
 *  格式: [segmentIndex:1][data:N] */
export function buildSegment(index: number, data: Uint8Array): ArrayBuffer {
  if (index < 0 || index > 0xFF) {
    throw new Error(`segment index out of range: ${index}`)
  }
  const cmd = new Uint8Array(1 + data.length)
  cmd[0] = index
  cmd.set(data, 1)
  return cmd.buffer
}

// ====== 协议解析函数 ======

/** 解析设备应答的 ACK/NAK 位图
 *  返回值: true = 全部 ACK, false = 存在 NAK */
export function parseAckBitmap(resp: Uint8Array, segmentCount: number): boolean {
  const byteCount = Math.ceil(segmentCount / 8)
  const padBits = segmentCount % 8 === 0 ? 0 : 8 - (segmentCount % 8)

  for (let segIdx = 0; segIdx < segmentCount; segIdx++) {
    // 位图从最后一个字节开始，字节内从高位到低位
    const actualIdx = segIdx + padBits
    const byteIdx = byteCount - 1 - Math.floor(actualIdx / 8)
    const bitIdx = 7 - (actualIdx % 8)

    if (byteIdx < 0 || byteIdx >= resp.length) return false
    if ((resp[byteIdx] & (1 << bitIdx)) === 0) return false
  }
  return true
}

/** 判断是否为 START_RSP 成功 */
export function isStartRspOk(resp: Uint8Array): boolean {
  return resp.length >= 2 && resp[0] === CtrlType.START_RSP && resp[1] === 0x00
}

/** 判断是否为 INTEGRITY_RSP 成功 */
export function isIntegrityRspOk(resp: Uint8Array): boolean {
  return resp.length >= 2 && resp[0] === CtrlType.INTEGRITY_RSP && resp[1] === 0x00
}

// ====== 工具函数 ======

/** 字节转十六进制字符串（委托 common/utils/format） */
export function bytesToHex(input: ArrayBuffer, separator = ''): string {
  return arrayBufferToHex(input, separator)
}

/** 构建 FINISH 标志位（14 字节 flags 字段） */
export function buildFinishFlags(firmwareSize: number, autoReboot: boolean): number {
  const rebootFlag = autoReboot ? 0x02 : 0
  return (((firmwareSize << 8) >>> 0) | 0x01 | rebootFlag) >>> 0
}

/**
 * 计算 SHA-256 摘要（纯 JS 实现，FIPS 180-4）
 * @param data - 输入数据
 * @returns 32 字节哈希值
 */
export function sha256sum(data: ArrayBuffer): Uint8Array {
  // SHA-256 初始哈希值（前 8 个素数平方根的小数部分）
  const H: number[] = [
    0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A,
    0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19,
  ]

  // SHA-256 轮常量（前 64 个素数立方根的小数部分）
  const K: number[] = [
    0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5,
    0x3956C25B, 0x59F111F1, 0x923F82A4, 0xAB1C5ED5,
    0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3,
    0x72BE5D74, 0x80DEB1FE, 0x9BDC06A7, 0xC19BF174,
    0xE49B69C1, 0xEFBE4786, 0x0FC19DC6, 0x240CA1CC,
    0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA,
    0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7,
    0xC6E00BF3, 0xD5A79147, 0x06CA6351, 0x14292967,
    0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13,
    0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85,
    0xA2BFE8A1, 0xA81A664B, 0xC24B8B70, 0xC76C51A3,
    0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070,
    0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5,
    0x391C0CB3, 0x4ED8AA4A, 0x5B9CCA4F, 0x682E6FF3,
    0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208,
    0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2,
  ]

  // 将输入转为字节数组
  const msg = data instanceof ArrayBuffer
    ? new Uint8Array(data)
    : new Uint8Array(data)

  // ---- 预处理：填充 ----
  const msgBitLen = msg.length * 8
  const padLen = (() => {
    // 需要填充到 (msgLen + 1 + 8) 是 64 的倍数
    // k = 512 - 64 - msgBitLen - 1 (mod 512)，取正
    let k = (448 - msgBitLen - 1) % 512
    if (k < 0) k += 512
    return (k + 1) / 8 // +1 是 0x80 字节
  })()
  const totalLen = msg.length + padLen + 8 // 8 字节长度
  const padded = new Uint8Array(totalLen)
  padded.set(msg)
  padded[msg.length] = 0x80 // 追加 1 位 + 零填充

  // 追加 64 位长度（大端序）
  const hi = Math.floor(msgBitLen / 0x100000000)
  const lo = msgBitLen >>> 0
  const lenOff = totalLen - 8
  padded[lenOff]     = (hi >>> 24) & 0xFF
  padded[lenOff + 1] = (hi >>> 16) & 0xFF
  padded[lenOff + 2] = (hi >>> 8) & 0xFF
  padded[lenOff + 3] = hi & 0xFF
  padded[lenOff + 4] = (lo >>> 24) & 0xFF
  padded[lenOff + 5] = (lo >>> 16) & 0xFF
  padded[lenOff + 6] = (lo >>> 8) & 0xFF
  padded[lenOff + 7] = lo & 0xFF

  // ---- 处理每个 512 位（64 字节）块 ----
  const h = H.slice()
  const W = new Uint32Array(64)

  for (let block = 0; block < totalLen; block += 64) {
    // 准备消息调度
    for (let t = 0; t < 16; t++) {
      const off = block + t * 4
      W[t] = (padded[off] << 24) | (padded[off + 1] << 16) |
             (padded[off + 2] << 8) | padded[off + 3]
    }
    for (let t = 16; t < 64; t++) {
      const s0 = (rotr(W[t - 15], 7) ^ rotr(W[t - 15], 18) ^ (W[t - 15] >>> 3))
      const s1 = (rotr(W[t - 2], 17) ^ rotr(W[t - 2], 19) ^ (W[t - 2] >>> 10))
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0
    }

    // 初始化工作变量
    let [a, b, c, d, e, f, g, hh] = h

    // 64 轮压缩
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const temp1 = (hh + S1 + ch + K[t] + W[t]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0

      hh = g; g = f; f = e; e = (d + temp1) >>> 0
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0
    }

    // 更新哈希值
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0
    h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0
    h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0
  }

  // 输出 32 字节（大端序）
  const result = new Uint8Array(32)
  for (let i = 0; i < 8; i++) {
    result[i * 4]     = (h[i] >>> 24) & 0xFF
    result[i * 4 + 1] = (h[i] >>> 16) & 0xFF
    result[i * 4 + 2] = (h[i] >>> 8) & 0xFF
    result[i * 4 + 3] = h[i] & 0xFF
  }
  return result
}

/** 32 位循环右移 */
function rotr(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0
}
