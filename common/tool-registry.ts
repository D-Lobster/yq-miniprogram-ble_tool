/**
 * @file tool-registry.ts
 * @brief 工具注册中心 — 核心扩展点。工具 manifest 的唯一数据源。
 *
 *   微信小程序限制主包不能静态 import 分包代码（分包懒加载），
 *   因此 TOOL_LIST 在此集中维护。各分包 tool.ts 为类型校验镜像。
 *   新增工具步骤：① 写 subpkg-xxx/tool.ts ② 在此 TOOL_LIST 加一行 ③ app.json 加分包。
 *
 * @date 2026-06-30
 */

import { ToolEntry } from './framework/tool-types'
export type { ToolEntry }

/** ====== 工具注册列表（新增工具在这里加一行）====== */
const TOOL_LIST: ToolEntry[] = [
  {
    subpackage: 'subpkg-tpms/',
    manifest: {
      id: 'tpms',
      name: '胎压监测',
      icon: 'tire',
      description: 'TPMS 胎压传感器数据监测',
      color: '#1677FF',
      category: 'sensor',
      bleMode: 'broadcast',
      entryPage: 'pages/list/index',
      status: 'stable',
      version: '1.0.0',
      scanFilter: { nameContains: 'YT' },
      features: ['胎压/温度实时监测', '阈值告警', '历史记录', '多设备绑定'],
    },
  },
  {
    subpackage: 'subpkg-ring/',
    manifest: {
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
      scanFilter: { nameContains: 'Ring', connectable: true },
      features: ['心率监测', '血氧检测', 'HRV分析', '步数统计', '活动环'],
    },
  },
  {
    subpackage: 'subpkg-ota/',
    manifest: {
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
      scanFilter: { services: ['00005453-0000-1000-8000-00805F9B34FB'], connectable: true },
      features: ['固件烧录', 'SHA-256校验', '签名验证', '断点续传'],
    },
  },
  {
    subpackage: 'subpkg-debug/',
    manifest: {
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
    },
  },
]

export function getAllTools(): ToolEntry[] {
  return TOOL_LIST
}

export function getToolById(id: string): ToolEntry | undefined {
  return TOOL_LIST.find(t => t.manifest.id === id)
}
