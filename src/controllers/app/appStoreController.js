const { getStoreAvailability } = require('../../services/storeAvailabilityService');

const getStoreStatus = async (req, res) => {
  try {
    const status = await getStoreAvailability();
    return res.status(200).json({ success: true, data: status });
  } catch (error) {
    console.error('App get store status error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load store status.' });
  }
};

module.exports = { getStoreStatus };
