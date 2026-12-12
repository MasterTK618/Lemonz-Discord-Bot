const fs = require("node:fs");
const path = require("node:path");
const file = path.join(process.cwd(), "data", "lemonz.json");
const weekKey = () => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
const defaults = () => ({ users: {}, discordLinks: {}, pendingLinks: {}, discordPunishments: {}, leaves: {}, sessions: [], tickets: {}, settings: {
  theme: "yellow", requirements: { minutes: 90 },
  permissions: { activity: [], ranking: [], punishments: [], settings: [], leave_self: [], leave_others: [], leave_manage: [], session_host: [] },
  ranks: [], logChannels: { activity: null, ranking: null, punishments: null, sessions: null },
  punishmentMessages: {
    warn: "# 🍋 Reminder\n\n**Dear {user},** we regret to inform you that the Lemonz Staffing Department has *formally issued* you a **Reminder**. With this no further punishment will be issued and this is unappealable. Below will be the listed reason for this reminder.\n\n> **Reason:** {reason}\n\nWe hope that you may improve from this situation and do better as a whole. If you have any questions please feel free to contact a member of Staffing.\n-# This is your only warning, furthermore you will receive a strike for your next punishment. This reminder will expire in 14 days, on **{expires}**.\n\n**Signed,**\n{issuer}\n*Lemonz Staffing*",
    strike: "# 🍋 Strike Notice\n\n**Dear {user},** we regret to inform you that the Lemonz Staffing Department has *issued* you a **Strike**. At Lemonz we have standards set for our staff to follow, please refer to your handbook for any questions. Below will be the listed reason for this strike.\n\n> **Reason:** {reason}\n> **Strike:** {strike_number}/2\n> -# Lemonz has a 2 strike policy, the next punishment regarding your staffing at Lemonz will result in a more serious punishment.\n\nWe hope that you may improve from this situation and do better as a whole. If you have any questions please feel free to contact a member of Staffing; wish to appeal, use the form below.\nThis strike will expire in **3 months**, on **{expires}**.\n- **Appeal Form:** [Click Here!](https://forms.gle/NqVb2jDMGs6WWFoUA)\n\n**Signed,**\n{issuer}\n*Lemonz Staffing*",
    demotion: "# 🍋 Demotion Notice\n\n**Dear {user},** we regret to inform you that the Lemonz Staffing Department has issued you a **Demotion**.\n\n> **Reason:** {reason}\n> **New Rank:** {rank}\n\nIf you have questions or wish to appeal, please contact a member of Staffing.\n\n**Signed,**\n{issuer}\n*Lemonz Staffing*",
    termination: "# 🍋 Termination Notice\n\n**Dear {user},** we regret to inform you that the Lemonz Staffing Department has formally issued you a **Termination** from the staff team.\n\n> **Reason:** {reason}\n\nIf you have questions or wish to appeal, please contact a member of Staffing.\n\n**Signed,**\n{issuer}\n*Lemonz Staffing*"
  },
  session: { channel: null, title: "Shift Notice", message: "Greetings Lemonz! {user}’s shift is now commencing in the juice bar! Join the main game for a chance of a promotion; maybe some games will be held too.\n\n-# Promotions are not guaranteed to happen, and all shifts will contribute to activity!\n\n**This shift will end in {duration} minutes.**" },
  teams: { management: [], coordinators: [], executives: [] },
  tickets: { nextNumber: 1, supportRoles: [], directorRoles: [], presidentialRoles: [], executiveRoles: [], pings: { general: [], relations: [], staffing: [] }, categories: { general: null, relations: null, staffing: null }, transcriptChannel: null, panelTitle: "🎟️ Tickets", panelMessage: "Welcome to Lemonz Support!\n\nOur support system is here to help with questions, concerns, and affiliate or staffing matters. Choose the category that best matches your inquiry. Please be patient while our team reviews your request.", ticketMessages: { general: "Have a question about Lemonz, need help at the restaurant, or experiencing an issue? Open a General Support ticket and our team will be happy to assist. Please provide as much detail as possible and allow our staff time to respond.", relations: "Interested in partnering with Lemonz, have an affiliate question, or need assistance with an existing alliance? Open a Relations ticket to speak with our Relations team.", staffing: "Need to report a staff concern, rule violation, exploiter, or possible staff misconduct? Open a Staffing ticket and provide clear details and any relevant evidence. Reports are handled privately." } }
}, guildSettings: {}});
let db = defaults();
let queue = Promise.resolve();
function load() {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) return save();
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  db = { ...defaults(), ...parsed, discordPunishments: parsed.discordPunishments || {}, leaves: parsed.leaves || {}, sessions: parsed.sessions || [] };
  db.settings = { ...defaults().settings, ...(parsed.settings || {}) };
  db.settings.permissions = { ...defaults().settings.permissions, ...((parsed.settings || {}).permissions || {}) };
  delete db.settings.requirements.sessions;
}
function settings(guildId) {
  const base = defaults().settings;
  if (!guildId) return db.settings;
  if (!db.guildSettings[guildId]) db.guildSettings[guildId] = JSON.parse(JSON.stringify(base));
  const current = db.guildSettings[guildId];
  current.requirements = { ...base.requirements, ...(current.requirements || {}) };
  current.permissions = { ...base.permissions, ...(current.permissions || {}) };
  current.teams = { ...base.teams, ...(current.teams || {}) };
  current.logChannels = { ...base.logChannels, ...(current.logChannels || {}) };
  current.punishmentMessages = { ...base.punishmentMessages, ...(current.punishmentMessages || {}) };
  current.session = { ...base.session, ...(current.session || {}) };
  current.tickets = { ...base.tickets, ...(current.tickets || {}) };
  current.tickets.pings = { ...base.tickets.pings, ...(current.tickets.pings || {}) };
  current.tickets.categories = { ...base.tickets.categories, ...(current.tickets.categories || {}) };
  current.tickets.ticketMessages = { ...base.tickets.ticketMessages, ...(current.tickets.ticketMessages || {}) };
  if (current.tickets.panelTitle === "Contact Information") {
    current.tickets.panelTitle = base.tickets.panelTitle;
    current.tickets.panelMessage = base.tickets.panelMessage;
  }
  const oldTicketCopy = {
    general: "🌿 **General Support**\nIf you have general inquiries about Lemonz or are experiencing issues at the restaurant, open a ticket here.",
    relations: "🤝 **Relations Inquiries**\nContact our Relations Department about affiliations, partnerships, or alliance-related questions.",
    staffing: "🍋 **Staffing Tickets**\nContact Staff Management to report staff concerns, rule breakers, or other staffing issues."
  };
  const previousTicketCopy = {
    general: "Have a question about Lemonz, need help at the restaurant, or experiencing an issue? Open a General Support ticket and our team will be happy to assist. Please provide as much detail as possible and allow our staff time to respond.",
    relations: "Interested in partnering with Lemonz, have an affiliate question, or need assistance with an existing alliance? Open a Relations ticket to speak with our Relations team.",
    staffing: "Need to report a staff concern, rule violation, exploiter, or possible staff misconduct? Open a Staffing ticket and provide clear details and any relevant evidence. Reports are handled privately."
  };
  for (const key of Object.keys(previousTicketCopy)) {
    if (current.tickets.ticketMessages[key] === previousTicketCopy[key]) current.tickets.ticketMessages[key] = base.tickets.ticketMessages[key];
  }
  for (const key of Object.keys(oldTicketCopy)) {
    if (current.tickets.ticketMessages[key] === oldTicketCopy[key]) current.tickets.ticketMessages[key] = base.tickets.ticketMessages[key];
  }
  delete current.requirements.sessions;
  const oldTemplates = { warn: "A staff warning has been recorded.\\nReason: {reason}", strike: "A staff strike has been recorded.\\nReason: {reason}", demotion: "A staff demotion has been recorded.\\nReason: {reason}", termination: "Your staff role has been terminated.\\nReason: {reason}" };
  for (const key of Object.keys(oldTemplates)) if (current.punishmentMessages[key] === oldTemplates[key]) current.punishmentMessages[key] = base.punishmentMessages[key];
  const previousDefaults = { warn: "# 🍋 Reminder\\n\\n**Dear {user},** we regret to inform you that the Lemonz Staffing Department has formally issued you a **Reminder**. No further punishment is being issued at this time. This reminder is not appealable.\\n\\n> **Reason:** {reason}\\n\\nWe hope you take this opportunity to improve. If you have questions, please contact a member of Staffing.\\n\\n-# This is your only reminder. Your next punishment will result in a strike. This reminder expires on **{expires}**.\\n\\n**Signed,**\\n{issuer}\\n*Lemonz Staffing*", strike: "# 🍋 Strike Notice\\n\\n**Dear {user},** we regret to inform you that the Lemonz Staffing Department has issued you a **Strike**. Lemonz has standards for all staff to follow; please refer to your handbook if you have questions.\\n\\n> **Reason:** {reason}\\n> **Strike:** {strike_number}/2\\n> -# Lemonz follows a two-strike policy. Any further punishment may result in more serious action regarding your staffing.\\n\\nWe hope you take this opportunity to improve. If you have questions or wish to appeal, please use the form below.\\n\\n**Appeal Form:** [Click Here!](https://forms.gle/NqVb2jDMGs6WWFoUA)\\n\\n**Signed,**\\n{issuer}\\n*Lemonz Staffing*" };
  for (const key of Object.keys(previousDefaults)) if (current.punishmentMessages[key] === previousDefaults[key]) current.punishmentMessages[key] = base.punishmentMessages[key];
  return current;
}
function save() {
  const snapshot = JSON.stringify(db, null, 2);
  queue = queue.then(() => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + ".tmp", snapshot);
    fs.renameSync(file + ".tmp", file);
  });
  return queue;
}
function getUser(id, username) {
  id = String(id);
  if (!db.users[id]) db.users[id] = {
    robloxId: id, username: username || "Unknown", discordIds: [],
    activityMinutes: 0, activitySessions: 0, activityMinutesAllTime: 0, activitySessionsAllTime: 0,
    weekKey: weekKey(), strikes: [], punishments: [], rankHistory: [],
    createdAt: new Date().toISOString()
  };
  const u = db.users[id];
  if (username) u.username = username;
  if (u.weekKey !== weekKey()) {
    u.weekKey = weekKey(); u.activityMinutes = 0; u.activitySessions = 0;
  }
  return u;
}
module.exports = { load, save, getUser, allUsers: () => Object.values(db.users).map(u => { if (u.weekKey !== weekKey()) { u.weekKey = weekKey(); u.activityMinutes = 0; u.activitySessions = 0; } return u; }), settings, raw: () => db };
