const express = require('express');
const adminAuthHandler = require('../../../middlewares/adminAuthHandler');
const {
  getStoreStatus,
  setStoreStatus,
} = require('../../../controllers/admin/adminStoreController');

const router = express.Router();
router.use(adminAuthHandler);
router.get('/', getStoreStatus);
router.put('/', setStoreStatus);

module.exports = router;
