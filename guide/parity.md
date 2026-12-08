# Parity Checking

[[toc]]

## Introduction

SMEditor can predict which foot a player would use to step on each arrow. This can allow
SMEditor to automatically identify tech and warn you about flow errors.

![Parity Checking](assets/parity/intro.png)

You can enable parity checking using the default keybind `E`, through *View > Parity > Enable parity checking*,
or the preferences menu.

All footing styles minimize the number of **Fast steps** at the selected playback rate while honoring excluded moves and foot assignments. The **Footing** setting in Parity preferences guides the choice between equally fast plans.
**Minimal effort**, the default in Footnotes, moves feet as little as it can: each move costs more the farther and faster the foot travels.
**Natural** lets a foot step twice in a row when steps are slow and never puts both feet on one arrow, and Minimal effort keeps these rules.
**Alternating** favors alternating feet, even in slow passages.
These three styles keep the dancer facing the screen. **Free style** uses Minimal effort scoring and can turn on four-panel singles when doing so reduces fast steps.
On Dance single and double charts, the default preference favors fewer swings around a foot planted on Up or Down when the warning counts tie. All styles exclude pressing two neighboring arrows with one foot (a bracket) by default. In **Footing → Move preferences…**, set **Two panels with one foot** to **Allow** to use brackets during holds, on three-arrow rows, or to reduce fast beats.
See [How the bot chooses your feet](./footnotes/footing) for the rules.

::: tip
Charting for 4K/spread? This feature is meant for pad-oriented charts.
:::

## Features

### Foot Highlights

When this option is enabled, each note will be highlighted with a blue or orange box.
Blue boxes represent the left foot and orange boxes represent the right foot. Lighter
colored boxes, used for brackets, are used to represent the toes of each foot.

![Foot Highlights](assets/parity/highlights.png)

### Tech Notation

When this option is enabled, tech notation will appear on the right of the notefield.
You can hover over them to learn more.

![Tech Notation](assets/parity/notation.gif)

### Tech Errors

When this option is enabled, any flow errors will be highlighted in red and an icon will appear
on the left of the notefield. Errors will also appear in the timelines on the right of the screen.

You can hover over these errors to learn more. Clicking on the error ignores it, removing the red highlight.

![Tech Errors](assets/parity/errors.gif)

If there are errors off the screen, an indicator will appear. Clicking on them will jump to the next
unignored error. To include ignored errors, shift click the indicator.

Keybinds can also be configured to jump to the previous and next unignored error.

### Candle Highlights

When this option is enabled, candles (moving a foot vertically across the center panel) will be highlighted
with the corresponding foot's color and a `C` will appear on the left of the notefield.

![Candles](assets/parity/candles.png)

Keybinds can also be configured to jump to the previous and next candle.

### Facing Timeline

When this option is enabled, a timeline will appear on the right of the screen. This timeline
shows which direction the player is facing. Blue boxes on the left mean that the player is rotated
to the left and orange boxes on the right mean that the player is rotated right.
Crossovers (which require the player to be turned a large angle) will be notated with a slightly larger box.

![Facing Timeline](assets/parity/timeline.png)

Additionally, if candles are enabled, they will appear in this timeline.

You can turn this timeline off in the preferences.

### Dancing Bot

Enable **Show dancing bot** to see the full-body dancer on the pad in the lower-right corner of the chart editor. Drag over the pad to orbit, use the wheel to zoom, or double-click for the rear 45° view.

![Dancing Bot](assets/parity/bot.gif)

### Dance Practice Mode

Dance practice mode is the heart of [Footnotes](./footnotes/), a tool for learning how to dance a chart.
It enlarges the dancing bot and places it at the top of the screen, with the receptors directly underneath, so you can watch the bot's feet and the incoming arrows at the same time.
The editing interface is hidden while you practice.

Toggle practice mode with <kbd>Shift</kbd>+<kbd>H</kbd>, from **View > Dance practice mode**, or with the **Exit practice** button in the playback bar.
Practice mode turns on parity checking and remembers your choice of whether to show the 3D dancer. When you leave, the editor restores your parity settings.
The size of the bot can be changed in **Preferences > Parity > Dance practice bot size**.

See the [Footnotes guide](./footnotes/) for more.

### Tech Counts

When parity checking is enabled, you can see the number of each tech in the Chart List Window.

![Tech Counts](assets/parity/counts.png)

## Correcting the parity checker

Sometimes, the parity checker does not predict the correct foot to use! Some known situations that can cause this are:
- Lots of decorative mines are used
- Holds are used with laterals
- Brackets with candles

If the algorithm predicts incorrectly, you can select an arrow to force the algorithm to use a certain foot. This
will make a red line appear above the arrow. Keybinds can be set to override a note.

![Override](assets/parity/override.gif)
