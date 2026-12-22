<div align="center">

# WALL-E Lab 3D

### Un laboratorio robótico para explorar mundos que están fuera de este mundo.

Simula una misión interplanetaria, conduce a WALL-E por un terreno 3D y controla el rover a distancia desde otra pantalla.

[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)](https://react.dev/)
[![Three.js](https://img.shields.io/badge/Three.js-3D-000000?logo=threedotjs&logoColor=white)](https://threejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Bun](https://img.shields.io/badge/Bun-runtime-000000?logo=bun&logoColor=white)](https://bun.sh/)

<br />

![Ilustración de WALL-E explorando un paisaje planetario junto a una nave y telemetría de misión](docs/wally-mission.svg)

</div>

## Explora la misión

WALL-E es un simulador interactivo en el navegador: una nave llega a distintos destinos, despliega un rover y convierte la exploración en una experiencia visual y práctica. Observa el entorno en 3D, conduce, recoge muestras y sigue el estado de la misión en tiempo real.

## Lo que puedes hacer

- **Explorar en 3D:** recorre paisajes planetarios con terreno, obstáculos, nave, rover y drones.
- **Pilotar a WALL-E:** conduce con las flechas o `WASD`; usa la cámara y la vista de los ojos del rover para orientarte.
- **Planificar misiones:** configura origen, destino y duración, y avanza la misión paso a paso o en reproducción continua.
- **Experimentar en el laboratorio:** inspecciona telemetría, SLAM, LiDAR, condiciones meteorológicas, comunicaciones y sistemas del rover.
- **Probar escenarios:** cambia el clima, recoge muestras, gestiona recursos y explora retos de comunicación con latencia y pérdida de señal.
- **Operar a distancia:** comparte una sala y controla el simulador desde otro dispositivo, con actualizaciones en vivo por WebSocket.
- **Guardar y analizar:** importa o exporta misiones y datos HIL, descarga telemetría científica en CSV y captura imágenes del mundo 3D.

### Destinos disponibles

Mercurio · Luna · Venus · Tierra · Marte · Europa · Titán

## Primeros pasos

Necesitas [Bun](https://bun.sh/) instalado.

```bash
git clone https://github.com/AngelTroncoso/wally.git
cd wally
bun install
bun run dev
```

Abre [http://localhost:3000](http://localhost:3000) para iniciar el simulador. El servidor de desarrollo también gestiona la conexión WebSocket que usa el control remoto.

Para comprobar la versión de producción:

```bash
bun run build
bun run start
```

### Control remoto

Con el simulador abierto, visita `http://localhost:3000/?remote` en otra pestaña o dispositivo que pueda acceder al servidor. Ambos controles se conectan a la misma sala (`wally-lab` por defecto); también puedes elegir otra sala con `?room=nombre`.

El acceso remoto necesita que el dispositivo pueda conectarse al servidor donde se ejecuta WALL-E. En una red local, usa la dirección IP de ese equipo en lugar de `localhost`.

## Tecnologías

- **Interfaz:** React y TypeScript
- **Gráficos 3D:** Three.js
- **Servidor y comunicación en vivo:** Express y WebSocket
- **Desarrollo y dependencias:** Vite y Bun

## Estructura del proyecto

```text
src/
├── components/       # Mundo 3D y panel de control remoto
├── engine/           # Física, misiones, astrodinámica y simulación
├── hooks/            # Comunicación WebSocket
├── App.tsx           # Interfaz principal del laboratorio
└── index.css
server.ts             # Servidor web y salas de control remoto
```

## Contribuir

Las ideas, reportes de errores y mejoras son bienvenidos. Abre un *issue* para conversar sobre un cambio o envía un *pull request* con una descripción clara de lo que aporta.

<div align="center">

**WALL-E Lab 3D — explora, experimenta y vuelve a intentarlo.**

</div>
