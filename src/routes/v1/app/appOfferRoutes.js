
const express = require('express');
const router = express.Router();

const {
  getActiveOffers,
  validateOffer,
} = require('../../../controllers/app/appOfferController');

router.get('/', getActiveOffers);
router.post('/validate', validateOffer);

module.exports = router;
