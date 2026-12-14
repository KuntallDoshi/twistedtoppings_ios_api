const express = require('express');
const router = express.Router();
const {
  checkMobile,
  requestOtp,
  verifyLoginOtp,
  auditLogin,
  registerUser,
} = require('../../../controllers/app/userAuthController');

router.post('/check-mobile', checkMobile);
router.post('/otp/request', requestOtp);
router.post('/otp/verify', verifyLoginOtp);
router.post('/audit-login', auditLogin);
router.post('/register', registerUser);

module.exports = router;
