'use strict';

var assert = require('assert');
var vm = require('vm');
var patch = require('../app/bridge/lib/dolby-popup-patch');

function minimalStockQml() {
  return [
    'import QtQuick 2.12',
    'Item {',
    '    id: root',
    '    Loader {',
    '        id: appLifeCycleServiceLoader',
    '        function processResponse(response) {',
    '            switch (response.appId) {',
    '            case root.appId:',
    '                currentStatus = response.status;',
    '                root.lifeStatusChanged(response.status);',
    '                break;',
    '            }',
    '        }',
    '    }',
    '    function checkInit () {',
    '        if (serviceObjUrl!=="" && appId !=="")',
    '            startInitialization(launchParams);',
    '    }',
    '    function startInitialization (launchParam) {',
    '        registerAppServiceLoader.active = true;',
    '        appLifeCycleServiceLoader.active = true;',
    '    }',
    '    function handleOnResponseRegisterApp (response) {',
    '        switch (response.event) {',
    '        case "relaunch":',
    '            root.start("");',
    '            root.activateWindow(JSON.stringify(launchParam));',
    '            break;',
    '        case "registered":',
    '            root.start("");',
    '            break;',
    '        }',
    '    }',
    '}'
  ].join('\n');
}

module.exports = function () {
  var qml = minimalStockQml();
  assert.throws(function () { patch.checkOriginal(Buffer.from(qml, 'utf8')); }, /Unsupported or modified/);

  var injected = patch.injectForTest(Buffer.from(qml, 'utf8'));
  assert(injected.indexOf('id: lgpbDolbyPopupLoader') !== -1);
  assert(injected.indexOf('file:///tmp/lgpb-dolby-popup/lease.json') !== -1);
  assert(injected.indexOf('root._lgpbDolbyPopupSync();') !== -1);
  assert(injected.indexOf('com.webos.service.audio') !== -1);
  assert(injected.indexOf('tv/setPopupDisplayStatus') !== -1);

  assert.throws(function () { patch.injectForTest(Buffer.from(injected, 'utf8')); }, /Unexpected QML layout/);
  assert.throws(function () { patch.injectForTest(Buffer.from('Item {}', 'utf8')); }, /Unexpected QML layout/);

  // Validate lease time bounds and fail-open invariants.
  var lease = {schema: 1, enabled: true, issued_at: 1000, expires_at: 91000, policy: {version: 1, enabled: true, inputs: ['hdmi1']}};
  assert.strictEqual(patch.validLease(lease, 1000), true);
  assert.strictEqual(patch.validLease(lease, 90999), true);
  assert.strictEqual(patch.validLease(lease, 91000), false);
  assert.strictEqual(patch.validLease(lease, 999), false);
  assert.strictEqual(patch.validLease({schema: 1, enabled: false, issued_at: 1000, expires_at: 91000}, 2000), false);
  assert.strictEqual(patch.validLease({schema: 2, enabled: true, issued_at: 1000, expires_at: 91000}, 2000), false);
  assert.strictEqual(patch.validLease({schema: 1, enabled: true, issued_at: 1000, expires_at: 91001}, 2000), false);

  // Execute the embedded QML JS functions directly inside a sandbox to prove ES5/QML compatibility.
  var fnStart = injected.indexOf('function _lgpbDolbyPopupShouldSuppress');
  var loaderStart = injected.indexOf('    Loader {\n        id: lgpbDolbyPopupLoader');
  var syncStart = injected.indexOf('    function _lgpbDolbyPopupSync () {');
  var syncEnd = injected.indexOf('    function checkInit () {');
  var jsSlice = injected.slice(fnStart, loaderStart) + '\n' + injected.slice(syncStart, syncEnd);

  var calls = [];
  var responseBody = JSON.stringify({
    schema: 1,
    enabled: true,
    issued_at: 5000,
    expires_at: 95000,
    policy: {version: 1, enabled: true, inputs: ['hdmi1']}
  });
  var ctx = {
    Date: {now: function () { return 10000; }},
    Loader: {Ready: 1},
    lgpbDolbyPopupLoader: {
      status: 1,
      item: {callService: function (p) { calls.push(p); }}
    },
    logger: {i: function () {}, e: function () {}},
    root: {appId: 'com.webos.app.hdmi1', _lgpbDolbySuppressed: false},
    XMLHttpRequest: function () {
      this.status = 0;
      this.responseText = responseBody;
      this.open = function () {};
      this.send = function () {};
    }
  };
  vm.runInNewContext(jsSlice, ctx);

  // Active lease for hdmi1 -> suppresses Dolby popup.
  ctx._lgpbDolbyPopupSync();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(calls)), [{scenario: 'dolby', displayStatus: false}]);
  assert.strictEqual(ctx.root._lgpbDolbySuppressed, true);

  // Revoked lease -> restores displayStatus: true once, then stays quiet.
  responseBody = JSON.stringify({schema: 1, enabled: false, issued_at: 10000, expires_at: 10000});
  ctx._lgpbDolbyPopupSync();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(calls)), [
    {scenario: 'dolby', displayStatus: false},
    {scenario: 'dolby', displayStatus: true}
  ]);
  assert.strictEqual(ctx.root._lgpbDolbySuppressed, false);
  ctx._lgpbDolbyPopupSync();
  assert.strictEqual(calls.length, 2, 'Does not spam displayStatus: true when already restored');

  // Non-matching HDMI input does nothing.
  responseBody = JSON.stringify({
    schema: 1, enabled: true, issued_at: 5000, expires_at: 95000,
    policy: {version: 1, enabled: true, inputs: ['hdmi1']}
  });
  ctx.root.appId = 'com.webos.app.hdmi2';
  ctx._lgpbDolbyPopupSync();
  assert.strictEqual(calls.length, 2);
};
