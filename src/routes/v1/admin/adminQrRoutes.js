const express = require('express');

const adminAuthHandler = require(
  '../../../middlewares/adminAuthHandler'
);

const {
  getSchemes,
  createScheme,
  updateScheme,
  updateSchemeStatus,
  deleteScheme,

  // QR HISTORY
  getVoucherHistory,
  getVoucherHistorySummary,
  getVoucherSchemesSummary,

  redeemVoucher,
} = require(
  '../../../controllers/admin/adminQrController'
);

const {
  qrSchemeBannerUpload,
} = require(
  '../../../middlewares/qrSchemeUpload'
);

const router = express.Router();


// ============================================================
// ADMIN AUTH
// ============================================================

router.use(adminAuthHandler);


// ============================================================
// QR VOUCHER HISTORY
// ============================================================

// IMPORTANT:
//
// Your Flutter frontend uses:
//
// /qr/vouchers
// /qr/vouchers/summary
// /qr/vouchers/schemes-summary
//
// So backend MUST expose these exact paths.


// ------------------------------------------------------------
// Overall statistics
//
// GET
// /api/v1/admin/qr/vouchers/summary
// ------------------------------------------------------------

router.get(
  '/vouchers/summary',
  getVoucherHistorySummary
);


// ------------------------------------------------------------
// Scheme-wise statistics
//
// GET
// /api/v1/admin/qr/vouchers/schemes-summary
// ------------------------------------------------------------

router.get(
  '/vouchers/schemes-summary',
  getVoucherSchemesSummary
);


// ------------------------------------------------------------
// Voucher purchase / redemption history
//
// GET
// /api/v1/admin/qr/vouchers
//
// Examples:
//
// ?page=1&limit=20&status=all
//
// ?page=1&limit=20&status=active
//
// ?page=1&limit=20&status=redeemed
//
// ?schemeId=1
//
// ?search=Kuntal
// ------------------------------------------------------------

router.get(
  '/vouchers',
  getVoucherHistory
);


// ============================================================
// QR SCHEME MANAGEMENT
// ============================================================


// GET
// /api/v1/admin/qr/schemes

router.get(
  '/schemes',
  getSchemes
);


// POST
// /api/v1/admin/qr/schemes

router.post(
  '/schemes',
  qrSchemeBannerUpload,
  createScheme
);


// PUT
// /api/v1/admin/qr/schemes/:schemeId

router.put(
  '/schemes/:schemeId',
  qrSchemeBannerUpload,
  updateScheme
);


// PATCH
// /api/v1/admin/qr/schemes/:schemeId/status

router.patch(
  '/schemes/:schemeId/status',
  updateSchemeStatus
);


// DELETE
// /api/v1/admin/qr/schemes/:schemeId

router.delete(
  '/schemes/:schemeId',
  deleteScheme
);


// ============================================================
// QR REDEEM
// ============================================================

// POST
// /api/v1/admin/qr/redeem

router.post(
  '/redeem',
  redeemVoucher
);


module.exports = router;