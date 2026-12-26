var adminApp = require('firebase-admin/app');
var adminMessaging = require('firebase-admin/messaging');
var config = require('../config');
var installations = require('../repositories/push_installations');
var outbox = require('../repositories/notification_outbox');

var firebaseApp = null;
var firebaseInitializationFailed = false;
var poller = null;
var processing = false;
var uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
var retryableCodes = [
  'app/network-error',
  'messaging/internal-error',
  'messaging/quota-exceeded',
  'messaging/server-unavailable'
];
var invalidRegistrationCodes = [
  'messaging/invalid-argument',
  'messaging/invalid-registration-token',
  'messaging/registration-token-not-registered'
];

function isValidFid(fid) {
  return typeof fid === 'string' && /^[cdef][A-Za-z0-9_-]{21}$/.test(fid);
}

function getErrorCode(error) {
  return error && (error.code || (error.errorInfo && error.errorInfo.code)) || 'unknown';
}

function isTransientError(error) {
  var status = error && (error.status || error.statusCode);
  return status === 429 || (typeof status === 'number' && status >= 500) ||
    retryableCodes.includes(getErrorCode(error));
}

function isInvalidRegistration(error) {
  return invalidRegistrationCodes.includes(getErrorCode(error));
}

function payloadError(message) {
  var error = new Error(message);
  error.code = 'push/invalid-payload';
  return error;
}

function buildMessage(event) {
  var data;
  var notification;
  var channelId;

  if (event.event_type === 'message_received') {
    if (!uuidPattern.test(event.payload.conversationId) || !uuidPattern.test(event.payload.messageId)) {
      throw payloadError('Invalid message notification payload.');
    }
    data = {
      type: 'message_received',
      conversationId: event.payload.conversationId,
      messageId: event.payload.messageId
    };
    notification = {
      title: 'New message',
      body: 'You received a new message'
    };
    channelId = 'messages';
  } else if (event.event_type === 'friend_request_received') {
    if (!uuidPattern.test(event.payload.requestId) || !uuidPattern.test(event.payload.fromUserId)) {
      throw payloadError('Invalid friend-request notification payload.');
    }
    data = {
      type: 'friend_request_received',
      requestId: event.payload.requestId,
      fromUserId: event.payload.fromUserId
    };
    notification = {
      title: 'Friend request',
      body: 'You received a friend request'
    };
    channelId = 'friend_requests';
  } else if (event.event_type === 'friend_request_accepted') {
    if (!uuidPattern.test(event.payload.requestId) || !uuidPattern.test(event.payload.byUserId)) {
      throw payloadError('Invalid friend-request-accepted notification payload.');
    }
    data = {
      type: 'friend_request_accepted',
      requestId: event.payload.requestId,
      byUserId: event.payload.byUserId
    };
    notification = {
      title: 'Friend request accepted',
      body: 'Your friend request was accepted'
    };
    channelId = 'friend_requests';
  } else {
    throw payloadError('Unsupported push notification event type.');
  }

  return {
    notification: notification,
    data: data,
    android: {
      priority: 'high',
      ttl: 86400000,
      notification: { channelId: channelId }
    }
  };
}

function getFirebaseMessaging() {
  if (!config.firebase.projectId || firebaseInitializationFailed) {
    return null;
  }

  if (!firebaseApp) {
    try {
      firebaseApp = adminApp.initializeApp({
        credential: adminApp.applicationDefault(),
        projectId: config.firebase.projectId
      }, 'seminar-push-notifications');
    } catch (error) {
      firebaseInitializationFailed = true;
      console.error('Firebase Admin initialization failed', {
        eventType: 'configuration',
        errorCategory: 'configuration_error'
      });
      return null;
    }
  }

  return adminMessaging.getMessaging(firebaseApp);
}

function logFailure(eventType, errorCategory) {
  console.error('Push notification delivery failed', {
    eventType: eventType,
    errorCategory: errorCategory
  });
}

function logDeliveryFailure(eventType, errorCategory) {
  logFailure(eventType, errorCategory);
}

async function enqueue(recipientId, eventType, payload) {
  try {
    await outbox.enqueueAfterCommit(recipientId, eventType, payload);
  } catch (error) {
    logFailure(eventType, 'outbox_enqueue_error');
  }
}

async function deliver(event, messaging) {
  if (Number(event.age_seconds) >= 24 * 60 * 60) {
    await outbox.complete(event.id, 'retry_period_expired');
    logFailure(event.event_type, 'retry_period_expired');
    return;
  }

  var message;
  try {
    message = buildMessage(event);
  } catch (error) {
    await outbox.complete(event.id, getErrorCode(error));
    logFailure(event.event_type, 'permanent_invalid_payload');
    return;
  }

  var devices = await installations.listEnabledForUser(event.recipient_id);
  var shouldRetry = false;
  var lastRetryableCode = null;
  if (devices.length === 0) {
    await outbox.complete(event.id);
    return;
  }

  for (var i = 0; i < devices.length; i++) {
    try {
      await messaging.send(Object.assign({ fid: devices[i].fid }, message));
    } catch (error) {
      var errorCode = getErrorCode(error);
      if (isInvalidRegistration(error)) {
        await installations.removeIfFidMatches(
          devices[i].installation_id,
          devices[i].fid
        );
        logFailure(event.event_type, 'invalid_registration_removed');
      } else if (isTransientError(error)) {
        shouldRetry = true;
        lastRetryableCode = errorCode;
        logFailure(event.event_type, 'transient');
      } else {
        logFailure(event.event_type, 'permanent');
      }
    }
  }

  if (!shouldRetry) {
    await outbox.complete(event.id);
    return;
  }

  if (Number(event.age_seconds) >= 24 * 60 * 60) {
    await outbox.complete(event.id, 'retry_period_expired');
    logFailure(event.event_type, 'retry_period_expired');
    return;
  }

  var attempts = Number(event.attempts) + 1;
  var delaySeconds = Math.min(5 * Math.pow(2, Math.min(attempts - 1, 10)), 3600);
  await outbox.retry(event.id, attempts, lastRetryableCode, delaySeconds);
}

async function processQueue() {
  if (processing) {
    return;
  }

  var messaging = getFirebaseMessaging();
  if (!messaging) {
    return;
  }

  processing = true;
  try {
    for (var i = 0; i < 10; i++) {
      var event = await outbox.claimNext();
      if (!event) {
        break;
      }

      try {
        await deliver(event, messaging);
      } catch (error) {
        logFailure(event.event_type, 'worker_error');
      }
    }
  } finally {
    processing = false;
  }
}

function start() {
  if (!config.firebase.projectId) {
    console.warn('Push notifications are disabled because FIREBASE_PROJECT_ID is not configured.');
    return;
  }

  if (poller) {
    return;
  }

  poller = setInterval(function() {
    processQueue().catch(function(error) {
      console.error('Push notification outbox processing failed', {
        eventType: 'outbox',
        errorCategory: 'worker_error'
      });
    });
  }, 1000);
  poller.unref();
}

function stop() {
  if (poller) {
    clearInterval(poller);
    poller = null;
  }
}

module.exports = {
  start: start,
  stop: stop,
  isValidFid: isValidFid,
  buildMessage: buildMessage,
  isTransientError: isTransientError,
  isInvalidRegistration: isInvalidRegistration,
  enqueue: enqueue,
  deliver: deliver,
  logDeliveryFailure: logDeliveryFailure
};
