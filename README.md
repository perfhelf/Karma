
<div align="center">
  <img src="public/logo.svg" width="120" height="120" alt="Kunhou Karma Logo" />
  <h1>鲲侯·Karma</h1>
  <p>
    <b>The Ledger of Destiny. / 掌控财富命运的记账系统。</b>
  </p>
  <p>
    <b>English</b> | <a href="README_CN.md">简体中文</a>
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
> **🔴 Live Demo**: [https://karma.xuebz.com/](https://karma.xuebz.com/)
>
> Experience the **"Guest Demo"** mode with pre-populated data (2024-2026).
> No signup required. Just click **"👋 Guest Demo"** on the login page.
> *Note: Guest data is stored locally in your browser memory and resets on refresh. It does not touch the real database.*

## 📖 Introduction (简介)

**Kunhou Karma** is not just a bookkeeping tool; it is a **"Personal Micro-SaaS Financial System"** designed for the modern era.

Most finance apps are either too simple (manual input only) or too complex (requiring Docker/Servers). Karma strikes the perfect balance by leveraging a **Serverless + Edge** architecture. It delivers enterprise-grade security, infinite scalability, and zero maintenance cost for individual users.

**鲲侯·Karma** 不仅仅是一个记账工具，它是一套现代化的 **"个人微型金融 SaaS 系统"**。
大多数记账软件要么太简单（只是个 Excel），要么太重（需要自己维护服务器 docker）。Karma 通过 **Serverless + Edge** 架构实现了完美的平衡：企业级的安全与高可用，同时保持**零运维成本**。

## 🌟 Why Karma? (核心亮点)

### 1. Zero Maintenance Architecture (零运维架构)
Karma runs entirely on the Edge. No servers to patch. No disks to fill up.
- **Compute**: Cloudflare Pages + Pages Functions (Global Edge Runtime)
- **Database**: Supabase (PostgreSQL with RLS Security)
- **Assets**: Cloudflare R2 (AWS S3 Compatible, Zero Egress Fees)

### 2. The Cleaning Algorithm (清洁算法) ✨
We take "Data Ownership" seriously. Deleting a transaction, ledger, or account follows a **Database-First, Best-Effort R2 Cleanup + Cron Orphan Recovery** protocol:
- **Authoritative DB Deletion First**: Destructive operations go through `POST /api/cleanup` using `service_role` transactional RPCs (`karma_delete_ledger`, `karma_cleanup_user_data`) so database state is always consistent and shared Supabase Auth accounts (`auth.users` / `profiles`) are preserved.
- **Deferred R2 Recovery**: After database deletion succeeds, Karma cleans up owned `karma/{userId}/...` receipt objects in Cloudflare R2. If transient storage errors occur, the API returns `202` (`storageCleanupPending: true`) and `POST /api/cron/cleanup-orphan-images` recovers any residual orphan files.

### 3. Advanced Security & Isolation (分布式风控) 🛡️
- **Dual-Factor Zombie Check**:
  Your account activity is tracked via a distributed "Heartbeat" system. Even if you don't login to the main dashboard, your activity in Karma sends survival signals to prevent your account from being flagged as inactive. (Karma ↔ Sub-App Heartbeat Sync).
- **Scope Lockdown**:
  We distinguish between `Local Logout` (clear current session) and `Global Logout` (destroy all sessions), preventing accidental cross-app session termination.

### 4. Decoupled Authorization (权限解耦) 🔐
Karma operates on a strictly isolated authorization table (`karma_authorized_users`). Your status in Karma is completely independent of other apps in the ecosystem (like user matrix), ensuring true multi-tenant isolation even within a shared database architecture.

## ⚡ Functional Features (功能特性)

*   **Multi-Currency Engine**: Supports CNY, USD, EUR, GBP, JPY, HKD, AUD, MYR, THB, SGD with auto-updating exchange rates.
*   **50-Year Visualization**: Dashboard supports a timeline from 2020 to 2070.
*   **Permission Slot System**: A reimagined, 10-slot dedicated attachment interface for power users.
*   **Admin God View**: Built-in specialized administration panel for user management.

## 🛠️ Tech Stack (技术栈)

This project is a textbook example of the "Golden Triangle" stack:

- **Frontend**: Vue 3.5 (Composition API), Vite 8 (Rolldown), TailwindCSS v4
- **Language**: TypeScript 5.9 (Strict Mode)
- **Routing**: Vue Router 5
- **Backend**: Supabase (PostgreSQL, Auth, Edge Functions)
- **Storage**: Cloudflare R2 (S3 Protocol)
- **Deployment**: Cloudflare Pages

## 🚀 Getting Started

1. **Clone the repository**
   ```bash
   git clone https://github.com/perfhelf/Karma.git
   cd Karma
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Configure Environment**
   Create a `.env` file in the root directory for the frontend build:
   ```env
   VITE_SUPABASE_URL=your_supabase_url
   VITE_SUPABASE_ANON_KEY=your_supabase_key
   R2_PUBLIC_DOMAIN=your_r2_domain
   ```
   Configure server-side secrets in Cloudflare Pages (or `.dev.vars` locally):
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
   - `R2_PUBLIC_DOMAIN` and R2 binding `IMG_BUCKET`
   - `CRON_SECRET`: required `X-Cron-Secret` header value for `/api/cron/*` endpoints
   - `ADMIN_EMAILS`: optional comma-separated list of administrator emails (case-insensitive; defaults to `perfhelf@gmail.com` if omitted). Note: database-side RLS policies in SQL (`karma_has_access()` / `karma_authorized_users`) default to `perfhelf@gmail.com` unless updated in SQL.

4. **Run Development Server**
   ```bash
   npm run dev
   ```

5. **Deploy to Cloudflare Pages**
   ```bash
   npm run cf:deploy
   ```

## 📄 License

This project is open-sourced under the [MIT License](LICENSE).

---

<p align="center">
  Built with ❤️ by <b>perfhelf</b> (Xuebz Design)
</p>

## 2026 Security, Integrity Hardening and Live FX Rates

Before deploying this application version, review and manually apply the database migrations in Supabase:

- **Brand-new database**: apply `supabase_schema.sql` alone (complete baseline incorporating migrations `02` through `08`).
- **Existing database upgrade**: apply `07_comprehensive_health_hardening.sql` (if not yet applied), followed by `08_security_and_integrity_hardening.sql`. Both migrations are idempotent.

Migration `08_security_and_integrity_hardening.sql` enforces database-layer attachment namespace validation (`karma/{userId}/...`), cross-user foreign key ownership and category cycle protection, ledger/transaction/exchange-rate integrity constraints, disables direct `authenticated` `DELETE` on `ledgers`/`transactions` (requiring `POST /api/cleanup`), and adds pagination/attachment indexes plus `profiles.updated_at` auto-update triggers. Destructive cleanup APIs fail closed with `migration_required` when cleanup RPCs are missing.

Configure `CRON_SECRET` and `ADMIN_EMAILS` in Cloudflare Pages Functions environment settings before deployment. Live delayed FX quotes are fetched server-side from a replaceable Yahoo Chart provider. Schedule `POST /api/cron/update-exchange-rates` at 00:05 and 12:05 Asia/Shanghai with the `X-Cron-Secret` header. The endpoint skips weekends, preserves the last valid quote on partial failures, and derives cross rates through a USD anchor.

See `README_CN.md` for the complete migration, cron, security, and verification instructions.
