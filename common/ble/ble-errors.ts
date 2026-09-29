/**
 * @file ble-errors.ts
 * @brief BLE 错误码 → 中文消息映射
 * @date 2026-06-30
 */

const BLE_ERROR_MESSAGES: Record<number, string> = {
  10000: '蓝牙未初始化，请退出小程序重新打开',
  10001: '手机蓝牙未开启，请在系统设置中打开蓝牙后重试',
  10002: '未找到指定设备，请确认设备已开机且在附近（10米内）',
  10003: '连接失败，请确认设备未被其他手机连接，靠近后重试',
  10004: '未找到对应服务，该设备可能不是目标设备或固件版本不匹配',
  10005: '未找到对应特征值，请确认设备固件已启用该功能',
  10006: '设备已断开，请检查设备是否断电或超出连接范围',
  10007: '该特征值不支持此操作，请检查特征值属性',
  10008: '手机蓝牙模块异常，请尝试重启手机蓝牙。如在进行 OTA 升级，可尝试降低 MTU 值',
  10009: '当前系统版本过低，BLE 需要 Android 4.3 或 iOS 6.0 以上',
  10012: '连接超时，请靠近设备并确认设备处于可连接模式',
  10013: '设备信息异常，请重新扫描',
}

/** 将微信 BLE 错误码转为可操作的中文消息 */
function parseBleError(res: WechatMiniprogram.BluetoothError): string {
  const msg = BLE_ERROR_MESSAGES[res.errCode] ?? (res.errMsg || '蓝牙操作异常，请重启蓝牙或小程序后重试')
  return `[${res.errCode}] ${msg}`
}

/** 带数值错误码的 BLE 异常类 */
export class BleError extends Error {
  code: number
  constructor(code: number, message: string) {
    super(`[${code}] ${message}`)
    this.name = 'BleError'
    this.code = code
  }
}

/** 创建一个携带数值错误码的 BleError 对象 */
function createBleError(res: WechatMiniprogram.BluetoothError): BleError {
  return new BleError(
    res.errCode,
    BLE_ERROR_MESSAGES[res.errCode] ?? (res.errMsg || '蓝牙操作异常，请重启蓝牙或小程序后重试'),
  )
}

/** 检查错误码是否为"设备已断开"（仅用于连接状态判断） */
function isDisconnectedError(errCode: number): boolean {
  return errCode === 10006
}

export { parseBleError, createBleError, isDisconnectedError }
