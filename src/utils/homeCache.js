const appCache = require('../config/cache');

const HOME_CACHE_KEY = 'user_products_menu';
const DEFAULT_TTL_SECONDS = 60;

const getHomeCacheTtl = () => {
  const parsed = Number.parseInt(
    process.env.HOME_CACHE_TTL_SECONDS || '',
    10,
  );

  return Number.isInteger(parsed) && parsed > 0
    ? parsed
    : DEFAULT_TTL_SECONDS;
};

const getHomeCache = () => appCache.get(HOME_CACHE_KEY);

const setHomeCache = (data) => {
  appCache.set(HOME_CACHE_KEY, data, getHomeCacheTtl());
};

const invalidateHomeCache = () => {
  appCache.del(HOME_CACHE_KEY);
};

module.exports = {
  HOME_CACHE_KEY,
  getHomeCache,
  setHomeCache,
  invalidateHomeCache,
};
