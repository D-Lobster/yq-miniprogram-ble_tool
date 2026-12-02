/** 广播胎压协议：厂商数据包含 2 字节 Company ID，小端。 */
export interface AdvInput {
  deviceId: string
  name?: string
  localName?: string
  RSSI: number
  advertisData: ArrayBuffer
  advertisServiceUUIDs?: string[]
}

export interface AdvTpmsData {
  key: string
  name: string
  protocol: 'TPMS1' | 'TP-XDY'
  mac: string
  deviceId: string
  pressureKpa: number | null
  pressurePaRaw: number | null
  temperatureC: number | null
  battery: number | null
  leak: boolean | null
  rssi: number
  rawHex: string
}

function hex(bytes: Uint8Array, separator = ' '): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0').toUpperCase()).join(separator)
}

function isFbb0(uuid: string): boolean {
  const u = uuid.toLowerCase().replace(/-/g, '')
  return u === 'fbb0' || u === '0000fbb000001000800000805f9b34fb'
}

/** 微信 advertisData 通常直接返回 Manufacturer Data；兼容完整 AD 字节流。 */
export function parseTpmsAdvertisement(input: AdvInput): AdvTpmsData | null {
  const bytes = new Uint8Array(input.advertisData || new ArrayBuffer(0))
  let mfr: Uint8Array | null = null
  let adName = ''
  let service = (input.advertisServiceUUIDs || []).some(isFbb0)
  if ((bytes.length === 12 || bytes.length === 18) && bytes[0] === 0 && bytes[1] === 1) {
    mfr = bytes
  } else {
    for (let i = 0; i < bytes.length;) {
      const len = bytes[i]
      if (!len) break
      if (i + len + 1 > bytes.length) return null
      const type = bytes[i + 1]
      const data = bytes.subarray(i + 2, i + len + 1)
      if (type === 0xff && data[0] === 0 && data[1] === 1) mfr = data
      if (type === 0x09 || type === 0x08) adName = String.fromCharCode(...data)
      if (type === 0x02 || type === 0x03) {
        for (let j = 0; j + 1 < data.length; j += 2) {
          if (data[j] === 0xb0 && data[j + 1] === 0xfb) service = true
        }
      }
      i += len + 1
    }
  }
  if (!mfr) return null
  const names = [input.localName || '', input.name || '', adName]
  const tpmsName = names.find(n => /^TPMS1_[0-9a-f]{6}$/i.test(n))
  const xdyName = names.find(n => /^TP-XDY[0-9a-f]{4}$/i.test(n))
  const tpms = mfr.length === 18 && (service || !!tpmsName)
  const xdy = mfr.length === 12 && !!xdyName && mfr[11] === 0
  if (!tpms && !xdy) return null
  if (!input.deviceId && xdy) return null
  const macBytes = mfr.subarray(2, 8)
  if (tpms && (macBytes.every(b => b === 0) || macBytes.every(b => b === 255))) return null
  const mac = tpms ? hex(macBytes, ':') :
    /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i.test(input.deviceId) ? input.deviceId.toUpperCase() : ''
  const dv = new DataView(mfr.buffer, mfr.byteOffset, mfr.byteLength)
  const off = tpms ? 8 : 2
  const raw = dv.getUint32(off, true)
  const temp = dv.getUint32(off + 4, true)
  // 保留固件上报压力口径，仅转换 Pa 为 kPa，不做大气压补偿。
  const pressurePaRaw = raw === 0xffffffff || raw > 10000000 ? null : raw
  const battery = mfr[off + 8]
  const leak = tpms ? mfr[17] : 0
  return {
    key: tpms ? 'TPMS1:' + mac : 'TP-XDY:' + input.deviceId.toUpperCase(),
    name: tpms ? (tpmsName || 'TPMS1_' + hex(macBytes.subarray(3), '')) : xdyName!,
    protocol: tpms ? 'TPMS1' : 'TP-XDY',
    mac, deviceId: input.deviceId,
    pressurePaRaw,
    pressureKpa: pressurePaRaw === null ? null : pressurePaRaw / 1000,
    temperatureC: temp === 0xffffffff ? null : dv.getInt32(off + 4, true) / 100,
    battery: battery <= 100 ? battery : null,
    leak: tpms && leak <= 1 ? leak === 1 : null,
    rssi: input.RSSI,
    rawHex: hex(mfr),
  }
}
