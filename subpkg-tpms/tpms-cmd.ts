/**
 * @file subpkg-tpms/tpms-cmd.ts
 * @brief TPMS 产线配置命令（A5 帧）组包与应答解析 — 与固件 ble_cmd.c 对齐
 * @date 2026-09-03
 *
 * 帧格式（协议见固件 docs/TPMS_Protocol.md v1.6 §9）：
 *
 *   偏移:  0     1     2     3...     3+LEN
 *        0xA5  CMD   LEN   PAYLOAD   SUM
 *
 * - SUM：字节 1 ~ (2+LEN) 逐字节异或
 * - 命令：0x10 写轮胎(编号+类型) / 0x11 读轮胎 / 0x12 写上报周期(2B大端) / 0x13 读上报周期
 * - 应答 CMD 与请求一致；结果码 0=成功 1=参数超范围 2=Flash写失败
 * - 应答经 FFA2 Notify 返回，与 AA12 数据帧按首字节 0xA5/0xAA 区分
 */

export const TPMS_CMD_HEADER = 0xa5

/** 命令码 */
export const TPMS_CMD = {
  WRITE_TIRE: 0x10,
  READ_TIRE: 0x11,
  WRITE_PERIOD: 0x12,
  READ_PERIOD: 0x13,
} as const

/** 应答结果码 */
export const TPMS_CMD_RESULT = {
  OK: 0x00,
  RANGE: 0x01,
  FLASH: 0x02,
} as const

/** 结果码文案 */
export const TPMS_RESULT_TEXT: Record<number, string> = {
  [TPMS_CMD_RESULT.OK]: '成功',
  [TPMS_CMD_RESULT.RANGE]: '参数超范围',
  [TPMS_CMD_RESULT.FLASH]: 'Flash 写失败',
}

/** A5 应答帧解析结果 */
export interface TPMSCmdResponse {
  /** 命令码（与请求一致） */
  cmd: number
  /** 载荷字节 */
  payload: number[]
  /** 校验和是否正确 */
  sumValid: boolean
}

/**
 * 组包 A5 命令帧
 * @param cmd 命令码
 * @param payload 载荷字节（默认无载荷）
 */
export function buildTpmsCmd(cmd: number, payload: number[] = []): ArrayBuffer {
  const frame = new Uint8Array(payload.length + 4)
  frame[0] = TPMS_CMD_HEADER
  frame[1] = cmd & 0xff
  frame[2] = payload.length & 0xff
  for (let i = 0; i < payload.length; i++) {
    frame[3 + i] = payload[i] & 0xff
  }
  let sum = 0
  for (let i = 1; i <= 2 + payload.length; i++) {
    sum ^= frame[i]
  }
  frame[3 + payload.length] = sum & 0xff
  return frame.buffer
}

/**
 * 解析 A5 应答帧
 * @param data FFA2 Notify/Read 收到的字节
 * @returns 非 A5 帧 / 长度不符返回 null（调用方应转交 AA12 数据帧解析）
 */
export function parseTpmsCmdResponse(
  data: ArrayBuffer | Uint8Array
): TPMSCmdResponse | null {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  if (bytes.length < 4 || bytes[0] !== TPMS_CMD_HEADER) return null
  const len = bytes[2]
  if (bytes.length !== len + 4) return null
  let sum = 0
  for (let i = 1; i <= 2 + len; i++) {
    sum ^= bytes[i]
  }
  return {
    cmd: bytes[1],
    payload: Array.from(bytes.slice(3, 3 + len)),
    sumValid: (sum & 0xff) === bytes[3 + len],
  }
}
