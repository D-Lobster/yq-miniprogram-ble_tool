/**
 * @file subpkg-tpms/tool.ts
 * @brief TPMS 胎压监测工具声明
 * @date 2026-06-30
 */

import { ToolManifest } from '../common/framework/tool-types'

const manifest: ToolManifest = {
  id: 'tpms',
  name: '胎压监测',
  icon: 'tire',
  description: 'TPMS 胎压传感器数据监测',
  color: '#1677FF',
  category: 'sensor',
  bleMode: 'gatt',
  entryPage: 'pages/mode/index',
  status: 'stable',
  version: '2.0.0',
  scanFilter: {
    // FY-BLETY（飞阳旧版）与 YQ-BLETY（YQ 通用版）双前缀兼容，取公共子串
    nameContains: 'BLETY',
  },
  features: ['胎压/温度/电压实时监测', '阈值告警', '历史记录', '多设备绑定'],
}

export default manifest
