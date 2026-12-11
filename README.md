# Lemonz Discord Bot

Yellow-themed Roblox community management bot using Node.js and Discord.js v14.

## Hosting setup

- Runtime: Node.js 20+
- Install command: `npm install`
- Start command: `npm start`
- Add environment variables from `.env.example` in the hosting dashboard. Never commit tokens or API keys.
- During testing, set `DISCORD_GUILD_ID` so slash commands register immediately in your test server.

## Commands

- `/link username` and `/verify username` — Roblox bio verification.
- `/profile username` — Roblox-keyed profile.
- `/leaderboard` — weekly activity leaderboard.
- `/activitycheck [username]` and `/activityadd username minutes sessions`.
- `/promote`, `/demote`, `/setrank` — assign configured Roblox role IDs.
- `/strike`, `/strikes`, `/punish` — staff records.
- `/settings` — multi-role permission configuration, Roblox role list, audit channel.

## Activity tracking

All records are keyed by Roblox user ID. Discord linking is optional and does not define the member record. The bot exposes `POST /activity` for a trusted Roblox server-side script. Send `Authorization: Bearer ACTIVITY_API_SECRET`, JSON content type, and a body containing `robloxUserId`, `username`, `minutes`, and `sessions`. Never put the secret in a LocalScript.

## Requirements and limitations

- Roblox ranking needs `ROBLOX_GROUP_ID` and a Roblox Open Cloud API key with the group membership/role permissions required to assign roles.
- Add role IDs in `/settings` before running rank commands.
- Activity comes from the server-side game endpoint or staff adjustments; Discord presence is not used.
- Strikes expire after 14 days. Formal punishments are stored as Lemonz records; this starter does not automatically ban/timeout Discord users.
- Data is stored in `data/lemonz.json`. Enable persistent storage on the host and back up this file.
