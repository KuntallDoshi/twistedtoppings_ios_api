const { poolPromise, sql } = require('../../config/db');
const {
  OFFERS_TABLE,
  OFFER_COLUMNS,
  OFFER_JOINS,
  activeOfferWhere,
  usedTodayExpression,
  loadOfferByCode,
  assertOfferUsable,
} = require('../../services/offerService');

const money = (value) =>
  Math.round((Number(value) + Number.EPSILON) * 100) / 100;

const positiveInt = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const offerDiscount = (offer, subtotal) => {
  if (String(offer.OfferType || 'DISCOUNT').toUpperCase() !== 'DISCOUNT') {
    return 0;
  }

  const value = Number(offer.DiscountValue || 0);
  const type = String(offer.DiscountType || '').trim().toLowerCase();
  const discount = ['percentage', 'percent', '%'].includes(type)
    ? subtotal * (value / 100)
    : value;

  return money(Math.min(Math.max(0, subtotal), Math.max(0, discount)));
};

const getActiveOffers = async (req, res) => {
  try {
    const rawSubtotal = Number(req.query.subtotal);
    const subtotal = Number.isFinite(rawSubtotal) && rawSubtotal >= 0
      ? rawSubtotal
      : 0;
    const userId = positiveInt(req.query.userId) || 0;
    const pool = await poolPromise;

    const result = await pool.request()
      .input('Subtotal', sql.Decimal(10, 2), subtotal)
      .input('UserId', sql.Int, userId)
      .query(`
        SELECT
          ${OFFER_COLUMNS},
          ${usedTodayExpression('o')} AS UsedToday
        FROM ${OFFERS_TABLE} o
        ${OFFER_JOINS}
        WHERE ISNULL(o.IsPublic, 1) = 1
          AND ${activeOfferWhere('o')}
        ORDER BY
          ${usedTodayExpression('o')} ASC,
          CASE WHEN ISNULL(o.MinOrderAmount, 0) <= @Subtotal THEN 0 ELSE 1 END,
          o.CreatedAt DESC
      `);

    const offers = result.recordset.map((offer) => {
      const minOrder = Number(offer.MinOrderAmount || 0);
      const usedToday = Boolean(offer.UsedToday);
      const eligible = !usedToday && subtotal >= minOrder;

      return {
        ...offer,
        Eligible: eligible,
        UsedToday: usedToday,
        RemainingToUnlock: eligible ? 0 : money(Math.max(0, minOrder - subtotal)),
        DiscountPreview: eligible ? offerDiscount(offer, subtotal) : 0,
      };
    });

    return res.status(200).json({
      success: true,
      count: offers.length,
      data: offers,
    });
  } catch (error) {
    console.error('Get mobile offers error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to load offers.',
    });
  }
};

const validateOffer = async (req, res) => {
  try {
    const promoCode = String(req.body.promoCode || '').trim().toUpperCase();
    const subtotal = Number(req.body.subtotal);
    const userId = positiveInt(req.body.userId);

    if (!promoCode || !userId) {
      return res.status(400).json({
        success: false,
        message: 'Promo code and user are required.',
      });
    }

    if (!Number.isFinite(subtotal) || subtotal < 0) {
      return res.status(400).json({
        success: false,
        message: 'Invalid cart subtotal.',
      });
    }

    const pool = await poolPromise;
    const offer = await loadOfferByCode({
      makeRequest: () => pool.request(),
      promoCode,
      userId,
    });
    assertOfferUsable(offer);

    const minOrder = Number(offer.MinOrderAmount || 0);
    if (subtotal < minOrder) {
      return res.status(409).json({
        success: false,
        eligible: false,
        message: `Add ₹${money(minOrder - subtotal).toFixed(2)} more to use ${offer.PromoCode}.`,
        data: {
          ...offer,
          Eligible: false,
          RemainingToUnlock: money(minOrder - subtotal),
          DiscountPreview: 0,
        },
      });
    }

    return res.status(200).json({
      success: true,
      eligible: true,
      message: `${offer.PromoCode} applied.`,
      data: {
        ...offer,
        Eligible: true,
        RemainingToUnlock: 0,
        DiscountPreview: offerDiscount(offer, subtotal),
      },
    });
  } catch (error) {
    console.error('Validate mobile offer error:', error);
    return res.status(error.status || 500).json({
      success: false,
      code: error.code || null,
      message: error.message || 'Failed to validate coupon.',
    });
  }
};

module.exports = {
  getActiveOffers,
  validateOffer,
};
