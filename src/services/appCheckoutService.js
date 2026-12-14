
const { sql } = require('../config/db');
const {
  loadOfferByCode,
  assertOfferUsable,
} = require('./offerService');

const TABLES = {
  products: '[TwistedToppings_app].[Products]',
  variants: '[TwistedToppings_app].[ProductVariants]',
  addonGroups: '[TwistedToppings_app].[ProductAddonGroups]',
  addonItems: '[TwistedToppings_app].[ProductAddonItems]',
  offers: '[TwistedToppings_app].[OffersAndPromos]',
};

const positiveInt = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const money = (value) =>
  Math.round((Number(value) + Number.EPSILON) * 100) / 100;

const makeValidationError = (message, status = 400) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const normalizeCartItems = (rawItems) => {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw makeValidationError('Your cart is empty.');
  }

  if (rawItems.length > 50) {
    throw makeValidationError('Too many cart lines.');
  }

  return rawItems.map((raw, index) => {
    const productId = positiveInt(raw?.productId);
    const variantId = positiveInt(raw?.variantId);
    const quantity = positiveInt(raw?.quantity);

    if (!productId) {
      throw makeValidationError(
        `Cart item ${index + 1}: invalid productId.`
      );
    }

    if (!quantity || quantity > 20) {
      throw makeValidationError(
        `Cart item ${index + 1}: quantity must be between 1 and 20.`
      );
    }

    const ids = Array.isArray(raw?.addonItemIds)
      ? raw.addonItemIds
          .map(positiveInt)
          .filter(Boolean)
      : [];

    if (ids.length > 40) {
      throw makeValidationError(
        `Cart item ${index + 1}: too many add-ons.`
      );
    }

    return {
      productId,
      variantId,
      quantity,
      addonItemIds: [...new Set(ids)],
    };
  });
};

const getProductAddonConfig = async (
  makeRequest,
  productId
) => {
  const productResult = await makeRequest()
    .input('ProductId', sql.Int, productId)
    .query(`
      SELECT
        ProductId,
        Name,
        Price,
        ImageUrl,
        Category,
        IsAvailable
      FROM ${TABLES.products}
      WHERE ProductId = @ProductId
    `);

  const product = productResult.recordset[0];

  if (!product) {
    throw makeValidationError(
      `Product #${productId} is no longer available.`,
      409
    );
  }

  if (
    product.IsAvailable !== null &&
    !Boolean(product.IsAvailable)
  ) {
    throw makeValidationError(
      `${product.Name} is currently out of stock.`,
      409
    );
  }

  const variantResult = await makeRequest()
    .input('ProductId', sql.Int, productId)
    .query(`
      SELECT
        VariantId,
        ProductId,
        VariantName,
        Price,
        IsDefault,
        IsAvailable,
        SortOrder
      FROM ${TABLES.variants}
      WHERE ProductId = @ProductId
      ORDER BY
        CASE WHEN IsDefault = 1 THEN 0 ELSE 1 END,
        SortOrder ASC,
        VariantId ASC
    `);

  const variants = variantResult.recordset.map((row) => ({
    variantId: Number(row.VariantId),
    productId: Number(row.ProductId),
    variantName: String(row.VariantName || '').trim(),
    price: Number(row.Price || 0),
    isDefault: Boolean(row.IsDefault),
    isAvailable: Boolean(row.IsAvailable),
    sortOrder: Number(row.SortOrder || 0),
  }));

  const variantsById = new Map(
    variants.map((variant) => [variant.variantId, variant])
  );

  const addonResult = await makeRequest()
    .input('ProductId', sql.Int, productId)
    .query(`
      SELECT
        g.AddonGroupId,
        g.GroupName,
        g.MinSelect,
        g.MaxSelect,
        g.IsRequired,
        g.IsActive,

        i.AddonItemId,
        i.Name AS AddonItemName,
        i.Price AS AddonPrice,
        i.IsAvailable

      FROM ${TABLES.addonGroups} g
      LEFT JOIN ${TABLES.addonItems} i
        ON i.AddonGroupId = g.AddonGroupId
      WHERE g.ProductId = @ProductId
      ORDER BY
        g.SortOrder ASC,
        g.AddonGroupId ASC,
        i.SortOrder ASC,
        i.AddonItemId ASC
    `);

  const groups = new Map();
  const itemsById = new Map();

  for (const row of addonResult.recordset) {
    const groupId = Number(row.AddonGroupId);

    if (!groups.has(groupId)) {
      groups.set(groupId, {
        addonGroupId: groupId,
        groupName: row.GroupName,
        minSelect: Number(row.MinSelect || 0),
        maxSelect: Number(row.MaxSelect || 1),
        isRequired: Boolean(row.IsRequired),
        isActive: Boolean(row.IsActive),
        items: [],
      });
    }

    if (row.AddonItemId != null) {
      const item = {
        addonItemId: Number(row.AddonItemId),
        addonGroupId: groupId,
        groupName: row.GroupName,
        itemName: row.AddonItemName,
        price: Number(row.AddonPrice || 0),
        isAvailable: Boolean(row.IsAvailable),
        groupActive: Boolean(row.IsActive),
      };

      groups.get(groupId).items.push(item);
      itemsById.set(item.addonItemId, item);
    }
  }

  return {
    product,
    variants,
    variantsById,
    groups: [...groups.values()],
    itemsById,
  };
};

const validateAndPriceCartLine = async (
  makeRequest,
  cartLine
) => {
  const config = await getProductAddonConfig(
    makeRequest,
    cartLine.productId
  );

  let selectedVariant = null;

  if (config.variants.length > 0) {
    if (cartLine.variantId) {
      selectedVariant = config.variantsById.get(cartLine.variantId) || null;

      if (!selectedVariant || !selectedVariant.isAvailable) {
        throw makeValidationError(
          `${config.product.Name}: the selected size is no longer available. Please choose another size.`,
          409
        );
      }
    } else {
      selectedVariant =
        config.variants.find(
          (variant) => variant.isDefault && variant.isAvailable
        ) ||
        config.variants.find((variant) => variant.isAvailable) ||
        null;

      if (!selectedVariant) {
        throw makeValidationError(
          `${config.product.Name}: no size is currently available.`,
          409
        );
      }
    }
  }

  const selectedByGroup = new Map();
  const selectedAddons = [];

  for (const itemId of cartLine.addonItemIds) {
    const addon = config.itemsById.get(itemId);

    if (!addon || !addon.groupActive || !addon.isAvailable) {
      throw makeValidationError(
        `${config.product.Name}: one selected add-on is no longer available. Please customize the item again.`,
        409
      );
    }

    if (!selectedByGroup.has(addon.addonGroupId)) {
      selectedByGroup.set(addon.addonGroupId, []);
    }

    selectedByGroup.get(addon.addonGroupId).push(addon);
    selectedAddons.push(addon);
  }

  for (const group of config.groups) {
    if (!group.isActive) {
      continue;
    }

    const count =
      selectedByGroup.get(group.addonGroupId)?.length || 0;

    if (count < group.minSelect) {
      throw makeValidationError(
        `${config.product.Name}: please select at least ${group.minSelect} option(s) from ${group.groupName}.`,
        409
      );
    }

    if (count > group.maxSelect) {
      throw makeValidationError(
        `${config.product.Name}: maximum ${group.maxSelect} option(s) allowed from ${group.groupName}.`,
        409
      );
    }
  }

  const basePrice = selectedVariant
    ? Number(selectedVariant.price || 0)
    : Number(config.product.Price || 0);

  const addonAmount = selectedAddons.reduce(
    (sum, addon) => sum + addon.price,
    0
  );

  const unitPrice = money(basePrice + addonAmount);

  return {
    productId: Number(config.product.ProductId),
    productName: config.product.Name,
    category: config.product.Category,
    imageUrl: config.product.ImageUrl,
    variantId: selectedVariant?.variantId || null,
    variantName: selectedVariant?.variantName || null,
    variantPrice: selectedVariant ? money(selectedVariant.price) : null,
    quantity: cartLine.quantity,
    basePrice: money(basePrice),
    addonAmount: money(addonAmount),
    unitPrice,
    lineTotal: money(unitPrice * cartLine.quantity),
    addons: selectedAddons.map((addon) => ({
      addonGroupId: addon.addonGroupId,
      addonItemId: addon.addonItemId,
      groupName: addon.groupName,
      itemName: addon.itemName,
      price: money(addon.price),
    })),
  };
};

const loadOffer = async (
  makeRequest,
  promoCode,
  userId
) => {
  const clean =
    typeof promoCode === 'string'
      ? promoCode.trim().toUpperCase()
      : '';

  if (!clean) {
    return null;
  }

  const offer = await loadOfferByCode({
    makeRequest,
    promoCode: clean,
    userId,
  });

  assertOfferUsable(offer);

  return offer;
};

const calculateDiscount = (
  offer,
  subtotal
) => {
  if (!offer) {
    return {
      discount: 0,
      appliedOffer: null,
    };
  }

  const minOrder = Number(
    offer.MinOrderAmount || 0
  );

  if (subtotal < minOrder) {
    throw makeValidationError(
      `Add ₹${money(minOrder - subtotal).toFixed(2)} more to use ${offer.PromoCode}.`,
      409
    );
  }

  const value = Number(
    offer.DiscountValue || 0
  );

  const type = String(
    offer.DiscountType || ''
  )
    .trim()
    .toLowerCase();

  let discount = 0;

  const offerType = String(
    offer.OfferType || 'DISCOUNT'
  ).trim().toUpperCase();

  if (offerType !== 'DISCOUNT') {
    discount = 0;
  } else if (
    type === 'percentage' ||
    type === 'percent' ||
    type === '%'
  ) {
    discount =
      subtotal *
      (Math.max(0, value) / 100);
  } else {
    discount = Math.max(0, value);
  }

  discount = money(
    Math.min(subtotal, discount)
  );

  return {
    discount,
    appliedOffer: {
      offerId: Number(offer.OfferId),
      title: offer.Title,
      promoCode: offer.PromoCode,
      discountType: offer.DiscountType,
      discountValue: Number(
        offer.DiscountValue || 0
      ),
      minOrderAmount: minOrder,
      discountAmount: discount,
      freeDelivery: Boolean(offer.FreeDelivery),
      offerType,
      offerCategory: String(
        offer.OfferCategory || 'STANDARD'
      ).toUpperCase(),
      buyProductId: positiveInt(offer.BuyProductId),
      buyQuantity: positiveInt(offer.BuyQuantity) || 1,
      rewardProductId: positiveInt(offer.RewardProductId),
      rewardQuantity: positiveInt(offer.RewardQuantity) || 1,
      rewardProductName: offer.RewardProductName || null,
    },
  };
};

const buildRewardItems = async ({
  makeRequest,
  offer,
  pricedItems,
}) => {
  if (!offer) return [];

  const offerType = String(offer.OfferType || 'DISCOUNT')
    .trim()
    .toUpperCase();

  if (offerType !== 'BOGO' && offerType !== 'FREEBIE') {
    return [];
  }

  const buyProductId = positiveInt(offer.BuyProductId);
  const rewardProductId =
    positiveInt(offer.RewardProductId) || buyProductId;
  const buyQuantity = positiveInt(offer.BuyQuantity) || 1;
  const rewardQuantity = positiveInt(offer.RewardQuantity) || 1;

  if (!buyProductId || !rewardProductId) {
    throw makeValidationError(
      'This offer is not configured with qualifying and reward products.',
      409
    );
  }

  const qualifyingItems = pricedItems.filter(
    (item) => item.productId === buyProductId
  );
  const qualifyingQuantity = qualifyingItems.reduce(
    (sum, item) => sum + item.quantity,
    0
  );

  if (qualifyingQuantity < buyQuantity) {
    throw makeValidationError(
      `Add ${buyQuantity} ${offer.BuyProductName || 'qualifying item'} to use ${offer.PromoCode}.`,
      409
    );
  }

  let reward;
  if (rewardProductId === buyProductId) {
    const source = qualifyingItems[0];
    reward = {
      ...source,
      productName: `${source.productName} (FREE)`,
      quantity: rewardQuantity,
      basePrice: 0,
      addonAmount: 0,
      unitPrice: 0,
      lineTotal: 0,
      addons: [],
      isFreeReward: true,
    };
  } else {
    const pricedReward = await validateAndPriceCartLine(
      makeRequest,
      {
        productId: rewardProductId,
        variantId: null,
        quantity: rewardQuantity,
        addonItemIds: [],
      }
    );

    reward = {
      ...pricedReward,
      productName: `${pricedReward.productName} (FREE)`,
      basePrice: 0,
      addonAmount: 0,
      unitPrice: 0,
      lineTotal: 0,
      addons: [],
      isFreeReward: true,
    };
  }

  return [reward];
};

const toFiniteNumber = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const toRadians = (degrees) => (degrees * Math.PI) / 180;

/**
 * Radius distance in kilometres using the Haversine formula.
 * This intentionally avoids a paid route-distance API for checkout pricing.
 */
const haversineDistanceKm = (lat1, lng1, lat2, lng2) => {
  const earthRadiusKm = 6371;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);

  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const deliverySettings = () => {
  const numberOr = (name, fallback) => {
    const parsed = Number.parseFloat(process.env[name]);
    return Number.isFinite(parsed) ? parsed : fallback;
  };

  return {
    outletLatitude: numberOr('OUTLET_LATITUDE', NaN),
    outletLongitude: numberOr('OUTLET_LONGITUDE', NaN),
    nearDistanceKm: Math.max(0, numberOr('DELIVERY_NEAR_DISTANCE_KM', 7)),
    nearCharge: Math.max(0, numberOr('DELIVERY_NEAR_CHARGE', 50)),
    farCharge: Math.max(0, numberOr('DELIVERY_FAR_CHARGE', 100)),
    freeDeliveryMin: Math.max(0, numberOr('FREE_DELIVERY_MIN', 1000)),
    freeDeliveryMaxDistanceKm: Math.max(
      0,
      numberOr('FREE_DELIVERY_MAX_DISTANCE_KM', 25)
    ),
  };
};

const validateCoordinates = (latitude, longitude) => {
  // buildCheckoutQuote receives the two primitive coordinate values from
  // appOrderController (address.Latitude and address.Longitude). Do NOT treat
  // the first argument as an address object here.
  const lat = toFiniteNumber(latitude);
  const lng = toFiniteNumber(longitude);

  if (
    lat == null ||
    lng == null ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180 ||
    (Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001)
  ) {
    throw makeValidationError(
      'Delivery address does not have a valid map location. Please edit the address and choose the location on Google Maps.',
      409
    );
  }

  return { lat, lng };
};

const buildCheckoutQuote = async ({
  makeRequest,
  rawItems,
  promoCode,
  userId,
  deliveryLatitude,
  deliveryLongitude,
}) => {
  const cartLines = normalizeCartItems(rawItems);
  const pricedItems = [];

  for (const line of cartLines) {
    pricedItems.push(await validateAndPriceCartLine(makeRequest, line));
  }

  const subtotal = money(
    pricedItems.reduce((sum, item) => sum + item.lineTotal, 0)
  );

  const offer = await loadOffer(makeRequest, promoCode, userId);
  const { discount, appliedOffer } = calculateDiscount(offer, subtotal);
  const rewardItems = await buildRewardItems({
    makeRequest,
    offer,
    pricedItems,
  });

  const settings = deliverySettings();

  if (
    !Number.isFinite(settings.outletLatitude) ||
    !Number.isFinite(settings.outletLongitude) ||
    settings.outletLatitude < -90 ||
    settings.outletLatitude > 90 ||
    settings.outletLongitude < -180 ||
    settings.outletLongitude > 180
  ) {
    const error = new Error(
      'Outlet coordinates are not configured. Set OUTLET_LATITUDE and OUTLET_LONGITUDE in backend .env.'
    );
    error.status = 500;
    throw error;
  }

  const deliveryPoint = validateCoordinates(
    deliveryLatitude,
    deliveryLongitude
  );

  const distanceKmRaw = haversineDistanceKm(
    settings.outletLatitude,
    settings.outletLongitude,
    deliveryPoint.lat,
    deliveryPoint.lng
  );

  const deliveryDistanceKm = money(distanceKmRaw);
  const baseDeliveryCharge = money(
    distanceKmRaw <= settings.nearDistanceKm
      ? settings.nearCharge
      : settings.farCharge
  );

  const freeByOrderMinimum = subtotal >= settings.freeDeliveryMin;
  const freeByCoupon = Boolean(offer?.FreeDelivery);
  const withinFreeDeliveryRadius =
    distanceKmRaw <= settings.freeDeliveryMaxDistanceKm;
  const freeDelivery =
    (freeByOrderMinimum || freeByCoupon) && withinFreeDeliveryRadius;

  const deliveryCharge = freeDelivery ? 0 : baseDeliveryCharge;

  let deliveryChargeReason;
  if (freeByOrderMinimum && withinFreeDeliveryRadius) {
    deliveryChargeReason = 'ORDER_MINIMUM';
  } else if (freeByCoupon && withinFreeDeliveryRadius) {
    deliveryChargeReason = 'FREE_DELIVERY_COUPON';
  } else if (
    (freeByOrderMinimum || freeByCoupon) &&
    !withinFreeDeliveryRadius
  ) {
    deliveryChargeReason = 'OUTSIDE_FREE_DELIVERY_RADIUS';
  } else if (distanceKmRaw <= settings.nearDistanceKm) {
    deliveryChargeReason = 'WITHIN_DISTANCE';
  } else {
    deliveryChargeReason = 'OUTSIDE_DISTANCE';
  }

  const totalAmount = money(
    Math.max(0, subtotal - discount + deliveryCharge)
  );

  return {
    items: [...pricedItems, ...rewardItems],
    subtotal,
    discountAmount: discount,
    deliveryDistanceKm,
    deliveryChargeBeforeWaiver: baseDeliveryCharge,
    deliveryCharge,
    deliveryChargeReason,
    freeDelivery,
    totalAmount,
    freeDeliveryMin: settings.freeDeliveryMin,
    amountToFreeDelivery: freeDelivery
      ? 0
      : money(Math.max(0, settings.freeDeliveryMin - subtotal)),
    deliveryRules: {
      nearDistanceKm: settings.nearDistanceKm,
      nearCharge: money(settings.nearCharge),
      farCharge: money(settings.farCharge),
      freeDeliveryMin: money(settings.freeDeliveryMin),
      freeDeliveryMaxDistanceKm: settings.freeDeliveryMaxDistanceKm,
    },
    appliedOffer: appliedOffer
      ? {
          ...appliedOffer,
          rewardSummary:
            rewardItems.length > 0
              ? rewardItems
                  .map((item) => `${item.quantity} x ${item.productName}`)
                  .join(', ')
              : null,
        }
      : null,
  };
};

module.exports = {
  buildCheckoutQuote,
  makeValidationError,
  money,
};
