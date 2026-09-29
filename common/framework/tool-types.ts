/**
 * @file common/framework/tool-types.ts
 * @brief 工具声明类型 — 所有分包 tool.ts 和首页注册中心的唯一类型来源
 * @date 2026-07-01
 */

/** 工具类别 */
export type ToolCategory = 'sensor' | 'gatt' | 'ota' | 'debug' | 'transfer' | 'utility'

/** 工具成熟度 */
export type ToolStatus = 'stable' | 'beta' | 'internal'

/** 默认扫描过滤条件 */
export interface ToolScanFilter {
  nameContains?: string
  services?: string[]
  /** GATT 类设备设为 true 过滤掉不可连接的广播设备 */
  connectable?: boolean
}

/** 工具声明 — 每个分包 tool.ts 必须默认导出符合此接口的对象 */
export interface ToolManifest {
  /** 唯一标识，如 'ota' */
  id: string
  /** 首页卡片标题 */
  name: string
  /** 首页卡片图标标识（用于 CSS 几何图标类名） */
  icon: string
  /** 卡片副标题（一行） */
  description: string
  /** 卡片主题色 */
  color: string
  /** 工具类别 */
  category: ToolCategory
  /** BLE 工作模式 */
  bleMode: 'broadcast' | 'gatt' | 'both'
  /** 分包内入口页面路径 */
  entryPage: string
  /** 成熟度 */
  status: ToolStatus
  /** 工具版本号 */
  version: string
  /** 默认扫描过滤条件 */
  scanFilter?: ToolScanFilter
  /** 首页能力标签 */
  features?: string[]
}

/** 注册条目 — 关联 manifest 与分包根目录 */
export interface ToolEntry {
  manifest: ToolManifest
  subpackage: string
}
