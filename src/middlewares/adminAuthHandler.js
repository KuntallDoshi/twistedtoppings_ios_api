const jwt = require('jsonwebtoken');

const {
  poolPromise,
  sql,
} = require('../config/db');

const {
  normalizeRole,
  permissionsForRole,
} = require('../constants/adminPermissions');

require('dotenv').config();

const adminAuthHandler = async (
  req,
  res,
  next,
) => {
  try {
    const authHeader =
      req.header('Authorization');

    if (
      !authHeader ||
      !authHeader.startsWith('Bearer ')
    ) {
      return res.status(401).json({
        success: false,
        code: 'UNAUTHORIZED',
        message:
          'Access denied. No admin token provided.',
      });
    }

    const token =
      authHeader.slice(7).trim();

    if (!token) {
      return res.status(401).json({
        success: false,
        code: 'UNAUTHORIZED',
        message:
          'Access denied. No admin token provided.',
      });
    }

    let decoded;

    try {
      decoded = jwt.verify(
        token,
        process.env.JWT_ADMIN_SECRET,
      );
    } catch (_) {
      return res.status(401).json({
        success: false,
        code: 'INVALID_TOKEN',
        message:
          'Invalid or expired admin token.',
      });
    }

    const adminId =
      Number(
        decoded.adminId ??
          decoded.AdminId,
      );

    if (
      !Number.isInteger(adminId) ||
      adminId <= 0
    ) {
      return res.status(401).json({
        success: false,
        code: 'INVALID_TOKEN',
        message:
          'Invalid admin token payload.',
      });
    }

    const pool =
      await poolPromise;

    const result =
      await pool
        .request()
        .input(
          'AdminId',
          sql.Int,
          adminId,
        )
        .query(`
          SELECT TOP 1
            AdminId,
            Name,
            Email,
            Role,
            StoreId,
            IsActive,
            PermissionsJson
          FROM Admins
          WHERE AdminId = @AdminId
        `);

    if (
      result.recordset.length === 0
    ) {
      return res.status(401).json({
        success: false,
        code: 'ACCOUNT_NOT_FOUND',
        message:
          'Admin account no longer exists.',
      });
    }

    const admin =
      result.recordset[0];

    if (admin.IsActive === false ||
        admin.IsActive === 0) {
      return res.status(401).json({
        success: false,
        code: 'ACCOUNT_DISABLED',
        message:
          'This admin account is disabled.',
      });
    }

    const role =
      normalizeRole(admin.Role);

    const permissions =
      permissionsForRole(
        role,
        admin.PermissionsJson,
      );

    req.admin = {
      adminId: admin.AdminId,
      name: admin.Name || '',
      email: admin.Email || '',
      role,
      storeId:
        admin.StoreId ?? null,
      permissions,
    };

    return next();
  } catch (error) {
    console.error(
      'Admin Auth Middleware Error:',
      error,
    );

    return res.status(500).json({
      success: false,
      code: 'AUTH_CHECK_FAILED',
      message:
        'Unable to verify admin access.',
    });
  }
};

module.exports =
  adminAuthHandler;
