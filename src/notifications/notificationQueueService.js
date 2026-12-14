const {
  poolPromise,
  sql,
} = require('../config/db');
const { randomUUID } = require('crypto');
const { ensureNotificationSchema } = require('./notificationSchemaService');

const queueNotification = async ({
  type,
  audienceType,
  userIds = [],
  title,
  message,
  data = {},
  imageUrl = null,
  createdByAdminId = null,
}) => {
  await ensureNotificationSchema();
  const pool =
    await poolPromise;

  const idempotencyKey = randomUUID();

  const result =
    await pool
      .request()

      .input(
        'NotificationType',
        sql.NVarChar(50),
        type
      )

      .input(
        'AudienceType',
        sql.NVarChar(20),
        audienceType
      )

      .input(
        'UserIdsJson',
        sql.NVarChar(sql.MAX),
        userIds.length
          ? JSON.stringify(userIds)
          : null
      )

      .input(
        'Title',
        sql.NVarChar(150),
        title
      )

      .input(
        'Message',
        sql.NVarChar(500),
        message
      )

      .input(
        'DataJson',
        sql.NVarChar(sql.MAX),
        JSON.stringify(data)
      )

      .input(
        'ImageUrl',
        sql.NVarChar(500),
        imageUrl
      )

      .input(
        'CreatedByAdminId',
        sql.Int,
        createdByAdminId
      )

      .input(
        'IdempotencyKey',
        sql.NVarChar(100),
        idempotencyKey
      )

      .query(`
        INSERT INTO NotificationOutbox (
          NotificationType,
          AudienceType,
          UserIdsJson,
          Title,
          Message,
          DataJson,
          ImageUrl,
          CreatedByAdminId,
          IdempotencyKey
        )

        OUTPUT
          INSERTED.NotificationId

        VALUES (
          @NotificationType,
          @AudienceType,
          @UserIdsJson,
          @Title,
          @Message,
          @DataJson,
          @ImageUrl,
          @CreatedByAdminId,
          @IdempotencyKey
        )
      `);

  return result.recordset[0]
    .NotificationId;
};

module.exports = {
  queueNotification,
};
