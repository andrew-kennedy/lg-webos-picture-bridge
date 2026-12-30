'use strict';

var crypto = require('crypto');
var policy = require('./dolby-popup-policy');

var TARGET = '/usr/palm/applications/com.webos.app.inputcommon/qml/AppInitializer/AppLifeCycleController.qml';
// Inspected OLED77G6WUA original. Unknown firmware still fails open.
var ORIGINAL_SHA256S = [
  'c9d16e1208a9fc4250c263a55f186d32c79a391224dd841eba1b46b4a47717a4' // 43.21.69
];
var POLICY_URL = 'file:///tmp/lgpb-dolby-popup/lease.json';

var LOADER_ANCHOR = '    function checkInit () {';
var INIT_ANCHOR = '        appLifeCycleServiceLoader.active = true;';
var LIFE_ANCHOR = '                root.lifeStatusChanged(response.status);';
var RELAUNCH_ANCHOR = '        case "relaunch":\n            root.start("");';
var REGISTERED_ANCHOR = '        case "registered":\n            root.start("");';

// This function also runs inside the TV's native QML engine.
function validLease(lease, now) {
  return !!lease && lease.schema === 1 && lease.enabled === true &&
    typeof lease.issued_at === 'number' && isFinite(lease.issued_at) &&
    typeof lease.expires_at === 'number' && isFinite(lease.expires_at) &&
    typeof now === 'number' && isFinite(now) && now >= lease.issued_at && now < lease.expires_at &&
    lease.expires_at > lease.issued_at && lease.expires_at - lease.issued_at <= 90000;
}

function digest(source) { return crypto.createHash('sha256').update(source).digest('hex'); }

function checkOriginal(source) {
  if (ORIGINAL_SHA256S.indexOf(digest(source)) === -1) {
    throw new Error('Unsupported or modified AppLifeCycleController.qml; Dolby popup suppression not applied');
  }
}

function inject(source) {
  var text = source.toString('utf8');
  if (text.indexOf('_lgpbDolbyPopup') !== -1) {
    throw new Error('Unexpected QML layout; Dolby popup suppression not applied');
  }
  [LOADER_ANCHOR, INIT_ANCHOR, LIFE_ANCHOR, RELAUNCH_ANCHOR, REGISTERED_ANCHOR].forEach(function (anchor) {
    if (text.split(anchor).length !== 2) {
      throw new Error('Unexpected QML layout; Dolby popup suppression not applied');
    }
  });

  var loaderBlock = [
    '    property bool _lgpbDolbySuppressed: false',
    '',
    '    ' + policy.shouldSuppress.toString().replace('function shouldSuppress', 'function _lgpbDolbyPopupShouldSuppress'),
    '    ' + validLease.toString().replace('function validLease', 'function _lgpbDolbyPopupValidLease'),
    '    function _lgpbDolbyPopupPolicy() {',
    '        try {',
    '            var request = new XMLHttpRequest();',
    '            request.open("GET", "' + POLICY_URL + '", false);',
    '            request.send();',
    '            if (request.status !== 0 && request.status !== 200) return null;',
    '            var lease = JSON.parse(request.responseText);',
    '            return _lgpbDolbyPopupValidLease(lease, Date.now()) ? lease.policy : null;',
    '        } catch (error) { return null; }',
    '    }',
    '',
    '    Loader {',
    '        id: lgpbDolbyPopupLoader',
    '',
    '        objectName: "lgpbDolbyPopupLoader"',
    '        active: false',
    '        source: serviceObjUrl',
    '',
    '        onLoaded: {',
    '            item.appId = root.appId;',
    '            item.service = "com.webos.service.audio";',
    '            item.method = "tv/setPopupDisplayStatus";',
    '            root._lgpbDolbyPopupSync();',
    '        }',
    '',
    '        Connections {',
    '            enabled: lgpbDolbyPopupLoader.status === Loader.Ready',
    '            target: lgpbDolbyPopupLoader.item',
    '            ignoreUnknownSignals: true',
    '',
    '            onCallSuccess: {',
    '                logger.i("LGPB_DOLBY_POPUP_GUARD synced for " + root.appId + ": " + JSON.stringify(response));',
    '            }',
    '',
    '            onCallFailure: {',
    '                logger.e("LGPB_DOLBY_POPUP_GUARD failed for " + root.appId + ": " + JSON.stringify(response));',
    '            }',
    '',
    '            onError: {',
    '                var error = {"errorCode": errorCode, "errorText": errorText};',
    '                logger.e("LGPB_DOLBY_POPUP_GUARD error for " + root.appId + ": " + JSON.stringify(error));',
    '            }',
    '        }',
    '    }',
    '',
    '    function _lgpbDolbyPopupSync () {',
    '        try {',
    '            if (!/^com\\.webos\\.app\\.hdmi[1-4]$/.test(root.appId || ""))',
    '                return;',
    '            if (lgpbDolbyPopupLoader.status !== Loader.Ready || !lgpbDolbyPopupLoader.item)',
    '                return;',
    '            var lgpbPolicy = _lgpbDolbyPopupPolicy();',
    '            var suppress = _lgpbDolbyPopupShouldSuppress(lgpbPolicy, root.appId);',
    '            if (suppress) {',
    '                lgpbDolbyPopupLoader.item.callService({"scenario": "dolby", "displayStatus": false});',
    '                root._lgpbDolbySuppressed = true;',
    '            } else if (root._lgpbDolbySuppressed) {',
    '                lgpbDolbyPopupLoader.item.callService({"scenario": "dolby", "displayStatus": true});',
    '                root._lgpbDolbySuppressed = false;',
    '            }',
    '        } catch (lgpbError) {',
    '            logger.e("LGPB_DOLBY_POPUP_GUARD failed open: " + lgpbError);',
    '        }',
    '    }',
    '',
    LOADER_ANCHOR
  ].join('\n');

  return text
    .replace(LOADER_ANCHOR, loaderBlock)
    .replace(INIT_ANCHOR, INIT_ANCHOR + '\n        if (/^com\\.webos\\.app\\.hdmi[1-4]$/.test(root.appId || ""))\n            lgpbDolbyPopupLoader.active = true;')
    .replace(LIFE_ANCHOR, LIFE_ANCHOR + '\n                if (response.status === "foreground")\n                    root._lgpbDolbyPopupSync();')
    .replace(RELAUNCH_ANCHOR, RELAUNCH_ANCHOR + '\n            root._lgpbDolbyPopupSync();')
    .replace(REGISTERED_ANCHOR, REGISTERED_ANCHOR + '\n            root._lgpbDolbyPopupSync();');
}

module.exports = {
  TARGET: TARGET,
  ORIGINAL_SHA256S: ORIGINAL_SHA256S,
  POLICY_URL: POLICY_URL,
  REVISION: 1,
  digest: digest,
  checkOriginal: checkOriginal,
  validLease: validLease,
  injectForTest: inject,
  build: function (source) { checkOriginal(source); return inject(source); }
};
