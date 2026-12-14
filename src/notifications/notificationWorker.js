const { poolPromise, sql } = require('../config/db');
const { sendPush } = require('./notificationService');
const { ensureNotificationSchema } = require('./notificationSchemaService');

let running = false;
let consecutiveWorkerFailures = 0;
let retryAfterTimestamp = 0;

const parseJson = (value, fallback) => {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch (_) {
    return fallback;
  }
};

const sendNotification = (notification) => sendPush({
  title: notification.Title,
  message: notification.Message,
  data: parseJson(notification.DataJson, {}),
  imageUrl: notification.ImageUrl,
  userIds: parseJson(notification.UserIdsJson, []),
  sendToAll: String(notification.AudienceType).toLowerCase() === 'all',
  idempotencyKey: notification.IdempotencyKey,
});

const recoverStaleNotifications = async (pool) => {
  await pool.request().query(`
    UPDATE NotificationOutbox
    SET
      Status = 'Failed',
      ErrorMessage = 'Recovered after notification worker interruption.',
      NextAttemptAt = GETDATE(),
      UpdatedAt = GETDATE()
    WHERE Status = 'Processing'
      AND UpdatedAt < DATEADD(MINUTE, -5, GETDATE())
  `);
};

const claimNotification = async (pool, notificationId = null) => {
  const request = pool.request();
  let idFilter = '';

  if (notificationId != null) {
    request.input('NotificationId', sql.Int, notificationId);
    idFilter = 'AND NotificationId = @NotificationId';
  }

  const result = await request.query(`
    ;WITH NextNotification AS (
      SELECT TOP (1) *
      -- UPDLOCK keeps the claim atomic across multiple API instances.
      -- Do not use READPAST here: SQL Server rejects it for this database's
      -- isolation configuration before the worker can reach OneSignal.
      FROM NotificationOutbox WITH (UPDLOCK, ROWLOCK)
      WHERE Status IN ('Pending', 'Failed')
        AND RetryCount < MaxRetries
        AND (NextAttemptAt IS NULL OR NextAttemptAt <= GETDATE())
        ${idFilter}
      ORDER BY NotificationId ASC
    )
    UPDATE NextNotification
    SET Status = 'Processing', UpdatedAt = GETDATE()
    OUTPUT INSERTED.*;
  `);

  return result.recordset[0] || null;
};

const saveResult = async (pool, notification, result) => {
  const request = pool.request()
    .input('NotificationId', sql.Int, notification.NotificationId);

  if (result.success) {
    await request
      .input('OneSignalMessageId', sql.NVarChar(100), result.notificationId)
      .input('RecipientCount', sql.Int, result.recipientCount)
      .query(`
        UPDATE NotificationOutbox
        SET
          Status = 'Sent',
          OneSignalMessageId = @OneSignalMessageId,
          RecipientCount = @RecipientCount,
          ErrorMessage = NULL,
          SentAt = GETDATE(),
          UpdatedAt = GETDATE()
        WHERE NotificationId = @NotificationId
      `);
    return;
  }

  const errorText = typeof result.error === 'string'
    ? result.error
    : JSON.stringify(result.error || result.result || result.message || 'Unknown push error');

  const terminalFailure =
    result.noRecipients === true ||
    result.retryable === false;

  await request
    .input('TerminalFailure', sql.Bit, terminalFailure)
    .input('ErrorMessage', sql.NVarChar(sql.MAX), errorText)
    .query(`
      UPDATE NotificationOutbox
      SET
        Status = 'Failed',
        RetryCount = CASE WHEN @TerminalFailure = 1 THEN MaxRetries ELSE RetryCount + 1 END,
        NextAttemptAt = CASE
          WHEN @TerminalFailure = 1 THEN NULL
          ELSE DATEADD(
            MINUTE,
            CASE RetryCount WHEN 0 THEN 1 WHEN 1 THEN 2 WHEN 2 THEN 5 ELSE 15 END,
            GETDATE()
          )
        END,
        ErrorMessage = @ErrorMessage,
        UpdatedAt = GETDATE()
      WHERE NotificationId = @NotificationId
    `);
};

const processClaimedNotification = async (pool, notification) => {
  const result = await sendNotification(notification);
  await saveResult(pool, notification, result);
  return result;
};

const processNotificationById = async (notificationId) => {
  const pool = await poolPromise;
  const notification = await claimNotification(pool, notificationId);

  if (!notification) {
    const existing = await pool.request()
      .input('NotificationId', sql.Int, notificationId)
      .query(`
        SELECT TOP 1 Status, OneSignalMessageId, ErrorMessage
        FROM NotificationOutbox
        WHERE NotificationId = @NotificationId
      `);
    const row = existing.recordset[0];
    return {
      success: row?.Status === 'Sent',
      pending: row?.Status === 'Processing',
      notificationId: row?.OneSignalMessageId || null,
      error: row?.ErrorMessage || 'Notification could not be processed.',
    };
  }

  return processClaimedNotification(pool, notification);
};

const runNotificationWorker = async () => {
  if (running || Date.now() < retryAfterTimestamp) return;
  running = true;

  try {
    await ensureNotificationSchema();
    const pool = await poolPromise;
    await recoverStaleNotifications(pool);

    for (let index = 0; index < 20; index += 1) {
      const notification = await claimNotification(pool);
      if (!notification) break;
      await processClaimedNotification(pool, notification);
    }

    consecutiveWorkerFailures = 0;
    retryAfterTimestamp = 0;
  } catch (error) {
    consecutiveWorkerFailures += 1;

    const retryDelayMs = Math.min(
      60000,
      1000 * (2 ** Math.min(consecutiveWorkerFailures, 6)),
    );
    retryAfterTimestamp = Date.now() + retryDelayMs;

    console.error('Notification worker cycle failed.', {
      code: error?.code || null,
      number: error?.number || error?.originalError?.info?.number || null,
      message: error?.message || 'Unknown notification worker error.',
      retryInMs: retryDelayMs,
    });
  } finally {
    running = false;
  }
};

const startNotificationWorker = () => {
  const configured = Number(process.env.NOTIFICATION_WORKER_INTERVAL_MS || 5000);
  const interval = Number.isFinite(configured) && configured >= 1000
    ? configured
    : 5000;

  console.log(`🔔 Notification worker started (${interval}ms)`);
  void runNotificationWorker();
  return setInterval(runNotificationWorker, interval);
};

module.exports = {
  processNotificationById,
  runNotificationWorker,
  startNotificationWorker,
};
