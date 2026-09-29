/**
 * @file subpkg-ring/tool.ts
 * @brief 智能戒指工具声明
 * @date 2026-06-30
 */

import { ToolManifest } from '../common/framework/tool-types'

const manifest: ToolManifest = {
  id: 'ring',
  name: '智能戒指',
  icon: 'ring',
  description: '心率/血氧/步数健康监测',
  color: '#52C41A',
  category: 'gatt',
  bleMode: 'gatt',
  entryPage: 'pages/data/index',
  status: 'beta',
  version: '1.0.0',
  scanFilter: {
    nameContains: 'Ring',
  },
  features: ['心率监测', '血氧检测', 'HRV分析', '步数统计', '活动环'],
}

export default manifest
