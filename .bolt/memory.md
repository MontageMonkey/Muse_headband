# Project memory

## Product intent & audience

- Web app connecting to a Muse S Athena neurofeedback headband via Web Bluetooth (BLE), protocol modeled on BrainFlow's Muse Athena docs; live real-time graphical monitoring.
- User priority order for sensor data display: **fNIRS optics first, then EEG, then motion**.
- No database recording — deferred; everything local in the browser.
- Audience: single technical owner using their own headband; dashboard-style UI.
- Metrics layer implemented: heart rate, SpO2 estimate, breathing rate, HbO/HbR oxygenation (left/right), band powers, combined focus trend (active-thinking oriented, not meditation).
- Focus score: **fNIRS-weighted (70% oxygenation / 30% EEG)** with motion gating — movement/blinks/talk freeze the EEG component (amber "frozen" state) while fNIRS keeps running.

## Brand personality & voice

- Technical, precise, instrument-like; dark "oscilloscope" aesthetic.
- Plain, functional copy; clear actionable errors (Bluetooth unsupported, device lost, "is the headband on?" prompts).
- Metrics honestly labeled as estimates; show "unavailable"/"weak signal" states instead of bogus numbers.
- Personal branding: user supplies own assets (brain logo SVG, Muse logo PNG) as public Supabase storage URLs.

## Visual design & UX direction

- Dark oscilloscope-style canvas charts (~60fps); canvas over SVG; per-lane auto-scaling on EEG.
- Dashboard layout: six metric cards at top → fNIRS optics panel (64 Hz) → EEG lanes TP9/AF7/AF8/TP10 + AUX (256 Hz, µV) → motion panel (52 Hz).
- Two-minute focus trend panel; band-power bars (~1 Hz); left/right HbO/HbR panel; time-window slider (4–12 s), Pause/Resume, prominent Connect/Disconnect.
- Header battery chip (raw/512); packet counters incl. malformed.
- **Signal dots (chosen design)**: 7 position dots — 5 EEG (left ear, left forehead, center, right forehead, right ear) + 2 optics (left/right). States: green (good), amber (poor fit/noisy), red (no contact); pulsing only while streaming. Motion and battery keep pills. Plain-language summary line names the failing position.
- **Brain logo — live fNIRS coloring (revised direction)**:
  - Bug found: app was showing the original fallback SVG artwork (permanent blue/red fills) — the remote mask approach failed in browser. Replace with an in-app recolorable version of the artwork; keep shape/details, strip fixed fills.
  - Each hemisphere colored by its **live HbO value** (left/left, right/right) — explicitly NOT the focus score. Update once per metrics cycle only, never per render.
  - Logo and oxygenation panel must share one scale so colors visually agree.
  - Soft continuous gradient across the center with intermediate blend steps — no hard left/right seam (user feedback: wanted softer transition).
  - Palette: deep blue (low) → indigo midpoint → saturated red (high); stable session-relative range (recent-movement based, safety limits) so short spikes don't dominate; gentle animation between readings instead of snapping.
  - Small legend (blue → indigo → red meaning); gentle breathing glow retained around brain. Keep full 5x (~200 px) size in header and welcome screen.
- **Connect button**: circular indigo with white Muse logo PNG; spinning ring while connecting; disabled when Web Bluetooth unsupported.
- **Focus Wave plot** (planned): momentum-style chart — sigmoid easing, min segment duration 6 s (named constant), blending on direction change; driven by fNIRS-weighted focus score.
- Browser-support note (Chrome/Edge desktop & Android; no iOS Safari). Follow `.bolt/prompt` stack constraints — not restated.
- Heavy math on a 1-second background tick so raw charts keep full frame rate.

## Decisions, constraints & rationale

- Vite + React SPA; all BLE client-side; filter on advertised service FE8D.
- Preset **p1041 confirmed** (8 EEG + 16 optical channels). Startup mirrors BrainFlow: "v6" mode, status request, stop stream "h", preset select, status confirm; send "h" on disconnect/page exit.
- Control characteristic `273e0001-...` (length byte + trailing newline commands); data characteristics `273e0013`/`273e0014`, binary parser ported from BrainFlow C++:
  - 14-byte header; sub-packets with 2-byte tags, 5-byte headers; multiple packets per notification.
  - EEG 0x11/0x12 @256 Hz: bit-packed 14-bit, µV = (raw − 8192) × 1450/16383.
  - Optics 0x34/0x35/0x36 @64 Hz: 20-bit values. Motion 0x47: 3-axis accel+gyro @52 Hz. Battery 0x88/0x98: raw/512. Skip DRL/REF 0x53 (center dot plan may need it decoded); unknown packets logged and skipped.
  - Timestamps: space samples evenly across packet arrival.
- Metrics engine (1 Hz cadence): Welch band powers (Athena bands 2–45 Hz); heart rate from optics 0.7–3.5 Hz peaks + spectral cross-check; SpO2 ratio-of-ratios (≈110 − 25×R, labeled estimate); fNIRS modified Beer-Lambert → HbO/HbR vs ~20 s post-start baseline; breathing 0.1–0.6 Hz spectral peak (hidden when unclear); focus = beta/(theta+alpha) log-scaled, combined 70/30, MAD artifact clipping, motion gating.
- Per-dot signal-quality checks (planned), 1-second cycle, named threshold constants: flatline/railed/noise per EEG position; center dot needs 0x53 decoding (fallback: mirror overall EEG verdict, never fake green); optics dots via light-return strength + heartbeat wobble.
- No data stored; all computation local in browser.

## Open questions & assumptions

- Will the 0x53 reference-electrode stream yield a usable center-dot signal, or fall back to mirroring EEG state?
- Metrics untested with real hardware — validate BPM, SpO2, HbO/HbR, breathing, focus tracking.
- Signal-quality thresholds and motion-gating thresholds likely need live tuning.
- Focus 70/30 weighting is a starting split; adjustable. Focus Wave behavior (sigmoid steepness, blending, 6 s minimum) unvalidated.
- Live logo coloring unimplemented: recolorable artwork approach, shared-scale agreement with HbO panel, and gradient blend smoothness all awaiting implementation and user feedback.
- 64 Hz fNIRS chart readability, auto-scaling, 20 s baseline wait — awaiting feedback.
- Supabase recording deferred; schema undefined (future credentials in secure storage, never here). Public Supabase storage URLs only for static logo assets.