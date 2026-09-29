/**
 * @file common/ble/ble-file-transfer.ts
 * @brief 已废弃 — BIN 文件传输引擎（BIN_FILE_TRANSFER_PROTOCOL v2）已被 JPGU 帧协议取代。
 *
 * 「文件传输」卡片自 2026-09-09 起切换为 JpguFileTransfer（见同目录
 * jpgu-file-transfer.ts，协议见 docs/JPGU_FILE_TRANSFER_PROTOCOL.md）。
 * 本文件仅作占位并保留类型/函数名兼容，禁止再写新逻辑。
 *
 * @deprecated 使用 common/ble/jpgu-file-transfer.ts
 */

export type { JpguTransferProgress as TransferProgress } from './jpgu-file-transfer'
export { JpguFileTransfer as BleFileTransfer } from './jpgu-file-transfer'
