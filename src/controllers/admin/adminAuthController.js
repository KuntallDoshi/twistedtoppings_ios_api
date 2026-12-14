const bcrypt =
  require('bcryptjs');

const jwt =
  require('jsonwebtoken');

const {
  poolPromise,
  sql,
} = require('../../config/db');

const {
  normalizeRole,
  permissionsForRole,
} = require('../../constants/adminPermissions');

require('dotenv').config();

const adminLogin = async (
  req,
  res,
) => {
  try {
    const email =
      String(
        req.body?.email || '',
      )
        .trim()
        .toLowerCase();

    const password =
      String(
        req.body?.password || '',
      );

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message:
          'Email and password are required.',
      });
    }

    const pool =
      await poolPromise;

    const result =
      await pool
        .request()
        .input(
          'Email',
          sql.VarChar(255),
          email,
        )
        .query(`
          SELECT TOP 1
            AdminId,
            Name,
            Email,
            PasswordHash,
            Role,
            StoreId,
            IsActive,
            PermissionsJson
          FROM Admins
          WHERE LOWER(Email) = LOWER(@Email)
        `);

    if (
      result.recordset.length === 0
    ) {
      return res.status(401).json({
        success: false,
        message:
          'Invalid admin credentials.',
      });
    }

    const admin =
      result.recordset[0];

    if (
      admin.IsActive === false ||
      admin.IsActive === 0
    ) {
      return res.status(403).json({
        success: false,
        code: 'ACCOUNT_DISABLED',
        message:
          'Your admin account is disabled.',
      });
    }

    const isMatch =
      await bcrypt.compare(
        password,
        admin.PasswordHash,
      );

    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message:
          'Invalid admin credentials.',
      });
    }

    const role =
      normalizeRole(
        admin.Role,
      );

    const permissions =
      permissionsForRole(
        role,
        admin.PermissionsJson,
      );

    const payload = {
      adminId:
        admin.AdminId,
      role,
      storeId:
        admin.StoreId ?? null,
      permissions,
    };

    const token =
      jwt.sign(
        payload,
        process.env.JWT_ADMIN_SECRET,
        {
          expiresIn:
            process.env.JWT_EXPIRES_IN ||
            '1d',
        },
      );

    return res
      .status(200)
      .json({
        success: true,
        message:
          'Admin login successful.',
        token,
        data: {
          adminId:
            admin.AdminId,
          name:
            admin.Name || '',
          email:
            admin.Email,
          role,
          storeId:
            admin.StoreId ?? null,
          permissions,
          isActive: true,
        },
      });
  } catch (error) {
    console.error(
      'Admin Login Error:',
      error,
    );

    return res.status(500).json({
      success: false,
      message:
        'Internal server error.',
    });
  }
};

const getAdminProfile = async (
  req,
  res,
) => {
  return res.status(200).json({
    success: true,
    data: {
      adminId:
        req.admin.adminId,
      name:
        req.admin.name,
      email:
        req.admin.email,
      role:
        req.admin.role,
      storeId:
        req.admin.storeId,
      permissions:
        req.admin.permissions,
      isActive: true,
    },
  });
};

module.exports = {
  adminLogin,
  getAdminProfile,
};
