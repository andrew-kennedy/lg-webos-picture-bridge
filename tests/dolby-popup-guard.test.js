'use strict';

var assert = require('assert');
var guard = require('../app/bridge/lib/dolby-popup-guard');
var patch = require('../app/bridge/lib/dolby-popup-patch');

function configuredPolicy() {
  return {version: 1, enabled: true, inputs: ['hdmi1']};
}

function environment(options) {
  options = options || {};
  var files = {}, sequence = 0, mounted = options.foreign ? 'foreign' : false, clock = 10000;
  var commands = [], writes = [], intervals = [], spawns = [];
  var foreground = options.foreground || ['com.webos.app.home'], power = options.power || 'Active';
  function entry(value, mode) {
    return {value: value, mode: mode || (value === null ? 493 : 420), uid: 0, ino: ++sequence, nlink: 1, link: false};
  }
  files[guard.APP_ROOT + '/appinfo.json'] = entry('{}');
  files[guard.STATE_DIR] = entry(null, 448);
  files[guard.STATE_DIR + '/config.json'] = entry('existing broker configuration', 384);
  files[patch.TARGET] = entry(options.unsupported ? 'unknown' : 'original');
  var fs = {
    existsSync: function (p) { return Object.prototype.hasOwnProperty.call(files, p); },
    mkdirSync: function (p, mode) { files[p] = entry(null, mode); },
    lstatSync: function (p) {
      var e = files[p];
      if (!e) { var error = Error('missing'); error.code = 'ENOENT'; throw error; }
      return {
        uid: e.uid, mode: e.mode, ino: e.ino, dev: 1, nlink: e.nlink,
        isSymbolicLink: function () { return e.link; },
        isFile: function () { return e.value !== null; },
        isDirectory: function () { return e.value === null; }
      };
    },
    statSync: function (p) { return fs.lstatSync(p === patch.TARGET && mounted === true ? guard.OVERLAY : p); },
    readFileSync: function (p) {
      if (p === '/proc/mounts') return mounted ? 'tmp ' + patch.TARGET + ' tmpfs rw 0 0\n' : '';
      return files[p === patch.TARGET && mounted === true ? guard.OVERLAY : p].value;
    },
    writeFileSync: function (p, value, opts) { writes.push(p); files[p] = entry(value, opts.mode); },
    renameSync: function (a, b) { files[b] = files[a]; delete files[a]; },
    unlinkSync: function (p) { delete files[p]; },
    rmdirSync: function (p) { delete files[p]; }
  };
  var cp = {
    execFileSync: function (bin, args) {
      commands.push([bin].concat(args));
      if (bin === '/bin/mount') mounted = true;
      else if (bin === '/bin/umount') mounted = false;
      else if (bin === '/usr/bin/luna-send') {
        var method = args[4].split('/').pop(), params = JSON.parse(args[5]);
        if (method === 'getForegroundApps') {
          return JSON.stringify({returnValue: true, foregroundApps: foreground.map(function (id) { return {appId: id}; })});
        }
        if (method === 'getPowerState') {
          return JSON.stringify({returnValue: true, state: power});
        }
        if (method === 'closeByAppId') {
          if (foreground.indexOf(params.id) !== -1) foreground = ['com.webos.app.home'];
        } else if (method === 'launch') {
          foreground = [params.id];
        }
        return '{"returnValue":true}';
      } else throw Error('Unexpected command ' + bin);
    },
    spawn: function (bin, args) {
      spawns.push([bin].concat(args));
      return {pid: options.spawnFailure ? undefined : 33, on: function () {}, unref: function () {}};
    }
  };
  var deps = {
    fs: fs, cp: cp, now: function () { return clock; },
    process: {pid: 10, execPath: '/usr/bin/node', getuid: function () { return options.nonroot ? 1000 : 0; }, stderr: {write: function () {}}},
    patch: {
      TARGET: patch.TARGET, REVISION: 1,
      digest: function (value) { return value; }, validLease: patch.validLease,
      checkOriginal: function (value) { if (value !== 'original') throw Error('Unsupported'); },
      build: function () { return 'patched'; }
    },
    setInterval: function (callback, ms) { var timer = {callback: callback, ms: ms, canceled: false}; intervals.push(timer); return timer; },
    clearInterval: function (timer) { timer.canceled = true; }
  };
  return {
    manager: guard.create(deps),
    newManager: function () { return guard.create(deps); },
    files: files, writes: writes, commands: commands, intervals: intervals, spawns: spawns,
    advance: function (ms) { clock += ms; },
    mounted: function () { return mounted; },
    foreground: function () { return foreground; }
  };
}

module.exports = function () {
  var e = environment({foreground: ['com.webos.app.hdmi1']});
  assert.strictEqual(e.manager.snapshot().enabled, false);
  assert.strictEqual(e.manager.snapshot().suppress_state, 'off');
  assert.strictEqual(e.writes.length, 0, 'Status is read-only');

  // Enabling mounts overlay, spawns watchdog, writes lease, and reloads active HDMI 1 once.
  var enabled = e.manager.setPolicy(configuredPolicy());
  assert.strictEqual(enabled.enabled, true);
  assert.strictEqual(enabled.supported, true);
  assert.strictEqual(enabled.mounted, true);
  assert.strictEqual(enabled.lease_active, true);
  assert.strictEqual(enabled.suppress_state, 'active');
  assert.strictEqual(enabled.reload_status.hdmi1, 'reopened');
  assert.strictEqual(e.spawns.length, 1);

  // Changing inputs while mounted updates lease and nudges foreground HDMI without closeByAppId.
  var beforeCount = e.commands.length;
  var updated = e.manager.setPolicy({version: 1, enabled: true, inputs: ['hdmi1', 'hdmi2']});
  assert.deepStrictEqual(updated.policy.inputs, ['hdmi1', 'hdmi2']);
  var newCmds = e.commands.slice(beforeCount);
  assert(!newCmds.some(function (c) { return c.indexOf('luna://com.webos.applicationManager/closeByAppId') !== -1; }),
    'Updating inputs while mounted must not close HDMI apps');
  assert(newCmds.some(function (c) { return c.indexOf('luna://com.webos.applicationManager/launch') !== -1; }),
    'Updating inputs while mounted nudges active HDMI app to re-read lease');

  // Disabling revokes lease, nudges foreground HDMI to restore stock popups, and unmounts.
  var off = e.manager.setEnabled(false);
  assert.strictEqual(off.enabled, false);
  assert.strictEqual(off.mounted, false);
  assert.strictEqual(off.suppress_state, 'off');
  assert.deepStrictEqual(off.policy.inputs, ['hdmi1', 'hdmi2'], 'Configured inputs preserved when toggled off');

  // DeferReload on cold boot mounts without reloading until flushReload is called.
  var bootEnv = environment({foreground: ['com.webos.app.hdmi1']});
  bootEnv.files[guard.CONFIG] = {
    value: JSON.stringify({schema: 1, policy: configuredPolicy()}),
    mode: 384, uid: 0, ino: 999, nlink: 1, link: false
  };
  bootEnv.manager.start({deferReload: true});
  assert.strictEqual(bootEnv.mounted(), true);
  assert.strictEqual(bootEnv.manager.needsReload(), true);
  assert(!bootEnv.commands.some(function (c) { return c.indexOf('luna://com.webos.applicationManager/closeByAppId') !== -1; }),
    'deferReload waits for coordinated reload');
  var reloadRes = bootEnv.manager.flushReload();
  assert.strictEqual(bootEnv.manager.needsReload(), false);
  assert.strictEqual(reloadRes.hdmi1, 'reopened');

  // Unsupported firmware fails open cleanly.
  var badFw = environment({unsupported: true});
  assert.strictEqual(badFw.manager.snapshot().supported, false);
  assert.strictEqual(badFw.manager.snapshot().suppress_state, 'unsupported');
  assert.throws(function () { badFw.manager.setPolicy(configuredPolicy()); }, /Unsupported/);
  assert.strictEqual(badFw.mounted(), false);

  // Foreign mount is never touched or unmounted.
  var foreign = environment({foreign: true});
  assert.throws(function () { foreign.manager.setPolicy(configuredPolicy()); }, /Another QML overlay|Unrecognized/);
  assert.strictEqual(foreign.mounted(), 'foreign');
};
