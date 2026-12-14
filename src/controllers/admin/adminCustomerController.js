const { poolPromise, sql } = require('../../config/db');

const parsePositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/**
 * @route GET /api/v1/admin/customers
 * @desc  Fetch customers registered from the mobile app.
 *
 * Query params:
 *   page=1
 *   limit=20
 *   search=name/mobile/address
 */
const getAppCustomers = async (req, res) => {
  try {
    const page = parsePositiveInt(req.query.page, 1);
    const limit = Math.min(parsePositiveInt(req.query.limit, 20), 100);
    const offset = (page - 1) * limit;

    const search =
      typeof req.query.search === 'string'
        ? req.query.search.trim()
        : '';

    if (search.length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Search text cannot exceed 100 characters.',
      });
    }

    const pool = await poolPromise;

    const searchValue = search ? `%${search}%` : null;

    const listRequest = pool.request()
      .input('Search', sql.NVarChar(202), searchValue)
      .input('Offset', sql.Int, offset)
      .input('Limit', sql.Int, limit);

    const result = await listRequest.query(`
      SELECT
        u.UserId,
        u.Name,
        u.MobileNo,
        u.Address,
        u.DateOfBirth,
        u.MaritalStatus,
        u.AnniversaryDate,

        COUNT(o.OrderId) AS TotalOrders,

        SUM(
          CASE
            WHEN o.Status = 'Delivered' THEN 1
            ELSE 0
          END
        ) AS DeliveredOrders,

        ISNULL(
          SUM(
            CASE
              WHEN o.Status = 'Delivered' THEN o.TotalAmount
              ELSE 0
            END
          ),
          0
        ) AS TotalSpent,

        MAX(o.CreatedAt) AS LastOrderAt

      FROM Users u
      LEFT JOIN Orders o
        ON o.UserId = u.UserId
        AND (
          UPPER(ISNULL(o.PaymentMethod, '')) <> 'HDFC'
          OR UPPER(ISNULL(o.PaymentStatus, '')) = 'PAID'
        )

      WHERE
        @Search IS NULL
        OR u.Name LIKE @Search
        OR u.MobileNo LIKE @Search
        OR u.Address LIKE @Search

      GROUP BY
        u.UserId,
        u.Name,
        u.MobileNo,
        u.Address,
        u.DateOfBirth,
        u.MaritalStatus,
        u.AnniversaryDate

      ORDER BY u.UserId DESC

      OFFSET @Offset ROWS
      FETCH NEXT @Limit ROWS ONLY;
    `);

    const countRequest = pool.request()
      .input('Search', sql.NVarChar(202), searchValue);

    const countResult = await countRequest.query(`
      SELECT COUNT(*) AS Total
      FROM Users
      WHERE
        @Search IS NULL
        OR Name LIKE @Search
        OR MobileNo LIKE @Search
        OR Address LIKE @Search;
    `);

    const total = Number(countResult.recordset[0]?.Total || 0);
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return res.status(200).json({
      success: true,
      count: result.recordset.length,
      total,
      page,
      limit,
      totalPages,
      data: result.recordset,
    });
  } catch (error) {
    console.error('Get App Customers Error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to fetch app customers.',
    });
  }
};

module.exports = {
  getAppCustomers,
};
