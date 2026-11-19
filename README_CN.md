
<div align="center">
  <img src="public/logo.svg" width="120" height="120" alt="Kunhou Karma Logo" />
  <h1>鲲侯·Karma</h1>
  <p>
    <b>掌控财富命运的记账系统 | The Ledger of Destiny</b>
  </p>
  <p>
    <a href="README.md">English</a> | <b>简体中文</b>
  </p>
  <p>
    <a href="https://vuejs.org/"><img src="https://img.shields.io/badge/Vue-3.5-4FC08D?style=flat-square&logo=vue.js" alt="Vue 3" /></a>
    <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript" alt="TypeScript" /></a>
    <a href="https://vitejs.dev/"><img src="https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite" alt="Vite 8" /></a>
    <a href="https://tailwindcss.com/"><img src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=flat-square&logo=tailwindcss" alt="Tailwind CSS v4" /></a>
    <a href="https://supabase.com/"><img src="https://img.shields.io/badge/Supabase-Database-3ECF8E?style=flat-square&logo=supabase" alt="Supabase" /></a>
    <a href="https://www.cloudflare.com/products/r2/"><img src="https://img.shields.io/badge/Cloudflare-R2_Storage-F38020?style=flat-square&logo=cloudflare" alt="Cloudflare R2" /></a>
    <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square" alt="License: MIT" /></a>
  </p>
</div>

---

> [!IMPORTANT]
> **🔴 在线体验 (Live Demo)**: [https://karma.xuebz.com/](https://karma.xuebz.com/)
>
> 点击登录页的 **"👋 访客试用 (Guest Demo)"** 按钮，即可进入拥有 2 年模拟数据的完整演示环境。
> *注：访客数据仅保存在您的浏览器内存中，刷新页面即重置，安全无痕，不会影响主数据库。*

## 📖 序言：清洁算法与命运账本

**鲲侯·Karma** 不仅仅是一个记账工具，它是 **"清洁算法" (Clean Algorithm)** 哲学的终极实践。

在数字时代，数据即命运。混乱的账目导致混乱的人生，而在删除时留下的"数据残渣"，更是对系统洁癖的亵渎。**Karma** 专为那些对数据主权、隐私和系统完整性有着极致追求的 "开源隐士" 打磨。

> "凡是不能被彻底删除的，都是负债。" —— *清洁算法哲学*

---

## ✨ 核心特性

### 1. 🧹 清洁算法 (The Clean Algorithm)
这是 Karma 的灵魂所在。我们采用 **数据库优先（DB-First）、R2 事后清理 + Cron 孤儿回收** 的可靠销毁协议：
*   **数据库权威先行**: 删除单笔账单、账本或注销 Karma 账号数据统一经由 `POST /api/cleanup`（服务端 `service_role` 事务 RPC `karma_delete_ledger` / `karma_cleanup_user_data`）优先完成数据库删除，彻底避免"附件已删但数据库回滚"造成的不可逆数据损坏，且始终保留共享的 Supabase Auth 用户与 `profiles`。
*   **R2 事后清理**: 数据库确认删除后，服务端严格按用户命名空间（`karma/{userId}/...`）清理 Cloudflare R2 中对应附件；若遇短暂网络或存储波动，接口返回 `202` 与 `storageCleanupPending: true`，不影响用户数据一致性。
*   **孤儿兜底回收**: 配合带鉴权的定时任务 `POST /api/cron/cleanup-orphan-images`，定期回收延迟失败或历史残留的孤儿附件，确保长期零残留。

### 2. 🗄️ 许可式插槽系统 (Permission Slot System)
我们重新发明了附件管理交互，拒绝平庸的拖拽区。
*   **10个独立像限**: 提供最多 10 个独立的附件插槽，每个插槽都是一个独立的数据像限。
*   **双因交互模式**:
    *   **点击图标**: 优雅地唤起文件选择器。
    *   **点击空白**: 将焦点汇聚于此，直接 `Ctrl+V` 粘贴剪贴板中的图片或文件，如手术刀般精准。
*   **动态扩展**: 始于极简，按需增加，从不因为未使用的功能占用您的视觉带宽。

### 3. ☁️ 现代分布式解耦架构 (Decoupled Storage)
遵循最先进的分布式系统设计原则，实现元数据与重资产的物理隔离。
*   **Supabase (PostgreSQL)**: 负责高并发的元数据读写、实时订阅与金融级的数据强一致性。
*   **Cloudflare R2**: 承担重资产（文件）的托管，利用其遍布全球的边缘网络提供零出口费用的极速访问。
*   **安全屏障**: 数据库仅通过加密键值索引文件，即便数据库泄露，源文件依然处于隔离保护之中。

---

## 🛠️ 技术栈演练

本项目采用 2026 年现代 Web 开发的黄金标准构建：

*   **前端核心**: [Vue 3.5](https://vuejs.org/) (Composition API) + [Vite 8](https://vitejs.dev/) (Rolldown 引擎)
*   **类型系统**: [TypeScript 5.9](https://www.typescriptlang.org/) (全链路类型安全)
*   **视觉语言**: [TailwindCSS v4](https://tailwindcss.com/) (原子化设计 + Vite 插件)
*   **路由系统**: [Vue Router 5](https://router.vuejs.org/) (return 模式守卫)
*   **后端即服务 (BaaS)**: [Supabase](https://supabase.com/)
*   **对象存储**: [Cloudflare R2](https://www.cloudflare.com/products/r2/) (Cloudflare Pages R2 绑定)
*   **部署托管**: [Cloudflare Pages](https://developers.cloudflare.com/pages/)

---

## 🚀 部署与安装

如果您也是一位极客，想要私有化部署这套系统：

> 本地工具链统一使用 Node.js 24（仓库包含 `.nvmrc`）。

### 1. 克隆命运之书
```bash
git clone https://github.com/perfhelf/Karma.git
cd Karma
```

### 2. 注入能量（安装依赖）
```bash
npm install
```

### 3. 配置秘钥环境
在根目录创建 `.env` 文件，填入前端构建所需配置：
```env
VITE_SUPABASE_URL=your_supabase_url
VITE_SUPABASE_ANON_KEY=your_supabase_key
R2_PUBLIC_DOMAIN=your_r2_domain
```

在 Cloudflare Pages 环境变量（或本地 `.dev.vars`）中配置服务端密钥：
*   `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY`
*   `R2_PUBLIC_DOMAIN` 及 R2 存储桶绑定 `IMG_BUCKET`
*   `CRON_SECRET`：`/api/cron/*` 端点必填的 `X-Cron-Secret` 鉴权密钥
*   `ADMIN_EMAILS`：可选，逗号分隔的管理员邮箱白名单（自动去除空白、大小写不敏感；未配置时默认兜底 `perfhelf@gmail.com`）。注：Supabase 数据库侧 RLS（`karma_has_access()` 与 `karma_authorized_users` 策略）默认匹配 `perfhelf@gmail.com`，如需新增数据库级直连管理员请同步调整 SQL 策略。

### 4. 启动观测站
```bash
npm run dev
```

### 5. 部署到 Cloudflare Pages
```bash
npm run cf:deploy
```

---

<p align="center">
  Built with obsession by <b>perfhelf</b>
</p>

## 🔒 2026 健康加固与活汇率

当前版本新增了持续授权校验、R2 用户命名空间、严格附件限制、fail-closed Cron、事务化数据清理、分页加载、日期边界修复以及多币种汇率快照。

### 数据库迁移

部署新版应用前，必须在 Supabase SQL Editor 中人工审查并按场景执行对应脚本：

*   **全新建库**：直接执行 `supabase_schema.sql` 即可（已完整收编 `02`–`08` 全部表结构、RPC、触发器、约束、索引与安全 RLS）。
*   **既有库升级**：按顺序执行以下两个幂等迁移脚本（可安全重跑）：

```text
07_comprehensive_health_hardening.sql
08_security_and_integrity_hardening.sql
```

说明：
*   `07_comprehensive_health_hardening.sql`：建立隔离授权函数、清理 RPC、多币种汇率种子与快照回填（优先按 `user_settings.base_currency` 回填，兜底 `'CNY'`；先以有效 `USD.rate_to_cny` 反推 `CNY.usd_per_unit` 再回填交易）。
*   `08_security_and_integrity_hardening.sql`：加固数据库层防线，包括 `transactions.attachments` 归属命名空间校验触发器（封堵伪造他人/外站 R2 key，同时在 `UPDATE` 时兼容保留已有历史 `karma/...` key）、跨用户外键归属校验、分类防自引用与环路触发器、账本默认/归档不变量与部分唯一索引、交易与汇率合法性 `CHECK` 约束、移除 `authenticated` 对 `ledgers`/`transactions` 的直接 `DELETE` 策略（统一收口至 `POST /api/cleanup`）、补齐分页与 GIN 索引以及 `profiles.updated_at` 自动更新触发器。
*   应用未检测到清理 RPC 时，危险删除操作会返回 `migration_required`，不会退回旧的不安全清理流程。所有清理及管理员撤销/删除操作均不会删除共享的 Supabase Auth 用户与 `profiles`。旧外币账单没有历史行情可恢复，只会使用迁移时已有汇率做估算；缺少汇率的记录保持未换算状态，不会按 1:1 伪造。
*   本项目附件全部托管于 Cloudflare R2，**严禁**创建公开的 Supabase Storage `karma` 桶（`06_verification_note.sql` 仅作纯注释归档说明）。

### 活汇率

汇率由 Cloudflare Pages Function 在服务端低频读取 Yahoo Finance 延迟行情，并以 USD 为锚计算任意币种之间的交叉汇率：

```text
source → target = usd_per_unit(source) / usd_per_unit(target)
```

刷新入口：

```text
POST /api/cron/update-exchange-rates
X-Cron-Secret: <CRON_SECRET>
```

建议 cron-job.org 使用 Asia/Shanghai 时区，每天 `00:05` 与 `12:05` 调用。端点会自动跳过周末，并在 11 小时内已有成功更新时幂等跳过。单个币种失败不会覆盖数据库中的最后有效值。

孤儿附件清理入口同样只允许 POST，并且在缺少密钥时拒绝运行：

```text
POST /api/cron/cleanup-orphan-images
X-Cron-Secret: <CRON_SECRET>
```

Yahoo Chart 属于可替换的 best-effort 数据源，没有金融级 SLA。正式商业化前应切换为具有明确授权和 SLA 的汇率服务。

### 本地验收

```bash
npm run lint
npm run test:run
npm run typecheck
npm run build
npm run cf:functions:build
npm audit --omit=dev --registry=https://registry.npmjs.org
```
