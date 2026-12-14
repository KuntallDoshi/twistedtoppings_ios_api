const express = require('express');
const { getStoreStatus } = require('../../../controllers/app/appStoreController');

const router = express.Router();
router.get('/', getStoreStatus);

module.exports = router;
