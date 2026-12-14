const {
  ALL_ADMIN_PERMISSIONS,
  normalizeRole,
} = require('../constants/adminPermissions');

const requireAdminRole = (
  req,
  res,
  next,
) => {
  if (
    normalizeRole(
      req.admin?.role,
    ) === 'admin'
  ) {
    return next();
  }

  return res.status(403).json({
    success: false,
    code: 'ADMIN_ONLY',
    message:
      'This action is available to Admin accounts only.',
  });
};

const requirePermission = (
  permission,
) => {
  if (
    !ALL_ADMIN_PERMISSIONS.includes(
      permission,
    )
  ) {
    throw new Error(
      `Unknown admin permission: ${permission}`,
    );
  }

  return (
    req,
    res,
    next,
  ) => {
    const role =
      normalizeRole(
        req.admin?.role,
      );

    if (role === 'admin') {
      return next();
    }

    const permissions =
      Array.isArray(
        req.admin?.permissions,
      )
        ? req.admin.permissions
        : [];

    if (
      permissions.includes(
        permission,
      )
    ) {
      return next();
    }

    return res.status(403).json({
      success: false,
      code: 'PERMISSION_DENIED',
      permission,
      message:
        'You do not have permission to access this module.',
    });
  };
};

module.exports = {
  requireAdminRole,
  requirePermission,
};
