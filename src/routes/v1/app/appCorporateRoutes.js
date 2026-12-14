const express = require('express');
const router = express.Router();

const {
  getActiveCorporateOffers,
  createCorporateInquiry,
} = require('../../../controllers/app/appCorporateController');

// Current mobile authentication is local-session based and does not yet use a
// customer JWT middleware. createCorporateInquiry still re-validates userId
// against Users and does not trust Flutter for customer name/mobile.
router.get('/offers', getActiveCorporateOffers);
router.post('/inquiries', createCorporateInquiry);

module.exports = router;
