const express = require('express');

const {
  submitContactEnquiry,
} = require(
  '../../../controllers/public/contactController'
);

const router = express.Router();


// POST
// /api/v1/public/contact

router.post(
  '/',
  submitContactEnquiry
);


module.exports = router;