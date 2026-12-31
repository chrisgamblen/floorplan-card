# Changelog

## v1.7.0

- A room popup's `climate:` can be any Lovelace card (`climate: {card: {...}}`), shown in place of the climate row, as media entries already can.

## v1.6.6

- A media entry can be any Lovelace card (`- card: {...}`), shown in place of the media row. It is built once per popup and kept up to date, like the camera.

## v1.6.5

- A media player that is unavailable shows no play or stop buttons, since they can't do anything.
- Plex clients (`media_player.plex_*`) say "Off" while unavailable, because they only exist while the Plex app is open.

## v1.6.4

- Room names, readings and plan icons are one fixed size, so every card on every dashboard matches. They used to grow with the card's width.

## v1.6.3

- Fixed: in a room popup, a Motion tile's icon showed in the popup's top-left corner (v1.6.2's new motion layer shared its class name).

## v1.6.2

Lighter animations, for small PCs and wall tablets.

- Motion pulses are drawn in their own layer and move on the graphics chip, so the plan no longer repaints every frame while a sensor detects motion. They look the same and are still clipped to their room.
- Extractor fans spin, and presence dots and seats breathe, the same way.
- The air conditioning drawing sits in its own layer, so it no longer repaints the labels and openings around it.
- With reduced motion turned on, pulses, fans and presence hold still.

## v1.6.1

- Air conditioners get their own popup controls: mode, fan speed, airflow and presets, from the lists the unit reports. Off shows a power button; on, the target buttons.
- `climate.energy`: an energy sensor shown in the climate row and sheet.
- `air:` readings can be lists, to show two places (such as garden and shed) side by side.
- Groups of more than 5 light tiles fill even rows (6 = 3 + 3) instead of leaving one tile on its own.

## v1.6.0

First public release.

- Floor plans drawn from a plan file: walls, rooms, furniture, stairs, cropping and an optional 2.5D tilt.
- Lights glow in their own colour and brightness: point lights, lamps, downlight zones, LED strips (with WLED effects) and wall washers.
- Windows, doors (swinging and pocket), roof windows, motion, loft hatches, extractor fans, air conditioning and TV light cones on the plan.
- Room popups with lights, scenes, air graphs, heating, fans, blinds, media (with sleep timer), cameras, openings, smoke and CO alarms, and automations.
- Follows the card design standard: theme colours, soft selected states, 34 px buttons with 44 px tap areas, theme font sizes, sliders that move only when dragged, and 0.2 s size changes.
- The last plan is kept in the browser, so plans draw at once.
- Optional robot vacuum card along the bottom of the plan (`robot:`).
