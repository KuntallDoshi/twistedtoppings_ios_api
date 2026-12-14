const numberOr = (name, fallback) => {
  const value = Number.parseFloat(process.env[name]);
  return Number.isFinite(value) ? value : fallback;
};

const deliveryEstimateSettings = () => {
  const nearDistanceKm = Math.max(
    0,
    numberOr('DELIVERY_NEAR_DISTANCE_KM', 7)
  );

  return {
    nearDistanceKm,
    mediumDistanceKm: Math.max(
      nearDistanceKm,
      numberOr('DELIVERY_MEDIUM_DISTANCE_KM', 15)
    ),
    nearMinutes: Math.max(
      1,
      Math.round(numberOr('DELIVERY_ETA_NEAR_MINUTES', 20))
    ),
    mediumMinutes: Math.max(
      1,
      Math.round(numberOr('DELIVERY_ETA_MEDIUM_MINUTES', 30))
    ),
    farMinutes: Math.max(
      1,
      Math.round(numberOr('DELIVERY_ETA_FAR_MINUTES', 40))
    ),
  };
};

const estimatedMinutesForDistance = (distanceKm) => {
  const settings = deliveryEstimateSettings();
  const distance = Number(distanceKm);

  if (!Number.isFinite(distance) || distance <= settings.nearDistanceKm) {
    return settings.nearMinutes;
  }

  return distance <= settings.mediumDistanceKm
    ? settings.mediumMinutes
    : settings.farMinutes;
};

const enrichOrderWithEstimate = (order, now = new Date()) => {
  if (!order) return order;

  const {
    ServerNow: _serverNow,
    serverNow: _serverNowCamelCase,
    ...publicOrder
  } = order;

  // Customer-facing ETAs are minute based and never display an unrealistic
  // multi-hour countdown. Operational settings can vary, but the app contract
  // is capped at 59 minutes.
  const estimatedDeliveryMinutes = Math.min(
    59,
    estimatedMinutesForDistance(
      order.DeliveryDistanceKm ?? order.deliveryDistanceKm
    )
  );
  const createdAtValue = order.CreatedAt ?? order.createdAt;
  const createdAt = createdAtValue ? new Date(createdAtValue) : null;
  const hasValidCreatedAt = createdAt && !Number.isNaN(createdAt.getTime());
  const estimatedDeliveryAt = hasValidCreatedAt
    ? new Date(createdAt.getTime() + estimatedDeliveryMinutes * 60 * 1000)
    : null;
  // Orders are created with SQL Server's GETDATE(). Comparing that timestamp
  // with the Node process clock can add the server's timezone offset (for
  // example, +5:30) when the MSSQL driver and host use different UTC modes.
  // Queries that return an order also return ServerNow, so both values travel
  // through the exact same date conversion and the elapsed time stays correct.
  const serverNowValue = order.ServerNow ?? order.serverNow;
  const serverNow = serverNowValue ? new Date(serverNowValue) : null;
  const referenceNow = serverNow && !Number.isNaN(serverNow.getTime())
    ? serverNow
    : now;
  const status = String(order.Status ?? order.status ?? '').toUpperCase();
  const finished = status === 'DELIVERED' || status === 'CANCELLED';
  const calculatedRemainingMinutes = finished || !estimatedDeliveryAt
    ? 0
    : Math.max(
      0,
      Math.ceil(
        (estimatedDeliveryAt.getTime() - referenceNow.getTime()) / 60000
      )
    );
  // An ETA must never be greater than its original delivery window. This is a
  // safe fallback for older callers that do not yet include ServerNow.
  const remainingMinutes = Math.min(
    estimatedDeliveryMinutes,
    calculatedRemainingMinutes
  );

  return {
    ...publicOrder,
    EstimatedDeliveryMinutes: estimatedDeliveryMinutes,
    EstimatedDeliveryAt: estimatedDeliveryAt,
    RemainingMinutes: remainingMinutes,
  };
};

module.exports = {
  deliveryEstimateSettings,
  estimatedMinutesForDistance,
  enrichOrderWithEstimate,
};
