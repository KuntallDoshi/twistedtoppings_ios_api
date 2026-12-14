const {
  appId,
  appApiKey,
  broadcastSegment,
  isConfigured,
} = require('../config/onesignal');

const ONESIGNAL_URL =
  'https://api.onesignal.com/notifications?c=push';

const sendPush = async ({
  title,
  message,
  data = {},
  userIds = [],
  sendToAll = false,
  imageUrl = null,
  idempotencyKey = null,
}) => {
  try {
    if (!isConfigured) {
      console.error(
        '❌ OneSignal config invalid.'
      );

      console.error(
        'App ID:',
        appId || '(missing)'
      );

      return {
        success: false,
        error:
          'OneSignal configuration invalid.',
      };
    }

    const cleanTitle =
      String(title || '').trim();

    const cleanMessage =
      String(message || '').trim();

    if (
      !cleanTitle ||
      !cleanMessage
    ) {
      return {
        success: false,
        error:
          'Title/message missing.',
      };
    }

    const body = {
      app_id:
        appId,

      headings: {
        en:
          cleanTitle,
      },

      contents: {
        en:
          cleanMessage,
      },

      data,
    };

    const normalizedUserIds = Array.isArray(userIds) ? userIds : [userIds];

    const externalIds = sendToAll
      ? []
      : [
          ...new Set(
            normalizedUserIds
              .map((id) => String(id).trim())
              .filter(Boolean),
          ),
        ];

    // =========================================
    // SEND TO ALL SUBSCRIBED USERS
    // =========================================

    if (sendToAll) {
      body.included_segments = [
        broadcastSegment,
      ];

      body.target_channel =
        'push';
    }

    // =========================================
    // SEND TO SELECTED CUSTOMER(S)
    // =========================================

    else {
      if (
        externalIds.length === 0
      ) {
        return {
          success: false,
          error:
            'No external user IDs supplied.',
        };
      }

      body.include_aliases = {
        external_id:
          externalIds,
      };

      body.target_channel =
        'push';
    }

    if (
      imageUrl &&
      String(imageUrl).trim()
    ) {
      body.big_picture =
        String(
          imageUrl,
        ).trim();
    }

    if (
      idempotencyKey
    ) {
      body.idempotency_key =
        String(
          idempotencyKey,
        );
    }

    console.info('OneSignal push request.', {
      audience: sendToAll ? 'all-subscribed' : `${externalIds.length} external user(s)`,
      type: String(data?.type || 'general'),
      hasImage: Boolean(imageUrl),
    });

    const response =
      await fetch(
        ONESIGNAL_URL,
        {
          method:
              'POST',

          headers: {
            'Content-Type':
                'application/json',

            Authorization:
                `Key ${appApiKey}`,
          },

          body:
              JSON.stringify(
            body,
          ),
        },
      );

    const raw =
      await response.text();

    let result;

    try {
      result =
        JSON.parse(
          raw,
        );
    } catch (_) {
      result = {
        raw,
      };
    }

    console.info('OneSignal push response.', {
      httpStatus: response.status,
      notificationId: result?.id || null,
      invalidAliasCount: Array.isArray(result?.errors?.invalid_aliases?.external_id)
        ? result.errors.invalid_aliases.external_id.length
        : 0,
    });

    if (
      !response.ok
    ) {
      return {
        success: false,

        statusCode:
            response.status,

        error:
            result,
      };
    }

    const recipientCount = Number(result.recipients);

    if (
      !result.id ||
      (Number.isFinite(recipientCount) && recipientCount === 0)
    ) {
      console.warn(
        '⚠️ OneSignal accepted request but returned no notification ID.'
      );

      return {
        success: false,

        noRecipients:
            true,

        retryable:
            false,

        code:
            'NO_SUBSCRIBERS',

        error:
            Array.isArray(result.errors)
              ? result.errors.join(' ')
              : result,
      };
    }

    console.log(
      '✅ PUSH CREATED:',
      result.id,
    );

    return {
      success: true,

      notificationId:
          result.id,

      recipientCount:
          Number.isFinite(recipientCount)
            ? recipientCount
            : null,

      result,
    };
  } catch (error) {
    console.error(
      '❌ OneSignal send exception:',
      error,
    );

    return {
      success: false,

      error:
          error.message,
    };
  }
};

module.exports = {
  sendPush,
};
