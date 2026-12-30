'use strict';

var INPUTS = ['hdmi1', 'hdmi2', 'hdmi3', 'hdmi4'];

function fail(code, message) {
  var error = new Error(message);
  error.code = code;
  throw error;
}

function object(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('invalid_dolby_popup_policy', label + ' must be an object');
  }
  Object.keys(value).forEach(function (key) {
    if (keys.indexOf(key) === -1) {
      fail('invalid_dolby_popup_policy', 'Unknown ' + label + ' field: ' + key);
    }
  });
}

function normalize(value) {
  object(value, ['version', 'enabled', 'inputs'], 'policy');
  if (value.version !== 1 || typeof value.enabled !== 'boolean' || !Array.isArray(value.inputs)) {
    fail('invalid_dolby_popup_policy', 'Provide version: 1, enabled: boolean, and an inputs list');
  }
  var seen = Object.create(null);
  var inputs = [];
  value.inputs.forEach(function (input) {
    if (typeof input !== 'string' || INPUTS.indexOf(input) === -1) {
      fail('invalid_dolby_popup_policy', 'inputs entries must be hdmi1, hdmi2, hdmi3 or hdmi4');
    }
    if (seen[input]) fail('invalid_dolby_popup_policy', 'Duplicate input: ' + input);
    seen[input] = true;
    inputs.push(input);
  });
  inputs.sort(function (a, b) { return INPUTS.indexOf(a) - INPUTS.indexOf(b); });
  return {version: 1, enabled: value.enabled, inputs: inputs};
}

function normalizeCommand(value) {
  if (value && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).length === 1 && typeof value.enabled === 'boolean') {
    return {enabled: value.enabled};
  }
  return normalize(value);
}

function empty() {
  return {version: 1, enabled: false, inputs: []};
}

// ES5, pure and self-contained: this function is also embedded in native Qt QML.
function shouldSuppress(policy, appId) {
  if (!policy || policy.version !== 1 || policy.enabled !== true ||
      !Array.isArray(policy.inputs) || policy.inputs.length > 4) return false;
  var match = /^com\.webos\.app\.(hdmi[1-4])$/.exec(appId || '');
  if (!match) return false;
  for (var i = 0; i < policy.inputs.length; i++) {
    if (policy.inputs[i] === match[1]) return true;
  }
  return false;
}

module.exports = {
  INPUTS: INPUTS,
  normalize: normalize,
  normalizeCommand: normalizeCommand,
  empty: empty,
  shouldSuppress: shouldSuppress,
  capabilities: function () {
    return {
      inputs: INPUTS.slice(),
      scenario: 'dolby',
      scope: 'LG HDMI app Dolby Atmos/Vision audio toast suppression via audiod tv/setPopupDisplayStatus; audio passthrough and other apps are unchanged'
    };
  }
};
