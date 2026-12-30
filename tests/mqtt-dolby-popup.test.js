'use strict';

var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var mqttDolbyPopup = require('../app/bridge/lib/mqtt-dolby-popup');
var policy = require('../app/bridge/lib/dolby-popup-policy');
var discovery = require('../app/bridge/lib/mqtt-discovery');
var store = require('../app/bridge/lib/config-store');

module.exports = function () {
  var clock = 100000, sent = [], calls = 0, saved = policy.empty();
  var guard = {
    snapshot: function () {
      return {
        enabled: saved.enabled,
        supported: true,
        mounted: saved.enabled && saved.inputs.length > 0,
        lease_active: saved.enabled && saved.inputs.length > 0,
        policy: saved,
        policy_hash: 'hash-' + calls,
        suppress_state: !saved.enabled ? 'off' : (saved.inputs.length ? 'active' : 'no_inputs'),
        capabilities: policy.capabilities(),
        last_error: null
      };
    },
    applyCommand: function (value) {
      calls++;
      if (value.version) saved = value;
      else saved.enabled = value.enabled;
      return this.snapshot();
    }
  };

  var channel = mqttDolbyPopup.create({
    topic: 'test/dolby_popup/command',
    guard: guard,
    now: function () { return clock; },
    publish: function (value) { sent.push(value); return true; }
  });
  channel.connect();
  channel.subscribed();
  function envelope(id, p) {
    return {protocol: 1, session_id: channel.status().session_id, request_id: id, expires_at: 130, policy: p};
  }

  var cfg = {version: 1, enabled: true, inputs: ['hdmi1']};
  var req = JSON.stringify(envelope('req1', cfg));
  channel.receive(req, {retain: true});
  assert.strictEqual(calls, 0, 'Retained commands are ignored');
  channel.receive(req, {retain: false});
  assert.strictEqual(calls, 1);
  assert.strictEqual(channel.status().results.req1.ok, true);
  assert.deepStrictEqual(channel.status().results.req1.applied.inputs, ['hdmi1']);

  channel.receive(req, {retain: false});
  assert.strictEqual(calls, 1, 'Exact retry is idempotent');

  channel.receive(JSON.stringify(envelope('bad', {version: 1, enabled: true, inputs: ['hdmi9']})), {retain: false});
  assert.strictEqual(calls, 1);
  assert.strictEqual(channel.status().results.bad.error, 'invalid_dolby_popup_policy');

  channel.receive(JSON.stringify(envelope('off', {enabled: false})), {retain: false});
  assert.strictEqual(calls, 2);
  assert.strictEqual(saved.enabled, false);
  assert.deepStrictEqual(saved.inputs, ['hdmi1']);
  channel.stop();

  // Verify mqtt-discovery wires dolby_popup/command and dolby_popup/state cleanly.
  var config = store.validate({device_id: 'test', mqtt: {host: 'broker', commands_enabled: true}});
  var fake = new EventEmitter(), subscriptions = []; sent = [];
  fake.start = function () { this.emit('connect'); };
  fake.stop = function () {};
  fake.subscribe = function (topic) { subscriptions.push(topic); };
  fake.publish = function (topic, payload, retain) { sent.push({topic: topic, payload: payload, retain: retain}); return true; };
  var publisher = discovery.create(config, function () {}, {
    dolbyPopupGuard: guard,
    client: {create: function () { return fake; }}
  });
  publisher.start();
  var topic = subscriptions.filter(function (t) { return /dolby_popup\/command$/.test(t); })[0];
  assert(topic, 'Subscribes to dolby_popup/command when commands_enabled is true');
  fake.emit('subscribed', topic);
  var stateMsg = sent.filter(function (s) { return /dolby_popup\/state$/.test(s.topic); }).pop();
  assert(stateMsg, 'Publishes dolby_popup/state');
  assert.strictEqual(stateMsg.retain, false);
  var status = JSON.parse(stateMsg.payload);
  assert.strictEqual(status.ready, true);
  fake.emit('message', topic, JSON.stringify({
    protocol: 1, session_id: status.session_id, request_id: 'live1',
    expires_at: Date.now() / 1000 + 30, policy: {version: 1, enabled: true, inputs: ['hdmi1', 'hdmi3']}
  }), {retain: false});
  assert.strictEqual(saved.enabled, true);
  assert.deepStrictEqual(saved.inputs, ['hdmi1', 'hdmi3']);
  publisher.stop();
};
