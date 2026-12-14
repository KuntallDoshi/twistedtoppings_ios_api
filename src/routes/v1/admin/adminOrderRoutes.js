const express = require('express');
const router = express.Router();

const adminAuthHandler = require('../../../middlewares/adminAuthHandler');

// =====================================================
// EXISTING ORDER CONTROLLER
// =====================================================

const {
  getOrders,
  updateOrderStatus,
  getOrderDetails,
} = require('../../../controllers/admin/adminOrderController');

// =====================================================
// ORDER CANCELLATION + REVIEW CONTROLLER
// =====================================================

const {
  cancelAdminOrder,
  getAdminOrderReview,
} = require('../../../controllers/admin/adminOrderLifecycleController');

// =====================================================
// AUTHENTICATION
// =====================================================

// All endpoints require Admin / Store Staff JWT
router.use(adminAuthHandler);

// =====================================================
// ORDER ROUTES
// =====================================================

/**
 * GET
 * /api/v1/admin/orders
 *
 * Optional:
 * /api/v1/admin/orders?status=Pending
 * /api/v1/admin/orders?status=Preparing
 * /api/v1/admin/orders?status=Dispatched
 * /api/v1/admin/orders?status=OnWay
 * /api/v1/admin/orders?status=Delivered
 * /api/v1/admin/orders?status=Cancelled
 */
router.get('/', getOrders);

/**
 * PATCH
 * /api/v1/admin/orders/:orderId/cancel
 *
 * Admin cancels order with mandatory reason.
 *
 * Example body:
 * {
 *   "reasonCode": "ITEM_UNAVAILABLE",
 *   "reason": "Cheese stock unavailable"
 * }
 */
router.patch(
  '/:orderId/cancel',
  cancelAdminOrder,
);

/**
 * GET
 * /api/v1/admin/orders/:orderId/review
 *
 * Get customer review/rating for delivered order.
 */
router.get(
  '/:orderId/review',
  getAdminOrderReview,
);

/**
 * PATCH
 * /api/v1/admin/orders/:orderId/status
 *
 * Existing order status flow:
 *
 * Pending
 *    ↓
 * Preparing
 *    ↓
 * Dispatched
 *    ↓
 * OnWay
 *    ↓
 * Delivered
 *
 * OnWay is shown as "Out for Delivery" in UI.
 */
router.patch(
  '/:orderId/status',
  updateOrderStatus,
);

/**
 * GET
 * /api/v1/admin/orders/:orderId
 *
 * Complete order details.
 *
 * IMPORTANT:
 * Keep this route AFTER:
 *
 * /:orderId/cancel
 * /:orderId/review
 * /:orderId/status
 */
router.get(
  '/:orderId',
  getOrderDetails,
);

module.exports = router;