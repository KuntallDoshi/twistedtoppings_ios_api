const { poolPromise, sql } = require('../../config/db');
const {
  notifyOrderStatusOnWhatsAppSafe,
} = require('../../notifications/orderStatusWhatsApp');

let queueNotification = null;
try {
  ({ queueNotification } = require('../../notifications/notificationQueueService'));
} catch (_) {
  // Cancellation still succeeds when push infrastructure is unavailable.
}

const ADMIN_REASON_LABELS = Object.freeze({
  ITEM_UNAVAILABLE: 'Item unavailable',
  STORE_OVERLOAD: 'Store unable to fulfil order',
  DELIVERY_UNAVAILABLE: 'Delivery partner unavailable',
  CUSTOMER_REQUEST: 'Cancelled on customer request',
  ADDRESS_UNSERVICEABLE: 'Delivery address is not serviceable',
  PAYMENT_ISSUE: 'Payment issue',
  OTHER: 'Other reason',
});

const positiveInt = (value) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const cleanText = (value, maxLength) =>
  String(value || '').trim().replace(/\s+/g, ' ').slice(0, maxLength);

const cancelAdminOrder = async (req, res) => {
  try {
    const orderId = positiveInt(req.params.orderId);
    const reasonCode = cleanText(req.body?.reasonCode, 50).toUpperCase();
    const note = cleanText(req.body?.reason, 300);

    if (!orderId) {
      return res.status(400).json({ success: false, message: 'Invalid order id.' });
    }

    if (!Object.prototype.hasOwnProperty.call(ADMIN_REASON_LABELS, reasonCode)) {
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

    const reason = note || ADMIN_REASON_LABELS[reasonCode];
    const pool = await poolPromise;

    const update = await pool
      .request()
      .input('OrderId', sql.Int, orderId)
      .input('ReasonCode', sql.NVarChar(50), reasonCode)
      .input('Reason', sql.NVarChar(300), reason)
      .query(`
        UPDATE [TwistedToppings_app].[Orders]
        SET
          Status = 'Cancelled',
          CancelledAt = GETDATE(),
          CancelledBy = 'ADMIN',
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
          AND Status IN ('Pending', 'Preparing', 'Dispatched', 'OnWay');
      `);

    if (update.recordset.length === 0) {
      const current = await pool
        .request()
        .input('OrderId', sql.Int, orderId)
        .query(`
          SELECT TOP 1 Status
          FROM [TwistedToppings_app].[Orders]
          WHERE OrderId = @OrderId;
        `);

      if (current.recordset.length === 0) {
        return res.status(404).json({ success: false, message: 'Order not found.' });
      }

      const status = current.recordset[0].Status;
      return res.status(409).json({
        success: false,
        message:
          status === 'Delivered'
            ? 'Delivered orders cannot be cancelled.'
            : status === 'Cancelled'
              ? 'This order is already cancelled.'
              : `Order cannot be cancelled from status ${status}.`,
      });
    }

    const cancelled = update.recordset[0];

    if (typeof queueNotification === 'function') {
      void queueNotification({
        type: 'order_status_update',
        audienceType: 'users',
        userIds: [cancelled.UserId],
        title: 'Order cancelled',
        message: `Order #${orderId} was cancelled by Twisted Toppings. Reason: ${reason}`,
        imageUrl: null,
        createdByAdminId: req.admin?.adminId ?? null,
        data: {
          type: 'order_status_update',
          orderId,
          status: 'Cancelled',
        },
      }).catch((error) => {
        console.warn('Cancellation push queue failed:', error.message);
      });
    }

    notifyOrderStatusOnWhatsAppSafe({
      userId: cancelled.UserId,
      orderId,
      status: 'Cancelled',
    });

    return res.status(200).json({
      success: true,
      message: 'Order cancelled successfully.',
      data: cancelled,
    });
  } catch (error) {
    console.error('Admin cancel order error:', error);
    return res.status(500).json({
      success: false,
      message: 'Unable to cancel this order right now.',
    });
  }
};


const getAdminOrderReview = async (req, res) => {
  try {
    const orderId = positiveInt(req.params.orderId);
    if (!orderId) {
      return res.status(400).json({ success: false, message: 'Invalid order id.' });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input('OrderId', sql.Int, orderId)
      .query(`
        SELECT TOP 1
          r.ReviewId,
          r.OrderId,
          r.UserId,
          r.Rating,
          r.Comment,
          r.CreatedAt,
          r.UpdatedAt,
          u.Name AS CustomerName
        FROM [TwistedToppings_app].[OrderReviews] r
        INNER JOIN [TwistedToppings_app].[Users] u
          ON u.UserId = r.UserId
        WHERE r.OrderId = @OrderId;
      `);

    return res.status(200).json({
      success: true,
      data: result.recordset[0] || null,
    });
  } catch (error) {
    console.error('Admin get order review error:', error);
    return res.status(500).json({
      success: false,
      message: 'Unable to load order review.',
    });
  }
};

module.exports = {
  cancelAdminOrder,
  getAdminOrderReview,
};
