/**
 * @file subpkg-debug/tool.ts
 * @brief 文件传输工具声明 — JPGU 帧协议
 * @date 2026-09-09
 */

import { ToolManifest } from '../common/framework/tool-types'

const manifest: ToolManifest = {
  id: 'debug',
  name: '文件传输',
  icon: 'wrench',
  description: 'JPGU 帧协议图片/文件下发',
  color: '#0EA5A0',
  category: 'transfer',
  bleMode: 'gatt',
  entryPage: 'pages/index/index',
  status: 'beta',
  version: '1.1.0',
  features: ['JPGU 帧协议文件下发', 'START/DATA/END 分片', 'CRC16-CCITT 帧校验', 'CRC32 整文件校验', '13B ACK/NACK 流控'],
}

export default manifest
