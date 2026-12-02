/**
 * @file gkvu-protocol.ts
 * @brief GKVU 蓝牙协议 — 智能戒指 Key-Value 二进制帧构建/解析
 * @date 2026-06-30
 */

/** 协议常量 */
export const PROTOCOL = {
  SERVICE_UUID: 'FEC0',

  APP_READ_REQUEST: 'FEC1',
  DEVICE_KV_DATA: 'FEC2',
  DEVICE_READ_REQUEST: 'FEC3',
  APP_KV_DATA: 'FEC4',

  // Key 定义 (2字节)
  K_ECHO: 0x0000,
  K_STEP_COUNT: 0x0100,
  K_PPG_STATE: 0x0200,
  K_PPG_MODE: 0x0201,
  K_PPG_TIMEOUT: 0x0202,
  K_PPG_RESULT_HR: 0x0203,
  K_PPG_RESULT_SPO2: 0x0204,
  K_PPG_RESULT_HRV: 0x0205,
  K_BATTERY: 0x0006,
  K_FIND_DEVICE: 0x0007,
  K_SHUTTER: 0x0008,
  K_POWER_OFF: 0x0009,
} as const

/** GKVU 解析结果 */
export interface KVFrame {
  key: number
  value: number[]
  echo?: string
  steps?: number
  heartRate?: number
  spo2?: number
  hrv?: number
  battery?: number
  /** PPG 开关状态：1 = 正在测量，0 = 已停止 */
  ppgState?: number
}

/**
 * 构建 GKVU 指令帧
 * 格式: Key(2字节, 小端序) + Len(1字节) + Value(N字节)
 */
export function buildKVCommand(key: number, value: number[]): ArrayBuffer {
  const keyLow = key & 0xFF
  const keyHigh = (key >> 8) & 0xFF
  const len = value.length

  const frame = new Uint8Array(3 + len)
  frame[0] = keyLow
  frame[1] = keyHigh
  frame[2] = len
  for (let i = 0; i < len; i++) {
    frame[3 + i] = value[i]
  }
  return frame.buffer
}

/** 开启/关闭 PPG 传感器 */
export function buildPPGStateCommand(enable: boolean): ArrayBuffer {
  return buildKVCommand(PROTOCOL.K_PPG_STATE, [enable ? 0x01 : 0x00])
}

/** 设置 PPG 模式 (0=心率, 1=血氧, 2=HRV) */
export function buildPPGModeCommand(mode: number): ArrayBuffer {
  return buildKVCommand(PROTOCOL.K_PPG_MODE, [mode])
}

/** 读取步数 */
export function buildReadStepCommand(): ArrayBuffer {
  return buildKVCommand(PROTOCOL.K_STEP_COUNT, [])
}

/** ECHO 测试指令 */
export function buildEchoCommand(data: string): ArrayBuffer {
  const value: number[] = []
  for (let i = 0; i < data.length; i++) {
    value.push(data.charCodeAt(i))
  }
  return buildKVCommand(PROTOCOL.K_ECHO, value)
}

/** 寻找设备 */
export function buildFindDeviceCommand(): ArrayBuffer {
  return buildKVCommand(PROTOCOL.K_FIND_DEVICE, [0x01])
}

/** 拍照快门 */
export function buildShutterCommand(): ArrayBuffer {
  return buildKVCommand(PROTOCOL.K_SHUTTER, [0x01])
}

/** 关机指令 */
export function buildPowerOffCommand(): ArrayBuffer {
  return buildKVCommand(PROTOCOL.K_POWER_OFF, [0x01])
}

/**
 * 切换 PPG 模式 (带互斥逻辑: 先关闭 → 延时 → 设置模式 → 开启)
 * 返回关闭 PPG 的指令，后续通过回调发送模式 + 开启指令
 */
export function switchPPGMode(newMode: number, callback: (cmd: ArrayBuffer) => void): ArrayBuffer {
  // 1. 先关闭 PPG
  const closeCmd = buildPPGStateCommand(false)

  // 2. 延时 50ms 后设置新模式
  setTimeout(() => {
    callback(buildPPGModeCommand(newMode))

    // 3. 再延时 50ms 后开启
    setTimeout(() => {
      callback(buildPPGStateCommand(true))
    }, 50)
  }, 50)

  return closeCmd
}

/**
 * 解析 GKVU 数据帧
 */
export function parseKVFrame(buffer: ArrayBuffer): KVFrame | null {
  const data = new Uint8Array(buffer)

  if (data.length < 3) {
    console.error('[GKVU] 数据帧长度不足，需要至少3字节')
    return null
  }

  // 解析 Key (小端序)
  const key = data[0] | (data[1] << 8)
  const len = data[2]

  // 边界检查：data 必须包含完整的 key(2) + len(1) + value(len)
  if (data.length < 3 + len) {
    console.error(`[GKVU] 数据帧截断: 期望 ${3 + len} 字节，实际 ${data.length} 字节`)
    return null
  }

  const value = Array.from(data.slice(3, 3 + len))

  const result: KVFrame = { key, value }

  switch (key) {
    case PROTOCOL.K_ECHO:
      result.echo = String.fromCharCode(...value)
      break

    case PROTOCOL.K_STEP_COUNT:
      if (value.length < 4) {
        console.error(`[GKVU] 步数数据长度不足: ${value.length}`)
        return null
      }
      result.steps = value[0] | (value[1] << 8) | (value[2] << 16) | (value[3] << 24)
      console.log(`[GKVU] 步数: ${result.steps}`)
      break

    case PROTOCOL.K_PPG_RESULT_HR:
      if (value.length < 1) return null
      result.heartRate = value[0]
      console.log(`[GKVU] 心率: ${result.heartRate} BPM`)
      break

    case PROTOCOL.K_PPG_RESULT_SPO2:
      if (value.length < 1) return null
      result.spo2 = value[0]
      console.log(`[GKVU] 血氧: ${result.spo2}%`)
      break

    case PROTOCOL.K_PPG_RESULT_HRV:
      if (value.length < 1) return null
      result.hrv = value[0]
      console.log(`[GKVU] HRV: ${result.hrv}`)
      break

    case PROTOCOL.K_BATTERY:
      if (value.length < 1) return null
      result.battery = value[0]
      break

    case PROTOCOL.K_PPG_STATE:
      // 设备回报测量状态（APP 命令的确认，以及超时/脱手自动停止）
      if (value.length < 1) return null
      result.ppgState = value[0]
      break
  }

  return result
}

/** ArrayBuffer → 十六进制字符串 */
export function bufferToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map(b => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ')
}
