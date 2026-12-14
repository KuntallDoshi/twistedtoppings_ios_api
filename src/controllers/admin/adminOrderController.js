const {
  poolPromise,
  sql,
} = require('../../config/db');
const {
  queueNotification,
} = require(
  '../../notifications/notificationQueueService'
);

const {
  orderStatusNotification,
} = require(
  '../../notifications/notificationTemplates'
);
const {
  enrichOrderWithEstimate,
} = require('../../services/deliveryEstimateService');
const {
  notifyOrderStatusOnWhatsAppSafe,
} = require('../../notifications/orderStatusWhatsApp');
const VALID_STATUSES = [
  'Pending',
  'Preparing',
  'Dispatched',
  'OnWay',
  'Delivered',
  'Cancelled',
];

const PAYMENT_SUCCESS_STATUSES = new Set([
  'PAID',
  'SUCCESS',
  'CAPTURED',
  'CHARGED',
]);

const VALID_TRANSITIONS = {
  Pending: [
    'Preparing',
    'Cancelled',
  ],
  Preparing: [
    'Dispatched',
    'Cancelled',
  ],
  Dispatched: [
    'OnWay',
    'Cancelled',
  ],
  OnWay: [
    'Delivered',
    'Cancelled',
  ],
  Delivered: [],
  Cancelled: [],
};

const normalizeRiderName = (
  value,
) =>
  String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 100);

const normalizeIndianMobile = (
  value,
) => {
  let digits =
    String(value || '')
      .replace(/\D/g, '');

  if (
    digits.length === 12 &&
    digits.startsWith('91')
  ) {
    digits =
      digits.substring(2);
  }

  if (
    digits.length === 11 &&
    digits.startsWith('0')
  ) {
    digits =
      digits.substring(1);
  }

  return /^\d{10}$/.test(digits)
    ? digits
    : null;
};

const loadOrderItems = async (
  pool,
  { orderId = null, status = null } = {},
) => {
  const itemRequest = pool.request();
  const addonRequest = pool.request();
  let filter = `
    WHERE (
      UPPER(ISNULL(o.PaymentMethod, '')) <> 'HDFC'
      OR UPPER(ISNULL(o.PaymentStatus, '')) = 'PAID'
    )
  `;

  if (orderId !== null) {
    filter += ' AND oi.OrderId = @OrderId';
    itemRequest.input('OrderId', sql.Int, orderId);
    addonRequest.input('OrderId', sql.Int, orderId);
  } else if (status) {
    filter += ' AND o.Status = @Status';
    itemRequest.input('Status', sql.NVarChar(50), status);
    addonRequest.input('Status', sql.NVarChar(50), status);
  }

  const itemsResult = await itemRequest.query(`
    SELECT
      oi.OrderId,
      oi.OrderItemId,
      oi.ProductId,
      oi.Quantity,
      oi.Price,
      oi.VariantId,
      oi.VariantNameSnapshot AS VariantName,
      oi.VariantPriceSnapshot AS VariantPrice,
      COALESCE(
        oi.ProductNameSnapshot,
        p.Name,
        CONCAT('Product #', oi.ProductId)
      ) AS ProductName
    FROM OrderItems oi
    INNER JOIN Orders o
      ON o.OrderId = oi.OrderId
    LEFT JOIN Products p
      ON p.ProductId = oi.ProductId
    ${filter}
    ORDER BY oi.OrderId DESC, oi.OrderItemId ASC
  `);

  const addonsResult = await addonRequest.query(`
    SELECT
      oi.OrderId,
      a.OrderItemAddonId,
      a.OrderItemId,
      a.AddonGroupId,
      a.AddonItemId,
      a.AddonGroupName,
      a.AddonItemName,
      a.Price
    FROM OrderItemAddons a
    INNER JOIN OrderItems oi
      ON oi.OrderItemId = a.OrderItemId
    INNER JOIN Orders o
      ON o.OrderId = oi.OrderId
    ${filter}
    ORDER BY oi.OrderId DESC, a.OrderItemId ASC, a.OrderItemAddonId ASC
  `);

  const addonsByItemId = new Map();
  for (const addon of addonsResult.recordset) {
    const itemId = Number(addon.OrderItemId);
    if (!addonsByItemId.has(itemId)) {
      addonsByItemId.set(itemId, []);
    }
    addonsByItemId.get(itemId).push(addon);
  }

  const itemsByOrderId = new Map();
  for (const item of itemsResult.recordset) {
    const currentOrderId = Number(item.OrderId);
    if (!itemsByOrderId.has(currentOrderId)) {
      itemsByOrderId.set(currentOrderId, []);
    }
    itemsByOrderId.get(currentOrderId).push({
      ...item,
      Addons: addonsByItemId.get(Number(item.OrderItemId)) || [],
    });
  }

  return itemsByOrderId;
};


const getOrders = async (
  req,
  res,
) => {
  try {
    const {
      status,
    } = req.query;

    const pool =
      await poolPromise;

    let query = `
      SELECT
        o.OrderId,
        o.UserId,
        o.TotalAmount,
        ISNULL(o.SubtotalAmount, o.TotalAmount) AS SubtotalAmount,
        ISNULL(o.DiscountAmount, 0) AS DiscountAmount,
        ISNULL(o.DeliveryCharge, 0) AS DeliveryCharge,
        o.DeliveryDistanceKm,
        o.PromoCode,
        o.Status,
        o.PaymentMethod,
        o.PaymentStatus,
        o.DeliveryAddress,
        o.DeliveryBoyName,
        o.DeliveryBoyMobile,
        o.CreatedAt,
        o.UpdatedAt,
        GETDATE() AS ServerNow,
        u.Name AS CustomerName,
        u.MobileNo AS CustomerMobile
      FROM Orders o
      INNER JOIN Users u
        ON o.UserId = u.UserId
      WHERE (
        UPPER(ISNULL(o.PaymentMethod, '')) <> 'HDFC'
        OR UPPER(ISNULL(o.PaymentStatus, '')) = 'PAID'
      )
    `;

    const request =
      pool.request();

    if (
      status &&
      VALID_STATUSES.includes(
        status,
      )
    ) {
      query +=
        ' AND o.Status = @Status';

      request.input(
        'Status',
        sql.NVarChar(50),
        status,
      );
    }

    query +=
      ' ORDER BY o.CreatedAt DESC';

    const result =
      await request.query(
        query,
      );

    const itemsByOrderId =
      await loadOrderItems(pool, {
        status:
          status &&
          VALID_STATUSES.includes(status)
            ? status
            : null,
      });

    const orders = result.recordset.map(
      (order) => ({
        ...enrichOrderWithEstimate(order),
        Items:
          itemsByOrderId.get(
            Number(order.OrderId),
          ) || [],
      }),
    );

    return res
      .status(200)
      .json({
        success: true,
        count:
          orders.length,
        data: orders,
      });
  } catch (error) {
    console.error(
      'Error fetching orders:',
      error,
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to fetch orders.',
    });
  }
};

const updateOrderStatus = async (
  req,
  res,
) => {
  try {
    const orderId =
      Number(
        req.params.orderId,
      );

    const status =
      String(
        req.body?.status || '',
      ).trim();

    if (
      !Number.isInteger(orderId) ||
      orderId <= 0
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Invalid order id.',
      });
    }

    if (
      !VALID_STATUSES.includes(
        status,
      )
    ) {
      return res.status(400).json({
        success: false,
        message:
          `Invalid status. Must be one of: ${VALID_STATUSES.join(', ')}`,
      });
    }

    const pool =
      await poolPromise;

    const currentResult =
      await pool
        .request()
        .input(
          'OrderId',
          sql.Int,
          orderId,
        )
        .query(`
          SELECT TOP 1
            OrderId,
            UserId,
            Status,
            PaymentMethod,
            PaymentStatus,
            DeliveryBoyName,
            DeliveryBoyMobile
          FROM Orders
          WHERE OrderId = @OrderId
        `);

    if (
      currentResult.recordset.length ===
      0
    ) {
      return res.status(404).json({
        success: false,
        message:
          'Order not found.',
      });
    }

    const current =
      currentResult.recordset[0];

    if (
      current.Status ===
      status
    ) {
      return res.status(200).json({
        success: true,
        message:
          `Order is already ${status}.`,
        data: {
          orderId,
          status,
          paymentMethod: current.PaymentMethod ?? null,
          paymentStatus: current.PaymentStatus ?? null,
          deliveryBoyName:
            current.DeliveryBoyName ??
            null,
          deliveryBoyMobile:
            current.DeliveryBoyMobile ??
            null,
        },
      });
    }

    // ========================================================
    // PAYMENT SAFETY GATE
    // An HDFC order must never enter kitchen preparation until
    // server-side HDFC verification marks the payment successful.
    // ========================================================
    const paymentMethod = String(
      current.PaymentMethod || ''
    )
      .trim()
      .toUpperCase();

    const paymentStatus = String(
      current.PaymentStatus || ''
    )
      .trim()
      .toUpperCase();

    if (
      paymentMethod === 'HDFC' &&
      status === 'Preparing' &&
      !PAYMENT_SUCCESS_STATUSES.has(paymentStatus)
    ) {
      return res.status(409).json({
        success: false,
        message:
          'This order cannot be accepted yet because HDFC payment has not been verified.',
        data: {
          orderId,
          paymentMethod,
          paymentStatus:
            paymentStatus || 'PENDING',
        },
      });
    }

    const allowed =
      VALID_TRANSITIONS[
        current.Status
      ] || [];

    if (
      !allowed.includes(
        status,
      )
    ) {
      return res.status(409).json({
        success: false,
        message:
          `Cannot move order from ${current.Status} to ${status}.`,
      });
    }

    let deliveryBoyName =
      current.DeliveryBoyName ??
      null;

    let deliveryBoyMobile =
      current.DeliveryBoyMobile ??
      null;

    if (
      status ===
      'OnWay'
    ) {
      deliveryBoyName =
        normalizeRiderName(
          req.body
            ?.deliveryBoyName,
        );

      deliveryBoyMobile =
        normalizeIndianMobile(
          req.body
            ?.deliveryBoyMobile,
        );

      if (
        deliveryBoyName.length <
        2
      ) {
        return res.status(400).json({
          success: false,
          message:
            'Delivery boy name is required before marking Out for Delivery.',
        });
      }

      if (
        !deliveryBoyMobile
      ) {
        return res.status(400).json({
          success: false,
          message:
            'Enter a valid 10-digit delivery boy mobile number.',
        });
      }
    }

    const updateResult =
      await pool
        .request()
        .input(
          'OrderId',
          sql.Int,
          orderId,
        )
        .input(
          'Status',
          sql.NVarChar(50),
          status,
        )
        .input(
          'DeliveryBoyName',
          sql.NVarChar(100),
          deliveryBoyName,
        )
        .input(
          'DeliveryBoyMobile',
          sql.NVarChar(20),
          deliveryBoyMobile,
        )
        .query(`
          UPDATE Orders
          SET
            Status = @Status,
            DeliveryBoyName =
              CASE
                WHEN @Status = 'OnWay'
                THEN @DeliveryBoyName
                ELSE DeliveryBoyName
              END,
            DeliveryBoyMobile =
              CASE
                WHEN @Status = 'OnWay'
                THEN @DeliveryBoyMobile
                ELSE DeliveryBoyMobile
              END,
            UpdatedAt = GETDATE()
          WHERE
            OrderId = @OrderId
            AND Status <> @Status;

          SELECT TOP 1
            OrderId,
            UserId,
            Status,
            PaymentMethod,
            PaymentStatus,
            DeliveryBoyName,
            DeliveryBoyMobile
          FROM Orders
          WHERE OrderId = @OrderId;
        `);

   const updated =
  updateResult.recordset[0];

// Queue notification.
// IMPORTANT:
// Failure to create a push notification must
// never undo a successful order status change.
try {
  const template =
    orderStatusNotification({
      orderId:
        updated.OrderId,

      status:
        updated.Status,

      deliveryBoyName:
        updated.DeliveryBoyName,
    });

  if (template) {
    await queueNotification({
      type:
        'order_status',

      audienceType:
        'users',

      userIds: [
        updated.UserId,
      ],

      title:
        template.title,

      message:
        template.message,

      data: {
        type:
          'order_status',

        orderId:
          updated.OrderId,

        status:
          updated.Status,

        deliveryBoyName:
          updated.DeliveryBoyName ??
          null,

        deliveryBoyMobile:
          updated.DeliveryBoyMobile ??
          null,
      },
    });
  }
} catch (notificationError) {
  console.error(
    '⚠️ Failed to queue order notification:',
    notificationError.message,
  );

  // Do NOT throw here.
  // Order status was already updated successfully.
}

    notifyOrderStatusOnWhatsAppSafe({
      userId: updated.UserId,
      orderId: updated.OrderId,
      status: updated.Status,
    });

    return res.status(200).json({
      success: true,
      message:
        status === 'OnWay'
          ? 'Order is now Out for Delivery.'
          : `Order status updated to ${status}.`,
      data: {
        orderId:
          updated.OrderId,
        status:
          updated.Status,
        paymentMethod:
          updated.PaymentMethod ?? null,
        paymentStatus:
          updated.PaymentStatus ?? null,
        deliveryBoyName:
          updated.DeliveryBoyName ??
          null,
        deliveryBoyMobile:
          updated.DeliveryBoyMobile ??
          null,
      },
    });
  } catch (error) {
    console.error(
      'Error updating order status:',
      error,
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to update order status.',
    });
  }
};

const getOrderDetails = async (
  req,
  res,
) => {
  try {
    const orderId =
      Number(
        req.params.orderId,
      );

    if (
      !Number.isInteger(orderId) ||
      orderId <= 0
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Invalid order id.',
      });
    }

    const pool =
      await poolPromise;

    const orderResult =
      await pool
        .request()
        .input(
          'OrderId',
          sql.Int,
          orderId,
        )
        .query(`
          SELECT
            o.*,
            GETDATE() AS ServerNow,
            u.Name,
            u.MobileNo,
            u.Name AS CustomerName,
            u.MobileNo AS CustomerMobile
          FROM Orders o
          INNER JOIN Users u
            ON o.UserId = u.UserId
          WHERE o.OrderId = @OrderId
        `);

    if (
      orderResult.recordset.length ===
      0
    ) {
      return res.status(404).json({
        success: false,
        message:
          'Order not found.',
      });
    }

    const itemsByOrderId =
      await loadOrderItems(pool, {
        orderId,
      });

    return res.status(200).json({
      success: true,
      data: {
        ...enrichOrderWithEstimate(orderResult.recordset[0]),
        Items:
          itemsByOrderId.get(orderId) || [],
      },
    });
  } catch (error) {
    console.error(
      'Error fetching order details:',
      error,
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to fetch order details.',
    });
  }
};

module.exports = {
  getOrders,
  updateOrderStatus,
  getOrderDetails,
};
