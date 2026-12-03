# YQ Smart BLE Engine — P3 Device Profile Matcher

## 1. 目标与边界

P3 消费 Device Profile Schema V5 与 P2 GATT Inventory，完成三类纯逻辑判断：

1. 广播阶段设备身份规则匹配。
2. 连接后固件版本 / GATT 指纹分支选择。
3. 按 Profile 候选顺序解析 Write、RX、Read 端点。

P3 不扫描、不连接、不读取固件版本、不写入、不订阅、不持久化，也不修改 CustomGattSession 的既有通信流程。

## 2. 输入与输出

核心文件：common/framework/device-profile-matcher.ts

输入：

- DeviceProfileV5：来自 P1。
- AdvertisedDeviceEvidence：扫描阶段采集的名称和广播 Service UUID。
- GattInventory：来自 P2。
- FirmwareVersionEvidence：由上层在明确声明的 Read Characteristic 上读取并解码后传入。

输出：

- IdentityMatchResult：身份规则匹配结果。
- VariantSelectionResult：固件 / GATT 分支选择结果。
- DeviceGattEndpointResolution：Write / RX / Read 候选解析结果。
- toGattProfile()：把成功解析结果转换为现有 GattProfile，供未来连接编排层调用。

固件版本证据必须同时包含 Service UUID、Characteristic UUID、encoding 和已解码字符串，避免把其他特征值误当作固件版本。Matcher 还会核对该端点确实存在于当前 Inventory，且设备实际支持 Read；不能只凭传入一段版本字符串就命中分支。同一端点若存在多种 encoding 的证据，只使用与当前规则 encoding 一致的值，不让其他解码格式干扰该分支。

## 3. 广播身份匹配

规则来自 DeviceProfileV5.matchRules。

- advertisedName.exact：名称精确匹配。
- advertisedName.prefixes：名称前缀匹配。
- 同一名称规则中的 exact / prefixes 采用 OR。
- advertisedServiceUuidsAnyOf：广播 UUID 至少命中一个，采用 OR。
- 名称组与广播 UUID 组之间采用 AND。
- UUID 使用项目现有 normalizeUuid() 归一化。
- 名称按字面值、区分大小写匹配，不擅自做模糊匹配。
- 未配置任何身份规则时返回 manual-selection-required，不把历史观测名称升级成身份规则。
- 规则需要的证据缺失时返回 insufficient-evidence。
- 已有证据明确不匹配时返回 not-matched。

身份匹配不是设备安全认证，也不证明设备真实身份；它只执行 Profile 中声明的筛选规则。

## 4. Variant 分支选择

每个非 fallback Variant 的 match 条件按 AND 处理：

- firmwareVersion：匹配同一 Service + Characteristic 的已解码版本值；exact / prefixes 内部 OR。
- gattFingerprint：requiredServiceUuids 全部存在；requiredCharacteristics 全部存在；propertiesAnyOf 至少命中一个实际属性。

选择策略：

1. 评估所有非 fallback Variant。
2. 确定命中的分支中，priority 最高者优先。
3. 如果更高优先级分支证据不足，即使较低分支已经命中，也不提前选择较低分支。
4. 多个同优先级分支同时命中时返回 ambiguous。
5. 只有所有非 fallback 分支均被确定为不匹配时，才选择 fallback。
6. 固件版本证据缺失、编码不一致、同一读取端点出现冲突值，均返回 indeterminate，不猜版本。
7. GATT Inventory 中目标 Service 的 Characteristics 发现失败时，对依赖该 Service 特征值的指纹返回 indeterminate，而不是 not-matched。

Profile 校验器当前禁止重复 priority，因此同优先级冲突属于运行时防御分支。

## 5. GATT 候选端点解析

分别解析：

- gatt.write：只接受 write / writeNoResponse。
- gatt.rx：只接受 notify / indicate。
- gatt.read：只接受 read。

每个角色按候选数组顺序处理：

1. Service 不存在：记录失败，继续下一个候选。
2. Characteristic 不存在：记录失败，继续下一个候选。
3. 候选存在但 Properties 不匹配：记录实际 / 期望属性，继续下一个候选。
4. 候选命中：按该候选 properties 数组顺序选择第一个设备实际支持的属性，并停止。
5. 候选 Service 发现失败：返回 indeterminate，不跳过未知的高优先级候选。
6. Service UUID 或 Characteristic UUID 重复：返回 indeterminate，不猜测实例。

write 属性沿用现有 supportsGattProperty() 语义：设备实际 write 或 writeDefault 均可满足配置中的 write。设备原始 Properties 仍由 P2 Inventory 完整保存。

## 6. 输出状态

Identity：

| 状态 | 含义 |
|---|---|
| matched | 所有已配置身份规则均命中 |
| not-matched | 至少一项证据明确不匹配 |
| insufficient-evidence | 仍缺少必需的广播证据 |
| manual-selection-required | Profile 没有自动身份规则 |

Variant：

| 状态 | 含义 |
|---|---|
| selected | 已选中一个 Variant |
| indeterminate | 证据不足，不安全地猜测分支 |
| ambiguous | 多个同优先级分支同时命中 |
| invalid-profile | Profile 未通过 V5 校验 |

Endpoint：

| 状态 | 含义 |
|---|---|
| selected | 已选中唯一候选及属性 |
| unconfigured | 此角色没有配置候选 |
| not-found | 所有候选明确不存在或属性不匹配 |
| indeterminate | 优先候选存在发现失败或重复 UUID |

DeviceGattEndpointResolution：

- resolved：所有已配置角色均已明确解析，且至少有一个端点命中。
- incomplete：至少一个角色存在 indeterminate。
- unresolved：存在明确未命中的已配置角色，或所有角色均未配置。

## 7. 与现有 GATT Session 的兼容

toGattProfile() 只接受 resolved 结果，并要求 Write 端点已确定。

转换时只传入已经选中的单一 Property，不把未验证的候选列表传给 Session。未来连接编排层仍应调用现有 CustomGattSession；Session 会在实际连接后重新发现并验证目标端点，再执行 MTU、Notify 订阅和写入。

P3 不改变现有 CustomGattSession.connect(cardId, deviceId, profile) API，也不把 Matcher 结果视为设备已连接或 GATT 已可用。

## 8. 自动化测试

tests/device-profile-matcher-regression.js 覆盖：

1. 名称 exact / prefix 和广播 UUID 匹配。
2. 身份规则 AND / OR 语义。
3. 缺失证据和手动选择状态。
4. GATT 指纹匹配与 fallback。
5. 部分 Inventory 产生 indeterminate。
6. 高优先级未确定时阻止低优先级分支提前胜出。
7. 固件版本 exact / prefix、UUID 关联和编码检查。
8. 候选数组顺序和属性偏好顺序。
9. 属性不匹配后继续下一个候选。
10. 高优先级候选发现失败时禁止跳过。
11. 重复 Service / Characteristic 不自动绑定。
12. GattProfile 转换和失败保护。
13. 无效 Profile 拒绝参与匹配。

## 9. 本阶段不做

- 不自动执行固件版本 Read。
- 不自动连接扫描命中的设备。
- 不自动绑定 Profile 到设备。
- 不自动写入或订阅 Notify。
- 不自动修改 V4 CustomBleCard。
- 不修改 CustomGattSession 的连接时序。
- 不对候选端点进行模糊 UUID 匹配。
