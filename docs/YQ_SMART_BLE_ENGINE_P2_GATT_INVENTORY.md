# YQ Smart BLE Engine — P2 GATT Inventory

## 1. 目标与边界

P2 负责完整发现并记录连接设备的 GATT Service / Characteristic 清单，为后续 P3 GATT Matcher 提供可信输入。

本阶段只做发现、归一化、诊断和结构比较，不执行自动端点匹配，不自动读写特征，不订阅 Notify，不改变现有设备控制流程。

## 2. 双接口兼容设计

现有 BleConnector.discoverAllServices() 保持原有 fail-fast 行为，供旧业务继续使用。

新增 BleConnector.discoverGattServicesDetailed()：

1. 获取设备全部 Service。
2. 按平台返回的 Service UUID 逐个请求 Characteristics。
3. 单个 Service 的 Characteristics 请求失败时，记录该 Service 的 error，并继续发现后续 Service。
4. 如果 Service 列表获取失败，或发现期间设备断开/切换，则整次发现失败。
5. 不对失败的 GATT 请求自动重试，避免掩盖真实平台行为。

每项结果包含原始 UUID、Primary 标志、Characteristics 或失败信息。

## 3. Inventory 数据结构

核心文件：common/framework/gatt-inventory.ts

顶层字段：

| 字段 | 说明 |
|---|---|
| schemaVersion | Inventory 数据结构版本，当前为 1 |
| source | 固定 wechat-miniprogram |
| discoveredAt | 发现快照生成时间 |
| status | complete / partial |
| serviceCount | Service 数量 |
| characteristicCount | 成功发现的 Characteristic 数量 |
| services | Service 与 Characteristic 完整清单 |
| diagnostics | 发现异常、UUID 问题和重复项 |

Service 字段：

- uuid：平台原始 Service UUID。
- normalizedUuid：归一化 128-bit UUID；非法值为 null。
- isPrimary：平台返回的 Primary 标志。
- discoveryStatus：success / error。
- characteristics：特征值清单；失败时为空数组。
- error：单个 Service 发现失败原因。
- duplicateUuid：归一化 UUID 是否重复。

Characteristic 字段：

- uuid：平台原始 Characteristic UUID。
- normalizedUuid：归一化 UUID；非法值为 null。
- properties：保留 read / write / writeDefault / writeNoResponse / notify / indicate 六个原始布尔标志。
- propertyNames：按固定顺序生成的可读属性列表。
- duplicateUuid：同一 Service 内归一化 UUID 是否重复。

## 4. 排序与稳定比较

Service 和 Characteristic 按归一化 UUID 排序；非法 UUID 使用原始 UUID 大小写无关排序。

getGattInventoryStructureKey() 生成结构比较键：

- 包含 Service UUID、Primary、发现状态。
- 包含 Characteristic UUID 和全部 Properties。
- 不包含 discoveredAt。
- 不包含平台错误文本。

因此，重复发现的时间不同、平台错误文本略有差异，不会改变相同 GATT 结构的比较键。短 UUID 与对应的 Bluetooth Base UUID 长格式会归一化为同一个比较值。

## 5. 诊断码

| 诊断码 | 含义 | 默认级别 |
|---|---|---|
| NO_SERVICES | 平台没有返回 Service | warning |
| INVALID_SERVICE_UUID | Service UUID 无法归一化 | warning |
| DUPLICATE_SERVICE_UUID | 归一化 Service UUID 重复 | warning |
| CHARACTERISTIC_DISCOVERY_FAILED | 某 Service 的 Characteristics 请求失败 | error |
| INVALID_CHARACTERISTIC_UUID | Characteristic UUID 无法归一化 | warning |
| DUPLICATE_CHARACTERISTIC_UUID | 同一 Service 内 Characteristic UUID 重复 | warning |

单个 Service 的发现失败会让 Inventory 状态变为 partial；UUID 格式或重复问题通过 diagnostics 报告，不会丢弃其他有效数据。

## 6. 隐私和持久化

Inventory 不保存微信 deviceId、设备地址或用户身份数据。

P2 仅返回内存中的快照，不自动写入本地 Storage，也不自动上传。是否保存、如何关联 DeviceProfile，将在后续阶段单独设计。

## 7. 测试覆盖

tests/gatt-inventory-regression.js 覆盖：

1. Service / Characteristic UUID 归一化。
2. Service 与 Characteristic 稳定排序。
3. 六种原始 Properties 完整保留。
4. 重复 Service UUID 检测。
5. 同一 Service 内重复 Characteristic UUID 检测。
6. 非法 Service / Characteristic UUID 诊断。
7. 单 Service 发现失败后继续采集后续 Service。
8. partial / complete / 空 Inventory 状态。
9. 时间戳和输入顺序变化不影响结构比较键。
10. 未连接时拒绝执行发现。

## 8. 本阶段不做

- 不自动判断哪个 Characteristic 是写入端点。
- 不自动判断哪个 Characteristic 是 Notify / Indicate 端点。
- 不读取固件版本。
- 不配置 CCCD 以外的写操作。
- 不执行 GATT 写入或控制命令。
- 不改 CustomGattSession 的连接流程。
- 不改变旧 discoverAllServices() 的行为。

P2 通过后，P3 再基于 Inventory 实现候选端点匹配、优先级与冲突诊断。
