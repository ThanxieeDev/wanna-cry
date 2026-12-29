<div align="center">

<img src="assets/readme-banner.gif" alt="WANNA CRY THANXIE animated project banner" width="100%">

### A powerful, customizable multi-user WhatsApp bot

**Download it. Configure it. Learn from it. Build with it.**

<p>
  <a href="https://whatsapp.com/channel/0029Vb8SK8I1HspwdgQJlF1V">
    <img src="https://img.shields.io/badge/WhatsApp-Official%20Channel-25D366?style=for-the-badge&logo=whatsapp&logoColor=white" alt="Official WhatsApp channel">
  </a>
  <a href="https://whatsapp.com/channel/0029Vb8bJ1V7T8bYoJderv1w">
    <img src="https://img.shields.io/badge/Unhappy%20Souls-Follow-128C7E?style=for-the-badge&logo=whatsapp&logoColor=white" alt="Unhappy Souls channel">
  </a>
  <a href="https://whatsapp.com/channel/0029VbE9KJvJkK73C7RNvP2z">
    <img src="https://img.shields.io/badge/CODEX%20AI-Follow-5865F2?style=for-the-badge&logo=whatsapp&logoColor=white" alt="CODEX AI channel">
  </a>
  <a href="https://www.youtube.com/channel/UClwCnj9oPvm4rNUjwJquNdg">
    <img src="https://img.shields.io/badge/YouTube-%40mrzeroexploit-FF0000?style=for-the-badge&logo=youtube&logoColor=white" alt="YouTube @mrzeroexploit">
  </a>
</p>

<p>
  <img src="https://img.shields.io/badge/Version-20.3.0-2563EB?style=flat-square">
  <img src="https://img.shields.io/badge/Runtime-Node.js-339933?style=flat-square&logo=nodedotjs&logoColor=white">
  <img src="https://img.shields.io/badge/WhatsApp-Baileys-25D366?style=flat-square&logo=whatsapp&logoColor=white">
  <img src="https://img.shields.io/badge/Developer-THANXIE%20DEV-7C3AED?style=flat-square">
  <img src="https://img.shields.io/badge/License-Proprietary-red?style=flat-square">
</p>

<table>
  <tr>
    <td align="center"><b>PROJECT</b><br>WANNA CRY THANXIE</td>
    <td align="center"><b>DEVELOPER</b><br>THANXIE DEV</td>
    <td align="center"><b>RELEASE</b><br>v20.3.0</td>
    <td align="center"><b>PLATFORM</b><br>WhatsApp</td>
  </tr>
</table>

</div>

---

## ✨ About WANNA CRY THANXIE

**WANNA CRY THANXIE** is a Node.js WhatsApp bot runtime built around Baileys. It provides WhatsApp session pairing, encrypted session persistence, a command system, moderation tools, media utilities and an API for a separately deployed dashboard.

This repository contains the **bot service**. The dashboard is a separate project and must be deployed separately.

> Your bot. Your configuration. Your community. Built by **THANXIE DEV**.

## 🚀 Features

| Feature | Description |
|---|---|
| WhatsApp pairing | Pair accounts using the configured pairing flow. |
| Multi-user sessions | Session-specific identities and ownership claims. |
| Persistent sessions | Encrypted WhatsApp credentials stored through Supabase. |
| Command system | Public command catalogue with category menus. |
| Group tools | Moderation, welcome automation and group utilities. |
| AI integration | Optional text assistant through a configured provider. |
| Media tools | Media utilities with optional external provider integrations. |
| Security | Authenticated dashboard APIs, owner checks and session leases. |
| Bot artwork | Bundled avatar used by menu and avatar commands. |

Some commands require external provider credentials or services. A registered command does not by itself mean its external provider is configured. Review `PROVIDER-CONFIGURATION.md` and `ADVANCED-MEDIA-SECURITY-SETUP.md`.

## 📥 Project information

- **Bot name:** WANNA-CRY THANXIEE
- **Developer:** THANXIE DEV
- **Current version:** 20.3.0
- **Runtime:** Node.js 22+ (Node.js 24 is the documented deployment runtime)
- **WhatsApp library:** Baileys 7.3.0
- **Database and storage:** Supabase
- **Suggested bot hosting:** Render

## ⚙️ Local setup

### 1. Requirements

Install:
- Node.js 22 or later (Node.js 24 recommended)
- npm
- A Supabase project for persistent multi-user sessions

### 2. Install dependencies

```bash
npm install --include=dev
```

### 3. Configure environment

Copy `.env.example` to `.env` and fill in the required values.

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

At minimum, configure the Supabase credentials, encryption key, owner identity and dashboard origin. Never publish real secret values.

### 4. Prepare Supabase

Run the SQL in `supabase-schema.sql` using your Supabase SQL Editor. Review the schema and security policies before connecting a production WhatsApp account.

### 5. Verify and run

```bash
npm run check
npm test
npm run start:dev
```

For a release build:

```bash
npm run build:release
npm start
```

## ☁️ Deployment overview

The bot service is designed for a Render web service. The dashboard is a separate deployment and is not included in this bot-only repository.

Typical Render settings:

| Setting | Value |
|---|---|
| Runtime | Node |
| Build command | `npm install --include=dev --no-audit --no-fund && npm run check && npm test && npm run build:release && npm prune --omit=dev` |
| Start command | `npm start` |
| Health endpoint | `/health` |
| Node version | 24 |

Set the required environment variables in the hosting provider's secret/environment settings. Do not commit `.env`.

**Free-hosting note:** Free instances may sleep and do not guarantee continuous WhatsApp connectivity. Read `PERSISTENCE-AND-FREE-HOSTING.md` before relying on a free deployment.

## 🔐 Security and responsible configuration

- Never commit `.env`, API keys, Supabase service-role keys, encryption keys or WhatsApp session credentials.
- Keep this repository private unless you have reviewed and changed the proprietary license and confirmed you have the right to publish every included component.
- Use a disposable WhatsApp account for initial testing.
- Keep encrypted backups of persistent data.
- Configure only authorized third-party media and search providers.
- Read `SECURITY.md` before deploying.

## 📣 Official channels

<div align="center">

| Platform | Community | Link |
|---|---|---|
| WhatsApp | **WANNA CRY THANXIE – Official Channel** | [Follow channel](https://whatsapp.com/channel/0029Vb8SK8I1HspwdgQJlF1V) |
| WhatsApp | **Unhappy Souls 😔** | [Follow channel](https://whatsapp.com/channel/0029Vb8bJ1V7T8bYoJderv1w) |
| WhatsApp | **CODEX AI** | [Follow channel](https://whatsapp.com/channel/0029VbE9KJvJkK73C7RNvP2z) |
| YouTube | **@mrzeroexploit** | [Visit YouTube channel](https://www.youtube.com/channel/UClwCnj9oPvm4rNUjwJquNdg) |

<a href="https://whatsapp.com/channel/0029Vb8SK8I1HspwdgQJlF1V">
  <img src="https://img.shields.io/badge/WHATSAPP-%20JOIN%20OUR%20CHANNEL-25D366?style=for-the-badge&logo=whatsapp&logoColor=white" alt="Join the official WhatsApp channel">
</a>

</div>

## 👨‍💻 Developer

<div align="center">

**THANXIE DEV**

*Building tools, bots and digital experiences.*

</div>

## 📄 License

This project currently includes a proprietary, all-rights-reserved license. It is **not** an open-source or free-to-modify license. Do not advertise it as open source or permit public redistribution unless the copyright holder intentionally changes the license.

---

<div align="center">

**WANNA CRY THANXIE · THANXIE DEV**

[Official WhatsApp Channel](https://whatsapp.com/channel/0029Vb8SK8I1HspwdgQJlF1V) · [Unhappy Souls](https://whatsapp.com/channel/0029Vb8bJ1V7T8bYoJderv1w) · [CODEX AI](https://whatsapp.com/channel/0029VbE9KJvJkK73C7RNvP2z) · [YouTube @mrzeroexploit](https://www.youtube.com/channel/UClwCnj9oPvm4rNUjwJquNdg)

<sub>Thank you for supporting the project. Stay connected.</sub>

</div>
