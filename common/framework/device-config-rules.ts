export const DEVICE_CONFIG_RULES_TEXT = `# YQ BLE 设备配置规则

适用：YQ BLE 工具的设备配置导入、校验与分享

## 1. 文件格式

- 使用 UTF-8 编码的单个 JSON 对象。
- 导入器会自动识别当前配置结构和历史配置格式。
- 导入内容不得包含可执行脚本、动态代码或网络请求定义。

## 2. 顶层字段

- schemaVersion：必填，当前格式固定为数字 5。
- id：稳定且唯一的配置 ID。
- name：设备显示名称。
- description：可选的配置说明。
- matchRules：广播名称或广播 Service UUID 等设备识别规则。
- variants：一个或多个设备通信方案，必须包含且仅包含一个 fallback 方案。
- controlPanel：设备控制页协议与控件定义。

## 3. 通信方案 variants

每个方案包含：

- id：方案 ID。
- priority：匹配优先级。
- fallback：是否为兜底方案。
- match：固件版本或 GATT 指纹等匹配条件。
- gatt.write：写入特征候选。
- gatt.rx：Notify / Indicate 接收特征候选。
- gatt.read：主动读取特征候选。

Service UUID、Characteristic UUID 和 Properties 必须来自设备资料或实测结果，不得猜测。

## 4. 控制面板 controlPanel

- protocol：配置 checksum、receiveChecksum、receiveFrame 和 lengthAdjustment。即使不解析接收字段，也要保留 receiveFrame。
- controls：按钮、开关、滑条、选项、颜色、文本和指标等控件定义。
- ui.template：standard（默认）或 sport-dashboard。color 为 #RRGGBB。
- controls 最多 20 项（含分组）。每项须有唯一 id、type、简短 label、数字 order。按视觉顺序排列。

### 4.1 排版与文案

- 标题优先使用 2~6 个汉字，保留必要的对象、方向、数值和单位。示例：电源、亮度、30 秒倒计时。
- 协议号、操作原理、返回码和调试说明放在 description，默认收进说明区。不要把密码写入文案。
- 先展示关键读数，再放常用操作和调节项。用 type 为 group 的标题划分区域，或在无标题时用控件 ui.group 分组。
- 同组 ui.layout 统一使用 list（单列）、grid（双列）或 auto（自动）。双列中 ui.span 为 1 或 2，滑条、色盘、文本和多选项宜占整行。
- 普通操作用 button 和 command。主要按钮可设置 ui.emphasis 为 primary，低频工具使用 ui.role 为 advanced。
- 清空、复位、取消授权等重要操作必须用独立 button 并设置 ui.confirm 为 true，执行前用户二次确认。不要与开关合并。
- 运动仪表盘必须有一个 display 的 ui.role 为 hero-metric，至少一个 button 为 mode。可选 duration-metric（秒）、metric、primary-action、utility。

### 4.2 开关与互斥模式

- 同一功能的开、关优先用一个 toggle 配置 onCommand、offCommand，不要拆成两个 button。两条命令必须来自设备协议。
- 只有设备确实会上报开关状态时才设置 feedback。无反馈或收到首份状态前分成“开启 / 关闭”两段，收到状态后显示单开关。
- 同一命令的互斥参数使用 choice，options 的 label 是短名称，value 是唯一的协议整数。选项值用命令模板中的 {value:uint8} 等占位符编码。
- 2~4 个短选项自动分段，较多或较长的选项自动使用选择器。不同协议指令不能强行改成同一个参数。
- 调节值用 slider，需设置 min、max、step、protocolMin、protocolMax、sendMode、throttleMs 与 command。不要猜测范围。
- display 显示设备数据。feedback 和数值解析所用字段、偏移、字节序、比例与单位均以协议为准。写入成功不能视作设备状态已改变。

控件命令只描述设备协议，不得嵌入 JavaScript、TypeScript、WXML 或表达式。

## 5. 导入校验

导入时会检查：

- JSON 结构与必填字段。
- 配置格式与兼容性。
- UUID、Properties、命令模板、校验参数和控件配置。
- 重复 ID、无效引用和超出范围的字段。

校验通过只代表配置结构有效，不代表设备已经连接或命令已经验证。保存后仍需扫描设备、匹配真实 GATT 并完成真机测试。

## 6. 导出与分享

已保存的设备配置可通过“分享”导出为 JSON，用于备份、迁移或在其他设备导入。请勿在公开分享中包含敏感设备标识或未经授权的协议资料。

## 7. 最小结构示例

以下示例只说明字段结构，示例 UUID、命令和文本不可直接用于真实设备：

~~~json
{
  "schemaVersion": 5,
  "id": "example_device",
  "name": "示例灯具",
  "description": "演示面板，使用前请按设备协议替换示例命令与端点。",
  "matchRules": {},
  "variants": [
    {
      "id": "default",
      "label": "默认通信方案",
      "priority": 0,
      "fallback": true,
      "gatt": {
        "write": [
          {
            "serviceUuid": "0000FFF0-0000-1000-8000-00805F9B34FB",
            "characteristicUuid": "0000FFF1-0000-1000-8000-00805F9B34FB",
            "properties": ["writeNoResponse"]
          }
        ],
        "rx": [
          {
            "serviceUuid": "0000FFF0-0000-1000-8000-00805F9B34FB",
            "characteristicUuid": "0000FFF2-0000-1000-8000-00805F9B34FB",
            "properties": ["notify"]
          }
        ],
        "read": []
      }
    }
  ],
  "controlPanel": {
    "color": "#0EA5A0",
    "ui": { "template": "standard" },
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
      "lengthAdjustment": 0
    },
    "controls": [
      {
        "id": "group_action",
        "type": "group",
        "label": "设备控制",
        "order": 0
      },
      {
        "id": "power",
        "type": "toggle",
        "label": "电源",
        "order": 1,
        "onCommand": { "encoding": "hex", "template": "AA 01 01 55" },
        "offCommand": { "encoding": "hex", "template": "AA 01 00 55" }
      },
      {
        "id": "brightness",
        "type": "slider",
        "label": "亮度",
        "order": 2,
        "min": 0, "max": 100, "step": 1, "unit": "%",
        "protocolMin": 0, "protocolMax": 255,
        "sendMode": "release", "throttleMs": 100,
        "command": { "encoding": "hex", "template": "AA 02 {value:uint8} 55", "valueType": "uint8" }
      },
      {
        "id": "mode",
        "type": "choice",
        "label": "灯光模式",
        "order": 3,
        "options": [
          { "label": "常亮", "value": 0 },
          { "label": "呼吸", "value": 1 },
          { "label": "渐变", "value": 2 }
        ],
        "command": { "encoding": "hex", "template": "AA 03 {value:uint8} 55", "valueType": "uint8" }
      }
    ]
  }
}
~~~

实际导入前必须替换为设备资料确认的 UUID、Properties、命令、校验算法和控件定义。
`
