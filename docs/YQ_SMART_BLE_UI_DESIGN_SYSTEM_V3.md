# YQ Smart BLE · Original Teal / Clean Warm White 通用 UI 设计体系 V3.2

版本：V3.2（A 方案：原始青绿与暖白留白）
日期：2026-12-08
适用：全部 V4 Custom BLE Card、V5 Device Profile、AI 生成/导入/手动创建的设备配置。

## 1. 设计定位

采用原始 YQ 测量青绿与暖白留白的专业设备控制视觉语言：暖白画布、纯白卡片、深色文字、原始品牌青绿强调，以及由 Device Profile 驱动的自适应布局。

微信小程序使用原生 WXML/WXSS 实现，不依赖系统专有 API、原生模糊材质或远程字体。

核心目标不是给所有设备套同一个页面模板，而是让所有设备使用统一视觉语言，由 Device Profile 的设备语义与控件定义组合出适合的页面。

## 2. 现有工程审查结论

### 已有能力（保留）

- V4 CustomBleCard 与 V5 DeviceProfile 两套数据源隔离，控制页复用渲染与 BLE 业务管线。
- 七种运行控件：button、toggle、slider、choice、color、text、display；group 用于分区；历史 pairing 仅兼容读取且不渲染。
- control-ui.ts 已具备 group、layout、emphasis、span、action/metric/row/panel presentation。
- Sport Dashboard 已具备独立运动布局及标准控件 fallback。
- 各控件为公共组件，控件组件不直接访问 BLE；控制页拥有连接、GATT、命令编解码、写队列、Notify、反馈与日志。
- 高级调试默认折叠；已有操作反馈语义，不得把 GATT write 完成误报为设备执行确认。

### 当前缺口

1. 设备页级模板只有 standard 与 sport-dashboard，尚无跨设备语义自适应模板。
2. 现有布局主要按控件 type、显式 group 和少量 role 分类；缺少一致的“设备概览 / 实时指标 / 快捷操作 / 参数设置 / 运行管理 / 高级诊断”区域决策。
3. CardUiConfig 只有 template，没有可选的品牌视觉、设备图像/插画、信息密度等安全展示提示。
4. 部分 UI hints 依赖 AI 预先写好 group / role；对旧 Profile 的自动布局策略还不够丰富。
5. 现有 V2 CSS 追加覆盖与早期 Lucid 样式并存，主题 token 有多处来源；需要统一 token，避免层叠覆盖继续膨胀。
6. 当前滑条已加内缩，但加减步进、精确值输入与页面滚动冲突尚未形成跨设备交互规范。
7. 设备简介截断只是视觉处理；协议说明与用户说明应区分展示入口，不能直接丢弃原始配置。

## 3. 全设备设计原则

- Device Profile 描述“设备是什么、有什么字段、可以做什么”；UI Engine 决定“怎样组织与展示”。
- 不允许通过设备名称、品牌、GATT UUID 数量推断未声明的业务能力。
- 新设备不要求新增专用页面；优先使用公共语义布局与已有控件。
- 用户明确配置的 group、role、layout、span 优先于自动推断。
- 自动推断只使用已知 control type、label/description、unit、feedback binding 等可审计字段；推断不改变协议。
- 未知 UI role 降级为 standard generic presentation；未知控件 type 由导入校验拒绝，不得生成可执行的猜测控件。
- 所有有效控件必须在页面中可见或通过明确入口可访问；不得因模板分类而吞掉未识别控件。
- 产品图片/设备插画可选；无素材时使用统一中性图标，不按名称拼接图片 URL。
- 连接状态仅一个权威展示位置；状态展示与连接操作在视觉上可区分。
- L1 状态、L2 常用操作、L3 高级诊断清晰分层。
- BLE / GATT / 命令 / Notify / 响应确认 / 连接状态机完全与 UI 展示解耦。

## 4. 视觉方向与 Design Tokens

### 4.1 品牌表达

用户确认 A 方案作为正式方向：恢复初始工程定义的 **Lucid Instrument 测量青绿**，采用干净暖白底与纯白卡片，不再使用雾蓝灰或橄榄绿。

- 页面画布恢复初始暖白色，保持纯净留白，不叠加绿色雾层、几何装饰线或半透明灰雾。
- 卡片使用纯白实色表面，以暖灰细边框、间距和轻阴影建立层次。
- 原始品牌青绿用于主要交互、关键数值、图标与选中状态；深青绿只用于小面积强调文字。
- 指标卡统一白底，不按数据类型铺设大面积彩色背景。
- 连接状态色只用于状态点、图标和紧凑提示，不将整张卡片染色。
- Sport Dashboard 保留独立信息布局，但英雄指标区也改为白色卡片，和普通设备卡片共享同一主题。
- 保留 Device Profile 驱动的自适应布局，不因视觉主题调整而改变设备功能和交互逻辑。

### 4.2 V3.1 正式 Design Tokens

| Token | 正式值 | 用途 |
|---|---|---|
| canvas | #F5F5F0 | 初始工程暖白页面背景 |
| canvas-highlight | #F7F7F3 | 极轻暖白亮部，不形成明显渐变 |
| surface | #FFFFFF | 纯白卡片 |
| surface-soft | #F8F8F4 | 输入值、轻量辅助区域 |
| primary | #0EA5A0 | 初始工程定义的 YQ 测量青绿 |
| primary-deep | #128778 | 数值、图标和强调文字 |
| primary-soft | #E4F5EF | 小面积选中/提示背景 |
| text | #1A1A2E | 主文字 |
| text-secondary | #787C8E | 次级文字 |
| border | #E4E2DC | 暖灰卡片边框 |
| success-soft | #ECF7F0 | 轻量成功状态提示 |
| warning-soft | #FBF4E7 | 轻量连接中/待确认提示 |
| danger-soft | #FDECEC | 轻量异常状态提示 |

### 4.3 材质与颜色约束

- 页面背景使用纯色 `#F5F5F0`；不叠加透明绿雾、灰白遮罩或几何装饰线。
- 普通卡片、指标卡、参数卡统一使用不透明纯白 `#FFFFFF`；不使用半透明玻璃叠色。
- 指标图标容器使用暖中性浅底 `#F3F2ED`，图标使用原始 YQ 青绿；指标数值可使用深青绿。
- 连接状态卡保持白色，状态颜色仅出现在小图标、状态点或紧凑状态提示区域。
- 卡片使用 `#E4E2DC` 暖灰边框与低强度中性阴影，不能依赖大面积彩色底板区分信息。
- 输入值、滑条数值等小型辅助表面使用 `#F8F8F4`。
- 不使用大面积重模糊、复杂粒子、持续动画或远程图片作为 UI 正常运行的前提。
- 正文和关键数值必须满足可读对比度；禁用状态不能整体变淡到不可辨识。
- 动效仅用于短状态反馈，尊重系统减少动态效果的偏好（若平台可检测）。

## 5. 页面生成模型（语义优先，不按设备类别写死）

每个页面由公共 Header + 自适应 Section + Diagnostics 组成。区域是否出现取决于实际有效控件与可选语义提示。

### 5.1 Device Header

显示：设备名称、可选简短描述、可选设备图片/中性图标、一个连接状态/操作入口、设备管理入口。
- 连接状态只显示一次。
- 图片不是必需项；缺图使用通用图形。
- 说明默认最多两行；完整资料可通过详情入口查看。
- 不根据设备名自动下载或拼接产品图。

### 5.2 实时数据区（L1）

适用 display 控件。
- 1 项：单指标/重点读数。
- 2 项：双列。
- 3–4 项：2×2。
- 5–8 项：自适应网格；重要指标可通过显式 role/span 跨列。
- 9 项以上：分组、折叠或“查看更多”，不能简单无限堆叠。
- 单位弱化但不可丢失；数值突出。
- 无有效上报时显示 -- / 未知，不生成假数据。
- 布局不因数值变化跳动。

### 5.3 快捷操作区（L2）

适用 button / toggle。
- 1 个主要动作可使用全宽强调卡片，但必须有配置依据或 ui.emphasis=primary。
- 2–4 个离散操作优先双列；窄屏自动单列。
- toggle 采用紧凑设置行，展示真实当前值与操作反馈。
- 安全/高风险动作不自动提升为主操作。
- 未连接时保留可读外观并明确不可操作，不淡化整个卡片。

### 5.4 参数设置区（L2）

适用 slider / choice / color / text。
- slider / color / text 默认全宽。
- choice 根据选项数量采用分段控件或选择行；选项过多时使用选择面板。
- slider 当前值靠近标题，轨道左右留白；必要时可提供 +/- 步进和精确输入，但必须按控件配置启用，不能默认发送更多命令。
- 连续滑动必须尊重现有 sendMode / throttleMs / write queue，不改变 BLE 写入节奏。
- 加减按钮只能调用现有 slider value pipeline；需限制 min/max/step 并避免重复发送。
- 滑条拖动与页面滚动必须在真机验证，不允许用全局禁止页面滚动来掩盖问题。

### 5.5 运行管理 / 模式区

只有存在相关 toggle / choice / button / display 且 Profile 有明确 group 或 semantic role 时显示。
- 不能把普通按钮推断为开始/停止/训练模式。
- 区域标题优先读取 group.label。
- 不存在对应控件时不显示空区域。

### 5.6 高级诊断（L3）

GATT Read、BLE 安全状态、TX/RX 日志、原始指令等默认折叠。保持现有复制、清空、读取与错误反馈能力。

## 6. 自适应布局决策优先级

1. 显式 Profile UI hints / group：最高优先级。
2. 已声明的 semantic role：第二优先级。
3. control type：第三优先级。
4. 可审计字段特征（unit / binding / description）：仅作为弱提示。
5. 无法判断：使用通用控件布局，不猜设备语义。

推荐新增但保持可选、向后兼容的 UI hints（具体 schema 需第二阶段确认）：
- role: status / hero-metric / metric / primary-action / quick-action / setting / mode / utility / advanced
- group: 语义分区名称
- layout: auto / list / grid
- span: 1 / 2
- emphasis: normal / primary
- density: compact / comfortable
- display: card / inline / compact（仅展示提示）
- precisionInput: boolean（slider 可选）
- stepButtons: boolean（slider 可选）

所有 hints 均为 presentation-only，不允许携带命令模板、UUID、协议偏移或执行表达式。

## 7. 七种控件统一组件规范

| 类型 | 主要表现 | 自适应规则 |
|---|---|---|
| button | 轻玻璃 Action Tile / 主操作 | 1 项可全宽；多项网格 |
| toggle | 清晰开关行 | 默认全宽行，真实状态与反馈分离 |
| slider | 数值 + 轨道 + 范围 + 可选步进 | 全宽，宽屏可并排分组 |
| choice | 分段选择 / 选择行 | 选项少分段，选项多弹出 |
| color | 色彩预览 + 调节 + 预设 + 发送 | 全宽 |
| text | 输入 + 发送 | 全宽，输入内容与发送状态清晰 |
| display | 指标/状态读数 | 1/2/4/多列自适应，永远只读 |

Group 不是执行控件，只是语义分区。历史 pairing 不渲染。

## 8. 未知与异常配置策略

- 不支持的 control type：导入时明确报错，不静默跳过、不伪造按钮。
- 不支持的 ui.role：忽略该 role，按已知 type 的 generic presentation 展示。
- 缺少 group：按 type 自动归类。
- 缺少 unit：不补猜单位。
- 缺少 icon：显示中性通用图标。
- 缺少设备图片：使用统一占位视觉。
- 数据缺失/超时：显示 -- / 未更新状态，不伪造 0。
- 配置字段过多：按显式分组和“更多”折叠；必须保证所有有效控件可访问。
- 未识别语义的 button 不推断危险等级、不自动突出显示。

## 9. 组件与代码边界

建议把视觉 Token 从页面 SCSS 追加覆盖收敛到统一 token 文件；公共控件只引用 token。
- Device Profile / CustomBleCard：提供声明式设备数据与控件语义。
- Control UI Layout Engine：纯函数，输出 section/region/render item，不访问微信 API，不访问 BLE。
- WXML Page Renderer：根据布局模型选择公共组件，不包含设备名称分支。
- Shared Components：只管理展示与局部交互，事件通过 control ID 回到页面。
- Control Page：仍是唯一 BLE 业务协调者。
- Theme Tokens：统一背景、材质、边框、阴影、文字、状态色、间距、圆角、动效。
- Prototype：用于视觉评审，不是生产运行时代码。

禁止改动：GATT 匹配、连接/重连、命令编解码、接收解析、写队列、反馈确认、日志业务语义。

## 10. 兼容策略

- V4/V5 现有 Profile 没有新 UI hints 时，使用 deterministic adaptive defaults。
- 现有 sport-dashboard 暂时保留，作为兼容模板；后续评估能否由通用语义区域表达，不在第一阶段删除。
- 不迁移或重写协议配置。
- 新 hints 全部可选，导入/导出 round-trip 保留。
- 旧配置在新渲染器中应产生稳定布局。
- V4 与 V5 的存储、绑定和运行时边界不变。

## 11. 全设备测试矩阵

不以固定三台设备作为覆盖边界。测试由“控件组合 × 字段数量 × 布局提示 × 屏幕尺寸 × 连接状态”构成。

### 配置组合
- 空控件 / 单控件 / 2 / 4 / 8 / 16 / 20 项。
- 1、2、3、4、5–8、9+ 个 display。
- 单一控件、混合控件、显式 group、多 group、无 group。
- button/toggle/slider/choice/color/text/display 全类型。
- 已知 role、未知 role、无 hints。
- 标准模板、运动模板、未知 template（安全降级或导入拒绝策略需明确）。

### 运行状态
- idle / connecting / discovering / ready / disconnected / error。
- sending / waiting / sent-unconfirmed / confirmed / timeout / failed。
- 缺失数据、无单位、长标签、多语言、长设备名、超长说明。

### 屏幕与交互
- 小屏、常规屏、大屏。
- 单列/双列断点。
- 滑条边缘可触达、精确步进、纵向滚动冲突。
- VoiceOver/TalkBack 可读标签、触控目标尺寸。
- 小程序开发者工具编译与 iOS/Android 真机。

## 12. 实施阶段与验收门槛

### Phase A：设计基线与原型（本轮）
- 形成统一 V3 设计规范。
- 建立至少五类语义组合的可切换 HTML 原型。
- 原型用模拟数据，不调用 BLE，不宣称真实设备状态。
- 先评审视觉和布局策略，不改 BLE 业务代码。

### Phase B：UI Layout Engine
- 扩展纯函数布局模型，保留旧函数/旧配置兼容。
- 新增自适应区域模型与确定性降级规则。
- 用组合测试验证 1–20 控件、各种 role/group 和未知 role。
- 不修改 Profile 协议字段。

### Phase C：Design Tokens 与公共组件
- 将 token 统一，移除重复覆盖。
- 所有控件采用 Harmony × HyperOS 视觉语言。
- 组件事件契约和禁用态对比度回归。

### Phase D：WXML 页面集成
- 标准页接入 adaptive layout。
- Sport Dashboard 作为兼容模板继续工作。
- 保证所有有效控件可访问，连接状态只显示一次。
- 保持 V4/V5 运行边界。

### Phase E：编译、自动化与真机验收
- TypeScript + 全量 npm test。
- 微信开发者工具 WXML/WXSS preview。
- iOS / Android 实机视觉、触控和 BLE 通信回归。
- 输出证据和 PROJECT_HANDOFF 更新。

## 13. 本轮边界

当前只完成架构审查、设计规范与 HTML 交互原型。没有修改运行时 UI、Device Profile schema、BLE、GATT 或协议行为。原型通过视觉评审后再进入 Phase B，避免在未经确认的设计上大规模改造。

## 14. Phase A / Phase B 实施记录（2026-12-08）

### Phase A：完成
- 全设备设计规范与七场景 HTML 原型已建立。
- 原型包含全部七种运行控件，并在 390px / 320px 视口通过检查。

### Phase B：首版完成（纯函数布局模型）
- 文件：common/framework/control-ui.ts
- 新增类型：AdaptiveRegionKind、AdaptiveControlUiRegion、AdaptiveControlUiLayoutResult。
- 新增函数：buildAdaptiveControlUiLayout(controls)。
- 自动输出区域：status、actions、settings、modes、advanced。
- 对旧 Profile：无 hints 时按控件类型生成确定性区域。
- 对显式 group / ui.group：保留用户定义的区域边界和标题，不拆分。
- 对已知 semantic role：mode / utility 等角色优先；hero-metric / duration-metric / metric 归入状态区。
- 对未知 role：忽略未知 role，按已知控件 type 降级。
- 对 legacy pairing：仍不渲染，hiddenLegacyPairingCount 保持。
- 原 buildControlUiLayout() 未删除、未改行为；新布局函数目前尚未接入生产 WXML。

### Phase B 验证
- tests/control-ui-regression.js 新增自动区域划分、显式分组保留、未知 role 降级、legacy pairing 隐藏断言。
- npm run test:control-ui：PASS。
- npx tsc --noEmit -p tsconfig.json：PASS。
- npm test：全量回归 PASS，退出码 0，耗时 61.87s。
- git diff --check：PASS；只有仓库既有 LF/CRLF 转换提示。
- 未修改 Device Profile Schema、AI 规则、BLE / GATT / 命令和运行时页面。

下一阶段为 Phase C：统一 Design Tokens 和公共控件样式；完成后再进行 Phase D 页面集成。

## 15. AI 导出规则与 UI 语义联动（2026-12-08）

用户特别确认：**必须利用小程序实际导出的 AI 配置规则，提升所有设备卡片的 UI 设计质量。** 这不是仅靠运行时猜测布局。

### 实际导出链路（已核对源码）
- 权威规则：docs/SMART_DEVICE_CONFIG_RULES_V5.md
- 机器校验：docs/yq-device-profile.schema.json
- 生成器：scripts/generate-ai-config-rules.js
- 实际导出文本：common/framework/smart-device-config-rules.ts（SMART_DEVICE_CONFIG_RULES_TEXT）
- 新建设备页：subpkg-custom/pages/create/index.ts，onExportAiRules() 导出上述生成文本；onCopyAiPrompt() / onCopyGeneratePrompt() 分别提供资料核对与生成提示词。
- 生成器会把 V5 规则、完整 Schema 和两份可导入样例合并，因此只改某个静态文档不足以更新用户实际拿到的规则。

### 本轮已修改
- V5 规则第 6 节扩展为“页面模板与 UI 语义（AI 必须认真设计）”。
- 新增 UI roles：status、quick-action、setting、advanced；保留 hero-metric、duration-metric、metric、mode、primary-action、utility。
- 明确各角色适用控件类型、分组原则、布局提示、强调限制、指标分级、动作分级、简短描述和 order 的任务优先级。
- 更新资料核对提示词：先分析设备能力与用户任务，再提出 UI 语义草案，并标记证据与推断。
- 更新配置生成提示词：生成完整协议配置时必须同时提供面向用户的 label、简短 description、order、ui.role/group/layout/span/emphasis；不得让 UI 改变协议。
- 更新 TypeScript 类型、运行时角色/控件兼容校验、V5 JSON Schema；由生成脚本重新生成实际导出文本。
- 新增运行时 adaptive layout 对新 roles 的分类，并将标准 V4/V5 控制页从旧 buildControlUiLayout() 切换到 buildAdaptiveControlUiLayout()；Sport Dashboard 保持独立模板与 fallback。
- 自适应布局按 control.order 排序；显式 group / ui.group 仍保留用户语义分区。

### 本轮验证
- V5 JSON Schema JSON parse PASS。
- npm run generate:ai-rules PASS。
- node scripts/generate-ai-config-rules.js --check PASS。
- npm run test:control-ui PASS。
- npx tsc --noEmit -p tsconfig.json PASS。
- git diff --check PASS（仓库原有 LF/CRLF 提示，不是 diff whitespace error）。
- 尚待 npm test 全量回归与微信开发者工具 WXML/WXSS 编译、真机 BLE 交互验收。

### 下一步
- 全量 npm test。
- 审核导出的 SMART_DEVICE_CONFIG_RULES_TEXT 实际包含新 UI 语义章节和新角色。
- 进一步检查 V4/V5 标准控制页实际渲染；确保显式 group、role、span、emphasis 不丢失，sport-dashboard 不回归。
- 真机检查滑条左右触达与纵向滚动手势。

## 16. Phase C / Phase D 当前实施状态（2026-12-08）

- AI 导出规则与 UI 语义已联动，实际分享导出的 SMART_DEVICE_CONFIG_RULES_TEXT 已重新生成。
- V5 规则明确要求 AI 根据设备资料为每个控件设计 label、简短 description、order、role、group、layout、span、emphasis；不得虚构设备能力或改变协议。
- 标准页面关键读数使用 metric + ui.layout=grid + ui.span=2；hero-metric / duration-metric 保留给 Sport Dashboard，避免标准页没有特殊视觉/格式化实现却误导 AI。
- 角色扩展 status / quick-action / setting / advanced；Schema 与运行时校验同步。
- 标准 V4/V5 控制页已正式使用 buildAdaptiveControlUiLayout；Sport Dashboard 保留专用布局和 fallback。
- app.scss 已建立全局 YQ Harmony × HyperOS token；控制页使用雾蓝灰渐变背景；滑条左右内缩 44rpx，窄屏 34rpx。
- 单控件区域可显式请求 grid + span=2；已加入回归测试。
- 自动化验证：AI 规则生成与一致性检查、control-ui、AI rules、TypeScript、git diff --check 均通过。最终 npm test 全量回归正在执行；微信开发者工具与真机验收尚未完成。
- 本轮未改 BLE/GATT 协议运行逻辑。

## 16. V3.1 Neutral Premium · 真机视觉反馈修订（2026-12-08）

### 用户反馈
用户确认原 UI 的布局与结构基本可接受，但不接受雾蓝灰渐变背景和大面积薄荷绿指标卡。V3.1 将主题调整为 Neutral Premium（中性高级浅色）。

### 正式视觉规则
- 画布：`#F4F5F6`，纯色中性浅灰，不使用蓝灰渐变。
- 卡片：纯白 `#FFFFFF`，以中性边框 `#E3E6EA`、留白和轻阴影建立层次。
- 辅助表面：`#F7F8F9`。
- 品牌青绿：`#168F7B`；强调文字/图标使用 `#117A69`。
- 主文字：`#252A30`；次级文字：`#68717B`。
- 指标卡统一白底，不再大面积使用 success/mint 背景。
- 指标图标底使用中性灰白 `#F1F3F4`，图标本身使用青绿。
- 连接卡保持白底，成功/连接中/错误的语义色仅用于小图标或紧凑状态提示。
- 运动仪表盘也统一画布与指标卡底色，但保留专用布局和数据层级。

### 源码修订
- `app.scss`：清理重复的 BLE `--yq-*` Token 定义，保留单一权威主题块；legacy `--color-*` 全局主题未改。
- `subpkg-custom/pages/control/index.scss`：页面背景改纯色；设备头卡、指标卡、连接卡改白底；统一中性边框与轻阴影；清除多处旧 metric mint 背景覆盖。
- `common/components/control-metric/index.scss`：指标图标容器改中性底色。
- `tests/dynamic-ui-visual-regression.js`：增加单一 canvas token、白底指标卡、中性图标底和白色设备头卡断言。
- `docs/YQ_SMART_BLE_UI_DESIGN_SYSTEM_V3.md`：视觉规范第 4 节已更新为 V3.1 正式配色。

### 备份
本轮修改前备份：
`.backup\\ui-neutral-premium-20261208\\`
包含 app.scss、控制页 index.scss、control-metric index.scss、视觉回归测试及 UI 设计规范。

### 验证
- `npm run test:dynamic-ui-visual`：PASS。
- `npm run test:control-entry`：PASS。
- `npm test`：全量 PASS，退出码 0，耗时 83.42s。
- `npx tsc --noEmit -p tsconfig.json`：PASS。
- `git diff --check`：PASS（仅有既有 LF/CRLF 转换提醒）。
- 微信开发者工具 CLI Preview：PASS，退出码 0；预览总包 1,054,905 bytes，主包 616,157 bytes，自定义分包 235,191 bytes。
- 预览二维码：`tmp\\ui-neutral-preview-qr.png`；预览信息：`tmp\\ui-neutral-preview-info.json`。
- 尚待用户手机扫码后确认真实屏幕颜色、亮度和设备页视觉；本轮没有声称手机端视觉验收已完成。
- 本轮只改视觉 CSS / Token / 测试 / 文档，不改 BLE、GATT、命令、Notify 或连接逻辑。


## 17. V3.2 A 方案迁移记录（2026-12-09）

### 设计依据
- 用户选定 A 方案：干净留白。
- Git 初始工程提交 cff8997 的 app.scss 定义原始品牌主色 #0EA5A0、暖白画布 #F5F5F0、白卡片 #FFFFFF、暖灰边框 #E4E2DC。
- 后续 V3.1 的 #168F7B 与 #F4F5F6 属于改版色，本次不再作为动态卡片主主题。

### 迁移范围
- app.scss 的唯一 YQ 主题 Token 块。
- 标准 V4 Custom BLE Card / V5 Device Profile 控制页。
- 所有公共动态控件继续通过 YQ Token 继承品牌色与中性色。
- Sport Dashboard 保留其独立信息架构，但主指标面板调整为白色表面，统一背景与品牌强调色。
- AI 配置规则驱动的 role / group / layout / span / emphasis 不变；仅视觉主题迁移。
- 不修改 BLE、GATT、命令编解码、Notify、响应匹配、连接状态机或控件事件。

### 验收
- 动态 UI 视觉回归增加原始品牌色、暖白画布、不透明白色表面和运动主指标卡断言。
- 运行 npm run test:dynamic-ui-visual、npm run test:control-ui、npm test、npx tsc --noEmit。
- 微信开发者工具编译与真机颜色验收单独记录；自动化测试通过不等于真机视觉验收。


## 18. V3.3 全局页面暖白基调统一（2026-12-09）

### 用户反馈
- 用户认为首页及部分功能页背景灰蒙蒙，整体观感不够清爽。
- 检查发现动态 BLE 控制页已使用 V3.2 暖白 Token，但首页、TPMS、戒指、调试等 legacy 页面仍引用蓝灰色全局背景与辅助表面。

### 统一方案
- 全局画布 --color-bg：#F5F5F0。
- 辅助表面 --color-surface：#F8F8F4。
- 中性边框 --color-border：#E4E2DC。
- 卡片继续使用纯白 #FFFFFF；品牌青绿、文字层级、布局、卡片尺寸与交互不变。
- 动态 BLE 控制页继续使用独立但一致的 --yq-* V3.2 Token。

### 修改边界
- 仅统一全局颜色 Token；不修改页面布局、组件结构、BLE/GATT、命令、连接状态机或业务逻辑。
- 首页、TPMS、戒指、调试及其他引用 legacy Token 的页面自动继承新背景。
- tests/dynamic-ui-visual-regression.js 增加全局暖白 Token 断言，防止蓝灰背景回退。


## 15. 原始 YQ 测量青绿品牌基线（2026-12-09）

### 品牌与基础色
- 唯一品牌强调色：#0EA5A0（原始 YQ 测量青绿）。新首页、AI 生成的 V5 Device Profile 与新建 V4 卡片统一使用该色。
- 页面画布：白色 #FFFFFF；内容卡片：白色；边框：#E6E8EA；图标底：浅青绿 #E8F4F2。
- 主文字：#191F23；辅助文字：#737B81；次要状态：中性灰。
- 不按设备类别随机使用蓝、紫、橙等主题色；不使用渐变、装饰性英文、重复徽章或过重阴影。

### 首页结构
- 四个设备工具使用统一双列卡片。
- 已保存的 V4/V5 设备配置与“新建设备”使用同一双列卡片结构。
- 首页只提供“新建设备”入口；AI 规则导出、JSON 粘贴/文件导入和手动创建继续放在新建设备页面，不重复设置导入卡片。
- 保留蓝牙状态、工具路由、配置打开/长按菜单等既有行为。

### AI 生成配置
- 新生成 V5 Profile 的 controlPanel.color 固定为 #0EA5A0，仅作为 YQ 小程序 UI 品牌色，不代表设备硬件或物理输出。
- V5 Schema 仍允许历史/外部配置使用任意合法 HEX 颜色；导入器不强制重写用户配置，历史 V4/V5 配色保持兼容。
- 该规则只约束呈现，不改变 BLE UUID、Properties、命令、帧解析、倍率、单位或发送时序。
