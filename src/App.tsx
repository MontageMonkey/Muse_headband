import { useMemo, useState } from 'react';
import {
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  CheckCircle2,
  Download,
  Pause,
  Play,
  Radio,
  Square,
  TriangleAlert,
  XCircle,
} from 'lucide-react';
import { GroupedTraceChart, MotionChart, MultiTraceChart } from '@/components/Charts';
import {
  BandPowerBars,
  FocusTrendChart,
  MetricCard,
  OxygenationBars,
  TrendArrow,
} from '@/components/Metrics';
import { useMuse } from '@/hooks/useMuse';
import { BrainLogo, ConnectButton } from '@/components/Brand';
import { EASE_IN_SECONDS, MIN_SEGMENT_SECONDS } from '@/lib/muse/focusWave';
import { downloadCsv, timestampTag, type StreamKind } from '@/lib/muse/sessionRecorder';
import { OPTICS_DISPLAY_GAIN } from '@/lib/muse/buffers';
import {
  EEG_CHANNEL_LABELS_8,
  OPTICS_GROUPS_16,
  PRESETS,
  type PresetId,
} from '@/lib/muse/types';

const EEG_COLORS = ['#38bdf8', '#4ade80', '#fbbf24', '#f472b6', '#a78bfa', '#fb923c', '#34d399', '#f87171'];
// Per-group trace colors: red 660, 730, 850, ambient reference.
const GROUP_TRACE_COLORS = { red: '#f87171', nm730: '#38bdf8', nm850: '#4ade80', ambient: '#64748b' };
const STREAM_LABELS: Record<StreamKind, string> = { eeg: 'EEG', optics: 'Optical', motion: 'Motion' };

function BatteryIcon({ percent }: { percent: number | null }) {
  if (percent === null) return <BatteryFull className="h-4 w-4 text-slate-500" />;
  if (percent < 20) return <BatteryLow className="h-4 w-4 text-red-400" />;
  if (percent < 50) return <BatteryMedium className="h-4 w-4 text-amber-400" />;
  return <BatteryCharging className="h-4 w-4 text-emerald-400" />;
}

function SensorPill({ label, live }: { label: string; live: boolean }) {
  return (
    <div
      className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
        live
          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
          : 'border-slate-700 bg-slate-800/60 text-slate-400'
      }`}
    >
      {live ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
      {label}
      <span
        className={`h-1.5 w-1.5 rounded-full ${live ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'}`}
      />
    </div>
  );
}

const QUALITY_DOT_STYLES: Record<string, string> = {
  good: 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]',
  poor: 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.8)]',
  'no-signal': 'bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.8)]',
  none: 'bg-slate-600',
};

const QUALITY_DOT_LABELS: Record<string, string> = {
  good: 'good signal',
  poor: 'poor fit / noisy',
  'no-signal': 'no signal',
  none: 'waiting',
};

function QualityDot({
  position,
  quality,
  streaming,
}: {
  position: string;
  quality: { state: string } | null;
  streaming: boolean;
}) {
  const state = quality?.state ?? 'none';
  return (
    <div className="flex flex-col items-center gap-1" title={`${position}: ${QUALITY_DOT_LABELS[state]}`}>
      <span
        className={`h-3.5 w-3.5 rounded-full ${QUALITY_DOT_STYLES[state]} ${
          streaming && state !== 'none' ? 'animate-pulse' : ''
        }`}
      />
      <span className="text-[10px] leading-none text-slate-500">{position}</span>
    </div>
  );
}

function RawDataExport({
  recorder,
  counts,
  connected,
  streaming,
}: {
  recorder: import('@/lib/muse/sessionRecorder').SessionRecorder;
  counts: Record<StreamKind, number>;
  connected: boolean;
  streaming: boolean;
}) {
  const [selected, setSelected] = useState<Record<StreamKind, boolean>>({
    eeg: true,
    optics: true,
    motion: false,
  });

  const anySelected = Object.values(selected).some(Boolean);
  const nothingRecorded = Object.values(counts).every((n) => n === 0);

  const toggle = (kind: StreamKind) => setSelected((prev) => ({ ...prev, [kind]: !prev[kind] }));

  const exportSelected = () => {
    const tag = timestampTag();
    (Object.keys(selected) as StreamKind[]).forEach((kind) => {
      if (!selected[kind]) return;
      const csv = recorder.buildCsv(kind);
      if (csv) downloadCsv(`muse-${kind}-${tag}.csv`, csv);
    });
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
          <Download className="h-4 w-4" /> Raw data export
        </span>
        <div className="flex flex-wrap items-center gap-3">
          {(Object.keys(STREAM_LABELS) as StreamKind[]).map((kind) => (
            <label key={kind} className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={selected[kind]}
                onChange={() => toggle(kind)}
                className="h-3.5 w-3.5 accent-sky-500"
              />
              {STREAM_LABELS[kind]}
              <span className="tabular-nums text-slate-500">({counts[kind].toLocaleString()})</span>
            </label>
          ))}
        </div>
        <span className="text-xs text-slate-500">
          {streaming
            ? 'Recording while the stream runs — samples since the stream started.'
            : connected
              ? 'Start the stream to begin recording a new session.'
              : 'Connect and stream to record a session.'}
        </span>
        <button
          onClick={exportSelected}
          disabled={!anySelected || nothingRecorded}
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-500"
        >
          <Download className="h-4 w-4" /> Export CSV
        </button>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        Exports one timestamped CSV per selected stream (EEG 256 Hz, optical 64 Hz, motion 52 Hz) with
        raw, unprocessed values — no ambient subtraction, filtering, or gain applied.
      </p>
    </section>
  );
}

export default function App() {
  const muse = useMuse();
  const [windowSeconds, setWindowSeconds] = useState(8);

  const connected = muse.state === 'connected' || muse.state === 'streaming';
  const busy = muse.state === 'connecting' || muse.state === 'configuring';

  const eegSeries = useMemo(
    () =>
      muse.eegBuffer
        ? Array.from({ length: muse.eegBuffer.nChannels }, (_, i) => ({
            buffer: muse.eegBuffer!,
            channel: i,
            color: EEG_COLORS[i % EEG_COLORS.length],
            label: EEG_CHANNEL_LABELS_8[i] ?? `CH${i + 1}`,
          }))
        : [],
    [muse.eegBuffer]
  );

  const calItems = [
    { label: 'EEG', live: muse.calibration.eegLive },
    { label: 'Optics (fNIRS)', live: muse.calibration.opticsLive },
    { label: 'Motion', live: muse.calibration.motionLive },
    { label: 'Battery', live: muse.calibration.batterySeen },
  ];

  const eq = muse.metrics.eegQuality;
  const eegDots: Array<{ position: string; quality: { state: string } | null }> = [
    { position: 'L ear', quality: eq[0] },
    { position: 'L forehead', quality: eq[1] },
    { position: 'Center', quality: eq[2] },
    { position: 'R forehead', quality: eq[3] },
    { position: 'R ear', quality: eq[4] },
  ];
  const opticsQ = muse.metrics.opticsQuality;
  const opticsDots: Array<{ position: string; quality: { state: string } | null }> = [
    { position: 'L optics', quality: opticsQ.left },
    { position: 'R optics', quality: opticsQ.right },
  ];
  const allDots = [...eegDots, ...opticsDots];
  const failing = allDots.filter(
    (d) => d.quality?.state === 'no-signal' || d.quality?.state === 'poor'
  );
  const qualitySummary = failing.length
    ? failing
        .map((d) => `${d.position} — ${d.quality?.state === 'no-signal' ? 'no signal, check contact' : 'poor fit or noisy'}`)
        .join(' · ')
    : allDots.every((d) => d.quality?.state === 'good')
      ? 'All sensors reading well'
      : 'Waiting for signal quality assessment…';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Header — 5x brain logo banner */}
      <header className="border-b border-slate-800 bg-slate-900/60 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-6 px-4 py-3 sm:px-6">
          <BrainLogo
            leftLevel={muse.metrics.oxygenation?.left.hbo ?? null}
            rightLevel={muse.metrics.oxygenation?.right.hbo ?? null}
            colorRange={muse.metrics.oxygenationColorRange}
            sizePx={200}
          />
          <div className="min-w-[12rem]">
            <h1 className="text-2xl font-semibold leading-tight">Muse S Athena</h1>
            <p className="mt-1 text-sm text-slate-400">Live neurofeedback monitor</p>
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/60 px-2.5 py-1.5 text-xs">
              <BatteryIcon percent={muse.battery} />
              <span className="font-medium tabular-nums">
                {muse.battery === null ? '—' : `${Math.round(muse.battery)}%`}
              </span>
            </div>

            {connected ? (
              <>
                <button
                  onClick={() => muse.setDisplayPaused(!muse.displayPaused)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-medium hover:bg-slate-700"
                >
                  {muse.displayPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                  {muse.displayPaused ? 'Resume' : 'Pause'}
                </button>
                {muse.state === 'streaming' ? (
                  <button
                    onClick={() => void muse.stopStream()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-600/50 bg-amber-500/10 px-3 py-1.5 text-sm font-medium text-amber-300 hover:bg-amber-500/20"
                  >
                    <Square className="h-4 w-4" /> Stop stream
                  </button>
                ) : (
                  <button
                    onClick={() => void muse.startStream()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500"
                  >
                    <Radio className="h-4 w-4" /> Start stream
                  </button>
                )}
                <button
                  onClick={() => void muse.disconnect()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-medium hover:bg-slate-700"
                >
                  Disconnect
                </button>
              </>
            ) : (
              <ConnectButton
                onClick={() => void muse.connect()}
                disabled={!navigator.bluetooth}
                connecting={busy}
                size="sm"
              />
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-4 px-4 py-4 sm:px-6">
        {muse.error && (
          <div className="flex items-start gap-2 rounded-lg border border-red-800/60 bg-red-950/50 px-4 py-3 text-sm text-red-200">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <span>{muse.error}</span>
          </div>
        )}

        {!navigator.bluetooth && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-800/60 bg-amber-950/40 px-4 py-3 text-sm text-amber-200">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              This browser does not support Web Bluetooth. Use Chrome or Edge on Windows, macOS,
              Linux or Android. iPhone and iPad (Safari) cannot connect.
            </span>
          </div>
        )}

        {!connected ? (
          <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-6">
            <div className="mx-auto max-w-xl space-y-5 text-center">
              <div className="flex justify-center pb-2">
                <BrainLogo
                  leftLevel={muse.metrics.oxygenation?.left.hbo ?? null}
                  rightLevel={muse.metrics.oxygenation?.right.hbo ?? null}
                  colorRange={muse.metrics.oxygenationColorRange}
                  sizePx={200}
                />
              </div>
              <p className="text-xs text-slate-500">
                The brain glows with your live oxygenation — left and right halves separately:
                red high, blue low, indigo neutral.
              </p>
              <div className="flex justify-center pb-4">
                <ConnectButton
                  onClick={() => void muse.connect()}
                  disabled={!navigator.bluetooth}
                  connecting={busy}
                  size="lg"
                />
              </div>
              <div>
                <h2 className="text-lg font-semibold">Connect your Muse S Athena</h2>
                <p className="mt-1 text-sm text-slate-400">
                  Put the headband on, click “Connect headband”, and pick your Muse from the browser
                  device list. The app configures it automatically and starts live data.
                </p>
              </div>
              <div className="space-y-2 text-left">
                <label className="text-sm font-medium text-slate-300">Data preset</label>
                <select
                  value={muse.preset}
                  onChange={(e) => muse.setPreset(e.target.value as PresetId)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none"
                >
                  {PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} — {p.description}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-slate-500">
                  The preset decides how many EEG and optical channels the headband sends. “Full”
                  gives you everything at once; its LED is brighter.
                </p>
              </div>
              <ul className="space-y-1 text-left text-xs text-slate-500">
                <li>• Chrome or Edge on desktop or Android (no iPhone/iPad support)</li>
                <li>• The browser will show a pairing prompt — choose your Muse device</li>
                <li>• Data never leaves your computer; nothing is recorded yet</li>
              </ul>
            </div>
          </section>
        ) : (
          <>
            {/* Calibration / sensor check */}
            <section className="rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-3">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Sensor check
                </span>
                <div className="flex items-end gap-4">
                  {eegDots.map((d) => (
                    <QualityDot key={d.position} position={d.position} quality={d.quality} streaming={muse.state === 'streaming'} />
                  ))}
                  <div className="mx-1 h-8 w-px bg-slate-700" />
                  {opticsDots.map((d) => (
                    <QualityDot key={d.position} position={d.position} quality={d.quality} streaming={muse.state === 'streaming'} />
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {calItems.map((item) => (
                    <SensorPill key={item.label} label={item.label} live={item.live} />
                  ))}
                </div>
                <span className="ml-auto flex items-center gap-1.5 text-xs text-slate-400">
                  {muse.state === 'streaming' ? (
                    <>
                      <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
                      Streaming · {muse.deviceName}
                    </>
                  ) : (
                    <>Idle · {muse.deviceName} — press “Start stream”</>
                  )}
                </span>
              </div>
              <p
                className={`mt-2 text-xs ${failing.length ? 'text-amber-300' : 'text-slate-500'}`}
              >
                {qualitySummary}
              </p>
            </section>

            {/* Interpreted metrics */}
            <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <MetricCard
                label="Heart rate"
                value={muse.metrics.pulse?.bpmPeak ? Math.round(muse.metrics.pulse.bpmPeak).toString() : '—'}
                unit="bpm"
                sub={
                  muse.metrics.pulse
                    ? muse.metrics.pulse.quality === 'good'
                      ? 'good signal'
                      : muse.metrics.pulse.quality === 'fair'
                        ? 'fair signal'
                        : 'weak signal'
                    : 'waiting…'
                }
                tone={
                  muse.metrics.pulse?.quality === 'good'
                    ? 'good'
                    : muse.metrics.pulse?.quality === 'fair'
                      ? 'default'
                      : 'muted'
                }
              />
              <MetricCard
                label="SpO2 (est.)"
                value={muse.metrics.spo2 !== null ? muse.metrics.spo2.toFixed(0) : '—'}
                unit="%"
                sub="uncalibrated"
                tone={muse.metrics.spo2 !== null ? 'default' : 'muted'}
              />
              <MetricCard
                label="Breathing"
                value={
                  muse.metrics.breathing?.breathsPerMinute
                    ? Math.round(muse.metrics.breathing.breathsPerMinute).toString()
                    : '—'
                }
                unit="br/min"
                sub={muse.metrics.breathing?.valid ? 'from pulse' : 'needs longer / stiller signal'}
                tone={muse.metrics.breathing?.valid ? 'default' : 'muted'}
              />
              <MetricCard
                label="fNIRS effort"
                value={
                  muse.metrics.focus?.fnirsEffort !== null && muse.metrics.focus?.fnirsEffort !== undefined
                    ? muse.metrics.focus.fnirsEffort >= 0
                      ? `+${muse.metrics.focus.fnirsEffort.toFixed(3)}`
                      : muse.metrics.focus.fnirsEffort.toFixed(3)
                    : '—'
                }
                sub="HbO shift, prefrontal"
                tone={muse.metrics.focus?.fnirsEffort !== null ? 'good' : 'muted'}
              />
              <MetricCard
                label="EEG focus"
                value={
                  muse.metrics.focus?.eegFocus !== null && muse.metrics.focus?.eegFocus !== undefined
                    ? muse.metrics.focus.eegFocus.toFixed(2)
                    : muse.metrics.focus?.motionGate
                      ? 'frozen'
                      : '—'
                }
                sub={muse.metrics.focus?.motionGate ? 'motion noise — gated' : 'β / (θ+α), log'}
                tone={muse.metrics.focus?.motionGate ? 'warn' : 'default'}
              />
              <MetricCard
                label="Focus trend"
                value={
                  muse.metrics.focus?.combined !== null && muse.metrics.focus?.combined !== undefined
                    ? muse.metrics.focus.combined.toFixed(2)
                    : '—'
                }
                sub={
                  muse.metrics.focus ? (
                    <TrendArrow trend={muse.metrics.focus.combinedTrend} />
                  ) : (
                    'collecting…'
                  )
                }
                tone={muse.metrics.focus?.combined !== null ? 'good' : 'muted'}
              />
            </section>

            {/* Focus trend + band powers */}
            <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="rounded-xl border border-slate-800 bg-slate-900/50">
                <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-2.5">
                  <span className="text-sm font-semibold">Focus trend</span>
                  <span className="text-xs text-slate-500">fNIRS-weighted · last 2 min · higher = more active focus</span>
                </div>
                <div className="h-44 p-2">
                  <FocusTrendChart history={muse.metrics.focusHistory} />
                </div>
                <p className="px-4 pb-3 text-xs text-slate-500">
                  Built from prefrontal oxygenation (70%) and EEG beta/(theta+alpha) (30%). EEG part
                  freezes automatically during movement, blinks or talking so spikes don't drag the
                  score around.
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/50">
                <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-2.5">
                  <span className="text-sm font-semibold">Brainwaves</span>
                  <span className="text-xs text-slate-500">relative band power · updated each second</span>
                </div>
                <div className="h-44 overflow-auto px-4 py-3">
                  {muse.metrics.bandPowers ? (
                    <BandPowerBars bands={muse.metrics.bandPowers} />
                  ) : (
                    <p className="text-xs text-slate-500">Collecting EEG… (needs ~2 s of data)</p>
                  )}
                </div>
              </div>
            </section>

            {/* Focus Wave — momentum-smoothed focus */}
            <section className="rounded-xl border border-slate-800 bg-slate-900/50">
              <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-2.5">
                <span className="text-sm font-semibold">Focus Wave</span>
                <span className="text-xs text-slate-500">
                  momentum curve · rises on positive focus, falls on negative · smooth S-curves
                </span>
              </div>
              <div className="h-44 p-2">
                <FocusTrendChart history={muse.waveHistory} />
              </div>
              <p className="px-4 pb-3 text-xs text-slate-500">
                A smoothed, momentum-style view of the focus score: each rise or fall lasts at
                least {MIN_SEGMENT_SECONDS} seconds, then keeps drifting gently in the same
                direction; new directions ease in over {EASE_IN_SECONDS} seconds so brief mental
                flickers don't zigzag the line.
              </p>
            </section>

            {/* fNIRS oxygenation */}
            <section className="rounded-xl border border-slate-800 bg-slate-900/50">
              <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-2.5">
                <span className="text-sm font-semibold">Blood oxygenation (fNIRS)</span>
                <span className="text-xs text-slate-500">
                  HbO / HbR change vs session start · estimates, not medical values
                </span>
              </div>
              <div className="px-4 py-4">
                <OxygenationBars
                  oxygenation={muse.metrics.oxygenation}
                  colorRange={muse.metrics.oxygenationColorRange}
                />
              </div>
            </section>

            {/* fNIRS optics — priority: one ambient-corrected chart per sensor group */}
            <section className="rounded-xl border border-slate-800 bg-slate-900/50">
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-4 py-2.5">
                <span className="text-sm font-semibold">Optical channels (fNIRS)</span>
                <span className="text-xs text-slate-500">
                  64 Hz · ambient subtracted · {OPTICS_DISPLAY_GAIN}x vertical display gain
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 p-3 lg:grid-cols-2">
                {OPTICS_GROUPS_16.map((group) => {
                  const traceFor = (key: 'red' | 'nm730' | 'nm850' | 'ambient', idx: number) => ({
                    channel: idx,
                    color: GROUP_TRACE_COLORS[key],
                    label: key === 'red' ? 'Red 660' : key === 'nm730' ? '730 nm' : key === 'nm850' ? '850 nm' : 'Ambient',
                  });
                  return (
                    <div key={group.key} className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/60">
                      <div className="flex items-center gap-2 border-b border-slate-800 px-3 py-1.5">
                        <span className="text-xs font-semibold">{group.label}</span>
                        <span className="text-[10px] text-slate-500">
                          {group.shortLabel} · ~{group.pathLengthCm} cm path
                        </span>
                      </div>
                      <div className="h-56">
                        <GroupedTraceChart
                          buffer={muse.correctedOpticsBuffer}
                          channels={[
                            traceFor('nm730', group.nm730),
                            traceFor('nm850', group.nm850),
                            traceFor('red', group.red),
                            traceFor('ambient', group.ambient),
                          ]}
                          windowSeconds={windowSeconds}
                          paused={muse.displayPaused}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="px-4 pb-3 text-xs text-slate-500">
                Each chart shows its position's 660 nm (red), 730 nm and 850 nm lines with that
                position's ambient sensor subtracted; the grey line is the ambient reference
                itself. Wavelengths within each chart share one scale so amplitudes compare
                honestly; the {OPTICS_DISPLAY_GAIN}x gain magnifies the display only — exported raw
                values are unchanged.
              </p>
            </section>

            {/* EEG */}
            <section className="rounded-xl border border-slate-800 bg-slate-900/50">
              <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-2.5">
                <span className="text-sm font-semibold">EEG</span>
                <span className="text-xs text-slate-500">256 Hz · microvolts · auto-scaled lanes</span>
              </div>
              <div className="h-80 p-2">
                <MultiTraceChart
                  buffers={eegSeries}
                  windowSeconds={windowSeconds}
                  paused={muse.displayPaused}
                  units="µV"
                  zeroLine
                />
              </div>
            </section>

            {/* Motion */}
            <section className="rounded-xl border border-slate-800 bg-slate-900/50">
              <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-2.5">
                <span className="text-sm font-semibold">Motion</span>
                <span className="text-xs text-slate-500">52 Hz · accelerometer + gyroscope</span>
              </div>
              <div className="h-44 p-2">
                <MotionChart
                  buffer={muse.motionBuffer}
                  windowSeconds={windowSeconds}
                  paused={muse.displayPaused}
                />
              </div>
            </section>

            {/* Footer controls */}
            <section className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-3">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span>Window</span>
                <input
                  type="range"
                  min={4}
                  max={12}
                  step={1}
                  value={windowSeconds}
                  onChange={(e) => setWindowSeconds(Number(e.target.value))}
                  className="h-1 w-32 accent-sky-500"
                />
                <span className="tabular-nums text-slate-300">{windowSeconds}s</span>
              </div>
              <div className="ml-auto flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-400 tabular-nums">
                <span>EEG packets: {muse.stats.eegPackets.toLocaleString()}</span>
                <span>Optics packets: {muse.stats.opticsPackets.toLocaleString()}</span>
                <span>Motion packets: {muse.stats.motionPackets.toLocaleString()}</span>
                <span
                  className={
                    muse.stats.droppedPackets > 0 ? 'text-amber-400' : ''
                  }
                >
                  Malformed: {muse.stats.droppedPackets.toLocaleString()}
                </span>
              </div>
            </section>

            {/* Raw data export */}
            <RawDataExport
              recorder={muse.recorder}
              counts={muse.recorderCounts}
              connected={connected}
              streaming={muse.state === 'streaming'}
            />
          </>
        )}
      </main>
    </div>
  );
}
