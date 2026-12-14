const { poolPromise, sql } = require('../../config/db');
const { invalidateHomeCache } = require('../../utils/homeCache');
const { activeOfferWhere } = require('../../services/offerService');

const OFFER_TYPES = new Set(['DISCOUNT', 'BOGO', 'FREEBIE']);
const OFFER_CATEGORIES = new Set([
  'STANDARD',
  'WEEKEND',
  'FESTIVAL',
  'INFLUENCER',
]);

const text = (value, max) => {
  const clean = String(value || '').trim();
  return clean ? clean.slice(0, max) : null;
};

const positiveInt = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const bool = (value, fallback) => {
  if (value === undefined || value === null) return fallback;
  return value === true || value === 1 || String(value).toLowerCase() === 'true';
};

const getAllOffers = async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query(`
      SELECT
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
        CASE
          WHEN ISNULL(o.IsPublic, 1) = 1
            AND ${activeOfferWhere('o')}
          THEN CAST(1 AS BIT)
          ELSE CAST(0 AS BIT)
        END AS IsCurrentlyVisible,
        ISNULL(o.OncePerDay, 1) AS OncePerDay,
        o.BuyProductId,
        ISNULL(o.BuyQuantity, 1) AS BuyQuantity,
        o.RewardProductId,
        ISNULL(o.RewardQuantity, 1) AS RewardQuantity,
        o.TermsAndConditions,
        buyProduct.Name AS BuyProductName,
        rewardProduct.Name AS RewardProductName,
        o.CreatedAt
      FROM OffersAndPromos o
      LEFT JOIN Products buyProduct
        ON buyProduct.ProductId = o.BuyProductId
      LEFT JOIN Products rewardProduct
        ON rewardProduct.ProductId = o.RewardProductId
      ORDER BY o.CreatedAt DESC
    `);

    return res.status(200).json({ success: true, data: result.recordset });
  } catch (error) {
    console.error('Error fetching offers:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve offers.',
    });
  }
};

const createOffer = async (req, res) => {
  try {
    const body = req.body || {};
    const title = text(body.title, 100);
    const promoCode = text(body.promoCode, 50)?.toUpperCase();
    const offerType = text(body.offerType, 20)?.toUpperCase() || 'DISCOUNT';
    const offerCategory =
      text(body.offerCategory, 20)?.toUpperCase() || 'STANDARD';
    const discountType =
      text(body.discountType, 20) || 'Percentage';
    const discountValue = Number(body.discountValue || 0);
    const minOrderAmount = Number(body.minOrderAmount || 0);
    const buyProductId = positiveInt(body.buyProductId);
    const buyQuantity = positiveInt(body.buyQuantity) || 1;
    const rewardProductId = positiveInt(body.rewardProductId);
    const rewardQuantity = positiveInt(body.rewardQuantity) || 1;
    const validFrom = text(body.validFrom, 10);
    const validTill = text(body.validTill, 10);
    const freeDelivery = bool(body.freeDelivery, false);
    const oncePerDay = bool(body.oncePerDay, true);
    // Campaign category and customer visibility are independent. An influencer
    // offer may be advertised in the app or kept as a secret code.
    const isPublic = bool(body.isPublic, true);

    if (!title || !promoCode) {
      return res.status(400).json({
        success: false,
        message: 'Title and promo code are required.',
      });
    }

    if (!OFFER_TYPES.has(offerType) || !OFFER_CATEGORIES.has(offerCategory)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid offer type or campaign category.',
      });
    }

    if (
      !Number.isFinite(discountValue) ||
      discountValue < 0 ||
      !Number.isFinite(minOrderAmount) ||
      minOrderAmount < 0
    ) {
      return res.status(400).json({
        success: false,
        message: 'Discount and minimum order amounts must be valid.',
      });
    }

    if (offerType === 'DISCOUNT' && discountValue <= 0 && !freeDelivery) {
      return res.status(400).json({
        success: false,
        message: 'Enter a discount value or enable free delivery.',
      });
    }

    if (
      (offerType === 'BOGO' || offerType === 'FREEBIE') &&
      (!buyProductId || !rewardProductId)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Select both the qualifying product and free product.',
      });
    }

    if (offerCategory === 'FESTIVAL' && (!validFrom || !validTill)) {
      return res.status(400).json({
        success: false,
        message: 'Festival offers require start and end dates.',
      });
    }

    if (validFrom && validTill && validFrom > validTill) {
      return res.status(400).json({
        success: false,
        message: 'Valid-from date cannot be after valid-till date.',
      });
    }

    const pool = await poolPromise;

    if (offerType === 'BOGO' || offerType === 'FREEBIE') {
      const productResult = await pool.request()
        .input('BuyProductId', sql.Int, buyProductId)
        .input('RewardProductId', sql.Int, rewardProductId)
        .query(`
          SELECT COUNT(DISTINCT ProductId) AS ProductCount
          FROM Products
          WHERE ProductId IN (@BuyProductId, @RewardProductId)
        `);
      const expectedCount = buyProductId === rewardProductId ? 1 : 2;
      if (Number(productResult.recordset[0]?.ProductCount || 0) !== expectedCount) {
        return res.status(409).json({
          success: false,
          message: 'One of the selected products no longer exists.',
        });
      }
    }

    await pool.request()
      .input('Title', sql.NVarChar(100), title)
      .input('PromoCode', sql.NVarChar(50), promoCode)
      .input('OfferType', sql.NVarChar(20), offerType)
      .input('OfferCategory', sql.NVarChar(20), offerCategory)
      .input('DiscountType', sql.NVarChar(20), discountType)
      .input('DiscountValue', sql.Decimal(10, 2), discountValue)
      .input('MinOrderAmount', sql.Decimal(10, 2), minOrderAmount)
      .input('BannerUrl', sql.NVarChar(500), text(body.bannerUrl, 500))
      .input('ValidFrom', sql.Date, validFrom)
      .input('ValidTill', sql.Date, validTill)
      .input('IsPublic', sql.Bit, isPublic)
      .input('OncePerDay', sql.Bit, oncePerDay)
      .input('FreeDelivery', sql.Bit, freeDelivery)
      .input('BuyProductId', sql.Int, buyProductId)
      .input('BuyQuantity', sql.Int, buyQuantity)
      .input('RewardProductId', sql.Int, rewardProductId)
      .input('RewardQuantity', sql.Int, rewardQuantity)
      .input(
        'TermsAndConditions',
        sql.NVarChar(500),
        text(body.termsAndConditions, 500)
      )
      .query(`
        INSERT INTO OffersAndPromos (
          Title,
          PromoCode,
          OfferType,
          OfferCategory,
          DiscountType,
          DiscountValue,
          MinOrderAmount,
          BannerUrl,
          ValidFrom,
          ValidTill,
          IsPublic,
          OncePerDay,
          FreeDelivery,
          BuyProductId,
          BuyQuantity,
          RewardProductId,
          RewardQuantity,
          TermsAndConditions
        ) VALUES (
          @Title,
          @PromoCode,
          @OfferType,
          @OfferCategory,
          @DiscountType,
          @DiscountValue,
          @MinOrderAmount,
          @BannerUrl,
          @ValidFrom,
          @ValidTill,
          @IsPublic,
          @OncePerDay,
          @FreeDelivery,
          @BuyProductId,
          @BuyQuantity,
          @RewardProductId,
          @RewardQuantity,
          @TermsAndConditions
        )
      `);

    invalidateHomeCache();

    return res.status(201).json({
      success: true,
      message: 'Offer created successfully.',
    });
  } catch (error) {
    console.error('Error creating offer:', error);
    if (error.number === 2627 || error.number === 2601) {
      return res.status(400).json({
        success: false,
        message: 'Promo code already exists. Choose a unique code.',
      });
    }
    return res.status(500).json({
      success: false,
      message: 'Failed to create offer.',
    });
  }
};

const setOfferVisibility = async (req, res) => {
  try {
    const offerId = positiveInt(req.params.id);
    const rawVisibility = req.body?.isPublic;
    const validBoolean =
      rawVisibility === true ||
      rawVisibility === false ||
      rawVisibility === 1 ||
      rawVisibility === 0 ||
      String(rawVisibility).toLowerCase() === 'true' ||
      String(rawVisibility).toLowerCase() === 'false';

    if (!offerId || !validBoolean) {
      return res.status(400).json({
        success: false,
        message: 'A valid offer and customer visibility value are required.',
      });
    }

    const pool = await poolPromise;
    const result = await pool.request()
      .input('OfferId', sql.Int, offerId)
      .input('IsPublic', sql.Bit, bool(rawVisibility, false))
      .query(`
        UPDATE OffersAndPromos
        SET IsPublic = @IsPublic
        OUTPUT INSERTED.OfferId, INSERTED.IsPublic
        WHERE OfferId = @OfferId
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Offer not found.' });
    }

    invalidateHomeCache();

    return res.status(200).json({
      success: true,
      message: bool(rawVisibility, false)
        ? 'Offer is now visible in the customer app.'
        : 'Offer is now available by code only.',
      data: result.recordset[0],
    });
  } catch (error) {
    console.error('Error updating offer visibility:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update customer visibility.',
    });
  }
};

const toggleOfferStatus = async (req, res) => {
  try {
    const offerId = positiveInt(req.params.id);
    if (!offerId) {
      return res.status(400).json({ success: false, message: 'Invalid offer.' });
    }

    const pool = await poolPromise;
    const result = await pool.request()
      .input('OfferId', sql.Int, offerId)
      .query(`
        UPDATE OffersAndPromos
        SET IsActive = CASE WHEN IsActive = 1 THEN 0 ELSE 1 END
        OUTPUT INSERTED.OfferId, INSERTED.IsActive
        WHERE OfferId = @OfferId
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Offer not found.' });
    }

    invalidateHomeCache();

    return res.status(200).json({
      success: true,
      message: 'Offer status updated.',
      data: result.recordset[0],
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to update offer status.',
    });
  }
};

const deleteOffer = async (req, res) => {
  try {
    const offerId = positiveInt(req.params.id);
    if (!offerId) {
      return res.status(400).json({ success: false, message: 'Invalid offer.' });
    }

    const pool = await poolPromise;
    const result = await pool.request()
      .input('OfferId', sql.Int, offerId)
      .query(`
        DELETE FROM OffersAndPromos
        OUTPUT DELETED.OfferId
        WHERE OfferId = @OfferId
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Offer not found.' });
    }

    invalidateHomeCache();

    return res.status(200).json({ success: true, message: 'Offer deleted.' });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to delete offer.' });
  }
};

module.exports = {
  getAllOffers,
  createOffer,
  setOfferVisibility,
  toggleOfferStatus,
  deleteOffer,
};
