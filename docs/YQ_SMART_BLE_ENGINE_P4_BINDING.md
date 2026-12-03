# YQ Smart BLE Engine — P4 Device Binding

## 1. 目标与边界

P4 把 P1 Device Profile、P2 GATT Inventory、P3 Matcher 串成可执行的 V5 设备检查流程：

1. 使用扫描结果匹配已保存的 Device Profile。
2. 唯一命中时允许自动选中；冲突或证据不足时要求人工处理。
3. 对用户选定的 Profile 和设备建立一次临时 GATT 连接。
4. 发现完整 / 部分 GATT Inventory。
5. 只读取 Profile 明确声明的固件版本 Read Characteristic。
6. 选择固件 / GATT Variant。
7. 解析 Write、RX、Read 候选端点。
8. 输出可交给 P5 Runtime 的 GattProfile。
9. 临时检查连接退出前一定断开。

P4 不启动业务命令，不发送 Write，不订阅 Notify，不保存设备 deviceId，也不改动 V4 CustomBleCard。

## 2. V4 / V5 隔离

当前 subpkg-custom/pages/device-bind/index.ts 是 V4 手动绑定页：

- 接收 cardId。
- 读取 CustomBleCard。
- 扫描并手动选择设备。
- 发现 GATT 后由用户选择端点。
- 保存回 CustomBleCard V4。

P4 不替换此页面，不改变 V4 卡片存储、协议、控件或现有 GATT Session。

V5 使用独立的 DeviceProfileStore 和 DeviceProfileBindingEngine。V4 → V5 迁移仍必须由用户显式执行；历史设备名称 / 广播 UUID 不会自动变成身份规则。

## 3. 扫描广播匹配

核心 API：

matchProfilesForAdvertisement(profiles, device)

输入直接兼容 BleScanner / ScanSession 的设备发现结果：

- deviceId：本机扫描句柄，仅用于本次运行。
- localName / name：身份规则名称证据，优先 localName。
- advertisServiceUUIDs：广播 Service UUID。

函数只做纯逻辑匹配，不启动扫描、不连接设备、不读 GATT、不写入 Store。

总体状态：

| 状态 | 处理 |
|---|---|
| auto-selected | 恰好一个 Profile 命中，且没有其他 Profile 处于证据不足 |
| ambiguous | 多个 Profile 同时命中，必须人工选择 |
| insufficient-evidence | 存在未能判定的 Profile，不自动选择 |
| manual-selection-required | 没有自动身份规则，需要用户选择 |
| not-matched | 没有 Profile 命中 |

一个 Profile 的空 matchRules 不会匹配所有设备，而是进入 manual-selection-required。

多个 Profile 同时命中时，不按列表顺序或名称排序猜测。某个 Profile 命中，但另一个 Profile 因缺少证据无法排除时，也不会自动选择前者。

## 4. 临时 GATT 检查

核心类：

DeviceProfileBindingEngine

调用：

~~~ts
const profiles = deviceProfileStore.list()
const selection = matchProfilesForAdvertisement(profiles, scanDevice)

if (selection.status === 'auto-selected' && selection.selectedProfileId) {
  const profile = deviceProfileStore.get(selection.selectedProfileId)
  if (!profile) throw new Error('Profile 不存在')

  const engine = new DeviceProfileBindingEngine()
  const result = await engine.inspectDevice(profile, scanDevice.deviceId)

  if (result.status === 'ready' && result.gattProfile) {
    // P5 Runtime 接收 result.deviceId + result.gattProfile
  }
}
~~~

inspectDevice() 执行：

1. 校验 V5 Profile。
2. 创建独立 BleConnector 并连接目标设备。
3. 调用 discoverGattServicesDetailed()。
4. 用 buildGattInventory() 构建确定性 GATT 清单。
5. 读取固件版本规则明确声明的 Read Characteristic。
6. 将 Inventory 和 FirmwareVersionEvidence 交给 P3 Matcher。
7. 解析选中 Variant 的端点候选。
8. 仅在端点全部确定时调用 toGattProfile()。
9. 在返回结果或抛出异常之前断开临时连接。

DeviceProfileBindingEngine.cancel() 使当前操作失效；迟到的连接 / 读取结果不能继续产生可用绑定结果。

同一 Engine 同时只允许一个检查操作，避免并发临时连接相互覆盖。

## 5. 固件版本读取约束

只有 variant.match.firmwareVersion 明确声明的 Service + Characteristic 才能被读取。

P1 校验要求该固件版本 Characteristic 同时声明在对应 Variant 的 gatt.read 候选列表中。

读取前再次检查当前 Inventory：

- Service 唯一存在。
- Characteristic 唯一存在。
- Service 的 Characteristics 发现成功。
- Characteristic 实际支持 Read。

同一 UUID 端点跨多个 Variant 声明时，本次检查只读取一次原始数据，再按各规则声明的 encoding 解码。

解码约定：

| encoding | 规则 |
|---|---|
| hex | 每字节两位大写十六进制，连续输出，不加空格 |
| ascii | 逐字节 ASCII 字符；遇到大于 0x7F 的字节视为解码失败 |
| utf8 | 严格 UTF-8 解码；非法字节序列视为解码失败 |

不自动 trim 空格或尾部 NUL。Profile 的 exact / prefixes 必须与解码结果一致。

读取失败或解码失败不伪造版本值：对应 Variant 会保留为 indeterminate，避免误选 fallback 或错误分支。

若版本端点不存在或不支持 Read，P3 可据当前 GATT 证据确定该规则不匹配；若发现过程失败或 UUID 重复，则保持 indeterminate。

## 6. 检查结果

DeviceProfileInspectionResult.status：

| 状态 | 含义 |
|---|---|
| ready | Variant 和所有已配置端点均已确定，存在 gattProfile |
| variant-unresolved | Profile 分支无法安全确定 |
| endpoints-unresolved | Variant 已确定，但 Write / RX / Read 配置不能全部解析 |

结果包含：

- deviceId：当前设备句柄，仅供本次后续连接。
- profileId：选中的 V5 Profile。
- inventory：本次 GATT 发现结果。
- firmwareEvidence：成功读取并解码的版本证据。
- firmwareReadFailures：未能读取 / 解码的原因。
- variantSelection：P3 分支选择结果。
- selectedVariantId：确定的分支。
- endpointResolution：各角色候选解析详情。
- gattProfile：仅在 ready 时产生。

ready 只表示本次临时检查成功，不表示业务 GATT Session 已连接。

## 7. 生命周期与异常处理

- 连接失败：抛出原始连接错误，并执行断开清理。
- GATT 发现失败：抛出发现错误，并执行断开清理。
- 单个 Service 的 Characteristics 发现失败：保留在 partial Inventory，由 P3 判断是否影响 Variant / 端点。
- 固件 Read 失败：记录 firmwareReadFailures，不猜测版本。
- Variant 不确定：返回 variant-unresolved，不继续解析端点。
- 端点不完整：返回 endpoints-unresolved，不生成 GattProfile。
- 用户取消：递增 generation，丢弃迟到结果，清理临时连接。
- 页面销毁时，上层应调用 engine.cancel()。

## 8. 本阶段不做

- 不修改 V4 device-bind 页面。
- 不修改 V4 CustomBleCard Schema。
- 不把 deviceId 写入 DeviceProfileV5 或可分享文件。
- 不把历史 observedDevice 自动升级为身份规则。
- 不自动创建 / 保存 Profile。
- 不自动写入业务命令。
- 不自动订阅 Notify。
- 不把临时检查连接当作正式运行连接。
- 不改变 CustomGattSession.connect() API 或连接时序。

P5 再把 ready 结果交给现有 CustomGattSession，并验证真实运行连接的服务、属性、MTU、Notify 和 Write Queue。

## 9. 自动化测试

tests/device-profile-binding-regression.js 覆盖：

1. 扫描名称 + 广播 UUID 唯一命中。
2. 多 Profile 同时命中时拒绝自动选择。
3. 身份证据不足时拒绝自动选择。
4. 空 matchRules 要求人工选择。
5. exact / prefix 身份不匹配。
6. hex / ascii / utf8 固件版本解码。
7. GATT 指纹临时检查和端点解析。
8. 明确声明的固件版本 Read。
9. 固件 Read 失败时 Variant 保持 indeterminate。
10. 版本端点不存在时确定性地评估 fallback。
11. 连接 / GATT 发现失败后的清理。
12. 取消期间迟到的连接结果被丢弃。
13. 取消后 Engine 可再次执行。
