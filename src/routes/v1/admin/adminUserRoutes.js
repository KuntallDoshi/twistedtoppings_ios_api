const express =
  require('express');

const adminAuthHandler =
  require('../../../middlewares/adminAuthHandler');

const {
  requireAdminRole,
} = require('../../../middlewares/adminPermissionHandler');

const {
  getAdminUsers,
  createAdminUser,
  updateAdminUser,
  updateAdminUserStatus,
} = require('../../../controllers/admin/adminUserController');

const router =
  express.Router();

router.use(
  adminAuthHandler,
  requireAdminRole,
);

router.get(
  '/',
  getAdminUsers,
);

router.post(
  '/',
  createAdminUser,
);

router.put(
  '/:id',
  updateAdminUser,
);

router.patch(
  '/:id/status',
  updateAdminUserStatus,
);

module.exports =
  router;
