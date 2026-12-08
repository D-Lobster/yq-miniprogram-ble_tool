# YQ Smart BLE Engine — Device Profile V5

## 1. 产品目标

**导入配置 → 扫描设备 → 连接成功 → 直接使用。**

用户不需要理解 GATT、Service UUID、Characteristic UUID 或 Characteristic Properties，也不需要进入 V4 卡片编辑器重新配置。

V5 Device Profile 是一份完整的可运行设备配置，包含：

- 设备身份识别规则
- 固件 / GATT Variant
- GATT 服务与特征候选端点
- 应用层通信协议
- 动态控制界面定义

V4 CustomBleCard 继续独立运行。V5 不创建、不保存、不覆盖 V4 卡片；V5 控制页面只把 Profile 转换成内存中的运行视图，实际通信由 V5 Runtime 管理。

## 2. 顶层结构

| 字段 | 作用 |
|---|---|
| schemaVersion | 固定为 5 |
| id / name / description | Profile 身份和说明 |
| matchRules | 广播阶段设备初筛规则 |
| variants | 固件 / GATT 结构分支 |
| controlPanel | 协议、命令和动态控件定义 |
| observedDevice | 历史观测信息，不作为自动识别规则 |
| source | 配置来源和迁移追溯，必须是带 kind 的对象，不允许使用自由文本字符串；可选 description 最多 512 字符 |

controlPanel 为兼容旧版仅连接型 Profile 而保留可选。**新制作的可控制设备 Profile 必须提供 controlPanel.protocol 和 controlPanel.controls。** 缺少 controlPanel 的旧 Profile 可以用于 GATT 连接诊断，但没有业务控件可显示。

### source 来源字段

`source` 必须是对象，不允许直接写成自然语言字符串：

- AI 生成：`{"kind":"ai-generated"}`。
- 小程序手动创建：`{"kind":"manual"}`。
- V4 迁移：`{"kind":"migrated-v4-card","sourceCardId":"原卡片 ID","sourceCardSchemaVersion":4}`。
- 可选 `description` 用于保留来源说明，最多 512 个字符。

导入器兼容早期 AI 生成的字符串型 `source`，会将其规范化为 `kind: "ai-generated"` 并把原文保存在 `description` 中。

## 3. 设备身份匹配

支持：

- advertisedName.exact：广播名称精确匹配。
- advertisedName.prefixes：广播名称前缀匹配。
- advertisedServiceUuidsAnyOf：广播 Service UUID 至少命中一个。

不同条件之间采用 AND；同一列表内部采用 OR。

唯一确定命中一个 Profile 时，点击扫描设备后自动开始连接，不再要求用户选择 Profile。出现多个命中、证据不足或没有自动规则时，才显示人工选择。

空 matchRules 不会自动匹配。历史设备名称和广播 UUID 只保存在 observedDevice，不会自动升级为身份规则。

## 4. Variant 与 GATT 自动匹配

每个 Profile 至少有一个 Variant，最多 16 个。

- fallback=true：必须且只能有一个，priority 固定为 0，不配置 match。
- 其他 Variant：priority 为 1~10000，必须有固件版本或 GATT 指纹匹配条件。
- priority 不允许重复；数值越大，优先级越高。
- 固件版本只允许从明确声明的 Read Characteristic 读取。
- 多个分支同时命中时按 priority 选择；无法确定时停止自动绑定。

每个 Variant 的 gatt 必须包含 write、rx、read 三个数组，可为空。

- write properties：write / writeNoResponse。
- rx properties：notify / indicate。
- read properties：read。
- 每个角色最多 8 个候选端点。
- 数组顺序就是候选优先顺序。
- UUID 在配置校验时归一化为 128-bit 标准格式。
- MTU 合法范围为 23~517。

**Properties 由 Profile 规则提供，GATT Inventory 负责验证实际设备能力。用户不需要在绑定时再次选择 Properties。** 若设备实际属性不满足配置，绑定失败并说明原因，不允许静默猜测替代端点。

## 5. controlPanel：业务协议和动态控制界面

controlPanel 是 V5 Profile 的业务层：

- icon / color：控制页面的图标和主题色。
- protocol：发送校验、接收校验、帧解析、文本编码和分帧规则。
- controls：控制界面需要显示的控件，以及每个控件对应的通信命令和反馈绑定。

控件结构复用已验证的 ControlConfig 数据模型，但不复用 V4 卡片存储：

- button：发送命令
- pairing：发送应用层配对请求
- toggle：开 / 关
- slider：数值调节
- choice：选项选择
- color：颜色控制
- text：文本输入与发送
- display：接收数据显示
- group：分组标题

命令模板支持 HEX、ASCII、UTF-8、变量、行结束符和 CRC / Checksum。接收支持 HEX / ASCII / UTF-8、分帧、字段解析、反馈同步和文本响应规则。

pairing 控件发送的是设备应用层配对命令；除非 Profile 和固件流程另有说明，不能把命令写入成功误认为 BLE SMP Bonding 已完成。

**AI 生成 Profile 时不得臆造 UUID、Properties、命令字节、CRC、字段偏移、比例或单位。必须从设备说明书、协议文档或已验证抓包中提取；缺少依据时标记待确认，不生成可执行猜测。**

### controlPanel 结构示例

以下仅演示字段结构，AA 01 01 55 是占位命令，不代表任何真实门锁协议：

~~~json
{
  "controlPanel": {
    "icon": "lock",
    "color": "#0EA5A0",
    "protocol": {
      "checksum": {
        "algorithm": "none",
        "startOffset": 0,
        "excludeTail": 0,
        "placement": "append",
        "insertOffset": 0,
        "byteOrder": "little"
      },
      "receiveChecksum": {
        "algorithm": "none",
        "startOffset": 0,
        "excludeTail": 0,
        "placement": "append",
        "insertOffset": 0,
        "byteOrder": "little"
      },
      "receiveFrame": {
        "direction": "rx",
        "mode": "single-notify-frame",
        "fields": [],
        "maxFrameLength": 512,
        "lengthAdjustment": 0,
        "checksum": {
          "algorithm": "none",
          "startOffset": 0,
          "excludeTail": 0,
          "placement": "append",
          "insertOffset": 0,
          "byteOrder": "little"
        }
      },
      "lengthAdjustment": 0,
      "receiveText": {
        "encoding": "hex",
        "delimiter": "crlf",
        "maxBufferLength": 1024
      }
    },
    "controls": [
      {
        "id": "unlock",
        "type": "button",
        "label": "开锁",
        "order": 0,
        "command": {
          "encoding": "hex",
          "template": "AA 01 01 55"
        }
      }
    ]
  }
}
~~~

## 6. 自动使用流程

1. 用户导入一份完整 Device Profile JSON。
2. 小程序扫描附近 BLE 设备。
3. 用户点击目标设备；唯一身份匹配时自动选中 Profile。
4. Engine 临时连接并读取 GATT Inventory。
5. 自动选择 Variant，验证 Service / Characteristic / Properties。
6. P5 Runtime 建立正式 GATT Session，并重新发现和验证端点。
7. 自动打开 V5 控制界面。
8. 控制界面按 controlPanel.controls 动态生成控件，按 controlPanel.protocol 编译命令、解析 Notify。
9. 用户直接操作，不进入 V4 编辑器、不重复配置服务特征。

存在匹配冲突或配置不完整时才要求人工处理。GATT 检查失败时不进入可操作状态。

## 7. V4 → V5 迁移

迁移保留原 V4 卡片，不删除、不修改原卡片。

V5 Profile 会复制：

- V4 write / rx / read 端点转换为候选数组。
- expected 转换为 properties。
- MTU。
- icon / color。
- protocol。
- controls。

历史设备名称和广播 UUID 只保存在 observedDevice，不会自动生成身份规则。deviceId 和 lastSeenAt 不进入可分享 Profile。

若旧端点缺少有效 properties 或 UUID，迁移必须失败并说明原因，不允许猜测。

## 8. 兼容性与安全边界

- 旧 V5 Profile 未包含 controlPanel 时仍可导入、匹配和连接，但会显示“未定义控制控件”。
- 新的可控设备 Profile 应包含完整 controlPanel。
- V5 Profile 与 V4 CustomBleCard 独立存储。
- V5 Runtime 使用 yq-v5:<profileId> 作为会话 owner，避免与 V4 cardId 冲突。
- 扫描到的 deviceId 不写入可分享 Profile。
- 不自动发送开锁、解锁、配对等业务命令；只在用户操作对应控件时发送。
