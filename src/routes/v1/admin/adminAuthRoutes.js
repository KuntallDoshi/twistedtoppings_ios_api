const express = require('express');
const router = express.Router();
const { adminLogin } = require('../../../controllers/admin/adminAuthController');
const adminAuthHandler = require('../../../middlewares/adminAuthHandler');

// POST: /api/v1/admin/auth/login
router.post('/login', adminLogin);

// GET: /api/v1/admin/auth/profile - Example of a protected admin route
router.get('/profile', adminAuthHandler, (req, res) => {
  res.status(200).json({
    success: true,
    message: 'Profile fetched successfully',
    admin: req.admin // The payload extracted from the token by the middleware
  });
});

module.exports = router;