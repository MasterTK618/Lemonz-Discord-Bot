const BASE = "https://users.roblox.com/v1";
async function lookupUser(username) {
  const r = await fetch(BASE + "/usernames/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ usernames: [username], excludeBannedUsers: false }) });
  if (!r.ok) throw new Error("Roblox lookup failed (" + r.status + ").");
  const u = (await r.json()).data?.[0];
  if (!u) throw new Error("Roblox username not found.");
  return { id: String(u.id), username: u.name };
}
async function getProfile(id) {
  const r = await fetch(BASE + "/users/" + encodeURIComponent(id));
  if (!r.ok) throw new Error("Could not load Roblox profile.");
  return r.json();
}
async function getGroupRank(userId) {
  const groupId = String(process.env.ROBLOX_GROUP_ID || "");
  if (!groupId) throw new Error("Configure ROBLOX_GROUP_ID first.");
  const r = await fetch("https://groups.roblox.com/v2/users/" + encodeURIComponent(userId) + "/groups/roles");
  if (!r.ok) throw new Error("Could not load Roblox group rank (" + r.status + ").");
  const body = await r.json();
  const membership = (body.data || []).find(x => String(x.group?.id) === groupId);
  if (!membership?.role) return null;
  return { name: membership.role.name, rank: membership.role.rank };
}
async function getHeadshot(id) {
  if (!id) return null;
  const url = "https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=" + encodeURIComponent(id) + "&size=150x150&format=Png&isCircular=true";
  const r = await fetch(url);
  if (!r.ok) return null;
  const item = (await r.json()).data?.[0];
  return item?.state === "Completed" ? item.imageUrl : null;
}
async function verifyBio(id, code) {
  const p = await getProfile(id);
  return String(p.description || "").includes(code);
}
async function membership(userId) {
  const group = process.env.ROBLOX_GROUP_ID, key = process.env.ROBLOX_OPEN_CLOUD_API_KEY;
  if (!group || !key) throw new Error("Configure ROBLOX_GROUP_ID and ROBLOX_OPEN_CLOUD_API_KEY first.");
  const filter = encodeURIComponent("user == 'users/" + userId + "'");
  const r = await fetch("https://apis.roblox.com/cloud/v2/groups/" + group + "/memberships?filter=" + filter + "&pageSize=10", { headers: { "x-api-key": key } });
  if (!r.ok) throw new Error("Roblox membership lookup failed (" + r.status + ").");
  const body = await r.json();
  return (body.groupMemberships || [])[0] || null;
}
let groupRolesCache = { fetchedAt: 0, roles: [] };
async function getGroupRoles() {
  const group = process.env.ROBLOX_GROUP_ID;
  if (!group) throw new Error("Configure ROBLOX_GROUP_ID first.");
  if (Date.now() - groupRolesCache.fetchedAt < 5 * 60 * 1000 && groupRolesCache.roles.length) return groupRolesCache.roles;
  const r = await fetch("https://groups.roblox.com/v1/groups/" + encodeURIComponent(group) + "/roles");
  if (!r.ok) throw new Error("Could not load Roblox group ranks (" + r.status + ").");
  const body = await r.json();
  groupRolesCache = { fetchedAt: Date.now(), roles: (body.roles || []).map(x => ({ id: String(x.id), name: x.name, rank: x.rank })) };
  return groupRolesCache.roles;
}
async function assignRole(userId, roleId) {
  const group = process.env.ROBLOX_GROUP_ID, key = process.env.ROBLOX_OPEN_CLOUD_API_KEY;
  if (!group || !key) throw new Error("Configure ROBLOX_GROUP_ID and ROBLOX_OPEN_CLOUD_API_KEY first.");
  const m = await membership(userId);
  if (!m?.path) throw new Error("That Roblox user is not in the configured group.");
  const membershipId = m.path.split("/").pop();
  const r = await fetch("https://apis.roblox.com/cloud/v2/groups/" + group + "/memberships/" + membershipId + ":assignRole", {
    method: "POST", headers: { "x-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({ role: "groups/" + group + "/roles/" + roleId })
  });
  if (!r.ok) throw new Error("Roblox role assignment failed (" + r.status + "): " + (await r.text()).slice(0, 200));
  return r.json();
}
module.exports = { lookupUser, getProfile, getGroupRank, getHeadshot, verifyBio, getGroupRoles, assignRole };
