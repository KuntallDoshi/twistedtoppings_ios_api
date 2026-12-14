const { sql } = require('../config/db');

const OFFERS_TABLE = '[TwistedToppings_app].[OffersAndPromos]';
const ORDERS_TABLE = '[TwistedToppings_app].[Orders]';
const INDIA_TODAY = `CAST(
  SYSDATETIMEOFFSET() AT TIME ZONE 'India Standard Time'
  AS DATE
)`;

const OFFER_COLUMNS = `
  o.OfferId,
  o.Title,
  o.PromoCode,
  o.DiscountType,
  o.DiscountValue,
  o.MinOrderAmount,
  o.BannerUrl,
  o.ValidFrom,
  o.ValidTill,
  o.IsActive,
  ISNULL(o.FreeDelivery, 0) AS FreeDelivery,
  ISNULL(o.OfferType, 'DISCOUNT') AS OfferType,
  ISNULL(o.OfferCategory, 'STANDARD') AS OfferCategory,
  ISNULL(o.IsPublic, 1) AS IsPublic,
  ISNULL(o.OncePerDay, 1) AS OncePerDay,
  o.BuyProductId,
  ISNULL(o.BuyQuantity, 1) AS BuyQuantity,
  o.RewardProductId,
  ISNULL(o.RewardQuantity, 1) AS RewardQuantity,
  o.TermsAndConditions,
  buyProduct.Name AS BuyProductName,
  rewardProduct.Name AS RewardProductName,
  o.CreatedAt
`;

const OFFER_JOINS = `
  LEFT JOIN [TwistedToppings_app].[Products] buyProduct
    ON buyProduct.ProductId = o.BuyProductId
  LEFT JOIN [TwistedToppings_app].[Products] rewardProduct
    ON rewardProduct.ProductId = o.RewardProductId
`;

const activeOfferWhere = (alias = 'o') => `
  ${alias}.IsActive = 1
  AND (${alias}.ValidFrom IS NULL OR ${alias}.ValidFrom <= ${INDIA_TODAY})
  AND (${alias}.ValidTill IS NULL OR ${alias}.ValidTill >= ${INDIA_TODAY})
  AND (
    UPPER(ISNULL(${alias}.OfferCategory, 'STANDARD')) <> 'WEEKEND'
    OR (DATEDIFF(DAY, '19000101', ${INDIA_TODAY}) % 7) IN (5, 6)
  )
`;

const usedTodayExpression = (alias = 'o') => `
  CASE WHEN ISNULL(${alias}.OncePerDay, 1) = 1 AND EXISTS (
    SELECT 1
    FROM ${ORDERS_TABLE} usedOrder
    WHERE usedOrder.UserId = @UserId
      AND UPPER(ISNULL(usedOrder.PromoCode, '')) = UPPER(${alias}.PromoCode)
      AND UPPER(ISNULL(usedOrder.PaymentStatus, '')) = 'PAID'
      AND CAST(
        ISNULL(usedOrder.PaymentVerifiedAt, usedOrder.CreatedAt)
        AS DATE
      ) = ${INDIA_TODAY}
  ) THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END
`;

const loadOfferByCode = async ({
  makeRequest,
  promoCode,
  userId,
}) => {
  const clean = String(promoCode || '').trim().toUpperCase();
  if (!clean) return null;

  const request = makeRequest()
    .input('PromoCode', sql.NVarChar(50), clean)
    .input('UserId', sql.Int, userId);

  const result = await request.query(`
    SELECT TOP 1
      ${OFFER_COLUMNS},
      ${usedTodayExpression('o')} AS UsedToday
    FROM ${OFFERS_TABLE} o
    ${OFFER_JOINS}
    WHERE UPPER(o.PromoCode) = @PromoCode
      AND ${activeOfferWhere('o')}
  `);

  return result.recordset[0] || null;
};

const assertOfferUsable = (offer) => {
  if (!offer) {
    const error = new Error('Coupon is invalid, inactive, or unavailable today.');
    error.status = 409;
    throw error;
  }

  if (Boolean(offer.UsedToday)) {
    const error = new Error(
      'You already used this offer today. It will unlock again tomorrow.'
    );
    error.status = 409;
    error.code = 'OFFER_USED_TODAY';
    throw error;
  }
};

module.exports = {
  OFFERS_TABLE,
  OFFER_COLUMNS,
  OFFER_JOINS,
  activeOfferWhere,
  usedTodayExpression,
  loadOfferByCode,
  assertOfferUsable,
};
