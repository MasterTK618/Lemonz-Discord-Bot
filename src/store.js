const fs = require("node:fs");
const path = require("node:path");
const file = path.join(process.cwd(), "data", "lemonz.json");
const weekKey = () => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
const defaults = () => ({ users: {}, discordLinks: {}, pendingLinks: {}, settings: {
  theme: "yellow", requirements: { minutes: 90, sessions: 1 },
  permissions: { activity: [], ranking: [], punishments: [], settings: [] },
  ranks: [], logChannels: { activity: null, ranking: null, punishments: null },
  punishmentMessages: { warn: "A staff warning has been recorded.\nReason: {reason}", strike: "A staff strike has been recorded.\nReason: {reason}", demotion: "A staff demotion has been recorded.\nReason: {reason}", termination: "Your staff role has been terminated.\nReason: {reason}" },
  teams: { management: [], coordinators: [], executives: [] }
}, guildSettings: {}});
let db = defaults();
let queue = Promise.resolve();
function load() {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) return save();
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  db = { ...defaults(), ...parsed };
  db.settings = { ...defaults().settings, ...(parsed.settings || {}) };
  db.settings.permissions = { ...defaults().settings.permissions, ...((parsed.settings || {}).permissions || {}) };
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
