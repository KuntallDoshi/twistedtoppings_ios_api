const SUCCESS =
  new Set([
    'CHARGED',
  ]);


const PENDING =
  new Set([
    'NEW',
    'PENDING_VBV',
    'AUTHORIZING',
    'STARTED',
  ]);


const FAILED =
  new Set([
    'JUSPAY_DECLINED',
    'AUTHENTICATION_FAILED',
    'AUTHORIZATION_FAILED',
    'CAPTURE_FAILED',
    'CANCELLED',
    'CANCELED',
    'USER_ABORTED',
  ]);


const normalizeHdfcStatus = (
  value
) => {
  const status =
    String(value || '')
      .trim()
      .toUpperCase();

  if (SUCCESS.has(status)) {
    return 'PAID';
  }

  if (PENDING.has(status)) {
    return 'PENDING';
  }

  if (
    status === 'AUTO_REFUNDED'
  ) {
    return 'REFUNDED';
  }

  if (FAILED.has(status)) {
    return 'FAILED';
  }

  return 'PENDING';
};


module.exports = {
  normalizeHdfcStatus,
};
