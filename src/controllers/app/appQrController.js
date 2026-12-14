const crypto = require('crypto');
const {
  poolPromise,
  sql,
} = require('../../config/db');
const {
  getQrSchemaCapabilities,
} = require('../../utils/qrSchemaCapabilities');

const TABLES = {
  schemes: '[TwistedToppings_app].[QRSchemes]',
  users: '[TwistedToppings_app].[Users]',
  vouchers: '[TwistedToppings_app].[UserVouchers]',
};

const parsePositiveInt = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const cleanRequestId = (value) => {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > 120) return null;
  return text;
};

const createVoucherCode = () => {
  const random = crypto.randomBytes(10).toString('hex').toUpperCase();
  return `TT-${random}`;
};

const buildVoucherSelect = ({
  hasSchemeBannerUrl,
  hasVoucherCreatedAt,
}) => `
  SELECT
    v.VoucherId,
    v.VoucherCode,
    v.IsRedeemed,
    v.RedeemedAt,
    ${
      hasVoucherCreatedAt
        ? 'v.CreatedAt AS PurchasedAt'
        : 'CAST(NULL AS DATETIME2) AS PurchasedAt'
    },
    s.SchemeId,
    s.Title AS SchemeTitle,
    s.Price,
    s.OfferDetails,
    ${
      hasSchemeBannerUrl
        ? 's.BannerUrl'
        : 'CAST(NULL AS NVARCHAR(500)) AS BannerUrl'
    }
  FROM ${TABLES.vouchers} v
  INNER JOIN ${TABLES.schemes} s
    ON s.SchemeId = v.SchemeId
`;

const ensurePurchaseSchema = async (pool) => {
  const capabilities = await getQrSchemaCapabilities(pool);

  if (
    !capabilities.hasPurchaseRequestId ||
    !capabilities.hasVoucherCreatedAt
  ) {
    return {
      ready: false,
      capabilities,
      message:
        'QR purchase database migration is required. Run backend/database/2026_08_19_qr_schema_fix.sql first.',
    };
  }

  return {
    ready: true,
    capabilities,
  };
};

const purchaseVoucher = async (req, res) => {
  // Voucher creation is now finalized exclusively by
  // appQrPaymentController after server-to-server HDFC verification. Keep the
  // old route closed so a client cannot bypass payment by calling it directly.
  return res.status(402).json({
    success: false,
    paymentRequired: true,
    message:
      'HDFC SmartGateway payment is required before creating a QR voucher.',
  });

  /* c8 ignore start -- legacy implementation retained for migration history */
  const schemeId = parsePositiveInt(req.body.schemeId);
  const userId = parsePositiveInt(req.body.userId);
  const requestId = cleanRequestId(req.body.requestId);

  if (!schemeId || !userId) {
    return res.status(400).json({
      success: false,
      message: 'Valid schemeId and userId are required.',
    });
  }

  if (!requestId) {
    return res.status(400).json({
      success: false,
      message: 'A valid purchase requestId is required.',
    });
  }

  const pool = await poolPromise;
  const schemaState = await ensurePurchaseSchema(pool);

  if (!schemaState.ready) {
    return res.status(503).json({
      success: false,
      migrationRequired: true,
      message: schemaState.message,
    });
  }

  const capabilities = schemaState.capabilities;
  const voucherSelect = buildVoucherSelect(capabilities);
  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

    // Idempotency: a timeout/retry with the same requestId returns the
    // existing voucher rather than creating another one.
    const existingRequest = await new sql.Request(transaction)
      .input('PurchaseRequestId', sql.NVarChar(120), requestId)
      .query(`
        ${voucherSelect}
        WHERE v.PurchaseRequestId = @PurchaseRequestId
      `);

    if (existingRequest.recordset.length > 0) {
      await transaction.commit();

      return res.status(200).json({
        success: true,
        reused: true,
        message: 'Existing voucher returned.',
        data: existingRequest.recordset[0],
      });
    }

    const userResult = await new sql.Request(transaction)
      .input('UserId', sql.Int, userId)
      .query(`
        SELECT UserId
        FROM ${TABLES.users} WITH (HOLDLOCK)
        WHERE UserId = @UserId
      `);

    if (userResult.recordset.length === 0) {
      await transaction.rollback();

      return res.status(404).json({
        success: false,
        message: 'Customer account not found.',
      });
    }

    const schemeBannerColumn = capabilities.hasSchemeBannerUrl
      ? 'BannerUrl'
      : 'CAST(NULL AS NVARCHAR(500)) AS BannerUrl';

    const schemeResult = await new sql.Request(transaction)
      .input('SchemeId', sql.Int, schemeId)
      .query(`
        SELECT
          SchemeId,
          Title,
          Price,
          OfferDetails,
          ${schemeBannerColumn},
          IsActive
        FROM ${TABLES.schemes} WITH (HOLDLOCK)
        WHERE SchemeId = @SchemeId
      `);

    if (schemeResult.recordset.length === 0) {
      await transaction.rollback();

      return res.status(404).json({
        success: false,
        message: 'QR scheme not found.',
      });
    }

    const scheme = schemeResult.recordset[0];

    if (!scheme.IsActive) {
      await transaction.rollback();

      return res.status(409).json({
        success: false,
        message: 'This QR scheme is no longer available.',
      });
    }

    let insertedVoucher = null;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const voucherCode = createVoucherCode();

      try {
        const insertResult = await new sql.Request(transaction)
          .input('SchemeId', sql.Int, schemeId)
          .input('UserId', sql.Int, userId)
          .input('VoucherCode', sql.NVarChar(100), voucherCode)
          .input('PurchaseRequestId', sql.NVarChar(120), requestId)
          .query(`
            INSERT INTO ${TABLES.vouchers} (
              SchemeId,
              UserId,
              VoucherCode,
              IsRedeemed,
              RedeemedAt,
              PurchaseRequestId,
              CreatedAt
            )
            OUTPUT
              INSERTED.VoucherId,
              INSERTED.VoucherCode,
              INSERTED.IsRedeemed,
              INSERTED.RedeemedAt,
              INSERTED.CreatedAt AS PurchasedAt
            VALUES (
              @SchemeId,
              @UserId,
              @VoucherCode,
              0,
              NULL,
              @PurchaseRequestId,
              GETDATE()
            )
          `);

        insertedVoucher = insertResult.recordset[0];
        break;
      } catch (error) {
        const isDuplicate = error.number === 2601 || error.number === 2627;
        if (!isDuplicate || attempt === 2) {
          throw error;
        }
      }
    }

    if (!insertedVoucher) {
      throw new Error('Could not generate unique voucher code.');
    }

    await transaction.commit();

    return res.status(201).json({
      success: true,
      message: 'QR voucher created successfully.',
      data: {
        ...insertedVoucher,
        SchemeId: scheme.SchemeId,
        SchemeTitle: scheme.Title,
        Price: scheme.Price,
        OfferDetails: scheme.OfferDetails,
        BannerUrl: scheme.BannerUrl,
      },
    });
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (_) {
      // Ignore rollback errors.
    }

    if (error.number === 2601 || error.number === 2627) {
      try {
        const existing = await pool.request()
          .input('PurchaseRequestId', sql.NVarChar(120), requestId)
          .query(`
            ${voucherSelect}
            WHERE v.PurchaseRequestId = @PurchaseRequestId
          `);

        if (existing.recordset.length > 0) {
          return res.status(200).json({
            success: true,
            reused: true,
            message: 'Existing voucher returned.',
            data: existing.recordset[0],
          });
        }
      } catch (lookupError) {
        console.error('Voucher idempotency lookup error:', lookupError);
      }
    }

    console.error('Purchase QR Voucher Error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to create QR voucher.',
    });
  }
  /* c8 ignore stop */
};

const getUserVouchers = async (req, res) => {
  try {
    const userId = parsePositiveInt(req.query.userId);

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: 'Valid userId is required.',
      });
    }

    const pool = await poolPromise;
    const capabilities = await getQrSchemaCapabilities(pool);
    const voucherSelect = buildVoucherSelect(capabilities);

    const orderColumn = capabilities.hasVoucherCreatedAt
      ? 'v.CreatedAt DESC, v.VoucherId DESC'
      : 'v.VoucherId DESC';

    const result = await pool.request()
      .input('UserId', sql.Int, userId)
      .query(`
        ${voucherSelect}
        WHERE v.UserId = @UserId
        ORDER BY
          v.IsRedeemed ASC,
          ${orderColumn}
      `);

    return res.status(200).json({
      success: true,
      count: result.recordset.length,
      data: result.recordset,
    });
  } catch (error) {
    console.error('Get User QR Vouchers Error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to load QR vouchers.',
    });
  }
};

const getVoucherByCode = async (req, res) => {
  try {
    const voucherCode =
      typeof req.params.voucherCode === 'string'
        ? req.params.voucherCode.trim()
        : '';

    const userId = parsePositiveInt(req.query.userId);

    if (!voucherCode || !userId) {
      return res.status(400).json({
        success: false,
        message: 'Voucher code and valid userId are required.',
      });
    }

    const pool = await poolPromise;
    const capabilities = await getQrSchemaCapabilities(pool);
    const voucherSelect = buildVoucherSelect(capabilities);

    const result = await pool.request()
      .input('VoucherCode', sql.NVarChar(100), voucherCode)
      .input('UserId', sql.Int, userId)
      .query(`
        ${voucherSelect}
        WHERE v.VoucherCode = @VoucherCode
          AND v.UserId = @UserId
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Voucher not found.',
      });
    }

    return res.status(200).json({
      success: true,
      data: result.recordset[0],
    });
  } catch (error) {
    console.error('Get Voucher Error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to load voucher.',
    });
  }
};

module.exports = {
  purchaseVoucher,
  getUserVouchers,
  getVoucherByCode,
};
