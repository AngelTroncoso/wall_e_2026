import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Award,
  BarChart3,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Compass,
  Copy,
  DoorClosed,
  DoorOpen,
  Download,
  ExternalLink,
  FastForward,
  Flame,
  FolderOpen,
  Hand,
  Headphones,
  Home,
  Image,
  Layers,
  Lightbulb,
  Moon,
  Mountain,
  Navigation,
  Pause,
  Play,
  Radio,
  Rocket,
  RotateCcw,
  ShieldCheck,
  SkipForward,
  Sliders,
  Sparkles,
  Sun,
  Upload,
  Volume2,
  VolumeX,
  WifiOff,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import {
  AudioListeningMode,
  describeAcousticMedium,
  wallyAudio,
} from './audio/wallyAudio';
import {
  CameraPreset,
  SceneLayers,
  WallyScene3D,
} from './components/WallyScene3D';
import { AngelSpaceLogo } from './components/AngelSpaceLogo';
import { RemoteControllerView } from './components/RemoteControllerView';
import {
  RemoteCommand,
  RemoteStateSnapshot,
  useWallyRemote,
} from './hooks/useWallyRemote';
import {
  CapturedPhoto,
  ChallengeEvaluation,
  DEFAULT_ACCELERATIONS,
  DEFAULT_MISSION_CONFIG,
  DangerLevel,
  DelayedActionKind,
  HILTelemetryFrame,
  Mission,
  MissionChallengeId,
  MissionConfig,
  MissionJSON,
  MissionProfileId,
  NASA_MISSION_PROFILES,
  PLANET_NAMES,
  SRMEngine,
  SelfTestResult,
  SensorMode,
  SpectrometerResult,
  StepTelemetryPoint,
  Vec3,
  WeatherCondition,
  buildSrmTrajectory,
  buildTransferTrajectory,
  landingDeltaV,
  parseMissionConfig,
  runSelfVerificationTests,
  terrainHeightAt,
} from './engine/wallyEngine';

type LeftTab = 'controls' | 'lab' | 'mission' | 'academy';
type ChartChannelMode = 'energy_slam' | 'power_thermal' | 'terra_comms';

const PHASE_LABELS: Record<string, string> = {
  CRUISE: 'CRUISE · Vuelo',
  ORBIT: 'ORBIT · Inserción',
  LAND: 'LAND · Descenso',
  SURFACE_OPS: 'SURFACE_OPS · Exploración',
  TAKEOFF: 'TAKEOFF · Despegue',
};

function getUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const remoteRoom = params.get('remote');
  const room = remoteRoom || params.get('room') || 'wally-lab';
  return {
    isRemoteMode: Boolean(remoteRoom),
    room,
  };
}

export default function App() {
  const { isRemoteMode, room } = useMemo(() => getUrlParams(), []);

  if (isRemoteMode) {
    return <RemoteControllerView room={room} />;
  }

  return <WallyWorldApp room={room} />;
}

function createSurfaceReadyMission(cfg: MissionConfig): Mission {
  const m = Mission.create(cfg);
  // Advance to SURFACE_OPS midpoint so drones are spawned AND steps remain interactive
  const targetStart = Math.min(Math.max(1, Math.floor(cfg.steps * 0.5)), cfg.steps - 1);
  for (let i = 0; i < targetStart; i++) {
    m.advance();
  }
  m.lab.manualControlActive = true;
  // Position WALL-E at the landing apron in front of the deployed spaceship ramp
  const startX = 0;
  const startY = -12.4;
  m.shipPos = [startX, startY, terrainHeightAt(startX, startY, m.destinationPlanet) + 0.03];
  m.lab.rig.headingRad = Math.PI * 0.94;
  m.updateShipPosition();
  return m;
}

function WallyWorldApp({ room }: { room: string }) {
  const [config, setConfig] = useState<MissionConfig>(() => ({ ...DEFAULT_MISSION_CONFIG }));
  const [mission, setMission] = useState<Mission>(() => createSurfaceReadyMission(DEFAULT_MISSION_CONFIG));
  const [tick, setTick] = useState(0);
  const [leftTab, setLeftTab] = useState<LeftTab>('controls');
  const [chartMode, setChartMode] = useState<ChartChannelMode>('energy_slam');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isAnimatingPath, setIsAnimatingPath] = useState(false);
  const [animPathIdx, setAnimPathIdx] = useState(0);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<SelfTestResult[] | null>(null);
  const [photos, setPhotos] = useState<CapturedPhoto[]>([]);
  const [copiedRemote, setCopiedRemote] = useState(false);
  const [libsView, setLibsView] = useState<'ship' | 'cart'>('ship');
  const [worldMenuOpen, setWorldMenuOpen] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [audioVolume, setAudioVolume] = useState(0.55);
  const [listeningMode, setListeningMode] = useState<AudioListeningMode>(() =>
    wallyAudio.getListeningMode()
  );
  const [postcardModal, setPostcardModal] = useState<{
    photo: CapturedPhoto;
    dataUrl: string;
  } | null>(null);

  const lastDiscoveryIdRef = useRef<string | null>(null);
  const wasLaunchedRef = useRef(false);
  const wasInTubeRef = useRef(false);

  const [layers, setLayers] = useState<SceneLayers>({
    showSlam: true,
    showObstacles: true,
    showMeshLinks: true,
    showLidarSweep: true,
    showForceVectors: false,
    showRfHeatmap: false,
  });
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('follow_ship');
  const [cameraPresetTrigger, setCameraPresetTrigger] = useState(1);

  const worldMenuRef = useRef<HTMLDivElement | null>(null);
  const capturePhotoFnRef = useRef<((caption?: string) => CapturedPhoto | null) | null>(null);
  const exportViewportFnRef = useRef<(() => void) | null>(null);
  const loadStateInputRef = useRef<HTMLInputElement | null>(null);
  const loadConfigInputRef = useRef<HTMLInputElement | null>(null);
  const loadHilInputRef = useRef<HTMLInputElement | null>(null);

  // Active driving state from keyboard & remote D-Pad
  const keysPressedRef = useRef<Set<string>>(new Set());
  const remoteDriveRef = useRef<{ forward: number; steer: number; expiresAt: number }>({
    forward: 0,
    steer: 0,
    expiresAt: 0,
  });

  const setCapturePhotoRef = useCallback(
    (fn: (caption?: string) => CapturedPhoto | null) => {
      capturePhotoFnRef.current = fn;
    },
    []
  );
  const setExportViewportRef = useCallback((fn: () => void) => {
    exportViewportFnRef.current = fn;
  }, []);

  const buildSnapshot = useCallback(
    (m: Mission): RemoteStateSnapshot => ({
      planet: m.destinationPlanet.name,
      phase: m.phase,
      t: m.t,
      steps: m.config.steps,
      x: Number(m.shipPos[0].toFixed(2)),
      y: Number(m.shipPos[1].toFixed(2)),
      z: Number(m.shipPos[2].toFixed(2)),
      headingDeg: Math.round(((m.lab.rig.headingRad * 180) / Math.PI + 360) % 360),
      fuel: m.fuel,
      energy: m.sraim.energy,
      samples: m.sraim.samplesCollected,
      coveragePct: m.lab.coveragePct,
      rig: { ...m.lab.rig },
      hil: { ...m.lab.hilFrame },
      weather: { ...m.lab.weather },
      composition: { ...m.lab.composition },
      terramechanics: { ...m.lab.terramechanics },
      solarThermal: { ...m.lab.solarThermal },
      commsLOS: { ...m.lab.commsLOS },
      habitat: { ...m.lab.habitat },
      cartRockCount: m.lab.cartRocks.length,
      cartMassKg: Number(m.lab.cartRocks.reduce((acc, r) => acc + r.massKg, 0).toFixed(1)),
      nearestTarget: m.nearestTargetInfo(),
    }),
    []
  );

  const triggerEyePhoto = useCallback(
    (caption?: string, broadcastFn?: (p: CapturedPhoto) => void) => {
      const photo = capturePhotoFnRef.current?.(caption);
      if (photo) {
        wallyAudio.playPhotoShutter();
        setPhotos((prev) => [photo, ...prev].slice(0, 24));
        mission.log.push(`t=${String(mission.t).padStart(3, '0')} EYE_CAM Foto capturada (${photo.x}, ${photo.y})`);
        setStatusNotice(`Foto tomada desde los ojos de WALL-E: ${photo.caption}`);
        broadcastFn?.(photo);
        setTick((n) => n + 1);
      }
    },
    [mission]
  );

  const remoteSendPhotoRef = useRef<(p: CapturedPhoto) => void>(() => {});

  const handleRemoteCommand = useCallback(
    (cmd: RemoteCommand) => {
      const apply = () => {
        if (cmd.kind === 'drive') {
          remoteDriveRef.current = {
            forward: cmd.forward,
            steer: cmd.steer,
            expiresAt: Date.now() + 250,
          };
        } else if (cmd.kind === 'set_rig') {
          mission.lab.rig = { ...mission.lab.rig, ...cmd.patch };
          wallyAudio.playServoTick();
          setTick((n) => n + 1);
        } else if (cmd.kind === 'grab_sample') {
          const res = mission.grabNearbySample();
          if (res.success) wallyAudio.playGrabSample(Boolean(res.mineralRich));
          setStatusNotice(res.message);
          setTick((n) => n + 1);
        } else if (cmd.kind === 'capture_photo') {
          triggerEyePhoto('Captura remota desde ojos de WALL-E', remoteSendPhotoRef.current);
        } else if (cmd.kind === 'set_camera') {
          setCameraPreset(cmd.preset);
          setCameraPresetTrigger((n) => n + 1);
        } else if (cmd.kind === 'set_weather') {
          mission.setWeather(cmd.condition, cmd.intensity ?? mission.lab.weather.intensity);
          setStatusNotice(`Clima remoto activado: ${cmd.condition}`);
          setTick((n) => n + 1);
        } else if (cmd.kind === 'repair_robot') {
          const msg = mission.repairAndCleanRobot();
          wallyAudio.playRepairComplete();
          setStatusNotice(msg);
          setTick((n) => n + 1);
        } else if (cmd.kind === 'board_ship') {
          wallyAudio.playRampAirlock(true);
          setStatusNotice(mission.boardSpaceship());
          setTick((n) => n + 1);
        } else if (cmd.kind === 'exit_ship') {
          wallyAudio.playRampAirlock(true);
          setStatusNotice(mission.exitSpaceship());
          setTick((n) => n + 1);
        } else if (cmd.kind === 'toggle_ramp') {
          setStatusNotice(mission.toggleRamp());
          wallyAudio.playRampAirlock(mission.lab.habitat.rampOpen);
          setTick((n) => n + 1);
        } else if (cmd.kind === 'service_in_ship') {
          wallyAudio.playRepairComplete();
          setStatusNotice(mission.serviceRobotInShip());
          setTick((n) => n + 1);
        } else if (cmd.kind === 'unload_samples') {
          const res = mission.unloadSamplesToShipLab();
          if (res.success) wallyAudio.playDiscoveryChime(true);
          setStatusNotice(res.message);
          setTick((n) => n + 1);
        } else if (cmd.kind === 'step_mission') {
          mission.runSteps(1);
          setTick((n) => n + 1);
        }
      };

      const latencyMs = mission.lab.latencyOverrideS ? Math.min(mission.lab.latencyOverrideS * 20, 2500) : 0;
      if (latencyMs > 0) {
        window.setTimeout(apply, latencyMs);
      } else {
        apply();
      }
    },
    [mission, triggerEyePhoto]
  );

  const {
    connected: wsConnected,
    presence,
    sendStateSync,
    sendPhoto,
  } = useWallyRemote({
    room,
    role: 'host',
    onRemoteCommand: handleRemoteCommand,
  });

  remoteSendPhotoRef.current = sendPhoto;

  // Broadcast live telemetry snapshot to remote controllers whenever state updates
  useEffect(() => {
    sendStateSync(buildSnapshot(mission));
  }, [mission, tick, buildSnapshot]);

  // Close bottom Mundo/Capas dropdown when clicking outside
  useEffect(() => {
    if (!worldMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (worldMenuRef.current && !worldMenuRef.current.contains(e.target as Node)) {
        setWorldMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [worldMenuOpen]);

  // Auto-dismiss status notices so feedback stays brief and unobtrusive
  useEffect(() => {
    if (!statusNotice) return;
    const timer = window.setTimeout(() => setStatusNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [statusNotice]);

  // Continuous keyboard, remote driving, and environmental weather physics loop (~30 Hz)
  useEffect(() => {
    let lastTime = performance.now();
    let lastWeatherTick = lastTime;
    let rafId = 0;

    const stepLoop = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.08);
      lastTime = now;

      const queueRan = mission.processDelayedQueue(now, () =>
        triggerEyePhoto('Foto ejecutada por comando diferido Tierra–Marte', remoteSendPhotoRef.current)
      );
      const hasInTransit = mission.lab.latencyChallenge.queue.some((q) => q.status === 'EN_TRANSITO');

      const keys = keysPressedRef.current;
      let fwd =
        (keys.has('ArrowUp') || keys.has('w') || keys.has('W') ? 1 : 0) -
        (keys.has('ArrowDown') || keys.has('s') || keys.has('S') ? 1 : 0);
      let steer =
        (keys.has('ArrowLeft') || keys.has('a') || keys.has('A') ? 1 : 0) -
        (keys.has('ArrowRight') || keys.has('d') || keys.has('D') ? 1 : 0);

      // Head pan/tilt & arm keyboard controls
      let rigChanged = false;
      if (keys.has('q') || keys.has('Q')) {
        mission.lab.rig.headYawDeg = Math.min(55, mission.lab.rig.headYawDeg + 65 * dt);
        rigChanged = true;
      }
      if (keys.has('e') || keys.has('E')) {
        mission.lab.rig.headYawDeg = Math.max(-55, mission.lab.rig.headYawDeg - 65 * dt);
        rigChanged = true;
      }
      if (keys.has('r') || keys.has('R')) {
        mission.lab.rig.armPitchDeg = Math.min(65, mission.lab.rig.armPitchDeg + 55 * dt);
        rigChanged = true;
      }
      if (keys.has('f') || keys.has('F')) {
        mission.lab.rig.armPitchDeg = Math.max(-25, mission.lab.rig.armPitchDeg - 55 * dt);
        rigChanged = true;
      }

      if (fwd === 0 && steer === 0 && now < remoteDriveRef.current.expiresAt) {
        fwd = remoteDriveRef.current.forward;
        steer = remoteDriveRef.current.steer;
      }

      if (mission.lab.latencyChallenge.enabled) {
        fwd = 0;
        steer = 0;
      }

      const moved =
        fwd !== 0 || steer !== 0
          ? mission.driveStep(fwd, steer, dt)
          : mission.stepHabitatAutopilot(dt);
      const weatherChanged = mission.stepWeather(dt);
      mission.stepScoutDrone(dt);
      mission.stepLaunchWindow(dt);

      const lwState = mission.lab.launchWindow;
      if (lwState.launched && !wasLaunchedRef.current) {
        wasLaunchedRef.current = true;
        wallyAudio.playLaunchSequence();
        setStatusNotice(lwState.summary);
      } else if (!lwState.launched) {
        wasLaunchedRef.current = false;
      }

      const inTubeNow = mission.lab.lavaTube.inside;
      if (inTubeNow && !wasInTubeRef.current) {
        wallyAudio.playDiscoveryChime(false);
        setStatusNotice(
          `Refugio en ${mission.lab.lavaTube.activeTubeName ?? 'Tubo de Lava'} · Radiación 0%. Pulsa [B] para soltar baliza RF.`
        );
      }
      wasInTubeRef.current = inTubeNow;

      if (rigChanged) {
        wallyAudio.playServoTick();
      }

      const disc = mission.lab.lastDiscovery;
      if (disc && disc.id !== lastDiscoveryIdRef.current) {
        lastDiscoveryIdRef.current = disc.id;
        wallyAudio.playDiscoveryChime(true);
        setStatusNotice(`Hallazgo en ${mission.destinationPlanet.name}: ${disc.name} (${disc.elementComposition})`);
      }

      wallyAudio.updateFromState({
        planetName: mission.destinationPlanet.name,
        phase: mission.phase,
        weather: mission.lab.weather.condition,
        weatherIntensity: mission.lab.weather.intensity,
        windSpeedMs: mission.lab.weather.windSpeedMs,
        ambientTempC: mission.lab.solarThermal.ambientTempC,
        internalTempC: mission.lab.composition.internalTempC,
        isSheltered: mission.lab.habitat.isSheltered,
        airlockSealed: mission.lab.habitat.airlockSealed,
        inLavaTube: inTubeNow,
        dangerLevel: mission.lab.composition.dangerLevel,
        driveSpeedNorm: moved ? Math.max(Math.abs(fwd), Math.abs(steer) * 0.65, 0.5) : 0,
        wheelSlipPct: mission.lab.hilFrame.wheel_slip_pct,
      });

      const needsHudRefresh =
        weatherChanged ||
        hasInTransit ||
        mission.lab.scoutDrone.deployed ||
        lwState.active ||
        (lwState.launched && lwState.launchProgress < 1);

      if (moved || rigChanged || queueRan) {
        setTick((n) => (n + 1) % 1000000);
      } else if (needsHudRefresh && now - lastWeatherTick > 220) {
        lastWeatherTick = now;
        setTick((n) => (n + 1) % 1000000);
      }

      rafId = requestAnimationFrame(stepLoop);
    };

    rafId = requestAnimationFrame(stepLoop);
    return () => cancelAnimationFrame(rafId);
  }, [mission, triggerEyePhoto]);

  // Keyboard listeners (ignore when typing inside inputs/selects)
  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
        e.preventDefault();
      }
      if (mission.lab.latencyChallenge.enabled) {
        const blockedMoveKeys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 'W', 'a', 'A', 's', 'S', 'd', 'D', 'g', 'G'];
        if (blockedMoveKeys.includes(e.key) && !e.repeat) {
          setStatusNotice('Modo Latencia Real activo: usa la cola de comandos programados en Academia.');
          return;
        }
      }
      if (e.key === ' ' && !e.repeat) {
        triggerEyePhoto(undefined, sendPhoto);
        return;
      }
      if ((e.key === 'g' || e.key === 'G') && !e.repeat) {
        const res = mission.grabNearbySample();
        if (res.success) wallyAudio.playGrabSample(Boolean(res.mineralRich));
        setStatusNotice(res.message);
        setTick((n) => n + 1);
        return;
      }
      if ((e.key === 'b' || e.key === 'B') && !e.repeat) {
        const res = mission.dropMeshBeacon();
        if (res.success) wallyAudio.playBeaconDrop();
        setStatusNotice(res.message);
        setTick((n) => n + 1);
        return;
      }
      keysPressedRef.current.add(e.key);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysPressedRef.current.delete(e.key);
    };

    const onBlur = () => {
      keysPressedRef.current.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [mission, triggerEyePhoto, sendPhoto]);

  const srmRefCheck = useMemo(() => {
    const srm = new SRMEngine(100.0, DEFAULT_ACCELERATIONS);
    const tRef = 260;
    const [y, x] = srm.decompose(tRef);
    return {
      tRef,
      y,
      x,
      vInst: srm.velocityAt(tRef),
      sp: srm.distanceAt(tRef),
      homologous7_22: srm.areHomologous(7, 22),
      homologous7_16: srm.areHomologous(7, 16),
    };
  }, []);

  const animationPath = useMemo<Vec3[]>(() => {
    const arc = buildTransferTrajectory(mission.originPlanet, mission.destinationPlanet, 30);
    const spiral = buildSrmTrajectory(mission.srm, mission.config.steps);
    return [...arc, ...spiral];
  }, [mission.config.origin, mission.config.destination, mission.config.steps, tick]);

  const shipOverridePos = isAnimatingPath
    ? animationPath[Math.min(animPathIdx, animationPath.length - 1)] ?? null
    : null;

  useEffect(() => {
    if (!isPlaying) return;
    if (mission.t >= mission.config.steps) {
      setIsPlaying(false);
      return;
    }
    const timer = window.setInterval(() => {
      if (mission.t >= mission.config.steps) {
        setIsPlaying(false);
        return;
      }
      mission.lab.manualControlActive = false;
      mission.advance();
      setTick((n) => n + 1);
    }, 180);
    return () => window.clearInterval(timer);
  }, [isPlaying, mission, tick]);

  useEffect(() => {
    if (!isAnimatingPath) return;
    const timer = window.setInterval(() => {
      setAnimPathIdx((idx) => {
        if (idx + 1 >= animationPath.length) {
          setIsAnimatingPath(false);
          return idx;
        }
        return idx + 1;
      });
    }, 120);
    return () => window.clearInterval(timer);
  }, [isAnimatingPath, animationPath.length]);

  const handleStartFresh = (runSurfaceReady: boolean, overrideConfig?: MissionConfig) => {
    setIsPlaying(false);
    setIsAnimatingPath(false);
    setAnimPathIdx(0);
    const activeCfg = overrideConfig ?? config;
    const m = runSurfaceReady ? createSurfaceReadyMission(activeCfg) : Mission.create(activeCfg);
    setMission(m);
    setTick((n) => n + 1);
    setStatusNotice(null);
  };

  const handleStep = () => {
    setIsPlaying(false);
    setIsAnimatingPath(false);
    mission.lab.manualControlActive = false;
    mission.runSteps(1);
    setTick((n) => n + 1);
  };

  const handleRunAll = () => {
    setIsPlaying(false);
    setIsAnimatingPath(false);
    mission.lab.manualControlActive = false;
    mission.runAll();
    setTick((n) => n + 1);
  };

  const handleTogglePlay = () => {
    setIsAnimatingPath(false);
    if (mission.t >= mission.config.steps) {
      const m = Mission.create(config);
      setMission(m);
      setTick((n) => n + 1);
      setIsPlaying(true);
    } else {
      setIsPlaying((p) => !p);
    }
  };

  const handleToggleAnimatePath = () => {
    setIsPlaying(false);
    if (isAnimatingPath) {
      setIsAnimatingPath(false);
    } else {
      setAnimPathIdx(0);
      setIsAnimatingPath(true);
    }
  };

  const handleResupply = () => {
    const msg = mission.resupplyAtDestination();
    setTick((n) => n + 1);
    setStatusNotice(`Reabastecimiento en ${mission.destinationPlanet.name}: ${msg}`);
  };

  const handleSetWeather = (condition: WeatherCondition, intensity?: number) => {
    const nextInt = intensity ?? mission.lab.weather.intensity;
    mission.setWeather(condition, nextInt);
    setTick((n) => n + 1);
    const labels: Record<WeatherCondition, string> = {
      CLEAR: 'Entorno despejado: sensores y temperatura estabilizados.',
      SANDSTORM: 'Tormenta de arena activa: abrasión en juntas y polvo en lentes/paneles.',
      RAIN: 'Lluvia activa: deslizamiento en orugas y riesgo de humedad/corrosión.',
      WIND: 'Viento fuerte activo: ráfagas laterales empujan chasis según gravedad.',
      RADIATION: 'Radiación ionizante activa: sobrecalentamiento y estrés electrónico.',
    };
    setStatusNotice(labels[condition]);
  };

  const handleRepairRobot = () => {
    const msg = mission.repairAndCleanRobot();
    wallyAudio.playRepairComplete();
    setTick((n) => n + 1);
    setStatusNotice(msg);
  };

  const handleToggleAudio = async () => {
    const active = await wallyAudio.toggle();
    setAudioEnabled(active);
    if (active) {
      wallyAudio.setVolume(audioVolume);
    }
  };

  const handleToggleListeningMode = () => {
    const next: AudioListeningMode =
      listeningMode === 'SCIENTIFIC_SONIFICATION' ? 'HUMAN_EAR' : 'SCIENTIFIC_SONIFICATION';
    setListeningMode(next);
    wallyAudio.setListeningMode(next);
    setStatusNotice(
      next === 'HUMAN_EAR'
        ? 'Modo Oído Humano: silencio acústico en vacío espacial; solo vibración por chasis.'
        : 'Modo Estación NASA: sonificación EM y plasma espacial activa en todo el sistema.'
    );
  };

  const handleOpenPostcard = async (photo: CapturedPhoto) => {
    const dataUrl = await generateSciencePostcardDataUrl(photo);
    setPostcardModal({ photo, dataUrl });
  };

  const handleApplyMissionProfile = (profileId: MissionProfileId) => {
    const spec = NASA_MISSION_PROFILES.find((p) => p.id === profileId);
    if (!spec) return;
    const nextCfg: MissionConfig = {
      ...config,
      origin: spec.origin,
      destination: spec.destination,
    };
    setConfig(nextCfg);
    const m = createSurfaceReadyMission(nextCfg);
    m.setMissionProfile(profileId);
    setMission(m);
    setTick((n) => n + 1);
    setStatusNotice(`Perfil análogo cargado: ${spec.name} (${spec.reference})`);
  };

  const handleExportCSV = () => {
    const csv = mission.exportExperimentCSV();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wally_experimento_${mission.destinationPlanet.name}_t${mission.t}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusNotice(`Dataset científico CSV exportado (${mission.lab.experimentLog.length} filas).`);
  };

  const handleDownloadChallengeReport = (ev: ChallengeEvaluation) => {
    const st = mission.lab.stability;
    const fc = mission.lab.forces;
    const ps = mission.lab.powerSizing;
    const sp = mission.lab.spectrometer;
    const lines = [
      'WALL-E LAB 3D · ANGELSPACE · REPORTE DE PRÁCTICA EDUCATIVA',
      '==================================================',
      `Práctica: ${ev.title}`,
      `Planeta: ${mission.destinationPlanet.name.toUpperCase()} (g=${mission.destinationPlanet.gravity} m/s^2)`,
      `Calificación: ${ev.score}/${ev.maxScore} (${ev.gradeLabel})`,
      '',
      'CRITERIOS DE EVALUACIÓN:',
      ...ev.criteria.map(
        (c) => `- [${c.met ? 'CUMPLIDO' : 'PENDIENTE'}] ${c.label}: ${c.progressText} (${c.points}/${c.maxPoints} pts)`
      ),
      '',
      'ESTABILIDAD Y FUERZAS MECÁNICAS:',
      `- Masa total: ${st.totalMassKg} kg · Altura CoM: ${st.comHeightM} m · Margen estabilidad: ${st.stabilityMarginPct}% (${st.tippingRisk})`,
      `- Peso W: ${fc.weightN} N · Normal N: ${fc.normalN} N · Resistencia Fr: ${fc.rollingResistanceN} N · Drawbar neto: ${fc.drawbarPullN} N (pendiente ${fc.slopeDeg}°)`,
      '',
      'DIMENSIONAMIENTO SOLAR Y BATERÍA:',
      `- Área panel: ${ps.solarPanelAreaM2} m^2 · Batería: ${ps.batteryCapacityU} u · Autonomía nocturna: ${ps.autonomyHoursNight} h · Arrastre viento: x${ps.panelDragFactor}`,
      `- Veredicto de ingeniería: ${ps.designVerdict}`,
      '',
      'ESPECTRÓMETRO LIBS (NAVE NODRIZA):',
      `- Muestras analizadas: ${sp.analyzedCount} (${sp.analyzedMassKg} kg) · Mineral dominante: ${sp.dominantMineral} · Hidratación: ${sp.hydrationPct}%`,
      ...sp.peaks.map((pk) => `  · ${pk.symbol} (${pk.wavelengthNm} nm): ${pk.intensityPct}%`),
      '',
      'TELEMETRÍA RF Y LATENCIA:',
      `- Señal RF actual: ${mission.lab.commsLOS.signalStrengthPct}% (${mission.lab.commsLOS.hasDirectBaseLOS ? 'DIRECTO' : mission.lab.commsLOS.relayedViaDroneId ?? 'OCLUIDO'})`,
      `- Comandos ejecutados con latencia real (${mission.lab.latencyChallenge.delayS}s): ${mission.lab.latencyChallenge.executedCount}`,
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `reporte_${ev.challengeId.toLowerCase()}_${mission.destinationPlanet.name}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusNotice(`Reporte académico descargado (${ev.score}/${ev.maxScore} pts).`);
  };

  const handleToggleBlackout = () => {
    mission.lab.commsBlackout = !mission.lab.commsBlackout;
    setTick((n) => n + 1);
    setStatusNotice(
      mission.lab.commsBlackout
        ? 'Corte de enlace activo: operando en modo autónomo local / malla RELAY_DRONE.'
        : 'Enlace de telemetría restablecido.'
    );
  };

  const handleExportHIL = () => {
    const json = JSON.stringify(mission.lab.hilFrame, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wally_hil_t${mission.t}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusNotice('Trama HIL exportada en JSON.');
  };

  const handleImportHIL = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const frame = JSON.parse(String(reader.result)) as Partial<HILTelemetryFrame>;
        mission.applyHILTelemetry(frame);
        setTick((n) => n + 1);
        setStatusNotice(`Telemetría física HIL sincronizada desde ${file.name}.`);
      } catch (err) {
        setStatusNotice(`Error HIL JSON: ${err instanceof Error ? err.message : 'inválido'}`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleSaveMissionJSON = () => {
    const json = JSON.stringify(mission.toDict(), null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wally_${mission.destinationPlanet.name}_t${mission.t}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusNotice('Estado de misión exportado en JSON.');
  };

  const handleLoadMissionJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result)) as MissionJSON;
        const loaded = Mission.fromDict(data);
        setIsPlaying(false);
        setIsAnimatingPath(false);
        setConfig(loaded.config);
        setMission(loaded);
        setTick((n) => n + 1);
        setStatusNotice(`Misión reanudada desde ${file.name} (t=${loaded.t}).`);
      } catch (err) {
        setStatusNotice(`Error al cargar JSON: ${err instanceof Error ? err.message : 'inválido'}`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleLoadConfigJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const raw = JSON.parse(String(reader.result));
        const parsed = parseMissionConfig(raw);
        setConfig(parsed);
        handleStartFresh(true, parsed);
        setStatusNotice(`Configuración aplicada desde ${file.name}.`);
      } catch (err) {
        setStatusNotice(`Error config JSON: ${err instanceof Error ? err.message : 'inválido'}`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const remoteUrl = `${window.location.origin}/?remote=${encodeURIComponent(room)}`;

  const handleCopyRemoteUrl = async () => {
    try {
      await navigator.clipboard.writeText(remoteUrl);
      setCopiedRemote(true);
      window.setTimeout(() => setCopiedRemote(false), 2000);
    } catch {
      setStatusNotice(`Copia manual: ${remoteUrl}`);
    }
  };

  const dest = mission.destinationPlanet;
  const origin = mission.originPlanet;
  const latencyS = mission.effectiveLatencyS;
  const delayMin = latencyS / 60.0;
  const currentV = mission.srm.velocityAt(mission.t);
  const currentSp = mission.srm.distanceAt(mission.t);
  const [curY, curX] = mission.srm.decompose(mission.t);
  const hil = mission.lab.hilFrame;
  const rig = mission.lab.rig;
  const headingDeg = ((rig.headingRad * 180) / Math.PI + 360) % 360;
  const nearestTarget = mission.nearestTargetInfo();

  const acousticDescriptor = describeAcousticMedium(
    {
      planetName: dest.name,
      phase: mission.phase,
      weather: mission.lab.weather.condition,
      weatherIntensity: mission.lab.weather.intensity,
      windSpeedMs: mission.lab.weather.windSpeedMs,
      ambientTempC: mission.lab.solarThermal.ambientTempC,
      internalTempC: mission.lab.composition.internalTempC,
      isSheltered: mission.lab.habitat.isSheltered,
      airlockSealed: mission.lab.habitat.airlockSealed,
      inLavaTube: mission.lab.lavaTube.inside,
      dangerLevel: mission.lab.composition.dangerLevel,
      driveSpeedNorm: 0,
      wheelSlipPct: hil.wheel_slip_pct,
    },
    listeningMode
  );

  return (
    <div style={styles.appShell}>
      {/* Top Telemetry Ribbon */}
      <header style={styles.header}>
        <div style={styles.brandZone}>
          <AngelSpaceLogo size={30} />
          <span style={styles.brandWordmark}>WALL-E Lab 3D</span>
          <span
            className="font-mono-tabular"
            style={{
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: '0.08em',
              color: '#93c5fd',
              backgroundColor: 'rgba(11, 61, 145, 0.35)',
              border: '1px solid rgba(59, 130, 246, 0.4)',
              borderRadius: 4,
              padding: '2px 6px',
            }}
          >
            ANGELSPACE
          </span>
          <div style={styles.headerMeta} className="font-mono-tabular">
            <span>{origin.name.toUpperCase()} → {dest.name.toUpperCase()}</span>
            <span aria-hidden="true">·</span>
            <span>X={mission.shipPos[0].toFixed(1)}m Y={mission.shipPos[1].toFixed(1)}m</span>
            <span aria-hidden="true">·</span>
            <span>Rumbo {headingDeg.toFixed(0)}°</span>
            <span aria-hidden="true">·</span>
            <span>SLAM {mission.lab.coveragePct.toFixed(1)}%</span>
            <span aria-hidden="true">·</span>
            <span>Muestras {mission.sraim.samplesCollected}</span>
          </div>
        </div>

        <div style={styles.headerActions}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              style={audioEnabled ? styles.btnActive : styles.btnSecondary}
              onClick={handleToggleAudio}
              title={acousticDescriptor.label}
            >
              {audioEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
              {audioEnabled ? acousticDescriptor.label : 'Audio OFF'}
            </button>
            <button
              type="button"
              style={listeningMode === 'HUMAN_EAR' ? styles.btnActive : styles.btnSecondary}
              onClick={handleToggleListeningMode}
              title="Alternar entre Sonificación EM NASA y Oído Humano real en vacío"
            >
              <Headphones size={14} />
              {listeningMode === 'HUMAN_EAR' ? 'Oído Humano' : 'NASA EM'}
            </button>
            {audioEnabled && (
              <input
                type="range"
                aria-label="Volumen de sonido"
                min={0}
                max={100}
                value={Math.round(audioVolume * 100)}
                onChange={(e) => {
                  const v = Number(e.target.value) / 100;
                  setAudioVolume(v);
                  wallyAudio.setVolume(v);
                }}
                style={{ width: 62, accentColor: '#06b6d4' }}
              />
            )}
          </div>
          <button
            type="button"
            style={styles.btnSecondary}
            onClick={() => loadConfigInputRef.current?.click()}
          >
            <Upload size={14} /> Config
          </button>
          <button
            type="button"
            style={styles.btnSecondary}
            onClick={() => loadStateInputRef.current?.click()}
          >
            <FolderOpen size={14} /> Cargar
          </button>
          <button
            type="button"
            style={styles.btnSecondary}
            onClick={handleSaveMissionJSON}
          >
            <Download size={14} /> Guardar JSON
          </button>
          <button
            type="button"
            style={styles.btnPrimary}
            onClick={() => triggerEyePhoto(undefined, sendPhoto)}
          >
            <Camera size={14} /> Tomar Foto [Espacio]
          </button>
          <input
            ref={loadConfigInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={handleLoadConfigJSON}
          />
          <input
            ref={loadStateInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={handleLoadMissionJSON}
          />
          <input
            ref={loadHilInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={handleImportHIL}
          />
        </div>
      </header>

      {/* Main Asymmetric Split Console */}
      <main className="wally-workspace-grid" style={styles.workspace}>
        {/* Left Control Column */}
        <aside style={styles.sidebar}>
          <div style={styles.tabBar} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === 'controls'}
              style={leftTab === 'controls' ? styles.tabActive : styles.tabIdle}
              onClick={() => setLeftTab('controls')}
            >
              Brazos
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === 'lab'}
              style={leftTab === 'lab' ? styles.tabActive : styles.tabIdle}
              onClick={() => setLeftTab('lab')}
            >
              Lab HIL
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === 'mission'}
              style={leftTab === 'mission' ? styles.tabActive : styles.tabIdle}
              onClick={() => setLeftTab('mission')}
            >
              Mundo
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === 'academy'}
              style={leftTab === 'academy' ? styles.tabActive : styles.tabIdle}
              onClick={() => setLeftTab('academy')}
            >
              Academia
            </button>
          </div>

          {leftTab === 'controls' && (
            <>
              <section style={styles.card}>
                <div style={styles.sectionHeaderRow}>
                  <h2 style={{ ...styles.cardTitle, margin: 0 }}>Brazos, Pinzas y Cabeza</h2>
                  <button
                    type="button"
                    style={styles.btnSecondary}
                    onClick={() => {
                      mission.lab.rig.headlightOn = !mission.lab.rig.headlightOn;
                      setTick((n) => n + 1);
                    }}
                  >
                    <Lightbulb size={13} /> {rig.headlightOn ? 'Luz ON' : 'Luz OFF'}
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 10 }}>
                  <RigSlider
                    label="Elevación Brazos [R / F]"
                    value={Math.round(rig.armPitchDeg)}
                    min={-25}
                    max={65}
                    unit="°"
                    onChange={(v) => {
                      mission.lab.rig.armPitchDeg = v;
                      wallyAudio.playServoTick();
                      setTick((n) => n + 1);
                    }}
                  />
                  <RigSlider
                    label="Extensión Telescópica"
                    value={Math.round(rig.armExtend * 100)}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(v) => {
                      mission.lab.rig.armExtend = v / 100;
                      wallyAudio.playServoTick();
                      setTick((n) => n + 1);
                    }}
                  />
                  <RigSlider
                    label="Apertura Pinzas"
                    value={Math.round(rig.gripperOpen * 100)}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(v) => {
                      mission.lab.rig.gripperOpen = v / 100;
                      wallyAudio.playServoTick();
                      setTick((n) => n + 1);
                    }}
                  />
                  <RigSlider
                    label="Paneo Ojos [Q / E]"
                    value={Math.round(rig.headYawDeg)}
                    min={-55}
                    max={55}
                    unit="°"
                    onChange={(v) => {
                      mission.lab.rig.headYawDeg = v;
                      wallyAudio.playServoTick();
                      setTick((n) => n + 1);
                    }}
                  />
                  <RigSlider
                    label="Inclinación Ojos"
                    value={Math.round(rig.headPitchDeg)}
                    min={-25}
                    max={35}
                    unit="°"
                    onChange={(v) => {
                      mission.lab.rig.headPitchDeg = v;
                      wallyAudio.playServoTick();
                      setTick((n) => n + 1);
                    }}
                  />
                </div>

                <div style={{ ...styles.btnRow, marginTop: 10 }}>
                  <button
                    type="button"
                    style={styles.btnPrimary}
                    onClick={() => {
                      const res = mission.grabNearbySample();
                      if (res.success) wallyAudio.playGrabSample(Boolean(res.mineralRich));
                      setStatusNotice(res.message);
                      setTick((n) => n + 1);
                    }}
                  >
                    <Hand size={14} /> Recoger Muestra [G]
                  </button>
                  <button
                    type="button"
                    style={styles.btnSecondary}
                    onClick={() => {
                      mission.lab.rig.armPitchDeg = 10;
                      mission.lab.rig.armExtend = 0.15;
                      mission.lab.rig.gripperOpen = 0.65;
                      mission.lab.rig.headYawDeg = 0;
                      mission.lab.rig.headPitchDeg = 0;
                      setTick((n) => n + 1);
                    }}
                  >
                    Centrar
                  </button>
                </div>
                <div className="font-mono-tabular" style={{ marginTop: 8, fontSize: 11, color: '#94a3b8' }}>
                  Torque pinza: {mission.lab.gripperTorqueNm.toFixed(1)} N·m · Carrito trasero: {mission.lab.cartRocks.length} roca(s) ({mission.lab.cartRocks.reduce((s, r) => s + r.massKg, 0).toFixed(1)} kg)
                </div>
              </section>

              <section style={styles.card}>
                <div style={styles.sectionHeaderRow}>
                  <h2 style={{ ...styles.cardTitle, margin: 0 }}>Conducción (Flechas / WASD o D-Pad)</h2>
                  {mission.lab.latencyChallenge.enabled && (
                    <span className="font-mono-tabular" style={{ fontSize: 10, color: '#f59e0b', fontWeight: 700 }}>
                      BLOQUEADO ({mission.lab.latencyChallenge.delayS}s)
                    </span>
                  )}
                </div>
                <div style={{ ...styles.dpad, marginTop: 10, opacity: mission.lab.latencyChallenge.enabled ? 0.45 : 1 }}>
                  <div />
                  <button
                    type="button"
                    style={styles.dpadBtn}
                    onPointerDown={() => {
                      if (mission.lab.latencyChallenge.enabled) {
                        setStatusNotice('Modo Latencia Real activo: envía comandos por la cola en Academia.');
                        return;
                      }
                      remoteDriveRef.current = { forward: 1, steer: 0, expiresAt: Date.now() + 8000 };
                    }}
                    onPointerUp={() => {
                      remoteDriveRef.current.expiresAt = 0;
                    }}
                    onPointerLeave={() => {
                      remoteDriveRef.current.expiresAt = 0;
                    }}
                  >
                    <ArrowUp size={16} />
                  </button>
                  <div />
                  <button
                    type="button"
                    style={styles.dpadBtn}
                    onPointerDown={() => {
                      if (mission.lab.latencyChallenge.enabled) {
                        setStatusNotice('Modo Latencia Real activo: envía comandos por la cola en Academia.');
                        return;
                      }
                      remoteDriveRef.current = { forward: 0, steer: 1, expiresAt: Date.now() + 8000 };
                    }}
                    onPointerUp={() => {
                      remoteDriveRef.current.expiresAt = 0;
                    }}
                    onPointerLeave={() => {
                      remoteDriveRef.current.expiresAt = 0;
                    }}
                  >
                    <ArrowLeft size={16} />
                  </button>
                  <button
                    type="button"
                    style={styles.dpadStopBtn}
                    onClick={() => {
                      remoteDriveRef.current.expiresAt = 0;
                    }}
                  >
                    STOP
                  </button>
                  <button
                    type="button"
                    style={styles.dpadBtn}
                    onPointerDown={() => {
                      if (mission.lab.latencyChallenge.enabled) {
                        setStatusNotice('Modo Latencia Real activo: envía comandos por la cola en Academia.');
                        return;
                      }
                      remoteDriveRef.current = { forward: 0, steer: -1, expiresAt: Date.now() + 8000 };
                    }}
                    onPointerUp={() => {
                      remoteDriveRef.current.expiresAt = 0;
                    }}
                    onPointerLeave={() => {
                      remoteDriveRef.current.expiresAt = 0;
                    }}
                  >
                    <ArrowRight size={16} />
                  </button>
                  <div />
                  <button
                    type="button"
                    style={styles.dpadBtn}
                    onPointerDown={() => {
                      if (mission.lab.latencyChallenge.enabled) {
                        setStatusNotice('Modo Latencia Real activo: envía comandos por la cola en Academia.');
                        return;
                      }
                      remoteDriveRef.current = { forward: -1, steer: 0, expiresAt: Date.now() + 8000 };
                    }}
                    onPointerUp={() => {
                      remoteDriveRef.current.expiresAt = 0;
                    }}
                    onPointerLeave={() => {
                      remoteDriveRef.current.expiresAt = 0;
                    }}
                  >
                    <ArrowDown size={16} />
                  </button>
                  <div />
                </div>
                <p style={{ margin: '8px 0 0 0', fontSize: 11, color: mission.lab.latencyChallenge.enabled ? '#f59e0b' : '#94a3b8' }}>
                  {mission.lab.latencyChallenge.enabled
                    ? 'Reto de Latencia Tierra–Marte activo: conducción instantánea deshabilitada. Usa la pestaña Academia.'
                    : 'Flechas/WASD mueven a WALL-E por el mundo (152×152 m) y suben/bajan por la rampa de la Cabina AngelSpace. Espacio toma foto por sus ojos.'}
                </p>
              </section>

              <section style={styles.card}>
                <div style={styles.sectionHeaderRow}>
                  <h2 style={{ ...styles.cardTitle, margin: 0, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                    <AngelSpaceLogo size={22} />
                    <span>Cabina AngelSpace y Refugio</span>
                  </h2>
                  <span
                    className="font-mono-tabular"
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      color: mission.lab.habitat.isSheltered ? '#22c55e' : mission.lab.habitat.isOnRamp ? '#f59e0b' : '#94a3b8',
                    }}
                  >
                    {mission.lab.habitat.isSheltered ? 'RESGUARDADO' : mission.lab.habitat.isOnRamp ? 'EN RAMPA' : `${mission.lab.habitat.distanceToShipM} m`}
                  </span>
                </div>

                <div style={{ ...styles.kvGrid, marginTop: 8 }}>
                  <KVRow label="Estado Actual" value={mission.lab.habitat.shelterStatusLabel} />
                  <KVRow
                    label="Rampa / Compuerta"
                    value={mission.lab.habitat.rampOpen ? 'ABIERTA (Acceso activo)' : 'CERRADA (Sellada)'}
                  />
                  <KVRow
                    label="Lab Muestras Nave"
                    value={`${mission.lab.habitat.samplesStoredInShip} en nave · ${mission.lab.cartRocks.length} en carrito`}
                  />
                </div>

                <div style={{ ...styles.btnRow, marginTop: 10 }}>
                  <button
                    type="button"
                    style={mission.lab.habitat.isSheltered ? styles.btnSecondary : styles.btnPrimary}
                    onClick={() => {
                      const msg =
                        mission.lab.habitat.isSheltered || mission.lab.habitat.isOnRamp
                          ? mission.exitSpaceship()
                          : mission.boardSpaceship();
                      wallyAudio.playRampAirlock(true);
                      setStatusNotice(msg);
                      setTick((n) => n + 1);
                    }}
                  >
                    <Home size={14} />
                    {mission.lab.habitat.isSheltered || mission.lab.habitat.isOnRamp
                      ? 'Bajar a Superficie'
                      : 'Subir / Refugiar en Nave'}
                  </button>
                  <button
                    type="button"
                    style={styles.btnSecondary}
                    onClick={() => {
                      setStatusNotice(mission.toggleRamp());
                      wallyAudio.playRampAirlock(mission.lab.habitat.rampOpen);
                      setTick((n) => n + 1);
                    }}
                  >
                    {mission.lab.habitat.rampOpen ? <DoorClosed size={14} /> : <DoorOpen size={14} />}
                    {mission.lab.habitat.rampOpen ? 'Cerrar Rampa' : 'Abrir Rampa'}
                  </button>
                  <button
                    type="button"
                    style={styles.btnSecondary}
                    onClick={() => {
                      wallyAudio.playRepairComplete();
                      setStatusNotice(mission.serviceRobotInShip());
                      setTick((n) => n + 1);
                    }}
                  >
                    <Wrench size={14} /> Servicio Hangar 100%
                  </button>
                  <button
                    type="button"
                    style={styles.btnSecondary}
                    onClick={() => {
                      const res = mission.unloadSamplesToShipLab();
                      if (res.success) wallyAudio.playDiscoveryChime(true);
                      setStatusNotice(res.message);
                      setTick((n) => n + 1);
                    }}
                  >
                    <Archive size={14} /> Depositar Muestras
                  </button>
                </div>
              </section>

              <section style={styles.card}>
                <div style={styles.sectionHeaderRow}>
                  <h2 style={{ ...styles.cardTitle, margin: 0 }}>
                    <Mountain size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                    Tubo de Lava y Balizas RF
                  </h2>
                  <span
                    className="font-mono-tabular"
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      color: mission.lab.lavaTube.inside
                        ? '#22c55e'
                        : mission.lab.lavaTube.nearbyTubeId
                        ? '#f59e0b'
                        : '#94a3b8',
                    }}
                  >
                    {mission.lab.lavaTube.inside
                      ? 'DENTRO · RAD 0%'
                      : mission.lab.lavaTube.nearbyTubeId
                      ? 'ENTRADA CERCA'
                      : 'EXTERIOR'}
                  </span>
                </div>

                <div style={{ ...styles.kvGrid, marginTop: 8 }}>
                  <KVRow
                    label="Caverna / Refugio"
                    value={
                      mission.lab.lavaTube.inside
                        ? mission.lab.lavaTube.activeTubeName ?? 'Tubo Activo'
                        : mission.lab.lavaTube.nearbyTubeName ?? 'Explora arcos volcánicos'
                    }
                  />
                  <KVRow
                    label="Escudo Radiación / Malla"
                    value={`${mission.lab.lavaTube.radiationShieldPct}% · ${mission.lab.lavaTube.droppedBeacons.length}/16 balizas · RF ${mission.lab.commsLOS.signalStrengthPct}%`}
                  />
                </div>

                <div style={{ ...styles.btnRow, marginTop: 10 }}>
                  <button
                    type="button"
                    style={mission.lab.lavaTube.inside ? styles.btnActive : styles.btnSecondary}
                    onClick={() => {
                      const res = mission.toggleLavaTubeShelter();
                      if (res.success) wallyAudio.playDiscoveryChime(res.inside);
                      setStatusNotice(res.message);
                      setTick((n) => n + 1);
                    }}
                  >
                    <Mountain size={14} />
                    {mission.lab.lavaTube.inside ? 'Salir del Tubo' : 'Entrar al Tubo'}
                  </button>
                  <button
                    type="button"
                    style={styles.btnPrimary}
                    onClick={() => {
                      const res = mission.dropMeshBeacon();
                      if (res.success) wallyAudio.playBeaconDrop();
                      setStatusNotice(res.message);
                      setTick((n) => n + 1);
                    }}
                  >
                    <Radio size={14} /> Baliza RF [B]
                  </button>
                </div>
              </section>

              <section style={styles.card}>
                <div style={styles.sectionHeaderRow}>
                  <h2 style={{ ...styles.cardTitle, margin: 0 }}>
                    <Navigation size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                    {mission.lab.scoutDrone.vehicleLabel}
                  </h2>
                  <span
                    className="font-mono-tabular"
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      color: mission.lab.scoutDrone.deployed ? '#22d3ee' : '#94a3b8',
                    }}
                  >
                    {mission.lab.scoutDrone.deployed ? 'EN VUELO' : 'ACOPLADO'}
                  </span>
                </div>

                <div style={{ marginTop: 8 }}>
                  <MetricBar
                    label="Batería Dron"
                    value={mission.lab.scoutDrone.batteryPct}
                    max={100}
                    color={healthColor(mission.lab.scoutDrone.batteryPct)}
                  />
                  <KVRow
                    label="Talud Explorado"
                    value={`${mission.lab.scoutDrone.aheadSlopeDeg.toFixed(1)}°`}
                  />
                </div>
                <div style={styles.dangerBox}>
                  <div style={{ fontSize: 11, color: '#cbd5e1' }}>
                    {mission.lab.scoutDrone.aheadSummary}
                  </div>
                </div>

                <div style={{ ...styles.btnRow, marginTop: 8 }}>
                  <button
                    type="button"
                    style={mission.lab.scoutDrone.deployed ? styles.btnActive : styles.btnPrimary}
                    onClick={() => {
                      const res = mission.toggleScoutDrone();
                      wallyAudio.playTelemetryBlip(res.deployed ? 780 : 420, 0.1, 0.08);
                      setStatusNotice(res.message);
                      setTick((n) => n + 1);
                    }}
                  >
                    {mission.lab.scoutDrone.deployed ? 'Recoger Dron' : 'Desplegar Dron'}
                  </button>
                  <button
                    type="button"
                    style={styles.btnSecondary}
                    onClick={() => {
                      const msg = mission.commandScoutRecon('AHEAD');
                      wallyAudio.playTelemetryBlip(680, 0.09, 0.08);
                      setStatusNotice(msg);
                      setTick((n) => n + 1);
                    }}
                  >
                    Explorar 16m
                  </button>
                  <button
                    type="button"
                    style={styles.btnSecondary}
                    onClick={() => {
                      const msg = mission.commandScoutRecon('NEAREST_CRATER');
                      wallyAudio.playTelemetryBlip(720, 0.09, 0.08);
                      setStatusNotice(msg);
                      setTick((n) => n + 1);
                    }}
                  >
                    Cráter
                  </button>
                  <button
                    type="button"
                    style={cameraPreset === 'drone_cam' ? styles.btnActive : styles.btnSecondary}
                    onClick={() => {
                      if (!mission.lab.scoutDrone.deployed) {
                        mission.toggleScoutDrone();
                      }
                      setCameraPreset('drone_cam');
                      setCameraPresetTrigger((n) => n + 1);
                      setTick((n) => n + 1);
                    }}
                  >
                    <Camera size={13} /> Cámara Aérea
                  </button>
                </div>
              </section>

              <section style={styles.card}>
                <div style={styles.sectionHeaderRow}>
                  <h2 style={{ ...styles.cardTitle, margin: 0 }}>Teleoperación Remota (WebSocket)</h2>
                  <span className="font-mono-tabular" style={{ fontSize: 11, color: wsConnected ? '#22c55e' : '#f59e0b' }}>
                    {wsConnected ? `● ${presence.remotes} remoto(s)` : '○ Conectando'}
                  </span>
                </div>
                <p style={{ margin: '8px 0', fontSize: 12, color: '#94a3b8' }}>
                  Abre este enlace en otra pestaña o dispositivo para controlar a WALL-E a distancia en tiempo real:
                </p>
                <div style={styles.remoteLinkBox} className="font-mono-tabular">
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {remoteUrl}
                  </span>
                </div>
                <div style={{ ...styles.btnRow, marginTop: 8 }}>
                  <button type="button" style={styles.btnSecondary} onClick={handleCopyRemoteUrl}>
                    {copiedRemote ? <Check size={14} color="#22c55e" /> : <Copy size={14} />}
                    {copiedRemote ? 'Copiado' : 'Copiar Enlace'}
                  </button>
                  <a
                    href={remoteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ ...styles.btnActive, textDecoration: 'none' }}
                  >
                    <ExternalLink size={14} /> Abrir Control Remoto
                  </a>
                </div>
              </section>
            </>
          )}

          {leftTab === 'lab' && (
            <>
              <AcousticSpectrogramCard
                audioEnabled={audioEnabled}
                listeningMode={listeningMode}
                mediumLabel={acousticDescriptor.label}
                onToggleAudio={handleToggleAudio}
                onToggleMode={handleToggleListeningMode}
              />

              <section style={styles.card}>
                <h2 style={styles.cardTitle}>Simulador Climático y Peligros 3D</h2>
                <label style={styles.label}>
                  Condición Ambiental
                  <select
                    style={styles.input}
                    value={mission.lab.weather.condition}
                    onChange={(e) => handleSetWeather(e.target.value as WeatherCondition)}
                  >
                    <option value="CLEAR">Despejado (Nominal)</option>
                    <option value="SANDSTORM">Tormenta de Arena</option>
                    <option value="RAIN">Lluvia</option>
                    <option value="WIND">Viento Fuerte</option>
                    <option value="RADIATION">Radiación Ionizante</option>
                  </select>
                </label>

                <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <RigSlider
                    label="Intensidad Ambiental"
                    value={Math.round(mission.lab.weather.intensity * 100)}
                    min={10}
                    max={100}
                    unit="%"
                    onChange={(v) => {
                      mission.setWeather(mission.lab.weather.condition, v / 100);
                      setTick((n) => n + 1);
                    }}
                  />
                  <RigSlider
                    label={`Dirección Viento (${mission.lab.weather.windSpeedMs} m/s)`}
                    value={Math.round(mission.lab.weather.windDirectionDeg)}
                    min={0}
                    max={360}
                    unit="°"
                    onChange={(v) => {
                      mission.lab.weather.windDirectionDeg = v;
                      setTick((n) => n + 1);
                    }}
                  />
                </div>

                <label style={{ ...styles.label, marginTop: 10 }}>
                  Modo de Percepción 3D
                  <select
                    style={styles.input}
                    value={mission.lab.sensorMode}
                    onChange={(e) => {
                      mission.lab.sensorMode = e.target.value as SensorMode;
                      mission.stepWeather(0.05);
                      setTick((n) => n + 1);
                    }}
                  >
                    <option value="FUSION_LIDAR_STEREO">Fusión LiDAR + Estéreo + IMU</option>
                    <option value="LIDAR_IMU_ONLY">Solo LiDAR + IMU (Baja Visibilidad)</option>
                    <option value="STEREO_OPTICAL">Solo Estéreo Óptico</option>
                  </select>
                </label>

                <div style={{ ...styles.btnRow, marginTop: 10 }}>
                  <button
                    type="button"
                    style={mission.lab.commsBlackout ? styles.btnAlert : styles.btnSecondary}
                    onClick={handleToggleBlackout}
                  >
                    <WifiOff size={14} /> {mission.lab.commsBlackout ? 'Restaurar Enlace' : 'Corte de Enlace'}
                  </button>
                </div>

                <div style={{ marginTop: 12 }}>
                  <div style={styles.sliderHeader}>
                    <span style={{ color: '#94a3b8', fontSize: 12 }}>Latencia Artificial de Red</span>
                    <span className="font-mono-tabular" style={{ fontSize: 12, color: '#06b6d4' }}>
                      {latencyS.toFixed(0)} s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1200}
                    step={10}
                    value={latencyS}
                    onChange={(e) => {
                      mission.lab.latencyOverrideS = Number(e.target.value);
                      setTick((n) => n + 1);
                    }}
                    style={{ width: '100%', accentColor: '#06b6d4' }}
                  />
                  <div style={styles.hintRow}>
                    <span>Modo autónomo local si &gt; 10 s</span>
                    <button
                      type="button"
                      style={styles.linkBtn}
                      onClick={() => {
                        mission.lab.latencyOverrideS = null;
                        setTick((n) => n + 1);
                      }}
                    >
                      Usar orbital ({mission.commDelayS.toFixed(0)} s)
                    </button>
                  </div>
                </div>
              </section>

              <section style={styles.card}>
                <div style={styles.sectionHeaderRow}>
                  <h2 style={{ ...styles.cardTitle, margin: 0 }}>Composición del Robot y Peligro</h2>
                  <DangerBadge level={mission.lab.composition.dangerLevel} />
                </div>

                <div style={styles.dangerBox}>
                  <div style={{ fontSize: 11, color: '#f8fafc', fontWeight: 600 }}>
                    {mission.lab.composition.dangerSummary}
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>
                    Acción: {mission.lab.composition.recommendedAction}
                  </div>
                </div>

                <div style={{ marginTop: 10 }}>
                  <MetricBar
                    label="Chasis y Juntas (Abrasión/Corrosión)"
                    value={mission.lab.composition.chassisIntegrityPct}
                    max={100}
                    color={healthColor(mission.lab.composition.chassisIntegrityPct)}
                  />
                  <MetricBar
                    label="Paneles Solares (Polvo)"
                    value={mission.lab.composition.solarEfficiencyPct}
                    max={100}
                    color={healthColor(mission.lab.composition.solarEfficiencyPct)}
                  />
                  <MetricBar
                    label="Claridad Óptica (Ojos)"
                    value={mission.lab.composition.opticsClarityPct}
                    max={100}
                    color={healthColor(mission.lab.composition.opticsClarityPct)}
                  />
                  <MetricBar
                    label="Electrónica SRAIM (Radiación/Humedad)"
                    value={mission.lab.composition.electronicsHealthPct}
                    max={100}
                    color={healthColor(mission.lab.composition.electronicsHealthPct)}
                  />
                  <MetricBar
                    label="Tracción Orugas (Barro/Arena)"
                    value={mission.lab.composition.tractionHealthPct}
                    max={100}
                    color={healthColor(mission.lab.composition.tractionHealthPct)}
                  />
                  <KVRow
                    label="Temp. Núcleo SRAIM"
                    value={`${mission.lab.composition.internalTempC.toFixed(1)} °C`}
                  />
                </div>

                <button
                  type="button"
                  style={{ ...styles.btnPrimary, width: '100%', marginTop: 10, justifyContent: 'center' }}
                  onClick={handleRepairRobot}
                >
                  <Wrench size={14} /> Reparar / Limpiar Sensores
                </button>
              </section>

              <section style={styles.card}>
                <div style={styles.sectionHeaderRow}>
                  <h2 style={{ ...styles.cardTitle, margin: 0 }}>Ciclo Solar, Térmica y Enlace LOS</h2>
                  <button
                    type="button"
                    style={mission.lab.solarThermal.autoDayNight ? styles.btnActive : styles.btnSecondary}
                    onClick={() => {
                      mission.lab.solarThermal.autoDayNight = !mission.lab.solarThermal.autoDayNight;
                      setTick((n) => n + 1);
                    }}
                  >
                    {mission.lab.solarThermal.autoDayNight ? <Moon size={12} /> : <Sun size={12} />}
                    {mission.lab.solarThermal.autoDayNight ? 'Auto ON' : 'Auto OFF'}
                  </button>
                </div>

                <div style={{ marginTop: 8 }}>
                  <RigSlider
                    label={`Hora Solar (${mission.lab.solarThermal.sunElevationDeg.toFixed(0)}° elev.)`}
                    value={Number(mission.lab.solarThermal.solarTimeHours.toFixed(1))}
                    min={0}
                    max={24}
                    unit="h"
                    onChange={(v) => {
                      mission.setSolarTime(v);
                      setTick((n) => n + 1);
                    }}
                  />
                </div>

                <div style={{ ...styles.kvGrid, marginTop: 8 }}>
                  <KVRow
                    label="Iluminación Cráter"
                    value={mission.lab.solarThermal.inShadow ? 'EN SOMBRA (Cráter/Noche)' : `SOL DIRECTO (${mission.lab.solarThermal.solarIrradianceWm2} W/m²)`}
                  />
                  <KVRow
                    label="Temp. Ambiental / Núcleo"
                    value={`${mission.lab.solarThermal.ambientTempC} °C / ${mission.lab.composition.internalTempC.toFixed(1)} °C`}
                  />
                  <KVRow
                    label="Solar / Calentador / Neto"
                    value={`+${mission.lab.solarThermal.solarPowerW}W / -${mission.lab.solarThermal.heaterLoadW}W (${mission.lab.solarThermal.netPowerW}W)`}
                  />
                  <KVRow
                    label="Enlace LOS Base"
                    value={
                      mission.lab.commsLOS.hasDirectBaseLOS
                        ? `Directo (${mission.lab.commsLOS.signalStrengthPct}%)`
                        : mission.lab.commsLOS.relayedViaDroneId
                        ? `Vía ${mission.lab.commsLOS.relayedViaDroneId} (${mission.lab.commsLOS.signalStrengthPct}%)`
                        : `Ocluido · Buffer ${mission.lab.commsLOS.storeAndForwardBuffer} paq`
                    }
                  />
                </div>
              </section>

              <section style={styles.card}>
                <h2 style={styles.cardTitle}>Terramecánica (Bekker-Wong) y Fallos HIL</h2>
                <div style={styles.kvGrid}>
                  <KVRow label="Suelo bajo Orugas" value={mission.lab.terramechanics.soilType} />
                  <KVRow
                    label="Hundimiento / Resistencia"
                    value={`${mission.lab.terramechanics.sinkageCm} cm · ${mission.lab.terramechanics.rollingResistanceN} N`}
                  />
                  <KVRow
                    label="Empuje Neto (Drawbar)"
                    value={`${mission.lab.terramechanics.drawbarPullN} N (${mission.lab.terramechanics.mobilityNominal ? 'OK' : 'ATASCO'})`}
                  />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
                  <button
                    type="button"
                    style={mission.lab.faults.leftTrackFault ? styles.btnAlert : styles.btnSecondary}
                    onClick={() => {
                      mission.toggleFault('leftTrackFault');
                      setTick((n) => n + 1);
                    }}
                  >
                    {mission.lab.faults.leftTrackFault ? 'Resolver Fallo Oruga Izq.' : 'Inyectar Fallo Oruga Izquierda'}
                  </button>
                  <button
                    type="button"
                    style={mission.lab.faults.imuDriftEnabled ? styles.btnAlert : styles.btnSecondary}
                    onClick={() => {
                      mission.toggleFault('imuDriftEnabled');
                      setTick((n) => n + 1);
                    }}
                  >
                    {mission.lab.faults.imuDriftEnabled ? 'Resolver Deriva IMU' : 'Inyectar Deriva Giroscopio IMU'}
                  </button>
                  <button
                    type="button"
                    style={mission.lab.faults.stereoFailure ? styles.btnAlert : styles.btnSecondary}
                    onClick={() => {
                      mission.toggleFault('stereoFailure');
                      setTick((n) => n + 1);
                    }}
                  >
                    {mission.lab.faults.stereoFailure ? 'Restaurar Cámara Estéreo' : 'Inyectar Fallo Cámara Estéreo'}
                  </button>
                </div>
              </section>

              <section style={styles.card}>
                <h2 style={styles.cardTitle}>Hardware-in-the-Loop (HIL)</h2>
                <div style={styles.kvGrid}>
                  <KVRow label="IMU Pitch / Roll" value={`${hil.imu_pitch_deg}° / ${hil.imu_roll_deg}°`} />
                  <KVRow label="Deslizamiento Ruedas" value={`${hil.wheel_slip_pct}%`} />
                  <KVRow label="Bus Energía" value={`${hil.bus_voltage_v} V · ${hil.bus_current_a} A`} />
                  <KVRow label="Flujo LiDAR" value={`${hil.lidar_pts_per_sec.toLocaleString()} pts/s`} />
                  <KVRow label="Visibilidad Óptica" value={`${hil.optical_visibility_pct}%`} />
                  <KVRow label="Control Local" value={hil.autonomous_local_mode ? 'AUTÓNOMO' : 'SUPERVISADO'} />
                </div>
                <div style={{ ...styles.btnRow, marginTop: 10 }}>
                  <button type="button" style={styles.btnSecondary} onClick={handleExportHIL}>
                    <Download size={14} /> Exportar HIL
                  </button>
                  <button
                    type="button"
                    style={styles.btnSecondary}
                    onClick={() => loadHilInputRef.current?.click()}
                  >
                    <Upload size={14} /> Importar HIL
                  </button>
                </div>
              </section>

              <section style={styles.card}>
                <div style={styles.sectionHeaderRow}>
                  <h2 style={{ ...styles.cardTitle, margin: 0 }}>Batería de Verificación</h2>
                  <button
                    type="button"
                    style={styles.btnSecondary}
                    onClick={() => setTestResults(runSelfVerificationTests())}
                  >
                    Ejecutar Tests
                  </button>
                </div>
                {testResults ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
                    {testResults.map((res) => (
                      <div key={res.name} style={styles.testRow}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {res.passed ? (
                            <CheckCircle2 size={14} color="#22c55e" />
                          ) : (
                            <XCircle size={14} color="#ef4444" />
                          )}
                          <span style={{ fontSize: 12, fontWeight: 500 }}>{res.name}</span>
                        </div>
                        <div className="font-mono-tabular" style={{ fontSize: 11, color: '#94a3b8', paddingLeft: 20 }}>
                          {res.detail}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{ margin: '8px 0 0 0', fontSize: 12, color: '#94a3b8' }}>
                    Valida SRM O(1), transferencia de Hohmann, roles SRAIM y persistencia JSON.
                  </p>
                )}
              </section>
            </>
          )}

          {leftTab === 'mission' && (
            <>
              <section style={styles.card}>
                <h2 style={styles.cardTitle}>Proyectos Análogos NASA</h2>
                <label style={styles.label}>
                  Escenario de Misión
                  <select
                    style={styles.input}
                    value={mission.lab.missionProfile}
                    onChange={(e) => handleApplyMissionProfile(e.target.value as MissionProfileId)}
                  >
                    <option value="CUSTOM" disabled>
                      Personalizado ({dest.name.toUpperCase()})
                    </option>
                    {NASA_MISSION_PROFILES.map((prof) => (
                      <option key={prof.id} value={prof.id}>
                        {prof.name}
                      </option>
                    ))}
                  </select>
                </label>
                {(() => {
                  const activeProf = NASA_MISSION_PROFILES.find((p) => p.id === mission.lab.missionProfile);
                  if (!activeProf) return null;
                  return (
                    <p style={{ margin: '8px 0 0 0', fontSize: 11, color: '#94a3b8', lineHeight: 1.4 }}>
                      <strong style={{ color: '#e2e8f0' }}>{activeProf.reference}:</strong> {activeProf.description}
                    </p>
                  );
                })()}
              </section>

              <section style={styles.card}>
                <h2 style={styles.cardTitle}>Copia de Mundo y Misión</h2>
                <div style={styles.formGrid}>
                  <label style={styles.label}>
                    Origen
                    <select
                      style={styles.input}
                      value={config.origin}
                      onChange={(e) => {
                        const next = { ...config, origin: e.target.value };
                        setConfig(next);
                        handleStartFresh(true, next);
                      }}
                    >
                      {PLANET_NAMES.map((p) => (
                        <option key={p} value={p}>
                          {p.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label style={styles.label}>
                    Planeta Mundo
                    <select
                      style={styles.input}
                      value={config.destination}
                      onChange={(e) => {
                        const next = { ...config, destination: e.target.value };
                        setConfig(next);
                        handleStartFresh(true, next);
                      }}
                    >
                      {PLANET_NAMES.map((p) => (
                        <option key={p} value={p}>
                          {p.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label style={styles.label}>
                    Tripulación
                    <input
                      type="number"
                      min={1}
                      max={20}
                      style={styles.input}
                      value={config.crew}
                      onChange={(e) =>
                        setConfig({ ...config, crew: Math.max(1, Number(e.target.value) || 1) })
                      }
                    />
                  </label>

                  <label style={styles.label}>
                    Pasos SRM
                    <input
                      type="number"
                      min={5}
                      max={300}
                      style={styles.input}
                      value={config.steps}
                      onChange={(e) =>
                        setConfig({ ...config, steps: Math.max(5, Number(e.target.value) || 36) })
                      }
                    />
                  </label>

                  <label style={styles.label}>
                    Semilla Mundo
                    <input
                      type="number"
                      style={styles.input}
                      value={config.seed}
                      onChange={(e) =>
                        setConfig({ ...config, seed: Number(e.target.value) || 0 })
                      }
                    />
                  </label>

                  <label style={styles.label}>
                    Combustible (%)
                    <input
                      type="number"
                      min={10}
                      max={200}
                      style={styles.input}
                      value={config.fuel}
                      onChange={(e) =>
                        setConfig({ ...config, fuel: Math.max(0, Number(e.target.value) || 100) })
                      }
                    />
                  </label>
                </div>

                <div style={styles.btnRow}>
                  <button
                    type="button"
                    style={styles.btnPrimary}
                    onClick={() => handleStartFresh(true)}
                  >
                    Generar Mundo
                  </button>
                  <button
                    type="button"
                    style={styles.btnSecondary}
                    onClick={() => handleStartFresh(false)}
                  >
                    <RotateCcw size={14} /> Reiniciar t=0
                  </button>
                </div>
              </section>

              <section style={styles.card}>
                <div style={styles.sectionHeaderRow}>
                  <h2 style={{ ...styles.cardTitle, margin: 0 }}>Soporte Vital y Enjambre</h2>
                  <span className="font-mono-tabular" style={{ fontSize: 11, color: mission.life.isNominal ? '#22c55e' : '#ef4444' }}>
                    {mission.life.isNominal ? '● Nominal' : '▲ Alerta'}
                  </span>
                </div>
                <div style={{ marginTop: 8 }}>
                  <MetricBar label="Combustible" value={mission.fuel} max={100} color="#f59e0b" />
                  <MetricBar label="Oxígeno (O2)" value={mission.life.oxygen} max={100} color="#06b6d4" />
                  <MetricBar
                    label="Energía SRAIM"
                    value={mission.sraim.energy}
                    max={mission.lab.powerSizing.batteryCapacityU}
                    color="#22d3ee"
                    suffix=" u"
                  />
                  <MetricBar label="Regolito" value={mission.sraim.regolith} max={200} color="#d97706" suffix=" u" />
                </div>
                <button
                  type="button"
                  style={{ ...styles.btnSecondary, width: '100%', marginTop: 6, justifyContent: 'center' }}
                  onClick={handleResupply}
                >
                  Reabastecer en {dest.name}
                </button>
              </section>

              <section style={styles.card}>
                <h2 style={styles.cardTitle}>Astrodinámica y SRM O(1)</h2>
                <div style={styles.kvGrid}>
                  <KVRow
                    label="Hohmann Δv / Vuelo"
                    value={`${mission.transferDeltaV.toFixed(2)} km/s · ${mission.transferDays.toFixed(0)} d`}
                  />
                  <KVRow label="Δv Aterrizaje" value={`${landingDeltaV(dest).toFixed(2)} km/s`} />
                  <KVRow label="Retardo COM" value={`${delayMin.toFixed(1)} min`} />
                  <KVRow label="SRM t=260h Ref" value={`V=${srmRefCheck.vInst.toFixed(0)} · Sp=${srmRefCheck.sp.toFixed(0)}`} />
                  <KVRow label="SRM Actual" value={`y=${curY}, x=${curX} · V=${currentV.toFixed(0)} · Sp=${currentSp.toFixed(0)}`} />
                </div>
              </section>

              <section style={styles.card}>
                <div style={styles.sectionHeaderRow}>
                  <h2 style={{ ...styles.cardTitle, margin: 0 }}>
                    Hallazgos en {dest.name.toUpperCase()}
                  </h2>
                  <span className="font-mono-tabular" style={{ fontSize: 11, color: '#22d3ee' }}>
                    {mission.lab.surfaceFeatures.filter((f) => f.scanned).length}/{mission.lab.surfaceFeatures.length} escaneados
                  </span>
                </div>
                <p style={{ margin: '6px 0 8px 0', fontSize: 11, color: '#94a3b8', lineHeight: 1.4 }}>
                  Acércate a formaciones geológicas en el mapa 3D para escanearlas y pulsa [G] para tomar muestras.
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
                  {mission.lab.surfaceFeatures.map((feat) => {
                    const distM = Math.hypot(
                      feat.position[0] - mission.shipPos[0],
                      feat.position[1] - mission.shipPos[1]
                    );
                    return (
                      <div key={feat.id} style={styles.testRow}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontSize: 11, fontWeight: 600, color: feat.sampled ? '#86efac' : feat.scanned ? '#22d3ee' : '#e2e8f0' }}>
                            {feat.name}
                          </span>
                          <span className="font-mono-tabular" style={{ fontSize: 10, color: '#94a3b8', whiteSpace: 'nowrap' }}>
                            {distM.toFixed(0)} m
                          </span>
                        </div>
                        <div className="font-mono-tabular" style={{ fontSize: 10, color: feat.accentColor, marginTop: 2 }}>
                          {feat.elementComposition} · {feat.sampled ? 'Muestreado' : feat.scanned ? 'Escaneado' : 'Sin explorar'}
                        </div>
                        {feat.scanned && (
                          <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 2, lineHeight: 1.35 }}>
                            {feat.scientificNote}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            </>
          )}

          {leftTab === 'academy' && (() => {
            const evaluation = mission.evaluateActiveChallenge();
            const stab = mission.lab.stability;
            const forces = mission.lab.forces;
            const sizing = mission.lab.powerSizing;
            const lc = mission.lab.latencyChallenge;
            const rfNow = mission.computeRfSignalAt(mission.shipPos[0], mission.shipPos[1]);
            const activeSpectrum =
              libsView === 'cart' && mission.lab.cartRocks.length > 0
                ? mission.getCartPreviewSpectrum()
                : mission.lab.spectrometer;
            const riskColor =
              stab.tippingRisk === 'RIESGO_VUELCO'
                ? '#ef4444'
                : stab.tippingRisk === 'PRECAUCIÓN_PENDIENTE'
                ? '#f59e0b'
                : '#22c55e';

            const lw = mission.lab.launchWindow;
            const hab = mission.lab.habitat;
            const lwMins = Math.floor(lw.remainingS / 60);
            const lwSecs = Math.floor(lw.remainingS % 60);

            return (
              <>
                {/* Misión Retorno con Ventana de Lanzamiento Contrarreloj */}
                <section style={styles.card}>
                  <div style={styles.sectionHeaderRow}>
                    <h2 style={{ ...styles.cardTitle, margin: 0 }}>
                      <Rocket size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                      Retorno y Ventana Orbital
                    </h2>
                    <span
                      className="font-mono-tabular"
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        color: lw.launched
                          ? '#22c55e'
                          : lw.active && lw.remainingS < 30
                          ? '#ef4444'
                          : lw.active
                          ? '#f59e0b'
                          : '#94a3b8',
                      }}
                    >
                      {lw.launched
                        ? 'EN ÓRBITA'
                        : lw.active
                        ? `T-${String(lwMins).padStart(2, '0')}:${String(lwSecs).padStart(2, '0')}`
                        : lw.outcome !== 'NONE'
                        ? lw.outcome
                        : 'LISTO (150s)'}
                    </span>
                  </div>

                  <p style={{ margin: '6px 0 8px 0', fontSize: 11, color: '#94a3b8', lineHeight: 1.4 }}>
                    {lw.summary}
                  </p>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {[
                      {
                        ok: hab.samplesStoredInShip >= lw.targetSamples,
                        label: `Muestras en Laboratorio Nave (${hab.samplesStoredInShip}/${lw.targetSamples})`,
                      },
                      {
                        ok: hab.isSheltered,
                        label: hab.isSheltered ? 'WALL-E dentro de bahía' : 'Subir WALL-E a Cabina AngelSpace',
                      },
                      {
                        ok: hab.airlockSealed,
                        label: hab.airlockSealed ? 'Compuerta / rampa sellada' : 'Cerrar y sellar compuerta',
                      },
                    ].map((item) => (
                      <div key={item.label} style={styles.testRow}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: item.ok ? '#86efac' : '#e2e8f0' }}>
                          {item.ok ? <CheckCircle2 size={12} color="#22c55e" /> : <Clock size={12} color="#64748b" />}
                          {item.label}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div style={{ ...styles.btnRow, marginTop: 10 }}>
                    <button
                      type="button"
                      style={lw.active ? styles.btnAlert : styles.btnSecondary}
                      onClick={() => {
                        if (lw.active || lw.launched) {
                          mission.cancelLaunchWindow();
                          setStatusNotice('Ventana de lanzamiento cancelada.');
                        } else {
                          mission.startLaunchWindow(150);
                          wallyAudio.playTelemetryBlip(720, 0.12, 0.1);
                          setStatusNotice('¡Contrarreloj de retorno iniciado (150s)!');
                        }
                        setTick((n) => n + 1);
                      }}
                    >
                      <Clock size={13} />
                      {lw.active || lw.launched ? 'Cancelar / Reset' : 'Iniciar Contrarreloj'}
                    </button>
                    <button
                      type="button"
                      style={styles.btnPrimary}
                      onClick={() => {
                        const res = mission.triggerEmergencyLaunch();
                        if (res.success) {
                          wasLaunchedRef.current = true;
                          wallyAudio.playLaunchSequence();
                        }
                        setStatusNotice(res.message);
                        setTick((n) => n + 1);
                      }}
                    >
                      <Flame size={13} /> Despegue
                    </button>
                  </div>
                </section>

                {/* 7. Cuaderno de Misión y Rúbrica Automática */}
                <section style={styles.card}>
                  <div style={styles.sectionHeaderRow}>
                    <h2 style={{ ...styles.cardTitle, margin: 0 }}>
                      <Award size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                      Cuaderno y Rúbrica
                    </h2>
                    <span
                      className="font-mono-tabular"
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: evaluation.score >= 75 ? '#22c55e' : evaluation.score >= 50 ? '#f59e0b' : '#cbd5e1',
                      }}
                    >
                      {evaluation.score}/{evaluation.maxScore} · {evaluation.gradeLabel}
                    </span>
                  </div>

                  <label style={{ ...styles.label, marginTop: 8 }}>
                    Práctica Activa
                    <select
                      style={styles.input}
                      value={mission.lab.activeChallengeId}
                      onChange={(e) => {
                        mission.lab.activeChallengeId = e.target.value as MissionChallengeId;
                        setTick((n) => n + 1);
                      }}
                    >
                      <option value="SHACKLETON_ICE">Práctica 1 · Muestreo Polar y LIBS</option>
                      <option value="JEZERO_RF_SURVEY">Práctica 2 · SLAM, Enlace RF y CoM</option>
                      <option value="STORM_LATENCY_SURVIVAL">Práctica 3 · Latencia Tierra–Marte y Refugio</option>
                    </select>
                  </label>

                  <p style={{ margin: '8px 0', fontSize: 11, color: '#94a3b8', lineHeight: 1.4 }}>
                    {evaluation.description}
                  </p>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {evaluation.criteria.map((c) => (
                      <div key={c.label} style={styles.testRow}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: c.met ? '#86efac' : '#e2e8f0' }}>
                            {c.met ? <CheckCircle2 size={12} color="#22c55e" /> : <Clock size={12} color="#64748b" />}
                            {c.label}
                          </span>
                          <span className="font-mono-tabular" style={{ fontSize: 10, color: '#22d3ee', whiteSpace: 'nowrap' }}>
                            {c.progressText} ({c.points}/{c.maxPoints})
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    style={{ ...styles.btnPrimary, width: '100%', marginTop: 10, justifyContent: 'center' }}
                    onClick={() => handleDownloadChallengeReport(evaluation)}
                  >
                    <Download size={14} /> Descargar Reporte Práctica (.txt)
                  </button>
                </section>

                {/* 1 & 5. Estabilidad CoM y Fuerzas Mecánicas 3D */}
                <section style={styles.card}>
                  <div style={styles.sectionHeaderRow}>
                    <h2 style={{ ...styles.cardTitle, margin: 0 }}>
                      <Compass size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                      Estabilidad CoM y Fuerzas 3D
                    </h2>
                    <button
                      type="button"
                      style={layers.showForceVectors ? styles.btnActive : styles.btnSecondary}
                      onClick={() => setLayers((l) => ({ ...l, showForceVectors: !l.showForceVectors }))}
                    >
                      <Layers size={12} /> {layers.showForceVectors ? 'Fuerzas ON' : 'Fuerzas 3D'}
                    </button>
                  </div>

                  <div style={{ marginTop: 8 }}>
                    <SlopeStabilityDiagram
                      slopeDeg={forces.slopeDeg}
                      criticalRollDeg={stab.criticalRollDeg}
                      comHeightM={stab.comHeightM}
                      riskColor={riskColor}
                    />
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '6px 0' }}>
                    <span className="font-mono-tabular" style={{ fontSize: 11, fontWeight: 700, color: riskColor }}>
                      {stab.tippingRisk}
                    </span>
                    <span className="font-mono-tabular" style={{ fontSize: 11, color: '#e2e8f0' }}>
                      Margen {stab.stabilityMarginPct.toFixed(0)}% (Crít. {stab.criticalRollDeg.toFixed(1)}°)
                    </span>
                  </div>

                  <div style={styles.kvGrid}>
                    <KVRow label="Masa / Altura CoM" value={`${stab.totalMassKg.toFixed(1)} kg · ${stab.comHeightM.toFixed(2)} m`} />
                    <KVRow label="Peso W / Normal N" value={`${forces.weightN.toFixed(0)} N / ${forces.normalN.toFixed(0)} N`} />
                    <KVRow label="Resistencia Fr / Drawbar" value={`${forces.rollingResistanceN.toFixed(0)} N / ${forces.drawbarPullN.toFixed(0)} N`} />
                  </div>
                </section>

                {/* 2. Espectrómetro Láser LIBS */}
                <section style={styles.card}>
                  <div style={styles.sectionHeaderRow}>
                    <h2 style={{ ...styles.cardTitle, margin: 0 }}>
                      <BarChart3 size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                      Espectrómetro Láser LIBS
                    </h2>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        style={libsView === 'ship' ? styles.camBtnActive : styles.camBtnIdle}
                        onClick={() => setLibsView('ship')}
                      >
                        Nave ({mission.lab.spectrometer.analyzedCount})
                      </button>
                      <button
                        type="button"
                        style={libsView === 'cart' ? styles.camBtnActive : styles.camBtnIdle}
                        onClick={() => setLibsView('cart')}
                      >
                        Carrito ({mission.lab.cartRocks.length})
                      </button>
                    </div>
                  </div>

                  <div style={{ marginTop: 8 }}>
                    <LibsSpectrumChart spectrum={activeSpectrum} />
                  </div>

                  <div style={{ ...styles.kvGrid, marginTop: 8 }}>
                    <KVRow label="Mineral Dominante" value={activeSpectrum.dominantMineral} />
                    <KVRow
                      label="Hidratación H₂O / Masa"
                      value={`${activeSpectrum.hydrationPct}% · ${activeSpectrum.analyzedMassKg.toFixed(1)} kg`}
                    />
                  </div>
                </section>

                {/* 3. Reto de Latencia Real Tierra–Marte */}
                <section style={styles.card}>
                  <div style={styles.sectionHeaderRow}>
                    <h2 style={{ ...styles.cardTitle, margin: 0 }}>
                      <Clock size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                      Reto Latencia Tierra–Marte
                    </h2>
                    <button
                      type="button"
                      style={lc.enabled ? styles.btnAlert : styles.btnSecondary}
                      onClick={() => {
                        mission.lab.latencyChallenge.enabled = !mission.lab.latencyChallenge.enabled;
                        setStatusNotice(
                          mission.lab.latencyChallenge.enabled
                            ? `Reto Latencia Real activo (${mission.lab.latencyChallenge.delayS}s): programa comandos en cola.`
                            : 'Reto de Latencia desactivado: conducción instantánea restaurada.'
                        );
                        setTick((n) => n + 1);
                      }}
                    >
                      {lc.enabled ? 'Desactivar Reto' : 'Activar Reto'}
                    </button>
                  </div>

                  <div style={{ marginTop: 8 }}>
                    <RigSlider
                      label="Retardo unidireccional simulado"
                      value={lc.delayS}
                      min={1}
                      max={20}
                      unit=" s"
                      onChange={(v) => {
                        mission.lab.latencyChallenge.delayS = v;
                        setTick((n) => n + 1);
                      }}
                    />
                  </div>

                  <div style={{ ...styles.weatherGrid, marginTop: 8 }}>
                    {(
                      [
                        ['FWD', 2.0, 'Avanzar 2s'],
                        ['BACK', 1.5, 'Retroceder 1.5s'],
                        ['LEFT', 1.0, 'Girar Izq 1s'],
                        ['RIGHT', 1.0, 'Girar Der 1s'],
                        ['GRAB', 0.5, 'Recoger Roca'],
                        ['PHOTO', 0.2, 'Tomar Foto'],
                      ] as Array<[DelayedActionKind, number, string]>
                    ).map(([act, dur, label]) => (
                      <button
                        key={act}
                        type="button"
                        style={styles.btnSecondary}
                        onClick={() => {
                          mission.queueDelayedCommand(act, dur);
                          setTick((n) => n + 1);
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="font-mono-tabular" style={{ fontSize: 10, color: '#94a3b8', marginTop: 8 }}>
                    Cola de transmisión ({lc.executedCount} ejecutado(s)):
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4, maxHeight: 110, overflowY: 'auto' }}>
                    {lc.queue.length === 0 ? (
                      <div style={{ fontSize: 11, color: '#64748b' }}>Sin comandos programados aún.</div>
                    ) : (
                      [...lc.queue].reverse().map((item) => {
                        const remS = Math.max(0, (item.executeAtMs - Date.now()) / 1000);
                        return (
                          <div key={item.id} style={styles.kvItem} className="font-mono-tabular">
                            <span style={{ color: '#e2e8f0', fontSize: 11 }}>{item.label}</span>
                            <span style={{ color: item.status === 'EJECUTADO' ? '#22c55e' : '#f59e0b', fontSize: 10, fontWeight: 700 }}>
                              {item.status === 'EJECUTADO' ? 'EJECUTADO' : `T-${remS.toFixed(1)}s`}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </section>

                {/* 4. Dimensionamiento Solar y Batería */}
                <section style={styles.card}>
                  <h2 style={styles.cardTitle}>
                    <Sliders size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                    Dimensionamiento Solar y Batería
                  </h2>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <RigSlider
                      label="Área Panel Solar"
                      value={sizing.solarPanelAreaM2}
                      min={0.8}
                      max={4.0}
                      step={0.2}
                      unit=" m²"
                      onChange={(v) => {
                        mission.setPowerSizing(v, sizing.batteryCapacityU);
                        setTick((n) => n + 1);
                      }}
                    />
                    <RigSlider
                      label="Capacidad Batería SRAIM"
                      value={sizing.batteryCapacityU}
                      min={80}
                      max={300}
                      step={10}
                      unit=" u"
                      onChange={(v) => {
                        mission.setPowerSizing(sizing.solarPanelAreaM2, v);
                        setTick((n) => n + 1);
                      }}
                    />
                  </div>
                  <div style={{ ...styles.kvGrid, marginTop: 8 }}>
                    <KVRow label="Autonomía Nocturna" value={`${sizing.autonomyHoursNight.toFixed(1)} h`} />
                    <KVRow label="Arrastre Eólico Panel" value={`x${sizing.panelDragFactor.toFixed(2)}`} />
                    <KVRow label="Veredicto Diseño" value={sizing.designVerdict} />
                  </div>
                </section>

                {/* 6. Planificador de Enlace RF 3D y Dron Relevo */}
                <section style={styles.card}>
                  <div style={styles.sectionHeaderRow}>
                    <h2 style={{ ...styles.cardTitle, margin: 0 }}>
                      <Radio size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                      Planificador RF 3D y Relevo
                    </h2>
                    <button
                      type="button"
                      style={layers.showRfHeatmap ? styles.btnActive : styles.btnSecondary}
                      onClick={() => setLayers((l) => ({ ...l, showRfHeatmap: !l.showRfHeatmap }))}
                    >
                      {layers.showRfHeatmap ? 'Mapa RF ON' : 'Mapa RF 3D'}
                    </button>
                  </div>
                  <div style={{ ...styles.kvGrid, marginTop: 8 }}>
                    <KVRow
                      label="Señal en Posición Actual"
                      value={`${rfNow.strength}% (${rfNow.mode === 'DIRECT' ? 'Enlace Directo' : rfNow.mode === 'RELAY' ? 'Vía Dron Relevo' : 'Zona Ciega'})`}
                    />
                  </div>
                  <button
                    type="button"
                    style={{ ...styles.btnPrimary, width: '100%', marginTop: 8, justifyContent: 'center' }}
                    onClick={() => {
                      const msg = mission.deployRelayNearRover();
                      setStatusNotice(msg);
                      setTick((n) => n + 1);
                    }}
                  >
                    <Radio size={14} /> Posicionar Dron Relevo
                  </button>
                </section>
              </>
            );
          })()}
        </aside>

        {/* Center 3D World Viewport */}
        <section style={styles.viewportCol}>
          <div style={styles.viewportCard}>
            <WallyScene3D
              mission={mission}
              shipOverridePos={shipOverridePos}
              layers={layers}
              cameraPreset={cameraPreset}
              cameraPresetTrigger={cameraPresetTrigger}
              onCapturePhotoRef={setCapturePhotoRef}
              onExportViewportRef={setExportViewportRef}
            />

            {/* Top Viewport Overlays: Launch Window Countdown & Lava Tube Shield */}
            {(mission.lab.launchWindow.active ||
              mission.lab.launchWindow.launched ||
              mission.lab.launchWindow.outcome !== 'NONE') && (
              <div
                style={{
                  ...styles.launchBanner,
                  borderColor: mission.lab.launchWindow.launched
                    ? '#22c55e'
                    : mission.lab.launchWindow.remainingS < 30
                    ? '#ef4444'
                    : '#f59e0b',
                }}
                className="font-mono-tabular"
              >
                <Rocket
                  size={14}
                  color={
                    mission.lab.launchWindow.launched
                      ? '#22c55e'
                      : mission.lab.launchWindow.remainingS < 30
                      ? '#ef4444'
                      : '#f59e0b'
                  }
                />
                <span>
                  {mission.lab.launchWindow.launched
                    ? `ASCENSO ORBITAL ${(mission.lab.launchWindow.launchProgress * 100).toFixed(0)}%`
                    : mission.lab.launchWindow.active
                    ? `VENTANA T-${String(Math.floor(mission.lab.launchWindow.remainingS / 60)).padStart(2, '0')}:${String(Math.floor(mission.lab.launchWindow.remainingS % 60)).padStart(2, '0')}`
                    : mission.lab.launchWindow.outcome}
                </span>
                <span style={{ color: '#94a3b8' }}>
                  · Muestras {mission.lab.habitat.samplesStoredInShip}/3 ·{' '}
                  {mission.lab.habitat.isSheltered ? 'En Bahía' : 'Fuera'} ·{' '}
                  {mission.lab.habitat.airlockSealed ? 'Sellada' : 'Abierta'}
                </span>
                {mission.lab.launchWindow.active &&
                  mission.lab.habitat.isSheltered &&
                  mission.lab.habitat.airlockSealed &&
                  mission.lab.habitat.samplesStoredInShip >= 3 && (
                    <button
                      type="button"
                      style={{ ...styles.btnPrimary, padding: '2px 8px', fontSize: 10 }}
                      onClick={() => {
                        const res = mission.triggerEmergencyLaunch();
                        if (res.success) {
                          wasLaunchedRef.current = true;
                          wallyAudio.playLaunchSequence();
                        }
                        setStatusNotice(res.message);
                        setTick((n) => n + 1);
                      }}
                    >
                      Despegar Ahora
                    </button>
                  )}
              </div>
            )}

            {(mission.lab.lavaTube.inside || mission.lab.lavaTube.nearbyTubeId) && (
              <div style={styles.tubeBanner} className="font-mono-tabular">
                <Mountain size={13} color={mission.lab.lavaTube.inside ? '#22c55e' : '#f59e0b'} />
                <span>
                  {mission.lab.lavaTube.inside
                    ? `${mission.lab.lavaTube.activeTubeName ?? 'Tubo de Lava'} · RAD 0%`
                    : `${mission.lab.lavaTube.nearbyTubeName ?? 'Caverna'} cerca`}
                </span>
                <button
                  type="button"
                  style={{ ...styles.camBtnActive, padding: '2px 7px', fontSize: 10 }}
                  onClick={() => {
                    const res = mission.toggleLavaTubeShelter();
                    if (res.success) wallyAudio.playDiscoveryChime(res.inside);
                    setStatusNotice(res.message);
                    setTick((n) => n + 1);
                  }}
                >
                  {mission.lab.lavaTube.inside ? 'Salir' : 'Refugiarse'}
                </button>
                <button
                  type="button"
                  style={{ ...styles.btnSecondary, padding: '2px 7px', fontSize: 10 }}
                  onClick={() => {
                    const res = mission.dropMeshBeacon();
                    if (res.success) wallyAudio.playBeaconDrop();
                    setStatusNotice(res.message);
                    setTick((n) => n + 1);
                  }}
                >
                  Baliza [B]
                </button>
              </div>
            )}

            {/* Binocular Optical Reticle HUD when viewing through WALL-E's Eyes */}
            {cameraPreset === 'eye_cam' && (
              <div
                style={{
                  ...styles.eyeCamOverlay,
                  backgroundColor:
                    mission.lab.weather.condition === 'SANDSTORM'
                      ? `rgba(180, 95, 25, ${0.12 + (100 - mission.lab.composition.opticsClarityPct) * 0.0045})`
                      : mission.lab.weather.condition === 'RAIN'
                      ? `rgba(25, 65, 110, ${0.10 + (100 - mission.lab.composition.opticsClarityPct) * 0.0035})`
                      : mission.lab.weather.condition === 'RADIATION'
                      ? 'rgba(130, 20, 60, 0.16)'
                      : `rgba(120, 100, 80, ${Math.max(0, (100 - mission.lab.composition.opticsClarityPct) * 0.003)})`,
                  borderColor:
                    mission.lab.composition.dangerLevel === 'CRÍTICO'
                      ? 'rgba(239, 68, 68, 0.75)'
                      : 'rgba(6, 182, 212, 0.35)',
                }}
              >
                <div style={styles.eyeCamCrosshair}>
                  <div style={styles.eyeCamReticleCircle} />
                </div>
                <div style={styles.eyeCamBottomHud} className="font-mono-tabular">
                  <span>OJOS WALL-E · {headingDeg.toFixed(0)}°</span>
                  <span>·</span>
                  <span>ÓPTICA {hil.optical_visibility_pct}%</span>
                  <span>·</span>
                  <span>{mission.lab.composition.dangerLevel}</span>
                  <span>·</span>
                  <span>[ESPACIO] FOTO</span>
                </div>
              </div>
            )}

            {/* Aerial Scout Drone FPV Reticle HUD */}
            {cameraPreset === 'drone_cam' && (
              <div style={{ ...styles.eyeCamOverlay, borderColor: 'rgba(245, 158, 11, 0.45)' }}>
                <div style={styles.eyeCamCrosshair}>
                  <div style={{ ...styles.eyeCamReticleCircle, borderColor: 'rgba(245, 158, 11, 0.55)', borderRadius: 6 }} />
                </div>
                <div style={{ ...styles.eyeCamBottomHud, borderColor: '#f59e0b', color: '#fde68a' }} className="font-mono-tabular">
                  <span>{mission.lab.scoutDrone.vehicleLabel.toUpperCase()}</span>
                  <span>·</span>
                  <span>BAT {mission.lab.scoutDrone.batteryPct.toFixed(0)}%</span>
                  <span>·</span>
                  <span>TALUD {mission.lab.scoutDrone.aheadSlopeDeg.toFixed(1)}°</span>
                  <span>·</span>
                  <span>[ESPACIO] FOTO AÉREA</span>
                </div>
              </div>
            )}
          </div>

          {statusNotice && (
            <div style={styles.noticeBar}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{statusNotice}</span>
              <button
                type="button"
                aria-label="Cerrar aviso"
                onClick={() => setStatusNotice(null)}
                style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', display: 'inline-flex', padding: 2 }}
              >
                <X size={13} />
              </button>
            </div>
          )}

          {/* Bottom Edge Controls: Playback, Camera Dropdown & World/Layers Dropdown */}
          <div style={styles.playbackBar}>
            <div style={styles.btnRow}>
              <button type="button" style={styles.btnPrimary} onClick={handleTogglePlay}>
                {isPlaying ? <Pause size={14} /> : <Play size={14} />}
                {isPlaying ? 'Pausar' : mission.t >= mission.config.steps ? 'Reiniciar' : 'Simular'}
              </button>
              <button
                type="button"
                style={styles.btnSecondary}
                onClick={handleStep}
              >
                <SkipForward size={14} /> +1 (t={mission.t})
              </button>
              <button
                type="button"
                style={{
                  ...styles.btnSecondary,
                  opacity: mission.t >= mission.config.steps ? 0.45 : 1,
                }}
                onClick={handleRunAll}
                disabled={mission.t >= mission.config.steps}
              >
                <FastForward size={14} /> Fin
              </button>
              <button
                type="button"
                style={isAnimatingPath ? styles.btnActive : styles.btnSecondary}
                onClick={handleToggleAnimatePath}
              >
                <Sparkles size={14} /> {isAnimatingPath ? 'Detener' : 'Trayectoria'}
              </button>
              <button
                type="button"
                style={styles.btnSecondary}
                onClick={() => exportViewportFnRef.current?.()}
              >
                <Download size={14} /> PNG
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <select
                aria-label="Vista de cámara"
                style={styles.toolbarSelect}
                value={cameraPreset}
                onChange={(e) => {
                  setCameraPreset(e.target.value as CameraPreset);
                  setCameraPresetTrigger((n) => n + 1);
                }}
              >
                <option value="follow_ship">Vista: Seguir Nave</option>
                <option value="eye_cam">Vista: Ojos de WALL-E</option>
                <option value="drone_cam">Vista: Dron Aéreo</option>
                <option value="orbital">Vista: Orbital</option>
                <option value="slam_top">Vista: Mapa SLAM</option>
              </select>

              <div ref={worldMenuRef} style={{ position: 'relative' }}>
                <button
                  type="button"
                  style={worldMenuOpen ? styles.btnActive : styles.btnSecondary}
                  onClick={() => setWorldMenuOpen((o) => !o)}
                >
                  <Layers size={13} />
                  <span>{dest.name.toUpperCase()} · {mission.lab.composition.dangerLevel}</span>
                  <ChevronDown size={13} />
                </button>

                {worldMenuOpen && (
                  <div style={styles.worldPopover}>
                    <div style={styles.sectionHeaderRow}>
                      <span style={{ fontSize: 11, fontWeight: 600, color: '#f8fafc' }}>
                        Mundo {dest.name.toUpperCase()} (152×152 m)
                      </span>
                      <DangerBadge level={mission.lab.composition.dangerLevel} />
                    </div>
                    <div className="font-mono-tabular" style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>
                      SLAM {mission.lab.slamPoints.length} pts · Objetivo: {nearestTarget.name} ({nearestTarget.distanceM.toFixed(0)} m)
                    </div>
                    <div className="font-mono-tabular" style={{ fontSize: 11, color: '#cbd5e1', marginTop: 2 }}>
                      Clima: {mission.lab.weather.condition} · {mission.lab.weather.windSpeedMs} m/s
                    </div>

                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                      <button
                        type="button"
                        style={styles.btnSecondary}
                        onClick={() => {
                          const msg =
                            mission.lab.habitat.isSheltered || mission.lab.habitat.isOnRamp
                              ? mission.exitSpaceship()
                              : mission.boardSpaceship();
                          setStatusNotice(msg);
                          setTick((n) => n + 1);
                        }}
                      >
                        {mission.lab.habitat.isSheltered ? 'Bajar de Nave' : 'Subir a Nave'}
                      </button>
                      {mission.lab.weather.condition !== 'CLEAR' && (
                        <button
                          type="button"
                          style={styles.btnSecondary}
                          onClick={() => handleSetWeather('CLEAR')}
                        >
                          Despejar Clima
                        </button>
                      )}
                    </div>

                    <div style={{ borderTop: '1px solid #1e293b', marginTop: 8, paddingTop: 8 }}>
                      <div style={{ fontSize: 11, fontWeight: 600, color: '#94a3b8', marginBottom: 6 }}>
                        Capas visibles en 3D
                      </div>
                      <div style={styles.layerChecklistGrid}>
                        {(
                          [
                            ['showSlam', 'SLAM 3D'],
                            ['showObstacles', 'Rocas'],
                            ['showMeshLinks', 'Malla RF'],
                            ['showLidarSweep', 'LiDAR'],
                            ['showForceVectors', 'Fuerzas 3D'],
                            ['showRfHeatmap', 'Mapa RF'],
                          ] as Array<[keyof SceneLayers, string]>
                        ).map(([key, label]) => (
                          <label key={key} style={styles.layerCheckboxItem}>
                            <input
                              type="checkbox"
                              checked={layers[key]}
                              onChange={() => setLayers((l) => ({ ...l, [key]: !l[key] }))}
                              style={{ accentColor: '#06b6d4' }}
                            />
                            <span>{label}</span>
                          </label>
                        ))}
                      </div>
                      {layers.showForceVectors && (
                        <div className="font-mono-tabular" style={{ marginTop: 6, fontSize: 10, color: '#94a3b8' }}>
                          W {mission.lab.forces.weightN.toFixed(0)}N (Rojo) · N {mission.lab.forces.normalN.toFixed(0)}N (Verde) · Fr {mission.lab.forces.rollingResistanceN.toFixed(0)}N (Ámbar) · Fnet {mission.lab.forces.drawbarPullN.toFixed(0)}N (Cian)
                        </div>
                      )}
                      {layers.showRfHeatmap && (
                        <div className="font-mono-tabular" style={{ marginTop: 4, fontSize: 10, color: '#94a3b8' }}>
                          RF: Verde=Directo · Azul=Relevo · Rojo=Zona Ciega
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <span className="font-mono-tabular" style={{ fontSize: 11, color: '#06b6d4', fontWeight: 600 }}>
                {mission.lab.manualControlActive ? 'MANUAL' : PHASE_LABELS[mission.phase] ?? mission.phase}
              </span>
            </div>
          </div>
        </section>

        {/* Right Photo Gallery, Validation Metrics & Log */}
        <aside style={styles.sidebar}>
          <section style={styles.card}>
            <div style={styles.sectionHeaderRow}>
              <h2 style={{ ...styles.cardTitle, margin: 0 }}>Fotos por Ojos de WALL-E ({photos.length})</h2>
              <button
                type="button"
                style={styles.btnSecondary}
                onClick={() => triggerEyePhoto(undefined, sendPhoto)}
              >
                <Camera size={13} /> Capturar
              </button>
            </div>
            {photos.length === 0 ? (
              <p style={{ margin: '8px 0 0 0', fontSize: 12, color: '#64748b' }}>
                Pulsa &quot;Capturar&quot; o [Espacio] para tomar fotos desde las lentes ópticas de WALL-E.
              </p>
            ) : (
              <div style={styles.photoGallery}>
                {photos.map((p) => (
                  <div key={p.id} style={styles.photoCard}>
                    <img
                      src={p.dataUrl}
                      alt={p.caption}
                      style={{ width: '100%', aspectRatio: '16 / 10', objectFit: 'cover', borderRadius: 4, display: 'block' }}
                    />
                    <div style={styles.photoMetaRow} className="font-mono-tabular">
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {p.planet.toUpperCase()} ({p.x},{p.y}) · {p.headingDeg}°
                      </span>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => handleOpenPostcard(p)}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: '#f59e0b',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 2,
                            padding: 0,
                            fontSize: 10,
                            fontWeight: 600,
                          }}
                          title="Generar Postal Científica PNG"
                        >
                          <Image size={12} /> Postal
                        </button>
                        <a
                          href={p.dataUrl}
                          download={`${p.id}.jpg`}
                          style={{ color: '#06b6d4', display: 'inline-flex', alignItems: 'center' }}
                          title="Descargar foto"
                        >
                          <Download size={12} />
                        </a>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section style={styles.card}>
            <div style={styles.sectionHeaderRow}>
              <h2 style={{ ...styles.cardTitle, margin: 0 }}>
                <Activity size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                Consola OpenMCT ({mission.lab.experimentLog.length} reg.)
              </h2>
              <button type="button" style={styles.btnSecondary} onClick={handleExportCSV}>
                <Download size={13} /> CSV Datos
              </button>
            </div>
            <div style={{ ...styles.kpiRow, marginTop: 10 }}>
              <div style={styles.kpiBlock}>
                <div style={styles.kpiLabel}>Cobertura 3D</div>
                <div style={styles.kpiValue} className="font-mono-tabular">
                  {mission.lab.coveragePct.toFixed(1)}
                  <span style={styles.kpiUnit}>%</span>
                </div>
              </div>
              <div style={styles.kpiBlock}>
                <div style={styles.kpiLabel}>Hundimiento</div>
                <div style={styles.kpiValue} className="font-mono-tabular">
                  {mission.lab.terramechanics.sinkageCm.toFixed(1)}
                  <span style={styles.kpiUnit}>cm</span>
                </div>
              </div>
              <div style={styles.kpiBlock}>
                <div style={styles.kpiLabel}>Señal LOS</div>
                <div style={styles.kpiValue} className="font-mono-tabular">
                  {mission.lab.commsLOS.signalStrengthPct}
                  <span style={styles.kpiUnit}>%</span>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 4, marginTop: 10 }}>
              {(
                [
                  ['energy_slam', 'Energía / SLAM'],
                  ['power_thermal', 'Solar / Térmica'],
                  ['terra_comms', 'Desliz. / LOS'],
                ] as Array<[ChartChannelMode, string]>
              ).map(([modeKey, label]) => (
                <button
                  key={modeKey}
                  type="button"
                  onClick={() => setChartMode(modeKey)}
                  style={chartMode === modeKey ? styles.camBtnActive : styles.camBtnIdle}
                >
                  {label}
                </button>
              ))}
            </div>

            <div style={{ marginTop: 8 }}>
              <div style={styles.chartCaption}>
                {chartMode === 'energy_slam'
                  ? 'Energía SRAIM (Cian) vs Cobertura SLAM (Ámbar)'
                  : chartMode === 'power_thermal'
                  ? 'Solar W (Verde) · Calentador W (Ámbar) · Temp °C (Rojo)'
                  : 'Deslizamiento % (Ámbar) · Hundimiento (Cian) · LOS % (Verde)'}
              </div>
              <TelemetrySparkChart
                history={mission.lab.history}
                mode={chartMode}
                batteryMax={mission.lab.powerSizing.batteryCapacityU}
              />
            </div>
          </section>

          <section style={{ ...styles.card, flex: 1, display: 'flex', flexDirection: 'column', minHeight: 160 }}>
            <h2 style={styles.cardTitle}>
              <Radio size={12} style={{ marginRight: 6, verticalAlign: 'middle' }} />
              Telemetría y Eventos ({mission.log.length})
            </h2>
            <div style={styles.logContainer} className="font-mono-tabular">
              {mission.log.length === 0 ? (
                <div style={{ color: '#64748b' }}>Sin eventos aún.</div>
              ) : (
                [...mission.log].reverse().map((line, i) => {
                  const isAlert =
                    line.includes('HAZARD') ||
                    line.includes('SHELTER') ||
                    line.includes('HIL_FAULT') ||
                    line.includes('AUTONOMOUS_LOCAL') ||
                    line.includes('RADIACIÓN') ||
                    line.includes('TORMENTA_ARENA') ||
                    line.includes('LLUVIA') ||
                    line.includes('LAUNCH_FAILED');
                  const isHighlight =
                    line.includes('REPLICATE') ||
                    line.includes('EYE_CAM') ||
                    line.includes('ARM_GRAB') ||
                    line.includes('MANTENIMIENTO') ||
                    line.includes('HABITAT') ||
                    line.includes('HANGAR_SERVICE') ||
                    line.includes('LAB_DEPOSIT') ||
                    line.includes('PERFIL_NASA') ||
                    line.includes('LATENCY_') ||
                    line.includes('RF_PLANNER') ||
                    line.includes('LAVA_TUBE') ||
                    line.includes('BEACON') ||
                    line.includes('SCOUT_') ||
                    line.includes('LAUNCH_') ||
                    line.includes('CLIMA');
                  return (
                    <div
                      key={i}
                      style={{
                        color: isAlert ? '#f87171' : isHighlight ? '#22d3ee' : '#cbd5e1',
                        padding: '3px 0',
                        borderBottom: '1px solid #161e2e',
                      }}
                    >
                      {line}
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </aside>
      </main>

      {/* Astrobiology Field Log Postcard Modal */}
      {postcardModal && (
        <div style={styles.modalBackdrop} onClick={() => setPostcardModal(null)}>
          <div style={styles.modalCard} onClick={(e) => e.stopPropagation()}>
            <div style={styles.sectionHeaderRow}>
              <h2 style={{ ...styles.cardTitle, margin: 0 }}>
                <Image size={14} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                Bitácora de Astrobiología · Postal Científica
              </h2>
              <button
                type="button"
                aria-label="Cerrar postal"
                onClick={() => setPostcardModal(null)}
                style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 4 }}
              >
                <X size={16} />
              </button>
            </div>
            <img
              src={postcardModal.dataUrl}
              alt={`Postal científica ${postcardModal.photo.planet}`}
              style={{ width: '100%', borderRadius: 6, border: '1px solid #334155', marginTop: 10, display: 'block' }}
            />
            <div style={{ ...styles.btnRow, marginTop: 12, justifyContent: 'flex-end' }}>
              <button
                type="button"
                style={styles.btnSecondary}
                onClick={() => setPostcardModal(null)}
              >
                Cerrar
              </button>
              <a
                href={postcardModal.dataUrl}
                download={`postal_${postcardModal.photo.planet}_${postcardModal.photo.id}.png`}
                style={{ ...styles.btnPrimary, textDecoration: 'none' }}
              >
                <Download size={14} /> Descargar Postal PNG
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function healthColor(pct: number): string {
  if (pct < 35) return '#ef4444';
  if (pct < 65) return '#f97316';
  if (pct < 85) return '#f59e0b';
  return '#22c55e';
}

function DangerBadge({ level }: { level: DangerLevel }) {
  const palette: Record<DangerLevel, { bg: string; border: string; text: string }> = {
    SEGURO: { bg: '#052e16', border: '#22c55e', text: '#86efac' },
    PRECAUCIÓN: { bg: '#451a03', border: '#f59e0b', text: '#fde68a' },
    PELIGROSO: { bg: '#431407', border: '#f97316', text: '#fdba74' },
    CRÍTICO: { bg: '#450a0a', border: '#ef4444', text: '#fca5a5' },
  };
  const c = palette[level];
  return (
    <span
      className="font-mono-tabular"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        backgroundColor: c.bg,
        border: `1px solid ${c.border}`,
        color: c.text,
        borderRadius: 4,
        padding: '2px 7px',
        fontSize: 10,
        fontWeight: 700,
        whiteSpace: 'nowrap',
      }}
    >
      {level === 'SEGURO' ? <ShieldCheck size={11} /> : <AlertTriangle size={11} />}
      {level}
    </span>
  );
}

function RigSlider({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit: string;
  onChange: (val: number) => void;
}) {
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 2 }}>
        <span style={{ color: '#94a3b8' }}>{label}</span>
        <span className="font-mono-tabular" style={{ color: '#06b6d4' }}>
          {step < 1 ? value.toFixed(1) : value}{unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ width: '100%', accentColor: '#06b6d4' }}
      />
    </div>
  );
}

function SlopeStabilityDiagram({
  slopeDeg,
  criticalRollDeg,
  comHeightM,
  riskColor,
}: {
  slopeDeg: number;
  criticalRollDeg: number;
  comHeightM: number;
  riskColor: string;
}) {
  const w = 260;
  const h = 84;
  const cx = w / 2;
  const cy = 54;
  const clampedAngle = Math.max(-42, Math.min(42, slopeDeg));
  const comOffsetY = -Math.max(12, Math.min(34, comHeightM * 26));

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      style={{
        width: '100%',
        height: h,
        backgroundColor: '#07090e',
        border: '1px solid #1e293b',
        borderRadius: 4,
        display: 'block',
      }}
    >
      <line x1={14} y1={cy + 14} x2={w - 14} y2={cy + 14} stroke="#1e293b" strokeDasharray="3 3" />
      <g transform={`translate(${cx}, ${cy}) rotate(${clampedAngle})`}>
        <line x1={-66} y1={10} x2={66} y2={10} stroke="#475569" strokeWidth="2" />
        <rect x={-20} y={-14} width={40} height={22} rx={3} fill="#1e293b" stroke={riskColor} strokeWidth="1.5" />
        <circle cx={0} cy={comOffsetY * 0.45} r={4} fill={riskColor} />
        <line x1={0} y1={comOffsetY * 0.45} x2={0} y2={10} stroke="#ef4444" strokeWidth="1.2" strokeDasharray="2 2" />
      </g>
      <text x={8} y={14} fill="#94a3b8" fontSize="9" fontFamily="monospace">
        Talud {slopeDeg.toFixed(1)}° vs Límite ±{criticalRollDeg.toFixed(1)}°
      </text>
      <text x={w - 8} y={14} textAnchor="end" fill={riskColor} fontSize="9" fontFamily="monospace">
        CoM {comHeightM.toFixed(2)}m
      </text>
    </svg>
  );
}

function LibsSpectrumChart({ spectrum }: { spectrum: SpectrometerResult }) {
  const w = 264;
  const h = 92;
  const peaks = spectrum.peaks;
  const slotW = w / Math.max(1, peaks.length);

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      style={{
        width: '100%',
        height: h,
        backgroundColor: '#07090e',
        border: '1px solid #1e293b',
        borderRadius: 4,
        display: 'block',
      }}
    >
      <line x1={6} y1={h - 22} x2={w - 6} y2={h - 22} stroke="#1e293b" strokeWidth="1" />
      {peaks.map((pk, idx) => {
        const bx = idx * slotW + slotW * 0.25;
        const bw = slotW * 0.5;
        const barH = Math.max(4, (pk.intensityPct / 100) * (h - 38));
        const by = h - 22 - barH;
        return (
          <g key={pk.symbol}>
            <rect x={bx} y={by} width={bw} height={barH} rx={2} fill={pk.color} />
            <text x={bx + bw / 2} y={Math.max(9, by - 3)} textAnchor="middle" fill="#cbd5e1" fontSize="8" fontFamily="monospace">
              {pk.intensityPct}%
            </text>
            <text x={bx + bw / 2} y={h - 11} textAnchor="middle" fill="#e2e8f0" fontSize="8" fontFamily="monospace">
              {pk.symbol}
            </text>
            <text x={bx + bw / 2} y={h - 2} textAnchor="middle" fill="#64748b" fontSize="7" fontFamily="monospace">
              {pk.wavelengthNm}nm
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function TelemetrySparkChart({
  history,
  mode,
  batteryMax = 150,
}: {
  history: StepTelemetryPoint[];
  mode: ChartChannelMode;
  batteryMax?: number;
}) {
  const width = 270;
  const height = 74;
  if (history.length < 2) {
    return (
      <div style={{ height, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: '#64748b', backgroundColor: '#07090e', border: '1px solid #1e293b', borderRadius: 4 }}>
        Ejecuta pasos para trazar la curva
      </div>
    );
  }

  const maxIdx = Math.max(history.length - 1, 1);
  const toPolyline = (getVal: (pt: StepTelemetryPoint) => number, maxVal: number, minVal = 0) =>
    history
      .map((pt, i) => {
        const x = (i / maxIdx) * width;
        const norm = Math.max(0, Math.min(1, (getVal(pt) - minVal) / Math.max(1, maxVal - minVal)));
        const y = height - norm * (height - 8) - 4;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      style={{
        width: '100%',
        height,
        backgroundColor: '#07090e',
        border: '1px solid #1e293b',
        borderRadius: 4,
        display: 'block',
      }}
    >
      <line x1="0" y1={height * 0.5} x2={width} y2={height * 0.5} stroke="#1e293b" strokeDasharray="3 3" />
      {mode === 'energy_slam' && (
        <>
          <polyline fill="none" stroke="#06b6d4" strokeWidth="1.8" points={toPolyline((p) => p.energy, batteryMax)} />
          <polyline fill="none" stroke="#f59e0b" strokeWidth="1.8" strokeDasharray="4 2" points={toPolyline((p) => p.coveragePct, 100)} />
        </>
      )}
      {mode === 'power_thermal' && (
        <>
          <polyline fill="none" stroke="#22c55e" strokeWidth="1.8" points={toPolyline((p) => p.solarPowerW, 350)} />
          <polyline fill="none" stroke="#f59e0b" strokeWidth="1.6" strokeDasharray="3 2" points={toPolyline((p) => p.heaterLoadW, 200)} />
          <polyline fill="none" stroke="#ef4444" strokeWidth="1.5" points={toPolyline((p) => p.internalTempC, 95, -40)} />
        </>
      )}
      {mode === 'terra_comms' && (
        <>
          <polyline fill="none" stroke="#f59e0b" strokeWidth="1.8" points={toPolyline((p) => p.slipPct, 100)} />
          <polyline fill="none" stroke="#06b6d4" strokeWidth="1.6" strokeDasharray="4 2" points={toPolyline((p) => p.sinkageCm, 15)} />
          <polyline fill="none" stroke="#22c55e" strokeWidth="1.6" points={toPolyline((p) => p.signalStrengthPct, 100)} />
        </>
      )}
    </svg>
  );
}

function KVRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={styles.kvItem}>
      <span style={styles.kvLabel}>{label}</span>
      <span className="font-mono-tabular" style={styles.kvVal}>
        {value}
      </span>
    </div>
  );
}

function MetricBar({
  label,
  value,
  max,
  color,
  suffix = '%',
}: {
  label: string;
  value: number;
  max: number;
  color: string;
  suffix?: string;
}) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 3 }}>
        <span style={{ color: '#94a3b8' }}>{label}</span>
        <span className="font-mono-tabular" style={{ color: '#e2e8f0' }}>
          {value.toFixed(1)}{suffix}
        </span>
      </div>
      <div style={{ height: 6, background: '#07090e', borderRadius: 3, overflow: 'hidden', border: '1px solid #1e293b' }}>
        <div style={{ width: `${pct}%`, height: '100%', backgroundColor: color, transition: 'width 150ms ease' }} />
      </div>
    </div>
  );
}

function AcousticSpectrogramCard({
  audioEnabled,
  listeningMode,
  mediumLabel,
  onToggleAudio,
  onToggleMode,
}: {
  audioEnabled: boolean;
  listeningMode: AudioListeningMode;
  mediumLabel: string;
  onToggleAudio: () => void;
  onToggleMode: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let rafId = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          ctx.fillStyle = '#07090e';
          ctx.fillRect(0, 0, w, h);

          ctx.strokeStyle = '#1e293b';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, h * 0.5);
          ctx.lineTo(w, h * 0.5);
          ctx.stroke();

          const bins = wallyAudio.getSpectrumData(24);
          const slotW = w / bins.length;
          for (let i = 0; i < bins.length; i++) {
            const val = audioEnabled ? bins[i] : 0.03;
            const barH = Math.max(2, val * (h - 8));
            ctx.fillStyle = val > 0.65 ? '#f59e0b' : val > 0.35 ? '#22d3ee' : '#06b6d4';
            ctx.fillRect(i * slotW + 2, h - barH - 2, Math.max(2, slotW - 4), barH);
          }
        }
      }
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [audioEnabled]);

  return (
    <section style={styles.card}>
      <div style={styles.sectionHeaderRow}>
        <h2 style={{ ...styles.cardTitle, margin: 0 }}>
          <Headphones size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
          Laboratorio Acústico NASA / Espectro
        </h2>
        <button
          type="button"
          style={listeningMode === 'HUMAN_EAR' ? styles.btnActive : styles.btnSecondary}
          onClick={onToggleMode}
        >
          {listeningMode === 'HUMAN_EAR' ? 'Oído Humano' : 'Sonificación EM'}
        </button>
      </div>
      <div className="font-mono-tabular" style={{ fontSize: 10, color: '#22d3ee', marginTop: 6 }}>
        Medio: {mediumLabel}
      </div>
      <canvas
        ref={canvasRef}
        width={270}
        height={64}
        style={{
          width: '100%',
          height: 64,
          borderRadius: 4,
          border: '1px solid #1e293b',
          marginTop: 6,
          display: 'block',
        }}
      />
      <p style={{ margin: '6px 0 0 0', fontSize: 11, color: '#94a3b8', lineHeight: 1.4 }}>
        {listeningMode === 'HUMAN_EAR'
          ? 'En el vacío espacial el aire no propaga sonido; solo percibes vibraciones mecánicas conducidas por el chasis.'
          : 'Estación NASA: traduce campo EM, plasma y viento solar en frecuencias audibles en vivo.'}
      </p>
      {!audioEnabled && (
        <button
          type="button"
          style={{ ...styles.btnPrimary, width: '100%', marginTop: 8, justifyContent: 'center' }}
          onClick={onToggleAudio}
        >
          <Volume2 size={13} /> Activar Audio en Vivo
        </button>
      )}
    </section>
  );
}

function generateSciencePostcardDataUrl(photo: CapturedPhoto): Promise<string> {
  return new Promise((resolve) => {
    const w = 960;
    const h = 640;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      resolve(photo.dataUrl);
      return;
    }

    const drawCard = (img: HTMLImageElement | null) => {
      // Background & outer frame
      ctx.fillStyle = '#07090e';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2;
      ctx.strokeRect(14, 14, w - 28, h - 28);

      // Header band
      ctx.fillStyle = '#0f141c';
      ctx.fillRect(16, 16, w - 32, 62);
      ctx.strokeStyle = '#06b6d4';
      ctx.beginPath();
      ctx.moveTo(16, 78);
      ctx.lineTo(w - 16, 78);
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 20px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`WALL-E LAB 3D · BITÁCORA DE CAMPO (${photo.planet.toUpperCase()})`, 32, 46);
      ctx.fillStyle = '#22d3ee';
      ctx.font = '500 13px "JetBrains Mono", monospace';
      ctx.fillText(
        `ID ${photo.id.toUpperCase()}  ·  POS (${photo.x}m, ${photo.y}m, ${photo.z}m)  ·  RUMBO ${photo.headingDeg}°`,
        32,
        66
      );

      // NASA-inspired AngelSpace circular stamp on top-right of postcard header
      const ax = w - 62;
      const ay = 47;
      ctx.fillStyle = '#0b3d91';
      ctx.beginPath();
      ctx.arc(ax, ay, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.strokeStyle = '#fc3d21';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(ax - 15, ay + 9);
      ctx.quadraticCurveTo(ax, ay - 6, ax + 15, ay - 13);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 7px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('ANGELSPACE', ax, ay + 3);
      ctx.textAlign = 'left';

      // Left photo panel
      const px = 32;
      const py = 96;
      const pw = 540;
      const ph = 420;
      ctx.fillStyle = '#0b1018';
      ctx.fillRect(px, py, pw, ph);
      if (img) {
        ctx.drawImage(img, px, py, pw, ph);
      }
      ctx.strokeStyle = '#06b6d4';
      ctx.lineWidth = 2;
      ctx.strokeRect(px, py, pw, ph);

      // Right scientific log column
      const rx = 594;
      const rw = w - rx - 32;
      ctx.fillStyle = '#0f141c';
      ctx.fillRect(rx, py, rw, ph);
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rx, py, rw, ph);

      let cy = py + 28;
      ctx.fillStyle = '#f59e0b';
      ctx.font = '700 13px "JetBrains Mono", monospace';
      ctx.fillText('TELEMETRÍA AMBIENTAL', rx + 16, cy);
      cy += 22;

      const meta = photo.meta;
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '500 13px "JetBrains Mono", monospace';
      ctx.fillText(`Temp. Exterior: ${meta ? `${meta.ambientTempC} °C` : 'N/D'}`, rx + 16, cy);
      cy += 20;
      ctx.fillText(`Clima: ${meta ? meta.weather : 'N/D'}`, rx + 16, cy);
      cy += 30;

      ctx.fillStyle = '#22d3ee';
      ctx.font = '700 13px "JetBrains Mono", monospace';
      ctx.fillText('HALLAZGO GEOLÓGICO CERCANO', rx + 16, cy);
      cy += 22;
      ctx.fillStyle = '#f8fafc';
      ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(meta?.nearestFeatureName ?? 'Terreno de exploración abierto', rx + 16, cy);
      cy += 20;
      ctx.fillStyle = '#f59e0b';
      ctx.font = '500 12px "JetBrains Mono", monospace';
      ctx.fillText(meta?.nearestFeatureComposition ?? 'Regolito superficial estándar', rx + 16, cy);
      cy += 20;

      // Word-wrap scientific note
      const noteText =
        meta?.nearestFeatureNote ??
        'Registro visual georreferenciado para archivo de astrobiología planetaria.';
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '400 12px "Plus Jakarta Sans", sans-serif';
      const words = noteText.split(' ');
      let line = '';
      for (const word of words) {
        const test = line ? `${line} ${word}` : word;
        if (ctx.measureText(test).width > rw - 32) {
          ctx.fillText(line, rx + 16, cy);
          cy += 17;
          line = word;
          if (cy > py + 260) break;
        } else {
          line = test;
        }
      }
      if (line && cy <= py + 260) {
        ctx.fillText(line, rx + 16, cy);
      }

      // LIBS Spectrometer bars
      const specTop = py + 286;
      ctx.fillStyle = '#22d3ee';
      ctx.font = '700 12px "JetBrains Mono", monospace';
      ctx.fillText(`LIBS · ${meta?.dominantMineral ?? 'Muestra Superficial'}`, rx + 16, specTop);

      const peaks = meta?.peaks ?? [];
      if (peaks.length > 0) {
        const slot = (rw - 32) / peaks.length;
        peaks.slice(0, 6).forEach((pk, idx) => {
          const bx = rx + 16 + idx * slot + 4;
          const bw = Math.max(10, slot - 10);
          const maxH = 74;
          const bh = Math.max(4, (pk.intensityPct / 100) * maxH);
          const by = specTop + 92 - bh;
          ctx.fillStyle = pk.color;
          ctx.fillRect(bx, by, bw, bh);
          ctx.fillStyle = '#e2e8f0';
          ctx.font = '500 10px "JetBrains Mono", monospace';
          ctx.fillText(pk.symbol, bx + 2, specTop + 106);
        });
      }

      // Footer caption bar
      ctx.fillStyle = '#0f141c';
      ctx.fillRect(32, 534, w - 64, 72);
      ctx.strokeStyle = '#1e293b';
      ctx.strokeRect(32, 534, w - 64, 72);
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '500 14px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`Nota: ${photo.caption}`, 48, 564);
      ctx.fillStyle = '#64748b';
      ctx.font = '500 11px "JetBrains Mono", monospace';
      ctx.fillText(`SRAIM ASTROBIOLOGY FIELD ARCHIVE · T=${photo.timestamp_t} · MODO ${photo.sensorMode}`, 48, 588);

      resolve(canvas.toDataURL('image/png'));
    };

    const img = new window.Image();
    img.onload = () => drawCard(img);
    img.onerror = () => drawCard(null);
    img.src = photo.dataUrl;
  });
}

const styles: Record<string, React.CSSProperties> = {
  appShell: {
    display: 'flex',
    flexDirection: 'column',
    height: '100vh',
    backgroundColor: '#07090e',
    color: '#e2e8f0',
    overflow: 'hidden',
  },
  header: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
    padding: '10px 16px',
    backgroundColor: '#0f141c',
    borderBottom: '1px solid #1e293b',
  },
  brandZone: {
    display: 'flex',
    alignItems: 'center',
    gap: 16,
    flexWrap: 'wrap',
  },
  brandWordmark: {
    fontSize: 15,
    fontWeight: 700,
    letterSpacing: '-0.01em',
    color: '#f8fafc',
    whiteSpace: 'nowrap',
  },
  headerMeta: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontSize: 12,
    color: '#94a3b8',
    flexWrap: 'wrap',
  },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  workspace: {
    flex: 1,
    display: 'grid',
    gridTemplateColumns: '320px 1fr 310px',
    gap: 12,
    padding: 12,
    overflow: 'hidden',
    minHeight: 0,
  },
  sidebar: {
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    overflowY: 'auto',
    minHeight: 0,
    paddingRight: 2,
  },
  tabBar: {
    display: 'grid',
    gridTemplateColumns: 'repeat(4, 1fr)',
    gap: 4,
    padding: 4,
    backgroundColor: '#0f141c',
    border: '1px solid #1e293b',
    borderRadius: 6,
  },
  tabActive: {
    backgroundColor: '#1e293b',
    color: '#f8fafc',
    border: 'none',
    borderRadius: 4,
    padding: '6px 6px',
    fontSize: 11,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  tabIdle: {
    backgroundColor: 'transparent',
    color: '#94a3b8',
    border: 'none',
    borderRadius: 4,
    padding: '6px 6px',
    fontSize: 11,
    fontWeight: 500,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  viewportCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    minHeight: 0,
  },
  viewportCard: {
    flex: 1,
    position: 'relative',
    backgroundColor: '#07090e',
    border: '1px solid #1e293b',
    borderRadius: 8,
    overflow: 'hidden',
    minHeight: 0,
  },
  eyeCamOverlay: {
    position: 'absolute',
    inset: 0,
    pointerEvents: 'none',
    boxShadow: 'inset 0 0 90px rgba(0,0,0,0.85)',
    border: '2px solid rgba(6, 182, 212, 0.35)',
    borderRadius: 8,
  },
  eyeCamCrosshair: {
    position: 'absolute',
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyeCamReticleCircle: {
    width: 64,
    height: 64,
    borderRadius: '50%',
    border: '1px solid rgba(34, 211, 238, 0.5)',
  },
  eyeCamBottomHud: {
    position: 'absolute',
    bottom: 14,
    left: '50%',
    transform: 'translateX(-50%)',
    backgroundColor: 'rgba(7, 9, 14, 0.85)',
    border: '1px solid #06b6d4',
    borderRadius: 4,
    padding: '4px 10px',
    fontSize: 11,
    color: '#22d3ee',
    display: 'flex',
    gap: 8,
    whiteSpace: 'nowrap',
  },
  camBtnActive: {
    backgroundColor: '#06b6d4',
    color: '#07090e',
    border: 'none',
    borderRadius: 4,
    padding: '5px 8px',
    fontSize: 11,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  camBtnIdle: {
    backgroundColor: 'transparent',
    color: '#cbd5e1',
    border: 'none',
    borderRadius: 4,
    padding: '5px 8px',
    fontSize: 11,
    fontWeight: 500,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  noticeBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#0f141c',
    border: '1px solid #06b6d4',
    borderRadius: 6,
    padding: '5px 10px',
    fontSize: 11,
    color: '#22d3ee',
  },
  toolbarSelect: {
    backgroundColor: '#07090e',
    color: '#e2e8f0',
    border: '1px solid #1e293b',
    borderRadius: 5,
    padding: '5px 8px',
    fontSize: 12,
    cursor: 'pointer',
  },
  worldPopover: {
    position: 'absolute',
    bottom: 'calc(100% + 8px)',
    right: 0,
    width: 300,
    backgroundColor: '#0f141c',
    border: '1px solid #334155',
    borderRadius: 8,
    padding: 12,
    zIndex: 30,
    boxShadow: '0 10px 30px rgba(0, 0, 0, 0.6)',
  },
  layerChecklistGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: 6,
  },
  layerCheckboxItem: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 11,
    color: '#cbd5e1',
    cursor: 'pointer',
  },
  playbackBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    padding: '8px 12px',
    backgroundColor: '#0f141c',
    border: '1px solid #1e293b',
    borderRadius: 8,
    flexWrap: 'wrap',
  },
  card: {
    backgroundColor: '#0f141c',
    border: '1px solid #1e293b',
    borderRadius: 8,
    padding: 12,
  },
  cardTitle: {
    margin: '0 0 10px 0',
    fontSize: 12,
    fontWeight: 600,
    color: '#f8fafc',
  },
  sectionHeaderRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  dpad: {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, 52px)',
    gridTemplateRows: 'repeat(3, 40px)',
    gap: 6,
    justifyContent: 'center',
  },
  dpadBtn: {
    backgroundColor: '#161e2e',
    color: '#f8fafc',
    border: '1px solid #334155',
    borderRadius: 6,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    userSelect: 'none',
  },
  dpadStopBtn: {
    backgroundColor: '#450a0a',
    color: '#fca5a5',
    border: '1px solid #ef4444',
    borderRadius: 6,
    fontSize: 10,
    fontWeight: 700,
    cursor: 'pointer',
  },
  remoteLinkBox: {
    backgroundColor: '#07090e',
    border: '1px solid #1e293b',
    borderRadius: 5,
    padding: '6px 8px',
    fontSize: 11,
    color: '#22d3ee',
    display: 'flex',
    alignItems: 'center',
  },
  photoGallery: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: 8,
    marginTop: 10,
    maxHeight: 220,
    overflowY: 'auto',
  },
  photoCard: {
    backgroundColor: '#07090e',
    border: '1px solid #1e293b',
    borderRadius: 5,
    padding: 4,
  },
  photoMetaRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
    fontSize: 10,
    color: '#94a3b8',
  },
  formGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: 8,
    marginBottom: 10,
  },
  label: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    fontSize: 11,
    color: '#94a3b8',
  },
  input: {
    backgroundColor: '#07090e',
    color: '#e2e8f0',
    border: '1px solid #1e293b',
    borderRadius: 4,
    padding: '6px 8px',
    fontSize: 12,
    width: '100%',
  },
  sliderHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  hintRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    fontSize: 11,
    color: '#64748b',
    marginTop: 4,
  },
  linkBtn: {
    background: 'none',
    border: 'none',
    color: '#06b6d4',
    fontSize: 11,
    cursor: 'pointer',
    padding: 0,
    textDecoration: 'underline',
  },
  btnRow: {
    display: 'flex',
    gap: 6,
    flexWrap: 'wrap',
  },
  btnPrimary: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#f59e0b',
    color: '#07090e',
    border: 'none',
    borderRadius: 5,
    padding: '6px 12px',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  btnSecondary: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#161e2e',
    color: '#e2e8f0',
    border: '1px solid #1e293b',
    borderRadius: 5,
    padding: '6px 10px',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  btnActive: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#0f2936',
    color: '#22d3ee',
    border: '1px solid #06b6d4',
    borderRadius: 5,
    padding: '6px 10px',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  btnAlert: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#450a0a',
    color: '#fca5a5',
    border: '1px solid #ef4444',
    borderRadius: 5,
    padding: '6px 10px',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  kvGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr',
    gap: 6,
  },
  kvItem: {
    display: 'flex',
    justifyContent: 'space-between',
    gap: 8,
    fontSize: 12,
    borderBottom: '1px solid #161e2e',
    paddingBottom: 4,
  },
  kvLabel: {
    color: '#94a3b8',
  },
  kvVal: {
    color: '#e2e8f0',
    textAlign: 'right',
  },
  kpiRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, 1fr)',
    gap: 8,
  },
  kpiBlock: {
    backgroundColor: '#07090e',
    border: '1px solid #1e293b',
    borderRadius: 6,
    padding: '8px 8px',
  },
  kpiLabel: {
    fontSize: 10,
    color: '#94a3b8',
    marginBottom: 2,
  },
  kpiValue: {
    fontSize: 16,
    fontWeight: 600,
    color: '#f8fafc',
  },
  kpiUnit: {
    fontSize: 11,
    color: '#64748b',
    marginLeft: 2,
  },
  chartCaption: {
    fontSize: 11,
    color: '#94a3b8',
    marginBottom: 6,
  },
  testRow: {
    backgroundColor: '#07090e',
    border: '1px solid #1e293b',
    borderRadius: 5,
    padding: '6px 8px',
  },
  logContainer: {
    flex: 1,
    overflowY: 'auto',
    backgroundColor: '#07090e',
    border: '1px solid #1e293b',
    borderRadius: 6,
    padding: 8,
    fontSize: 11,
    lineHeight: 1.45,
  },
  weatherGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: 6,
  },
  dangerBox: {
    marginTop: 8,
    padding: '8px 10px',
    backgroundColor: '#07090e',
    border: '1px solid #1e293b',
    borderRadius: 6,
    lineHeight: 1.4,
  },
  launchBanner: {
    position: 'absolute',
    top: 12,
    left: '50%',
    transform: 'translateX(-50%)',
    backgroundColor: 'rgba(7, 9, 14, 0.9)',
    border: '1px solid #f59e0b',
    borderRadius: 6,
    padding: '5px 10px',
    fontSize: 11,
    color: '#f8fafc',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    zIndex: 12,
    whiteSpace: 'nowrap',
  },
  tubeBanner: {
    position: 'absolute',
    top: 12,
    left: 12,
    backgroundColor: 'rgba(7, 9, 14, 0.9)',
    border: '1px solid #1e293b',
    borderRadius: 6,
    padding: '5px 8px',
    fontSize: 11,
    color: '#e2e8f0',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    zIndex: 11,
  },
  modalBackdrop: {
    position: 'fixed',
    inset: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.78)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 50,
    padding: 20,
  },
  modalCard: {
    width: 'min(760px, 94vw)',
    backgroundColor: '#0f141c',
    border: '1px solid #334155',
    borderRadius: 10,
    padding: 16,
    boxShadow: '0 20px 50px rgba(0,0,0,0.75)',
  },
};
