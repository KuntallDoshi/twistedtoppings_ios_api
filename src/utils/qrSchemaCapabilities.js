const QR_SCHEMA = 'TwistedToppings_app';

const getQrSchemaCapabilities = async (pool) => {
  const result = await pool.request().query(`
    SELECT
      CASE
        WHEN COL_LENGTH('${QR_SCHEMA}.QRSchemes', 'BannerUrl') IS NULL THEN 0
        ELSE 1
      END AS HasSchemeBannerUrl,
      CASE
        WHEN COL_LENGTH('${QR_SCHEMA}.UserVouchers', 'PurchaseRequestId') IS NULL THEN 0
        ELSE 1
      END AS HasPurchaseRequestId,
      CASE
        WHEN COL_LENGTH('${QR_SCHEMA}.UserVouchers', 'CreatedAt') IS NULL THEN 0
        ELSE 1
      END AS HasVoucherCreatedAt
  `);

  const row = result.recordset?.[0] || {};

  return {
    hasSchemeBannerUrl: Boolean(row.HasSchemeBannerUrl),
    hasPurchaseRequestId: Boolean(row.HasPurchaseRequestId),
    hasVoucherCreatedAt: Boolean(row.HasVoucherCreatedAt),
  };
};

module.exports = {
  QR_SCHEMA,
  getQrSchemaCapabilities,
};
