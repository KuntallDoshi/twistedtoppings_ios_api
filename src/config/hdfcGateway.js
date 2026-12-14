const {
  Juspay,
} = require('expresscheckout-nodejs');
const fs = require('fs');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..', '..');

// The SDK's default logger writes full encrypted JWE request/response payloads.
// Keep production logs concise unless a short-lived troubleshooting override is set.
if (String(process.env.HDFC_SDK_VERBOSE_LOGS || '').toLowerCase() !== 'true') {
  Juspay.customLogger = () => Juspay.silentLogger;
}

const required = (name) => {
  const value =
    String(process.env[name] || '').trim();

  if (!value) {
    throw new Error(
      `Missing HDFC environment variable: ${name}`
    );
  }

  return value;
};

const optional = (name) =>
  String(process.env[name] || '').trim();

const normalizePem = (value) =>
  String(value || '')
    .replace(/^['"]|['"]$/g, '')
    .replace(/\\n/g, '\n')
    .trim();

const assertPem = ({ value, label }) => {
  const pem = normalizePem(value);

  if (!pem.includes('-----BEGIN ') || !pem.includes('-----END ')) {
    throw new Error(
      `${label} is not a valid PEM value. Check that the complete key, ` +
      'including its BEGIN and END lines, was provided.'
    );
  }

  return `${pem}\n`;
};

const readPem = ({
  valueName,
  base64Name,
  pathName,
  label,
}) => {
  const inlineValue =
    optional(valueName);

  if (inlineValue) {
    return assertPem({
      value: inlineValue,
      label,
    });
  }

  const base64Value =
    optional(base64Name);

  if (base64Value) {
    let decoded;

    try {
      decoded = Buffer
        .from(base64Value, 'base64')
        .toString('utf8');
    } catch (error) {
      throw new Error(
        `Unable to decode ${label} from ${base64Name}: ${error.message}`
      );
    }

    return assertPem({
      value: decoded,
      label,
    });
  }

  const configuredPath =
    optional(pathName);

  if (!configuredPath) {
    throw new Error(
      `Missing ${label}. Set ${pathName} to a protected PEM file path ` +
      `or set ${valueName}/${base64Name} as a protected environment secret.`
    );
  }

  const cleanPath = configuredPath
    .replace(/^['"]|['"]$/g, '');

  const candidatePaths = path.isAbsolute(cleanPath)
    ? [cleanPath]
    : [
      path.resolve(projectRoot, cleanPath),
      path.resolve(process.cwd(), cleanPath),
    ];

  const resolvedPath = [...new Set(candidatePaths)]
    .find((candidate) => fs.existsSync(candidate));

  if (!resolvedPath) {
    throw new Error(
      `Unable to read ${label}. File not found. Checked: ` +
      candidatePaths.join(', ')
    );
  }

  try {
    return assertPem({
      value: fs.readFileSync(resolvedPath, 'utf8'),
      label,
    });
  } catch (error) {
    if (error.message.includes('is not a valid PEM value')) {
      throw error;
    }

    throw new Error(
      `Unable to read ${label} from ${resolvedPath}: ${error.message}`
    );
  }
};


const environment =
  String(process.env.HDFC_ENV || 'sandbox')
    .trim()
    .toLowerCase();

if (!['sandbox', 'production'].includes(environment)) {
  throw new Error(
    'HDFC_ENV must be either sandbox or production.'
  );
}


const merchantId =
  required('HDFC_MERCHANT_ID');

const authMode =
  (optional('HDFC_AUTH_MODE') || 'basic')
    .toLowerCase();

if (!['basic', 'jwt'].includes(authMode)) {
  throw new Error(
    'HDFC_AUTH_MODE must be either basic or jwt.'
  );
}

const apiKey =
  authMode === 'basic'
    ? required('HDFC_API_KEY')
    : optional('HDFC_API_KEY');

// expresscheckout-nodejs@1.0.0 Base64-encodes this value directly when it
// builds the Basic Authorization header. HDFC/Juspay Basic Auth expects the
// API key as the username and an empty password: Base64("<API_KEY>:").
const basicAuthApiKey =
  apiKey
    ? (
      apiKey.endsWith(':')
        ? apiKey
        : apiKey + ':'
    )
    : undefined;

// JWT mode in the SmartGateway dashboard is JWE + JWS encryption. The
// official SDK signs each server-to-server request using the merchant private
// key and encrypts it with HDFC/Juspay's public key. Nothing is sent to the
// Flutter application except the usual short-lived HyperSDK sdk_payload.
const HDFC_CONFIG = {
  environment,

  authMode,

  merchantId,

  apiKey,

  paymentPageClientId:
    process.env.HDFC_PAYMENT_PAGE_CLIENT_ID ||
    (
      environment === 'production'
        ? merchantId
        : 'hdfcmaster'
    ),

  returnUrl:
    required('HDFC_RETURN_URL'),

  baseUrl:
    String(process.env.HDFC_BASE_URL || '').trim() ||
    (
      environment === 'production'
        ? 'https://smartgateway.hdfc.bank.in'
        : 'https://smartgateway.hdfcuat.bank.in'
    ),
};


let hdfcClient = null;

const getHdfcClient = () => {
  if (hdfcClient) {
    return hdfcClient;
  }

  const jweAuth = authMode === 'jwt'
    ? {
      keyId: required('HDFC_JWT_KEY_ID'),
      privateKey: readPem({
        valueName: 'HDFC_JWT_PRIVATE_KEY',
        base64Name: 'HDFC_JWT_PRIVATE_KEY_BASE64',
        pathName: 'HDFC_JWT_PRIVATE_KEY_PATH',
        label: 'HDFC JWT merchant private key',
      }),
      publicKey: readPem({
        valueName: 'HDFC_JWT_PUBLIC_KEY',
        base64Name: 'HDFC_JWT_PUBLIC_KEY_BASE64',
        pathName: 'HDFC_JWT_PUBLIC_KEY_PATH',
        label: 'HDFC JWT bank public key',
      }),
    }
    : undefined;

  hdfcClient = new Juspay({
    merchantId:
      HDFC_CONFIG.merchantId,

    apiKey:
      basicAuthApiKey,

    jweAuth,

    baseUrl:
      HDFC_CONFIG.baseUrl,
  });

  return hdfcClient;
};


module.exports = {
  getHdfcClient,
  HDFC_CONFIG,
};
