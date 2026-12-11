# Lemonz Discord Bot

Yellow-themed Roblox community management bot using Node.js and Discord.js v14 with Discord Components V2 message layouts.

## Hosting

- Runtime: Node.js 20+
- Install command: `npm install`
- Start command: `npm start`
- The bot listens on `SERVER_PORT` (and falls back to `PORT` or 3000).
- Configure persistent storage for the `data/` directory. The JSON store is a starter implementation; use persistent disk/storage on the host or records will be lost on rebuilds.

## Environment

- `DISCORD_TOKEN`: Discord bot token
- `DISCORD_CLIENT_ID`: Discord application ID
- `DISCORD_GUILD_ID_1`: Main management/authority server
- `DISCORD_GUILD_ID_2`: Second server where commands are available
- `ROBLOX_GROUP_ID`: Roblox group ID
- `ROBLOX_OPEN_CLOUD_API_KEY`: Open Cloud key with the required group membership read and role assignment access
- `ACTIVITY_API_SECRET`: Long random secret for trusted Roblox server-side activity submissions
- `SERVER_PORT`: Hosting-assigned HTTP port

Do not commit real tokens or API keys.

## Server model

- Slash commands register in both configured Discord servers.
- Permission roles are selected from Server 1 and checked there, even when a command is run in Server 2. Users must be members of Server 1 to pass role checks.
- Settings can be opened in either command server by an authorized user. Permission role selections are stored centrally in Server 1's authority settings.
- Each server has its own audit log channel, selected from its own channel list through Settings. No logging guild/channel environment variables are needed.

## Initial commands

- `/link username`: run once to receive a Roblox bio code, then run it again to complete verification.
- `/profile username`: Roblox-keyed profile.
- `/leaderboard`: Weekly activity leaderboard.
- `/activitycheck [username]` and `/activityadd username minutes sessions`.
- `/promote`, `/demote`, `/setrank`: assign configured Roblox role IDs.
- `/strike`, `/strikes`, `/punish`: record staff actions.
- `/settings`: guided settings panel for Server 1 role permissions, shared Roblox ranks, and each server's own audit log channel.

## Activity API

The bot exposes `POST /activity`. Send an Authorization header of `Bearer ACTIVITY_API_SECRET`, JSON content type, and a body with `robloxUserId`, `username`, `minutes`, and `sessions`. Never put the secret in a Roblox LocalScript; submissions must originate from a trusted server-side script.

## Important limitations of this starter build

- Activity is recorded by the trusted API or manual staff adjustment; it does not automatically infer sessions from Discord presence.
- Linking is optional. Member records are keyed by Roblox user ID.
- Strikes expire after 14 days.
- Formal punishments are records only; automatic Discord bans/timeouts or Roblox moderation actions are not enabled.
- Rank commands currently accept a configured role ID as a string. The role list must be configured first.
- Roblox API permissions and endpoint behavior must be tested with the actual group's Open Cloud key before live ranking.
