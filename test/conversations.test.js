process.env.JWT_SECRET = 'test-secret-with-enough-entropy';

var assert = require('node:assert/strict');
var http = require('node:http');
var test = require('node:test');
var jwt = require('jsonwebtoken');
var config = require('../config');
var app = require('../app');
var db = require('../db');
var conversations = require('../repositories/conversations');
var revokedTokens = require('../repositories/revoked_tokens');
var users = require('../repositories/users');
var pushNotifications = require('../services/push_notifications');
var websockets = require('../services/websockets');

var senderId = 'e1b2c3d4-e5f6-4789-8abc-def012345678';
var recipientId = 'd1b2c3d4-e5f6-4789-8abc-def012345678';
var conversationId = 'c1f3a5b7-9d2e-4a6b-8c0d-1e2f3a4b5c6d';

test('message commit returns 201 despite downstream notification outage', async function(t) {
  var originals = {
    findById: users.findById,
    isRevoked: revokedTokens.isRevoked,
    getConnection: db.getConnection,
    findDirectForUser: conversations.findDirectForUser,
    findDirectRecipient: conversations.findDirectRecipient,
    sendToUser: websockets.sendToUser,
    enqueue: pushNotifications.enqueue,
    logDeliveryFailure: pushNotifications.logDeliveryFailure
  };
  var persisted = false;
  var errorsLogged = [];

  users.findById = async function() { return { id: senderId }; };
  revokedTokens.isRevoked = async function() { return false; };
  db.getConnection = async function() {
    var pendingMessage;
    return {
      beginTransaction: async function() {},
      execute: async function(sql, params) {
        if (sql.indexOf('INSERT INTO messages') !== -1) {
          pendingMessage = {
            id: params[0],
            conversation_id: params[1],
            sender_id: params[2],
            key_version: params[3],
            ciphertext: params[4],
            nonce: params[5],
            auth_tag: params[6],
            created_at: new Date('2026-01-01T00:00:00Z')
          };
          return [{ affectedRows: 1 }, []];
        }
        return [[pendingMessage], []];
      },
      commit: async function() { persisted = true; },
      rollback: async function() {},
      release: function() {}
    };
  };
  conversations.findDirectForUser = async function() {
    return { current_key_version: 1 };
  };
  conversations.findDirectRecipient = async function() { return recipientId; };
  websockets.sendToUser = function() {
    throw new Error('simulated WebSocket outage with sensitive details');
  };
  pushNotifications.enqueue = function() {
    assert.equal(persisted, true);
    return Promise.reject(new Error('simulated FCM outage with sensitive details'));
  };
  pushNotifications.logDeliveryFailure = function(eventType, errorCategory) {
    errorsLogged.push({ eventType: eventType, errorCategory: errorCategory });
  };

  var server = http.createServer(app);
  t.after(async function() {
    users.findById = originals.findById;
    revokedTokens.isRevoked = originals.isRevoked;
    db.getConnection = originals.getConnection;
    conversations.findDirectForUser = originals.findDirectForUser;
    conversations.findDirectRecipient = originals.findDirectRecipient;
    websockets.sendToUser = originals.sendToUser;
    pushNotifications.enqueue = originals.enqueue;
    pushNotifications.logDeliveryFailure = originals.logDeliveryFailure;
    await new Promise(function(resolve) { server.close(resolve); });
  });

  await new Promise(function(resolve) { server.listen(0, resolve); });
  var address = server.address();
  var token = jwt.sign({ sub: senderId, jti: 'test-session' }, config.jwt.secret);
  var response = await fetch('http://127.0.0.1:' + address.port +
    '/api/conversations/' + conversationId + '/messages', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      key_version: 1,
      ciphertext: Buffer.from('a').toString('base64'),
      nonce: Buffer.alloc(12).toString('base64'),
      auth_tag: Buffer.alloc(16).toString('base64')
    })
  });

  assert.equal(response.status, 201);
  assert.equal(persisted, true);
  assert.deepEqual(errorsLogged, [
    { eventType: 'message_received', errorCategory: 'websocket_delivery_error' },
    { eventType: 'message_received', errorCategory: 'outbox_enqueue_error' }
  ]);
});
