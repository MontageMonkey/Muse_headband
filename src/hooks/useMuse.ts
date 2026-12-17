import { useCallback, useEffect, useRef, useState } from 'react';
import { MuseClient } from '@/lib/muse/museClient';
import { MotionBuffer, CorrectedOpticsBuffer, SampleBuffer, StatsTracker } from '@/lib/muse/buffers';
import {
  OxygenationTracker,
  computeBandPowers,
  computeBreathing,
  computeFocus,
  computePulseMetrics,
  computeSpO2,
} from '@/lib/muse/metrics';
import {
  assessEegChannel,
  assessOpticsSide,
  type EegChannelQuality,
  type OpticsSideQuality,
} from '@/lib/muse/signalQuality';
import { FocusWave } from '@/lib/muse/focusWave';
import { OxygenationColorTracker } from '@/lib/muse/oxygenationColor';
import { SessionRecorder, type StreamKind } from '@/lib/muse/sessionRecorder';
import type {
  BandPowers,
  BreathingMetrics,
  FocusMetrics,
  OxygenationMetrics,
  PulseMetrics,
} from '@/lib/muse/metrics';
import type {
  BatteryReading,
  ConnectionState,
  EegSample,
  MotionSample,
  OpticsSample,
  PresetId,
  RefSample,
  SensorCounts,
} from '@/lib/muse/types';

export interface MetricsSnapshot {
  bandPowers: BandPowers | null;
  pulse: PulseMetrics | null;
  spo2: number | null;
  oxygenation: OxygenationMetrics | null;
  breathing: BreathingMetrics | null;
  focus: FocusMetrics | null;
  focusHistory: Array<{ t: number; value: number }>;
  waveHistory: Array<{ t: number; value: number }>;
  oxygenationColorRange: number;
  // Per-position signal quality. EEG order: TP9, AF7, REF (center), AF8, TP10.
  eegQuality: Array<EegChannelQuality | null>;
  opticsQuality: { left: OpticsSideQuality | null; right: OpticsSideQuality | null };
}

export interface CalibrationStatus {
  eegLive: boolean;
  opticsLive: boolean;
  motionLive: boolean;
  batterySeen: boolean;
}

// Contiguous recent-window extraction from a ring buffer for the metrics pass.
function buildWindowExtractor(
  src: {
    forEachInWindow: (tFrom: number, cb: (t: number, row: Float32Array, i: number) => void) => void;
    nChannels: number;
    length: number;
    newestTime: () => number;
  },
  tFrom: number
) {
  const est = Math.max(16, src.length);
  const times = new Float64Array(est);
  const values: Float64Array[] = Array.from({ length: src.nChannels }, () => new Float64Array(est));
  let n = 0;
  src.forEachInWindow(tFrom, (t, row) => {
    if (n < est) {
      times[n] = t;
      for (let c = 0; c < src.nChannels; c++) values[c][n] = row[c];
      n++;
    }
  });
  return {
    count: n,
    newestTime: n > 0 ? times[n - 1] : 0,
    getChannel: (c: number) => values[c].subarray(0, n),
  };
}

export interface UseMuseResult {
  state: ConnectionState;
  recorder: SessionRecorder;
  recorderCounts: Record<StreamKind, number>;
  recorderActive: boolean;
  startRecording: () => void;
  stopRecording: () => void;
  error: string | null;
  deviceName: string;
  battery: number | null;
  stats: SensorCounts;
  calibration: CalibrationStatus;
  metrics: MetricsSnapshot;
  waveHistory: Array<{ t: number; value: number }>;
  eegBuffer: SampleBuffer | null;
  opticsBuffer: SampleBuffer | null;
  correctedOpticsBuffer: SampleBuffer | null;
  motionBuffer: MotionBuffer | null;
  batteryHistory: BatteryReading[];
  displayPaused: boolean;
  setDisplayPaused: (v: boolean) => void;
  preset: PresetId;
  setPreset: (p: PresetId) => void;
  connect: () => Promise<void>;
  startStream: () => Promise<void>;
  stopStream: () => Promise<void>;
  disconnect: () => Promise<void>;
}

export function useMuse(): UseMuseResult {
  const [state, setState] = useState<ConnectionState>('disconnected');
  const [error, setError] = useState<string | null>(null);
  const [deviceName, setDeviceName] = useState('');
  const [battery, setBattery] = useState<number | null>(null);
  const [stats, setStats] = useState<SensorCounts>({
    eegPackets: 0,
    opticsPackets: 0,
    motionPackets: 0,
    batteryPackets: 0,
    droppedPackets: 0,
    lastPacketTime: null,
  });
  const [calibration, setCalibration] = useState<CalibrationStatus>({
    eegLive: false,
    opticsLive: false,
    motionLive: false,
    batterySeen: false,
  });
  const [batteryHistory, setBatteryHistory] = useState<BatteryReading[]>([]);
  const [metrics, setMetrics] = useState<MetricsSnapshot>({
    bandPowers: null,
    pulse: null,
    spo2: null,
    oxygenation: null,
    breathing: null,
    focus: null,
    focusHistory: [],
    waveHistory: [],
    oxygenationColorRange: 0.00672,
    eegQuality: [],
    opticsQuality: { left: null, right: null },
  });
  const [displayPaused, setDisplayPaused] = useState(false);
  const [preset, setPreset] = useState<PresetId>('p1041');

  const [recorderCounts, setRecorderCounts] = useState<Record<StreamKind, number>>({ eeg: 0, optics: 0, motion: 0 });
  const [recorderActive, setRecorderActive] = useState(false);

  const clientRef = useRef<MuseClient | null>(null);
  const recorderRef = useRef<SessionRecorder>(new SessionRecorder());
  const eegBufferRef = useRef<SampleBuffer | null>(null);
  const refBufferRef = useRef<SampleBuffer | null>(null);
  const opticsBufferRef = useRef<SampleBuffer | null>(null);
  const correctedOpticsBufferRef = useRef<CorrectedOpticsBuffer | null>(null);
  const motionBufferRef = useRef<MotionBuffer | null>(null);
  const statsRef = useRef<StatsTracker>(new StatsTracker());
  const lastEegRef = useRef(0);
  const lastOpticsRef = useRef(0);
  const lastMotionRef = useRef(0);
  const statsTickRef = useRef<number | null>(null);
  const metricsTickRef = useRef<number | null>(null);
  const oxygenationTrackerRef = useRef<OxygenationTracker>(new OxygenationTracker());
  const oxygenationColorTrackerRef = useRef<OxygenationColorTracker>(new OxygenationColorTracker());
  const hboHistoryRef = useRef<Array<{ t: number; value: number }>>([]);
  const focusHistoryRef = useRef<Array<{ t: number; value: number }>>([]);
  const waveRef = useRef<FocusWave>(new FocusWave());
  const waveHistoryRef = useRef<Array<{ t: number; value: number }>>([]);
  const eegFocusPrevRef = useRef<number | null>(null);
  const presetRef = useRef(preset);
  presetRef.current = preset;

  const ensureStatsTick = useCallback(() => {
    if (statsTickRef.current !== null) return;
    statsTickRef.current = window.setInterval(() => {
      const s = statsRef.current.counts;
      setStats({ ...s });
      const now = Date.now();
      setCalibration({
        eegLive: lastEegRef.current > 0 && now - lastEegRef.current < 1500,
        opticsLive: lastOpticsRef.current > 0 && now - lastOpticsRef.current < 1500,
        motionLive: lastMotionRef.current > 0 && now - lastMotionRef.current < 1500,
        batterySeen: s.batteryPackets > 0,
      });
      try {
        runMetricsTick();
      } catch {
        // metrics are best-effort; raw view must keep working
      }
    }, 1000);
    // runMetricsTick is defined below and stable (no deps)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearStatsTick = useCallback(() => {
    if (statsTickRef.current !== null) {
      window.clearInterval(statsTickRef.current);
      statsTickRef.current = null;
    }
  }, []);

  // Heavy interpreted-metrics pass, ~1 Hz. Raw charts keep their own rAF loop.
  const runMetricsTick = useCallback(() => {
    const optics = opticsBufferRef.current;
    const eeg = eegBufferRef.current;
    const motion = motionBufferRef.current;
    if (!optics || !eeg || !motion) return;

    const OPTICS_FS = 64;
    const EEG_FS = 256;
    const REF_FS = 32;
    const nowSec = Date.now() / 1000;

    // motion sums over the last second (gate signal)
    let motionGSum = 0;
    let motionGyroSum = 0;
    let motionCount = 0;
    motion.forEachInWindow(nowSec - 1, (_t, i) => {
      const ax = motion.accelAt(i, 0), ay = motion.accelAt(i, 1), az = motion.accelAt(i, 2);
      motionGSum += Math.sqrt(ax * ax + ay * ay + az * az) / 1; // |g| ~ 1 when still
      motionGyroSum +=
        Math.abs(motion.gyroAt(i, 0)) + Math.abs(motion.gyroAt(i, 1)) + Math.abs(motion.gyroAt(i, 2));
      motionCount++;
    });
    if (motionCount > 0) {
      motionGSum = Math.abs(motionGSum / motionCount - 1); // deviation from 1 g rest
      motionGyroSum /= motionCount;
    }

    // optics: last 30 s for pulse/spo2/breathing, full history for oxygenation
    const opticsEx30 = buildWindowExtractor(optics, nowSec - 30);
    const opticsChannels30: Float64Array[] = [];
    for (let c = 0; c < optics.nChannels; c++) opticsChannels30.push(opticsEx30.getChannel(c));

    const pulse = computePulseMetrics(opticsChannels30, OPTICS_FS);
    const spo2 = computeSpO2(opticsChannels30, OPTICS_FS);
    const breathing = computeBreathing(opticsChannels30, OPTICS_FS);

    const opticsExAll = buildWindowExtractor(optics, 0);
    const opticsChannelsAll: Float64Array[] = [];
    for (let c = 0; c < optics.nChannels; c++) opticsChannelsAll.push(opticsExAll.getChannel(c));
    const oxygenation = oxygenationTrackerRef.current.compute(opticsChannelsAll, OPTICS_FS);
    const oxygenationColorRange = oxygenation
      ? oxygenationColorTrackerRef.current.update([
          oxygenation.left.hbo,
          oxygenation.right.hbo,
          oxygenation.left.hbr,
          oxygenation.right.hbr,
        ])
      : oxygenationColorTrackerRef.current.update([0]);

    // track frontal-mean HbO history for the effort trend
    if (oxygenation && oxygenation.left.valid && oxygenation.right.valid) {
      const value = (oxygenation.left.hbo + oxygenation.right.hbo) / 2;
      hboHistoryRef.current.push({ t: nowSec, value });
      if (hboHistoryRef.current.length > 600) hboHistoryRef.current = hboHistoryRef.current.slice(-600);
    }

    // EEG: last 8 s
    const eegEx = buildWindowExtractor(eeg, nowSec - 8);
    const eegChannels: Float64Array[] = [];
    for (let c = 0; c < eeg.nChannels; c++) eegChannels.push(eegEx.getChannel(c));
    const bandPowers = computeBandPowers(eegChannels, EEG_FS);

    // Signal quality per position (BrainFlow-style flatline / railed / noise).
    // EEG channel order: TP9, AF7, AF8, TP10, AUX1..4. Dots map onto TP9 (left ear),
    // AF7 (left forehead), REF center, AF8 (right forehead), TP10 (right ear).
    const eegQuality = [
      assessEegChannel(eegChannels[0], EEG_FS),
      assessEegChannel(eegChannels[1], EEG_FS),
      null, // center: filled from the reference stream below
      assessEegChannel(eegChannels[2], EEG_FS),
      assessEegChannel(eegChannels[3], EEG_FS),
    ];
    const ref = refBufferRef.current;
    if (ref) {
      const refEx = buildWindowExtractor(ref, nowSec - 8);
      // two ref channels (DRL + REF); REF electrode is the second
      const refCh = refEx.getChannel(1);
      const centerQ = assessEegChannel(refCh, REF_FS);
      // fall back to the DRL channel if the REF one is dead
      eegQuality[2] = centerQ ?? assessEegChannel(refEx.getChannel(0), REF_FS);
    }

    // Optics sides: 16 channels alternate R/IR per site — sites 0..7. Which half of the
    // head a site belongs to is not labeled by the firmware; assume first half left,
    // second half right, matching the oxygenation split.
    const opticsQualityLeft = assessOpticsSide(opticsChannels30, [0, 1, 2, 3, 4, 5, 6, 7], OPTICS_FS);
    const opticsQualityRight = assessOpticsSide(opticsChannels30, [8, 9, 10, 11, 12, 13, 14, 15], OPTICS_FS);

    // EEG focus trend vs previous tick
    let eegTrend: 'rising' | 'falling' | 'steady' = 'steady';
    const focus = computeFocus(
      oxygenation,
      hboHistoryRef.current,
      bandPowers,
      motionGSum * 1.0, // small deviation threshold inside computeFocus
      motionGyroSum,
      nowSec
    );
    if (focus.eegFocus !== null) {
      const prev = eegFocusPrevRef.current;
      if (prev !== null) {
        const d = focus.eegFocus - prev;
        eegTrend = d > 0.08 ? 'rising' : d < -0.08 ? 'falling' : 'steady';
      }
      eegFocusPrevRef.current = focus.eegFocus;
    }
    focus.eegTrend = eegTrend;
    if (focus.fnirsEffort === null && eegTrend !== 'steady') focus.combinedTrend = eegTrend;

    if (focus.combined !== null) {
      focusHistoryRef.current.push({ t: nowSec, value: focus.combined });
      if (focusHistoryRef.current.length > 600) focusHistoryRef.current = focusHistoryRef.current.slice(-600);
      // momentum wave: sigmoid-eased segments, min 6 s per rise/fall
      waveRef.current.update(focus.combined, nowSec);
      waveHistoryRef.current.push({ t: nowSec, value: waveRef.current.current });
      if (waveHistoryRef.current.length > 600) waveHistoryRef.current = waveHistoryRef.current.slice(-600);
    }

    setMetrics({
      bandPowers,
      pulse,
      spo2,
      oxygenation,
      breathing,
      focus,
      focusHistory: [...focusHistoryRef.current],
      waveHistory: [...waveHistoryRef.current],
      oxygenationColorRange,
      eegQuality,
      opticsQuality: { left: opticsQualityLeft, right: opticsQualityRight },
    });
  }, []);

  const clearMetricsTick = useCallback(() => {
    if (metricsTickRef.current !== null) {
      window.clearInterval(metricsTickRef.current);
      metricsTickRef.current = null;
    }
  }, []);

  const handleEeg = useCallback((sample: EegSample) => {
    eegBufferRef.current?.push(sample);
    recorderRef.current.recordEeg(sample);
    statsRef.current.noteEeg();
    lastEegRef.current = Date.now();
  }, []);

  const handleOptics = useCallback((sample: OpticsSample) => {
    opticsBufferRef.current?.push(sample);
    correctedOpticsBufferRef.current?.push(sample);
    recorderRef.current.recordOptics(sample);
    statsRef.current.noteOptics();
    lastOpticsRef.current = Date.now();
  }, []);

  const handleRef = useCallback((sample: RefSample) => {
    refBufferRef.current?.push(sample);
  }, []);

  const handleMotion = useCallback((sample: MotionSample) => {
    motionBufferRef.current?.push(sample);
    recorderRef.current.recordMotion(sample);
    statsRef.current.noteMotion();
    lastMotionRef.current = Date.now();
  }, []);

  const handleBattery = useCallback((percent: number) => {
    setBattery(percent);
    statsRef.current.noteBattery();
    setBatteryHistory((prev) => {
      const next = [...prev, { t: Date.now() / 1000, percent }];
      return next.length > 200 ? next.slice(-200) : next;
    });
  }, []);

  const handleDropped = useCallback(() => {
    statsRef.current.noteDropped();
  }, []);

  const handleDisconnect = useCallback(() => {
    clearStatsTick();
    clearMetricsTick();
    setState('disconnected');
    setError('The headband disconnected. It may have gone to sleep or moved out of range.');
  }, [clearStatsTick, clearMetricsTick]);

  const connect = useCallback(async () => {
    setError(null);
    setState('connecting');
    try {
      const client = new MuseClient();
      client.setCallbacks({
        onEeg: handleEeg,
        onOptics: handleOptics,
        onMotion: handleMotion,
        onBattery: handleBattery,
        onRef: handleRef,
        onDroppedPacket: handleDropped,
        onDisconnect: handleDisconnect,
      });
      setState('configuring');
      await client.connect(presetRef.current);
      clientRef.current = client;
      setDeviceName(client.deviceName);
      eegBufferRef.current = new SampleBuffer(8, 256 * 12);
      refBufferRef.current = new SampleBuffer(2, 32 * 12);
      opticsBufferRef.current = new SampleBuffer(16, 64 * 12);
      correctedOpticsBufferRef.current = new CorrectedOpticsBuffer(64 * 12);
      motionBufferRef.current = new MotionBuffer(52 * 12);
      statsRef.current = new StatsTracker();
      oxygenationTrackerRef.current.reset();
      oxygenationColorTrackerRef.current.reset();
      hboHistoryRef.current = [];
      focusHistoryRef.current = [];
      waveHistoryRef.current = [];
      waveRef.current.reset();
      eegFocusPrevRef.current = null;
      setMetrics({
        bandPowers: null,
        pulse: null,
        spo2: null,
        oxygenation: null,
        breathing: null,
        focus: null,
        focusHistory: [],
        waveHistory: [],
        oxygenationColorRange: 0.00672,
        eegQuality: [],
        opticsQuality: { left: null, right: null },
      });
      setBattery(null);
      setBatteryHistory([]);
      lastEegRef.current = 0;
      lastOpticsRef.current = 0;
      lastMotionRef.current = 0;
      recorderRef.current.clear();
      setRecorderActive(false);
      setRecorderCounts({ eeg: 0, optics: 0, motion: 0 });
      setState('connected');
    } catch (e) {
      clientRef.current = null;
      setState('disconnected');
      setError(e instanceof Error ? e.message : 'Connection failed.');
    }
  }, [handleEeg, handleOptics, handleRef, handleMotion, handleBattery, handleDropped, handleDisconnect]);

  const startStream = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    try {
      setError(null);
      await client.startStream();
      // Recording follows the stream: a session is whatever arrives while streaming.
      recorderRef.current.start();
      setRecorderActive(true);
      ensureStatsTick();
      if (metricsTickRef.current === null) {
        metricsTickRef.current = window.setInterval(() => runMetricsTick(), 1000);
      }
      setState('streaming');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to start streaming.');
    }
    // runMetricsTick is stable (no deps) — safe to omit from the dependency list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ensureStatsTick]);

  const stopStream = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    try {
      await client.stopStream();
    } catch {
      // stop is best effort
    }
    recorderRef.current.stop();
    setRecorderActive(false);
    setRecorderCounts(recorderRef.current.counts());
    clearStatsTick();
    clearMetricsTick();
    setState('connected');
  }, [clearStatsTick, clearMetricsTick]);

  const disconnect = useCallback(async () => {
    const client = clientRef.current;
    if (client) {
      await client.disconnect();
    }
    clientRef.current = null;
    clearStatsTick();
    clearMetricsTick();
    setState('disconnected');
    setError(null);
  }, [clearStatsTick, clearMetricsTick]);

  // Clean stop when the tab closes.
  useEffect(() => {
    const onUnload = () => {
      const c = clientRef.current;
      if (c?.connected) {
        try {
          void c.stopStream();
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('pagehide', onUnload);
    return () => window.removeEventListener('pagehide', onUnload);
  }, []);

  useEffect(() => clearStatsTick, [clearStatsTick]);
  useEffect(() => clearMetricsTick, [clearMetricsTick]);

  const startRecording = useCallback(() => {
    recorderRef.current.start();
    setRecorderActive(true);
  }, []);

  const stopRecording = useCallback(() => {
    recorderRef.current.stop();
    setRecorderActive(false);
    setRecorderCounts(recorderRef.current.counts());
  }, []);

  // Keep the visible sample counts fresh at ~1 Hz while recording.
  useEffect(() => {
    if (!recorderActive) return;
    const id = window.setInterval(() => setRecorderCounts(recorderRef.current.counts()), 1000);
    return () => window.clearInterval(id);
  }, [recorderActive]);

  return {
    state,
    error,
    deviceName,
    battery,
    stats,
    recorder: recorderRef.current,
    recorderCounts,
    recorderActive,
    startRecording,
    stopRecording,
    calibration,
    eegBuffer: eegBufferRef.current,
    opticsBuffer: opticsBufferRef.current,
    correctedOpticsBuffer: correctedOpticsBufferRef.current?.buffer ?? null,
    motionBuffer: motionBufferRef.current,
    batteryHistory,
    metrics,
    waveHistory: metrics.waveHistory,
    displayPaused,
    setDisplayPaused,
    preset,
    setPreset,
    connect,
    startStream,
    stopStream,
    disconnect,
  };
}
