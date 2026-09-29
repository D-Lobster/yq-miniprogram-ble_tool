/**
 * @file subpkg-ota/tool.ts
 * @brief OTA 升级工具声明
 * @date 2026-06-30
 */

import { ToolManifest } from '../common/framework/tool-types'

const manifest: ToolManifest = {
  id: 'ota',
  name: 'OTA 升级',
  icon: 'arrow-up',
  description: 'TS800X 固件远程升级',
  color: '#FF6B35',
  category: 'ota',
  bleMode: 'gatt',
  entryPage: 'pages/scan/index',
  status: 'beta',
  version: '1.0.0',
  scanFilter: {
    services: ['00005453-0000-1000-8000-00805F9B34FB'],
  },
  features: ['固件烧录', 'SHA-256校验', '签名验证', '断点续传'],
}

export default manifest
