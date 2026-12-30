'use strict';

var range = require('./lib/range');
var store = require('./lib/config-store');
var healthStore = require('./lib/health-store');
var webhook = require('./lib/webhook');
var commandServer = require('./lib/command-server');
var lunaExecutor = require('./lib/luna-executor');
var picturePolicy = require('./lib/picture-policy');
var signalMonitor = require('./lib/signal-monitor');
var mqttDiscovery = require('./lib/mqtt-discovery');
var profileEngine = require('./lib/profile-engine');
var profilePower = require('./lib/profile-power');
var profileBanks = require('./lib/profile-banks');
var settingsControls = require('./lib/settings-controls');
var appInfo = require('../appinfo.json');

function now() {
  return new Date().toISOString();
}

function summarizePayload(payload) {
  var serialized;
  try { serialized = JSON.stringify(payload); } catch (error) { serialized = String(payload); }
  return serialized.length > 2048 ? serialized.slice(0, 2048) + '…' : serialized;
}

function start(service, dependencies) {
  var injected = dependencies || {};
  var config = injected.config || store.load();
  var webhookClient = injected.webhook || webhook;
  var healthClient = injected.healthStore || healthStore;
  var sources = {};
  var subscriptions = [];
  var lastDelivered = null;
  var pending = null;
  var debounceTimer = null;
  var retryTimer = null;
  var sending = false;
  var stopping = false;
  var currentPictureContext = null;
  var currentSignal = null;
  var signalWatcher = null;
  var mqttPublisher = null;
  var mqttGeneration = 0;
  var subscriptionRetries = {};
  var subscriptionEpochs = {};
  var policyServer = null;
  var commandQueue = [];
  var commandRunning = false;
  var heartbeatTimer = null;
  // The last confirmed HDMI picture outlives bridge restarts within a boot
  // through tmpfs health, so the TV app can still name where the TV returns.
  var previousHealth = healthClient.load ? healthClient.load() : null;
  var profileManager = (injected.profileEngine || profileEngine).create({service:service,enqueue:enqueueSetting,
    lastContext:previousHealth && previousHealth.last_hdmi_picture || null});
  var powerMonitor = (injected.profilePower || profilePower).create(service,profileManager.setPower);
  var settingsListeners = new Set();
  function settingsContext() {
    return {input:currentPictureContext && currentPictureContext.input,mode:currentPictureContext && currentPictureContext.picture_mode,
      range:currentPictureContext && currentPictureContext.raw_dynamic_range,
      ready:Boolean(mqttDiscovery.snapshot(currentPictureContext,currentSignal,config).dynamic_range)};
  }
  var settingsMonitor = injected.settingsMonitor || settingsControls.create(service,{context:settingsContext,
    observationKeys:profileBanks.observationKeys,observation:profileBanks.observation,
    changed:function (snapshot) {
      profileManager.observe(snapshot.observations || []);
      settingsListeners.forEach(function (fn) { fn(snapshot); });
    }});
  settingsMonitor.onChange = function (fn) { settingsListeners.add(fn); return function () { settingsListeners.delete(fn); }; };
  var writeSetting = settingsMonitor.write;
  if (writeSetting) settingsMonitor.write = function (command,callback,guard) {
    writeSetting(command,function (error,result) {
      if (!error && result && result.target) profileManager.observe([{target:result.target,key:result.key,value:result.value,observed_at:now()}]);
      callback(error,result);
    },guard);
  };
  function pictureContextChanged() {
    profileManager.contextChanged(settingsContext()); settingsMonitor.contextChanged();
    if (profileManager.lastContext) health.last_hdmi_picture = profileManager.lastContext();
  }
  var health = {
    bridge_version: appInfo.version,
    service_registered: true,
    started_at: now(),
    heartbeat_at: now(),
    subscriptions: {
      hdmi_signal: {state: 'starting', last_error: null},
      videooutput: {
        state: 'starting',
        last_response_at: null,
        last_error: null,
        last_payload: null
      },
      picture: {
        state: 'starting',
        last_response_at: null,
        last_error: null,
        last_payload: null
      }
    },
    last_dynamic_range: null,
    last_source: null,
    last_raw_value: null,
    current_picture_context: null,
    last_hdmi_picture: previousHealth && previousHealth.last_hdmi_picture || null,
    last_observed_at: null,
    last_delivery_at: null,
    last_delivery_status: null,
    command_api: {
      enabled: Boolean(config.command_token),
      port: config.command_token ? config.command_port : null,
      state: config.command_token ? 'starting' : 'disabled',
      last_error: null
    },
    last_command: null,
    last_error: null
  };
  health.mqtt = {state: 'disabled'};
  health.hdmi_signal = null;
  var healthWriter = healthStore.createWriter(function (value) { healthClient.save(value); },
    function () { return health; }, {setTimeout: setTimeout, clearTimeout: clearTimeout,
      onError: function (error) { log('Health state write failed: ' + error.message); }});

  function usesMqtt() { return config.mqtt && config.transport !== 'webhook'; }
  function usesWebhook() { return config.callback_url && config.transport !== 'mqtt'; }
  function startMqtt() {
    var previous = mqttPublisher;
    var epoch = ++mqttGeneration;
    mqttPublisher = null;
    health.mqtt = {state: usesMqtt() ? 'starting' : 'disabled'};
    function launch() {
      if (stopping || epoch !== mqttGeneration || !usesMqtt()) return;
      mqttPublisher = (injected.mqttDiscovery || mqttDiscovery).create(config, function (state) {
        if (epoch !== mqttGeneration) return;
        health.mqtt = state;
        saveHealth();
      }, {applyPolicy: applyPolicy, cecGuard: injected.cecGuard, dolbyPopupGuard: injected.dolbyPopupGuard,
        service: service, enqueueSetting: enqueueSetting,
        profileEngine:profileManager,settingsMonitor:settingsMonitor});
      mqttPublisher.picture(currentPictureContext);
      mqttPublisher.signal(currentSignal);
      mqttPublisher.start();
    }
    // Drain the previous retained offline message before the new connection announces online.
    if (previous) previous.stop(launch);
    else launch();
  }

  function log(message) {
    process.stdout.write(now() + ' ' + message + '\n');
  }

  function saveHealth() {
    healthWriter.request();
  }

  function selectNewestCandidate() {
    var selected = null;
    Object.keys(sources).forEach(function (key) {
      if (!selected || sources[key].updated_at_ms > selected.updated_at_ms) {
        selected = sources[key];
      }
    });
    return selected;
  }

  function candidateIdentity(candidate) {
    if (!candidate) return null;
    return candidate.dynamic_range + '|' + String(candidate.input || '');
  }

  function retryDelivery() {
    if (retryTimer || stopping) return;
    retryTimer = setTimeout(function () {
      retryTimer = null;
      deliverPending();
    }, 5000);
  }

  function deliverPending() {
    var candidate;
    var payload;
    if (sending || !pending || stopping || !usesWebhook()) return;
    candidate = pending;
    payload = {
      event: 'dynamic_range_changed',
      dynamic_range: candidate.dynamic_range,
      previous_dynamic_range: lastDelivered ? lastDelivered.dynamic_range : null,
      input: candidate.input,
      previous_input: lastDelivered ? lastDelivered.input : null,
      picture_mode: candidate.picture_mode,
      source: candidate.source,
      raw_value: candidate.raw_value,
      observed_at: candidate.observed_at,
      device_id: config.device_id,
      device_name: config.device_name,
      bridge_version: appInfo.version
    };
    sending = true;
    webhookClient.postJson(config.callback_url, payload, function (error, response) {
      var newest;
      sending = false;
      if (error) {
        health.last_delivery_status = 'failed';
        health.last_error = 'Webhook delivery failed: ' + error.message;
        saveHealth();
        log(health.last_error);
        retryDelivery();
        return;
      }
      if (pending === candidate) pending = null;
      lastDelivered = candidate;
      health.last_delivery_at = now();
      health.last_delivery_status = 'http_' + response.statusCode;
      health.last_error = null;
      saveHealth();
      newest = selectNewestCandidate();
      if (!pending && newest && candidateIdentity(newest) !== candidateIdentity(lastDelivered)) {
        pending = newest;
      }
      if (pending) deliverPending();
    });
  }

  function scheduleDelivery() {
    if (!usesWebhook()) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(function () {
      var selected = selectNewestCandidate();
      if (!selected) return;
      if (lastDelivered && candidateIdentity(lastDelivered) === candidateIdentity(selected)) {
        pending = null;
        if (retryTimer) {
          clearTimeout(retryTimer);
          retryTimer = null;
        }
        return;
      }
      pending = selected;
      deliverPending();
    }, config.debounce_ms);
  }

  function handlePayload(source, payload) {
    var extracted = range.extract(source, payload);
    var pictureContext = source === 'picture' && payload &&
      ((payload.settings && payload.settings.pictureMode !== undefined) ||
       (payload.dimension && Object.keys(payload.dimension).length)) ?
      range.extractPictureContext(payload, currentPictureContext) : null;
    var sourceHealth = health.subscriptions[source];
    var payloadSummary = summarizePayload(payload);
    sourceHealth.last_response_at = now();
    sourceHealth.last_payload = payloadSummary;
    sourceHealth.last_error = null;

    if (payload && payload.returnValue === false) {
      sourceHealth.last_error = payload.errorText || payload.errorCode || 'Luna request failed';
      if (/service does not exist/i.test(String(sourceHealth.last_error))) {
        sourceHealth.state = 'unavailable';
        saveHealth();
        log(source + ' subscription unavailable: ' + sourceHealth.last_error);
        return;
      }
      sourceHealth.state = 'error';
      health.last_error = source + ' subscription failed: ' + sourceHealth.last_error;
      saveHealth();
      log(health.last_error + ' (' + payloadSummary + ')');
      return;
    }
    if (payload && payload.subscribed === false) {
      sourceHealth.state = 'error';
      sourceHealth.last_error = 'Luna service declined the subscription';
      health.last_error = source + ' subscription failed: ' + sourceHealth.last_error;
      saveHealth();
      log(health.last_error + ' (' + payloadSummary + ')');
      return;
    }

    sourceHealth.state = payload && payload.subscribed === true ? 'subscribed' : 'responding';
    if (pictureContext) {
      pictureContext.observed_at = now();
      currentPictureContext = pictureContext;
      pictureContextChanged();
      health.current_picture_context = pictureContext;
      if (mqttPublisher) mqttPublisher.picture(pictureContext);
    }
    if (!extracted) {
      if (pictureContext) {
        saveHealth();
        return;
      }
      if (sourceHealth.last_unrecognized_payload !== payloadSummary) {
        sourceHealth.last_unrecognized_payload = payloadSummary;
      }
      saveHealth();
      return;
    }

    if (!extracted.input && currentPictureContext) extracted.input = currentPictureContext.input;
    if (!extracted.picture_mode && currentPictureContext) {
      extracted.picture_mode = currentPictureContext.picture_mode;
    }
    extracted.observed_at = now();
    extracted.updated_at_ms = Date.now();
    sources[source] = extracted;
    health.last_dynamic_range = extracted.dynamic_range;
    health.last_source = source;
    health.last_raw_value = extracted.raw_value;
    health.last_observed_at = extracted.observed_at;
    health.last_error = null;
    saveHealth();
    scheduleDelivery();
  }

  function commandSummary(policy, state, operationCount, error) {
    return {
      request_id: policy.request_id,
      input: policy.input,
      scope: policy.scope,
      state: state,
      operation_count: operationCount,
      updated_at: now(),
      error: error ? error.message : null
    };
  }

  function runNextCommand() {
    var queued;
    var normalized;
    var operations;
    if (commandRunning || commandQueue.length === 0 || stopping) return;
    queued = commandQueue.shift();
    commandRunning = true;
    if (queued.run) {
      queued.run(function (error, result) {
        commandRunning = false; queued.callback(error, result); runNextCommand();
      });
      return;
    }
    try {
      if (queued.guard) queued.guard();
      normalized = picturePolicy.normalize(queued.payload);
      operations = picturePolicy.buildOperations(normalized, currentPictureContext);
      if (profileManager.ownsProfiles() && !normalized.dry_run && operations.some(function (op) { return op.kind !== 'hdmi_input_mode'; })) {
        throw new Error('The TV owns picture profiles; use its profile editor or temporary setting controls');
      }
    } catch (error) {
      commandRunning = false;
      queued.callback(error);
      runNextCommand();
      return;
    }
    health.last_command = commandSummary(normalized, normalized.dry_run ? 'dry_run' : 'running', operations.length);
    saveHealth();
    if (normalized.dry_run) {
      commandRunning = false;
      queued.callback(null, {
        ok: true,
        dry_run: true,
        request_id: normalized.request_id,
        input: normalized.input,
        scope: normalized.scope,
        operation_count: operations.length,
        operations: operations.map(function (operation) {
          return {
            kind: operation.kind,
            category: operation.params.category || operation.params.id,
            setting_keys: Object.keys(operation.params.settings || operation.params)
          };
        })
      });
      runNextCommand();
      return;
    }
    lunaExecutor.execute(service, operations, function (operation, index, count) {
      health.last_command = commandSummary(normalized, 'running', count);
      health.last_command.completed_operations = index + 1;
      saveHealth();
    }, function (error) {
      commandRunning = false;
      if (error) {
        health.last_command = commandSummary(normalized, 'failed', operations.length, error);
        health.last_command.failed_operation = error.operation_index;
        health.last_error = 'Picture policy failed: ' + error.message;
        saveHealth();
        log(health.last_error);
        queued.callback(error);
        runNextCommand();
        return;
      }
      health.last_command = commandSummary(normalized, 'completed', operations.length);
      health.last_command.completed_operations = operations.length;
      health.last_error = null;
      saveHealth();
      queued.callback(null, {
        ok: true,
        dry_run: false,
        request_id: normalized.request_id,
        input: normalized.input,
        scope: normalized.scope,
        operation_count: operations.length,
        active_context: currentPictureContext
      });
      runNextCommand();
    }, queued.guard);
  }

  function applyPolicy(payload, callback, guard) {
    var error;
    if (commandQueue.length >= 10) {
      error = new Error('Picture command queue is full');
      error.code = 'command_queue_full';
      error.statusCode = 429;
      callback(error);
      return;
    }
    commandQueue.push({payload: payload, callback: callback, guard: guard});
    runNextCommand();
  }

  function enqueueSetting(run, callback) {
    if (commandQueue.length >= 10) { callback(new Error('Picture command queue is full')); return; }
    commandQueue.push({run: run, callback: callback}); runNextCommand();
  }

  function startPolicyServer() {
    health.command_api.enabled = Boolean(config.command_token);
    health.command_api.port = config.command_token ? config.command_port : null;
    health.command_api.state = config.command_token ? 'starting' : 'disabled';
    health.command_api.last_error = null;
    if (!config.command_token) {
      policyServer = null;
      saveHealth();
      return;
    }
    policyServer = commandServer.start({
      token: config.command_token,
      port: config.command_port,
      applyPolicy: applyPolicy,
      status: function () { return health; },
      onListening: function () {
        health.command_api.state = 'listening';
        health.command_api.last_error = null;
        saveHealth();
        log('Authenticated picture command API is listening on port ' + config.command_port);
      },
      onError: function (error) {
        health.command_api.state = 'error';
        health.command_api.last_error = error.message;
        health.last_error = 'Picture command API failed: ' + error.message;
        saveHealth();
        log(health.last_error);
      }
    });
  }

  function reconfigure(nextConfig, callback) {
    var commandServerChanged = config.command_token !== nextConfig.command_token ||
      config.command_port !== nextConfig.command_port;
    var mqttChanged = config.transport !== nextConfig.transport || config.device_id !== nextConfig.device_id ||
      config.device_name !== nextConfig.device_name || config.debounce_ms !== nextConfig.debounce_ms ||
      JSON.stringify(config.mqtt) !== JSON.stringify(nextConfig.mqtt);
    config = nextConfig;
    if (mqttChanged) startMqtt();
    if (!usesWebhook()) {
      pending = null;
      clearTimeout(debounceTimer); clearTimeout(retryTimer);
      debounceTimer = null; retryTimer = null;
    }
    if (!commandServerChanged) {
      saveHealth();
      callback(null);
      return;
    }
    health.command_api.state = 'restarting';
    saveHealth();
    if (!policyServer) {
      startPolicyServer();
      callback(null);
      return;
    }
    policyServer.close(function () {
      policyServer = null;
      startPolicyServer();
      callback(null);
    });
  }

  function markSubscriptionError(source, error) {
    var message = error && error.message ? error.message : String(error || 'unknown error');
    health.subscriptions[source].state = 'error';
    health.subscriptions[source].last_error = message;
    health.last_error = source + ' subscription error: ' + message;
    if (source === 'picture') {
      currentPictureContext = null;
      pictureContextChanged();
      health.current_picture_context = null;
      if (mqttPublisher) mqttPublisher.picture(null);
    }
    saveHealth();
    log(health.last_error);
  }

  function subscribe(source, uri, payload) {
    var subscription;
    var epoch = (subscriptionEpochs[source] || 0) + 1;
    subscriptionEpochs[source] = epoch;
    function failed(error) {
      if (stopping || subscriptionEpochs[source] !== epoch) return;
      subscriptionEpochs[source] += 1;
      markSubscriptionError(source, error);
      if (subscription) {
        try { subscription.cancel(); } catch (ignored) { /* Already closed. */ }
        var index = subscriptions.indexOf(subscription);
        if (index !== -1) subscriptions.splice(index, 1);
      }
      subscriptionRetries[source] = setTimeout(function () { subscribe(source, uri, payload); }, 10000);
    }
    health.subscriptions[source].state = 'subscribing';
    saveHealth();
    try {
      subscription = service.subscribe(uri, payload);
      subscriptions.push(subscription);
      subscription.on('response', function (message) {
        var response = message && message.payload ? message.payload : message;
        if (stopping || subscriptionEpochs[source] !== epoch) return;
        if (response && (response.returnValue === false || response.subscribed === false)) {
          // An unavailable fallback must not create a tight retry loop.
          if (source === 'videooutput' && /service does not exist/i.test(response.errorText || '')) {
            handlePayload(source, response); return;
          }
          failed(new Error(response.errorText || 'Luna subscription rejected')); return;
        }
        handlePayload(source, response);
      });
      subscription.on('error', failed);
      subscription.on('cancel', function () { failed(new Error('subscription cancelled')); });
    } catch (error) {
      failed(error);
    }
  }

  function stop(signal) {
    if (stopping) return;
    stopping = true;
    log('Stopping after ' + signal);
    if (debounceTimer) clearTimeout(debounceTimer);
    if (retryTimer) clearTimeout(retryTimer);
    clearInterval(heartbeatTimer);
    Object.keys(subscriptionRetries).forEach(function (source) { clearTimeout(subscriptionRetries[source]); });
    if (signalWatcher) signalWatcher.stop();
    powerMonitor.stop(); settingsMonitor.stop(); profileManager.stop();
    if (mqttPublisher) mqttPublisher.stop();
    if (policyServer) {
      try { policyServer.close(); } catch (serverError) { /* Already closed. */ }
    }
    subscriptions.forEach(function (subscription) {
      try {
        if (subscription && typeof subscription.cancel === 'function') subscription.cancel();
      } catch (error) { /* Subscription is already closed. */ }
    });
    health.stopped_at = now();
    saveHealth(); healthWriter.stop();
    process.exit(0);
  }

  service.register('status', function (message) {
    message.respond({returnValue: true, health: health});
  });
  process.on('SIGTERM', function () { stop('SIGTERM'); });
  process.on('SIGINT', function () { stop('SIGINT'); });
  process.on('uncaughtException', function (error) {
    health.last_error = 'Fatal error: ' + (error.stack || error.message);
    saveHealth();
    healthWriter.flush();
    log(health.last_error);
    process.exit(1);
  });

  log('Starting registered LG Picture Bridge ' + appInfo.version + ' for ' + config.device_id);
  saveHealth();
  healthWriter.flush();
  startMqtt();
  powerMonitor.start(); settingsMonitor.start();
  signalWatcher = (injected.signalMonitor || signalMonitor).create(service, function (state) {
    currentSignal = state;
    pictureContextChanged();
    health.hdmi_signal = state;
    if (state.observed_at && (!health.last_observed_at || state.observed_at > health.last_observed_at)) {
      health.last_observed_at = state.observed_at;
    }
    if (mqttPublisher) mqttPublisher.signal(state);
    saveHealth();
  }, function (state) {
    health.subscriptions.hdmi_signal = state;
    if (state.state === 'subscribing') health.subscriptions.videooutput.state = 'subscribing';
    saveHealth();
  }, {
    video: function (payload) { handlePayload('videooutput', payload); },
    videoError: function (error) { markSubscriptionError('videooutput', error); }
  });
  signalWatcher.start();
  subscribe('picture', 'luna://com.webos.settingsservice/getSystemSettings', {
    category: 'picture',
    keys: ['pictureMode'],
    subscribe: true
  });
  startPolicyServer();
  heartbeatTimer = setInterval(function () { health.heartbeat_at = now(); saveHealth(); }, 30000);
  return {
    applyPolicy: applyPolicy,
    profiles:profileManager,
    health: health,
    handlePayload: handlePayload,
    reconfigure: reconfigure,
    refreshMqtt: function () { return mqttPublisher ? mqttPublisher.refresh() : false; },
    stop: stop
  };
}

module.exports = {start: start, summarizePayload: summarizePayload};
