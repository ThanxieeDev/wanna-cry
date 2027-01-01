<div align="center">

<img src="assets/readme-banner.svg" alt="WANNA-CRY THANXIEE — WhatsApp automation" width="100%">

# WANNA-CRY THANXIEE

### Your WhatsApp. Your session. Your control.

**A multi-user WhatsApp automation platform built with Node.js, Baileys and Supabase.**

Maintained by **THANXIEE DEV**

<p>
  <a href="https://thanxie-dev.vercel.app"><img alt="Dashboard" src="https://img.shields.io/badge/CONTROL%20CENTRE-Open%20Dashboard-16A34A?style=for-the-badge&logo=vercel&logoColor=white"></a>
  <a href="https://wanna-cry.onrender.com/health"><img alt="API health" src="https://img.shields.io/badge/API-Health%20Check-111827?style=for-the-badge&logo=render&logoColor=white"></a>
  <a href="https://github.com/ThanxieeDev/wanna-cry"><img alt="GitHub repository" src="https://img.shields.io/badge/SOURCE-GitHub-181717?style=for-the-badge&logo=github&logoColor=white"></a>
</p>

<p>
  <a href="https://wa.me/263780706629"><img alt="WhatsApp support" src="https://img.shields.io/badge/WHATSAPP-Support-25D366?style=for-the-badge&logo=whatsapp&logoColor=white"></a>
  <a href="https://github.com/ThanxieeDev"><img alt="GitHub profile" src="https://img.shields.io/badge/DEVELOPER-THANXIEE%20DEV-181717?style=for-the-badge&logo=github&logoColor=white"></a>
  <a href="https://thanxie-dev.vercel.app/portfolio.html"><img alt="Portfolio" src="https://img.shields.io/badge/PORTFOLIO-Explore-7C3AED?style=for-the-badge&logo=vercel&logoColor=white"></a>
</p>

</div>

---

## ✦ Platform overview

WANNA-CRY THANXIEE is a multi-user WhatsApp Web automation service. Each user pairs their own WhatsApp account and operates an isolated session through the bot and its companion dashboard.

| Layer | Technology |
|---|---|
| WhatsApp connectivity | Baileys |
| Runtime and API | Node.js · Express |
| Session and workspace data | Supabase · PostgreSQL |
| Hosting | Render |
| Control centre | React dashboard · Vercel |
| Media processing | FFmpeg · Sharp |

## ◈ Core capabilities

- **Multi-user pairing** — users connect their own WhatsApp accounts with the branded `THANXIEE` pairing code.
- **Session isolation** — account data and session ownership are separated.
- **Session coordination** — server registration, heartbeats and capacity-aware assignment.
- **Automation toolkit** — group administration, utilities, media tools and scheduled actions.
- **Dashboard API** — pairing, account status, session controls and operational visibility.
- **Workspace security** — Supabase Auth, owner/member roles and server-side authorization.
- **Optional AI and providers** — provider configuration is managed through deployment environment variables.

> WhatsApp is a third-party platform. Use this project responsibly and follow WhatsApp's terms. This is an independent community project, not an official WhatsApp product.

## ⌁ Quick start

**Requirements:** Node.js 22 or newer, npm, and a configured Supabase project.

```bash
git clone https://github.com/ThanxieeDev/wanna-cry.git
cd wanna-cry
npm install
cp .env.example .env
npm run check
npm test
npm run start:dev
```

For a production build:

```bash
npm run build:release
npm start
```

## ⚙ Configuration

Configure secrets in the hosting provider's environment settings. Do not commit `.env`, Supabase service-role keys, AI provider keys, WhatsApp credentials or encryption secrets.

| Variable | Purpose |
|---|---|
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Supabase access |
| `AUTH_ENCRYPTION_KEY` | Encrypt stored WhatsApp authentication data |
| `OWNER_AUTH_USER_IDS` | Comma-separated trusted owner Auth UUIDs |
| `DASHBOARD_ORIGIN` | Allowed dashboard origin(s) for API access |
| `BOT_SERVER_ID` | Optional stable server identity |
| `BOT_SERVER_REGION` | Region label shown in server monitoring |
| `MAX_SESSIONS` | Maximum sessions assigned to this server |
| `PAIRING_CODE` | Branded pairing code; expected value: `THANXIEE` |

See `.env.example` and `render.yaml` for the complete deployment configuration. Set provider credentials only for integrations you intend to enable.

## ⇄ Connected services

<div align="center">

<a href="https://www.whatsapp.com/"><img alt="WhatsApp" src="https://img.shields.io/badge/WhatsApp-25D366?style=for-the-badge&logo=whatsapp&logoColor=white"></a>
<a href="https://github.com/ThanxieeDev/wanna-cry"><img alt="GitHub" src="https://img.shields.io/badge/GitHub-181717?style=for-the-badge&logo=github&logoColor=white"></a>
<a href="https://render.com/"><img alt="Render" src="https://img.shields.io/badge/Render-46E3B7?style=for-the-badge&logo=render&logoColor=111827"></a>
<a href="https://vercel.com/"><img alt="Vercel" src="https://img.shields.io/badge/Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white"></a>
<a href="https://supabase.com/"><img alt="Supabase" src="https://img.shields.io/badge/Supabase-3FCF8E?style=for-the-badge&logo=supabase&logoColor=111827"></a>
<a href="https://nodejs.org/"><img alt="Node.js" src="https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white"></a>

</div>

| Destination | Open |
|---|---|
| Dashboard | [thanxie-dev.vercel.app](https://thanxie-dev.vercel.app) |
| Bot API health | [wanna-cry.onrender.com/health](https://wanna-cry.onrender.com/health) |
| Dashboard source | [GitHub repository](https://github.com/ThanxieeDev/wanna-cry-thanxiee-dashboard) |
| Developer portfolio | [THANXIEE DEV](https://thanxie-dev.vercel.app/portfolio.html) |
| WhatsApp support | [Chat with the developer](https://wa.me/263780706629) |

## ♡ Credits & support

Created and maintained by **THANXIEE DEV**.

If this project helps you, support development by starring the repository and sharing the project with your community.

<div align="center">

**WANNA-CRY THANXIEE** · Built with purpose.

</div>
