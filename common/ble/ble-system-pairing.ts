/**
 * @file ble-system-pairing.ts
 * @brief Platform-aware observation of the phone OS BLE bond state.
 *
 * The generic BLE flow is OS-managed. wx.makeBluetoothPair is intentionally
 * not called here: WeChat documents it for Android PIN-based pairing and
 * requires a Base64 PIN. It is not a generic Just Works / Passkey trigger.
 */

export type BleSystemBondingStatus =
  | 'unknown'
  | 'paired'
  | 'not-paired'
  | 'unsupported'
  | 'query-failed'

export interface BleSystemBondingResult {
  status: BleSystemBondingStatus
  message: string
  rawMessage?: string
}

interface BluetoothPairQueryResponse {
  errMsg?: string
  isPaired?: boolean
  paired?: boolean
}

interface BluetoothPairQueryError {
  errMsg?: string
  message?: string
  errCode?: number
}

export function classifySystemBondingQuery(
  platform: string,
  outcome: 'success' | 'fail',
  response?: BluetoothPairQueryResponse | BluetoothPairQueryError,
): BleSystemBondingResult {
  if (platform !== 'android') {
    return {
      status: 'unsupported',
      message: platform === 'ios'
        ? 'iOS 由 CoreBluetooth 和手机系统管理配对；微信小程序不提供系统 Bonding 查询接口。'
        : '当前运行平台不支持查询系统 BLE Bonding 状态。',
    }
  }

  const result = response as BluetoothPairQueryResponse | undefined
  if (outcome === 'success') {
    if (typeof result?.isPaired === 'boolean') {
      return result.isPaired
        ? { status: 'paired', message: 'Android 系统确认：该设备已配对。', rawMessage: result.errMsg }
        : { status: 'not-paired', message: 'Android 系统确认：该设备尚未配对。', rawMessage: result.errMsg }
    }
    if (typeof result?.paired === 'boolean') {
      return result.paired
        ? { status: 'paired', message: 'Android 系统确认：该设备已配对。', rawMessage: result.errMsg }
        : { status: 'not-paired', message: 'Android 系统确认：该设备尚未配对。', rawMessage: result.errMsg }
    }

    // The current miniprogram-api-typings declares only GeneralCallbackResult
    // for this API. A successful isBluetoothDevicePaired query is therefore
    // treated as positive; the callback does not expose a typed boolean field.
    return {
      status: 'paired',
      message: 'Android 系统配对状态查询成功：设备已配对。',
      rawMessage: result?.errMsg,
    }
  }

  const error = response as BluetoothPairQueryError | undefined
  const rawMessage = error?.errMsg || error?.message || ''
  if (/not[\s_-]*paired|unpaired|not[\s_-]*bonded|bond[\s_-]*state.*none/i.test(rawMessage)) {
    return {
      status: 'not-paired',
      message: 'Android 系统确认：该设备尚未配对。',
      rawMessage,
    }
  }

  return {
    status: 'query-failed',
    message: 'Android 系统配对状态查询失败，不能据此判断设备未配对。' +
      (rawMessage ? '原因：' + rawMessage : ''),
    rawMessage,
  }
}

/**
 * Query the OS bond database where WeChat exposes the API (Android only).
 * iOS deliberately remains system-managed and returns unsupported.
 */
export function queryBleSystemBonding(deviceId: string): Promise<BleSystemBondingResult> {
  if (!deviceId) {
    return Promise.resolve({
      status: 'query-failed',
      message: '缺少 BLE deviceId，无法查询系统配对状态。',
    })
  }

  let platform: string
  try {
    platform = wx.getSystemInfoSync().platform
  } catch (error) {
    return Promise.resolve({
      status: 'query-failed',
      message: '无法读取当前手机平台信息，未执行系统配对查询。',
      rawMessage: error instanceof Error ? error.message : String(error),
    })
  }
  if (platform !== 'android') return Promise.resolve(classifySystemBondingQuery(platform, 'fail'))

  if (typeof wx.isBluetoothDevicePaired !== 'function') {
    return Promise.resolve({
      status: 'unsupported',
      message: '当前微信客户端未提供系统 BLE 配对状态查询接口。',
    })
  }

  return new Promise(resolve => {
    let settled = false
    const finish = (result: BleSystemBondingResult) => {
      if (settled) return
      settled = true
      resolve(result)
    }

    try {
      wx.isBluetoothDevicePaired({
        deviceId,
        success: response => finish(classifySystemBondingQuery('android', 'success', response)),
        fail: error => finish(classifySystemBondingQuery('android', 'fail', error)),
      })
    } catch (error) {
      finish(classifySystemBondingQuery('android', 'fail', {
        message: error instanceof Error ? error.message : String(error),
      }))
    }
  })
}
