const crypto =
  require('crypto');

const {
  getHdfcClient,
  HDFC_CONFIG,
} = require('../config/hdfcGateway');


// ============================================================
// GATEWAY ORDER ID
//
// HDFC:
// - < 21 characters
// - alphanumeric
// - unique
// - avoid purely sequential IDs
// ============================================================

const createGatewayOrderId = () => {
  const time =
    Date.now()
      .toString(36)
      .toUpperCase();

  const random =
    crypto
      .randomBytes(3)
      .toString('hex')
      .toUpperCase();

  return `TT${time}${random}`
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 20);
};


const money = (value) => {
  const amount =
    Number(value);

  if (
    !Number.isFinite(amount) ||
    amount <= 0
  ) {
    throw new Error(
      'Invalid payment amount.'
    );
  }

  return amount.toFixed(2);
};


const cleanEmail = (value) => {
  const email =
    String(value || '')
      .trim()
      .toLowerCase();

  // customer_email is optional in the HDFC/Juspay Session API. Do not send
  // an empty or invented email address for Twisted Toppings' mobile-only
  // customer accounts.
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ? email
    : null;
};


// ============================================================
// CREATE PAYMENT SESSION
// ============================================================

const createHdfcSession = async ({
  gatewayOrderId,
  amount,
  customerId,
  customerName,
  customerEmail,
  customerPhone,
  description,
}) => {

  const cleanPhone =
    String(customerPhone || '')
      .replace(/\D/g, '')
      .slice(-10);

  const email =
    cleanEmail(customerEmail);

  const nameParts =
    String(customerName || '')
      .trim()
      .split(/\s+/);

  const firstName =
    nameParts.shift() || 'Customer';

  const lastName =
    nameParts.join(' ') || 'Customer';


  const payload = {
    order_id:
      gatewayOrderId,

    amount:
      money(amount),

    customer_id:
      String(customerId),

    first_name:
      firstName,

    last_name:
      lastName,

    payment_page_client_id:
      HDFC_CONFIG.paymentPageClientId,

    action:
      'paymentPage',

    // SmartGateway requires an exact HTTPS return URL without query
    // parameters. HDFC/Juspay supplies the order reference in its return
    // request, while the Flutter app independently verifies the transaction
    // through our authenticated status API.
    return_url:
      HDFC_CONFIG.returnUrl,

    currency:
      'INR',

    description:
      String(
        description ||
        'Twisted Toppings Order Payment'
      )
        .trim()
        .slice(0, 120),
  };


  if (email) {
    payload.customer_email = email;
  }

  if (cleanPhone.length === 10) {
    payload.customer_phone = cleanPhone;
  }


  const response =
    await getHdfcClient()
      .orderSession
      .create(payload);


  return response;
};


// ============================================================
// ORDER STATUS - SERVER TO SERVER
// ============================================================

const getHdfcOrderStatus = async ({
  gatewayOrderId,
  customerId,
}) => {

  const response =
    await getHdfcClient()
      .order
      .status(
        gatewayOrderId,

        {
          order_id:
            gatewayOrderId,

          'options.add_full_gateway_response':
            true,
        },

        {
          timeout:
            15000,

          headers: {
            'x-customerid':
              String(customerId),
          },
        }
      );


  return response;
};


// ============================================================
// REFUND
// ============================================================

const refundHdfcOrder = async ({
  gatewayOrderId,
  amount,
  uniqueRequestId,
}) => {

  return getHdfcClient()
    .order
    .refund(
      gatewayOrderId,

      {
        order_id:
          gatewayOrderId,

        amount:
          money(amount),

        unique_request_id:
          uniqueRequestId,
      }
    );
};


module.exports = {
  createGatewayOrderId,
  createHdfcSession,
  getHdfcOrderStatus,
  refundHdfcOrder,
};
