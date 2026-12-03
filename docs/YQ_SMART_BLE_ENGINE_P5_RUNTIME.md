# YQ Smart BLE Engine — P5 Runtime Integration

## 1. 目标与边界

P5 将 P4 的 ready 检查结果交给现有 CustomGattSession，建立正式业务连接：

1. 只接受 P4 status=ready 且带有 gattProfile 的结果。
2. 使用 V5 profileId 作为 GATT Session owner ID。
3. 调用现有 CustomGattSession.connect(profileId, deviceId, gattProfile)。
4. 由现有 Session 重新连接并重新发现 GATT。
5. 重新验证 Write / RX / Read Properties。
6. 沿用现有 MTU 协商、Notify 订阅、WriteQueue 和 Read 路径。
7. 统一处理断连、页面退出、取消和会话所有权。

P5 不复制一套 BLE Connector，不修改 CustomGattSession 的连接时序，也不改变 V4 卡片协议和控件逻辑。

## 2. 复用现有单活动 GATT Session

运行适配器默认使用 app-wide customGattSession 单例，而不是创建第二套独立 GATT Session。

原因：

- V4 自定义卡片已经使用该单例。
- app.ts 的 onHide() 已通过该单例执行 background 断开。
- CustomGattSession 本身实现单活动会话切换。
- V5 不应绕开已有的后台清理和会话互斥策略。

V5 使用 yq-v5:<profileId> 作为 CustomGattSession 的 namespaced owner ID。运行适配器对外仍返回原始 profileId。命名空间避免导入的 V5 Profile ID 与 V4 cardId 偶然相同而发生会话归属冲突；owner ID 只用于回调归属，不会写回 V4 卡片。

V4 和 V5 共用同一个单活动 GATT Session：切换所有者时沿用现有 switch 断开行为；V5 适配器只允许操作自己拥有的会话，不能误断开后来接管会话的 V4 页面。

## 3. 核心 API

文件：

common/framework/device-profile-runtime.ts

默认单例：

deviceProfileRuntimeSession

也可以注入测试 Transport：

~~~ts
const runtime = new DeviceProfileRuntimeSession(customGattSession)
~~~

正式连接：

~~~ts
const inspection = await bindingEngine.inspectDevice(profile, deviceId)

if (inspection.status !== 'ready' || !inspection.gattProfile) {
  // 展示 variant / endpoint 未确定的原因，不进入正式连接
  return
}

await deviceProfileRuntimeSession.connect(inspection)
~~~

连接参数来源：

- profileId：P4 检查结果中的 V5 Profile ID。
- deviceId：本次扫描到的设备句柄。
- gattProfile：P3 已确定的端点及其单一选中 Property。

## 4. 正式连接二次验证

P4 临时检查与 P5 正式连接之间存在断开 / 重连，因此 P4 的 Inventory 不是永久有效的 GATT 缓存。

P5 不直接复用临时 BLE 连接，也不跳过 GATT 验证。

CustomGattSession.connect() 会重新执行：

1. 建立 BLE GATT 连接。
2. 发现所有 Service / Characteristic。
3. 按 P4 已选定的端点重新查找目标 Characteristic。
4. 重新验证实际 Properties。
5. 对 Write 端点解析最终 Write / Write Without Response 模式。
6. 按配置检查 / 协商 MTU。
7. 注册 Notify 接收回调。
8. 订阅配置的 RX 端点。
9. 状态进入 ready。

如果设备在 P4 检查后更换固件、GATT 数据库变化、端点消失或 Properties 不一致，正式连接会失败，不会沿用旧检查结果强行通信。

## 5. 运行时接口

DeviceProfileRuntimeSession 提供：

| API | 行为 |
|---|---|
| connect(inspection) | 仅接受 P4 ready 结果并建立正式连接 |
| write(payload, mergeKey?) | 委托现有 WriteQueue |
| waitForWrites() | 等待当前写队列完成 |
| read() | 使用已配置的 Read 端点 |
| disconnect(reason) | 只断开当前适配器拥有的会话 |
| disconnectProfile(profileId, reason) | 只断开指定 Profile，返回是否成功 |
| onStateChange(callback) | 订阅当前 V5 Profile 的 Session 状态 |
| onReceive(callback) | 订阅当前 V5 Profile 的 RX 数据 |
| dispose() | 按 pageUnload 原因释放当前 V5 会话 |

currentProfileId / currentDeviceId 只有在底层 Session 仍由当前 V5 Profile 持有时才返回有效值。

当 V4 页面接管底层单例时，V5 适配器不会继续报告自己处于 ready，也不会把 V4 的 RX 数据转发给 V5 调用方。

## 6. 取消与资源所有权

- connect 前检查 P4 结果状态及必需字段。
- 每次连接分配 generation，旧连接结果不能覆盖新连接。
- disconnect 会使正在进行的 connect 失效。
- 若底层 Transport 在取消后仍迟到完成连接，适配器只关闭仍属于该 Profile 的会话。
- 若底层 Session 已由其他 V4 / V5 owner 接管，旧适配器不能断开新 owner。
- 意外断连 / 错误状态后，currentProfileId 对外返回空并禁止读写；保留底层 owner key，允许 disconnectProfile() 清理残留 Session。
- app 进入后台仍由 app.ts 现有 onHide() 统一断开单例。
- 页面退出时调用 dispose() 或 disconnectProfile(profileId, 'pageUnload')。

## 7. 本阶段不做

- 不修改 V4 control 页面。
- 不修改 app.ts 后台断开逻辑。
- 不改变 CustomGattSession 的公开 API。
- 不重新实现 BLE 连接、MTU、Notify 或 WriteQueue。
- 不自动执行任何业务命令。
- 不自动保存设备绑定记录。
- 不新增 V5 设备控制 UI。

P5 提供稳定运行适配层。V5 Profile 管理 / 绑定页面和控制 UI 可在后续页面集成阶段单独实现。

## 8. 自动化测试

tests/device-profile-runtime-regression.js 覆盖：

1. 非 ready 的 P4 检查结果不能连接。
2. 缺少 GattProfile 时拒绝连接。
3. profileId / deviceId / GattProfile 正确传入现有 Session。
4. Write / Read / WaitForWrites 委托。
5. RX 与状态回调按 Profile owner 隔离。
6. Profile 级断开与所有权保护。
7. 正式连接失败后释放运行所有权。
8. 意外断连后 currentProfileId / currentDeviceId 对外返回空。
9. V4 接管会话后，V5 不误写、不误断开。
10. V4 cardId 与 V5 profileId 即使字面相同，也不会发生 owner 冲突。
11. 意外断连后禁止继续读写，并允许显式清理残留 Session。
12. 取消后迟到的连接会被关闭。
