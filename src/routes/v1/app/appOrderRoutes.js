const express = require('express');
const router = express.Router();

const {
  previewCheckout,
  placeOrder,
  getUserOrders,
  getActiveUserOrder,
  getUserOrderDetails,
} = require('../../../controllers/app/appOrderController');

const {
  cancelUserOrder,
  getOrderReview,
  upsertOrderReview,
} = require('../../../controllers/app/appOrderLifecycleController');

// ==========================================
// CHECKOUT
// ==========================================

router.post('/preview', previewCheckout);

router.post('/', placeOrder);

// ==========================================
// USER ORDERS
// ==========================================

router.get(
  '/user/:userId',
  getUserOrders,
);

router.get(
  '/user/:userId/active',
  getActiveUserOrder,
);

// ==========================================
// CANCELLATION
// ==========================================

router.patch(
  '/:orderId/cancel',
  cancelUserOrder,
);

// ==========================================
// REVIEW / RATING
// ==========================================

router.get(
  '/:orderId/review',
  getOrderReview,
);

router.put(
  '/:orderId/review',
  upsertOrderReview,
);

// ==========================================
// ORDER DETAILS
// KEEP GENERIC ROUTE LAST
// ==========================================

router.get(
  '/:orderId',
  getUserOrderDetails,
);

module.exports = router;
