const fs = require('fs/promises');
const path = require('path');

const {
  poolPromise,
  sql,
} = require('../../config/db');
const {
  invalidateHomeCache,
} = require('../../utils/homeCache');
const {
  getQrSchemaCapabilities,
} = require('../../utils/qrSchemaCapabilities');

const TABLES = {
  schemes: '[TwistedToppings_app].[QRSchemes]',
  users: '[TwistedToppings_app].[Users]',
  vouchers: '[TwistedToppings_app].[UserVouchers]',
};

const cleanText = (value) =>
  typeof value === 'string' ? value.trim() : '';

const positiveInt = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0
    ? parsed
    : null;
};

const normalizeBoolean = (value) =>
  value === true ||
  value === 1 ||
  value === '1' ||
  String(value).toLowerCase() === 'true';

const nullableText = (value) => {
  const text = cleanText(value);
  return text || null;
};

const bannerPathFromUpload = (file) => {
  if (!file?.filename) {
    return null;
  }

  return `/uploads/qr-schemes/${file.filename}`;
};

const toAbsoluteBannerUrl = (req, value) => {
  const bannerUrl = cleanText(value);

  if (!bannerUrl) {
    return null;
  }

  if (
    bannerUrl.startsWith('http://') ||
    bannerUrl.startsWith('https://')
  ) {
    return bannerUrl;
  }

  const forwardedProto = cleanText(
    req.headers['x-forwarded-proto']
  );

  const protocol = forwardedProto
    ? forwardedProto.split(',')[0].trim()
    : req.protocol;

  const host = req.get('host');
  const pathPart = bannerUrl.startsWith('/')
    ? bannerUrl
    : `/${bannerUrl}`;

  return `${protocol}://${host}${pathPart}`;
};

const mapSchemeForResponse = (req, row) => ({
  ...row,
  BannerUrl: toAbsoluteBannerUrl(
    req,
    row.BannerUrl
  ),
});

const localBannerFilePath = (bannerUrl) => {
  const value = cleanText(bannerUrl);

  if (!value) {
    return null;
  }

  let pathname = value;

  if (
    value.startsWith('http://') ||
    value.startsWith('https://')
  ) {
    try {
      pathname = new URL(value).pathname;
    } catch (_) {
      return null;
    }
  }

  if (!pathname.startsWith('/uploads/qr-schemes/')) {
    return null;
  }

  const filename = path.basename(pathname);

  if (!filename) {
    return null;
  }

  return path.join(
    process.cwd(),
    'uploads',
    'qr-schemes',
    filename
  );
};

const deleteLocalBannerFile = async (bannerUrl) => {
  const filePath = localBannerFilePath(bannerUrl);

  if (!filePath) {
    return;
  }

  try {
    await fs.unlink(filePath);
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      console.warn(
        'Could not delete QR banner file:',
        error.message
      );
    }
  }
};

const validateSchemePayload = (body = {}) => {
  const title = cleanText(body.title);
  const offerDetails = nullableText(
    body.offerDetails
  );
  const price = Number(body.price);

  if (!title) {
    return {
      error: 'Scheme title is required.',
    };
  }

  if (title.length > 100) {
    return {
      error: 'Scheme title cannot exceed 100 characters.',
    };
  }

  if (!Number.isFinite(price) || price <= 0) {
    return {
      error: 'Enter a valid purchase price greater than zero.',
    };
  }

  if (
    offerDetails != null &&
    offerDetails.length > 500
  ) {
    return {
      error: 'Offer details cannot exceed 500 characters.',
    };
  }

  return {
    value: {
      title,
      offerDetails,
      price,
    },
  };
};

const getSchemes = async (req, res) => {
  try {
    const pool = await poolPromise;
    const capabilities =
      await getQrSchemaCapabilities(pool);

    const bannerColumn =
      capabilities.hasSchemeBannerUrl
        ? 'BannerUrl'
        : 'CAST(NULL AS NVARCHAR(500)) AS BannerUrl';

    const result = await pool.request().query(`
      SELECT
        SchemeId,
        Title,
        Price,
        OfferDetails,
        ${bannerColumn},
        IsActive,
        CreatedAt
      FROM ${TABLES.schemes}
      ORDER BY CreatedAt DESC, SchemeId DESC
    `);

    return res.status(200).json({
      success: true,
      data: result.recordset.map(
        (row) => mapSchemeForResponse(req, row)
      ),
    });
  } catch (error) {
    console.error(
      'Error fetching QR schemes:',
      error
    );

    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve QR schemes.',
    });
  }
};

const createScheme = async (req, res) => {
  const uploadedBanner =
    bannerPathFromUpload(req.file);

  try {
    const validation =
      validateSchemePayload(req.body);

    if (validation.error) {
      if (uploadedBanner) {
        await deleteLocalBannerFile(
          uploadedBanner
        );
      }

      return res.status(400).json({
        success: false,
        message: validation.error,
      });
    }

    const {
      title,
      price,
      offerDetails,
    } = validation.value;

    const fallbackBannerUrl = nullableText(
      req.body.bannerUrl
    );

    const bannerUrl =
      uploadedBanner || fallbackBannerUrl;

    const pool = await poolPromise;
    const capabilities =
      await getQrSchemaCapabilities(pool);

    if (
      bannerUrl &&
      !capabilities.hasSchemeBannerUrl
    ) {
      if (uploadedBanner) {
        await deleteLocalBannerFile(
          uploadedBanner
        );
      }

      return res.status(409).json({
        success: false,
        message:
          'BannerUrl column is missing. Run the QR banner SQL migration first.',
      });
    }

    const request = pool.request()
      .input(
        'Title',
        sql.NVarChar(100),
        title
      )
      .input(
        'Price',
        sql.Decimal(10, 2),
        price
      )
      .input(
        'OfferDetails',
        sql.NVarChar(500),
        offerDetails
      );

    let result;

    if (capabilities.hasSchemeBannerUrl) {
      result = await request
        .input(
          'BannerUrl',
          sql.NVarChar(500),
          bannerUrl
        )
        .query(`
          INSERT INTO ${TABLES.schemes}
          (
            Title,
            Price,
            OfferDetails,
            BannerUrl,
            IsActive
          )
          OUTPUT
            INSERTED.SchemeId,
            INSERTED.Title,
            INSERTED.Price,
            INSERTED.OfferDetails,
            INSERTED.BannerUrl,
            INSERTED.IsActive,
            INSERTED.CreatedAt
          VALUES
          (
            @Title,
            @Price,
            @OfferDetails,
            @BannerUrl,
            1
          )
        `);
    } else {
      result = await request.query(`
        INSERT INTO ${TABLES.schemes}
        (
          Title,
          Price,
          OfferDetails,
          IsActive
        )
        OUTPUT
          INSERTED.SchemeId,
          INSERTED.Title,
          INSERTED.Price,
          INSERTED.OfferDetails,
          CAST(NULL AS NVARCHAR(500)) AS BannerUrl,
          INSERTED.IsActive,
          INSERTED.CreatedAt
        VALUES
        (
          @Title,
          @Price,
          @OfferDetails,
          1
        )
      `);
    }

    invalidateHomeCache();

    return res.status(201).json({
      success: true,
      message:
        'QR scheme created successfully.',
      data: mapSchemeForResponse(
        req,
        result.recordset[0]
      ),
    });
  } catch (error) {
    if (uploadedBanner) {
      await deleteLocalBannerFile(
        uploadedBanner
      );
    }

    console.error(
      'Error creating QR scheme:',
      error
    );

    return res.status(500).json({
      success: false,
      message: 'Failed to create QR scheme.',
    });
  }
};

const updateScheme = async (req, res) => {
  const uploadedBanner =
    bannerPathFromUpload(req.file);

  try {
    const schemeId = positiveInt(
      req.params.schemeId
    );

    if (!schemeId) {
      if (uploadedBanner) {
        await deleteLocalBannerFile(
          uploadedBanner
        );
      }

      return res.status(400).json({
        success: false,
        message: 'Invalid scheme id.',
      });
    }

    const validation =
      validateSchemePayload(req.body);

    if (validation.error) {
      if (uploadedBanner) {
        await deleteLocalBannerFile(
          uploadedBanner
        );
      }

      return res.status(400).json({
        success: false,
        message: validation.error,
      });
    }

    const pool = await poolPromise;
    const capabilities =
      await getQrSchemaCapabilities(pool);

    const existingBannerColumn =
      capabilities.hasSchemeBannerUrl
        ? 'BannerUrl'
        : 'CAST(NULL AS NVARCHAR(500)) AS BannerUrl';

    const existingResult =
      await pool.request()
        .input(
          'SchemeId',
          sql.Int,
          schemeId
        )
        .query(`
          SELECT TOP 1
            SchemeId,
            ${existingBannerColumn}
          FROM ${TABLES.schemes}
          WHERE SchemeId = @SchemeId
        `);

    if (
      existingResult.recordset.length === 0
    ) {
      if (uploadedBanner) {
        await deleteLocalBannerFile(
          uploadedBanner
        );
      }

      return res.status(404).json({
        success: false,
        message: 'QR scheme not found.',
      });
    }

    if (
      uploadedBanner &&
      !capabilities.hasSchemeBannerUrl
    ) {
      await deleteLocalBannerFile(
        uploadedBanner
      );

      return res.status(409).json({
        success: false,
        message:
          'BannerUrl column is missing. Run the QR banner SQL migration first.',
      });
    }

    const oldBanner =
      existingResult.recordset[0]
        .BannerUrl || null;

    const removeBanner = normalizeBoolean(
      req.body.removeBanner
    );

    const nextBanner = uploadedBanner
      ? uploadedBanner
      : removeBanner
        ? null
        : oldBanner;

    const {
      title,
      price,
      offerDetails,
    } = validation.value;

    const request = pool.request()
      .input(
        'SchemeId',
        sql.Int,
        schemeId
      )
      .input(
        'Title',
        sql.NVarChar(100),
        title
      )
      .input(
        'Price',
        sql.Decimal(10, 2),
        price
      )
      .input(
        'OfferDetails',
        sql.NVarChar(500),
        offerDetails
      );

    let result;

    if (capabilities.hasSchemeBannerUrl) {
      result = await request
        .input(
          'BannerUrl',
          sql.NVarChar(500),
          nextBanner
        )
        .query(`
          UPDATE ${TABLES.schemes}
          SET
            Title = @Title,
            Price = @Price,
            OfferDetails = @OfferDetails,
            BannerUrl = @BannerUrl
          OUTPUT
            INSERTED.SchemeId,
            INSERTED.Title,
            INSERTED.Price,
            INSERTED.OfferDetails,
            INSERTED.BannerUrl,
            INSERTED.IsActive,
            INSERTED.CreatedAt
          WHERE SchemeId = @SchemeId
        `);
    } else {
      result = await request.query(`
        UPDATE ${TABLES.schemes}
        SET
          Title = @Title,
          Price = @Price,
          OfferDetails = @OfferDetails
        OUTPUT
          INSERTED.SchemeId,
          INSERTED.Title,
          INSERTED.Price,
          INSERTED.OfferDetails,
          CAST(NULL AS NVARCHAR(500)) AS BannerUrl,
          INSERTED.IsActive,
          INSERTED.CreatedAt
        WHERE SchemeId = @SchemeId
      `);
    }

    if (
      oldBanner &&
      oldBanner !== nextBanner &&
      capabilities.hasSchemeBannerUrl
    ) {
      await deleteLocalBannerFile(oldBanner);
    }

    invalidateHomeCache();

    return res.status(200).json({
      success: true,
      message:
        'QR scheme updated successfully.',
      data: mapSchemeForResponse(
        req,
        result.recordset[0]
      ),
    });
  } catch (error) {
    if (uploadedBanner) {
      await deleteLocalBannerFile(
        uploadedBanner
      );
    }

    console.error(
      'Error updating QR scheme:',
      error
    );

    return res.status(500).json({
      success: false,
      message: 'Failed to update QR scheme.',
    });
  }
};

const updateSchemeStatus = async (req, res) => {
  try {
    const schemeId = positiveInt(
      req.params.schemeId
    );

    if (!schemeId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid scheme id.',
      });
    }

    if (
      req.body.isActive === undefined ||
      req.body.isActive === null
    ) {
      return res.status(400).json({
        success: false,
        message: 'isActive is required.',
      });
    }

    const isActive = normalizeBoolean(
      req.body.isActive
    );

    const pool = await poolPromise;

    const result = await pool.request()
      .input(
        'SchemeId',
        sql.Int,
        schemeId
      )
      .input(
        'IsActive',
        sql.Bit,
        isActive ? 1 : 0
      )
      .query(`
        UPDATE ${TABLES.schemes}
        SET IsActive = @IsActive
        OUTPUT
          INSERTED.SchemeId,
          INSERTED.IsActive
        WHERE SchemeId = @SchemeId
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'QR scheme not found.',
      });
    }

    invalidateHomeCache();

    return res.status(200).json({
      success: true,
      message: isActive
        ? 'QR scheme activated.'
        : 'QR scheme deactivated.',
      data: result.recordset[0],
    });
  } catch (error) {
    console.error(
      'Error updating QR scheme status:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to update QR scheme status.',
    });
  }
};

const deleteScheme = async (req, res) => {
  try {
    const schemeId = positiveInt(
      req.params.schemeId
    );

    if (!schemeId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid scheme id.',
      });
    }

    const pool = await poolPromise;
    const capabilities =
      await getQrSchemaCapabilities(pool);

    const bannerColumn =
      capabilities.hasSchemeBannerUrl
        ? 'BannerUrl'
        : 'CAST(NULL AS NVARCHAR(500)) AS BannerUrl';

    const existingResult =
      await pool.request()
        .input(
          'SchemeId',
          sql.Int,
          schemeId
        )
        .query(`
          SELECT TOP 1
            SchemeId,
            Title,
            ${bannerColumn}
          FROM ${TABLES.schemes}
          WHERE SchemeId = @SchemeId
        `);

    if (
      existingResult.recordset.length === 0
    ) {
      return res.status(404).json({
        success: false,
        message: 'QR scheme not found.',
      });
    }

    const voucherCountResult =
      await pool.request()
        .input(
          'SchemeId',
          sql.Int,
          schemeId
        )
        .query(`
          SELECT COUNT(*) AS VoucherCount
          FROM ${TABLES.vouchers}
          WHERE SchemeId = @SchemeId
        `);

    const voucherCount = Number(
      voucherCountResult.recordset[0]
        ?.VoucherCount || 0
    );

    // Do not destroy voucher history that customers already own.
    if (voucherCount > 0) {
      return res.status(409).json({
        success: false,
        message:
          'This scheme already has customer vouchers and cannot be deleted. Deactivate it instead.',
      });
    }

    await pool.request()
      .input(
        'SchemeId',
        sql.Int,
        schemeId
      )
      .query(`
        DELETE FROM ${TABLES.schemes}
        WHERE SchemeId = @SchemeId
      `);

    await deleteLocalBannerFile(
      existingResult.recordset[0]
        .BannerUrl
    );

    invalidateHomeCache();

    return res.status(200).json({
      success: true,
      message: 'QR scheme deleted successfully.',
    });
  } catch (error) {
    console.error(
      'Error deleting QR scheme:',
      error
    );

    return res.status(500).json({
      success: false,
      message: 'Failed to delete QR scheme.',
    });
  }
};

const redeemVoucher = async (req, res) => {
  try {
    const voucherCode = cleanText(
      req.body.voucherCode
    );

    if (!voucherCode) {
      return res.status(400).json({
        success: false,
        message: 'Voucher QR Code is required.',
      });
    }

    const pool = await poolPromise;

    // Atomic single-use guard.
    // Only the first request can change 0 -> 1.
    const updateResult =
      await pool.request()
        .input(
          'VoucherCode',
          sql.NVarChar(100),
          voucherCode
        )
        .query(`
          UPDATE ${TABLES.vouchers}
          SET
            IsRedeemed = 1,
            RedeemedAt = GETDATE()
          WHERE VoucherCode = @VoucherCode
            AND IsRedeemed = 0
        `);

    const detailsResult =
      await pool.request()
        .input(
          'VoucherCode',
          sql.NVarChar(100),
          voucherCode
        )
        .query(`
          SELECT
            v.VoucherId,
            v.VoucherCode,
            v.IsRedeemed,
            v.RedeemedAt,
            s.Title AS SchemeTitle,
            s.Price,
            s.OfferDetails,
            u.Name AS CustomerName,
            u.MobileNo
          FROM ${TABLES.vouchers} v
          INNER JOIN ${TABLES.schemes} s
            ON v.SchemeId = s.SchemeId
          LEFT JOIN ${TABLES.users} u
            ON v.UserId = u.UserId
          WHERE v.VoucherCode = @VoucherCode
        `);

    if (
      detailsResult.recordset.length === 0
    ) {
      return res.status(404).json({
        success: false,
        message:
          'Invalid QR Code. No matching voucher found.',
      });
    }

    const voucher =
      detailsResult.recordset[0];

    if (updateResult.rowsAffected[0] === 0) {
      return res.status(409).json({
        success: false,
        alreadyRedeemed: true,
        message:
          'This QR voucher has already been used.',
        data: {
          voucherCode: voucher.VoucherCode,
          customerName:
            voucher.CustomerName ||
            'App Customer',
          schemeTitle:
            voucher.SchemeTitle,
          redeemedAt:
            voucher.RedeemedAt,
        },
      });
    }

    return res.status(200).json({
      success: true,
      message:
        'Voucher Successfully Redeemed!',
      data: {
        voucherCode: voucher.VoucherCode,
        customerName:
          voucher.CustomerName ||
          'App Customer',
        mobileNo:
          voucher.MobileNo || 'N/A',
        schemeTitle:
          voucher.SchemeTitle,
        price: voucher.Price,
        offerDetails:
          voucher.OfferDetails,
        redeemedAt:
          voucher.RedeemedAt,
      },
    });
  } catch (error) {
    console.error(
      'Error redeeming voucher:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        'Server error processing QR code.',
    });
  }
};
// ============================================================
// GET /api/v1/admin/qr/vouchers
// ADMIN QR VOUCHER PURCHASE / REDEMPTION HISTORY
// ============================================================

const getVoucherHistory = async (req, res) => {
  try {
    const page = Math.max(
      parseInt(req.query.page, 10) || 1,
      1
    );

    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 20, 1),
      100
    );

    const offset = (page - 1) * limit;

    const status =
      typeof req.query.status === 'string'
        ? req.query.status.trim().toLowerCase()
        : 'all';

    const schemeIdRaw = parseInt(req.query.schemeId, 10);

    const schemeId =
      Number.isInteger(schemeIdRaw) && schemeIdRaw > 0
        ? schemeIdRaw
        : null;

    const search =
      typeof req.query.search === 'string'
        ? req.query.search.trim()
        : '';

    const allowedStatuses = [
      'all',
      'active',
      'redeemed',
    ];

    const safeStatus = allowedStatuses.includes(status)
      ? status
      : 'all';

    const pool = await poolPromise;

    const request = pool
      .request()
      .input(
        'Status',
        sql.NVarChar(20),
        safeStatus
      )
      .input(
        'SchemeId',
        sql.Int,
        schemeId
      )
      .input(
        'Search',
        sql.NVarChar(200),
        search || null
      )
      .input(
        'Offset',
        sql.Int,
        offset
      )
      .input(
        'Limit',
        sql.Int,
        limit
      );

    const result = await request.query(`
      -- ========================================================
      -- PAGED QR HISTORY
      -- ========================================================

      SELECT
        v.VoucherId,
        v.VoucherCode,

        v.SchemeId,

        s.Title AS SchemeTitle,
        s.Price AS SchemePrice,
        s.OfferDetails,

        v.UserId,

        ISNULL(
          u.Name,
          'App Customer'
        ) AS CustomerName,

        ISNULL(
          u.MobileNo,
          ''
        ) AS CustomerMobile,

        v.IsRedeemed,

        -- Flutter model expects PurchasedAt
        v.CreatedAt AS PurchasedAt,

        v.RedeemedAt,

        v.PurchaseRequestId

      FROM ${TABLES.vouchers} v

      INNER JOIN ${TABLES.schemes} s
        ON s.SchemeId = v.SchemeId

      LEFT JOIN ${TABLES.users} u
        ON u.UserId = v.UserId

      WHERE
        (
          @Status = 'all'

          OR (
            @Status = 'active'
            AND ISNULL(v.IsRedeemed, 0) = 0
          )

          OR (
            @Status = 'redeemed'
            AND ISNULL(v.IsRedeemed, 0) = 1
          )
        )

        AND (
          @SchemeId IS NULL
          OR v.SchemeId = @SchemeId
        )

        AND (
          @Search IS NULL

          OR v.VoucherCode
            LIKE '%' + @Search + '%'

          OR s.Title
            LIKE '%' + @Search + '%'

          OR u.Name
            LIKE '%' + @Search + '%'

          OR u.MobileNo
            LIKE '%' + @Search + '%'
        )

      ORDER BY
        v.CreatedAt DESC,
        v.VoucherId DESC

      OFFSET @Offset ROWS
      FETCH NEXT @Limit ROWS ONLY;


      -- ========================================================
      -- TOTAL COUNT USING SAME FILTER
      -- ========================================================

      SELECT
        COUNT(*) AS Total

      FROM ${TABLES.vouchers} v

      INNER JOIN ${TABLES.schemes} s
        ON s.SchemeId = v.SchemeId

      LEFT JOIN ${TABLES.users} u
        ON u.UserId = v.UserId

      WHERE
        (
          @Status = 'all'

          OR (
            @Status = 'active'
            AND ISNULL(v.IsRedeemed, 0) = 0
          )

          OR (
            @Status = 'redeemed'
            AND ISNULL(v.IsRedeemed, 0) = 1
          )
        )

        AND (
          @SchemeId IS NULL
          OR v.SchemeId = @SchemeId
        )

        AND (
          @Search IS NULL

          OR v.VoucherCode
            LIKE '%' + @Search + '%'

          OR s.Title
            LIKE '%' + @Search + '%'

          OR u.Name
            LIKE '%' + @Search + '%'

          OR u.MobileNo
            LIKE '%' + @Search + '%'
        );
    `);

    const vouchers =
      result.recordsets?.[0] || [];

    const total = Number(
      result.recordsets?.[1]?.[0]?.Total || 0
    );

    const totalPages =
      total === 0
        ? 0
        : Math.ceil(total / limit);

    return res.status(200).json({
      success: true,

      data: vouchers,

      total,
      page,
      limit,
      totalPages,
    });
  } catch (error) {
    console.error(
      'Error fetching QR voucher history:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to retrieve QR voucher history.',
    });
  }
};


// ============================================================
// GET /api/v1/admin/qr/vouchers/summary
// TOP SUMMARY CARDS
// ============================================================

const getVoucherHistorySummary = async (
  req,
  res
) => {
  try {
    const pool = await poolPromise;

    const result = await pool.request().query(`
      SELECT

        COUNT(v.VoucherId)
          AS TotalPurchased,

        SUM(
          CASE
            WHEN ISNULL(v.IsRedeemed, 0) = 0
            THEN 1
            ELSE 0
          END
        ) AS ActiveVouchers,

        SUM(
          CASE
            WHEN ISNULL(v.IsRedeemed, 0) = 1
            THEN 1
            ELSE 0
          END
        ) AS RedeemedVouchers,

        CAST(
          ISNULL(
            SUM(
              ISNULL(s.Price, 0)
            ),
            0
          )
          AS DECIMAL(18, 2)
        ) AS SchemeValue,

        SUM(
          CASE
            WHEN CAST(v.CreatedAt AS DATE)
                 = CAST(GETDATE() AS DATE)
            THEN 1
            ELSE 0
          END
        ) AS PurchasedToday,

        SUM(
          CASE
            WHEN
              ISNULL(v.IsRedeemed, 0) = 1
              AND v.RedeemedAt IS NOT NULL
              AND CAST(v.RedeemedAt AS DATE)
                  = CAST(GETDATE() AS DATE)
            THEN 1
            ELSE 0
          END
        ) AS RedeemedToday

      FROM ${TABLES.vouchers} v

      LEFT JOIN ${TABLES.schemes} s
        ON s.SchemeId = v.SchemeId;
    `);

    const row =
      result.recordset?.[0] || {};

    return res.status(200).json({
      success: true,

      data: {
        totalPurchased: Number(
          row.TotalPurchased || 0
        ),

        activeVouchers: Number(
          row.ActiveVouchers || 0
        ),

        redeemedVouchers: Number(
          row.RedeemedVouchers || 0
        ),

        schemeValue: Number(
          row.SchemeValue || 0
        ),

        purchasedToday: Number(
          row.PurchasedToday || 0
        ),

        redeemedToday: Number(
          row.RedeemedToday || 0
        ),
      },
    });
  } catch (error) {
    console.error(
      'Error fetching QR history summary:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to retrieve QR voucher summary.',
    });
  }
};


// ============================================================
// GET /api/v1/admin/qr/vouchers/schemes-summary
// SCHEME PERFORMANCE STRIP
// ============================================================

const getVoucherSchemesSummary = async (
  req,
  res
) => {
  try {
    const pool = await poolPromise;

    const result = await pool.request().query(`
      SELECT
        s.SchemeId,
        s.Title,
        s.Price,
        s.IsActive,

        COUNT(v.VoucherId)
          AS TotalPurchased,

        SUM(
          CASE
            WHEN ISNULL(v.IsRedeemed, 0) = 0
            THEN 1
            ELSE 0
          END
        ) AS ActiveVouchers,

        SUM(
          CASE
            WHEN ISNULL(v.IsRedeemed, 0) = 1
            THEN 1
            ELSE 0
          END
        ) AS RedeemedVouchers,

        MAX(
          v.CreatedAt
        ) AS LastPurchasedAt,

        MAX(
          v.RedeemedAt
        ) AS LastRedeemedAt

      FROM ${TABLES.schemes} s

      LEFT JOIN ${TABLES.vouchers} v
        ON v.SchemeId = s.SchemeId

      GROUP BY
        s.SchemeId,
        s.Title,
        s.Price,
        s.IsActive

      ORDER BY
        s.SchemeId DESC;
    `);

    return res.status(200).json({
      success: true,

      count: result.recordset.length,

      data: result.recordset,
    });
  } catch (error) {
    console.error(
      'Error fetching QR scheme summary:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to retrieve QR scheme history.',
    });
  }
};
module.exports = {
  getSchemes,
  createScheme,
  updateScheme,
  updateSchemeStatus,
  deleteScheme,
  getVoucherHistory,
  getVoucherHistorySummary,
  getVoucherSchemesSummary,
  redeemVoucher,
};
