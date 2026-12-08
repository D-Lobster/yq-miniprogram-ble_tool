# YQ Smart BLE · Harmony × HyperOS UI V3

## 设计原型

直接使用 Chrome 打开：
- yq-smart-ble-harmony-hyperos.html：七种设备语义组合的交互原型
- runtime-theme-preview.html：从生产 app.scss、控制页 index.scss 和七种公共控件 SCSS 提取的视觉验证页

## 原型场景

1. 环境监测仪：多指标 + 单次查询动作
2. 双通道雾化控制器：状态 + 多滑条 + 上报模式
3. 智能门锁：状态 + 多离散动作
4. 智能运动设备：运动指标 + 动作 + 模式
5. 电源监测模块：多指标 + 连续参数
6. 智能开关：少量动作 + 模式
7. 通用控件组合样例：覆盖 button / toggle / slider / choice / color / text / display

数据均为视觉演示数据，不代表真实设备状态，不发送 BLE 指令。

## 预览截图

- preview-0.png 至 preview-6.png：设计原型七种场景
- runtime-theme-preview-390.png：生产样式提取页，390px
- runtime-theme-preview-320.png：生产样式提取页，320px

## 生产样式提取页如何生成

PowerShell 命令：

    python design-prototype\ui-harmony-hyperos\generate-runtime-preview.py
    python design-prototype\ui-harmony-hyperos\test-runtime-preview.py

生成器读取：
- app.scss
- subpkg-custom/pages/control/index.scss
- common/components/control-button/index.scss
- common/components/control-toggle/index.scss
- common/components/control-slider/index.scss
- common/components/control-choice/index.scss
- common/components/control-color/index.scss
- common/components/control-text/index.scss
- common/components/control-metric/index.scss
- common/components/control-icon/index.scss

测试使用 Windows Python Playwright + 已安装 Chrome，把 rpx 按 0.52 比例转换成 px 后进行浏览器样式解析和视口检查。

## 本轮验证边界

- CSS 解析规则数：545
- YQ 主色、页面渐变和玻璃卡片变量均成功解析
- 390px / 320px 无横向溢出
- JavaScript 运行时错误数：0

注意：该测试是生产 SCSS 的浏览器提取验证，不等同于微信开发者工具的 WXML/WXSS 编译，也不等同于 iOS / Android 真机验收。HTML 原型与生产页面均不发送 BLE 命令。
