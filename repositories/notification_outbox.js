var db = require('../db');

async function enqueue(connection, recipientId, eventType, payload) {
  await connection.execute(
    `INSERT INTO notification_outbox
       (recipient_id, event_type, payload, available_at)
     VALUES (
       UUID_TO_BIN(?),
       ?,
       ?,
       DATE_ADD(CURRENT_TIMESTAMP(6), INTERVAL 2 SECOND)
     )`,
    [recipientId, eventType, JSON.stringify(payload)]
  );
}

async function enqueueAfterCommit(recipientId, eventType, payload) {
  await db.execute(
    `INSERT INTO notification_outbox
       (recipient_id, event_type, payload, available_at)
     VALUES (
       UUID_TO_BIN(?),
       ?,
       ?,
       DATE_ADD(CURRENT_TIMESTAMP(6), INTERVAL 2 SECOND)
     )`,
    [recipientId, eventType, JSON.stringify(payload)]
  );
}

async function claimNext() {
  var connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    var rows = await connection.execute(
      `SELECT id,
              BIN_TO_UUID(recipient_id) AS recipient_id,
              event_type,
              payload,
              attempts,
              created_at,
              TIMESTAMPDIFF(SECOND, created_at, CURRENT_TIMESTAMP(6)) AS age_seconds
       FROM notification_outbox
       WHERE completed_at IS NULL
         AND available_at <= CURRENT_TIMESTAMP(6)
         AND (claimed_at IS NULL OR claimed_at < DATE_SUB(CURRENT_TIMESTAMP(6), INTERVAL 5 MINUTE))
       ORDER BY id
       LIMIT 1
       FOR UPDATE SKIP LOCKED`
    );

    var event = rows[0][0];
    if (!event) {
      await connection.commit();
      return null;
    }

    await connection.execute(
      'UPDATE notification_outbox SET claimed_at = CURRENT_TIMESTAMP(6) WHERE id = ?',
      [event.id]
    );
    await connection.commit();
    return event;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function complete(id, errorCode) {
  await db.execute(
    `UPDATE notification_outbox
     SET completed_at = CURRENT_TIMESTAMP(6),
         claimed_at = NULL,
         last_error_code = ?
     WHERE id = ? AND completed_at IS NULL`,
    [errorCode || null, id]
  );
}

async function retry(id, attempts, errorCode, delaySeconds) {
  await db.execute(
    `UPDATE notification_outbox
     SET attempts = ?,
         available_at = DATE_ADD(CURRENT_TIMESTAMP(6), INTERVAL ? SECOND),
         claimed_at = NULL,
         last_error_code = ?
     WHERE id = ? AND completed_at IS NULL`,
    [attempts, delaySeconds, errorCode, id]
  );
}

module.exports = {
  enqueue: enqueue,
  enqueueAfterCommit: enqueueAfterCommit,
  claimNext: claimNext,
  complete: complete,
  retry: retry
};
