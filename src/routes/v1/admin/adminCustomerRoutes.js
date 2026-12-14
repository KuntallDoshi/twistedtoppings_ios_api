const express = require('express');
const router = express.Router();

const adminAuthHandler = require('../../../middlewares/adminAuthHandler');
const {
  getAppCustomers,
} = require('../../../controllers/admin/adminCustomerController');

router.use(adminAuthHandler);

// GET /api/v1/admin/customers?page=1&limit=20&search=...
router.get('/', getAppCustomers);

module.exports = router;
