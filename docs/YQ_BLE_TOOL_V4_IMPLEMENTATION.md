# YQ BLE Tool V4 功能实施记录

## 本轮实施范围

本轮按冻结后的四项独立功能增量修改，保留原有 BLE GATT 会话、HEX / UTF-8 命令、二进制帧解析和卡片 CRUD。

## P01 — BLE 配对控件

已完成：
- 新增 pairing 控件类型。
- 编辑器支持添加、修改配对请求命令和编码。
- 控制台显示独立的“发起配对”按钮。
- 点击后发送卡片配置中的配对请求命令，并记录等待 BLE 安全协商的状态。
- 默认命令模板为 ASCII AT+PAIR=1 + CRLF。

平台边界：
- 当前控件负责发送设备协议定义的配对请求，不把 GATT 写入成功误报为 Bonding 成功。
- 设备固件必须在收到请求后继续发起 SMP / 安全协商，或通过受保护 GATT 操作触发系统安全流程。
- iOS 没有微信小程序通用的主动配对 API；系统配对弹窗由系统安全协商触发。
- Android 的 wx.makeBluetoothPair 是 PIN 配对专用能力，且仅 Android 支持；本轮未将它当作跨平台通用 API。
- 若客户协议需要 PIN、配对 READY 响应或绑定状态查询，后续需基于真实固件协议补充专用流程和真机测试。

## P02 — AI 配置与导入

已完成：
- 新增卡片交换格式：yq-ble-card / formatVersion 1。
- 新增 JSON 文本解析和 256 KB 输入限制。
- 新建设备页面提供空白创建、AI 配置粘贴导入、微信聊天 JSON 文件导入三个入口。
- 首页保留单一“新建设备”卡片，点击进入统一创建入口。
- 新建设备页面增加 AI 配置生成指南，明确先导出专用规则，再将规则与设备通信说明书一起提供给 AI。
- 两种导入方式共用同一套 JSON 解析、卡片校验、重新生成 ID 和本地存储流程。
- 导入时重新生成卡片 ID 和控件 ID。
- 导入时清除设备绑定快照，状态设为 draft。
- 新增 AI 规则文档和 JSON Schema。
- 新增规则导出文件，合并完整 AI 规则与 JSON Schema，供用户直接分享给 AI 使用。
- 空白创建设备首次进入编辑器时自动展开四步配置指引；可收起并再次展开。

文档：
- docs/AI_PROTOCOL_CONFIG_RULES.md
- docs/yq-ble-card.schema.json
- common/framework/ai-config-rules.ts（由上述两份规则源文件生成，供小程序导出）
- scripts/generate-ai-config-rules.js（执行 npm run generate:ai-rules 可重新生成导出内容）

## P03 — ASCII 通信

已完成：
- CommandEncoding 增加 ascii。
- ASCII 严格限制 7-bit 字符。
- 命令模板支持 none / CR / LF / CRLF 结束符。
- 如果模板已带相同结束符，不重复追加。
- HEX 命令禁止配置文本结束符。
- 接收配置支持 HEX / ASCII / UTF-8。
- 文本流支持 Notify 分包拼接、多条消息拆分和缓存上限。
- ASCII 非法字节会报错。
- 文本模式与原有二进制 FrameSchema 解析模式互斥，避免将 ASCII 文本误解析为二进制帧。
- 日志同时保留文本和 HEX 字节表示。

## P04 — 自定义卡片分享

已完成：
- 导出 yq-ble-card JSON 文件并调用 wx.shareFileMessage。
- 导出前清除原设备绑定快照，状态改为 draft。
- 首页设备卡片长按菜单提供“编辑 / 复制 / 分享 / 删除”。
- 分享动作导出 JSON 文件并打开微信文件分享面板。
- 新建设备页面的“从文件导入”用于接收分享的 JSON。
- 分享导入后重新生成卡片 ID / 控件 ID，清除设备绑定快照并设置为草稿，必须重新绑定实际设备。

## 数据结构与兼容性

- CUSTOM_CARD_SCHEMA_VERSION 从 3 升级到 4。
- V1 / V2 / V3 存储卡片迁移到 V4。
- 旧卡片缺少 receiveText 时默认使用 HEX 接收模式。
- 现有 HEX / UTF-8 命令保持兼容。
- V4 配置通过同一套校验、归一化和存储流程。

## 自动化验证

本轮已运行：
- npm test
  - Framework regression tests PASS
  - BLE MTU regression tests PASS
  - findService UUID regression tests PASS
- 对首页、新建设备页、卡片编辑器 TypeScript 文件执行 tsc 检查，通过。
- 新建设备页路由及页面 JSON 配置检查通过。
- AI 规则导出模块与完整 JSON Schema 内容检查通过。
- JSON Schema 文件 JSON 语法检查通过。
- 新增回归覆盖 ASCII 编码、CRLF、重复结束符、非法 ASCII、文本流分包/粘包、UTF-8 文本、缓存溢出、V3 迁移、配置导入导出和配对控件配置。

## 尚需真机验收

1. Android / iOS 微信小程序真实 BLE 连接下的 ASCII 收发。
2. Notify 分包边界与设备实际 CRLF 发送行为。
3. 门锁固件收到 AT+PAIR=1 后是否发起 SMP / 是否触发系统配对流程。
4. Android / iOS Bonding 后重连与加密状态恢复。
5. 微信聊天 JSON 文件分享、接收、导入的完整链路。
6. 导入配置的错误提示和不同基础库版本表现。
7. iOS / Android 微信中导出 AI 规则 TXT 文件并转发给 AI 的完整链路。
8. 空白设备首次进入编辑器的配置指引展示、收起与重新展开。

本轮仅完成代码和自动化测试；尚未在真实门锁硬件和 iOS / Android 手机上完成配对与分享验收。
