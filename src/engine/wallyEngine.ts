// ---------------------------------------------------------------------------
// WALLY Engine — SRM O(1), SRAIM, Astrodynamics, 152x152m Planetary World,
// Weather Simulation (Sandstorm, Rain, Wind, Radiation) & Structural Health
// ---------------------------------------------------------------------------

export const DEFAULT_ACCELERATIONS: readonly number[] = [
  50.0, -80.0, 90.0, 0.0, -70.0, 150.0, -110.0, 0.0, -20.0,
];

export const DEFAULT_GROWTH_RATES: readonly number[] = [
  1.4, 1.1, 1.0, 0.8, 0.7, 0.5, 0.2, 0.4, 1.7, 1.9, 1.3,
];

export const WORLD_HALF = 76;

export class SRMEngine {
  readonly v0: number;
  readonly ratios: readonly number[];
  readonly growthRates: readonly number[];
  readonly nutrientBoost: number;

  constructor(
    v0 = 100.0,
    ratios: readonly number[] = DEFAULT_ACCELERATIONS,
    growthRates: readonly number[] = DEFAULT_GROWTH_RATES,
    nutrientBoost = 1.2
  ) {
    this.v0 = v0;
    this.ratios = ratios;
    this.growthRates = growthRates;
    this.nutrientBoost = nutrientBoost;
  }

  get K(): number {
    return this.ratios.length;
  }

  get R(): number {
    let sum = 0;
    for (const r of this.ratios) sum += r;
    return sum;
  }

  get cycleOffset(): number {
    let dv = 0.0;
    let total = 0.0;
    for (const a of this.ratios) {
      total += dv + 0.5 * a;
      dv += a;
    }
    return total;
  }

  decompose(t: number): [number, number] {
    if (t < 0) {
      throw new Error('El instante t debe ser >= 0.');
    }
    const y = Math.floor(t / this.K);
    const x = t % this.K;
    return [y, x];
  }

  areHomologous(i: number, j: number): boolean {
    return Math.abs(i - j) % this.K === 0;
  }

  velocityAt(t: number): number {
    const [y, x] = this.decompose(t);
    let partial = 0;
    for (let i = 0; i < x; i++) {
      partial += this.ratios[i];
    }
    return this.v0 + y * this.R + partial;
  }

  distanceAt(t: number): number {
    const [y, x] = this.decompose(t);
    const baseCycles = y * (this.K * this.v0 + this.cycleOffset);
    const progCycles = (this.K * this.R * y * (y - 1)) / 2.0;
    let total = baseCycles + progCycles;

    let vCurr = this.v0 + y * this.R;
    for (let i = 0; i < x; i++) {
      const a = this.ratios[i];
      total += vCurr + 0.5 * a;
      vCurr += a;
    }
    return total;
  }

  effectiveGrowthFactor(step: number): number {
    const idx = ((step % this.growthRates.length) + this.growthRates.length) % this.growthRates.length;
    return this.growthRates[idx] * this.nutrientBoost;
  }
}

// ---------------------------------------------------------------------------
// 2. Catálogo de destinos y atmósferas
// ---------------------------------------------------------------------------

export interface Planet {
  name: string;
  gravity: number;
  radius_km: number;
  orbit_au: number;
  terrain_color: string;
  regolith_richness: number;
  ice: boolean;
  radiation: number;
  storm: number;
  temperature_c: number;
}

const PLANET_LIST: Planet[] = [
  { name: 'mercurio', gravity: 3.70, radius_km: 2439.7, orbit_au: 0.387, terrain_color: '#8c8279', regolith_richness: 0.4, ice: false, radiation: 0.8, storm: 0.1, temperature_c: 167.0 },
  { name: 'luna', gravity: 1.62, radius_km: 1737.4, orbit_au: 1.000, terrain_color: '#9a9a94', regolith_richness: 0.5, ice: true, radiation: 0.6, storm: 0.0, temperature_c: -20.0 },
  { name: 'venus', gravity: 8.87, radius_km: 6051.8, orbit_au: 0.723, terrain_color: '#d9b36c', regolith_richness: 0.3, ice: false, radiation: 0.2, storm: 0.9, temperature_c: 464.0 },
  { name: 'tierra', gravity: 9.81, radius_km: 6371.0, orbit_au: 1.000, terrain_color: '#3a7d44', regolith_richness: 1.0, ice: true, radiation: 0.1, storm: 0.4, temperature_c: 15.0 },
  { name: 'marte', gravity: 3.71, radius_km: 3389.5, orbit_au: 1.524, terrain_color: '#b85a3a', regolith_richness: 0.8, ice: true, radiation: 0.4, storm: 0.7, temperature_c: -63.0 },
  { name: 'europa', gravity: 1.31, radius_km: 1560.8, orbit_au: 5.200, terrain_color: '#c9d4dc', regolith_richness: 0.6, ice: true, radiation: 0.9, storm: 0.0, temperature_c: -160.0 },
  { name: 'titan', gravity: 1.35, radius_km: 2574.7, orbit_au: 9.580, terrain_color: '#d8a24a', regolith_richness: 0.7, ice: true, radiation: 0.1, storm: 0.5, temperature_c: -179.0 },
];

export const PLANETS: Record<string, Planet> = Object.fromEntries(
  PLANET_LIST.map((p) => [p.name, p])
);

export const PLANET_NAMES = PLANET_LIST.map((p) => p.name);

export function getPlanet(name: string): Planet {
  const key = name.trim().toLowerCase();
  if (!(key in PLANETS)) {
    throw new Error(`Planeta '${name}' desconocido. Disponibles: ${PLANET_NAMES.join(', ')}`);
  }
  return PLANETS[key];
}

export function getPlanetAtmosphere(planet: Planet): { sky: string; fogDensity: number } {
  switch (planet.name) {
    case 'marte':
      return { sky: '#180e0c', fogDensity: 0.011 };
    case 'venus':
      return { sky: '#1d160b', fogDensity: 0.015 };
    case 'tierra':
      return { sky: '#09121d', fogDensity: 0.008 };
    case 'europa':
      return { sky: '#071118', fogDensity: 0.007 };
    case 'titan':
      return { sky: '#181209', fogDensity: 0.013 };
    default:
      return { sky: '#06080d', fogDensity: 0.006 };
  }
}

// ---------------------------------------------------------------------------
// 3. Astrodinámica y mundo planetario continuo
// ---------------------------------------------------------------------------

export const AU_KM = 149_597_870.7;
export const MU_SUN = 132_712_440_018.0;
export const LIGHT_SECONDS_PER_AU = 499.0;

export function hohmannTransfer(r1_au: number, r2_au: number): { delta_v: number; time_days: number } {
  if (r1_au <= 0 || r2_au <= 0) {
    throw new Error('Los radios orbitales deben ser positivos.');
  }
  const r1 = r1_au * AU_KM;
  const r2 = r2_au * AU_KM;
  const a = (r1 + r2) / 2.0;
  const v1 = Math.sqrt(MU_SUN / r1);
  const v2 = Math.sqrt(MU_SUN / r2);
  const vt1 = Math.sqrt(MU_SUN * (2.0 / r1 - 1.0 / a));
  const vt2 = Math.sqrt(MU_SUN * (2.0 / r2 - 1.0 / a));
  const delta_v = Math.abs(vt1 - v1) + Math.abs(vt2 - v2);
  const time_days = (Math.PI * Math.sqrt(Math.pow(a, 3) / MU_SUN)) / 86400.0;
  return { delta_v, time_days };
}

export function orbitalVelocity(planet: Planet): number {
  return Math.sqrt(planet.gravity * planet.radius_km * 1000.0) / 1000.0;
}

export function landingDeltaV(planet: Planet): number {
  return orbitalVelocity(planet);
}

export function commDelaySeconds(origin: Planet, destination: Planet): number {
  return Math.abs(origin.orbit_au - destination.orbit_au) * LIGHT_SECONDS_PER_AU;
}

interface CraterDef {
  cx: number;
  cy: number;
  radius: number;
  depth: number;
}

const WORLD_CRATERS: CraterDef[] = [
  { cx: 22, cy: -18, radius: 11, depth: 1.4 },
  { cx: -26, cy: 24, radius: 14, depth: 1.8 },
  { cx: 34, cy: 30, radius: 9.5, depth: 1.2 },
  { cx: -32, cy: -28, radius: 12.5, depth: 1.5 },
  { cx: 6, cy: 42, radius: 10, depth: 1.3 },
];

export function terrainHeightAt(x: number, y: number, planet: Planet): number {
  const r = Math.sqrt(x * x + y * y);
  const rugged = 1.0 + (3.0 - planet.gravity) * 0.14;

  let z =
    0.45 * rugged * Math.sin(0.14 * x) * Math.cos(0.12 * y) +
    0.22 * rugged * Math.sin(0.38 * x + 0.7) * Math.sin(0.33 * y) +
    0.10 * Math.cos(0.8 * x - 0.5 * y);

  const landingFlatten = Math.min(1.0, Math.max(0.15, (r - 2.5) / 6.0));
  z *= landingFlatten;

  for (const c of WORLD_CRATERS) {
    const d = Math.hypot(x - c.cx, y - c.cy);
    if (d < c.radius * 1.45) {
      const q = d / c.radius;
      if (q < 1.0) {
        z -= c.depth * (1.0 - q * q);
      } else {
        const rim = 1.0 - (q - 1.0) / 0.45;
        z += c.depth * 0.28 * Math.max(0, rim);
      }
    }
  }

  if (r > 62.0) {
    const t = (r - 62.0) / 18.0;
    const ridgeNoise = 1.0 + 0.4 * Math.sin(Math.atan2(y, x) * 7.0);
    z += Math.pow(t, 1.7) * 5.2 * ridgeNoise;
  }

  return z;
}

export const SHIP_HABITAT_BOUNDS = {
  deckHalfW: 4.4,
  deckMinY: -4.0,
  deckMaxY: 4.2,
  deckHeightAboveBase: 1.45,
  rampHalfW: 2.22,
  rampTipY: -10.2,
  bayInnerHalfW: 3.35,
  bayInnerMaxY: 3.05,
} as const;

export function habitatSurfaceAt(
  x: number,
  y: number,
  planet: Planet,
  rampOpen: boolean,
  currentlyInsideOrOnRamp: boolean
): { z: number; zone: 'SURFACE' | 'RAMP' | 'BAY'; rampPitchDeg: number } {
  const baseZ = terrainHeightAt(0, 0, planet);
  const deckZ = baseZ + SHIP_HABITAT_BOUNDS.deckHeightAboveBase;
  const tipY = SHIP_HABITAT_BOUNDS.rampTipY;
  const minY = SHIP_HABITAT_BOUNDS.deckMinY;

  if (
    currentlyInsideOrOnRamp &&
    Math.abs(x) <= SHIP_HABITAT_BOUNDS.deckHalfW &&
    y >= minY &&
    y <= SHIP_HABITAT_BOUNDS.deckMaxY
  ) {
    return { z: deckZ, zone: 'BAY', rampPitchDeg: 0 };
  }

  if (
    rampOpen &&
    Math.abs(x) <= SHIP_HABITAT_BOUNDS.rampHalfW &&
    y >= tipY &&
    y < minY
  ) {
    const tipZ = terrainHeightAt(0, tipY, planet);
    const frac = clip((y - tipY) / (minY - tipY), 0, 1);
    const z = tipZ + (deckZ - tipZ) * frac;
    const rampPitchDeg = Math.atan2(deckZ - tipZ, minY - tipY) * (180 / Math.PI);
    return { z, zone: 'RAMP', rampPitchDeg };
  }

  return { z: terrainHeightAt(x, y, planet), zone: 'SURFACE', rampPitchDeg: 0 };
}

export type SoilType = 'BASALT_BEDROCK' | 'LOOSE_REGOLITH' | 'DEEP_DUST' | 'ICE_CRUST';

export function soilTypeAt(x: number, y: number, planet: Planet): SoilType {
  for (const c of WORLD_CRATERS) {
    const d = Math.hypot(x - c.cx, y - c.cy);
    if (d < c.radius * 0.65) {
      return planet.ice ? 'ICE_CRUST' : 'DEEP_DUST';
    }
    if (d >= c.radius * 0.9 && d <= c.radius * 1.4) {
      return 'BASALT_BEDROCK';
    }
  }
  const z = terrainHeightAt(x, y, planet);
  if (z > 0.45) return 'BASALT_BEDROCK';
  if (z < -0.25) return planet.ice ? 'ICE_CRUST' : 'DEEP_DUST';
  return 'LOOSE_REGOLITH';
}

export function sunAnglesForHour(solarTimeHours: number): { sunElevationDeg: number; sunAzimuthDeg: number } {
  const h = ((solarTimeHours % 24) + 24) % 24;
  // Noon = 12h (+68 deg peak), Sunrise = 6h, Sunset = 18h, Midnight = 0h (-68 deg)
  const phaseRad = ((h - 6) / 24) * Math.PI * 2;
  const sunElevationDeg = Math.sin(phaseRad) * 68;
  const sunAzimuthDeg = (h / 24) * 360;
  return { sunElevationDeg, sunAzimuthDeg };
}

export function isPointInTerrainShadow(
  x: number,
  y: number,
  planet: Planet,
  sunAzimuthDeg: number,
  sunElevationDeg: number
): boolean {
  if (sunElevationDeg <= 0.5) return true;
  if (sunElevationDeg >= 45) return false;
  const azRad = (sunAzimuthDeg * Math.PI) / 180;
  const tanElev = Math.tan((sunElevationDeg * Math.PI) / 180);
  const z0 = terrainHeightAt(x, y, planet) + 0.6;
  const dx = Math.cos(azRad);
  const dy = Math.sin(azRad);
  for (let dist = 2.0; dist <= 26.0; dist += 2.0) {
    const sx = x + dx * dist;
    const sy = y + dy * dist;
    const terrainZ = terrainHeightAt(sx, sy, planet);
    const rayZ = z0 + dist * tanElev;
    if (terrainZ > rayZ) {
      return true;
    }
  }
  return false;
}

export function hasTerrainLineOfSight(p1: Vec3, p2: Vec3, planet: Planet): boolean {
  const steps = 16;
  for (let i = 1; i < steps; i++) {
    const f = i / steps;
    const x = p1[0] + (p2[0] - p1[0]) * f;
    const y = p1[1] + (p2[1] - p1[1]) * f;
    const rayZ = p1[2] + (p2[2] - p1[2]) * f;
    const groundZ = terrainHeightAt(x, y, planet) + 0.15;
    if (groundZ > rayZ) {
      return false;
    }
  }
  return true;
}

export type Vec3 = [number, number, number];

export function buildTransferTrajectory(_origin: Planet, _destination: Planet, n = 40): Vec3[] {
  const span = 18.0;
  const pts: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1);
    pts.push([
      -span * Math.cos(Math.PI * f),
      span * 0.45 * Math.sin(Math.PI * f),
      1.2 + 7.5 * Math.sin(Math.PI * f),
    ]);
  }
  return pts;
}

export function buildSrmTrajectory(srm: SRMEngine, totalSteps = 40): Vec3[] {
  const pts: Vec3[] = [];
  const maxDist = Math.max(srm.distanceAt(totalSteps), 1.0);
  for (let t = 0; t <= totalSteps; t++) {
    const dNorm = srm.distanceAt(t) / maxDist;
    const angle = 0.28 * t;
    const radius = 3.5 + 24.0 * dNorm;
    pts.push([
      radius * Math.cos(angle),
      radius * Math.sin(angle),
      0.35 + 0.12 * Math.sin(t * 0.6),
    ]);
  }
  return pts;
}

// ---------------------------------------------------------------------------
// 4. Fases de misión
// ---------------------------------------------------------------------------

export enum MissionPhase {
  CRUISE = 'CRUISE',
  ORBIT = 'ORBIT',
  LAND = 'LAND',
  SURFACE_OPS = 'SURFACE_OPS',
  TAKEOFF = 'TAKEOFF',
}

export const PHASE_FUEL_FACTOR: Record<MissionPhase, number> = {
  [MissionPhase.CRUISE]: 1.0,
  [MissionPhase.ORBIT]: 0.4,
  [MissionPhase.LAND]: 1.8,
  [MissionPhase.SURFACE_OPS]: 0.6,
  [MissionPhase.TAKEOFF]: 2.0,
};

export function phaseForFraction(frac: number): MissionPhase {
  if (frac < 0.20) return MissionPhase.CRUISE;
  if (frac < 0.35) return MissionPhase.ORBIT;
  if (frac < 0.50) return MissionPhase.LAND;
  if (frac < 0.90) return MissionPhase.SURFACE_OPS;
  return MissionPhase.TAKEOFF;
}

// ---------------------------------------------------------------------------
// 5. Soporte vital
// ---------------------------------------------------------------------------

export interface LifeSupportState {
  crew: number;
  oxygen: number;
  water: number;
  food: number;
  o2_rate: number;
  water_rate: number;
  food_rate: number;
}

export class LifeSupport implements LifeSupportState {
  crew: number;
  oxygen: number;
  water: number;
  food: number;
  o2_rate: number;
  water_rate: number;
  food_rate: number;

  constructor(init: Partial<LifeSupportState> = {}) {
    this.crew = init.crew ?? 1;
    this.oxygen = init.oxygen ?? 100.0;
    this.water = init.water ?? 100.0;
    this.food = init.food ?? 100.0;
    this.o2_rate = init.o2_rate ?? 0.05;
    this.water_rate = init.water_rate ?? 0.03;
    this.food_rate = init.food_rate ?? 0.02;
  }

  consume(hours: number, factor = 1.0): void {
    this.oxygen = Math.max(0.0, this.oxygen - this.o2_rate * this.crew * hours * factor);
    this.water = Math.max(0.0, this.water - this.water_rate * this.crew * hours * factor);
    this.food = Math.max(0.0, this.food - this.food_rate * this.crew * hours * factor);
  }

  get isNominal(): boolean {
    return Math.min(this.oxygen, this.water, this.food) > 20.0;
  }

  resupply(planet: Planet): string {
    const actions: string[] = [];
    if (planet.ice) {
      this.water = 100.0;
      this.oxygen = Math.min(100.0, this.oxygen + 60.0);
      actions.push('hielo -> agua y oxígeno');
    }
    if (planet.regolith_richness >= 0.8) {
      this.food = 100.0;
      actions.push('regolito rico -> alimento');
    } else if (planet.regolith_richness >= 0.5) {
      this.food = Math.min(100.0, this.food + 30.0);
      actions.push('regolito -> alimento parcial');
    }
    if (actions.length === 0) {
      actions.push('sin recursos aprovechables');
    }
    return actions.join('+');
  }

  toDict(): LifeSupportState {
    return {
      crew: this.crew,
      oxygen: this.oxygen,
      water: this.water,
      food: this.food,
      o2_rate: this.o2_rate,
      water_rate: this.water_rate,
      food_rate: this.food_rate,
    };
  }
}

// ---------------------------------------------------------------------------
// 6. Peligros ambientales, Clima y Reacción Estructural del Robot
// ---------------------------------------------------------------------------

export interface Hazard {
  kind: 'DUST_STORM' | 'RADIATION_FLARE' | 'RAIN_SQUALL' | 'HIGH_WIND';
  severity: number;
  description: string;
}

export type WeatherCondition = 'CLEAR' | 'SANDSTORM' | 'RAIN' | 'WIND' | 'RADIATION';

export type DangerLevel = 'SEGURO' | 'PRECAUCIÓN' | 'PELIGROSO' | 'CRÍTICO';

export interface WeatherState {
  condition: WeatherCondition;
  intensity: number;       // 0..1
  windSpeedMs: number;     // m/s
  windDirectionDeg: number;
}

export interface RobotCompositionHealth {
  chassisIntegrityPct: number;   // Corrosión / abrasión de juntas y blindaje
  solarEfficiencyPct: number;    // Suciedad / polvo en paneles solares
  opticsClarityPct: number;      // Polvo / gotas en lentes binoculares
  electronicsHealthPct: number;  // Estrés por radiación o humedad eléctrica
  tractionHealthPct: number;     // Orugas / barro / atascamiento por arena
  internalTempC: number;         // Temperatura del núcleo SRAIM
  dangerLevel: DangerLevel;
  dangerSummary: string;
  recommendedAction: string;
}

export class SeededRNG {
  private state: number;

  constructor(seed: number) {
    this.state = (seed >>> 0) || 1;
  }

  next(): number {
    this.state |= 0;
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

export function rollHazard(planet: Planet, rng: SeededRNG): Hazard | null {
  const probability = Math.max(planet.storm, planet.radiation) * 0.15;
  if (rng.next() >= probability) {
    return null;
  }
  if (planet.storm >= planet.radiation) {
    return {
      kind: 'DUST_STORM',
      severity: planet.storm,
      description: `tormenta de polvo en ${planet.name} (T=${planet.temperature_c.toFixed(0)} C)`,
    };
  }
  return {
    kind: 'RADIATION_FLARE',
    severity: planet.radiation,
    description: `erupción de radiación en ${planet.name}`,
  };
}

// ---------------------------------------------------------------------------
// 7. Controlador inferencial SRAIM
// ---------------------------------------------------------------------------

export const DRONE_ROLES = ['RELAY_DRONE', 'SAMPLER', 'SURVEYOR', 'REPAIR'] as const;
export type DroneRole = (typeof DRONE_ROLES)[number];

export interface SRAIMUnit {
  unit_id: string;
  position: Vec3;
  scale: number;
  role: DroneRole;
  samples: number;
}

function clip(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export class SRAIMCore {
  srm: SRMEngine;
  energy: number;
  regolith: number;
  replicationThreshold: number;
  units: SRAIMUnit[];
  decisionLog: string[];
  samplesCollected: number;

  constructor(
    srm: SRMEngine,
    energy = 100.0,
    regolith = 65.0,
    replicationThreshold = 80.0
  ) {
    this.srm = srm;
    this.energy = energy;
    this.regolith = regolith;
    this.replicationThreshold = replicationThreshold;
    this.units = [];
    this.decisionLog = [];
    this.samplesCollected = 0;
  }

  stepInference(t: number, hazard: Hazard | null = null): string {
    const [y, x] = this.srm.decompose(t);
    const vInst = this.srm.velocityAt(t);
    const gFactor = this.srm.effectiveGrowthFactor(t);

    const harvestDelta = 6.5 * gFactor;
    const burnDelta = 0.015 * Math.abs(vInst) + 2.0;
    this.energy = clip(this.energy + harvestDelta * 0.45 - burnDelta, 0.0, 150.0);
    this.regolith = clip(this.regolith + harvestDelta * 0.55 - 1.5, 0.0, 200.0);

    if (hazard !== null) {
      this.energy = clip(this.energy - 4.0 * hazard.severity, 0.0, 150.0);
    }

    const tStr = String(t).padStart(3, '0');
    let decision: string;

    if (
      this.energy >= this.replicationThreshold &&
      this.regolith >= this.replicationThreshold &&
      x === 0 &&
      this.units.length < 6
    ) {
      this.energy -= 22.0;
      this.regolith -= 28.0;
      const angle = this.units.length * (Math.PI / 3.0) + 0.4;
      const radius = 12.0 + (this.units.length % 2) * 8.0;
      const pos: Vec3 = [
        radius * Math.cos(angle),
        radius * Math.sin(angle),
        0.85,
      ];
      const role = DRONE_ROLES[this.units.length % DRONE_ROLES.length];
      const unitId = `SRAIM-AV-${String(this.units.length + 1).padStart(2, '0')}`;
      this.units.push({
        unit_id: unitId,
        position: pos,
        scale: 0.35,
        role,
        samples: 0,
      });
      decision = `t=${tStr} (y=${y}, x=${x}) -> REPLICATE ${unitId} [${role}]`;
    } else if (this.energy < 35.0) {
      decision = `t=${tStr} (y=${y}, x=${x}) -> CONSERVE_ENERGY`;
    } else if (hazard !== null && hazard.severity >= 0.6 && this.energy < 80.0) {
      decision = `t=${tStr} (y=${y}, x=${x}) -> SHELTER (${hazard.kind})`;
    } else if (this.units.some((u) => u.role === 'REPAIR') && this.energy < 60.0) {
      this.energy = clip(this.energy + 6.0, 0.0, 150.0);
      decision = `t=${tStr} (y=${y}, x=${x}) -> REPAIR_NUCLEUS`;
    } else if (this.units.some((u) => u.role === 'SAMPLER')) {
      this.samplesCollected += 1;
      this.regolith = clip(this.regolith - 0.5, 0.0, 200.0);
      decision = `t=${tStr} (y=${y}, x=${x}) -> SAMPLE_REGOLITH (total=${this.samplesCollected})`;
    } else if (this.units.some((u) => u.role === 'SURVEYOR')) {
      decision = `t=${tStr} (y=${y}, x=${x}) -> SURVEY_SECTOR (V=${vInst.toFixed(1)})`;
    } else if (x % 2 === 0) {
      decision = `t=${tStr} (y=${y}, x=${x}) -> EXPLORE (V=${vInst.toFixed(1)})`;
    } else {
      decision = `t=${tStr} (y=${y}, x=${x}) -> HARVEST_REGOLITH`;
    }

    this.decisionLog.push(decision);
    return decision;
  }
}

// ---------------------------------------------------------------------------
// 8. Laboratorio Exploratorio: Mundo, Rig, Fotos, HIL y Composición
// ---------------------------------------------------------------------------

export interface RockObstacle {
  id: string;
  position: Vec3;
  radius: number;
  scaleY: number;
  mineralRich: boolean;
  collected: boolean;
}

export interface WorldLandmark {
  id: string;
  name: string;
  position: Vec3;
  kind: 'lander' | 'crater' | 'mineral_vein' | 'ice_deposit';
}

export type SurfaceFeatureKind =
  | 'hematite_spheres'
  | 'lava_tube'
  | 'delta_clay'
  | 'meteorite'
  | 'ice_crystal'
  | 'geyser'
  | 'methane_lake'
  | 'sulfur_fumarole'
  | 'scarp_ridge'
  | 'stromatolite';

export interface SurfaceFeature {
  id: string;
  name: string;
  kind: SurfaceFeatureKind;
  elementComposition: string;
  scientificNote: string;
  position: Vec3;
  radius: number;
  color: string;
  accentColor: string;
  hasPlume: boolean;
  scanned: boolean;
  sampled: boolean;
}

export interface SlamPoint {
  x: number;
  y: number;
  z: number;
  kind: 'terrain' | 'obstacle' | 'mineral';
}

export type SensorMode = 'FUSION_LIDAR_STEREO' | 'LIDAR_IMU_ONLY' | 'STEREO_OPTICAL';

export interface RobotRigState {
  headingRad: number;
  armPitchDeg: number;
  armExtend: number;
  gripperOpen: number;
  headYawDeg: number;
  headPitchDeg: number;
  headlightOn: boolean;
  wheelSpinRad: number;
}

export interface CapturedPhotoMeta {
  ambientTempC: number;
  weather: string;
  nearestFeatureName: string | null;
  nearestFeatureComposition: string | null;
  nearestFeatureNote: string | null;
  dominantMineral: string;
  peaks: SpectrometerPeak[];
}

export interface CapturedPhoto {
  id: string;
  timestamp_t: number;
  dataUrl: string;
  planet: string;
  x: number;
  y: number;
  z: number;
  headingDeg: number;
  sensorMode: SensorMode;
  caption: string;
  meta?: CapturedPhotoMeta;
}

export interface HILTelemetryFrame {
  timestamp_t: number;
  imu_pitch_deg: number;
  imu_roll_deg: number;
  wheel_slip_pct: number;
  bus_voltage_v: number;
  bus_current_a: number;
  lidar_pts_per_sec: number;
  optical_visibility_pct: number;
  comm_latency_s: number;
  autonomous_local_mode: boolean;
}

export interface StepTelemetryPoint {
  t: number;
  phase: MissionPhase;
  energy: number;
  fuel: number;
  coveragePct: number;
  slamCount: number;
  slipPct: number;
  sinkageCm: number;
  solarPowerW: number;
  heaterLoadW: number;
  internalTempC: number;
  signalStrengthPct: number;
  hadHazard: boolean;
}

export interface TerramechanicsState {
  soilType: SoilType;
  sinkageCm: number;
  rollingResistanceN: number;
  drawbarPullN: number;
  cohesionKpa: number;
  mobilityNominal: boolean;
}

export interface SolarThermalState {
  solarTimeHours: number;
  autoDayNight: boolean;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  inShadow: boolean;
  solarIrradianceWm2: number;
  solarPowerW: number;
  heaterLoadW: number;
  driveLoadW: number;
  netPowerW: number;
  ambientTempC: number;
}

export interface CommsLOSState {
  hasDirectBaseLOS: boolean;
  relayedViaDroneId: string | null;
  signalStrengthPct: number;
  storeAndForwardBuffer: number;
  packetsTransmitted: number;
}

export interface FaultInjectionState {
  leftTrackFault: boolean;
  imuDriftEnabled: boolean;
  stereoFailure: boolean;
}

export type MissionProfileId =
  | 'CUSTOM'
  | 'PERSEVERANCE_JEZERO'
  | 'VIPER_SHACKLETON'
  | 'CADRE_LUNAR_SWARM'
  | 'DRAGONFLY_TITAN';

export interface MissionProfileSpec {
  id: MissionProfileId;
  name: string;
  reference: string;
  origin: string;
  destination: string;
  solarTimeHours: number;
  initialWeather: WeatherCondition;
  weatherIntensity: number;
  sensorMode: SensorMode;
  description: string;
}

export const NASA_MISSION_PROFILES: MissionProfileSpec[] = [
  {
    id: 'PERSEVERANCE_JEZERO',
    name: 'Marte · Cráter Jezero',
    reference: 'Mars 2020 Perseverance + Ingenuity',
    origin: 'tierra',
    destination: 'marte',
    solarTimeHours: 13.5,
    initialWeather: 'CLEAR',
    weatherIntensity: 0.55,
    sensorMode: 'FUSION_LIDAR_STEREO',
    description: 'Exploración de vetas minerales con alta latencia COM y apoyo aéreo SRAIM.',
  },
  {
    id: 'VIPER_SHACKLETON',
    name: 'Luna · Cráter Shackleton',
    reference: 'NASA VIPER Polar Ice Rover',
    origin: 'tierra',
    destination: 'luna',
    solarTimeHours: 6.4,
    initialWeather: 'CLEAR',
    weatherIntensity: 0.35,
    sensorMode: 'LIDAR_IMU_ONLY',
    description: 'Sol rasante (6°), sombras profundas en cráteres con hielo y polvo lunar blando.',
  },
  {
    id: 'CADRE_LUNAR_SWARM',
    name: 'Luna · Enjambre Cooperativo',
    reference: 'NASA CADRE Multi-Rover Mesh',
    origin: 'tierra',
    destination: 'luna',
    solarTimeHours: 11.0,
    initialWeather: 'CLEAR',
    weatherIntensity: 0.3,
    sensorMode: 'FUSION_LIDAR_STEREO',
    description: 'Mapeo distribuido y retransmisión de señal por malla cuando el relieve bloquea la base.',
  },
  {
    id: 'DRAGONFLY_TITAN',
    name: 'Titán · Cuenca Criogénica',
    reference: 'NASA Dragonfly Titan Analog',
    origin: 'tierra',
    destination: 'titan',
    solarTimeHours: 14.0,
    initialWeather: 'WIND',
    weatherIntensity: 0.72,
    sensorMode: 'FUSION_LIDAR_STEREO',
    description: 'Atmósfera densa a -179 °C con calentadores de supervivencia y ráfagas en baja gravedad.',
  },
];

export interface ExperimentSample {
  seq: number;
  t: number;
  solarTimeH: number;
  profile: MissionProfileId;
  planet: string;
  x: number;
  y: number;
  z: number;
  soilType: SoilType;
  sinkageCm: number;
  slipPct: number;
  solarPowerW: number;
  heaterLoadW: number;
  internalTempC: number;
  energy: number;
  fuel: number;
  hasLOS: boolean;
  signalPct: number;
  weather: WeatherCondition;
  dangerLevel: DangerLevel;
  chassisPct: number;
  opticsPct: number;
  electronicsPct: number;
  samples: number;
  coveragePct: number;
}

export interface HabitatState {
  rampOpen: boolean;
  isOnRamp: boolean;
  isSheltered: boolean;
  airlockSealed: boolean;
  distanceToShipM: number;
  samplesStoredInShip: number;
  shipPowerBusKw: number;
  autoAction: 'IDLE' | 'BOARDING' | 'EXITING';
  shelterStatusLabel: string;
}

export interface CartRockSpecimen {
  id: string;
  mineralRich: boolean;
  massKg: number;
}

export interface CargoCartState {
  x: number;
  y: number;
  z: number;
  headingRad: number;
  wheelSpinRad: number;
  pitchDeg: number;
}

export interface StabilityMetrics {
  totalMassKg: number;
  comHeightM: number;
  criticalRollDeg: number;
  criticalPitchDeg: number;
  rollMarginDeg: number;
  pitchMarginDeg: number;
  stabilityMarginPct: number;
  tippingRisk: 'ESTABLE' | 'PRECAUCIÓN_PENDIENTE' | 'RIESGO_VUELCO';
}

export interface ForceVectorTelemetry {
  weightN: number;
  normalN: number;
  rollingResistanceN: number;
  drawbarPullN: number;
  slopeDeg: number;
}

export interface SpectrometerPeak {
  element: string;
  symbol: string;
  wavelengthNm: number;
  intensityPct: number;
  color: string;
}

export interface SpectrometerResult {
  analyzedCount: number;
  analyzedMassKg: number;
  dominantMineral: string;
  hydrationPct: number;
  peaks: SpectrometerPeak[];
}

export interface PowerSizingState {
  solarPanelAreaM2: number;
  batteryCapacityU: number;
  autonomyHoursNight: number;
  panelDragFactor: number;
  designVerdict: string;
}

export type DelayedActionKind = 'FWD' | 'BACK' | 'LEFT' | 'RIGHT' | 'GRAB' | 'PHOTO';

export interface DelayedCommandItem {
  id: string;
  label: string;
  action: DelayedActionKind;
  durationS: number;
  queuedAtMs: number;
  executeAtMs: number;
  status: 'EN_TRANSITO' | 'EJECUTADO';
}

export type MissionChallengeId =
  | 'SHACKLETON_ICE'
  | 'JEZERO_RF_SURVEY'
  | 'STORM_LATENCY_SURVIVAL';

export interface RubricCriterion {
  label: string;
  met: boolean;
  progressText: string;
  points: number;
  maxPoints: number;
}

export interface ChallengeEvaluation {
  challengeId: MissionChallengeId;
  title: string;
  description: string;
  score: number;
  maxScore: number;
  gradeLabel: string;
  criteria: RubricCriterion[];
}

export interface DroppedBeacon {
  id: string;
  x: number;
  y: number;
  z: number;
}

export interface LavaTubeState {
  inside: boolean;
  activeTubeId: string | null;
  activeTubeName: string | null;
  nearbyTubeId: string | null;
  nearbyTubeName: string | null;
  radiationShieldPct: number;
  droppedBeacons: DroppedBeacon[];
}

export type ScoutDroneMode = 'DOCKED' | 'HOVER_FOLLOW' | 'RECON_AHEAD' | 'RECON_CRATER' | 'RETURNING';

export interface ScoutDroneState {
  deployed: boolean;
  mode: ScoutDroneMode;
  isAirborne: boolean;
  vehicleLabel: string;
  x: number;
  y: number;
  z: number;
  headingRad: number;
  rotorSpinRad: number;
  targetX: number;
  targetY: number;
  batteryPct: number;
  aheadSlopeDeg: number;
  aheadSummary: string;
}

export interface LaunchWindowState {
  active: boolean;
  remainingS: number;
  totalS: number;
  targetSamples: number;
  launched: boolean;
  launchProgress: number;
  outcome: 'NONE' | 'SUCCESS' | 'FAILED_WINDOW' | 'FAILED_UNSEALED';
  summary: string;
}

export interface LabExperimentState {
  missionProfile: MissionProfileId;
  sensorMode: SensorMode;
  injectedHazard: Hazard | null;
  weather: WeatherState;
  composition: RobotCompositionHealth;
  terramechanics: TerramechanicsState;
  solarThermal: SolarThermalState;
  commsLOS: CommsLOSState;
  faults: FaultInjectionState;
  habitat: HabitatState;
  lavaTube: LavaTubeState;
  scoutDrone: ScoutDroneState;
  launchWindow: LaunchWindowState;
  cartRocks: CartRockSpecimen[];
  cart: CargoCartState;
  stability: StabilityMetrics;
  forces: ForceVectorTelemetry;
  spectrometer: SpectrometerResult;
  powerSizing: PowerSizingState;
  latencyChallenge: {
    enabled: boolean;
    delayS: number;
    executedCount: number;
    queue: DelayedCommandItem[];
  };
  activeChallengeId: MissionChallengeId;
  rfVersion: number;
  gripperTorqueNm: number;
  lastGrabMassKg: number;
  commsBlackout: boolean;
  latencyOverrideS: number | null;
  obstacles: RockObstacle[];
  landmarks: WorldLandmark[];
  surfaceFeatures: SurfaceFeature[];
  lastDiscovery: SurfaceFeature | null;
  slamPoints: SlamPoint[];
  visitedCells: Set<string>;
  coveragePct: number;
  autonomousRecoveries: number;
  lastStepHadHazard: boolean;
  hilFrame: HILTelemetryFrame;
  history: StepTelemetryPoint[];
  experimentLog: ExperimentSample[];
  rig: RobotRigState;
  manualControlActive: boolean;
}

export function generateWorldLandmarks(planet: Planet): WorldLandmark[] {
  return [
    {
      id: 'LM-BASE',
      name: 'Módulo Base',
      position: [0, 0, terrainHeightAt(0, 0, planet)],
      kind: 'lander',
    },
    {
      id: 'LM-CRATER-1',
      name: 'Cráter Boreal',
      position: [22, -18, terrainHeightAt(22, -18, planet)],
      kind: 'crater',
    },
    {
      id: 'LM-CRATER-2',
      name: 'Cuenca Occidental',
      position: [-26, 24, terrainHeightAt(-26, 24, planet)],
      kind: 'crater',
    },
    {
      id: 'LM-MINERAL',
      name: 'Veta Basáltica',
      position: [34, 30, terrainHeightAt(34, 30, planet)],
      kind: 'mineral_vein',
    },
    {
      id: 'LM-ICE',
      name: planet.ice ? 'Depósito de Hielo' : 'Cresta Térmica',
      position: [-32, -28, terrainHeightAt(-32, -28, planet)],
      kind: 'ice_deposit',
    },
  ];
}

export function generateAnalogObstacles(planet: Planet, seed: number, count = 88): RockObstacle[] {
  const rng = new SeededRNG(seed + 1337);
  const obstacles: RockObstacle[] = [];
  for (let i = 0; i < count; i++) {
    let x = 0;
    let y = 0;
    for (let attempt = 0; attempt < 12; attempt++) {
      const angle = rng.next() * Math.PI * 2;
      const dist = 6.5 + Math.sqrt(rng.next()) * 61.0;
      x = dist * Math.cos(angle);
      y = dist * Math.sin(angle);
      // Keep spaceship landing pad & ramp approach corridor clear of boulders
      const inPadZone = Math.abs(x) < 6.8 && y > -13.2 && y < 6.4;
      if (!inPadZone) break;
    }
    const z = terrainHeightAt(x, y, planet);
    const radius = 0.35 + rng.next() * 0.75;
    obstacles.push({
      id: `OBS-${String(i + 1).padStart(2, '0')}`,
      position: [x, y, z],
      radius,
      scaleY: 0.65 + rng.next() * 0.85,
      mineralRich: rng.next() < planet.regolith_richness * 0.65,
      collected: false,
    });
  }
  return obstacles;
}

interface FeatureBlueprint {
  name: string;
  kind: SurfaceFeatureKind;
  elementComposition: string;
  scientificNote: string;
  radius: number;
  color: string;
  accentColor: string;
  hasPlume: boolean;
}

const PLANET_FEATURE_BLUEPRINTS: Record<string, FeatureBlueprint[]> = {
  marte: [
    {
      name: 'Esférulas de Hematita ("Arándanos")',
      kind: 'hematite_spheres',
      elementComposition: 'Fe₂O₃ · Óxido férrico cristalino',
      scientificNote: 'Concreciones formadas en agua subterránea antigua (análogo Opportunity).',
      radius: 1.5,
      color: '#475569',
      accentColor: '#38bdf8',
      hasPlume: false,
    },
    {
      name: 'Tubo de Lava Basáltico',
      kind: 'lava_tube',
      elementComposition: 'Basalto olivínico · Refugio térmico',
      scientificNote: 'Caverna volcánica natural con escudo frente a radiación y posible hielo interno.',
      radius: 2.6,
      color: '#57362b',
      accentColor: '#f59e0b',
      hasPlume: false,
    },
    {
      name: 'Estratos de Delta Antiguo',
      kind: 'delta_clay',
      elementComposition: 'Filosilicatos · Arcillas Mg/Fe + H₂O',
      scientificNote: 'Sedimentos lacustres capaces de preservar biofirmas microbianas antiguas.',
      radius: 2.1,
      color: '#a16207',
      accentColor: '#fbbf24',
      hasPlume: false,
    },
    {
      name: 'Meteorito Metálico Fe-Ni',
      kind: 'meteorite',
      elementComposition: 'Fe 91% · Ni 7.5% · Trazas Ir',
      scientificNote: 'Fragmento siderito preservado en la tenue atmósfera marciana.',
      radius: 1.35,
      color: '#64748b',
      accentColor: '#22d3ee',
      hasPlume: false,
    },
    {
      name: 'Ventilación de Hielo Seco CO₂',
      kind: 'geyser',
      elementComposition: 'CO₂ sólido + Polvo silicatado',
      scientificNote: 'Sublimación estacional que expulsa chorros fríos al calentarse el subsuelo.',
      radius: 1.6,
      color: '#9a3412',
      accentColor: '#bae6fd',
      hasPlume: true,
    },
  ],
  luna: [
    {
      name: 'Cristales de Hielo Polar',
      kind: 'ice_crystal',
      elementComposition: 'H₂O cristalino · Volátiles OH⁻',
      scientificNote: 'Reservorio clave en sombra permanente para producir agua y propelente H₂/O₂.',
      radius: 1.7,
      color: '#7dd3fc',
      accentColor: '#38bdf8',
      hasPlume: false,
    },
    {
      name: 'Veta de Ilmenita y Helio-3',
      kind: 'scarp_ridge',
      elementComposition: 'FeTiO₃ · ³He implantado solar',
      scientificNote: 'Regolito basáltico rico en titanio e isótopos de fusión implantados por viento solar.',
      radius: 2.0,
      color: '#334155',
      accentColor: '#a78bfa',
      hasPlume: false,
    },
    {
      name: 'Vidrio de Impacto Lunar',
      kind: 'hematite_spheres',
      elementComposition: 'Silicatos fundidos · Mg-Fe vítreo',
      scientificNote: 'Esférulas vítreas creadas por impactos micrometeoríticos a hipervelocidad.',
      radius: 1.4,
      color: '#1e293b',
      accentColor: '#34d399',
      hasPlume: false,
    },
    {
      name: 'Entrada de Tubo de Lava Lunar',
      kind: 'lava_tube',
      elementComposition: 'Anortosita + Basalto mare',
      scientificNote: 'Túnel subterráneo estable a -20°C ideal para bases lunares protegidas.',
      radius: 2.7,
      color: '#475569',
      accentColor: '#f59e0b',
      hasPlume: false,
    },
  ],
  europa: [
    {
      name: 'Géiser Criovolcánico',
      kind: 'geyser',
      elementComposition: 'H₂O vapor + Sales NaCl/MgSO₄',
      scientificNote: 'Pluma activa proveniente del océano subsuperficial bajo la corteza helada.',
      radius: 1.9,
      color: '#cbd5e1',
      accentColor: '#38bdf8',
      hasPlume: true,
    },
    {
      name: 'Aguja de Hielo Azul',
      kind: 'ice_crystal',
      elementComposition: 'H₂O puro · Peróxido H₂O₂',
      scientificNote: 'Formación fracturada por mareas gravitacionales de Júpiter.',
      radius: 1.8,
      color: '#93c5fd',
      accentColor: '#06b6d4',
      hasPlume: false,
    },
    {
      name: 'Cresta de Sales Sulfatadas',
      kind: 'delta_clay',
      elementComposition: 'MgSO₄ · H₂SO₄ hidratado',
      scientificNote: 'Salmuera rojiza irradiada que aflora desde fracturas tectónicas de hielo.',
      radius: 2.0,
      color: '#9f1239',
      accentColor: '#fb7185',
      hasPlume: false,
    },
    {
      name: 'Caverna Subglacial de Europa',
      kind: 'lava_tube',
      elementComposition: 'Hielo cortical · Escudo antijoviano',
      scientificNote: 'Grieta cubierta que bloquea 100% la radiación letal de Júpiter.',
      radius: 2.6,
      color: '#475569',
      accentColor: '#38bdf8',
      hasPlume: false,
    },
  ],
  titan: [
    {
      name: 'Charco de Metano Líquido',
      kind: 'methane_lake',
      elementComposition: 'CH₄ / C₂H₆ líquido (-179 °C)',
      scientificNote: 'Hidrocarburos líquidos estables en superficie bajo presión densa de nitrógeno.',
      radius: 2.8,
      color: '#0f172a',
      accentColor: '#38bdf8',
      hasPlume: false,
    },
    {
      name: 'Duna de Tolinas Orgánicas',
      kind: 'delta_clay',
      elementComposition: 'Polímeros C-H-N complejos',
      scientificNote: 'Aerosoles orgánicos formados en la alta atmósfera por radiación UV.',
      radius: 2.1,
      color: '#b45309',
      accentColor: '#fbbf24',
      hasPlume: false,
    },
    {
      name: 'Criovolcán de Amoníaco',
      kind: 'geyser',
      elementComposition: 'NH₃ + H₂O criogénico',
      scientificNote: 'Emisión fría de agua-amoníaco desde el manto interno de Titán.',
      radius: 1.8,
      color: '#78350f',
      accentColor: '#7dd3fc',
      hasPlume: true,
    },
    {
      name: 'Gruta Criogénica Kárstica',
      kind: 'lava_tube',
      elementComposition: 'Hielo de agua compacto · Refugio',
      scientificNote: 'Caverna formada por disolución de hidrocarburos, aislada de lluvia de metano.',
      radius: 2.6,
      color: '#7c2d12',
      accentColor: '#f59e0b',
      hasPlume: false,
    },
  ],
  venus: [
    {
      name: 'Fumarola de Azufre y Pirita',
      kind: 'sulfur_fumarole',
      elementComposition: 'SO₂ · FeS₂ · H₂SO₄ vapor',
      scientificNote: 'Emisión volcánica activa a 464 °C con depósitos amarillos de azufre.',
      radius: 1.8,
      color: '#ca8a04',
      accentColor: '#facc15',
      hasPlume: true,
    },
    {
      name: 'Tubo Volcánico "Pancake"',
      kind: 'lava_tube',
      elementComposition: 'Lava viscosa silicatada',
      scientificNote: 'Conducto volcánico achatado por la inmensa presión atmosférica venusiana (92 bar).',
      radius: 2.6,
      color: '#7c2d12',
      accentColor: '#fb923c',
      hasPlume: false,
    },
    {
      name: 'Tesera Tectónica Plegada',
      kind: 'scarp_ridge',
      elementComposition: 'Basalto metamórfico + Piroxeno',
      scientificNote: 'Terreno continental antiguo altamente fracturado por compresión térmica.',
      radius: 2.1,
      color: '#78350f',
      accentColor: '#f59e0b',
      hasPlume: false,
    },
  ],
  mercurio: [
    {
      name: 'Escarpa Tectónica Lobulada',
      kind: 'scarp_ridge',
      elementComposition: 'Silicatos Mg + Núcleo Fe-Ni',
      scientificNote: 'Acantilado formado al contraerse el gigantesco núcleo metálico de Mercurio.',
      radius: 2.2,
      color: '#57534e',
      accentColor: '#cbd5e1',
      hasPlume: false,
    },
    {
      name: 'Depósito de Grafito Primordial',
      kind: 'meteorite',
      elementComposition: 'Carbono grafítico + Sulfuro CaS',
      scientificNote: 'Restos oscuros de la corteza de flotación original del planeta.',
      radius: 1.6,
      color: '#1e293b',
      accentColor: '#94a3b8',
      hasPlume: false,
    },
    {
      name: 'Hielo en Sombra Perpetua',
      kind: 'ice_crystal',
      elementComposition: 'H₂O + Compuestos orgánicos oscuros',
      scientificNote: 'Hielo preservado dentro de cráter polar pese a los 167 °C medios diurnos.',
      radius: 1.7,
      color: '#67e8f9',
      accentColor: '#06b6d4',
      hasPlume: false,
    },
    {
      name: 'Tubo de Lava Mercuriano',
      kind: 'lava_tube',
      elementComposition: 'Basalto bajo en Fe · Refugio solar',
      scientificNote: 'Túnel subterráneo protegido frente a la radiación solar extrema diurna.',
      radius: 2.6,
      color: '#44403c',
      accentColor: '#f59e0b',
      hasPlume: false,
    },
  ],
  tierra: [
    {
      name: 'Estromatolito Fósil',
      kind: 'stromatolite',
      elementComposition: 'CaCO₃ biogénico · Biofirma',
      scientificNote: 'Estructura laminada creada por cianobacterias: patrón clave en astrobiología.',
      radius: 1.8,
      color: '#3f6212',
      accentColor: '#4ade80',
      hasPlume: false,
    },
    {
      name: 'Fuente Hidrotermal Travertino',
      kind: 'sulfur_fumarole',
      elementComposition: 'H₂O caliente + Carbonatos + SiO₂',
      scientificNote: 'Ecosistema quimiosintético análogo a posibles hábitats en Europa y Marte antiguo.',
      radius: 2.0,
      color: '#0e7490',
      accentColor: '#22d3ee',
      hasPlume: true,
    },
    {
      name: 'Meteorito Condrítico',
      kind: 'meteorite',
      elementComposition: 'Olivino · Piroxeno · Fe-Ni',
      scientificNote: 'Cápsula del tiempo del Sistema Solar primitivo (4.500 millones de años).',
      radius: 1.4,
      color: '#475569',
      accentColor: '#f59e0b',
      hasPlume: false,
    },
    {
      name: 'Tubo Volcánico Analógico',
      kind: 'lava_tube',
      elementComposition: 'Basalto vesicular · Sitio de prueba',
      scientificNote: 'Caverna terrestre usada para calibrar protocolos de exploración subterránea.',
      radius: 2.6,
      color: '#334155',
      accentColor: '#f59e0b',
      hasPlume: false,
    },
  ],
};

export function generatePlanetFeatures(planet: Planet, seed: number): SurfaceFeature[] {
  const rng = new SeededRNG(seed + 7919);
  const pool = PLANET_FEATURE_BLUEPRINTS[planet.name] ?? PLANET_FEATURE_BLUEPRINTS.marte;
  const total = 10;
  const features: SurfaceFeature[] = [];

  for (let i = 0; i < total; i++) {
    const bp = pool[i % pool.length];
    let x = 0;
    let y = 0;
    // Place first 2 discoveries within easy reach (~14-24m) and spread the rest across the arena
    for (let attempt = 0; attempt < 16; attempt++) {
      const angle = (i * 2.39996 + rng.next() * 0.7) % (Math.PI * 2);
      const dist = i < 2 ? 14.5 + rng.next() * 9.5 : 22 + rng.next() * 38;
      x = Number((dist * Math.cos(angle)).toFixed(1));
      y = Number((dist * Math.sin(angle)).toFixed(1));
      const inPadZone = Math.abs(x) < 7.8 && y > -14.2 && y < 7.4;
      const tooCloseOther = features.some((f) => Math.hypot(f.position[0] - x, f.position[1] - y) < 9.5);
      if (!inPadZone && !tooCloseOther) break;
    }
    const z = terrainHeightAt(x, y, planet);
    features.push({
      id: `FEAT-${String(i + 1).padStart(2, '0')}`,
      name: bp.name,
      kind: bp.kind,
      elementComposition: bp.elementComposition,
      scientificNote: bp.scientificNote,
      position: [x, y, z],
      radius: bp.radius,
      color: bp.color,
      accentColor: bp.accentColor,
      hasPlume: bp.hasPlume,
      scanned: false,
      sampled: false,
    });
  }
  return features;
}

// ---------------------------------------------------------------------------
// 9. Configuración y estado de la misión
// ---------------------------------------------------------------------------

export interface MissionConfig {
  origin: string;
  destination: string;
  crew: number;
  steps: number;
  seed: number;
  fuel: number;
}

export const DEFAULT_MISSION_CONFIG: MissionConfig = {
  origin: 'tierra',
  destination: 'marte',
  crew: 1,
  steps: 36,
  seed: 42,
  fuel: 100.0,
};

export function parseMissionConfig(data: Partial<MissionConfig>): MissionConfig {
  return {
    origin: typeof data.origin === 'string' ? data.origin : DEFAULT_MISSION_CONFIG.origin,
    destination: typeof data.destination === 'string' ? data.destination : DEFAULT_MISSION_CONFIG.destination,
    crew: typeof data.crew === 'number' && data.crew > 0 ? Math.floor(data.crew) : DEFAULT_MISSION_CONFIG.crew,
    steps: typeof data.steps === 'number' && data.steps > 0 ? Math.floor(data.steps) : DEFAULT_MISSION_CONFIG.steps,
    seed: typeof data.seed === 'number' ? Math.floor(data.seed) : DEFAULT_MISSION_CONFIG.seed,
    fuel: typeof data.fuel === 'number' && data.fuel >= 0 ? data.fuel : DEFAULT_MISSION_CONFIG.fuel,
  };
}

export interface MissionJSON {
  config: MissionConfig;
  phase: MissionPhase;
  t: number;
  fuel: number;
  ship_pos: Vec3;
  life: LifeSupportState;
  sraim: {
    energy: number;
    regolith: number;
    samples_collected: number;
    units: Array<{
      unit_id: string;
      role: DroneRole;
      position: Vec3;
      samples: number;
    }>;
    decision_log: string[];
  };
  log: string[];
}

const ARENA_GRID_CELLS = 40 * 40;

export class Mission {
  config: MissionConfig;
  srm: SRMEngine;
  sraim: SRAIMCore;
  life: LifeSupport;
  phase: MissionPhase;
  t: number;
  fuel: number;
  shipPos: Vec3;
  log: string[];
  transferDeltaV: number;
  transferDays: number;
  commDelayS: number;
  rng: SeededRNG;
  lab: LabExperimentState;

  private constructor(
    config: MissionConfig,
    srm: SRMEngine,
    sraim: SRAIMCore,
    life: LifeSupport,
    transferDeltaV: number,
    transferDays: number,
    commDelayS: number,
    obstacles: RockObstacle[],
    landmarks: WorldLandmark[],
    surfaceFeatures: SurfaceFeature[]
  ) {
    this.config = config;
    this.srm = srm;
    this.sraim = sraim;
    this.life = life;
    this.phase = MissionPhase.CRUISE;
    this.t = 0;
    this.fuel = config.fuel;
    this.shipPos = [0.0, -3.5, 0.1];
    this.log = [];
    this.transferDeltaV = transferDeltaV;
    this.transferDays = transferDays;
    this.commDelayS = commDelayS;
    this.rng = new SeededRNG(config.seed);
    this.lab = {
      missionProfile: 'PERSEVERANCE_JEZERO',
      sensorMode: 'FUSION_LIDAR_STEREO',
      injectedHazard: null,
      weather: {
        condition: 'CLEAR',
        intensity: 0.75,
        windSpeedMs: 4.0,
        windDirectionDeg: 45,
      },
      composition: {
        chassisIntegrityPct: 100,
        solarEfficiencyPct: 100,
        opticsClarityPct: 100,
        electronicsHealthPct: 100,
        tractionHealthPct: 100,
        internalTempC: 24,
        dangerLevel: 'SEGURO',
        dangerSummary: 'Condiciones estables para exploración y muestreo.',
        recommendedAction: 'Operación nominal.',
      },
      terramechanics: {
        soilType: 'LOOSE_REGOLITH',
        sinkageCm: 1.4,
        rollingResistanceN: 68,
        drawbarPullN: 420,
        cohesionKpa: 1.8,
        mobilityNominal: true,
      },
      solarThermal: {
        solarTimeHours: 13.0,
        autoDayNight: false,
        sunElevationDeg: 62,
        sunAzimuthDeg: 195,
        inShadow: false,
        solarIrradianceWm2: 520,
        solarPowerW: 165,
        heaterLoadW: 18,
        driveLoadW: 25,
        netPowerW: 122,
        ambientTempC: -35,
      },
      commsLOS: {
        hasDirectBaseLOS: true,
        relayedViaDroneId: null,
        signalStrengthPct: 98,
        storeAndForwardBuffer: 0,
        packetsTransmitted: 0,
      },
      faults: {
        leftTrackFault: false,
        imuDriftEnabled: false,
        stereoFailure: false,
      },
      habitat: {
        rampOpen: true,
        isOnRamp: false,
        isSheltered: false,
        airlockSealed: false,
        distanceToShipM: 12.0,
        samplesStoredInShip: 0,
        shipPowerBusKw: 4.2,
        autoAction: 'IDLE',
        shelterStatusLabel: 'En superficie (Expuesto)',
      },
      lavaTube: {
        inside: false,
        activeTubeId: null,
        activeTubeName: null,
        nearbyTubeId: null,
        nearbyTubeName: null,
        radiationShieldPct: 0,
        droppedBeacons: [],
      },
      scoutDrone: {
        deployed: false,
        mode: 'DOCKED',
        isAirborne: false,
        vehicleLabel:
          config.destination === 'marte' ||
          config.destination === 'titan' ||
          config.destination === 'venus' ||
          config.destination === 'tierra'
            ? 'Helicóptero Coaxial Ingenuity'
            : 'Sonda Saltadora RCS',
        x: 0,
        y: -3.5,
        z: 1.8,
        headingRad: 0,
        rotorSpinRad: 0,
        targetX: 0,
        targetY: -12,
        batteryPct: 100,
        aheadSlopeDeg: 0,
        aheadSummary: 'Acoplado en plataforma dorsal de WALL-E.',
      },
      launchWindow: {
        active: false,
        remainingS: 150,
        totalS: 150,
        targetSamples: 3,
        launched: false,
        launchProgress: 0,
        outcome: 'NONE',
        summary: 'Listo para iniciar ventana orbital de retorno contrarreloj.',
      },
      cartRocks: [],
      cart: {
        x: 0,
        y: -0.07,
        z: 0.1,
        headingRad: 0,
        wheelSpinRad: 0,
        pitchDeg: 0,
      },
      stability: {
        totalMassKg: 145,
        comHeightM: 0.58,
        criticalRollDeg: 51.1,
        criticalPitchDeg: 49.5,
        rollMarginDeg: 51.1,
        pitchMarginDeg: 49.5,
        stabilityMarginPct: 100,
        tippingRisk: 'ESTABLE',
      },
      forces: {
        weightN: 538,
        normalN: 538,
        rollingResistanceN: 68,
        drawbarPullN: 420,
        slopeDeg: 0,
      },
      spectrometer: {
        analyzedCount: 0,
        analyzedMassKg: 0,
        dominantMineral: 'Sin muestras analizadas aún',
        hydrationPct: 0,
        peaks: [
          { element: 'Silicio', symbol: 'Si I', wavelengthNm: 288, intensityPct: 15, color: '#38bdf8' },
          { element: 'Titanio', symbol: 'Ti II', wavelengthNm: 334, intensityPct: 10, color: '#a78bfa' },
          { element: 'Magnesio', symbol: 'Mg I', wavelengthNm: 383, intensityPct: 12, color: '#22c55e' },
          { element: 'Calcio', symbol: 'Ca II', wavelengthNm: 393, intensityPct: 11, color: '#cbd5e1' },
          { element: 'Hierro', symbol: 'Fe I', wavelengthNm: 438, intensityPct: 14, color: '#f59e0b' },
          { element: 'Hidrógeno/H₂O', symbol: 'H α', wavelengthNm: 656, intensityPct: 8, color: '#06b6d4' },
        ],
      },
      powerSizing: {
        solarPanelAreaM2: 1.8,
        batteryCapacityU: 150,
        autonomyHoursNight: 8.6,
        panelDragFactor: 1.0,
        designVerdict: 'Configuración nominal de referencia (1.8 m² · 150 u).',
      },
      latencyChallenge: {
        enabled: false,
        delayS: 4,
        executedCount: 0,
        queue: [],
      },
      activeChallengeId: 'SHACKLETON_ICE',
      rfVersion: 1,
      gripperTorqueNm: 0,
      lastGrabMassKg: 0,
      commsBlackout: false,
      latencyOverrideS: null,
      obstacles,
      landmarks,
      surfaceFeatures,
      lastDiscovery: null,
      slamPoints: [],
      visitedCells: new Set<string>(),
      coveragePct: 0,
      autonomousRecoveries: 0,
      lastStepHadHazard: false,
      hilFrame: {
        timestamp_t: 0,
        imu_pitch_deg: 0,
        imu_roll_deg: 0,
        wheel_slip_pct: 0,
        bus_voltage_v: 28.0,
        bus_current_a: 3.2,
        lidar_pts_per_sec: 12000,
        optical_visibility_pct: 100,
        comm_latency_s: commDelayS,
        autonomous_local_mode: commDelayS > 10,
      },
      history: [],
      experimentLog: [],
      rig: {
        headingRad: 0,
        armPitchDeg: 10,
        armExtend: 0.15,
        gripperOpen: 0.65,
        headYawDeg: 0,
        headPitchDeg: 0,
        headlightOn: true,
        wheelSpinRad: 0,
      },
      manualControlActive: false,
    };
  }

  static create(config: MissionConfig): Mission {
    const origin = getPlanet(config.origin);
    const destination = getPlanet(config.destination);
    const srm = new SRMEngine(100.0, DEFAULT_ACCELERATIONS);
    const { delta_v, time_days } = hohmannTransfer(origin.orbit_au, destination.orbit_au);
    const obstacles = generateAnalogObstacles(destination, config.seed);
    const landmarks = generateWorldLandmarks(destination);
    const surfaceFeatures = generatePlanetFeatures(destination, config.seed);
    const mission = new Mission(
      { ...config },
      srm,
      new SRAIMCore(srm),
      new LifeSupport({ crew: config.crew }),
      delta_v,
      time_days,
      commDelaySeconds(origin, destination),
      obstacles,
      landmarks,
      surfaceFeatures
    );
    mission.updateShipPosition();
    mission.updateLabSensors(null);
    return mission;
  }

  get originPlanet(): Planet {
    return getPlanet(this.config.origin);
  }

  get destinationPlanet(): Planet {
    return getPlanet(this.config.destination);
  }

  get effectiveLatencyS(): number {
    return this.lab.latencyOverrideS ?? this.commDelayS;
  }

  get swarmIntegrityPct(): number {
    if (this.lab.commsBlackout) {
      const relays = this.sraim.units.filter((u) => u.role === 'RELAY_DRONE').length;
      return relays > 0 ? Math.min(100, 45 + relays * 25) : 0;
    }
    if (this.lab.weather.condition === 'RADIATION') {
      return Math.max(20, Math.round(100 - this.lab.weather.intensity * 45));
    }
    return 100;
  }

  syncPhase(): void {
    const frac = this.t / Math.max(this.config.steps, 1);
    this.phase = phaseForFraction(frac);
  }

  updateShipPosition(): void {
    if (this.lab.manualControlActive) {
      const [x, y] = this.shipPos;
      const surf = habitatSurfaceAt(
        x,
        y,
        this.destinationPlanet,
        this.lab.habitat.rampOpen,
        this.lab.habitat.isSheltered || this.lab.habitat.isOnRamp
      );
      this.shipPos = [x, y, surf.z + 0.02];
      this.syncHabitatStatus();
      this.syncCargoCart(0);
      return;
    }
    const frac = this.t / Math.max(this.config.steps, 1);
    if (this.phase === MissionPhase.CRUISE || this.phase === MissionPhase.ORBIT) {
      const arc = buildTransferTrajectory(this.originPlanet, this.destinationPlanet, 50);
      const idx = Math.min(Math.floor((frac / 0.35) * 50), 49);
      this.shipPos = [...arc[idx]] as Vec3;
    } else if (this.phase === MissionPhase.LAND) {
      const f = (frac - 0.35) / 0.15;
      const lx = 18.0 * (1.0 - f);
      const groundZ = terrainHeightAt(lx, 0, this.destinationPlanet);
      this.shipPos = [lx, 0.0, groundZ + 6.5 * (1.0 - f) + 0.05];
    } else if (this.phase === MissionPhase.SURFACE_OPS) {
      const spiral = buildSrmTrajectory(this.srm, this.config.steps);
      const idx = Math.min(this.t, spiral.length - 1);
      const pt = spiral[idx];
      const nextPt = spiral[Math.min(idx + 1, spiral.length - 1)];
      const dx = nextPt[0] - pt[0];
      const dy = nextPt[1] - pt[1];
      if (dx * dx + dy * dy > 1e-4) {
        this.lab.rig.headingRad = Math.atan2(dx, -dy);
      }
      const surf = habitatSurfaceAt(
        pt[0],
        pt[1],
        this.destinationPlanet,
        this.lab.habitat.rampOpen,
        this.lab.habitat.isSheltered || this.lab.habitat.isOnRamp
      );
      this.shipPos = [pt[0], pt[1], surf.z + 0.04];
    } else {
      const f = (frac - 0.90) / 0.10;
      const groundZ = terrainHeightAt(0, -4, this.destinationPlanet);
      this.shipPos = [0.0, -4.0, groundZ + 0.05 + 6.5 * f];
    }
    this.syncHabitatStatus();
    this.syncCargoCart(0);
  }

  private syncHabitatStatus(): void {
    const [x, y] = this.shipPos;
    const hab = this.lab.habitat;
    const insideBay =
      Math.abs(x) <= SHIP_HABITAT_BOUNDS.deckHalfW &&
      y >= SHIP_HABITAT_BOUNDS.deckMinY &&
      y <= SHIP_HABITAT_BOUNDS.deckMaxY &&
      this.shipPos[2] >= terrainHeightAt(0, 0, this.destinationPlanet) + SHIP_HABITAT_BOUNDS.deckHeightAboveBase - 0.4;
    const onRamp =
      hab.rampOpen &&
      !insideBay &&
      Math.abs(x) <= SHIP_HABITAT_BOUNDS.rampHalfW &&
      y >= SHIP_HABITAT_BOUNDS.rampTipY &&
      y < SHIP_HABITAT_BOUNDS.deckMinY;

    hab.isSheltered = insideBay;
    hab.isOnRamp = onRamp;
    hab.airlockSealed = insideBay && !hab.rampOpen;
    hab.distanceToShipM = Number(Math.hypot(x, y).toFixed(1));
    hab.shelterStatusLabel = hab.airlockSealed
      ? 'Sellado en Hangar (Escudo Total)'
      : insideBay
      ? 'Refugiado en Bahía de Nave'
      : onRamp
      ? 'En Rampa de Acceso'
      : 'En Superficie (Expuesto)';
  }

  private syncCargoCart(distMoved: number): void {
    const h = this.lab.rig.headingRad;
    const hitchOffset = 1.48;
    const towLen = 1.95;
    const hitchX = this.shipPos[0] - Math.sin(h) * hitchOffset;
    const hitchY = this.shipPos[1] + Math.cos(h) * hitchOffset;
    const hitchZ = this.shipPos[2];

    const cart = this.lab.cart;
    let dx = hitchX - cart.x;
    let dy = hitchY - cart.y;
    let dist = Math.hypot(dx, dy);

    if (dist < 0.001 || (!this.lab.manualControlActive && this.phase !== MissionPhase.SURFACE_OPS)) {
      dx = Math.sin(h);
      dy = -Math.cos(h);
      dist = 1;
    }

    const ux = dx / dist;
    const uy = dy / dist;
    cart.x = clip(hitchX - ux * towLen, -WORLD_HALF, WORLD_HALF);
    cart.y = clip(hitchY - uy * towLen, -WORLD_HALF, WORLD_HALF);
    cart.headingRad = Math.atan2(ux, -uy);

    if (this.phase === MissionPhase.SURFACE_OPS || this.lab.manualControlActive) {
      const cartInsideRampOrBayZone =
        this.lab.habitat.isSheltered ||
        this.lab.habitat.isOnRamp ||
        (Math.abs(cart.x) <= SHIP_HABITAT_BOUNDS.deckHalfW &&
          cart.y >= SHIP_HABITAT_BOUNDS.rampTipY &&
          cart.y <= SHIP_HABITAT_BOUNDS.deckMaxY);
      const surf = habitatSurfaceAt(
        cart.x,
        cart.y,
        this.destinationPlanet,
        this.lab.habitat.rampOpen,
        cartInsideRampOrBayZone
      );
      cart.z = surf.z + 0.02;
    } else {
      cart.z = hitchZ;
    }

    const slopeRad = Math.atan2(hitchZ - cart.z, towLen);
    cart.pitchDeg = Number(((slopeRad * 180) / Math.PI).toFixed(1));
    cart.wheelSpinRad += distMoved * 1.9;
  }

  /**
   * Set active environmental weather immediately and apply initial impulse & diagnostic log.
   */
  setWeather(condition: WeatherCondition, intensity = 0.8): void {
    const clamped = clip(intensity, 0.1, 1.0);
    const windSpeed =
      condition === 'WIND'
        ? 18 + clamped * 26
        : condition === 'SANDSTORM'
        ? 14 + clamped * 20
        : condition === 'RAIN'
        ? 8 + clamped * 12
        : 3.5;

    this.lab.weather = {
      condition,
      intensity: clamped,
      windSpeedMs: Number(windSpeed.toFixed(1)),
      windDirectionDeg: this.lab.weather.windDirectionDeg,
    };

    const tStr = String(this.t).padStart(3, '0');
    if (condition === 'SANDSTORM') {
      this.lab.injectedHazard = {
        kind: 'DUST_STORM',
        severity: clamped,
        description: `tormenta de arena (${windSpeed.toFixed(0)} m/s) en ${this.destinationPlanet.name}`,
      };
      this.log.push(`t=${tStr} CLIMA TORMENTA_ARENA (${(clamped * 100).toFixed(0)}%): polvo abrasivo en lentes y paneles`);
    } else if (condition === 'RAIN') {
      this.lab.injectedHazard = {
        kind: 'RAIN_SQUALL',
        severity: clamped,
        description: `precipitación corrosiva/hídrica en ${this.destinationPlanet.name}`,
      };
      this.log.push(`t=${tStr} CLIMA LLUVIA (${(clamped * 100).toFixed(0)}%): riesgo de humedad eléctrica y suelo resbaladizo`);
    } else if (condition === 'WIND') {
      this.lab.injectedHazard = {
        kind: 'HIGH_WIND',
        severity: clamped,
        description: `ráfagas laterales ${windSpeed.toFixed(0)} m/s en ${this.destinationPlanet.name}`,
      };
      this.log.push(`t=${tStr} CLIMA VIENTO (${windSpeed.toFixed(0)} m/s): empuje lateral sobre chasis y alas solares`);
    } else if (condition === 'RADIATION') {
      this.lab.injectedHazard = {
        kind: 'RADIATION_FLARE',
        severity: clamped,
        description: `tormenta de radiación ionizante en ${this.destinationPlanet.name}`,
      };
      this.log.push(`t=${tStr} CLIMA RADIACIÓN (${(clamped * 100).toFixed(0)}%): estrés térmico y fallos en electrónica`);
    } else {
      this.lab.injectedHazard = null;
      this.log.push(`t=${tStr} CLIMA DESPEJADO: condiciones ambientales estabilizadas`);
    }

    // Apply immediate 1-second weather reaction so UI & composition update instantaneously
    this.stepWeather(0.8);
  }

  /**
   * Continuous environmental physics & robot structural composition tick.
   */
  stepWeather(dt: number): boolean {
    if (dt <= 0) return false;
    const w = this.lab.weather;
    const comp = this.lab.composition;
    const dest = this.destinationPlanet;
    let changed = false;

    const inten = w.intensity;
    this.syncHabitatStatus();
    this.syncLavaTubeProximity();
    const sheltered = this.lab.habitat.isSheltered;
    const inTube = this.lab.lavaTube.inside;
    const shieldFactor = this.lab.habitat.airlockSealed || inTube ? 0.0 : sheltered ? 0.08 : 1.0;

    if (sheltered) {
      // Inside pressurized lander hangar: active umbilical charging & thermal regulation
      this.sraim.energy = clip(this.sraim.energy + 12.0 * dt, 0, 150);
      comp.internalTempC = clip(comp.internalTempC + (22.0 - comp.internalTempC) * Math.min(1, dt * 1.4), -40, 95);
      changed = true;
    }

    if (w.condition === 'SANDSTORM' && shieldFactor > 0) {
      // Sand abrades chassis joints, dusts solar panels & optics, clogs tracks
      comp.opticsClarityPct = clip(comp.opticsClarityPct - 5.5 * inten * shieldFactor * dt, 10, 100);
      comp.solarEfficiencyPct = clip(comp.solarEfficiencyPct - 4.2 * inten * shieldFactor * dt, 15, 100);
      comp.chassisIntegrityPct = clip(comp.chassisIntegrityPct - 1.1 * inten * shieldFactor * dt, 20, 100);
      comp.tractionHealthPct = clip(comp.tractionHealthPct - 1.4 * inten * shieldFactor * dt, 25, 100);
      this.sraim.energy = clip(this.sraim.energy - 1.8 * inten * shieldFactor * dt, 0, 150);
      changed = true;
    } else if (w.condition === 'RAIN' && shieldFactor > 0) {
      // Rain lowers traction (mud/slurry), coats optics, risks moisture in electronics/chassis
      comp.opticsClarityPct = clip(comp.opticsClarityPct - 4.5 * inten * shieldFactor * dt, 15, 100);
      comp.tractionHealthPct = clip(comp.tractionHealthPct - 2.6 * inten * shieldFactor * dt, 20, 100);
      const acidityFactor = dest.name === 'venus' || dest.name === 'titan' ? 2.2 : 0.8;
      comp.chassisIntegrityPct = clip(comp.chassisIntegrityPct - 1.4 * acidityFactor * inten * shieldFactor * dt, 15, 100);
      comp.electronicsHealthPct = clip(comp.electronicsHealthPct - 1.2 * inten * shieldFactor * dt, 25, 100);
      comp.internalTempC = clip(comp.internalTempC - 2.0 * shieldFactor * dt, -40, 85);
      changed = true;
    } else if (w.condition === 'WIND' && shieldFactor > 0) {
      // Strong gusts push WALL-E laterally inversely proportional to gravity (scaled by solar panel drag area)
      const windRad = (w.windDirectionDeg * Math.PI) / 180;
      const gravityResist = Math.max(0.35, dest.gravity / 3.71);
      const areaDrag = this.lab.powerSizing.panelDragFactor;
      const driftForce =
        (Math.max(0, (w.windSpeedMs - 14) * 0.085 * inten * shieldFactor) * areaDrag) / gravityResist;
      if (driftForce > 0.01 && !this.lab.habitat.isOnRamp && (this.phase === MissionPhase.SURFACE_OPS || this.lab.manualControlActive)) {
        const nx = clip(this.shipPos[0] + Math.cos(windRad) * driftForce * dt, -WORLD_HALF, WORLD_HALF);
        const ny = clip(this.shipPos[1] + Math.sin(windRad) * driftForce * dt, -WORLD_HALF, WORLD_HALF);
        const nz = terrainHeightAt(nx, ny, dest) + 0.03;
        this.shipPos = [nx, ny, nz];
      }
      comp.solarEfficiencyPct = clip(comp.solarEfficiencyPct - 0.8 * inten * shieldFactor * dt, 30, 100);
      comp.chassisIntegrityPct = clip(comp.chassisIntegrityPct - 0.5 * inten * shieldFactor * dt, 30, 100);
      changed = true;
    } else if (w.condition === 'RADIATION' && shieldFactor > 0) {
      // Ionizing radiation degrades electronics & heats internal core
      comp.electronicsHealthPct = clip(comp.electronicsHealthPct - 4.8 * inten * shieldFactor * dt, 10, 100);
      comp.internalTempC = clip(comp.internalTempC + 3.8 * inten * shieldFactor * dt, -40, 95);
      this.sraim.energy = clip(this.sraim.energy - 2.6 * inten * shieldFactor * dt, 0, this.lab.powerSizing.batteryCapacityU);
      changed = true;
    }

    // Solar / Crater Shadow / Lava Tube Thermal & Power Balance + Terramechanics + LOS Comms
    const st = this.lab.solarThermal;
    if (st.autoDayNight) {
      st.solarTimeHours = (st.solarTimeHours + dt * 0.65) % 24;
      changed = true;
    }
    const angles = sunAnglesForHour(st.solarTimeHours);
    st.sunElevationDeg = Number(angles.sunElevationDeg.toFixed(1));
    st.sunAzimuthDeg = Number(angles.sunAzimuthDeg.toFixed(1));
    st.inShadow =
      sheltered ||
      inTube ||
      isPointInTerrainShadow(
        this.shipPos[0],
        this.shipPos[1],
        dest,
        st.sunAzimuthDeg,
        st.sunElevationDeg
      );

    const diurnalSwing = Math.sin(((st.solarTimeHours - 6) / 24) * Math.PI * 2) * 28;
    const stormCool = w.condition === 'RAIN' ? -12 * inten : w.condition === 'SANDSTORM' ? -6 * inten : 0;
    st.ambientTempC = inTube
      ? dest.name === 'venus'
        ? 42.0
        : -22.0
      : Number((dest.temperature_c + diurnalSwing + stormCool).toFixed(1));

    const sunSin = Math.max(0, Math.sin((st.sunElevationDeg * Math.PI) / 180));
    const auSq = Math.max(0.15, dest.orbit_au * dest.orbit_au);
    const atmoOpacity =
      w.condition === 'SANDSTORM'
        ? 1 - 0.78 * inten
        : w.condition === 'RAIN'
        ? 1 - 0.62 * inten
        : w.condition === 'WIND'
        ? 0.88
        : 1.0;
    const shadowFactor = st.inShadow ? 0.04 : 1.0;
    st.solarIrradianceWm2 = Number(((1361 / auSq) * sunSin * atmoOpacity * shadowFactor).toFixed(1));
    // WALL-E dorsal solar panels sized by student (default 1.8 m^2, 24% cell efficiency; docked umbilical supplies 280W)
    const sizing = this.lab.powerSizing;
    const arrayW = st.solarIrradianceWm2 * sizing.solarPanelAreaM2 * 0.24 * (comp.solarEfficiencyPct / 100);
    st.solarPowerW = Number((sheltered ? Math.max(arrayW, 280) : arrayW).toFixed(1));

    // Survival heaters kick in below -10C to protect SRAIM battery/electronics (off inside heated bay)
    const coldDelta = Math.max(0, -10 - st.ambientTempC);
    st.heaterLoadW = sheltered ? 0 : Number((6 + coldDelta * 0.75).toFixed(1));
    const headlightDraw = this.lab.rig.headlightOn ? 18 : 0;
    st.driveLoadW = Number((22 + headlightDraw + this.sraim.units.length * 4).toFixed(1));
    st.netPowerW = Number((st.solarPowerW - st.heaterLoadW - st.driveLoadW).toFixed(1));

    // Coupled thermal & battery state
    const maxBat = sizing.batteryCapacityU;
    if (!sheltered) {
      const thermalEq =
        22 +
        (st.ambientTempC - 22) * 0.14 +
        st.heaterLoadW * 0.18 +
        (w.condition === 'RADIATION' ? 28 * inten : 0);
      comp.internalTempC = clip(
        comp.internalTempC + (thermalEq - comp.internalTempC) * Math.min(1, dt * 0.35),
        -40,
        95
      );
      if (w.condition === 'CLEAR' && st.netPowerW > 0) {
        this.sraim.energy = clip(this.sraim.energy + (st.netPowerW / 180) * dt, 0, maxBat);
      } else if (st.netPowerW < 0) {
        this.sraim.energy = clip(this.sraim.energy + (st.netPowerW / 110) * dt, 0, maxBat);
      }
    } else {
      this.sraim.energy = clip(this.sraim.energy + 12.0 * dt, 0, maxBat);
    }
    const nightBurnW = Math.max(12, st.heaterLoadW + st.driveLoadW);
    sizing.autonomyHoursNight = Number(((this.sraim.energy * 110) / nightBurnW / 3.6).toFixed(1));
    sizing.designVerdict =
      sizing.autonomyHoursNight < 3.0
        ? 'Riesgo de descarga nocturna: amplía batería o reduce consumo.'
        : sizing.solarPanelAreaM2 > 2.8 && w.condition === 'WIND'
        ? 'Paneles sobredimensionados: alta deriva eólica lateral.'
        : st.netPowerW < 0 && !st.inShadow
        ? 'Balance negativo: incrementa área solar para recargar en tránsito.'
        : 'Diseño energético equilibrado para el entorno actual.';

    // Update Bekker-Wong Terramechanics at current robot coordinates
    this.updateTerramechanicsAndComms(dt);

    // Recompute Danger Level & Diagnostic Assessment
    const minHealth = Math.min(
      comp.chassisIntegrityPct,
      comp.solarEfficiencyPct,
      comp.opticsClarityPct,
      comp.electronicsHealthPct,
      comp.tractionHealthPct
    );

    const opticalDegraded =
      this.lab.sensorMode === 'STEREO_OPTICAL' &&
      (w.condition === 'SANDSTORM' || w.condition === 'RAIN') &&
      comp.opticsClarityPct < 60;

    if (sheltered) {
      comp.dangerLevel = minHealth < 40 ? 'PRECAUCIÓN' : 'SEGURO';
      comp.dangerSummary = this.lab.habitat.airlockSealed
        ? `Refugiado y sellado en Hangar de la Nave: protegido frente a ${w.condition === 'CLEAR' ? 'intemperie' : w.condition}.`
        : 'Acoplado en Bahía de la Nave Nodriza: carga umbilical activa y resguardo estructural.';
      comp.recommendedAction =
        minHealth < 85
          ? 'Ejecutar servicio de hangar para restaurar subsistemas al 100%.'
          : w.condition !== 'CLEAR'
          ? 'Permanecer resguardado o cerrar rampa hasta que mejore el clima exterior.'
          : 'Listo para bajar por la rampa y continuar exploración.';
    } else if (inTube) {
      comp.dangerLevel = minHealth < 40 ? 'PRECAUCIÓN' : 'SEGURO';
      comp.dangerSummary = `Dentro de ${this.lab.lavaTube.activeTubeName ?? 'Tubo de Lava'}: 100% escudo contra radiación y tormentas.`;
      comp.recommendedAction = this.lab.commsLOS.signalStrengthPct < 10
        ? 'Suelta una Baliza RF [B] en la boca del túnel para restablecer enlace con la Base.'
        : 'Encender faro frontal y explorar biofirmas subterráneas.';
    } else if (minHealth < 35 || comp.internalTempC > 75 || (w.condition === 'RADIATION' && inten >= 0.85)) {
      comp.dangerLevel = 'CRÍTICO';
      comp.dangerSummary =
        w.condition === 'RADIATION'
          ? 'Peligro crítico de daño en microcontrolador SRAIM y sobrecalentamiento.'
          : w.condition === 'RAIN'
          ? 'Riesgo crítico de corrosión/cortocircuito y pérdida de tracción.'
          : 'Integridad mecánica o energética crítica; alto riesgo de fallo en misión.';
      comp.recommendedAction = 'Subir a la Nave Nodriza para refugio y servicio completo.';
    } else if (minHealth < 65 || opticalDegraded || (w.condition === 'WIND' && dest.gravity < 2.5 && w.windSpeedMs > 25)) {
      comp.dangerLevel = 'PELIGROSO';
      comp.dangerSummary =
        opticalDegraded
          ? 'Ceguera óptica en Estéreo: riesgo de colisión con rocas no detectadas.'
          : w.condition === 'WIND'
          ? `Ráfagas de ${w.windSpeedMs.toFixed(0)} m/s en baja gravedad (${dest.gravity} m/s²): deriva lateral.`
          : w.condition === 'SANDSTORM'
          ? 'Abrasión por arena en juntas y caída fuerte de carga solar.'
          : 'Degradación activa en subsistemas expuestos al entorno.';
      comp.recommendedAction =
        opticalDegraded
          ? 'Cambiar a Fusión LiDAR + IMU o refugiarse en la Nave.'
          : 'Considerar subir a la Nave Nodriza o mantener drones RELAY activos.';
    } else if (w.condition !== 'CLEAR' || minHealth < 88) {
      comp.dangerLevel = 'PRECAUCIÓN';
      comp.dangerSummary =
        w.condition === 'SANDSTORM'
          ? 'Acumulación moderada de polvo en lentes y paneles solares.'
          : w.condition === 'RAIN'
          ? 'Superficie húmeda: aumento de deslizamiento en orugas.'
          : w.condition === 'WIND'
          ? `Viento de ${w.windSpeedMs.toFixed(0)} m/s ejerce carga sobre paneles dorsales.`
          : w.condition === 'RADIATION'
          ? 'Flujo ionizante moderado sobre buses electrónicos.'
          : 'Desgaste residual en componentes; considerar mantenimiento en nave.';
      comp.recommendedAction = 'Monitorear deslizamiento o acoplar en Nave Nodriza.';
    } else {
      comp.dangerLevel = 'SEGURO';
      comp.dangerSummary = 'Composición estructural y sensores ópticos dentro de rango nominal.';
      comp.recommendedAction = 'Apto para conducción, muestreo y mapeo SLAM.';
    }

    if (changed) {
      this.updateLabSensors(null, true);
    }
    return changed;
  }

  private updateTerramechanicsAndComms(dt: number): void {
    const dest = this.destinationPlanet;
    const [sx, sy, sz] = this.shipPos;
    const soil = soilTypeAt(sx, sy, dest);
    const w = this.lab.weather;
    const comp = this.lab.composition;

    // Bekker-Wong soil stiffness & cohesion parameters
    const soilProps: Record<SoilType, { k: number; n: number; cKpa: number; resistMult: number }> = {
      BASALT_BEDROCK: { k: 420, n: 0.7, cKpa: 6.5, resistMult: 0.45 },
      LOOSE_REGOLITH: { k: 95, n: 1.0, cKpa: 1.8, resistMult: 1.0 },
      DEEP_DUST: { k: 34, n: 1.18, cKpa: 0.65, resistMult: 1.85 },
      ICE_CRUST: { k: 210, n: 0.85, cKpa: 3.1, resistMult: 0.75 },
    };
    const sp = soilProps[soil];
    const cartMassKg = this.lab.cartRocks.reduce((acc, r) => acc + r.massKg, 0);
    const hardwareExtraKg = Math.max(0, this.lab.powerSizing.solarPanelAreaM2 - 1.8) * 4.5 +
      Math.max(0, this.lab.powerSizing.batteryCapacityU - 150) * 0.08;
    const effectiveRoverMassKg = 145 + hardwareExtraKg + cartMassKg * 0.45;
    const groundPressureKpa = (effectiveRoverMassKg * dest.gravity) / 950;
    const rainSoften = w.condition === 'RAIN' ? 1 + 0.65 * w.intensity : 1.0;
    const sinkageCm = clip(
      Math.pow(groundPressureKpa / (sp.k * 0.025), 1 / sp.n) * 1.45 * rainSoften,
      0.3,
      14.5
    );
    const rollingResistanceN =
      (effectiveRoverMassKg * dest.gravity * 0.08 * sp.resistMult + sinkageCm * 18) *
      (w.condition === 'RAIN' ? 1.25 : 1.0);
    const tractionFactor = (comp.tractionHealthPct / 100) * (this.lab.faults.leftTrackFault ? 0.52 : 1.0);
    const grossThrustN = ((145 + hardwareExtraKg) * dest.gravity * 0.58 * tractionFactor) / (soil === 'ICE_CRUST' ? 1.45 : 1.0);
    const drawbarPullN = grossThrustN - rollingResistanceN;

    this.lab.terramechanics = {
      soilType: soil,
      sinkageCm: Number(sinkageCm.toFixed(1)),
      rollingResistanceN: Number(rollingResistanceN.toFixed(0)),
      drawbarPullN: Number(drawbarPullN.toFixed(0)),
      cohesionKpa: sp.cKpa,
      mobilityNominal: drawbarPullN > 25 && !this.lab.faults.leftTrackFault,
    };

    // Rigid-body Force Vectors & Center-of-Mass Slope Stability
    const totalSystemMassKg = 145 + hardwareExtraKg + cartMassKg;
    const weightN = totalSystemMassKg * dest.gravity;
    const pitchAbs = Math.abs(this.lab.hilFrame?.imu_pitch_deg ?? 0);
    const rollAbs = Math.abs(this.lab.hilFrame?.imu_roll_deg ?? 0);
    const slopeDeg = Math.hypot(pitchAbs, rollAbs);
    const normalN = weightN * Math.cos((slopeDeg * Math.PI) / 180);
    this.lab.forces = {
      weightN: Number(weightN.toFixed(0)),
      normalN: Number(normalN.toFixed(0)),
      rollingResistanceN: Number(rollingResistanceN.toFixed(0)),
      drawbarPullN: Number(drawbarPullN.toFixed(0)),
      slopeDeg: Number(slopeDeg.toFixed(1)),
    };

    const armShiftM = Math.max(0, this.lab.rig.armPitchDeg / 65) * 0.09;
    const cartPileShiftM = Math.min(0.24, this.lab.cartRocks.length * 0.025 + cartMassKg * 0.002);
    const comHeightM = Number((0.58 + armShiftM + cartPileShiftM).toFixed(2));
    const critRoll = (Math.atan(0.72 / comHeightM) * 180) / Math.PI;
    const critPitch = (Math.atan(0.68 / comHeightM) * 180) / Math.PI;
    const rollMarginDeg = critRoll - rollAbs;
    const pitchMarginDeg = critPitch - pitchAbs;
    const minMargin = Math.min(rollMarginDeg, pitchMarginDeg);
    const stabilityMarginPct = clip((minMargin / 32) * 100, 0, 100);
    const tippingRisk: StabilityMetrics['tippingRisk'] =
      minMargin < 10 ? 'RIESGO_VUELCO' : minMargin < 22 ? 'PRECAUCIÓN_PENDIENTE' : 'ESTABLE';
    this.lab.stability = {
      totalMassKg: Number(totalSystemMassKg.toFixed(1)),
      comHeightM,
      criticalRollDeg: Number(critRoll.toFixed(1)),
      criticalPitchDeg: Number(critPitch.toFixed(1)),
      rollMarginDeg: Number(rollMarginDeg.toFixed(1)),
      pitchMarginDeg: Number(pitchMarginDeg.toFixed(1)),
      stabilityMarginPct: Number(stabilityMarginPct.toFixed(0)),
      tippingRisk,
    };

    // Line-of-Sight (LOS) Terrain Occlusion, Lava Tube Occlusion, Breadcrumb Beacons & Drone Relay Comms
    const baseZ = terrainHeightAt(0, 0, dest) + 4.7;
    const roverAnt: Vec3 = [sx, sy, sz + 4.5];
    const baseAnt: Vec3 = [0, 0, baseZ];
    const inTube = this.lab.lavaTube.inside;
    const directLOS = !this.lab.commsBlackout && !inTube && hasTerrainLineOfSight(roverAnt, baseAnt, dest);

    let relayedId: string | null = null;
    if (!directLOS && !this.lab.commsBlackout) {
      // Multi-hop relay candidates: dropped RF breadcrumbs + SRAIM RELAY_DRONEs
      interface RelayNode {
        id: string;
        pos: Vec3;
        rangeM: number;
      }
      const nodes: RelayNode[] = [
        ...this.lab.lavaTube.droppedBeacons.map((b) => ({
          id: b.id,
          pos: [b.x, b.y, b.z + 1.4] as Vec3,
          rangeM: 28,
        })),
        ...this.sraim.units
          .filter((u) => u.role === 'RELAY_DRONE')
          .map((u) => ({
            id: u.unit_id,
            pos: [u.position[0], u.position[1], terrainHeightAt(u.position[0], u.position[1], dest) + 2.4] as Vec3,
            rangeM: 55,
          })),
      ];

      // BFS from nodes reachable by rover to any node with clear LOS to base
      const queue: Array<{ idx: number; firstId: string }> = [];
      const visited = new Set<number>();
      for (let i = 0; i < nodes.length; i++) {
        const dRover = Math.hypot(nodes[i].pos[0] - roverAnt[0], nodes[i].pos[1] - roverAnt[1]);
        const canReachNode = inTube
          ? dRover <= 14.5
          : dRover <= nodes[i].rangeM && hasTerrainLineOfSight(roverAnt, nodes[i].pos, dest);
        if (canReachNode) {
          queue.push({ idx: i, firstId: nodes[i].id });
          visited.add(i);
        }
      }

      while (queue.length > 0 && !relayedId) {
        const cur = queue.shift()!;
        const node = nodes[cur.idx];
        if (hasTerrainLineOfSight(node.pos, baseAnt, dest)) {
          relayedId = cur.firstId;
          break;
        }
        for (let j = 0; j < nodes.length; j++) {
          if (visited.has(j)) continue;
          const dHop = Math.hypot(nodes[j].pos[0] - node.pos[0], nodes[j].pos[1] - node.pos[1]);
          if (dHop <= 26 && hasTerrainLineOfSight(node.pos, nodes[j].pos, dest)) {
            visited.add(j);
            queue.push({ idx: j, firstId: cur.firstId });
          }
        }
      }
    }

    const distToBase = Math.hypot(sx, sy);
    const atmoLoss =
      w.condition === 'SANDSTORM'
        ? 22 * w.intensity
        : w.condition === 'RADIATION'
        ? 38 * w.intensity
        : w.condition === 'RAIN'
        ? 14 * w.intensity
        : 0;
    const rawSig = directLOS
      ? 100 - distToBase * 0.35 - atmoLoss
      : relayedId
      ? 80 - distToBase * 0.2 - atmoLoss * 0.65
      : 0;
    const signalStrengthPct = Math.round(clip(rawSig, 0, 100));

    if (signalStrengthPct > 5) {
      const flushed = this.lab.commsLOS.storeAndForwardBuffer;
      this.lab.commsLOS.storeAndForwardBuffer = 0;
      this.lab.commsLOS.packetsTransmitted += 1 + flushed;
    } else if (dt > 0.05) {
      this.lab.commsLOS.storeAndForwardBuffer = Math.min(999, this.lab.commsLOS.storeAndForwardBuffer + 1);
    }
    this.lab.commsLOS.hasDirectBaseLOS = directLOS;
    this.lab.commsLOS.relayedViaDroneId = relayedId;
    this.lab.commsLOS.signalStrengthPct = signalStrengthPct;
  }

  setSolarTime(hours: number): void {
    this.lab.solarThermal.solarTimeHours = ((hours % 24) + 24) % 24;
    this.stepWeather(0.05);
  }

  setMissionProfile(profileId: MissionProfileId): void {
    const spec = NASA_MISSION_PROFILES.find((p) => p.id === profileId);
    if (!spec) return;
    this.lab.missionProfile = profileId;
    this.lab.sensorMode = spec.sensorMode;
    this.lab.solarThermal.solarTimeHours = spec.solarTimeHours;
    this.setWeather(spec.initialWeather, spec.weatherIntensity);
    this.log.push(`t=${String(this.t).padStart(3, '0')} PERFIL_NASA ${spec.name} (${spec.reference})`);
  }

  toggleFault(fault: keyof FaultInjectionState): void {
    this.lab.faults[fault] = !this.lab.faults[fault];
    const active = this.lab.faults[fault];
    const labels: Record<keyof FaultInjectionState, string> = {
      leftTrackFault: 'Fallo actuador oruga izquierda (deriva + pérdida de tracción)',
      imuDriftEnabled: 'Deriva de giroscopio IMU (+sesgo angular)',
      stereoFailure: 'Fallo cámara estéreo óptica (dependencia LiDAR)',
    };
    this.log.push(`t=${String(this.t).padStart(3, '0')} HIL_FAULT ${labels[fault]}: ${active ? 'ACTIVO' : 'RESUELTO'}`);
    this.stepWeather(0.05);
  }

  exportExperimentCSV(): string {
    const headers = [
      'seq',
      't_h',
      'solar_time_h',
      'profile',
      'planet',
      'x_m',
      'y_m',
      'z_m',
      'soil_type',
      'sinkage_cm',
      'slip_pct',
      'solar_power_w',
      'heater_load_w',
      'internal_temp_c',
      'energy_u',
      'fuel_pct',
      'direct_los',
      'signal_pct',
      'weather',
      'danger_level',
      'chassis_pct',
      'optics_pct',
      'electronics_pct',
      'samples',
      'coverage_pct',
    ];
    const rows = this.lab.experimentLog.map((r) =>
      [
        r.seq,
        r.t,
        r.solarTimeH.toFixed(2),
        r.profile,
        r.planet,
        r.x.toFixed(2),
        r.y.toFixed(2),
        r.z.toFixed(2),
        r.soilType,
        r.sinkageCm.toFixed(1),
        r.slipPct.toFixed(1),
        r.solarPowerW.toFixed(1),
        r.heaterLoadW.toFixed(1),
        r.internalTempC.toFixed(1),
        r.energy.toFixed(1),
        r.fuel.toFixed(1),
        r.hasLOS ? 'YES' : 'NO',
        r.signalPct,
        r.weather,
        r.dangerLevel,
        r.chassisPct.toFixed(1),
        r.opticsPct.toFixed(1),
        r.electronicsPct.toFixed(1),
        r.samples,
        r.coveragePct.toFixed(1),
      ].join(',')
    );
    return [headers.join(','), ...rows].join('\n');
  }

  /**
   * Perform maintenance / cleaning / repair of robot optics, solar arrays & joints.
   */
  repairAndCleanRobot(): string {
    const comp = this.lab.composition;
    const hasRepairDrone = this.sraim.units.some((u) => u.role === 'REPAIR');
    const boost = hasRepairDrone ? 100 : 85;
    comp.opticsClarityPct = Math.max(comp.opticsClarityPct, boost);
    comp.solarEfficiencyPct = Math.max(comp.solarEfficiencyPct, boost);
    comp.tractionHealthPct = Math.max(comp.tractionHealthPct, boost);
    comp.electronicsHealthPct = Math.max(comp.electronicsHealthPct, boost);
    comp.chassisIntegrityPct = Math.max(comp.chassisIntegrityPct, boost);
    comp.internalTempC = 24;
    this.lab.faults.leftTrackFault = false;
    this.lab.faults.imuDriftEnabled = false;
    this.lab.faults.stereoFailure = false;
    this.lab.autonomousRecoveries += 1;
    this.stepWeather(0.05);
    const msg = hasRepairDrone
      ? 'Dron REPAIR limpió ópticas, paneles y recalibró electrónica/actuadores al 100%.'
      : 'Mantenimiento de campo completado (subsistemas y actuadores restaurados).';
    this.log.push(`t=${String(this.t).padStart(3, '0')} MANTENIMIENTO ${msg}`);
    return msg;
  }

  toggleRamp(): string {
    const hab = this.lab.habitat;
    if (hab.isOnRamp && hab.rampOpen) {
      return 'Despeja la rampa (sube a la bahía o baja a superficie) antes de cerrarla.';
    }
    hab.rampOpen = !hab.rampOpen;
    this.syncHabitatStatus();
    const msg = hab.rampOpen
      ? 'Rampa hidráulica de la Nave Nodriza desplegada.'
      : hab.isSheltered
      ? 'Rampa cerrada y compuerta sellada: escudo total activo.'
      : 'Compuerta de la Nave Nodriza cerrada.';
    this.log.push(`t=${String(this.t).padStart(3, '0')} HABITAT ${msg}`);
    return msg;
  }

  boardSpaceship(): string {
    this.lab.manualControlActive = true;
    this.phase = MissionPhase.SURFACE_OPS;
    this.lab.habitat.rampOpen = true;
    if (this.lab.habitat.isSheltered) {
      this.lab.habitat.autoAction = 'IDLE';
      return 'WALL-E ya se encuentra resguardado dentro de la Cabina AngelSpace.';
    }
    this.lab.habitat.autoAction = 'BOARDING';
    this.log.push(`t=${String(this.t).padStart(3, '0')} HABITAT Iniciando acoplamiento y ascenso por rampa a Cabina AngelSpace.`);
    return 'Navegando hacia la rampa para subir y refugiarse en la Cabina AngelSpace...';
  }

  exitSpaceship(): string {
    this.lab.manualControlActive = true;
    this.phase = MissionPhase.SURFACE_OPS;
    this.lab.habitat.rampOpen = true;
    if (!this.lab.habitat.isSheltered && !this.lab.habitat.isOnRamp) {
      this.lab.habitat.autoAction = 'IDLE';
      return 'WALL-E ya está en superficie exterior.';
    }
    this.lab.habitat.autoAction = 'EXITING';
    this.log.push(`t=${String(this.t).padStart(3, '0')} HABITAT Desplegando rampa para descenso a superficie.`);
    return 'Desplegando rampa y bajando de la Cabina AngelSpace a superficie...';
  }

  serviceRobotInShip(): string {
    const hab = this.lab.habitat;
    if (!hab.isSheltered && !hab.isOnRamp && hab.distanceToShipM > 6.5) {
      return 'Acércate o sube a la Cabina AngelSpace para usar el servicio completo de hangar.';
    }
    const comp = this.lab.composition;
    comp.opticsClarityPct = 100;
    comp.solarEfficiencyPct = 100;
    comp.tractionHealthPct = 100;
    comp.electronicsHealthPct = 100;
    comp.chassisIntegrityPct = 100;
    comp.internalTempC = 22.0;
    this.lab.faults.leftTrackFault = false;
    this.lab.faults.imuDriftEnabled = false;
    this.lab.faults.stereoFailure = false;
    this.fuel = 100.0;
    this.sraim.energy = 150.0;
    this.life.resupply(this.destinationPlanet);
    this.lab.autonomousRecoveries += 1;
    this.stepWeather(0.05);
    const msg = 'Servicio completo de Cabina AngelSpace: batería 150 u, combustible 100%, soporte vital y blindaje al 100%.';
    this.log.push(`t=${String(this.t).padStart(3, '0')} HANGAR_SERVICE ${msg}`);
    return msg;
  }

  unloadSamplesToShipLab(): { success: boolean; message: string } {
    const hab = this.lab.habitat;
    if (!hab.isSheltered && !hab.isOnRamp && hab.distanceToShipM > 6.5) {
      return {
        success: false,
        message: 'Sube a la rampa o bahía de la Cabina AngelSpace para transferir muestras al laboratorio.',
      };
    }
    if (this.sraim.samplesCollected <= 0) {
      return {
        success: false,
        message: 'No hay muestras nuevas en la tolva de WALL-E para depositar.',
      };
    }
    const count = this.sraim.samplesCollected;
    const cartKg = this.lab.cartRocks.reduce((sum, r) => sum + r.massKg, 0);
    this.lab.spectrometer = this.computeLibsSpectrum(
      this.lab.cartRocks.length > 0 ? this.lab.cartRocks : [{ id: 'REG-BASE', mineralRich: false, massKg: 2.0 }],
      count,
      cartKg
    );
    hab.samplesStoredInShip += count;
    this.sraim.samplesCollected = 0;
    this.lab.cartRocks = [];
    this.lab.lastGrabMassKg = 0;
    this.lab.gripperTorqueNm = 0;
    const msg = `${count} muestra(s) (${cartKg.toFixed(1)} kg del carrito) analizadas en espectrómetro LIBS: ${this.lab.spectrometer.dominantMineral}.`;
    this.log.push(`t=${String(this.t).padStart(3, '0')} LAB_DEPOSIT ${msg}`);
    return { success: true, message: msg };
  }

  private computeLibsSpectrum(
    rocks: CartRockSpecimen[],
    countOverride?: number,
    massOverride?: number
  ): SpectrometerResult {
    const dest = this.destinationPlanet;
    const richCount = rocks.filter((r) => r.mineralRich).length;
    const richRatio = rocks.length > 0 ? richCount / rocks.length : 0.25;
    const totalMass = massOverride ?? rocks.reduce((s, r) => s + r.massKg, 0);

    const si = clip(42 + (1 - richRatio) * 34 + (dest.name === 'luna' ? 12 : 0), 18, 96);
    const ti = clip(18 + richRatio * 55 + (dest.name === 'luna' ? 14 : 0), 8, 95);
    const mg = clip(32 + richRatio * 30 + (dest.name === 'marte' ? 16 : 0), 12, 92);
    const ca = clip(26 + (1 - richRatio) * 24, 10, 82);
    const fe = clip(28 + richRatio * 58 + (dest.name === 'marte' ? 22 : dest.name === 'mercurio' ? 18 : 0), 14, 99);
    const h2o = clip((dest.ice ? 36 : 8) + (dest.name === 'europa' ? 48 : dest.name === 'luna' ? 24 : 12), 5, 96);

    const dominantMineral =
      h2o >= 70
        ? 'Hielo de agua / Silicato hidratado'
        : fe >= 78 && ti >= 55
        ? 'Ilmenita / Basalto rico en Fe-Ti'
        : fe >= 65
        ? 'Óxido férrico / Olivino basáltico'
        : 'Regolito feldespático silicatado';

    return {
      analyzedCount: countOverride ?? rocks.length,
      analyzedMassKg: Number(totalMass.toFixed(1)),
      dominantMineral,
      hydrationPct: Number((h2o * 0.14).toFixed(1)),
      peaks: [
        { element: 'Silicio', symbol: 'Si I', wavelengthNm: 288, intensityPct: Math.round(si), color: '#38bdf8' },
        { element: 'Titanio', symbol: 'Ti II', wavelengthNm: 334, intensityPct: Math.round(ti), color: '#a78bfa' },
        { element: 'Magnesio', symbol: 'Mg I', wavelengthNm: 383, intensityPct: Math.round(mg), color: '#22c55e' },
        { element: 'Calcio', symbol: 'Ca II', wavelengthNm: 393, intensityPct: Math.round(ca), color: '#cbd5e1' },
        { element: 'Hierro', symbol: 'Fe I', wavelengthNm: 438, intensityPct: Math.round(fe), color: '#f59e0b' },
        { element: 'H₂O / H α', symbol: 'H α', wavelengthNm: 656, intensityPct: Math.round(h2o), color: '#06b6d4' },
      ],
    };
  }

  getCartPreviewSpectrum(): SpectrometerResult {
    if (this.lab.cartRocks.length === 0) return this.lab.spectrometer;
    return this.computeLibsSpectrum(this.lab.cartRocks);
  }

  setPowerSizing(areaM2: number, batteryCapacityU: number): void {
    this.lab.powerSizing.solarPanelAreaM2 = Number(clip(areaM2, 0.8, 4.0).toFixed(2));
    this.lab.powerSizing.batteryCapacityU = Math.round(clip(batteryCapacityU, 80, 300));
    this.lab.powerSizing.panelDragFactor = Number(
      (1 + Math.max(0, this.lab.powerSizing.solarPanelAreaM2 - 1.8) * 0.42).toFixed(2)
    );
    this.sraim.energy = clip(this.sraim.energy, 0, this.lab.powerSizing.batteryCapacityU);
    this.stepWeather(0.05);
    this.updateTerramechanicsAndComms(0.05);
  }

  computeRfSignalAt(x: number, y: number): { strength: number; mode: 'DIRECT' | 'RELAY' | 'DEAD' } {
    const dest = this.destinationPlanet;
    const z = terrainHeightAt(x, y, dest) + 4.5;
    const baseZ = terrainHeightAt(0, 0, dest) + 4.7;
    const roverAnt: Vec3 = [x, y, z];
    const baseAnt: Vec3 = [0, 0, baseZ];
    const dist = Math.hypot(x, y);
    const w = this.lab.weather;
    const atmoLoss =
      w.condition === 'SANDSTORM'
        ? 22 * w.intensity
        : w.condition === 'RADIATION'
        ? 38 * w.intensity
        : w.condition === 'RAIN'
        ? 14 * w.intensity
        : 0;

    if (!this.lab.commsBlackout && hasTerrainLineOfSight(roverAnt, baseAnt, dest)) {
      return {
        strength: Math.round(clip(100 - dist * 0.35 - atmoLoss, 0, 100)),
        mode: 'DIRECT',
      };
    }

    let bestRelay = 0;
    for (const u of this.sraim.units) {
      if (u.role !== 'RELAY_DRONE') continue;
      const uz = terrainHeightAt(u.position[0], u.position[1], dest) + 2.4;
      const droneAnt: Vec3 = [u.position[0], u.position[1], uz];
      if (hasTerrainLineOfSight(roverAnt, droneAnt, dest) && hasTerrainLineOfSight(droneAnt, baseAnt, dest)) {
        const dHop = Math.hypot(x - u.position[0], y - u.position[1]) + Math.hypot(u.position[0], u.position[1]) * 0.35;
        const sig = Math.round(clip(84 - dHop * 0.28 - atmoLoss * 0.65, 0, 100));
        if (sig > bestRelay) bestRelay = sig;
      }
    }
    if (bestRelay > 5) {
      return { strength: bestRelay, mode: 'RELAY' };
    }
    return { strength: 0, mode: 'DEAD' };
  }

  deployRelayNearRover(): string {
    const [sx, sy] = this.shipPos;
    const dist = Math.hypot(sx, sy);
    // Position relay midpoint elevated between base and rover (or slightly offset toward crater rim)
    const rx = clip(dist > 4 ? sx * 0.55 + 2.0 : sx + 8.0, -WORLD_HALF + 4, WORLD_HALF - 4);
    const ry = clip(dist > 4 ? sy * 0.55 - 2.0 : sy + 8.0, -WORLD_HALF + 4, WORLD_HALF - 4);
    const rz = terrainHeightAt(rx, ry, this.destinationPlanet) + 2.4;

    let relay = this.sraim.units.find((u) => u.role === 'RELAY_DRONE');
    if (relay) {
      relay.position = [rx, ry, rz];
    } else {
      relay = {
        unit_id: `SRAIM-RELAY-${String(this.sraim.units.length + 1).padStart(2, '0')}`,
        position: [rx, ry, rz],
        scale: 0.36,
        role: 'RELAY_DRONE',
        samples: 0,
      };
      this.sraim.units.push(relay);
    }
    this.lab.rfVersion += 1;
    this.updateTerramechanicsAndComms(0.05);
    const msg = `Dron ${relay.unit_id} posicionado en (${rx.toFixed(1)}, ${ry.toFixed(1)}) para cubrir zona ciega RF (Señal ${this.lab.commsLOS.signalStrengthPct}%).`;
    this.log.push(`t=${String(this.t).padStart(3, '0')} RF_PLANNER ${msg}`);
    return msg;
  }

  queueDelayedCommand(action: DelayedActionKind, durationS: number): DelayedCommandItem {
    const now = Date.now();
    const delayMs = this.lab.latencyChallenge.delayS * 1000;
    const labels: Record<DelayedActionKind, string> = {
      FWD: `Avanzar ${durationS.toFixed(1)}s`,
      BACK: `Retroceder ${durationS.toFixed(1)}s`,
      LEFT: `Girar Izq ${durationS.toFixed(1)}s`,
      RIGHT: `Girar Der ${durationS.toFixed(1)}s`,
      GRAB: 'Recoger muestra',
      PHOTO: 'Tomar foto binocular',
    };
    const item: DelayedCommandItem = {
      id: `CMD-${now}-${Math.floor(Math.random() * 1000)}`,
      label: labels[action],
      action,
      durationS,
      queuedAtMs: now,
      executeAtMs: now + delayMs,
      status: 'EN_TRANSITO',
    };
    this.lab.latencyChallenge.queue.push(item);
    if (this.lab.latencyChallenge.queue.length > 14) {
      this.lab.latencyChallenge.queue.shift();
    }
    this.log.push(`t=${String(this.t).padStart(3, '0')} LATENCY_TX "${item.label}" (llegada en ${this.lab.latencyChallenge.delayS}s)`);
    return item;
  }

  processDelayedQueue(nowMs: number, onPhoto?: () => void): boolean {
    let executedAny = false;
    for (const item of this.lab.latencyChallenge.queue) {
      if (item.status === 'EN_TRANSITO' && nowMs >= item.executeAtMs) {
        item.status = 'EJECUTADO';
        this.lab.latencyChallenge.executedCount += 1;
        executedAny = true;
        if (item.action === 'FWD' || item.action === 'BACK' || item.action === 'LEFT' || item.action === 'RIGHT') {
          const steps = Math.max(1, Math.round(item.durationS * 12));
          const dtStep = item.durationS / steps;
          const fwd = item.action === 'FWD' ? 1 : item.action === 'BACK' ? -1 : 0;
          const steer = item.action === 'LEFT' ? 1 : item.action === 'RIGHT' ? -1 : 0;
          for (let i = 0; i < steps; i++) {
            this.driveStep(fwd, steer, dtStep);
          }
        } else if (item.action === 'GRAB') {
          this.grabNearbySample();
        } else if (item.action === 'PHOTO') {
          onPhoto?.();
        }
        this.log.push(`t=${String(this.t).padStart(3, '0')} LATENCY_EXEC "${item.label}" ejecutado en superficie`);
      }
    }
    return executedAny;
  }

  evaluateActiveChallenge(): ChallengeEvaluation {
    const id = this.lab.activeChallengeId;
    const minHealth = Math.min(
      this.lab.composition.chassisIntegrityPct,
      this.lab.composition.solarEfficiencyPct,
      this.lab.composition.opticsClarityPct,
      this.lab.composition.electronicsHealthPct,
      this.lab.composition.tractionHealthPct
    );
    const totalCollectedOrStored = this.lab.cartRocks.length + this.lab.habitat.samplesStoredInShip;
    const richCollected = this.lab.cartRocks.filter((r) => r.mineralRich).length;

    let title = '';
    let description = '';
    let criteria: RubricCriterion[] = [];

    if (id === 'SHACKLETON_ICE') {
      title = 'Práctica 1 · Muestreo Polar y Retorno';
      description = 'Recolecta ≥ 3 muestras en el carrito, mantén integridad ≥ 75% y descarga al menos 1 muestra en la Nave Nodriza.';
      criteria = [
        {
          label: 'Muestras recogidas/almacenadas (≥ 3)',
          met: totalCollectedOrStored >= 3,
          progressText: `${totalCollectedOrStored}/3`,
          points: Math.min(35, Math.round((totalCollectedOrStored / 3) * 35)),
          maxPoints: 35,
        },
        {
          label: 'Integridad estructural mínima (≥ 75%)',
          met: minHealth >= 75,
          progressText: `${minHealth.toFixed(0)}%`,
          points: minHealth >= 75 ? 30 : Math.round((minHealth / 75) * 30),
          maxPoints: 30,
        },
        {
          label: 'Análisis LIBS completado en Nave Nodriza',
          met: this.lab.spectrometer.analyzedCount >= 1,
          progressText: `${this.lab.spectrometer.analyzedCount} en lab`,
          points: this.lab.spectrometer.analyzedCount >= 1 ? 35 : 0,
          maxPoints: 35,
        },
      ];
    } else if (id === 'JEZERO_RF_SURVEY') {
      title = 'Práctica 2 · Mapeo SLAM, Cobertura RF y Estabilidad';
      description = 'Alcanza ≥ 12% de cobertura SLAM, mantén señal RF ≥ 40% y recolecta ≥ 2 minerales con margen de estabilidad ≥ 60%.';
      const hasSignal = this.lab.commsLOS.signalStrengthPct >= 40;
      const stable = this.lab.stability.stabilityMarginPct >= 60;
      criteria = [
        {
          label: 'Cobertura SLAM 3D (≥ 12%)',
          met: this.lab.coveragePct >= 12,
          progressText: `${this.lab.coveragePct.toFixed(1)}%`,
          points: Math.min(35, Math.round((this.lab.coveragePct / 12) * 35)),
          maxPoints: 35,
        },
        {
          label: 'Enlace RF activo (≥ 40% directo o relevo)',
          met: hasSignal,
          progressText: `${this.lab.commsLOS.signalStrengthPct}%`,
          points: hasSignal ? 30 : Math.round((this.lab.commsLOS.signalStrengthPct / 40) * 30),
          maxPoints: 30,
        },
        {
          label: 'Estabilidad CoM ≥ 60% y carga ≥ 2 rocas',
          met: stable && totalCollectedOrStored >= 2,
          progressText: `${this.lab.stability.stabilityMarginPct}% · ${Math.max(richCollected, totalCollectedOrStored)}/2`,
          points: (stable ? 20 : 8) + Math.min(15, totalCollectedOrStored * 8),
          maxPoints: 35,
        },
      ];
    } else {
      title = 'Práctica 3 · Supervivencia y Teleoperación con Latencia';
      description = 'Ejecuta ≥ 3 comandos en Modo Latencia Real, mantén batería ≥ 50% y logra resguardo en la Nave Nodriza.';
      const batPct = (this.sraim.energy / Math.max(1, this.lab.powerSizing.batteryCapacityU)) * 100;
      const exec = this.lab.latencyChallenge.executedCount;
      criteria = [
        {
          label: 'Comandos ejecutados con retardo espacial (≥ 3)',
          met: exec >= 3,
          progressText: `${exec}/3`,
          points: Math.min(40, Math.round((exec / 3) * 40)),
          maxPoints: 40,
        },
        {
          label: 'Reserva de batería ≥ 50%',
          met: batPct >= 50,
          progressText: `${batPct.toFixed(0)}%`,
          points: batPct >= 50 ? 30 : Math.round((batPct / 50) * 30),
          maxPoints: 30,
        },
        {
          label: 'Resguardo activo en Nave Nodriza',
          met: this.lab.habitat.isSheltered,
          progressText: this.lab.habitat.isSheltered ? 'Acoplado' : 'Exterior',
          points: this.lab.habitat.isSheltered ? 30 : 0,
          maxPoints: 30,
        },
      ];
    }

    const score = criteria.reduce((s, c) => s + c.points, 0);
    const maxScore = criteria.reduce((s, c) => s + c.maxPoints, 0);
    const gradeLabel =
      score >= 90 ? 'Sobresaliente (A)' : score >= 75 ? 'Aprobado (B)' : score >= 50 ? 'En Progreso (C)' : 'Inicial';

    return {
      challengeId: id,
      title,
      description,
      score,
      maxScore,
      gradeLabel,
      criteria,
    };
  }

  stepHabitatAutopilot(dt: number): boolean {
    const action = this.lab.habitat.autoAction;
    if (action === 'IDLE' || dt <= 0) return false;

    const [x, y] = this.shipPos;
    let targetX = 0;
    let targetY = 0.95;

    if (action === 'BOARDING') {
      if (this.lab.habitat.isSheltered && Math.hypot(x - 0, y - 0.95) < 0.75) {
        this.lab.habitat.autoAction = 'IDLE';
        this.syncHabitatStatus();
        this.log.push(`t=${String(this.t).padStart(3, '0')} HABITAT WALL-E y su carrito acoplados dentro de la Cabina AngelSpace.`);
        return false;
      }
      // Stage waypoints: avoid outer hull if behind ship, then align at ramp entrance (0, -11.4)
      if (y > -4.0 && Math.abs(x) > SHIP_HABITAT_BOUNDS.rampHalfW) {
        targetX = x >= 0 ? 6.8 : -6.8;
        targetY = -11.4;
      } else if (y < -9.8 && Math.abs(x) > 1.0) {
        targetX = 0;
        targetY = -11.4;
      } else if (y < -4.2 && Math.abs(x) > 1.2) {
        targetX = 0;
        targetY = -11.1;
      } else {
        targetX = 0;
        targetY = 0.95;
      }
    } else {
      // EXITING: descend ramp straight out to (0, -12.4)
      if (!this.lab.habitat.isSheltered && !this.lab.habitat.isOnRamp && y <= -11.8) {
        this.lab.habitat.autoAction = 'IDLE';
        this.syncHabitatStatus();
        this.log.push(`t=${String(this.t).padStart(3, '0')} HABITAT WALL-E descendió por la rampa a superficie.`);
        return false;
      }
      targetX = 0;
      targetY = -12.4;
    }

    const dx = targetX - x;
    const dy = targetY - y;
    const desiredHeading = Math.atan2(dx, -dy);
    let angleDiff = desiredHeading - this.lab.rig.headingRad;
    while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
    while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;

    const steer = clip(angleDiff * 2.2, -1, 1);
    const forward = Math.abs(angleDiff) < 0.7 ? 0.92 : 0.28;
    return this.driveStep(forward, steer, dt, true);
  }

  driveStep(forwardInput: number, steerInput: number, dt: number, fromAutopilot = false): boolean {
    if (dt <= 0) return false;
    if (!fromAutopilot) {
      this.lab.habitat.autoAction = 'IDLE';
    }
    this.lab.manualControlActive = true;
    this.phase = MissionPhase.SURFACE_OPS;

    const tractionFactor = 0.4 + 0.6 * (this.lab.composition.tractionHealthPct / 100);
    const rainSlip = this.lab.weather.condition === 'RAIN' && !this.lab.habitat.isSheltered ? 0.72 : 1.0;
    const sinkPenalty = this.lab.habitat.isSheltered || this.lab.habitat.isOnRamp
      ? 1.0
      : Math.max(0.32, 1.0 - this.lab.terramechanics.sinkageCm * 0.045);
    const faultTrackMult = this.lab.faults.leftTrackFault ? 0.62 : 1.0;
    const faultYawPull = this.lab.faults.leftTrackFault && Math.abs(forwardInput) > 0.05 ? 0.55 * forwardInput : 0;

    const turnRate = 1.9 * tractionFactor;
    const speed = 7.2 * tractionFactor * rainSlip * sinkPenalty * faultTrackMult;
    let moved = false;

    const effSteer = steerInput + faultYawPull;
    if (Math.abs(effSteer) > 0.01) {
      this.lab.rig.headingRad += effSteer * turnRate * dt;
      this.lab.rig.wheelSpinRad += effSteer * 2.5 * dt;
      moved = true;
    }

    if (Math.abs(forwardInput) > 0.01) {
      const fwdX = Math.sin(this.lab.rig.headingRad);
      const fwdY = -Math.cos(this.lab.rig.headingRad);
      const prevX = this.shipPos[0];
      const prevY = this.shipPos[1];
      let nx = clip(prevX + fwdX * forwardInput * speed * dt, -WORLD_HALF, WORLD_HALF);
      let ny = clip(prevY + fwdY * forwardInput * speed * dt, -WORLD_HALF, WORLD_HALF);

      const hab = this.lab.habitat;
      const onDeckOrRamp = hab.isSheltered || hab.isOnRamp;

      if (hab.isSheltered) {
        // Inside hangar bay: keep within inner walls & sealed airlock door
        nx = clip(nx, -SHIP_HABITAT_BOUNDS.bayInnerHalfW, SHIP_HABITAT_BOUNDS.bayInnerHalfW);
        ny = Math.min(ny, SHIP_HABITAT_BOUNDS.bayInnerMaxY);
        if (!hab.rampOpen || Math.abs(nx) > SHIP_HABITAT_BOUNDS.rampHalfW - 0.25) {
          ny = Math.max(ny, SHIP_HABITAT_BOUNDS.deckMinY + 0.45);
        }
      } else if (hab.isOnRamp) {
        // On ramp: stay inside ramp width rails unless exiting past tip (-9.6)
        if (ny >= SHIP_HABITAT_BOUNDS.rampTipY) {
          nx = clip(nx, -(SHIP_HABITAT_BOUNDS.rampHalfW - 0.25), SHIP_HABITAT_BOUNDS.rampHalfW - 0.25);
        }
      } else {
        // On planetary surface: collide with spaceship hull except when entering deployed ramp
        const padHalfW = SHIP_HABITAT_BOUNDS.deckHalfW + 0.9;
        const padMaxY = SHIP_HABITAT_BOUNDS.deckMaxY + 0.9;
        const padMinY = SHIP_HABITAT_BOUNDS.deckMinY - 0.5;
        const enteringRampCorridor =
          hab.rampOpen &&
          Math.abs(nx) <= SHIP_HABITAT_BOUNDS.rampHalfW - 0.2 &&
          ny <= SHIP_HABITAT_BOUNDS.deckMinY;

        if (!enteringRampCorridor && Math.abs(nx) < padHalfW && ny > padMinY && ny < padMaxY) {
          const dxLeft = Math.abs(nx + padHalfW);
          const dxRight = Math.abs(padHalfW - nx);
          const dyFront = Math.abs(ny - padMinY);
          const dyBack = Math.abs(padMaxY - ny);
          const mMin = Math.min(dxLeft, dxRight, dyFront, dyBack);
          if (mMin === dxLeft) nx = -padHalfW;
          else if (mMin === dxRight) nx = padHalfW;
          else if (mMin === dyFront) ny = padMinY;
          else ny = padMaxY;
        }
      }

      for (const obs of this.lab.obstacles) {
        if (obs.collected) continue;
        const minDist = obs.radius + 1.45;
        const dx = nx - obs.position[0];
        const dy = ny - obs.position[1];
        const d = Math.hypot(dx, dy);
        if (d < minDist && d > 0.001) {
          const push = (minDist - d) / d;
          nx += dx * push;
          ny += dy * push;
        }
      }

      const surf = habitatSurfaceAt(nx, ny, this.destinationPlanet, hab.rampOpen, onDeckOrRamp);
      this.shipPos = [nx, ny, surf.z + 0.03];
      this.syncHabitatStatus();
      this.lab.rig.wheelSpinRad += forwardInput * speed * dt * 1.8;
      this.fuel = clip(this.fuel - 0.018 * Math.abs(forwardInput) * dt, 0, 200);
      this.sraim.energy = clip(this.sraim.energy - 0.12 * Math.abs(forwardInput) * dt, 0, 150);
      moved = true;
    }

    if (moved) {
      const distMoved = Math.abs(forwardInput) > 0.01 ? forwardInput * speed * dt : 0;
      this.syncCargoCart(distMoved);
      this.syncLavaTubeProximity();
      this.scanNearbyFeatures();
      this.updateTerramechanicsAndComms(dt);
      this.updateLabSensors(null, true);
    }
    return moved;
  }

  private droneSlamAccum = 0;

  syncLavaTubeProximity(): void {
    const [sx, sy] = this.shipPos;
    const tubes = this.lab.surfaceFeatures.filter((f) => f.kind === 'lava_tube');
    let nearest: SurfaceFeature | null = null;
    let nearestDist = Infinity;
    for (const tube of tubes) {
      const d = Math.hypot(tube.position[0] - sx, tube.position[1] - sy);
      if (d < nearestDist) {
        nearest = tube;
        nearestDist = d;
      }
    }

    if (nearest && nearestDist <= nearest.radius + 3.8) {
      this.lab.lavaTube.nearbyTubeId = nearest.id;
      this.lab.lavaTube.nearbyTubeName = nearest.name;
    } else {
      this.lab.lavaTube.nearbyTubeId = null;
      this.lab.lavaTube.nearbyTubeName = null;
    }

    // Auto-enter when rolling right into the lava tube arch; auto-exit if driving far away (> radius + 9m)
    if (!this.lab.lavaTube.inside && nearest && nearestDist <= nearest.radius * 0.78 && !this.lab.habitat.isSheltered) {
      this.lab.lavaTube.inside = true;
      this.lab.lavaTube.activeTubeId = nearest.id;
      this.lab.lavaTube.activeTubeName = nearest.name;
      this.lab.lavaTube.radiationShieldPct = 100;
      nearest.scanned = true;
      this.lab.lastDiscovery = nearest;
      this.log.push(`t=${String(this.t).padStart(3, '0')} LAVA_TUBE WALL-E ingresó a ${nearest.name}: 100% escudo radiológico.`);
    } else if (this.lab.lavaTube.inside) {
      const activeTube = tubes.find((t) => t.id === this.lab.lavaTube.activeTubeId) ?? nearest;
      const distActive = activeTube ? Math.hypot(activeTube.position[0] - sx, activeTube.position[1] - sy) : 999;
      if (!activeTube || distActive > activeTube.radius + 9.0 || this.lab.habitat.isSheltered) {
        this.lab.lavaTube.inside = false;
        this.lab.lavaTube.activeTubeId = null;
        this.lab.lavaTube.activeTubeName = null;
        this.lab.lavaTube.radiationShieldPct = 0;
      } else {
        this.lab.lavaTube.radiationShieldPct = 100;
      }
    }
  }

  toggleLavaTubeShelter(): { success: boolean; inside: boolean; message: string } {
    const lt = this.lab.lavaTube;
    if (lt.inside) {
      lt.inside = false;
      lt.activeTubeId = null;
      lt.activeTubeName = null;
      lt.radiationShieldPct = 0;
      this.updateTerramechanicsAndComms(0.05);
      const msg = 'WALL-E salió del tubo de lava hacia la superficie exterior.';
      this.log.push(`t=${String(this.t).padStart(3, '0')} LAVA_TUBE ${msg}`);
      return { success: true, inside: false, message: msg };
    }
    const target = this.lab.surfaceFeatures.find((f) => f.id === lt.nearbyTubeId);
    if (!target) {
      return {
        success: false,
        inside: false,
        message: 'Acércate a un arco de Tubo de Lava / Caverna para ingresar al refugio subterráneo.',
      };
    }
    this.shipPos = [target.position[0], target.position[1], target.position[2] + 0.03];
    lt.inside = true;
    lt.activeTubeId = target.id;
    lt.activeTubeName = target.name;
    lt.radiationShieldPct = 100;
    target.scanned = true;
    this.lab.lastDiscovery = target;
    this.updateTerramechanicsAndComms(0.05);
    const msg = `Refugio subterráneo activo en ${target.name} (Radiación 0%, faro frontal recomendado).`;
    this.log.push(`t=${String(this.t).padStart(3, '0')} LAVA_TUBE ${msg}`);
    return { success: true, inside: true, message: msg };
  }

  dropMeshBeacon(): { success: boolean; message: string } {
    if (this.lab.habitat.isSheltered) {
      return { success: false, message: 'Sal de la Nave Nodriza para desplegar una baliza RF en el terreno.' };
    }
    if (this.sraim.energy < 3) {
      return { success: false, message: 'Energía insuficiente (< 3 u) para desplegar Baliza RF.' };
    }
    if (this.lab.lavaTube.droppedBeacons.length >= 16) {
      this.lab.lavaTube.droppedBeacons.shift();
    }
    const id = `BCN-${String(this.lab.lavaTube.droppedBeacons.length + 1).padStart(2, '0')}`;
    this.lab.lavaTube.droppedBeacons.push({
      id,
      x: Number(this.shipPos[0].toFixed(2)),
      y: Number(this.shipPos[1].toFixed(2)),
      z: Number(this.shipPos[2].toFixed(2)),
    });
    this.sraim.energy = clip(this.sraim.energy - 3, 0, this.lab.powerSizing.batteryCapacityU);
    this.lab.rfVersion += 1;
    this.updateTerramechanicsAndComms(0.05);
    const msg = `Baliza RF ${id} anclada en (${this.shipPos[0].toFixed(1)}, ${this.shipPos[1].toFixed(1)}) · Enlace ${this.lab.commsLOS.signalStrengthPct}%.`;
    this.log.push(`t=${String(this.t).padStart(3, '0')} BEACON ${msg}`);
    return { success: true, message: msg };
  }

  toggleScoutDrone(): { deployed: boolean; message: string } {
    const sd = this.lab.scoutDrone;
    if (!sd.deployed) {
      sd.deployed = true;
      sd.mode = 'HOVER_FOLLOW';
      sd.isAirborne = true;
      sd.x = this.shipPos[0] + 1.8;
      sd.y = this.shipPos[1] - 1.8;
      sd.z = this.shipPos[2] + 3.6;
      sd.headingRad = this.lab.rig.headingRad;
      sd.targetX = this.shipPos[0] + 2.6;
      sd.targetY = this.shipPos[1] - 2.6;
      sd.batteryPct = Math.max(sd.batteryPct, 65);
      sd.aheadSummary = `${sd.vehicleLabel} en vuelo de escolta sobre WALL-E.`;
      this.log.push(`t=${String(this.t).padStart(3, '0')} SCOUT_DRONE ${sd.vehicleLabel} desplegado.`);
      return { deployed: true, message: `${sd.vehicleLabel} despegó para exploración aérea.` };
    }
    sd.deployed = false;
    sd.mode = 'DOCKED';
    sd.isAirborne = false;
    sd.aheadSummary = 'Acoplado y recargando en plataforma dorsal de WALL-E.';
    this.log.push(`t=${String(this.t).padStart(3, '0')} SCOUT_DRONE ${sd.vehicleLabel} recogido en WALL-E.`);
    return { deployed: false, message: `${sd.vehicleLabel} acoplado en WALL-E.` };
  }

  commandScoutRecon(target: 'AHEAD' | 'NEAREST_CRATER'): string {
    const sd = this.lab.scoutDrone;
    if (!sd.deployed) {
      this.toggleScoutDrone();
    }
    if (target === 'AHEAD') {
      const fwdX = Math.sin(this.lab.rig.headingRad);
      const fwdY = -Math.cos(this.lab.rig.headingRad);
      sd.targetX = clip(this.shipPos[0] + fwdX * 16, -WORLD_HALF + 4, WORLD_HALF - 4);
      sd.targetY = clip(this.shipPos[1] + fwdY * 16, -WORLD_HALF + 4, WORLD_HALF - 4);
      sd.mode = 'RECON_AHEAD';
      sd.aheadSummary = `Explorando ruta 16 m adelante (${sd.targetX.toFixed(0)}, ${sd.targetY.toFixed(0)})...`;
    } else {
      let bestC = WORLD_CRATERS[0];
      let bestD = Infinity;
      for (const c of WORLD_CRATERS) {
        const d = Math.hypot(c.cx - this.shipPos[0], c.cy - this.shipPos[1]);
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      sd.targetX = bestC.cx;
      sd.targetY = bestC.cy;
      sd.mode = 'RECON_CRATER';
      sd.aheadSummary = `Volando hacia cráter a ${bestD.toFixed(0)} m para inspección orbital baja...`;
    }
    this.log.push(`t=${String(this.t).padStart(3, '0')} SCOUT_RECON ${sd.aheadSummary}`);
    return sd.aheadSummary;
  }

  stepScoutDrone(dt: number): void {
    const sd = this.lab.scoutDrone;
    const dest = this.destinationPlanet;
    if (!sd.deployed) {
      sd.batteryPct = clip(sd.batteryPct + dt * 8, 0, 100);
      sd.x = this.shipPos[0];
      sd.y = this.shipPos[1];
      sd.z = this.shipPos[2] + 1.8;
      return;
    }

    const hasAtmo = dest.name === 'marte' || dest.name === 'titan' || dest.name === 'venus' || dest.name === 'tierra';
    sd.rotorSpinRad += dt * (hasAtmo ? 42 : 14);
    sd.batteryPct = clip(sd.batteryPct - dt * 0.9, 0, 100);

    if (sd.batteryPct <= 5 && sd.mode !== 'RETURNING') {
      sd.mode = 'RETURNING';
      sd.aheadSummary = 'Batería baja: regresando automáticamente a WALL-E.';
    }

    if (sd.mode === 'HOVER_FOLLOW') {
      const sideX = Math.cos(this.lab.rig.headingRad) * 2.8;
      const sideY = Math.sin(this.lab.rig.headingRad) * 2.8;
      sd.targetX = clip(this.shipPos[0] + sideX, -WORLD_HALF, WORLD_HALF);
      sd.targetY = clip(this.shipPos[1] + sideY, -WORLD_HALF, WORLD_HALF);
    } else if (sd.mode === 'RETURNING') {
      sd.targetX = this.shipPos[0];
      sd.targetY = this.shipPos[1];
    }

    const dx = sd.targetX - sd.x;
    const dy = sd.targetY - sd.y;
    const dist = Math.hypot(dx, dy);
    const flySpeed = 9.5;
    if (dist > 0.35) {
      const step = Math.min(dist, flySpeed * dt);
      sd.x += (dx / dist) * step;
      sd.y += (dy / dist) * step;
      sd.headingRad = Math.atan2(dx, -dy);
    } else if (sd.mode === 'RETURNING') {
      sd.deployed = false;
      sd.mode = 'DOCKED';
      sd.isAirborne = false;
      sd.aheadSummary = 'Dron aterrizó en WALL-E para recarga rápida.';
      return;
    }

    const groundZ = terrainHeightAt(sd.x, sd.y, dest);
    const targetZ = Math.max(groundZ + 4.2, this.shipPos[2] + 3.6);
    sd.z += (targetZ - sd.z) * Math.min(1, dt * 4);

    // Sample terrain slope underneath drone
    const eps = 0.8;
    const dzdx = (terrainHeightAt(sd.x + eps, sd.y, dest) - terrainHeightAt(sd.x - eps, sd.y, dest)) / (2 * eps);
    const dzdy = (terrainHeightAt(sd.x, sd.y + eps, dest) - terrainHeightAt(sd.x, sd.y - eps, dest)) / (2 * eps);
    const slopeDeg = Math.atan(Math.hypot(dzdx, dzdy)) * (180 / Math.PI);
    sd.aheadSlopeDeg = Number(slopeDeg.toFixed(1));

    if (sd.mode === 'RECON_AHEAD' || sd.mode === 'RECON_CRATER') {
      const soil = soilTypeAt(sd.x, sd.y, dest);
      const hazardNote =
        slopeDeg > 18
          ? '¡Pendiente abrupta! Precaución.'
          : soil === 'DEEP_DUST'
          ? 'Polvo blando (alto hundimiento).'
          : soil === 'ICE_CRUST'
          ? 'Corteza helada detectada.'
          : 'Terreno firme apto para avance.';
      sd.aheadSummary = `Pendiente ${sd.aheadSlopeDeg}° · ${hazardNote}`;
    }

    this.droneSlamAccum += dt;
    if (this.droneSlamAccum >= 0.45) {
      this.droneSlamAccum = 0;
      this.performSlamSweep([sd.x, sd.y, groundZ], 6.0, this.rng);
    }
  }

  startLaunchWindow(durationS = 150): void {
    this.lab.launchWindow = {
      active: true,
      remainingS: durationS,
      totalS: durationS,
      targetSamples: 3,
      launched: false,
      launchProgress: 0,
      outcome: 'NONE',
      summary: 'Ventana abierta: reúne ≥3 muestras, deposítalas en Nave, sube y sella la compuerta.',
    };
    this.log.push(`t=${String(this.t).padStart(3, '0')} LAUNCH_WINDOW Ventana de lanzamiento iniciada (${durationS}s).`);
  }

  cancelLaunchWindow(): void {
    this.lab.launchWindow.active = false;
    this.lab.launchWindow.launched = false;
    this.lab.launchWindow.launchProgress = 0;
    this.lab.launchWindow.outcome = 'NONE';
    this.lab.launchWindow.summary = 'Reto de ventana de lanzamiento cancelado.';
  }

  stepLaunchWindow(dt: number): void {
    const lw = this.lab.launchWindow;
    if (lw.launched) {
      lw.launchProgress = clip(lw.launchProgress + dt * 0.22, 0, 1);
      return;
    }
    if (!lw.active || dt <= 0) return;

    lw.remainingS = Math.max(0, lw.remainingS - dt);

    // Escalate weather drama during final 60s of launch window
    if (lw.remainingS <= 60 && this.lab.weather.condition === 'CLEAR') {
      const dest = this.destinationPlanet.name;
      const escWeather: WeatherCondition =
        dest === 'marte'
          ? 'SANDSTORM'
          : dest === 'luna' || dest === 'europa' || dest === 'mercurio'
          ? 'RADIATION'
          : 'WIND';
      this.setWeather(escWeather, 0.88);
    }

    if (lw.remainingS <= 0) {
      lw.active = false;
      const hab = this.lab.habitat;
      if (hab.isSheltered && hab.airlockSealed && hab.samplesStoredInShip >= lw.targetSamples) {
        lw.launched = true;
        lw.outcome = 'SUCCESS';
        lw.summary = '¡Ventana cumplida! Despegue orbital automático completado a tiempo.';
        this.log.push(`t=${String(this.t).padStart(3, '0')} LAUNCH_SUCCESS ${lw.summary}`);
      } else if (hab.isSheltered && !hab.airlockSealed) {
        lw.outcome = 'FAILED_UNSEALED';
        lw.summary = 'Ventana cerrada con compuerta abierta: imposible presurizar lanzamiento.';
        this.log.push(`t=${String(this.t).padStart(3, '0')} LAUNCH_FAILED ${lw.summary}`);
      } else {
        lw.outcome = 'FAILED_WINDOW';
        lw.summary = `Ventana expirada: faltó ${!hab.isSheltered ? 'subir a la Nave' : `depositar ≥${lw.targetSamples} muestras`}.`;
        this.log.push(`t=${String(this.t).padStart(3, '0')} LAUNCH_FAILED ${lw.summary}`);
      }
    }
  }

  triggerEmergencyLaunch(): { success: boolean; message: string } {
    const lw = this.lab.launchWindow;
    const hab = this.lab.habitat;
    if (hab.samplesStoredInShip < lw.targetSamples) {
      return {
        success: false,
        message: `Deposita al menos ${lw.targetSamples} muestras en el Laboratorio de la Nave (actual: ${hab.samplesStoredInShip}).`,
      };
    }
    if (!hab.isSheltered) {
      return {
        success: false,
        message: 'WALL-E debe estar dentro de la bahía de la Cabina AngelSpace antes de despegar.',
      };
    }
    if (!hab.airlockSealed) {
      return {
        success: false,
        message: 'Cierra y sella la rampa/compuerta de la Nave Nodriza antes del lanzamiento.',
      };
    }
    lw.active = false;
    lw.launched = true;
    lw.launchProgress = 0.02;
    lw.outcome = 'SUCCESS';
    lw.summary = `¡Despegue exitoso con ${lw.remainingS.toFixed(0)}s de margen y ${hab.samplesStoredInShip} muestras!`;
    this.phase = MissionPhase.TAKEOFF;
    this.log.push(`t=${String(this.t).padStart(3, '0')} LAUNCH_SUCCESS ${lw.summary}`);
    return { success: true, message: lw.summary };
  }

  scanNearbyFeatures(): SurfaceFeature | null {
    let newlyScanned: SurfaceFeature | null = null;
    for (const feat of this.lab.surfaceFeatures) {
      if (feat.scanned) continue;
      const d = Math.hypot(feat.position[0] - this.shipPos[0], feat.position[1] - this.shipPos[1]);
      if (d <= feat.radius + 4.2) {
        feat.scanned = true;
        this.lab.lastDiscovery = feat;
        this.sraim.regolith = clip(this.sraim.regolith + 10, 0, 200);
        this.lab.slamPoints.push({
          x: feat.position[0],
          y: feat.position[1],
          z: feat.position[2] + 0.6,
          kind: 'mineral',
        });
        this.log.push(
          `t=${String(this.t).padStart(3, '0')} HALLAZGO ${feat.name} [${feat.elementComposition}] — ${feat.scientificNote}`
        );
        newlyScanned = feat;
      }
    }
    return newlyScanned;
  }

  grabNearbySample(): { success: boolean; message: string; mineralRich?: boolean } {
    const fwdX = Math.sin(this.lab.rig.headingRad);
    const fwdY = -Math.cos(this.lab.rig.headingRad);
    const reachDist = 1.6 + this.lab.rig.armExtend * 2.2;
    const handX = this.shipPos[0] + fwdX * reachDist;
    const handY = this.shipPos[1] + fwdY * reachDist;

    let closest: RockObstacle | null = null;
    let closestDist = Infinity;
    for (const obs of this.lab.obstacles) {
      if (obs.collected) continue;
      const d = Math.hypot(obs.position[0] - handX, obs.position[1] - handY);
      const dShip = Math.hypot(obs.position[0] - this.shipPos[0], obs.position[1] - this.shipPos[1]);
      if ((d < 2.8 || dShip < 4.0) && d < closestDist) {
        closest = obs;
        closestDist = d;
      }
    }

    // Also check planet-specific SurfaceFeatures nearby
    let nearbyFeat: SurfaceFeature | null = null;
    let nearbyFeatDist = Infinity;
    for (const feat of this.lab.surfaceFeatures) {
      if (feat.sampled) continue;
      const dShip = Math.hypot(feat.position[0] - this.shipPos[0], feat.position[1] - this.shipPos[1]);
      if (dShip <= feat.radius + 4.5 && dShip < nearbyFeatDist) {
        nearbyFeat = feat;
        nearbyFeatDist = dShip;
      }
    }

    this.lab.rig.gripperOpen = 0.12;
    if (nearbyFeat && (!closest || nearbyFeatDist <= closestDist + 1.2)) {
      nearbyFeat.scanned = true;
      nearbyFeat.sampled = true;
      this.lab.lastDiscovery = nearbyFeat;
      this.sraim.samplesCollected += 1;
      const massKg = 3.2;
      const torqueNm = Number((massKg * this.destinationPlanet.gravity * 0.48).toFixed(1));
      this.lab.lastGrabMassKg = massKg;
      this.lab.gripperTorqueNm = torqueNm;
      this.lab.cartRocks.push({
        id: nearbyFeat.id,
        mineralRich: true,
        massKg,
      });
      this.sraim.regolith = clip(this.sraim.regolith + 18, 0, 200);
      const msg = `Muestra especial extraída: ${nearbyFeat.name} (${nearbyFeat.elementComposition}) → carrito trasero`;
      this.log.push(`t=${String(this.t).padStart(3, '0')} ARM_GRAB ${msg}`);
      return { success: true, message: msg, mineralRich: true };
    }

    if (closest) {
      closest.collected = true;
      this.sraim.samplesCollected += 1;
      const density = closest.mineralRich ? 3100 : 1850; // kg/m^3 basalt vs regolith
      const volume = Math.pow(closest.radius * 0.45, 3);
      const massKg = clip(volume * density * 0.25, 0.8, 18.0);
      const torqueNm = massKg * this.destinationPlanet.gravity * 0.48;
      this.lab.lastGrabMassKg = Number(massKg.toFixed(1));
      this.lab.gripperTorqueNm = Number(torqueNm.toFixed(1));
      this.lab.cartRocks.push({
        id: closest.id,
        mineralRich: closest.mineralRich,
        massKg: Number(massKg.toFixed(1)),
      });

      const regGain = closest.mineralRich ? 14 : 6;
      this.sraim.regolith = clip(this.sraim.regolith + regGain, 0, 200);
      const kind = closest.mineralRich ? 'muestra mineral rica' : 'roca de regolito';
      const msg = `Brazo capturó ${closest.id} (${kind}, ${massKg.toFixed(1)} kg · ${torqueNm.toFixed(1)} N·m) → depositada en carrito trasero`;
      this.log.push(`t=${String(this.t).padStart(3, '0')} ARM_GRAB ${msg}`);
      return { success: true, message: msg, mineralRich: closest.mineralRich };
    }

    for (const lm of this.lab.landmarks) {
      if (lm.kind === 'lander') continue;
      const d = Math.hypot(lm.position[0] - this.shipPos[0], lm.position[1] - this.shipPos[1]);
      if (d < 8.0) {
        this.sraim.samplesCollected += 1;
        this.sraim.regolith = clip(this.sraim.regolith + 12, 0, 200);
        this.lab.lastGrabMassKg = 2.4;
        this.lab.gripperTorqueNm = Number((2.4 * this.destinationPlanet.gravity * 0.48).toFixed(1));
        this.lab.cartRocks.push({
          id: lm.id,
          mineralRich: lm.kind === 'mineral_vein',
          massKg: 2.4,
        });
        const msg = `Muestra tomada en ${lm.name} (2.4 kg · ${this.lab.gripperTorqueNm} N·m) → depositada en carrito trasero`;
        this.log.push(`t=${String(this.t).padStart(3, '0')} ARM_GRAB ${msg}`);
        return { success: true, message: msg, mineralRich: lm.kind === 'mineral_vein' };
      }
    }

    this.lab.gripperTorqueNm = 0.8;
    return {
      success: false,
      message: 'Sin rocas o hallazgos al alcance (acércate a una formación o roca naranja/gris y pulsa [G]).',
    };
  }

  nearestTargetInfo(): { name: string; distanceM: number; bearingDeg: number } {
    let bestName = 'Módulo Base';
    let bestDist = Infinity;
    let bestDx = 0;
    let bestDy = 0;

    for (const feat of this.lab.surfaceFeatures) {
      if (feat.scanned && feat.sampled) continue;
      const dx = feat.position[0] - this.shipPos[0];
      const dy = feat.position[1] - this.shipPos[1];
      const d = Math.hypot(dx, dy);
      if (d < bestDist) {
        bestDist = d;
        bestName = feat.name;
        bestDx = dx;
        bestDy = dy;
      }
    }

    for (const obs of this.lab.obstacles) {
      if (obs.collected || !obs.mineralRich) continue;
      const dx = obs.position[0] - this.shipPos[0];
      const dy = obs.position[1] - this.shipPos[1];
      const d = Math.hypot(dx, dy);
      if (d < bestDist) {
        bestDist = d;
        bestName = `Mineral ${obs.id}`;
        bestDx = dx;
        bestDy = dy;
      }
    }

    for (const lm of this.lab.landmarks) {
      if (lm.kind === 'lander') continue;
      const dx = lm.position[0] - this.shipPos[0];
      const dy = lm.position[1] - this.shipPos[1];
      const d = Math.hypot(dx, dy);
      if (d < bestDist) {
        bestDist = d;
        bestName = lm.name;
        bestDx = dx;
        bestDy = dy;
      }
    }

    const bearingDeg = ((Math.atan2(bestDx, -bestDy) * 180) / Math.PI + 360) % 360;
    return {
      name: bestName,
      distanceM: Number.isFinite(bestDist) ? bestDist : 0,
      bearingDeg,
    };
  }

  private performSlamSweep(originPos: Vec3, radius: number, rng: SeededRNG): void {
    const dest = this.destinationPlanet;
    const cellSize = 3.5;
    const minGX = Math.max(-20, Math.floor((originPos[0] - radius) / cellSize));
    const maxGX = Math.min(19, Math.floor((originPos[0] + radius) / cellSize));
    const minGY = Math.max(-20, Math.floor((originPos[1] - radius) / cellSize));
    const maxGY = Math.min(19, Math.floor((originPos[1] + radius) / cellSize));
    for (let gx = minGX; gx <= maxGX; gx++) {
      for (let gy = minGY; gy <= maxGY; gy++) {
        const cx = (gx + 0.5) * cellSize;
        const cy = (gy + 0.5) * cellSize;
        const dx = cx - originPos[0];
        const dy = cy - originPos[1];
        if (dx * dx + dy * dy <= radius * radius) {
          this.lab.visitedCells.add(`${gx},${gy}`);
        }
      }
    }
    this.lab.coveragePct = Math.min(
      100,
      (this.lab.visitedCells.size / ARENA_GRID_CELLS) * 100
    );

    if (this.lab.slamPoints.length < 3200) {
      const samples = this.lab.sensorMode === 'STEREO_OPTICAL' ? 10 : 16;
      for (let i = 0; i < samples; i++) {
        const ang = rng.next() * Math.PI * 2;
        const r = Math.sqrt(rng.next()) * radius;
        const px = clip(originPos[0] + r * Math.cos(ang), -WORLD_HALF, WORLD_HALF);
        const py = clip(originPos[1] + r * Math.sin(ang), -WORLD_HALF, WORLD_HALF);
        const pz = terrainHeightAt(px, py, dest) + 0.1;
        this.lab.slamPoints.push({ x: px, y: py, z: pz, kind: 'terrain' });
      }
      for (const obs of this.lab.obstacles) {
        if (obs.collected) continue;
        const dx = obs.position[0] - originPos[0];
        const dy = obs.position[1] - originPos[1];
        if (dx * dx + dy * dy <= radius * radius) {
          this.lab.slamPoints.push({
            x: obs.position[0] + (rng.next() - 0.5) * obs.radius,
            y: obs.position[1] + (rng.next() - 0.5) * obs.radius,
            z: obs.position[2] + obs.radius * obs.scaleY + 0.15,
            kind: obs.mineralRich ? 'mineral' : 'obstacle',
          });
        }
      }
    }
  }

  private updateLabSensors(hazard: Hazard | null, fromContinuous = false): void {
    const dest = this.destinationPlanet;
    const [sx, sy] = this.shipPos;
    const eps = 0.4;
    const dzdx = (terrainHeightAt(sx + eps, sy, dest) - terrainHeightAt(sx - eps, sy, dest)) / (2 * eps);
    const dzdy = (terrainHeightAt(sx, sy + eps, dest) - terrainHeightAt(sx, sy - eps, dest)) / (2 * eps);

    const driftBias = this.lab.faults.imuDriftEnabled ? 4.2 * Math.sin(this.t * 0.4 + sx * 0.15) : 0;
    const surf = habitatSurfaceAt(
      sx,
      sy,
      dest,
      this.lab.habitat.rampOpen,
      this.lab.habitat.isSheltered || this.lab.habitat.isOnRamp
    );
    let pitchDeg = Math.atan(dzdy) * (180 / Math.PI) + driftBias;
    let rollDeg = Math.atan(dzdx) * (180 / Math.PI) - driftBias * 0.7;
    if (surf.zone === 'BAY') {
      pitchDeg = driftBias * 0.2;
      rollDeg = -driftBias * 0.2;
    } else if (surf.zone === 'RAMP') {
      // Align slope pitch along robot's heading relative to +Y ramp axis
      const upRampAlign = -Math.cos(this.lab.rig.headingRad);
      const sideRampAlign = Math.sin(this.lab.rig.headingRad);
      pitchDeg = surf.rampPitchDeg * upRampAlign + driftBias * 0.3;
      rollDeg = surf.rampPitchDeg * sideRampAlign * 0.65;
    }
    const slopeMag = surf.zone === 'SURFACE' ? Math.sqrt(dzdx * dzdx + dzdy * dzdy) : 0.12;
    const gravityPenalty = Math.max(0.4, 3.71 / Math.max(dest.gravity, 0.5));
    const w = this.lab.weather;

    const weatherSlipPenalty =
      w.condition === 'RAIN'
        ? 18 * w.intensity
        : w.condition === 'SANDSTORM'
        ? 11 * w.intensity
        : w.condition === 'WIND'
        ? 6 * w.intensity
        : hazard?.kind === 'DUST_STORM'
        ? 8.5
        : 0;
    const sinkageSlip = this.lab.terramechanics.sinkageCm * 1.4;
    const faultSlip = this.lab.faults.leftTrackFault ? 18 : 0;

    const slipPct =
      this.phase === MissionPhase.SURFACE_OPS || this.phase === MissionPhase.LAND || fromContinuous
        ? clip(slopeMag * 18 * gravityPenalty * (1.2 - dest.regolith_richness * 0.3) + weatherSlipPenalty + sinkageSlip + faultSlip, 0, 88)
        : 0;

    const weatherVisFactor =
      w.condition === 'SANDSTORM'
        ? 1 - 0.72 * w.intensity
        : w.condition === 'RAIN'
        ? 1 - 0.45 * w.intensity
        : 1.0;
    const nightVisFactor = this.lab.solarThermal.inShadow && !this.lab.rig.headlightOn ? 0.25 : 1.0;
    const stereoFaultFactor = this.lab.faults.stereoFailure ? 0.12 : 1.0;

    const visibilityPct = clip(
      (this.lab.composition.opticsClarityPct * weatherVisFactor * nightVisFactor * stereoFaultFactor * (1 - dest.storm * 0.15)),
      5,
      100
    );

    const lidarPts =
      this.lab.sensorMode === 'STEREO_OPTICAL'
        ? 0
        : Math.round(
            14500 *
              (w.condition === 'SANDSTORM'
                ? 0.68
                : w.condition === 'RAIN'
                ? 0.82
                : 1.0)
          );

    const busVoltage =
      (24.0 + (this.sraim.energy / 150.0) * 5.2) *
      (0.85 + 0.15 * (this.lab.composition.electronicsHealthPct / 100));
    const busCurrent =
      1.8 +
      PHASE_FUEL_FACTOR[this.phase] * 2.4 +
      this.sraim.units.length * 0.45 +
      this.lab.solarThermal.heaterLoadW / 24.0 +
      (w.condition !== 'CLEAR' ? 1.8 * w.intensity : 0);

    const latencyS = this.effectiveLatencyS;
    this.lab.hilFrame = {
      timestamp_t: this.t,
      imu_pitch_deg: Number(pitchDeg.toFixed(2)),
      imu_roll_deg: Number(rollDeg.toFixed(2)),
      wheel_slip_pct: Number(slipPct.toFixed(1)),
      bus_voltage_v: Number(busVoltage.toFixed(2)),
      bus_current_a: Number(busCurrent.toFixed(2)),
      lidar_pts_per_sec: lidarPts,
      optical_visibility_pct: Number(visibilityPct.toFixed(0)),
      comm_latency_s: Number(latencyS.toFixed(1)),
      autonomous_local_mode:
        latencyS > 10 || this.lab.commsBlackout || !this.lab.commsLOS.hasDirectBaseLOS,
    };

    if (this.phase === MissionPhase.SURFACE_OPS || this.phase === MissionPhase.LAND || fromContinuous) {
      const opticalPenalty =
        (this.lab.sensorMode === 'STEREO_OPTICAL' &&
          (w.condition === 'SANDSTORM' || w.condition === 'RAIN' || this.lab.faults.stereoFailure))
          ? 0.42
          : 1.0;
      this.performSlamSweep(this.shipPos, 7.5 * opticalPenalty, this.rng);
      if (!fromContinuous) {
        for (const unit of this.sraim.units) {
          if (unit.role === 'SURVEYOR' || unit.role === 'SAMPLER') {
            this.performSlamSweep(unit.position, 5.2 * opticalPenalty, this.rng);
          }
        }
      }
    }

    if (!fromContinuous) {
      this.lab.history.push({
        t: this.t,
        phase: this.phase,
        energy: Number(this.sraim.energy.toFixed(1)),
        fuel: Number(this.fuel.toFixed(1)),
        coveragePct: Number(this.lab.coveragePct.toFixed(1)),
        slamCount: this.lab.slamPoints.length,
        slipPct: Number(slipPct.toFixed(1)),
        sinkageCm: this.lab.terramechanics.sinkageCm,
        solarPowerW: this.lab.solarThermal.solarPowerW,
        heaterLoadW: this.lab.solarThermal.heaterLoadW,
        internalTempC: Number(this.lab.composition.internalTempC.toFixed(1)),
        signalStrengthPct: this.lab.commsLOS.signalStrengthPct,
        hadHazard: hazard !== null || w.condition !== 'CLEAR',
      });
      this.recordExperimentSample(slipPct);
    }
  }

  private recordExperimentSample(slipPct: number): void {
    const seq = this.lab.experimentLog.length + 1;
    this.lab.experimentLog.push({
      seq,
      t: this.t,
      solarTimeH: this.lab.solarThermal.solarTimeHours,
      profile: this.lab.missionProfile,
      planet: this.destinationPlanet.name,
      x: this.shipPos[0],
      y: this.shipPos[1],
      z: this.shipPos[2],
      soilType: this.lab.terramechanics.soilType,
      sinkageCm: this.lab.terramechanics.sinkageCm,
      slipPct,
      solarPowerW: this.lab.solarThermal.solarPowerW,
      heaterLoadW: this.lab.solarThermal.heaterLoadW,
      internalTempC: this.lab.composition.internalTempC,
      energy: this.sraim.energy,
      fuel: this.fuel,
      hasLOS: this.lab.commsLOS.hasDirectBaseLOS,
      signalPct: this.lab.commsLOS.signalStrengthPct,
      weather: this.lab.weather.condition,
      dangerLevel: this.lab.composition.dangerLevel,
      chassisPct: this.lab.composition.chassisIntegrityPct,
      opticsPct: this.lab.composition.opticsClarityPct,
      electronicsPct: this.lab.composition.electronicsHealthPct,
      samples: this.sraim.samplesCollected,
      coveragePct: this.lab.coveragePct,
    });
    if (this.lab.experimentLog.length > 600) {
      this.lab.experimentLog.shift();
    }
  }

  injectHazard(kind: 'DUST_STORM' | 'RADIATION_FLARE'): void {
    if (kind === 'DUST_STORM') {
      this.setWeather('SANDSTORM', 0.85);
    } else {
      this.setWeather('RADIATION', 0.85);
    }
  }

  applyHILTelemetry(frame: Partial<HILTelemetryFrame>): void {
    this.lab.hilFrame = {
      ...this.lab.hilFrame,
      ...frame,
    };
    this.log.push(
      `t=${String(this.t).padStart(3, '0')} HIL_SYNC pitch=${this.lab.hilFrame.imu_pitch_deg}° ` +
        `V=${this.lab.hilFrame.bus_voltage_v}V slip=${this.lab.hilFrame.wheel_slip_pct}%`
    );
  }

  advance(): { decision: string; hazard: Hazard | null; phaseChanged: boolean; prevPhase: MissionPhase } {
    const prevPhase = this.phase;
    this.t += 1;
    if (!this.lab.manualControlActive) {
      this.syncPhase();
    }

    let hazard: Hazard | null = null;
    const tStr = String(this.t).padStart(3, '0');
    if (this.lab.injectedHazard) {
      hazard = this.lab.injectedHazard;
      this.lab.injectedHazard = null;
      this.log.push(`t=${tStr} HAZARD ${hazard.kind}: ${hazard.description}`);
    } else if (this.phase === MissionPhase.LAND || this.phase === MissionPhase.SURFACE_OPS) {
      hazard = rollHazard(this.destinationPlanet, this.rng);
      if (hazard !== null) {
        this.log.push(`t=${tStr} HAZARD ${hazard.kind}: ${hazard.description}`);
      }
    }

    const msg = this.sraim.stepInference(this.t, hazard);

    if (this.lab.lastStepHadHazard && !msg.includes('SHELTER') && !msg.includes('CONSERVE_ENERGY')) {
      this.lab.autonomousRecoveries += 1;
    }
    if (msg.includes('SHELTER') || msg.includes('REPAIR_NUCLEUS')) {
      this.lab.autonomousRecoveries += 1;
    }
    this.lab.lastStepHadHazard = hazard !== null;

    if (this.lab.commsBlackout && !this.sraim.units.some((u) => u.role === 'RELAY_DRONE')) {
      this.log.push(`t=${tStr} AUTONOMOUS_LOCAL (sin RELAY_DRONE, buffer local)`);
    }

    const vInst = this.srm.velocityAt(this.t);
    const burn = 0.05 * PHASE_FUEL_FACTOR[this.phase] * (1.0 + Math.abs(vInst) / 500.0);
    this.fuel = clip(this.fuel - burn, 0.0, 200.0);

    this.life.consume(1.0, PHASE_FUEL_FACTOR[this.phase]);
    this.lab.solarThermal.solarTimeHours = (this.lab.solarThermal.solarTimeHours + 0.75) % 24;
    this.updateShipPosition();
    this.stepWeather(0.5);
    this.updateLabSensors(hazard);
    this.log.push(`t=${tStr} [${this.phase}] ${msg}`);

    return {
      decision: msg,
      hazard,
      phaseChanged: this.phase !== prevPhase,
      prevPhase,
    };
  }

  runAll(): void {
    const remaining = Math.max(0, this.config.steps - this.t);
    for (let i = 0; i < remaining; i++) {
      this.advance();
    }
  }

  runSteps(count: number): void {
    for (let i = 0; i < count; i++) {
      if (this.t >= this.config.steps) {
        this.config.steps = this.t + 1;
      }
      this.advance();
    }
  }

  resupplyAtDestination(): string {
    const msg = this.life.resupply(this.destinationPlanet);
    this.log.push(`[Reabastecimiento] ${this.destinationPlanet.name}: ${msg}`);
    return msg;
  }

  toDict(): MissionJSON {
    return {
      config: { ...this.config },
      phase: this.phase,
      t: this.t,
      fuel: this.fuel,
      ship_pos: [...this.shipPos] as Vec3,
      life: this.life.toDict(),
      sraim: {
        energy: this.sraim.energy,
        regolith: this.sraim.regolith,
        samples_collected: this.sraim.samplesCollected,
        units: this.sraim.units.map((u) => ({
          unit_id: u.unit_id,
          role: u.role,
          position: [...u.position] as Vec3,
          samples: u.samples,
        })),
        decision_log: [...this.sraim.decisionLog],
      },
      log: [...this.log],
    };
  }

  static fromDict(data: MissionJSON): Mission {
    const config = parseMissionConfig(data.config);
    const mission = Mission.create(config);
    mission.phase = data.phase as MissionPhase;
    mission.t = data.t;
    mission.fuel = data.fuel;
    mission.shipPos = [...data.ship_pos] as Vec3;
    mission.life = new LifeSupport(data.life);
    mission.sraim.energy = data.sraim.energy;
    mission.sraim.regolith = data.sraim.regolith;
    mission.sraim.samplesCollected = data.sraim.samples_collected;
    mission.sraim.units = data.sraim.units.map((u) => ({
      unit_id: u.unit_id,
      position: [...u.position] as Vec3,
      scale: 0.35,
      role: u.role,
      samples: u.samples ?? 0,
    }));
    mission.sraim.decisionLog = [...data.sraim.decision_log];
    mission.log = [...(data.log ?? [])];
    for (let i = 0; i < mission.t; i++) {
      mission.rng.next();
    }
    mission.updateLabSensors(null);
    return mission;
  }

  clone(): Mission {
    return Mission.fromDict(this.toDict());
  }
}

// ---------------------------------------------------------------------------
// 10. Batería de verificación del laboratorio (equivalente a test_wally.py)
// ---------------------------------------------------------------------------

export interface SelfTestResult {
  name: string;
  passed: boolean;
  detail: string;
}

export function runSelfVerificationTests(): SelfTestResult[] {
  const results: SelfTestResult[] = [];
  const srm = new SRMEngine(100.0, DEFAULT_ACCELERATIONS);

  let maxErrV = 0;
  let maxErrS = 0;
  for (const targetT of [0, 1, 8, 9, 26, 260, 1000]) {
    let v = srm.v0;
    let s = 0;
    for (let step = 0; step < targetT; step++) {
      const a = srm.ratios[step % srm.K];
      s += v + 0.5 * a;
      v += a;
    }
    maxErrV = Math.max(maxErrV, Math.abs(srm.velocityAt(targetT) - v));
    maxErrS = Math.max(maxErrS, Math.abs(srm.distanceAt(targetT) - s));
  }
  results.push({
    name: 'SRM O(1) vs simulación paso a paso (t=0..1000)',
    passed: maxErrV < 1e-6 && maxErrS < 1e-4,
    detail: `V(260)=${srm.velocityAt(260).toFixed(1)}, Sp(260)=${srm.distanceAt(260).toFixed(1)}`,
  });

  const thOk = srm.areHomologous(7, 16) && !srm.areHomologous(7, 22);
  results.push({
    name: 'Términos homólogos SRM (K=9)',
    passed: thOk,
    detail: `a7~a16=${srm.areHomologous(7, 16)}, a7~a22=${srm.areHomologous(7, 22)}`,
  });

  const { delta_v, time_days } = hohmannTransfer(1.0, 1.524);
  results.push({
    name: 'Astrodinámica Hohmann (Tierra -> Marte)',
    passed: Math.abs(delta_v - 5.6) < 0.25 && Math.abs(time_days - 259) < 6,
    detail: `Δv=${delta_v.toFixed(2)} km/s, vuelo=${time_days.toFixed(0)} días`,
  });

  const core = new SRAIMCore(srm, 150, 200);
  core.stepInference(0);
  core.energy = 150;
  core.regolith = 200;
  core.stepInference(srm.K);
  const rolesOk =
    core.units.length === 2 &&
    core.units[0].role === 'RELAY_DRONE' &&
    core.units[1].role === 'SAMPLER';
  results.push({
    name: 'Replicación SRAIM y roles cíclicos',
    passed: rolesOk,
    detail: `${core.units.map((u) => `${u.unit_id}[${u.role}]`).join(', ')}`,
  });

  const m = Mission.create({ ...DEFAULT_MISSION_CONFIG, steps: 12 });
  m.runAll();
  const restored = Mission.fromDict(m.toDict());
  const roundtripOk =
    restored.t === m.t &&
    restored.phase === m.phase &&
    Math.abs(restored.fuel - m.fuel) < 1e-6 &&
    restored.sraim.units.length === m.sraim.units.length;
  results.push({
    name: 'Persistencia JSON y reanudación de misión',
    passed: roundtripOk,
    detail: `t=${restored.t}, fase=${restored.phase}, drones=${restored.sraim.units.length}`,
  });

  return results;
}
