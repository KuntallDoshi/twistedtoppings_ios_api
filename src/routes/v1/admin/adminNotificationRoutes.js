const express = require('express');

const adminAuthHandler =
  require('../../../middlewares/adminAuthHandler');

const {
  sendAdminNotification,
  getNotificationHistory,
} = require(
  '../../../controllers/admin/adminNotificationController'
);

const router = express.Router();

// Every notification sent manually from Admin
// requires an authenticated Admin/Staff session.
router.use(adminAuthHandler);

router.post(
  '/send',
  sendAdminNotification,
);

router.get(
  '/history',
  getNotificationHistory,
);

module.exports = router;
