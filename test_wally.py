"""Tests del prototipo WALLY: motor SRM, astrodinámica y lógica de misión."""

import os
import tempfile
import unittest
from dataclasses import replace

import numpy as np

import wally


class TestSRMEngine(unittest.TestCase):
    """Verificación del motor O(1) contra simulación ingenua paso a paso."""

    def setUp(self) -> None:
        self.srm = wally.SRMEngine(v0=100.0, ratios=wally.DEFAULT_ACCELERATIONS)

    def naive(self, steps: int) -> tuple:
        """Simula de forma ingenua:_returns (velocidad, distancia) tras `steps`."""
        v = self.srm.v0
        s = 0.0
        for t in range(steps):
            a = self.srm.ratios[t % self.srm.K]
            s += v + 0.5 * a
            v += a
        return v, s

    def test_velocity_o1_matches_naive(self) -> None:
        for t in (0, 1, 8, 9, 10, 26, 260, 1000):
            v_naive, _ = self.naive(t)
            self.assertAlmostEqual(self.srm.velocity_at(t), v_naive, places=9)

    def test_distance_o1_matches_naive(self) -> None:
        for t in (0, 1, 8, 9, 10, 26, 260, 1000):
            _, s_naive = self.naive(t)
            self.assertAlmostEqual(self.srm.distance_at(t), s_naive, places=6)

    def test_book_reference_t260(self) -> None:
        self.assertAlmostEqual(self.srm.velocity_at(260), 410.0, delta=0.01)
        self.assertAlmostEqual(self.srm.distance_at(260), 71955.0, delta=0.01)

    def test_decompose(self) -> None:
        self.assertEqual(self.srm.decompose(0), (0, 0))
        self.assertEqual(self.srm.decompose(260), (28, 8))
        with self.assertRaises(ValueError):
            self.srm.decompose(-1)

    def test_are_homologous(self) -> None:
        self.assertTrue(self.srm.are_homologous(7, 16))   # |7-16| = 9 = K
        self.assertTrue(self.srm.are_homologous(7, 25))   # |7-25| = 18 = 2K
        self.assertFalse(self.srm.are_homologous(7, 22))  # |7-22| = 15 no es múltiplo de 9


class TestPlanets(unittest.TestCase):
    def test_catalog_integrity(self) -> None:
        for planet in wally.PLANETS.values():
            self.assertGreater(planet.gravity, 0)
            self.assertGreater(planet.radius_km, 0)
            self.assertGreater(planet.orbit_au, 0)

    def test_mars_params(self) -> None:
        mars = wally.get_planet("marte")
        self.assertAlmostEqual(mars.gravity, 3.71)
        self.assertAlmostEqual(mars.orbit_au, 1.524)

    def test_get_planet_case_insensitive_and_unknown(self) -> None:
        self.assertEqual(wally.get_planet(" MARTE ").name, "marte")
        with self.assertRaises(KeyError):
            wally.get_planet("pluto")


class TestAstrodynamics(unittest.TestCase):
    def test_hohmann_earth_mars(self) -> None:
        dv, days = wally.hohmann_transfer(1.0, 1.524)
        self.assertAlmostEqual(dv, 5.6, delta=0.2)      # valor clássico Tierra-Marte
        self.assertAlmostEqual(days, 259.0, delta=5.0)  # ~8.5 meses

    def test_hohmann_invalid_radius(self) -> None:
        with self.assertRaises(ValueError):
            wally.hohmann_transfer(0.0, 1.0)

    def test_orbital_velocity_mars(self) -> None:
        mars = wally.get_planet("marte")
        self.assertAlmostEqual(wally.orbital_velocity(mars), 3.55, delta=0.05)
        self.assertAlmostEqual(wally.landing_delta_v(mars), 3.55, delta=0.05)

    def test_comm_delay(self) -> None:
        tierra = wally.get_planet("tierra")
        mercurio = wally.get_planet("mercurio")
        self.assertAlmostEqual(
            wally.comm_delay_seconds(tierra, mercurio),
            abs(1.0 - 0.387) * wally.LIGHT_SECONDS_PER_AU,
        )
        self.assertEqual(wally.comm_delay_seconds(tierra, replace(tierra)), 0.0)


class TestLifeSupport(unittest.TestCase):
    def test_consume_depletes(self) -> None:
        life = wally.LifeSupport(crew=2)
        life.consume(hours=10.0)
        self.assertLess(life.oxygen, 100.0)
        self.assertLess(life.water, 100.0)
        self.assertLess(life.food, 100.0)

    def test_consume_never_negative(self) -> None:
        life = wally.LifeSupport(crew=5)
        life.consume(hours=10000.0)
        self.assertEqual(life.oxygen, 0.0)
        self.assertEqual(life.water, 0.0)
        self.assertEqual(life.food, 0.0)
        self.assertFalse(life.is_nominal)

    def test_resupply_ice_planet(self) -> None:
        life = wally.LifeSupport(oxygen=10.0, water=10.0, food=10.0)
        msg = life.resupply(wally.get_planet("marte"))  # marte tiene hielo y regolito rico
        self.assertEqual(life.water, 100.0)
        self.assertEqual(life.food, 100.0)
        self.assertGreater(life.oxygen, 10.0)
        self.assertIn("hielo", msg)

    def test_resupply_barren_planet(self) -> None:
        life = wally.LifeSupport(oxygen=10.0, water=10.0, food=10.0)
        venus = replace(wally.get_planet("venus"), ice=False, regolith_richness=0.3)
        msg = life.resupply(venus)
        self.assertEqual(life.water, 10.0)
        self.assertIn("sin recursos", msg)


class TestHazards(unittest.TestCase):
    def test_hazard_roll_respects_profile(self) -> None:
        calm = replace(wally.get_planet("marte"), storm=0.0, radiation=0.0)
        rng = np.random.default_rng(0)
        for _ in range(100):
            self.assertIsNone(wally.roll_hazard(calm, rng))

    def test_hazard_roll_extreme_profile(self) -> None:
        wild = replace(wally.get_planet("marte"), storm=1.0, radiation=1.0)
        rng = np.random.default_rng(0)
        hazards = [wally.roll_hazard(wild, rng) for _ in range(200)]
        self.assertTrue(any(h is not None for h in hazards))
        for h in hazards:
            if h is not None:
                self.assertGreaterEqual(h.severity, 0.0)
                self.assertLessEqual(h.severity, 1.0)


class TestSRAIMRoles(unittest.TestCase):
    def test_replication_assigns_roles(self) -> None:
        srm = wally.SRMEngine(v0=100.0, ratios=wally.DEFAULT_ACCELERATIONS)
        core = wally.SRAIMCore(srm=srm, energy=150.0, regolith=200.0)
        core.step_inference(0)  # x == 0 -> replicación
        self.assertEqual(len(core.units), 1)
        self.assertEqual(core.units[0].role, wally.DRONE_ROLES[0])
        core.energy = 150.0
        core.regolith = 200.0
        core.step_inference(srm.K)  # t = K -> x == 0 de nuevo
        self.assertEqual(len(core.units), 2)
        self.assertEqual(core.units[1].role, wally.DRONE_ROLES[1])

    def test_sampler_collects_samples(self) -> None:
        srm = wally.SRMEngine(v0=100.0, ratios=wally.DEFAULT_ACCELERATIONS)
        core = wally.SRAIMCore(srm=srm)
        core.units.append(
            wally.SRAIMUnit(unit_id="SRAIM-AV-01", position=np.array([1.0, 0.0, 0.85]),
                            role="SAMPLER")
        )
        core.step_inference(1)
        self.assertEqual(core.samples_collected, 1)

    def test_hazard_drains_energy_and_shelters(self) -> None:
        srm = wally.SRMEngine(v0=100.0, ratios=wally.DEFAULT_ACCELERATIONS)
        core = wally.SRAIMCore(srm=srm, energy=70.0, regolith=65.0)
        hazard = wally.Hazard(kind="DUST_STORM", severity=0.9, description="test")
        msg = core.step_inference(1, hazard=hazard)
        self.assertIn("SHELTER", msg)


class TestMissionPhases(unittest.TestCase):
    def test_phase_for_fraction(self) -> None:
        self.assertEqual(wally.phase_for_fraction(0.0), wally.MissionPhase.CRUISE)
        self.assertEqual(wally.phase_for_fraction(0.25), wally.MissionPhase.ORBIT)
        self.assertEqual(wally.phase_for_fraction(0.40), wally.MissionPhase.LAND)
        self.assertEqual(wally.phase_for_fraction(0.60), wally.MissionPhase.SURFACE_OPS)
        self.assertEqual(wally.phase_for_fraction(0.95), wally.MissionPhase.TAKEOFF)

    def test_fuel_factor_order(self) -> None:
        self.assertGreater(
            wally.PHASE_FUEL_FACTOR[wally.MissionPhase.TAKEOFF],
            wally.PHASE_FUEL_FACTOR[wally.MissionPhase.CRUISE],
        )


class TestMission(unittest.TestCase):
    def make_mission(self, steps: int = 36) -> wally.Mission:
        config = wally.MissionConfig(destination="marte", steps=steps, seed=7)
        return wally.Mission.create(config)

    def test_create_computes_transfer_and_delay(self) -> None:
        mission = self.make_mission()
        self.assertGreater(mission.transfer_delta_v, 0.0)
        self.assertGreater(mission.transfer_days, 0.0)
        self.assertAlmostEqual(mission.comm_delay_s, 0.524 * 499.0)

    def test_advance_consumes_resources_and_moves_ship(self) -> None:
        mission = self.make_mission()
        rng = np.random.default_rng(7)
        start = mission.ship_pos.copy()
        fuel0 = mission.fuel
        for _ in range(5):
            mission.advance(rng)
        self.assertEqual(mission.t, 5)
        self.assertLess(mission.fuel, fuel0)
        self.assertLess(mission.life.oxygen, 100.0)
        self.assertFalse(np.allclose(mission.ship_pos, start))
        self.assertEqual(len(mission.log), 5)

    def test_phase_progresses(self) -> None:
        mission = self.make_mission(steps=100)
        mission.t = 50
        mission._sync_phase()
        self.assertEqual(mission.phase, wally.MissionPhase.SURFACE_OPS)
        mission.t = 95
        mission._sync_phase()
        self.assertEqual(mission.phase, wally.MissionPhase.TAKEOFF)

    def test_persistence_roundtrip(self) -> None:
        mission = self.make_mission()
        rng = np.random.default_rng(7)
        for _ in range(12):
            mission.advance(rng)
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "mission.json")
            mission.save(path)
            loaded = wally.Mission.load(path)
        self.assertEqual(loaded.t, mission.t)
        self.assertEqual(loaded.phase, mission.phase)
        self.assertAlmostEqual(loaded.fuel, mission.fuel)
        self.assertEqual(loaded.config.to_dict(), mission.config.to_dict())
        self.assertEqual(loaded.sraim.decision_log, mission.sraim.decision_log)
        self.assertEqual(len(loaded.sraim.units), len(mission.sraim.units))
        self.assertEqual(loaded.log, mission.log)
        self.assertTrue(np.allclose(loaded.ship_pos, mission.ship_pos))

    def test_config_from_dict_filters_unknown(self) -> None:
        config = wally.MissionConfig.from_dict({"destination": "luna", "unknown": 123})
        self.assertEqual(config.destination, "luna")
        self.assertFalse(hasattr(config, "unknown"))


if __name__ == "__main__":
    unittest.main()
