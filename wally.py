"""
Nave de comando espacial tipo WALL-E en 3D con motor cinemático SRM
y controlador inferencial autorreplicante SRAIM.

Prototipo de misiones de exploración interplanetaria:
  - Catálogo de planetas/cuerpos con gravedad, recursos y peligros.
  - Transferencias interplanetarias (Hohmann) y retardos de comunicación.
  - Fases de misión: CRUISE -> ORBIT -> LAND -> SURFACE_OPS -> TAKEOFF.
  - Soporte vital (oxígeno, agua, alimento) y combustible por fase.
  - Drones SRAIM con roles: RELAY_DRONE, SAMPLER, SURVEYOR, REPAIR.
  - Persistencia de misiones en JSON y configuración por CLI/JSON.

Dependencias:
    pip install numpy matplotlib

Uso:
    python wally.py                          # misión por defecto Tierra -> Marte
    python wally.py --planet marte --steps 60
    python wally.py --config mision.json
    python wally.py --load estado.json --save estado_nuevo.json
    python wally.py --save-fig salida.png --animate
    python wally.py --no-show                # solo simulación, sin ventana
"""

from __future__ import annotations

import argparse
import json
import math
from dataclasses import asdict, dataclass, field
from enum import Enum
from typing import Dict, List, Optional, Tuple

import numpy as np
import matplotlib.pyplot as plt
from matplotlib.animation import FuncAnimation
from mpl_toolkits.mplot3d.art3d import Poly3DCollection


# ---------------------------------------------------------------------------
# 1. Motor matemático SRM (Series Infinitas con Múltiples Ratios)
# ---------------------------------------------------------------------------

DEFAULT_ACCELERATIONS: Tuple[float, ...] = (
    50.0, -80.0, 90.0, 0.0, -70.0, 150.0, -110.0, 0.0, -20.0,
)


@dataclass(frozen=True)
class SRMEngine:
    """
    Modela secuencias cíclicas con múltiples ratios/aceleraciones en O(1).
    Extiende las progresiones lineales y cinemática clásica usando:
      - K: amplitud del ciclo (número de ratios)
      - R: suma de ratios en un ciclo completo
      - y: cociente entero (ciclos completos)
      - x: resto (posición dentro del ciclo incompleto)
    """
    v0: float
    ratios: Tuple[float, ...]
    growth_rates: Tuple[float, ...] = (1.4, 1.1, 1.0, 0.8, 0.7, 0.5, 0.2, 0.4, 1.7, 1.9, 1.3)
    nutrient_boost: float = 1.2

    @property
    def K(self) -> int:
        return len(self.ratios)

    @property
    def R(self) -> float:
        return float(sum(self.ratios))

    @property
    def cycle_offset(self) -> float:
        """Constante acumulada c0 = sum(delta_V_m + 0.5 * a_m) en un ciclo."""
        dv = 0.0
        total = 0.0
        for a in self.ratios:
            total += dv + 0.5 * a
            dv += a
        return total

    def decompose(self, t: int) -> Tuple[int, int]:
        """Retorna (y, x): ciclos completos y posición en el ciclo actual."""
        if t < 0:
            raise ValueError("El instante t debe ser >= 0.")
        return divmod(t, self.K)

    def are_homologous(self, i: int, j: int) -> bool:
        """Dos índices son términos homólogos (TH) si |i - j| es múltiplo de K."""
        return abs(i - j) % self.K == 0

    def velocity_at(self, t: int) -> float:
        """Velocidad instantánea V(t) en O(1)."""
        y, x = self.decompose(t)
        return self.v0 + y * self.R + sum(self.ratios[:x])

    def distance_at(self, t: int) -> float:
        """Distancia acumulada Sp(t) en O(1)."""
        y, x = self.decompose(t)
        base_cycles = y * (self.K * self.v0 + self.cycle_offset)
        prog_cycles = (self.K * self.R * y * (y - 1)) / 2.0
        total = base_cycles + prog_cycles

        v_curr = self.v0 + y * self.R
        for a in self.ratios[:x]:
            total += v_curr + 0.5 * a
            v_curr += a
        return total

    def effective_growth_factor(self, step: int) -> float:
        """Factor cíclico multiplicativo inspirado en el modelo HCP."""
        idx = step % len(self.growth_rates)
        return self.growth_rates[idx] * self.nutrient_boost


# ---------------------------------------------------------------------------
# 2. Catálogo de destinos (mejora 1)
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class Planet:
    """Cuerpo celeste con parámetros físicos para la simulación de misión."""
    name: str
    gravity: float        # m/s^2
    radius_km: float
    orbit_au: float       # semieje mayor de la órbita alrededor del Sol (UA)
    terrain_color: str
    regolith_richness: float  # 0..1, riqueza en recursos del suelo
    ice: bool             # presencia de hielo (agua/oxígeno)
    radiation: float      # 0..1, peligro de radiación
    storm: float          # 0..1, peligro de tormentas
    temperature_c: float


PLANETS: Dict[str, Planet] = {
    p.name: p for p in (
        Planet("mercurio", 3.70, 2439.7, 0.387, "#8c8279", 0.4, False, 0.8, 0.1, 167.0),
        Planet("luna", 1.62, 1737.4, 1.000, "#9a9a94", 0.5, True, 0.6, 0.0, -20.0),
        Planet("venus", 8.87, 6051.8, 0.723, "#d9b36c", 0.3, False, 0.2, 0.9, 464.0),
        Planet("tierra", 9.81, 6371.0, 1.000, "#3a7d44", 1.0, True, 0.1, 0.4, 15.0),
        Planet("marte", 3.71, 3389.5, 1.524, "#b85a3a", 0.8, True, 0.4, 0.7, -63.0),
        Planet("europa", 1.31, 1560.8, 5.200, "#c9d4dc", 0.6, True, 0.9, 0.0, -160.0),
        Planet("titan", 1.35, 2574.7, 9.580, "#d8a24a", 0.7, True, 0.1, 0.5, -179.0),
    )
}


def get_planet(name: str) -> Planet:
    """Devuelve un planeta del catálogo por nombre (case-insensitive)."""
    key = name.strip().lower()
    if key not in PLANETS:
        raise KeyError(f"Planeta '{name}' desconocido. Disponibles: {sorted(PLANETS)}")
    return PLANETS[key]


# ---------------------------------------------------------------------------
# 3. Astrodinámica: transferencias, gravedad y comunicaciones (mejoras 3, 5, 9)
# ---------------------------------------------------------------------------

AU_KM = 149_597_870.7            # unidades astronómicas en km
MU_SUN = 132_712_440_018.0       # parámetro gravitacional solar, km^3/s^2
LIGHT_SECONDS_PER_AU = 499.0     # retardo de la luz por unidad astronómica


def hohmann_transfer(r1_au: float, r2_au: float) -> Tuple[float, float]:
    """
    Transferencia de Hohmann entre órbitas circulares alrededor del Sol.
    Retorna (delta_v total en km/s, tiempo de vuelo en días).
    """
    if r1_au <= 0 or r2_au <= 0:
        raise ValueError("Los radios orbitales deben ser positivos.")
    r1, r2 = r1_au * AU_KM, r2_au * AU_KM
    a = (r1 + r2) / 2.0
    v1 = math.sqrt(MU_SUN / r1)
    v2 = math.sqrt(MU_SUN / r2)
    vt1 = math.sqrt(MU_SUN * (2.0 / r1 - 1.0 / a))
    vt2 = math.sqrt(MU_SUN * (2.0 / r2 - 1.0 / a))
    delta_v = abs(vt1 - v1) + abs(vt2 - v2)
    time_days = math.pi * math.sqrt(a ** 3 / MU_SUN) / 86400.0
    return delta_v, time_days


def orbital_velocity(planet: Planet) -> float:
    """Velocidad orbital circular en órbita baja del cuerpo, en km/s."""
    return math.sqrt(planet.gravity * planet.radius_km * 1000.0) / 1000.0


def landing_delta_v(planet: Planet) -> float:
    """Delta-v aproximado de descenso desde órbita baja hasta el suelo (km/s)."""
    return orbital_velocity(planet)


def comm_delay_seconds(origin: Planet, destination: Planet) -> float:
    """Retardo de comunicación de ida basado en la separación orbital (s)."""
    return abs(origin.orbit_au - destination.orbit_au) * LIGHT_SECONDS_PER_AU


def build_transfer_trajectory(origin: Planet, destination: Planet, n: int = 40) -> np.ndarray:
    """Arco de transferencia interplanetario escalado a la escena 3D."""
    span = 9.0
    pts = []
    for i in range(n):
        f = i / (n - 1)
        pts.append([
            -span * math.cos(math.pi * f),
            span * 0.4 * math.sin(math.pi * f),
            0.5 + 3.0 * math.sin(math.pi * f),
        ])
    return np.array(pts)


# ---------------------------------------------------------------------------
# 4. Fases de misión (mejora 4)
# ---------------------------------------------------------------------------

class MissionPhase(Enum):
    CRUISE = "CRUISE"          # vuelo interplanetario
    ORBIT = "ORBIT"            # inserción orbital
    LAND = "LAND"              # descenso aterrizaje
    SURFACE_OPS = "SURFACE_OPS"  # operaciones en superficie
    TAKEOFF = "TAKEOFF"        # despegue


PHASE_FUEL_FACTOR: Dict[MissionPhase, float] = {
    MissionPhase.CRUISE: 1.0,
    MissionPhase.ORBIT: 0.4,
    MissionPhase.LAND: 1.8,
    MissionPhase.SURFACE_OPS: 0.6,
    MissionPhase.TAKEOFF: 2.0,
}


def phase_for_fraction(frac: float) -> MissionPhase:
    """Fase de misión según la fracción completada 0..1 del viaje."""
    if frac < 0.20:
        return MissionPhase.CRUISE
    if frac < 0.35:
        return MissionPhase.ORBIT
    if frac < 0.50:
        return MissionPhase.LAND
    if frac < 0.90:
        return MissionPhase.SURFACE_OPS
    return MissionPhase.TAKEOFF


# ---------------------------------------------------------------------------
# 5. Soporte vital (mejora 6)
# ---------------------------------------------------------------------------

@dataclass
class LifeSupport:
    """Consumibles de la tripulación; se reabastecen solo en cuerpos con recursos."""
    crew: int = 1
    oxygen: float = 100.0
    water: float = 100.0
    food: float = 100.0
    o2_rate: float = 0.05    # puntos por hora y tripulante
    water_rate: float = 0.03
    food_rate: float = 0.02

    def consume(self, hours: float, factor: float = 1.0) -> None:
        self.oxygen = max(0.0, self.oxygen - self.o2_rate * self.crew * hours * factor)
        self.water = max(0.0, self.water - self.water_rate * self.crew * hours * factor)
        self.food = max(0.0, self.food - self.food_rate * self.crew * hours * factor)

    @property
    def is_nominal(self) -> bool:
        return min(self.oxygen, self.water, self.food) > 20.0

    def resupply(self, planet: Planet) -> str:
        """Reabastece según los recursos del cuerpo. Retorna una descripción."""
        actions = []
        if planet.ice:
            self.water = 100.0
            self.oxygen = min(100.0, self.oxygen + 60.0)
            actions.append("hielo -> agua y oxígeno")
        if planet.regolith_richness >= 0.8:
            self.food = 100.0
            actions.append("regolito rico -> alimento")
        elif planet.regolith_richness >= 0.5:
            self.food = min(100.0, self.food + 30.0)
            actions.append("regolito -> alimento parcial")
        if not actions:
            actions.append("sin recursos aprovechables")
        return "+".join(actions)


# ---------------------------------------------------------------------------
# 6. Peligros ambientales (mejora 8)
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class Hazard:
    kind: str
    severity: float  # 0..1
    description: str


def roll_hazard(planet: Planet, rng: np.random.Generator) -> Optional[Hazard]:
    """Eventos aleatorios de tormenta o radiación según el perfil del planeta."""
    probability = max(planet.storm, planet.radiation) * 0.15
    if rng.random() >= probability:
        return None
    if planet.storm >= planet.radiation:
        return Hazard(
            kind="DUST_STORM",
            severity=planet.storm,
            description=f"tormenta de polvo en {planet.name} (T={planet.temperature_c:.0f} C)",
        )
    return Hazard(
        kind="RADIATION_FLARE",
        severity=planet.radiation,
        description=f"erupción de radiación en {planet.name}",
    )


# ---------------------------------------------------------------------------
# 7. Controlador inferencial SRAIM (con roles de drones, mejora 7)
# ---------------------------------------------------------------------------

DRONE_ROLES: Tuple[str, ...] = ("RELAY_DRONE", "SAMPLER", "SURVEYOR", "REPAIR")


@dataclass
class SRAIMUnit:
    unit_id: str
    position: np.ndarray
    scale: float = 0.35
    role: str = "RELAY_DRONE"
    samples: int = 0


@dataclass
class SRAIMCore:
    """
    Sistema de coherencia inferencial emergente (sin cognición biológica).
    Gestiona recursos escasos y autorreplicación modular basada en ciclos SRM.
    """
    srm: SRMEngine
    energy: float = 100.0
    regolith: float = 65.0
    replication_threshold: float = 80.0
    units: List[SRAIMUnit] = field(default_factory=list)
    decision_log: List[str] = field(default_factory=list)
    samples_collected: int = 0

    def step_inference(self, t: int, hazard: Optional[Hazard] = None) -> str:
        y, x = self.srm.decompose(t)
        v_inst = self.srm.velocity_at(t)
        g_factor = self.srm.effective_growth_factor(t)

        # Balance de recursos bajo restricciones operativas
        harvest_delta = 6.5 * g_factor
        burn_delta = 0.015 * abs(v_inst) + 2.0
        self.energy = float(np.clip(self.energy + harvest_delta * 0.45 - burn_delta, 0.0, 150.0))
        self.regolith = float(np.clip(self.regolith + harvest_delta * 0.55 - 1.5, 0.0, 200.0))

        # El peligro degradado la energía disponible
        if hazard is not None:
            self.energy = float(np.clip(self.energy - 4.0 * hazard.severity, 0.0, 150.0))

        # Regla inferencial de autorreplicación en términos homólogos de inicio de ciclo
        if (
            self.energy >= self.replication_threshold
            and self.regolith >= self.replication_threshold
            and x == 0
            and len(self.units) < 6
        ):
            self.energy -= 22.0
            self.regolith -= 28.0
            angle = len(self.units) * (np.pi / 3.0) + 0.4
            radius = 5.5 + (len(self.units) % 2) * 1.6
            pos = np.array([
                radius * np.cos(angle),
                radius * np.sin(angle),
                0.85,
            ])
            role = DRONE_ROLES[len(self.units) % len(DRONE_ROLES)]
            new_unit = SRAIMUnit(
                unit_id=f"SRAIM-AV-{len(self.units) + 1:02d}",
                position=pos,
                role=role,
            )
            self.units.append(new_unit)
            decision = f"t={t:03d} (y={y}, x={x}) -> REPLICATE {new_unit.unit_id} [{role}]"
        elif self.energy < 35.0:
            decision = f"t={t:03d} (y={y}, x={x}) -> CONSERVE_ENERGY"
        elif hazard is not None and hazard.severity >= 0.6 and self.energy < 80.0:
            decision = f"t={t:03d} (y={y}, x={x}) -> SHELTER ({hazard.kind})"
        elif any(u.role == "REPAIR" for u in self.units) and self.energy < 60.0:
            self.energy = float(np.clip(self.energy + 6.0, 0.0, 150.0))
            decision = f"t={t:03d} (y={y}, x={x}) -> REPAIR_NUCLEUS"
        elif any(u.role == "SAMPLER" for u in self.units):
            self.samples_collected += 1
            self.regolith = float(np.clip(self.regolith - 0.5, 0.0, 200.0))
            decision = f"t={t:03d} (y={y}, x={x}) -> SAMPLE_REGOLITH (total={self.samples_collected})"
        elif any(u.role == "SURVEYOR" for u in self.units):
            decision = f"t={t:03d} (y={y}, x={x}) -> SURVEY_SECTOR (V={v_inst:.1f})"
        elif x % 2 == 0:
            decision = f"t={t:03d} (y={y}, x={x}) -> EXPLORE (V={v_inst:.1f})"
        else:
            decision = f"t={t:03d} (y={y}, x={x}) -> HARVEST_REGOLITH"

        self.decision_log.append(decision)
        return decision


# ---------------------------------------------------------------------------
# 8. Primitivas geométricas 3D para nave de comando tipo WALL-E
# ---------------------------------------------------------------------------

def make_box(
    center: Tuple[float, float, float],
    size: Tuple[float, float, float],
) -> List[List[Tuple[float, float, float]]]:
    """Genera las 6 caras de un prisma rectangular centrado en `center`."""
    cx, cy, cz = center
    sx, sy, sz = size[0] / 2.0, size[1] / 2.0, size[2] / 2.0
    v = [
        (cx - sx, cy - sy, cz - sz),
        (cx + sx, cy - sy, cz - sz),
        (cx + sx, cy + sy, cz - sz),
        (cx - sx, cy + sy, cz - sz),
        (cx - sx, cy - sy, cz + sz),
        (cx + sx, cy - sy, cz + sz),
        (cx + sx, cy + sy, cz + sz),
        (cx - sx, cy + sy, cz + sz),
    ]
    return [
        [v[0], v[1], v[2], v[3]],  # base
        [v[4], v[5], v[6], v[7]],  # tapa
        [v[0], v[1], v[5], v[4]],  # frente (-y)
        [v[2], v[3], v[7], v[6]],  # trasera (+y)
        [v[0], v[3], v[7], v[4]],  # izq (-x)
        [v[1], v[2], v[6], v[5]],  # der (+x)
    ]


def add_box(
    ax,
    center: Tuple[float, float, float],
    size: Tuple[float, float, float],
    color: str,
    edgecolor: str = "#1c1f24",
    alpha: float = 0.96,
    lw: float = 0.7,
) -> None:
    faces = make_box(center, size)
    poly = Poly3DCollection(faces, facecolors=color, edgecolors=edgecolor, linewidths=lw, alpha=alpha)
    ax.add_collection3d(poly)


def draw_cylinder(
    ax,
    center: Tuple[float, float, float],
    radius: float,
    length: float,
    axis: str = "y",
    color: str = "#707882",
    n_seg: int = 24,
) -> None:
    """Dibuja un cilindro simple alineado a un eje (útil para ópticas y ejes)."""
    theta = np.linspace(0, 2 * np.pi, n_seg)
    z_vals = np.array([-length / 2.0, length / 2.0])
    T, Z = np.meshgrid(theta, z_vals)
    cx, cy, cz = center

    if axis == "y":
        X = cx + radius * np.cos(T)
        Y = cy + Z
        Z_c = cz + radius * np.sin(T)
    elif axis == "x":
        X = cx + Z
        Y = cy + radius * np.cos(T)
        Z_c = cz + radius * np.sin(T)
    else:
        X = cx + radius * np.cos(T)
        Y = cy + radius * np.sin(T)
        Z_c = cz + Z

    ax.plot_surface(X, Y, Z_c, color=color, linewidth=0.2, alpha=0.95, shade=True)


def draw_walle_command_ship(ax, origin: np.ndarray, scale: float = 1.0) -> None:
    """Renderiza una nave de comando espacial tipo WALL-E en 3D."""
    ox, oy, oz = origin

    def sc(x: float, y: float, z: float) -> Tuple[float, float, float]:
        return (ox + x * scale, oy + y * scale, oz + z * scale)

    def sz(dx: float, dy: float, dz: float) -> Tuple[float, float, float]:
        return (dx * scale, dy * scale, dz * scale)

    # Orugas / patines de tracción planetaria (izquierda y derecha)
    for side in (-1.0, 1.0):
        add_box(ax, sc(side * 1.45, 0.0, 0.55), sz(0.68, 2.75, 1.05), color="#353b45")
        # Ruedas/rodillos frontales y traseros
        for wy in (-1.05, 0.0, 1.05):
            draw_cylinder(
                ax,
                sc(side * 1.45, wy, 0.52),
                radius=0.36 * scale,
                length=0.76 * scale,
                axis="x",
                color="#555e6b",
            )

    # Chasis principal de comando (cuerpo cúbico blindado)
    add_box(ax, sc(0.0, 0.0, 1.85), sz(2.35, 2.10, 1.95), color="#e5a922")
    # Franja frontal de instrumentación / panel de comando
    add_box(ax, sc(0.0, -1.07, 2.25), sz(1.95, 0.14, 0.62), color="#cfd6df")
    # Núcleo energético SRAIM frontal (indicador)
    add_box(ax, sc(0.58, -1.16, 2.25), sz(0.42, 0.08, 0.28), color="#18d4e8")
    # Compuerta frontal inferior
    add_box(ax, sc(0.0, -1.07, 1.42), sz(1.80, 0.12, 0.78), color="#b88416")

    # Brazos manipuladores articulados
    for side in (-1.0, 1.0):
        add_box(ax, sc(side * 1.48, -0.55, 2.05), sz(0.32, 1.45, 0.30), color="#7e8794")
        add_box(ax, sc(side * 1.48, -1.35, 2.05), sz(0.26, 0.45, 0.48), color="#d08f17")

    # Cuello articulado
    add_box(ax, sc(0.0, -0.15, 3.15), sz(0.42, 0.42, 0.85), color="#596270")

    # Cabeza óptica binocular tipo WALL-E
    add_box(ax, sc(0.0, -0.35, 3.72), sz(1.85, 0.90, 0.68), color="#b6bec9")
    for side in (-1.0, 1.0):
        # Carcasa de cada lente
        draw_cylinder(
            ax,
            sc(side * 0.48, -0.50, 3.72),
            radius=0.36 * scale,
            length=1.08 * scale,
            axis="y",
            color="#3d444f",
        )
        # Lente óptica interior brillante
        draw_cylinder(
            ax,
            sc(side * 0.48, -1.05, 3.72),
            radius=0.22 * scale,
            length=0.10 * scale,
            axis="y",
            color="#1bd9ff",
        )

    # Paneles solares dorsales desplegados (alas de comando orbital)
    for side in (-1.0, 1.0):
        add_box(ax, sc(side * 2.55, 0.35, 2.45), sz(1.85, 1.15, 0.08), color="#1f4e8c")
        add_box(ax, sc(side * 1.45, 0.35, 2.45), sz(0.45, 0.14, 0.14), color="#7e8794")

    # Antena de telemetría de espacio profundo
    ax.plot(
        [ox + 0.72 * scale, ox + 0.72 * scale],
        [oy + 0.72 * scale, oy + 0.72 * scale],
        [oz + 2.82 * scale, oz + 4.55 * scale],
        color="#2f3540",
        linewidth=2.0,
    )
    ax.scatter(
        [ox + 0.72 * scale],
        [oy + 0.72 * scale],
        [oz + 4.62 * scale],
        color="#ff5733",
        s=45,
    )


# ---------------------------------------------------------------------------
# 9. Terrenos planetarios (mejora 1)
# ---------------------------------------------------------------------------

def draw_planet_terrain(ax, planet: Planet, span: float = 10.0) -> None:
    """Superficie ondulada con el color y perfil del planeta destino."""
    x = np.linspace(-span, span, 45)
    y = np.linspace(-span, span, 45)
    X, Y = np.meshgrid(x, y)
    r = np.sqrt(X**2 + Y**2)
    # Cuerpos con baja gravedad tienen terreno más rugged; los gaseosos, suave
    rugged = 1.0 + (3.0 - planet.gravity) * 0.15
    Z = (
        0.25 * rugged * np.sin(0.55 * X) * np.cos(0.45 * Y)
        + 0.015 * np.clip(r - 4.0, 0, None) ** 2
    )
    ax.plot_surface(X, Y, Z, color=planet.terrain_color, alpha=0.42, linewidth=0.0, shade=True)


def draw_mars_terrain(ax, span: float = 10.0) -> None:
    """Compatibilidad hacia atrás: terreno tipo cráter Jezero."""
    draw_planet_terrain(ax, get_planet("marte"), span=span)


# ---------------------------------------------------------------------------
# 10. Trayectorias
# ---------------------------------------------------------------------------

def build_srm_trajectory(srm: SRMEngine, total_steps: int = 40) -> np.ndarray:
    """Proyecta la distancia SRM O(1) en una trayectoria espiral planetaria."""
    pts = []
    max_dist = max(srm.distance_at(total_steps), 1.0)
    for t in range(total_steps + 1):
        d_norm = srm.distance_at(t) / max_dist
        angle = 0.28 * t
        radius = 2.2 + 7.0 * d_norm
        pts.append([
            radius * np.cos(angle),
            radius * np.sin(angle),
            0.35 + 0.12 * np.sin(t * 0.6),
        ])
    return np.array(pts)


# ---------------------------------------------------------------------------
# 11. Configuración y estado de la misión (mejoras 10 y 12)
# ---------------------------------------------------------------------------

@dataclass
class MissionConfig:
    """Parámetros de misión configurables por JSON o línea de comandos."""
    origin: str = "tierra"
    destination: str = "marte"
    crew: int = 1
    steps: int = 36
    seed: int = 42
    fuel: float = 100.0

    def to_dict(self) -> dict:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict) -> "MissionConfig":
        known = {f for f in cls.__dataclass_fields__}  # type: ignore[attr-defined]
        return cls(**{k: v for k, v in data.items() if k in known})

    @classmethod
    def from_json(cls, path: str) -> "MissionConfig":
        with open(path, "r", encoding="utf-8") as fh:
            return cls.from_dict(json.load(fh))


@dataclass
class Mission:
    """Estado completo de una excursión interplanetaria."""
    config: MissionConfig
    srm: SRMEngine
    sraim: SRAIMCore
    life: LifeSupport
    phase: MissionPhase = MissionPhase.CRUISE
    t: int = 0
    fuel: float = 100.0
    ship_pos: np.ndarray = field(default_factory=lambda: np.array([0.0, 0.0, 0.1]))
    log: List[str] = field(default_factory=list)
    transfer_delta_v: float = 0.0
    transfer_days: float = 0.0
    comm_delay_s: float = 0.0

    @classmethod
    def create(cls, config: MissionConfig) -> "Mission":
        origin = get_planet(config.origin)
        destination = get_planet(config.destination)
        srm = SRMEngine(v0=100.0, ratios=DEFAULT_ACCELERATIONS)
        delta_v, days = hohmann_transfer(origin.orbit_au, destination.orbit_au)
        return cls(
            config=config,
            srm=srm,
            sraim=SRAIMCore(srm=srm),
            life=LifeSupport(crew=config.crew),
            fuel=config.fuel,
            transfer_delta_v=delta_v,
            transfer_days=days,
            comm_delay_s=comm_delay_seconds(origin, destination),
        )

    @property
    def origin_planet(self) -> Planet:
        return get_planet(self.config.origin)

    @property
    def destination_planet(self) -> Planet:
        return get_planet(self.config.destination)

    def _sync_phase(self) -> None:
        frac = self.t / max(self.config.steps, 1)
        self.phase = phase_for_fraction(frac)

    def _update_ship_position(self) -> None:
        """Posición de la nave según la fase (mejora 2: la nave se desplaza)."""
        frac = self.t / max(self.config.steps, 1)
        if self.phase in (MissionPhase.CRUISE, MissionPhase.ORBIT):
            arc = build_transfer_trajectory(self.origin_planet, self.destination_planet, n=50)
            idx = min(int(frac / 0.35 * 50), 49)
            self.ship_pos = arc[idx]
        elif self.phase == MissionPhase.LAND:
            f = (frac - 0.35) / 0.15
            self.ship_pos = np.array([9.0 * (1.0 - f), 0.0, 3.5 * (1.0 - f) + 0.1])
        elif self.phase == MissionPhase.SURFACE_OPS:
            spiral = build_srm_trajectory(self.srm, total_steps=self.config.steps)
            idx = min(self.t, len(spiral) - 1)
            self.ship_pos = spiral[idx]
        else:  # TAKEOFF
            f = (frac - 0.90) / 0.10
            self.ship_pos = np.array([0.0, 0.0, 0.1 + 4.0 * f])

    def advance(self, rng: np.random.Generator) -> str:
        """Avanza la misión un paso de tiempo y retorna la decisión SRAIM."""
        self.t += 1
        self._sync_phase()

        hazard = None
        if self.phase in (MissionPhase.LAND, MissionPhase.SURFACE_OPS):
            hazard = roll_hazard(self.destination_planet, rng)
            if hazard is not None:
                self.log.append(f"t={self.t:03d} HAZARD {hazard.kind}: {hazard.description}")

        msg = self.sraim.step_inference(self.t, hazard=hazard)

        # Combustible por fase y velocidad instantánea
        v_inst = self.srm.velocity_at(self.t)
        burn = 0.05 * PHASE_FUEL_FACTOR[self.phase] * (1.0 + abs(v_inst) / 500.0)
        self.fuel = float(np.clip(self.fuel - burn, 0.0, 200.0))

        # Soporte vital con factor de fase
        self.life.consume(hours=1.0, factor=PHASE_FUEL_FACTOR[self.phase])

        self._update_ship_position()
        self.log.append(f"t={self.t:03d} [{self.phase.value}] {msg}")
        return msg

    def to_dict(self) -> dict:
        return {
            "config": self.config.to_dict(),
            "phase": self.phase.value,
            "t": self.t,
            "fuel": self.fuel,
            "ship_pos": self.ship_pos.tolist(),
            "life": asdict(self.life),
            "sraim": {
                "energy": self.sraim.energy,
                "regolith": self.sraim.regolith,
                "samples_collected": self.sraim.samples_collected,
                "units": [
                    {
                        "unit_id": u.unit_id,
                        "role": u.role,
                        "position": u.position.tolist(),
                        "samples": u.samples,
                    }
                    for u in self.sraim.units
                ],
                "decision_log": self.sraim.decision_log,
            },
            "log": self.log,
        }

    def save(self, path: str) -> None:
        """Persiste el estado de la misión en JSON (mejora 10)."""
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(self.to_dict(), fh, indent=2, ensure_ascii=False)

    @classmethod
    def load(cls, path: str) -> "Mission":
        """Reanuda una misión desde un JSON guardado con save()."""
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        mission = cls.create(MissionConfig.from_dict(data["config"]))
        mission.phase = MissionPhase(data["phase"])
        mission.t = data["t"]
        mission.fuel = data["fuel"]
        mission.ship_pos = np.array(data["ship_pos"], dtype=float)
        mission.life = LifeSupport(**data["life"])
        sraim_data = data["sraim"]
        mission.sraim.energy = sraim_data["energy"]
        mission.sraim.regolith = sraim_data["regolith"]
        mission.sraim.samples_collected = sraim_data["samples_collected"]
        mission.sraim.units = [
            SRAIMUnit(
                unit_id=u["unit_id"],
                position=np.array(u["position"], dtype=float),
                role=u["role"],
                samples=u.get("samples", 0),
            )
            for u in sraim_data["units"]
        ]
        mission.sraim.decision_log = list(sraim_data["decision_log"])
        mission.log = list(data.get("log", []))
        return mission


# ---------------------------------------------------------------------------
# 12. Renderizado 3D y animación (mejora 2)
# ---------------------------------------------------------------------------

def _draw_ship_tracked(ax, origin: np.ndarray, scale: float = 1.0) -> list:
    """Dibuja la nave y retorna sus artistas para poder moverla después."""
    before = set(ax.collections) | set(ax.lines) | set(ax.texts)
    draw_walle_command_ship(ax, origin, scale)
    after = list(ax.collections) + list(ax.lines) + list(ax.texts)
    return [a for a in after if a not in before]


def render_mission(
    mission: Mission,
    animate: bool = False,
    show: bool = True,
    save_fig: Optional[str] = None,
) -> None:
    dest = mission.destination_planet
    origin = mission.origin_planet

    fig = plt.figure(figsize=(11, 8), facecolor="#0d1117")
    ax = fig.add_subplot(111, projection="3d", facecolor="#0d1117")

    draw_planet_terrain(ax, dest, span=10.5)

    # Arco de transferencia interplanetaria
    if origin.name != dest.name:
        arc = build_transfer_trajectory(origin, dest)
        ax.plot(arc[:, 0], arc[:, 1], arc[:, 2], color="#ffb347", linewidth=1.2,
                linestyle=":", label=f"Transferencia {origin.name} -> {dest.name}")

    # Trayectoria de exploración superficial SRM
    spiral = build_srm_trajectory(mission.srm, total_steps=mission.config.steps)
    ax.plot(spiral[:, 0], spiral[:, 1], spiral[:, 2], color="#2ef2ff", linewidth=1.8,
            linestyle="--", label="Trayectoria SRM O(1)")

    # Nave principal en su posición actual de misión
    ship_artists = _draw_ship_tracked(ax, mission.ship_pos, scale=1.0)

    # Avatares / drones replicados por el sistema SRAIM
    for unit in mission.sraim.units:
        draw_walle_command_ship(ax, origin=unit.position, scale=unit.scale)
        ax.text(
            unit.position[0],
            unit.position[1],
            unit.position[2] + 1.85,
            f"{unit.unit_id}\n{unit.role}",
            color="#58e6ff",
            fontsize=7,
            ha="center",
        )

    delay_min = mission.comm_delay_s / 60.0
    ax.set_title(
        f"WALLY -> {dest.name.upper()} | fase {mission.phase.value} | t={mission.t} | "
        f"combustible={mission.fuel:.0f}% | O2={mission.life.oxygen:.0f}% | "
        f"muestras={mission.sraim.samples_collected} | retardo={delay_min:.0f} min",
        color="#e6edf3",
        fontsize=11,
        pad=14,
    )
    ax.set_xlim(-10.5, 10.5)
    ax.set_ylim(-10.5, 10.5)
    ax.set_zlim(0.0, 7.5)
    ax.set_xlabel("X (m)", color="#8b949e")
    ax.set_ylabel("Y (m)", color="#8b949e")
    ax.set_zlabel("Z (m)", color="#8b949e")
    ax.tick_params(colors="#8b949e")
    ax.view_init(elev=24, azim=-52)
    ax.legend(loc="upper left", facecolor="#161b22", edgecolor="#30363d", labelcolor="#e6edf3")

    if animate:
        # La nave recorre el arco de transferencia y luego la espiral SRM
        path = np.vstack([build_transfer_trajectory(origin, dest, n=30), spiral])

        def update(i: int) -> list:
            for artist in ship_artists:
                artist.remove()
            ship_artists.clear()
            ship_artists.extend(_draw_ship_tracked(ax, path[i], scale=1.0))
            return ship_artists

        ani = FuncAnimation(fig, update, frames=len(path), interval=200, repeat=False)
        fig._wally_animation = ani  # evita recolección de basura

    plt.tight_layout()
    if save_fig:
        fig.savefig(save_fig, dpi=150, facecolor=fig.get_facecolor())
        print(f"[Figura guardada] {save_fig}")
    if show:
        plt.show()
    else:
        plt.close(fig)


# ---------------------------------------------------------------------------
# 13. Punto de entrada CLI
# ---------------------------------------------------------------------------

def main() -> None:
    parser = argparse.ArgumentParser(description="WALLY - misión interplanetaria SRM/SRAIM")
    parser.add_argument("--config", help="JSON con la configuración de la misión")
    parser.add_argument("--load", help="JSON de misión guardada para reanudar")
    parser.add_argument("--planet", dest="destination", help="Planeta destino")
    parser.add_argument("--origin", help="Planeta de origen")
    parser.add_argument("--crew", type=int, help="Tripulantes")
    parser.add_argument("--steps", type=int, help="Pasos de simulación")
    parser.add_argument("--seed", type=int, help="Semilla aleatoria")
    parser.add_argument("--save", help="JSON donde guardar el estado de la misión")
    parser.add_argument("--save-fig", help="PNG donde guardar la figura 3D")
    parser.add_argument("--animate", action="store_true", help="Animar el viaje de la nave")
    parser.add_argument("--no-show", action="store_true", help="No abrir ventana (headless)")
    args = parser.parse_args()

    # Verificación analítica O(1) en t = 260 h (referencia del libro: V=410, Sp=71955)
    srm_check = SRMEngine(v0=100.0, ratios=DEFAULT_ACCELERATIONS)
    t_ref = 260
    print(
        f"[SRM Verificación] t={t_ref}h | y={srm_check.decompose(t_ref)[0]}, "
        f"x={srm_check.decompose(t_ref)[1]} | V_inst={srm_check.velocity_at(t_ref):.1f} km/h | "
        f"Sp={srm_check.distance_at(t_ref):.1f} km"
    )
    print(f"[SRM Homólogo] a_7 TH a_22 (K={srm_check.K}): {srm_check.are_homologous(7, 22)}")

    if args.load:
        mission = Mission.load(args.load)
        print(f"[Misión reanidada] {args.load} en t={mission.t}, fase={mission.phase.value}")
    else:
        if args.config:
            config = MissionConfig.from_json(args.config)
        else:
            config = MissionConfig()
        # Overrides por CLI
        for key in ("destination", "origin", "crew", "steps", "seed"):
            value = getattr(args, key, None)
            if value is not None:
                setattr(config, key, value)
        # Validar planetas antes de simular
        get_planet(config.origin)
        get_planet(config.destination)
        mission = Mission.create(config)

    dest = mission.destination_planet
    print(
        f"\n[Misión] {mission.config.origin} -> {dest.name} | fase inicial={mission.phase.value} | "
        f"transferencia: dv={mission.transfer_delta_v:.2f} km/s, {mission.transfer_days:.0f} días | "
        f"retardo COM={mission.comm_delay_s:.0f} s"
    )
    print(f"[Aterrizaje] delta-v de descenso en {dest.name}: {landing_delta_v(dest):.2f} km/s "
          f"(gravedad {dest.gravity} m/s^2)")

    print("\n[SRAIM Telemetría]")
    rng = np.random.default_rng(mission.config.seed)
    last_phase = mission.phase
    for _ in range(mission.config.steps):
        prev_t = mission.t
        msg = mission.advance(rng)
        if mission.phase != last_phase:
            print(f"  [FASE] {last_phase.value} -> {mission.phase.value} (t={mission.t})")
            last_phase = mission.phase
        if "REPLICATE" in msg or "HAZARD" in msg or "SHELTER" in msg or mission.t % 9 == 0:
            print(" ", msg)
        if mission.t == prev_t:
            break

    print(
        f"\n[Estado final] t={mission.t} | fase={mission.phase.value} | combustible={mission.fuel:.1f} | "
        f"O2={mission.life.oxygen:.1f} | agua={mission.life.water:.1f} | "
        f"alimento={mission.life.food:.1f} | muestras={mission.sraim.samples_collected} | "
        f"drones={len(mission.sraim.units)}"
    )
    if not mission.life.is_nominal:
        print("  [ALERTA] Soporte vital no nominal: reabastecer en el destino.")
        print(f"  [Reabastecimiento] {dest.name}: {mission.life.resupply(dest)}")

    if args.save:
        mission.save(args.save)
        print(f"[Misión guardada] {args.save}")

    if not args.no_show or args.save_fig:
        render_mission(
            mission,
            animate=args.animate,
            show=not args.no_show,
            save_fig=args.save_fig,
        )


if __name__ == "__main__":
    main()
