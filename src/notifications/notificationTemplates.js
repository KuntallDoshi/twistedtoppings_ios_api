const orderStatusNotification = ({
  orderId,
  status,
  deliveryBoyName,
}) => {
  switch (status) {
    case 'Pending':
      return {
        title:
          'Order confirmed 🍕',

        message:
          `Your order #${orderId} has been received.`,
      };

    case 'Preparing':
      return {
        title:
          'Your pizza is being prepared 🔥',

        message:
          `Our kitchen has started preparing order #${orderId}.`,
      };

    case 'Dispatched':
      return {
        title:
          'Order dispatched 🍕',

        message:
          `Order #${orderId} has left our kitchen.`,
      };

    case 'OnWay':
      return {
        title:
          'Your pizza is on the way 🛵',

        message:
          deliveryBoyName
            ? `${deliveryBoyName} is bringing your order #${orderId}.`
            : `Your order #${orderId} is out for delivery.`,
      };

    case 'Delivered':
      return {
        title:
          'Delivered! 🎉',

        message:
          `Order #${orderId} has been delivered. Enjoy your Twisted Toppings!`,
      };

    case 'Cancelled':
      return {
        title:
          'Order cancelled',

        message:
          `Your order #${orderId} has been cancelled.`,
      };

    default:
      return null;
  }
};

module.exports = {
  orderStatusNotification,
};