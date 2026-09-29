/**
 * @file format.ts
 * @brief 格式化工具函数
 * @date 2026-06-30
 */

/** 时间戳转 HH:MM:SS */
function formatTime(ts: number): string {
  const d = new Date(ts)
  const h = d.getHours().toString().padStart(2, '0')
  const m = d.getMinutes().toString().padStart(2, '0')
  const s = d.getSeconds().toString().padStart(2, '0')
  return `${h}:${m}:${s}`
}

/** MAC 地址字节转字符串 */
function formatMac(bytes: number[]): string {
  return bytes.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(':')
}

/** ArrayBuffer → 十六进制字符串 */
function arrayBufferToHex(buffer: ArrayBuffer, separator = ''): string {
  return [...new Uint8Array(buffer)]
    .map(b => b.toString(16).toUpperCase().padStart(2, '0'))
    .join(separator)
}

/** 十六进制字符串 → ArrayBuffer（奇数长度自动补前导零） */
function hexToArrayBuffer(hex: string): ArrayBuffer {
  let clean = hex.replace(/\s/g, '')
  // 验证仅含有效 HEX 字符，非 HEX 字符的 parseInt 返回 NaN→0 会造成静默数据损坏
  if (!/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error('无效的十六进制字符串: 包含非 HEX 字符')
  }
  if (clean.length % 2 !== 0) clean = '0' + clean
  const bytes = new Uint8Array(clean.length / 2)
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.substring(i * 2, i * 2 + 2), 16)
  }
  return bytes.buffer
}

/** 数字保留 N 位小数 */
function formatNumber(num: number, decimals = 1): string {
  return num.toFixed(decimals)
}

/** 生成简单 ID */
function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 8)
}

/** 字节转可读大小 */
function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export {
  formatTime, formatMac, arrayBufferToHex, hexToArrayBuffer,
  formatNumber, generateId, formatSize,
}
