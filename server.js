require('dotenv').config();

const app =
  require('./src/app');

const {
  poolPromise,
} = require('./src/config/db');

const {
  startNotificationWorker,
} = require(
  './src/notifications/notificationWorker'
);

const PORT =
  process.env.PORT || 5000;

const startServer = async () => {
  try {
    // Make sure MSSQL is connected first.
    await poolPromise;

    const server = app.listen(
      PORT,
      () => {
        console.log(
          '\n=================================================='
        );

        console.log(
          `🍕 TWISTED TOPPINGS SERVER RUNNING ON PORT ${PORT}`
        );

        console.log(
          '=================================================='
        );

        console.log(
          `📍 Health Check:  http://localhost:${PORT}/health`
        );

        console.log(
          `🔴 Admin APIs:    http://localhost:${PORT}/api/v1/admin`
        );

        console.log(
          `🟢 User App APIs: http://localhost:${PORT}/api/v1/app`
        );

        console.log(
          '==================================================\n'
        );
      },
    );

    // Start notification background processing
    // only after the database is connected.
    const notificationWorker =
      startNotificationWorker();

    const handleShutdown = (
      signal,
    ) => {
      console.log(
        `\n${signal} received. Shutting down Twisted Toppings server...`
      );

      // Stop notification polling.
      if (notificationWorker) {
        clearInterval(
          notificationWorker,
        );
      }

      server.close(() => {
        console.log(
          'HTTP server closed.'
        );

        process.exit(0);
      });
    };

    process.on(
      'SIGINT',
      () =>
        handleShutdown(
          'SIGINT',
        ),
    );

    process.on(
      'SIGTERM',
      () =>
        handleShutdown(
          'SIGTERM',
        ),
    );
  } catch (error) {
    console.error(
      '❌ Failed to start server:',
      error.message,
    );

    process.exit(1);
  }
};

startServer();