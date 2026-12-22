import React, { useEffect, useRef } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  CloudRain,
  DoorClosed,
  DoorOpen,
  Download,
  Eye,
  Hand,
  Home,
  Lightbulb,
  Radiation,
  Sun,
  Wind,
  Wrench,
} from 'lucide-react';
import { useWallyRemote } from '../hooks/useWallyRemote';
import type { WeatherCondition } from '../engine/wallyEngine';
import { AngelSpaceLogo } from './AngelSpaceLogo';

export const RemoteControllerView: React.FC<{ room: string }> = ({ room }) => {
  const { connected, presence, remoteState, latestPhoto, sendCommand } = useWallyRemote({
    room,
    role: 'remote',
  });

  const driveTimerRef = useRef<number | null>(null);
  const activeDirRef = useRef<{ forward: number; steer: number }>({ forward: 0, steer: 0 });

  const stopDrive = () => {
    activeDirRef.current = { forward: 0, steer: 0 };
    if (driveTimerRef.current !== null) {
      window.clearInterval(driveTimerRef.current);
      driveTimerRef.current = null;
    }
    sendCommand({ kind: 'drive', forward: 0, steer: 0 });
  };

  const startDrive = (forward: number, steer: number) => {
    activeDirRef.current = { forward, steer };
    sendCommand({ kind: 'drive', forward, steer });
    if (driveTimerRef.current === null) {
      driveTimerRef.current = window.setInterval(() => {
        sendCommand({
          kind: 'drive',
          forward: activeDirRef.current.forward,
          steer: activeDirRef.current.steer,
        });
      }, 90);
    }
  };

  // Support arrow keys on the remote control page too!
  useEffect(() => {
    const keys = new Set<string>();
    const syncFromKeys = () => {
      const fwd = (keys.has('ArrowUp') || keys.has('w') || keys.has('W') ? 1 : 0) -
        (keys.has('ArrowDown') || keys.has('s') || keys.has('S') ? 1 : 0);
      const steer = (keys.has('ArrowLeft') || keys.has('a') || keys.has('A') ? 1 : 0) -
        (keys.has('ArrowRight') || keys.has('d') || keys.has('D') ? 1 : 0);
      if (fwd === 0 && steer === 0) {
        stopDrive();
      } else {
        startDrive(fwd, steer);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
        e.preventDefault();
      }
      if (e.key === ' ') {
        sendCommand({ kind: 'capture_photo' });
        return;
      }
      if (!keys.has(e.key)) {
        keys.add(e.key);
        syncFromKeys();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (keys.delete(e.key)) {
        syncFromKeys();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      stopDrive();
    };
  }, []);

  const rig = remoteState?.rig;

  return (
    <div style={styles.shell}>
      <header style={styles.header}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <AngelSpaceLogo size={32} />
          <div>
            <h1 style={styles.title}>Control Remoto WALL-E</h1>
            <div className="font-mono-tabular" style={styles.meta}>
              <span>Sala: {room}</span>
              <span>·</span>
              <span style={{ color: connected ? '#22c55e' : '#f59e0b' }}>
                {connected ? '● Conectado' : '○ Reconectando'}
              </span>
              <span>·</span>
              <span>Simulador 3D: {presence.hosts > 0 ? 'En línea' : 'Esperando'}</span>
            </div>
          </div>
        </div>
        <a href={`?room=${encodeURIComponent(room)}`} style={styles.linkBtn}>
          Abrir Mundo 3D
        </a>
      </header>

      <main style={styles.grid}>
        {/* Left: Teleoperation D-Pad + Eye-Cam Photo Feed */}
        <section style={styles.card}>
          <h2 style={styles.cardTitle}>Cámara Binocular (Ojos de WALL-E)</h2>
          <div style={styles.photoFrame}>
            {latestPhoto ? (
              <img
                src={latestPhoto.dataUrl}
                alt={latestPhoto.caption}
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            ) : (
              <div style={styles.emptyPhoto}>
                Pulsa &quot;Tomar Foto Remota&quot; para capturar desde los ojos de WALL-E
              </div>
            )}
          </div>
          {latestPhoto && (
            <div className="font-mono-tabular" style={styles.photoCaption}>
              <span>{latestPhoto.caption}</span>
              <a
                href={latestPhoto.dataUrl}
                download={`${latestPhoto.id}.jpg`}
                style={{ color: '#06b6d4', display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                <Download size={12} /> Descargar
              </a>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              style={styles.btnPrimary}
              onClick={() => sendCommand({ kind: 'capture_photo' })}
            >
              <Camera size={15} /> Tomar Foto Remota [Espacio]
            </button>
            <button
              type="button"
              style={styles.btnSecondary}
              onClick={() => sendCommand({ kind: 'set_camera', preset: 'eye_cam' })}
            >
              <Eye size={15} /> Ver por Ojos en 3D
            </button>
          </div>
        </section>

        {/* Center: Remote Driving D-Pad & Articulated Arms */}
        <section style={styles.card}>
          <h2 style={styles.cardTitle}>Conducción Remota (Flechas o Botones)</h2>
          <div style={styles.dpad}>
            <div />
            <button
              type="button"
              style={styles.dpadBtn}
              onPointerDown={() => startDrive(1, 0)}
              onPointerUp={stopDrive}
              onPointerLeave={stopDrive}
            >
              <ArrowUp size={20} />
            </button>
            <div />
            <button
              type="button"
              style={styles.dpadBtn}
              onPointerDown={() => startDrive(0, 1)}
              onPointerUp={stopDrive}
              onPointerLeave={stopDrive}
            >
              <ArrowLeft size={20} />
            </button>
            <button type="button" style={styles.stopBtn} onClick={stopDrive}>
              STOP
            </button>
            <button
              type="button"
              style={styles.dpadBtn}
              onPointerDown={() => startDrive(0, -1)}
              onPointerUp={stopDrive}
              onPointerLeave={stopDrive}
            >
              <ArrowRight size={20} />
            </button>
            <div />
            <button
              type="button"
              style={styles.dpadBtn}
              onPointerDown={() => startDrive(-1, 0)}
              onPointerUp={stopDrive}
              onPointerLeave={stopDrive}
            >
              <ArrowDown size={20} />
            </button>
            <div />
          </div>

          <h2 style={{ ...styles.cardTitle, marginTop: 18 }}>Brazos, Pinzas y Cabeza</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <RemoteSlider
              label="Elevación Brazos"
              value={rig?.armPitchDeg ?? 10}
              min={-25}
              max={65}
              unit="°"
              onChange={(v) => sendCommand({ kind: 'set_rig', patch: { armPitchDeg: v } })}
            />
            <RemoteSlider
              label="Extensión Telescópica"
              value={Math.round((rig?.armExtend ?? 0.15) * 100)}
              min={0}
              max={100}
              unit="%"
              onChange={(v) => sendCommand({ kind: 'set_rig', patch: { armExtend: v / 100 } })}
            />
            <RemoteSlider
              label="Apertura Pinzas"
              value={Math.round((rig?.gripperOpen ?? 0.6) * 100)}
              min={0}
              max={100}
              unit="%"
              onChange={(v) => sendCommand({ kind: 'set_rig', patch: { gripperOpen: v / 100 } })}
            />
            <RemoteSlider
              label="Paneo Cabeza (Ojos)"
              value={rig?.headYawDeg ?? 0}
              min={-55}
              max={55}
              unit="°"
              onChange={(v) => sendCommand({ kind: 'set_rig', patch: { headYawDeg: v } })}
            />
            <RemoteSlider
              label="Inclinación Cabeza"
              value={rig?.headPitchDeg ?? 0}
              min={-25}
              max={35}
              unit="°"
              onChange={(v) => sendCommand({ kind: 'set_rig', patch: { headPitchDeg: v } })}
            />
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
            <button
              type="button"
              style={styles.btnPrimary}
              onClick={() => sendCommand({ kind: 'grab_sample' })}
            >
              <Hand size={15} /> Recoger Muestra
            </button>
            <button
              type="button"
              style={styles.btnSecondary}
              onClick={() =>
                sendCommand({ kind: 'set_rig', patch: { headlightOn: !(rig?.headlightOn ?? true) } })
              }
            >
              <Lightbulb size={15} /> Linterna
            </button>
            <button
              type="button"
              style={styles.btnSecondary}
              onClick={() => sendCommand({ kind: 'repair_robot' })}
            >
              <Wrench size={15} /> Reparar / Limpiar
            </button>
          </div>

          <h2 style={{ ...styles.cardTitle, marginTop: 16 }}>Cabina AngelSpace y Refugio</h2>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              style={remoteState?.habitat.isSheltered ? styles.btnSecondary : styles.btnPrimary}
              onClick={() =>
                sendCommand({
                  kind: remoteState?.habitat.isSheltered || remoteState?.habitat.isOnRamp ? 'exit_ship' : 'board_ship',
                })
              }
            >
              <Home size={14} />{' '}
              {remoteState?.habitat.isSheltered || remoteState?.habitat.isOnRamp
                ? 'Bajar de la Nave'
                : 'Subir / Refugiar en Nave'}
            </button>
            <button
              type="button"
              style={styles.btnSecondary}
              onClick={() => sendCommand({ kind: 'toggle_ramp' })}
            >
              {remoteState?.habitat.rampOpen ? <DoorClosed size={14} /> : <DoorOpen size={14} />}
              {remoteState?.habitat.rampOpen ? 'Cerrar Rampa' : 'Abrir Rampa'}
            </button>
            <button
              type="button"
              style={styles.btnSecondary}
              onClick={() => sendCommand({ kind: 'service_in_ship' })}
            >
              <Wrench size={14} /> Servicio Hangar
            </button>
            <button
              type="button"
              style={styles.btnSecondary}
              onClick={() => sendCommand({ kind: 'unload_samples' })}
            >
              <Archive size={14} /> Depositar Muestras
            </button>
          </div>

          <h2 style={{ ...styles.cardTitle, marginTop: 16 }}>Experimentos Climáticos Remotos</h2>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {(
              [
                ['CLEAR', 'Despejado', Sun],
                ['SANDSTORM', 'Arena', Wind],
                ['RAIN', 'Lluvia', CloudRain],
                ['WIND', 'Viento', Wind],
                ['RADIATION', 'Radiación', Radiation],
              ] as Array<[WeatherCondition, string, React.ComponentType<{ size?: number }>]>
            ).map(([cond, label, Icon]) => {
              const active = remoteState?.weather.condition === cond;
              return (
                <button
                  key={cond}
                  type="button"
                  style={active ? styles.btnPrimary : styles.btnSecondary}
                  onClick={() => sendCommand({ kind: 'set_weather', condition: cond, intensity: 0.85 })}
                >
                  <Icon size={13} /> {label}
                </button>
              );
            })}
          </div>
        </section>

        {/* Right: Live Telemetry Readout */}
        <section style={styles.card}>
          <h2 style={styles.cardTitle}>Telemetría y Peligro Estructural</h2>
          {remoteState ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} className="font-mono-tabular">
              <KV
                label="Nivel de Peligro"
                value={remoteState.composition.dangerLevel}
              />
              <KV
                label="Estado Nave / Refugio"
                value={`${remoteState.habitat.shelterStatusLabel} (${remoteState.habitat.distanceToShipM} m)`}
              />
              <KV
                label="Carrito Trasero"
                value={`${remoteState.cartRockCount} roca(s) · ${remoteState.cartMassKg.toFixed(1)} kg`}
              />
              <KV
                label="Muestras en Lab Nave"
                value={`${remoteState.habitat.samplesStoredInShip} · Rampa ${remoteState.habitat.rampOpen ? 'ABIERTA' : 'SELLADA'}`}
              />
              <KV
                label="Clima Activo"
                value={`${remoteState.weather.condition} (${remoteState.weather.windSpeedMs} m/s)`}
              />
              <KV
                label="Chasis / Óptica / Solar"
                value={`${remoteState.composition.chassisIntegrityPct.toFixed(0)}% / ${remoteState.composition.opticsClarityPct.toFixed(0)}% / ${remoteState.composition.solarEfficiencyPct.toFixed(0)}%`}
              />
              <KV
                label="Electrónica / Tracción"
                value={`${remoteState.composition.electronicsHealthPct.toFixed(0)}% / ${remoteState.composition.tractionHealthPct.toFixed(0)}%`}
              />
              <KV
                label="Suelo / Hundimiento"
                value={`${remoteState.terramechanics.soilType} · ${remoteState.terramechanics.sinkageCm} cm`}
              />
              <KV
                label="Solar / Calentador / Neto"
                value={`+${remoteState.solarThermal.solarPowerW}W / -${remoteState.solarThermal.heaterLoadW}W (${remoteState.solarThermal.netPowerW}W)`}
              />
              <KV
                label="Enlace LOS Base"
                value={
                  remoteState.commsLOS.hasDirectBaseLOS
                    ? `Directo (${remoteState.commsLOS.signalStrengthPct}%)`
                    : remoteState.commsLOS.relayedViaDroneId
                    ? `Vía ${remoteState.commsLOS.relayedViaDroneId} (${remoteState.commsLOS.signalStrengthPct}%)`
                    : `Ocluido · Buffer ${remoteState.commsLOS.storeAndForwardBuffer}`
                }
              />
              <KV label="Planeta / Fase" value={`${remoteState.planet.toUpperCase()} · ${remoteState.phase}`} />
              <KV label="Posición (X, Y, Z)" value={`${remoteState.x}m, ${remoteState.y}m, ${remoteState.z}m`} />
              <KV label="Rumbo" value={`${remoteState.headingDeg}°`} />
              <KV label="Cobertura SLAM 3D" value={`${remoteState.coveragePct.toFixed(1)}%`} />
              <KV label="Muestras" value={String(remoteState.samples)} />
              <KV label="Energía / Combustible" value={`${remoteState.energy.toFixed(0)} u / ${remoteState.fuel.toFixed(1)}%`} />
              <KV label="IMU Pitch / Roll" value={`${remoteState.hil.imu_pitch_deg}° / ${remoteState.hil.imu_roll_deg}°`} />
              <KV label="Deslizamiento" value={`${remoteState.hil.wheel_slip_pct}%`} />
              <KV
                label="Objetivo Cercano"
                value={`${remoteState.nearestTarget.name} (${remoteState.nearestTarget.distanceM.toFixed(1)} m)`}
              />
              <div style={{ marginTop: 4, padding: 8, backgroundColor: '#07090e', border: '1px solid #1e293b', borderRadius: 6, fontSize: 11, color: '#cbd5e1', lineHeight: 1.4 }}>
                {remoteState.composition.dangerSummary}
              </div>
            </div>
          ) : (
            <p style={{ color: '#94a3b8', fontSize: 13 }}>
              Esperando sincronización inicial desde el simulador 3D en sala <strong>{room}</strong>...
            </p>
          )}
        </section>
      </main>
    </div>
  );
};

function RemoteSlider({
  label,
  value,
  min,
  max,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  onChange: (val: number) => void;
}) {
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 3 }}>
        <span style={{ color: '#94a3b8' }}>{label}</span>
        <span className="font-mono-tabular" style={{ color: '#06b6d4' }}>
          {value}{unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ width: '100%', accentColor: '#06b6d4' }}
      />
    </div>
  );
}

function KV({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, borderBottom: '1px solid #161e2e', paddingBottom: 5 }}>
      <span style={{ color: '#94a3b8' }}>{label}</span>
      <span style={{ color: '#e2e8f0' }}>{value}</span>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  shell: {
    minHeight: '100vh',
    backgroundColor: '#07090e',
    color: '#e2e8f0',
    padding: 16,
    display: 'flex',
    flexDirection: 'column',
    gap: 14,
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    padding: '12px 16px',
    backgroundColor: '#0f141c',
    border: '1px solid #1e293b',
    borderRadius: 8,
  },
  title: {
    margin: 0,
    fontSize: 16,
    fontWeight: 700,
    color: '#f8fafc',
  },
  meta: {
    display: 'flex',
    gap: 8,
    fontSize: 12,
    color: '#94a3b8',
    marginTop: 4,
  },
  linkBtn: {
    backgroundColor: '#161e2e',
    color: '#e2e8f0',
    border: '1px solid #1e293b',
    borderRadius: 6,
    padding: '8px 12px',
    fontSize: 12,
    fontWeight: 600,
    textDecoration: 'none',
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
    gap: 14,
  },
  card: {
    backgroundColor: '#0f141c',
    border: '1px solid #1e293b',
    borderRadius: 8,
    padding: 14,
  },
  cardTitle: {
    margin: '0 0 12px 0',
    fontSize: 12,
    fontWeight: 600,
    color: '#f8fafc',
  },
  photoFrame: {
    width: '100%',
    aspectRatio: '16 / 10',
    backgroundColor: '#07090e',
    border: '1px solid #1e293b',
    borderRadius: 6,
    overflow: 'hidden',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyPhoto: {
    padding: 16,
    textAlign: 'center',
    fontSize: 12,
    color: '#64748b',
  },
  photoCaption: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
    fontSize: 11,
    color: '#94a3b8',
  },
  dpad: {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, 62px)',
    gridTemplateRows: 'repeat(3, 52px)',
    gap: 8,
    justifyContent: 'center',
  },
  dpadBtn: {
    backgroundColor: '#161e2e',
    color: '#f8fafc',
    border: '1px solid #334155',
    borderRadius: 8,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    userSelect: 'none',
  },
  stopBtn: {
    backgroundColor: '#450a0a',
    color: '#fca5a5',
    border: '1px solid #ef4444',
    borderRadius: 8,
    fontSize: 11,
    fontWeight: 700,
    cursor: 'pointer',
  },
  btnPrimary: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#f59e0b',
    color: '#07090e',
    border: 'none',
    borderRadius: 6,
    padding: '8px 12px',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
  },
  btnSecondary: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#161e2e',
    color: '#e2e8f0',
    border: '1px solid #1e293b',
    borderRadius: 6,
    padding: '8px 12px',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
  },
};
