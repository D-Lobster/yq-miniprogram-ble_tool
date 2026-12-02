/**
 * @file subpkg-tpms/pages/control/index.ts
 * @brief TPMS 实时监测页 — GATT 连接 + FFA2 Notify 接收 AA12 数据帧 + 产线参数配置
 * @date 2026-08-15
 *
 * 真实设备数据流程（YQ-BLETY / FY-BLETY）：
 * 1. 广播不含数据 → 需 createBLEConnection 建立连接
 * 2. 发现 FFA0 服务 → 订阅 FFA2 Notify（读特征，返回/推送最近 AA12 帧）
 * 3. 订阅后固件先测一轮并发送首报 3 包（100ms 间隔），之后周期性上报
 * 4. 12 字节 AA12 帧含压力/温度/校准/电压，由 TPMSParser 换算物理量
 * 5. 产线参数：FFA1 写 A5 命令帧配置轮号/车辆类型/上报周期（首字节 0xA5，
 *    与数据帧 0xAA 区分），应答经 FFA2 Notify 返回（详见固件协议 v1.6 §9）
 */

import { BleConnector, BLEService, BleWriteType } from '../../../common/ble/ble-connector'
import {
  TPMSParser,
  TPMSResult,
  StatusCheck,
  vehicleTypeLabel,
  gaugeDisplayBar,
  tpmsNameSuffixFromMac,
} from '../../tpms-parser'
import {
  findBoundByMac,
  getBoundDevices,
  isPlaceholderDeviceId,
  normalizeMac,
  upsertBoundDevice,
} from '../../tpms-bind'
import { ScanSession, ScanSessionState } from '../../../common/framework/scan-session'
import { ScanDevice } from '../../../common/ble/ble-scanner'
import {
  buildTpmsCmd,
  parseTpmsCmdResponse,
  TPMSCmdResponse,
  TPMS_CMD,
  TPMS_CMD_HEADER,
  TPMS_CMD_RESULT,
  TPMS_RESULT_TEXT,
} from '../../tpms-cmd'
import { getStorage } from '../../../common/utils/storage'
import { formatTime } from '../../../common/utils/format'
import { safeNavigateBack, relaunchHome } from '../../../common/utils/nav'

/** GATT 常量 — 与固件 user_simple_profile.h 一致 */
const GATT = {
  SERVICE_UUID: '0000ffa0-0000-1000-8000-00805f9b34fb',
  WRITE_CHAR_UUID: '0000ffa1-0000-1000-8000-00805f9b34fb',
  NOTIFY_CHAR_UUID: '0000ffa2-0000-1000-8000-00805f9b34fb',
}

/** 命令响应超时（ms）：固件连接间隔 4s（休眠模式下实测响应最长 12.1s，
 * 命令到达+应答送达各需连接事件），取 15s 覆盖 */
const CMD_TIMEOUT_MS = 15000

/** 轮号选项（值与协议一致：1 前轮 / 2 后轮 / 3·4 三四轮扩展） */
const WHEEL_OPTIONS = ['1 前轮', '2 后轮', '3 扩展轮位', '4 扩展轮位']
/** 车辆类型选项（1=二轮 2=三轮 3=四轮） */
const VEHICLE_OPTIONS = ['二轮车', '三轮车', '四轮车']

interface HistoryItem {
  time: number
  timeStr: string
  pressure: string
  temp: string
}

/** 归一化 UUID：提取 16bit 短码（'0000ffa0-...' → 'ffa0'，'FFA0' → 'ffa0'） */
function shortUuid(uuid: string): string {
  const clean = uuid.replace(/-/g, '').toLowerCase()
  if (clean.length === 4) return clean
  if (clean.length >= 8) return clean.slice(0, 8).replace(/^0000/, '')
  return clean
}

/** ServiceData 不可用时从轮号推断车型（协议轮号定义：1/2=二轮 3=三轮/四轮 4=四轮） */
function inferVehicleFromWheel(wheelNum: number): string {
  if (wheelNum === 4) return '四轮车'
  if (wheelNum === 3) return '三轮/四轮车'
  if (wheelNum === 1 || wheelNum === 2) return '二轮车'
  return ''
}

type ConnState = 'disconnected' | 'connecting' | 'connected'

const CONN_STATE_TEXT: Record<ConnState, string> = {
  disconnected: '○ 未连接',
  connecting: '◎ 连接中...',
  connected: '● 已连接',
}

Page({
  data: {
    deviceId: '',
    deviceName: '',
    mac: '',
    connState: 'disconnected' as ConnState,
    connStateText: CONN_STATE_TEXT.disconnected,

    // 胎压数据
    pressure: '--',
    pressureKpa: '--',
    pressurePsi: '--',
    temperature: '--',
    voltage: '--',
    wheelLabel: '--',
    vehicleLabel: '',
    lastUpdateStr: '',
    sinceLastReport: 0,

    // 状态
    pressureStatus: 'normal',
    tempStatus: 'normal',
    pressureText: '--',
    tempText: '--',

    // 历史
    historyData: [] as HistoryItem[],

    // 告警
    alarmVisible: false,
    alarmMessage: '',

    // 产线参数配置面板
    cfgPanelVisible: true,
    cfgAvailable: false,
    cfgBusy: false,
    cfgStatusText: '连接设备后可读取',
    cfgWheelIndex: 0,
    cfgWheelOptions: WHEEL_OPTIONS,
    cfgTypeIndex: 0,
    cfgTypeOptions: VEHICLE_OPTIONS,
    cfgPeriodInput: '60',
    cfgCurTireText: '--',
    cfgCurPeriodText: '--',
  },

  connector: null as BleConnector | null,
  parser: new TPMSParser(),
  /** 订阅的特征句柄 */
  serviceId: '',
  notifyCharId: '',
  /** FFA1 写特征句柄（产线参数命令），设备未提供时为空 */
  writeCharId: '',
  /** 写类型：按特征实际属性选择（固件 FFA1 为 WRITE_WITHOUT_RESP） */
  writeType: 'write' as BleWriteType,
  /** 在途命令（同一时刻仅一条） */
  cmdPending: null as { cmd: number; resolve: (r: TPMSCmdResponse) => void; reject: (e: Error) => void } | null,
  cmdTimer: 0,
  /** 上报计时器（距上次上报秒数） */
  reportTimer: 0,
  /** 自动重连延迟 */
  reconnectTimer: 0,
  reconnectAttempts: 0,
  /** 按 MAC 定位设备时用的扫描会话（二维码绑定后首次连接） */
  resolveSession: null as ScanSession | null,
  resolvingDeviceId: false,
  finishResolve: null as (() => void) | null,
  /** 页面销毁标记，防止异步回调 setData */
  destroyed: false,
  alarmAutoHideTimer: 0,
  lastAlarmTime: 0,
  alarmCooldown: 60000,

  onLoad(options: Record<string, string>) {
    const deviceId = options.deviceId || ''
    const macParam = options.mac || ''
    const record = getBoundDevices().find(d => d.deviceId === deviceId) || findBoundByMac(macParam)

    if (!record) {
      wx.showToast({ title: '设备信息不存在，请重新绑定', icon: 'none' })
      // 分享深链冷启动时页面栈只有一页，safeNavigateBack 内部会兜底回首页
      setTimeout(() => safeNavigateBack(), 1000)
      return
    }

    this.setData({
      // 二维码绑定（iOS）时这里是 mac: 占位值，真正连接前会按 MAC 换成系统 deviceId
      deviceId: record.deviceId,
      deviceName: record.name || '胎压传感器',
      mac: record.mac || macParam,
      // 车型只在广播 ServiceData 中携带，AA12 帧不含；从绑定记录读取
      vehicleLabel: record.vehicleType ? vehicleTypeLabel(record.vehicleType) : '',
    })

    // 从扫描页绑定/列表页进入时自动连接
    if (options.autoConnect === '1') {
      this.connectDevice()
    }
  },

  onUnload() {
    this.destroyed = true
    this.clearTimers()
    this.abortResolve()
    this.releaseConnector()
    // 清理全局实时数据，防止切换工具后残留状态
    const globalData = getApp().globalData as any
    if (globalData.tpmsLiveData) {
      delete globalData.tpmsLiveData[this.data.deviceId]
    }
  },

  clearTimers() {
    if (this.reportTimer) {
      clearInterval(this.reportTimer)
      this.reportTimer = 0
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = 0
    }
    if (this.alarmAutoHideTimer) {
      clearTimeout(this.alarmAutoHideTimer)
      this.alarmAutoHideTimer = 0
    }
    this.clearCmdTimer()
  },

  clearCmdTimer() {
    if (this.cmdTimer) {
      clearTimeout(this.cmdTimer)
      this.cmdTimer = 0
    }
  },

  releaseConnector() {
    const connector = this.connector
    this.connector = null
    this.serviceId = ''
    this.notifyCharId = ''
    this.writeCharId = ''
    this.resetCmdPending('连接已断开')
    if (connector) {
      connector.disconnect().catch(() => { /* 忽略断开异常 */ })
    }
  },

  /** 连接/断开 切换 */
  async onToggleConnection() {
    if (this.data.connState === 'disconnected') {
      this.reconnectAttempts = 0
      await this.connectDevice()
    } else if (this.data.connState === 'connected') {
      await this.disconnectDevice()
    }
    // connecting 状态忽略重复点击
  },

  /** 建立 GATT 连接并订阅 FFA2 */
  async connectDevice() {
    if (this.destroyed) return
    if (this.connector?.isConnected()) return

    // 二维码绑定（iOS）还没有系统分配的 deviceId：先按 MAC/广播名扫一次找到它。
    // 用户不需要再进扫描页，点连接后小程序自己扫。
    if (this.needsDeviceIdResolve()) {
      const ok = await this.resolveDeviceId()
      if (!ok || this.destroyed) return
    }

    this.setData({ connState: 'connecting', connStateText: CONN_STATE_TEXT.connecting })

    const connector = new BleConnector()
    try {
      await connector.connect(this.data.deviceId)
    } catch (e: any) {
      console.error('[TPMS] 连接失败', e)
      if (this.destroyed) return
      this.setData({ connState: 'disconnected', connStateText: CONN_STATE_TEXT.disconnected })
      wx.showToast({ title: '连接失败，正在重试...', icon: 'none' })
      this.scheduleReconnect()
      return
    }

    if (this.destroyed) {
      connector.disconnect().catch(() => { /* ignore */ })
      return
    }

    this.connector = connector
    connector.onDisconnected(() => {
      // 意外断连：固件断开后立即恢复广播，可重试
      if (this.destroyed) return
      this.stopReportTimer()
      const hadPending = this.cmdPending !== null
      this.resetCmdPending('连接已断开')
      this.setData({ connState: 'disconnected', connStateText: CONN_STATE_TEXT.disconnected, cfgAvailable: false, cfgStatusText: '连接设备后可读取' })
      // 在途命令失败已由 saveCmd 提示过，避免双 toast
      if (!hadPending) {
        wx.showToast({ title: '连接已断开', icon: 'none' })
      }
      this.scheduleReconnect()
    })

    try {
      // 发现 FFA0 服务（兼容全 UUID / 短 UUID 两种返回格式）
      const svc = await this.findTpmsService(connector)
      if (!svc) throw new Error('设备未提供 FFA0 服务')

      // 找 FFA2 Notify 特征
      const notifyChar = svc.characteristics.find(c => shortUuid(c.uuid) === 'ffa2')
      if (!notifyChar) throw new Error('未找到 FFA2 数据特征')

      // 找 FFA1 写特征（产线参数命令；旧固件/异常设备可能缺失，仅禁用配置面板）
      const writeChar = svc.characteristics.find(c => shortUuid(c.uuid) === 'ffa1')
      this.writeCharId = writeChar ? writeChar.uuid : ''
      // 固件 FFA1 属性为 WRITE_WITHOUT_RESP，必须用无响应写，否则 wx 报属性不支持
      this.writeType = writeChar?.properties?.writeNoResponse ? 'writeNoResponse' : 'write'

      this.serviceId = svc.uuid
      this.notifyCharId = notifyChar.uuid

      // 注册数据回调（Notify + Read 都经由 onBLECharacteristicValueChange 分发）
      connector.onNotify((charId, data) => {
        if (shortUuid(charId) === 'ffa2') {
          this.onFrameReceived(data)
        }
      })

      // 订阅 Notify：固件收到 CCCD 使能后发送首报 3 包
      await connector.subscribeNotify(svc.uuid, notifyChar.uuid)

      this.setData({ connState: 'connected', connStateText: CONN_STATE_TEXT.connected })
      this.startReportTimer()
      this.setData({ cfgAvailable: !!this.writeCharId, cfgStatusText: this.writeCharId ? '正在读取当前配置...' : '设备不支持参数配置' })
      // 连接成功后自动回读当前配置，面板直接展示两条信息；占用 busy 锁防并发
      if (this.writeCharId) {
        this.setData({ cfgBusy: true })
        this.refreshConfigSilently()
      }

      // 兜底读取一次 FFA2（返回最近一帧 AA12），确保首屏有数据
      try {
        await connector.read(svc.uuid, notifyChar.uuid, 3000)
      } catch (_readErr) {
        // 读失败不影响 Notify 流程
      }
    } catch (e: any) {
      console.error('[TPMS] 订阅数据特征失败', e)
      wx.showToast({ title: e.message || '数据订阅失败', icon: 'none' })
      await this.disconnectDevice()
    }
  },

  /** 查找 FFA0 服务，兼容 Android 短 UUID 返回 */
  async findTpmsService(connector: BleConnector): Promise<BLEService | null> {
    const services = await connector.discoverAllServices()
    return services.find(s => shortUuid(s.uuid) === 'ffa0') || null
  },

  /** deviceId 是否还需要按 MAC 解析（二维码绑定且尚未扫描过） */
  needsDeviceIdResolve(): boolean {
    return !this.data.deviceId || isPlaceholderDeviceId(this.data.deviceId)
  },

  /**
   * 按 MAC 找到设备，拿到微信分配的 deviceId 并回写绑定记录
   *
   * 场景：二维码绑定后记录里只有 MAC（标签内容就是 MAC + 轮位 + 车型）。
   * iOS 不能用 MAC 建连接，必须先扫到设备拿 UUID；Android 直接就是 MAC，无需此步。
   * 匹配依据：广播 0x16/0x180A 段里的 MAC，取不到时用广播名后缀
   * （固件名 = FY-BLETY + (mac[2..5] % 1000000)）。
   * @returns 是否已拿到可用的 deviceId
   */
  resolveDeviceId(): Promise<boolean> {
    return new Promise((resolve) => {
      const mac = normalizeMac(this.data.mac)
      if (!mac) {
        wx.showToast({ title: '该设备缺少 MAC，请重新扫码绑定', icon: 'none' })
        resolve(false)
        return
      }

      this.resolvingDeviceId = true
      this.setData({ connState: 'connecting', connStateText: '◎ 正在搜索设备...' })

      const session = new ScanSession()
      this.resolveSession = session
      const suffix = tpmsNameSuffixFromMac(this.data.mac)
      let foundId = ''
      let settled = false

      const finish = (ok: boolean) => {
        if (settled) return
        settled = true
        session.destroy()
        this.resolveSession = null
        this.resolvingDeviceId = false
        if (!ok && !this.destroyed) {
          this.setData({ connState: 'disconnected', connStateText: CONN_STATE_TEXT.disconnected })
          wx.showToast({ title: '未找到该设备，请靠近后重试', icon: 'none' })
        }
        resolve(ok)
      }
      this.finishResolve = () => finish(false)

      const match = (device: ScanDevice) => {
        if (foundId) return
        const info = this.parser.parseServiceData(
          (device as ScanDevice & { serviceData?: Record<string, ArrayBuffer> }).serviceData,
          device.advertisData,
        )
        if (info && normalizeMac(info.mac) === mac) {
          foundId = device.deviceId
          return
        }
        const name = device.localName || device.name || ''
        const matched = /^(?:YQ|FY)-BLETY(\d{6})$/i.exec(name)
        if (suffix && matched && matched[1] === suffix) {
          foundId = device.deviceId
        }
      }

      session.onDeviceFound = () => {
        for (const d of session.getDevices()) match(d)
        if (!foundId) return
        // 找到即停扫，把真实 deviceId 回写记录（占位值换掉，后续连接不再扫描）
        const { device } = upsertBoundDevice({ deviceId: foundId, mac: this.data.mac })
        this.setData({ deviceId: device.deviceId, deviceName: device.name || this.data.deviceName })
        session.stop().catch(() => { /* 停止失败不影响已找到的结果 */ })
        finish(true)
      }
      session.onStateChange = (state: ScanSessionState) => {
        if (state === ScanSessionState.STOPPED) finish(false)
      }

      // 常态广播 4s（上电 60s 内 300ms），留 15s 窗口收包
      session.start({ timeout: 15, throttleMs: 300 }).catch((e: any) => {
        console.warn('[TPMS] 按 MAC 查找设备失败', e)
        finish(false)
      })
    })
  },

  /** 中止按 MAC 定位（页面销毁时调用，避免残留扫描） */
  abortResolve() {
    this.finishResolve?.()
    this.finishResolve = null
    this.resolveSession?.destroy()
    this.resolveSession = null
    this.resolvingDeviceId = false
  },

  /** 断开连接 */
  async disconnectDevice() {
    this.clearTimers()
    this.releaseConnector()
    if (!this.destroyed) {
      this.setData({ connState: 'disconnected', connStateText: CONN_STATE_TEXT.disconnected })
    }
  },

  /** 意外断连后的自动重连（最多 3 次，间隔 2s） */
  scheduleReconnect() {
    if (this.destroyed || this.reconnectAttempts >= 3) return
    this.reconnectAttempts++
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = 0
      if (!this.destroyed && this.data.connState === 'disconnected') {
        this.connectDevice()
      }
    }, 2000) as unknown as number
  },

  /** 启动上报计时（每秒刷新"距上次上报"） */
  startReportTimer() {
    if (this.reportTimer) clearInterval(this.reportTimer)
    this.setData({ sinceLastReport: 0 })
    this.reportTimer = setInterval(() => {
      if (this.destroyed) return
      this.setData({ sinceLastReport: this.data.sinceLastReport + 1 })
    }, 1000) as unknown as number
  },

  stopReportTimer() {
    if (this.reportTimer) {
      clearInterval(this.reportTimer)
      this.reportTimer = 0
    }
  },

  /** 收到 FFA2 数据（Notify 或 Read）——按首字节路由：0xA5=命令应答，其余=AA12 数据帧 */
  onFrameReceived(data: ArrayBuffer) {
    const head = new Uint8Array(data)[0]
    if (head === TPMS_CMD_HEADER) {
      this.onCmdResponse(data)
      return
    }

    // 量程系数跟随设置页选择（LWP5700M=700 / LWP51400M=1400）
    this.parser.pressureFullScaleKpa = getStorage('tpms_pressurePx', 700)

    const tpms = this.parser.parse(data)
    if (!tpms.isValid) {
      console.warn('[TPMS] 丢弃无效帧:', tpms.errorMsg)
      return
    }

    // 连接成功 → 重置自动重连计数
    this.reconnectAttempts = 0
    this.startReportTimer()

    // 获取自定义阈值
    const thresholds = getStorage('tpms_thresholds', {
      pressure: { low: 1.6, high: 3.0, lowNormal: 1.8, highNormal: 2.5 },
      temperature: { low: -40, high: 85, warm: 70 },
    })

    const status = this.parser.checkStatus(tpms, thresholds)

    // 表压显示不允许负数：-0.005~-0.03 bar 属绝压减固定大气压后的换算近似，
    // 不是真实负压；psi 表压同源，一并归零
    const displayBar = gaugeDisplayBar(tpms.pressureBar)
    const displayPsi = displayBar > 0 ? tpms.pressurePsi : 0

    // 更新历史
    const historyMax = getStorage('tpms_historyMax', 20)
    const history: HistoryItem[] = [...this.data.historyData]
    const now = Date.now()
    history.push({
      time: now,
      timeStr: formatTime(now),
      pressure: displayBar.toFixed(2),
      temp: tpms.temperatureC.toFixed(1),
    })
    if (history.length > historyMax) history.shift()

    this.setData({
      pressure: displayBar.toFixed(2),
      pressureKpa: tpms.pressureKpa.toFixed(1),
      pressurePsi: displayPsi.toFixed(1),
      temperature: tpms.temperatureC.toFixed(1),
      voltage: (tpms.voltageMv / 1000).toFixed(2),
      wheelLabel: tpms.wheelLabel,
      // 车型兑底：绑定记录无车型时（旧记录/ServiceData 未解析到），从轮号推断
      vehicleLabel: this.data.vehicleLabel || inferVehicleFromWheel(tpms.wheelNum),
      lastUpdateStr: formatTime(now),
      pressureStatus: status.pressure.status,
      tempStatus: status.temperature.status,
      pressureText: status.pressure.message || '正常',
      tempText: status.temperature.message || '正常',
      historyData: history,
    })

    // 保存实时数据到全局（供列表页使用）
    const app = getApp()
    if (!app.globalData.tpmsLiveData) {
      app.globalData.tpmsLiveData = {}
    }
    app.globalData.tpmsLiveData[this.data.deviceId] = tpms

    // 告警检查
    this.checkAlarm(tpms, status)
  },

  /** 告警检查 */
  checkAlarm(tpms: TPMSResult, status: StatusCheck) {
    const alarmEnabled = getStorage('tpms_alarmEnabled', true)
    if (!alarmEnabled) return

    const now = Date.now()
    const isSevere = status.pressure.level >= 2 || status.temperature.level >= 2

    if (isSevere) {
      let alarmMsg = ''
      if (status.pressure.level >= 2) {
        alarmMsg += `胎压: ${tpms.pressureBar.toFixed(2)} bar (${status.pressure.message})\n`
      }
      if (status.temperature.level >= 2) {
        alarmMsg += `温度: ${tpms.temperatureC.toFixed(1)}°C (${status.temperature.message})`
      }

      // 保存告警记录
      const alarms = getStorage<any[]>('tpms_alarms', [])
      alarms.unshift({
        deviceId: this.data.deviceId,
        deviceName: this.data.deviceName,
        time: now,
        pressure: tpms.pressureBar,
        temperature: tpms.temperatureC,
        pressureStatus: status.pressure.status,
        tempStatus: status.temperature.status,
        message: alarmMsg,
      })
      if (alarms.length > 100) alarms.pop()
      wx.setStorageSync('tpms_alarms', alarms)

      // 主动提醒：震动 + 页面告警条（冷却期内不重复）
      if (now - this.lastAlarmTime > this.alarmCooldown) {
        this.lastAlarmTime = now
        wx.vibrateLong({ fail: () => {} })
        this.setData({ alarmVisible: true, alarmMessage: alarmMsg })
        // 5 秒后自动隐藏告警条
        if (this.alarmAutoHideTimer) clearTimeout(this.alarmAutoHideTimer)
        this.alarmAutoHideTimer = setTimeout(() => {
          this.alarmAutoHideTimer = 0
          this.setData({ alarmVisible: false })
        }, 5000) as unknown as number
      }
    }
  },

  onDismissAlarm() {
    this.setData({ alarmVisible: false })
  },

  // ===== 产线参数配置（A5 命令，协议 v1.6 §9） =====

  /** 重置在途命令（断连/页面销毁时） */
  resetCmdPending(reason: string) {
    this.clearCmdTimer()
    if (this.cmdPending) {
      this.cmdPending.reject(new Error(reason))
      this.cmdPending = null
    }
  },

  /** 发送 A5 命令并等待匹配应答（单飞；超时 3s） */
  sendTpmsCmd(cmd: number, payload: number[] = []): Promise<TPMSCmdResponse> {
    return new Promise((resolve, reject) => {
      if (!this.connector?.isConnected() || !this.writeCharId) {
        reject(new Error('设备未连接或不支持配置'))
        return
      }
      if (this.cmdPending) {
        reject(new Error('命令执行中，请稍候'))
        return
      }
      this.cmdPending = { cmd, resolve, reject }
      this.connector
        .write(this.serviceId, this.writeCharId, buildTpmsCmd(cmd, payload), this.writeType)
        .then(() => {
          this.clearCmdTimer()
          this.cmdTimer = setTimeout(() => {
            if (this.cmdPending) {
              this.cmdPending.reject(new Error('设备无响应（长间隔设备最坏约8秒，请重试一次）'))
              this.cmdPending = null
            }
          }, CMD_TIMEOUT_MS) as unknown as number
        })
        .catch((e: any) => {
          // 透传底层 errMsg（如 10007 属性不支持），便于定位
          const detail = (e && (e.errMsg || e.message)) || '命令发送失败'
          this.clearCmdTimer()
          const pending = this.cmdPending
          this.cmdPending = null
          const err = new Error(`命令发送失败：${detail}`)
          if (pending) pending.reject(err)
          reject(err)
        })
    })
  },

  /** 命令应答处理（已按帧头 0xA5 路由） */
  onCmdResponse(data: ArrayBuffer) {
    const resp = parseTpmsCmdResponse(data)
    if (!resp || !resp.sumValid) {
      console.warn('[TPMS] 丢弃无效应答帧')
      return
    }
    const pending = this.cmdPending
    // 非在途请求的应答（如主机未等待的固件推送）不处理
    if (!pending || resp.cmd !== pending.cmd) return
    this.clearCmdTimer()
    this.cmdPending = null
    pending.resolve(resp)
  },

  /** 展开/收起参数面板 */
  onToggleCfgPanel() {
    this.setData({ cfgPanelVisible: !this.data.cfgPanelVisible })
  },

  /** 读轮胎参数并回显（0x11） */
  async onReadTire() {
    if (this.data.cfgBusy) return
    this.setData({ cfgBusy: true })
    await this.fetchTireConfig(false)
    this.setData({ cfgBusy: false })
  },

  /** 读上报周期并回显（0x13） */
  async onReadPeriod() {
    if (this.data.cfgBusy) return
    this.setData({ cfgBusy: true })
    await this.fetchPeriodConfig(false)
    this.setData({ cfgBusy: false })
  },

  /** 拉取轮胎参数并更新显示；quiet=true 时不弹错误提示、不改状态栏（自动回读用） */
  async fetchTireConfig(quiet: boolean): Promise<boolean> {
    try {
      const resp = await this.sendTpmsCmd(TPMS_CMD.READ_TIRE)
      const wheel = resp.payload[0] ?? 1
      const vtype = resp.payload[1] ?? 1
      const patch: Record<string, any> = {
        cfgWheelIndex: Math.min(Math.max(wheel - 1, 0), WHEEL_OPTIONS.length - 1),
        cfgTypeIndex: Math.min(Math.max(vtype - 1, 0), VEHICLE_OPTIONS.length - 1),
        cfgCurTireText: `轮号 ${wheel} · ${vehicleTypeLabel(vtype)}`,
      }
      if (!quiet) {
        patch.cfgStatusText = '轮胎参数已更新'
      }
      this.setData(patch)
      return true
    } catch (e: any) {
      const msg = e.message || '读取失败'
      if (!quiet) {
        this.setData({ cfgStatusText: msg })
        wx.showToast({ title: msg, icon: 'none' })
      }
      return false
    }
  },

  /** 拉取上报周期并更新显示（0x13）；quiet=true 时不弹错误、不改状态栏 */
  async fetchPeriodConfig(quiet: boolean): Promise<boolean> {
    try {
      const resp = await this.sendTpmsCmd(TPMS_CMD.READ_PERIOD)
      const periodS = ((resp.payload[0] ?? 0) << 8) | (resp.payload[1] ?? 60)
      const patch: Record<string, any> = {
        cfgPeriodInput: String(periodS),
        cfgCurPeriodText: `${periodS} 秒`,
      }
      if (!quiet) {
        patch.cfgStatusText = '上报周期已更新'
      }
      this.setData(patch)
      return true
    } catch (e: any) {
      const msg = e.message || '读取失败'
      if (!quiet) {
        this.setData({ cfgStatusText: msg })
        wx.showToast({ title: msg, icon: 'none' })
      }
      return false
    }
  },

  /** 连接后自动回读两条配置（静默模式，失败不弹窗）；期间占用 busy 锁防并发 */
  async refreshConfigSilently() {
    const tireOk = await this.fetchTireConfig(true)
    const periodOk = await this.fetchPeriodConfig(true)
    if (this.destroyed) return
    this.setData({ cfgBusy: false })
    if (tireOk && periodOk) {
      this.setData({ cfgStatusText: '当前配置如上，可直接修改保存' })
    } else {
      this.setData({ cfgStatusText: '自动读取失败，可手动点击读取按钮' })
    }
  },

  onWheelChange(e: any) {
    this.setData({ cfgWheelIndex: Number(e.detail.value) })
  },

  onTypeChange(e: any) {
    this.setData({ cfgTypeIndex: Number(e.detail.value) })
  },

  onPeriodInput(e: any) {
    this.setData({ cfgPeriodInput: e.detail.value })
  },

  /** 保存轮胎参数（轮号+车辆类型，一条命令） */
  async onSaveTire() {
    await this.saveCmd(
      TPMS_CMD.WRITE_TIRE,
      [this.data.cfgWheelIndex + 1, this.data.cfgTypeIndex + 1],
      '轮胎参数已保存'
    )
  },

  /** 保存上报周期（5~120s） */
  async onSavePeriod() {
    const periodS = Math.floor(Number(this.data.cfgPeriodInput))
    if (!Number.isFinite(periodS) || periodS < 5 || periodS > 120) {
      wx.showToast({ title: '周期需为 5~120 秒', icon: 'none' })
      return
    }
    await this.saveCmd(
      TPMS_CMD.WRITE_PERIOD,
      [(periodS >> 8) & 0xff, periodS & 0xff],
      '上报周期已保存'
    )
  },

  /** 写命令公共流程：发送 → 校验结果码 → 提示 */
  async saveCmd(cmd: number, payload: number[], okMsg: string) {
    if (this.data.cfgBusy) return
    this.setData({ cfgBusy: true, cfgStatusText: '保存中...' })
    try {
      const resp = await this.sendTpmsCmd(cmd, payload)
      const result = resp.payload[0] ?? TPMS_CMD_RESULT.FLASH
      if (result === TPMS_CMD_RESULT.OK) {
        this.setData({ cfgStatusText: `${okMsg}，断开重连后广播生效` })
        wx.showToast({ title: okMsg, icon: 'success' })
        // 写入成功后回读刷新显示（静默）
        if (cmd === TPMS_CMD.WRITE_TIRE) {
          await this.fetchTireConfig(true)
        } else if (cmd === TPMS_CMD.WRITE_PERIOD) {
          await this.fetchPeriodConfig(true)
        }
      } else {
        const text = TPMS_RESULT_TEXT[result] || `失败(码${result})`
        this.setData({ cfgStatusText: text })
        wx.showToast({ title: text, icon: 'none' })
      }
    } catch (e: any) {
      const msg = e.message || '保存失败'
      this.setData({ cfgStatusText: msg })
      wx.showToast({ title: msg, icon: 'none' })
    } finally {
      this.setData({ cfgBusy: false })
    }
  },

  /** 分享：深链页面对朋友不可用（无绑定数据），统一分享到工具首页 */
  onShareAppMessage(): WechatMiniprogram.Page.ICustomShareContent {
    return {
      title: 'YQ BLE 工具 — 胎压监测',
      path: '/pages/home/index',
    }
  },

  onSettings() {
    wx.navigateTo({ url: '/subpkg-tpms/pages/settings/index' })
  },
})
