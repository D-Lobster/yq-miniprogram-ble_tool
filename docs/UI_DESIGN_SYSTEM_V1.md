# YQ Smart BLE · UI Design System V3.0

## 1. Product principle

The control page is generated from device semantics and protocol rules. It is not a static dashboard and must not infer an executable action from GATT Characteristic count alone.

- Device Profile defines the device identity, protocol and control semantics.
- GATT Inventory / Matcher / Binding define which endpoints and operations are actually available.
- Control UI Engine defines grouping, layout and visual presentation.
- A successful GATT write is not the same as confirmed device execution.

## 2. Visual tokens

Use the existing Lucid Instrument design system; do not introduce a second theme.

| Token | Value | Use |
|---|---|---|
| Primary | #0EA5A0 | Main actions, switches, sliders, selected states |
| Accent | #D55D2C | Exceptional emphasis only |
| Success | #059669 | Confirmed ready/success |
| Warning | #D97706 | Pending/attention |
| Danger | #DC2626 | Failed/error |
| Background | #F5F5F0 | Page background |
| Surface | #EEECE6 | Secondary panel |
| Card | #FFFFFF | Control surfaces |
| Text | #1A1A2E | Main text |
| Description | #787C8E | Secondary text |
| Muted | #A5A8B5 | Hints/disabled |
| Border | #E4E2DC | Dividers/borders |

Spacing uses 4pt rhythm. Radius uses the global 8/12/16/20rpx tokens. Body copy must remain readable on phone screens; avoid 9px-equivalent helper text.

### Dynamic control tokens and state contrast

The dynamic renderer reuses the Lucid Instrument theme and adds semantic control tokens only:

| Token | Value | Use |
|---|---|---|
| --control-primary-soft | rgba(14,165,160,.09) | Secondary action surface |
| --control-primary-border | rgba(14,165,160,.25) | Interactive field/action border |
| --control-disabled-bg | #EEF3F1 | Disabled control background |
| --control-disabled-border | #D8E2DE | Disabled control border |
| --control-disabled-text | #62716B | Disabled control text; keep readable |
| --control-hint | #737D89 | Helper and secondary copy |
| --control-surface-border | #E7EAE5 | Dynamic control surface border |

Visual rules:
- Primary actions use a filled teal surface only when optional ui.emphasis is primary; normal actions remain outlined/soft teal.
- Disabled controls remain visibly disabled but must not fade into low-contrast pale gray. Do not dim the entire card surface.
- Disconnected action tiles keep a white surface (`#FFFFFF`) and visible border (`#D9E3DD`); labels use `--control-disabled-text` (`#53635D`) and icons use a restrained teal (`#398678`). Disabled state is communicated through non-interactivity and muted icon treatment, never by washing out the entire card.
- Choice fields, send buttons and range controls expose explicit disabled styling; labels and values remain readable.
- Metric/display controls emphasize the value and unit, and must never resemble an action button.
- When the GATT session is not ready, show one concise connection hint below the connection toolbar. Text input drafts and local color presets may remain editable, but BLE sends stay gated by session readiness.
- Keep control surfaces compact and consistent; use distinct density for action, row, panel and metric presentations rather than one generic card style.

## 3. Control semantics

| Existing control type | UI role | Presentation |
|---|---|---|
| button | action | Primary/secondary action surface |
| toggle | binary operation | Label + switch + operation feedback |
| slider | continuous operation | Label + current value + slider + range |
| choice | discrete selection | Label + selected option |
| color | color operation | Color preview + hue + presets + send |
| text | command input | Input + explicit send |
| display | read-only metric | Value + unit; never styled as an action |
| group | explicit section boundary | Section title and optional description |
| pairing | legacy-only | Kept readable for import compatibility; never rendered or newly created |

## 4. UI hints (optional, backward-compatible)

Controls may include an optional `ui` object:

- `group`: semantic section name.
- `layout`: `auto`, `list`, or `grid`.
- `emphasis`: `normal` or `primary`.
- `span`: 1 (half-width) or 2 (full-width) when the section is a grid.

Explicit `group` controls take precedence over inferred grouping. Without explicit groups, controls are grouped into semantic operation/data sections. Multiple button or display controls may use a two-column grid. Mixed interactive controls remain in a readable list.

## 5. BLE operation feedback

| UI state | Meaning |
|---|---|
| Sending | The GATT write is being issued |
| Waiting | A configured command response or feedback is pending |
| Sent / unconfirmed | GATT write completed; device execution is not confirmed |
| Confirmed | A configured application response or bound feedback was received |
| Timeout | Expected response/feedback did not arrive within its configured/default timeout |
| Failed | The write or response transaction failed |

Write Without Response must never be labeled “device executed successfully” solely because the local write API completed.

## 6. Advanced diagnostics

Keep raw command input, GATT read, BLE security details and TX/RX logs under a collapsed “高级调试” section. Passive security observations remain available; the mini program does not expose an application-level pairing request action.

## 7. Compatibility

- Existing V4 cards and V5 Device Profiles without `ui` hints continue to render using deterministic defaults.
- UI hints are optional and do not change BLE command encoding, endpoint matching, or GATT session behavior.
- Legacy pairing controls remain parseable for old files, but are omitted from runtime rendering and cannot be newly added in the editor.

## 8. Reusable component architecture

The control page is the orchestration layer. It owns the active BLE session, command encoding, GATT writes, response matching, Notify parsing, and control state. Each reusable control component owns only its presentation and local interaction events.

| Component | Responsibility | Emitted events |
|---|---|---|
| `control-button` | Discrete action | `action(id)` |
| `control-toggle` | Boolean switch | `change(id, value)` |
| `control-slider` | Continuous value adjustment | `changing(id, value)`, `change(id, value)` |
| `control-choice` | Enumerated option selection | `change(id, index)` |
| `control-color` | Hue adjustment, presets and send request | `huechange(id, value)`, `preset(id, color)`, `send(id)` |
| `control-text` | Text input and send request | `input(id, value)`, `send(id)` |
| `control-metric` | Read-only measurement display | None |

### Event and state boundary

1. A component never imports or calls the BLE connector, GATT session, protocol codec, or transaction manager.
2. A component emits the control ID with every event that needs a parent action. The page resolves the canonical control configuration by ID; command templates are never passed through component events.
3. The page remains the sole owner of protocol value mapping, write scheduling, Notify matching, rollback and timeout handling.
4. Presentation state is passed down as properties. A component must not keep a second copy of the BLE connection or command state.
5. The Color preset remains locally selectable while disconnected; actual BLE send is disabled until the session is ready.
6. Metric is strictly read-only and does not expose a send event.

### Regression coverage

`tests/control-components-regression.js` checks component registration, component declarations, WXML usage, emitted event contracts and page handler bindings. The full TypeScript check includes every component source file.

## 9. Semantic icon system

The control renderer supplies a semantic icon name to each reusable control. Icons are rendered by the shared common/components/control-icon component using local WXSS geometry; no Emoji, remote icon font, or network asset is required.

| Control / action | Icon semantics |
|---|---|
| Unlock / lock | Distinct open-lock and closed-lock glyphs |
| Unlock / lock | Distinct open-lock and closed-lock glyphs |
| Manual mode / no-feel mode | Slider adjustment / radar-proximity glyphs |
| Current mode / connection authentication | Segmented mode selector / shield-check status glyphs |
| Refresh / pairing / query / reset | Refresh arrow / Bluetooth / search / reset glyphs |
| Start / stop / lighting / generic action | Play / stop / bulb / neutral command glyphs |
| Toggle / slider / choice / color / text / display | Switch / adjustment tracks / list / palette / text input / metric glyphs |

Action icons are inferred from the control type plus its configured ID/label. Specific semantics take priority over generic words such as “mode”: no-feel/proximity maps to radar, manual mode maps to slider adjustment, current-mode display maps to a segmented selector, and connection-authentication display maps to a shield/check. This is presentation-only and never changes command templates, BLE payloads, GATT endpoints, or operation state. Unknown button labels use the neutral command icon.

The connection entry uses the Bluetooth glyph; device management uses a four-tooth gear rather than a crosshair. Chevron indicators use the same shared icon component. All icons use a consistent 28/34/38rpx scale and semantic color tones.


## 10. Connection entry and V3.0 device-header layout

- The page begins with a unified Device Header surface: device identity, secondary management action, device description, full-width connection entry, and one concise state-dependent helper.
- Device name is the first visual focus. The management action sits at the right of the identity row and remains secondary; it must not compete horizontally with the connection entry.
- The connection entry occupies the full content width on its own row. It contains one Bluetooth icon tile, a primary state label, a secondary action/state hint, and a trailing chevron.
- Do not split the connection surface into colored and white sub-panels. The entire connection entry receives the state tint: idle/disconnected uses pale teal, ready uses pale green, connecting/discovering uses pale amber, and error uses pale red.
- The connection entry uses a 92rpx minimum height and a 54rpx Bluetooth icon tile. The device-management action is compact (126rpx minimum width and 68rpx minimum height).
- The device description is placed between the identity row and connection entry. It may wrap to two lines and must never overlap either element.
- Keep one helper line below the connection entry while the session is not ready. The connection card tells the user what to do now; the helper explains what becomes available after connection. Hide the helper when ready.
- The Device Header is a restrained white summary card, not a large decorative hero. Use consistent internal spacing and a subtle border/shadow.

## 11. PKE Console V3.0 visual implementation

The approved `design-prototype/ui-v3/pke-smart-ble-control-v3.html` is the visual baseline. The runtime implementation must match its information hierarchy and control density while keeping the dynamic renderer generic.

- Device identity and management share one top row. The full-width connection action follows below; the description and helper line have separate spacing and must not overlap.
- Simple button controls are self-contained Action Tiles. Do not wrap them in a second generic `.control-surface` card.
- Action Tiles use a consistent white surface, readable dark label, semantic icon tile, restrained border, and 69px minimum touch height. Disabled state prevents interaction but does not fade the entire tile.
- Unlock and lock use distinct semantic icons and slightly differentiated icon surfaces, while keeping the actions at equal visual priority unless the profile explicitly sets `ui.emphasis: primary`.
- Display controls use pale-green Metric Tiles with prominent values and remain read-only; they never resemble action buttons.
- Toggle and Choice use compact setting rows. Slider, Color and Text use full-width panels. All reusable components share label typography, icon tile geometry, hint color, border rhythm and operation-state feedback.
- Simple actions and metrics may use a two-column grid; complex controls span the full row. On narrow screens the grid collapses to one column while preserving usable touch targets.
- Use the approved warm-white background, teal brand accent, readable secondary text, restrained borders, consistent 20–22rpx corner radii, and compact section rhythm.
- Advanced diagnostics remain collapsed by default and retain GATT Read, BLE security/Bonding facts, TX/RX logs, copy and clear actions.
- This is a rendering-only change. Do not change BLE session ownership, GATT discovery, Profile matching, command encoding, Notify parsing, response matching, write queue behavior, or operation-confirmation semantics.


## 10. Sport Dashboard template

The optional card-level `ui.template = "sport-dashboard"` selects a dedicated sport-oriented layout. It is presentation metadata only and does not change BLE protocol behavior.

Supported control roles:

| Role | Control type | Purpose |
|---|---|---|
| `hero-metric` | display | Main training metric |
| `duration-metric` | display | Runtime in seconds, formatted as mm:ss |
| `metric` | display | Secondary statistics |
| `mode` | button | Training preset command |
| `primary-action` | button | One prominent page action |
| `utility` | button / display | Folded device tools and status |

The template is intentionally built from WXML/WXSS rather than native button, switch, picker, or slider appearance. It uses a compact connection row, one focal metric panel, secondary statistic tiles, two-column mode cards, and a folded device-tools section.

The runtime continues to own all GATT connection state, command compilation, Notify parsing, feedback, and logging. Sport UI tap handlers resolve the original control by ID and call the same page-level command pipeline as standard controls.

For the current jump-rope profile, the main statistics are bound only to the documented 0x03 parameter response. The 0x11 jump-data frame and calorie unit conversion are not guessed when field definitions are incomplete. Mode buttons indicate local write completion as “已发送”; they do not claim that the device started training.
