const {
  poolPromise,
  sql,
} = require('../../config/db');

const {
  createGatewayOrderId,
  createHdfcSession,
  getHdfcOrderStatus,
} = require('../../services/hdfcPaymentService');

const {
  normalizeHdfcStatus,
} = require('../../utils/hdfcPaymentStatus');


// ============================================================
// POST /api/v1/app/payments/hdfc/initiate
//
// body:
// {
//   "orderId": 123
// }
// ============================================================

const initiateHdfcPayment = async (
  req,
  res
) => {
  try {
    const orderId =
      Number(req.body.orderId);
    const userId =
      Number(req.body.userId);

    if (
      !Number.isInteger(orderId) ||
      orderId <= 0 ||
      !Number.isInteger(userId) ||
      userId <= 0
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Valid orderId and userId are required.',
      });
    }


    const pool =
      await poolPromise;


    // --------------------------------------------------------
    // IMPORTANT:
    // NEVER TAKE PAYMENT AMOUNT FROM FLUTTER.
    // Read it from your DB.
    // --------------------------------------------------------

    const orderResult =
      await pool
        .request()

        .input(
          'OrderId',
          sql.Int,
          orderId
        )

        .input(
          'UserId',
          sql.Int,
          userId
        )

        .query(`
          SELECT TOP 1

            o.OrderId,
            o.UserId,
            o.TotalAmount,

            u.Name,
            u.MobileNo

          FROM
            [TwistedToppings_app].[Orders] o

          INNER JOIN
            [TwistedToppings_app].[Users] u
          ON
            u.UserId = o.UserId

          WHERE
            o.OrderId = @OrderId
            AND o.UserId = @UserId;
        `);


    const order =
      orderResult.recordset[0];


    if (!order) {
      return res.status(404).json({
        success: false,
        message:
          'Order not found.',
      });
    }


    const expectedAmount =
      Number(order.TotalAmount);


    if (
      !Number.isFinite(expectedAmount) ||
      expectedAmount <= 0
    ) {
      return res.status(409).json({
        success: false,
        message:
          'Order amount is invalid.',
      });
    }


    // --------------------------------------------------------
    // Check existing payment
    // --------------------------------------------------------

    const existingResult =
      await pool
        .request()

        .input(
          'OrderId',
          sql.Int,
          orderId
        )

        .query(`
          SELECT TOP 1
            *
          FROM
            [TwistedToppings_app].[PaymentTransactions]

          WHERE
            OrderId = @OrderId
            AND Gateway = 'HDFC'
            AND GatewayStatus NOT IN (
              'JUSPAY_DECLINED',
              'AUTHENTICATION_FAILED',
              'AUTHORIZATION_FAILED'
            )

          ORDER BY
            PaymentId DESC;
        `);


    const existing =
      existingResult.recordset[0];


    if (
      existing &&
      String(existing.GatewayStatus)
        .toUpperCase() ===
        'CHARGED'
    ) {
      return res.status(409).json({
        success: false,
        message:
          'This order is already paid.',
      });
    }


    const gatewayOrderId =
      createGatewayOrderId();


    // --------------------------------------------------------
    // Create transaction locally FIRST
    // --------------------------------------------------------

    await pool
      .request()

      .input(
        'OrderId',
        sql.Int,
        orderId
      )

      .input(
        'GatewayOrderId',
        sql.NVarChar(30),
        gatewayOrderId
      )

      .input(
        'ExpectedAmount',
        sql.Decimal(18, 2),
        expectedAmount
      )

      .query(`
        UPDATE
          [TwistedToppings_app].[PaymentTransactions]
        SET
          GatewayStatus = 'CANCELLED_REPLACED',
          UpdatedAt = GETDATE()
        WHERE
          OrderId = @OrderId
          AND Gateway = 'HDFC'
          AND UPPER(ISNULL(GatewayStatus, '')) IN (
            'NEW',
            'STARTED',
            'PENDING_VBV',
            'AUTHORIZING'
          );

        INSERT INTO
          [TwistedToppings_app].[PaymentTransactions]
        (
          OrderId,
          Gateway,
          GatewayOrderId,
          ExpectedAmount,
          Currency,
          GatewayStatus
        )
        VALUES
        (
          @OrderId,
          'HDFC',
          @GatewayOrderId,
          @ExpectedAmount,
          'INR',
          'NEW'
        );


        UPDATE
          [TwistedToppings_app].[Orders]

        SET
          PaymentMethod = 'HDFC',
          PaymentStatus = 'PENDING'

        WHERE
          OrderId = @OrderId;
      `);


    // --------------------------------------------------------
    // Create HDFC Session
    // --------------------------------------------------------

    const hdfcResponse =
      await createHdfcSession({
        gatewayOrderId,

        amount:
          expectedAmount,

        customerId:
          `TTUSER${order.UserId}`,

        customerName:
          order.Name,

        customerPhone:
          order.MobileNo,
      });


    const sdkPayload =
      hdfcResponse.sdk_payload;


    if (!sdkPayload) {
      throw new Error(
        'HDFC session response did not contain sdk_payload.'
      );
    }


    return res.status(200).json({
      success: true,

      message:
        'Payment session created.',

      data: {
        orderId,

        gatewayOrderId,

        amount:
          expectedAmount,

        currency:
          'INR',

        sdkPayload,
      },
    });
  } catch (error) {
    console.error(
      'INITIATE HDFC PAYMENT ERROR:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        error.message ||
        'Could not initiate payment.',
    });
  }
};


// ============================================================
// POST /api/v1/app/payments/hdfc/:orderId/cancel
// Keep an audit record, but do not expose this unpaid checkout as an order.
// ============================================================

const cancelHdfcPayment = async (
  req,
  res
) => {
  try {
    const orderId = Number(req.params.orderId);
    const userId = Number(req.body?.userId);

    if (
      !Number.isInteger(orderId) ||
      orderId <= 0 ||
      !Number.isInteger(userId) ||
      userId <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: 'Valid orderId and userId are required.',
      });
    }

    const pool = await poolPromise;
    const paymentResult = await pool.request()
      .input('OrderId', sql.Int, orderId)
      .input('UserId', sql.Int, userId)
      .query(`
        SELECT TOP 1
          pt.PaymentId,
          pt.GatewayOrderId,
          pt.ExpectedAmount,
          o.UserId
        FROM [TwistedToppings_app].[PaymentTransactions] pt
        INNER JOIN [TwistedToppings_app].[Orders] o
          ON o.OrderId = pt.OrderId
        WHERE pt.OrderId = @OrderId
          AND o.UserId = @UserId
          AND pt.Gateway = 'HDFC'
        ORDER BY pt.PaymentId DESC;
      `);

    const payment = paymentResult.recordset[0];

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: 'Payment transaction not found.',
      });
    }

    // A client-side Back/cancel callback is never authoritative. Ask HDFC
    // before changing local state so a delayed CHARGED response cannot be
    // overwritten with CANCELLED_BY_USER.
    const hdfcStatus = await getHdfcOrderStatus({
      gatewayOrderId: payment.GatewayOrderId,
      customerId: `TTUSER${payment.UserId}`,
    });
    const gatewayAmount = Number(hdfcStatus.amount);
    const expectedAmount = Number(payment.ExpectedAmount);

    if (
      String(hdfcStatus.order_id) !== String(payment.GatewayOrderId) ||
      !Number.isFinite(gatewayAmount) ||
      Math.abs(gatewayAmount - expectedAmount) > 0.009
    ) {
      return res.status(409).json({
        success: false,
        message: 'Payment cancellation verification failed.',
      });
    }

    const verifiedStatus = normalizeHdfcStatus(hdfcStatus.status);
    const txnId =
      hdfcStatus.txn_id ||
      hdfcStatus.txn_detail?.txn_id ||
      null;

    if (verifiedStatus === 'PAID') {
      await pool.request()
        .input('PaymentId', sql.Int, payment.PaymentId)
        .input('OrderId', sql.Int, orderId)
        .input('StatusId', sql.Int, Number(hdfcStatus.status_id) || null)
        .input('GatewayStatus', sql.NVarChar(50), hdfcStatus.status)
        .input('TxnId', sql.NVarChar(150), txnId)
        .query(`
          UPDATE [TwistedToppings_app].[PaymentTransactions]
          SET
            StatusId = @StatusId,
            GatewayStatus = @GatewayStatus,
            TxnId = @TxnId,
            UpdatedAt = GETDATE()
          WHERE PaymentId = @PaymentId;

          UPDATE [TwistedToppings_app].[Orders]
          SET
            PaymentStatus = 'PAID',
            PaymentVerifiedAt = ISNULL(PaymentVerifiedAt, GETDATE()),
            UpdatedAt = GETDATE()
          WHERE OrderId = @OrderId;
        `);

      return res.status(200).json({
        success: true,
        message: 'Payment was completed and cannot be cancelled.',
        data: {
          orderId,
          gatewayOrderId: payment.GatewayOrderId,
          paymentStatus: 'PAID',
          gatewayStatus: hdfcStatus.status,
          amount: gatewayAmount,
          txnId,
        },
      });
    }

    if (verifiedStatus === 'PENDING') {
      return res.status(200).json({
        success: true,
        pending: true,
        message:
          'HDFC is still confirming this payment. It was not cancelled.',
        data: {
          orderId,
          gatewayOrderId: payment.GatewayOrderId,
          paymentStatus: 'PENDING',
          gatewayStatus: hdfcStatus.status,
          amount: gatewayAmount,
        },
      });
    }

    const result = await pool.request()
      .input('OrderId', sql.Int, orderId)
      .input('UserId', sql.Int, userId)
      .query(`
        UPDATE pt
        SET
          pt.GatewayStatus = 'CANCELLED_BY_USER',
          pt.UpdatedAt = GETDATE()
        FROM [TwistedToppings_app].[PaymentTransactions] pt
        INNER JOIN [TwistedToppings_app].[Orders] o
          ON o.OrderId = pt.OrderId
        WHERE pt.OrderId = @OrderId
          AND o.UserId = @UserId
          AND pt.Gateway = 'HDFC'
          AND UPPER(ISNULL(pt.GatewayStatus, '')) <> 'CHARGED';

        UPDATE [TwistedToppings_app].[Orders]
        SET
          PaymentStatus = 'CANCELLED',
          UpdatedAt = GETDATE()
        OUTPUT INSERTED.OrderId
        WHERE OrderId = @OrderId
          AND UserId = @UserId
          AND UPPER(ISNULL(PaymentStatus, '')) <> 'PAID';
      `);

    if (result.recordset.length === 0) {
      return res.status(409).json({
        success: false,
        message: 'Paid orders cannot be cancelled from the payment screen.',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Payment checkout cancelled. The order was not placed.',
      data: { orderId, paymentStatus: 'CANCELLED' },
    });
  } catch (error) {
    console.error('CANCEL HDFC PAYMENT ERROR:', error);
    return res.status(500).json({
      success: false,
      message: 'Could not cancel payment checkout.',
    });
  }
};


// ============================================================
// GET /api/v1/app/payments/hdfc/:orderId/status
// ============================================================

const checkHdfcPaymentStatus = async (
  req,
  res
) => {
  res.set('Cache-Control', 'no-store, max-age=0');

  try {
    const orderId =
      Number(req.params.orderId);
    const userId =
      Number(req.query.userId);

    if (
      !Number.isInteger(orderId) ||
      orderId <= 0 ||
      !Number.isInteger(userId) ||
      userId <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: 'Valid orderId and userId are required.',
      });
    }

    const pool =
      await poolPromise;


    const result =
      await pool
        .request()

        .input(
          'OrderId',
          sql.Int,
          orderId
        )

        .input(
          'UserId',
          sql.Int,
          userId
        )

        .query(`
          SELECT TOP 1

            pt.*,
            o.UserId,
            o.PaymentStatus AS OrderPaymentStatus,
            o.PaymentVerifiedAt

          FROM
            [TwistedToppings_app].[PaymentTransactions] pt

          INNER JOIN
            [TwistedToppings_app].[Orders] o
          ON
            o.OrderId = pt.OrderId

          WHERE
            pt.OrderId = @OrderId
            AND o.UserId = @UserId
            AND pt.Gateway = 'HDFC'

          ORDER BY
            CASE
              WHEN UPPER(ISNULL(pt.GatewayStatus, '')) = 'CHARGED' THEN 0
              ELSE 1
            END,
            pt.PaymentId DESC;
        `);


    const payment =
      result.recordset[0];


    if (!payment) {
      return res.status(404).json({
        success: false,
        message:
          'Payment transaction not found.',
      });
    }

    // The public HDFC return URL may complete server-to-server verification a
    // fraction before the SDK callback reaches Flutter. Once our database has
    // a verified CHARGED/PAID result, it is authoritative and must never be
    // replaced in the app by a stale gateway response.
    const locallyVerifiedPaid =
      String(payment.OrderPaymentStatus || '').trim().toUpperCase() === 'PAID' ||
      String(payment.GatewayStatus || '').trim().toUpperCase() === 'CHARGED';

    if (locallyVerifiedPaid) {
      return res.status(200).json({
        success: true,
        data: {
          orderId,
          orderNumber: payment.GatewayOrderId,
          gatewayOrderId: payment.GatewayOrderId,
          paymentStatus: 'PAID',
          gatewayStatus: 'CHARGED',
          statusId: payment.StatusId,
          txnId: payment.TxnId,
          paymentMethodType: payment.PaymentMethodType,
          paymentMethod: payment.PaymentMethod,
          amount: Number(payment.ExpectedAmount),
          currency: payment.Currency || 'INR',
          rrn: payment.Rrn,
          verifiedAt: payment.PaymentVerifiedAt || payment.UpdatedAt || null,
          verificationSource:
            'DATABASE_PREVIOUSLY_VERIFIED_BY_HDFC_STATUS_API',
          message: 'Payment verified successfully.',
        },
      });
    }


    const hdfcStatus =
      await getHdfcOrderStatus({
        gatewayOrderId:
          payment.GatewayOrderId,

        customerId:
          `TTUSER${payment.UserId}`,
      });


    // --------------------------------------------------------
    // CRITICAL SECURITY CHECK #1
    // ORDER ID
    // --------------------------------------------------------

    if (
      String(hdfcStatus.order_id) !==
      String(payment.GatewayOrderId)
    ) {
      console.error(
        'HDFC ORDER ID MISMATCH'
      );

      return res.status(409).json({
        success: false,
        message:
          'Payment verification failed.',
      });
    }


    // --------------------------------------------------------
    // CRITICAL SECURITY CHECK #2
    // AMOUNT
    // --------------------------------------------------------

    const gatewayAmount =
      Number(hdfcStatus.amount);

    const expectedAmount =
      Number(payment.ExpectedAmount);


    if (
      !Number.isFinite(gatewayAmount) ||
      Math.abs(
        gatewayAmount -
        expectedAmount
      ) > 0.009
    ) {
      console.error(
        'HDFC AMOUNT MISMATCH:',
        {
          gatewayAmount,
          expectedAmount,
        }
      );

      return res.status(409).json({
        success: false,
        message:
          'Payment amount verification failed.',
      });
    }


    const appPaymentStatus =
      normalizeHdfcStatus(
        hdfcStatus.status
      );


    const txnId =
      hdfcStatus.txn_id ||
      hdfcStatus.txn_detail?.txn_id ||
      null;


    const rrn =
      hdfcStatus
        .payment_gateway_response
        ?.rrn ||
      null;


    // --------------------------------------------------------
    // UPDATE PAYMENT
    // --------------------------------------------------------

    await pool
      .request()

      .input(
        'PaymentId',
        sql.Int,
        payment.PaymentId
      )

      .input(
        'StatusId',
        sql.Int,
        Number(
          hdfcStatus.status_id || 0
        ) || null
      )

      .input(
        'GatewayStatus',
        sql.NVarChar(50),
        String(
          hdfcStatus.status || ''
        )
      )

      .input(
        'TxnId',
        sql.NVarChar(150),
        txnId
      )

      .input(
        'TxnUuid',
        sql.NVarChar(150),
        hdfcStatus.txn_uuid || null
      )

      .input(
        'PaymentMethodType',
        sql.NVarChar(50),
        hdfcStatus
          .payment_method_type ||
        null
      )

      .input(
        'PaymentMethod',
        sql.NVarChar(100),
        hdfcStatus.payment_method ||
        null
      )

      .input(
        'GatewayReferenceId',
        sql.NVarChar(200),
        hdfcStatus
          .gateway_reference_id ||
        null
      )

      .input(
        'Rrn',
        sql.NVarChar(100),
        rrn
      )

      .input(
        'BankErrorCode',
        sql.NVarChar(100),
        hdfcStatus.bank_error_code ||
        null
      )

      .input(
        'BankErrorMessage',
        sql.NVarChar(500),
        hdfcStatus
          .bank_error_message ||
        null
      )

      .query(`
        UPDATE
          [TwistedToppings_app].[PaymentTransactions]

        SET
          StatusId = @StatusId,
          GatewayStatus = @GatewayStatus,
          TxnId = @TxnId,
          TxnUuid = @TxnUuid,
          PaymentMethodType = @PaymentMethodType,
          PaymentMethod = @PaymentMethod,
          GatewayReferenceId = @GatewayReferenceId,
          Rrn = @Rrn,
          BankErrorCode = @BankErrorCode,
          BankErrorMessage = @BankErrorMessage,
          UpdatedAt = GETDATE()

        WHERE
          PaymentId = @PaymentId;
      `);


    // --------------------------------------------------------
    // ONLY HDFC CHARGED => PAID
    // --------------------------------------------------------

    if (
      appPaymentStatus ===
      'PAID'
    ) {
      await pool
        .request()

        .input(
          'OrderId',
          sql.Int,
          orderId
        )

        .query(`
          UPDATE
            [TwistedToppings_app].[Orders]

          SET
            PaymentStatus = 'PAID',
            PaymentVerifiedAt =
              ISNULL(
                PaymentVerifiedAt,
                GETDATE()
              )

          WHERE
            OrderId = @OrderId
            AND ISNULL(
              PaymentStatus,
              ''
            ) <> 'PAID';
        `);
    }


    if (
      appPaymentStatus ===
      'FAILED'
    ) {
      await pool
        .request()

        .input(
          'OrderId',
          sql.Int,
          orderId
        )

        .query(`
          UPDATE
            [TwistedToppings_app].[Orders]

          SET
            PaymentStatus = 'FAILED'

          WHERE
            OrderId = @OrderId
            AND ISNULL(
              PaymentStatus,
              ''
            ) <> 'PAID';
        `);
    }


    return res.status(200).json({
      success: true,

      data: {
        orderId,

        orderNumber:
          payment.GatewayOrderId,

        gatewayOrderId:
          payment.GatewayOrderId,

        paymentStatus:
          appPaymentStatus,

        gatewayStatus:
          hdfcStatus.status,

        statusId:
          hdfcStatus.status_id,

        txnId,

        paymentMethodType:
          hdfcStatus
            .payment_method_type,

        paymentMethod:
          hdfcStatus
            .payment_method,

        amount:
          gatewayAmount,

        currency:
          hdfcStatus.currency ||
          payment.Currency ||
          'INR',

        rrn,

        verificationSource:
          'HDFC_ORDER_STATUS_API',

        message:
          appPaymentStatus === 'PAID'
            ? 'Payment verified successfully.'
            : hdfcStatus.resp_message ||
          hdfcStatus
            .bank_error_message ||
          null,
      },
    });
  } catch (error) {
    console.error(
      'CHECK HDFC STATUS ERROR:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        'Could not verify payment status.',
    });
  }
};


module.exports = {
  initiateHdfcPayment,
  cancelHdfcPayment,
  checkHdfcPaymentStatus,
};
