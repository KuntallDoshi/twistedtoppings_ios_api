const express = require('express');

const adminAuthHandler =
  require('../../../middlewares/adminAuthHandler');

const {
  getSchemes,
  createScheme,
  redeemVoucher,
} = require('../../../controllers/admin/adminQrController');

const {
  getVoucherHistory,
  getVoucherHistorySummary,
  getSchemeHistorySummary,
} = require('../../../controllers/admin/adminQrHistoryController');

const router = express.Router();

router.use(adminAuthHandler);

// Existing QR scheme/scanner APIs.
router.get('/schemes', getSchemes);
router.post('/schemes', createScheme);
router.post('/redeem', redeemVoucher);

// New admin history APIs.
router.get('/vouchers/summary', getVoucherHistorySummary);
router.get('/vouchers/schemes-summary', getSchemeHistorySummary);
router.get('/vouchers', getVoucherHistory);

module.exports = router;
