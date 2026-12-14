const {
  STORE_CLOSURE_REASONS,
  getStoreAvailability,
  updateStoreAvailability,
} = require('../../services/storeAvailabilityService');
const { invalidateHomeCache } = require('../../utils/homeCache');
const { queueNotification } = require('../../notifications/notificationQueueService');
const { processNotificationById } = require('../../notifications/notificationWorker');

const reasonOptions = () => Object.entries(STORE_CLOSURE_REASONS).map(
  ([code, value]) => ({ code, label: value.label, message: value.message }),
);

const getStoreStatus = async (req, res) => {
  try {
    const status = await getStoreAvailability();
    return res.status(200).json({
      success: true,
      data: { ...status, reasons: reasonOptions() },
    });
  } catch (error) {
    console.error('Admin get store status error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load store status.' });
  }
};

const setStoreStatus = async (req, res) => {
  try {
    if (typeof req.body?.isOpen !== 'boolean') {
      return res.status(400).json({ success: false, message: 'isOpen must be true or false.' });
    }

    const result = await updateStoreAvailability({
      isOpen: req.body.isOpen,
      reasonCode: req.body.reasonCode,
      reopensAt: req.body.reopensAt,
      adminId: req.admin.adminId,
    });
    invalidateHomeCache();

    let notification = null;
    if (result.justClosed) {
      try {
        const notificationId = await queueNotification({
          type: 'store_status',
          audienceType: 'all',
          title: 'Twisted Toppings is temporarily closed',
          message: result.status.reason,
          createdByAdminId: req.admin.adminId,
          data: {
            type: 'STORE_STATUS',
            isOpen: false,
            reasonCode: result.status.reasonCode,
            reason: result.status.reason,
            reopensAt: result.status.reopensAt,
          },
        });
        const delivery = await processNotificationById(notificationId);
        notification = {
          notificationId,
          deliveryStatus: delivery.success ? 'Sent' : (delivery.pending ? 'Processing' : 'Failed'),
        };
      } catch (notificationError) {
        console.error('Store closure notification error:', notificationError);
        notification = { deliveryStatus: 'Failed' };
      }
    }

    const pushFailed = notification?.deliveryStatus === 'Failed';

    return res.status(200).json({
      success: true,
      message: result.status.isOpen
        ? 'Store is open and accepting orders.'
        : pushFailed
          ? 'Store is closed, but the push notification could not be delivered. Check notification history.'
          : 'Store is closed. Customers will see the selected reason.',
      data: {
        ...result.status,
        reasons: reasonOptions(),
        notification,
      },
    });
  } catch (error) {
    console.error('Admin set store status error:', error);
    return res.status(error.status || 500).json({
      success: false,
      code: error.code || 'STORE_STATUS_UPDATE_FAILED',
      message: error.message || 'Unable to update store status.',
    });
  }
};

module.exports = { getStoreStatus, setStoreStatus };
