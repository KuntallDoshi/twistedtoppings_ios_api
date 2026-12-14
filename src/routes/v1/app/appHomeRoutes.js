const express = require('express');
const router = express.Router();
const { getHomeData } = require('../../../controllers/app/appHomeController');

router.get('/', getHomeData);

module.exports = router;