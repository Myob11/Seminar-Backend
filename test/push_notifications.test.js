var assert = require('node:assert/strict');
var test = require('node:test');
var pushNotifications = require('../services/push_notifications');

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
