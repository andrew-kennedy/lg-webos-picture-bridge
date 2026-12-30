# LG Picture Bridge

LG Picture Bridge connects a **rooted 2026 LG G6 (webOS 11)** to Home Assistant. It reports HDMI signal presence, input, picture mode, and SDR/HDR10/HLG/Dolby Vision through MQTT discovery, and applies picture profiles without notification dialogs.

Version **0.31.0** adds **Dolby Atmos popup suppression** for selected HDMI inputs (`hdmi1`–`hdmi4`). An opt-in, SHA-256-verified, lease-backed QML overlay on `com.webos.app.inputcommon`'s `AppLifeCycleController.qml` calls `audiod`'s built-in `tv/setPopupDisplayStatus` (`scenario: "dolby", displayStatus: false`) from inside the HDMI app, stopping repeated "Dolby Atmos via sound bar" banners during PC/console gaming without touching Dolby Atmos eARC passthrough or other apps. It coordinates a single cold-boot HDMI reload with the CEC filter, rolls back via detached watchdog on shutdown or firmware change, and exposes `<prefix>/<id>/dolby_popup/{state,command}` over MQTT. Install companion 0.22.0 alongside this bridge.

Version **0.30.0** adds **add-on profiles**: a fix for one source that you switch on and off without leaving Automatic. Each add-on belongs to a group, such as *Switch 2 HDR*, and you choose one add-on per group, or none, in **TV profile & automation** or from a Home Assistant select entity. The add-on's overrides layer on top of the main profile, so it changes only the settings it overrides, such as HDMI 3's HDR Game preset, while Bright room and Dark room keep running everywhere else. The choice persists across power cycles. Keeping a temporary adjustment saves it to the selected add-on when that add-on already overrides that setting group. Create add-ons in **Manage profiles** with **New add-on from Base**. Install companion 0.21.0 alongside this bridge.

Version **0.29.1** labels the two SDR Gamma choices for what they are — **2.2** and **BT.1886** — instead of LG's internal `mediumHavingLevel` and `high2`. The dropdown, the setting grid and the review screen all show the new names; the value written to the TV is unchanged.

Version **0.29.0** adds a power entity for each HDMI-CEC source, read from the TV's own CEC device list: for example `binary_sensor.lg_tv_cec_switch_2`, `binary_sensor.lg_tv_cec_apple_tv` and `binary_sensor.lg_tv_cec_shield`. The TV pushes changes, so nothing polls, and it works while the TV is in standby. A Nintendo Switch 2 reads On within about a second of waking, and Off when the TV drops it (about 15–35 seconds after it sleeps). A broken HDMI link doesn't make it Off, because the Switch keeps answering. See [CEC source power](#cec-source-power).

Version **0.28.1**, with Home Assistant companion **0.20.0**, fixes scrolling in the Home Assistant mobile app. On a narrow screen the editor now scrolls as one page inside its own box, with the review row pinned below it: a setting opens at its top, Back returns to the same place in the list, and reaching the end of a scroll no longer moves Home Assistant's page (which pulled to refresh). Wider layouts and the TV app are unchanged.

Version **0.28.0**, with Home Assistant companion **0.19.0**, stops offering the Eco and Photo picture presets. A firmware comparison found that most presets carry their own picture tuning for this model and panel size (Vivid also has its own brightness boost), so they stay. Eco has none (it's Standard's menu plus LG's energy-rating link) and Photo is a partial preset. Personalized stays for its Picture Wizard. See [Picture presets](docs/setting-availability.md#picture-presets-0280).

Version **0.27.0**, with Home Assistant companion **0.18.0**, adds Game Optimizer's **AI Sound Pro** to the editor: one On/Off value per HDMI port, listed with the Game Optimizer settings and used only in Game presets. Sound Mode (whose choices include AI Sound Pro outside Game Optimizer) stays out, since LG greys it out while sound goes over eARC. See [AI Sound Pro in Game Optimizer](docs/setting-availability.md#ai-sound-pro-in-game-optimizer-0270).

Version **0.26.0**, with Home Assistant companion **0.17.0**, edits Game Optimizer's Standard genre only. LG's six game genres are only six saved copies of the same seven Game Optimizer values, and your profiles already choose those per device, so the editor ignores the other genres and no longer lists **Game genre** or shows genre chips. The saved ports stay on Standard. See [Game genres](docs/setting-availability.md#game-genres-0260). It also removes 0.25.0's hiding of model-disabled settings: Dolby Precision Detail is out of the catalog, and the two values profiles stored for it were removed.

Version **0.25.0**, with Home Assistant companion **0.16.0**, stops listing settings this TV model never uses. On the G6 that is Dolby Precision Detail, which LG switches off for the whole model, so the editor no longer shows it as **n/a** everywhere. Values already stored for it are kept. A scan of every catalog group found no other setting that is never editable. See [Settings this TV model never uses](docs/setting-availability.md#settings-this-tv-model-never-uses-0250).

Version **0.24.0**, with Home Assistant companion **0.15.0**, refines the editor:

- **Locked presets.** A preset an input never selects is locked. It still shows its faded value, but you can't select it, and edits across a whole row leave it out. To edit one, change the input's Preset selection first. See [Presets an input never selects](docs/setting-availability.md#presets-an-input-never-selects-0240).
- **Game Optimizer values.** Contrast, Black level, Color depth and Sharpness now say that Game presets use Game Optimizer's own value for each game genre, and that their Game rows edit it.
- **More reviewer notes.** A Dolby Vision section is added, and the settings RTINGS leaves at their defaults (such as Color depth, Tint and Sharpness) now say so.

Version **0.23.0**, with Home Assistant companion **0.14.0**, adds reviewer notes to the editor. Settings that RTINGS or HDTVTest (Vincent Teoh) make a recommendation for show it under their description, for example Contrast: `RTINGS SDR Filmmaker 95 · HDR Filmmaker 100`. **Reviewer settings** lists everything both recommend for SDR and HDR movies, motion, processing and gaming, with dates, firmware and sources. The notes are text only and change nothing on the TV. RTINGS' white balance and color calibration, which they measured on their own unit, are left out. See [Reviewer settings notes](docs/reviewer-settings.md).

Version **0.22.3** stops publishing one Home Assistant entity per TV setting unless you ask for it. The TV editor and the LG Picture Profiles panel already edit every setting, nothing used the 66 `number`/`select` entities, and they wrote thousands of recorder rows a day. On upgrade the bridge removes them from Home Assistant. The status entities (input, HDMI signal, signal state, dynamic range, picture mode, screensaver and CEC filter), picture-policy commands and LG Picture Profiles are unchanged. Set `mqtt.settings_entities_enabled: true` to bring the controls back. See [Settings controls](docs/mqtt.md#settings-controls-opt-in-0223).

Version **0.22.2**, with Home Assistant companion **0.13.1**, tidies the MQTT setting entities. Names now match the editor and LG's menus (for example **OLED Motion**, **TruMotion**, **AI HDR remastering**, **SIMPLINK (HDMI-CEC)**, **Auto Power Sync**), with entity IDs unchanged. Controls no longer write a recorder row, or re-send their discovery config, on every input, preset or signal change. A write is checked against the input and preset Home Assistant showed. TruMotion de-judder and de-blur need TruMotion User Selection, as in the editor. The unexplained **Film Maker Mode** switch is retired, and the **Settings command** sensor is off by default. See [Settings controls](docs/mqtt.md#settings-controls-opt-in-0223).

Version **0.22.1** follows a live Home Screen audit: for TV apps in Filmmaker Mode, the editor now shows Gamma, Gamma Level, Black Level, Color Gamut, both Noise Reduction controls, Smooth Gradation and Ambient Light Compensation as unavailable, as LG's own menu does. See [Home Screen audit](docs/setting-availability.md#home-screen-audit-0221).

Version **0.22.0**, with Home Assistant companion **0.13.0**, adds **TV apps** (LG's `default` input: the Home Screen and webOS apps) as an editor column after the HDMI ports. Profiles, brightness links and preset selection now cover what you see outside HDMI too, so the Home Screen can follow the Apple TV's Filmmaker standards and room brightness. See [TV apps](docs/setting-availability.md#tv-apps-0220).

Version **0.21.9** restores saved values (for example **Restore standard** for one port) and promotes adjustments against one shared catalog view, like 0.21.8's reads and saves. A port restore no longer takes several seconds on the TV, so Home Assistant can restore a port before switching to it.

Version **0.21.8**, with Home Assistant companion **0.12.7**, edits the G6's real **OLED Motion** control (LG's on/off `motionPro`; the editor previously offered a leveled variant that this model hides). The grid fills and saves much faster: the bridge no longer rebuilds its whole 548-bank catalog view for every bank it reads or checks. Rows and inputs where LG uses a setting nowhere, such as TruMotion in Game presets, no longer take grid space, and a chip shows them again. See [OLED Motion](docs/setting-availability.md#oled-motion-0218).

Version **0.21.7**, with Home Assistant companion **0.12.6**, redesigns the picture editor around a target grid. Pick a setting, then choose where it applies: inputs as columns, presets grouped by SDR/HDR/Dolby Vision as rows. A row, format or column header (or **All inputs**) sets one value for every chosen input and preset in one reviewed save, for example every Dolby Vision preset on HDMI 3 and HDMI 4. Each cell shows its stored value; **n/a** marks where LG does not use the setting, and linked SDR brightness partners are outlined. **Editing** tabs (Base or a profile, colour-coded by destination) are separate from **On TV now**, which shows the input/preset on screen and the profile in use. The TV app covers the HDMI picture, so it has no **On TV now** card: the profile in use and **TV profile & automation** sit in its header, and the editor opens on the last HDMI picture you watched. The remote uses spatial arrow navigation. See [Daily operation](docs/profile-ownership.md#daily-operation).

Version **0.20.1** makes Base editing the default and separates it from named-profile overrides. **Edit Base** changes the starting values; **Edit profile** changes only a profile’s overrides. Each profile value has an **Edit Base** shortcut, and the review names its save destination and the profiles affected. Scope and grouping controls are collapsed behind an **Applies to** summary; viewing-profile selection and automatic bindings have their own section. The same UI ships in Home Assistant companion **0.11.1**.

Version **0.19.1**, with Home Assistant companion **0.10.0**, separates the native editor from profile ownership. Browse LG’s supported presets and genres without copying their settings into the bridge’s saved collection. Native-only Base edits save directly to LG; named overrides and brightness links retain just their required baseline keys. Existing managed settings still restore temporary adjustments after power cycles. Complete native snapshots stay in TV RAM and are backed up through MQTT to Home Assistant, alongside the smaller managed collection. See [profile ownership and migration](docs/profile-ownership.md).

Version **0.17.0** replaces the Device/Format/View dropdowns with a scope editor shared with Home Assistant companion **0.7.0**. Preset families group related modes as Gaming or Movies; an exact preset is one LG picture mode, such as HDR Game or Dolby Vision Filmmaker. Select ports, formats and preset families, then choose Picture, Motion, Gaming, HDMI connection or Preset selection. Split controls by the factors you want to edit separately, or combine them to apply one value more widely. Unequal standards show **Mixed**. **Real Cinema** is under Motion. SDR, HDR and Dolby Vision OLED brightness appear together in one row; shared SDR preferences remain separate from native HDR/Dolby Vision values. Short descriptions beneath setting names explain their effects and tradeoffs, including Dolby Precision Detail, Expression Enhancer and gaming controls. Every edit has an exact target preview before saving; shared brightness preferences list all affected profiles. A batch validates completely and saves the standards document once. Native TV writes are verified and recoverable.

**SDR brightness links** let each gaming or movie profile share a brightness standard or retain independent per-input/preset/room values. Unlinking preserves its effective standards; relinking previews the shared values it will adopt. Shared Home Assistant brightness sliders affect linked profiles only. Under **Motion**, **Include TruMotion adjustments** captures existing de-judder/de-blur values without changing processing. Save TruMotion **User Selection** to edit their verified 0–10 ranges. Apple TV and Shield continue sharing native movie banks on HDMI 3. Companion 0.7 adds the same scope filters to its restore action for automations.

The bridge uses native subscriptions, cached descriptions, RAM diagnostics and a five-minute recovery check. Its input-only CEC policy keeps selecting an LG input from waking downstream devices. Quick Start+ can preserve the running service across normal standby; cold boots start the bridge through Homebrew. Updates preserve the active HDMI input, saved standards and CEC configuration. The verified TV is an OLED77G6WUA on **43.21.69 / webOS 11.2.0**, with Homebrew Channel 0.8.0 and Node 20.12.2. Installing the app does not update TV firmware. Older C9 firmware is no longer supported.

## Install and receive updates

Add this repository in **Homebrew Channel → Settings → Repositories**:

```text
https://github.com/andrew-kennedy/lg-webos-picture-bridge/releases/latest/download/apps.json
```

Install **LG Picture Bridge** from that repository. Future GitHub releases appear as Homebrew Channel updates. Configuration, MQTT identity, and CEC policy live outside the package and survive app updates. Home Assistant YAML is maintained separately; updating the app does not overwrite your automations.

After upgrading from 0.9.x, use **Restart bridge** in the app once, or reboot the TV, to move the existing supervisor's log and PID file into RAM. Later starts use the RAM paths automatically.

For manual installation, download the IPK from [Releases](https://github.com/andrew-kennedy/lg-webos-picture-bridge/releases), copy it to the TV, and use the ordinary webOS package installer:

```sh
luna-send-pub -i luna://com.webos.appInstallService/dev/install \
  '{"id":"com.ares.defaultName","ipkUrl":"/home/root/io.github.andrewkennedy.lgpicturebridge_0.19.1_all.ipk","subscribe":true}'
```

Wait for `state: installed`, then interrupt the subscription. Homebrew Channel must already be elevated. No system partition flashing is involved.

### Homebrew 0.8.0-rc1 on G6 / Node 20

The tested Homebrew beta can exit while waiting for LG's installer, leaving the UI at **Installing…** or reporting that its service is not running. Its pending LS2 subscription does not keep Node 20 alive. Its idle cleanup also calls an `unregister` method missing from this TV's `webos-service` module.

[The one-time compatibility repair](scripts/fix-homebrew-node20.js) keeps Node alive until Homebrew's existing idle timeout and guards that optional cleanup method. It accepts only the exact tested beta service SHA-256, saves the original under `/home/root`, and refuses unknown or subsequently modified versions. Copy the script to `/home/root/fix-homebrew-node20.js`, close Homebrew Channel, allow its service to idle for 30 seconds, and run over root SSH:

```sh
node /home/root/fix-homebrew-node20.js check
node /home/root/fix-homebrew-node20.js apply
```

Reopen Homebrew Channel. Use `restore` instead of `apply` to undo the repair while the service is stopped. Updating Homebrew itself replaces this local repair; check whether the new version fixes the issue before applying anything else. The repair leaves firmware and root startup unchanged. Installation of the published bridge IPK through the repaired Homebrew service was verified on the G6.

## Pair with Home Assistant

Use [the MQTT pairing script](home-assistant/lg_picture_bridge_mqtt_pairing_script.example.yaml) to send the broker configuration as app launch parameters. Enable picture commands and CEC commands explicitly if you want them. Broker credentials belong in Home Assistant secrets, never in this repository.

Example configuration:

```json
{
  "device_id": "living-room-tv",
  "device_name": "Living Room LG G6",
  "transport": "mqtt",
  "mqtt": {
    "host": "192.168.1.10",
    "port": 1883,
    "username": "tv-bridge",
    "password": "REPLACE_WITH_BROKER_PASSWORD",
    "commands_enabled": true,
    "cec_commands_enabled": true
  }
}
```

When replacing a TV, **reuse the previous `device_id`** to retain MQTT unique IDs and Home Assistant entity IDs. Change `device_name` to the new model. The ID is an opaque identity, not a hardware compatibility setting.

The app shows broker, subscription, command, and CEC status. **Republish discovery** sends discovery and current observations again. **Remove configuration** stops the bridge, disables its CEC overlay, and removes its startup hook.

Discovered entities use these default IDs:

| Entity | Meaning |
| --- | --- |
| `binary_sensor.lg_tv_hdmi_signal` | Confirmed good/bad HDMI video signal |
| `sensor.lg_tv_input` | Active HDMI input |
| `sensor.lg_tv_dynamic_range` | SDR, HDR10, HLG, or Dolby Vision |
| `sensor.lg_tv_picture_mode` | LG picture-mode identifier |
| `sensor.lg_tv_signal_state` | Raw HDMI signal state |
| `sensor.lg_tv_screensaver_type` | LG screensaver reason |
| `sensor.lg_tv_picture_command` | Correlated command results; enabled with picture commands |
| `sensor.lg_tv_cec_filter` / `switch.lg_tv_cec_filter` | CEC policy status and master toggle |
| `binary_sensor.lg_tv_cec_<source>` | Power of each HDMI-CEC source the TV has seen (see [CEC source power](#cec-source-power)) |
| `number.lg_tv_picture_*` / `select.lg_tv_picture_*` | Active picture settings, with live TV ranges and options |
| `select.lg_tv_sound_*` | Audio settings available with the current sound output |
| `number.lg_tv_other_*` / `select.lg_tv_other_*` | Gaming and HDMI settings |
| `sensor.lg_tv_settings_command` | Setting write/readback results and active context |

A stopped source or lost subscription must not be confused with confirmed no signal. Unknown states stay unknown. Observations are not retained, availability uses a last will, and discovery/state refresh after Home Assistant or broker restarts.

Version 0.9 adds individual settings controls when MQTT commands are enabled. See the [G6 public API audit and control guide](docs/g6-api-capabilities.md) for entity examples, unavailable-mode behavior, and the native sound-output select. Volume, mute, source selection, screen control and sound routing use Home Assistant's non-root webOS integration. This G6 rejects public picture-setting writes, so picture profiles and advanced settings continue through the root bridge.

Version 0.13 makes the **TV the profile owner**. Open **Picture settings** in this app or in the [LG Picture Profiles Home Assistant companion](https://github.com/andrew-kennedy/home-assistant-lg-picture-profiles) (0.5.0+ recommended). The same editor supports inactive native banks, device bindings, shared Apple TV/Shield presets, room variants, TV-reported slider limits, explicit Save/Restore, and JSON backup import/export. Source/range/ALLM changes still use LG's native mappings; no source-based recipe is reapplied.

Remote and MQTT changes to managed values are temporary. Existing settings subscriptions capture them locally, including while Home Assistant or MQTT is offline. Native TV power notifications and a kernel boot ID identify viewing sessions; a bridge restart or network failure does not end a session. Only confirmed power-off/new boot schedules restoration. Screen Off and Screen Saver remain in the same session. Writes compare current values, validate the native scope and range, and verify readback. A newer concurrent manual edit wins over an older restore.

A complete managed-profile backup is published retained on `<base>/profiles/backup` after changes (500 ms coalescing), power changes, broker reconnect and HA reconnect. It contains the standard document, device bindings, brightness preferences, room state, temporary values and recovery scopes. Home Assistant saves it outside Recorder and acknowledges the exact checksum/instance/sequence on `<base>/profiles/backup/ack`. The backup does not contain broker credentials or unrelated TV system settings. See [profile ownership, recovery, and the backup protocol](docs/profile-ownership.md).

Standards are saved to `profiles.json` only when explicitly edited. `profile-session.json` is a small recovery journal containing dirty key names, pending restores, boot/power state and the last environment. Repeated slider steps change RAM and MQTT, not this journal's values. After a service restart, the bridge reads only dirty banks to reconstruct current adjustments. Runtime diagnostics remain in RAM; no per-adjustment logs or extra recurring settings polls are added. A failed restore uses bounded backoff, stopping after success or power-off.

The `/profiles/command` endpoint retains expiring, session-bound, deduplicated commands. API version 2 adds collection/editor operations. After a collection is imported, legacy policy writes and raw saved-bank apply commands are rejected so a second controller cannot compete with the TV manager. Existing manual setting entities remain temporary controls; HDMI icon commands and CEC/routing continue to work.

## G6 picture profiles and HDMI icons

Use the profile editor and companion for ongoing standards. The [G6 recipe examples](home-assistant/g6/picture_profiles.yaml) are for initial setup before TV ownership is enabled; do not install a competing profile-reapplication automation. The [correlated MQTT transport](home-assistant/lg_picture_bridge_mqtt_command.example.yaml) remains useful for HDMI icon changes.

Movies use Filmmaker Mode (`filmMaker` / `hdrFilmMaker`) for SDR and HDR10/HLG. The room profile updates those banks for daytime or nighttime viewing; Dolby Vision uses Cinema Home by day and Filmmaker at night. Games use Game Optimizer with SDR, HDR, ALLM, and Dolby Vision mappings. G6 controls include Warm 40 (`colorTemperature: "-40"`), gamma 2.2 (`mediumHavingLevel` with `gammaLevel: 0`), and structured HDMI range values. The source's RGB range must agree with the TV's range selection; HDR games use HGiG by default.

The G6 starting values are informed by [RTINGS' G6 measurements](https://www.rtings.com/tv/reviews/lg/g6-oled/settings) and checked against the TV's own setting descriptions. SDR movies use contrast 95 and black level 50; the integration’s standard-brightness sliders remain editable, with defaults of 100 by day and 3 for a reference dark room. SDR Peak Brightness is High by day and Off at night. HDR retains OLED brightness/contrast 100 and Peak Brightness High. Its daytime boost uses Dynamic Tone Mapping On and Expression Enhancer Brightness (`highlight`); both are Off at night. Dynamic Contrast stays Off. The SDR game brightness slider is independent and defaults to 80. Unit-specific white-balance offsets and color-management calibration values are never copied from the review unit.

The input-mode script uses the same acknowledged MQTT transport to set a physical port's PC, Game Console, or Home Theater icon and label. It does not open a notification or press Enter on the TV. Apply an icon change separately from a picture profile, because the icon may change the picture input dimension to an `_pc` bank.

A picture policy looks like:

```json
{
  "input": "hdmi3",
  "scope": "all",
  "modes": {"sdr": "filmMaker", "hdr": "hdrFilmMaker"},
  "presets": {
    "filmMaker": {"settings": {"backlight": "3", "colorTemperature": "-40"}},
    "hdrFilmMaker": {"settings": {"backlight": "100", "hdrDynamicToneMapping": "off"}}
  }
}
```

`scope: active` requires a current matching HDMI context; `scope: all` configures the supplied banks. `dry_run: true` validates and lists operations without writes. Presets are written before mappings, followed by a non-storing active-context notification when applicable. A failed operation is reported with its index; earlier operations are not automatically rolled back.

An icon command is separate:

```json
{"input":"hdmi1","scope":"all","input_mode":{"icon":"pc","label":"Gaming PC"}}
```

MQTT commands require protocol 1, the current session ID from the command sensor, a unique request ID, and an expiry within 60 seconds. Retained requests are ignored; identical retries do not repeat writes. The Home Assistant script handles the envelope, retries, and correlated result. Broker authentication/ACLs protect this interface. Optional bearer-token HTTP commands and webhooks are still available through the example YAML files.

## CEC source power

The bridge subscribes to the TV's input list (EIM `getAllInputStatus`), which LG's CEC stack keeps current: a source that wakes announces itself and reports *transitionToOn*, then *On*; a source in standby reports *Off*; a source that stops answering LG's polls is dropped. Each source the TV has named gets a `binary_sensor.lg_tv_cec_<name>` (device class power):

- **On**: the source reports On or is waking.
- **Off**: it reports standby, or the TV dropped it. Sources are remembered by name in the state directory (`cec-devices.json`), so a source that leaves the list while asleep, like a Nintendo Switch 2, keeps its entity across restarts.
- **Unknown**: the TV's list is unavailable, or a listed source hasn't reported a state yet.

A source that briefly reappears without a name while waking is matched by its logical and physical address. Attributes give the raw state (`on`, `turning_on`, `standby`, `turning_off`, `unknown`, `absent`), the HDMI input, addresses and vendor ID. It is read-only: the bridge sends no CEC.

Observed on the G6 (2026-11-08): a Switch 2 behind an HDMI switch reads On about a second after waking and Off 15–35 seconds after it sleeps. During a failing HDMI 2.1 link it stayed On, since it kept answering. Sources behind one HDMI switch can share a physical address (the switch can hand every input the selected port's address), so identity uses the name first.

## CEC automatic-selection filter

[Configure CEC rules from Home Assistant](home-assistant/lg_picture_bridge_mqtt_cec_policy.example.yaml). The bridge has no built-in device identities or block rules. Match explicit input/vendor/name/type fields; every supplied field must match. The master switch preserves the saved rules.

On the inspected G6 firmware, `automatic_selection` rules intercept the HDMI app's automatic CEC selection while allowing explicit device selection. An input-only `device_selection` rule suppresses both paths on that HDMI port, including the device ID LG's input picker supplies. The TV still switches its video input; use source remotes or Home Assistant to wake sources and route an external HDMI switch. Incoming device wake/active-source messages, SIMPLINK audio control, and eARC remain enabled. This is not a general CEC firewall; per-device standby blocking is unsupported.

The filter also suppresses LG's unknown-device fallback when the input contains a device matched by the policy: that fallback can otherwise wake the previously used player behind an HDMI switch. It clears stale explicit-selection state across HDMI minimization while preserving fresh selections. Known unprotected devices continue normally. See [CEC behavior and limitations](docs/cec-filter.md).

The implementation uses a removable bind mount of a generated QML file. It verifies the original `SimplinkController.qml` SHA-256 before applying anything. A 90-second lease and rollback watchdog fail open; unknown firmware, missing policy, ambiguous identities, and expired leases preserve LG behavior. Stop/unpair revokes the lease and removes the owned overlay. Firmware updates may change the file hash and disable filtering until that firmware is inspected.

## G6 implementation and verification

The G6 uses:

- `com.webos.applicationManager/getForegroundAppInfo` and the active HDMI `MAIN` client from `com.webos.service.videooutput/getStatus` to identify a pipeline.
- `com.webos.service.extinputs.hdmi/getSignalState` with **`pipelineId`** for actual signal state. A connected video output is not proof of signal.
- `com.webos.settingsservice/getSystemSettings`, subscribed to `pictureMode`, for picture dimensions.
- `picture$input.mode.x` for preset controls and `picture$input.x.range` for mode mappings. There is no 3D dimension on this model.
- An explicit LS2 API permission for app-to-service status/configuration calls.

Tests cover stale sessions, ambiguous MAIN clients, signal loss, coherent HLG/HDR telemetry, command expiry/replay, correlated failures, bounded input-mode commands, and CEC lease expiry/explicit-selection bypass. The live checks cover application status, MQTT discovery, inactive-bank write/readback, profile commands, and the mounted CEC filter. HDR/Dolby Vision content transitions still need representative playback on the attached sources; successful bank writes alone do not prove every source's output mode.

Persistent configuration is in `/var/lib/io.github.andrewkennedy.lgpicturebridge/`, with a startup hook at `/var/lib/webosbrew/init.d/45-lg-picture-bridge`. `config.json` contains credentials and is mode 0600. Runtime health, logs, and the PID file are in `/tmp/io.github.andrewkennedy.lgpicturebridge/`, which is RAM-backed on the supported G6. Health updates are coalesced with a one-second deadline; the process heartbeat remains every 30 seconds. Logs contain startup/shutdown and errors, not routine observations or successful setting writes. When the log exceeds 64 KiB, it is trimmed to its newest 32 KiB. Runtime diagnostics disappear on reboot; configuration and CEC preferences persist. Upgrades still recognize the old persistent PID file so the previous supervisor can be stopped safely.

```sh
npm ci
npm test
npm run test:layout
npm run validate
npm run build
npm run manifest
npm run site
```

Tagging a tested version as `vX.Y.Z` runs the release workflow, publishes the IPK/manifest/feed, and updates GitHub Pages. The feed requires webOS 11 or later; the verified CEC hash remains firmware-specific.

See [setting applicability](docs/setting-availability.md) for how the shared TV/HA standards editor filters unused and unverified controls by input, preset and signal, while preserving the saved document.
