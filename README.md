# ⚡ CPQ_Helper（SAP CPQ 全能效率助手 v3.2）

> 零第三方插件依赖（无需 Tampermonkey），纯本地安全运行的 SAP CPQ 网页端自动化效率扩展。

![功能清单](./功能说明2026-12-11.png)

## ✨ 六大核心功能模块
1. **⚡ 一键四连（`run.js`）**：严格按序执行 `Get Costing` → `Get Lead Time` → `Save Quote` → `Update Sales Quote` → 自动弹窗确认 `Yes`（内置底层网络请求与加载遮罩三重严格等待）。
2. **⚡ 一键项目单（`run.js`）**：自动修改渠道为 `Sales Project`、关闭 `Extranet` 权限，并跨页接力将交货冻结状态设为 `Y5 Internal check`。
3. **📊 生成产品表格（`ptable.js`）**：实时解析 `#itemsTable` 商品行与备注信息，一键生成无滚动条自适应表格并支持复制粘贴至 Excel。
4. **📥 CSV 静默导出（`download.js`）**：自动触发批量条目同步并按单价队列精准导出 UTF-8 格式报价单 CSV 文件。
5. **🔢 批量修改 Item GRP Index（`batch_index.js`）**：表头注入快捷输入框，支持最多 100 行索引值并发写入与统一算价。
6. **📅 批量设置交付日期（`batch_rdd.js`）**：支持将 `Requested Delivery Dates` 中的 `Selected Date` 列一键批量同步为 `Current` / `Target` / `Customer`。

## 🚀 本地安装方法（Edge 浏览器）
1. 在 `C:\` 盘根目录新建文件夹 **`C:\CPQ_Helper`**，将本仓库中的 6 个代码文件（`.js` 与 `manifest.json`）放入其中。
2. 打开 Edge 浏览器，地址栏输入 `edge://extensions/` 进入扩展管理页，开启左侧 **“开发人员模式（Developer mode）”**。
3. 点击右上角 **“加载解压缩的扩展（Load unpacked）”**，选中 `C:\CPQ_Helper` 文件夹并启用。
4. 回到 SAP CPQ 报价单页面，按 `Ctrl + F5` 刷新即可使用（详细图文步骤可下载仓库内的 `Java版教程.docx` 查看）。
