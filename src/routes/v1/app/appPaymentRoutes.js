const express =
  require('express');

const {
  initiateHdfcPayment,
  cancelHdfcPayment,
  checkHdfcPaymentStatus,
} = require(
  '../../../controllers/app/appPaymentController'
);

const router =
  express.Router();


router.post(
  '/hdfc/initiate',
  initiateHdfcPayment
);


router.get(
  '/hdfc/:orderId/status',
  checkHdfcPaymentStatus
);


router.post(
  '/hdfc/:orderId/cancel',
  cancelHdfcPayment
);


module.exports =
  router;
