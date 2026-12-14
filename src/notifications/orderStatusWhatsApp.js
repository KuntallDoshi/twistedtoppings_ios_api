const { poolPromise, sql } = require('../config/db');
const {
  isConfigured,
  orderStatusTemplate,
  sendOrderStatusUpdate,
} = require('./whatsAppService');

const STATUS_TEXT = Object.freeze({
  Pending: 'confirmed',
  Preparing: 'being prepared',
  Dispatched: 'ready for dispatch',
  OnWay: 'dispatched and on the way',
  Delivered: 'delivered',
  Cancelled: 'cancelled',
});

const notifyOrderStatusOnWhatsApp = async ({ userId, orderId, status }) => {
  if (!isConfigured || !orderStatusTemplate) {
    return { success: false, disabled: true };
  }

  const normalizedUserId = Number(userId);
  const normalizedOrderId = Number(orderId);
  const statusText = STATUS_TEXT[String(status || '').trim()];

  if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0 ||
      !Number.isInteger(normalizedOrderId) || normalizedOrderId <= 0 ||
      !statusText) {
    return { success: false, error: 'Invalid order status WhatsApp request.' };
  }

  const pool = await poolPromise;
  const user = await pool.request()
    .input('UserId', sql.Int, normalizedUserId)
    .query(`
      SELECT TOP 1 MobileNo
      FROM [TwistedToppings_app].[Users]
      WHERE UserId = @UserId
    `);

  const mobileNo = user.recordset[0]?.MobileNo;
  if (!mobileNo) {
    return { success: false, error: 'Customer WhatsApp number was not found.' };
  }

  return sendOrderStatusUpdate({
    mobileNo,
    orderId: normalizedOrderId,
    statusMessage: statusText,
  });
};

const notifyOrderStatusOnWhatsAppSafe = (details) => {
  void notifyOrderStatusOnWhatsApp(details).catch((error) => {
    console.warn('Order status WhatsApp skipped:', error.message);
  });
};

module.exports = {
  notifyOrderStatusOnWhatsApp,
  notifyOrderStatusOnWhatsAppSafe,
};
