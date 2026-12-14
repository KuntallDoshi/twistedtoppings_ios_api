const crypto = require('crypto');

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

const {
  getQrSchemaCapabilities,
} = require('../../utils/qrSchemaCapabilities');


const TABLES = {
  payments:
    '[TwistedToppings_app].[QRPaymentTransactions]',
  schemes:
    '[TwistedToppings_app].[QRSchemes]',
  users:
    '[TwistedToppings_app].[Users]',
  vouchers:
    '[TwistedToppings_app].[UserVouchers]',
};


const parsePositiveInt = (value) => {
  const parsed = Number.parseInt(value, 10);

  return Number.isInteger(parsed) && parsed > 0
    ? parsed
    : null;
};


const cleanRequestId = (value) => {
  if (typeof value !== 'string') {
    return null;
  }

  const requestId = value.trim();

  if (
    !requestId ||
    requestId.length > 120 ||
    !/^[A-Za-z0-9_-]+$/.test(requestId)
  ) {
    return null;
  }

  return requestId;
};


const createVoucherCode = () =>
  `TT-${crypto.randomBytes(10)
    .toString('hex')
    .toUpperCase()}`;


const ensureQrPaymentSchema = async (pool) => {
  const result = await pool.request().query(`
    SELECT
      CASE
        WHEN OBJECT_ID(
          N'[TwistedToppings_app].[QRPaymentTransactions]',
          N'U'
        ) IS NULL THEN 0
        ELSE 1
      END AS IsReady;
  `);

  return Boolean(result.recordset[0]?.IsReady);
};


const buildVoucherSelect = () => `
  SELECT
    v.VoucherId,
    v.VoucherCode,
    v.IsRedeemed,
    v.RedeemedAt,
    v.CreatedAt AS PurchasedAt,
    s.SchemeId,
    s.Title AS SchemeTitle,
    s.Price,
    s.OfferDetails,
    s.BannerUrl
  FROM ${TABLES.vouchers} v
  INNER JOIN ${TABLES.schemes} s
    ON s.SchemeId = v.SchemeId
`;


const getVoucherForPayment = async (
  pool,
  purchaseRequestId,
  userId
) => {
  const result = await pool.request()
    .input(
      'PurchaseRequestId',
      sql.NVarChar(120),
      purchaseRequestId
    )
    .input('UserId', sql.Int, userId)
    .query(`
      ${buildVoucherSelect()}
      WHERE
        v.PurchaseRequestId = @PurchaseRequestId
        AND v.UserId = @UserId;
    `);

  return result.recordset[0] || null;
};


const createPaidVoucher = async (pool, payment) => {
  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin(
      sql.ISOLATION_LEVEL.SERIALIZABLE
    );

    const lockedPaymentResult =
      await new sql.Request(transaction)
        .input(
          'QRPaymentId',
          sql.Int,
          payment.QRPaymentId
        )
        .query(`
          SELECT TOP 1
            QRPaymentId,
            PurchaseRequestId,
            UserId,
            SchemeId,
            VoucherId,
            GatewayStatus
          FROM ${TABLES.payments}
            WITH (UPDLOCK, HOLDLOCK)
          WHERE QRPaymentId = @QRPaymentId;
        `);

    const lockedPayment =
      lockedPaymentResult.recordset[0];

    if (!lockedPayment) {
      throw new Error(
        'QR payment transaction no longer exists.'
      );
    }

    if (
      String(lockedPayment.GatewayStatus || '')
        .trim()
        .toUpperCase() !== 'CHARGED'
    ) {
      throw new Error(
        'QR voucher cannot be created before verified payment.'
      );
    }

    const existingVoucher =
      await new sql.Request(transaction)
        .input(
          'PurchaseRequestId',
          sql.NVarChar(120),
          lockedPayment.PurchaseRequestId
        )
        .input(
          'UserId',
          sql.Int,
          lockedPayment.UserId
        )
        .query(`
          ${buildVoucherSelect()}
          WHERE
            v.PurchaseRequestId = @PurchaseRequestId
            AND v.UserId = @UserId;
        `);

    let voucher = existingVoucher.recordset[0];

    if (!voucher) {
      let insertedVoucher;

      for (
        let attempt = 0;
        attempt < 3;
        attempt += 1
      ) {
        try {
          const insertResult =
            await new sql.Request(transaction)
              .input(
                'SchemeId',
                sql.Int,
                lockedPayment.SchemeId
              )
              .input(
                'UserId',
                sql.Int,
                lockedPayment.UserId
              )
              .input(
                'VoucherCode',
                sql.NVarChar(100),
                createVoucherCode()
              )
              .input(
                'PurchaseRequestId',
                sql.NVarChar(120),
                lockedPayment.PurchaseRequestId
              )
              .query(`
                INSERT INTO ${TABLES.vouchers}
                (
                  SchemeId,
                  UserId,
                  VoucherCode,
                  IsRedeemed,
                  RedeemedAt,
                  PurchaseRequestId,
                  CreatedAt
                )
                OUTPUT INSERTED.VoucherId
                VALUES
                (
                  @SchemeId,
                  @UserId,
                  @VoucherCode,
                  0,
                  NULL,
                  @PurchaseRequestId,
                  GETDATE()
                );
              `);

          insertedVoucher =
            insertResult.recordset[0];

          break;
        } catch (error) {
          const duplicate =
            error.number === 2601 ||
            error.number === 2627;

          if (!duplicate || attempt === 2) {
            throw error;
          }
        }
      }

      if (!insertedVoucher) {
        throw new Error(
          'Could not generate QR voucher.'
        );
      }

      const createdVoucher =
        await new sql.Request(transaction)
          .input(
            'VoucherId',
            sql.Int,
            insertedVoucher.VoucherId
          )
          .query(`
            ${buildVoucherSelect()}
            WHERE v.VoucherId = @VoucherId;
          `);

      voucher = createdVoucher.recordset[0];
    }

    await new sql.Request(transaction)
      .input(
        'QRPaymentId',
        sql.Int,
        lockedPayment.QRPaymentId
      )
      .input(
        'VoucherId',
        sql.Int,
        voucher.VoucherId
      )
      .query(`
        UPDATE ${TABLES.payments}
        SET
          VoucherId = @VoucherId,
          UpdatedAt = GETDATE()
        WHERE QRPaymentId = @QRPaymentId;
      `);

    await transaction.commit();

    return voucher;
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (_) {
      // Preserve the original error.
    }

    throw error;
  }
};


const initiateQrHdfcPayment = async (req, res) => {
  try {
    const schemeId =
      parsePositiveInt(req.body.schemeId);

    const userId =
      parsePositiveInt(req.body.userId);

    const purchaseRequestId =
      cleanRequestId(req.body.requestId);

    if (!schemeId || !userId || !purchaseRequestId) {
      return res.status(400).json({
        success: false,
        message:
          'Valid schemeId, userId and requestId are required.',
      });
    }

    const pool = await poolPromise;

    if (!await ensureQrPaymentSchema(pool)) {
      return res.status(503).json({
        success: false,
        migrationRequired: true,
        message:
          'Run database/2026_09_07_qr_hdfc_payments.sql before accepting QR payments.',
      });
    }

    const capabilities =
      await getQrSchemaCapabilities(pool);

    if (
      !capabilities.hasPurchaseRequestId ||
      !capabilities.hasVoucherCreatedAt
    ) {
      return res.status(503).json({
        success: false,
        migrationRequired: true,
        message:
          'The QR voucher schema migration is required before accepting payments.',
      });
    }

    const existing = await pool.request()
      .input(
        'PurchaseRequestId',
        sql.NVarChar(120),
        purchaseRequestId
      )
      .query(`
        SELECT TOP 1
          QRPaymentId,
          GatewayStatus
        FROM ${TABLES.payments}
        WHERE PurchaseRequestId = @PurchaseRequestId;
      `);

    if (existing.recordset.length > 0) {
      return res.status(409).json({
        success: false,
        paymentExists: true,
        message:
          'This QR payment attempt already exists. Check its payment status.',
      });
    }

    const purchase = await pool.request()
      .input('SchemeId', sql.Int, schemeId)
      .input('UserId', sql.Int, userId)
      .query(`
        SELECT TOP 1
          s.SchemeId,
          s.Title,
          s.Price,
          s.IsActive,
          u.UserId,
          u.Name,
          u.MobileNo
        FROM ${TABLES.schemes} s
        CROSS JOIN ${TABLES.users} u
        WHERE
          s.SchemeId = @SchemeId
          AND u.UserId = @UserId;
      `);

    const row = purchase.recordset[0];

    if (!row) {
      return res.status(404).json({
        success: false,
        message:
          'QR scheme or customer account was not found.',
      });
    }

    if (!row.IsActive) {
      return res.status(409).json({
        success: false,
        message:
          'This QR scheme is no longer available.',
      });
    }

    const expectedAmount = Number(row.Price);

    if (
      !Number.isFinite(expectedAmount) ||
      expectedAmount <= 0
    ) {
      return res.status(409).json({
        success: false,
        message:
          'The QR scheme price is invalid.',
      });
    }

    const gatewayOrderId =
      createGatewayOrderId();

    const insert = await pool.request()
      .input(
        'PurchaseRequestId',
        sql.NVarChar(120),
        purchaseRequestId
      )
      .input('UserId', sql.Int, userId)
      .input('SchemeId', sql.Int, schemeId)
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
        INSERT INTO ${TABLES.payments}
        (
          PurchaseRequestId,
          UserId,
          SchemeId,
          Gateway,
          GatewayOrderId,
          ExpectedAmount,
          Currency,
          GatewayStatus
        )
        OUTPUT INSERTED.QRPaymentId
        VALUES
        (
          @PurchaseRequestId,
          @UserId,
          @SchemeId,
          'HDFC',
          @GatewayOrderId,
          @ExpectedAmount,
          'INR',
          'NEW'
        );
      `);

    const qrPaymentId =
      insert.recordset[0].QRPaymentId;

    try {
      const hdfcResponse =
        await createHdfcSession({
          gatewayOrderId,
          amount: expectedAmount,
          customerId: `TTUSER${userId}`,
          customerName: row.Name,
          customerPhone: row.MobileNo,
          description:
            `Twisted Toppings QR - ${row.Title}`
              .slice(0, 120),
        });

      if (!hdfcResponse.sdk_payload) {
        throw new Error(
          'HDFC session response did not contain sdk_payload.'
        );
      }

      return res.status(200).json({
        success: true,
        message:
          'QR payment session created.',
        data: {
          qrPaymentId,
          purchaseRequestId,
          schemeId,
          gatewayOrderId,
          amount: expectedAmount,
          currency: 'INR',
          sdkPayload:
            hdfcResponse.sdk_payload,
        },
      });
    } catch (error) {
      await pool.request()
        .input(
          'QRPaymentId',
          sql.Int,
          qrPaymentId
        )
        .query(`
          UPDATE ${TABLES.payments}
          SET
            GatewayStatus = 'SESSION_FAILED',
            UpdatedAt = GETDATE()
          WHERE QRPaymentId = @QRPaymentId;
        `);

      throw error;
    }
  } catch (error) {
    console.error(
      'INITIATE QR HDFC PAYMENT ERROR:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        error.message ||
        'Could not initiate QR payment.',
    });
  }
};


const checkQrHdfcPaymentStatus = async (
  req,
  res
) => {
  try {
    const purchaseRequestId =
      cleanRequestId(req.params.purchaseRequestId);

    const userId =
      parsePositiveInt(req.query.userId);

    if (!purchaseRequestId || !userId) {
      return res.status(400).json({
        success: false,
        message:
          'Valid purchaseRequestId and userId are required.',
      });
    }

    const pool = await poolPromise;

    if (!await ensureQrPaymentSchema(pool)) {
      return res.status(503).json({
        success: false,
        migrationRequired: true,
        message:
          'QR payment database migration is required.',
      });
    }

    const result = await pool.request()
      .input(
        'PurchaseRequestId',
        sql.NVarChar(120),
        purchaseRequestId
      )
      .input('UserId', sql.Int, userId)
      .query(`
        SELECT TOP 1 *
        FROM ${TABLES.payments}
        WHERE
          PurchaseRequestId = @PurchaseRequestId
          AND UserId = @UserId
          AND Gateway = 'HDFC';
      `);

    const payment = result.recordset[0];

    if (!payment) {
      return res.status(404).json({
        success: false,
        message:
          'QR payment transaction was not found.',
      });
    }

    if (
      String(payment.GatewayStatus || '')
        .trim()
        .toUpperCase() === 'CHARGED' &&
      payment.VoucherId
    ) {
      const voucher = await getVoucherForPayment(
        pool,
        purchaseRequestId,
        userId
      );

      return res.status(200).json({
        success: true,
        data: {
          purchaseRequestId,
          paymentStatus: 'PAID',
          gatewayStatus: 'CHARGED',
          voucher,
          message:
            'Payment was verified and the QR voucher is ready.',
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

    if (
      String(hdfcStatus.order_id) !==
      String(payment.GatewayOrderId)
    ) {
      return res.status(409).json({
        success: false,
        message:
          'QR payment order verification failed.',
      });
    }

    const gatewayAmount =
      Number(hdfcStatus.amount);

    const expectedAmount =
      Number(payment.ExpectedAmount);

    if (
      !Number.isFinite(gatewayAmount) ||
      Math.abs(
        gatewayAmount - expectedAmount
      ) > 0.009
    ) {
      return res.status(409).json({
        success: false,
        message:
          'QR payment amount verification failed.',
      });
    }

    const paymentStatus =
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

    await pool.request()
      .input(
        'QRPaymentId',
        sql.Int,
        payment.QRPaymentId
      )
      .input(
        'StatusId',
        sql.Int,
        Number(hdfcStatus.status_id || 0) || null
      )
      .input(
        'GatewayStatus',
        sql.NVarChar(50),
        String(hdfcStatus.status || '')
      )
      .input('TxnId', sql.NVarChar(150), txnId)
      .input(
        'TxnUuid',
        sql.NVarChar(150),
        hdfcStatus.txn_uuid || null
      )
      .input(
        'PaymentMethodType',
        sql.NVarChar(50),
        hdfcStatus.payment_method_type || null
      )
      .input(
        'PaymentMethod',
        sql.NVarChar(100),
        hdfcStatus.payment_method || null
      )
      .input(
        'GatewayReferenceId',
        sql.NVarChar(200),
        hdfcStatus.gateway_reference_id || null
      )
      .input('Rrn', sql.NVarChar(100), rrn)
      .input(
        'BankErrorCode',
        sql.NVarChar(100),
        hdfcStatus.bank_error_code || null
      )
      .input(
        'BankErrorMessage',
        sql.NVarChar(500),
        hdfcStatus.bank_error_message || null
      )
      .query(`
        UPDATE ${TABLES.payments}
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
        WHERE QRPaymentId = @QRPaymentId;
      `);

    let voucher = null;

    if (paymentStatus === 'PAID') {
      voucher = await createPaidVoucher(
        pool,
        {
          ...payment,
          GatewayStatus: hdfcStatus.status,
        }
      );
    }

    return res.status(200).json({
      success: true,
      data: {
        purchaseRequestId,
        schemeId: payment.SchemeId,
        gatewayOrderId:
          payment.GatewayOrderId,
        paymentStatus,
        gatewayStatus:
          hdfcStatus.status,
        statusId:
          hdfcStatus.status_id,
        txnId,
        amount: gatewayAmount,
        rrn,
        voucher,
        message:
          paymentStatus === 'PAID'
            ? 'Payment verified. Your QR voucher is ready.'
            : hdfcStatus.resp_message ||
              hdfcStatus.bank_error_message ||
              null,
      },
    });
  } catch (error) {
    console.error(
      'CHECK QR HDFC STATUS ERROR:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        'Could not verify QR payment status.',
    });
  }
};


module.exports = {
  initiateQrHdfcPayment,
  checkQrHdfcPaymentStatus,
};
