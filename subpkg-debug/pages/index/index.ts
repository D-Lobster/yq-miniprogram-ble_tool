/**
 * @file subpkg-debug/pages/index/index.ts
 * @brief 文件传输 — JPGU 帧协议传输图片/文件（协议见 docs/JPGU_FILE_TRANSFER_PROTOCOL.md）
 * @date 2026-09-09
 */

import { ScanDevice } from '../../../common/ble/ble-scanner'
import { BleConnector } from '../../../common/ble/ble-connector'
import { ScanSession, ScanSessionState } from '../../../common/framework/scan-session'
import { JpguFileTransfer, JpguTransferProgress, planLink, DEFAULT_MTU } from '../../../common/ble/jpgu-file-transfer'
import { arrayBufferToHex } from '../../../common/utils/format'

// 图片处理常量
/** 设备分辨率档位（手动选择，避免选错）。
 * 设备端要求 JPEG 尺寸**精确等于**面板分辨率，所以只降质量、不降分辨率。 */
const RES_PROFILES = [
  { id: '240', label: '240×240', w: 240, h: 240, maxBytes: 60 * 1024, note: '电子吧唧 LCD' },
  { id: '400', label: '400×400', w: 400, h: 400, maxBytes: 120 * 1024, note: '1.69″ 圆屏六色' },
  { id: '480x720', label: '480×720', w: 480, h: 720, maxBytes: 220 * 1024, note: '3.7″ 六色' },
] as const
type ResId = typeof RES_PROFILES[number]['id']
const MAX_IMAGE_SIZE = 60 * 1024 // 兼容旧逻辑（实际用 profile.maxBytes）
const TARGET_IMAGE_SIZE = 240 // 兼容旧逻辑（实际用 profile.w/h）

/**
 * JPEG 质量阶梯：**优先在 240×240 下逐档降质量**，不轻易降分辨率。
 * 起始 0.95，且全程只做一次 JPEG 编码（见 renderSquareJpeg）。
 */
const JPEG_QUALITY_LADDER = [0.95, 0.9, 0.85, 0.8, 0.72, 0.65, 0.55, 0.45, 0.35]
/** 质量阶梯走完仍超 60KB 时才降分辨率（180×180 → 120×120） */
const JPEG_SCALE_LADDER = [1] // 设备要求尺寸精确匹配，不再降分辨率
/**
 * 分步降采样的中间画布尺寸上限（边长像素）。
 * 单级最多把边长缩一半；源图极大时阶梯顶端会超过此值，此时把顶端压到该上限，
 * 让第一级承担略大的缩小倍数 —— 代价远小于分配一张 2000×2000 以上的画布
 * （1600² × 4B ≈ 10MB，而 2016² 就是 16MB）。
 */
const MAX_STAGE_SIDE = 1600

interface ScanDeviceEx extends Omit<ScanDevice, 'advertisData'> {
  showDetail?: boolean
  services?: string
  adHex?: string
  adLength?: number
  connectableText?: string
  lastSeen?: string
}

interface LogEntry {
  time: string
  type: 'info' | 'send' | 'recv' | 'error' | 'warn'
  msg: string
}

interface ImageInfo {
  path: string
  width: number
  height: number
  size: number
  type: string
}

Page({
  data: {
    activeTab: 'scan' as string,

    // ── Scan ──
    isScanning: false,
    scanDevices: [] as ScanDeviceEx[],
    scanFilter: '',

    // ── Transfer ──
    isConnected: false,
    connectedDeviceId: '',
    connectedName: '',
    isTransferring: false,
    transferProgress: null as JpguTransferProgress | null,
    transferResult: '',
    fileSelected: false,
    fileName: '',
    fileSize: 0,
    fileSizeText: '',
    isConnecting: false,
    isFormatting: false,

    // ── 链路参数（连接后读取，均为可实测/可读取的真实值）──
    linkReady: false,
    linkMtu: 0,
    linkWriteCap: 0,
    linkChunk: 0,
    linkFrame: 0,
    linkWrites: 0,

    // ── Image ──
    imageSelected: false,
    imagePath: '',
    imagePreview: '',
    resOptions: RES_PROFILES.map(p => ({ id: p.id, label: p.label, note: p.note })),
    resId: '400' as ResId,
    resLabel: '400×400',
    resMaxText: '120 KB',
    imageWidth: 0,
    imageHeight: 0,
    imageSize: 0,
    imageSizeText: '',
    isProcessingImage: false,
    /**
     * 视图层只用来判"有没有就绪的图片"。
     * ★ 处理后的二进制本身**不能**放进 data：setData 会把数据序列化过渲染桥，
     *   ArrayBuffer 经此往返后不再是真正的 ArrayBuffer（byteLength 丢失），
     *   会导致 START 帧的 file_size 写成 0 → 接收端回 PARAM(6) → 下发失败。
     *   二进制一律留在页面实例属性 this.processedImageData 上。
     */
    imageReady: false,
    processedImageSize: 0,
    processedImageSizeText: '',
    /** 实际采用的编码参数，如 "240×240 · Q95 · 单次编码" */
    encodeInfo: '',
    showCropper: false,

    // ── Log ──
    logEntries: [] as LogEntry[],
  },

  // ── 内部状态 ──
  session: null as ScanSession | null,
  connector: null as BleConnector | null,
  disconnectHandler: null as (() => void) | null,
  fileData: null as ArrayBuffer | null,
  /** 处理后的 JPEG 二进制（120x120~240x240）。★ 必须留在实例属性，禁止放进 data */
  processedImageData: null as ArrayBuffer | null,
  engine: null as JpguFileTransfer | null,
  originalImageInfo: null as ImageInfo | null,
  _filterTimer: null as ReturnType<typeof setTimeout> | null,
  _scanRefreshTimer: null as ReturnType<typeof setInterval> | null,
  _lastScanLogAt: 0,
  _scanRunId: 0,

  onLoad() {
    this.session = new ScanSession()
    this.session.onDeviceFound = (device: ScanDevice) => {
      this.upsertScanDevice(device)
      this.logScanCountThrottled()
    }
    this.session.onStateChange = (state: ScanSessionState) => {
      this.setData({ isScanning: state === ScanSessionState.SCANNING })
      if (state !== ScanSessionState.SCANNING) {
        this.stopScanRefresh()
        this.refreshScanDevices()
      }
    }
  },

  onUnload() {
    if (this._filterTimer) { clearTimeout(this._filterTimer); this._filterTimer = null }
    this.stopScanRefresh()
    this.session?.destroy()
    this.engine?.cancel()
    this.connector?.disconnect()?.catch(() => {})
  },

  // ====== Tabs ======

  onTabTap(e: any) {
    this.setData({ activeTab: e.currentTarget.dataset.tab })
  },

  // ====== Scan ======

  onFilterInput(e: any) {
    const value = e.detail.value
    this.setData({ scanFilter: value })
    if (this._filterTimer) clearTimeout(this._filterTimer)
    this._filterTimer = setTimeout(() => {
      this._filterTimer = null
      this.refreshScanDevices(value)
    }, 150)
  },

  async onToggleScan() {
    if (this.data.isScanning) {
      this._scanRunId += 1
      this.stopScanRefresh()
      this.setData({ isScanning: false })
      try {
        await this.session?.stop()
      } catch (_e) { /* UI 已切到停止态 */ }
      return
    }

    const runId = this._scanRunId + 1
    this._scanRunId = runId
    this.setData({ isScanning: true, scanDevices: [] })
    this.addLog('info', '开始扫描（显示所有有广播名的可连接设备）')

    try {
      // 不按名字过滤：周围设备只要有广播名都显示出来，方便选；
      // 没有广播名的（手机/耳机等）在列表里被过滤掉，避免满屏"未命名设备"。
      await this.session?.start({
        filter: { connectable: true },
        timeout: 15,
        throttleMs: 100,
      })
      if (runId !== this._scanRunId || !this.data.isScanning) {
        await this.session?.stop()
        return
      }
      this.refreshScanDevices()
      this.startScanRefresh()
    } catch (e: any) {
      if (runId !== this._scanRunId) return
      this.stopScanRefresh()
      this.setData({ isScanning: false })
      this.addLog('error', `扫描失败: ${e.message}`)
      wx.showToast({ title: e.message || '扫描失败', icon: 'none' })
    }
  },

  toScanDeviceEx(device: ScanDevice, prevMap: Map<string, ScanDeviceEx>): ScanDeviceEx {
    const prev = prevMap.get(device.deviceId)
    return {
      deviceId: device.deviceId,
      name: device.localName || device.name || '',
      localName: device.localName || '',
      RSSI: device.RSSI,
      advertisServiceUUIDs: device.advertisServiceUUIDs || [],
      connectable: device.connectable,
      showDetail: prev?.showDetail || false,
      services: device.advertisServiceUUIDs?.length
        ? device.advertisServiceUUIDs.join(', ')
        : '',
      adHex: '',
      adLength: device.advertisData?.byteLength || 0,
      connectableText: device.connectable ? '可连接' : '未知/不可连接',
      lastSeen: '',
    }
  },

  refreshScanDevices(filterValue = this.data.scanFilter) {
    const prevMap = new Map(this.data.scanDevices.map(d => [d.deviceId, d]))
    const devices = (this.session?.getDevices() || [])
      .filter(d => this.matchesScanFilter(d, filterValue))
      .map(d => this.toScanDeviceEx(d, prevMap))
    this.setData({ scanDevices: devices })
  },

  upsertScanDevice(device: ScanDevice) {
    // 没有广播名的一律不显示（它们就是满屏"未命名设备"的来源）
    const devName = (device.localName || device.name || '').trim()
    if (!devName) return
    if (!this.matchesScanFilter(device, this.data.scanFilter)) return
    const devices = [...this.data.scanDevices]
    const idx = devices.findIndex(d => d.deviceId === device.deviceId)
    const prevMap = new Map(this.data.scanDevices.map(d => [d.deviceId, d]))
    const next = this.toScanDeviceEx(device, prevMap)
    if (idx >= 0) {
      devices[idx] = next
    } else {
      devices.push(next)
    }
    devices.sort((a, b) => b.RSSI - a.RSSI)
    this.setData({ scanDevices: devices })
  },

  matchesScanFilter(device: ScanDevice, filterValue: string) {
    const filter = filterValue.trim().toLowerCase()
    if (!filter) return true
    const name = `${device.localName || ''} ${device.name || ''}`.toLowerCase()
    return name.includes(filter)
  },

  logScanCountThrottled() {
    const now = Date.now()
    if (now - this._lastScanLogAt < 1000) return
    this._lastScanLogAt = now
    const count = this.session?.getDevices().length || 0
    if (count <= 0) return
    this.addLog('info', `发现 ${count} 个设备`)
  },

  startScanRefresh() {
    this.stopScanRefresh()
    this._scanRefreshTimer = setInterval(() => {
      if (!this.data.isScanning) {
        this.stopScanRefresh()
        return
      }
      this.refreshScanDevices()
    }, 300)
  },

  stopScanRefresh() {
    if (!this._scanRefreshTimer) return
    clearInterval(this._scanRefreshTimer)
    this._scanRefreshTimer = null
  },

  onDeviceDetail(e: any) {
    const idx = e.currentTarget.dataset.index
    const devices = [...this.data.scanDevices]
    const dev = devices[idx]
    if (!dev) return
    dev.showDetail = !dev.showDetail
    if (dev.showDetail) {
      const rawDev = this.session?.getDevices().find(d => d.deviceId === dev.deviceId)
      if (!dev.adHex && rawDev?.advertisData?.byteLength) {
        dev.adHex = arrayBufferToHex(rawDev.advertisData, ' ')
      }
      if (!dev.lastSeen) {
        dev.lastSeen = this.formatClock(Date.now())
      }
    }
    this.setData({ scanDevices: devices })
  },

  // ====== 连接设备 ======

  async onConnectDevice(e: any) {
    const idx = e.currentTarget.dataset.index
    const device = this.data.scanDevices[idx]
    if (!device) return

    this.setData({ isScanning: false, isConnecting: true })
    await this.session?.stop()

    wx.showLoading({ title: '连接中...', mask: true })
    try {
      if (this.connector?.isConnected()) {
        await this.connector.disconnect()
      }
      this.connector = new BleConnector()
      await this.connector.connect(device.deviceId)

      this.disconnectHandler = () => {
        this.connector = null
        this.disconnectHandler = null
        this.engine?.cancel()
        this.engine = null
        this.setData({
          isConnected: false,
          isConnecting: false,
          connectedDeviceId: '',
          connectedName: '',
          isTransferring: false,
          isFormatting: false,
          transferProgress: null,
          transferResult: '',
          activeTab: 'scan',
          linkReady: false,
          linkMtu: 0,
          linkWriteCap: 0,
          linkChunk: 0,
          linkFrame: 0,
          linkWrites: 0,
        })
        this.addLog('error', `设备已断开: ${device.deviceId}`)
        wx.showToast({ title: '设备已断开', icon: 'none' })
      }
      this.connector.onDisconnected(this.disconnectHandler)

      this.setData({
        isConnected: true,
        connectedDeviceId: device.deviceId,
        connectedName: device.localName || device.name || '未知设备',
        isConnecting: false,
        activeTab: 'transfer',
      })

      this.addLog('info', `已连接: ${device.deviceId}`)

      // 连接后立刻读取链路参数（Android 主动请求 MTU；iOS 只读固件协商结果）
      await this.refreshLinkInfo()

      wx.hideLoading()
      wx.showToast({ title: '连接成功', icon: 'success' })

    } catch (e: any) {
      wx.hideLoading()
      this.setData({ isConnecting: false })
      this.addLog('error', `连接失败: ${e.message}`)
      wx.showModal({ title: '连接失败', content: e.message, showCancel: false })
    }
  },

  /**
   * 读取并展示链路参数。
   *
   * 只显示**真实可读到**的值：MTU 由 wx.getBLEMTU / wx.setBLEMTU 返回，
   * 单帧参数由 planLink() 从 ATT 负载推导（与引擎实际使用的完全同一份计算）。
   *
   * ★ 不显示「连接间隔」：微信没有提供该 API（只有 getBLEMTU /
   *   getBLEDeviceRSSI / setBLEConnectionPriority），拿不到就不占位。
   */
  async refreshLinkInfo() {
    if (!this.connector || !this.connector.isConnected()) return

    let attPayload = 20
    try {
      attPayload = await this.connector.setMtu(DEFAULT_MTU)
    } catch (e: any) {
      this.addLog('warn', `MTU 读取失败，按最小 20B 估算: ${e.message}`)
    }

    const plan = planLink(attPayload)
    this.setData({
      linkReady: true,
      linkMtu: plan.mtu,
      linkWriteCap: plan.attPayload,
      linkChunk: plan.chunkSize,
      linkFrame: plan.frameSize,
      linkWrites: plan.writesPerFrame,
    })
    this.addLog(
      'info',
      `链路 MTU=${plan.mtu}, 单次写入=${plan.attPayload}B, ` +
      `单帧载荷=${plan.chunkSize}B, 帧长=${plan.frameSize}B (${plan.writesPerFrame} 次写入)`,
    )
  },

  // ====== 断开连接 ======

  async onDisconnectDevice() {
    this.engine?.cancel()
    this.engine = null

    try {
      if (this.connector && this.disconnectHandler) {
        this.connector.offDisconnected(this.disconnectHandler)
      }
      await this.connector?.disconnect()
    } catch (_e) { /* ignore */ }

    this.connector = null
    this.disconnectHandler = null
    this.fileData = null
    this.processedImageData = null
    this.originalImageInfo = null
    this.setData({
      isConnected: false,
      connectedDeviceId: '',
      connectedName: '',
      isTransferring: false,
      isFormatting: false,
      transferProgress: null,
      transferResult: '',
      fileSelected: false,
      fileName: '',
      fileSize: 0,
      fileSizeText: '',
      imageSelected: false,
      imageReady: false,
      imagePath: '',
      imagePreview: '',
      imageSize: 0,
      imageSizeText: '',
      processedImageSize: 0,
      processedImageSizeText: '',
      encodeInfo: '',
      linkReady: false,
      linkMtu: 0,
      linkWriteCap: 0,
      linkChunk: 0,
      linkFrame: 0,
      linkWrites: 0,
    })
    this.addLog('info', '已断开连接')
  },

  // ====== 文件选择 ======

  async onChooseFile() {
    try {
      const res = await wx.chooseMessageFile({
        count: 1,
        type: 'all',
        extension: ['bin', 'hex', 'jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp'],
      })
      const file = (res as any).tempFiles?.[0]
      if (!file) {
        wx.showToast({ title: '未选择文件', icon: 'none' })
        return
      }

      this.addLog('info', `选择文件: ${file.name}`)
      wx.showLoading({ title: '读取文件中...' })

      // 读取文件内容
      const fs = wx.getFileSystemManager()
      try {
        const data = fs.readFileSync(file.path)
        // readFileSync returns ArrayBuffer
        this.fileData = data as ArrayBuffer

        const name = file.name || '未知文件'
        const size = this.fileData.byteLength
        const sizeText = size >= 1024 * 1024
          ? `${(size / 1024 / 1024).toFixed(2)} MB`
          : size >= 1024
            ? `${(size / 1024).toFixed(1)} KB`
            : `${size} B`

        this.setData({
          fileSelected: true,
          fileName: name,
          fileSize: size,
          fileSizeText: sizeText,
          transferResult: '',
        })

        this.addLog('info', `文件已就绪: ${name} (${sizeText})`)
        wx.hideLoading()
      } catch (e: any) {
        wx.hideLoading()
        this.addLog('error', `读取文件失败: ${e.message}`)
        wx.showToast({ title: '读取文件失败', icon: 'none' })
      }
    } catch (e: any) {
      if (e.errMsg && e.errMsg.includes('cancel')) return  // 用户取消
      this.addLog('error', `选择文件失败: ${e.errMsg || e.message}`)
    }
  },

  onClearFile() {
    this.fileData = null
    this.setData({
      fileSelected: false,
      fileName: '',
      fileSize: 0,
      fileSizeText: '',
      transferResult: '',
    })
    this.addLog('info', '已清除已选文件')
  },

  // ====== 图片选择（相册）======

  async onChooseImage() {
    try {
      const res = await wx.chooseImage({
        count: 1,
        sizeType: ['original', 'compressed'],
        sourceType: ['album', 'camera'],
      })

      const tempFilePath = res.tempFilePaths[0]
      if (!tempFilePath) {
        wx.showToast({ title: '未选择图片', icon: 'none' })
        return
      }

      this.addLog('info', `选择图片: ${tempFilePath}`)

      // 获取图片信息
      const imageInfo = await wx.getImageInfo({ src: tempFilePath })

      // 获取文件大小
      const fs = wx.getFileSystemManager()
      const fileStats = fs.statSync(tempFilePath) as WechatMiniprogram.Stats
      const fileSize = fileStats.size

      this.originalImageInfo = {
        path: tempFilePath,
        width: imageInfo.width,
        height: imageInfo.height,
        size: fileSize,
        type: imageInfo.type,
      }

      const sizeText = this.formatFileSize(fileSize)

      // 换图先作废旧的处理结果，避免处理失败时仍能下发上一张图
      this.processedImageData = null

      this.setData({
        imageSelected: true,
        imagePath: tempFilePath,
        imagePreview: tempFilePath,
        imageWidth: imageInfo.width,
        imageHeight: imageInfo.height,
        imageSize: fileSize,
        imageSizeText: sizeText,
        imageReady: false,
        processedImageSize: 0,
        processedImageSizeText: '',
        encodeInfo: '',
        transferResult: '',
      })

      this.addLog('info', `图片信息: ${imageInfo.width}x${imageInfo.height}, ${sizeText}`)

      // 自动处理图片（裁剪 + 压缩）
      await this.processImage()

    } catch (e: any) {
      if (e.errMsg && e.errMsg.includes('cancel')) return
      this.addLog('error', `选择图片失败: ${e.errMsg || e.message}`)
      wx.showToast({ title: '选择图片失败', icon: 'none' })
    }
  },

  // ====== 分辨率档位 ======

  currentProfile() {
    return RES_PROFILES.find(p => p.id === this.data.resId) || RES_PROFILES[1]
  },

  /** 按目标宽高比居中裁剪出最大区域（cover，不拉伸） */
  computeCrop(srcW: number, srcH: number, tgtW: number, tgtH: number) {
    const tgtAspect = tgtW / tgtH
    const srcAspect = srcW / srcH
    let w: number
    let h: number
    if (srcAspect > tgtAspect) {
      h = srcH
      w = Math.round(srcH * tgtAspect)
    } else {
      w = srcW
      h = Math.round(srcW / tgtAspect)
    }
    w = Math.max(1, Math.min(w, srcW))
    h = Math.max(1, Math.min(h, srcH))
    return {
      x: Math.floor((srcW - w) / 2),
      y: Math.floor((srcH - h) / 2),
      w,
      h,
    }
  },

  async onSelectRes(e: any) {
    const id = e.currentTarget.dataset.id as ResId
    const prof = RES_PROFILES.find(p => p.id === id)
    if (!prof) return
    this.setData({
      resId: id,
      resLabel: prof.label,
      resMaxText: this.formatFileSize(prof.maxBytes),
    })
    this.addLog('info', `分辨率档位切换为 ${prof.label}（上限 ${this.formatFileSize(prof.maxBytes)}）`)
    // 已选图则按新档位重新处理
    if (this.originalImageInfo) {
      await this.processImage()
    }
  },

  // ====== 图片处理（裁剪 + 压缩）======

  async processImage() {
    const info = this.originalImageInfo
    if (!info) return

    this.setData({ isProcessingImage: true })
    wx.showLoading({ title: '处理图片中...', mask: true })

    try {
      const prof = this.currentProfile()
      // 按目标宽高比居中裁剪（方形=正方裁；480×720=按 2:3 裁，不拉伸）
      const crop = this.computeCrop(info.width, info.height, prof.w, prof.h)

      const best = await this.searchBestJpeg(info.path, crop, prof.w, prof.h, prof.maxBytes)

      // ★ 二进制存实例属性，不进 data（否则 START 的 file_size 会退化成 0）
      this.processedImageData = best.data

      this.setData({
        isProcessingImage: false,
        imageReady: true,
        processedImageSize: best.data.byteLength,
        processedImageSizeText: this.formatFileSize(best.data.byteLength),
        // 预览即实际下发内容（所见即所得）
        imagePreview: best.path,
        encodeInfo: `${best.w}×${best.h} · Q${Math.round(best.quality * 100)} · 单次编码`,
      })

      wx.hideLoading()
      wx.showToast({ title: '图片处理完成', icon: 'success' })

    } catch (e: any) {
      wx.hideLoading()
      this.setData({ isProcessingImage: false })
      this.addLog('error', `图片处理失败: ${e.message}`)
      wx.showModal({
        title: '图片处理失败',
        content: e.message,
        showCancel: false,
      })
    }
  },

  /**
   * 把原图「居中正方裁剪 → 分步降采样 → JPEG 编码」在 Canvas 上完成，只编码一次。
   *
   * 两个画质点：
   * ① 只编码一次 —— 旧实现先把裁剪结果导出成 JPEG(quality 1.0)，再把那张 JPEG
   *    解码后二次编码，等于连续两次有损压缩（generation loss），是画质偏差的主因。
   * ② 分步降采样 —— 1170×1170 / 4032×4032 一步画到 240×240，单步缩小 5~17 倍，
   *    画布默认滤波在这个比例下会丢细节并产生锯齿。这里按「每级最多缩 2 倍」
   *    拆成多级；改画布尺寸会清空内容，所以中间级在两张画布之间轮换。
   */
  renderJpeg(
    srcPath: string,
    crop: { x: number; y: number; w: number; h: number },
    targetW: number,
    targetH: number,
    quality: number,
  ): Promise<{ path: string; data: ArrayBuffer; stages: number[]; w: number; h: number }> {
    return new Promise((resolve, reject) => {
      this.getStageCanvases()
        .then(async ([canvasA, canvasB]) => {
          // 尺寸阶梯：按宽高成对逐级折半，直到接近目标尺寸
          const stages: number[] = []
          let cw = crop.w
          let ch = crop.h
          while ((cw / 2 >= targetW) && (ch / 2 >= targetH)) {
            cw = Math.round(cw / 2)
            ch = Math.round(ch / 2)
            stages.push(cw)
            if (Math.max(cw, ch) <= Math.max(targetW, targetH) * 2) break
          }
          // 顶端超过中间画布上限时**压到上限**（丢弃比它更高的几级），而不是整段丢弃：
          // 整段丢弃会让第一级独自承担全部缩小倍数（8000px 源会一次缩 8 倍）。
          if (stages.length > 0 && stages[0] > MAX_STAGE_SIDE) {
            while (stages.length > 0 && stages[0] >= MAX_STAGE_SIDE) stages.shift()
            stages.unshift(MAX_STAGE_SIDE)
          }
          stages.push(targetW)

          let srcCanvas = canvasA
          let dstCanvas = canvasB

          for (let i = 0; i < stages.length; i++) {
            // 最后一级固定为精确目标尺寸，前面各级按比例
            const isLast = (i === stages.length - 1)
            const dw = isLast ? targetW : stages[i]
            const dh = isLast ? targetH : Math.round(stages[i] * targetH / targetW)
            dstCanvas.width = dw
            dstCanvas.height = dh

            const ctx = dstCanvas.getContext('2d')
            ctx.imageSmoothingEnabled = true
            try {
              // 部分旧基础库不支持该属性，赋值失败不影响功能
              ;(ctx as any).imageSmoothingQuality = 'high'
            } catch (_e) { /* 忽略 */ }
            ctx.clearRect(0, 0, dw, dh)

            if (i === 0) {
              // 第一级：源 = 原图上的居中正方裁切区
              const img = await this.loadCanvasImage(dstCanvas, srcPath)
              ctx.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, dw, dh)
            } else {
              // 后续级：源 = 上一级画布
              ctx.drawImage(srcCanvas, 0, 0, srcCanvas.width, srcCanvas.height, 0, 0, dw, dh)
            }

            // 本级的输出即下一级的输入
            const swap = srcCanvas
            srcCanvas = dstCanvas
            dstCanvas = swap
          }

          // 循环末尾交换过，最后绘制的那张就是 srcCanvas
          this.encodeCanvasToJpeg(srcCanvas, quality)
            .then(out => resolve({ ...out, stages, w: targetW, h: targetH }), reject)
        })
        .catch(reject)
    })
  },

  /** 取两张隐藏画布节点（分步降采样需要在两张之间轮换） */
  getStageCanvases(): Promise<any[]> {
    return new Promise((resolve, reject) => {
      wx.createSelectorQuery()
        .select('#image-cropper')
        .fields({ node: true, size: true })
        .select('#image-cropper-b')
        .fields({ node: true, size: true })
        .exec((res) => {
          const a = res && res[0] ? res[0].node : null
          const b = res && res[1] ? res[1].node : null
          if (!a || !b) {
            reject(new Error('Canvas 初始化失败'))
            return
          }
          resolve([a, b])
        })
    })
  },

  /** 用指定画布创建并加载原图 */
  loadCanvasImage(canvas: any, srcPath: string): Promise<any> {
    return new Promise((resolve, reject) => {
      const img = canvas.createImage()
      img.onload = () => resolve(img)
      img.onerror = () => reject(new Error('原图加载失败'))
      img.src = srcPath
    })
  },

  /** 画布 → JPEG 临时文件 + 二进制 */
  encodeCanvasToJpeg(
    canvas: any,
    quality: number,
  ): Promise<{ path: string; data: ArrayBuffer }> {
    return new Promise((resolve, reject) => {
      wx.canvasToTempFilePath({
        canvas,
        fileType: 'jpg',
        quality,
        success: (out) => {
          try {
            const data = wx.getFileSystemManager().readFileSync(out.tempFilePath) as ArrayBuffer
            resolve({ path: out.tempFilePath, data })
          } catch (e: any) {
            reject(new Error(`读取编码结果失败: ${e.message}`))
          }
        },
        fail: (err) => reject(new Error(`JPEG 编码失败: ${err.errMsg}`)),
      })
    })
  },

  /**
   * 在「先保尺寸、再降质量」的阶梯里找第一个 ≤ 60KB 的结果。
   * 每一档都从原图重新渲染，所以降档不会叠加有损编码。
   */
  async searchBestJpeg(
    srcPath: string,
    crop: { x: number; y: number; w: number; h: number },
    targetW: number,
    targetH: number,
    maxBytes: number,
  ): Promise<{ path: string; data: ArrayBuffer; w: number; h: number; quality: number }> {
    for (const quality of JPEG_QUALITY_LADDER) {
      const out = await this.renderJpeg(srcPath, crop, targetW, targetH, quality)
      this.addLog(
        'info',
        `渲染 ${targetW}×${targetH} Q${Math.round(quality * 100)} → ${this.formatFileSize(out.data.byteLength)}` +
        `（降采样 ${crop.w}×${crop.h}）`,
      )
      if (out.data.byteLength <= maxBytes) {
        return { ...out, w: targetW, h: targetH, quality }
      }
    }
    throw new Error(
      `图片无法压到 ${this.formatFileSize(maxBytes)} 以内，请换一张更简单的图片`,
    )
  },

  /** 格式化文件大小 */
  formatFileSize(bytes: number): string {
    if (bytes >= 1024 * 1024) {
      return `${(bytes / 1024 / 1024).toFixed(2)} MB`
    } else if (bytes >= 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`
    } else {
      return `${bytes} B`
    }
  },

  onClearImage() {
    this.originalImageInfo = null
    this.processedImageData = null
    this.setData({
      imageSelected: false,
      imagePath: '',
      imagePreview: '',
      imageWidth: 0,
      imageHeight: 0,
      imageSize: 0,
      imageSizeText: '',
      imageReady: false,
      processedImageSize: 0,
      processedImageSizeText: '',
      encodeInfo: '',
      transferResult: '',
    })
    this.addLog('info', '已清除已选图片')
  },

  // ====== 开始传输 ======

  async onStartTransfer() {
    if (!this.connector || !this.connector.isConnected()) {
      wx.showToast({ title: '设备未连接', icon: 'none' })
      return
    }

    // 优先使用处理后的图片，否则使用普通文件
    const dataToTransfer = this.processedImageData || this.fileData
    const fileNameToTransfer = this.processedImageData ? 'image.jpg' : this.data.fileName

    if (!dataToTransfer) {
      wx.showToast({ title: '请先选择文件或图片', icon: 'none' })
      return
    }
    // 二进制完整性自检：file_size=0 会被接收端判 PARAM(6) 直接拒绝
    if (typeof dataToTransfer.byteLength !== 'number' || dataToTransfer.byteLength <= 0) {
      this.addLog('error', `图片数据无效 (byteLength=${(dataToTransfer as any)?.byteLength})`)
      wx.showModal({
        title: '图片数据无效',
        content: '请重新选择图片后再下发。',
        showCancel: false,
      })
      return
    }
    if (this.data.isTransferring || this.data.isFormatting) return

    this.setData({
      isTransferring: true,
      transferResult: '',
      transferProgress: null,
    })

    this.addLog('info', `开始 JPGU 文件传输: ${fileNameToTransfer} (${this.formatFileSize(dataToTransfer.byteLength)})`)

    this.engine = new JpguFileTransfer(this.connector)
    this.engine.onProgress = (progress: JpguTransferProgress) => {
      this.setData({ transferProgress: progress })
    }
    this.engine.onLog = (msg: string, type: string) => {
      this.addLog(type as LogEntry['type'], msg)
    }
    this.engine.onComplete = (success: boolean, reason?: string) => {
      this.setData({
        isTransferring: false,
        transferResult: success ? 'success' : 'fail',
        transferProgress: this.data.transferProgress
          ? { ...this.data.transferProgress, phase: 'done' as const }
          : null,
      })
      if (success) {
        wx.showToast({ title: '传输完成!', icon: 'success' })
      } else {
        wx.showModal({
          title: '下发失败',
          content: this.explainTransferFailure(reason || ''),
          showCancel: false,
        })
      }
      this.engine = null
    }

    try {
      await this.engine.transfer(dataToTransfer, fileNameToTransfer)
    } catch (e: any) {
      this.setData({
        isTransferring: false,
        transferProgress: null,
      })
      this.addLog('error', `传输异常: ${e.message}`)
    }
  },

  /**
   * 把 JPGU 引擎的错误码翻译成用户可执行的动作。
   *
   * 状态码语义见 docs/JPGU_FILE_TRANSFER_PROTOCOL.md §5.1。
   * 特别说明 6 PARAM：接收端会校验 file_size/chunk_size 非 0，且单帧载荷不得
   * 超过接收端帧缓冲；小程序侧对应 MAX_CHUNK_SIZE 与 file_size 的取值。
   */
  explainTransferFailure(reason: string): string {
    const code = /\((\d+)\)/.exec(reason)?.[1]

    if (code === '8') {
      return `${reason}\n\n设备拒绝接收：可能是图片超出设备可用容量，或设备端上一次传输尚未收尾。\n请先给设备断电重启，再换一张更小的图片重试。`
    }
    if (code === '6') {
      return `${reason}\n\n单帧载荷超出设备接收缓冲。请把「日志」页的「单帧载荷」一行发给开发者（正常应 ≤240B）。`
    }
    if (code === '1') {
      return `${reason}\n\n帧校验反复失败，通常是链路丢字节。请靠近设备后重试。`
    }
    if (code === '5') {
      return `${reason}\n\n设备收到的图片数据与校验值不一致，可能由传输中断导致，请重试。`
    }
    if (reason.includes('超时')) {
      return `${reason}\n\n设备未在规定时间内应答。请确认设备已上电且在附近，然后重试。`
    }
    return reason || '未知错误'
  },

  // ====== FORMAT（清空设备端已存图片）======

  async onFormatStorage() {
    if (!this.connector || !this.connector.isConnected()) {
      wx.showToast({ title: '设备未连接', icon: 'none' })
      return
    }
    if (this.data.isTransferring || this.data.isFormatting) return

    const res = await wx.showModal({
      title: '清空设备存储',
      content: '将清除设备端已存储的图片，确定继续吗？',
      confirmText: '清空',
    })
    if (!res.confirm) return

    this.setData({ isFormatting: true, transferResult: '' })
    this.addLog('info', '发送 FORMAT（清空存储）...')

    this.engine = new JpguFileTransfer(this.connector)
    this.engine.onLog = (msg: string, type: string) => {
      this.addLog(type as LogEntry['type'], msg)
    }
    const ok = await this.engine.format()
    this.engine = null
    this.setData({ isFormatting: false })
    if (ok) {
      wx.showToast({ title: '已清空', icon: 'success' })
    } else {
      wx.showModal({
        title: '清空失败',
        content: '请查看日志后重试',
        showCancel: false,
      })
    }
  },

  // ====== Log ======

  addLog(type: LogEntry['type'], msg: string) {
    const time = this.formatClock(Date.now())
    const entries = [...this.data.logEntries, { time, type, msg }]
    if (entries.length > 200) entries.splice(0, entries.length - 200)
    this.setData({ logEntries: entries })
  },

  onClearLog() {
    this.setData({ logEntries: [] })
    if (this.data.activeTab === 'log') {
      this.setData({ activeTab: 'scan' })
    }
  },

  formatClock(ts: number): string {
    const now = new Date(ts)
    return `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`
  },

  /** 分享：深链页面对朋友不可用（无绑定数据），路径统一回首页 */
  onShareAppMessage(): WechatMiniprogram.Page.ICustomShareContent {
    return {
      title: 'YQ BLE 工具',
      path: '/pages/home/index',
    }
  },
})
