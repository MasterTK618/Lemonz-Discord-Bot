require("dotenv").config();
const http = require("node:http");
const crypto = require("node:crypto");
const {
  Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, ContainerBuilder, TextDisplayBuilder, MessageFlags,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  RoleSelectMenuBuilder, ChannelSelectMenuBuilder, ChannelType, ModalBuilder, TextInputBuilder, TextInputStyle,
  PermissionFlagsBits
} = require("discord.js");
const db = require("./store");
const roblox = require("./roblox");
const YELLOW = 0xF5C542;
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const embed = (title, description) => new ContainerBuilder().setAccentColor(YELLOW).addTextDisplayComponents(new TextDisplayBuilder().setContent("## " + title + "\n" + description + "\n\n-# Lemonz Management"));
const clean = s => String(s || "").replace(/[<>@]/g, "");
const tracked = q => db.allUsers().find(u => u.robloxId === String(q).toLowerCase() || u.username.toLowerCase() === String(q).toLowerCase());
const authorityGuildId = process.env.DISCORD_GUILD_ID_1;
const allowed = async (i, area) => {
  if (!i.guild || !authorityGuildId) return false;
  const authorityGuild = await client.guilds.fetch(authorityGuildId).catch(() => null);
  if (!authorityGuild) return false;
  const member = await authorityGuild.members.fetch(i.user.id).catch(() => null);
  if (!member) return false;
  if (member.id === authorityGuild.ownerId || member.permissions.has(PermissionFlagsBits.Administrator)) return true;
  const roles = db.settings(authorityGuildId).permissions[area] || [];
  return roles.length > 0 && member.roles.cache.some(r => roles.includes(r.id));
};
const sendReply = async (i, payload) => {
  if (i.deferred) return i.editReply(payload);
  if (i.replied) return i.followUp(payload);
  return i.reply(payload);
};
const gate = async (i, area) => {
  if (await allowed(i, area)) return true;
  await sendReply(i, { content: "You do not have permission to use this section. Lemonz checks your roles in the main management server.", ephemeral: true });
  return false;
};
const log = async (guild, e) => {
  if (!guild) return;
  const id = db.settings(guild.id).logChannelId;
  if (!id) return;
  const ch = await guild.channels.fetch(id).catch(() => null);
  if (!ch?.isTextBased()) { console.error("The configured audit channel is unavailable in guild " + guild.id); return; }
  await ch.send({ components: [e], flags: MessageFlags.IsComponentsV2 }).catch(err => console.error("Could not send audit log:", err));
};
const target = (name, description) => new SlashCommandBuilder().setName(name).setDescription(description)
  .addStringOption(o => o.setName("username").setDescription("Roblox username").setRequired(true));
const commands = [
  target("link", "Link or verify your Roblox account"),
  target("profile", "View a Roblox member profile"),
  new SlashCommandBuilder().setName("leaderboard").setDescription("View the weekly activity leaderboard"),
  new SlashCommandBuilder().setName("activitycheck").setDescription("Check weekly activity requirements")
    .addStringOption(o => o.setName("username").setDescription("Roblox username (optional)").setRequired(false)),
  new SlashCommandBuilder().setName("activityadd").setDescription("Add activity to a Roblox member")
    .addStringOption(o => o.setName("username").setDescription("Roblox username").setRequired(true))
    .addIntegerOption(o => o.setName("minutes").setDescription("Minutes to add").setMinValue(0).setRequired(true))
    .addIntegerOption(o => o.setName("sessions").setDescription("Sessions to add").setMinValue(0).setRequired(true)),
  ...["promote", "demote", "setrank"].map(n => new SlashCommandBuilder().setName(n).setDescription("Assign a configured Roblox group role")
    .addStringOption(o => o.setName("username").setDescription("Roblox username").setRequired(true))
    .addStringOption(o => o.setName("role").setDescription("Configured Roblox role ID").setRequired(true))),
  new SlashCommandBuilder().setName("strike").setDescription("Record a strike against a Roblox member")
    .addStringOption(o => o.setName("username").setDescription("Roblox username").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("Reason").setRequired(true)),
  target("strikes", "View a Roblox member's strikes"),
  new SlashCommandBuilder().setName("punish").setDescription("Record a formal staff punishment")
    .addStringOption(o => o.setName("username").setDescription("Roblox username").setRequired(true))
    .addStringOption(o => o.setName("type").setDescription("Punishment type").setRequired(true)
      .addChoices({ name: "Warning", value: "Warning" }, { name: "Suspension", value: "Suspension" }, { name: "Termination", value: "Termination" }))
    .addStringOption(o => o.setName("reason").setDescription("Reason").setRequired(true)),
  new SlashCommandBuilder().setName("settings").setDescription("Open the Lemonz settings panel"),
  new SlashCommandBuilder().setName("help").setDescription("Show Lemonz commands")
].map(c => c.toJSON());

async function register() {
  if (!process.env.DISCORD_TOKEN || !process.env.DISCORD_CLIENT_ID) throw new Error("Missing DISCORD_TOKEN or DISCORD_CLIENT_ID.");
  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  const guildIds = [process.env.DISCORD_GUILD_ID_1, process.env.DISCORD_GUILD_ID_2].filter(Boolean);
  if (guildIds.length) {
    for (const guildId of [...new Set(guildIds)]) {
      await rest.put(Routes.applicationGuildCommands(process.env.DISCORD_CLIENT_ID, guildId), { body: commands });
      console.log("Registered slash commands in guild " + guildId);
    }
  } else {
    await rest.put(Routes.applicationCommands(process.env.DISCORD_CLIENT_ID), { body: commands });
    console.log("Registered global slash commands.");
  }
}

function panel() {
  const menu = new StringSelectMenuBuilder().setCustomId("cfg_area").setPlaceholder("1. Choose a command category").addOptions(
    { label: "Activity commands", value: "activity", description: "Activity checks and manual activity updates" },
    { label: "Ranking commands", value: "ranking", description: "Promote, demote, and set Roblox ranks" },
    { label: "Punishment commands", value: "punishments", description: "Strikes and formal punishments" },
    { label: "Settings access", value: "settings", description: "Choose who can open this panel" }
  );
  const ranks = new ButtonBuilder().setCustomId("cfg_ranks").setLabel("Roblox ranks").setStyle(ButtonStyle.Secondary);
  const logs = new ButtonBuilder().setCustomId("cfg_logs").setLabel("Audit log channel").setStyle(ButtonStyle.Secondary);
  return {
    components: [
      embed("Lemonz Settings", "## Settings home\n**Step 1:** Choose a command category from the menu.\n**Step 2:** Select the Discord roles from Server 1 that should have access.\n\nThe Server 1 owner and administrators always have access.\n\nUse the buttons below to configure Roblox group ranks or this server's audit log channel."),
      new ActionRowBuilder().addComponents(menu),
      new ActionRowBuilder().addComponents(ranks, logs)
    ],
    flags: MessageFlags.IsComponentsV2
  };
}

client.once("ready", () => console.log("Lemonz online as " + client.user.tag));
client.on("interactionCreate", async i => {
  try {
    if (i.isChatInputCommand()) {
      const cmd = i.commandName;
      await i.deferReply({ ephemeral: !["leaderboard", "profile"].includes(cmd) });
      if (cmd === "help") return sendReply(i, { components: [embed("Lemonz Commands",
        "**Linking**\n/link (run twice: request code, then verify)\n\n**Activity**\n/leaderboard, /activitycheck, /activityadd\n\n**Profiles**\n/profile\n\n**Ranking**\n/promote, /demote, /setrank\n\n**Punishments**\n/strike, /strikes, /punish\n\n**Settings**\n/settings")], flags: MessageFlags.IsComponentsV2, ephemeral: true });

      if (cmd === "link") {
        const found = await roblox.lookupUser(i.options.getString("username"));
        const pending = db.raw().pendingLinks[i.user.id];
        if (pending && pending.robloxId === found.id && pending.expiresAt > Date.now()) {
          if (!await roblox.verifyBio(found.id, pending.code)) {
            return sendReply(i, { content: "Add " + pending.code + " to your Roblox profile About/Description, then run /link again. The code expires in 15 minutes.", ephemeral: true });
          }
          const record = db.getUser(found.id, found.username);
          if (!record.discordIds.includes(i.user.id)) record.discordIds.push(i.user.id);
          db.raw().discordLinks[i.user.id] = found.id;
          delete db.raw().pendingLinks[i.user.id];
          await db.save();
          return sendReply(i, { content: "Successfully linked " + found.username + " to your Roblox record.", ephemeral: true });
        }
        const code = "LEMONZ-" + crypto.randomBytes(3).toString("hex").toUpperCase();
        db.getUser(found.id, found.username);
        db.raw().pendingLinks[i.user.id] = { robloxId: found.id, username: found.username, code, createdAt: Date.now(), expiresAt: Date.now() + 15 * 60 * 1000 };
        await db.save();
        return sendReply(i, { content: "Add " + code + " to your Roblox profile About/Description, then run /link again with the same username to finish linking. Expires in 15 minutes.", ephemeral: true });
      }
      if (cmd === "profile") {
        const u = await roblox.lookupUser(i.options.getString("username")).catch(() => null);
        const record = u ? (tracked(u.id) || db.getUser(u.id, u.username)) : tracked(i.options.getString("username"));
        if (!record) return sendReply(i, { content: "No tracked Roblox record found. They can be added with /link or by the activity API.", ephemeral: true });
        const active = record.strikes.filter(s => s.expiresAt > Date.now()).length;
        return sendReply(i, { components: [embed("Roblox Profile — " + clean(record.username),
          "**Roblox ID:** " + record.robloxId +
          "\n**This week:** " + record.activityMinutes + " minutes · " + record.activitySessions + " sessions" +
          "\n**All time:** " + record.activityMinutesAllTime + " minutes · " + record.activitySessionsAllTime + " sessions" +
          "\n**Active strikes:** " + active + "\n**Punishments:** " + record.punishments.length +
          "\n**Linked Discord accounts:** " + record.discordIds.length)], flags: MessageFlags.IsComponentsV2 });
      }
      if (cmd === "leaderboard") {
        const list = db.allUsers().filter(u => u.activityMinutes || u.activitySessions)
          .sort((a,b) => b.activityMinutes - a.activityMinutes || b.activitySessions - a.activitySessions).slice(0, 10);
        const lines = list.length ? list.map((u,n) => (n+1) + ". **" + clean(u.username) + "** — " + u.activityMinutes + " min · " + u.activitySessions + " sessions") : ["No activity has been recorded yet."];
        return sendReply(i, { components: [embed("Weekly Activity Leaderboard", lines.join("\n"))], flags: MessageFlags.IsComponentsV2 });
      }
      if (cmd === "activitycheck") {
        if (!(await gate(i, "activity"))) return;
        const req = db.settings(i.guildId).requirements, name = i.options.getString("username");
        const list = name ? [tracked(name)].filter(Boolean) : db.allUsers();
        if (!list.length) return sendReply(i, { content: "No tracked Roblox users found.", ephemeral: true });
        const lines = list.slice(0, 20).map(u => {
          const ok = u.activityMinutes >= req.minutes && u.activitySessions >= req.sessions;
          return (ok ? "✅ " : "❌ ") + "**" + clean(u.username) + "** — " + u.activityMinutes + "/" + req.minutes + " min, " + u.activitySessions + "/" + req.sessions + " sessions";
        });
        return sendReply(i, { components: [embed("Weekly Activity Check", "Requirements: **" + req.minutes + " minutes** and **" + req.sessions + " sessions**\n\n" + lines.join("\n"))], flags: MessageFlags.IsComponentsV2 });
      }
      if (cmd === "activityadd") {
        if (!(await gate(i, "activity"))) return;
        const found = await roblox.lookupUser(i.options.getString("username"));
        const u = db.getUser(found.id, found.username), minutes = i.options.getInteger("minutes"), sessions = i.options.getInteger("sessions");
        u.activityMinutes += minutes; u.activitySessions += sessions;
        u.activityMinutesAllTime += minutes; u.activitySessionsAllTime += sessions;
        await db.save();
        return sendReply(i, { components: [embed("Activity Updated", "Added **" + minutes + " minutes** and **" + sessions + " sessions** to " + found.username + ".")], flags: MessageFlags.IsComponentsV2 });
      }
      if (["promote", "demote", "setrank"].includes(cmd)) {
        if (!(await gate(i, "ranking"))) return;
        const found = await roblox.lookupUser(i.options.getString("username")), roleId = i.options.getString("role");
        if (!db.settings(authorityGuildId).ranks.some(r => String(r.id) === roleId)) return sendReply(i, { content: "That role ID is not in Settings. Add it to the configured Roblox rank list first.", ephemeral: true });
        await roblox.assignRole(found.id, roleId);
        const u = db.getUser(found.id, found.username);
        u.rankHistory.push({ action: cmd, roleId, by: i.user.id, at: new Date().toISOString() });
        await db.save();
        const e = embed("Group Rank Changed", "**" + found.username + "**\nAction: **" + cmd + "**\nNew Roblox role ID: " + roleId + "\nBy: <@" + i.user.id + ">");
        await log(i.guild, e);
        return sendReply(i, { components: [e], flags: MessageFlags.IsComponentsV2 });
      }
      if (cmd === "strike") {
        if (!(await gate(i, "punishments"))) return;
        const found = await roblox.lookupUser(i.options.getString("username")), u = db.getUser(found.id, found.username);
        const reason = i.options.getString("reason");
        const s = { id: crypto.randomBytes(3).toString("hex").toUpperCase(), reason, by: i.user.id, at: new Date().toISOString(), expiresAt: Date.now() + 14*86400000 };
        u.strikes.push(s); await db.save();
        const e = embed("Strike Issued", "**" + found.username + "**\nReason: " + clean(reason) + "\nStrike ID: " + s.id + "\nExpires: <t:" + Math.floor(s.expiresAt/1000) + ":R>\nIssued by: <@" + i.user.id + ">");
        await log(i.guild, e);
        return sendReply(i, { components: [e], flags: MessageFlags.IsComponentsV2 });
      }
      if (cmd === "strikes") {
        if (!(await gate(i, "punishments"))) return;
        const found = await roblox.lookupUser(i.options.getString("username")).catch(() => null);
        const u = found ? tracked(found.id) : tracked(i.options.getString("username"));
        if (!u) return sendReply(i, { content: "No record found for that Roblox user.", ephemeral: true });
        const active = u.strikes.filter(s => s.expiresAt > Date.now());
        const lines = active.map(s => "**" + s.id + "** — " + clean(s.reason) + " · <t:" + Math.floor(new Date(s.at).getTime()/1000) + ":d>");
        return sendReply(i, { components: [embed("Strikes — " + clean(u.username), lines.join("\n") || "No active strikes.")], flags: MessageFlags.IsComponentsV2 });
      }
      if (cmd === "punish") {
        if (!(await gate(i, "punishments"))) return;
        const found = await roblox.lookupUser(i.options.getString("username")), u = db.getUser(found.id, found.username);
        const p = { type: i.options.getString("type"), reason: i.options.getString("reason"), by: i.user.id, at: new Date().toISOString() };
        u.punishments.push(p); await db.save();
        const e = embed("Punishment Recorded", "**" + found.username + "**\nType: **" + p.type + "**\nReason: " + clean(p.reason) + "\nBy: <@" + i.user.id + ">");
        await log(i.guild, e);
        return sendReply(i, { components: [e], flags: MessageFlags.IsComponentsV2 });
      }
      if (cmd === "settings") {
        if (!(await allowed(i, "settings"))) return sendReply(i, { content: "Settings access is controlled by roles in the main management server.", ephemeral: true });
        return sendReply(i, { ...panel(), flags: MessageFlags.IsComponentsV2, ephemeral: true });
      }
    }

    if (i.isStringSelectMenu() && i.customId === "cfg_area") {
      await i.deferReply({ ephemeral: true });
      if (i.guildId !== authorityGuildId) return sendReply(i, { content: "Permission roles must be configured from the main management server (Server 1).", ephemeral: true });
      if (!(await allowed(i, "settings"))) return sendReply(i, { content: "Settings access is controlled by roles in the main management server.", ephemeral: true });
      const area = i.values[0], current = db.settings(authorityGuildId).permissions[area] || [];
      const selector = new RoleSelectMenuBuilder().setCustomId("cfg_roles:" + area).setPlaceholder("Select roles from the main management server").setMinValues(0).setMaxValues(25);
      return sendReply(i, { components: [embed("Choose allowed roles", "Select the Server 1 roles that may use **" + area + "** commands. Selecting none means owner and administrators only."), new ActionRowBuilder().addComponents(selector)], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    }
    if (i.isRoleSelectMenu() && i.customId.startsWith("cfg_roles:")) {
      await i.deferReply({ ephemeral: true });
      if (!(await allowed(i, "settings"))) return sendReply(i, { content: "Settings access required.", ephemeral: true });
      const area = i.customId.split(":")[1];
      db.settings(authorityGuildId).permissions[area] = i.values;
      await db.save();
      return sendReply(i, { components: [embed("Permissions saved", "Saved " + i.values.length + " allowed role(s) for **" + area + "**.")], flags: MessageFlags.IsComponentsV2 });
    }
    if (i.isButton() && i.customId === "cfg_ranks") {
      const modal = new ModalBuilder().setCustomId("rank_modal").setTitle("Add Roblox group role");
      modal.addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("role_id").setLabel("Roblox Role ID").setStyle(TextInputStyle.Short).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("role_name").setLabel("Display name").setStyle(TextInputStyle.Short).setRequired(true))
      );
      return i.showModal(modal);
    }
    if (i.isModalSubmit() && i.customId === "rank_modal") {
      await i.deferReply({ ephemeral: true });
      if (!(await allowed(i, "settings"))) return sendReply(i, { content: "Settings access required.", ephemeral: true });
      const id = i.fields.getTextInputValue("role_id").trim(), name = i.fields.getTextInputValue("role_name").trim();
      const ranks = db.settings(authorityGuildId).ranks, at = ranks.findIndex(r => String(r.id) === id);
      if (at >= 0) ranks[at] = { id, name }; else ranks.push({ id, name });
      await db.save();
      return sendReply(i, { components: [embed("Roblox rank saved", "Saved **" + name + "** with role ID **" + id + "**.")], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    }
    if (i.isButton() && i.customId === "cfg_logs") {
      await i.deferReply({ ephemeral: true });
      if (!(await allowed(i, "settings"))) return sendReply(i, { content: "Settings access is controlled by roles in the main management server.", ephemeral: true });
      const selector = new ChannelSelectMenuBuilder().setCustomId("cfg_log_channel").setPlaceholder("Choose this server's audit log channel").setChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1);
      return sendReply(i, { components: [embed("Choose audit log channel", "Select a text channel in **this server**. Each server has its own log destination."), new ActionRowBuilder().addComponents(selector)], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    }
    if (i.isChannelSelectMenu() && i.customId === "cfg_log_channel") {
      await i.deferReply({ ephemeral: true });
      if (!(await allowed(i, "settings"))) return sendReply(i, { content: "Settings access is controlled by roles in the main management server.", ephemeral: true });
      db.settings(i.guildId).logChannelId = i.values[0];
      await db.save();
      return sendReply(i, { components: [embed("Audit channel saved", "This server log destination has been updated.")], flags: MessageFlags.IsComponentsV2 });
    }
  } catch (err) {
    console.error("Interaction failed:", err);
    const payload = { content: "Lemonz couldn't complete that request: " + err.message };
    if (i.deferred || i.replied) await i.editReply(payload).catch(() => {});
    else await i.reply({ ...payload, ephemeral: true }).catch(() => {});
  }
});

function startActivityApi() {
  const server = http.createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/activity") { res.writeHead(404); return res.end("Not found"); }
    if (!process.env.ACTIVITY_API_SECRET || req.headers.authorization !== "Bearer " + process.env.ACTIVITY_API_SECRET) { res.writeHead(401); return res.end("Unauthorized"); }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    try {
      const p = JSON.parse(raw);
      if (!p.robloxUserId || !p.username) throw new Error("robloxUserId and username are required");
      const u = db.getUser(p.robloxUserId, p.username);
      const minutes = Math.max(0, Math.floor(Number(p.minutes) || 0)), sessions = Math.max(0, Math.floor(Number(p.sessions) || 0));
      u.activityMinutes += minutes; u.activitySessions += sessions;
      u.activityMinutesAllTime += minutes; u.activitySessionsAllTime += sessions;
      await db.save();
      res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, robloxUserId: u.robloxId }));
    } catch (e) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: e.message })); }
  });
  server.listen(Number(process.env.SERVER_PORT || process.env.PORT || 3000), "0.0.0.0", () => console.log("Activity API listening"));
}

async function main() {
  db.load();
  startActivityApi();
  await client.login(process.env.DISCORD_TOKEN);
  register().catch(err => console.error("Slash-command registration failed; bot remains online:", err));
}
main().catch(e => { console.error(e); process.exit(1); });
