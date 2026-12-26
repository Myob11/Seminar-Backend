var assert = require('node:assert/strict');
var test = require('node:test');
var pushNotifications = require('../services/push_notifications');
var installations = require('../repositories/push_installations');
var outbox = require('../repositories/notification_outbox');

var ids = {
  conversationId: 'c1f3a5b7-9d2e-4a6b-8c0d-1e2f3a4b5c6d',
  messageId: 'a1b2c3d4-e5f6-4789-8abc-def012345678',
  requestId: 'd1b2c3d4-e5f6-4789-8abc-def012345678',
  userId: 'e1b2c3d4-e5f6-4789-8abc-def012345678'
};

test('accepts Firebase Installation IDs and rejects malformed values', function() {
  assert.equal(pushNotifications.isValidFid('c12345678901234567890_'), true);
  assert.equal(pushNotifications.isValidFid('a12345678901234567890_'), false);
  assert.equal(pushNotifications.isValidFid('c123'), false);
  assert.equal(pushNotifications.isValidFid(undefined), false);
});

test('builds message pushes without encrypted or plaintext message content', function() {
  var message = pushNotifications.buildMessage({
    event_type: 'message_received',
    payload: {
      conversationId: ids.conversationId,
      messageId: ids.messageId
    }
  });

  assert.deepEqual(message.data, {
    type: 'message_received',
    conversationId: ids.conversationId,
    messageId: ids.messageId
  });
  assert.deepEqual(message.notification, {
    title: 'New message',
    body: 'You received a new message'
  });
  assert.deepEqual(message.android, {
    priority: 'high',
    ttl: 86400000,
    notification: { channelId: 'messages' }
  });
  assert.equal(JSON.stringify(message).includes('ciphertext'), false);
});

test('builds friend request pushes with the documented fields and channels', function() {
  var received = pushNotifications.buildMessage({
    event_type: 'friend_request_received',
    payload: { requestId: ids.requestId, fromUserId: ids.userId }
  });
  var accepted = pushNotifications.buildMessage({
    event_type: 'friend_request_accepted',
    payload: { requestId: ids.requestId, byUserId: ids.userId }
  });

  assert.deepEqual(received.data, {
    type: 'friend_request_received',
    requestId: ids.requestId,
    fromUserId: ids.userId
  });
  assert.deepEqual(accepted.data, {
    type: 'friend_request_accepted',
    requestId: ids.requestId,
    byUserId: ids.userId
  });
  assert.equal(received.android.notification.channelId, 'friend_requests');
  assert.equal(accepted.android.notification.channelId, 'friend_requests');
});

test('classifies retryable and invalid-registration FCM errors', function() {
  assert.equal(pushNotifications.isTransientError({ status: 429 }), true);
  assert.equal(pushNotifications.isTransientError({ code: 'messaging/server-unavailable' }), true);
  assert.equal(pushNotifications.isTransientError({ code: 'messaging/invalid-argument' }), false);
  assert.equal(pushNotifications.isInvalidRegistration({ code: 'messaging/invalid-argument' }), true);
  assert.equal(pushNotifications.isInvalidRegistration({ code: 'messaging/server-unavailable' }), false);
});

test('sends to the saved Firebase Installation ID using the Admin SDK FID field', async function() {
  var oldList = installations.listEnabledForUser;
  var oldComplete = outbox.complete;
  var sent;
  installations.listEnabledForUser = async function() {
    return [{ installation_id: 'installation', fid: 'c12345678901234567890_' }];
  };
  outbox.complete = async function() {};

  try {
    await pushNotifications.deliver({
      id: 1,
      recipient_id: ids.userId,
      event_type: 'message_received',
      payload: { conversationId: ids.conversationId, messageId: ids.messageId },
      age_seconds: 0,
      attempts: 0
    }, {
      send: async function(message) {
        sent = message;
        return 'accepted';
      }
    });
  } finally {
    installations.listEnabledForUser = oldList;
    outbox.complete = oldComplete;
  }

  assert.equal(sent.fid, 'c12345678901234567890_');
  assert.equal(Object.prototype.hasOwnProperty.call(sent, 'token'), false);
});

test('catches and safely logs an FCM outage without recipient or message data', async function() {
  var oldList = installations.listEnabledForUser;
  var oldRetry = outbox.retry;
  var oldError = console.error;
  var logs = [];
  installations.listEnabledForUser = async function() {
    return [{ installation_id: 'installation', fid: 'c12345678901234567890_' }];
  };
  outbox.retry = async function() {};
  console.error = function() {
    logs.push(Array.prototype.slice.call(arguments));
  };

  try {
    await pushNotifications.deliver({
      id: 1,
      recipient_id: ids.userId,
      event_type: 'message_received',
      payload: { conversationId: ids.conversationId, messageId: ids.messageId },
      age_seconds: 0,
      attempts: 0
    }, {
      send: async function() {
        var error = new Error('simulated outage containing c12345678901234567890_ and ciphertext');
        error.code = 'messaging/server-unavailable';
        throw error;
      }
    });
  } finally {
    installations.listEnabledForUser = oldList;
    outbox.retry = oldRetry;
    console.error = oldError;
  }

  assert.equal(logs.length, 1);
  assert.equal(JSON.stringify(logs[0]).includes('c12345678901234567890_'), false);
  assert.equal(JSON.stringify(logs[0]).includes('ciphertext'), false);
  assert.deepEqual(logs[0][1], {
    eventType: 'message_received',
    errorCategory: 'transient'
  });
});
