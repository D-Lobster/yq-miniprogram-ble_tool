# YQ BLE Tool 文档索引

本目录只保留可持续维护的产品、协议、架构和使用文档。当前 V5 设备配置规则是 AI 生成配置的权威来源。

## 1. AI 配置与设备 Profile

| 文档 | 用途 |
|---|---|
| [SMART_DEVICE_CONFIG_RULES_V5.md](SMART_DEVICE_CONFIG_RULES_V5.md) | **当前权威规则**：AI 生成 V5 Device Profile 的字段、协议、控件、约束和校验要求 |
| [yq-device-profile.schema.json](yq-device-profile.schema.json) | V5 Device Profile JSON Schema |
| [yq-ble-card.schema.json](yq-ble-card.schema.json) | 旧版 V4 自定义卡片 Schema，供兼容和迁移使用 |
| [AI_PROTOCOL_CONFIG_RULES.md](AI_PROTOCOL_CONFIG_RULES.md) | V4 旧版 AI 配置规则，仅用于历史配置兼容 |
| [YQ_SMART_BLE_IMPORT_AND_USE.md](YQ_SMART_BLE_IMPORT_AND_USE.md) | 配置导入、分享和使用说明 |
| [TS8001_TS8801_AI_DoorLock_Card_V1.json](TS8001_TS8801_AI_DoorLock_Card_V1.json) | 门锁旧版 V1 配置样例，主要用于兼容测试 |

**规则生成链路**

`SMART_DEVICE_CONFIG_RULES_V5.md` + V5 Schema + 测试样例
→ `scripts/generate-ai-config-rules.js`
→ `common/framework/smart-device-config-rules.ts`

不要直接手工修改生成的 TypeScript 常量；修改规则源后运行 `npm run generate:ai-rules`，并执行 `npm run test:ai-rules`。

## 2. BLE 通信与协议

| 文档 | 用途 |
|---|---|
| [BLE_SECURITY_MANAGER.md](BLE_SECURITY_MANAGER.md) | BLE 安全、配对与 Bonding 处理 |
| [JPGU_FILE_TRANSFER_PROTOCOL.md](JPGU_FILE_TRANSFER_PROTOCOL.md) | JPGU 文件传输协议 |

## 3. 工程架构与实现

| 文档 | 用途 |
|---|---|
| [YQ_BLE_TOOL_V4_IMPLEMENTATION.md](YQ_BLE_TOOL_V4_IMPLEMENTATION.md) | 小程序 V4 工程总体实现说明 |
| [YQ_SMART_BLE_ENGINE_P2_GATT_INVENTORY.md](YQ_SMART_BLE_ENGINE_P2_GATT_INVENTORY.md) | GATT 服务与特征清单 |
| [YQ_SMART_BLE_ENGINE_P3_MATCHER.md](YQ_SMART_BLE_ENGINE_P3_MATCHER.md) | 设备 Profile 匹配 |
| [YQ_SMART_BLE_ENGINE_P4_BINDING.md](YQ_SMART_BLE_ENGINE_P4_BINDING.md) | 设备绑定 |
| [YQ_SMART_BLE_ENGINE_P5_RUNTIME.md](YQ_SMART_BLE_ENGINE_P5_RUNTIME.md) | 设备运行时 |
| [YQ_SMART_BLE_ENGINE_P6_UI.md](YQ_SMART_BLE_ENGINE_P6_UI.md) | 动态控制 UI |
| [YQ_SMART_BLE_ENGINE_V5_PROFILE.md](YQ_SMART_BLE_ENGINE_V5_PROFILE.md) | V5 Profile 架构与演进 |

## 4. UI 设计规范

| 文档 | 用途 |
|---|---|
| [YQ_SMART_BLE_UI_DESIGN_SYSTEM_V3.md](YQ_SMART_BLE_UI_DESIGN_SYSTEM_V3.md) | **当前 UI 设计规范**：原始 YQ 测量青绿 #0EA5A0、卡片、布局和动态控制界面 |
| [UI_DESIGN_SYSTEM_V1.md](UI_DESIGN_SYSTEM_V1.md) | V1 历史设计基线，保留用于理解既有原型和演进过程 |

## 5. 研发入口

- 项目结构和开发流程：根目录 [README.md](../README.md)
- 测试样例：根目录 `test-cards/`
- 自动化回归：根目录 `tests/`
- AI 规则生成器：根目录 `scripts/generate-ai-config-rules.js`
- UI 历史原型：根目录 `design-prototype/`；其中 V3 原型仍被视觉回归测试引用，不要随意删除。

## 维护原则

1. V5 规则、Schema、样例和导出常量必须保持一致。
2. 当前规范与历史资料明确区分，不把 V1/V4 文档当成 V5 的权威规则。
3. 测试编译产物只写入 `tmp/`，不提交到 Git。
4. 机器私有配置、交接文件和备份只保留在本地。
