const NodeCache = require('node-cache');

// stdTTL: default time-to-live in seconds (1 hour)
// checkperiod: automatic delete check every 10 minutes
const appCache = new NodeCache({ stdTTL: 3600, checkperiod: 600 });

console.log('✅ In-Memory NodeCache initialized.');

module.exports = appCache;