# How the bot chooses your feet

The dancing bot doesn't decide one step at a time.
At your selected playback speed, every footing style looks for the playable plan with the fewest **Fast steps**. A beat counts once even when both feet exceed the limit. When plans tie, your move preferences and footing style guide the choice.
Rhythm games call this the chart's parity, and Footnotes works it out with SMEditor's [parity checker](../parity) and the rules below.

## The rules

1. **One foot per arrow, two for a jump.** By default, when two arrows start together, the bot lands one foot on each.
2. **Two feet never share an arrow.** If one foot is standing on an arrow, putting the other foot on it doesn't press it again. So when the same arrow comes twice in a row, the foot that's already on it steps it again. On the bot, that foot disappears for a moment and lands again on the beat.
3. **Move as little as you can.** Every move takes effort, more the farther a foot travels and much more the faster it has to get there. The bot keeps a foot where it is when it can, and plans ahead: if an arrow is coming back soon, it leaves a foot near it. [How effort is counted](#how-effort-is-counted) has the details.
4. **Free the foot on Up or Down.** With **Style default**, all footing styles prefer to leave Up or Down before the other foot has to swing from Left to Right or back. This also applies on doubles when the two side arrows lie on opposite sides of the planted foot. A sustained hold or a foot assignment in the chart editor can still require the swing.
5. **Alternate when it's comfortable.** Left, right, left, right is the default, as long as each foot can stay on its own side of the pad.
6. **The same foot twice is fine when it's slow.** When steps are 0.4 seconds or more apart, the bot would rather step twice with the same foot than cross your legs over.
7. **Favor alternating in fast passages.** At intervals of 0.2 seconds or less, the bot prefers to alternate. It can still take two steps with one foot to free the other foot from Up or Down.
8. **Face the screen.** Minimal effort, Natural and Alternating keep the dancer facing the screen. At the same Fast steps count, the default preference favors fewer stances with the left foot on Right and the right foot on Left.
9. **Keep holds pressed.** When a new step overlaps an ending hold and would require a third panel, the foot taking the step can leave its hold up to 200 milliseconds early at the selected playback speed. It presses even a short hold for at least half its duration. The other foot can finish its hold while the moving foot lands on the new arrow. Short transfers can still appear under **Fast steps**.
10. **Brackets are optional.** A bracket uses the heel and toe of one foot to press two neighboring panels at once. The bot excludes brackets by default. Allowing them can make a three-arrow row or a jump during a hold playable. The same setting covers a pivot from the end of one hold onto the start of another.

On four-panel singles, **Free style** can turn 90° or 180° during the intro, turn sideways during a break, or follow charted taps and jumps into a half-turn. It chooses at most one turn when the shoes and body have time to rotate. A turn can reduce the number of rows marked **Fast steps** at your playback rate or make a passage playable with your move preferences. After a half-turn, the left foot can stand on Right and the right foot on Left with the legs side by side. The arrow labels still name the physical foot. The dancer faces the screen again after the song.

## How fast is slow?

What the bot does depends on the time between two steps:

| Time between steps | What the bot does                                            | For example                                                        |
| ------------------ | ------------------------------------------------------------ | ------------------------------------------------------------------ |
| 0.4 s or more      | Steps twice with the same foot rather than crossing over     | Quarter notes up to 150 BPM, eighth notes up to 75 BPM             |
| 0.2 s to 0.4 s     | Weighs both, leaning more toward alternating as it speeds up | Quarter notes from 150 to 300 BPM, eighth notes from 75 to 150 BPM |
| 0.2 s or less      | Alternates, and crosses over when it has to                  | Eighth notes from 150 BPM, sixteenth notes from 75 BPM             |

## How effort is counted

Each time a foot moves to another arrow, the bot counts the effort of the move:

**effort = 50 × distance + 2 × speed²**

- **Distance** is in panels: about 1.4 to an arrow next to the one the foot is on, and 2 to the opposite arrow.
- **Speed** is the distance divided by the time that foot has had since its own last step. When your feet take turns, each foot has twice the time between steps.

The first part makes every move cost something, so feet stay put when they can. The second part grows with the square of the speed, like the energy of swinging your leg, so long, fast moves cost the most.

Minimal effort and Free style add 60 for any move straight across the pad. For example, a foot can still move from Down to Up while the other stays on Right. The separate rule about swinging around a foot planted on Up or Down applies at every tempo.

| Move                        | Time the foot has | Effort |
| --------------------------- | ----------------- | ------ |
| Stepping again where it is  | any               | 0      |
| To a next-door arrow        | 1 s               | 75     |
| To a next-door arrow        | 0.5 s             | 87     |
| To a next-door arrow        | 0.25 s            | 135    |
| Across the pad (Left–Right) | 0.5 s             | 192    |
| Across the pad (Left–Right) | 0.25 s            | 288    |

Among plans tied on fast beats and move preferences, the bot uses the total effort for the whole chart, including the costs of crossing over, turning, and stepping twice with the same foot.

## Examples

Take **Left, Down, Right, Down** as quarter notes at 120 BPM, half a second apart.
Strictly alternating feet would send your left foot across your right leg to reach the Right arrow.
The bot steps Left and Down with the left foot instead, and Right with the right foot, so your legs never cross.

Even as eighth notes at 150 BPM, the bot can use the left foot twice to free the right foot for Right. If Down is a hold and both side arrows must be hit during that hold, the free foot takes both side steps.

Say your left foot is on Down and your right foot on Right, and then Up and Right come together.
The bot moves only your left foot, from Down across the pad to Up, and your right foot stays on Right.
Moving both feet instead, with the right foot to Up and the left foot to Right, would avoid crossing the pad but cross your legs over.

Take **Left, Right, Down, Up, Down, Up, Left, Down**, half a second apart.
Your right foot could take Up and your left foot Down, but then the last Down would mean swinging the right foot across the pad from Up to Down.
The bot plans ahead: your right foot takes Down and your left foot takes Up, so the last Down is already under your right foot.
That's 4.2 panels of travel instead of 6.2, for one extra step with the same foot: the left foot steps Up and then Left.

## The Footing setting

The **Footing** menu in the bottom bar lets you choose a footing style while you practice. The chart editor has the same setting in **Preferences > Parity > Footing**.

- **Minimal effort** (the default) favors short, low-speed steps while facing the screen.
- **Free style** uses Minimal effort scoring and can turn on four-panel singles to reduce fast steps.
- **Natural** faces the screen and gives less weight to foot travel than Minimal effort does, including moves across the pad. It alternates feet more and plans ahead less. It was the default before Minimal effort.
- **Alternating** prefers to alternate feet, even in slow passages. It can take two steps with one foot to avoid swinging around the other foot on Up or Down.

All styles check foot crossings, hold contacts and fast steps.
The bot switches to the new footing straight away.

## Move preferences

Open **Footing → Move preferences…** in the bottom bar. All three settings apply to Dance singles and doubles. The bracket setting also applies to Pump singles and doubles.

| Move | Default | What the dancer does |
| --- | --- | --- |
| Side-to-side swing | Style default | Keeps one foot on Up or Down while the other travels between Left and Right. |
| Crossed feet on Left and Right | Style default | Faces the screen with the left foot on Right and the right foot on Left. Free style can still turn around and reach those arrows with uncrossed legs. |
| Two panels with one foot | Exclude | Presses two panels at once with one shoe, such as Down and Right. |

**Style default** favors avoiding the move when plans tie on fast beats. **Allow** lets the selected style use the move freely. **Exclude** rules the move out even if this increases the number of fast beats. The pad examples use blue **L** for the left foot and orange **R** for the right foot.

**Apply** remembers your choices across songs on this device and recalculates at the current playback position. Compare the **Fast steps** counts at your current speed, then choose **Show first changed beat** to see where the new footing starts to differ. **Restore defaults** resets all three choices when you apply.

If the bot cannot complete a passage with your exclusions, the Footing control shows the first affected beat. The music can continue, and the bot shows foot assignments up to that beat. Choose **Show affected beat** to inspect it or **Allow for this song** to make a temporary exception across difficulties in the current song. Opening another song or reloading uses your saved choices.

## When the footing looks wrong

The bot's footing is a suggestion. Many patterns can be danced more than one way, and the bot shows one of them.
If you'd dance a step with the other foot, trust your body.
To change a step for good, correct it in the chart editor, as described in [Correcting the parity checker](../parity#correcting-the-parity-checker).
