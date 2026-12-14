require('dotenv').config();

const appId = String(
  process.env.ONESIGNAL_APP_ID || ''
).trim();

const appApiKey = String(
  process.env.ONESIGNAL_APP_API_KEY || ''
).trim();

// New OneSignal apps use "Active Subscriptions" for the default push
// audience. Keep this configurable so an older app with a custom/default
// segment name can override it without a code change.
const broadcastSegment = String(
  process.env.ONESIGNAL_BROADCAST_SEGMENT || 'Active Subscriptions'
).trim();

const uuidRegex =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isConfigured =
  uuidRegex.test(appId) &&
  appApiKey.length > 20;

if (!isConfigured) {
  console.warn(
    '⚠️ OneSignal configuration invalid.'
  );

  console.warn(
    'Check ONESIGNAL_APP_ID and ONESIGNAL_APP_API_KEY.'
  );
}

module.exports = {
  appId,
  appApiKey,
  broadcastSegment,
  isConfigured,
};
