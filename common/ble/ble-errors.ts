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
  /** Preserve the native platform message for BLE security diagnostics. */
  rawMessage: string
  constructor(code: number, message: string, rawMessage = '') {
    super(`[${code}] ${message}`)
    this.name = 'BleError'
    this.code = code
    this.rawMessage = rawMessage
  }
}

/** 创建一个携带数值错误码及原始平台信息的 BleError 对象 */
function createBleError(res: WechatMiniprogram.BluetoothError): BleError {
  return new BleError(
    res.errCode,
    BLE_ERROR_MESSAGES[res.errCode] ?? (res.errMsg || '蓝牙操作异常，请重启蓝牙或小程序后重试'),
    res.errMsg || '',
  )
}

/** 检查错误码是否为"设备已断开"（仅用于连接状态判断） */
function isDisconnectedError(errCode: number): boolean {
  return errCode === 10006
}

/** 微信隐私协议封禁蓝牙接口时的 errMsg 特征 */
const PRIVACY_BAN_PATTERNS = [
  /appid\s*privacy\s*api\s*banned/i,
  /api scope is not declared in the privacy agreement/i,
  /privacy permission is not authorized/i,
]

/**
 * 识别「隐私协议未声明导致接口被封禁」，返回带排查步骤的提示；其它错误返回 null
 *
 * 背景：2023-09 起，未在《用户隐私保护指引》中声明「蓝牙」的小程序，调用
 * wx.openBluetoothAdapter 会被平台直接封禁，errMsg 形如
 * "openBluetoothAdapter:fail:appidprivacy api banned"，且 errCode 为 undefined。
 * 这类错误与手机蓝牙开关、系统权限无关，只能在微信公众平台后台修复：
 * 设置 → 服务内容声明 → 用户隐私保护指引 → 勾选「蓝牙」并提交。
 * 注意开发版/体验版通常不校验，正式版最严格，容易表现为「真机正常、线上失败」。
 */
function parsePrivacyBanHint(errMsg: string): string | null {
  const text = errMsg || ''
  if (!PRIVACY_BAN_PATTERNS.some(pattern => pattern.test(text))) return null
  return '小程序未在《用户隐私保护指引》中声明「蓝牙」，微信已封禁蓝牙接口。'
    + '请到微信公众平台 → 设置 → 服务内容声明 → 用户隐私保护指引，勾选「蓝牙」并提交，'
    + '审核通过后重新进入小程序（开发版/体验版不校验，正式版才生效）。'
}

export { parseBleError, createBleError, isDisconnectedError, parsePrivacyBanHint }
