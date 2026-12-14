const { poolPromise, sql } = require('../config/db');

const STORE_TABLE = '[TwistedToppings_app].[StoreAvailability]';

const STORE_CLOSURE_REASONS = Object.freeze({
  KITCHEN_UNAVAILABLE: {
    label: 'Kitchen temporarily unavailable',
    message: 'Our kitchen is temporarily unavailable. Please try again later.',
  },
  HIGH_ORDER_VOLUME: {
    label: 'High order volume',
    message: 'We are temporarily not accepting new orders due to high order volume.',
  },
  CLOSED_FOR_THE_DAY: {
    label: 'Closed for the day',
    message: 'We are closed for today and will accept orders again at the selected reopening time.',
  },
  MAINTENANCE: {
    label: 'Maintenance / service issue',
    message: 'The store is temporarily closed due to maintenance. Please try again later.',
  },
});

let schemaPromise = null;

const ensureStoreAvailabilitySchema = async () => {
  if (!schemaPromise) {
    schemaPromise = poolPromise
      .then((pool) => pool.request().query(`
        IF OBJECT_ID(N'${STORE_TABLE}', N'U') IS NULL
        BEGIN
          CREATE TABLE ${STORE_TABLE}
          (
            StoreAvailabilityId TINYINT NOT NULL
              CONSTRAINT PK_StoreAvailability PRIMARY KEY,
            IsOpen BIT NOT NULL
              CONSTRAINT DF_StoreAvailability_IsOpen DEFAULT 1,
            ReasonCode NVARCHAR(50) NULL,
            ReasonMessage NVARCHAR(300) NULL,
            ReopensAtUtc DATETIME2 NULL,
            UpdatedByAdminId INT NULL,
            UpdatedAtUtc DATETIME2 NOT NULL
              CONSTRAINT DF_StoreAvailability_UpdatedAtUtc DEFAULT SYSUTCDATETIME(),
            CONSTRAINT CK_StoreAvailability_SingleRow
              CHECK (StoreAvailabilityId = 1)
          );
        END;

        IF NOT EXISTS (
          SELECT 1
          FROM ${STORE_TABLE}
          WHERE StoreAvailabilityId = 1
        )
        BEGIN
          INSERT INTO ${STORE_TABLE} (StoreAvailabilityId, IsOpen)
          VALUES (1, 1);
        END;
      `))
      .catch((error) => {
        schemaPromise = null;
        throw error;
      });
  }

  await schemaPromise;
};

const serializeStatus = (row) => ({
  isOpen: Boolean(row.IsOpen),
  reasonCode: row.ReasonCode || null,
  reason: row.ReasonMessage || null,
  reopensAt: row.ReopensAtUtc
    ? new Date(row.ReopensAtUtc).toISOString()
    : null,
  updatedAt: row.UpdatedAtUtc
    ? new Date(row.UpdatedAtUtc).toISOString()
    : null,
});

const getStoreAvailability = async () => {
  await ensureStoreAvailabilitySchema();
  const pool = await poolPromise;

  const result = await pool.request().query(`
    UPDATE ${STORE_TABLE}
    SET
      IsOpen = 1,
      ReasonCode = NULL,
      ReasonMessage = NULL,
      ReopensAtUtc = NULL,
      UpdatedByAdminId = NULL,
      UpdatedAtUtc = SYSUTCDATETIME()
    WHERE StoreAvailabilityId = 1
      AND IsOpen = 0
      AND ReopensAtUtc IS NOT NULL
      AND ReopensAtUtc <= SYSUTCDATETIME();

    SELECT TOP 1
      IsOpen,
      ReasonCode,
      ReasonMessage,
      ReopensAtUtc,
      UpdatedAtUtc
    FROM ${STORE_TABLE}
    WHERE StoreAvailabilityId = 1;
  `);

  return serializeStatus(result.recordset[0]);
};

const updateStoreAvailability = async ({
  isOpen,
  reasonCode = null,
  reopensAt = null,
  adminId = null,
}) => {
  await ensureStoreAvailabilitySchema();
  const pool = await poolPromise;
  const normalizedReasonCode = isOpen ? null : String(reasonCode || '').trim().toUpperCase();
  const reasonDefinition = normalizedReasonCode
    ? STORE_CLOSURE_REASONS[normalizedReasonCode]
    : null;

  if (!isOpen && !reasonDefinition) {
    const error = new Error('Select a valid store closure reason.');
    error.status = 400;
    error.code = 'INVALID_STORE_CLOSURE_REASON';
    throw error;
  }

  let reopenDate = null;
  if (!isOpen && reopensAt) {
    reopenDate = new Date(reopensAt);
    if (Number.isNaN(reopenDate.getTime()) || reopenDate.getTime() <= Date.now()) {
      const error = new Error('Reopening time must be in the future.');
      error.status = 400;
      error.code = 'INVALID_REOPENING_TIME';
      throw error;
    }
  }

  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

  try {
    const currentResult = await new sql.Request(transaction).query(`
      SELECT TOP 1 IsOpen
      FROM ${STORE_TABLE} WITH (UPDLOCK, HOLDLOCK)
      WHERE StoreAvailabilityId = 1;
    `);
    const wasOpen = Boolean(currentResult.recordset[0]?.IsOpen);

    const updated = await new sql.Request(transaction)
      .input('IsOpen', sql.Bit, isOpen)
      .input('ReasonCode', sql.NVarChar(50), normalizedReasonCode)
      .input('ReasonMessage', sql.NVarChar(300), reasonDefinition?.message || null)
      .input('ReopensAtUtc', sql.DateTime2, reopenDate)
      .input('UpdatedByAdminId', sql.Int, adminId)
      .query(`
        UPDATE ${STORE_TABLE}
        SET
          IsOpen = @IsOpen,
          ReasonCode = @ReasonCode,
          ReasonMessage = @ReasonMessage,
          ReopensAtUtc = @ReopensAtUtc,
          UpdatedByAdminId = @UpdatedByAdminId,
          UpdatedAtUtc = SYSUTCDATETIME()
        OUTPUT
          INSERTED.IsOpen,
          INSERTED.ReasonCode,
          INSERTED.ReasonMessage,
          INSERTED.ReopensAtUtc,
          INSERTED.UpdatedAtUtc
        WHERE StoreAvailabilityId = 1;
      `);

    await transaction.commit();
    return {
      status: serializeStatus(updated.recordset[0]),
      justClosed: wasOpen && !isOpen,
    };
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (_) {}
    throw error;
  }
};

const assertStoreOpen = async () => {
  const status = await getStoreAvailability();
  if (status.isOpen) return status;

  const error = new Error(status.reason || 'The store is currently closed.');
  error.status = 409;
  error.code = 'STORE_CLOSED';
  error.storeStatus = status;
  throw error;
};

module.exports = {
  STORE_CLOSURE_REASONS,
  ensureStoreAvailabilitySchema,
  getStoreAvailability,
  updateStoreAvailability,
  assertStoreOpen,
};
