
const appCache = require('../config/cache');

const keyForProduct = (productId) =>
  `mobile_product_addons_${productId}`;

const getProductAddonCache = (productId) =>
  appCache.get(keyForProduct(productId));

const setProductAddonCache = (productId, value) => {
  const parsed = Number.parseInt(
    process.env.PRODUCT_ADDON_CACHE_TTL_SECONDS || '120',
    10
  );

  appCache.set(
    keyForProduct(productId),
    value,
    Number.isInteger(parsed) && parsed > 0 ? parsed : 120
  );
};

const invalidateProductAddonCache = (productId) => {
  appCache.del(keyForProduct(productId));
};

module.exports = {
  getProductAddonCache,
  setProductAddonCache,
  invalidateProductAddonCache,
};
