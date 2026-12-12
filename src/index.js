require("dotenv").config();
const http = require("node:http");
const crypto = require("node:crypto");
const {
  Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, ContainerBuilder, TextDisplayBuilder, MessageFlags,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, SectionBuilder, ThumbnailBuilder,
  RoleSelectMenuBuilder, ChannelSelectMenuBuilder, ChannelType,
  ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits
} = require("discord.js");
const db = require("./store");
const roblox = require("./roblox");
const YELLOW = 0xF5D66F;
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });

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
const targetOptions = builder => builder.addStringOption(o => o.setName("user").setDescription("Discord mention or Roblox username").setRequired(true));
const target = (name, description) => targetOptions(new SlashCommandBuilder().setName(name).setDescription(description)).toJSON();
const commands = [
  new SlashCommandBuilder().setName("link").setDescription("Link and verify your Roblox account").addStringOption(o => o.setName("username").setDescription("Your Roblox username").setRequired(true)).toJSON(),
  target("profile","View a member profile"),
  new SlashCommandBuilder().setName("leaderboard").setDescription("View the top 12 weekly activity records").toJSON(),
  target("activity","View a member's weekly and overall activity"),
  new SlashCommandBuilder().setName("activityreport").setDescription("View activity for a staff team").addStringOption(o=>o.setName("team").setDescription("Staff team").setRequired(true).addChoices({name:"Management",value:"management"},{name:"Coordinators",value:"coordinators"},{name:"Executives",value:"executives"})).toJSON(),
  new SlashCommandBuilder().setName("adjust-activity").setDescription("Add, subtract, or set activity").addStringOption(o=>o.setName("action").setDescription("Adjustment action").setRequired(true).addChoices({name:"Add",value:"add"},{name:"Subtract",value:"subtract"},{name:"Set",value:"set"})).addStringOption(o=>o.setName("type").setDescription("Activity type").setRequired(true).addChoices({name:"Minutes",value:"minutes"},{name:"Shifts",value:"shifts"})).addIntegerOption(o=>o.setName("amount").setDescription("Amount").setMinValue(0).setRequired(true)).addStringOption(o=>o.setName("user").setDescription("Discord mention or Roblox username").setRequired(true)).toJSON(),
  ...["promote","demote","setrank"].map(n=>new SlashCommandBuilder().setName(n).setDescription("Assign a Roblox group rank").addStringOption(o=>o.setName("username").setDescription("Roblox username").setRequired(true)).addStringOption(o=>o.setName("rank").setDescription("Choose a Roblox group rank").setRequired(true).setAutocomplete(true)).toJSON()),
  new SlashCommandBuilder().setName("punish").setDescription("Issue a staff punishment").addStringOption(o=>o.setName("type").setDescription("Punishment type").setRequired(true).addChoices({name:"Reminder",value:"warn"},{name:"Strike",value:"strike"},{name:"Demotion",value:"demotion"},{name:"Termination",value:"termination"})).addStringOption(o=>o.setName("reason").setDescription("Reason").setRequired(true)).addStringOption(o=>o.setName("user").setDescription("Discord mention or Roblox username").setRequired(true)).addBooleanOption(o=>o.setName("change_rank").setDescription("True changes their rank; False only records it").setRequired(false)).addStringOption(o=>o.setName("rank").setDescription("Rank to assign when change_rank is True").setAutocomplete(true).setRequired(false)).toJSON(),
  new SlashCommandBuilder().setName("history").setDescription("View a member punishment history").addStringOption(o=>o.setName("user").setDescription("Discord mention or Roblox username").setRequired(true)).toJSON(),
  new SlashCommandBuilder().setName("leave").setDescription("Submit a staff leave").addStringOption(o=>o.setName("user").setDescription("Optional member; blank means yourself").setRequired(false)).addStringOption(o=>o.setName("reason").setDescription("Reason for leave").setRequired(true)).addStringOption(o=>o.setName("start").setDescription("Start date YYYY-MM-DD").setRequired(true)).addStringOption(o=>o.setName("end").setDescription("End date YYYY-MM-DD").setRequired(true)).toJSON(),
  new SlashCommandBuilder().setName("leave-manage").setDescription("Manage staff leaves").addStringOption(o=>o.setName("action").setDescription("Action").setRequired(true).addChoices({name:"Current leaves",value:"current"},{name:"End a leave early",value:"end"},{name:"Leave history",value:"history"})).addStringOption(o=>o.setName("user").setDescription("Optional member; required to end a leave").setRequired(false)).toJSON(),
  targetOptions(new SlashCommandBuilder().setName("remove-punishment").setDescription("Remove one or more punishments from a member").addStringOption(o=>o.setName("user").setDescription("Discord mention or Roblox username").setRequired(true))).toJSON(),
  new SlashCommandBuilder().setName("help").setDescription("View Lemonz bot commands and instructions").toJSON(),
  new SlashCommandBuilder().setName("settings").setDescription("Open Lemonz settings").toJSON()
];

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
  const menu=new StringSelectMenuBuilder().setCustomId("cfg_area").setPlaceholder("Choose command permissions").addOptions(
    {label:"📊 Activity",value:"activity",description:"Who can use activity commands"},
    {label:"🏅 Ranking",value:"ranking",description:"Who can change Roblox ranks"},
    {label:"⚖️ Punishments",value:"punishments",description:"Who can issue punishments and view history"},
    {label:"⚙️ Settings access",value:"settings",description:"Who can open this panel"},
    {label:"🌿 Submit own leave",value:"leave_self",description:"Who can submit their own leave"},
    {label:"📝 Submit leave for others",value:"leave_others",description:"Who can submit leave for someone else"},
    {label:"📚 Manage leaves",value:"leave_manage",description:"Who can view history and end leaves"}
  );
  const logs=new ButtonBuilder().setCustomId("cfg_logs").setLabel("Log channels").setStyle(ButtonStyle.Secondary);
  const activity=new ButtonBuilder().setCustomId("cfg_activity").setLabel("Activity targets").setStyle(ButtonStyle.Secondary);
  const teams=new ButtonBuilder().setCustomId("cfg_teams").setLabel("Staff teams").setStyle(ButtonStyle.Secondary);
  const messages=new ButtonBuilder().setCustomId("cfg_messages").setLabel("Punishment messages").setStyle(ButtonStyle.Secondary);
  const screen=embed("Lemonz Settings","Choose a section below.\n\n**🔐 Permissions** — set Server 1 roles for each command category, including leave access.\n**🗂️ Log channels** — leave events are sent to this server\u2019s Activity Logs channel; ranking and punishment logs use their own channels.\n**⏱️ Activity targets** — weekly minutes and shifts for this server.\n**👥 Staff teams** — assign Server 1 roles to Management, Coordinators, and Executives.\n**✉️ Punishment messages** — customize the DM for each punishment type.");
  screen.addActionRowComponents(new ActionRowBuilder().addComponents(menu));
  screen.addActionRowComponents(new ActionRowBuilder().addComponents(activity,teams));
  screen.addActionRowComponents(new ActionRowBuilder().addComponents(logs,messages));
  return {components:[screen],flags:MessageFlags.IsComponentsV2};
}

client.once("ready", () => console.log("Lemonz online as " + client.user.tag));
client.on("interactionCreate", async i => {
  try {
    if (i.isAutocomplete()) {
      if ((["promote", "demote", "setrank"].includes(i.commandName) && i.options.getFocused(true).name === "rank") ||
          (i.commandName === "punish" && i.options.getFocused(true).name === "rank")) {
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

      if (cmd === "help") {
        const content = [
          "## Lemonz Commands",
          "",
          "**Linking**",
          "`/link username:` Verify and connect your Roblox account.",
          "",
          "**Activity**",
          "`/leaderboard` — Top 12 weekly activity records.",
          "`/activity` — View one member\u2019s activity.",
          "`/activityreport team:` — View a staff team\u2019s activity.",
          "`/adjust-activity` — Add, subtract, or set minutes or shifts.",
          "",
          "**Profiles and ranking**",
          "`/profile` — View rank, team, shifts, and minutes.",
          "`/promote`, `/demote`, `/setrank` — Change a Roblox group rank.",
          "",
          "**Leaves**",
          "`/leave` — Submit your own leave, or submit one for another staff member if permitted.",
          "`/leave-manage` — View current leaves, end a leave early, or view leave history.",
          "",
          "**Punishments**",
          "`/punish` — Issue a reminder, strike, demotion, or termination. Select a Discord user to receive the notice by DM.",
          "`/history` — View a member\u2019s punishment history.",
          "`/remove-punishment` — Select and remove one or more punishments from a member.",
          "",
          "**Settings**",
          "`/settings` — Configure permissions, requirements, teams, log channels, and punishment DM messages. Leave logs use the Activity Logs channel.",
          "",
          "Some commands require the appropriate staff role configured in the main server. Use `/link` before commands that need a Roblox account."
        ].join("\n");
        return sendReply(i, { content, ephemeral: true });
      }
      if (cmd === "link") {
        const found = await roblox.lookupUser(i.options.getString("username"));
        const pending = db.raw().pendingLinks[i.user.id];
        if (pending && pending.robloxId === found.id && pending.expiresAt > Date.now()) {
          if (!await roblox.verifyBio(found.id, pending.code)) {
            return sendReply(i, { content: "🔐 **Verification not complete yet**\n\n1. Open your Roblox profile.\n2. Edit your About section and paste this exact code:\n\n**" + pending.code + "**\n\n3. Save your profile.\n4. Return here and run `/link` again with the same username.\n\nYour code expires in 15 minutes.", ephemeral: true });
          }
          const record = db.getUser(found.id, found.username);
          if (!record.discordIds.includes(i.user.id)) record.discordIds.push(i.user.id);
          db.raw().discordLinks[i.user.id] = found.id;
          delete db.raw().pendingLinks[i.user.id];
          await db.save();
          return sendReply(i, { content: "✅ **Verification successful!**\nYour Discord account is now linked to Roblox user **" + found.username + "**. You can now use your staff commands.", ephemeral: true });
        }
        const verificationEmojis = ["🍋","🌟","🍀","🍉","🍒","⭐","🎈","🧸","🌈","🍓","🦋","🌻"];
         const code = Array.from(crypto.randomBytes(6), byte => verificationEmojis[byte % verificationEmojis.length]).join(" ");
        db.getUser(found.id, found.username);
        db.raw().pendingLinks[i.user.id] = { robloxId: found.id, username: found.username, code, createdAt: Date.now(), expiresAt: Date.now() + 15 * 60 * 1000 };
        await db.save();
        return sendReply(i, { content: "🔗 **Link your Roblox account — Step 1 of 2**\n\nWe found **" + found.username + "**. To prove this account belongs to you:\n\n1. Copy the verification code below.\n2. Open your Roblox profile and edit the **About** section.\n3. Paste the code into your About section and save.\n4. Return here and run `/link` again with the same Roblox username.\n\n**Your emoji verification code:**\n**" + code + "**\n\n⏳ This code expires in 15 minutes. Do not share it with anyone.", ephemeral: true });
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
      if(cmd==="profile"||cmd==="activity"){
        if(cmd==="activity"&&!(await gate(i,"activity")))return;
        const {found,record:u}=await resolveTarget(i);let rank="Not in the configured group";try{const m=await roblox.membership(found.id);if(m?.role?.name)rank=m.role.name;else if(m?.role?.rank!==undefined)rank="Rank "+m.role.rank;else{const ref=typeof m?.role==="string"?m.role:m?.role?.path;const roleId=ref?String(ref).split("/").pop():null;if(roleId){const roles=await roblox.getGroupRoles();rank=roles.find(r=>r.id===roleId)?.name||rank;}}}catch{}
        let team="Unassigned";const g=await client.guilds.fetch(authorityGuildId).catch(()=>null);if(g)for(const [key,ids]of Object.entries(db.settings(authorityGuildId).teams||{}))for(const id of u.discordIds||[]){const m=await g.members.fetch(id).catch(()=>null);if(m?.roles.cache.some(r=>ids.includes(r.id)))team=key[0].toUpperCase()+key.slice(1);}
        return sendReply(i,{components:[await headshotEmbed((cmd==="profile"?"👤 Profile — ":"📊 Activity — ")+clean(found.username),"**Team:** "+team+"\n**Rank:** "+clean(rank)+"\n**Shifts this week:** "+u.activitySessions+"\n**Minutes this week:** "+u.activityMinutes+"\n**Overall minutes:** "+u.activityMinutesAllTime,found.id)],flags:MessageFlags.IsComponentsV2});
      }
      if (cmd === "leaderboard") {
        const list = db.allUsers().filter(u => u.activityMinutes || u.activitySessions)
          .sort((a,b) => b.activityMinutes - a.activityMinutes || b.activitySessions - a.activitySessions).slice(0, 12);
        const lines = list.length ? list.map((u,n) => (n+1) + ". **" + clean(u.username) + "** — " + u.activityMinutes + " min · " + u.activitySessions + " sessions") : ["No activity has been recorded yet."];
        return sendReply(i, { components: [embed("🏆 Weekly Activity Leaderboard", lines.join("\n"))], flags: MessageFlags.IsComponentsV2 });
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
        const lines = users.slice(0, 40).map(u => {
          const passed = u.activityMinutes >= req.minutes && u.activitySessions >= req.sessions;
          return (passed ? "✅ " : "❌ ") + "**" + clean(u.username) + "** — " + u.activityMinutes + "/" + req.minutes + " min · " + u.activitySessions + "/" + req.sessions + " sessions";
        });
        const passed = users.filter(u => u.activityMinutes >= req.minutes && u.activitySessions >= req.sessions).length;
        await log(i.guild,"activity",embed("📊 Team Activity Report","Report generated for "+team+" by <@"+i.user.id+">."));
        return sendReply(i, { components: [embed("📊 "+team[0].toUpperCase()+team.slice(1)+" Activity Report",
          "**Staff tracked:** " + users.length + " · **Meeting requirements:** " + passed + "\n**Weekly target:** " + req.minutes + " minutes and " + req.sessions + " sessions\n\n" + lines.join("\n") + (users.length > 40 ? "\n…and " + (users.length-40) + " more." : ""))], flags: MessageFlags.IsComponentsV2 });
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
        const type=i.options.getString("type"),reason=i.options.getString("reason"),change=i.options.getBoolean("change_rank"),rankId=i.options.getString("rank");
        let selected=null;
        if(change===true&&!["demotion","termination"].includes(type))return sendReply(i,{components:[embed("Rank change unavailable","The True/False rank option only applies to demotion and termination.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
        if(["demotion","termination"].includes(type)&&change===null)return sendReply(i,{components:[embed("Confirm rank change","Choose **True** to assign a new Roblox rank, or **False** to record the punishment without changing their rank.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
        if(["demotion","termination"].includes(type)&&change===true){if(!found.id)return sendReply(i,{components:[embed("Roblox account required for rank change","This Discord user has not linked a Roblox account. You can still issue the notice by selecting **False** for the rank change.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});if(!rankId)return sendReply(i,{components:[embed("Rank required","You selected **True**. Choose the Roblox rank to assign.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});const roles=await roblox.getGroupRoles();selected=roles.find(r=>String(r.id)===rankId);if(!selected)throw new Error("That Roblox rank was not found. Select it again.");}
        else if(rankId)return sendReply(i,{components:[embed("Rank option ignored","Choose **True** for change_rank before selecting a rank. False leaves their rank unchanged.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
        const issuedAt=new Date(),expiresAt=type==="warn"?new Date(issuedAt.getTime()+14*86400000):type==="strike"?new Date(issuedAt.getTime()):null;if(type==="strike")expiresAt.setMonth(expiresAt.getMonth()+3);const issuedTimestamp=Math.floor(issuedAt.getTime()/1000),expiresTimestamp=expiresAt?Math.floor(expiresAt.getTime()/1000):null;
        const discordEntries=db.raw().discordPunishments[recipient.id]||[];
        const activeStrikes=record?(record.strikes||[]).filter(x=>!x.expiresAt||x.expiresAt>Date.now()).length:discordEntries.filter(x=>x.type==="strike"&&(!x.expiresAt||new Date(x.expiresAt).getTime()>Date.now())).length;
        const strikeNumber=type==="strike"?Math.min(2,activeStrikes+1):null;
        let notice=db.settings(i.guildId).punishmentMessages?.[type]||"A Lemonz staffing notice has been issued.\n\nReason: {reason}";
        const replacements={"{user}":"<@"+recipient.id+">","{username}":found.username,"{reason}":reason,"{issuer}":i.user.username,"{rank}":selected?.name||"Unchanged","{strike_number}":String(strikeNumber||""),"{date}":issuedAt.toLocaleDateString("en-US"),"{expires}":expiresAt?expiresAt.toLocaleDateString("en-US"):"Does not expire","{appeal_link}":"https://forms.gle/NqVb2jDMGs6WWFoUA"};
        for(const [key,value] of Object.entries(replacements))notice=notice.replaceAll(key,value);
        const noticeLines=notice.split("\\n"),noticeTitle=(noticeLines.shift()||"🍋 Lemonz Notice").replace(/^#+\\s*/,"");
        const noticeBody=noticeLines.filter(line=>!line.includes("**Reason:**")&&!line.includes("**Strike:**")&&!line.includes("expire")&&!line.includes("expires")&&!line.includes("Appeal Form:")&&!line.includes("Click Here!")).join("\\n").trim();
        const dmText="## "+noticeTitle+"\\n"+noticeBody+"\\n\\n**Reason**\\n"+reason+"\\n\\n**Expiration Date**\\n"+(expiresAt?expiresAt.toLocaleDateString("en-US",{year:"numeric",month:"long",day:"numeric"}):"Does not expire")+(type==="strike"?"\\n\\n**Strike:** "+strikeNumber+"/2":"")+"\\n\\n-# Sent by: "+i.user.username+" | Lemonz Utilities";
        const dm=new ContainerBuilder().setAccentColor(YELLOW).addTextDisplayComponents(new TextDisplayBuilder().setContent(dmText));
        try{await recipient.send({components:[dm],flags:MessageFlags.IsComponentsV2});}catch{throw new Error("The official notice could not be delivered by DM. No punishment or rank change was saved. Ask the user to enable DMs and try again.");}
        if(selected){await roblox.assignRole(found.id,rankId);if(record)record.rankHistory.push({action:type,roleId:rankId,rankName:selected.name,by:i.user.id,at:issuedAt.toISOString()});}
        const punishment={id:crypto.randomBytes(8).toString("hex"),type,reason,by:i.user.id,issuer:i.user.username,at:issuedAt.toISOString(),expiresAt:expiresAt?expiresAt.toISOString():null,rankChanged:Boolean(selected),newRankName:selected?.name||null,discordUserId:recipient.id,username:found.username};
        if(record){record.punishments.push(punishment);if(type==="strike")record.strikes.push({id:crypto.randomBytes(3).toString("hex").toUpperCase(),reason,by:i.user.id,at:issuedAt.toISOString(),expiresAt:expiresAt.getTime()});}
        else db.raw().discordPunishments[recipient.id]=[...discordEntries,punishment];
        await db.save();
        const e=await headshotEmbed("Punishment Recorded","**"+clean(found.username)+"** (<@"+recipient.id+">)\nType: **"+type+"**\nReason: "+clean(reason)+"\nIssued: <t:"+issuedTimestamp+":F>"+(expiresTimestamp?"\nExpires: <t:"+expiresTimestamp+":F>":"")+"\nRank changed: **"+(selected?"True — "+clean(selected.name):"False")+"**\nDM: **Delivered**\nIssued by: <@"+i.user.id+">",found.id);
        await log(i.guild,"punishments",e);return sendReply(i,{components:[e],flags:MessageFlags.IsComponentsV2});
      }
      if(cmd==="remove-punishment"){
        if(!(await gate(i,"punishments")))return;
        const targetInput=i.options.getString("user").trim(),mentionMatch=targetInput.match(/^<@!?(\\d{17,20})>$/);
        let found,record=null,recipientId=null,entries=[];
        if(mentionMatch){
          const discordUser=await client.users.fetch(mentionMatch[1]).catch(()=>null);
          if(!discordUser)throw new Error("I could not find that Discord user.");
          recipientId=discordUser.id;
          const linkedId=db.raw().discordLinks[discordUser.id];
          record=linkedId?db.allUsers().find(u=>u.robloxId===String(linkedId))||null:null;
          found={id:linkedId||null,username:record?.username||discordUser.username};
          entries=db.raw().discordPunishments[discordUser.id]||[];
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
        if(!/^\\d{17,20}$/.test(key))throw new Error("Invalid Discord user reference.");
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
      const minutes = new TextInputBuilder().setCustomId("minutes").setLabel("Required minutes per week").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(req.minutes)).setMaxLength(5);
      const sessions = new TextInputBuilder().setCustomId("sessions").setLabel("Required sessions per week").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(req.sessions)).setMaxLength(3);
      modal.addComponents(new ActionRowBuilder().addComponents(minutes), new ActionRowBuilder().addComponents(sessions));
      return i.showModal(modal);
    }
    if (i.isModalSubmit() && i.customId.startsWith("cfg_activity_modal:")) {
      await i.deferReply({ ephemeral: true });
      if (!(await allowed(i, "settings"))) return sendReply(i, { content: "Settings access required.", ephemeral: true });
      const guildId = i.customId.split(":")[1];
      const minutes = Number(i.fields.getTextInputValue("minutes"));
      const sessions = Number(i.fields.getTextInputValue("sessions"));
      if (!Number.isInteger(minutes) || minutes < 0 || minutes > 10080 || !Number.isInteger(sessions) || sessions < 0 || sessions > 1000) {
        return sendReply(i, { content: "Enter whole numbers. Minutes must be 0–10080 and sessions 0–1000.", ephemeral: true });
      }
      db.settings(guildId).requirements = { minutes, sessions };
      await db.save();
      return sendReply(i, { components: [embed("Activity requirements saved", "Weekly target: **" + minutes + " minutes** and **" + sessions + " sessions**.")], flags: MessageFlags.IsComponentsV2 });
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
      const menu=new StringSelectMenuBuilder().setCustomId("cfg_log_category").setPlaceholder("Choose a log category").addOptions({label:"📊 Activity logs (includes leaves)",value:"activity"},{label:"🏅 Ranking logs",value:"ranking"},{label:"⚖️ Punishment logs",value:"punishments"});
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
      if(!["activity","ranking","punishments"].includes(category))return sendReply(i,{components:[embed("⚠️ Invalid category","Choose a valid log category.")],flags:MessageFlags.IsComponentsV2,ephemeral:true});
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
