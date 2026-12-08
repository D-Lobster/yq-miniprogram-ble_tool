# YQ Smart BLE — 统一设备配置导入与使用流程

## 产品原则

用户只认识「设备配置」，不需要了解内部配置代际、Profile、GATT Matcher 或 Runtime。

首页不再提供独立的 Smart BLE Engine 入口。引擎作为底层能力，在设备导入、扫描、连接和控制过程中自动工作。

## 用户入口

首页「设备配置」区域：
- 既有自定义设备卡片。
- 智能导入的设备配置。
- 新建设备。

「新建设备」页面：
1. 空白创建设备。
2. AI 配置导入。
3. 从文件导入。

AI 配置导入与从文件导入共用同一个智能解析器。AI 规则导出也在该页面提供。

## 统一解析

实现：common/framework/smart-device-config-transfer.ts

当前支持：
- YQ BLE Card 文件封装：format=yq-ble-card。
- 裸 BLE Card 对象：schemaVersion=4。
- Device Profile 文件封装：format=yq-ble-device-profile。
- 裸 Device Profile 对象：schemaVersion=5。
- 包含 card 或 profile 子对象的兼容包装结构。

所有可控设备配置最终归一化为内部统一运行模型。旧卡片的协议、命令、控件、GATT UUID、Properties 和 MTU 由迁移适配器转换；原有文件不被修改。

若配置缺少控制界面定义、必要 Properties、UUID 或通信字段，导入时返回明确错误，不臆造端点或命令。

## 导入后的操作

1. 粘贴 JSON 或选择 JSON 文件。
2. 统一解析、校验并展示预览。
3. 用户确认后保存。
4. 自动打开扫描页面并开始扫描。
5. 用户点击目标 BLE 设备。
6. 若导入时已确定目标配置，系统直接使用该配置进行连接后 GATT 验证；若存在明确身份规则冲突则拒绝连接。
7. 自动匹配 Service、Characteristic 和 Properties。
8. 建立正式连接并打开控制页面。
9. 控制界面直接由配置生成，不要求再次编辑卡片或选择服务特征。

## 首页配置卡片

智能导入的配置与原有设备卡片显示在同一「设备配置」区域：
- 点击配置：若已连接则进入控制页，否则打开扫描并连接流程。
- 长按配置：可扫描连接或分享配置。
- 不再显示单独的「智能设备引擎」卡片。

## AI 规则

AI 规则文件：YQ_Smart_BLE_Device_Config_Rules.txt

规则强调：
- GATT UUID 和 Properties 必须来自说明书或实测。
- HEX / ASCII / UTF-8 必须区分。
- CRC、帧结构、响应、字段偏移必须有依据。
- 不得猜测命令、单位、比例或设备身份。
- 必须提供通信协议和控制控件，才能实现导入后直接使用。

## 自动化验收

npm test
npx tsc --noEmit
git diff --check

另需微信开发者工具和真机验证：
- 两种入口导入旧卡片文件与新设备配置文件。
- 预览、保存、重复配置覆盖。
- 导入后自动开始扫描。
- 点击设备后自动 GATT 检查、连接和跳转控制页。
- 控制命令 Write、ASCII、Notify 和 Read 实测。
