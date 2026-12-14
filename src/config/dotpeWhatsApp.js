const clean = (value) =>
  String(value || '')
    .trim();

const positiveInteger = (value) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0
    ? parsed
    : null;
};

const normalizeTemplateLanguage = (value) => {
  const normalized = clean(value || 'en')
    .replace('-', '_');

  const [language, region, ...extra] = normalized.split('_');

  if (!/^[a-z]{2,3}$/i.test(language) || extra.length > 0) {
    return normalized;
  }

  if (!region) {
    return language.toLowerCase();
  }

  return /^[a-z]{2}$/i.test(region)
    ? `${language.toLowerCase()}_${region.toUpperCase()}`
    : normalized;
};

const normalizeWhatsAppNumber = (value) => {
  let digits = String(value || '').replace(/\D/g, '');

  if (digits.length === 10) {
    digits = `91${digits}`;
  }

  return /^91\d{10}$/.test(digits)
    ? digits
    : null;
};

const template = (prefix) => {
  const eventId = positiveInteger(process.env[`${prefix}_EVENT_ID`]);
  const name = clean(process.env[`${prefix}_TEMPLATE_NAME`]);
  const language = normalizeTemplateLanguage(
    process.env[`${prefix}_TEMPLATE_LANGUAGE`] || 'en'
  );

  if (!eventId && !name) return null;

  return eventId
    ? { eventId }
    : { template: { name, language } };
};

const apiKey = clean(process.env.DOTPE_API_KEY);
const wabaNumber = normalizeWhatsAppNumber(process.env.DOTPE_WABA_NUMBER);
const merchantId = positiveInteger(process.env.DOTPE_MERCHANT_ID);
// `crm` is the source used by DotPe's official template-send examples.
const source = clean(process.env.DOTPE_SOURCE || 'crm');
const baseUrl = clean(
  process.env.DOTPE_WHATSAPP_BASE_URL ||
  'https://api.dotpe.in/api/comm/public/enterprise/v1'
).replace(/\/+$/, '');

const isConfigured = Boolean(apiKey && wabaNumber);
const otpTemplate = template('DOTPE_OTP');
const orderStatusTemplate = template('DOTPE_ORDER_STATUS');

const apiKeyIsDocumentationSample = apiKey.toLowerCase() === 'dpmat-xyz';
const wabaIsDocumentationSample = [
  '917976890438',
  '919650888922',
].includes(wabaNumber);
const otpEventIsDocumentationSample = [581, 736, 12345].includes(
  Number(process.env.DOTPE_OTP_EVENT_ID)
);

const otpConfigurationIssues = Object.freeze([
  ...(!apiKey || apiKeyIsDocumentationSample
    ? ['DOTPE_API_KEY (real merchant key, not dpmat-xyz)']
    : []),
  ...(!wabaNumber || wabaIsDocumentationSample
    ? ['DOTPE_WABA_NUMBER (Twisted Toppings business number)']
    : []),
  ...(!otpTemplate
    || otpEventIsDocumentationSample
    ? ['DOTPE_OTP_EVENT_ID or DOTPE_OTP_TEMPLATE_NAME (approved account value)']
    : []),
]);

const isOtpConfigured = otpConfigurationIssues.length === 0;

module.exports = {
  apiKey,
  wabaNumber,
  merchantId,
  source,
  baseUrl,
  isConfigured,
  isOtpConfigured,
  otpTemplate,
  orderStatusTemplate,
  otpConfigurationIssues,
  normalizeWhatsAppNumber,
};
