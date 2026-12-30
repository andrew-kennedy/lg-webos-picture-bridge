'use strict';

var assert = require('assert');
var policy = require('../app/bridge/lib/dolby-popup-policy');

module.exports = function () {
  var empty = policy.empty();
  assert.deepStrictEqual(empty, {version: 1, enabled: false, inputs: []});
  assert.strictEqual(policy.shouldSuppress(empty, 'com.webos.app.hdmi1'), false);

  var normalized = policy.normalize({version: 1, enabled: true, inputs: ['hdmi3', 'hdmi1']});
  assert.deepStrictEqual(normalized, {version: 1, enabled: true, inputs: ['hdmi1', 'hdmi3']});
  assert.strictEqual(policy.shouldSuppress(normalized, 'com.webos.app.hdmi1'), true);
  assert.strictEqual(policy.shouldSuppress(normalized, 'com.webos.app.hdmi2'), false);
  assert.strictEqual(policy.shouldSuppress(normalized, 'com.webos.app.hdmi3'), true);
  assert.strictEqual(policy.shouldSuppress(normalized, 'com.webos.app.livetv'), false);
  assert.strictEqual(policy.shouldSuppress(normalized, ''), false);

  var disabled = policy.normalize({version: 1, enabled: false, inputs: ['hdmi1']});
  assert.strictEqual(policy.shouldSuppress(disabled, 'com.webos.app.hdmi1'), false);

  assert.deepStrictEqual(policy.normalizeCommand({enabled: true}), {enabled: true});
  assert.deepStrictEqual(policy.normalizeCommand({enabled: false}), {enabled: false});
  assert.deepStrictEqual(
    policy.normalizeCommand({version: 1, enabled: true, inputs: ['hdmi1']}),
    {version: 1, enabled: true, inputs: ['hdmi1']}
  );

  assert.throws(function () { policy.normalize({version: 2, enabled: true, inputs: ['hdmi1']}); }, /invalid_dolby_popup_policy|version/);
  assert.throws(function () { policy.normalize({version: 1, enabled: true, inputs: ['hdmi5']}); });
  assert.throws(function () { policy.normalize({version: 1, enabled: true, inputs: ['hdmi1', 'hdmi1']}); });
  assert.throws(function () { policy.normalize({version: 1, enabled: true, inputs: ['hdmi1'], extra: 1}); });
  assert.throws(function () { policy.normalizeCommand({enabled: 'yes'}); });
  assert.throws(function () { policy.normalizeCommand({enabled: true, inputs: ['hdmi1']}); });

  var caps = policy.capabilities();
  assert.deepStrictEqual(caps.inputs, ['hdmi1', 'hdmi2', 'hdmi3', 'hdmi4']);
  assert.strictEqual(caps.scenario, 'dolby');
};
