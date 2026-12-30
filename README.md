<div align="center">

<img src="assets/readme-banner.gif" alt="WANNA-CRY THANXIEE" width="100%">

# WANNA-CRY THANXIEE

**Multi-user WhatsApp bot built with Node.js and Baileys.**

**Developed by THANXIE DEV**

</div>

## About

WANNA-CRY THANXIEE is a WhatsApp bot with multi-user pairing, session management, group tools, media utilities and optional AI integrations.

## Features

- Multi-user WhatsApp pairing and isolated sessions
- Group moderation and automation
- Media, sticker and utility commands
- Optional AI and external provider integrations
- Supabase-backed session storage

Some features require external services or API credentials.

## Setup

**Requirements:** Node.js 22+ and a Supabase project.

```bash
npm install
cp .env.example .env
```

Add the required values to `.env`, then prepare the database using `supabase-schema.sql`.

Run locally:

```bash
npm run check
npm test
npm run start:dev
```

## Deployment

Build and start the release:

```bash
npm run build:release
npm start
```

Configure production secrets in your hosting provider. Never commit `.env`, API keys or WhatsApp session credentials.

## Developer

**THANXIE DEV**

[GitHub](https://github.com/ThanxieeDev)

</div>
