const { ActionRowBuilder, StringSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder, ChannelType, PermissionFlagsBits, MessageFlags, AttachmentBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ButtonBuilder, ButtonStyle, MediaGalleryBuilder, MediaGalleryItemBuilder } = require("discord.js");
module.exports = function registerTickets(client, db, helpers) {
  const { embed } = helpers;
  const kinds = { general:{label:"General Support",emoji:"🌿"}, relations:{label:"Relations Inquiries",emoji:"🤝"}, staffing:{label:"Staffing Tickets",emoji:"🍋"} };
  const cfg = id => db.settings(id).tickets;
  const records = () => db.raw().tickets || (db.raw().tickets = {});
  const get = id => records()[id];
  const statusEmoji = t => t.closed ? "🔴" : t.claimedBy ? "🟡" : "🟢";
  const syncTicketName = async (channel,t,baseName) => { const base=(baseName||channel.name).replace(/^[🟢🟡🔴]-/u,""); const next=statusEmoji(t)+"-"+base; if(channel.name!==next) await channel.setName(next); };
  const has = (m, ids) => !!m && (m.id === m.guild.ownerId || m.permissions.has(PermissionFlagsBits.Administrator) || (ids||[]).some(id=>m.roles.cache.has(id)));
  const isStaff = (m,c) => has(m,[...c.supportRoles,...c.directorRoles,...c.presidentialRoles,...c.executiveRoles]);
  const isSenior = (m,c) => has(m,[...c.directorRoles,...c.presidentialRoles]);
  const permissions = (guild,t,c,claimed) => {
    const map = new Map();
    const put = (id,allow=[],deny=[]) => {
      const item=map.get(id)||{id,allow:[],deny:[]};
      item.allow=[...new Set([...item.allow,...allow])].filter(bit=>!deny.includes(bit));
      item.deny=[...new Set([...item.deny,...deny])].filter(bit=>!allow.includes(bit));
      map.set(id,item);
    };
    const view=[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory];
    const chat=[PermissionFlagsBits.SendMessages,PermissionFlagsBits.AttachFiles];
    const seniorRoles=[...new Set([...c.directorRoles,...c.presidentialRoles])];
    const staffRoles=[...new Set([...c.supportRoles,...c.executiveRoles,...seniorRoles,...(t.addedRoles||[]),...(t.removedRoles||[])])];
    put(guild.roles.everyone.id,[],[PermissionFlagsBits.ViewChannel]);
    put(t.ownerId,[...view,...(t.closed?[]:chat)],t.closed?chat:[]);
    if(t.claimedBy)put(t.claimedBy,[...view,...(t.closed?[]:chat)],t.closed?chat:[]);
    for(const id of staffRoles){
      const senior=seniorRoles.includes(id);
      const hiddenByEscalation=!!t.escalated&&!senior;
      const manuallyRemoved=(t.removedRoles||[]).includes(id);
      const manuallyAdded=(t.addedRoles||[]).includes(id);
      const mayChat=!t.closed&&(!claimed||!t.claimedBy||senior);
      put(id,hiddenByEscalation||manuallyRemoved?[]:view,hiddenByEscalation||manuallyRemoved?[PermissionFlagsBits.ViewChannel]:mayChat?[]:chat);
      if(manuallyAdded&&!hiddenByEscalation&&!manuallyRemoved)put(id,[...view,...(t.closed?[]:chat)],t.closed?chat:[]);
    }
    for(const id of (t.removedUsers||[]))put(id,[],[...view,...chat]);
    for(const id of (t.addedUsers||[]))put(id,[...view,...(t.closed?[]:chat)],t.closed?chat:[]);
    put(client.user.id,[...view,...chat,PermissionFlagsBits.ManageChannels]);
    return [...map.values()];
  };
  const makeTranscript = async channel => {
    const messages=[]; let before;
    for(let n=0;n<10;n++){const batch=await channel.messages.fetch({limit:100,...(before?{before}:{})}).catch(()=>null);if(!batch?.size)break;const page=[...batch.values()].sort((a,b)=>a.createdTimestamp-b.createdTimestamp);messages.unshift(...page);before=page[0].id;if(batch.size<100)break;}
    const text=messages.map(m=>"["+new Date(m.createdTimestamp).toISOString()+"] "+m.author.tag+": "+(m.content||"[attachment/embed]")+" "+[...m.attachments.values()].map(a=>a.url).join(" ")).join("\n")||"No messages.";
    return new AttachmentBuilder(Buffer.from(text,"utf8"),{name:channel.name+"-transcript.txt"});
  };
  const archive = async (guild,channel,t,action,user) => {
    const file=await makeTranscript(channel), dest=cfg(guild.id).transcriptChannel?await guild.channels.fetch(cfg(guild.id).transcriptChannel).catch(()=>null):null;
    if(dest?.isTextBased()) await dest.send({content:"Ticket transcript: "+channel.name+" | "+action+" by <@"+user.id+"> | Opened by <@"+t.ownerId+">",files:[file]});
    else if(action==="deleted") throw new Error("Set a transcript archive channel in /settings → Ticket settings before deleting tickets. The channel has not been deleted.");
    else await channel.send({content:"Transcript generated. Set a transcript channel in /settings → Ticket settings to archive it separately.",files:[file]});
  };
  const bannerUrl="https://cdn.discordapp.com/attachments/1581110223278440588/1581360100101328946/lemonz_support.png";
  const descriptions={
    general:"For questions, restaurant assistance, or help with a Lemonz service. Tell us what you need and our team will get back to you.",
    relations:"For affiliate applications, partnership enquiries, or questions about an existing alliance. Our Relations team will assist you.",
    staffing:"For staff concerns, rule violations, or reports involving misconduct. Please include relevant details so Staff Management can review your report."
  };
  const panel = x => {
    const menu=new StringSelectMenuBuilder().setCustomId("lemonz_ticket_open").setPlaceholder("Choose a ticket category").addOptions(...Object.entries(kinds).map(([v,k])=>({label:k.label,value:v,emoji:k.emoji,description:descriptions[v].slice(0,90)})));
    const card=embed(x.panelTitle||"Lemonz Support",x.panelMessage||"Need help? Select a category below and our Support Team will assist you.");
    // Keep the category selector above the banner so the image is the final item in the panel.
    card.addActionRowComponents(new ActionRowBuilder().addComponents(menu));
    card.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(bannerUrl).setDescription("Lemonz Support banner")));
    return {components:[card],flags:MessageFlags.IsComponentsV2};
  };
  const ticketControls = (t,x) => {
    const claim=new ButtonBuilder().setCustomId("ticket_action:claim").setLabel(t.claimedBy?"Claimed":"Claim Ticket").setEmoji("🔒").setStyle(ButtonStyle.Primary).setDisabled(!!t.claimedBy||t.closed);
    const close=new ButtonBuilder().setCustomId(t.closed?"ticket_action:reopen":"ticket_action:close").setLabel(t.closed?"Reopen":"Close Ticket").setEmoji(t.closed?"🔓":"🔒").setStyle(t.closed?ButtonStyle.Success:ButtonStyle.Secondary);
    const del=new ButtonBuilder().setCustomId("ticket_action:delete").setLabel("Delete Ticket").setEmoji("🗑️").setStyle(ButtonStyle.Danger);
    return new ActionRowBuilder().addComponents(claim,close,del);
  };
  const ticketWelcome = (t,x,item) => {
    const status=t.closed?"🔴 Closed":t.claimedBy?"🟡 Claimed":"🟢 Unclaimed";
    const assignment=t.claimedBy?"\\n**Assigned to**\\n<@"+t.claimedBy+">":"";
    const purpose=x.ticketMessages[t.kind]||descriptions[t.kind];
    const card=embed("Lemonz | "+item.label,
      "Thanks for contacting Lemonz, <@"+t.ownerId+">."+
      "\\n\\n**How we can help**\\n"+purpose+
      "\\n\\n**Ticket status**\\n"+status+assignment+
      "\\n\\nPlease explain your concern below. You can attach screenshots or other relevant evidence if needed. Our team will respond as soon as possible.");
    card.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(bannerUrl).setDescription("Lemonz Support")));
    return {components:[card.addActionRowComponents(ticketControls(t,x))],flags:MessageFlags.IsComponentsV2};
  };
  const refreshTicketPanel = async (channel,t,x) => {
    if(!t.panelMessageId)return null;
    const message=await channel.messages.fetch(t.panelMessageId).catch(()=>null);
    if(!message)return null;
    return message.edit(ticketWelcome(t,x,kinds[t.kind]));
  };
  const settingsPanel = x => {
    const menu=new StringSelectMenuBuilder().setCustomId("ticket_cfg_select").setPlaceholder("Select what you want to configure").addOptions(
      {label:"Support staff roles",value:"support",description:"Who can access and assist with tickets"},
      {label:"Director roles",value:"directors",description:"Senior access and escalation notifications"},
      {label:"Presidential roles",value:"presidential",description:"Senior ticket access"},
      {label:"Executive roles",value:"executives",description:"Standard executive ticket access"},
      {label:"Ticket categories",value:"categories",description:"Choose where each ticket type is created"},
      {label:"Transcript channel",value:"transcript",description:"Where closed-ticket transcripts are saved"});
    const edit=new ButtonBuilder().setCustomId("ticket_cfg_edit_panel").setLabel("Edit panel messages").setStyle(ButtonStyle.Primary);
    const summary=[
      "**Staff access**",
      "Support: "+(x.supportRoles.length?x.supportRoles.map(id=>"<@&"+id+">").join(", "):"Not configured"),
      "Directors: "+(x.directorRoles.length?x.directorRoles.map(id=>"<@&"+id+">").join(", "):"Not configured"),
      "Presidential: "+(x.presidentialRoles.length?x.presidentialRoles.map(id=>"<@&"+id+">").join(", "):"Not configured"),
      "Executives: "+(x.executiveRoles.length?x.executiveRoles.map(id=>"<@&"+id+">").join(", "):"Not configured"),
      "",
      "**Transcript archive**",
      x.transcriptChannel?"<#"+x.transcriptChannel+">":"Not configured",
      "",
      "Choose one setting from the menu. Changes save automatically."
    ].join("\n");
    return {components:[embed("🎟️ Ticket Settings",summary).addActionRowComponents(new ActionRowBuilder().addComponents(menu)).addActionRowComponents(new ActionRowBuilder().addComponents(edit))],flags:MessageFlags.IsComponentsV2};
  };
  client.on("messageCreate",async m=>{
    try{
      if(!m.guild||m.author.bot||!m.content.startsWith("-"))return;
      const [raw,...args]=m.content.trim().slice(1).split(/\s+/),cmd=(raw||"").toLowerCase(),t=get(m.channel.id),x=cfg(m.guild.id);
      if(["support","supporthelp","rename","add","remove","claim","unclaim","escalate","esclate","close","reopen","delete"].includes(cmd)) await m.delete().catch(()=>{});
      if(cmd==="supporthelp")return m.channel.send({components:[embed("Ticket Commands",
        "**General**\\n"+
        "`-support` — Post the support panel.\\n"+
        "`-supporthelp` — Show this command list.\\n\\n"+
        "**Ticket controls**\\n"+
        "`-claim` — Claim a ticket.\\n"+
        "`-unclaim` — Release a claimed ticket.\\n"+
        "`-rename name` — Rename the ticket.\\n"+
        "`-close` — Close the ticket and save its transcript.\\n"+
        "`-reopen <channel ID>` — Reopen a closed ticket.\\n"+
        "`-delete` — Save the transcript and delete the ticket.\\n\\n"+
        "**Access and escalation**\\n"+
        "`-add @user/@role` — Give someone access.\\n"+
        "`-remove @user/@role` — Remove someone's access.\\n"+
        "`-escalate` — Escalate to Directors and restrict Executive access."
      )],flags:MessageFlags.IsComponentsV2});
      if(cmd==="support"){if(!(await helpers.canManageSettings(m.author.id)))return m.channel.send("You need Settings access in the main management server.");return m.channel.send(panel(x));}
      if(cmd==="reopen"){
        if(!isStaff(m.member,x))return m.channel.send("Only ticket staff can reopen saved tickets.");
        const targetId=(args[0]||"").replace(/[<#>]/g,"");
        if(!/^\d{17,20}$/.test(targetId))return m.channel.send("Usage: -reopen <channel ID>");
        const target=await m.guild.channels.fetch(targetId).catch(()=>null),ticket=get(targetId);
        if(!target||!ticket||ticket.guildId!==m.guild.id)return m.channel.send("I couldn't find that ticket in this server.");
        if(!ticket.closed)return m.channel.send("That ticket is already open.");
        ticket.closed=false;ticket.reopenedAt=Date.now();
        await target.permissionOverwrites.set(permissions(m.guild,ticket,x,!!ticket.claimedBy));
        await syncTicketName(target,ticket);await db.save();await refreshTicketPanel(target,ticket,x);
        return m.channel.send("Reopened <#"+target.id+">.");
      }
      if(!t)return;
      if(cmd==="add"||cmd==="remove"){
        if(!isStaff(m.member,x))return m.channel.send("Only ticket staff can change who has access.");
        const rawTarget=args[0];
        if(!rawTarget)return m.channel.send("Usage: -"+cmd+" @user or @role");
        const roleMatch=rawTarget.match(/^<@&(\d{17,20})>$/);
        const userMatch=rawTarget.match(/^<@!?(\d{17,20})>$/);
        const id=roleMatch?.[1]||userMatch?.[1];
        if(!id)return m.channel.send("Please mention one user or role.");
        if(id===t.ownerId||id===client.user.id||id===m.guild.roles.everyone.id)return m.channel.send("The ticket opener, @everyone, and bot access cannot be changed.");
        if(roleMatch){
          if(!m.guild.roles.cache.has(id))return m.channel.send("That role is not in this server.");
          const key=cmd==="remove"?"removedRoles":"addedRoles",opposite=cmd==="remove"?"addedRoles":"removedRoles";
          t[key]=[...new Set([...(t[key]||[]),id])];t[opposite]=(t[opposite]||[]).filter(v=>v!==id);
          await m.guild.members.fetch();
          const affected=[...m.guild.members.cache.values()].filter(member=>member.roles.cache.has(id)&&member.id!==t.ownerId&&member.id!==client.user.id);
          if(cmd==="remove"){
            for(const member of affected){t.removedUsers=[...new Set([...(t.removedUsers||[]),member.id])];t.addedUsers=(t.addedUsers||[]).filter(v=>v!==member.id);}
          }else{
            for(const member of affected){t.removedUsers=(t.removedUsers||[]).filter(v=>v!==member.id);t.addedUsers=(t.addedUsers||[]).filter(v=>v!==member.id);}
          }
        }else{
          const key=cmd==="remove"?"removedUsers":"addedUsers",opposite=cmd==="remove"?"addedUsers":"removedUsers";
          t[key]=[...new Set([...(t[key]||[]),id])];t[opposite]=(t[opposite]||[]).filter(v=>v!==id);
        }
        await m.channel.permissionOverwrites.set(permissions(m.guild,t,x,!!t.claimedBy));await db.save();
        return m.channel.send((cmd==="add"?"Added ":"Completely removed access for ")+(roleMatch?"<@&"+id+">":"<@"+id+">")+".");
      }
      if(cmd==="rename"){if(!isStaff(m.member,x))return m.channel.send("You cannot rename tickets.");const name=args.join("-").replace(/^#+/,"").toLowerCase().replace(/[^a-z0-9-]/g,"").replace(/-+/g,"-").replace(/^-|-$/g,"").slice(0,90);if(!name)return m.channel.send("Usage: -rename trey");await syncTicketName(m.channel,t,name);return m.channel.send("Ticket renamed to <#"+m.channel.id+">.");}
      if(cmd==="claim"){if(!isStaff(m.member,x))return m.channel.send("You cannot claim tickets.");if(t.claimedBy)return m.channel.send("Already claimed by <@"+t.claimedBy+">.");t.claimedBy=m.author.id;await m.channel.permissionOverwrites.set(permissions(m.guild,t,x,true));await syncTicketName(m.channel,t);await db.save();await refreshTicketPanel(m.channel,t,x);return m.channel.send("🔒 Claimed by <@"+m.author.id+">. Other staff can still view this ticket, but only the opener, claimer, Directors, and Presidential team can reply.");}
      if(cmd==="unclaim"){if(!isStaff(m.member,x))return m.channel.send("You cannot unclaim tickets.");if(!t.claimedBy)return m.channel.send("This ticket is not claimed.");if(t.claimedBy!==m.author.id&&!isSenior(m.member,x))return m.channel.send("Only the claimer, Directors, or Presidential team can unclaim.");t.claimedBy=null;await m.channel.permissionOverwrites.set(permissions(m.guild,t,x,false));await syncTicketName(m.channel,t);await db.save();await refreshTicketPanel(m.channel,t,x);return m.channel.send("Ticket unclaimed; normal staff access restored.");}
      if(cmd==="escalate"||cmd==="esclate"){if(!isStaff(m.member,x))return m.channel.send("You cannot escalate tickets.");if(t.escalated)return m.channel.send("Already escalated.");t.escalated=true;await m.channel.permissionOverwrites.set(permissions(m.guild,t,x,!!t.claimedBy));await db.save();return m.channel.send({content:"🚨 Escalated by <@"+m.author.id+"> "+(x.directorRoles.map(id=>"<@&"+id+">").join(" ")||"Directors role not configured."),allowedMentions:{roles:x.directorRoles}});}
      if(cmd==="close"){if(!isStaff(m.member,x)&&m.author.id!==t.ownerId)return m.channel.send("Only the opener or ticket staff can close this ticket.");if(t.closed)return m.channel.send("Already closed.");await archive(m.guild,m.channel,t,"closed",m.author);t.closed=true;t.closedAt=Date.now();t.closedBy=m.author.id;await m.channel.permissionOverwrites.set(permissions(m.guild,t,x,!!t.claimedBy));await syncTicketName(m.channel,t);await db.save();await refreshTicketPanel(m.channel,t,x);return m.channel.send("🔒 Ticket closed and transcript archived. The control panel now includes Reopen and Delete.");}
      if(cmd==="delete"){if(!isStaff(m.member,x))return m.channel.send("Only ticket staff can delete tickets.");await archive(m.guild,m.channel,t,"deleted",m.author);t.deleted=true;t.deletedAt=Date.now();await db.save();await m.channel.send("🗑️ Transcript archived. Deleting this channel.");setTimeout(()=>m.channel.delete("Ticket deleted by "+m.author.tag).catch(console.error),1500);}
    }catch(e){console.error("Ticket command failed:",e);await m.channel.send("Ticket action failed: "+e.message).catch(()=>{});}
  });
  client.on("interactionCreate",async i=>{
    try{
      if(i.isButton()&&i.customId.startsWith("ticket_action:")){
        const action=i.customId.split(":")[1],t=get(i.channelId),x=cfg(i.guildId);
        if(!t)return i.reply({content:"This ticket record could not be found.",ephemeral:true});
        const member=await i.guild.members.fetch(i.user.id);
        if(action==="claim"){
          if(!isStaff(member,x))return i.reply({content:"You cannot claim tickets.",ephemeral:true});
          if(t.closed)return i.reply({content:"Reopen this ticket before claiming it.",ephemeral:true});
          if(t.claimedBy)return i.reply({content:"This ticket is already claimed.",ephemeral:true});
          t.claimedBy=i.user.id;await i.channel.permissionOverwrites.set(permissions(i.guild,t,x,true));await syncTicketName(i.channel,t);await db.save();await refreshTicketPanel(i.channel,t,x);
          return i.reply({content:"Ticket claimed. Other staff can still view it, but cannot reply.",ephemeral:true});
        }
        if(action==="close"){
          if(!isStaff(member,x)&&i.user.id!==t.ownerId)return i.reply({content:"Only the opener or ticket staff can close this ticket.",ephemeral:true});
          if(t.closed)return i.reply({content:"This ticket is already closed.",ephemeral:true});
          await i.deferReply({ephemeral:true});await archive(i.guild,i.channel,t,"closed",i.user);t.closed=true;t.closedAt=Date.now();t.closedBy=i.user.id;await i.channel.permissionOverwrites.set(permissions(i.guild,t,x,!!t.claimedBy));await syncTicketName(i.channel,t);await db.save();await refreshTicketPanel(i.channel,t,x);
          return i.editReply("Ticket closed and transcript archived. Use Reopen or Delete on the ticket panel.");
        }
        if(action==="reopen"){
          if(!isStaff(member,x)&&i.user.id!==t.ownerId)return i.reply({content:"Only the opener or ticket staff can reopen this ticket.",ephemeral:true});
          if(!t.closed)return i.reply({content:"This ticket is already open.",ephemeral:true});
          t.closed=false;t.reopenedAt=Date.now();await i.channel.permissionOverwrites.set(permissions(i.guild,t,x,!!t.claimedBy));await syncTicketName(i.channel,t);await db.save();await refreshTicketPanel(i.channel,t,x);
          return i.reply({content:"Ticket reopened.",ephemeral:true});
        }
        if(action==="delete"){
          if(!isStaff(member,x))return i.reply({content:"Only ticket staff can delete tickets.",ephemeral:true});
          await i.deferReply({ephemeral:true});await archive(i.guild,i.channel,t,"deleted",i.user);t.deleted=true;t.deletedAt=Date.now();await db.save();await i.editReply("Transcript archived. Deleting ticket channel.");setTimeout(()=>i.channel.delete("Ticket deleted by "+i.user.tag).catch(console.error),1500);return;
        }
      }
      if(i.isStringSelectMenu()&&i.customId==="lemonz_ticket_open"){
        await i.deferReply({ephemeral:true});const kind=i.values[0],item=kinds[kind],x=cfg(i.guildId);if(!item)return i.editReply("Unknown ticket type.");
        const existing=Object.entries(records()).find(([id,t])=>t.guildId===i.guildId&&t.ownerId===i.user.id&&!t.closed&&!t.deleted);if(existing)return i.editReply("You already have an open ticket: <#"+existing[0]+">.");
        const number=x.nextNumber||1;x.nextNumber=number+1;const parentId=x.categories[kind],parent=parentId?await i.guild.channels.fetch(parentId).catch(()=>null):null;
        const overwrites=[{id:i.guild.roles.everyone.id,deny:[PermissionFlagsBits.ViewChannel]},{id:i.user.id,allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.ReadMessageHistory,PermissionFlagsBits.AttachFiles]}];
        for(const id of new Set([...x.supportRoles,...x.directorRoles,...x.presidentialRoles,...x.executiveRoles]))overwrites.push({id,allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.ReadMessageHistory,PermissionFlagsBits.AttachFiles]});
        overwrites.push({id:client.user.id,allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.ReadMessageHistory,PermissionFlagsBits.ManageChannels,PermissionFlagsBits.AttachFiles]});
        const channel=await i.guild.channels.create({name:"🟢-ticket-"+number,type:ChannelType.GuildText,...(parent?.type===ChannelType.GuildCategory?{parent:parent.id}:{}),permissionOverwrites:overwrites,topic:item.label+" | Opened by "+i.user.tag+" ("+i.user.id+")"});
        const t={guildId:i.guildId,ownerId:i.user.id,kind,number,openedAt:Date.now(),claimedBy:null,escalated:false,closed:false,deleted:false};records()[channel.id]=t;await db.save();
        const pings=[...new Set(x.supportRoles||[])];await channel.send({content:"<@"+i.user.id+"> "+pings.map(id=>"<@&"+id+">").join(" "),allowedMentions:{users:[i.user.id],roles:pings}});
        const welcome=await channel.send(ticketWelcome(t,x,item));t.panelMessageId=welcome.id;await db.save();await welcome.pin().catch(err=>console.error("Could not pin ticket control panel; check Manage Messages permission:",err.message));
        return i.editReply("Your ticket has been created: <#"+channel.id+">.");
      }
      if(i.isButton()&&i.customId==="cfg_tickets"){if(!(await helpers.canManageSettings(i.user.id)))return i.reply({content:"Settings access required.",ephemeral:true});return i.reply({...settingsPanel(cfg(i.guildId)),ephemeral:true});}
      if(i.isStringSelectMenu()&&i.customId==="ticket_cfg_select"){
        if(!(await helpers.canManageSettings(i.user.id)))return i.reply({content:"Settings access required.",ephemeral:true});
        const v=i.values[0],rolePicker=new RoleSelectMenuBuilder().setCustomId("ticket_cfg_roles:"+v).setPlaceholder("Select roles in this server").setMinValues(0).setMaxValues(25);
        const keys=["support","directors","presidential","executives"];
        if(keys.includes(v))return i.reply({components:[embed("Ticket Role Settings","Select one or more roles. Selecting none clears the setting.").addActionRowComponents(new ActionRowBuilder().addComponents(rolePicker))],flags:MessageFlags.IsComponentsV2,ephemeral:true});
        if(v==="categories"){const menu=new StringSelectMenuBuilder().setCustomId("ticket_cfg_kind").setPlaceholder("Choose ticket type").addOptions(...Object.entries(kinds).map(([value,k])=>({label:k.label,value})));return i.reply({components:[embed("Ticket Categories","Choose which ticket type to configure.") .addActionRowComponents(new ActionRowBuilder().addComponents(menu))],flags:MessageFlags.IsComponentsV2,ephemeral:true});}
        if(v==="transcript"){const pick=new ChannelSelectMenuBuilder().setCustomId("ticket_cfg_transcript").setPlaceholder("Select transcript channel").setChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1);return i.reply({components:[embed("Transcript Channel","Choose where transcripts are archived.") .addActionRowComponents(new ActionRowBuilder().addComponents(pick))],flags:MessageFlags.IsComponentsV2,ephemeral:true});}
      }
      if(i.isButton()&&i.customId==="ticket_cfg_edit_panel"){
        if(!(await helpers.canManageSettings(i.user.id)))return i.reply({content:"Settings access required.",ephemeral:true});
        const x=cfg(i.guildId),modal=new ModalBuilder().setCustomId("ticket_cfg_edit_modal").setTitle("Edit ticket panel");
        const fields=[["title","Panel title",x.panelTitle||"Contact Information",TextInputStyle.Short],["panel","Panel message",x.panelMessage||"",TextInputStyle.Paragraph],["general","General Support text",x.ticketMessages.general,TextInputStyle.Paragraph],["relations","Relations text",x.ticketMessages.relations,TextInputStyle.Paragraph],["staffing","Staffing text",x.ticketMessages.staffing,TextInputStyle.Paragraph]];
        modal.addComponents(...fields.map(([id,label,value,style])=>new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(true).setMaxLength(id==="title"?80:900).setValue(value||""))));
        return i.showModal(modal);
      }
      if(i.isModalSubmit()&&i.customId==="ticket_cfg_edit_modal"){
        if(!(await helpers.canManageSettings(i.user.id)))return i.reply({content:"Settings access required.",ephemeral:true});
        const x=cfg(i.guildId);x.panelTitle=i.fields.getTextInputValue("title").trim();x.panelMessage=i.fields.getTextInputValue("panel");
        x.ticketMessages={general:i.fields.getTextInputValue("general"),relations:i.fields.getTextInputValue("relations"),staffing:i.fields.getTextInputValue("staffing")};
        await db.save();return i.reply({content:"Ticket panel and ticket messages saved.",ephemeral:true});
      }
      if(i.isRoleSelectMenu()&&i.customId.startsWith("ticket_cfg_roles:")){
        if(!(await helpers.canManageSettings(i.user.id)))return i.reply({content:"Settings access required.",ephemeral:true});const key=i.customId.split(":")[1],x=cfg(i.guildId);
        const map={support:"supportRoles",directors:"directorRoles",presidential:"presidentialRoles",executives:"executiveRoles"};if(!map[key])return i.reply({content:"Unknown setting.",ephemeral:true});x[map[key]]=i.values;
        await db.save();return i.reply({content:"Ticket roles saved.",ephemeral:true});
      }
      if(i.isStringSelectMenu()&&i.customId==="ticket_cfg_kind"){const kind=i.values[0],pick=new ChannelSelectMenuBuilder().setCustomId("ticket_cfg_parent:"+kind).setPlaceholder("Select category").setChannelTypes(ChannelType.GuildCategory).setMinValues(1).setMaxValues(1);return i.reply({components:[embed("Parent Category","New "+kinds[kind].label+" tickets will be created in this category.") .addActionRowComponents(new ActionRowBuilder().addComponents(pick))],flags:MessageFlags.IsComponentsV2,ephemeral:true});}
      if(i.isChannelSelectMenu()&&i.customId.startsWith("ticket_cfg_parent:")){const kind=i.customId.split(":")[1];if(!kinds[kind])return i.reply({content:"Unknown ticket type.",ephemeral:true});cfg(i.guildId).categories[kind]=i.values[0];await db.save();return i.reply({content:"Ticket category saved.",ephemeral:true});}
      if(i.isChannelSelectMenu()&&i.customId==="ticket_cfg_transcript"){cfg(i.guildId).transcriptChannel=i.values[0];await db.save();return i.reply({content:"Transcript channel saved.",ephemeral:true});}
    }catch(e){console.error("Ticket interaction failed:",e);if(i.deferred||i.replied)await i.followUp({content:"Ticket action failed: "+e.message,ephemeral:true}).catch(()=>{});else await i.reply({content:"Ticket action failed: "+e.message,ephemeral:true}).catch(()=>{});}
  });
};