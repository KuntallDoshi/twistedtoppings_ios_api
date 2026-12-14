const {
  queueNotification,
} = require(
  '../../notifications/notificationQueueService'
);
const {
  processNotificationById,
} = require('../../notifications/notificationWorker');
const { poolPromise, sql } = require('../../config/db');
const { ensureNotificationSchema } = require('../../notifications/notificationSchemaService');

const ALLOWED_TYPES =
  new Set([
    'general',
    'offer',
    'promo',
    'coupon',
    'announcement',
  ]);

const sendAdminNotification =
  async (
    req,
    res,
  ) => {
    try {
      const audienceType =
        String(
          req.body?.audienceType || ''
        )
          .trim()
          .toLowerCase();

      const title =
        String(
          req.body?.title || ''
        ).trim();

      const message =
        String(
          req.body?.message || ''
        ).trim();

      const imageUrl =
        String(
          req.body?.imageUrl || ''
        ).trim();

      const requestedType =
        String(
          req.body?.type ||
          'general'
        )
          .trim()
          .toLowerCase();

      const type =
        ALLOWED_TYPES.has(
          requestedType,
        )
          ? requestedType
          : 'general';

      if (
        audienceType !== 'all' &&
        audienceType !== 'users'
      ) {
        return res
          .status(400)
          .json({
            success: false,
            message:
              'audienceType must be all or users.',
          });
      }

      if (
        title.length < 2 ||
        title.length > 100
      ) {
        return res
          .status(400)
          .json({
            success: false,
            message:
              'Notification title must be between 2 and 100 characters.',
          });
      }

      if (
        message.length < 2 ||
        message.length > 500
      ) {
        return res
          .status(400)
          .json({
            success: false,
            message:
              'Notification message must be between 2 and 500 characters.',
          });
      }

      let userIds = [];

      if (
        audienceType ===
        'users'
      ) {
        const raw =
          Array.isArray(
            req.body?.userIds,
          )
            ? req.body.userIds
            : [];

        userIds = [
          ...new Set(
            raw
              .map(Number)
              .filter(
                (id) =>
                  Number.isInteger(id) &&
                  id > 0,
              ),
          ),
        ];

        if (
          userIds.length === 0
        ) {
          return res
            .status(400)
            .json({
              success: false,
              message:
                'Select at least one valid customer.',
            });
        }
      }

      const notificationId =
        await queueNotification({
          type,

          audienceType,

          userIds,

          title,

          message,

          imageUrl:
            imageUrl ||
            null,

          createdByAdminId:
            req.admin.adminId,

          data: {
            type,
          },
        });

      const delivery = await processNotificationById(notificationId);

      if (!delivery.success && !delivery.pending) {
        const noSubscribers =
          delivery.code === 'NO_SUBSCRIBERS' ||
          String(delivery.error || '').toLowerCase().includes('not subscribed');

        return res.status(503).json({
          success: false,
          code: noSubscribers ? 'NO_SUBSCRIBERS' : 'PUSH_DELIVERY_FAILED',
          message: noSubscribers
            ? 'No customer device is currently subscribed. Ask customers to enable notifications and reopen the updated app.'
            : 'OneSignal could not deliver this notification. Please try again.',
          data: {
            notificationId,
            deliveryStatus: 'Failed',
          },
        });
      }

      return res
        .status(201)
        .json({
          success: true,

          message:
            delivery.success
              ? 'Notification sent successfully.'
              : 'Notification queued and is being processed.',

          data: {
            notificationId,
            deliveryStatus: delivery.success ? 'Sent' : 'Processing',
          },
        });
    } catch (error) {
      console.error(
        'Admin notification error:',
        error,
      );

      return res
        .status(500)
        .json({
          success: false,
          message:
            'Unable to queue notification.',
        });
    }
  };

const getNotificationHistory = async (req, res) => {
  try {
    await ensureNotificationSchema();
    const parsedLimit = Number.parseInt(req.query.limit, 10);
    const limit = Number.isInteger(parsedLimit)
      ? Math.min(Math.max(parsedLimit, 1), 100)
      : 50;
    const pool = await poolPromise;
    const result = await pool.request()
      .input('Limit', sql.Int, limit)
      .query(`
        SELECT TOP (@Limit)
          NotificationId,
          NotificationType,
          AudienceType,
          Title,
          Message,
          ImageUrl,
          Status,
          ISNULL(RetryCount, 0) AS RetryCount,
          OneSignalMessageId,
          RecipientCount,
          ErrorMessage,
          SentAt,
          CreatedAt,
          UpdatedAt
        FROM [dbo].[NotificationOutbox]
        ORDER BY NotificationId DESC;
      `);

    return res.status(200).json({
      success: true,
      data: result.recordset,
    });
  } catch (error) {
    console.error('Notification history error:', error);
    return res.status(500).json({
      success: false,
      message: 'Unable to load notification history.',
    });
  }
};

module.exports = {
  sendAdminNotification,
  getNotificationHistory,
};
