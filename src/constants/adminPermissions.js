const ADMIN_PERMISSIONS = Object.freeze({
  DASHBOARD: 'dashboard',
  ORDERS: 'orders',
  MENU: 'menu',
  CUSTOMERS: 'customers',
  CORPORATE: 'corporate',
  OFFERS: 'offers',
  QR: 'qr',
  REPORTS: 'reports',
});

const ALL_ADMIN_PERMISSIONS = Object.freeze(
  Object.values(ADMIN_PERMISSIONS),
);

const normalizeRole = (value) => {
  const role = String(value || '')
    .trim()
    .toLowerCase();

  if (
    role === 'admin' ||
    role === 'superadmin' ||
    role === 'super_admin'
  ) {
    return 'admin';
  }

  return 'staff';
};

const normalizePermissions = (value) => {
  let raw = value;

  if (typeof value === 'string') {
    const trimmed = value.trim();

    if (!trimmed) {
      raw = [];
    } else {
      try {
        raw = JSON.parse(trimmed);
      } catch (_) {
        raw = [];
      }
    }
  }

  if (!Array.isArray(raw)) {
    return [];
  }

  const allowed = new Set(
    ALL_ADMIN_PERMISSIONS,
  );

  return [...new Set(
    raw
      .map((item) =>
        String(item || '').trim().toLowerCase(),
      )
      .filter((item) =>
        allowed.has(item),
      ),
  )];
};

const permissionsForRole = (
  role,
  permissions,
) => {
  if (normalizeRole(role) === 'admin') {
    return [...ALL_ADMIN_PERMISSIONS];
  }

  return normalizePermissions(permissions);
};

module.exports = {
  ADMIN_PERMISSIONS,
  ALL_ADMIN_PERMISSIONS,
  normalizeRole,
  normalizePermissions,
  permissionsForRole,
};
