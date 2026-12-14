const express = require('express');
const router = express.Router();
const adminAuthHandler = require('../../../middlewares/adminAuthHandler');
const {
  getInquiries,
  updateInquiryStatus,
  getCorporateOffers,
  createCorporateOffer,
  toggleOfferStatus
} = require('../../../controllers/admin/adminCorporateController');

router.use(adminAuthHandler);

router.get('/inquiries', getInquiries);
router.patch('/inquiries/:id/status', updateInquiryStatus);

router.get('/offers', getCorporateOffers);
router.post('/offers', createCorporateOffer);
router.patch('/offers/:id/toggle', toggleOfferStatus);

module.exports = router;