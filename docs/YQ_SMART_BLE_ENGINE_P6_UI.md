# YQ Smart BLE Engine — P6 自动绑定与控制入口

## 1. 目标

用户体验：**导入配置 → 扫描设备 → 连接成功 → 直接使用。**

页面：subpkg-custom/pages/device-profile/index

首页入口：智能设备引擎 / Smart BLE Engine。

## 2. Profile 导入 / 导出

- 选择微信聊天中的 JSON 文件。
- 使用 parseDeviceProfileText() 校验格式、Schema 和完整 controlPanel。
- 新 ID 直接保存；相同 ID 覆盖前必须确认。
- 导出文件只包含 Device Profile，不包含扫描到的 deviceId。

可控设备 Profile 应包含：
- matchRules：设备广播身份识别。
- variants：固件分支和 GATT 候选端点。
- controlPanel.protocol：命令、校验、接收解析规则。
- controlPanel.controls：运行时控制界面定义。

旧 V5 Profile 缺少 controlPanel 时仍可连接诊断，但没有业务控件。

## 3. 扫描与自动匹配

P6 使用现有 ScanSession / BleScanner，不另建扫描器。

- 扫描时间：20 秒。
- 设备发现回调节流：250 ms。
- 展示设备名称、deviceId、RSSI、Profile 匹配状态。
- 每个扫描结果调用 matchProfilesForAdvertisement()。

唯一确定命中一个 Profile 时，点击设备后自动开始 GATT 检查和连接，不要求用户再选 Profile 或点击编辑卡片。

只有多 Profile 命中、证据不足或 Profile 未配置自动身份规则时，才显示人工 Profile 选择。

明确 not-matched 和 invalid-profile 的 Profile 不进入可选列表。

## 4. 自动 GATT 绑定与正式连接

开始检查前先判断当前 GATT Session：

- 存在 V4 / V5 活动会话时，提示用户确认切换。
- 用户取消时不改变当前会话。

随后执行：

1. DeviceProfileBindingEngine.inspectDevice() 建立临时连接。
2. 获取 GATT Inventory。
3. 读取 Profile 明确声明的固件版本端点。
4. 选择 Variant。
5. 根据 Profile 候选和实际 Properties 自动解析 Write / RX / Read。
6. 只有 inspection.status=ready 才调用 deviceProfileRuntimeSession.connect()。
7. P5 Runtime 重新发现并验证 GATT 端点，协商 MTU 并启用 RX。
8. 连接成功后自动 navigateTo V5 控制页面。

GATT 端点和 Properties 不要求用户再次选择。实际 GATT 不满足配置时停止并报错。

## 5. V5 控制页面

页面：subpkg-custom/pages/control/index?profileId=<profileId>

- 从 DeviceProfileStore 读取 V5 Profile。
- 从 DeviceProfileRuntimeSession 取得当前已验证 GATT 端点和 deviceId。
- 以 Profile 的 controlPanel.protocol 和 controlPanel.controls 构建内存中的控制视图。
- 直接复用现有控件渲染、命令编译、响应匹配、接收解析和日志能力。
- V5 页面隐藏 V4 编辑入口，不创建、不保存、不修改 V4 CustomBleCard。
- V5 Write / Read / RX / Disconnect 全部通过 DeviceProfileRuntimeSession，按 namespaced owner 归属。
- 用户离开控制页面时，释放当前 V5 Session；返回 P6 后可以重新扫描。

controlPanel 缺失的旧 Profile 可以连接，但控制页会明确提示该配置没有业务控件定义。

## 6. V4 隔离与迁移

V5 Profile 使用 DeviceProfileStore 独立存储。V4 卡片仍保存在 CustomCardStore。

V4 → V5 迁移只创建 V5 Profile，不修改 V4 卡片；并将 V4 的协议、控件、主题色和图标复制到 V5 controlPanel。

## 7. 工程变更

- common/framework/device-profile-types.ts：controlPanel 类型和校验。
- common/framework/device-profile-migration.ts：迁移 V4 协议和控件。
- common/framework/device-profile-runtime.ts：暴露已验证 GATT 端点给控制页面。
- subpkg-custom/pages/device-profile/index.ts：唯一匹配自动连接，成功后打开控制页面。
- subpkg-custom/pages/control/index.ts：支持 V5 Profile 运行模式。
- subpkg-custom/pages/control/index.wxml：V5 隐藏编辑入口。

## 8. 验收

自动化：
- Profile / controlPanel 校验、迁移、导入导出。
- P1～P5 原有测试。
- 全项目 TypeScript 检查。
- git diff --check。

仍需微信开发者工具与真机验收：
- WXML 页面编译。
- 扫描唯一命中后自动连接和跳转。
- V5 动态控件渲染。
- Write / Notify / Read 实际通信。
- 离开控制页后的断开和返回扫描。
