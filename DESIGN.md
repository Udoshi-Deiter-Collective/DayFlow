# 1. Visual Theme & Atmosphere

WidgetHub helps people aged 17–27 decide what deserves their time across news, creators, culture, technology, weather and money. The first impression should feel central, focused and important. Think of a newsroom assignment desk arranged around a working planetarium globe. A visitor can scan the whole room and bring one subject close without losing their bearings.

Open on a populated, rotatable 3D sphere with a current topic in front. Keep the surrounding interests, their leading changes and the selected topic’s evidence visible together. A single oversized story with decorative rings, a wall of interchangeable cards and an infinite social feed all fail this brief.

Use the original Lumen grammar in docs/DESIGN_SYSTEM.md to decide how to display information. The sphere handles navigation. Its depth indicates the visitor’s focus. Give urgency its own icon, explicit wording and time. A visitor should be able to bring music forward without losing sight of a transit disruption. Preserve spatial memory during updates.

# 2. Color Palette & Roles

Give each mode a recognizable surface. Scanning happens on midnight blue. Reading happens on warm paper, like an open newspaper beside the illuminated globe. Keep the page, controls and editorial typography quiet enough for real photographs and navigation marks to carry saturated color.

| Color | Hex | Role |
| --- | --- | --- |
| Midnight | `#101521` | Navigation background |
| Oat | `#EDECE2` | Navigation text |
| Slate | `#AAB9CF` | Supporting text on midnight |
| Deep slate | `#303D53` | Navigation dividers |
| Steel | `#798BA8` | Navigation focus outlines |
| Paper | `#EDECE2` | Reading background |
| Ink | `#101521` | Text on paper or saturated controls |
| Graphite | `#475266` | Source and time on paper |
| Stone | `#B6B8B4` | Reading dividers |
| Pewter | `#53617A` | Reading focus outlines |
| Crimson-orange | `#FF5036` | Action accent |
| Ink blue | `#17284A` | Globe surface |
| Denim | `#426CAA` | Globe stipple |
| Dusk | `#2B4269` | Far grid |
| Cornflower | `#6388BD` | Near grid |
| Ice | `#93BDF3` | Reference lines |
| Night blue | `#1C2B43` | Selected index row |
| Blue | `#3987E5` | Local and science marks |
| Orange | `#D95926` | Social and creator marks |
| Aqua | `#199E70` | World and prediction market marks |
| Ochre | `#C98500` | Weather marks |
| Rose | `#D55181` | Culture and music marks |
| Violet | `#9085E9` | Finance marks |
| Coral | `#E66767` | Technology marks |

Reserve crimson-orange for the main action and a single underline beneath a verified change. Use Lumen’s dark categorical tokens for topic symbols, photo rims and the corresponding segments of the outer dial. Keep assignments stable through filtering, rotation and refresh. Pair each with a distinctive symbol or name. Status requires its own icon and explicit wording.

Use a single blue `#3987E5` fill for forecast probability bars, each with its precise percentage. Keep values in ink. Include a sign, unit and named comparator for movement. Preserve natural source photo colors. Use only solid fills.

# 3. Typography Rules

Use Source Sans 3 throughout, including the wordmark and figures. Use regular for explanations and semibold for facts and controls. Keep sentence case and direct labels. Proportional figures suit individual readings. Use tabular figures in aligned comparisons.

| Role | Desktop size / line height | Phone size / line height |
| --- | --- | --- |
| Focus headline | 28px / 31px | 28px / 31px |
| Expanded headline | 48px / 52px | 32px / 35px |
| Subheading | 20px / 24px | 20px / 24px |
| Body and controls | 16px / 23px | 16px / 23px |
| Source, age and context | 14px / 20px | 14px / 20px |

Let the index abbreviate a long headline after two lines. Always show the complete headline on focus. Never truncate a unit, sign, status or comparator. Give a numeric view one hero figure only when the figure and its comparator together answer the main question.

# 4. Component Stylings

**3D orbit.** Place each followed interest at a stable point on a sphere. Project the points with perspective and draw latitude, longitude and an equator through the same rotation. Use a blue stippled surface and solid, subdued far-side lines. Rotate the stipple with the sphere. Thicken the selected segment of the outer dial and double the selected photo rim. Let front nodes resolve into a topic, fact and matching image or functional symbol. Let rear nodes recede to symbols. Rotate a chosen node forward. Selecting it again opens its reading view. Keep an equivalent text index and previous and next controls.

**Lumen forms.** Choose the form from the question. Implement only those supported by the available data. These are the nine permitted quantitative and status forms.

| Reader’s question | Form | Required context |
| --- | --- | --- |
| Where is it now? | Stat tile | Current value and a named comparison, such as a price versus the 24-hour open |
| Am I on pace? | Bullet | Actual, target tick and meaningful bands |
| How full is it? | Arc meter | A genuinely bounded range and its limit |
| Which way is it moving? | Sparkline or sparkband | Named period, reference and marked endpoint |
| Is this unusual for me? | Baseline band | Observed series against a personal range, labeled provisional below seven observations |
| What happens next? | Horizon strip | Ordered times, current reference and explicit forecast or event labels |
| Where did it go? | Flow or stream | Total and allocation, with small categories combined after seven |
| When does it repeat? | Heat grid | Labeled cycle, consistent scale and comparison period |
| What needs attention? | Status list | Up to five rows with icon, state, value and action, then a count to expand |

The interest index is navigation. A topic’s update count opens its contents and carries no measure of importance. A story uses its headline, source, age, short explanation and original link. When a visitor has enough personal history, prefer Lumen’s signature baseline band for questions about unusual activity. Never fabricate a delta, personal baseline or relationship to populate a form.

**Main button.** Use a solid crimson-orange rectangle with square corners, dark semibold text, 18px horizontal padding and a minimum height of 48px for “Explore orbit”. Open the selected interest’s reading view. Keep “Choose interests” underlined and secondary.

**Interest form.** Pair a searchable checkbox list with a live 3D preview and selection count. Use square checkboxes and visible labels. “Apply interests” becomes the primary action. Save locally. Cancel restores the previous choices and returns keyboard focus to the opener.

**Person behind the business.** When approved material exists, place a real documentary portrait beside a first-person account. Put the name and role beneath the portrait.

**Testimonials.** Use a verified quotation in upright body text with attribution and one rule. Omit both human sections from the demo until approved material exists.

# 5. Layout Principles

Each screen has one strong visual anchor and several readable supporting facts. Give adjacent sections different compositions. Use a 4px spacing unit, 12px gutters and 8–24px padding according to importance. Tighten whitespace before shrinking text.

1. **Overview.** Put search, saved items and interest controls in the masthead. Below it, keep city, current weather, market comparisons and freshness in a narrow strip. Align a compact interest index on the left, the interactive sphere in the middle and a focused detail column on the right. Place a time-aligned weather horizon below the sphere. At desktop size, visitors should see several distinct headlines before scrolling.
2. **Focus in place.** A topic selection synchronizes the sphere, index and detail column. Show the strongest matching update, supporting facts and up to four related items, favoring distinct sources. Keep unrelated interests reachable. Use a wide source photograph above the headline on paper. Show related headlines with sources and ages. Reserve their summaries for the reading view. Allow the visitor to expand the full collection and filter by publisher.
3. **Reading view.** Give the selected story two thirds of the width and related material the remaining third. Use an attributed editorial image when available. Provide a clear return to the previous orientation, selection and scroll position.
4. **Editing.** Use a compact form beside a broad working preview. If approved human material is later added, follow with a portrait-led composition and then a full-width quotation.

Start with local context or the current forecast on a fresh profile. A user’s explicit selection takes precedence. Apply Lumen’s focus lock to background changes. Hold positions steady during dragging, keyboard focus, editing, reading and recent scrolling. Update facts in place. Queue any automatic reordering until idle.

# 6. Depth & Elevation

Depth is functional. Rotate the underlying 3D coordinates around both axes. Project position and size from depth, draw closer objects above distant ones and keep text upright. Suppress occluded labels and their hit targets. All topics remain in the index. A flat pair of ellipses or a carousel that only advances on release fails the interaction.

Track a drag continuously and allow a short decelerating coast before settling. A tap brings the chosen topic to the front. Stop movement on renewed contact. Keep the sphere at rest while unattended. Use Lumen’s 150ms state, 220ms layout and 320ms board timings with cubic-bezier(0.2, 0, 0, 1). Reduced motion follows direct manipulation and settles immediately.

Keep reading surfaces flat, with hairlines and spacing for separation. For quantitative plots use 2px lines, round joins, endpoint markers at least 8px across and a 2px surface gap. Keep gridlines solid. Label forecasts explicitly. Never draw a second value axis.

# 7. Do's and Don'ts

**How the page looks**

- Start with meaningful content. Omit small labels and numbers above headings.
- Avoid huge all-caps headlines and big numbers used as decoration.
- Avoid rows of identical cards, rounded panels and traditional dashboard grids.
- Avoid white text on pure black, gradients, glassmorphism, neon, glows and drop shadows.
- Exclude generated photos of people, stock photography, decorative avatars and emoji.
- Never replace the working sphere with a flat illustration or reduce the overview to a single feature story.
- Never use donut charts, pie charts, dual axes or an orbit’s depth to encode a numerical value.

**How it moves**

- Avoid automatic spinning, looping motion, bouncing controls and animated counters.
- Never move a reading target under the pointer or reset orientation on refresh.
- Avoid infinite scrolling, autoplay and automatic jumps to incoming stories.

**How the copy sounds**

- Write complete, specific thoughts. Avoid two short phrases set against each other.
- Omit italic one-liners between sections.
- Avoid engagement bait, manufactured urgency and unsupported claims of popularity.
- Give changes a source and a reference. Never imply a forecast or sample is an observed fact.

# 8. Responsive Behavior

**Desktop, 1100px and wider.** Keep all three regions in view. Give the sphere roughly half the width. Allow the index and focused details to scroll independently. Support drag, click and arrow keys. Enter opens the focused interest and Escape returns.

**Tablet, 761–1099px.** Shift the index into a horizontal strip. Keep the sphere beside the focused details. Stack expanded reading content when space runs out.

**Phone, 760px and narrower.** Keep a compact context line, horizontally browsable headlines, a two-axis draggable sphere and the focused story in that order. Keep the six-hour forecast near the sphere where available. Omit the repeated photograph above the focused headline on phones. Keep it in the expanded story. Allow vertical page scrolling outside the globe. Give every topic an equivalent 44px or larger target in the index. Preserve orientation and unfinished edits across resizing.

Follow Lumen’s degradation ladder. Simplify a horizon to the next event, a baseline band to a sparkband and then a sparkline, or a status list to a count with an explicit state. Retain the comparison, age and route to full detail. Reduce visible neighbors before making labels illegible.

# 9. Agent Prompt Guide

Build the working overview first. Use docs/DESIGN_SYSTEM.md for the nine forms, mark rules and confidence states, and docs/WidgetHub-PRD.md for focus lock and spatial memory. This demo uses Lumen’s visual grammar with a custom dark theme, square controls and a three-dimensional navigation surface. Preserve the original token library.

Preserve the meaning of the supplied copy, section order and every button destination. Keep onboarding, sign-up, downloads and waitlists outside the demo. Match real images to their source stories, update them together and fall back to a factual reading or symbol. Label synthetic information “Sample”. Show source and publication or observation time. At twice the expected refresh interval, expose age and stale state. On error retain the last known reading, label the last successful update and offer retry.

Verify that a visitor can scan multiple changes, rotate in two axes, choose any interest, read it, return to the same view, filter sources and save choices. Test mouse, touch, keyboard, reduced motion, refresh during interaction, missing imagery, slow sources, long titles and narrow widths. Finish by checking the rendered page against every item in section 7 and correcting violations.
