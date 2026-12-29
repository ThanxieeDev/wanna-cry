# Security Policy — WANNA-CRY THANXIEE

This repository contains proprietary bot software. Do not publish vulnerability
reports, credentials, WhatsApp session material, or personal data in public issues.

## Reporting a vulnerability

Send a private report to the project owner through the contact channel published
in the project's official dashboard. Include the affected version, impact, and
reproduction steps. Do not include live access tokens, service-role keys, or raw
WhatsApp credentials.

## Security expectations

- Keep the source repository private and enable multi-factor authentication.
- Grant repository access only to trusted collaborators; remove access when no
  longer required.
- Enable GitHub secret scanning and push protection where available.
- Store production secrets only in Render environment settings or a secret manager.
- Never commit `.env`, Supabase service-role keys, encryption keys, VIP peppers,
  Backblaze keys, or WhatsApp auth rows.
- Keep the original source and production obfuscated build separate.
- Report dependency vulnerabilities and update supported dependencies promptly.

Obfuscation is a deterrent, not cryptographic source protection. The deployed
application must never contain private keys or credentials in its JavaScript bundle.
