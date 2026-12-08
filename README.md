# YQ BLE Tool

YQ BLE Tool 是一个基于微信小程序的 BLE 设备配置与调试工具。项目采用 TypeScript、WXML 和 WXSS，面向多类 YQ 智能 BLE 设备，提供可配置的设备档案与动态控制界面。

## 主要模块

- **BLE 通信层**：设备扫描、连接、GATT 服务与特征发现、读写和 Notify 数据处理。
- **设备档案与配置引擎**：通过设备 Profile 描述设备能力、参数和控制项，减少不同设备页面之间的重复实现。
- **动态控制 UI**：根据设备档案渲染开关、按钮、滑条、选择项、颜色和指标等控件。
- **协议与数据处理**：文本流解码、事务处理、配置规则和设备数据解析。
- **OTA 模块**：提供固件升级流程相关能力，具体支持范围以设备 Profile 和目标固件为准。
- **设备专项页面**：包含 TPMS 等设备调试与配置入口。

## 开发环境

- 微信开发者工具（支持小程序项目导入）
- Node.js 与 npm
- TypeScript

## 本地开发

1. 克隆仓库并进入项目目录：

   ```bash
   git clone -b feat/tpms-yq-config https://github.com/D-Lobster/yq-miniprogram-ble_tool.git
   cd yq-miniprogram-ble_tool
   ```

2. 安装项目依赖：

   ```bash
   npm install
   ```

3. 使用微信开发者工具导入项目根目录。
4. 按实际开发账号配置小程序 AppID；本机专属配置放在 `project.private.config.json`，该文件不会提交到 Git。

## 回归测试

在项目根目录执行：

```bash
npm test
npx tsc --noEmit -p tsconfig.json
```

测试脚本覆盖 BLE 基础模块、设备档案、动态控件、配置规则及 OTA 相关逻辑。硬件相关行为仍需在目标设备上进行实机验证。

## 项目结构

- `common/ble/`：BLE 连接与 GATT 通信模块
- `common/framework/`：设备档案、配置、协议与动态 UI 框架
- `common/components/`：可复用控制组件
- `subpkg-custom/`：通用设备控制、配置与编辑页面
- `subpkg-ota/`：OTA 相关实现
- `subpkg-tpms/`：胎压设备专项功能
- `test-cards/`：设备档案与测试样例
- `tests/`：自动化回归测试
- `design-prototype/`：UI 设计原型

## 贡献与问题反馈

欢迎通过 GitHub Issues 反馈问题，或基于功能分支提交 Pull Request。涉及 BLE 协议、设备 Profile 或 OTA 行为的改动，请同时补充测试用例和目标设备验证说明。

## 许可证

本项目采用 [ISC License](LICENSE)。
