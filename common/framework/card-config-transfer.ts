/**
 * @file card-config-transfer.ts
 * @brief 自定义 BLE 卡片配置的文本导入与可分享导出
 */

import { cloneCard } from './custom-card-types'
import type { CustomBleCard } from './custom-card-types'

export const CARD_CONFIG_FORMAT = 'yq-ble-card' as const
export const CARD_CONFIG_FORMAT_VERSION = 1 as const
export const MAX_CARD_CONFIG_TEXT_LENGTH = 256 * 1024

export interface PortableCardConfig {
  format: typeof CARD_CONFIG_FORMAT
  formatVersion: typeof CARD_CONFIG_FORMAT_VERSION
  card: CustomBleCard
}

export function serializeCardConfig(source: CustomBleCard): string {
  const card = cloneCard(source)
  card.device = undefined
  card.status = 'draft'
  card.pinned = false
  return JSON.stringify({
    format: CARD_CONFIG_FORMAT,
    formatVersion: CARD_CONFIG_FORMAT_VERSION,
    card,
  } satisfies PortableCardConfig, null, 2)
}

export function parseCardConfigText(text: string): CustomBleCard {
  if (typeof text !== 'string' || !text.trim()) throw new Error('配置文本不能为空')
  if (text.length > MAX_CARD_CONFIG_TEXT_LENGTH) {
    throw new Error('配置文本超过 256 KB，请检查是否粘贴了多余内容')
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new Error('JSON 格式错误：' + (error as Error).message)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('配置根节点必须是 JSON 对象')
  }

  const root = parsed as Record<string, unknown>
  if (root.format !== undefined) {
    if (root.format !== CARD_CONFIG_FORMAT) throw new Error('文件类型不是 YQ BLE 卡片配置')
    if (root.formatVersion !== CARD_CONFIG_FORMAT_VERSION) throw new Error('卡片交换格式版本不受支持')
    if (!root.card || typeof root.card !== 'object' || Array.isArray(root.card)) {
      throw new Error('配置文件缺少 card 对象')
    }
    return root.card as CustomBleCard
  }
  return root as unknown as CustomBleCard
}
