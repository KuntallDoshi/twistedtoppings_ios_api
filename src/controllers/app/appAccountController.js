
const sql = require('mssql');
const { poolPromise } = require('../../config/db');
const TABLES = {
  users: '[TwistedToppings_app].[Users]',
  addresses: '[TwistedToppings_app].[UserAddresses]',
};

const positiveInt = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0
    ? parsed
    : null;
};

const cleanText = (value) =>
  typeof value === 'string'
    ? value.trim()
    : '';

const nullableText = (value) => {
  const text = cleanText(value);
  return text || null;
};

const normalizeMobile = (value) =>
  String(value ?? '').replace(/[^0-9]/g, '');

const otpVerifyUrl =
  process.env.OTP_VERIFY_URL ||
  'https://api.twistedtoppings.in/api/v1/app/auth/otp/verify';

const allowedLabels =
  new Set(['Home', 'Work', 'Other']);

const normalizeLabel = (value) => {
  const text = cleanText(value).toLowerCase();

  if (text === 'home') return 'Home';
  if (text === 'work') return 'Work';
  return 'Other';
};

const userExists = async (
  makeRequest,
  userId
) => {
  const result = await makeRequest()
    .input('UserId', sql.Int, userId)
    .query(`
      SELECT UserId
      FROM ${TABLES.users}
      WHERE UserId = @UserId
    `);

  return result.recordset.length > 0;
};

const addressSelect = `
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

    Latitude,
    Longitude,
    GooglePlaceId,
    MapAddress,

    IsDefault,
    CreatedAt,
    UpdatedAt

  FROM ${TABLES.addresses}
`;

const getProfile = async (req, res) => {
  try {
    const userId =
      positiveInt(req.params.userId);

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid user id.',
      });
    }

    const pool = await poolPromise;

    const result = await pool.request()
      .input('UserId', sql.Int, userId)
      .query(`
        SELECT
          u.UserId,
          u.Name,
          u.MobileNo,
          u.Address,
          u.DateOfBirth,
          u.MaritalStatus,
          u.AnniversaryDate,

          (
            SELECT COUNT(*)
            FROM ${TABLES.addresses} a
            WHERE a.UserId = u.UserId
          ) AS AddressCount,

          (
            SELECT COUNT(*)
            FROM [TwistedToppings_app].[Orders] o
            WHERE o.UserId = u.UserId
              AND (
                UPPER(ISNULL(o.PaymentMethod, '')) <> 'HDFC'
                OR UPPER(ISNULL(o.PaymentStatus, '')) = 'PAID'
              )
          ) AS OrderCount

        FROM ${TABLES.users} u
        WHERE u.UserId = @UserId
      `);

    if (
      result.recordset.length === 0
    ) {
      return res.status(404).json({
        success: false,
        message: 'User not found.',
      });
    }

    return res.status(200).json({
      success: true,
      data: result.recordset[0],
    });
  } catch (error) {
    console.error(
      'Get mobile profile error:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to load profile.',
    });
  }
};

const updateProfile = async (req, res) => {
  try {
    const userId =
      positiveInt(req.params.userId);

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid user id.',
      });
    }

    const name =
      cleanText(req.body.name);

    if (!name) {
      return res.status(400).json({
        success: false,
        message: 'Name is required.',
      });
    }

    if (name.length > 100) {
      return res.status(400).json({
        success: false,
        message:
          'Name cannot exceed 100 characters.',
      });
    }

    const maritalStatus =
      cleanText(req.body.maritalStatus);

    const allowedMarital =
      new Set([
        '',
        'Single',
        'Married',
        'Other',
      ]);

    const normalizedMarital =
      maritalStatus
        ? `${maritalStatus[0].toUpperCase()}${maritalStatus
            .slice(1)
            .toLowerCase()}`
        : 'Single';

    if (
      !allowedMarital.has(
        normalizedMarital
      )
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Invalid marital status.',
      });
    }

    const dob =
      nullableText(req.body.dob);

    const anniversaryDate =
      normalizedMarital === 'Married'
        ? nullableText(
            req.body.anniversaryDate
          )
        : null;

    const pool = await poolPromise;

    const result = await pool.request()
      .input(
        'UserId',
        sql.Int,
        userId
      )
      .input(
        'Name',
        sql.NVarChar(100),
        name
      )
      .input(
        'DateOfBirth',
        sql.Date,
        dob
      )
      .input(
        'MaritalStatus',
        sql.NVarChar(20),
        normalizedMarital
      )
      .input(
        'AnniversaryDate',
        sql.Date,
        anniversaryDate
      )
      .query(`
        UPDATE ${TABLES.users}
        SET
          Name = @Name,
          DateOfBirth = @DateOfBirth,
          MaritalStatus = @MaritalStatus,
          AnniversaryDate = @AnniversaryDate
        WHERE UserId = @UserId;

        SELECT
          UserId,
          Name,
          MobileNo,
          Address,
          DateOfBirth,
          MaritalStatus,
          AnniversaryDate
        FROM ${TABLES.users}
        WHERE UserId = @UserId;
      `);

    if (
      result.recordset.length === 0
    ) {
      return res.status(404).json({
        success: false,
        message: 'User not found.',
      });
    }

    return res.status(200).json({
      success: true,
      message:
        'Profile updated successfully.',
      data: result.recordset[0],
    });
  } catch (error) {
    console.error(
      'Update mobile profile error:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to update profile.',
    });
  }
};

const getAddresses = async (
  req,
  res
) => {
  try {
    const userId =
      positiveInt(req.params.userId);

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid user id.',
      });
    }

    const pool = await poolPromise;

    if (
      !(await userExists(
        () => pool.request(),
        userId
      ))
    ) {
      return res.status(404).json({
        success: false,
        message: 'User not found.',
      });
    }

    const result = await pool.request()
      .input(
        'UserId',
        sql.Int,
        userId
      )
      .query(`
        ${addressSelect}
        WHERE UserId = @UserId
        ORDER BY
          IsDefault DESC,
          CASE Label
            WHEN 'Home' THEN 1
            WHEN 'Work' THEN 2
            ELSE 3
          END,
          CreatedAt ASC
      `);

    return res.status(200).json({
      success: true,
      count:
        result.recordset.length,
      data: result.recordset,
    });
  } catch (error) {
    console.error(
      'Get addresses error:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to load saved addresses.',
    });
  }
};
const validateAddressPayload = (body = {}) => {
  const label = cleanText(body.label) || 'Home';
  const recipientName = cleanText(body.recipientName);
  const mobileNo = cleanText(body.mobileNo);
  const addressLine = cleanText(body.addressLine);
  const landmark = nullableText(body.landmark);
  const city = cleanText(body.city);
  const state = cleanText(body.state);
  const pincode = cleanText(body.pincode);

  const latitude = parseCoordinate(body.latitude);
  const longitude = parseCoordinate(body.longitude);

  const mapAddress = nullableText(body.mapAddress);
  const googlePlaceId = nullableText(body.googlePlaceId);

  if (!recipientName) {
    return {
      error: 'Recipient name is required.',
    };
  }

  if (!/^\d{10}$/.test(mobileNo)) {
    return {
      error: 'Enter a valid 10-digit mobile number.',
    };
  }

  if (!addressLine) {
    return {
      error: 'Address line is required.',
    };
  }

  if (!city || !state) {
    return {
      error: 'City and state are required.',
    };
  }

  if (!/^\d{6}$/.test(pincode)) {
    return {
      error: 'Enter a valid 6-digit pincode.',
    };
  }

  if (
    latitude === null ||
    longitude === null ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return {
      error:
        'Please choose the exact delivery location on Google Maps.',
    };
  }

  if (
    Math.abs(latitude) < 0.000001 &&
    Math.abs(longitude) < 0.000001
  ) {
    return {
      error:
        'Invalid map location. Please choose the delivery location again.',
    };
  }

  return {
    value: {
      label,
      recipientName,
      mobileNo,
      addressLine,
      landmark,
      city,
      state,
      pincode,

      latitude,
      longitude,
      mapAddress,
      googlePlaceId,

      isDefault: normalizeBoolean(body.isDefault),
    },
  };
};
const parseCoordinate = (value) => {
  if (value === null || value === undefined) {
    return null;
  }

  const text = String(value).trim();

  if (!text) {
    return null;
  }

  const number = Number(text);

  return Number.isFinite(number)
      ? number
      : null;
};

const normalizeBoolean = (value) =>
  value === true ||
  value === 1 ||
  value === '1' ||
  value === 'true';
  
const syncLegacyAddress = async ({
  transaction,
  userId,
}) => {
  const defaultResult =
    await new sql.Request(
      transaction
    )
      .input(
        'UserId',
        sql.Int,
        userId
      )
      .query(`
        SELECT TOP 1
          AddressLine,
          Landmark,
          City,
          State,
          Pincode
        FROM ${TABLES.addresses}
        WHERE UserId = @UserId
        ORDER BY
          IsDefault DESC,
          CreatedAt ASC
      `);

  const address =
    defaultResult.recordset[0];

  const parts = address
    ? [
        address.AddressLine,
        address.Landmark,
        address.City,
        address.State,
        address.Pincode,
      ]
        .filter(
          (value) =>
            value != null &&
            String(value).trim() !== ''
        )
        .map(
          (value) =>
            String(value).trim()
        )
    : [];

  await new sql.Request(
    transaction
  )
    .input(
      'UserId',
      sql.Int,
      userId
    )
    .input(
      'Address',
      sql.NVarChar(250),
      parts.length > 0
        ? parts.join(', ').slice(0, 250)
        : null
    )
    .query(`
      UPDATE ${TABLES.users}
      SET Address = @Address
      WHERE UserId = @UserId
    `);
};
const createAddress = async (req, res) => {
  try {
    const userId =
      Number(req.params.userId);

    if (
      !Number.isInteger(userId) ||
      userId <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: 'Invalid user ID.',
      });
    }

    console.log(
      'CREATE ADDRESS BODY:',
      req.body,
    );

    const validation =
      validateAddressPayload(
        req.body,
      );

    if (validation.error) {
      return res.status(400).json({
        success: false,
        message: validation.error,
      });
    }

    const value =
      validation.value;

    const pool =
      await poolPromise;

    const transaction =
      new sql.Transaction(pool);

    await transaction.begin();

    try {
      // If this new address becomes default,
      // clear existing default address first.
      if (value.isDefault) {
        await new sql.Request(
          transaction,
        )
          .input(
            'UserId',
            sql.Int,
            userId,
          )
          .query(`
            UPDATE [TwistedToppings_app].[UserAddresses]
            SET IsDefault = 0
            WHERE UserId = @UserId;
          `);
      }

      const request =
        new sql.Request(
          transaction,
        );

      request.input(
        'UserId',
        sql.Int,
        userId,
      );

      request.input(
        'Label',
        sql.NVarChar(30),
        value.label,
      );

      request.input(
        'RecipientName',
        sql.NVarChar(150),
        value.recipientName,
      );

      request.input(
        'MobileNo',
        sql.NVarChar(20),
        value.mobileNo,
      );

      request.input(
        'AddressLine',
        sql.NVarChar(500),
        value.addressLine,
      );

      request.input(
        'Landmark',
        sql.NVarChar(250),
        value.landmark,
      );

      request.input(
        'City',
        sql.NVarChar(100),
        value.city,
      );

      request.input(
        'State',
        sql.NVarChar(100),
        value.state,
      );

      request.input(
        'Pincode',
        sql.NVarChar(10),
        value.pincode,
      );

      // ============================================
      // GOOGLE MAP FIELDS
      // ============================================

      request.input(
        'Latitude',
        sql.Decimal(9, 6),
        value.latitude,
      );

      request.input(
        'Longitude',
        sql.Decimal(9, 6),
        value.longitude,
      );

      request.input(
        'MapAddress',
        sql.NVarChar(500),
        value.mapAddress,
      );

      request.input(
        'GooglePlaceId',
        sql.NVarChar(150),
        value.googlePlaceId,
      );

      request.input(
        'IsDefault',
        sql.Bit,
        value.isDefault ? 1 : 0,
      );

      const result =
        await request.query(`
          INSERT INTO
          [TwistedToppings_app].[UserAddresses]
          (
            UserId,
            Label,
            RecipientName,
            MobileNo,
            AddressLine,
            Landmark,
            City,
            State,
            Pincode,

            Latitude,
            Longitude,
            MapAddress,
            GooglePlaceId,

            IsDefault
          )
          OUTPUT INSERTED.*
          VALUES
          (
            @UserId,
            @Label,
            @RecipientName,
            @MobileNo,
            @AddressLine,
            @Landmark,
            @City,
            @State,
            @Pincode,

            @Latitude,
            @Longitude,
            @MapAddress,
            @GooglePlaceId,

            @IsDefault
          );
        `);

      await transaction.commit();

      console.log(
        'ADDRESS SAVED:',
        {
          addressId:
            result.recordset[0]
              ?.AddressId,
          latitude:
            value.latitude,
          longitude:
            value.longitude,
          mapAddress:
            value.mapAddress,
        },
      );

      return res.status(201).json({
        success: true,
        message:
          'Address added successfully.',
        data:
          result.recordset[0],
      });
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  } catch (error) {
    console.error(
      'Create address error:',
      error,
    );

    return res.status(500).json({
      success: false,
      message:
        'Unable to create address.',
    });
  }
};
const updateAddress = async (req, res) => {
  try {
    const userId =
      Number(req.params.userId);

    const addressId =
      Number(req.params.addressId);

    if (
      !Number.isInteger(userId) ||
      userId <= 0 ||
      !Number.isInteger(addressId) ||
      addressId <= 0
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Invalid user or address ID.',
      });
    }

    // IMPORTANT DEBUG
    console.log(
      'UPDATE ADDRESS BODY:',
      req.body,
    );

    const validation =
      validateAddressPayload(
        req.body,
      );

    if (validation.error) {
      return res.status(400).json({
        success: false,
        message: validation.error,
      });
    }

    const value =
      validation.value;

    console.log(
      'ADDRESS MAP DATA RECEIVED:',
      {
        latitude:
          value.latitude,
        longitude:
          value.longitude,
        mapAddress:
          value.mapAddress,
      },
    );

    const pool =
      await poolPromise;

    const transaction =
      new sql.Transaction(pool);

    await transaction.begin();

    try {
      // Verify ownership.
      const existing =
        await new sql.Request(
          transaction,
        )
          .input(
            'UserId',
            sql.Int,
            userId,
          )
          .input(
            'AddressId',
            sql.Int,
            addressId,
          )
          .query(`
            SELECT AddressId
            FROM [TwistedToppings_app].[UserAddresses]
            WHERE AddressId = @AddressId
              AND UserId = @UserId;
          `);

      if (
        existing.recordset.length ===
        0
      ) {
        await transaction.rollback();

        return res.status(404).json({
          success: false,
          message:
            'Address not found.',
        });
      }

      if (value.isDefault) {
        await new sql.Request(
          transaction,
        )
          .input(
            'UserId',
            sql.Int,
            userId,
          )
          .query(`
            UPDATE [TwistedToppings_app].[UserAddresses]
            SET IsDefault = 0
            WHERE UserId = @UserId;
          `);
      }

      const request =
        new sql.Request(
          transaction,
        );

      request.input(
        'UserId',
        sql.Int,
        userId,
      );

      request.input(
        'AddressId',
        sql.Int,
        addressId,
      );

      request.input(
        'Label',
        sql.NVarChar(30),
        value.label,
      );

      request.input(
        'RecipientName',
        sql.NVarChar(150),
        value.recipientName,
      );

      request.input(
        'MobileNo',
        sql.NVarChar(20),
        value.mobileNo,
      );

      request.input(
        'AddressLine',
        sql.NVarChar(500),
        value.addressLine,
      );

      request.input(
        'Landmark',
        sql.NVarChar(250),
        value.landmark,
      );

      request.input(
        'City',
        sql.NVarChar(100),
        value.city,
      );

      request.input(
        'State',
        sql.NVarChar(100),
        value.state,
      );

      request.input(
        'Pincode',
        sql.NVarChar(10),
        value.pincode,
      );

      // ==============================================
      // THESE FOUR FIELDS WERE MISSING
      // ==============================================

      request.input(
        'Latitude',
        sql.Decimal(9, 6),
        value.latitude,
      );

      request.input(
        'Longitude',
        sql.Decimal(9, 6),
        value.longitude,
      );

      request.input(
        'MapAddress',
        sql.NVarChar(500),
        value.mapAddress,
      );

      request.input(
        'GooglePlaceId',
        sql.NVarChar(150),
        value.googlePlaceId,
      );

      request.input(
        'IsDefault',
        sql.Bit,
        value.isDefault ? 1 : 0,
      );

      const result =
        await request.query(`
          UPDATE
            [TwistedToppings_app].[UserAddresses]

          SET
            Label = @Label,
            RecipientName = @RecipientName,
            MobileNo = @MobileNo,
            AddressLine = @AddressLine,
            Landmark = @Landmark,
            City = @City,
            State = @State,
            Pincode = @Pincode,

            Latitude = @Latitude,
            Longitude = @Longitude,
            MapAddress = @MapAddress,
            GooglePlaceId = @GooglePlaceId,

            IsDefault = @IsDefault

          OUTPUT INSERTED.*

          WHERE
            AddressId = @AddressId
            AND UserId = @UserId;
        `);

      await transaction.commit();

      console.log(
        'ADDRESS UPDATED IN DB:',
        {
          addressId,
          latitude:
            result.recordset[0]
              ?.Latitude,
          longitude:
            result.recordset[0]
              ?.Longitude,
          mapAddress:
            result.recordset[0]
              ?.MapAddress,
        },
      );

      return res.status(200).json({
        success: true,
        message:
          'Address updated successfully.',
        data:
          result.recordset[0],
      });
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  } catch (error) {
    console.error(
      'Update address error:',
      error,
    );

    return res.status(500).json({
      success: false,
      message:
        'Unable to update address.',
    });
  }
};

const deleteAddress = async (
  req,
  res
) => {
  const userId =
    positiveInt(req.params.userId);

  const addressId =
    positiveInt(req.params.addressId);

  if (!userId || !addressId) {
    return res.status(400).json({
      success: false,
      message:
        'Invalid user or address id.',
    });
  }

  const pool = await poolPromise;
  const transaction =
    new sql.Transaction(pool);

  try {
    await transaction.begin(
      sql.ISOLATION_LEVEL.SERIALIZABLE
    );

    const existing =
      await new sql.Request(
        transaction
      )
        .input(
          'UserId',
          sql.Int,
          userId
        )
        .input(
          'AddressId',
          sql.Int,
          addressId
        )
        .query(`
          SELECT AddressId, IsDefault
          FROM ${TABLES.addresses}
          WHERE UserId = @UserId
            AND AddressId = @AddressId
        `);

    if (
      existing.recordset.length === 0
    ) {
      await transaction.rollback();

      return res.status(404).json({
        success: false,
        message:
          'Address not found.',
      });
    }

    const wasDefault =
      Boolean(
        existing.recordset[0]
          .IsDefault
      );

    await new sql.Request(
      transaction
    )
      .input(
        'UserId',
        sql.Int,
        userId
      )
      .input(
        'AddressId',
        sql.Int,
        addressId
      )
      .query(`
        DELETE FROM ${TABLES.addresses}
        WHERE UserId = @UserId
          AND AddressId = @AddressId
      `);

    if (wasDefault) {
      const nextResult =
        await new sql.Request(
          transaction
        )
          .input(
            'UserId',
            sql.Int,
            userId
          )
          .query(`
            SELECT TOP 1 AddressId
            FROM ${TABLES.addresses}
            WHERE UserId = @UserId
            ORDER BY CreatedAt ASC
          `);

      if (
        nextResult.recordset.length > 0
      ) {
        await new sql.Request(
          transaction
        )
          .input(
            'AddressId',
            sql.Int,
            nextResult
              .recordset[0]
              .AddressId
          )
          .query(`
            UPDATE ${TABLES.addresses}
            SET IsDefault = 1,
                UpdatedAt = GETDATE()
            WHERE AddressId = @AddressId
          `);
      }
    }

    await syncLegacyAddress({
      transaction,
      userId,
    });

    await transaction.commit();

    return res.status(200).json({
      success: true,
      message:
        'Address removed.',
    });
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (_) {}

    console.error(
      'Delete address error:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        'Failed to remove address.',
    });
  }
};

const deleteAccount = async (req, res) => {
  const userId = positiveInt(req.body?.userId);
  const mobileNo = normalizeMobile(req.body?.mobileNo);
  const challengeId = cleanText(req.body?.challengeId);
  const otp = cleanText(req.body?.otp);

  if (
    !userId ||
    !/^\d{10}$/.test(mobileNo) ||
    !challengeId ||
    !/^\d{6}$/.test(otp)
  ) {
    return res.status(400).json({
      success: false,
      message:
        'A valid account and 6-digit WhatsApp verification code are required.',
    });
  }

  let verification;

  try {
    const verifyResponse = await fetch(otpVerifyUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        mobileNo,
        challengeId,
        otp,
      }),
    });

    verification = await verifyResponse.json();

    if (!verifyResponse.ok || verification?.success !== true) {
      return res.status(401).json({
        success: false,
        message:
          verification?.message ||
          'WhatsApp verification failed or expired. Request a new code.',
      });
    }
  } catch (error) {
    console.error('Account deletion OTP verification error:', error);
    return res.status(503).json({
      success: false,
      message:
        'WhatsApp verification is temporarily unavailable. Please try again.',
    });
  }

  const verifiedUser = verification?.user;
  const verifiedUserId = positiveInt(
    verifiedUser?.UserId ?? verifiedUser?.userId
  );
  const verifiedMobile = normalizeMobile(
    verifiedUser?.MobileNo ?? verifiedUser?.mobileNo
  );

  if (
    verifiedUserId !== userId ||
    verifiedMobile !== mobileNo
  ) {
    return res.status(403).json({
      success: false,
      message:
        'The WhatsApp verification does not belong to this account.',
    });
  }

  const pool = await poolPromise;
  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

    const accountResult = await new sql.Request(transaction)
      .input('UserId', sql.Int, userId)
      .input('MobileNo', sql.NVarChar(15), mobileNo)
      .query(`
        SELECT UserId
        FROM ${TABLES.users} WITH (UPDLOCK, HOLDLOCK)
        WHERE UserId = @UserId
          AND MobileNo = @MobileNo
      `);

    if (accountResult.recordset.length === 0) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Account not found or already deleted.',
      });
    }

    await new sql.Request(transaction)
      .input('UserId', sql.Int, userId)
      .query(`
        DELETE FROM ${TABLES.addresses}
        WHERE UserId = @UserId
      `);

    // Preserve the UserId only as a non-login, anonymised reference for
    // financial/order records that may need to be retained. The original
    // mobile number and all editable profile information are removed, so the
    // customer account no longer exists and the number can register again.
    const deletedMobile =
      `DEL${String(userId).padStart(12, '0').slice(-12)}`;

    await new sql.Request(transaction)
      .input('UserId', sql.Int, userId)
      .input('DeletedName', sql.NVarChar(100), 'Deleted Account')
      .input('DeletedMobile', sql.NVarChar(15), deletedMobile)
      .query(`
        UPDATE ${TABLES.users}
        SET Name = @DeletedName,
            MobileNo = @DeletedMobile,
            Address = NULL,
            DateOfBirth = NULL,
            MaritalStatus = NULL,
            AnniversaryDate = NULL
        WHERE UserId = @UserId
      `);

    await transaction.commit();

    return res.status(200).json({
      success: true,
      message: 'Your account has been permanently deleted.',
      deletedAt: new Date().toISOString(),
    });
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (_) {}

    console.error('Delete customer account error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete the account. Please try again.',
    });
  }
};

module.exports = {
  getProfile,
  updateProfile,
  getAddresses,
  createAddress,
  updateAddress,
  deleteAddress,
  deleteAccount,
};
