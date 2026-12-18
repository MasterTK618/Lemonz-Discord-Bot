require("dotenv").config();
const http = require("node:http");
const crypto = require("node:crypto");
const {
  Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, ContainerBuilder, TextDisplayBuilder, MessageFlags,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, SectionBuilder, ThumbnailBuilder,
  RoleSelectMenuBuilder, ChannelSelectMenuBuilder, ChannelType, MediaGalleryBuilder, MediaGalleryItemBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits
} = require("discord.js");
const db = require("./store");
const roblox = require("./roblox");
const YELLOW = 0xF5D66F;
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });
client.on("error", err => console.error("Discord client error:", err));

const embed = (title, description) => new ContainerBuilder().setAccentColor(YELLOW).addTextDisplayComponents(new TextDisplayBuilder().setContent("## " + title + "\n" + description + "\n\n-# Lemonz Utilities"));
async function headshotEmbed(title, description, robloxId) {
  const url = robloxId ? await roblox.getHeadshot(robloxId).catch(() => null) : null;
  if (!url) return embed(title, description);
  const section = new SectionBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent("## " + title + "\n" + description + "\n\n-# Lemonz Utilities"))
    .setThumbnailAccessory(new ThumbnailBuilder().setURL(url).setDescription("Roblox profile headshot"));
  return new ContainerBuilder().setAccentColor(YELLOW).addSectionComponents(section);
}
const clean = s => String(s || "").replace(/[<>@]/g, "");
const tracked = q => db.allUsers().find(u => u.robloxId === String(q).toLowerCase() || u.username.toLowerCase() === String(q).toLowerCase());
const authorityGuildId = process.env.DISCORD_GUILD_ID_1;
const resolveTarget = async i => {
 const targetInput=i.options.getString("user").trim(),mention=targetInput.match(/^<@!?(\d{17,20})>$/);
 if(mention){const discordUser=await client.users.fetch(mention[1]).catch(()=>null);if(!discordUser)throw new Error("That Discord user could not be found.");const id=db.raw().discordLinks[discordUser.id];if(!id)throw new Error("That Discord user has not linked a Roblox account. Ask them to use /link first.");const record=db.allUsers().find(u=>u.robloxId===String(id));if(!record)throw new Error("The linked Roblox record could not be found.");return{found:{id:String(id),username:record.username},record,recipient:discordUser};}
 const found=await roblox.lookupUser(targetInput),record=db.getUser(found.id,found.username),linked=(record.discordIds||[]).find(id=>db.raw().discordLinks[id]===found.id),recipient=linked?await client.users.fetch(linked).catch(()=>null):null;return{found,record,recipient};
};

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
  if (payload?.content && !payload.components) {
    const content=payload.content, ephemeral=payload.ephemeral, flags=(payload.flags||0)|MessageFlags.IsComponentsV2;
    payload={components:[embed("Lemonz",content)],flags,...(ephemeral?{ephemeral:true}:{})};
  }
  if (i.deferred) return i.editReply(payload);
  if (i.replied) return i.followUp(payload);
  return i.reply(payload);
};
const gate = async (i, area) => {
  if (await allowed(i, area)) return true;
  await sendReply(i, { content: "You do not have permission to use this section. Lemonz checks your roles in the main management server.", ephemeral: true });
  return false;
};
const log = async (guild, category, e) => {
  if (!guild) return;
  const id = db.settings(guild.id).logChannels?.[category];
  if (!id) return;
  const ch = await guild.channels.fetch(id).catch(() => null);
  if (!ch?.isTextBased()) { console.error("The configured audit channel is unavailable in guild " + guild.id); return; }
  await ch.send({ components: [e], flags: MessageFlags.IsComponentsV2 }).catch(err => console.error("Could not send audit log:", err));
};
async function deleteSessionMessage(session) {
  try {
    const guild=await client.guilds.fetch(session.guildId).catch(()=>null);
    const channel=guild?await guild.channels.fetch(session.channelId).catch(()=>null):null;
    const message=channel?.messages?await channel.messages.fetch(session.messageId).catch(()=>null):null;
    if(message)await message.delete().catch(()=>{});
  } finally {
    db.raw().sessions=(db.raw().sessions||[]).filter(x=>x.messageId!==session.messageId);
    await db.save();
  }
}
function scheduleSessionDeletion(session) {
  const delay=Math.max(0,session.deleteAt-Date.now());
  const timer=setTimeout(()=>{
    if(session.deleteAt>Date.now())return scheduleSessionDeletion(session);
    deleteSessionMessage(session).catch(err=>console.error("Session cleanup failed:",err));
  },Math.min(delay,2147483647));
  timer.unref?.();
}
const targetOptions = builder => builder.addStringOption(o => o.setName("user").setDescription("Discord mention or Roblox username").setRequired(true));
const target = (name, description) => targetOptions(new SlashCommandBuilder().setName(name).setDescription(description)).toJSON();
const commands = [
  new SlashCommandBuilder().setName("link").setDescription("Link and verify your Roblox account").addStringOption(o => o.setName("username").setDescription("Your Roblox username").setRequired(true)).toJSON(),
  target("profile","View a member profile"),
  new SlashCommandBuilder().setName("leaderboard").setDescription("View the top 12 weekly activity records").toJSON(),
  new SlashCommandBuilder().setName("session").setDescription("Announce a shift session").addIntegerOption(o=>o.setName("duration").setDescription("How long the shift will last, in minutes").setMinValue(1).setMaxValue(1440).setRequired(true)).addUserOption(o=>o.setName("cohost").setDescription("Optional co-host (shown only in the session log)").setRequired(false)).toJSON(),
  new SlashCommandBuilder().setName("activityreport").setDescription("View activity for a staff team").addStringOption(o=>o.setName("team").setDescription("Staff team").setRequired(true).addChoices({name:"Management",value:"management"},{name:"Coordinators",value:"coordinators"},{name:"Executives",value:"executives"})).toJSON(),
  new SlashCommandBuilder().setName("adjust-activity").setDescription("Add, subtract, or set activity").addStringOption(o=>o.setName("action").setDescription("Adjustment action").setRequired(true).addChoices({name:"Add",value:"add"},{name:"Subtract",value:"subtract"},{name:"Set",value:"set"})).addStringOption(o=>o.setName("type").setDescription("Activity type").setRequired(true).addChoices({name:"Minutes",value:"minutes"},{name:"Shifts",value:"shifts"})).addIntegerOption(o=>o.setName("amount").setDescription("Amount").setMinValue(0).setRequired(true)).addStringOption(o=>o.setName("user").setDescription("Discord mention or Roblox username").setRequired(true)).toJSON(),
  ...["promote","demote","setrank"].map(n=>new SlashCommandBuilder().setName(n).setDescription("Assign a Roblox group rank").addStringOption(o=>o.setName("username").setDescription("Roblox username").setRequired(true)).addStringOption(o=>o.setName("rank").setDescription("Choose a Roblox group rank").setRequired(true).setAutocomplete(true)).toJSON()),
  new SlashCommandBuilder().setName("punish").setDescription("Issue a staff punishment").addStringOption(o=>o.setName("type").setDescription("Punishment type").setRequired(true).addChoices({name:"Reminder",value:"warn"},{name:"Strike",value:"strike"},{name:"Demotion",value:"demotion"},{name:"Termination",value:"termination"})).addStringOption(o=>o.setName("reason").setDescription("Reason").setRequired(true)).addStringOption(o=>o.setName("user").setDescription("Discord mention or Roblox username").setRequired(true)).addAttachmentOption(o=>o.setName("evidence").setDescription("Optional image evidence (not sent to the member)").setRequired(false)).toJSON(),
  new SlashCommandBuilder().setName("history").setDescription("View a member punishment history").addStringOption(o=>o.setName("user").setDescription("Discord mention or Roblox username").setRequired(true)).toJSON(),
  new SlashCommandBuilder().setName("leave").setDescription("Submit a staff leave").addStringOption(o=>o.setName("reason").setDescription("Reason for leave").setRequired(true)).addStringOption(o=>o.setName("start").setDescription("Start date YYYY-MM-DD").setRequired(true)).addStringOption(o=>o.setName("end").setDescription("End date YYYY-MM-DD").setRequired(true)).addStringOption(o=>o.setName("user").setDescription("Optional member; blank means yourself").setRequired(false)).toJSON(),
  new SlashCommandBuilder().setName("leave-manage").setDescription("Manage staff leaves").addStringOption(o=>o.setName("action").setDescription("Action").setRequired(true).addChoices({name:"Current leaves",value:"current"},{name:"End a leave early",value:"end"},{name:"Leave history",value:"history"})).addStringOption(o=>o.setName("user").setDescription("Optional member; required to end a leave").setRequired(false)).toJSON(),
  target("remove-punishment","Remove one or more punishments from a member"),
  new SlashCommandBuilder().setName("help").setDescription("View Lemonz bot commands and instructions").toJSON(),
  new SlashCommandBuilder().setName("settings").setDescription("Open Lemonz settings").toJSON(),
  new SlashCommandBuilder().setName("sync-links").setDescription("Import verified Bloxlink accounts from the main management server").toJSON()
];

async function register() {
  if (!process.env.DISCORD_TOKEN || !process.env.DISCORD_CLIENT_ID) throw new Error("Missing DISCORD_TOKEN or DISCORD_CLIENT_ID.");
  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  const guildIds = [process.env.DISCORD_GUILD_ID_1, process.env.DISCORD_GUILD_ID_2].filter(Boolean);
  console.log("Registering commands:", commands.map(c => c.name).join(", "));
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
  const menu=new StringSelectMenuBuilder().setCustomId("cfg_area").setPlaceholder("Choose command permissions").addOptions(
    {label:"📊 Activity",value:"activity",description:"Who can manage activity records"},{label:"📣 Host sessions",value:"session_host",description:"Who can announce shift sessions"},
    {label:"🏅 Ranking",value:"ranking",description:"Who can change Roblox ranks"},
    {label:"⚖️ Punishments",value:"punishments",description:"Who can issue punishments and view history"},
    {label:"⚙️ Settings access",value:"settings",description:"Who can open this panel"},
    {label:"🌿 Submit own leave",value:"leave_self",description:"Who can submit their own leave"},
    {label:"📝 Submit leave for others",value:"leave_others",description:"Who can submit leave for someone else"},
    {label:"📚 Manage leaves",value:"leave_manage",description:"Who can view history and end leaves"}
  );
  const logs=new ButtonBuilder().setCustomId("cfg_logs").setLabel("Log channels").setStyle(ButtonStyle.Secondary);
  const activity=new ButtonBuilder().setCustomId("cfg_activity").setLabel("Weekly hour goal").setStyle(ButtonStyle.Secondary);const session=new ButtonBuilder().setCustomId("cfg_session").setLabel("Session settings").setStyle(ButtonStyle.Secondary);
  const teams=new ButtonBuilder().setCustomId("cfg_teams").setLabel("Staff teams").setStyle(ButtonStyle.Secondary);
  const messages=new ButtonBuilder().setCustomId("cfg_messages").setLabel("Punishment messages").setStyle(ButtonStyle.Secondary);
  const tickets=new ButtonBuilder().setCustomId("cfg_tickets").setLabel("Ticket settings").setStyle(ButtonStyle.Secondary);
  const screen=embed("Lemonz Settings","Configure Lemonz using the menu and buttons below.\n\n🔐 **Permissions** · 🗂️ **Logs** · ⏱️ **Activity goal**\n📣 **Sessions** · 👥 **Staff teams** · ✉️ **Punishment messages**\n🎟️ **Tickets**\n\nRole permissions are checked in the main management server. Other settings apply to this server.");
  screen.addActionRowComponents(new ActionRowBuilder().addComponents(menu));
  screen.addActionRowComponents(new ActionRowBuilder().addComponents(activity,session,teams));
  screen.addActionRowComponents(new ActionRowBuilder().addComponents(logs,messages,tickets));
  return {components:[screen],flags:MessageFlags.IsComponentsV2};
}

client.once("ready", () => { console.log("Lemonz online as " + client.user.tag); for(const session of db.raw().sessions||[])scheduleSessionDeletion(session); });
client.on("interactionCreate", async i => {
  try {
    if (i.isAutocomplete()) {
      if (["promote", "demote", "setrank"].includes(i.commandName) && i.options.getFocused(true).name === "rank") {
        const roles = await roblox.getGroupRoles();
        const query = String(i.options.getFocused()).toLowerCase();
        return i.respond(roles.filter(r => (r.name + " " + r.rank).toLowerCase().includes(query)).slice(0, 25)
          .map(r => ({ name: (r.name + " (rank " + r.rank + ")").slice(0, 100), value: String(r.id) })));
      }
      return i.respond([]);
    }
    if (i.isChatInputCommand()) {
      const cmd = i.commandName;
      await i.deferReply({ ephemeral: !["leaderboard", "profile"].includes(cmd) });

      if (cmd === "sync-links") {
        if (i.guildId !== authorityGuildId) return sendReply(i, { content: "Run this command in the main management server (Server 1).", ephemeral: true });
        if (!(await gate(i, "settings"))) return;
        const apiKey = process.env.BLOXLINK_API;
        if (!apiKey) return sendReply(i, { content: "BLOXLINK_API is missing from the bot's environment variables. Add it in Bot-Hosting and restart the bot.", ephemeral: true });

        const guild = await client.guilds.fetch(authorityGuildId);
        const members = await guild.members.fetch();
        let imported = 0, alreadyLinked = 0, notVerified = 0, conflicts = 0, errors = 0;
        const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

        for (const member of members.values()) {
          if (member.user.bot) continue;
          try {
            const response = await fetch("https://api.blox.link/v4/public/guilds/" + authorityGuildId + "/discord-to-roblox/" + member.id, {
              method: "GET",
              headers: { Authorization: apiKey },
              signal: AbortSignal.timeout(12000)
            });
            if (response.status === 404) { notVerified++; continue; }
            if (response.status === 429) { errors++; await pause(2500); continue; }
            if (!response.ok) {
              const detail = await response.text().catch(() => "");
              console.error("[Bloxlink] Lookup failed for Discord user " + member.id + ": HTTP " + response.status + " " + detail.slice(0, 250));
              errors++;
              continue;
            }

            const data = await response.json();
            const robloxId = String(data.RobloxID || data.robloxID || data.robloxId || data.roblox_id || data.user?.RobloxID || data.user?.robloxId || "");
            if (!/^\\d+$/.test(robloxId)) { notVerified++; continue; }

            const existingId = db.raw().discordLinks[member.id];
            if (existingId && String(existingId) !== robloxId) { conflicts++; continue; }
            const existingOwner = db.allUsers().find(user => String(user.robloxId) === robloxId && (user.discordIds || []).some(id => id !== member.id && db.raw().discordLinks[id] === robloxId));
            if (existingOwner) { conflicts++; continue; }
            if (existingId === robloxId) { alreadyLinked++; continue; }

            const profile = await roblox.lookupUser(robloxId).catch(() => null);
            const username = profile?.username || data.username || data.robloxUsername || data.user?.username || ("Roblox user " + robloxId);
            const record = db.getUser(robloxId, username);
            if (!record.discordIds.includes(member.id)) record.discordIds.push(member.id);
            db.raw().discordLinks[member.id] = robloxId;
            imported++;
            await pause(350);
          } catch (error) {
            console.error("[Bloxlink] Sync error for Discord user " + member.id + ":", error.message || error);
            errors++;
          }
        }

        await db.save();
        const summary = [
          "**Imported:** " + imported,
          "**Already linked:** " + alreadyLinked,
          "**Not verified in Bloxlink:** " + notVerified,
          "**Conflicts skipped:** " + conflicts,
          "**Errors:** " + errors
        ].join("\n");
        return sendReply(i, { components: [embed("Bloxlink sync complete", summary + "\n\nOnly members of the main management server were checked. Existing conflicting links were left unchanged.")], flags: MessageFlags.IsComponentsV2, ephemeral: true });
      }
      if (cmd === "help") {
        const content = [
          "**Linking**",
          "`/link username:` — Verify and connect your Roblox account.",
          "",
          "**Activity**",
          "`/leaderboard` — View the top 12 weekly activity records.",
          "`/session duration:` — Announce a shift session.",
          "`/activityreport team:` — View a staff team’s activity.",
          "`/adjust-activity` — Add, subtract, or set activity.",
          "",
          "**Profiles and ranking**",
          "`/profile` — View a member’s Roblox rank and activity.",
          "`/promote`, `/demote`, `/setrank` — Change a Roblox group rank.",
          "",
          "**Leaves**",
          "`/leave` — Submit a leave for yourself or another member if permitted.",
          "`/leave-manage` — View, end, or review staff leaves.",
          "",
          "**Punishments**",
          "`/punish` — Issue a reminder, strike, demotion, or termination.",
          "`/history` — View a member’s punishment history.",
          "`/remove-punishment` — Remove selected punishments.",
          "",
          "**Settings**",
          "`/settings` — Configure permissions and bot settings.",
          "",
          "-# Some commands require staff permissions configured in the main server. Link your Roblox account when a command requires it."
        ].join("\n");
        return i.editReply({ components: [embed("Lemonz Commands", content)], flags: MessageFlags.IsComponentsV2 });
      }
      if (cmd === "link") {
        const found = await roblox.lookupUser(i.options.getString("username"));
        const pending = db.raw().pendingLinks[i.user.id];
        if (pending && pending.robloxId === found.id && pending.expiresAt > Date.now()) {
          const verifyButton = new ButtonBuilder().setCustomId("link_verify").setLabel("Check Roblox Bio").setStyle(ButtonStyle.Success);
          return sendReply(i, { components: [embed("🔐 Verify your Roblox account", "We found **" + found.username + "**. Add this exact emoji code to your Roblox profile's About section, save it, then press **Check Roblox Bio** below.\n\n**Your verification code:**\n**" + pending.code + "**\n\n⏳ This code expires in 15 minutes.").addActionRowComponents(new ActionRowBuilder().addComponents(verifyButton))], flags: MessageFlags.IsComponentsV2, ephemeral: true });
        }
        const verificationEmojis = ["🍋","🌟","🍀","🍉","🍒","⭐","🎈","🧸","🌈","🍓","🦋","🌻"];
         const code = Array.from(crypto.randomBytes(6), byte => verificationEmojis[byte % verificationEmojis.length]).join(" ");
        db.getUser(found.id, found.username);
        db.raw().pendingLinks[i.user.id] = { robloxId: found.id, username: found.username, code, createdAt: Date.now(), expiresAt: Date.now() + 15 * 60 * 1000 };
        await db.save();
        return sendReply(i, { content: "🔗 **Link your Roblox account — Step 1 of 2**\n\nWe found **" + found.username + "**. To prove this account belongs to you:\n\n1. Copy the verification code below.\n2. Open your Roblox profile and edit the **About** section.\n3. Paste the code into your About section and save.\n4. Return here and run `/link` again with the same Roblox username.\n\n**Your emoji verification code:**\n**" + code + "**\n\n⏳ This code expires in 15 minutes. Do not share it with anyone.", ephemeral: true });
      }
      if(cmd==="session"){
        if(!(await gate(i,"session_host")))return;
        const duration=i.options.getInteger("duration"),cohost=i.options.getUser("cohost"),cfg=db.settings(i.guildId).session;
        if(!cfg.channel)return sendReply(i,{components:[embed("Session channel not set","Open `/settings` → Session settings and choose an announcement channel first.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
        const channel=await i.guild.channels.fetch(cfg.channel).catch(()=>null);
        if(!channel?.isTextBased()||!channel.send)return sendReply(i,{components:[embed("Invalid session channel","Choose a text channel in `/settings` → Session settings.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
        const body=String(cfg.message||"").replaceAll("{user}","<@"+i.user.id+">").replaceAll("{duration}",String(duration)).replaceAll("{minutes_left}",String(duration));
        const notice=new ContainerBuilder().setAccentColor(YELLOW).addTextDisplayComponents(new TextDisplayBuilder().setContent("## "+(cfg.title||"Shift Notice")+"\n"+body+"\n\n-# Lemonz Utilities"));
        const sent=await channel.send({components:[notice],flags:MessageFlags.IsComponentsV2,allowedMentions:{users:[i.user.id]}});
        const session={guildId:i.guildId,channelId:channel.id,messageId:sent.id,deleteAt:Date.now()+duration*60000};
        db.raw().sessions=db.raw().sessions||[];db.raw().sessions.push(session);await db.save();scheduleSessionDeletion(session);
        const sessionLog=embed("📣 Shift Session Hosted","**Host:** <@"+i.user.id+">\n**Co-host:** "+(cohost?"<@"+cohost.id+">":"None")+"\n**Duration:** "+duration+" minutes\n**Announcement channel:** <#"+channel.id+">\n**Announcement:** [Jump to shift notice]("+sent.url+")");
        await log(i.guild,"sessions",sessionLog);
        return sendReply(i,{components:[embed("Shift announced","Your shift notice was posted in <#"+channel.id+"> and will be deleted in **"+duration+" minutes**.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
      }
      if(cmd==="leave"){
        const input=i.options.getString("user"),reason=i.options.getString("reason").trim(),start=i.options.getString("start"),end=i.options.getString("end");
        const validDate=v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v+"T00:00:00Z"))&&new Date(v+"T00:00:00Z").toISOString().slice(0,10)===v;
        if(!validDate(start)||!validDate(end))return sendReply(i,{content:"Use valid dates in YYYY-MM-DD format.",ephemeral:true});
        if(end<start)return sendReply(i,{content:"The end date cannot be before the start date.",ephemeral:true});
        const other=Boolean(input);if(!(await gate(i,other?"leave_others":"leave_self")))return;
        let robloxId=null,discordId=null,username,key;
        if(!other){discordId=i.user.id;robloxId=db.raw().discordLinks[discordId]||null;const u=robloxId?db.allUsers().find(x=>x.robloxId===String(robloxId)):null;username=u?.username||i.user.username;key=robloxId?"roblox:"+robloxId:"discord:"+discordId;}
        else {const m=input.trim().match(/^<@!?(\d{17,20})>$/);if(m){discordId=m[1];const du=await client.users.fetch(discordId).catch(()=>null);if(!du)throw new Error("Discord user not found.");robloxId=db.raw().discordLinks[discordId]||null;const u=robloxId?db.allUsers().find(x=>x.robloxId===String(robloxId)):null;username=u?.username||du.username;key=robloxId?"roblox:"+robloxId:"discord:"+discordId;}else{const f=await roblox.lookupUser(input.trim());robloxId=String(f.id);username=f.username;key="roblox:"+robloxId;const u=db.allUsers().find(x=>x.robloxId===robloxId);discordId=(u?.discordIds||[]).find(id=>db.raw().discordLinks[id]===robloxId)||null;}}
        const all=db.raw().leaves||(db.raw().leaves={}),records=all[key]||(all[key]=[]);
        const now=Date.now(),existing=records.find(x=>!["completed","ended"].includes(x.status)&&Date.parse(x.endDate+"T23:59:59.999Z")>=now);
        if(existing)return sendReply(i,{content:"This member already has a scheduled or active leave.",ephemeral:true});
        const leaveRecord={id:crypto.randomBytes(8).toString("hex"),robloxId,discordId,username,reason,startDate:start,endDate:end,status:"scheduled",submittedBy:i.user.id,submittedAt:new Date().toISOString(),endedAt:null,endedBy:null};
        records.push(leaveRecord);refreshLeaveStatuses();await db.save();
        const e=await headshotEmbed("🌿 Leave Submitted","**Staff member:** "+clean(username)+"\n**Reason:** "+clean(reason)+"\n**Dates:** "+start+" to "+end+"\n**Status:** "+leaveRecord.status+"\n**Submitted by:** <@"+i.user.id+">",robloxId);
        await log(i.guild,"activity",e);return sendReply(i,{components:[e],flags:MessageFlags.IsComponentsV2});
      }
      if(cmd==="leave-manage"){
        if(!(await gate(i,"leave_manage")))return;
        refreshLeaveStatuses();
        const action=i.options.getString("action"),input=i.options.getString("user");let key=null,name=null;
        if(input){const m=input.trim().match(/^<@!?(\d{17,20})>$/);if(m){const id=m[1],rid=db.raw().discordLinks[id];key=rid?"roblox:"+rid:"discord:"+id;name=(await client.users.fetch(id).catch(()=>null))?.username||"Discord user";}else{const f=await roblox.lookupUser(input.trim());key="roblox:"+f.id;name=f.username;}}
        const rows=Object.entries(db.raw().leaves||{}).flatMap(([k,v])=>(v||[]).map(x=>({...x,_key:k}))).filter(x=>!key||x._key===key).sort((x,y)=>x.startDate.localeCompare(y.startDate));
        if(action==="end"){if(!key)return sendReply(i,{content:"Specify the staff member in the user option.",ephemeral:true});const target=rows.filter(x=>!["completed","ended"].includes(x.status)).pop();if(!target)return sendReply(i,{content:"No scheduled or active leave was found.",ephemeral:true});const rec=db.raw().leaves[target._key].find(x=>x.id===target.id);rec.status="ended";rec.originalEndDate=rec.endDate;rec.endDate=new Date().toISOString().slice(0,10);rec.endedAt=new Date().toISOString();rec.endedBy=i.user.id;await db.save();const e=await headshotEmbed("⏹️ Leave Ended Early","**Staff member:** "+clean(rec.username)+"\n**Original end date:** "+rec.originalEndDate+"\n**Ended by:** <@"+i.user.id+">",rec.robloxId);await log(i.guild,"activity",e);return sendReply(i,{components:[e],flags:MessageFlags.IsComponentsV2});}
        const shown=action==="current"?rows.filter(x=>["active","scheduled"].includes(x.status)):rows;
        const lines=shown.slice(-20).reverse().map(x=>"• **"+clean(x.username)+"** — "+x.status.toUpperCase()+"\n  "+x.startDate+" to "+(x.originalEndDate||x.endDate)+" · "+clean(x.reason)+" · Submitted by <@"+x.submittedBy+">"+(x.endedAt?" · Ended early by <@"+x.endedBy+">":""));
        await db.save();return sendReply(i,{components:[embed(action==="current"?"📅 Current Leaves":"📚 Leave History"+(name?" — "+clean(name):""),lines.join("\n")||(action==="current"?"No current or scheduled leaves.":"No leave history found.")+(shown.length>20?"\n…and "+(shown.length-20)+" more.":""))],flags:MessageFlags.IsComponentsV2});
      }
      if(cmd==="profile"){
        const {found,record:u}=await resolveTarget(i);let rank="Not in the configured group";try{const groupRole=await roblox.getGroupRank(found.id);if(groupRole)rank=groupRole.name+" (rank "+groupRole.rank+")";}catch(err){console.error("Profile group-rank lookup failed:",err.message);}
        const req=db.settings(i.guildId).requirements,weeklyHours=(u.activityMinutes/60).toFixed(1),overallHours=(u.activityMinutesAllTime/60).toFixed(1),goalHours=(req.minutes/60).toFixed(1);
        const profileUrl="https://www.roblox.com/users/"+found.id+"/profile";
        const details="**Username:** ["+clean(found.username)+"]("+profileUrl+")\n**Roblox ID:** `"+found.id+"`\n**Profile:** "+profileUrl+"\n**Rank:** "+clean(rank)+"\n\n**Hours this week:** "+weeklyHours+"\n**Overall Hours:** "+overallHours+"\n\n**Shifts this week:** "+u.activitySessions+"\n**Overall Shifts:** "+u.activitySessionsAllTime+"\n\n**Requirement Goals:** "+weeklyHours+"/"+goalHours+" hours";
        return sendReply(i,{components:[await headshotEmbed("👤 Staff Profile",details,found.id)],flags:MessageFlags.IsComponentsV2});
      }

      if (cmd === "leaderboard") {
        const req=db.settings(i.guildId).requirements;
        const list=db.allUsers().filter(u=>u.activityMinutes||u.activitySessions).sort((a,b)=>b.activityMinutes-a.activityMinutes||b.activitySessions-a.activitySessions).slice(0,12);
        const lines=list.length?list.map(u=>{const discordId=(u.discordIds||[]).find(id=>db.raw().discordLinks[id]===u.robloxId);const passed=u.activityMinutes>=req.minutes;return (passed?"🟢":"🔴")+" | "+(discordId?"<@"+discordId+">":"Not linked")+" - **"+clean(u.username)+"** - "+u.activityMinutes+"/"+req.minutes+" minutes";}):["No activity has been recorded yet."];
        return sendReply(i,{components:[embed("🏆 Weekly Activity Leaderboard",lines.join("\n"))],flags:MessageFlags.IsComponentsV2});
      }

      if (cmd === "activityreport") {
        if (!(await gate(i, "activity"))) return;
        const team = i.options.getString("team");
        const authorityGuild = await client.guilds.fetch(authorityGuildId).catch(() => null);
        if (!authorityGuild) return sendReply(i, { content: "The main management server is unavailable.", ephemeral: true });
        const roleIds = db.settings(authorityGuildId).teams?.[team] || [];
        if (!roleIds.length) return sendReply(i, { content: "No Discord roles are assigned to **" + team + "** yet. Configure them in Settings → Staff team roles.", ephemeral: true });
        const members = await authorityGuild.members.fetch();
        const teamDiscordIds = new Set(members.filter(m => m.roles.cache.some(r => roleIds.includes(r.id))).map(m => m.id));
        const users = db.allUsers().filter(u => (u.discordIds || []).some(id => teamDiscordIds.has(id)));
        const req = db.settings(i.guildId).requirements;
        if (!users.length) return sendReply(i, { content: "No linked Roblox accounts were found in the **" + team + "** team.", ephemeral: true });
        users.sort((a,b) => b.activityMinutes - a.activityMinutes || b.activitySessions - a.activitySessions);
        const lines=users.slice(0,40).map(u=>{const discordId=(u.discordIds||[]).find(id=>teamDiscordIds.has(id));const passed=u.activityMinutes>=req.minutes;return (passed?"🟢":"🔴")+" | "+(discordId?"<@"+discordId+">":"Not linked")+" - **"+clean(u.username)+"** - "+u.activityMinutes+"/"+req.minutes+" minutes";});
        const passed=users.filter(u=>u.activityMinutes>=req.minutes).length;
                await log(i.guild,"activity",embed("📊 Team Activity Report","Report generated for "+team+" by <@"+i.user.id+">."));
        return sendReply(i, { components: [embed("📊 "+team[0].toUpperCase()+team.slice(1)+" Activity Report",
          "**Staff tracked:** " + users.length + " · **Meeting hour goal:** " + passed + "\n**Weekly target:** " + req.minutes + " minutes\n\n" + lines.join("\n") + (users.length > 40 ? "\n…and " + (users.length-40) + " more." : ""))], flags: MessageFlags.IsComponentsV2 });
      }
      if(cmd==="adjust-activity"){
        if(!(await gate(i,"activity")))return;const {found,record:u}=await resolveTarget(i),action=i.options.getString("action"),type=i.options.getString("type"),amount=i.options.getInteger("amount"),field=type==="minutes"?"activityMinutes":"activitySessions",all=type==="minutes"?"activityMinutesAllTime":"activitySessionsAllTime",old=u[field];
        const next=action==="add"?old+amount:action==="subtract"?Math.max(0,old-amount):amount,delta=next-old;u[field]=next;u[all]=Math.max(0,u[all]+delta);await db.save();
        const e=await headshotEmbed("🛠️ Activity Updated","**"+clean(found.username)+"**\n"+type+": **"+old+" → "+next+"**\nAction: **"+action+"**\nBy: <@"+i.user.id+">",found.id);await log(i.guild,"activity",e);return sendReply(i,{components:[e],flags:MessageFlags.IsComponentsV2});
      }
      if (["promote", "demote", "setrank"].includes(cmd)) {
        if (!(await gate(i, "ranking"))) return;
        const found = await roblox.lookupUser(i.options.getString("username")), roleId = i.options.getString("rank");
        const groupRoles = await roblox.getGroupRoles();
        const selectedRole = groupRoles.find(r => String(r.id) === roleId);
        if (!selectedRole) return sendReply(i, { content: "That rank could not be found in the configured Roblox group. Try selecting it again.", ephemeral: true });
        await roblox.assignRole(found.id, roleId);
        const u = db.getUser(found.id, found.username);
        u.rankHistory.push({ action: cmd, roleId, by: i.user.id, at: new Date().toISOString() });
        await db.save();
        const e = await headshotEmbed("Group Rank Changed", "**" + found.username + "**\nAction: **" + cmd + "**\nNew rank: **" + clean(selectedRole.name) + "** (rank " + selectedRole.rank + ")\nBy: <@" + i.user.id + ">", found.id);
        await log(i.guild, "ranking", e);
        return sendReply(i, { components: [e], flags: MessageFlags.IsComponentsV2 });
      }

      if(cmd==="punish"){
        if(!(await gate(i,"punishments")))return;
        const targetInput=i.options.getString("user").trim();
        const mentionMatch=targetInput.match(/^<@!?(\d{17,20})>$/);
        let found,record=null,recipient=null;
        if(mentionMatch){recipient=await client.users.fetch(mentionMatch[1]).catch(()=>null);if(!recipient)throw new Error("I could not find that Discord user. Use a valid mention or enter their Roblox username.");const linkedId=db.raw().discordLinks[recipient.id];if(linkedId){record=db.allUsers().find(u=>u.robloxId===String(linkedId))||null;found={id:String(linkedId),username:record?.username||recipient.username};}else found={id:null,username:recipient.username};}
        else{found=await roblox.lookupUser(targetInput);record=db.getUser(found.id,found.username);const linked=(record.discordIds||[]).find(id=>db.raw().discordLinks[id]===found.id);recipient=linked?await client.users.fetch(linked).catch(()=>null):null;}
        if(!recipient)throw new Error("I found the Roblox account, but could not find a connected Discord account to DM. Enter their Discord mention instead, or have them link their Roblox account.");
        const type=i.options.getString("type"),reason=i.options.getString("reason"),evidence=i.options.getAttachment("evidence");
        if(evidence&&(!evidence.contentType||!evidence.contentType.startsWith("image/")))return sendReply(i,{components:[embed("Image evidence only","Please attach an image file, or leave evidence blank.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
        const issuedAt=new Date(),expiresAt=type==="warn"?new Date(issuedAt.getTime()+14*86400000):type==="strike"?new Date(issuedAt.getTime()):null;if(type==="strike")expiresAt.setMonth(expiresAt.getMonth()+3);const issuedTimestamp=Math.floor(issuedAt.getTime()/1000),expiresTimestamp=expiresAt?Math.floor(expiresAt.getTime()/1000):null;
        const discordEntries=db.raw().discordPunishments[recipient.id]||[];
        const activeStrikes=record?(record.strikes||[]).filter(x=>!x.expiresAt||x.expiresAt>Date.now()).length:discordEntries.filter(x=>x.type==="strike"&&(!x.expiresAt||new Date(x.expiresAt).getTime()>Date.now())).length;
        const strikeNumber=type==="strike"?Math.min(2,activeStrikes+1):null;
        let notice=db.settings(i.guildId).punishmentMessages?.[type]||"A Lemonz staffing notice has been issued.\n\nReason: {reason}";
        const replacements={"{user}":"<@"+recipient.id+">","{username}":found.username,"{reason}":reason,"{issuer}":i.user.username,"{rank}":"Unchanged","{strike_number}":String(strikeNumber||""),"{date}":issuedAt.toLocaleDateString("en-US"),"{expires}":expiresAt?expiresAt.toLocaleDateString("en-US"):"Does not expire","{appeal_link}":"https://forms.gle/NqVb2jDMGs6WWFoUA"};
        for(const [key,value] of Object.entries(replacements))notice=notice.replaceAll(key,value);
        const dmText=notice.trim()+"\n\n-# Sent by: "+i.user.username+" | Lemonz Utilities";
        const dm=new ContainerBuilder().setAccentColor(YELLOW).addTextDisplayComponents(new TextDisplayBuilder().setContent(dmText));
        if(evidence)dm.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(evidence.url).setDescription("Punishment evidence")));
        try{await recipient.send({components:[dm],flags:MessageFlags.IsComponentsV2});}catch{throw new Error("The official notice could not be delivered by DM. No punishment or rank change was saved. Ask the user to enable DMs and try again.");}
        const punishment={id:crypto.randomBytes(8).toString("hex"),type,reason,by:i.user.id,issuer:i.user.username,at:issuedAt.toISOString(),expiresAt:expiresAt?expiresAt.toISOString():null,evidenceUrl:evidence?.url||null,evidenceName:evidence?.name||null,discordUserId:recipient.id,username:found.username};
        if(record){record.punishments.push(punishment);if(type==="strike")record.strikes.push({id:crypto.randomBytes(3).toString("hex").toUpperCase(),reason,by:i.user.id,at:issuedAt.toISOString(),expiresAt:expiresAt.getTime()});}
        else db.raw().discordPunishments[recipient.id]=[...discordEntries,punishment];
        await db.save();
        const e=await headshotEmbed("Punishment Recorded","**"+clean(found.username)+"** (<@"+recipient.id+">)\nType: **"+type+"**\nReason: "+clean(reason)+"\nIssued: <t:"+issuedTimestamp+":F>"+(expiresTimestamp?"\nExpires: <t:"+expiresTimestamp+":F>":"")+(evidence?"\nEvidence: **Attached below**":"\nEvidence: **Not provided**")+"\nDM: **Delivered**\nIssued by: <@"+i.user.id+">",found.id);
        if(evidence)e.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(evidence.url).setDescription("Punishment evidence")));
        await log(i.guild,"punishments",e);return sendReply(i,{components:[e],flags:MessageFlags.IsComponentsV2});
      }
      if(cmd==="remove-punishment"){
        if(!(await gate(i,"punishments")))return;
        const targetInput=i.options.getString("user").trim(),mentionMatch=targetInput.match(/^<@!?(\d{17,20})>$/);
        let found,record=null,recipientId=null,entries=[];
        if(mentionMatch){
          const discordUser=await client.users.fetch(mentionMatch[1]).catch(()=>null);
          if(!discordUser)throw new Error("I could not find that Discord user.");
          recipientId=discordUser.id;
          const linkedId=db.raw().discordLinks[discordUser.id];
          record=linkedId?db.allUsers().find(u=>u.robloxId===String(linkedId))||null:null;
          found={id:linkedId||null,username:record?.username||discordUser.username};
          entries=record?(record.punishments||[]):(db.raw().discordPunishments[discordUser.id]||[]);
        }else{
          found=await roblox.lookupUser(targetInput);
          record=db.allUsers().find(u=>u.robloxId===String(found.id))||null;
          if(record)entries=record.punishments||[];
          recipientId=(record?.discordIds||[]).find(id=>db.raw().discordLinks[id]===found.id)||null;
          if(!record)throw new Error("No punishment history was found for that Roblox account.");
        }
        if(record){
          for(const strike of (record.strikes||[])){
            if(!entries.some(p=>p.type==="strike"&&p.reason===strike.reason&&p.at===strike.at))entries.push({...strike,type:"strike"});
          }
        }
        if(!entries.length)return sendReply(i,{components:[embed("No punishments found","There are no recorded punishments for **"+clean(found.username)+"**.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
        for(const [index,p] of entries.entries())if(!p.id)p.id=crypto.createHash("sha256").update(String(p.at)+"|"+String(p.type)+"|"+String(p.reason)+"|"+index).digest("hex").slice(0,16);
        await db.save();
        const menu=new StringSelectMenuBuilder().setCustomId("remove_punishments:"+ (record?"r:"+record.robloxId:"d:"+recipientId)).setPlaceholder("Select punishments to remove").setMinValues(1).setMaxValues(Math.min(25,entries.length)).addOptions(entries.slice(0,25).map((p,index)=>({label:(p.type||"Punishment").toUpperCase().slice(0,35)+" — "+String(p.reason||"No reason").slice(0,55),description:"Issued "+(p.at?new Date(p.at).toLocaleDateString("en-US"):"date unknown"),value:p.id})));
        return sendReply(i,{components:[embed("Remove punishments — "+clean(found.username),"Select one or more records below. Removing a strike also removes it from the active strike count. This action cannot be undone.") .addActionRowComponents(new ActionRowBuilder().addComponents(menu))],flags:MessageFlags.IsComponentsV2,ephemeral:true});
      }
      if(cmd==="history"){
        if(!(await gate(i,"punishments")))return;
        const targetInput=i.options.getString("user").trim();
        const mentionMatch=targetInput.match(/^<@!?(\d{17,20})>$/);
        let found,record=null,entries=[];
        if(mentionMatch){const discordUser=await client.users.fetch(mentionMatch[1]).catch(()=>null);if(!discordUser)throw new Error("I could not find that Discord user.");const linkedId=db.raw().discordLinks[discordUser.id];record=linkedId?db.allUsers().find(u=>u.robloxId===String(linkedId))||null:null;found={id:linkedId||null,username:record?.username||discordUser.username};entries=[...(db.raw().discordPunishments[discordUser.id]||[])];}
        else{found=await roblox.lookupUser(targetInput);record=db.allUsers().find(u=>u.robloxId===String(found.id))||null;if(record)entries.push(...(record.punishments||[]));}
        if(record){for(const strike of (record.strikes||[])){if(!entries.some(p=>p.type==="strike"&&p.reason===strike.reason&&p.at===strike.at))entries.push({...strike,type:"strike"});}}
        entries.sort((x,y)=>new Date(y.at)-new Date(x.at));
        const lines=entries.slice(0,20).map(x=>"• **"+clean(x.type||"Punishment")+"** — "+clean(x.reason||"No reason")+" · <t:"+Math.floor(new Date(x.at).getTime()/1000)+":d>"+(x.expiresAt?" · Expires <t:"+Math.floor(new Date(x.expiresAt).getTime()/1000)+":d>":""));
        return sendReply(i,{components:[embed("History — "+clean(found.username),lines.join("\n")||"No punishments recorded.")],flags:MessageFlags.IsComponentsV2});
      }      if (cmd === "settings") {
        if (!(await allowed(i, "settings"))) return sendReply(i, { content: "Settings access is controlled by roles in the main management server.", ephemeral: true });
        return sendReply(i, { ...panel(), flags: MessageFlags.IsComponentsV2, ephemeral: true });
      }
    }

    if(i.isButton() && i.customId === "link_verify"){
      await i.deferReply({ephemeral:true});
      const pending=db.raw().pendingLinks[i.user.id];
      if(!pending)return sendReply(i,{content:"There is no pending Roblox verification. Run `/link` again to start.",ephemeral:true});
      if(pending.expiresAt<=Date.now()){
        delete db.raw().pendingLinks[i.user.id];await db.save();
        return sendReply(i,{content:"Your verification code expired. Run `/link` again to get a new code.",ephemeral:true});
      }
      const verified=await roblox.verifyBio(pending.robloxId,pending.code);
      if(!verified){
        const verifyButton=new ButtonBuilder().setCustomId("link_verify").setLabel("Check Roblox Bio").setStyle(ButtonStyle.Success);
        return sendReply(i,{components:[embed("🔐 Verification not detected yet","I couldn't find the exact code in your Roblox About section. Make sure you saved it, then press **Check Roblox Bio** again.\n\n**Code:**\n**"+pending.code+"**").addActionRowComponents(new ActionRowBuilder().addComponents(verifyButton))],flags:MessageFlags.IsComponentsV2,ephemeral:true});
      }
      const record=db.getUser(pending.robloxId,pending.username);
      if(!record.discordIds.includes(i.user.id))record.discordIds.push(i.user.id);
      db.raw().discordLinks[i.user.id]=String(pending.robloxId);
      delete db.raw().pendingLinks[i.user.id];
      await db.save();
      return sendReply(i,{components:[embed("✅ Roblox account linked","Your Discord account is now linked to **"+clean(pending.username)+"**. You can now use your staff commands.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
    }
    if(i.isStringSelectMenu()&&i.customId.startsWith("remove_punishments:")){
      await i.deferReply({ephemeral:true});
      if(!(await gate(i,"punishments")))return;
      const target=i.customId.slice("remove_punishments:".length),[kind,key]=target.split(":");
      let entries,record=null;
      if(kind==="r"){
        record=db.allUsers().find(u=>u.robloxId===key);
        if(!record)throw new Error("The Roblox punishment record could not be found.");
        entries=record.punishments||[];
        for(const strike of (record.strikes||[]))if(!entries.some(p=>p.type==="strike"&&p.reason===strike.reason&&p.at===strike.at))entries.push({...strike,type:"strike"});
      }else if(kind==="d"){
        if(!/^\d{17,20}$/.test(key))throw new Error("Invalid Discord user reference.");
        entries=db.raw().discordPunishments[key]||[];
      }else throw new Error("Invalid punishment selection.");
      const chosen=new Set(i.values),removed=entries.filter(p=>chosen.has(p.id));
      if(!removed.length)throw new Error("Those punishment records could not be found. Run the command again.");
      if(kind==="r"){
        const removedStrikes=removed.filter(p=>p.type==="strike");
        record.punishments=(record.punishments||[]).filter(p=>!chosen.has(p.id));
        for(const strike of removedStrikes)record.strikes=(record.strikes||[]).filter(x=>!(x.type==="strike"&&x.id===strike.id)&&!(x.reason===strike.reason&&x.at===strike.at));
      }else db.raw().discordPunishments[key]=entries.filter(p=>!chosen.has(p.id));
      await db.save();
      const e=embed("Punishments removed","Removed **"+removed.length+"** punishment record(s) from **"+clean(record?.username||"Discord user")+"**.\n\n"+removed.map(p=>"• "+clean(p.type||"Punishment")+" — "+clean(p.reason||"No reason")).join("\n")+"\n\nBy: <@"+i.user.id+">");
      await log(i.guild,"punishments",e);
      return sendReply(i,{components:[e],flags:MessageFlags.IsComponentsV2});
    }
    if (i.isStringSelectMenu() && i.customId === "cfg_area") {
      await i.deferReply({ ephemeral: true });
      if (i.guildId !== authorityGuildId) return sendReply(i, { content: "Permission roles must be configured from the main management server (Server 1).", ephemeral: true });
      if (!(await allowed(i, "settings"))) return sendReply(i, { content: "Settings access is controlled by roles in the main management server.", ephemeral: true });
      const area = i.values[0], current = db.settings(authorityGuildId).permissions[area] || [];
      const selector = new RoleSelectMenuBuilder().setCustomId("cfg_roles:" + area).setPlaceholder("Select roles from the main management server").setMinValues(0).setMaxValues(25);
      return sendReply(i, { components: [embed("Choose allowed roles", "Select the Server 1 roles that may use **" + area + "** commands. Selecting none means owner and administrators only.").addActionRowComponents(new ActionRowBuilder().addComponents(selector))], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    }
    if (i.isRoleSelectMenu() && i.customId.startsWith("cfg_roles:")) {
      await i.deferReply({ ephemeral: true });
      if (!(await allowed(i, "settings"))) return sendReply(i, { content: "Settings access required.", ephemeral: true });
      const area = i.customId.split(":")[1];
      db.settings(authorityGuildId).permissions[area] = i.values;
      await db.save();
      return sendReply(i, { components: [embed("Permissions saved", "Saved " + i.values.length + " allowed role(s) for **" + area + "**.")], flags: MessageFlags.IsComponentsV2 });
    }
    if (i.isButton() && i.customId === "cfg_activity") {
      if (!(await allowed(i, "settings"))) return i.reply({ components:[embed("🔒 Settings access required","You cannot edit activity requirements.")], flags:MessageFlags.IsComponentsV2, ephemeral:true });
      const req = db.settings(i.guildId).requirements;
      const modal = new ModalBuilder().setCustomId("cfg_activity_modal:" + i.guildId).setTitle("Weekly activity requirements");
      const minutes = new TextInputBuilder().setCustomId("minutes").setLabel("Weekly hour goal (e.g. 1.5)").setStyle(TextInputStyle.Short).setRequired(true).setValue(String((req.minutes/60).toFixed(2).replace(/\.?0+$/,""))).setMaxLength(6);
      modal.addComponents(new ActionRowBuilder().addComponents(minutes));
      return i.showModal(modal);
    }
    if (i.isModalSubmit() && i.customId.startsWith("cfg_activity_modal:")) {
      await i.deferReply({ ephemeral: true });
      if (!(await allowed(i, "settings"))) return sendReply(i, { content: "Settings access required.", ephemeral: true });
      const guildId = i.customId.split(":")[1];
      const hours=Number(i.fields.getTextInputValue("minutes"));
      if (!Number.isFinite(hours) || hours < 0 || hours > 168) return sendReply(i,{content:"Enter a number from 0–168 hours.",ephemeral:true});
      const minutes=Math.round(hours*60);db.settings(guildId).requirements={minutes};await db.save();
      return sendReply(i,{components:[embed("Weekly hour goal saved","Weekly target: **"+(minutes/60).toFixed(1)+" hours** ("+minutes+" minutes).")],flags:MessageFlags.IsComponentsV2});
    }
    if(i.isButton()&&i.customId==="cfg_session"){
      await i.deferReply({ephemeral:true});
      if(!(await allowed(i,"settings")))return sendReply(i,{content:"Settings access required.",ephemeral:true});
      const cfg=db.settings(i.guildId).session;
      const channelMenu=new ChannelSelectMenuBuilder().setCustomId("cfg_session_channel").setPlaceholder("Choose the shift announcement channel").setChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1);
      const edit=new ButtonBuilder().setCustomId("cfg_session_message").setLabel("Edit announcement text").setStyle(ButtonStyle.Secondary);
      return sendReply(i,{components:[embed("📣 Session settings","**Current channel:** "+(cfg.channel?"<#"+cfg.channel+">":"Not set")+"\n**Title:** "+(cfg.title||"Shift Notice")+"\n\nChoose the channel and customize the announcement. Host access is configured under Permissions → Host sessions.").addActionRowComponents(new ActionRowBuilder().addComponents(channelMenu)).addActionRowComponents(new ActionRowBuilder().addComponents(edit))],flags:MessageFlags.IsComponentsV2});
    }
    if(i.isChannelSelectMenu()&&i.customId==="cfg_session_channel"){
      await i.deferReply({ephemeral:true});if(!(await allowed(i,"settings")))return sendReply(i,{content:"Settings access required.",ephemeral:true});
      db.settings(i.guildId).session.channel=i.values[0];await db.save();
      return sendReply(i,{components:[embed("Session channel saved","Shift announcements will be posted in <#"+i.values[0]+">.")],flags:MessageFlags.IsComponentsV2});
    }
    if(i.isButton()&&i.customId==="cfg_session_message"){
      if(!(await allowed(i,"settings")))return i.reply({components:[embed("Settings access required","You cannot edit session announcements.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
      const cfg=db.settings(i.guildId).session,modal=new ModalBuilder().setCustomId("cfg_session_message_modal:"+i.guildId).setTitle("Shift notice text");
      const title=new TextInputBuilder().setCustomId("title").setLabel("Announcement title").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(80).setValue(cfg.title||"Shift Notice");
      const message=new TextInputBuilder().setCustomId("message").setLabel("Announcement message").setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(900).setValue(cfg.message||"");
      modal.addComponents(new ActionRowBuilder().addComponents(title),new ActionRowBuilder().addComponents(message));return i.showModal(modal);
    }
    if(i.isModalSubmit()&&i.customId.startsWith("cfg_session_message_modal:")){
      await i.deferReply({ephemeral:true});if(!(await allowed(i,"settings")))return sendReply(i,{content:"Settings access required.",ephemeral:true});
      const cfg=db.settings(i.guildId).session;cfg.title=i.fields.getTextInputValue("title").trim();cfg.message=i.fields.getTextInputValue("message");await db.save();
      return sendReply(i,{components:[embed("Session announcement saved","Your title and message have been updated. Use {user}, {duration}, and {minutes_left} as placeholders.")],flags:MessageFlags.IsComponentsV2});
    }
    if (i.isButton() && i.customId === "cfg_teams") {
      await i.deferReply({ ephemeral: true });
      if (i.guildId !== authorityGuildId) return sendReply(i, { content: "Staff team roles must be configured in the main management server (Server 1).", ephemeral: true });
      if (!(await allowed(i, "settings"))) return sendReply(i, { content: "Settings access required.", ephemeral: true });
      const menu = new StringSelectMenuBuilder().setCustomId("cfg_team_select").setPlaceholder("Choose which team to configure").addOptions(
        { label: "Management", value: "management" }, { label: "Coordinators", value: "coordinators" }, { label: "Executives", value: "executives" }
      );
      return sendReply(i, { components: [embed("Configure staff teams", "Choose a team, then select one or more Server 1 Discord roles that belong to it. Members with any selected role are included in that team's /activityreport.").addActionRowComponents(new ActionRowBuilder().addComponents(menu))], flags: MessageFlags.IsComponentsV2 });
    }
    if (i.isStringSelectMenu() && i.customId === "cfg_team_select") {
      await i.deferReply({ ephemeral: true });
      if (i.guildId !== authorityGuildId || !(await allowed(i, "settings"))) return sendReply(i, { content: "Configure staff team roles from Server 1 with settings access.", ephemeral: true });
      const team = i.values[0];
      const selector = new RoleSelectMenuBuilder().setCustomId("cfg_team_roles:" + team).setPlaceholder("Select Server 1 roles for " + team).setMinValues(1).setMaxValues(25);
      return sendReply(i, { components: [embed("Assign " + team, "Select one or more Server 1 Discord roles to include in **" + team + "**. Members with any selected role will appear in /activityreport.").addActionRowComponents(new ActionRowBuilder().addComponents(selector))], flags: MessageFlags.IsComponentsV2 });
    }
    if (i.isRoleSelectMenu() && i.customId.startsWith("cfg_team_roles:")) {
      await i.deferReply({ ephemeral: true });
      if (i.guildId !== authorityGuildId || !(await allowed(i, "settings"))) return sendReply(i, { content: "Configure staff team roles from Server 1 with settings access.", ephemeral: true });
      const team = i.customId.split(":")[1];
      if (!["management","coordinators","executives"].includes(team)) return sendReply(i, { content: "Unknown staff team.", ephemeral: true });
      db.settings(authorityGuildId).teams[team] = i.values;
      await db.save();
      return sendReply(i, { components: [embed("Team roles saved", "Saved **" + i.values.length + "** role(s) for **" + team + "**. /activityreport will use these roles.")], flags: MessageFlags.IsComponentsV2 });
    }
    if(i.isButton()&&i.customId==="cfg_messages"){
      if(!(await allowed(i,"settings")))return i.reply({components:[embed("🔒 Settings access required","You cannot edit punishment messages.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
      const messages=db.settings(i.guildId).punishmentMessages;
      const modal=new ModalBuilder().setCustomId("cfg_messages_modal:"+i.guildId).setTitle("Punishment DM messages");
      const fields=[["warn","Reminder message"],["strike","Strike message"],["demotion","Demotion message"],["termination","Termination message"]];
      modal.addComponents(...fields.map(([key,label])=>new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(key).setLabel(label).setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(900).setValue(messages[key]))));
      return i.showModal(modal);
    }
    if(i.isModalSubmit()&&i.customId.startsWith("cfg_messages_modal:")){
      await i.deferReply({ephemeral:true});
      if(!(await allowed(i,"settings")))return sendReply(i,{components:[embed("🔒 Settings access required","You cannot edit punishment messages.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
      const cfg=db.settings(i.guildId);
      cfg.punishmentMessages={warn:i.fields.getTextInputValue("warn"),strike:i.fields.getTextInputValue("strike"),demotion:i.fields.getTextInputValue("demotion"),termination:i.fields.getTextInputValue("termination")};
      await db.save();
      return sendReply(i,{components:[embed("✅ Messages saved","All punishment DM messages have been updated. Use {user}, {username}, {reason}, {issuer}, {rank}, {strike_number}, and {expires} as placeholders.")],flags:MessageFlags.IsComponentsV2});
    }
    if(i.isButton()&&i.customId==="cfg_logs"){
      await i.deferReply({ephemeral:true});
      if(!(await allowed(i,"settings")))return sendReply(i,{components:[embed("🔒 Settings access required","Your Server 1 role does not have settings access.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
      const menu=new StringSelectMenuBuilder().setCustomId("cfg_log_category").setPlaceholder("Choose a log category").addOptions({label:"📊 Activity logs (includes leaves)",value:"activity"},{label:"🏅 Ranking logs",value:"ranking"},{label:"⚖️ Punishment logs",value:"punishments"},{label:"📣 Session logs",value:"sessions"});
      return sendReply(i,{components:[embed("🗂️ Log channels","Choose which category to configure. Each category has its own channel in this server.").addActionRowComponents(new ActionRowBuilder().addComponents(menu))],flags:MessageFlags.IsComponentsV2});
    }
    if(i.isStringSelectMenu()&&i.customId==="cfg_log_category"){
      await i.deferReply({ephemeral:true});
      if(!(await allowed(i,"settings")))return sendReply(i,{components:[embed("🔒 Settings access required","You cannot edit log channels.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
      const category=i.values[0],selector=new ChannelSelectMenuBuilder().setCustomId("cfg_log_channel:"+category).setPlaceholder("Select this server's "+category+" channel").setChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1);
      return sendReply(i,{components:[embed("📍 Choose "+category+" channel","Select a text channel in this server.").addActionRowComponents(new ActionRowBuilder().addComponents(selector))],flags:MessageFlags.IsComponentsV2});
    }
    if(i.isChannelSelectMenu()&&i.customId.startsWith("cfg_log_channel:")){
      await i.deferReply({ephemeral:true});
      if(!(await allowed(i,"settings")))return sendReply(i,{components:[embed("🔒 Settings access required","You cannot edit log channels.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
      const category=i.customId.split(":")[1];
      if(!["activity","ranking","punishments","sessions"].includes(category))return sendReply(i,{components:[embed("⚠️ Invalid category","Choose a valid log category.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
      const cfg=db.settings(i.guildId);cfg.logChannels[category]=i.values[0];await db.save();
      return sendReply(i,{components:[embed("✅ Log channel saved","The "+category+" log channel has been updated for this server.")],flags:MessageFlags.IsComponentsV2});
    }

  } catch (err) {
    console.error("Interaction failed:", err);
    if (i.isAutocomplete()) return i.respond([]).catch(() => {});
    const payload = { content: "Lemonz couldn't complete that request: " + err.message };
    if (i.deferred || i.replied) await i.editReply({components:[embed("Request failed",err.message)],flags:MessageFlags.IsComponentsV2}).catch(() => {});
    else await i.reply({components:[embed("❌ Request failed",err.message)],flags:MessageFlags.IsComponentsV2,ephemeral:true}).catch(() => {});
  }
});

const registerTickets = require("./tickets");
registerTickets(client, db, { embed, authorityGuildId, canManageSettings: async userId => {
  if (!authorityGuildId) return false;
  const guild = await client.guilds.fetch(authorityGuildId).catch(() => null);
  if (!guild) return false;
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return false;
  return member.id === guild.ownerId || member.permissions.has(PermissionFlagsBits.Administrator) || (db.settings(authorityGuildId).permissions.settings || []).some(id => member.roles.cache.has(id));
} });

function refreshLeaveStatuses(){let changed=false;const now=Date.now();for(const records of Object.values(db.raw().leaves||{}))for(const x of records||[]){if(["ended","completed"].includes(x.status))continue;const start=Date.parse(x.startDate+"T00:00:00Z"),end=Date.parse(x.endDate+"T23:59:59.999Z"),status=now<start?"scheduled":now>end?"completed":"active";if(x.status!==status){x.status=status;changed=true;}}if(changed)db.save().catch(console.error);}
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
  server.on("error", err => {
    if (err.code === "EADDRINUSE") {
      console.error("Activity API could not start: port " + (process.env.SERVER_PORT || process.env.PORT || 3000) + " is already in use. Discord bot will continue running; check for a duplicate process or change SERVER_PORT.");
      return;
    }
    console.error("Activity API server error:", err);
  });
  server.listen(Number(process.env.SERVER_PORT || process.env.PORT || 3000), "0.0.0.0", () => console.log("Activity API listening"));
}

async function main() {
  db.load();
  refreshLeaveStatuses();
  setInterval(refreshLeaveStatuses,60000);
  startActivityApi();
  await client.login(process.env.DISCORD_TOKEN);
  register().catch(err => console.error("Slash-command registration failed; bot remains online:", err));
}
main().catch(e => { console.error(e); process.exit(1); });
