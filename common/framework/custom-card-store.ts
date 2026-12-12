/**
 * @file custom-card-store.ts
 * @brief 自定义 BLE 卡片的可靠本地存储与 CRUD
 * @date 2026-07-14
 */

import {
  CUSTOM_CARD_SCHEMA_VERSION,
  cloneCard,
  cloneControl,
  createDefaultFrameSchema,
  createDefaultProtocol,
  createEmptyCard,
  createId,
  getEndpointProperties,
  normalizeUuid,
  validateCard,
} from './custom-card-types'
import type { CustomBleCard, GattEndpoint } from './custom-card-types'
import { validateControlCommand } from './command-codec'
import { validateFrameSchema } from './frame-parser'

const STORAGE_KEY = 'ble_custom_cards_v1'
const BACKUP_KEY = 'ble_custom_cards_v1_backup'

interface CardEnvelope {
  schemaVersion: typeof CUSTOM_CARD_SCHEMA_VERSION
  cards: CustomBleCard[]
}

function migrateCard(raw: unknown): CustomBleCard {
  if (!raw || typeof raw !== 'object') throw new Error('卡片配置格式无效')
  const source = raw as Omit<CustomBleCard, 'schemaVersion' | 'protocol'> & {
    schemaVersion: number
    protocol?: Partial<CustomBleCard['protocol']>
  }
  if (source.controls !== undefined && !Array.isArray(source.controls)) {
    throw new Error('控件列表必须是数组')
  }
  const controls = (source.controls || []).map(control => control.type === 'display'
    ? { ...control, commandOffset: control.commandOffset ?? -1, commandValue: control.commandValue ?? 0 }
    : control)
  if (source.schemaVersion === 1) {
    return { ...source, controls, schemaVersion: CUSTOM_CARD_SCHEMA_VERSION, protocol: createDefaultProtocol() }
  }
  if (![2, 3, CUSTOM_CARD_SCHEMA_VERSION].includes(source.schemaVersion) || !source.protocol) {
    throw new Error('卡片配置版本不受支持')
  }
  const defaults = createDefaultProtocol()
  const receiveChecksum = source.protocol.receiveChecksum || defaults.receiveChecksum
  return {
    ...source,
    controls,
    schemaVersion: CUSTOM_CARD_SCHEMA_VERSION,
    protocol: {
      checksum: source.protocol.checksum || defaults.checksum,
      receiveChecksum,
      receiveFrame: source.protocol.receiveFrame || createDefaultFrameSchema(receiveChecksum),
      lengthAdjustment: source.protocol.lengthAdjustment ?? defaults.lengthAdjustment,
      receiveText: source.protocol.receiveText || defaults.receiveText,
    },
  }
}

function writeCards(cards: CustomBleCard[]): void {
  writeEnvelope({ schemaVersion: CUSTOM_CARD_SCHEMA_VERSION, cards })
}

function sortCards(cards: CustomBleCard[]): CustomBleCard[] {
  return cards.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
}

function normalizeEndpoint(endpoint?: GattEndpoint): GattEndpoint | undefined {
  if (!endpoint) return undefined
  const { expected: _legacyExpected, ...rest } = endpoint
  return {
    ...rest,
    serviceUuid: normalizeUuid(endpoint.serviceUuid),
    characteristicUuid: normalizeUuid(endpoint.characteristicUuid),
    properties: getEndpointProperties(endpoint),
  }
}

function normalizeCard(input: CustomBleCard, touchUpdatedAt = true): CustomBleCard {
  const now = Date.now()
  const source = cloneCard(input)
  const card: CustomBleCard = {
    ...source,
    schemaVersion: CUSTOM_CARD_SCHEMA_VERSION,
    name: source.name.trim(),
    color: source.color.toUpperCase(),
    description: (source.description || '').trim(),
    gatt: {
      ...source.gatt,
      write: normalizeEndpoint(source.gatt?.write),
      rx: normalizeEndpoint(source.gatt?.rx),
      read: normalizeEndpoint(source.gatt?.read),
    },
    protocol: {
      ...source.protocol,
      receiveFrame: {
        ...source.protocol.receiveFrame,
        checksum: { ...source.protocol.receiveChecksum },
      },
    },
    controls: source.controls
      .sort((a, b) => a.order - b.order)
      .map((control, index) => ({ ...control, order: index })),
    createdAt: source.createdAt || now,
    updatedAt: touchUpdatedAt ? now : (source.updatedAt || now),
  }
  const result = validateCard(card)
  if (!result.valid) throw new Error(result.errors.join('\n'))
  const frameErrors = validateFrameSchema(card.protocol.receiveFrame)
  if (frameErrors.length > 0) throw new Error(frameErrors.join('\n'))
  for (const control of card.controls) {
    try {
      validateControlCommand(control, card.protocol)
    } catch (e) {
      throw new Error(`${control.label}：${(e as Error).message}`)
    }
  }
  return card
}

function parseEnvelope(raw: unknown): CardEnvelope {
  if (raw === '' || raw === undefined || raw === null) {
    return { schemaVersion: CUSTOM_CARD_SCHEMA_VERSION, cards: [] }
  }
  if (!raw || typeof raw !== 'object') throw new Error('卡片存储数据已损坏')
  const envelope = raw as Partial<CardEnvelope>
  if (![1, 2, 3, CUSTOM_CARD_SCHEMA_VERSION].includes(Number(envelope.schemaVersion)) || !Array.isArray(envelope.cards)) {
    throw new Error('卡片存储版本不受支持')
  }
  const ids = new Set<string>()
  const cards = envelope.cards.map(card => {
    const normalized = normalizeCard(migrateCard(card), false)
    if (ids.has(normalized.id)) throw new Error(`发现重复卡片 ID：${normalized.id}`)
    ids.add(normalized.id)
    return normalized
  })
  return { schemaVersion: CUSTOM_CARD_SCHEMA_VERSION, cards }
}

function readRaw(key: string): unknown {
  try { return wx.getStorageSync(key) } catch (e) { throw new Error(`读取卡片失败：${(e as Error).message}`) }
}

function writeEnvelope(envelope: CardEnvelope): void {
  const previous = readRaw(STORAGE_KEY)
  try {
    if (previous !== '' && previous !== undefined) wx.setStorageSync(BACKUP_KEY, previous)
    wx.setStorageSync(STORAGE_KEY, envelope)
  } catch (e) {
    try {
      if (previous !== '' && previous !== undefined) wx.setStorageSync(STORAGE_KEY, previous)
    } catch (_rollbackError) { /* 保留原始写入错误 */ }
    throw new Error(`保存卡片失败：${(e as Error).message}`)
  }
}

export class CustomCardStore {
  list(): CustomBleCard[] {
    try {
      return sortCards(parseEnvelope(readRaw(STORAGE_KEY)).cards)
    } catch (primaryError) {
      const backup = readRaw(BACKUP_KEY)
      if (backup !== '' && backup !== undefined) {
        try {
          const recovered = parseEnvelope(backup)
          try { wx.setStorageSync(STORAGE_KEY, recovered) } catch (_restoreError) { /* 仍可使用内存恢复结果 */ }
          return sortCards(recovered.cards)
        } catch (_backupError) { /* 使用主错误 */ }
      }
      throw primaryError
    }
  }

  get(id: string): CustomBleCard | undefined {
    return this.list().find(card => card.id === id)
  }

  /** Drafts live in the editor until saved or successfully bound. */
  create(): CustomBleCard {
    return createEmptyCard()
  }

  validateDraft(input: CustomBleCard): CustomBleCard {
    return normalizeCard(input, false)
  }

  save(input: CustomBleCard): CustomBleCard {
    const card = normalizeCard(input)
    const cards = this.list()
    const index = cards.findIndex(item => item.id === card.id)
    if (index === -1) cards.push(card)
    else cards[index] = card
    writeCards(cards)
    return card
  }

  remove(id: string): void {
    const cards = this.list()
    const remaining = cards.filter(card => card.id !== id)
    if (remaining.length !== cards.length) writeCards(remaining)
  }

  previewImport(raw: unknown): CustomBleCard {
    const source = migrateCard(raw)
    const now = Date.now()
    const imported: CustomBleCard = {
      ...source,
      id: createId('card'),
      status: 'draft',
      device: undefined,
      pinned: false,
      controls: source.controls.map(control => ({
        ...cloneControl(control),
        id: createId('control'),
      })),
      createdAt: now,
      updatedAt: now,
    }
    return normalizeCard(imported)
  }

  commitImportPreview(preview: CustomBleCard): CustomBleCard {
    const normalized = normalizeCard(preview, false)
    const cards = this.list()
    if (cards.some(card => card.id === normalized.id)) {
      throw new Error('导入预览已存在，请重新生成预览后再试')
    }
    writeCards([...cards, normalized])
    return normalized
  }

  importCard(raw: unknown): CustomBleCard {
    return this.commitImportPreview(this.previewImport(raw))
  }

  duplicate(id: string): CustomBleCard {
    const cards = this.list()
    const source = cards.find(card => card.id === id)
    if (!source) throw new Error('找不到要复制的卡片')
    const now = Date.now()
    const copy: CustomBleCard = {
      ...source,
      id: createId('card'),
      name: source.name.slice(0, 21).replace(/[\uD800-\uDBFF]$/, '') + ' 副本',
      status: 'draft',
      device: undefined,
      controls: source.controls.map(control => ({ ...cloneControl(control), id: createId('control') })),
      createdAt: now,
      updatedAt: now,
    }
    const normalized = normalizeCard(copy)
    writeCards([...cards, normalized])
    return normalized
  }
}

export const customCardStore = new CustomCardStore()
