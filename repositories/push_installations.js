var db = require('../db');

async function upsert(installationId, userId, fid, platform, notificationsEnabled) {
  await db.execute(
    `INSERT INTO push_installations
       (installation_id, user_id, fid, platform, notifications_enabled, last_seen_at)
     VALUES (UUID_TO_BIN(?), UUID_TO_BIN(?), ?, ?, ?, CURRENT_TIMESTAMP(6))
     ON DUPLICATE KEY UPDATE
       user_id = VALUES(user_id),
       fid = VALUES(fid),
       platform = VALUES(platform),
       notifications_enabled = VALUES(notifications_enabled),
       last_seen_at = CURRENT_TIMESTAMP(6)`,
    [installationId, userId, fid, platform, notificationsEnabled]
  );
}

async function removeForUser(installationId, userId) {
  await db.execute(
    `DELETE FROM push_installations
     WHERE installation_id = UUID_TO_BIN(?)
       AND user_id = UUID_TO_BIN(?)`,
    [installationId, userId]
  );
}

async function listEnabledForUser(userId) {
  var rows = await db.execute(
    `SELECT BIN_TO_UUID(installation_id) AS installation_id, fid
     FROM push_installations
     WHERE user_id = UUID_TO_BIN(?)
       AND notifications_enabled = TRUE`,
    [userId]
  );

  return rows[0];
}

async function removeIfFidMatches(installationId, fid) {
  await db.execute(
    `DELETE FROM push_installations
     WHERE installation_id = UUID_TO_BIN(?)
       AND fid = ?`,
    [installationId, fid]
  );
}

module.exports = {
  upsert: upsert,
  removeForUser: removeForUser,
  listEnabledForUser: listEnabledForUser,
  removeIfFidMatches: removeIfFidMatches
};
