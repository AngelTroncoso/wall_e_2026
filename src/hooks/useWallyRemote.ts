import { useEffect, useRef, useState } from 'react';
import {
  CapturedPhoto,
  CommsLOSState,
  HILTelemetryFrame,
  HabitatState,
  MissionPhase,
  RobotCompositionHealth,
  RobotRigState,
  SolarThermalState,
  TerramechanicsState,
  WeatherCondition,
  WeatherState,
} from '../engine/wallyEngine';
import type { CameraPreset } from '../components/WallyScene3D';

export interface RemoteStateSnapshot {
  planet: string;
  phase: MissionPhase;
  t: number;
  steps: number;
  x: number;
  y: number;
  z: number;
  headingDeg: number;
  fuel: number;
  energy: number;
  samples: number;
  coveragePct: number;
  rig: RobotRigState;
  hil: HILTelemetryFrame;
  weather: WeatherState;
  composition: RobotCompositionHealth;
  terramechanics: TerramechanicsState;
  solarThermal: SolarThermalState;
  commsLOS: CommsLOSState;
  habitat: HabitatState;
  cartRockCount: number;
  cartMassKg: number;
  nearestTarget: { name: string; distanceM: number; bearingDeg: number };
}

export type RemoteCommand =
  | { kind: 'drive'; forward: number; steer: number }
  | { kind: 'set_rig'; patch: Partial<RobotRigState> }
  | { kind: 'grab_sample' }
  | { kind: 'capture_photo' }
  | { kind: 'set_camera'; preset: CameraPreset }
  | { kind: 'set_weather'; condition: WeatherCondition; intensity?: number }
  | { kind: 'repair_robot' }
  | { kind: 'board_ship' }
  | { kind: 'exit_ship' }
  | { kind: 'toggle_ramp' }
  | { kind: 'service_in_ship' }
  | { kind: 'unload_samples' }
  | { kind: 'step_mission' };

interface PresenceInfo {
  hosts: number;
  remotes: number;
}

export function useWallyRemote(options: {
  room: string;
  role: 'host' | 'remote';
  onRemoteCommand?: (cmd: RemoteCommand) => void;
}) {
  const { room, role, onRemoteCommand } = options;
  const wsRef = useRef<WebSocket | null>(null);
  const onCmdRef = useRef(onRemoteCommand);
  onCmdRef.current = onRemoteCommand;

  const [connected, setConnected] = useState(false);
  const [presence, setPresence] = useState<PresenceInfo>({ hosts: 0, remotes: 0 });
  const [remoteState, setRemoteState] = useState<RemoteStateSnapshot | null>(null);
  const [latestPhoto, setLatestPhoto] = useState<CapturedPhoto | null>(null);

  useEffect(() => {
    let closedByUser = false;
    let reconnectTimer = 0;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws?room=${encodeURIComponent(room)}&role=${role}`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as {
            type?: string;
            payload?: unknown;
            hosts?: number;
            remotes?: number;
          };
          if (msg.type === 'presence') {
            setPresence({ hosts: msg.hosts ?? 0, remotes: msg.remotes ?? 0 });
          } else if (msg.type === 'state_sync' && msg.payload) {
            setRemoteState(msg.payload as RemoteStateSnapshot);
          } else if (msg.type === 'photo_captured' && msg.payload) {
            setLatestPhoto(msg.payload as CapturedPhoto);
          } else if (msg.type === 'remote_command' && msg.payload) {
            onCmdRef.current?.(msg.payload as RemoteCommand);
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      ws.onclose = () => {
        setConnected(false);
        wsRef.current = null;
        if (!closedByUser) {
          reconnectTimer = window.setTimeout(connect, 1500);
        }
      };
    };

    connect();

    return () => {
      closedByUser = true;
      window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [room, role]);

  const sendStateSync = (snapshot: RemoteStateSnapshot) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'state_sync', payload: snapshot }));
    }
  };

  const sendPhoto = (photo: CapturedPhoto) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'photo_captured', payload: photo }));
    }
  };

  const sendCommand = (cmd: RemoteCommand) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'remote_command', payload: cmd }));
    }
  };

  return {
    connected,
    presence,
    remoteState,
    latestPhoto,
    sendStateSync,
    sendPhoto,
    sendCommand,
  };
}
