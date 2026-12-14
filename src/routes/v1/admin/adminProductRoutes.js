const express = require('express');
const router = express.Router();

const adminAuthHandler =
  require('../../../middlewares/adminAuthHandler');

const {
  requirePermission,
} = require('../../../middlewares/adminPermissionHandler');

const {
  ADMIN_PERMISSIONS,
} = require('../../../constants/adminPermissions');

const {
  getAdminProducts,
  addProduct,
  updateProduct,
  toggleProductAvailability,
  deleteProduct,
} = require('../../../controllers/admin/adminProductController');

const {
  getProductAddonsAdmin,
  saveProductAddonsAdmin,
} = require('../../../controllers/admin/adminProductAddonController');

const {
  getProductVariantsAdmin,
  createProductVariantAdmin,
  updateProductVariantAdmin,
  toggleProductVariantAvailabilityAdmin,
  deleteProductVariantAdmin,
  createProductWithVariantsAdmin,
} = require('../../../controllers/admin/adminProductVariantController');

router.use(
  adminAuthHandler,
  requirePermission(
    ADMIN_PERMISSIONS.MENU,
  ),
);

router.get('/', getAdminProducts);
router.post('/', addProduct);

// Add Product form can save a new product + initial variants atomically.
router.post(
  '/with-variants',
  createProductWithVariantsAdmin,
);

// Product-wise size/variant management.
router.get(
  '/:productId/variants',
  getProductVariantsAdmin,
);

router.post(
  '/:productId/variants',
  createProductVariantAdmin,
);

router.put(
  '/:productId/variants/:variantId',
  updateProductVariantAdmin,
);

router.patch(
  '/:productId/variants/:variantId/status',
  toggleProductVariantAvailabilityAdmin,
);

router.delete(
  '/:productId/variants/:variantId',
  deleteProductVariantAdmin,
);

// Existing product add-ons remain unchanged.
router.get(
  '/:productId/addons',
  getProductAddonsAdmin,
);

router.put(
  '/:productId/addons',
  saveProductAddonsAdmin,
);

router.put(
  '/:productId',
  updateProduct,
);

router.patch(
  '/:productId/status',
  toggleProductAvailability,
);

router.delete(
  '/:productId',
  deleteProduct,
);

module.exports = router;
