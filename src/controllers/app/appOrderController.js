
const { poolPromise, sql } = require('../../config/db');
const {
  buildCheckoutQuote,
  money,
} = require('../../services/appCheckoutService');
const {
  estimatedMinutesForDistance,
  enrichOrderWithEstimate,
} = require('../../services/deliveryEstimateService');
const {
  assertStoreOpen,
} = require('../../services/storeAvailabilityService');

const TABLES = {
  users: '[TwistedToppings_app].[Users]',
  addresses: '[TwistedToppings_app].[UserAddresses]',
  orders: '[TwistedToppings_app].[Orders]',
  orderItems: '[TwistedToppings_app].[OrderItems]',
  orderItemAddons: '[TwistedToppings_app].[OrderItemAddons]',
  products: '[TwistedToppings_app].[Products]',
};

const positiveInt = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const normalizePromo = (value) =>
  typeof value === 'string' ? value.trim().toUpperCase() : '';

const parseCoordinate = (value) => {
  if (value === null || value === undefined) {
    return null;
  }

  const text = String(value).trim();
  if (!text) {
    return null;
  }

  const number = Number(text);
  return Number.isFinite(number) ? number : null;
};

// ============================================================
// LOAD DELIVERY ADDRESS
// Always load coordinates from MSSQL. Never trust coordinates
// supplied directly by the Flutter client.
// ============================================================
const loadUserAddress = async ({ makeRequest, userId, addressId }) => {
  const result = await makeRequest()
    .input('UserId', sql.Int, userId)
    .input('AddressId', sql.Int, addressId)
    .query(`
      SELECT
        AddressId,
        UserId,
        Label,
        RecipientName,
        MobileNo,
        AddressLine,
        Landmark,
        City,
        State,
        Pincode,
        IsDefault,
        Latitude,
        Longitude,
        MapAddress,
        GooglePlaceId
      FROM ${TABLES.addresses}
      WHERE UserId = @UserId
        AND AddressId = @AddressId
    `);

  if (result.recordset.length === 0) {
    const error = new Error(
      'Selected delivery address was not found.'
    );
    error.status = 409;
    throw error;
  }

  const address = result.recordset[0];

  return {
    ...address,
    Latitude: parseCoordinate(address.Latitude),
    Longitude: parseCoordinate(address.Longitude),
  };
};

const buildAddressSnapshot = (row) => {
  const parts = [
    row.AddressLine,
    row.Landmark,
    row.City,
    row.State,
    row.Pincode,
  ]
    .filter(
      (value) =>
        value != null &&
        String(value).trim() !== ''
    )
    .map(
      (value) =>
        String(value).trim()
    );

  return parts.join(', ').slice(0, 250);
};

const previewCheckout = async (req, res) => {
  try {
    await assertStoreOpen();

    const userId = positiveInt(req.body.userId);
    const addressId = positiveInt(req.body.addressId);

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid user id.',
      });
    }

    if (!addressId) {
      return res.status(400).json({
        success: false,
        message: 'Please select a delivery address.',
      });
    }

    const pool = await poolPromise;

    const address = await loadUserAddress({
      makeRequest: () => pool.request(),
      userId,
      addressId,
    });

    const quote = await buildCheckoutQuote({
      makeRequest: () => pool.request(),
      rawItems: req.body.items,
      promoCode: normalizePromo(req.body.promoCode),
      userId,
      deliveryLatitude: address.Latitude,
      deliveryLongitude: address.Longitude,
    });

    return res.status(200).json({
      success: true,
      data: {
        ...quote,
        estimatedDeliveryMinutes: estimatedMinutesForDistance(
          quote.deliveryDistanceKm
        ),
        address: {
          addressId: address.AddressId,
          label: address.Label,
          recipientName: address.RecipientName,
          mobileNo: address.MobileNo,
          addressLine: address.AddressLine,
          landmark: address.Landmark,
          city: address.City,
          state: address.State,
          pincode: address.Pincode,
          latitude: address.Latitude,
          longitude: address.Longitude,
          mapAddress: address.MapAddress,
        },
      },
    });
  } catch (error) {
    console.error('Checkout preview error:', error);

    return res.status(error.status || 500).json({
      success: false,
      code: error.code || null,
      message:
        error.message ||
        'Failed to calculate checkout.',
      data: error.storeStatus
        ? { storeStatus: error.storeStatus }
        : undefined,
    });
  }
};

const placeOrder = async (req, res) => {
  const userId = positiveInt(req.body.userId);
  const addressId = positiveInt(req.body.addressId);
  const promoCode = normalizePromo(req.body.promoCode);
  // Twisted Toppings checkout is online-payment only.
  // HDFC SmartGateway is the only accepted payment method.
  const requestedPaymentMethod = String(
    req.body.paymentMethod || 'HDFC'
  )
    .trim()
    .toUpperCase();

  if (requestedPaymentMethod !== 'HDFC') {
    return res.status(400).json({
      success: false,
      message:
        'Only online payment through HDFC SmartGateway is available.',
    });
  }

  const paymentMethod = 'HDFC';

  if (!userId) {
    return res.status(400).json({
      success: false,
      message: 'Invalid user id.',
    });
  }

  if (!addressId) {
    return res.status(400).json({
      success: false,
      message: 'Choose a delivery address.',
    });
  }

  const pool = await poolPromise;
  const transaction = new sql.Transaction(pool);

  try {
    await assertStoreOpen();

    await transaction.begin(
      sql.ISOLATION_LEVEL.SERIALIZABLE
    );

    const makeRequest = () =>
      new sql.Request(transaction);

    const userResult = await makeRequest()
      .input('UserId', sql.Int, userId)
      .query(`
        SELECT UserId, Name, MobileNo
        FROM ${TABLES.users}
        WHERE UserId = @UserId
      `);

    if (userResult.recordset.length === 0) {
      const error = new Error('User not found.');
      error.status = 404;
      throw error;
    }

    const address = await loadUserAddress({
      makeRequest,
      userId,
      addressId,
    });


    const quote = await buildCheckoutQuote({
      makeRequest,
      rawItems: req.body.items,
      promoCode,
      userId,
      deliveryLatitude: address.Latitude,
      deliveryLongitude: address.Longitude,
    });

    const deliveryAddress =
      buildAddressSnapshot(address);

    if (!deliveryAddress) {
      const error = new Error(
        'Selected address is incomplete.'
      );
      error.status = 409;
      throw error;
    }

    const orderResult = await makeRequest()
      .input('UserId', sql.Int, userId)
      .input(
        'TotalAmount',
        sql.Decimal(10, 2),
        quote.totalAmount
      )
      .input(
        'SubtotalAmount',
        sql.Decimal(10, 2),
        quote.subtotal
      )
      .input(
        'DiscountAmount',
        sql.Decimal(10, 2),
        quote.discountAmount
      )
      .input(
        'DeliveryCharge',
        sql.Decimal(10, 2),
        quote.deliveryCharge
      )
      .input(
        'PromoCode',
        sql.NVarChar(50),
        quote.appliedOffer?.promoCode || null
      )
      .input(
        'DeliveryAddress',
        sql.NVarChar(250),
        deliveryAddress
      )
      .input(
        'AddressLabel',
        sql.NVarChar(30),
        address.Label || null
      )
      .input(
        'DeliveryLatitude',
        sql.Decimal(9, 6),
        address.Latitude
      )
      .input(
        'DeliveryLongitude',
        sql.Decimal(9, 6),
        address.Longitude
      )
      .input(
        'DeliveryDistanceKm',
        sql.Decimal(8, 2),
        quote.deliveryDistanceKm
      )
      .input(
        'DeliveryChargeReason',
        sql.NVarChar(40),
        quote.deliveryChargeReason
      )
      .input(
        'FreeDeliveryApplied',
        sql.Bit,
        quote.freeDelivery
      )
      .input(
        'PaymentMethod',
        sql.NVarChar(20),
        paymentMethod
      )
      .input(
        'PaymentStatus',
        sql.NVarChar(20),
        'PENDING'
      )
      .query(`
        INSERT INTO ${TABLES.orders}
        (
          UserId,
          TotalAmount,
          Status,
          DeliveryAddress,
          CreatedAt,
          UpdatedAt,
          SubtotalAmount,
          DiscountAmount,
          DeliveryCharge,
          PromoCode,
          PaymentMethod,
          PaymentStatus,
          AddressLabel,
          DeliveryLatitude,
          DeliveryLongitude,
          DeliveryDistanceKm,
          DeliveryChargeReason,
          FreeDeliveryApplied
        )
        OUTPUT INSERTED.OrderId, INSERTED.CreatedAt
        VALUES
        (
          @UserId,
          @TotalAmount,
          'Pending',
          @DeliveryAddress,
          GETDATE(),
          GETDATE(),
          @SubtotalAmount,
          @DiscountAmount,
          @DeliveryCharge,
          @PromoCode,
          @PaymentMethod,
          @PaymentStatus,
          @AddressLabel,
          @DeliveryLatitude,
          @DeliveryLongitude,
          @DeliveryDistanceKm,
          @DeliveryChargeReason,
          @FreeDeliveryApplied
        )
      `);

    const orderId = Number(
      orderResult.recordset[0].OrderId
    );

    for (const item of quote.items) {
      const itemResult = await makeRequest()
        .input('OrderId', sql.Int, orderId)
        .input('ProductId', sql.Int, item.productId)
        .input('Quantity', sql.Int, item.quantity)
        .input(
          'Price',
          sql.Decimal(10, 2),
          item.unitPrice
        )
        .input(
          'ProductNameSnapshot',
          sql.NVarChar(150),
          item.productName
        )
        .input(
          'CategorySnapshot',
          sql.NVarChar(100),
          item.category || null
        )
        .input(
          'ImageUrlSnapshot',
          sql.NVarChar(500),
          item.imageUrl || null
        )
        .input(
          'VariantId',
          sql.Int,
          item.variantId || null
        )
        .input(
          'VariantNameSnapshot',
          sql.NVarChar(60),
          item.variantName || null
        )
        .input(
          'VariantPriceSnapshot',
          sql.Decimal(10, 2),
          item.variantPrice == null ? null : item.variantPrice
        )
        .query(`
          INSERT INTO ${TABLES.orderItems}
          (
            OrderId,
            ProductId,
            Quantity,
            Price,
            ProductNameSnapshot,
            CategorySnapshot,
            ImageUrlSnapshot,
            VariantId,
            VariantNameSnapshot,
            VariantPriceSnapshot
          )
          OUTPUT INSERTED.OrderItemId
          VALUES
          (
            @OrderId,
            @ProductId,
            @Quantity,
            @Price,
            @ProductNameSnapshot,
            @CategorySnapshot,
            @ImageUrlSnapshot,
            @VariantId,
            @VariantNameSnapshot,
            @VariantPriceSnapshot
          )
        `);

      const orderItemId = Number(
        itemResult.recordset[0].OrderItemId
      );

      for (const addon of item.addons) {
        await makeRequest()
          .input(
            'OrderItemId',
            sql.Int,
            orderItemId
          )
          .input(
            'AddonGroupId',
            sql.Int,
            addon.addonGroupId
          )
          .input(
            'AddonItemId',
            sql.Int,
            addon.addonItemId
          )
          .input(
            'AddonGroupName',
            sql.NVarChar(100),
            addon.groupName
          )
          .input(
            'AddonItemName',
            sql.NVarChar(100),
            addon.itemName
          )
          .input(
            'Price',
            sql.Decimal(10, 2),
            addon.price
          )
          .query(`
            INSERT INTO ${TABLES.orderItemAddons}
            (
              OrderItemId,
              AddonGroupId,
              AddonItemId,
              AddonGroupName,
              AddonItemName,
              Price,
              CreatedAt
            )
            VALUES
            (
              @OrderItemId,
              @AddonGroupId,
              @AddonItemId,
              @AddonGroupName,
              @AddonItemName,
              @Price,
              GETDATE()
            )
          `);
      }
    }

    await transaction.commit();

    return res.status(201).json({
      success: true,
      message:
        'Order created successfully. Continue with online payment.',
      data: {
        orderId,
        createdAt:
          orderResult.recordset[0]
            .CreatedAt,
        status: 'Pending',
        paymentMethod: 'HDFC',
        paymentStatus: 'PENDING',
        addressLabel:
          address.Label || null,
        deliveryAddress,
        deliveryLatitude: address.Latitude,
        deliveryLongitude: address.Longitude,
        mapAddress: address.MapAddress,
        ...quote,
        estimatedDeliveryMinutes: estimatedMinutesForDistance(
          quote.deliveryDistanceKm
        ),
      },
    });
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (_) {}

    console.error('Place order error:', error);

    return res.status(error.status || 500).json({
      success: false,
      code: error.code || null,
      message:
        error.message ||
        'Failed to place order.',
      data: error.storeStatus
        ? { storeStatus: error.storeStatus }
        : undefined,
    });
  }
};

const getUserOrders = async (req, res) => {
  try {
    const userId = positiveInt(req.params.userId);

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid user id.',
      });
    }

    const page =
      positiveInt(req.query.page) || 1;

    const limit = Math.min(
      positiveInt(req.query.limit) || 20,
      50
    );

    const offset = (page - 1) * limit;

    const pool = await poolPromise;

    const listResult = await pool.request()
      .input('UserId', sql.Int, userId)
      .input('Offset', sql.Int, offset)
      .input('Limit', sql.Int, limit)
      .query(`
        SELECT
          o.OrderId,
          o.TotalAmount,
          ISNULL(o.SubtotalAmount, o.TotalAmount) AS SubtotalAmount,
          ISNULL(o.DiscountAmount, 0) AS DiscountAmount,
          ISNULL(o.DeliveryCharge, 0) AS DeliveryCharge,
          o.DeliveryLatitude,
          o.DeliveryLongitude,
          o.DeliveryDistanceKm,
          o.DeliveryChargeReason,
          ISNULL(o.FreeDeliveryApplied, 0) AS FreeDeliveryApplied,
          o.PromoCode,
          o.Status,
          o.DeliveryAddress,
          o.AddressLabel,
          o.PaymentMethod,
          o.PaymentStatus,
          o.DeliveryBoyName,
          o.DeliveryBoyMobile,
          o.CancelledAt,
          o.CancelledBy,
          o.CancellationReasonCode,
          o.CancellationReason,
          o.RefundStatus,
          ISNULL(o.RefundAmount, 0) AS RefundAmount,
          o.CreatedAt,
          o.UpdatedAt,
          GETDATE() AS ServerNow,

          (
            SELECT ISNULL(SUM(oi.Quantity), 0)
            FROM ${TABLES.orderItems} oi
            WHERE oi.OrderId = o.OrderId
          ) AS TotalQuantity

        FROM ${TABLES.orders} o
        WHERE o.UserId = @UserId
          AND (
            UPPER(ISNULL(o.PaymentMethod, '')) <> 'HDFC'
            OR UPPER(ISNULL(o.PaymentStatus, '')) = 'PAID'
          )
        ORDER BY o.CreatedAt DESC
        OFFSET @Offset ROWS
        FETCH NEXT @Limit ROWS ONLY
      `);

    const countResult = await pool.request()
      .input('UserId', sql.Int, userId)
      .query(`
        SELECT COUNT(*) AS Total
        FROM ${TABLES.orders}
        WHERE UserId = @UserId
          AND (
            UPPER(ISNULL(PaymentMethod, '')) <> 'HDFC'
            OR UPPER(ISNULL(PaymentStatus, '')) = 'PAID'
          )
      `);

    const total = Number(
      countResult.recordset[0]?.Total || 0
    );

    return res.status(200).json({
      success: true,
      count: listResult.recordset.length,
      total,
      page,
      limit,
      totalPages:
        total === 0
          ? 0
          : Math.ceil(total / limit),
      data: listResult.recordset.map((order) => enrichOrderWithEstimate(order)),
    });
  } catch (error) {
    console.error(
      'Get user orders error:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to load order history.',
    });
  }
};

const getActiveUserOrder = async (req, res) => {
  try {
    const userId = positiveInt(req.params.userId);

    if (!userId) {
      return res.status(400).json({ success: false, message: 'Invalid user id.' });
    }

    const pool = await poolPromise;
    const result = await pool.request()
      .input('UserId', sql.Int, userId)
      .query(`
        SELECT TOP 1
          o.OrderId,
          o.TotalAmount,
          ISNULL(o.SubtotalAmount, o.TotalAmount) AS SubtotalAmount,
          ISNULL(o.DiscountAmount, 0) AS DiscountAmount,
          ISNULL(o.DeliveryCharge, 0) AS DeliveryCharge,
          o.DeliveryDistanceKm,
          o.PromoCode,
          o.Status,
          o.DeliveryAddress,
          o.AddressLabel,
          o.PaymentMethod,
          o.PaymentStatus,
          o.DeliveryBoyName,
          o.DeliveryBoyMobile,
          o.CreatedAt,
          o.UpdatedAt,
          GETDATE() AS ServerNow,
          (
            SELECT ISNULL(SUM(oi.Quantity), 0)
            FROM ${TABLES.orderItems} oi
            WHERE oi.OrderId = o.OrderId
          ) AS TotalQuantity
        FROM ${TABLES.orders} o
        WHERE o.UserId = @UserId
          AND o.Status IN ('Pending', 'Preparing', 'Dispatched', 'OnWay')
          AND (
            UPPER(ISNULL(o.PaymentMethod, '')) <> 'HDFC'
            OR UPPER(ISNULL(o.PaymentStatus, '')) = 'PAID'
          )
        ORDER BY o.CreatedAt DESC
      `);

    return res.status(200).json({
      success: true,
      data: result.recordset.length
        ? enrichOrderWithEstimate(result.recordset[0])
        : null,
    });
  } catch (error) {
    console.error('Get active user order error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to load active order.',
    });
  }
};

const getUserOrderDetails = async (
  req,
  res
) => {
  try {
    const orderId =
      positiveInt(req.params.orderId);

    const userId =
      positiveInt(req.query.userId);

    if (!orderId || !userId) {
      return res.status(400).json({
        success: false,
        message:
          'Invalid order or user id.',
      });
    }

    const pool = await poolPromise;

    const orderResult = await pool.request()
      .input('OrderId', sql.Int, orderId)
      .input('UserId', sql.Int, userId)
      .query(`
        SELECT
          OrderId,
          UserId,
          TotalAmount,
          ISNULL(SubtotalAmount, TotalAmount) AS SubtotalAmount,
          ISNULL(DiscountAmount, 0) AS DiscountAmount,
          ISNULL(DeliveryCharge, 0) AS DeliveryCharge,
          DeliveryLatitude,
          DeliveryLongitude,
          DeliveryDistanceKm,
          DeliveryChargeReason,
          ISNULL(FreeDeliveryApplied, 0) AS FreeDeliveryApplied,
          PromoCode,
          Status,
          DeliveryAddress,
          AddressLabel,
          PaymentMethod,
          PaymentStatus,
          DeliveryBoyName,
          DeliveryBoyMobile,
          CancelledAt,
          CancelledBy,
          CancellationReasonCode,
          CancellationReason,
          RefundStatus,
          ISNULL(RefundAmount, 0) AS RefundAmount,
          CreatedAt,
          UpdatedAt,
          GETDATE() AS ServerNow
        FROM ${TABLES.orders}
        WHERE OrderId = @OrderId
          AND UserId = @UserId
      `);

    if (orderResult.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Order not found.',
      });
    }

    const itemsResult = await pool.request()
      .input('OrderId', sql.Int, orderId)
      .query(`
        SELECT
          oi.OrderItemId,
          oi.ProductId,
          oi.Quantity,
          oi.Price,
          oi.VariantId,
          oi.VariantNameSnapshot AS VariantName,
          oi.VariantPriceSnapshot AS VariantPrice,
          COALESCE(oi.ProductNameSnapshot, p.Name, CONCAT('Product #', oi.ProductId)) AS ProductName,
          COALESCE(oi.ImageUrlSnapshot, p.ImageUrl) AS ImageUrl,
          COALESCE(oi.CategorySnapshot, p.Category, 'Menu') AS Category
        FROM ${TABLES.orderItems} oi
        LEFT JOIN ${TABLES.products} p
          ON p.ProductId = oi.ProductId
        WHERE oi.OrderId = @OrderId
        ORDER BY oi.OrderItemId ASC
      `);

    const addonsResult = await pool.request()
      .input('OrderId', sql.Int, orderId)
      .query(`
        SELECT
          a.OrderItemAddonId,
          a.OrderItemId,
          a.AddonGroupId,
          a.AddonItemId,
          a.AddonGroupName,
          a.AddonItemName,
          a.Price
        FROM ${TABLES.orderItemAddons} a
        INNER JOIN ${TABLES.orderItems} oi
          ON oi.OrderItemId = a.OrderItemId
        WHERE oi.OrderId = @OrderId
        ORDER BY
          a.OrderItemId ASC,
          a.OrderItemAddonId ASC
      `);

    const addonMap = new Map();

    for (const addon of addonsResult.recordset) {
      const key = Number(addon.OrderItemId);

      if (!addonMap.has(key)) {
        addonMap.set(key, []);
      }

      addonMap.get(key).push(addon);
    }

    const items =
      itemsResult.recordset.map(
        (item) => ({
          ...item,
          Addons:
            addonMap.get(
              Number(item.OrderItemId)
            ) || [],
        })
      );

    return res.status(200).json({
      success: true,
      data: {
        ...enrichOrderWithEstimate(orderResult.recordset[0]),
        Items: items,
      },
    });
  } catch (error) {
    console.error(
      'Get user order details error:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to load order details.',
    });
  }
};

module.exports = {
  previewCheckout,
  placeOrder,
  getUserOrders,
  getActiveUserOrder,
  getUserOrderDetails,
};
