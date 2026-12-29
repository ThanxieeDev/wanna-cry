# Shadow Enforcement — operator guide

All commands in this module are hidden from `.all-menu`. They are protected by the existing VIP or paired-account-owner checks and require the caller to be a group administrator for group operations. The bot must also be a group administrator for actions that remove members.

## Case management

- `.report @member reason` — create a report case.
- `.reports` — list open cases.
- `.investigate @member reason` — open an investigation; `.investigate SC-XXXXXX` inspects a case.
- `.casefile SC-XXXXXX` — show a case file.
- `.modcase SC-XXXXXX open|investigating|closed` — update case status.
- `.exportcase SC-XXXXXX` or `.exportcase all` — send a JSON export to the group. Treat exports as confidential; case files, report lists, watchlists and risk summaries are sent to the requesting moderator by direct message rather than posted in the group.
- `.enforce SC-XXXXXX warn|mute|remove|tempban [duration]` — apply a reviewed case action. `.enforce SC-XXXXXX close` closes the case.

## Risk and member records

- `.watchlist @member reason`, `.watchlist list`, `.watchlist remove @member` — watchlist only; it does not itself restrict a member.
- `.flaguser @member reason` — add a moderator flag and create a case.
- `.threatlevel @member low|medium|high|critical` — store a moderator assessment.
- `.riskscore @member` — show a transparent internal triage score. It is not proof of misconduct or an automated prediction.
- `.trusted @member` / `.untrusted @member` — manage group-local trusted status.

## Restrictions

- `.softban @member [duration]` — timed virtual mute; member stays in group.
- `.shadowban @member` — silent virtual message suppression; WhatsApp itself does not provide an invisible shadow-ban feature.
- `.tempban @member 10m|2h|7d [reason]` — remove and block rejoining until expiry (maximum 30 days).
- `.hardban @member` / `.blacklist @member` — permanent group-local rejoin restriction. `.unblacklist @member` and `.massunban confirm @members` clear group-local restrictions.
- `.globalban @member [reason]` / `.unglobalban @member` — paired-bot-account deny list. Existing groups are checked on a member's next message or join event; enforcement requires the bot to be present and an administrator.
- `.massban confirm @member1 @member2` — at most five explicitly mentioned users.
- `.amnesty @member` — clear group-local moderation records and virtual mutes; it does not re-add the member.
- `.autoban on|off [flag-threshold]` and `.autosuspend on|off` — automatic safeguards apply virtual mutes only, never automatic member removal.

## Operational limitations

- Group data is stored in the paired WhatsApp session's Supabase-backed `bot_group_settings` store under `shadow_enforcement_v1`; no extra SQL table migration is needed.
- WhatsApp group restrictions depend on the bot being online and retaining group-admin permissions. The bot cannot prevent a group owner/admin from manually re-adding someone or overriding moderation.
- Timed restrictions expire by timestamp; expired entries no longer block joins.
- Global restrictions are scoped to one paired bot account, not every user's independent bot session.
- Use moderation actions proportionately and follow applicable law and group rules.
