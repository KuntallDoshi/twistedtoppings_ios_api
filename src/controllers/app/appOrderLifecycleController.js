const { poolPromise, sql } = require('../../config/db');
const {
  notifyOrderStatusOnWhatsAppSafe,
} = require('../../notifications/orderStatusWhatsApp');

let queueNotification = null;
try {
  ({ queueNotification } = require('../../notifications/notificationQueueService'));
} catch (_) {
  // Notification queue is optional for this feature. Order state must never fail
  // only because push infrastructure is unavailable.
}

const USER_REASON_LABELS = Object.freeze({
  CHANGE_MIND: 'Changed my mind',
  WRONG_ORDER: 'Ordered the wrong items',
  WRONG_ADDRESS: 'Wrong delivery address',
  DUPLICATE_ORDER: 'Duplicate order',
  DELIVERY_TIME: 'Delivery time no longer works for me',
  OTHER: 'Other reason',
});

const positiveInt = (value) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const cleanText = (value, maxLength) =>
  String(value || '').trim().replace(/\s+/g, ' ').slice(0, maxLength);

const queueUserPushSafe = async ({ userId, title, message, type, orderId }) => {
  if (typeof queueNotification !== 'function') return;
  try {
    await queueNotification({
      type,
      audienceType: 'users',
      userIds: [userId],
      title,
      message,
      imageUrl: null,
      createdByAdminId: null,
      data: {
        type,
        orderId,
      },
    });
  } catch (error) {
    console.warn('Order lifecycle push skipped:', error.message);
  }
};

const cancelUserOrder = async (req, res) => {
  try {
    const orderId = positiveInt(req.params.orderId);
    const userId = positiveInt(req.body?.userId);
    const reasonCode = cleanText(req.body?.reasonCode, 50).toUpperCase();
    const note = cleanText(req.body?.reason, 300);

    if (!orderId || !userId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid order or user id.',
      });
    }

    if (!Object.prototype.hasOwnProperty.call(USER_REASON_LABELS, reasonCode)) {
      return res.status(400).json({
        success: false,
        message: 'Select a valid cancellation reason.',
      });
    }

    if (reasonCode === 'OTHER' && note.length < 3) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a short cancellation reason.',
      });
    }

    const reason = note || USER_REASON_LABELS[reasonCode];
    const pool = await poolPromise;

    // User self-cancellation is intentionally limited to Pending. Once the
    // kitchen accepts the order, only admin/store staff can cancel it.
    const update = await pool
      .request()
      .input('OrderId', sql.Int, orderId)
      .input('UserId', sql.Int, userId)
      .input('ReasonCode', sql.NVarChar(50), reasonCode)
      .input('Reason', sql.NVarChar(300), reason)
      .query(`
        UPDATE [TwistedToppings_app].[Orders]
        SET
          Status = 'Cancelled',
          CancelledAt = GETDATE(),
          CancelledBy = 'USER',
          CancellationReasonCode = @ReasonCode,
          CancellationReason = @Reason,
          RefundStatus = CASE
            WHEN UPPER(ISNULL(PaymentStatus, '')) IN ('PAID', 'SUCCESS', 'CAPTURED', 'CHARGED')
              THEN 'PENDING'
            ELSE 'NOT_APPLICABLE'
          END,
          RefundAmount = CASE
            WHEN UPPER(ISNULL(PaymentStatus, '')) IN ('PAID', 'SUCCESS', 'CAPTURED', 'CHARGED')
              THEN TotalAmount
            ELSE 0
          END,
          UpdatedAt = GETDATE()
        OUTPUT
          INSERTED.OrderId,
          INSERTED.UserId,
          INSERTED.Status,
          INSERTED.CancelledAt,
          INSERTED.CancelledBy,
          INSERTED.CancellationReasonCode,
          INSERTED.CancellationReason,
          INSERTED.RefundStatus,
          INSERTED.RefundAmount
        WHERE OrderId = @OrderId
          AND UserId = @UserId
          AND Status = 'Pending';
      `);

    if (update.recordset.length === 0) {
      const current = await pool
        .request()
        .input('OrderId', sql.Int, orderId)
        .input('UserId', sql.Int, userId)
        .query(`
          SELECT TOP 1 Status
          FROM [TwistedToppings_app].[Orders]
          WHERE OrderId = @OrderId AND UserId = @UserId;
        `);

      if (current.recordset.length === 0) {
        return res.status(404).json({
          success: false,
          message: 'Order not found.',
        });
      }

      const status = current.recordset[0].Status;
      return res.status(409).json({
        success: false,
        message:
          status === 'Cancelled'
            ? 'This order is already cancelled.'
            : status === 'Delivered'
              ? 'Delivered orders cannot be cancelled.'
              : 'This order has already been accepted by the kitchen. Please contact the store for cancellation help.',
      });
    }

    const cancelled = update.recordset[0];

    void queueUserPushSafe({
      userId,
      title: 'Order cancelled',
      message: `Order #${orderId} has been cancelled successfully.`,
      type: 'order_status_update',
      orderId,
    });

    notifyOrderStatusOnWhatsAppSafe({
      userId,
      orderId,
      status: 'Cancelled',
    });

    return res.status(200).json({
      success: true,
      message: 'Order cancelled successfully.',
      data: cancelled,
    });
  } catch (error) {
    console.error('User cancel order error:', error);
    return res.status(500).json({
      success: false,
      message: 'Unable to cancel the order right now.',
    });
  }
};

const getOrderReview = async (req, res) => {
  try {
    const orderId = positiveInt(req.params.orderId);
    const userId = positiveInt(req.query.userId);

    if (!orderId || !userId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid order or user id.',
      });
    }

    const pool = await poolPromise;
    const ownership = await pool
      .request()
      .input('OrderId', sql.Int, orderId)
      .input('UserId', sql.Int, userId)
      .query(`
        SELECT TOP 1 OrderId, Status
        FROM [TwistedToppings_app].[Orders]
        WHERE OrderId = @OrderId AND UserId = @UserId;
      `);

    if (ownership.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    const review = await pool
      .request()
      .input('OrderId', sql.Int, orderId)
      .input('UserId', sql.Int, userId)
      .query(`
        SELECT TOP 1
          ReviewId,
          OrderId,
          UserId,
          Rating,
          Comment,
          CreatedAt,
          UpdatedAt
        FROM [TwistedToppings_app].[OrderReviews]
        WHERE OrderId = @OrderId AND UserId = @UserId;
      `);

    return res.status(200).json({
      success: true,
      data: review.recordset[0] || null,
    });
  } catch (error) {
    console.error('Get order review error:', error);
    return res.status(500).json({
      success: false,
      message: 'Unable to load the review.',
    });
  }
};

const upsertOrderReview = async (req, res) => {
  try {
    const orderId = positiveInt(req.params.orderId);
    const userId = positiveInt(req.body?.userId);
    const rating = Number(req.body?.rating);
    const comment = cleanText(req.body?.comment, 500);

    if (!orderId || !userId) {
      return res.status(400).json({ success: false, message: 'Invalid order or user id.' });
    }

    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ success: false, message: 'Rating must be between 1 and 5.' });
    }

    const pool = await poolPromise;
    const order = await pool
      .request()
      .input('OrderId', sql.Int, orderId)
      .input('UserId', sql.Int, userId)
      .query(`
        SELECT TOP 1 OrderId, Status
        FROM [TwistedToppings_app].[Orders]
        WHERE OrderId = @OrderId AND UserId = @UserId;
      `);

    if (order.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    if (order.recordset[0].Status !== 'Delivered') {
      return res.status(409).json({
        success: false,
        message: 'You can review an order after it has been delivered.',
      });
    }

    const result = await pool
      .request()
      .input('OrderId', sql.Int, orderId)
      .input('UserId', sql.Int, userId)
      .input('Rating', sql.TinyInt, rating)
      .input('Comment', sql.NVarChar(500), comment || null)
      .query(`
        UPDATE [TwistedToppings_app].[OrderReviews]
        SET Rating = @Rating,
            Comment = @Comment,
            UpdatedAt = GETDATE()
        WHERE OrderId = @OrderId AND UserId = @UserId;

        IF @@ROWCOUNT = 0
        BEGIN
          INSERT INTO [TwistedToppings_app].[OrderReviews]
          (
            OrderId,
            UserId,
            Rating,
            Comment,
            CreatedAt
          )
          VALUES
          (
            @OrderId,
            @UserId,
            @Rating,
            @Comment,
            GETDATE()
          );
        END;

        SELECT TOP 1
          ReviewId,
          OrderId,
          UserId,
          Rating,
          Comment,
          CreatedAt,
          UpdatedAt
        FROM [TwistedToppings_app].[OrderReviews]
        WHERE OrderId = @OrderId AND UserId = @UserId;
      `);

    return res.status(200).json({
      success: true,
      message: 'Thank you for reviewing your order.',
      data: result.recordset[0],
    });
  } catch (error) {
    console.error('Save order review error:', error);
    return res.status(500).json({
      success: false,
      message: 'Unable to save your review right now.',
    });
  }
};

module.exports = {
  cancelUserOrder,
  getOrderReview,
  upsertOrderReview,
};
