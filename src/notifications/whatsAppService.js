const crypto = require('crypto');

const {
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
} = require('../config/dotpeWhatsApp');

const maskNumber = (value) => {
  const digits = String(value || '');
  return digits.length > 4
    ? `${digits.slice(0, 4)}******${digits.slice(-2)}`
    : '[invalid]';
};

const cleanParam = (value, maxLength = 250) =>
  String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, maxLength);

const classifyProviderFailure = ({ httpStatus, result }) => {
  const providerMessage = String(
    result?.error || result?.message || 'WhatsApp provider rejected the message.'
  ).trim();
  const normalized = providerMessage.toLowerCase();

  if (
    normalized.includes('waba') ||
    normalized.includes('business phone number')
  ) {
    return {
      code: 'WABA_NOT_FOUND',
      retryable: false,
      error: providerMessage,
      clientMessage:
        'WhatsApp verification is temporarily unavailable because the business sender is not connected. Please contact Twisted Toppings support.',
    };
  }

  if (httpStatus === 401 || normalized.includes('unauthorized')) {
    return {
      code: 'DOTPE_AUTH_FAILED',
      retryable: false,
      error: providerMessage,
      clientMessage:
        'WhatsApp verification is temporarily unavailable. Please contact Twisted Toppings support.',
    };
  }

  if (normalized.includes('template')) {
    return {
      code: 'TEMPLATE_REJECTED',
      retryable: false,
      error: providerMessage,
      clientMessage:
        'WhatsApp verification is temporarily unavailable because the verification template could not be used. Please contact Twisted Toppings support.',
    };
  }

  if (
    normalized.includes('recipient') ||
    normalized.includes('destination') ||
    normalized.includes('invalid phone')
  ) {
    return {
      code: 'INVALID_RECIPIENT',
      retryable: false,
      error: providerMessage,
      clientMessage:
        'Unable to send a WhatsApp code to this number. Confirm that it is active on WhatsApp and try again.',
    };
  }

  return {
    code: 'DOTPE_REJECTED',
    retryable: httpStatus >= 500,
    error: providerMessage,
    clientMessage:
      'WhatsApp verification is temporarily unavailable. Please try again shortly.',
  };
};

const sendTemplate = async ({
  recipient,
  template,
  body = [],
  button = [],
  clientRefId,
  category,
}) => {
  const normalizedRecipient = normalizeWhatsAppNumber(recipient);

  if (!isConfigured) {
    return { success: false, disabled: true, error: 'DotPe WhatsApp is not configured.' };
  }

  if (!template) {
    return { success: false, disabled: true, error: `DotPe ${category} template is not configured.` };
  }

  if (!normalizedRecipient) {
    return { success: false, error: 'A valid Indian WhatsApp number is required.' };
  }

  const buttonValues = Array.isArray(button)
    ? button
    : Object.values(button || {});

  const payload = {
    ...template,
    ...(merchantId ? { merchantId } : {}),
    wabaNumber,
    recipients: [normalizedRecipient],
    source,
    clientRefId: cleanParam(clientRefId || crypto.randomUUID(), 100),
    params: {
      body: body.map((value) => cleanParam(value)),
      ...(buttonValues.length > 0
        ? {
          // DotPe's Go API defines params.button as []string. Values are in
          // the same order as the dynamic buttons in the approved template.
          button: buttonValues
            .map((value) => cleanParam(value))
            .filter(Boolean),
        }
        : {}),
    },
  };

  try {
    const response = await fetch(`${baseUrl}/wa/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Dotpe-Api-Key': apiKey,
      },
      body: JSON.stringify(payload),
    });

    const raw = await response.text();
    let result;

    try {
      result = JSON.parse(raw);
    } catch (_) {
      result = { raw: raw.slice(0, 500) };
    }

    if (!response.ok || result?.status !== true) {
      const failure = classifyProviderFailure({
        httpStatus: response.status,
        result,
      });

      console.warn('DotPe WhatsApp message rejected.', {
        category,
        sender: maskNumber(wabaNumber),
        recipient: maskNumber(normalizedRecipient),
        httpStatus: response.status,
        code: failure.code,
        error: failure.error,
      });
      return {
        success: false,
        statusCode: response.status,
        ...failure,
      };
    }

    console.info('DotPe WhatsApp message accepted.', {
      category,
      sender: maskNumber(wabaNumber),
      recipient: maskNumber(normalizedRecipient),
      jobId: result.jobId || null,
    });
    return { success: true, jobId: result.jobId || null };
  } catch (error) {
    console.error('DotPe WhatsApp request failed.', {
      category,
      recipient: maskNumber(normalizedRecipient),
      message: error.message,
    });
    return {
      success: false,
      code: 'DOTPE_UNREACHABLE',
      retryable: true,
      error: 'Unable to contact the WhatsApp provider.',
      clientMessage: 'WhatsApp verification is temporarily unavailable. Please try again shortly.',
    };
  }
};

const sendOtp = ({ mobileNo, otp, challengeId }) =>
  sendTemplate({
    recipient: mobileNo,
    template: otpTemplate,
    // Authentication template `twisted_vc` uses the OTP in both places:
    // - body {{1}}
    // - Copy code URL variable exposed by DotPe as `buttonURI`
    body: [otp],
    button: [otp],
    clientRefId: `otp-${challengeId}`,
    category: 'OTP',
  });

const sendOrderStatusUpdate = ({ mobileNo, orderId, statusMessage }) =>
  sendTemplate({
    recipient: mobileNo,
    template: orderStatusTemplate,
    // Use an approved template: "Your Twisted Toppings order {{1}} is {{2}}."
    body: [String(orderId), statusMessage],
    clientRefId: `order-status-${orderId}-${Date.now()}`,
    category: 'order-status',
  });

module.exports = {
  isConfigured,
  isOtpConfigured,
  otpTemplate,
  orderStatusTemplate,
  otpConfigurationIssues,
  sendOtp,
  sendOrderStatusUpdate,
};
