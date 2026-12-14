const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

require('dotenv').config();
const contactRoutes = require(
  './routes/v1/public/contactRoutes'
);

const {
  hdfcReturn,
} = require(
  './controllers/public/hdfcReturnController'
);
// =====================================================
// 🔴 ADMIN PANEL ROUTE IMPORTS
// =====================================================

const adminNotificationRoutes = require(
  './routes/v1/admin/adminNotificationRoutes',
);

const adminAuthRoutes = require(
  './routes/v1/admin/adminAuthRoutes',
);

const adminProductRoutes = require(
  './routes/v1/admin/adminProductRoutes',
);

const adminQrRoutes = require(
  './routes/v1/admin/adminQrRoutes',
);

const adminOrderRoutes = require(
  './routes/v1/admin/adminOrderRoutes',
);

const adminCorporateRoutes = require(
  './routes/v1/admin/adminCorporateRoutes',
);

const adminDashboardRoutes = require(
  './routes/v1/admin/adminDashboardRoutes',
);

const adminCategoryRoutes = require(
  './routes/v1/admin/adminCategoryRoutes',
);

const adminUploadRoutes = require(
  './routes/v1/admin/adminUploadRoutes',
);

const adminOfferRoutes = require(
  './routes/v1/admin/adminOfferRoutes',
);

const adminCustomerRoutes = require(
  './routes/v1/admin/adminCustomerRoutes',
);

const adminUserRoutes = require(
  './routes/v1/admin/adminUserRoutes',
);

const adminStoreRoutes = require(
  './routes/v1/admin/adminStoreRoutes',
);

// =====================================================
// 🟢 MOBILE APP ROUTE IMPORTS
// =====================================================
const appPaymentRoutes =
  require(
    './routes/v1/app/appPaymentRoutes'
  );

const userAuthRoutes = require(
  './routes/v1/app/userAuthRoutes',
);

const appHomeRoutes = require(
  './routes/v1/app/appHomeRoutes',
);

const appQrRoutes = require(
  './routes/v1/app/appQrRoutes',
);

const appProductRoutes = require(
  './routes/v1/app/appProductRoutes',
);

const appAccountRoutes = require(
  './routes/v1/app/appAccountRoutes',
);

const appOfferRoutes = require(
  './routes/v1/app/appOfferRoutes',
);

const appOrderRoutes = require(
  './routes/v1/app/appOrderRoutes',
);

const appCorporateRoutes = require(
  './routes/v1/app/appCorporateRoutes',
);

const appStoreRoutes = require(
  './routes/v1/app/appStoreRoutes',
);

// =====================================================
// EXPRESS APP
// =====================================================

const app = express();

// =====================================================
// 🛡️ SECURITY & REQUEST PARSING
// =====================================================

app.use(helmet());

app.use(
  cors({
    origin: true,
    credentials: true,
  }),
);

app.use(
  express.json({
    limit: '10mb',
  }),
);

app.use(
  express.urlencoded({
    extended: true,
    limit: '10mb',
  }),
);

// =====================================================
// 📁 STATIC UPLOADS
// =====================================================

app.use(
  '/uploads',
  express.static('uploads'),
);

// =====================================================
// 🏥 HEALTH CHECK
// =====================================================

app.get('/health', (req, res) => {
  return res.status(200).json({
    status: 'UP',
    brand: 'Twisted Toppings',
    message: 'Backend API is running smoothly.',
    timestamp: new Date().toISOString(),
  });
});

// =====================================================
// 🔴 ADMIN PANEL APIs
// =====================================================
app
  .route('/api/v1/public/payments/hdfc/return')
  .get(hdfcReturn)
  .post(hdfcReturn);


app.use(
  '/api/v1/app/payments',
  appPaymentRoutes
);
app.use(
  '/api/v1/public/contact',
  contactRoutes
);
/**
 * Notifications
 *
 * /api/v1/admin/notifications
 */
app.use(
  '/api/v1/admin/notifications',
  adminNotificationRoutes,
);

/**
 * Admin Authentication
 *
 * /api/v1/admin/auth
 */
app.use(
  '/api/v1/admin/auth',
  adminAuthRoutes,
);

/**
 * Products
 *
 * /api/v1/admin/products
 */
app.use(
  '/api/v1/admin/products',
  adminProductRoutes,
);

/**
 * QR Schemes
 *
 * /api/v1/admin/qr
 */
app.use(
  '/api/v1/admin/qr',
  adminQrRoutes,
);

/**
 * Orders
 *
 * Existing:
 * GET   /api/v1/admin/orders
 * GET   /api/v1/admin/orders/:orderId
 * PATCH /api/v1/admin/orders/:orderId/status
 *
 * New:
 * PATCH /api/v1/admin/orders/:orderId/cancel
 * GET   /api/v1/admin/orders/:orderId/review
 */
app.use(
  '/api/v1/admin/orders',
  adminOrderRoutes,
);

/**
 * Corporate Orders
 */
app.use(
  '/api/v1/admin/corporate',
  adminCorporateRoutes,
);

/**
 * Dashboard
 */
app.use(
  '/api/v1/admin/dashboard',
  adminDashboardRoutes,
);

/**
 * Categories
 */
app.use(
  '/api/v1/admin/categories',
  adminCategoryRoutes,
);

/**
 * Upload
 */
app.use(
  '/api/v1/admin/upload',
  adminUploadRoutes,
);

/**
 * Offers / Promo Codes
 */
app.use(
  '/api/v1/admin/offers',
  adminOfferRoutes,
);

/**
 * App Customers
 */
app.use(
  '/api/v1/admin/customers',
  adminCustomerRoutes,
);

/**
 * Admin User Master
 */
app.use(
  '/api/v1/admin/users',
  adminUserRoutes,
);

app.use(
  '/api/v1/admin/store-status',
  adminStoreRoutes,
);

// =====================================================
// 🟢 CUSTOMER MOBILE APP APIs
// =====================================================

/**
 * Authentication
 */
app.use(
  '/api/v1/app/auth',
  userAuthRoutes,
);

/**
 * Home
 */
app.use(
  '/api/v1/app/home',
  appHomeRoutes,
);

app.use(
  '/api/v1/app/store-status',
  appStoreRoutes,
);

/**
 * QR Vouchers
 */
app.use(
  '/api/v1/app/qr',
  appQrRoutes,
);

/**
 * Products + Variants + Add-ons
 */
app.use(
  '/api/v1/app/products',
  appProductRoutes,
);

/**
 * Profile + Saved Addresses
 */
app.use(
  '/api/v1/app/account',
  appAccountRoutes,
);

/**
 * Offers + Coupons
 */
app.use(
  '/api/v1/app/offers',
  appOfferRoutes,
);

/**
 * Orders / Checkout / History
 *
 * Existing:
 *
 * POST /api/v1/app/orders/preview
 * POST /api/v1/app/orders
 * GET  /api/v1/app/orders/user/:userId
 * GET  /api/v1/app/orders/:orderId
 *
 * New:
 *
 * PATCH /api/v1/app/orders/:orderId/cancel
 * GET   /api/v1/app/orders/:orderId/review
 * PUT   /api/v1/app/orders/:orderId/review
 */
app.use(
  '/api/v1/app/orders',
  appOrderRoutes,
);

/**
 * Corporate Inquiry
 */
app.use(
  '/api/v1/app/corporate',
  appCorporateRoutes,
);

// =====================================================
// ⚠️ API 404 HANDLER
// MUST ALWAYS BE AFTER ALL API ROUTES
// =====================================================

app.use((req, res) => {
  return res.status(404).json({
    success: false,
    message:
      `API Endpoint Not Found - [${req.method}] ${req.originalUrl}`,
  });
});

// =====================================================
// 💥 GLOBAL ERROR HANDLER
// MUST BE LAST
// =====================================================

app.use((err, req, res, next) => {
  console.error(
    'Unhandled Server Error:',
    err.stack || err,
  );

  return res
    .status(err.status || 500)
    .json({
      success: false,
      message:
        err.message ||
        'Internal Server Error',
    });
});

module.exports = app;
