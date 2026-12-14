const { poolPromise, sql } = require('../../config/db');

const TABLES = {
  schemes: '[TwistedToppings_app].[QRSchemes]',
  users: '[TwistedToppings_app].[Users]',
  vouchers: '[TwistedToppings_app].[UserVouchers]',
};

const ALLOWED_STATUSES = new Set(['all', 'active', 'redeemed']);

const parsePositiveInt = (value, fallback = null) => {
  const parsed = Number.parseInt(value, 10);
  if (Number.isInteger(parsed) && parsed > 0) {
    return parsed;
  }
  return fallback;
};

const cleanSearch = (value) => {
  if (typeof value !== 'string') return '';
  return value.trim();
};

const buildVoucherWhere = ({
  status,
  schemeId,
  search,
  request,
}) => {
  const clauses = [];

  if (status === 'active') {
    clauses.push('v.IsRedeemed = 0');
  } else if (status === 'redeemed') {
    clauses.push('v.IsRedeemed = 1');
  }

  if (schemeId) {
    request.input('SchemeId', sql.Int, schemeId);
    clauses.push('v.SchemeId = @SchemeId');
  }

  if (search) {
    request.input('Search', sql.NVarChar(220), `%${search}%`);

    clauses.push(`
      (
        v.VoucherCode LIKE @Search
        OR s.Title LIKE @Search
        OR u.Name LIKE @Search
        OR u.MobileNo LIKE @Search
      )
    `);
  }

  if (clauses.length === 0) {
    return '';
  }

  return `WHERE ${clauses.join(' AND ')}`;
};

/**
 * GET /api/v1/admin/qr/vouchers
 *
 * Query:
 *   page=1
 *   limit=20
 *   status=all|active|redeemed
 *   schemeId=1
 *   search=customer/mobile/voucher/scheme
 */
const getVoucherHistory = async (req, res) => {
  try {
    const page = parsePositiveInt(req.query.page, 1);
    const limit = Math.min(
      parsePositiveInt(req.query.limit, 20),
      100,
    );

    const status =
      typeof req.query.status === 'string'
        ? req.query.status.trim().toLowerCase()
        : 'all';

    if (!ALLOWED_STATUSES.has(status)) {
      return res.status(400).json({
        success: false,
        message:
          'Invalid status. Use all, active, or redeemed.',
      });
    }

    const rawSchemeId = req.query.schemeId;
    const schemeId =
      rawSchemeId === undefined ||
      rawSchemeId === null ||
      rawSchemeId === ''
        ? null
        : parsePositiveInt(rawSchemeId);

    if (
      rawSchemeId !== undefined &&
      rawSchemeId !== null &&
      rawSchemeId !== '' &&
      !schemeId
    ) {
      return res.status(400).json({
        success: false,
        message: 'Invalid schemeId.',
      });
    }

    const search = cleanSearch(req.query.search);

    if (search.length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Search cannot exceed 100 characters.',
      });
    }

    const offset = (page - 1) * limit;
    const pool = await poolPromise;

    const listRequest = pool.request()
      .input('Offset', sql.Int, offset)
      .input('Limit', sql.Int, limit);

    const listWhere = buildVoucherWhere({
      status,
      schemeId,
      search,
      request: listRequest,
    });

    const listResult = await listRequest.query(`
      SELECT
        v.VoucherId,
        v.VoucherCode,
        v.SchemeId,
        s.Title AS SchemeTitle,
        s.Price AS SchemePrice,
        s.OfferDetails,

        v.UserId,
        ISNULL(u.Name, 'App Customer') AS CustomerName,
        ISNULL(u.MobileNo, '') AS CustomerMobile,

        v.IsRedeemed,
        v.CreatedAt AS PurchasedAt,
        v.RedeemedAt,
        v.PurchaseRequestId

      FROM ${TABLES.vouchers} v
      INNER JOIN ${TABLES.schemes} s
        ON s.SchemeId = v.SchemeId
      LEFT JOIN ${TABLES.users} u
        ON u.UserId = v.UserId

      ${listWhere}

      ORDER BY
        v.CreatedAt DESC,
        v.VoucherId DESC

      OFFSET @Offset ROWS
      FETCH NEXT @Limit ROWS ONLY;
    `);

    const countRequest = pool.request();

    const countWhere = buildVoucherWhere({
      status,
      schemeId,
      search,
      request: countRequest,
    });

    const countResult = await countRequest.query(`
      SELECT COUNT(*) AS Total
      FROM ${TABLES.vouchers} v
      INNER JOIN ${TABLES.schemes} s
        ON s.SchemeId = v.SchemeId
      LEFT JOIN ${TABLES.users} u
        ON u.UserId = v.UserId

      ${countWhere};
    `);

    const total = Number(
      countResult.recordset[0]?.Total || 0,
    );

    return res.status(200).json({
      success: true,
      count: listResult.recordset.length,
      total,
      page,
      limit,
      totalPages:
        total === 0 ? 0 : Math.ceil(total / limit),
      filters: {
        status,
        schemeId,
        search,
      },
      data: listResult.recordset,
    });
  } catch (error) {
    console.error(
      'Admin QR Voucher History Error:',
      error,
    );

    return res.status(500).json({
      success: false,
      message: 'Failed to load QR voucher history.',
    });
  }
};

/**
 * GET /api/v1/admin/qr/vouchers/summary
 *
 * Dashboard numbers for QR purchase/redeem history.
 *
 * Note:
 * "schemeValue" uses the current QRSchemes.Price because the current
 * UserVouchers table does not store a payment-price snapshot.
 */
const getVoucherHistorySummary = async (req, res) => {
  try {
    const pool = await poolPromise;

    const result = await pool.request().query(`
      SELECT
        COUNT(v.VoucherId) AS TotalPurchased,

        SUM(
          CASE
            WHEN v.IsRedeemed = 0 THEN 1
            ELSE 0
          END
        ) AS ActiveVouchers,

        SUM(
          CASE
            WHEN v.IsRedeemed = 1 THEN 1
            ELSE 0
          END
        ) AS RedeemedVouchers,

        ISNULL(
          SUM(CAST(s.Price AS DECIMAL(18, 2))),
          0
        ) AS SchemeValue,

        SUM(
          CASE
            WHEN CAST(v.CreatedAt AS DATE) =
                 CAST(GETDATE() AS DATE)
            THEN 1
            ELSE 0
          END
        ) AS PurchasedToday,

        SUM(
          CASE
            WHEN v.IsRedeemed = 1
             AND v.RedeemedAt IS NOT NULL
             AND CAST(v.RedeemedAt AS DATE) =
                 CAST(GETDATE() AS DATE)
            THEN 1
            ELSE 0
          END
        ) AS RedeemedToday

      FROM ${TABLES.vouchers} v
      INNER JOIN ${TABLES.schemes} s
        ON s.SchemeId = v.SchemeId;
    `);

    const row = result.recordset[0] || {};

    return res.status(200).json({
      success: true,
      data: {
        totalPurchased: Number(
          row.TotalPurchased || 0,
        ),
        activeVouchers: Number(
          row.ActiveVouchers || 0,
        ),
        redeemedVouchers: Number(
          row.RedeemedVouchers || 0,
        ),
        schemeValue: Number(
          row.SchemeValue || 0,
        ),
        purchasedToday: Number(
          row.PurchasedToday || 0,
        ),
        redeemedToday: Number(
          row.RedeemedToday || 0,
        ),
      },
    });
  } catch (error) {
    console.error(
      'Admin QR Voucher Summary Error:',
      error,
    );

    return res.status(500).json({
      success: false,
      message: 'Failed to load QR voucher summary.',
    });
  }
};

/**
 * GET /api/v1/admin/qr/vouchers/schemes-summary
 *
 * One row per scheme so admin can see purchases/redemptions
 * for a specific QR scheme.
 */
const getSchemeHistorySummary = async (req, res) => {
  try {
    const pool = await poolPromise;

    const result = await pool.request().query(`
      SELECT
        s.SchemeId,
        s.Title,
        s.Price,
        s.IsActive,

        COUNT(v.VoucherId) AS TotalPurchased,

        SUM(
          CASE
            WHEN v.VoucherId IS NOT NULL
             AND v.IsRedeemed = 0
            THEN 1
            ELSE 0
          END
        ) AS ActiveVouchers,

        SUM(
          CASE
            WHEN v.VoucherId IS NOT NULL
             AND v.IsRedeemed = 1
            THEN 1
            ELSE 0
          END
        ) AS RedeemedVouchers,

        MAX(v.CreatedAt) AS LastPurchasedAt,
        MAX(v.RedeemedAt) AS LastRedeemedAt

      FROM ${TABLES.schemes} s
      LEFT JOIN ${TABLES.vouchers} v
        ON v.SchemeId = s.SchemeId

      GROUP BY
        s.SchemeId,
        s.Title,
        s.Price,
        s.IsActive

      ORDER BY
        COUNT(v.VoucherId) DESC,
        s.Title ASC;
    `);

    return res.status(200).json({
      success: true,
      count: result.recordset.length,
      data: result.recordset,
    });
  } catch (error) {
    console.error(
      'Admin QR Scheme History Summary Error:',
      error,
    );

    return res.status(500).json({
      success: false,
      message: 'Failed to load QR scheme history.',
    });
  }
};

module.exports = {
  getVoucherHistory,
  getVoucherHistorySummary,
  getSchemeHistorySummary,
};
