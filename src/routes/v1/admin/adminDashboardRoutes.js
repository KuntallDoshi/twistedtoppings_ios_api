const express = require('express');
const router = express.Router();
const adminAuthHandler = require('../../../middlewares/adminAuthHandler');
const { getDashboardStats } = require('../../../controllers/admin/adminDashboardController');

// Secure route with Admin JWT Handler
router.use(adminAuthHandler);

// GET: /api/v1/admin/dashboard/stats
router.get('/stats', getDashboardStats);

module.exports = router;