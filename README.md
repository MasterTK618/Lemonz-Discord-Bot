# Lemonz Discord Bot

Yellow-themed Roblox community management bot using Node.js and Discord.js v14.

## Hosting setup

- Runtime: Node.js 20+
- Install command: `npm install`
- Start command: `npm start`
- Add the variables from `.env.example` in the hosting Environment tab. Never commit tokens or API keys.
- Set `DISCORD_GUILD_ID_1` and `DISCORD_GUILD_ID_2` to the two servers where commands should be registered. Guild command registration makes commands appear quickly.
- Set `LOG_GUILD_ID` and `LOG_CHANNEL_ID` to the separate server/channel that receives audit logs.

## Environment variables

- `DISCORD_TOKEN`: bot token
- `DISCORD_CLIENT_ID`: Discord application ID
- `DISCORD_GUILD_ID_1`, `DISCORD_GUILD_ID_2`: command server IDs
- `LOG_GUILD_ID`, `LOG_CHANNEL_ID`: central logging destination
- `ROBLOX_GROUP_ID`: Roblox community/group ID
- `ROBLOX_OPEN_CLOUD_API_KEY`: key with required group membership and role assignment permissions
- `ACTIVITY_API_SECRET`: long random secret used by the trusted Roblox server-side activity sender
- `PORT`: hosting port (3000 default)

## Commands

- `/link username` and `/verify username` — Roblox bio verification.
- `/profile username` — Roblox-keyed profile.
- `/leaderboard` — weekly activity leaderboard.
- `/activitycheck [username]` and `/activityadd username minutes sessions`.
- `/promote`, `/demote`, `/setrank` — assign configured Roblox role IDs.
- `/strike`, `/strikes`, `/punish` — staff records.
- `/settings` — multi-role permission configuration per command server and Roblox role list.

## Activity tracking

All member records are keyed by Roblox user ID. Discord linking is optional and does not define the member record. The bot exposes `POST /activity` for a trusted Roblox server-side script. Send `Authorization: Bearer ACTIVITY_API_SECRET`, JSON content type, and a body containing `robloxUserId`, `username`, `minutes`, and `sessions`. Never put the secret in a LocalScript.

## Notes

- Ranking needs a Roblox Open Cloud API key with the group membership/role permissions required to assign roles.
- Add Roblox role IDs in `/settings` before running rank commands.
- Activity comes from the server-side game endpoint or staff adjustments; Discord presence is not used.
- Strikes expire after 14 days. Formal punishments are stored as Lemonz records; they do not automatically ban or timeout Discord users.
- Data is stored in `data/lemonz.json`. Configure persistent storage on the host so records survive restarts.
