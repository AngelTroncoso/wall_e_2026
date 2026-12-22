# wally

Nave de comando espacial tipo WALL-E en 3D con motor cinemático **SRM**
(Series Infinitas con Múltiples Ratios, cálculos O(1)) y controlador
inferencial autorreplicante **SRAIM**. Prototipo de misiones de exploración
interplanetaria simuladas y renderizadas en 3D con matplotlib.

## Mejoras incluidas

1. **Catálogo de destinos**: 7 cuerpos (Mercurio, Luna, Venus, Tierra, Marte,
   Europa, Titan) con gravedad, radio, órbita, recursos y peligros.
2. **Movimiento real de la nave**: posición según la fase de misión y
   animación opcional del viaje (`--animate`).
3. **Transferencias interplanetarias**: delta-v y tiempo de vuelo con
   transferencias de Hohmann entre órbitas.
4. **Fases de misión**: `CRUISE -> ORBIT -> LAND -> SURFACE_OPS -> TAKEOFF`.
5. **Gravedad y aterrizaje**: delta-v de descenso desde órbita baja por cuerpo.
6. **Soporte vital**: oxígeno, agua y alimento con consumo por tripulante y
   reabastecimiento según los recursos del planeta (hielo, regolito).
7. **Roles de drones SRAIM**: `RELAY_DRONE`, `SAMPLER`, `SURVEYOR`, `REPAIR`,
   asignados cíclicamente al replicarse.
8. **Peligros ambientales**: tormentas de polvo y erupciones de radiación
   aleatorias según el perfil del planeta; obligan a refugiarse.
9. **Retardo de comunicación**: latencia de telemetría según la separación
   orbital (499 s por UA).
10. **Persistencia de misiones**: guardar y reanudar el estado completo en JSON.
11. **Tests del motor SRM**: `velocity_at` y `distance_at` O(1) verificados
    contra simulación ingenua paso a paso, más tests de toda la lógica nueva.
12. **Configuración por CLI/JSON**: planeta, tripulación, pasos y semilla sin
    editar código.

## Requisitos

- Python 3.10+
- `pip install numpy matplotlib`

## Uso

```bash
# Misión por defecto: Tierra -> Marte, con ventana 3D
python wally.py

# Destino y duración personalizados
python wally.py --planet marte --steps 60 --crew 2

# Configuración desde JSON
python wally.py --config mision.json

# Guardar estado y figura, sin ventana
python wally.py --planet europa --steps 40 --no-show \
    --save estado.json --save-fig salida.png

# Reanudar una misión guardada
python wally.py --load estado.json --save estado_nuevo.json

# Animar el recorrido de la nave
python wally.py --animate
```

Ejemplo de `mision.json`:

```json
{
  "origin": "tierra",
  "destination": "marte",
  "crew": 2,
  "steps": 60,
  "seed": 42,
  "fuel": 100.0
}
```

Planetas disponibles: `mercurio`, `luna`, `venus`, `tierra`, `marte`,
`europa`, `titan`.

## Tests

```bash
python -m unittest test_wally -v
```

## Estructura

- `wally.py`: motor SRM, SRAIM, astrodinámica, misión, render 3D y CLI.
- `test_wally.py`: batería de tests (unittest).
