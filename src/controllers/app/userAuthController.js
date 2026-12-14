const crypto = require('crypto');

const { poolPromise, sql } = require('../../config/db');
const {
  isConfigured: isWhatsAppConfigured,
  isOtpConfigured,
  otpTemplate,
  otpConfigurationIssues,
  sendOtp,
} = require('../../notifications/whatsAppService');

const OTP_TTL_SECONDS = 5 * 60;
const OTP_RESEND_COOLDOWN_SECONDS = 60;
const OTP_MAX_ATTEMPTS = 5;
const AUDIT_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const AUDIT_MAX_ATTEMPTS = 5;
const AUDIT_MIN_CODE_LENGTH = 6;
const auditAttempts = new Map();

const normalizeMobile = (value) => {
  let digits = String(value ?? '').replace(/\D/g, '');

  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  }

  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  return digits;
};

const isValidMobile = (mobileNo) => /^\d{10}$/.test(mobileNo);
const isValidDate = (value) => !value || !Number.isNaN(Date.parse(value));

const cleanPurpose = (value) => {
  const purpose = String(value || '').trim().toUpperCase();
  return ['LOGIN', 'SIGNUP'].includes(purpose) ? purpose : null;
};

const cleanOtp = (value) => String(value || '').replace(/\D/g, '');

const getOtpSecret = () => {
  // Dedicated secret is preferred. JWT_SECRET keeps existing deployments
  // operational until the separate OTP secret is configured.
  const secret = String(
    process.env.WHATSAPP_OTP_HASH_SECRET || process.env.JWT_SECRET || ''
  ).trim();
  return secret.length >= 32 ? secret : null;
};

const hashOtp = ({ challengeId, mobileNo, purpose, otp }) =>
  crypto
    .createHmac('sha256', getOtpSecret())
    .update(`${challengeId}:${mobileNo}:${purpose}:${otp}`)
    .digest('hex');

const timingSafeHashMatch = (left, right) => {
  const first = Buffer.from(String(left || ''), 'utf8');
  const second = Buffer.from(String(right || ''), 'utf8');
  return first.length === second.length && crypto.timingSafeEqual(first, second);
};

const auditLoginConfig = () => {
  const enabled =
    String(process.env.HDFC_AUDIT_LOGIN_ENABLED || '').trim().toLowerCase() ===
    'true';
  const mobileNo = normalizeMobile(process.env.HDFC_AUDIT_LOGIN_MOBILE);
  const accessCode = String(process.env.HDFC_AUDIT_LOGIN_CODE || '').trim();
  const expiresAt = new Date(
    String(process.env.HDFC_AUDIT_LOGIN_EXPIRES_AT || '').trim()
  );
  const isUatGateway =
    String(process.env.HDFC_ENV || 'sandbox').trim().toLowerCase() !==
    'production';
  const validExpiry =
    !Number.isNaN(expiresAt.getTime()) && expiresAt.getTime() > Date.now();

  const issues = [];
  if (!enabled) issues.push('HDFC_AUDIT_LOGIN_ENABLED must be true');
  if (!isUatGateway) issues.push('audit login is disabled for production');
  if (!isValidMobile(mobileNo)) {
    issues.push('HDFC_AUDIT_LOGIN_MOBILE must be a valid 10-digit number');
  }
  if (accessCode.length < AUDIT_MIN_CODE_LENGTH) {
    issues.push(
      `HDFC_AUDIT_LOGIN_CODE must contain at least ${AUDIT_MIN_CODE_LENGTH} characters`
    );
  }
  if (!validExpiry) {
    issues.push('HDFC_AUDIT_LOGIN_EXPIRES_AT must be a future ISO-8601 date');
  }

  return {
    enabled,
    active: issues.length === 0,
    issues,
    mobileNo,
    accessCode,
    expiresAt,
  };
};

const secureTextMatch = (left, right) => {
  const first = crypto.createHash('sha256').update(String(left)).digest();
  const second = crypto.createHash('sha256').update(String(right)).digest();
  return crypto.timingSafeEqual(first, second);
};

const auditAttemptKey = (req, mobileNo) =>
  `${String(req.ip || 'unknown')}:${mobileNo}`;

const auditAttemptStatus = (key) => {
  const now = Date.now();
  const current = auditAttempts.get(key);

  if (!current || current.windowStartedAt + AUDIT_ATTEMPT_WINDOW_MS <= now) {
    const fresh = { count: 0, windowStartedAt: now };
    auditAttempts.set(key, fresh);
    return fresh;
  }

  return current;
};

const otpConfigurationError = () => {
  if (!isWhatsAppConfigured || !isOtpConfigured || !otpTemplate) {
    const missing = otpConfigurationIssues.join(', ');
    console.error(`WhatsApp OTP configuration missing: ${missing}`);
    return process.env.NODE_ENV === 'production'
      ? 'WhatsApp verification is temporarily unavailable. Please contact Twisted Toppings support.'
      : `WhatsApp OTP setup is incomplete. Missing: ${missing}.`;
  }

  if (!getOtpSecret()) {
    return 'WhatsApp OTP security is not configured. Please contact Twisted Toppings support.';
  }

  return null;
};

const getUserByMobile = async (pool, mobileNo) => {
  const result = await pool.request()
    .input('MobileNo', sql.NVarChar(10), mobileNo)
    .query(`
      SELECT TOP 1 UserId, Name, MobileNo, Address
      FROM Users
      WHERE MobileNo = @MobileNo
    `);

  return result.recordset[0] || null;
};

const consumeOtpChallenge = async ({
  pool,
  challengeId,
  mobileNo,
  purpose,
  otp,
}) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(challengeId || ''))) {
    return { success: false, message: 'Invalid verification request. Please request a new code.' };
  }

  if (!/^\d{6}$/.test(otp)) {
    return { success: false, message: 'Enter the 6-digit WhatsApp code.' };
  }

  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

    const challenge = await new sql.Request(transaction)
      .input('ChallengeId', sql.UniqueIdentifier, challengeId)
      .input('MobileNo', sql.NVarChar(10), mobileNo)
      .input('Purpose', sql.NVarChar(20), purpose)
      .query(`
        SELECT TOP 1
          ChallengeId, OtpHash, AttemptCount, MaxAttempts, ExpiresAt,
          DeliveryStatus, VerifiedAt
        FROM [TwistedToppings_app].[UserOtpChallenges] WITH (UPDLOCK, HOLDLOCK)
        WHERE ChallengeId = @ChallengeId
          AND MobileNo = @MobileNo
          AND Purpose = @Purpose
      `);

    const row = challenge.recordset[0];

    if (!row || row.VerifiedAt || row.DeliveryStatus !== 'Sent' || new Date(row.ExpiresAt) <= new Date()) {
      await transaction.commit();
      return { success: false, message: 'This code has expired. Request a new WhatsApp code.' };
    }

    if (Number(row.AttemptCount) >= Number(row.MaxAttempts)) {
      await transaction.commit();
      return { success: false, message: 'Too many incorrect attempts. Request a new WhatsApp code.' };
    }

    const expectedHash = hashOtp({ challengeId, mobileNo, purpose, otp });

    if (!timingSafeHashMatch(row.OtpHash, expectedHash)) {
      await new sql.Request(transaction)
        .input('ChallengeId', sql.UniqueIdentifier, challengeId)
        .query(`
          UPDATE [TwistedToppings_app].[UserOtpChallenges]
          SET AttemptCount = AttemptCount + 1, UpdatedAt = GETDATE()
          WHERE ChallengeId = @ChallengeId
        `);

      await transaction.commit();
      return { success: false, message: 'Incorrect WhatsApp code. Please try again.' };
    }

    await new sql.Request(transaction)
      .input('ChallengeId', sql.UniqueIdentifier, challengeId)
      .query(`
        UPDATE [TwistedToppings_app].[UserOtpChallenges]
        SET VerifiedAt = GETDATE(), UpdatedAt = GETDATE()
        WHERE ChallengeId = @ChallengeId
      `);

    await transaction.commit();
    return { success: true };
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (_) {}
    throw error;
  }
};

const checkMobile = async (req, res) => {
  try {
    const mobileNo = normalizeMobile(req.body.mobileNo);

    if (!isValidMobile(mobileNo)) {
      return res.status(400).json({ success: false, message: 'Enter a valid 10-digit WhatsApp number.' });
    }

    const pool = await poolPromise;
    const user = await getUserByMobile(pool, mobileNo);

    if (user) {
      const auditConfig = auditLoginConfig();

      // Never silently send a WhatsApp OTP when this number was deliberately
      // selected for bank testing but its audit configuration is incomplete.
      if (
        auditConfig.enabled &&
        auditConfig.mobileNo === mobileNo &&
        !auditConfig.active
      ) {
        console.error('HDFC audit login configuration is incomplete.', {
          issues: auditConfig.issues,
        });
        return res.status(503).json({
          success: false,
          code: 'HDFC_AUDIT_LOGIN_MISCONFIGURED',
          message: `HDFC audit login configuration is incomplete: ${auditConfig.issues.join(
            '; '
          )}.`,
        });
      }

      return res.status(200).json({
        success: true,
        exists: true,
        loginMethod: auditConfig.active && auditConfig.mobileNo === mobileNo
          ? 'AUDIT_ACCESS_CODE'
          : 'WHATSAPP_OTP',
      });
    }

    return res.status(200).json({
      success: true,
      exists: false,
      message: 'This WhatsApp number is not registered. Create your account first.',
    });
  } catch (error) {
    console.error('Check mobile error:', error.message);
    return res.status(500).json({ success: false, message: 'Server error.' });
  }
};

const requestOtp = async (req, res) => {
  try {
    const mobileNo = normalizeMobile(req.body?.mobileNo);
    const purpose = cleanPurpose(req.body?.purpose);
    const configurationError = otpConfigurationError();

    if (!isValidMobile(mobileNo) || !purpose) {
      return res.status(400).json({ success: false, message: 'Enter a valid WhatsApp number and verification purpose.' });
    }

    if (configurationError) {
      console.error('WhatsApp OTP request rejected:', configurationError);
      return res.status(503).json({ success: false, message: configurationError });
    }

    const pool = await poolPromise;
    const existingUser = await getUserByMobile(pool, mobileNo);

    if (purpose === 'LOGIN' && !existingUser) {
      return res.status(404).json({ success: false, message: 'This WhatsApp number is not registered. Create your account first.' });
    }

    if (purpose === 'SIGNUP' && existingUser) {
      return res.status(409).json({ success: false, message: 'This WhatsApp number is already registered. Please log in.' });
    }

    const recent = await pool.request()
      .input('MobileNo', sql.NVarChar(10), mobileNo)
      .input('Purpose', sql.NVarChar(20), purpose)
      .query(`
        SELECT TOP 1 CreatedAt
        FROM [TwistedToppings_app].[UserOtpChallenges]
        WHERE MobileNo = @MobileNo
          AND Purpose = @Purpose
          AND DeliveryStatus = 'Sent'
          AND CreatedAt > DATEADD(SECOND, -${OTP_RESEND_COOLDOWN_SECONDS}, GETDATE())
        ORDER BY CreatedAt DESC
      `);

    if (recent.recordset.length > 0) {
      return res.status(429).json({
        success: false,
        message: 'Please wait one minute before requesting another WhatsApp code.',
      });
    }

    const challengeId = crypto.randomUUID();
    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = hashOtp({ challengeId, mobileNo, purpose, otp });

    await pool.request()
      .input('ChallengeId', sql.UniqueIdentifier, challengeId)
      .input('MobileNo', sql.NVarChar(10), mobileNo)
      .input('Purpose', sql.NVarChar(20), purpose)
      .input('OtpHash', sql.Char(64), otpHash)
      .input('MaxAttempts', sql.Int, OTP_MAX_ATTEMPTS)
      .input('ExpiresAt', sql.DateTime2, new Date(Date.now() + OTP_TTL_SECONDS * 1000))
      .query(`
        INSERT INTO [TwistedToppings_app].[UserOtpChallenges]
        (ChallengeId, MobileNo, Purpose, OtpHash, MaxAttempts, ExpiresAt)
        VALUES
        (@ChallengeId, @MobileNo, @Purpose, @OtpHash, @MaxAttempts, @ExpiresAt)
      `);

    const delivery = await sendOtp({ mobileNo, otp, challengeId });

    if (!delivery.success) {
      await pool.request()
        .input('ChallengeId', sql.UniqueIdentifier, challengeId)
        .input('ProviderError', sql.NVarChar(500), String(delivery.error || 'WhatsApp provider rejected the request.').slice(0, 500))
        .query(`
          UPDATE [TwistedToppings_app].[UserOtpChallenges]
          SET DeliveryStatus = 'Failed', ProviderError = @ProviderError, UpdatedAt = GETDATE()
          WHERE ChallengeId = @ChallengeId
        `);

      return res.status(503).json({
        success: false,
        code: delivery.code || 'WHATSAPP_DELIVERY_FAILED',
        message:
          delivery.clientMessage ||
          'WhatsApp verification is temporarily unavailable. Please try again shortly.',
      });
    }

    await pool.request()
      .input('ChallengeId', sql.UniqueIdentifier, challengeId)
      .input('ProviderJobId', sql.NVarChar(100), String(delivery.jobId || '').slice(0, 100) || null)
      .query(`
        UPDATE [TwistedToppings_app].[UserOtpChallenges]
        SET DeliveryStatus = 'Sent', ProviderJobId = @ProviderJobId, UpdatedAt = GETDATE()
        WHERE ChallengeId = @ChallengeId
      `);

    return res.status(200).json({
      success: true,
      challengeId,
      expiresInSeconds: OTP_TTL_SECONDS,
      deliveryChannel: 'whatsapp',
      message: 'A 6-digit verification code was sent on WhatsApp.',
    });
  } catch (error) {
    console.error('WhatsApp OTP request error:', error.message);
    return res.status(500).json({ success: false, message: 'Unable to send the WhatsApp code right now.' });
  }
};

const verifyLoginOtp = async (req, res) => {
  try {
    const mobileNo = normalizeMobile(req.body?.mobileNo);
    const challengeId = String(req.body?.challengeId || '').trim();
    const otp = cleanOtp(req.body?.otp);

    if (!isValidMobile(mobileNo)) {
      return res.status(400).json({ success: false, message: 'Enter a valid WhatsApp number.' });
    }

    const configurationError = otpConfigurationError();
    if (configurationError) {
      return res.status(503).json({ success: false, message: configurationError });
    }

    const pool = await poolPromise;
    const verified = await consumeOtpChallenge({
      pool,
      challengeId,
      mobileNo,
      purpose: 'LOGIN',
      otp,
    });

    if (!verified.success) {
      return res.status(400).json(verified);
    }

    const user = await getUserByMobile(pool, mobileNo);
    if (!user) {
      return res.status(404).json({ success: false, message: 'Account no longer exists. Please contact support.' });
    }

    return res.status(200).json({ success: true, user });
  } catch (error) {
    console.error('WhatsApp OTP verification error:', error.message);
    return res.status(500).json({ success: false, message: 'Unable to verify the WhatsApp code right now.' });
  }
};

const auditLogin = async (req, res) => {
  try {
    const mobileNo = normalizeMobile(req.body?.mobileNo);
    const accessCode = String(req.body?.accessCode || '').trim();
    const config = auditLoginConfig();

    if (
      !isValidMobile(mobileNo) ||
      accessCode.length < AUDIT_MIN_CODE_LENGTH
    ) {
      return res.status(400).json({
        success: false,
        message: 'Enter the HDFC audit mobile number and access code.',
      });
    }

    if (!config.active || config.mobileNo !== mobileNo) {
      return res.status(403).json({
        success: false,
        message: 'HDFC audit login is unavailable or expired.',
      });
    }

    const attemptKey = auditAttemptKey(req, mobileNo);
    const attempts = auditAttemptStatus(attemptKey);

    if (attempts.count >= AUDIT_MAX_ATTEMPTS) {
      return res.status(429).json({
        success: false,
        message: 'Too many audit login attempts. Try again after 15 minutes.',
      });
    }

    if (!secureTextMatch(accessCode, config.accessCode)) {
      attempts.count += 1;
      return res.status(401).json({
        success: false,
        message: 'Invalid HDFC audit login credentials.',
      });
    }

    const pool = await poolPromise;
    const user = await getUserByMobile(pool, mobileNo);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'The configured HDFC audit user account does not exist.',
      });
    }

    auditAttempts.delete(attemptKey);
    console.info('HDFC UAT audit account login accepted.', {
      userId: user.UserId,
      expiresAt: config.expiresAt.toISOString(),
    });

    return res.status(200).json({
      success: true,
      auditSession: true,
      user,
    });
  } catch (error) {
    console.error('HDFC audit login error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Unable to complete HDFC audit login right now.',
    });
  }
};

const registerUser = async (req, res) => {
  try {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const mobileNo = normalizeMobile(req.body.mobileNo);
    const address = typeof req.body.address === 'string' && req.body.address.trim()
      ? req.body.address.trim()
      : null;
    const dob = req.body.dob || null;
    const anniversaryDate = req.body.anniversaryDate || null;
    const maritalStatus = typeof req.body.maritalStatus === 'string' && req.body.maritalStatus.trim()
      ? req.body.maritalStatus.trim()
      : 'Single';
    const challengeId = String(req.body?.otpChallengeId || '').trim();
    const otp = cleanOtp(req.body?.otp);

    if (!name || !isValidMobile(mobileNo)) {
      return res.status(400).json({ success: false, message: 'Name and a valid WhatsApp number are required.' });
    }

    const configurationError = otpConfigurationError();
    if (configurationError) {
      return res.status(503).json({ success: false, message: configurationError });
    }

    if (name.length > 100) {
      return res.status(400).json({ success: false, message: 'Name must be 100 characters or fewer.' });
    }

    if (!isValidDate(dob) || !isValidDate(anniversaryDate)) {
      return res.status(400).json({ success: false, message: 'DOB/Anniversary date is invalid.' });
    }

    const pool = await poolPromise;
    const existing = await getUserByMobile(pool, mobileNo);

    if (existing) {
      return res.status(409).json({ success: false, message: 'WhatsApp number already registered.' });
    }

    const verified = await consumeOtpChallenge({
      pool,
      challengeId,
      mobileNo,
      purpose: 'SIGNUP',
      otp,
    });

    if (!verified.success) {
      return res.status(400).json(verified);
    }

    const result = await pool.request()
      .input('Name', sql.NVarChar(100), name)
      .input('MobileNo', sql.NVarChar(10), mobileNo)
      .input('Address', sql.NVarChar(250), address)
      .input('DateOfBirth', sql.Date, dob)
      .input('MaritalStatus', sql.NVarChar(20), maritalStatus)
      .input('AnniversaryDate', sql.Date, anniversaryDate)
      .query(`
        INSERT INTO Users (Name, MobileNo, Address, DateOfBirth, MaritalStatus, AnniversaryDate)
        OUTPUT INSERTED.UserId, INSERTED.Name, INSERTED.MobileNo, INSERTED.Address
        VALUES (@Name, @MobileNo, @Address, @DateOfBirth, @MaritalStatus, @AnniversaryDate)
      `);

    return res.status(201).json({
      success: true,
      message: 'Account created successfully!',
      user: result.recordset[0],
    });
  } catch (error) {
    console.error('Registration error:', error.message);
    if (error.number === 2601 || error.number === 2627) {
      return res.status(409).json({ success: false, message: 'WhatsApp number already registered.' });
    }
    return res.status(500).json({ success: false, message: 'Failed to create account.' });
  }
};

module.exports = {
  checkMobile,
  requestOtp,
  verifyLoginOtp,
  auditLogin,
  registerUser,
};
