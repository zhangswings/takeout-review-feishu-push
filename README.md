# 外卖差评飞书推送助手

<p align="left">
  <img src="icons/icon128.png" width="72" alt="Logo">
</p>

一款零外部依赖的 **Chrome Manifest V3** 扩展程序：在浏览器已登录美团管家外卖版的前提下，可从**任意标签页**一键拉取指定日期（默认昨日 `T-1`）外卖中差评明细，自动识别门店所属省份，并以 **飞书卡片 2.0（汇总统计 + 原生表格明细自动分页）** 精准推送到各区域飞书群。

---

## 核心特性

- **任意页面静默拉取**：自动复用已打开的 `pos.meituan.com` 标签页或在后台静默建页拉取后自动关闭，在页面 `MAIN` 环境触发原生 `mtgsig` 签名与 Cookie，无需手动切页或复制 Token。
- **按日本地缓存**：拉取过的数据按 `YYYY-MM-DD` 缓存在 `chrome.storage.local`，避免重复请求美团接口；支持随时点击 `↻ 强制刷新`。
- **门店名智能省市识别**：当接口未返回省份字段时，自动根据关联门店名称及 31 省 / 200+ 地级市映射表推断所属省份。
- **差异化分群路由**：
  - 支持单省群（如北京、上海、山东等）、多省逗号合并群（如 `广东,福建`）、全国汇总群。
  - 支持按群独立设置星级阈值（`≤ 3 星` / `≤ 2 星` / `仅 1 星`）。
- **原生飞书表格卡片 + 动态装箱**：
  - 汇总统计（总数、1/2/3 分拆解、平台分布、TOP5 门店）+ 原生 `table` 表格明细；按 `28KB` 字节体积动态装箱分页，不超限不截断。
  - 内置 WebCrypto `HMAC-SHA256` 自定义机器人签名校验与 `300ms` 请求节流。
- **本地高清表格长图 & CSV 导出**：每个群支持一键渲染 `2× Retina` 高清表格 PNG 并复制到剪贴板（直接 `Cmd/Ctrl+V` 贴入飞书群），或按群导出 UTF-8 BOM CSV。
- **日期防错与定时自动化**：前后端双重校验禁止拉取今日以后的未来日期；内置 `chrome.alarms` 每日定时自动推送与失败飞书告警，以及配置 JSON 一键导入/导出。

---

## 快速开始

### 1. 安装扩展
1. 下载或克隆本仓库到本地：
   ```bash
   git clone https://github.com/zhangswings/takeout-review-feishu-push.git
   ```
2. 打开 Chrome 访问 `chrome://extensions/`，开启右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择本仓库根目录。

### 2. 配置飞书群规则
1. 点击浏览器右上角插件图标 → **「⚙️ 配置」**。
2. 在 **「推送群规则」** 中填入各群的飞书自定义机器人 Webhook URL（如开启了签名校验，同步填入 Secret），并可点击每张规则卡片上的 **「测试连接」** 立即验证。
3. 也可直接参考 [config.example.json](config.example.json)（内置 14 个全国分公司及合并区域模板），填入 Webhook 后在配置页 **「定时任务与高级设置 → 导入配置 JSON」** 一键导入。

### 3. 日常使用
1. 确保浏览器曾登录过 `https://pos.meituan.com/web/operation/comment-detail#/rms-takeout/comment-detail`。
2. 在任意网页点击插件图标 → **「1. 拉取并预览」**。
3. 核对各群匹配条数后，点击 **「2. 推送到已选群」**（或点 **「导出 CSV」** 下载各省独立明细文件）。

---

## 目录结构

```text
.
├── manifest.json           # MV3 扩展清单与权限声明
├── background.js           # 后台服务：静默拉取、省市推断、飞书卡片构造与签名推送、定时任务
├── popup.html / popup.js   # 弹窗工作台：日期选择、缓存态、KPI 概览、分群勾选与导出
├── options.html / options.js # 双栏配置台：群规则管理、测试连接、定时任务与 JSON 导入导出
├── icons/                  # 16 / 48 / 128px 应用图标
├── config.example.json     # 14 区域分公司默认规则模板（无真实凭证）
├── package.json            # 语法检查 (npm run lint) 与打包 (npm run pack) 脚本
└── .github/workflows/ci.yml # GitHub Actions 自动校验
```

---

## 本地校验与打包

```bash
# 检查 JS 语法与 manifest.json 合法性
npm run lint

# 打包为可分发给团队的 .zip 压缩包
npm run pack
```

## 安全说明

- 所有飞书 Webhook、签名密钥与可选的飞书应用凭证均仅保存在用户本地浏览器 `chrome.storage.local` 中，**请勿将包含真实 Webhook/Secret 的导出配置文件提交到公开仓库**。
- 本项目仅作为个人/内部运营效率工具，遵循 MIT License。
