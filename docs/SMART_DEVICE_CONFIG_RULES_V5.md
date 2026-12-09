# YQ Smart BLE Device Profile V5 · AI 配置生成规则

版本：V5 / Device Profile Schema 5
适用对象：YQ BLE 小程序自定义设备配置
权威来源：本文件 + `docs/yq-device-profile.schema.json` + `test-cards/*_V5.json`

> 本文件是新设备配置生成的唯一规则入口。旧版 V4 Card 规则仅用于解释历史文件兼容，不得再作为新配置的输出格式。

## 1. 任务边界与工作流程

你是 BLE 协议配置工程师。根据用户提供的设备说明书、GATT 表、协议文档、抓包和实测记录，生成可被 YQ BLE 小程序导入的声明式设备配置。

推荐分两轮完成：

1. **资料核对轮**：提取设备身份、GATT、协议帧、命令、响应、字段映射和单位。逐项引用说明书页码/表号或抓包证据；列出缺失项与风险，不生成猜测配置。
2. **配置生成轮**：仅在必要信息足够时生成一份 V5 JSON。若仍缺少会影响连接、写入、解析或安全的参数，先提问，不要输出半成品。

小程序导入器会对整段文本执行 JSON 解析。因此最终交付必须是**单个裸 JSON 对象**：从第一个左花括号开始，到最后一个右花括号结束；不得附加 Markdown 围栏、解释文字、第二个对象或 JSON 之后的说明。资料核对结果应在另一轮单独说明。

## 2. 固定输出结构

新生成的配置必须使用裸 V5 Device Profile，不要输出 V4 `yq-ble-card` 包装：

- `schemaVersion`: 固定为 `5`。
- `id`: 稳定、唯一、英文/数字/下划线 ID。
- `name`: 设备显示名称，1～64 字符。
- `description`: 可选，最多 256 字符。
- `matchRules`: 设备身份匹配规则；证据不足时可为空对象。
- `variants`: 一个或多个固件/GATT 分支，必须恰好一个 fallback。
- `controlPanel`: 必须包含 `protocol` 和 `controls`。没有可执行控件时允许空数组，但不得虚构控件。
- `source`: AI 生成时必须为对象 `{"kind":"ai-generated"}`，可附真实来源说明。

V5 顶层结构示意（仅说明字段层级，不是可直接导入的完整配置）：

```json
{
  "schemaVersion": 5,
  "id": "example_device",
  "name": "设备名称",
  "matchRules": {},
  "variants": [
    {
      "id": "default",
      "priority": 0,
      "fallback": true,
      "gatt": { "write": [], "rx": [], "read": [] }
    }
  ],
  "controlPanel": {
    "protocol": {},
    "controls": []
  },
  "source": { "kind": "ai-generated" }
}
```

## 3. 设备身份与 variants

### 3.1 matchRules

只使用可靠、稳定且来自资料或实测的身份信息：

- `advertisedName.exact`: 广播名称精确匹配列表。
- `advertisedName.prefixes`: 广播名称前缀列表。
- `advertisedServiceUuidsAnyOf`: 广播 Service UUID 列表。

不同条件组按 AND 关系组合，同一列表内部按 OR 匹配。扫描记录中的临时名称、手机本地 deviceId、MAC 地址或一次性观测值，不得擅自提升为型号识别规则。确实无法通过广播确定型号时，允许 `matchRules: {}`，连接后仍需进行 GATT 校验。

### 3.2 variants

每个分支包含 `id`、`priority`、`fallback`、`gatt`，可选 `label` 和 `match`。

- 必须且只能有一个 `fallback: true` 分支；其 `priority` 必须为 0，且不得配置 `match`。
- 其他分支必须有 `match`，优先级为 1～10000 且互不重复。
- `match.firmwareVersion` 必须指向真实可读的 Service/Characteristic；该端点还必须同时出现在本分支 `gatt.read` 中。
- `match.gattFingerprint` 可按必需 Service UUID 或 Characteristic 属性组合识别固件差异。
- 分支优先级和唯一 fallback 由导入器再次校验。

### 3.3 GATT 候选端点

V5 的端点使用数组，不是 V4 的单个对象：

- `gatt.write`: 手机写入设备，属性仅允许 `write` / `writeNoResponse`。
- `gatt.rx`: 设备 Notify/Indicate 上报，属性仅允许 `notify` / `indicate`。
- `gatt.read`: 手机主动读取，属性仅允许 `read`。
- 每个数组最多 8 个候选端点；每个端点必须有 `serviceUuid`、`characteristicUuid`、`properties`。
- 候选数组顺序就是偏好顺序。只写入设备真实支持且资料明确的属性，不得通过名称推测。
- `mtu` 可选，范围 23～517；不清楚时省略。

运行时会发现真实 GATT Properties，并从候选中选择受设备支持的端点。配置中没有的端点不会被自动猜测。

## 4. controlPanel.protocol

`protocol` 必须按实际协议填写：

- `checksum`: 发送校验。
- `receiveChecksum`: 接收校验。
- `receiveFrame`: 接收帧定义，包含方向、模式、字段、最大帧长、长度修正和校验。
- `lengthAdjustment`: 发送长度字段修正值。
- `receiveText`: 可选的文本接收编码与分帧配置。

支持校验算法：`none`、`sum8`、`sum8_twos_complement`、`xor8`、`crc8_maxim`、`crc8_atm`、`crc16_modbus`、`crc16_ccitt_false`。校验初值、覆盖范围、排除尾部、插入位置、字节序必须有资料依据；未知时不能猜 CRC，应使用经确认的安全配置或先提问。

接收帧模式：`raw`、`single-notify-frame`、`fixed-frame`、`length-field-frame`。字段偏移从 0 开始。字段 kind 支持 `header`、`length`、`fixed`、`value`、`array`、`checksum`、`tail`。字段名称必须唯一；固定字段提供 `fixedBytes`，数值字段提供正确的 `valueType`。长度字段、帧长和校验范围必须能按样本复算。

文本接收模式的 `receiveText.encoding` 为 `ascii` / `utf8`，或使用 `hex` 表示二进制；分隔符为 `none` / `cr` / `lf` / `crlf`。文本可能跨 Notify 分包或一次 Notify 包含多条记录，必须根据协议配置缓存与分帧。不要把文本响应当作二进制 FrameSchema 字段。

## 5. 控件定义

`controlPanel.controls` 最多 20 项，包含 group 分组记录。每项至少有 `id`、`type`、`label`、`order`。控件必须有真实协议依据；不允许用 UI 控件伪装未实现的设备功能。

支持类型及关键字段：

| type | 用途 | 必需业务字段 |
|---|---|---|
| `button` | 发送一次命令 | `command` |
| `toggle` | 开关 | `onCommand`、`offCommand` |
| `slider` | 连续/松手数值调节 | `min`、`max`、`step`、`protocolMin`、`protocolMax`、`sendMode`、`throttleMs`、`command` |
| `choice` | 离散选项 | `options`、`command` |
| `color` | 颜色设置 | `initialValue`、`command` |
| `text` | 文本输入发送 | `maxLength`、`command` |
| `display` | 设备上报数据显示 | `commandOffset`、`commandValue`、`byteOffset`、`valueType`、`scale`、`offset` |
| `group` | 页面分区标题 | 无额外字段 |

新生成 V5 不得创建 `pairing` 控件。历史 V4 文件中的 pairing 只作为兼容数据迁移；当前运行页会隐藏旧 pairing，不会发送该命令。BLE SMP/Bonding 与设备应用层命令不是同一概念，不能把 GATT 写入成功描述为系统配对完成。

### 5.1 command

命令对象包含：

- `encoding`: `hex`、`ascii` 或 `utf8`。
- `template`: 命令模板。
- `valueType`: 可选数值类型。
- `lineEnding`: 文本结束符，`none` / `cr` / `lf` / `crlf`。
- `response`: 可选文本响应规则，包含 `match`、`success`、可选 `failure` 和 `timeoutMs`。

HEX 模板使用真实字节，可按运行时支持的变量定义数值字段；ASCII/UTF-8 模板使用真实字符及结束符。HEX 不得配置文本结束符。模板变量、命令字节和响应匹配串必须来自协议。无序列号或命令回显时，不得用多个命令都会返回的通用 OK/READY 作为唯一确认。

### 5.2 显示字段与反馈

- display 可通过 `fieldName` 绑定 receiveFrame 中已定义的数值字段；也可通过 `commandOffset`、`commandValue` 和 `byteOffset` 从匹配响应中解析。
- `valueType` 必须明确大小端和有无符号；`scale`、`offset`、`unit` 必须来自说明书或可复算的实测。
- `textBinding` 只用于明确的文本响应提取，必须提供可靠前缀和必要的分隔/索引/映射。
- 可执行控件可选 `feedback`，用于按真实设备回报确认期望值。发送成功不等于设备执行成功。
- 未确认的物理单位不得猜测。例如协议只提供卡路里原始值时，标签应明确为原始值，不得擅自标成 kcal。

## 6. 页面模板与 UI 语义（AI 必须认真设计）

UI 字段只影响呈现，不改变 BLE 命令、数据解析、发送时序或设备行为。**V5 配置不只是协议映射，也承担设备界面的信息架构描述。** AI 在完成协议核对后，必须结合设备真实功能、字段含义、单位、上报方式和操作频率，为每个控件设计合适的显示名称、简短说明、语义角色和分组。不得只把协议字段名原样堆到页面，也不得为了美观虚构功能或数据。

### 6.1 标准自适应页面（默认推荐）

省略 `controlPanel.ui` 或使用 `{"template":"standard"}`。所有设备默认采用统一的自适应页面。UI 引擎按控件语义组织“实时状态、快捷操作、参数设置、工作模式、设备工具”等区域；设备类别和名称不决定固定布局。

AI 应尽量为语义明确的控件提供 `ui.role`，并按真实功能设置 `ui.group`。不明确时可省略 role，由运行时按控件类型安全降级。

### 6.2 控件语义角色（ui.role）

可选角色及适用控件：

| role | 含义 | 允许的控件 | 使用原则 |
|---|---|---|---|
| `hero-metric` | 运动仪表盘主指标 | display | 仅用于 `sport-dashboard` 专用模板；标准自适应页面请使用 `metric`，并可用 `ui.layout=grid` + `ui.span=2` 将关键读数做成全宽卡片 |
| `duration-metric` | 运动仪表盘时长指标 | display | 仅用于 `sport-dashboard` 专用模板；标准页面使用 `metric` 并保留真实单位 |
| `metric` | 次要测量指标 | display | 温度、湿度、气压、速度等普通读数 |
| `status` | 设备状态读数 | display | 开关状态、工作状态、锁状态、告警状态等明确回报 |
| `primary-action` | 主要操作 | button | 只有一个真正高频且核心的动作时使用；不要把危险操作自动设为主操作 |
| `quick-action` | 常用快捷操作 | button | 查询、刷新、启动、停止等真实存在且常用的离散命令 |
| `mode` | 工作/训练模式 | button | 仅用于切换设备模式，不用于普通命令按钮 |
| `setting` | 参数/配置操作 | toggle / slider / choice / color / text | 电源开关、参数、选项、颜色或文本配置 |
| `utility` | 低频设备工具 | button / display | 校准、信息查询、辅助状态等 |
| `advanced` | 高级/诊断项目 | button / display | 仅用于低频诊断、维护或工程调试内容 |

角色只用于布局。角色与控件类型不匹配时，V5 导入校验会拒绝该配置。旧 Profile 未提供 role 时仍必须完整渲染，不得丢弃控件。

### 6.3 分组与布局提示

- `ui.group`：简短、用户能理解的语义分区名称，例如“设备状态”“雾化参数”“工作模式”“灯光设置”。同组控件应有真实业务关系；不要给每个控件都创建一个分组。
- `ui.layout`：`auto` / `list` / `grid`。优先 auto；只有布局意图明确时指定 list/grid。
- `ui.span`：1 或 2，表示网格中的半宽/全宽。主指标、长文本、复杂参数通常使用 2；简短状态读数可使用 1。最终由屏幕宽度和引擎布局约束决定。
- `ui.emphasis`：normal / primary。只有确实需要突出的主要操作可使用 primary；同一页面最多一个 primary button。不得仅因命令存在就设置 primary。
- 未明确的布局提示全部省略，由引擎使用统一默认规则。

### 6.4 AI 生成 UI 的具体要求

1. **先理解设备，再设计页面**：从说明书、协议字段和真实样例识别设备功能、用户最关心的状态、常用操作、可调参数和低频工具。
2. **指标命名面向用户**：将协议字段映射成清楚的中文名称；保留真实单位。比如原始字段 `bat_pct` 可以命名“电池电量”，但只有资料明确百分比时才能使用 `%`。
3. **描述保持简洁**：控件 `description` 只补充用户操作所需的信息，建议 0～24 个汉字；不要重复标题、协议说明或堆叠技术术语。协议细节保留在资料/诊断层。
4. **指标分级**：仅在确实使用 sport-dashboard 时设置唯一 hero-metric；标准自适应页面将关键读数标 metric，并可设置 ui.layout=grid、ui.span=2 形成全宽指标卡；普通读数标 metric，状态回报标 status；不要为了套模板制造主指标。
5. **操作分级**：核心常用动作可标 primary-action；其他高频动作标 quick-action；模式切换标 mode；低频查询和维护标 utility/advanced。
6. **参数归类**：slider、toggle、choice、color、text 默认属于 setting；按实际功能命名，例如“雾化频率”“PWM 占空比”，不要使用“参数1”“刷新数据”等泛化名称。
7. **分组控制信息密度**：同类参数可放在同一 group；大量 display 指标应按测量主题分组，避免长页面无差别堆叠。
8. **排序服务于任务**：`order` 从上到下安排；优先展示用户最关心的状态，再放常用动作和参数，最后放低频工具。不能仅按协议字段偏移排序。
9. **品牌视觉统一**：新生成的 V5 Profile 必须将 controlPanel.color 固定为 #0EA5A0（原始 YQ 测量青绿），不得按设备类别、说明书配图或 AI 偏好随机选择蓝色、紫色、橙色或其他主题色。该字段仅表示 YQ 小程序控制界面的品牌强调色，不代表设备外壳颜色、LED 颜色或任何物理输出。controlPanel.icon 只用于辅助识别，应选择简洁、语义准确的图标名称；不得使用 Emoji、渐变色或装饰性图标来暗示未经确认的设备能力。页面以白色/浅中性色表面、清晰文字和统一青绿色强调为基线。
10. **真实性优先**：不得因 UI 设计改变命令、UUID、字段偏移、scale、offset、单位、量程、反馈匹配或发送时序。无法确认的字段保持未定义并列为待确认项。

### 6.5 运动仪表盘（可选专用模板）

只有资料确实支持运动统计和训练模式时，才使用 `{"template":"sport-dashboard"}`。必须配置且只能配置一个 `hero-metric`，并至少配置一个 `mode`。普通传感器、门锁、补水仪、电源模块等不得为了视觉效果套用运动模板。

运动模板未使用的其他有效控件仍必须回退到标准控件渲染。页面上的标题、按钮名称、指标标签、单位和说明必须来自配置；不得写死“刷新数据”“次”等设备特定文案。

## 7. 安全、隐私与真实性

1. 只输出 JSON 数据，不输出 JavaScript、TypeScript、WXML、脚本、eval 或可执行表达式。
2. 不得写入 deviceId、MAC、手机地址、用户隐私、密钥或本机绑定快照。
3. 不得臆造 UUID、Properties、命令、帧字段、CRC、偏移、倍率、单位、范围或响应。
4. 不得将扫描到设备等同于已识别型号；连接后仍须验证 GATT。
5. 不得将写入成功等同于设备执行成功，也不得将应用层配对响应等同于 BLE SMP/Bonding。
6. 不确定的信息应明确提出问题，不得通过默认值掩盖关键协议缺失。
7. 生成的控件必须能映射到实际协议；没有协议定义的开始、暂停、结束、历史记录等操作不得臆造。

## 8. 最终自检清单

- [ ] 输出的是裸 V5 Profile，`schemaVersion=5`。
- [ ] 顶层包含 `controlPanel.protocol` 和 `controlPanel.controls`。
- [ ] AI 来源为 `{"kind":"ai-generated"}`。
- [ ] 新生成 Profile 的 controlPanel.color 固定为 #0EA5A0，且仅作为小程序 UI 品牌强调色。
- [ ] variants 恰好一个 fallback，priority=0；其他分支有可靠 match。
- [ ] Write / Notify / Read 候选端点方向和 Properties 正确。
- [ ] firmwareVersion 读取特征也声明在对应 variant.gatt.read。
- [ ] 每条命令、响应、字段偏移、大小端、比例和单位均有证据。
- [ ] display 绑定的字段存在，且数据类型正确。
- [ ] 运动模板有且仅有一个 hero-metric，且至少一个 mode。
- [ ] 未分配运动 role 的有效控件仍可由标准布局呈现。
- [ ] 没有 pairing 新控件、设备地址或任何臆造内容。
- [ ] 最终消息只有一个完整 JSON 对象，没有 JSON 外说明。

## 9. 两段推荐提示词

**资料核对提示词**

请先不要生成 JSON。请严格依据我提供的设备资料和《YQ Smart BLE Device Profile V5 · AI 配置生成规则》，整理设备身份依据、GATT Service/Characteristic/Properties、收发方向、协议帧结构、每条命令及响应、数据字段偏移/类型/大小端/倍率/单位，以及建议控件。每项注明资料页码、表号或抓包证据。列出缺失信息，并区分“阻断配置生成”和“可留待真机验证”的项目。不要猜测。

**V5 配置生成提示词**

请根据已核对的资料，严格按《YQ Smart BLE Device Profile V5 · AI 配置生成规则》及附带 V5 JSON Schema 生成一份完整、可导入的裸 Device Profile JSON。只输出 JSON，不要 Markdown 围栏，不要附加 JSON 外说明。必须包含 controlPanel.protocol、controlPanel.controls 和 source.kind=ai-generated。不得编造资料未确认的协议字段；若仍有阻断项，请只提出需要补充的问题，不要生成半成品。
