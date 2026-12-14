const bcrypt =
  require('bcryptjs');

const {
  poolPromise,
  sql,
} = require('../../config/db');

const {
  ALL_ADMIN_PERMISSIONS,
  normalizeRole,
  normalizePermissions,
  permissionsForRole,
} = require('../../constants/adminPermissions');

const EMAIL_RE =
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const cleanName = (
  value,
) =>
  String(value || '')
    .trim()
    .replace(/\s+/g, ' ');

const cleanEmail = (
  value,
) =>
  String(value || '')
    .trim()
    .toLowerCase();

const validateRoleAndPermissions = (
  roleValue,
  permissionsValue,
) => {
  const rawRole =
    String(roleValue || '')
      .trim()
      .toLowerCase();

  if (
    rawRole !== 'admin' &&
    rawRole !== 'staff'
  ) {
    return {
      error:
        'Role must be admin or staff.',
    };
  }

  const role =
    normalizeRole(rawRole);

  const permissions =
    role === 'admin'
      ? [...ALL_ADMIN_PERMISSIONS]
      : normalizePermissions(
          permissionsValue,
        );

  if (
    role === 'staff' &&
    permissions.length === 0
  ) {
    return {
      error:
        'Select at least one screen permission for Staff.',
    };
  }

  return {
    role,
    permissions,
  };
};

const serializePermissions = (
  role,
  permissions,
) =>
  role === 'admin'
    ? null
    : JSON.stringify(
        normalizePermissions(
          permissions,
        ),
      );

const mapAdmin = (
  row,
) => {
  const role =
    normalizeRole(
      row.Role,
    );

  return {
    adminId:
      row.AdminId,
    name:
      row.Name || '',
    email:
      row.Email || '',
    role,
    storeId:
      row.StoreId ?? null,
    isActive:
      row.IsActive !== false &&
      row.IsActive !== 0,
    permissions:
      permissionsForRole(
        role,
        row.PermissionsJson,
      ),
    createdAt:
      row.CreatedAt ?? null,
    updatedAt:
      row.UpdatedAt ?? null,
  };
};

const countActiveAdmins = async (
  pool,
) => {
  const result =
    await pool.request().query(`
      SELECT COUNT(*) AS Total
      FROM Admins
      WHERE IsActive = 1
        AND LOWER(Role) IN (
          'admin',
          'superadmin',
          'super_admin'
        )
    `);

  return Number(
    result.recordset[0]?.Total || 0,
  );
};

const getAdminUsers = async (
  req,
  res,
) => {
  try {
    const pool =
      await poolPromise;

    const result =
      await pool.request().query(`
        SELECT
          AdminId,
          Name,
          Email,
          Role,
          StoreId,
          IsActive,
          PermissionsJson,
          CreatedAt,
          UpdatedAt
        FROM Admins
        ORDER BY
          CASE
            WHEN LOWER(Role) IN (
              'admin',
              'superadmin',
              'super_admin'
            )
            THEN 0
            ELSE 1
          END,
          IsActive DESC,
          Name ASC,
          AdminId ASC
      `);

    return res.status(200).json({
      success: true,
      count:
        result.recordset.length,
      data:
        result.recordset.map(
          mapAdmin,
        ),
    });
  } catch (error) {
    console.error(
      'Get Admin Users Error:',
      error,
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to load User Master.',
    });
  }
};

const createAdminUser = async (
  req,
  res,
) => {
  try {
    const name =
      cleanName(
        req.body?.name,
      );

    const email =
      cleanEmail(
        req.body?.email,
      );

    const password =
      String(
        req.body?.password || '',
      );

    const validation =
      validateRoleAndPermissions(
        req.body?.role,
        req.body?.permissions,
      );

    if (validation.error) {
      return res.status(400).json({
        success: false,
        message:
          validation.error,
      });
    }

    if (
      name.length < 2 ||
      name.length > 100
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Name must be between 2 and 100 characters.',
      });
    }

    if (
      !EMAIL_RE.test(email) ||
      email.length > 255
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Enter a valid email address.',
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message:
          'Password must be at least 8 characters.',
      });
    }

    const pool =
      await poolPromise;

    const duplicate =
      await pool
        .request()
        .input(
          'Email',
          sql.VarChar(255),
          email,
        )
        .query(`
          SELECT TOP 1 AdminId
          FROM Admins
          WHERE LOWER(Email) = LOWER(@Email)
        `);

    if (
      duplicate.recordset.length > 0
    ) {
      return res.status(409).json({
        success: false,
        message:
          'An admin/staff user with this email already exists.',
      });
    }

    const passwordHash =
      await bcrypt.hash(
        password,
        12,
      );

    const permissionsJson =
      serializePermissions(
        validation.role,
        validation.permissions,
      );

    const result =
      await pool
        .request()
        .input(
          'Name',
          sql.NVarChar(100),
          name,
        )
        .input(
          'Email',
          sql.VarChar(255),
          email,
        )
        .input(
          'PasswordHash',
          sql.VarChar(255),
          passwordHash,
        )
        .input(
          'Role',
          sql.VarChar(20),
          validation.role,
        )
        .input(
          'PermissionsJson',
          sql.NVarChar(sql.MAX),
          permissionsJson,
        )
        .query(`
          INSERT INTO Admins (
            Name,
            Email,
            PasswordHash,
            Role,
            IsActive,
            PermissionsJson,
            CreatedAt,
            UpdatedAt
          )
          OUTPUT
            INSERTED.AdminId,
            INSERTED.Name,
            INSERTED.Email,
            INSERTED.Role,
            INSERTED.StoreId,
            INSERTED.IsActive,
            INSERTED.PermissionsJson,
            INSERTED.CreatedAt,
            INSERTED.UpdatedAt
          VALUES (
            @Name,
            @Email,
            @PasswordHash,
            @Role,
            1,
            @PermissionsJson,
            GETDATE(),
            GETDATE()
          )
        `);

    return res.status(201).json({
      success: true,
      message:
        validation.role === 'admin'
          ? 'Admin user created successfully.'
          : 'Staff user created successfully.',
      data:
        mapAdmin(
          result.recordset[0],
        ),
    });
  } catch (error) {
    console.error(
      'Create Admin User Error:',
      error,
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to create admin user.',
    });
  }
};

const updateAdminUser = async (
  req,
  res,
) => {
  try {
    const adminId =
      Number(
        req.params.id,
      );

    if (
      !Number.isInteger(adminId) ||
      adminId <= 0
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Invalid admin user id.',
      });
    }

    const name =
      cleanName(
        req.body?.name,
      );

    const email =
      cleanEmail(
        req.body?.email,
      );

    const password =
      String(
        req.body?.password || '',
      );

    const validation =
      validateRoleAndPermissions(
        req.body?.role,
        req.body?.permissions,
      );

    if (validation.error) {
      return res.status(400).json({
        success: false,
        message:
          validation.error,
      });
    }

    if (
      name.length < 2 ||
      name.length > 100
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Name must be between 2 and 100 characters.',
      });
    }

    if (
      !EMAIL_RE.test(email) ||
      email.length > 255
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Enter a valid email address.',
      });
    }

    if (
      password &&
      password.length < 8
    ) {
      return res.status(400).json({
        success: false,
        message:
          'New password must be at least 8 characters.',
      });
    }

    const pool =
      await poolPromise;

    const currentResult =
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
            IsActive,
            PermissionsJson
          FROM Admins
          WHERE AdminId = @AdminId
        `);

    if (
      currentResult.recordset.length === 0
    ) {
      return res.status(404).json({
        success: false,
        message:
          'Admin user not found.',
      });
    }

    const current =
      currentResult.recordset[0];

    const currentRole =
      normalizeRole(
        current.Role,
      );

    if (
      adminId ===
        Number(
          req.admin.adminId,
        ) &&
      validation.role !== 'admin'
    ) {
      return res.status(400).json({
        success: false,
        message:
          'You cannot change your own Admin account to Staff.',
      });
    }

    if (
      currentRole === 'admin' &&
      validation.role !== 'admin' &&
      current.IsActive !== false &&
      current.IsActive !== 0
    ) {
      const adminCount =
        await countActiveAdmins(
          pool,
        );

      if (adminCount <= 1) {
        return res.status(400).json({
          success: false,
          message:
            'At least one active Admin account must remain.',
        });
      }
    }

    const duplicate =
      await pool
        .request()
        .input(
          'AdminId',
          sql.Int,
          adminId,
        )
        .input(
          'Email',
          sql.VarChar(255),
          email,
        )
        .query(`
          SELECT TOP 1 AdminId
          FROM Admins
          WHERE LOWER(Email) = LOWER(@Email)
            AND AdminId <> @AdminId
        `);

    if (
      duplicate.recordset.length > 0
    ) {
      return res.status(409).json({
        success: false,
        message:
          'Another admin/staff user already uses this email.',
      });
    }

    const permissionsJson =
      serializePermissions(
        validation.role,
        validation.permissions,
      );

    let passwordHash = null;

    if (password) {
      passwordHash =
        await bcrypt.hash(
          password,
          12,
        );
    }

    const request =
      pool
        .request()
        .input(
          'AdminId',
          sql.Int,
          adminId,
        )
        .input(
          'Name',
          sql.NVarChar(100),
          name,
        )
        .input(
          'Email',
          sql.VarChar(255),
          email,
        )
        .input(
          'Role',
          sql.VarChar(20),
          validation.role,
        )
        .input(
          'PermissionsJson',
          sql.NVarChar(sql.MAX),
          permissionsJson,
        )
        .input(
          'PasswordHash',
          sql.VarChar(255),
          passwordHash,
        );

    const result =
      await request.query(`
        UPDATE Admins
        SET
          Name = @Name,
          Email = @Email,
          Role = @Role,
          PermissionsJson = @PermissionsJson,
          PasswordHash =
            CASE
              WHEN @PasswordHash IS NULL
              THEN PasswordHash
              ELSE @PasswordHash
            END,
          UpdatedAt = GETDATE()
        WHERE AdminId = @AdminId;

        SELECT TOP 1
          AdminId,
          Name,
          Email,
          Role,
          StoreId,
          IsActive,
          PermissionsJson,
          CreatedAt,
          UpdatedAt
        FROM Admins
        WHERE AdminId = @AdminId;
      `);

    return res.status(200).json({
      success: true,
      message:
        'Admin user updated successfully.',
      data:
        mapAdmin(
          result.recordset[0],
        ),
    });
  } catch (error) {
    console.error(
      'Update Admin User Error:',
      error,
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to update admin user.',
    });
  }
};

const updateAdminUserStatus = async (
  req,
  res,
) => {
  try {
    const adminId =
      Number(
        req.params.id,
      );

    const isActive =
      req.body?.isActive;

    if (
      !Number.isInteger(adminId) ||
      adminId <= 0
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Invalid admin user id.',
      });
    }

    if (
      typeof isActive !== 'boolean'
    ) {
      return res.status(400).json({
        success: false,
        message:
          'isActive must be true or false.',
      });
    }

    if (
      adminId ===
        Number(
          req.admin.adminId,
        ) &&
      isActive === false
    ) {
      return res.status(400).json({
        success: false,
        message:
          'You cannot disable your own Admin account.',
      });
    }

    const pool =
      await poolPromise;

    const currentResult =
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
            Role,
            IsActive
          FROM Admins
          WHERE AdminId = @AdminId
        `);

    if (
      currentResult.recordset.length === 0
    ) {
      return res.status(404).json({
        success: false,
        message:
          'Admin user not found.',
      });
    }

    const current =
      currentResult.recordset[0];

    if (
      isActive === false &&
      current.IsActive !== false &&
      current.IsActive !== 0 &&
      normalizeRole(
        current.Role,
      ) === 'admin'
    ) {
      const adminCount =
        await countActiveAdmins(
          pool,
        );

      if (adminCount <= 1) {
        return res.status(400).json({
          success: false,
          message:
            'The last active Admin account cannot be disabled.',
        });
      }
    }

    const result =
      await pool
        .request()
        .input(
          'AdminId',
          sql.Int,
          adminId,
        )
        .input(
          'IsActive',
          sql.Bit,
          isActive,
        )
        .query(`
          UPDATE Admins
          SET
            IsActive = @IsActive,
            UpdatedAt = GETDATE()
          WHERE AdminId = @AdminId;

          SELECT TOP 1
            AdminId,
            Name,
            Email,
            Role,
            StoreId,
            IsActive,
            PermissionsJson,
            CreatedAt,
            UpdatedAt
          FROM Admins
          WHERE AdminId = @AdminId;
        `);

    return res.status(200).json({
      success: true,
      message:
        isActive
          ? 'User enabled successfully.'
          : 'User disabled successfully.',
      data:
        mapAdmin(
          result.recordset[0],
        ),
    });
  } catch (error) {
    console.error(
      'Update Admin User Status Error:',
      error,
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to update user status.',
    });
  }
};

module.exports = {
  getAdminUsers,
  createAdminUser,
  updateAdminUser,
  updateAdminUserStatus,
};
