/**
 * @file tpms-parser.ts
 * @brief YQ/飞阳胎压传感器 (YQ-BLETY / FY-BLETY) 数据解析器
 * @date 2026-08-15
 *
 * 依据真实固件工程 tire_pressure_fy 的协议实现（docs/TPMS_Protocol.md v1.2 +
 * APP/modules/tpms_report.c）：
 *
 * 1. 广播仅用于识别设备：完整名称 `(YQ|FY)-BLETY` + MAC 后 4 字节十进制 6 位数字；
 *    ServiceData（AD 0x16，UUID 0x180A）= MAC(6B) + 轮号(1B) + 车辆类型(1B)。
 *    广播中不含胎压数据，数据需连接后经 GATT Notify 获取。
 *
 * 2. 数据帧 AA12（连接后订阅 FFA0 服务 / FFA2 特征收到的 12 字节 Notify）：
 *
 *    偏移  0     1        2    3    4     5    6     7    8     9    10    11
 *         AA   num   ── pressure ──  ── temp ──  ── calib ──  ── volt ──  sum
 *
 *    - header: 固定 0xAA
 *    - num: 轮胎编号（0x01 前轮 / 0x02 后轮 / 0x03 右后(三轮)·左后(四轮) / 0x04 右后(四轮)）
 *    - pressure: 24bit 大端原始值（有符号补码）
 *    - temperature: 16bit 大端原始值（有符号）
 *    - temp_calib: LWP5X 传感器 0x20/0x21 校准寄存器实读值（每颗芯片固定）
 *    - voltage: 电池电压，单位 0.1mV（0x7416 = 2971.8mV）
 *    - sum: 偏移 1~10 累加和取低 8 位
 *
 * 3. 物理量换算（传感器 LWP5XXXM，量程 Px=1400kPa）：
 *    - 绝压 kPa = pressure_raw(有符号) / 2^21 × 1400；表压 = 绝压 - 101.325
 *    - 温度 ℃ = (InterT - EOFF) / 2^shiftN + 25（EOFF/shiftN 由 calib 字节换算）
 *    - 电压 mV = raw / 10
 */

/** TPMS AA12 帧解析结果 */
export interface TPMSResult {
  frameHex: string
  /** 轮胎编号（来自帧内 num 字节） */
  wheelNum: number
  /** 轮位文案 */
  wheelLabel: string
  sumValid: boolean
  pressureRaw: number
  /** 绝压 kPa */
  pressureKpa: number
  /** 表压 bar（日常胎压显示，可能为负=低于大气压） */
  pressureBar: number
  /** 表压 psi */
  pressurePsi: number
  temperatureRaw: number
  temperatureC: number
  /** LWP5X 校准寄存器原始值（0x20/0x21） */
  tempCalib: number
  /** 电池电压 mV */
  voltageMv: number
  isValid: boolean
  errorMsg: string | null
}

/** 广播 ServiceData 解析结果（用于扫描识别） */
export interface TPMSServiceInfo {
  mac: string
  wheelNum: number
  /** 车辆类型：1=二轮 2=三轮 3=四轮（飞阳规格 v2） */
  vehicleType: number
}

/** 阈值配置 */
export interface PressureThresholds {
  low: number
  high: number
  lowNormal: number
  highNormal: number
}

export interface TemperatureThresholds {
  low: number
  high: number
  warm: number
}

/** 状态检查结果 */
export interface StatusCheck {
  pressure: {
    status: 'atmospheric' | 'low' | 'high' | 'high_normal' | 'low_normal' | 'normal'
    level: number
    message: string
  }
  temperature: {
    status: 'error' | 'hot' | 'warm' | 'normal'
    level: number
    message: string
  }
}

function createEmptyResult(): TPMSResult {
  return {
    frameHex: '',
    wheelNum: 0,
    wheelLabel: '--',
    sumValid: false,
    pressureRaw: 0, pressureKpa: 0, pressureBar: 0, pressurePsi: 0,
    temperatureRaw: 0, temperatureC: 0, tempCalib: 0,
    voltageMv: 0,
    isValid: false,
    errorMsg: null,
  }
}

const WHEEL_LABELS: Record<number, string> = {
  1: '前轮',
  2: '后轮',
  3: '左后轮',
  4: '右后轮',
}

/** 车辆类型文案（飞阳规格 v2：ServiceData 第 9 字节） */
export const VEHICLE_LABELS: Record<number, string> = {
  0: '未知车型',
  1: '二轮车',
  2: '三轮车',
  3: '四轮车',
}

/** 车辆类型转文案（未知值安全降级） */
export function vehicleTypeLabel(type: number): string {
  return VEHICLE_LABELS[type] || `车型${type}`
}

/** 轮位转文案 */
export function wheelNumLabel(num: number): string {
  return WHEEL_LABELS[num] || (num ? `轮位${num}` : '--')
}

/**
 * 胎压数据解析器（AA12 协议）
 */
export class TPMSParser {
  /** 标准大气压 (kPa)，用于绝压→表压换算 */
  readonly ATMOSPHERIC_KPA = 101.325
  /** 传感器量程系数 Px（LWP51400M = 1400kPa） */
  readonly PRESSURE_FULL_SCALE_KPA = 1400
  /** 温度换算中温参考点 (℃) */
  readonly REFERENCE_TEMPERATURE = 25.0
  /** 帧头 */
  readonly FRAME_HEADER = 0xAA
  /** 帧总长 */
  readonly FRAME_LEN = 12

  /**
   * 解析 AA12 数据帧（来自 FFA2 Notify 或读取）
   * @param frameData - 12 字节帧数据
   */
  parse(frameData: ArrayBuffer | number[] | string): TPMSResult {
    const result = createEmptyResult()

    try {
      let frame: Uint8Array

      if (frameData instanceof ArrayBuffer) {
        frame = new Uint8Array(frameData)
      } else if (Array.isArray(frameData)) {
        frame = new Uint8Array(frameData)
      } else if (typeof frameData === 'string') {
        frame = this.hexToBytes(frameData)
      } else {
        result.errorMsg = '不支持的数据格式'
        return result
      }

      if (frame.length !== this.FRAME_LEN) {
        result.errorMsg = `帧长度不正确: ${frame.length} (需要${this.FRAME_LEN}字节)`
        return result
      }

      result.frameHex = this.bytesToHex(frame)

      // 1. 帧头校验
      if (frame[0] !== this.FRAME_HEADER) {
        result.errorMsg = `帧头错误: 0x${frame[0].toString(16).toUpperCase()}`
        return result
      }

      // 2. 累加和校验（偏移 1~10，不含帧头和校验字节）
      result.sumValid = this.verifySum(frame)
      if (!result.sumValid) {
        result.errorMsg = '累加和校验失败'
        return result
      }

      // 3. 轮胎编号
      result.wheelNum = frame[1]
      result.wheelLabel = wheelNumLabel(frame[1])

      // 4. 压力（Byte[2-4]，24bit 大端补码）
      Object.assign(result, this.parsePressure(frame))

      // 5. 温度（Byte[5-6] 原始值 + Byte[7-8] 校准值）
      Object.assign(result, this.parseTemperature(frame))

      // 6. 电池电压（Byte[9-10]，单位 0.1mV）
      result.voltageMv = Math.round((((frame[9] << 8) | frame[10]) / 10.0) * 10) / 10

      result.isValid = true
      console.log(
        `[TPMS] ${result.frameHex} | 轮位${result.wheelNum} | ` +
        `${result.pressureBar.toFixed(3)} bar | ${result.temperatureC} °C | ${result.voltageMv} mV`
      )
    } catch (e: any) {
      result.errorMsg = `解析异常: ${e.message}`
      console.error('[TPMS] 解析异常:', e)
    }

    return result
  }

  /**
   * 从微信扫描结果中解析飞阳 ServiceData（UUID 0x180A）
   *
   * payload 结构：MAC(6B) + 轮号(1B) + 车辆类型(1B)
   * 依次尝试两个数据源（很多机型不回传 serviceData 对象，
   * 但原始 advertisData 字节里能按 AD 结构找到 0x16 段）：
   * 1. device.serviceData 对象（key 为 UUID）
   * 2. device.advertisData 原始字节逐 AD 结构遍历（type=0x16，UUID=0x180A）
   * 都取不到返回 null。
   */
  parseServiceData(serviceData: Record<string, ArrayBuffer> | undefined | null,
                   advertisData?: ArrayBuffer | null): TPMSServiceInfo | null {
    // 数据源 1：serviceData 对象（key 可能是完整 128 位 UUID 或 16 位短码）
    if (serviceData) {
      const keys = Object.keys(serviceData)
      const key = keys.find(k => {
        const clean = k.toLowerCase().replace(/-/g, '')
        if (clean.length === 4) return clean === '180a'
        // 标准 128 位 UUID 的 16 位短码在并头：0000xxxx-0000-1000-8000-00805f9b34fb
        return clean.length === 32 && clean.slice(4, 8) === '180a'
      })
      if (key) {
        const payload = new Uint8Array(serviceData[key])
        const info = this.decodeServicePayload(payload)
        if (info) return info
      }
    }

    // 数据源 2：advertisData 原始字节，按 AD 结构（len + type + data）遍历
    if (advertisData && advertisData.byteLength > 2) {
      const ad = new Uint8Array(advertisData)
      let i = 0
      while (i + 1 < ad.length) {
        const len = ad[i]
        if (len === 0 || i + 1 + len > ad.length) break
        const type = ad[i + 1]
        // Service Data (16-bit UUID)：UUID 小端 0A 18 + payload
        if (type === 0x16 && len >= 3 && ad[i + 2] === 0x0A && ad[i + 3] === 0x18) {
          const payload = ad.slice(i + 4, i + 1 + len)
          const info = this.decodeServicePayload(payload)
          if (info) return info
        }
        i += 1 + len
      }
    }

    return null
  }

  /** 解码 ServiceData payload：MAC(6B) + 轮号(1B) + 车型(1B) */
  private decodeServicePayload(payload: Uint8Array): TPMSServiceInfo | null {
    if (payload.length < 8) return null
    return {
      mac: this.formatMac(Array.from(payload.slice(0, 6))),
      wheelNum: payload[6],
      vehicleType: payload[7],
    }
  }

  /**
   * 检查数据是否在正常范围内
   */
  checkStatus(result: TPMSResult, customThresholds?: {
    pressure?: Partial<PressureThresholds>
    temperature?: Partial<TemperatureThresholds>
  }): StatusCheck {
    const defaultThresholds = {
      pressure: { low: 1.6, high: 3.0, lowNormal: 1.8, highNormal: 2.5 },
      temperature: { low: -40, high: 85, warm: 70 },
    }

    const thresholds = {
      pressure: { ...defaultThresholds.pressure, ...customThresholds?.pressure },
      temperature: { ...defaultThresholds.temperature, ...customThresholds?.temperature },
    }

    const checks: StatusCheck = {
      pressure: { status: 'normal', level: 0, message: '正常' },
      temperature: { status: 'normal', level: 0, message: '正常' },
    }

    // 胎压检查（bar，表压）
    if (result.pressureBar < 0) {
      checks.pressure = { status: 'atmospheric', level: 0, message: '未充气' }
    } else if (result.pressureBar < thresholds.pressure.low) {
      checks.pressure = { status: 'low', level: 2, message: '低压警告' }
    } else if (result.pressureBar > thresholds.pressure.high) {
      checks.pressure = { status: 'high', level: 2, message: '高压警告' }
    } else if (result.pressureBar > thresholds.pressure.highNormal) {
      checks.pressure = { status: 'high_normal', level: 1, message: '偏高' }
    } else if (result.pressureBar < thresholds.pressure.lowNormal) {
      checks.pressure = { status: 'low_normal', level: 1, message: '偏低' }
    }

    // 温度检查
    if (result.temperatureC < thresholds.temperature.low) {
      checks.temperature = { status: 'error', level: 2, message: '温度异常低' }
    } else if (result.temperatureC > thresholds.temperature.high) {
      checks.temperature = { status: 'hot', level: 2, message: '温度过高' }
    } else if (result.temperatureC > thresholds.temperature.warm) {
      checks.temperature = { status: 'warm', level: 1, message: '温度偏高' }
    }

    return checks
  }

  // ====== 私有方法 ======

  /** 累加和校验：偏移 1~(LEN-2) 求和取低 8 位 == 末字节 */
  private verifySum(frame: Uint8Array): boolean {
    let sum = 0
    for (let i = 1; i < this.FRAME_LEN - 1; i++) {
      sum += frame[i]
    }
    return (sum & 0xFF) === frame[this.FRAME_LEN - 1]
  }

  private parsePressure(frame: Uint8Array) {
    let pRaw = (frame[2] << 16) | (frame[3] << 8) | frame[4]
    // 24bit 补码
    if (pRaw >= 0x800000) pRaw -= 0x1000000

    // 绝压 kPa = raw / 2^21 × Px
    const absKpa = (pRaw / 2097152.0) * this.PRESSURE_FULL_SCALE_KPA
    const gaugeKpa = absKpa - this.ATMOSPHERIC_KPA
    const barGauge = gaugeKpa / 100.0
    const psiGauge = gaugeKpa * 0.145038

    return {
      pressureRaw: pRaw,
      pressureKpa: Math.round(absKpa * 100) / 100,
      pressureBar: Math.round(barGauge * 1000) / 1000,
      pressurePsi: Math.round(psiGauge * 10) / 10,
    }
  }

  private parseTemperature(frame: Uint8Array) {
    const tRaw = (frame[5] << 8) | frame[6]
    const interT = tRaw > 32767 ? tRaw - 65536 : tRaw

    // calib 两字节 = LWP5X 寄存器 0x20 / 0x21 实读值
    const calibH = frame[7]
    const calibL = frame[8]

    const oe = calibH & 0x7F
    let eoff: number
    if (oe === 0x0C) eoff = 4096
    else if (oe === 0x0D) eoff = 8192
    else if (oe === 0x0E) eoff = 16384
    else eoff = 0
    if (calibH & 0x80) eoff = -eoff

    const shiftN = calibL / 10.0
    const finalT = (interT - eoff) / Math.pow(2, shiftN) + this.REFERENCE_TEMPERATURE

    return {
      temperatureRaw: tRaw,
      tempCalib: (calibH << 8) | calibL,
      temperatureC: Math.round(finalT * 10) / 10,
    }
  }

  private hexToBytes(hex: string): Uint8Array {
    const clean = hex.replace(/[\s:]/g, '')
    const bytes = new Uint8Array(clean.length / 2)
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(clean.substr(i * 2, 2), 16)
    }
    return bytes
  }

  private bytesToHex(bytes: Uint8Array): string {
    return Array.from(bytes)
      .map(b => b.toString(16).padStart(2, '0').toUpperCase())
      .join(' ')
  }

  private formatMac(bytes: number[]): string {
    return bytes.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(':')
  }
}
