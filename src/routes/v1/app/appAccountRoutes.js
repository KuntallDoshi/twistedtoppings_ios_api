
const express = require('express');
const router = express.Router();

const {
  getProfile,
  updateProfile,
  getAddresses,
  createAddress,
  updateAddress,
  deleteAddress,
  deleteAccount,
} = require('../../../controllers/app/appAccountController');

router.post('/delete', deleteAccount);
router.get('/profile/:userId', getProfile);
router.put('/profile/:userId', updateProfile);
router.get('/addresses/:userId', getAddresses);
router.post('/addresses/:userId', createAddress);
router.put('/addresses/:userId/:addressId', updateAddress);
router.delete('/addresses/:userId/:addressId', deleteAddress);

module.exports = router;
