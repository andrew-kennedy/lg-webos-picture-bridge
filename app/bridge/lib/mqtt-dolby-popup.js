'use strict';

var commands = require('./mqtt-commands');
var policy = require('./dolby-popup-policy');

function create(options) {
  var guard = options.guard;
  var channel;
  function snapshot() {
    var status = guard.snapshot();
    var command = channel.status();
    Object.keys(command).forEach(function (key) { status[key] = command[key]; });
    return status;
  }
  function publish() { return options.publish(snapshot()); }
  channel = commands.create({
    topic: options.topic,
    normalize: policy.normalizeCommand,
    now: options.now,
    publish: publish,
    applyPolicy: function (value, callback, check) {
      try { check(); callback(null, guard.applyCommand(value)); } catch (error) { callback(error); }
    },
    summarizeResult: function (value) {
      return {
        policy_hash: value.policy_hash,
        enabled: value.enabled,
        suppress_state: value.suppress_state,
        inputs: value.policy.inputs
      };
    }
  });
  return {
    connect: channel.connect,
    subscribed: channel.subscribed,
    disconnect: channel.disconnect,
    receive: channel.receive,
    status: snapshot,
    publish: publish,
    start: function () {},
    stop: function () { channel.disconnect(); }
  };
}

module.exports = {create: create};
