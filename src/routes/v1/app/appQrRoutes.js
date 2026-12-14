const express = require('express');

const {
  purchaseVoucher,
  getUserVouchers,
  getVoucherByCode,
} = require('../../../controllers/app/appQrController');

const {
  initiateQrHdfcPayment,
  checkQrHdfcPaymentStatus,
} = require('../../../controllers/app/appQrPaymentController');

const router = express.Router();

// Legacy endpoint retained only to return a payment-required response.
router.post('/purchase', purchaseVoucher);

// POST /api/v1/app/qr/payments/hdfc/initiate
router.post(
  '/payments/hdfc/initiate',
  initiateQrHdfcPayment
);

// GET /api/v1/app/qr/payments/hdfc/:purchaseRequestId/status?userId=123
router.get(
  '/payments/hdfc/:purchaseRequestId/status',
  checkQrHdfcPaymentStatus
);

// GET /api/v1/app/qr/vouchers?userId=123
router.get('/vouchers', getUserVouchers);

// GET /api/v1/app/qr/vouchers/TT-ABC...?userId=123
router.get('/vouchers/:voucherCode', getVoucherByCode);

module.exports = router;
