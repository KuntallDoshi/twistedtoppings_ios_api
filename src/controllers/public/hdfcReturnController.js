const {
  poolPromise,
  sql,
} = require('../../config/db');

const {
  getHdfcOrderStatus,
} = require('../../services/hdfcPaymentService');

const {
  HDFC_CONFIG,
} = require('../../config/hdfcGateway');

const {
  normalizeHdfcStatus,
} = require('../../utils/hdfcPaymentStatus');


const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');


const firstValue = (...values) =>
  values
    .map((value) => String(value ?? '').trim())
    .find(Boolean) || '';


const renderResponsePage = ({
  title,
  message,
  appOrderId,
  gatewayOrderId,
  amount,
  currency = 'INR',
  gatewayStatus,
  appPaymentStatus,
  txnId,
  responseUrl,
  showDetails = true,
  verificationMessage =
    'The displayed result was checked using the HDFC SmartGateway Order Status API. You may now return to the Twisted Toppings app.',
}) => {
  const paid = appPaymentStatus === 'PAID';
  const pending = appPaymentStatus === 'PENDING';
  const accent = paid ? '#18864b' : pending ? '#b36b00' : '#ba2e36';
  const icon = paid ? '&#10003;' : pending ? '&#8230;' : '!';
  const formattedAmount = Number.isFinite(Number(amount))
    ? `${currency} ${Number(amount).toFixed(2)}`
    : 'Not available';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex,nofollow">
    <title>${escapeHtml(title)} | Twisted Toppings</title>
    <style>
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 24px;
        color: #2a201c;
        font-family: Arial, Helvetica, sans-serif;
        background: #fff1e4;
      }
      main {
        width: min(100%, 520px);
        padding: 28px;
        border: 1px solid #f1d4bd;
        border-radius: 24px;
        background: rgba(255, 255, 255, .96);
        box-shadow: 0 18px 50px rgba(92, 50, 27, .13);
      }
      .mark {
        width: 64px;
        height: 64px;
        margin: 0 auto 16px;
        display: grid;
        place-items: center;
        border-radius: 50%;
        color: white;
        background: ${accent};
        font-size: 34px;
        font-weight: 800;
      }
      h1 { margin: 0; text-align: center; font-size: 25px; }
      .message { margin: 10px 0 22px; color: #6f615a; text-align: center; line-height: 1.5; }
      dl { margin: 0; border-top: 1px solid #eee2d9; }
      .row {
        display: grid;
        grid-template-columns: 145px minmax(0, 1fr);
        gap: 12px;
        padding: 13px 0;
        border-bottom: 1px solid #eee2d9;
      }
      dt { color: #76685f; }
      dd { margin: 0; overflow-wrap: anywhere; font-weight: 700; text-align: right; }
      .status { color: ${accent}; }
      .verified { margin: 20px 0 0; color: #76685f; font-size: 13px; line-height: 1.45; text-align: center; }
      .url { margin-top: 14px; color: #8a7a70; font-size: 11px; overflow-wrap: anywhere; text-align: center; }
      @media (max-width: 430px) {
        main { padding: 22px 18px; }
        .row { grid-template-columns: 1fr; gap: 5px; }
        dd { text-align: left; }
      }
    </style>
  </head>
  <body>
    <main>
      <div class="mark">${icon}</div>
      <h1>${escapeHtml(title)}</h1>
      <p class="message">${escapeHtml(message)}</p>
      ${showDetails ? `<dl>
        <div class="row"><dt>Order number</dt><dd>${escapeHtml(gatewayOrderId || 'Not available')}</dd></div>
        ${appOrderId ? `<div class="row"><dt>App order</dt><dd>#${escapeHtml(appOrderId)}</dd></div>` : ''}
        <div class="row"><dt>Amount</dt><dd>${escapeHtml(formattedAmount)}</dd></div>
        <div class="row"><dt>Payment status</dt><dd class="status">${escapeHtml(gatewayStatus || appPaymentStatus || 'UNKNOWN')}</dd></div>
        ${txnId ? `<div class="row"><dt>Transaction ID</dt><dd>${escapeHtml(txnId)}</dd></div>` : ''}
      </dl>` : ''}
      <p class="verified">${escapeHtml(verificationMessage)}</p>
      <p class="url">Response URL: ${escapeHtml(responseUrl)}</p>
    </main>
  </body>
</html>`;
};


const findPayment = async (pool, gatewayOrderId) => {
  const orderResult = await pool
    .request()
    .input('GatewayOrderId', sql.NVarChar(30), gatewayOrderId)
    .query(`
      SELECT TOP 1
        pt.PaymentId,
        pt.OrderId,
        'ORDER' AS PaymentKind,
        pt.GatewayOrderId,
        pt.ExpectedAmount,
        pt.Currency,
        pt.GatewayStatus,
        pt.TxnId,
        o.UserId
      FROM [TwistedToppings_app].[PaymentTransactions] pt
      INNER JOIN [TwistedToppings_app].[Orders] o
        ON o.OrderId = pt.OrderId
      WHERE pt.GatewayOrderId = @GatewayOrderId
        AND pt.Gateway = 'HDFC'
      ORDER BY pt.PaymentId DESC;
    `);

  if (orderResult.recordset[0]) {
    return orderResult.recordset[0];
  }

  try {
    const qrResult = await pool
      .request()
      .input('GatewayOrderId', sql.NVarChar(30), gatewayOrderId)
      .query(`
        SELECT TOP 1
          QRPaymentId,
          NULL AS OrderId,
          'QR' AS PaymentKind,
          GatewayOrderId,
          ExpectedAmount,
          Currency,
          GatewayStatus,
          TxnId,
          UserId
        FROM [TwistedToppings_app].[QRPaymentTransactions]
        WHERE GatewayOrderId = @GatewayOrderId
          AND Gateway = 'HDFC'
        ORDER BY QRPaymentId DESC;
      `);

    return qrResult.recordset[0] || null;
  } catch (error) {
    // QR payment support is optional until its database migration is applied.
    if (error?.number === 208) {
      return null;
    }
    throw error;
  }
};


const persistVerifiedStatus = async (
  pool,
  payment,
  hdfcStatus,
  appPaymentStatus,
) => {
  const txnId =
    hdfcStatus.txn_id ||
    hdfcStatus.txn_detail?.txn_id ||
    null;
  const rrn =
    hdfcStatus.payment_gateway_response?.rrn ||
    hdfcStatus.payment_gateway_response?.gateway_response?.rrn ||
    null;

  if (payment.PaymentKind === 'QR') {
    await pool
      .request()
      .input('QRPaymentId', sql.Int, payment.QRPaymentId)
      .input('StatusId', sql.Int, Number(hdfcStatus.status_id) || null)
      .input('GatewayStatus', sql.NVarChar(50), hdfcStatus.status || null)
      .input('TxnId', sql.NVarChar(150), txnId)
      .input('TxnUuid', sql.NVarChar(150), hdfcStatus.txn_uuid || null)
      .input(
        'PaymentMethodType',
        sql.NVarChar(50),
        hdfcStatus.payment_method_type || null,
      )
      .input(
        'PaymentMethod',
        sql.NVarChar(100),
        hdfcStatus.payment_method || null,
      )
      .input('Rrn', sql.NVarChar(100), rrn)
      .query(`
        UPDATE [TwistedToppings_app].[QRPaymentTransactions]
        SET
          StatusId = @StatusId,
          GatewayStatus = @GatewayStatus,
          TxnId = @TxnId,
          TxnUuid = @TxnUuid,
          PaymentMethodType = @PaymentMethodType,
          PaymentMethod = @PaymentMethod,
          Rrn = @Rrn,
          UpdatedAt = GETDATE()
        WHERE QRPaymentId = @QRPaymentId;
      `);
    return;
  }

  await pool
    .request()
    .input('PaymentId', sql.Int, payment.PaymentId)
    .input('OrderId', sql.Int, payment.OrderId)
    .input('StatusId', sql.Int, Number(hdfcStatus.status_id) || null)
    .input('GatewayStatus', sql.NVarChar(50), hdfcStatus.status || null)
    .input('TxnId', sql.NVarChar(150), txnId)
    .input('TxnUuid', sql.NVarChar(150), hdfcStatus.txn_uuid || null)
    .input(
      'PaymentMethodType',
      sql.NVarChar(50),
      hdfcStatus.payment_method_type || null,
    )
    .input(
      'PaymentMethod',
      sql.NVarChar(100),
      hdfcStatus.payment_method || null,
    )
    .input('Rrn', sql.NVarChar(100), rrn)
    .input('AppPaymentStatus', sql.NVarChar(20), appPaymentStatus)
    .query(`
      UPDATE [TwistedToppings_app].[PaymentTransactions]
      SET
        StatusId = @StatusId,
        GatewayStatus = @GatewayStatus,
        TxnId = @TxnId,
        TxnUuid = @TxnUuid,
        PaymentMethodType = @PaymentMethodType,
        PaymentMethod = @PaymentMethod,
        Rrn = @Rrn,
        UpdatedAt = GETDATE()
      WHERE PaymentId = @PaymentId;

      UPDATE [TwistedToppings_app].[Orders]
      SET
        PaymentStatus = CASE
          WHEN @AppPaymentStatus = 'PAID' THEN 'PAID'
          WHEN @AppPaymentStatus = 'FAILED'
               AND UPPER(ISNULL(PaymentStatus, '')) <> 'PAID'
            THEN 'FAILED'
          WHEN @AppPaymentStatus = 'PENDING'
               AND UPPER(ISNULL(PaymentStatus, '')) NOT IN ('PAID', 'FAILED')
            THEN 'PENDING'
          ELSE PaymentStatus
        END,
        PaymentVerifiedAt = CASE
          WHEN @AppPaymentStatus = 'PAID'
            THEN ISNULL(PaymentVerifiedAt, GETDATE())
          ELSE PaymentVerifiedAt
        END,
        UpdatedAt = GETDATE()
      WHERE OrderId = @OrderId;
    `);
};


const hdfcReturn = async (req, res) => {
  const gatewayOrderId = firstValue(
    req.body?.order_id,
    req.body?.orderId,
    req.query?.order_id,
    req.query?.orderId,
  ).toUpperCase();

  // Display the same exact return URL supplied to SmartGateway. The order
  // reference belongs in HDFC's request payload, never in this URL.
  const responseUrl = HDFC_CONFIG.returnUrl;

  res.set('Cache-Control', 'no-store, max-age=0');

  if (!gatewayOrderId) {
    // A bare browser visit is not a payment callback. HyperSDK may also
    // finish without navigating here; Flutter verifies its known order after
    // receiving process_result. Keep this response neutral for SDK flows.
    return res.status(200).type('html').send(renderResponsePage({
      title: 'Twisted Toppings payment return',
      message: 'No order reference was supplied to this page, so it cannot show a payment result.',
      showDetails: false,
      verificationMessage:
        'Open Twisted Toppings to view the final payment status. The app checks the order with our server after the payment screen closes.',
      responseUrl,
    }));
  }

  if (!/^[A-Z0-9]{1,20}$/.test(gatewayOrderId)) {
    return res.status(400).type('html').send(renderResponsePage({
      title: 'Invalid payment reference',
      message: 'This payment reference is not valid.',
      showDetails: false,
      verificationMessage:
        'Open Twisted Toppings to check the status of your order.',
      responseUrl,
    }));
  }

  try {
    const pool = await poolPromise;
    const payment = await findPayment(pool, gatewayOrderId);

    if (!payment) {
      return res.status(404).type('html').send(renderResponsePage({
        title: 'Payment not found',
        message: 'No Twisted Toppings payment matches this HDFC order reference.',
        gatewayOrderId,
        appPaymentStatus: 'FAILED',
        verificationMessage:
          'No matching payment was found. Open Twisted Toppings to check your order.',
        responseUrl,
      }));
    }

    const hdfcStatus = await getHdfcOrderStatus({
      gatewayOrderId,
      customerId: `TTUSER${payment.UserId}`,
    });

    const returnedOrderId = String(hdfcStatus.order_id || '').toUpperCase();
    const gatewayAmount = Number(hdfcStatus.amount);
    const expectedAmount = Number(payment.ExpectedAmount);

    if (
      returnedOrderId !== gatewayOrderId ||
      !Number.isFinite(gatewayAmount) ||
      Math.abs(gatewayAmount - expectedAmount) > 0.009
    ) {
      return res.status(409).type('html').send(renderResponsePage({
        title: 'Payment verification failed',
        message: 'The order reference or payment amount did not match our secure order record.',
        gatewayOrderId,
        amount: expectedAmount,
        currency: payment.Currency || 'INR',
        gatewayStatus: 'VERIFICATION_FAILED',
        appPaymentStatus: 'FAILED',
        verificationMessage:
          'The payment could not be verified. Open Twisted Toppings to check your order.',
        responseUrl,
      }));
    }

    const appPaymentStatus = normalizeHdfcStatus(hdfcStatus.status);
    await persistVerifiedStatus(
      pool,
      payment,
      hdfcStatus,
      appPaymentStatus,
    );
    const paid = appPaymentStatus === 'PAID';
    const pending = appPaymentStatus === 'PENDING';

    return res.status(200).type('html').send(renderResponsePage({
      title: paid
        ? 'Payment successful'
        : pending
          ? 'Payment verification pending'
          : 'Payment not completed',
      message: paid
        ? 'Your payment has been verified successfully.'
        : pending
          ? 'The bank is still confirming this payment.'
          : 'The payment was not successful. No paid order will be fulfilled.',
      appOrderId: payment.OrderId,
      gatewayOrderId,
      amount: gatewayAmount,
      currency: hdfcStatus.currency || payment.Currency || 'INR',
      gatewayStatus: hdfcStatus.status,
      appPaymentStatus,
      txnId: hdfcStatus.txn_id || hdfcStatus.txn_detail?.txn_id,
      responseUrl,
    }));
  } catch (error) {
    console.error('HDFC RETURN PAGE ERROR:', error);

    return res.status(502).type('html').send(renderResponsePage({
      title: 'Payment verification unavailable',
      message: 'We could not contact the bank. Please return to the app and check the payment again.',
      gatewayOrderId,
      gatewayStatus: 'CHECK_REQUIRED',
      appPaymentStatus: 'PENDING',
      verificationMessage:
        'The bank status is temporarily unavailable. Open Twisted Toppings to check your order again.',
      responseUrl,
    }));
  }
};


module.exports = {
  hdfcReturn,
};
