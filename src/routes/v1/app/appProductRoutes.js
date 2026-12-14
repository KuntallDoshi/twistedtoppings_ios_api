const express = require('express');
const router = express.Router();

const {
  getProductAddons,
} = require('../../../controllers/app/appProductController');

const {
  getProductVariants,
} = require('../../../controllers/app/appProductVariantController');

// Product size / price variants such as Regular, Medium and Large.
router.get('/:productId/variants', getProductVariants);

// Existing add-on groups / customization options.
router.get('/:productId/addons', getProductAddons);

module.exports = router;
