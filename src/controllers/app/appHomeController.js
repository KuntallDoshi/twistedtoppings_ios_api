const { poolPromise } = require('../../config/db');
const {
  getHomeCache,
  setHomeCache,
} = require('../../utils/homeCache');
const {
  getQrSchemaCapabilities,
} = require('../../utils/qrSchemaCapabilities');
const {
  activeOfferWhere,
} = require('../../services/offerService');
const {
  getStoreAvailability,
} = require('../../services/storeAvailabilityService');

const TABLES = {
  offers: '[TwistedToppings_app].[OffersAndPromos]',
  schemes: '[TwistedToppings_app].[QRSchemes]',
  categories: '[TwistedToppings_app].[Categories]',
  products: '[TwistedToppings_app].[Products]',
};

const getHomeData = async (req, res) => {
  try {
    const cachedData = getHomeCache();
    if (cachedData) {
      return res.status(200).json({
        success: true,
        data: cachedData,
      });
    }

    const pool = await poolPromise;
    const schema = await getQrSchemaCapabilities(pool);

    // IMPORTANT:
    // Your current QRSchemes table does not yet have BannerUrl.
    // Until the SQL migration is run, return NULL instead of crashing Home.
    const schemeBannerColumn = schema.hasSchemeBannerUrl
      ? 'BannerUrl'
      : 'CAST(NULL AS NVARCHAR(500)) AS BannerUrl';

    const [promos, qrSchemes, categories, products, storeStatus] = await Promise.all([
      pool.request().query(`
        SELECT
          o.Title,
          o.PromoCode,
          o.DiscountValue,
          o.DiscountType,
          o.MinOrderAmount,
          o.BannerUrl,
          o.ValidFrom,
          o.ValidTill,
          ISNULL(o.OfferType, 'DISCOUNT') AS OfferType,
          ISNULL(o.OfferCategory, 'STANDARD') AS OfferCategory,
          o.RewardProductId
        FROM ${TABLES.offers} o
        WHERE ISNULL(o.IsPublic, 1) = 1
          AND ${activeOfferWhere('o')}
        ORDER BY o.CreatedAt DESC
      `),

      pool.request().query(`
        SELECT
          SchemeId,
          Title,
          Price,
          OfferDetails,
          ${schemeBannerColumn}
        FROM ${TABLES.schemes}
        WHERE IsActive = 1
        ORDER BY CreatedAt DESC
      `),

      pool.request().query(`
        SELECT
          CategoryId,
          CategoryName AS Name,
          ImageUrl
        FROM ${TABLES.categories}
        ORDER BY CategoryName ASC
      `),

      pool.request().query(`
        SELECT
          ProductId,
          Name,
          Description,
          Price,
          ImageUrl,
          Category AS CategoryName
        FROM ${TABLES.products}
        WHERE IsAvailable = 1
           OR IsAvailable IS NULL
        ORDER BY Category ASC, Name ASC
      `),

      getStoreAvailability(),
    ]);

    const data = {
      promos: promos.recordset || [],
      qrSchemes: qrSchemes.recordset || [],
      categories: categories.recordset || [],
      products: products.recordset || [],
      storeStatus,
    };

    setHomeCache(data);

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error('Home Data Error:', error);

    return res.status(500).json({
      success: false,
      message: 'Server error fetching home data.',
      data: {
        promos: [],
        qrSchemes: [],
        categories: [],
        products: [],
      },
    });
  }
};

module.exports = {
  getHomeData,
};
