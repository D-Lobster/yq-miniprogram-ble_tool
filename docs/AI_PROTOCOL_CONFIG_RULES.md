# YQ BLE Tool — V4 历史卡片兼容规则（Legacy）

⚠️ **仅用于解释和维护历史 V4 Card / Card Schema 4 文件，不用于生成新配置。** 新设备配置必须使用 `docs/SMART_DEVICE_CONFIG_RULES_V5.md` 与 `docs/yq-device-profile.schema.json`；小程序仍保留 V4 导入迁移能力。

版本：V4 / Card Schema 4（仅兼容）

交换文件格式：yq-ble-card / formatVersion 1

本文档仅供 AI 阅读和维护已经存在的 V4 历史卡片，帮助理解 V4 字段、排查旧配置及验证迁移结果。不得将本文档用于新设备配置生成；新配置必须使用 docs/SMART_DEVICE_CONFIG_RULES_V5.md。AI 只能生成声明式 JSON，不得生成或嵌入 JavaScript、TypeScript、WXML、脚本或可执行表达式。

## 1. 适用范围与工作流程

1. 只有用户明确要求分析、复现或维护历史 V4 Card 时，才参考本文档。
2. 阅读历史 V4 JSON 与原始协议资料，核对旧字段、GATT、命令、响应、帧结构和控件定义。
3. 本文档只描述 V4 Card，不定义 V5 Device Profile；不得将 V4 字段结构直接用于新配置。
4. 若目标是创建新设备配置或从 V4 迁移到当前小程序，请改用 `docs/SMART_DEVICE_CONFIG_RULES_V5.md` 和 `docs/yq-device-profile.schema.json`。
5. 只有用户明确要求保留旧格式、做 V4 历史文件回写或兼容复现时，才输出本文档定义的 yq-ble-card JSON。
6. 旧 V4 文件可通过小程序导入器迁移到 V5；迁移后仍需扫描设备、核对 GATT 并进行真机验证。

兼容用途：仅当用户明确要求维护旧 V4 Card、复现历史配置或分析 V4 → V5 迁移时参考本文档。小程序新建入口导出的规则文件已切换为 V5，不再导出本文档。

## 2. V4 历史文件格式（仅供兼容识别）

以下包装格式仅用于读取、解释和迁移已经存在的 V4 历史卡片。只有用户明确要求维护旧 V4 文件时才使用；新配置必须输出 V5 Device Profile。

~~~json
{
  "format": "yq-ble-card",
  "formatVersion": 1,
  "card": {
    "schemaVersion": 4,
    "id": "ai_generated_card",
    "status": "draft",
    "name": "设备名称",
    "icon": "control",
    "color": "#0EA5A0",
    "description": "协议用途说明",
    "gatt": {},
    "protocol": {},
    "controls": [],
    "createdAt": 0,
    "updatedAt": 0
  }
}
~~~

说明：
- format 固定为 yq-ble-card。
- formatVersion 固定为 1。
- card.schemaVersion 固定为 4。
- id 只需提供非空字符串，导入时小程序会重新生成 ID。
- status 必须为 draft。
- 不要输出 device.deviceId、已绑定设备快照或用户本机信息。
- createdAt / updatedAt 使用整数时间戳；可填写 0，由存储层规范化。
- 也允许直接输出 card 对象，但推荐使用包装格式。

## 3. BLE GATT 配置

card.gatt 可包含 write、rx、read：

- write：手机向设备写入数据。
- rx：设备通过 Notify 或 Indicate 向手机上报。
- read：手机主动读取特征值。

每个端点包含：
- serviceUuid：Service UUID。
- characteristicUuid：Characteristic UUID。
- properties：该 Characteristic 的属性列表，必须根据说明书填写，不得猜测。

properties 合法值：
- write：Write（有响应写入）。
- writeNoResponse：Write Without Response（无响应写入）。
- notify：Notify。
- indicate：Indicate。
- read：Read。

**AI 规则生成要求：**
1. 新配置必须使用 properties 数组，不再生成旧版 expected 字段。
2. 写入端点只允许 write / writeNoResponse；接收端点只允许 notify / indicate；读取端点只允许 read。
3. properties 数组按优先级排序。设备说明书明确推荐哪种写入方式时，优先项放在前面；未明确时默认 write 优先于 writeNoResponse。
4. 运行时会读取设备真实 Characteristic Properties，并自动选择规则中第一个受设备支持的属性。用户不需要手动选择 Write 类型。
5. 如果规则要求的属性与设备实际属性不匹配，连接阶段直接给出规则要求与设备实际属性，不允许带病发送。
6. 10007 发生在实际写入阶段时，不自动换另一种写入方式重发，避免开锁等非幂等命令被重复执行；应报告规则属性、设备发现属性和本次选择。
7. 旧版 expected 字段仅用于兼容已保存的 V4 卡片；导入后会规范化为 properties 数组。

UUID 可使用 16-bit、32-bit 或 128-bit 格式。不要把 Service UUID 和 Characteristic UUID 写反。

## 4. 命令编码

每个命令模板使用以下结构：

~~~json
{
  "encoding": "ascii",
  "template": "AT+STATUS?",
  "lineEnding": "crlf"
}
~~~

encoding：
- hex：十六进制字节模板，例如 AA 01 02 55。
- utf8：UTF-8 文本。
- ascii：严格 7-bit ASCII，非 ASCII 字符会被拒绝。

lineEnding：
- none：不追加结束符。
- cr：追加 0D。
- lf：追加 0A。
- crlf：追加 0D 0A。

规则：
- lineEnding 仅用于 utf8 / ascii 文本命令。
- hex 命令不能配置非 none 的文本结束符。
- 如果 template 已经以所选结束符结尾，编译器不会重复追加。
- 文本模板允许一个 {value} 变量。
- HEX 模板支持 {length}、{value:uint8} 等数值变量。
- 颜色控件可使用 {r:uint8}、{g:uint8}、{b:uint8}。
- 不得发明未定义的模板变量。

## 5. 接收数据格式

protocol.receiveText 用于选择接收数据编码：

~~~json
{
  "encoding": "ascii",
  "delimiter": "crlf",
  "maxBufferLength": 1024
}
~~~

encoding：
- hex：按原有二进制接收帧规则处理。
- ascii：按 ASCII 解码。
- utf8：按 UTF-8 解码。

delimiter：
- none：每次 Notify 视为一条独立文本记录。
- cr：以 0D 分帧。
- lf：以 0A 分帧。
- crlf：以 0D 0A 分帧。

maxBufferLength：16～4096 字节。用于限制等待结束符期间的缓存长度。

文本接收模式下：
- 接收数据可能跨多个 Notify 分包，必须按 delimiter 缓存和拼接。
- 一次 Notify 可能包含多条文本记录，必须拆分。
- 超过 maxBufferLength 时清空异常缓存并记录错误。
- 文本接收模式不会执行二进制 FrameSchema 字段解析。
- 若说明书使用二进制帧、长度字段或 CRC，选择 hex 并配置 receiveFrame / receiveChecksum。

## 6. 二进制协议与校验

protocol 必须包含：
- checksum：发送校验。
- receiveChecksum：接收校验。
- receiveFrame：接收帧定义。
- lengthAdjustment：发送长度修正值。
- receiveText：接收编码和文本分帧配置。

支持校验算法：
- none
- sum8
- sum8_twos_complement
- xor8
- crc8_maxim
- crc8_atm
- crc16_modbus
- crc16_ccitt_false

校验范围、排除尾部字节、追加/插入位置、CRC 字节序必须来自客户说明书。说明书没有给出时使用 none，不得猜测 CRC 参数。

receiveFrame.mode：
- raw
- single-notify-frame
- fixed-frame
- length-field-frame

字段 kind：
- header
- length
- fixed
- value
- array
- checksum
- tail

字段按 fields 数组顺序解析。字段名称必须唯一。所有偏移从 0 开始。固定字段必须提供 fixedBytes；数值字段必须提供 valueType。不要虚构字段。

## 7. 控件类型

controls 支持：
- button：发送单条命令。
- pairing：发送设备配对请求命令。
- toggle：开关，分别配置 onCommand / offCommand。
- slider：滑条。
- choice：选项。
- color：颜色。
- text：文本输入发送。
- display：数据显示。
- group：分组标题。

### pairing 控件的重要语义

~~~json
{
  "id": "pair_request",
  "type": "pairing",
  "label": "发起配对",
  "order": 0,
  "command": {
    "encoding": "ascii",
    "template": "AT+PAIR=1",
    "lineEnding": "crlf"
  }
}
~~~

pairing 控件只负责发送设备协议定义的配对请求命令。设备固件必须在收到该命令后继续执行 BLE SMP / 安全协商。写入成功不等于 Bonding 成功。除非协议明确提供绑定状态响应，否则不得生成“已绑定”状态判断。

## 8. 安全与真实性要求

- 只生成 JSON 数据，不生成可执行代码。
- 不使用 eval、Function、动态脚本、任意表达式或远程代码。
- 不得把设备地址、设备 ID、用户隐私或密钥写入卡片配置。
- 不得将发送成功等同于设备执行成功。
- 不得将配对请求发送成功等同于 Bonding 成功。
- 不得把 Notify 到达等同于命令响应，除非协议定义了匹配规则。
- 不得虚构 UUID、命令字节、字段偏移、校验算法、响应值、单位或量程。
- 若协议存在未被 V4 Schema 支持的功能，列入“待人工实现/确认”，不得用自定义脚本绕过。

## 9. AI 输出前自检清单

1. 是否使用 format=yq-ble-card、formatVersion=1？
2. 是否使用 card.schemaVersion=4？
3. 是否根据说明书填写 properties 数组，并按优先级排列？
4. 是否选择正确的 HEX / UTF-8 / ASCII？
5. ASCII 是否设置正确的 CR / LF / CRLF？
6. 是否正确处理 Notify 分包和粘包？
7. 二进制协议是否正确配置帧结构和 CRC？
8. pairing 控件是否仅表示“发送配对请求”？
9. 是否删除 deviceId 等本机绑定信息？
10. 是否没有编造说明书未提供的参数？

输出时请同时给出：
- 完整 JSON。
- 从说明书提取的协议参数摘要。
- 未确认参数清单。
- 需要真机验证的事项。

## 10. 推荐给 AI 的任务提示词

请阅读我提供的 BLE 通信说明书，并严格遵守《YQ BLE Tool — AI 协议配置生成规则》及配套 JSON Schema。将说明书转换成 format=yq-ble-card、formatVersion=1、card.schemaVersion=4 的完整 JSON。不得编造协议参数；未明确的字段使用安全默认值并列入待确认清单。只使用已定义的控件类型和配置字段，不得生成任何可执行代码。最后输出协议摘要、JSON、待确认项和真机测试建议。

## V4.1 可选文本响应扩展

仅在 receiveText.encoding 为 ascii 或 utf8 时使用。命令可增加 response，例如 {"match":"exact","success":["OK"],"failure":["ERROR"],"timeoutMs":3000}。prefix 表示前缀匹配；exact 表示整帧匹配；匹配内容不含分帧结束符。等待响应期间禁止发送其他命令，不自动重试。实时滑条不允许逐条等待文本响应，应使用松手发送或设备反馈同步。超时或页面离开导致事务取消后，响应归属不再可信，必须断开并重新连接 BLE 设备后才能继续发送命令。没有协议序列号/命令回显时，success/failure 应使用该命令独有的响应文本；不得使用多个命令都可能返回的通用 READY、OK 等文本作为唯一确认条件。

显示控件可增加 textBinding，例如 {"prefix":"AT+BOND=","mapping":[{"value":"0","label":"未绑定"},{"value":"1","label":"已绑定"}]}。可选 suffix、separator、index（从 0 开始）。保留原 display 必填字段作为兼容字段。文本模式不执行二进制字段解析。

## 配对控件语义

pairing 控件只发送设备协议定义的应用层配对请求命令。发送成功只表示本机 GATT 写入成功；收到 response 只表示设备按应用协议返回了匹配响应。两者都不能证明 BLE SMP 配对、链路加密或系统级绑定已经完成。不得把 READY、OK 或应用层配对响应描述为 BLE 安全配对成功。若设备要求系统 PIN 配对，应根据设备与平台的实际流程单独设计和真机验证，不得由 AI 自行假设或自动补充配对步骤。
