# Floorplan Card

A display-only floor plan card for Home Assistant. It draws one floor of your home as SVG, with light that glows on the floor in each lamp's own colour and brightness, windows and doors that turn red when open, motion that pulses, TVs that cast a flickering cone, and a room popup for each room with its lights, scenes, heating, fan, blinds, media, camera, sensors and automations.

![The example plan](docs/example.png)

One card shows one floor. The plan never changes anything when you tap it, except that tapping a room opens that room's popup.

## Install

**Marketplace (HACS):** add this repository as a custom repository (type: Dashboard), install **Floorplan Card**, then reload the browser.

**By hand:** copy `floorplan-card.js` to `/config/www/floorplan/` and add a resource (Settings > Dashboards > ⋮ > Resources): URL `/local/floorplan/floorplan-card.js?v=1`, type JavaScript module. Bump `?v=` each time you replace the file.

Optional cards it uses when they're installed:

| Card | Used for |
| --- | --- |
| [browser_mod](https://github.com/thomasloven/hass-browser_mod) | Room popups. Without it, the room panel opens inside the card. |
| [Advanced Camera Card](https://github.com/dermotduffy/advanced-camera-card) | Room cameras (falls back to HA's picture-entity card with `camera_card: picture-entity`). |
| yoto-player-card | Media entries whose entity id contains `yoto`. |
| roborock-card | The `robot:` option. |

## Quick start

1. Make a plan file (below) and put it in `/config/www/floorplan/`, for example `plan.json`.
2. Add the card:

```yaml
type: custom:floorplan-card
plan: /local/floorplan/plan.json?v=1
rooms:
  lounge:
    name: Lounge
    tap: light.lounge_lights
fixtures:
  - {type: point, room: lounge, entity: light.lounge_lamp, at: [60, 60]}
```

A fuller example is in [examples/card.yaml](examples/card.yaml), with its plan in [examples/plan.json](examples/plan.json). Bump the plan's `?v=` whenever you edit the plan file. The card keeps the last copy of each plan in the browser so it draws at once, and checks the server once per app session.

## The plan file

All positions are in plan units, the coordinate space of the plan file. Draw your plan at any scale you like.

| Key | What it is |
| --- | --- |
| `w`, `h` | Size of the plan canvas. |
| `walls` | One SVG path (`d`) of every wall, filled even-odd, so a wall is the space between an outer and an inner outline. |
| `rooms` | List of `{id, pts, label}`: the room's floor polygon, and the point its name is centred on. `glow`: an optional larger polygon for the light mask, for outdoor areas whose light may spill past the floor. |
| `furniture` | Faint shapes for units and furniture: rects `{x, y, w, h, rx}` or polygons `{pts}`. Polygons can take `holes`. `outline: true` draws only the edge. `color` makes a small coloured accent. `entity` lights the shape while the entity is on, open or playing. |
| `treads`, `stairShade` | Stair treads as lines `[x1, y1, x2, y2]`, and rects `{x, y, w, h}` that fade towards the wall (the upper flight). |
| `dashes` | Dotted lines `[x1, y1, x2, y2]`, such as cupboard fronts or a shower edge. |
| `view` | `[x, y, w, h]`: the area to show. Without it, the card crops to the walls plus `crop_margin`. |

Furniture should be rectilinear and sit flush against walls, so it reads as built in.

## Card options

| Option | Default | What it does |
| --- | --- | --- |
| `plan` | required | URL of the plan file. |
| `title` | none | Title above the plan. `header: false` hides the title and chips. |
| `glow` | 0.5 | Strength of the light on the floor, 0.2 to 1.3. |
| `tilt` | false | A 2.5D view with raised walls. `tilt_angle` sets the angle. |
| `crop` | true | `false` shows the whole canvas. `crop_margin` (default 8) is the margin around the walls. |
| `max_height` | none | Caps the plan's height in px. |
| `max_aspect` | none | Caps the height at this multiple of the card's width, so cards side by side end level. |
| `label_size`, `reading_size` | 9, 7.5 | Room name and reading sizes, in plan units. |
| `point_dimming` | true | `false`: point lights glow at full strength whenever they're on. |
| `strip_dimming` | false | `true`: LED strips follow brightness. By default a strip glows at a fixed level when on, so night-light strips still show. |
| `strip_width` | scales with card | LED strip line thickness in px. |
| `strip_animation` | false | `true` makes rainbow-type effects move (costly on phones). By default they show as a still rainbow. |
| `boost` | 1 | Multiplies every point light's glow. A fixture's own `boost` overrides it. |
| `show_spotlights` | false | Draws a zone's individual downlights (its `spots`) instead of one symbol. `spotlight_glow` sets their strength. |
| `tv_strength` | 0.3 | Default brightness of TV cones. `tv_animation: false` keeps them steady. |
| `co2_style` | text | `text`: a tinted CO₂ tag on the reading line. `dot`: a coloured dot. `co2_ppm: true` adds the number. |
| `co2_warn`, `co2_alert` | 1000, 2000 | CO₂ bands, in ppm. |
| `night_from`, `night_to` | 19, 7 | Hours for `confirm: night`. |
| `panel_mode` | popup | `inline` opens room panels inside the card instead of a browser_mod popup. |
| `popup` | none | Passed to `browser_mod.popup`, for example `{size: wide}`. A room can override it with its own `popup:`. |
| `robot` | none | A vacuum entity, or a map of roborock-card options. Adds the robot's card along the bottom and draws it on the plan. |

### Rooms

```yaml
rooms:
  <room id from the plan>:
    name: Lounge
    tap: light.lounge_lights            # more-info opens on tap when the room has no panel (false: not tappable)
    temperature: sensor.lounge_temperature
    humidity: sensor.lounge_humidity
    co2: sensor.lounge_co2
    neutral: true                       # leave out of the house average and hot/cold colours (boiler rooms)
    panel: {...}                        # the room popup, below
```

The header chips show lights on, openings open, the average temperature and the air quality.

### Fixtures (lights)

Every fixture takes `room` (a room id), `at: [x, y]`, and `entity`. Any light can take `kelvin` (the colour used when a plain dimmer reports none), `dimming: false` and `boost`.

| `type` | Extra keys | Drawn as |
| --- | --- | --- |
| `point` | `radius`, `glyph: dot \| disc \| lamp \| none`, `glyph_size`, `cast: false`, `bulbs: [light.a, light.b]` | A single light. `lamp` is a shade seen from above that fills with brightness. `bulbs` splits the ring per bulb. `cast: false` draws only the symbol. |
| `zone` | `radius: [rx, ry]`, `spots: [[x, y], ...]` | A circuit of downlights as one symbol and one pool of light. |
| `strip` | `to: [x, y]`, `normal: [dx, dy]`, `width`, `line: false`, `channels: [{entity, color}]`, `speed_entity`, `effects: false` | An LED strip from `at` to `to`, casting towards `normal`. `channels` mixes several lights into one colour. Rainbow-type effects run along it. |
| `washer` | `up`, `down`, `normal`, `size: [w, h]`, `round` | A wall light with separate up and down lights. |

### Sensors (on the plan)

| `kind` | Keys | Drawn as |
| --- | --- | --- |
| `window` | `seg: [[x1, y1], [x2, y2]]` | A blue glass line, red when open. |
| `door` | `seg`, `hinge: start \| end`, `swing: [dx, dy]`, `angle`, `pocket: start \| end` | A line across the gap. With `hinge`, a leaf that swings open. With `pocket`, a door that slides into the wall. No `entity`: always shut. |
| `velux` | `at`, `size` | A roof window. |
| `motion` | `at` | A purple pulse while motion is detected, kept inside its room. |
| `hatch` | `at`, `size`, `light` | A loft hatch: lit in its light's colour, red when open. |
| `fan` | `at`, `size` | An extractor fan, hidden when off, spinning green when on. |
| `climate` | `rect: [x, y, w, h]`, `normal`, `flow`, `swing_angle`, `swing_period` | An air-conditioning unit whose airflow plume shows heating, cooling or fan, and sweeps when it swings. |
| `tv` | `seg` (the screen), `aim: [x, y]`, `reach`, `spread`, `strength`, `color` | A cone of light from the screen while the TV is on, gently flickering. |

`count: false` on an opening keeps it out of the "open" chip (internal doors). Contact sensors can be binary sensors or sensors whose state is Open/Closed or Detected/Clear.

`cameras: [{entity, at}]` draws a small camera glyph.

## Room popups

Give a room a `panel:` and tapping it opens a popup. Every section is optional.

```yaml
panel:
  icon: mdi:sofa                  # or an image URL, or the built-in piglet, bunny or unicorn
  header_readings: false          # hide the readings line under the name
  lights:
    - heading: Ceiling            # optional, splits a long list into groups
    - entity: light.lounge_ceiling
      name: Ceiling
      icon: spots                 # spots | lamp | strip | plug | fan (tiles use these built-in icons)
      confirm: night              # true | night | always
      warning: binary_sensor.lounge_dimmer_load_error
    - entity: light.lounge_strip
      name: Strip
      presets: select.lounge_strip_preset       # WLED presets in the light's sheet
      speed: number.lounge_strip_speed
      preset_images: /local/floorplan/wled/lounge/   # optional animated previews, one file per preset
    - entity: switch.lounge_plug
      icon: plug
  lights_title: Lights
  all_off: true                   # or an entity, or false to hide All off
  scenes:
    - {name: Bright, entity: scene.lounge_bright}
    - {name: Bedtime, entity: script.lounge_bedtime}        # scripts light while running
    - {name: Wake, action: select.select_option, target: select.lounge_strip_preset, data: {option: wakeup}, confirm: true}
  scenes_first: true              # put scenes inside the Lights section
  air: {hours: 6}                 # graphs from the room's temperature, humidity and CO₂; false hides them
  # air can also show two places side by side, each tile named:
  # air:
  #   temperature: [{entity: sensor.garden_temperature, name: Garden}, {entity: sensor.shed_temperature, name: Shed}]
  #   humidity: [{entity: sensor.garden_humidity, name: Garden}, {entity: sensor.shed_humidity, name: Shed}]
  climate:
    entity: climate.lounge
    step: 0.5
    energy: sensor.lounge_heater_energy_today   # optional: shown as "1.4 kWh today"
    # an air conditioner (a climate entity with cool, dry or fan modes) gets its own controls by itself:
    # mode, fan speed, airflow and presets, from the lists the unit reports
    # or any Lovelace card in place of the row:
    # card: {type: custom:my-climate-card, entity: climate.lounge}
    boost:
      - {name: Boost 30 min, script: script.lounge_boost_30, timer: timer.lounge_boost, cancel: script.lounge_boost_cancel}
  fan:
    entity: fan.lounge_fan
    speed: number.lounge_fan_speed
    mode: select.lounge_fan_mode
    night: switch.lounge_fan_night_mode
    swing_h: select.lounge_fan_horizontal
    swing_v: select.lounge_fan_vertical
    timer: number.lounge_fan_timer
  blind:
    - entity: cover.lounge_blind
      name: Blind
      my: button.lounge_blind_my_position
      positions: [{name: Open, position: 100}, {name: Half, position: 50}, {name: Shut, position: 0}]
  media:
    - entity: media_player.lounge_speaker
      name: Speaker
      volume: false               # hide the volume slider
      artwork: false
      show: album                 # Album – Title instead of Artist – Title
      sleep_timer: timer.lounge_speaker_sleep   # see examples/sleep-timer.yaml
      sleep_minutes: [10, 20, 30]
      shortcuts:
        - {name: Radio, image: /local/images/radio.png, content_id: 'Radio/Station'}
        - {name: Playlist, script: script.lounge_playlist}
    - card: {type: custom:my-media-card, entity: media_player.lounge_tv}   # any Lovelace card in place of a row
  camera: camera.lounge            # or {card: {...any camera card config...}}
  openings:
    - {entity: binary_sensor.lounge_window, name: Window}
    - {entity: binary_sensor.lounge_motion, kind: motion}
  safety:
    - {name: Smoke, alarm: binary_sensor.lounge_smoke, battery: sensor.lounge_smoke_battery, test: button.lounge_smoke_test}
  automations_title: Wake-up
  automations:
    - {name: Weekdays, entity: automation.lounge_wake_weekdays, time: input_datetime.lounge_wake_time, subtitle: lights fade up}
  automations_auto: {match: [lounge_*], title: Automations}   # finds the rest by entity id
  automations_open: true
```

How the popup behaves:

- **Light tiles:** tap toggles, hold or **›** opens the light's sheet, drag sideways dims. Scrolling never toggles.
- **Sheets:** lights get brightness, white and colour where the bulb supports them, plus presets and speed. Heating gets a target with − and +, readings and a 24-hour chart. Fans get speed, mode, swing and the off timer. Media gets today's history.
- **Rows that open a sheet** are tappable anywhere. Android back closes the sheet first, then the popup.
- **Buttons** light up when Home Assistant accepts a command and flash red if it refuses. Blinds stay lit while they move, worked out from position changes for covers that only report position. Covers with `assumed_state` are not trusted for motion.
- **Sliders** only move when you grab the dot and drag. A tap on the bar, or a scroll across it, does nothing.
- **Sleep timers** run in Home Assistant, so they keep counting with every dashboard closed.

### Using a room popup elsewhere

The popup is a card of its own, `custom:floorplan-room-card`, so any dashboard or popup can show it:

```yaml
type: custom:floorplan-room-card
room_id: lounge
room:
  name: Lounge
  temperature: sensor.lounge_temperature
  panel: {...}
```

To share one room's popup between the floor plan and other cards in a YAML dashboard, keep the room in its own file and `!include` it in both places.

## Theme

The card uses your theme's colours: primary for lights and active buttons, the warning colour for timers, the error colour for open and refused, the success colour for fans. Override any of these with theme variables:

`--floorplan-wall-color`, `--floorplan-floor-color`, `--floorplan-glass-color`, `--floorplan-open-color`, `--floorplan-motion-color`, `--floorplan-hot-color`, `--floorplan-cold-color`, `--floorplan-fan-color`, `--floorplan-tv-color`, `--floorplan-co2-good-color`, `--floorplan-co2-fair-color`, `--floorplan-co2-poor-color`.

Animations pause while the card is off screen or under a popup, and follow the device's reduced-motion setting.

## Releases

Each version's notes are in [CHANGELOG.md](CHANGELOG.md).
