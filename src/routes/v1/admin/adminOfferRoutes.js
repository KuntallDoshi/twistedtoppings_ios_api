const express = require('express');
const router = express.Router();
const adminAuthHandler = require('../../../middlewares/adminAuthHandler');
const {
  getAllOffers,
  createOffer,
  setOfferVisibility,
  toggleOfferStatus,
  deleteOffer
} = require('../../../controllers/admin/adminOfferController');

router.use(adminAuthHandler);

router.get('/', getAllOffers);
router.post('/', createOffer);
router.patch('/:id/visibility', setOfferVisibility);
router.patch('/:id/toggle', toggleOfferStatus);
router.delete('/:id', deleteOffer);

module.exports = router;
