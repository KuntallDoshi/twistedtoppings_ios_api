const { poolPromise } = require('../config/db');

let schemaPromise = null;

const ensureNotificationSchema = async () => {
  if (!schemaPromise) {
    schemaPromise = poolPromise
      .then((pool) => pool.request().query(`
        IF OBJECT_ID(N'[dbo].[NotificationOutbox]', N'U') IS NULL
        BEGIN
          CREATE TABLE [dbo].[NotificationOutbox]
          (
            NotificationId INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
            NotificationType NVARCHAR(50) NOT NULL,
            AudienceType NVARCHAR(20) NOT NULL,
            UserIdsJson NVARCHAR(MAX) NULL,
            Title NVARCHAR(150) NOT NULL,
            Message NVARCHAR(500) NOT NULL,
            DataJson NVARCHAR(MAX) NULL,
            ImageUrl NVARCHAR(500) NULL,
            CreatedByAdminId INT NULL,
            Status NVARCHAR(20) NOT NULL DEFAULT N'Pending',
            RetryCount INT NOT NULL DEFAULT 0,
            MaxRetries INT NOT NULL DEFAULT 3,
            NextAttemptAt DATETIME2 NULL,
            IdempotencyKey NVARCHAR(100) NULL,
            OneSignalMessageId NVARCHAR(100) NULL,
            RecipientCount INT NULL,
            ErrorMessage NVARCHAR(MAX) NULL,
            SentAt DATETIME2 NULL,
            CreatedAt DATETIME2 NOT NULL DEFAULT GETDATE(),
            UpdatedAt DATETIME2 NOT NULL DEFAULT GETDATE()
          );
        END;

        IF COL_LENGTH('dbo.NotificationOutbox', 'IdempotencyKey') IS NULL
          ALTER TABLE [dbo].[NotificationOutbox] ADD IdempotencyKey NVARCHAR(100) NULL;

        IF COL_LENGTH('dbo.NotificationOutbox', 'RecipientCount') IS NULL
          ALTER TABLE [dbo].[NotificationOutbox] ADD RecipientCount INT NULL;
      `))
      .catch((error) => {
        schemaPromise = null;
        throw error;
      });
  }
  await schemaPromise;
};

module.exports = { ensureNotificationSchema };
