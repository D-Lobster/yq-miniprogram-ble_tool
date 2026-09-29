/**
 * @file ring-connect.ts
 * @brief 智能戒指 BLE 连接共享逻辑 — 避免 data/device 两页面重复
 * @date 2026-07-01
 */

import { BleConnector, BLEService } from '../common/ble/ble-connector'
import {
  PROTOCOL, buildPPGStateCommand, buildPPGModeCommand,
} from './gkvu-protocol'

// ====== 类型 ======

export interface GKVUHandles {
  serviceId: string
  writeCharId: string
  notifyCharId: string
}

// ====== 模块级单例（跨页面共享） ======

let ringConnector: BleConnector | null = null
let ringHandles: GKVUHandles | null = null
/** Ring 工具页面引用计数：退出最后一张页面时自动断开连接 */
let _ringPageRefCount = 0

export function getRingConnector(): BleConnector | null { return ringConnector }
export function getRingHandles(): GKVUHandles | null { return ringHandles }

/** Ring 页面加载时调用，增加引用计数 */
export function addRingPageRef(): void {
  _ringPageRefCount++
}

/** Ring 页面卸载时调用，计数归零时自动断开连接 */
export async function removeRingPageRef(): Promise<void> {
  if (_ringPageRefCount > 0) _ringPageRefCount--
  // 所有 Ring 页面已退出：断开连接，释放 BLE 适配器
  if (_ringPageRefCount <= 0) {
    _ringPageRefCount = 0
    await releaseRingConnector()
  }
}

export async function setRingConnector(c: BleConnector | null, h?: GKVUHandles | null): Promise<void> {
  // 覆盖前断开旧连接，防止资源泄漏
  if (ringConnector && ringConnector !== c) {
    try {
      await ringConnector.disconnect()
    } catch {
      // 忽略断开过程中的错误
    }
  }
  ringConnector = c
  ringHandles = h ?? null
}

/**
 * 释放 Ring BLE 连接资源（重置引用计数）。
 * 其他工具也可主动调用，确保 Ring 不占用蓝牙适配器。
 */
export async function releaseRingConnector(): Promise<void> {
  if (ringConnector) {
    try {
      await ringConnector.disconnect()
    } catch {
      // 忽略断开过程中的错误
    }
  }
  ringConnector = null
  ringHandles = null
  _ringPageRefCount = 0
}

// ====== 服务发现 ======

/** 发现 GKVU 服务并返回特征句柄（含订阅） */
export async function discoverGKVU(connector: BleConnector): Promise<GKVUHandles> {
  const svc = await connector.findService(PROTOCOL.SERVICE_UUID)
  if (!svc) throw new Error('未找到 GKVU 服务 (FEC0)')

  let writeCharId = ''
  let notifyCharId = ''
  for (const ch of svc.characteristics) {
    const uuid = ch.uuid.toUpperCase()
    if (uuid.includes(PROTOCOL.APP_KV_DATA)) writeCharId = ch.uuid
    if (uuid.includes(PROTOCOL.DEVICE_KV_DATA)) notifyCharId = ch.uuid
  }

  if (!writeCharId || !notifyCharId) {
    throw new Error('未找到 GKVU 特征值')
  }

  await connector.subscribeNotify(svc.uuid, notifyCharId)

  return { serviceId: svc.uuid, writeCharId, notifyCharId }
}

// ====== PPG 模式切换 ======

/** 切换 PPG 模式（先关闭 → 设置模式 → 再开启） */
export async function switchPPGMode(
  connector: BleConnector, handles: GKVUHandles, mode: number
): Promise<void> {
  const { serviceId, writeCharId } = handles
  const write = (cmd: ArrayBuffer) => connector.write(serviceId, writeCharId, cmd)

  await write(buildPPGStateCommand(false))
  await write(buildPPGModeCommand(mode))
  await write(buildPPGStateCommand(true))
}

// ====== 命令发送 ======

/** 向已连接的戒指设备发送 GKVU 命令 */
export async function sendCommand(cmd: ArrayBuffer): Promise<void> {
  if (!ringConnector || !ringHandles) {
    throw new Error('BLE 未就绪')
  }
  return ringConnector.write(ringHandles.serviceId, ringHandles.writeCharId, cmd)
}
