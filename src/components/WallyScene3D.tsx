import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  CapturedPhoto,
  Mission,
  MissionPhase,
  Planet,
  SHIP_HABITAT_BOUNDS,
  SurfaceFeature,
  Vec3,
  buildSrmTrajectory,
  buildTransferTrajectory,
  getPlanetAtmosphere,
  terrainHeightAt,
} from '../engine/wallyEngine';

export type CameraPreset = 'orbital' | 'slam_top' | 'follow_ship' | 'eye_cam' | 'drone_cam';

export interface SceneLayers {
  showSlam: boolean;
  showObstacles: boolean;
  showMeshLinks: boolean;
  showLidarSweep: boolean;
  showForceVectors: boolean;
  showRfHeatmap: boolean;
}

interface WallyScene3DProps {
  mission: Mission;
  shipOverridePos?: Vec3 | null;
  layers: SceneLayers;
  cameraPreset: CameraPreset;
  cameraPresetTrigger: number;
  onCapturePhotoRef?: (captureFn: (caption?: string) => CapturedPhoto | null) => void;
  onExportViewportRef?: (exportFn: () => void) => void;
}

// Module-scope reusable math helpers (Zero-GC render loop)
const _targetShipPos = new THREE.Vector3();
const _targetCamPos = new THREE.Vector3();
const _targetCtrl = new THREE.Vector3();
const _baseSkyColor = new THREE.Color();
const _targetSkyColor = new THREE.Color();
const _sandSkyColor = new THREE.Color('#3b2110');
const _rainSkyColor = new THREE.Color('#0c1726');
const _radSkyColor = new THREE.Color('#220b18');
const _windSkyColor = new THREE.Color('#131b26');
const _nightSkyColor = new THREE.Color('#03050a');
const _zUpVec = new THREE.Vector3(0, 0, 1);
const _forceDir = new THREE.Vector3();
const _forceEuler = new THREE.Euler();
const _forceQuat = new THREE.Quaternion();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function createProceduralRegolithTexture(baseColorHex: string, maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = baseColorHex;
    ctx.fillRect(0, 0, 256, 256);

    // Deterministic fine regolith speckles and wind ripples
    let s = 1337;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };

    for (let y = 0; y < 256; y += 6) {
      ctx.fillStyle = y % 12 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.045)';
      ctx.fillRect(0, y, 256, 2);
    }

    for (let i = 0; i < 2400; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      const sz = 1 + rand() * 2.2;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.14)';
      ctx.fillRect(x, y, sz, sz);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(24, 24);
  tex.anisotropy = Math.min(8, maxAnisotropy);
  return tex;
}

function createAngelSpaceInsigniaTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Aerospace hull background panel with subtle rivet border
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(0, 0, 1024, 384);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 10;
    ctx.strokeRect(12, 12, 1000, 360);

    // Top & bottom NASA vermilion / cobalt trim stripes
    ctx.fillStyle = '#0b3d91';
    ctx.fillRect(22, 22, 980, 16);
    ctx.fillStyle = '#fc3d21';
    ctx.fillRect(22, 346, 980, 16);

    // Circular NASA-style "AngelSpace" meatball emblem on the left
    const cx = 205;
    const cy = 192;
    const r = 118;
    const grad = ctx.createRadialGradient(cx - 32, cy - 36, 14, cx, cy, r);
    grad.addColorStop(0, '#185bd1');
    grad.addColorStop(0.65, '#0b3d91');
    grad.addColorStop(1, '#061d4a');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 5;
    ctx.stroke();

    // Starfield dots inside emblem
    ctx.fillStyle = '#ffffff';
    for (const [sx, sy, sr] of [
      [-52, -48, 3.2],
      [-28, -74, 2.6],
      [34, -70, 3.5],
      [62, -42, 2.8],
      [-64, 46, 2.6],
      [48, 56, 3.4],
      [12, 78, 2.5],
    ]) {
      ctx.beginPath();
      ctx.arc(cx + sx, cy + sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }

    // White tilted orbital ring
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.42);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 6.5;
    ctx.beginPath();
    ctx.ellipse(0, 0, 138, 46, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Red aerodynamic Angel-Wing chevron
    ctx.fillStyle = '#fc3d21';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx - 88, cy + 46);
    ctx.bezierCurveTo(cx - 50, cy - 6, cx - 4, cy - 52, cx + 82, cy - 82);
    ctx.bezierCurveTo(cx + 34, cy - 42, cx + 10, cy - 12, cx - 6, cy + 16);
    ctx.lineTo(cx + 42, cy + 40);
    ctx.bezierCurveTo(cx + 4, cy + 16, cx - 34, cy + 24, cx - 88, cy + 46);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // "ANGELSPACE" bold emblem text inside circle
    ctx.font = '800 32px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = '#061d4a';
    ctx.lineWidth = 6;
    ctx.strokeText('ANGELSPACE', cx, cy + 4);
    ctx.fillStyle = '#ffffff';
    ctx.fillText('ANGELSPACE', cx, cy + 4);

    // Aerospace stencil typography on right side of plaque
    ctx.textAlign = 'left';
    ctx.fillStyle = '#0b3d91';
    ctx.font = '800 72px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText('ANGELSPACE', 370, 145);

    ctx.fillStyle = '#fc3d21';
    ctx.fillRect(370, 188, 596, 8);

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 40px "JetBrains Mono", monospace';
    ctx.fillText('CABINA WALL-E · BAY 01', 370, 242);

    ctx.fillStyle = '#475569';
    ctx.font = '600 24px "JetBrains Mono", monospace';
    ctx.fillText('AEROSPACE EXPLORATION HABITAT', 370, 294);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createWalleFrontBodyTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Weathered mustard-ochre yellow compactor door
    const grad = ctx.createLinearGradient(0, 0, 0, 384);
    grad.addColorStop(0, '#efa828');
    grad.addColorStop(0.55, '#dc8f1c');
    grad.addColorStop(1, '#b66914');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 384);

    // Subtle weathered rust & dust speckles
    let s = 4201;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let i = 0; i < 950; i++) {
      const x = rand() * 512;
      const y = rand() * 384;
      const r = 1 + rand() * 4.5;
      ctx.fillStyle = rand() > 0.45 ? 'rgba(92, 46, 14, 0.14)' : 'rgba(255, 224, 150, 0.12)';
      ctx.fillRect(x, y, r, r);
    }

    // Recessed mechanical door seams & rivets
    ctx.strokeStyle = 'rgba(68, 34, 10, 0.65)';
    ctx.lineWidth = 6;
    ctx.strokeRect(18, 16, 476, 352);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(18, 92);
    ctx.lineTo(494, 92);
    ctx.stroke();

    // Vertical hydraulic ribs
    ctx.fillStyle = 'rgba(100, 52, 16, 0.32)';
    for (const rx of [68, 140, 372, 444]) {
      ctx.fillRect(rx, 105, 14, 145);
    }

    // Corner rust grime patches
    ctx.fillStyle = 'rgba(92, 42, 14, 0.25)';
    ctx.beginPath();
    ctx.arc(256, 185, 58, 0, Math.PI * 2);
    ctx.fill();

    // Iconic "WALL · E" stencil across lower-front door (matches reference image)
    ctx.fillStyle = '#18181b';
    ctx.font = '900 74px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText('WALL', 92, 304);

    // Subtle divider dot
    ctx.fillStyle = '#27272a';
    ctx.beginPath();
    ctx.arc(312, 304, 6, 0, Math.PI * 2);
    ctx.fill();

    // Red circle badge with crisp white "E"
    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    ctx.arc(366, 302, 40, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '900 54px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('E', 366, 305);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createWalleChestConsoleTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Dark brushed gunmetal steel panel
    ctx.fillStyle = '#262d36';
    ctx.fillRect(0, 0, 512, 192);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, 496, 176);

    // Left recessed solar charge meter display
    ctx.fillStyle = '#0b1016';
    ctx.fillRect(28, 28, 185, 136);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 4;
    ctx.strokeRect(28, 28, 185, 136);
    // Solar charge bars (amber/lime bars like movie chest)
    const barColors = ['#fde047', '#bef264', '#a3e635', '#84cc16', '#22c55e'];
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = barColors[i];
      ctx.fillRect(46, 134 - i * 22, 92, 15);
    }
    // Sun icon accent
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.arc(174, 64, 15, 0, Math.PI * 2);
    ctx.fill();

    // Center metallic divider & grill vents
    ctx.fillStyle = '#334155';
    ctx.fillRect(228, 28, 118, 136);
    ctx.fillStyle = '#0f172a';
    for (let vy = 44; vy <= 144; vy += 20) {
      ctx.fillRect(244, vy, 86, 10);
    }

    // Right status indicator box with glowing red record/power dot
    ctx.fillStyle = '#111827';
    ctx.fillRect(362, 28, 122, 136);
    ctx.strokeStyle = '#64748b';
    ctx.strokeRect(362, 28, 122, 136);
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(423, 76, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#22d3ee';
    ctx.fillRect(386, 122, 74, 18);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createTeardropEyeHousingGeometry(scale: number, side: number): THREE.ExtrudeGeometry {
  // Rounded trapezoid / teardrop WALL-E binocular eye silhouette in XZ plane
  // Inner edge (-side) is fuller & taller; outer edge (+side) slopes downward gently
  const s = scale;
  const shape = new THREE.Shape();
  const ix = -side * 0.40 * s;
  const ox = side * 0.48 * s;
  const topIn = 0.36 * s;
  const topOut = 0.25 * s;
  const botIn = -0.32 * s;
  const botOut = -0.30 * s;

  if (side > 0) {
    shape.moveTo(ix + 0.14 * s, topIn);
    shape.quadraticCurveTo(0, 0.37 * s, ox - 0.16 * s, topOut);
    shape.quadraticCurveTo(ox + 0.04 * s, topOut - 0.04 * s, ox + 0.02 * s, 0);
    shape.quadraticCurveTo(ox, botOut, ox - 0.18 * s, botOut);
    shape.quadraticCurveTo(0, -0.36 * s, ix + 0.14 * s, botIn);
    shape.quadraticCurveTo(ix - 0.05 * s, botIn, ix - 0.04 * s, 0.02 * s);
    shape.quadraticCurveTo(ix - 0.04 * s, topIn, ix + 0.14 * s, topIn);
  } else {
    shape.moveTo(ix - 0.14 * s, topIn);
    shape.quadraticCurveTo(0, 0.37 * s, ox + 0.16 * s, topOut);
    shape.quadraticCurveTo(ox - 0.04 * s, topOut - 0.04 * s, ox - 0.02 * s, 0);
    shape.quadraticCurveTo(ox, botOut, ox + 0.18 * s, botOut);
    shape.quadraticCurveTo(0, -0.36 * s, ix - 0.14 * s, botIn);
    shape.quadraticCurveTo(ix + 0.05 * s, botIn, ix + 0.04 * s, 0.02 * s);
    shape.quadraticCurveTo(ix + 0.04 * s, topIn, ix - 0.14 * s, topIn);
  }

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth: 0.72 * s,
    bevelEnabled: true,
    bevelThickness: 0.06 * s,
    bevelSize: 0.05 * s,
    bevelSegments: 3,
    curveSegments: 16,
  });
  // Center along depth then rotate X +90deg so shape lies in X-Z face and depth runs along -Y/+Y
  extrude.translate(0, 0, -0.36 * s);
  extrude.rotateX(Math.PI / 2);
  return extrude;
}

function createTriangularTrackGeometry(scale: number): THREE.ExtrudeGeometry {
  // Triangular caterpillar tread silhouette in (Y, Z): taller forward sprocket (-Y), tapering low toward rear (+Y)
  const s = scale;
  const shape = new THREE.Shape();
  // 2D shape x -> world Y (-1.35 front to +1.35 rear), y -> world Z (0 ground to 1.25 front top)
  shape.moveTo(-1.05 * s, 0.04 * s);
  shape.lineTo(1.05 * s, 0.04 * s);
  shape.quadraticCurveTo(1.38 * s, 0.06 * s, 1.32 * s, 0.44 * s);
  shape.lineTo(0.86 * s, 0.72 * s);
  shape.lineTo(-0.56 * s, 1.24 * s);
  shape.quadraticCurveTo(-1.12 * s, 1.26 * s, -1.28 * s, 0.72 * s);
  shape.quadraticCurveTo(-1.38 * s, 0.08 * s, -1.05 * s, 0.04 * s);

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth: 0.64 * s,
    bevelEnabled: true,
    bevelThickness: 0.04 * s,
    bevelSize: 0.04 * s,
    bevelSegments: 2,
    curveSegments: 12,
  });
  // Center depth along Z then rotate to align: local X -> world Y, local Y -> world Z, local Z -> world X
  extrude.translate(0, 0, -0.32 * s);
  const m = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(1, 0, 0)
  );
  extrude.applyMatrix4(m);
  return extrude;
}

function addBox(
  parent: THREE.Object3D,
  center: Vec3,
  size: Vec3,
  color: string,
  options: {
    emissive?: string;
    emissiveIntensity?: number;
    opacity?: number;
    roughness?: number;
    metalness?: number;
  } = {}
): THREE.Mesh {
  const geom = new THREE.BoxGeometry(size[0], size[1], size[2]);
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness: options.roughness ?? 0.45,
    metalness: options.metalness ?? 0.3,
    emissive: options.emissive ? new THREE.Color(options.emissive) : new THREE.Color(0x000000),
    emissiveIntensity: options.emissiveIntensity ?? 0,
    transparent: options.opacity !== undefined && options.opacity < 1,
    opacity: options.opacity ?? 1,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.set(center[0], center[1], center[2]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);

  const edges = new THREE.EdgesGeometry(geom);
  const line = new THREE.LineSegments(
    edges,
    new THREE.LineBasicMaterial({ color: '#0f172a', transparent: true, opacity: 0.45 })
  );
  line.position.copy(mesh.position);
  parent.add(line);
  return mesh;
}

function addCylinder(
  parent: THREE.Object3D,
  center: Vec3,
  radius: number,
  length: number,
  axis: 'x' | 'y' | 'z',
  color: string,
  emissive?: string,
  metalness = 0.55
): THREE.Mesh {
  const geom = new THREE.CylinderGeometry(radius, radius, length, 24);
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.28,
    metalness,
    emissive: emissive ? new THREE.Color(emissive) : new THREE.Color(0x000000),
    emissiveIntensity: emissive ? 0.7 : 0,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.set(center[0], center[1], center[2]);
  if (axis === 'x') {
    mesh.rotation.z = Math.PI / 2;
  } else if (axis === 'z') {
    mesh.rotation.x = Math.PI / 2;
  }
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

interface ExpressiveEyePivot {
  side: number;
  pivot: THREE.Group;
  eyelid: THREE.Group;
  pupil: THREE.Group;
  irisMat: THREE.MeshStandardMaterial;
}

interface ArticulatedWalleRig {
  group: THREE.Group;
  scanRing: THREE.Mesh | null;
  wheelPivots: THREE.Group[];
  shoulderPivots: THREE.Group[];
  forearmGroups: THREE.Group[];
  leftClaws: THREE.Group[];
  rightClaws: THREE.Group[];
  solarWingPivots: Array<{ side: number; pivot: THREE.Group }>;
  neckGroup: THREE.Group;
  headGroup: THREE.Group;
  eyePivots: ExpressiveEyePivot[];
  eyeCamera: THREE.PerspectiveCamera | null;
  headLight: THREE.SpotLight | null;
  eyeGlowLight: THREE.PointLight | null;
  eyeLensMats: THREE.MeshStandardMaterial[];
  beaconMat: THREE.MeshStandardMaterial;
}

interface CargoCartRig {
  group: THREE.Group;
  wheelPivots: THREE.Group[];
  tailLightMat: THREE.MeshStandardMaterial;
  rockPool: Array<{
    mesh: THREE.Mesh;
    mat: THREE.MeshStandardMaterial;
  }>;
}

function buildWalleShipGroup(
  scale = 1.0,
  isHero = true,
  aspect = 1.5
): ArticulatedWalleRig {
  const group = new THREE.Group();
  const sc = (x: number, y: number, z: number): Vec3 => [x * scale, y * scale, z * scale];
  const sz = (dx: number, dy: number, dz: number): Vec3 => [dx * scale, dy * scale, dz * scale];

  const wheelPivots: THREE.Group[] = [];
  const shoulderPivots: THREE.Group[] = [];
  const forearmGroups: THREE.Group[] = [];
  const leftClaws: THREE.Group[] = [];
  const rightClaws: THREE.Group[] = [];
  const eyePivots: ExpressiveEyePivot[] = [];

  // Soft contact shadow directly beneath chassis
  if (isHero) {
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 64;
    shadowCanvas.height = 64;
    const sctx = shadowCanvas.getContext('2d');
    if (sctx) {
      const grad = sctx.createRadialGradient(32, 32, 4, 32, 32, 32);
      grad.addColorStop(0, 'rgba(0,0,0,0.58)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      sctx.fillStyle = grad;
      sctx.fillRect(0, 0, 64, 64);
    }
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);
    shadowTex.colorSpace = THREE.SRGBColorSpace;
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(4.6 * scale, 4.6 * scale),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })
    );
    shadowPlane.position.set(0, 0, 0.04);
    group.add(shadowPlane);
  }

  // 1. Iconic Triangular Caterpillar Treads & Rotating Drive Sprockets
  const trackGeom = createTriangularTrackGeometry(scale);
  const trackMat = new THREE.MeshStandardMaterial({
    color: '#1e232b',
    roughness: 0.88,
    metalness: 0.16,
  });
  for (const side of [-1.0, 1.0]) {
    const trackMesh = new THREE.Mesh(trackGeom, trackMat);
    trackMesh.position.set(side * 1.44 * scale, 0, 0);
    trackMesh.castShadow = true;
    trackMesh.receiveShadow = true;
    group.add(trackMesh);

    // Metallic track fender / outer suspension strut
    addBox(group, sc(side * 1.24, -0.1, 0.56), sz(0.18, 1.75, 0.24), '#475569', {
      roughness: 0.45,
      metalness: 0.65,
    });

    // Front large drive sprocket + rear & mid bogie rollers
    const wheelSpecs: Array<[number, number, number]> = [
      [-0.78, 0.68, 0.40],
      [0.05, 0.36, 0.30],
      [0.92, 0.32, 0.32],
    ];
    for (const [wy, wz, wr] of wheelSpecs) {
      const wPivot = new THREE.Group();
      wPivot.position.set(side * 1.44 * scale, wy * scale, wz * scale);
      addCylinder(wPivot, [0, 0, 0], wr * scale, 0.74 * scale, 'x', '#64748b');
      addBox(wPivot, [0, 0, 0], sz(0.78, wr * 0.34, wr * 1.42), '#94a3b8', {
        roughness: 0.32,
        metalness: 0.72,
      });
      group.add(wPivot);
      wheelPivots.push(wPivot);
    }
  }

  // 2. Weathered Ochre-Yellow Compactor Body + WALL·E Front Stencil + Upper Steel Chest Console
  addBox(group, sc(0.0, 0.04, 1.72), sz(2.26, 2.02, 1.82), '#de9422', {
    roughness: 0.48,
    metalness: 0.32,
  });

  // Side horizontal arm-slide rails & weathered corner strips
  for (const side of [-1.0, 1.0]) {
    addBox(group, sc(side * 1.15, 0.0, 1.82), sz(0.08, 1.75, 0.30), '#475569', {
      roughness: 0.4,
      metalness: 0.72,
    });
    addBox(group, sc(side * 1.08, -0.96, 1.72), sz(0.14, 0.14, 1.80), '#9a5814', {
      roughness: 0.65,
      metalness: 0.25,
    });
  }

  // Front weathered yellow door plate with WALL·E logo stencil
  const frontDoorMat = new THREE.MeshStandardMaterial({
    map: isHero ? createWalleFrontBodyTexture() : undefined,
    color: isHero ? '#ffffff' : '#de9422',
    roughness: 0.5,
    metalness: 0.25,
  });
  const frontDoorPlate = new THREE.Mesh(new THREE.PlaneGeometry(2.06 * scale, 1.24 * scale), frontDoorMat);
  frontDoorPlate.position.set(0, -0.985 * scale, 1.45 * scale);
  frontDoorPlate.rotation.set(Math.PI / 2, 0, 0);
  group.add(frontDoorPlate);

  // Upper brushed-steel chest console box with solar LED meter & red button
  addBox(group, sc(0.0, -0.98, 2.34), sz(2.12, 0.24, 0.58), '#2b333d', {
    roughness: 0.34,
    metalness: 0.72,
  });
  if (isHero) {
    const chestTex = createWalleChestConsoleTexture();
    const chestConsoleMat = new THREE.MeshStandardMaterial({
      map: chestTex,
      roughness: 0.32,
      metalness: 0.45,
      emissive: '#ffffff',
      emissiveMap: chestTex,
      emissiveIntensity: 0.28,
    });
    const chestFace = new THREE.Mesh(new THREE.PlaneGeometry(1.98 * scale, 0.50 * scale), chestConsoleMat);
    chestFace.position.set(0, -1.11 * scale, 2.34 * scale);
    chestFace.rotation.set(Math.PI / 2, 0, 0);
    group.add(chestFace);
  }

  // Dorsal top hatch & rear solar pack detail
  addBox(group, sc(0.0, 0.08, 2.66), sz(2.08, 1.88, 0.12), '#525b66', {
    roughness: 0.42,
    metalness: 0.58,
  });

  // 3. Articulated Weathered Gold & Brushed-Steel Arms + Shovel-Finger Grippers
  for (const side of [-1.0, 1.0]) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 1.36 * scale, -0.15 * scale, 1.98 * scale);
    addCylinder(shoulder, [0, 0, 0], 0.22 * scale, 0.38 * scale, 'x', '#475569');
    // Upper arm cylinder in warm weathered ochre-gold (matches reference photo)
    addCylinder(shoulder, [0, -0.44 * scale, 0], 0.17 * scale, 0.88 * scale, 'y', '#cc831d');

    const forearm = new THREE.Group();
    forearm.position.set(0, -0.78 * scale, 0);
    // Brushed steel telescopic forearm shaft
    addBox(forearm, [0, -0.34 * scale, 0], sz(0.20, 0.80, 0.22), '#94a3b8', {
      roughness: 0.28,
      metalness: 0.78,
    });
    // Wrist gimbal block
    addBox(forearm, [0, -0.76 * scale, 0], sz(0.32, 0.18, 0.34), '#b46d14', {
      roughness: 0.45,
      metalness: 0.38,
    });

    // Chunky metallic shovel-plate grippers (matching Pixar WALL-E hands)
    const clawL = new THREE.Group();
    clawL.position.set(-0.12 * scale, -0.84 * scale, 0);
    addBox(clawL, [0, -0.24 * scale, 0], sz(0.11, 0.46, 0.38), '#cbd5e1', {
      roughness: 0.32,
      metalness: 0.72,
    });
    forearm.add(clawL);

    const clawR = new THREE.Group();
    clawR.position.set(0.12 * scale, -0.84 * scale, 0);
    addBox(clawR, [0, -0.24 * scale, 0], sz(0.11, 0.46, 0.38), '#cbd5e1', {
      roughness: 0.32,
      metalness: 0.72,
    });
    forearm.add(clawR);

    shoulder.add(forearm);
    group.add(shoulder);

    shoulderPivots.push(shoulder);
    forearmGroups.push(forearm);
    leftClaws.push(clawL);
    rightClaws.push(clawR);
  }

  // 4. Accordion-Ribbed Neck Stalk + Expressive Teardrop Binocular Eyes
  const neckGroup = new THREE.Group();
  neckGroup.position.set(0, -0.14 * scale, 2.74 * scale);
  // Central bronze-rust neck stalk with accordion ribs
  addBox(neckGroup, [0, 0, 0.42 * scale], sz(0.32, 0.34, 0.88), '#785032', {
    roughness: 0.55,
    metalness: 0.42,
  });
  for (const rz of [0.18, 0.36, 0.54, 0.72]) {
    addBox(neckGroup, [0, 0, rz * scale], sz(0.40, 0.40, 0.07), '#4b3626', {
      roughness: 0.65,
      metalness: 0.35,
    });
  }

  const headGroup = new THREE.Group();
  headGroup.position.set(0, -0.16 * scale, 0.90 * scale);
  // Compact central binocular bridge pivot
  addBox(headGroup, [0, 0, 0], sz(0.44, 0.34, 0.24), '#475569', {
    roughness: 0.35,
    metalness: 0.72,
  });

  const eyeLensMats: THREE.MeshStandardMaterial[] = [];
  const shellMat = new THREE.MeshStandardMaterial({
    color: '#d4dbe4',
    roughness: 0.30,
    metalness: 0.70,
  });
  const innerBezelMat = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    roughness: 0.45,
    metalness: 0.55,
  });
  const pupilCoreMat = new THREE.MeshStandardMaterial({
    color: '#05080f',
    roughness: 0.12,
    metalness: 0.85,
  });
  const catchlightMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });

  for (const side of [-1.0, 1.0]) {
    const eyePivot = new THREE.Group();
    eyePivot.position.set(side * 0.46 * scale, -0.06 * scale, 0.02 * scale);

    // Sculpted teardrop binocular aluminum outer housing
    const eyeShellGeom = createTeardropEyeHousingGeometry(scale, side);
    const eyeShell = new THREE.Mesh(eyeShellGeom, shellMat);
    eyeShell.castShadow = true;
    eyePivot.add(eyeShell);

    // Recessed dark circular optical bezel & lens barrel
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28 * scale, 0.26 * scale, 0.78 * scale, 24),
      innerBezelMat
    );
    barrel.position.set(0, -0.07 * scale, -0.02 * scale);
    eyePivot.add(barrel);

    // Movable expressive pupil assembly (cyan/amber glowing iris + dark core + white specular glint)
    const pupilGroup = new THREE.Group();
    pupilGroup.position.set(0, -0.46 * scale, -0.02 * scale);

    const irisMat = new THREE.MeshStandardMaterial({
      color: '#22d3ee',
      emissive: '#22d3ee',
      emissiveIntensity: 0.6,
      roughness: 0.18,
      metalness: 0.35,
    });
    eyeLensMats.push(irisMat);

    const irisRing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.20 * scale, 0.20 * scale, 0.06 * scale, 24),
      irisMat
    );
    pupilGroup.add(irisRing);

    const pupilCore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11 * scale, 0.11 * scale, 0.075 * scale, 20),
      pupilCoreMat
    );
    pupilGroup.add(pupilCore);

    // Specular catchlight dot on upper inner corner (gives life & warmth to WALL-E's eyes!)
    const catchlight = new THREE.Mesh(
      new THREE.SphereGeometry(0.036 * scale, 10, 10),
      catchlightMat
    );
    catchlight.position.set(-side * 0.065 * scale, -0.045 * scale, 0.068 * scale);
    pupilGroup.add(catchlight);

    eyePivot.add(pupilGroup);

    // Articulated upper mechanical eyelid / brow shield (positive X rotation swings visor DOWN over lens)
    const browMat = new THREE.MeshStandardMaterial({
      color: '#94a3b8',
      roughness: 0.35,
      metalness: 0.68,
    });
    const eyelidGroup = new THREE.Group();
    eyelidGroup.position.set(0, -0.18 * scale, 0.18 * scale);
    const lidPlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.56 * scale, 0.10 * scale, 0.18 * scale),
      browMat
    );
    lidPlate.position.set(0, -0.30 * scale, 0.06 * scale);
    eyelidGroup.add(lidPlate);
    eyePivot.add(eyelidGroup);

    headGroup.add(eyePivot);
    eyePivots.push({
      side,
      pivot: eyePivot,
      eyelid: eyelidGroup,
      pupil: pupilGroup,
      irisMat,
    });
  }

  let eyeCamera: THREE.PerspectiveCamera | null = null;
  let headLight: THREE.SpotLight | null = null;
  let eyeGlowLight: THREE.PointLight | null = null;
  if (isHero) {
    eyeCamera = new THREE.PerspectiveCamera(68, aspect, 0.12, 240);
    // Positioned right in front of the binocular bridge looking along -Y with +Z up
    eyeCamera.position.set(0, -0.88 * scale, 0.02 * scale);
    const basis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(-1, 0, 0),
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 1, 0)
    );
    eyeCamera.quaternion.setFromRotationMatrix(basis);
    headGroup.add(eyeCamera);

    // Optical headlight illuminating terrain ahead of WALL-E
    headLight = new THREE.SpotLight('#e0f2fe', 42, 46, Math.PI / 4, 0.45, 1.25);
    headLight.position.set(0, -0.92 * scale, 0.15 * scale);
    const lightTarget = new THREE.Object3D();
    lightTarget.position.set(0, -14 * scale, -2.5 * scale);
    headGroup.add(lightTarget);
    headLight.target = lightTarget;
    headGroup.add(headLight);

    // Cyan ocular glow casting light around binocular eyes during night / shadows
    eyeGlowLight = new THREE.PointLight('#38bdf8', 0, 7.5, 1.8);
    eyeGlowLight.position.set(0, -0.82 * scale, 0.08 * scale);
    headGroup.add(eyeGlowLight);
  }

  neckGroup.add(headGroup);
  group.add(neckGroup);

  // 5. Paneles solares dorsales articulados (plegables para acoplamiento en hangar)
  const solarWingPivots: Array<{ side: number; pivot: THREE.Group }> = [];
  for (const side of [-1.0, 1.0]) {
    const wingPivot = new THREE.Group();
    wingPivot.position.set(side * 1.32 * scale, 0.35 * scale, 2.45 * scale);
    addBox(wingPivot, [0, 0, 0], sz(0.32, 0.16, 0.16), '#7e8794', {
      roughness: 0.4,
      metalness: 0.6,
    });
    addBox(wingPivot, [side * 0.78 * scale, 0, 0], sz(1.42, 1.12, 0.08), '#1d4ed8', {
      roughness: 0.18,
      metalness: 0.82,
    });
    group.add(wingPivot);
    solarWingPivots.push({ side, pivot: wingPivot });
  }

  // Antena de telemetría de espacio profundo
  const mastGeom = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0.72 * scale, 0.72 * scale, 2.82 * scale),
    new THREE.Vector3(0.72 * scale, 0.72 * scale, 4.55 * scale),
  ]);
  group.add(new THREE.Line(mastGeom, new THREE.LineBasicMaterial({ color: '#475569' })));

  const beaconMat = new THREE.MeshStandardMaterial({
    color: '#22c55e',
    emissive: '#22c55e',
    emissiveIntensity: 0.9,
  });
  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.14 * scale, 16, 16),
    beaconMat
  );
  beacon.position.set(0.72 * scale, 0.72 * scale, 4.62 * scale);
  group.add(beacon);

  let scanRing: THREE.Mesh | null = null;
  if (isHero) {
    const ringGeom = new THREE.RingGeometry(6.8 * scale, 7.2 * scale, 56);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#06b6d4',
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    scanRing = new THREE.Mesh(ringGeom, ringMat);
    scanRing.position.set(0, 0, 0.14);
    group.add(scanRing);
  }

  return {
    group,
    scanRing,
    wheelPivots,
    shoulderPivots,
    forearmGroups,
    leftClaws,
    rightClaws,
    solarWingPivots,
    neckGroup,
    headGroup,
    eyePivots,
    eyeCamera,
    headLight,
    eyeGlowLight,
    eyeLensMats,
    beaconMat,
  };
}

function buildCargoCartRig(): CargoCartRig {
  const group = new THREE.Group();
  const wheelPivots: THREE.Group[] = [];

  // Tow-bar tongue extending forward (-Y) to WALLY's rear hitch at -1.95 m
  addBox(group, [0, -1.36, 0.50], [0.14, 1.24, 0.11], '#475569', {
    roughness: 0.45,
    metalness: 0.65,
  });
  for (const side of [-1, 1]) {
    const strut = addBox(group, [side * 0.25, -1.06, 0.50], [0.10, 0.68, 0.08], '#64748b', {
      roughness: 0.45,
      metalness: 0.6,
    });
    strut.rotation.z = side * 0.58;
  }
  addCylinder(group, [0, -1.95, 0.52], 0.15, 0.14, 'z', '#f59e0b', undefined, 0.7);

  // Axles & 4 rugged rover wheels with visible spokes
  for (const ay of [-0.46, 0.46]) {
    addBox(group, [0, ay, 0.34], [1.84, 0.10, 0.10], '#334155', {
      roughness: 0.45,
      metalness: 0.75,
    });
    for (const side of [-1, 1]) {
      const wPivot = new THREE.Group();
      wPivot.position.set(side * 0.92, ay, 0.34);
      addCylinder(wPivot, [0, 0, 0], 0.34, 0.24, 'x', '#1e293b', undefined, 0.2);
      addCylinder(wPivot, [0, 0, 0], 0.19, 0.27, 'x', '#e5a922', undefined, 0.65);
      addBox(wPivot, [0, 0, 0], [0.29, 0.08, 0.52], '#94a3b8', {
        roughness: 0.3,
        metalness: 0.75,
      });
      group.add(wPivot);
      wheelPivots.push(wPivot);
    }
  }

  // Open Educational Cargo Bed (Low perimeter walls so collected rocks are clearly visible)
  addBox(group, [0, 0.0, 0.54], [1.46, 1.62, 0.10], '#334155', {
    roughness: 0.55,
    metalness: 0.55,
  });
  for (const side of [-1, 1]) {
    addBox(group, [side * 0.69, 0.0, 0.78], [0.09, 1.62, 0.38], '#d97706', {
      roughness: 0.42,
      metalness: 0.4,
    });
    for (const py of [-0.62, 0, 0.62]) {
      addBox(group, [side * 0.73, py, 0.78], [0.06, 0.10, 0.44], '#1e293b', {
        roughness: 0.45,
        metalness: 0.65,
      });
    }
  }
  addBox(group, [0, -0.77, 0.78], [1.42, 0.09, 0.38], '#d97706', {
    roughness: 0.42,
    metalness: 0.4,
  });
  addBox(group, [0, 0.77, 0.78], [1.42, 0.09, 0.38], '#b45309', {
    roughness: 0.45,
    metalness: 0.4,
  });

  // Rear safety marker LED bar
  const tailLightMat = new THREE.MeshStandardMaterial({
    color: '#f59e0b',
    emissive: '#f59e0b',
    emissiveIntensity: 0.9,
    roughness: 0.25,
  });
  for (const side of [-1, 1]) {
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.10), tailLightMat);
    led.position.set(side * 0.46, 0.83, 0.74);
    group.add(led);
  }

  // Pre-allocated pool of 16 3D rock specimens inside the cargo tray (Zero-GC)
  const rockGeom = new THREE.DodecahedronGeometry(0.20, 0);
  const slotCoords: Array<[number, number, number]> = [
    [-0.38, -0.45, 0.74], [0.0, -0.44, 0.74], [0.38, -0.45, 0.74],
    [-0.38, 0.0, 0.74], [0.0, 0.0, 0.74], [0.38, 0.0, 0.74],
    [-0.38, 0.45, 0.74], [0.0, 0.44, 0.74], [0.38, 0.45, 0.74],
    [-0.22, -0.24, 1.00], [0.22, -0.24, 1.00],
    [-0.22, 0.22, 1.00], [0.22, 0.22, 1.00],
    [0.0, -0.42, 1.00], [0.0, 0.0, 1.06], [0.0, 0.42, 1.00],
  ];
  const rockPool: CargoCartRig['rockPool'] = slotCoords.map(([rx, ry, rz], idx) => {
    const mat = new THREE.MeshStandardMaterial({
      color: '#64748b',
      roughness: 0.84,
      metalness: 0.16,
    });
    const mesh = new THREE.Mesh(rockGeom, mat);
    mesh.position.set(rx, ry, rz);
    mesh.rotation.set(idx * 0.6, idx * 0.9, idx * 0.4);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.visible = false;
    group.add(mesh);
    return { mesh, mat };
  });

  return { group, wheelPivots, tailLightMat, rockPool };
}

interface ScoutDroneRig {
  group: THREE.Group;
  upperRotor: THREE.Group;
  lowerRotor: THREE.Group;
  scanCone: THREE.Mesh;
  droneCamera: THREE.PerspectiveCamera;
  statusMat: THREE.MeshStandardMaterial;
}

function buildScoutDroneRig(aspect: number): ScoutDroneRig {
  const group = new THREE.Group();
  group.visible = false;

  // Gold Kapton avionics cube
  addBox(group, [0, 0, 0], [0.42, 0.42, 0.34], '#eab308', {
    roughness: 0.25,
    metalness: 0.85,
  });
  // Carbon-fiber rotor mast
  addCylinder(group, [0, 0, 0.36], 0.04, 0.54, 'z', '#334155', undefined, 0.7);
  // Top solar panel cap
  addBox(group, [0, 0, 0.64], [0.68, 0.44, 0.04], '#1d4ed8', {
    roughness: 0.18,
    metalness: 0.82,
  });

  // Coaxial counter-rotating carbon blades
  const upperRotor = new THREE.Group();
  upperRotor.position.set(0, 0, 0.54);
  addBox(upperRotor, [0, 0, 0], [1.75, 0.11, 0.02], '#e2e8f0', { roughness: 0.3, metalness: 0.5 });
  group.add(upperRotor);

  const lowerRotor = new THREE.Group();
  lowerRotor.position.set(0, 0, 0.42);
  addBox(lowerRotor, [0, 0, 0], [0.11, 1.75, 0.02], '#94a3b8', { roughness: 0.3, metalness: 0.5 });
  group.add(lowerRotor);

  // 4 lightweight splayed landing legs
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const leg = addBox(group, [sx * 0.28, sy * 0.28, -0.26], [0.04, 0.04, 0.52], '#64748b', {
        roughness: 0.4,
        metalness: 0.7,
      });
      leg.rotation.x = -sy * 0.32;
      leg.rotation.y = sx * 0.32;
    }
  }

  const statusMat = new THREE.MeshStandardMaterial({
    color: '#22d3ee',
    emissive: '#22d3ee',
    emissiveIntensity: 1.2,
  });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.08, 12, 12), statusMat);
  beacon.position.set(0, -0.24, 0);
  group.add(beacon);

  // Translucent downward LiDAR/optical reconnaissance cone
  const coneGeom = new THREE.ConeGeometry(2.1, 4.2, 20, 1, true);
  coneGeom.rotateX(-Math.PI / 2);
  const scanCone = new THREE.Mesh(
    coneGeom,
    new THREE.MeshBasicMaterial({
      color: '#06b6d4',
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  scanCone.position.set(0, 0, -2.25);
  group.add(scanCone);

  // Downward-forward aerial reconnaissance camera
  const droneCamera = new THREE.PerspectiveCamera(66, aspect, 0.12, 240);
  droneCamera.position.set(0, -0.28, -0.22);
  const basis = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(-1, 0, 0),
    new THREE.Vector3(0, 0.52, 0.85).normalize(),
    new THREE.Vector3(0, 0.85, -0.52).normalize()
  );
  droneCamera.quaternion.setFromRotationMatrix(basis);
  group.add(droneCamera);

  return { group, upperRotor, lowerRotor, scanCone, droneCamera, statusMat };
}

interface ForceArrowHandle {
  group: THREE.Group;
  shaft: THREE.Mesh;
  head: THREE.Mesh;
}

interface ForceVectorsRig {
  root: THREE.Group;
  weight: ForceArrowHandle;
  normal: ForceArrowHandle;
  friction: ForceArrowHandle;
  traction: ForceArrowHandle;
}

function makeForceArrow(color: string): ForceArrowHandle {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color });
  const shaftGeom = new THREE.CylinderGeometry(0.055, 0.055, 1, 10);
  shaftGeom.rotateX(Math.PI / 2);
  shaftGeom.translate(0, 0, 0.5);
  const shaft = new THREE.Mesh(shaftGeom, mat);
  const headGeom = new THREE.ConeGeometry(0.15, 0.36, 12);
  headGeom.rotateX(Math.PI / 2);
  const head = new THREE.Mesh(headGeom, mat);
  group.add(shaft);
  group.add(head);
  return { group, shaft, head };
}

function buildForceVectorsRig(): ForceVectorsRig {
  const root = new THREE.Group();
  root.visible = false;
  const weight = makeForceArrow('#ef4444');
  const normal = makeForceArrow('#22c55e');
  const friction = makeForceArrow('#f59e0b');
  const traction = makeForceArrow('#06b6d4');
  root.add(weight.group);
  root.add(normal.group);
  root.add(friction.group);
  root.add(traction.group);
  return { root, weight, normal, friction, traction };
}

function setArrowVector(arrow: ForceArrowHandle, dir: THREE.Vector3, length: number): void {
  const len = Math.max(0.25, length);
  _forceQuat.setFromUnitVectors(_zUpVec, dir.normalize());
  arrow.group.quaternion.copy(_forceQuat);
  arrow.shaft.scale.set(1, 1, len);
  arrow.head.position.set(0, 0, len + 0.14);
}

function buildRfHeatmapMesh(mission: Mission): THREE.Mesh {
  const span = 74;
  const segs = 36;
  const geom = new THREE.PlaneGeometry(span * 2, span * 2, segs, segs);
  const posAttr = geom.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);
  const dest = mission.destinationPlanet;

  const cStrong = new THREE.Color('#22c55e');
  const cRelay = new THREE.Color('#06b6d4');
  const cFringe = new THREE.Color('#f59e0b');
  const cDead = new THREE.Color('#ef4444');

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = terrainHeightAt(x, y, dest) + 0.24;
    posAttr.setZ(i, z);
    const rf = mission.computeRfSignalAt(x, y);
    const c =
      rf.mode === 'DEAD'
        ? cDead
        : rf.mode === 'RELAY'
        ? cRelay
        : rf.strength >= 70
        ? cStrong
        : cFringe;
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.renderOrder = 2;
  return mesh;
}

function buildTerrainMesh(planet: Planet, maxAnisotropy: number, span = 92): THREE.Group {
  const group = new THREE.Group();
  const segs = 128;
  const geom = new THREE.PlaneGeometry(span * 2, span * 2, segs, segs);
  const posAttr = geom.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);
  const baseCol = new THREE.Color(planet.terrain_color);
  const darkCol = baseCol.clone().multiplyScalar(0.55);
  const ridgeCol = baseCol.clone().lerp(new THREE.Color('#e2e8f0'), 0.22);
  const tmpCol = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = terrainHeightAt(x, y, planet);
    posAttr.setZ(i, z);

    if (z < -0.25) {
      tmpCol.copy(baseCol).lerp(darkCol, Math.min(1, (-z - 0.25) / 1.4));
    } else if (z > 0.6) {
      tmpCol.copy(baseCol).lerp(ridgeCol, Math.min(1, (z - 0.6) / 3.5));
    } else {
      tmpCol.copy(baseCol);
    }
    colors[i * 3] = tmpCol.r;
    colors[i * 3 + 1] = tmpCol.g;
    colors[i * 3 + 2] = tmpCol.b;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();

  const regolithTex = createProceduralRegolithTexture('#ffffff', maxAnisotropy);
  const surfaceMat = new THREE.MeshStandardMaterial({
    map: regolithTex,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  const surface = new THREE.Mesh(geom, surfaceMat);
  surface.receiveShadow = true;
  group.add(surface);

  return group;
}

interface BaseLanderRig {
  group: THREE.Group;
  baseZ: number;
  rampPivot: THREE.Group;
  deployedRampAngle: number;
  closedRampAngle: number;
  bayStatusMat: THREE.MeshStandardMaterial;
  beaconMat: THREE.MeshStandardMaterial;
  thrusterFlame: THREE.Mesh;
}

function buildBaseLanderOutpost(planet: Planet): BaseLanderRig {
  const lander = new THREE.Group();
  const gz = terrainHeightAt(0, 0, planet);
  const deckZ = SHIP_HABITAT_BOUNDS.deckHeightAboveBase;
  lander.position.set(0, 0, gz);

  // 1. Grounded Landing Apron + 4 Telescopic Hydraulic Legs with Footpads
  const apron = new THREE.Mesh(
    new THREE.CylinderGeometry(6.4, 6.8, 0.14, 16),
    new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.85, metalness: 0.2 })
  );
  apron.rotation.x = Math.PI / 2;
  apron.position.set(0, 0, 0.07);
  apron.receiveShadow = true;
  lander.add(apron);

  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const fx = sx * 4.85;
      const fy = sy * 4.65;
      const footLocalZ = terrainHeightAt(fx, fy, planet) - gz;
      const footPad = new THREE.Mesh(
        new THREE.CylinderGeometry(0.60, 0.78, 0.22, 16),
        new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.5, metalness: 0.65 })
      );
      footPad.rotation.x = Math.PI / 2;
      footPad.position.set(fx, fy, footLocalZ + 0.11);
      footPad.castShadow = true;
      footPad.receiveShadow = true;
      lander.add(footPad);

      const legCurve = new THREE.LineCurve3(
        new THREE.Vector3(fx, fy, footLocalZ + 0.15),
        new THREE.Vector3(sx * 4.0, sy * 3.85, deckZ - 0.15)
      );
      const strut = new THREE.Mesh(
        new THREE.TubeGeometry(legCurve, 4, 0.18, 10, false),
        new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.32, metalness: 0.78 })
      );
      strut.castShadow = true;
      lander.add(strut);
    }
  }

  // 2. Kapton Gold MLI Propulsion Skirt & Descent Engine Bells beneath Deck
  addBox(lander, [0, 0.1, deckZ - 0.52], [7.0, 6.6, 0.68], '#d97706', {
    roughness: 0.24,
    metalness: 0.88,
  });
  for (const [nx, ny] of [
    [-1.9, -1.6],
    [1.9, -1.6],
    [-1.9, 1.8],
    [1.9, 1.8],
  ]) {
    const nozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.58, 0.75, 16, 1, true),
      new THREE.MeshStandardMaterial({
        color: '#334155',
        roughness: 0.35,
        metalness: 0.85,
        side: THREE.DoubleSide,
      })
    );
    nozzle.rotation.x = Math.PI / 2;
    nozzle.position.set(nx, ny, deckZ - 0.95);
    lander.add(nozzle);
  }

  // 3. Elevated Structural Hangar Deck (8.8m wide x 8.2m deep)
  addBox(lander, [0, 0.1, deckZ - 0.14], [8.8, 8.2, 0.28], '#475569', {
    roughness: 0.52,
    metalness: 0.55,
  });
  addBox(lander, [0, 0.1, deckZ + 0.01], [7.7, 7.6, 0.04], '#1e293b', {
    roughness: 0.72,
    metalness: 0.35,
  });
  // Caution threshold bar at ramp portal
  addBox(lander, [0, SHIP_HABITAT_BOUNDS.deckMinY + 0.14, deckZ + 0.03], [4.5, 0.26, 0.04], '#f59e0b', {
    roughness: 0.45,
    metalness: 0.2,
  });

  // 4. Pressurized Shelter Bulkheads & Angled Canopy Roof (7.84m clear inner width)
  const bayH = 5.65;
  for (const side of [-1, 1]) {
    // Main side armor wall (outer edge ±4.40, inner face ±3.92 -> generous clearance for solar wings)
    addBox(lander, [side * 4.16, 0.1, deckZ + bayH * 0.5], [0.48, 7.9, bayH], '#e2e8f0', {
      roughness: 0.38,
      metalness: 0.45,
    });
    // Structural rib accents
    for (const ry of [-2.8, 0.1, 3.0]) {
      addBox(lander, [side * 4.44, ry, deckZ + bayH * 0.5], [0.16, 0.46, bayH + 0.15], '#334155', {
        roughness: 0.4,
        metalness: 0.7,
      });
    }
    // Solar / Radiator Wing mounted outside fuselage
    addBox(lander, [side * 6.95, 0.4, deckZ + 3.6], [4.5, 2.6, 0.10], '#1d4ed8', {
      roughness: 0.18,
      metalness: 0.85,
    });
    addBox(lander, [side * 4.65, 0.4, deckZ + 3.6], [0.65, 0.24, 0.24], '#94a3b8', {
      roughness: 0.35,
      metalness: 0.75,
    });
  }

  // Rear pressurized bulkhead & dorsal roof
  addBox(lander, [0, 3.92, deckZ + bayH * 0.5], [8.8, 0.50, bayH], '#cbd5e1', {
    roughness: 0.38,
    metalness: 0.5,
  });
  addBox(lander, [0, 0.1, deckZ + bayH + 0.22], [9.0, 8.4, 0.44], '#f1f5f9', {
    roughness: 0.32,
    metalness: 0.55,
  });

  // Interior Hangar Service Stations (Umbilical Charger + Sample Lab + Work Light Strips)
  addBox(lander, [-2.45, 3.25, deckZ + 1.2], [1.4, 0.65, 2.2], '#1e293b', {
    roughness: 0.4,
    metalness: 0.6,
  });
  addBox(lander, [-2.45, 2.90, deckZ + 1.45], [0.95, 0.08, 0.85], '#06b6d4', {
    emissive: '#06b6d4',
    emissiveIntensity: 0.9,
  });
  addBox(lander, [2.45, 3.25, deckZ + 1.05], [1.5, 0.65, 1.9], '#334155', {
    roughness: 0.42,
    metalness: 0.55,
  });
  addBox(lander, [2.45, 2.90, deckZ + 1.25], [1.0, 0.08, 0.55], '#f59e0b', {
    emissive: '#f59e0b',
    emissiveIntensity: 0.75,
  });

  // Overhead hangar status light bar
  const bayStatusMat = new THREE.MeshStandardMaterial({
    color: '#22d3ee',
    emissive: '#22d3ee',
    emissiveIntensity: 1.1,
    roughness: 0.2,
  });
  const bayStrip = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.18, 0.18), bayStatusMat);
  bayStrip.position.set(0, -3.75, deckZ + bayH - 0.12);
  lander.add(bayStrip);

  // 4b. NASA-style "AngelSpace" Cabin Insignia Plaques (side walls, front bay header & interior bay)
  const angelLogoTex = createAngelSpaceInsigniaTexture();
  const angelLogoMat = new THREE.MeshStandardMaterial({
    map: angelLogoTex,
    roughness: 0.34,
    metalness: 0.18,
  });

  // Left & Right exterior hull plaques
  for (const side of [-1, 1]) {
    const sidePlaque = new THREE.Mesh(new THREE.PlaneGeometry(5.1, 1.92), angelLogoMat);
    sidePlaque.position.set(side * 4.42, 0.15, deckZ + bayH * 0.56);
    sidePlaque.rotation.z = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    sidePlaque.rotation.x = Math.PI / 2;
    sidePlaque.rotation.order = 'ZYX';
    lander.add(sidePlaque);
  }

  // Front canopy header fascia right above the boarding ramp portal (facing -Y)
  addBox(lander, [0, -3.84, deckZ + bayH - 0.42], [6.6, 0.18, 1.24], '#0f172a', {
    roughness: 0.35,
    metalness: 0.55,
  });
  const frontPlaque = new THREE.Mesh(new THREE.PlaneGeometry(3.55, 1.12), angelLogoMat);
  frontPlaque.position.set(0, -3.94, deckZ + bayH - 0.42);
  frontPlaque.rotation.set(Math.PI / 2, 0, 0);
  lander.add(frontPlaque);

  // Rear exterior & interior hangar bulkhead plaques
  const rearOuterPlaque = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.72), angelLogoMat);
  rearOuterPlaque.position.set(0, 4.19, deckZ + bayH * 0.54);
  rearOuterPlaque.rotation.order = 'ZYX';
  rearOuterPlaque.rotation.set(Math.PI / 2, 0, Math.PI);
  lander.add(rearOuterPlaque);

  const interiorPlaque = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.2), angelLogoMat);
  interiorPlaque.position.set(0, 3.65, deckZ + 3.25);
  interiorPlaque.rotation.set(Math.PI / 2, 0, 0);
  lander.add(interiorPlaque);

  // Interior bay light strips along inner ceiling
  addBox(lander, [-3.65, 0.1, deckZ + bayH - 0.15], [0.14, 6.2, 0.14], '#fef3c7', {
    emissive: '#fde68a',
    emissiveIntensity: 1.0,
  });
  addBox(lander, [3.65, 0.1, deckZ + bayH - 0.15], [0.14, 6.2, 0.14], '#fef3c7', {
    emissive: '#fde68a',
    emissiveIntensity: 1.0,
  });

  // 5. Articulated Hydraulic Boarding Ramp hinged at (0, deckMinY, deckZ)
  const tipZ = terrainHeightAt(0, SHIP_HABITAT_BOUNDS.rampTipY, planet) - gz;
  const runY = SHIP_HABITAT_BOUNDS.deckMinY - SHIP_HABITAT_BOUNDS.rampTipY; // 6.2 m
  const dropZ = deckZ - tipZ;
  const rampLen = Math.hypot(runY, dropZ);
  const deployedRampAngle = Math.atan2(dropZ, runY); // +X rotation drops -Y toward ground
  const closedRampAngle = -Math.PI * 0.48; // rotates upward to seal front portal

  const rampPivot = new THREE.Group();
  rampPivot.position.set(0, SHIP_HABITAT_BOUNDS.deckMinY, deckZ);
  rampPivot.rotation.x = deployedRampAngle;

  // Main ramp deck extending from hinge along -Y (4.45m wide -> plenty of track clearance)
  addBox(rampPivot, [0, -rampLen * 0.5, -0.08], [4.45, rampLen, 0.16], '#475569', {
    roughness: 0.65,
    metalness: 0.5,
  });
  // Non-slip traction ribs + cyan landing guide strips
  for (let r = 0.6; r < rampLen - 0.3; r += 0.75) {
    addBox(rampPivot, [0, -r, 0.02], [4.0, 0.14, 0.04], '#334155', {
      roughness: 0.85,
      metalness: 0.3,
    });
  }
  for (const side of [-1, 1]) {
    addBox(rampPivot, [side * 2.12, -rampLen * 0.5, 0.14], [0.18, rampLen, 0.28], '#f59e0b', {
      roughness: 0.42,
      metalness: 0.45,
    });
    addBox(rampPivot, [side * 1.90, -rampLen * 0.5, 0.03], [0.08, rampLen - 0.4, 0.03], '#22d3ee', {
      emissive: '#22d3ee',
      emissiveIntensity: 0.85,
    });
  }
  lander.add(rampPivot);

  // 6. Roof Communications Dish & Beacon Mast
  const roofZ = deckZ + bayH + 0.44;
  const dish = new THREE.Mesh(
    new THREE.ConeGeometry(1.25, 0.6, 20, 1, true),
    new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      roughness: 0.25,
      metalness: 0.75,
      side: THREE.DoubleSide,
    })
  );
  dish.position.set(2.2, 1.8, roofZ + 0.75);
  dish.rotation.x = Math.PI * 0.72;
  lander.add(dish);

  const tower = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-1.4, 1.6, roofZ),
      new THREE.Vector3(-1.4, 1.6, roofZ + 2.4),
    ]),
    new THREE.LineBasicMaterial({ color: '#94a3b8' })
  );
  lander.add(tower);

  const beaconMat = new THREE.MeshStandardMaterial({
    color: '#22c55e',
    emissive: '#22c55e',
    emissiveIntensity: 0.95,
  });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 16), beaconMat);
  beacon.position.set(-1.4, 1.6, roofZ + 2.52);
  lander.add(beacon);

  const shipLabel = makeLabelSprite('ANGELSPACE', 'Cabina WALL-E · Hangar · Lab', '#f59e0b');
  shipLabel.position.set(0, 1.4, roofZ + 3.6);
  lander.add(shipLabel);

  // Emergency ascent thruster flame (hidden until launchWindow.launched)
  const flameGeom = new THREE.ConeGeometry(2.2, 6.2, 18, 1, true);
  flameGeom.rotateX(-Math.PI / 2);
  const thrusterFlame = new THREE.Mesh(
    flameGeom,
    new THREE.MeshBasicMaterial({
      color: '#fb923c',
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  thrusterFlame.position.set(0, 0.1, deckZ - 3.6);
  thrusterFlame.visible = false;
  lander.add(thrusterFlame);

  return {
    group: lander,
    baseZ: gz,
    rampPivot,
    deployedRampAngle,
    closedRampAngle,
    bayStatusMat,
    beaconMat,
    thrusterFlame,
  };
}

function makeLabelSprite(title: string, subtitle: string, accent = '#22d3ee'): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(7, 9, 14, 0.85)';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(12, 10, 232, 74, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.font = 'bold 22px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(title, 128, 42);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '17px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(subtitle, 128, 70);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(3.2, 1.2, 1);
  return sprite;
}

function buildSurfaceFeatureMesh(feat: SurfaceFeature): THREE.Group {
  const g = new THREE.Group();
  const [fx, fy, fz] = feat.position;
  g.position.set(fx, fy, fz);

  const mainMat = new THREE.MeshStandardMaterial({
    color: feat.color,
    roughness: feat.kind === 'meteorite' ? 0.28 : feat.kind === 'ice_crystal' ? 0.18 : 0.78,
    metalness: feat.kind === 'meteorite' ? 0.85 : feat.kind === 'hematite_spheres' ? 0.55 : 0.15,
    transparent: feat.kind === 'ice_crystal',
    opacity: feat.kind === 'ice_crystal' ? 0.88 : 1.0,
  });

  if (feat.kind === 'hematite_spheres') {
    for (let i = 0; i < 9; i++) {
      const ang = (i / 9) * Math.PI * 2;
      const dist = i === 0 ? 0 : 0.45 + (i % 3) * 0.35;
      const r = 0.22 + (i % 3) * 0.09;
      const sphere = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 14), mainMat);
      sphere.position.set(Math.cos(ang) * dist, Math.sin(ang) * dist, r * 0.85);
      sphere.castShadow = true;
      g.add(sphere);
    }
  } else if (feat.kind === 'lava_tube') {
    const arch = new THREE.Mesh(
      new THREE.TorusGeometry(1.85, 0.55, 10, 22, Math.PI),
      mainMat
    );
    arch.rotation.x = Math.PI / 2;
    arch.position.set(0, 0, 0.15);
    arch.castShadow = true;
    arch.receiveShadow = true;
    g.add(arch);
    const cavern = new THREE.Mesh(
      new THREE.CircleGeometry(1.55, 18),
      new THREE.MeshBasicMaterial({ color: '#030509' })
    );
    cavern.position.set(0, 0, 0.08);
    g.add(cavern);
  } else if (feat.kind === 'delta_clay' || feat.kind === 'stromatolite') {
    const layersCount = feat.kind === 'stromatolite' ? 4 : 3;
    for (let i = 0; i < layersCount; i++) {
      const r = feat.radius * (0.95 - i * 0.22);
      const h = 0.34;
      const disc = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.85, r, h, feat.kind === 'stromatolite' ? 14 : 7),
        mainMat
      );
      disc.rotation.x = Math.PI / 2;
      disc.position.set((i % 2) * 0.18, 0, h * 0.5 + i * h * 0.9);
      disc.castShadow = true;
      disc.receiveShadow = true;
      g.add(disc);
    }
  } else if (feat.kind === 'meteorite') {
    const chunk = new THREE.Mesh(new THREE.IcosahedronGeometry(0.95, 1), mainMat);
    chunk.scale.set(1.25, 0.95, 0.78);
    chunk.position.set(0, 0, 0.62);
    chunk.castShadow = true;
    g.add(chunk);
  } else if (feat.kind === 'ice_crystal') {
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const dist = i === 0 ? 0 : 0.65;
      const h = i === 0 ? 2.1 : 1.15 + (i % 2) * 0.45;
      const spire = new THREE.Mesh(new THREE.ConeGeometry(0.32, h, 6), mainMat);
      spire.rotation.x = Math.PI / 2 + (i === 0 ? 0 : 0.18 * Math.sin(ang));
      spire.rotation.y = i === 0 ? 0 : 0.18 * Math.cos(ang);
      spire.position.set(Math.cos(ang) * dist, Math.sin(ang) * dist, h * 0.42);
      spire.castShadow = true;
      g.add(spire);
    }
  } else if (feat.kind === 'geyser' || feat.kind === 'sulfur_fumarole') {
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 1.35, 1.1, 14, 1, false), mainMat);
    cone.rotation.x = Math.PI / 2;
    cone.position.set(0, 0, 0.52);
    cone.castShadow = true;
    g.add(cone);
    const ventMat = new THREE.MeshStandardMaterial({
      color: feat.accentColor,
      emissive: feat.accentColor,
      emissiveIntensity: 0.95,
    });
    const vent = new THREE.Mesh(new THREE.CircleGeometry(0.36, 12), ventMat);
    vent.position.set(0, 0, 1.09);
    g.add(vent);
  } else if (feat.kind === 'methane_lake') {
    const pool = new THREE.Mesh(
      new THREE.CylinderGeometry(feat.radius, feat.radius * 1.06, 0.12, 24),
      new THREE.MeshStandardMaterial({
        color: '#091526',
        roughness: 0.08,
        metalness: 0.85,
      })
    );
    pool.rotation.x = Math.PI / 2;
    pool.position.set(0, 0, 0.08);
    pool.receiveShadow = true;
    g.add(pool);
  } else {
    // scarp_ridge
    const slab = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.95, 1.45), mainMat);
    slab.position.set(0, 0, 0.65);
    slab.rotation.y = 0.25;
    slab.castShadow = true;
    g.add(slab);
  }

  // Subtle surface ring indicating discovery / sampled status
  const ringColor = feat.sampled ? '#22c55e' : feat.scanned ? '#06b6d4' : feat.accentColor;
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(feat.radius + 0.25, feat.radius + 0.42, 32),
    new THREE.MeshBasicMaterial({
      color: ringColor,
      transparent: true,
      opacity: feat.sampled ? 0.35 : 0.7,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  ring.position.set(0, 0, 0.12);
  g.add(ring);

  if (feat.scanned) {
    const label = makeLabelSprite(
      feat.name.split('(')[0].trim().slice(0, 22),
      feat.sampled ? 'Muestreado' : feat.elementComposition.slice(0, 24),
      feat.sampled ? '#22c55e' : feat.accentColor
    );
    label.position.set(0, 0, 2.9);
    label.scale.set(2.8, 1.05, 1);
    g.add(label);
  }

  return g;
}

function disposeObject3D(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (
      child instanceof THREE.Mesh ||
      child instanceof THREE.Line ||
      child instanceof THREE.LineSegments ||
      child instanceof THREE.Points
    ) {
      child.geometry.dispose();
      if (Array.isArray(child.material)) {
        child.material.forEach((m) => m.dispose());
      } else {
        child.material.dispose();
      }
    } else if (child instanceof THREE.Sprite) {
      child.material.map?.dispose();
      child.material.dispose();
    }
  });
}

export const WallyScene3D: React.FC<WallyScene3DProps> = ({
  mission,
  shipOverridePos,
  layers,
  cameraPreset,
  cameraPresetTrigger,
  onCapturePhotoRef,
  onExportViewportRef,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const missionRef = useRef<Mission>(mission);
  missionRef.current = mission;

  const targetShipRef = useRef<Vec3>(mission.shipPos);
  const targetPitchRollRef = useRef<{ pitchRad: number; rollRad: number }>({
    pitchRad: 0,
    rollRad: 0,
  });
  const scanVisibleRef = useRef<boolean>(layers.showLidarSweep);
  const forcesVisibleRef = useRef<boolean>(layers.showForceVectors);
  const cameraModeRef = useRef<CameraPreset>(cameraPreset);
  const cameraMoveRef = useRef<{ active: boolean; preset: CameraPreset }>({
    active: false,
    preset: cameraPreset,
  });

  const sceneCtxRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    worldGroup: THREE.Group;
    heroRig: ArticulatedWalleRig;
    scoutDroneRig: ScoutDroneRig;
    landerRigRef: { current: BaseLanderRig | null };
    dynamicGroup: THREE.Group;
    envTexture: THREE.Texture;
    maxAnisotropy: number;
  } | null>(null);

  useEffect(() => {
    scanVisibleRef.current = layers.showLidarSweep;
  }, [layers.showLidarSweep]);

  useEffect(() => {
    forcesVisibleRef.current = layers.showForceVectors;
  }, [layers.showForceVectors]);

  useEffect(() => {
    cameraModeRef.current = cameraPreset;
    if (cameraPresetTrigger > 0) {
      cameraMoveRef.current = { active: true, preset: cameraPreset };
    }
  }, [cameraPreset, cameraPresetTrigger]);

  // Initialize Three.js scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;
    const atmo = getPlanetAtmosphere(missionRef.current.destinationPlanet);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(atmo.sky);
    scene.fog = new THREE.FogExp2(atmo.sky, atmo.fogDensity);

    const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 280);
    camera.position.set(16.5, 11.5, 18.5);
    camera.lookAt(0, 1.8, 0);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTexture;
    pmremGenerator.dispose();

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.minDistance = 4;
    controls.maxDistance = 120;
    controls.target.set(0, 1.8, 0);
    controls.update();

    const cancelCameraScript = () => {
      cameraMoveRef.current.active = false;
    };
    controls.addEventListener('start', cancelCameraScript);

    // Lighting rig
    const hemiLight = new THREE.HemisphereLight('#cbd5e1', '#1e293b', 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#fff1d6', 1.5);
    keyLight.position.set(32, 48, 28);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -45;
    keyLight.shadow.camera.right = 45;
    keyLight.shadow.camera.top = 45;
    keyLight.shadow.camera.bottom = -45;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);
    scene.add(keyLight.target);

    const rimLight = new THREE.DirectionalLight('#06b6d4', 0.5);
    rimLight.position.set(-28, 16, -24);
    scene.add(rimLight);

    // Subtle starfield sky dome
    const starPositions = new Float32Array(450 * 3);
    for (let i = 0; i < 450; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.45;
      const r = 135;
      starPositions[i * 3] = r * Math.cos(theta) * Math.sin(phi);
      starPositions[i * 3 + 1] = r * Math.cos(phi) + 8;
      starPositions[i * 3 + 2] = r * Math.sin(theta) * Math.sin(phi);
    }
    const starGeom = new THREE.BufferGeometry();
    starGeom.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    scene.add(
      new THREE.Points(
        starGeom,
        new THREE.PointsMaterial({ color: '#e2e8f0', size: 0.55, fog: false })
      )
    );

    // World group rotated -90deg around X so (X, Y, Z) matches Z-up right-handed coords
    const worldGroup = new THREE.Group();
    worldGroup.rotation.x = -Math.PI / 2;
    scene.add(worldGroup);

    const dynamicGroup = new THREE.Group();
    worldGroup.add(dynamicGroup);

    const heroRig = buildWalleShipGroup(1.0, true, width / height);
    worldGroup.add(heroRig.group);

    const cargoCartRig = buildCargoCartRig();
    worldGroup.add(cargoCartRig.group);

    const scoutDroneRig = buildScoutDroneRig(width / height);
    worldGroup.add(scoutDroneRig.group);

    // Pre-allocated pool of 16 Dropped RF Breadcrumb Beacons inside worldGroup (Zero-GC)
    const BEACON_POOL_MAX = 16;
    const beaconPool: Array<{ group: THREE.Group; ledMat: THREE.MeshStandardMaterial }> = [];
    for (let i = 0; i < BEACON_POOL_MAX; i++) {
      const bg = new THREE.Group();
      bg.visible = false;
      addCylinder(bg, [0, 0, 0.14], 0.24, 0.22, 'z', '#334155', undefined, 0.6);
      addCylinder(bg, [0, 0, 0.68], 0.04, 1.05, 'z', '#94a3b8', undefined, 0.7);
      const ledMat = new THREE.MeshStandardMaterial({
        color: '#22d3ee',
        emissive: '#22d3ee',
        emissiveIntensity: 1.4,
      });
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 12), ledMat);
      led.position.set(0, 0, 1.24);
      bg.add(led);
      worldGroup.add(bg);
      beaconPool.push({ group: bg, ledMat });
    }

    const forceVectorsRig = buildForceVectorsRig();
    worldGroup.add(forceVectorsRig.root);

    // Pre-allocated Weather Particle & Streak Systems inside worldGroup (Zero-GC in render loop)
    const WEATHER_PT_COUNT = 600;
    const weatherPtOffsets = new Float32Array(WEATHER_PT_COUNT * 3);
    const weatherPtSeeds = new Float32Array(WEATHER_PT_COUNT);
    for (let i = 0; i < WEATHER_PT_COUNT; i++) {
      weatherPtOffsets[i * 3] = (Math.random() - 0.5) * 44;
      weatherPtOffsets[i * 3 + 1] = (Math.random() - 0.5) * 44;
      weatherPtOffsets[i * 3 + 2] = Math.random() * 14 - 0.5;
      weatherPtSeeds[i] = Math.random();
    }
    const weatherPtPositions = new Float32Array(WEATHER_PT_COUNT * 3);
    const weatherPtGeom = new THREE.BufferGeometry();
    const weatherPtAttr = new THREE.BufferAttribute(weatherPtPositions, 3);
    weatherPtAttr.setUsage(THREE.DynamicDrawUsage);
    weatherPtGeom.setAttribute('position', weatherPtAttr);
    const weatherPtMat = new THREE.PointsMaterial({
      color: '#f59e0b',
      size: 0.34,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    const weatherPoints = new THREE.Points(weatherPtGeom, weatherPtMat);
    weatherPoints.visible = false;
    weatherPoints.frustumCulled = false;
    worldGroup.add(weatherPoints);

    const WEATHER_LINE_COUNT = 460;
    const weatherLineOffsets = new Float32Array(WEATHER_LINE_COUNT * 3);
    for (let i = 0; i < WEATHER_LINE_COUNT; i++) {
      weatherLineOffsets[i * 3] = (Math.random() - 0.5) * 44;
      weatherLineOffsets[i * 3 + 1] = (Math.random() - 0.5) * 44;
      weatherLineOffsets[i * 3 + 2] = Math.random() * 16;
    }
    const weatherLinePositions = new Float32Array(WEATHER_LINE_COUNT * 6);
    const weatherLineGeom = new THREE.BufferGeometry();
    const weatherLineAttr = new THREE.BufferAttribute(weatherLinePositions, 3);
    weatherLineAttr.setUsage(THREE.DynamicDrawUsage);
    weatherLineGeom.setAttribute('position', weatherLineAttr);
    const weatherLineMat = new THREE.LineBasicMaterial({
      color: '#7dd3fc',
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    });
    const weatherLines = new THREE.LineSegments(weatherLineGeom, weatherLineMat);
    weatherLines.visible = false;
    weatherLines.frustumCulled = false;
    worldGroup.add(weatherLines);

    // Real-time Base/Relay/Beacon Line-of-Sight Link Beam inside worldGroup
    const losPositions = new Float32Array(24); // up to 4 segments (rover -> beacon/drone -> base)
    const losGeom = new THREE.BufferGeometry();
    const losAttr = new THREE.BufferAttribute(losPositions, 3);
    losAttr.setUsage(THREE.DynamicDrawUsage);
    losGeom.setAttribute('position', losAttr);
    const losMat = new THREE.LineBasicMaterial({
      color: '#22c55e',
      transparent: true,
      opacity: 0.72,
    });
    const losLine = new THREE.LineSegments(losGeom, losMat);
    losLine.frustumCulled = false;
    worldGroup.add(losLine);

    // Pre-allocated Planetary Plume Particles (Cryo-geysers, CO2 vents & Sulfur fumaroles)
    const PLUME_PT_COUNT = 120;
    const plumeOffsets = new Float32Array(PLUME_PT_COUNT * 3);
    const plumePositions = new Float32Array(PLUME_PT_COUNT * 3);
    for (let i = 0; i < PLUME_PT_COUNT; i++) {
      plumeOffsets[i * 3] = (Math.random() - 0.5) * 0.6;
      plumeOffsets[i * 3 + 1] = (Math.random() - 0.5) * 0.6;
      plumeOffsets[i * 3 + 2] = Math.random() * 5.2;
    }
    const plumeGeom = new THREE.BufferGeometry();
    const plumeAttr = new THREE.BufferAttribute(plumePositions, 3);
    plumeAttr.setUsage(THREE.DynamicDrawUsage);
    plumeGeom.setAttribute('position', plumeAttr);
    const plumeMat = new THREE.PointsMaterial({
      color: '#bae6fd',
      size: 0.34,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    const plumePoints = new THREE.Points(plumeGeom, plumeMat);
    plumePoints.visible = false;
    plumePoints.frustumCulled = false;
    worldGroup.add(plumePoints);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const landerRigRef: { current: BaseLanderRig | null } = { current: null };

    sceneCtxRef.current = {
      renderer,
      scene,
      camera,
      controls,
      worldGroup,
      heroRig,
      scoutDroneRig,
      landerRigRef,
      dynamicGroup,
      envTexture,
      maxAnisotropy,
    };

    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed) return;
      const dt = Math.min(clock.getDelta(), 0.1);
      const elapsed = clock.getElapsedTime();
      const m = missionRef.current;
      const rig = m.lab.rig;
      const weather = m.lab.weather;
      const comp = m.lab.composition;
      const solar = m.lab.solarThermal;
      const hab = m.lab.habitat;
      const onMetalDeck = hab.isSheltered || hab.isOnRamp;
      const sinkOffsetM = onMetalDeck ? 0 : m.lab.terramechanics.sinkageCm * 0.008;

      // Animate Spaceship Lander Ramp, Hangar Status Strip, & Emergency Launch Ascent
      const landerRig = landerRigRef.current;
      const launchZOffset = m.lab.launchWindow.launched ? m.lab.launchWindow.launchProgress * 32 : 0;
      if (landerRig) {
        landerRig.group.position.z = landerRig.baseZ + launchZOffset;
        landerRig.thrusterFlame.visible = m.lab.launchWindow.launched && m.lab.launchWindow.launchProgress < 0.98;
        if (landerRig.thrusterFlame.visible) {
          const fl = 0.85 + 0.25 * Math.sin(elapsed * 32);
          landerRig.thrusterFlame.scale.set(1, 1, fl);
        }
        const targetRamp = hab.rampOpen ? landerRig.deployedRampAngle : landerRig.closedRampAngle;
        landerRig.rampPivot.rotation.x = THREE.MathUtils.damp(
          landerRig.rampPivot.rotation.x,
          targetRamp,
          6,
          dt
        );
        const bayHex = hab.isSheltered
          ? '#22c55e'
          : hab.isOnRamp
          ? '#f59e0b'
          : hab.rampOpen
          ? '#22d3ee'
          : '#ef4444';
        landerRig.bayStatusMat.color.set(bayHex);
        landerRig.bayStatusMat.emissive.set(bayHex);
        landerRig.beaconMat.color.set(hab.isSheltered ? '#22c55e' : '#38bdf8');
        landerRig.beaconMat.emissive.set(hab.isSheltered ? '#22c55e' : '#38bdf8');
      }

      // Update ship position & heading (with physical track sinkage on soil, or lifting with launched lander)
      const tPos = targetShipRef.current;
      _targetShipPos.set(tPos[0], tPos[1], tPos[2] - sinkOffsetM + (hab.isSheltered ? launchZOffset : 0));
      heroRig.group.position.x = THREE.MathUtils.damp(heroRig.group.position.x, _targetShipPos.x, 14, dt);
      heroRig.group.position.y = THREE.MathUtils.damp(heroRig.group.position.y, _targetShipPos.y, 14, dt);
      heroRig.group.position.z = THREE.MathUtils.damp(heroRig.group.position.z, _targetShipPos.z, 14, dt);

      // Update Aerial Scout Drone (Ingenuity / RCS Hopper) Zero-GC
      const sd = m.lab.scoutDrone;
      scoutDroneRig.group.visible = sd.deployed;
      if (sd.deployed) {
        scoutDroneRig.group.position.x = THREE.MathUtils.damp(scoutDroneRig.group.position.x, sd.x, 10, dt);
        scoutDroneRig.group.position.y = THREE.MathUtils.damp(scoutDroneRig.group.position.y, sd.y, 10, dt);
        scoutDroneRig.group.position.z = THREE.MathUtils.damp(
          scoutDroneRig.group.position.z,
          sd.z + 0.14 * Math.sin(elapsed * 4.5),
          10,
          dt
        );
        scoutDroneRig.group.rotation.z = sd.headingRad;
        scoutDroneRig.upperRotor.rotation.z = sd.rotorSpinRad;
        scoutDroneRig.lowerRotor.rotation.z = -sd.rotorSpinRad * 1.05;
        scoutDroneRig.scanCone.visible = scanVisibleRef.current;
        const droneCol = sd.aheadSlopeDeg > 18 ? '#f59e0b' : '#22d3ee';
        scoutDroneRig.statusMat.color.set(droneCol);
        scoutDroneRig.statusMat.emissive.set(droneCol);
      }

      // Update Dropped RF Breadcrumb Beacons Pool (Zero-GC)
      const beacons = m.lab.lavaTube.droppedBeacons;
      for (let i = 0; i < BEACON_POOL_MAX; i++) {
        const slot = beaconPool[i];
        if (i < beacons.length) {
          const b = beacons[i];
          slot.group.visible = true;
          slot.group.position.set(b.x, b.y, b.z);
          slot.ledMat.emissiveIntensity = 0.75 + 0.85 * Math.abs(Math.sin(elapsed * 3.5 + i));
        } else {
          slot.group.visible = false;
        }
      }

      // Wind & sandstorm physical buffeting on chassis (zero inside sheltered bay)
      const windBuffetAmp =
        hab.isSheltered
          ? 0
          : weather.condition === 'WIND'
          ? 0.045 * weather.intensity
          : weather.condition === 'SANDSTORM'
          ? 0.028 * weather.intensity
          : weather.condition === 'RAIN'
          ? 0.012 * weather.intensity
          : 0;
      const buffetX = windBuffetAmp * Math.sin(elapsed * 9.5);
      const buffetY = windBuffetAmp * Math.cos(elapsed * 7.8);

      const { pitchRad, rollRad } = targetPitchRollRef.current;
      heroRig.group.rotation.order = 'ZYX';
      heroRig.group.rotation.z = rig.headingRad;
      heroRig.group.rotation.x = THREE.MathUtils.damp(heroRig.group.rotation.x, pitchRad + buffetX, 10, dt);
      heroRig.group.rotation.y = THREE.MathUtils.damp(heroRig.group.rotation.y, rollRad + buffetY, 10, dt);

      // Update articulated joints (arms, forearms, claws, neck, head, rollers, headlight)
      const armPitchRad = -THREE.MathUtils.degToRad(rig.armPitchDeg);
      const forearmOffset = -0.78 - rig.armExtend * 0.72;
      const clawAngle = 0.08 + rig.gripperOpen * 0.42;

      for (const sh of heroRig.shoulderPivots) {
        sh.rotation.x = THREE.MathUtils.damp(sh.rotation.x, armPitchRad, 14, dt);
      }
      for (const fa of heroRig.forearmGroups) {
        fa.position.y = THREE.MathUtils.damp(fa.position.y, forearmOffset, 14, dt);
      }
      for (const cl of heroRig.leftClaws) {
        cl.rotation.z = THREE.MathUtils.damp(cl.rotation.z, -clawAngle, 16, dt);
      }
      for (const cr of heroRig.rightClaws) {
        cr.rotation.z = THREE.MathUtils.damp(cr.rotation.z, clawAngle, 16, dt);
      }

      // Stow/fold WALLY's dorsal solar wings upward when boarding, on ramp, or sheltered inside bay
      const foldWings = hab.isSheltered || hab.isOnRamp || hab.autoAction === 'BOARDING';
      const targetFoldAngle = foldWings ? 0.82 : 0;
      for (const { side, pivot } of heroRig.solarWingPivots) {
        pivot.rotation.y = THREE.MathUtils.damp(pivot.rotation.y, -side * targetFoldAngle, 7, dt);
      }

      heroRig.neckGroup.rotation.z = THREE.MathUtils.damp(
        heroRig.neckGroup.rotation.z,
        THREE.MathUtils.degToRad(rig.headYawDeg),
        14,
        dt
      );
      heroRig.headGroup.rotation.x = THREE.MathUtils.damp(
        heroRig.headGroup.rotation.x,
        -THREE.MathUtils.degToRad(rig.headPitchDeg),
        14,
        dt
      );

      for (const wp of heroRig.wheelPivots) {
        wp.rotation.x = rig.wheelSpinRad;
      }

      const inTube = m.lab.lavaTube.inside;
      const isDarkScene =
        inTube ||
        solar.sunElevationDeg < 10 ||
        solar.inShadow ||
        weather.condition === 'SANDSTORM' ||
        weather.condition === 'RAIN';

      if (heroRig.headLight) {
        heroRig.headLight.visible = rig.headlightOn;
        heroRig.headLight.intensity = inTube ? 190 : isDarkScene ? 135 : 42;
      }

      // Situational Expressive Binocular Eyes ("ojitos expresivos ante la situación")
      const isStraining =
        !m.lab.terramechanics.mobilityNominal ||
        m.lab.stability.tippingRisk === 'RIESGO_VUELCO' ||
        m.lab.faults.leftTrackFault ||
        m.lab.faults.imuDriftEnabled;
      const isWorried =
        comp.dangerLevel === 'CRÍTICO' ||
        comp.dangerLevel === 'PELIGROSO' ||
        weather.condition === 'SANDSTORM' ||
        weather.condition === 'RADIATION' ||
        (m.lab.launchWindow.active && m.lab.launchWindow.remainingS < 40);
      const nearDisc = m.lab.lastDiscovery
        ? Math.hypot(
            m.lab.lastDiscovery.position[0] - m.shipPos[0],
            m.lab.lastDiscovery.position[1] - m.shipPos[1]
          ) < 10
        : false;
      const isExcited =
        (hab.isSheltered && m.lab.launchWindow.launched) ||
        nearDisc ||
        hab.autoAction === 'BOARDING';

      // Organic blinking every ~4.3s (quick 140ms lid snap)
      const blinkCycle = elapsed % 4.3;
      const blinkClose = blinkCycle > 4.16 ? Math.sin(((blinkCycle - 4.16) / 0.14) * Math.PI) : 0;

      let targetEyeColor = isDarkScene ? '#a5f3fc' : '#22d3ee';
      let targetEyeEmissive = isDarkScene
        ? rig.headlightOn
          ? 3.4
          : 1.85
        : rig.headlightOn
        ? 0.9
        : 0.35;
      let targetHeadRoll = 0;
      let targetPupilScale = 1.0;

      if (isWorried) {
        targetEyeColor = '#fbbf24';
        targetEyeEmissive = Math.max(targetEyeEmissive, 1.35 + 0.4 * Math.sin(elapsed * 8));
        targetHeadRoll = 0.045 * Math.sin(elapsed * 9);
        targetPupilScale = 0.86;
      } else if (isStraining) {
        targetEyeColor = '#f97316';
        targetEyeEmissive = Math.max(targetEyeEmissive, 1.2);
        targetHeadRoll = -0.10;
        targetPupilScale = 0.82;
      } else if (isExcited) {
        targetEyeColor = '#34d399';
        targetEyeEmissive = Math.max(targetEyeEmissive, 1.45);
        targetHeadRoll = 0.09 * Math.sin(elapsed * 4.5);
        targetPupilScale = 1.15;
      } else if (inTube || isDarkScene) {
        targetEyeColor = '#a5f3fc';
        targetHeadRoll = 0.07 * Math.sin(elapsed * 1.4);
        targetPupilScale = 1.22;
      } else {
        targetHeadRoll = 0.04 * Math.sin(elapsed * 0.9);
      }

      heroRig.headGroup.rotation.y = THREE.MathUtils.damp(
        heroRig.headGroup.rotation.y,
        targetHeadRoll,
        8,
        dt
      );

      const pupilLookX =
        Math.sin(elapsed * 1.3) * 0.03 +
        THREE.MathUtils.clamp(rig.headYawDeg / 55, -1, 1) * 0.045;
      const pupilLookZ = isWorried ? -0.025 : isExcited ? 0.02 : 0;

      for (const eye of heroRig.eyePivots) {
        let eyeTilt = 0;
        let lidAngle = 0;
        if (isWorried) {
          // Classic worried WALL-E puppy-eye outer droop + furrowed upper brow
          eyeTilt = eye.side * 0.26;
          lidAngle = 0.28;
        } else if (isStraining) {
          // Asymmetric straining squint
          eyeTilt = eye.side > 0 ? 0.22 : -0.08;
          lidAngle = eye.side > 0 ? 0.42 : 0.18;
        } else if (isExcited) {
          // Happy uplifted outer corners, wide bright eyes
          eyeTilt = -eye.side * 0.14;
          lidAngle = -0.10;
        } else if (inTube || isDarkScene) {
          // Wide-eyed wonder in dark lava tubes / night
          eyeTilt = eye.side * 0.06;
          lidAngle = -0.16;
        } else {
          // Subtle curious tilt
          eyeTilt = eye.side * (0.04 + 0.03 * Math.sin(elapsed * 0.8));
          lidAngle = 0.02;
        }
        const finalLidAngle = lidAngle + blinkClose * 0.82;

        eye.pivot.rotation.y = THREE.MathUtils.damp(eye.pivot.rotation.y, eyeTilt, 10, dt);
        eye.eyelid.rotation.x = THREE.MathUtils.damp(eye.eyelid.rotation.x, finalLidAngle, 18, dt);
        eye.pupil.position.x = THREE.MathUtils.damp(eye.pupil.position.x, pupilLookX, 10, dt);
        eye.pupil.position.z = THREE.MathUtils.damp(eye.pupil.position.z, -0.02 + pupilLookZ, 10, dt);
        const curScale = THREE.MathUtils.damp(eye.pupil.scale.x, targetPupilScale, 10, dt);
        eye.pupil.scale.set(curScale, 1, curScale);
      }

      for (const lensMat of heroRig.eyeLensMats) {
        lensMat.color.set(targetEyeColor);
        lensMat.emissive.set(targetEyeColor);
        lensMat.emissiveIntensity = THREE.MathUtils.damp(
          lensMat.emissiveIntensity,
          targetEyeEmissive,
          8,
          dt
        );
      }
      if (heroRig.eyeGlowLight) {
        const targetEyeLight = isDarkScene ? (rig.headlightOn ? 4.8 : 2.2) : 0;
        heroRig.eyeGlowLight.intensity = THREE.MathUtils.damp(
          heroRig.eyeGlowLight.intensity,
          targetEyeLight,
          8,
          dt
        );
      }

      // Update Articulated Wheeled Cargo Cart & Rock Specimen Pool (Zero-GC)
      const showCart = m.phase === MissionPhase.SURFACE_OPS || m.lab.manualControlActive;
      cargoCartRig.group.visible = showCart;
      if (showCart) {
        const cartState = m.lab.cart;
        const cartSinkM = onMetalDeck ? 0 : sinkOffsetM * 0.65;
        cargoCartRig.group.position.x = THREE.MathUtils.damp(cargoCartRig.group.position.x, cartState.x, 14, dt);
        cargoCartRig.group.position.y = THREE.MathUtils.damp(cargoCartRig.group.position.y, cartState.y, 14, dt);
        cargoCartRig.group.position.z = THREE.MathUtils.damp(
          cargoCartRig.group.position.z,
          cartState.z - cartSinkM,
          14,
          dt
        );
        cargoCartRig.group.rotation.order = 'ZYX';
        cargoCartRig.group.rotation.z = cartState.headingRad;
        cargoCartRig.group.rotation.x = THREE.MathUtils.damp(
          cargoCartRig.group.rotation.x,
          -THREE.MathUtils.degToRad(cartState.pitchDeg),
          10,
          dt
        );
        for (const cwp of cargoCartRig.wheelPivots) {
          cwp.rotation.x = cartState.wheelSpinRad;
        }
        cargoCartRig.tailLightMat.emissiveIntensity = isDarkScene ? 2.2 : 0.7;

        const rocks = m.lab.cartRocks;
        for (let i = 0; i < cargoCartRig.rockPool.length; i++) {
          const slot = cargoCartRig.rockPool[i];
          if (i < rocks.length) {
            const spec = rocks[i];
            slot.mesh.visible = true;
            slot.mat.color.set(spec.mineralRich ? '#f59e0b' : '#64748b');
            const s = THREE.MathUtils.clamp(0.78 + spec.massKg * 0.04, 0.8, 1.32);
            slot.mesh.scale.set(s, s * 0.92, s * 0.86);
          } else {
            slot.mesh.visible = false;
          }
        }
      }

      // 3D Force Vector Arrows (Weight, Normal, Rolling Resistance, Drawbar Pull) — Zero-GC
      forceVectorsRig.root.visible = forcesVisibleRef.current;
      if (forceVectorsRig.root.visible) {
        forceVectorsRig.root.position.set(
          heroRig.group.position.x,
          heroRig.group.position.y,
          heroRig.group.position.z + 1.55
        );
        const f = m.lab.forces;
        const wLen = THREE.MathUtils.clamp(f.weightN / 420, 0.7, 3.8);
        const nLen = THREE.MathUtils.clamp(f.normalN / 420, 0.7, 3.8);
        const rLen = THREE.MathUtils.clamp(f.rollingResistanceN / 180, 0.4, 3.0);
        const tLen = THREE.MathUtils.clamp(Math.abs(f.drawbarPullN) / 360, 0.4, 3.8);

        // Gravity weight straight down (-Z)
        _forceDir.set(0, 0, -1);
        setArrowVector(forceVectorsRig.weight, _forceDir, wLen);

        // Surface Normal perpendicular to chassis pitch/roll
        _forceEuler.set(heroRig.group.rotation.x, heroRig.group.rotation.y, rig.headingRad, 'ZYX');
        _forceDir.set(0, 0, 1).applyEuler(_forceEuler);
        setArrowVector(forceVectorsRig.normal, _forceDir, nLen);

        // Rolling resistance opposing heading, Net Drawbar Pull along heading
        const fwdX = Math.sin(rig.headingRad);
        const fwdY = -Math.cos(rig.headingRad);
        _forceDir.set(-fwdX, -fwdY, 0);
        setArrowVector(forceVectorsRig.friction, _forceDir, rLen);
        _forceDir.set(f.drawbarPullN >= 0 ? fwdX : -fwdX, f.drawbarPullN >= 0 ? fwdY : -fwdY, 0);
        setArrowVector(forceVectorsRig.traction, _forceDir, tLen);
      }

      // Dynamic Solar Cycle Lighting & Shadow Tracking
      const azRad = THREE.MathUtils.degToRad(solar.sunAzimuthDeg);
      const elRad = THREE.MathUtils.degToRad(Math.max(4, solar.sunElevationDeg));
      const sunCos = Math.cos(elRad);
      const sunSin = Math.sin(elRad);
      const wx = heroRig.group.position.x;
      const wy = heroRig.group.position.z; // world Y = local Z
      const wz = -heroRig.group.position.y; // world Z = -local Y
      keyLight.target.position.set(wx, wy, wz);
      keyLight.position.set(
        wx + Math.cos(azRad) * sunCos * 64,
        wy + sunSin * 64,
        wz - Math.sin(azRad) * sunCos * 64
      );
      const dayFactor = inTube ? 0.03 : THREE.MathUtils.clamp((solar.sunElevationDeg + 6) / 36, 0, 1);
      keyLight.intensity = THREE.MathUtils.lerp(0.08, 1.75, dayFactor);
      hemiLight.intensity = THREE.MathUtils.lerp(inTube ? 0.10 : 0.20, 0.88, dayFactor);
      rimLight.intensity = THREE.MathUtils.lerp(0.32, 0.52, dayFactor);

      // Beacon danger indicator on WALL-E's antenna
      if (comp.dangerLevel === 'CRÍTICO') {
        const blink = 0.4 + 0.6 * Math.abs(Math.sin(elapsed * 8.0));
        heroRig.beaconMat.color.set('#ef4444');
        heroRig.beaconMat.emissive.set('#ef4444');
        heroRig.beaconMat.emissiveIntensity = blink * 1.4;
      } else if (comp.dangerLevel === 'PELIGROSO') {
        heroRig.beaconMat.color.set('#f97316');
        heroRig.beaconMat.emissive.set('#f97316');
        heroRig.beaconMat.emissiveIntensity = 1.0;
      } else if (comp.dangerLevel === 'PRECAUCIÓN') {
        heroRig.beaconMat.color.set('#f59e0b');
        heroRig.beaconMat.emissive.set('#f59e0b');
        heroRig.beaconMat.emissiveIntensity = 0.85;
      } else {
        heroRig.beaconMat.color.set('#22c55e');
        heroRig.beaconMat.emissive.set('#22c55e');
        heroRig.beaconMat.emissiveIntensity = 0.75;
      }

      // Live Line-of-Sight (LOS) Communication Beam (Direct vs Beacon/Drone Relay vs Occluded)
      const baseAntZ = terrainHeightAt(0, 0, m.destinationPlanet) + 9.8 + launchZOffset;
      const rAntX = heroRig.group.position.x;
      const rAntY = heroRig.group.position.y;
      const rAntZ = heroRig.group.position.z + 4.4;
      const comms = m.lab.commsLOS;
      if (comms.hasDirectBaseLOS) {
        losLine.visible = true;
        losMat.color.set('#22c55e');
        losMat.opacity = 0.52;
        losGeom.setDrawRange(0, 2);
        losPositions[0] = rAntX;
        losPositions[1] = rAntY;
        losPositions[2] = rAntZ;
        losPositions[3] = 0;
        losPositions[4] = 0;
        losPositions[5] = baseAntZ;
        losAttr.needsUpdate = true;
      } else if (comms.relayedViaDroneId) {
        const relayDrone = m.sraim.units.find((u) => u.unit_id === comms.relayedViaDroneId);
        const relayBeacon = m.lab.lavaTube.droppedBeacons.find((b) => b.id === comms.relayedViaDroneId);
        if (relayDrone || relayBeacon) {
          const rx = relayDrone ? relayDrone.position[0] : relayBeacon!.x;
          const ry = relayDrone ? relayDrone.position[1] : relayBeacon!.y;
          const rz = relayDrone
            ? terrainHeightAt(rx, ry, m.destinationPlanet) + 2.4
            : relayBeacon!.z + 1.24;
          losLine.visible = true;
          losMat.color.set(relayBeacon ? '#22d3ee' : '#06b6d4');
          losMat.opacity = 0.82;
          losGeom.setDrawRange(0, 4);
          losPositions[0] = rAntX;
          losPositions[1] = rAntY;
          losPositions[2] = rAntZ;
          losPositions[3] = rx;
          losPositions[4] = ry;
          losPositions[5] = rz;
          losPositions[6] = rx;
          losPositions[7] = ry;
          losPositions[8] = rz;
          losPositions[9] = 0;
          losPositions[10] = 0;
          losPositions[11] = baseAntZ;
          losAttr.needsUpdate = true;
        } else {
          losLine.visible = false;
        }
      } else {
        // Occluded / Blackout link shown faintly in crimson toward base
        losLine.visible = true;
        losMat.color.set('#ef4444');
        losMat.opacity = 0.28;
        losGeom.setDrawRange(0, 2);
        losPositions[0] = rAntX;
        losPositions[1] = rAntY;
        losPositions[2] = rAntZ;
        losPositions[3] = 0;
        losPositions[4] = 0;
        losPositions[5] = baseAntZ;
        losAttr.needsUpdate = true;
      }

      // Atmospheric Fog & Sky adaptation to active Weather, Lava Tube Cavern & Solar Night Cycle
      const baseAtmo = getPlanetAtmosphere(m.destinationPlanet);
      _baseSkyColor.set(baseAtmo.sky).lerp(_nightSkyColor, 1 - dayFactor);
      let targetFogDensity = inTube ? 0.052 : baseAtmo.fogDensity;
      if (inTube) {
        _targetSkyColor.copy(_nightSkyColor);
      } else if (weather.condition === 'SANDSTORM') {
        _targetSkyColor.copy(_baseSkyColor).lerp(_sandSkyColor, 0.82 * weather.intensity);
        targetFogDensity = baseAtmo.fogDensity + 0.036 * weather.intensity;
      } else if (weather.condition === 'RAIN') {
        _targetSkyColor.copy(_baseSkyColor).lerp(_rainSkyColor, 0.85 * weather.intensity);
        targetFogDensity = baseAtmo.fogDensity + 0.022 * weather.intensity;
      } else if (weather.condition === 'WIND') {
        _targetSkyColor.copy(_baseSkyColor).lerp(_windSkyColor, 0.55 * weather.intensity);
        targetFogDensity = baseAtmo.fogDensity + 0.008 * weather.intensity;
      } else if (weather.condition === 'RADIATION') {
        _targetSkyColor.copy(_baseSkyColor).lerp(_radSkyColor, 0.78 * weather.intensity);
        targetFogDensity = baseAtmo.fogDensity + 0.015 * weather.intensity;
      } else {
        _targetSkyColor.copy(_baseSkyColor);
      }

      if (scene.background instanceof THREE.Color) {
        scene.background.lerp(_targetSkyColor, Math.min(1, dt * 4));
      }
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.lerp(_targetSkyColor, Math.min(1, dt * 4));
        scene.fog.density = THREE.MathUtils.damp(scene.fog.density, targetFogDensity, 4, dt);
      }

      // Update 3D Weather Particles & Streaks centered around WALL-E
      const sxLocal = heroRig.group.position.x;
      const syLocal = heroRig.group.position.y;
      const szLocal = heroRig.group.position.z;
      const windRad = (weather.windDirectionDeg * Math.PI) / 180;
      const wDirX = Math.cos(windRad);
      const wDirY = Math.sin(windRad);

      if (weather.condition === 'SANDSTORM' || weather.condition === 'RADIATION') {
        weatherPoints.visible = true;
        const activeCount = Math.max(120, Math.floor(WEATHER_PT_COUNT * (0.35 + 0.65 * weather.intensity)));
        weatherPtGeom.setDrawRange(0, activeCount);

        if (weather.condition === 'SANDSTORM') {
          weatherPtMat.color.set('#f59e0b');
          weatherPtMat.size = 0.36;
          weatherPtMat.opacity = 0.45 + 0.42 * weather.intensity;
          const speed = 12 + weather.windSpeedMs * 0.65;
          for (let i = 0; i < activeCount; i++) {
            const idx = i * 3;
            let ox = weatherPtOffsets[idx] + wDirX * speed * dt;
            let oy = weatherPtOffsets[idx + 1] + wDirY * speed * dt;
            let oz = weatherPtOffsets[idx + 2] + Math.sin(elapsed * 4 + weatherPtSeeds[i] * 10) * 1.4 * dt;
            if (ox > 22) ox -= 44; else if (ox < -22) ox += 44;
            if (oy > 22) oy -= 44; else if (oy < -22) oy += 44;
            if (oz > 13) oz = 0.2; else if (oz < -0.5) oz = 11.5;
            weatherPtOffsets[idx] = ox;
            weatherPtOffsets[idx + 1] = oy;
            weatherPtOffsets[idx + 2] = oz;

            weatherPtPositions[idx] = sxLocal + ox;
            weatherPtPositions[idx + 1] = syLocal + oy;
            weatherPtPositions[idx + 2] = szLocal + oz;
          }
        } else {
          // RADIATION: erratic upward ionizing particles
          weatherPtMat.color.set('#f43f5e');
          weatherPtMat.size = 0.28;
          weatherPtMat.opacity = 0.5 + 0.45 * weather.intensity;
          const drift = 4.5 + 5.0 * weather.intensity;
          for (let i = 0; i < activeCount; i++) {
            const idx = i * 3;
            let ox = weatherPtOffsets[idx] + Math.cos(elapsed * 3.1 + i) * 2.5 * dt;
            let oy = weatherPtOffsets[idx + 1] + Math.sin(elapsed * 2.7 + i) * 2.5 * dt;
            let oz = weatherPtOffsets[idx + 2] + drift * dt;
            if (ox > 22) ox -= 44; else if (ox < -22) ox += 44;
            if (oy > 22) oy -= 44; else if (oy < -22) oy += 44;
            if (oz > 14) oz = -0.3;
            weatherPtOffsets[idx] = ox;
            weatherPtOffsets[idx + 1] = oy;
            weatherPtOffsets[idx + 2] = oz;

            weatherPtPositions[idx] = sxLocal + ox;
            weatherPtPositions[idx + 1] = syLocal + oy;
            weatherPtPositions[idx + 2] = szLocal + oz;
          }
        }
        weatherPtAttr.needsUpdate = true;
      } else {
        weatherPoints.visible = false;
      }

      if (weather.condition === 'RAIN' || weather.condition === 'WIND' || weather.condition === 'SANDSTORM') {
        weatherLines.visible = true;
        const activeLines =
          weather.condition === 'SANDSTORM'
            ? Math.floor(WEATHER_LINE_COUNT * 0.45 * weather.intensity)
            : Math.max(100, Math.floor(WEATHER_LINE_COUNT * (0.35 + 0.65 * weather.intensity)));
        weatherLineGeom.setDrawRange(0, activeLines * 2);

        if (weather.condition === 'RAIN') {
          weatherLineMat.color.set('#7dd3fc');
          weatherLineMat.opacity = 0.45 + 0.4 * weather.intensity;
          const fallSpeed = 24 + 14 * weather.intensity;
          const windSkew = weather.windSpeedMs * 0.25;
          for (let i = 0; i < activeLines; i++) {
            const oIdx = i * 3;
            let ox = weatherLineOffsets[oIdx] + wDirX * windSkew * dt;
            let oy = weatherLineOffsets[oIdx + 1] + wDirY * windSkew * dt;
            let oz = weatherLineOffsets[oIdx + 2] - fallSpeed * dt;
            if (ox > 22) ox -= 44; else if (ox < -22) ox += 44;
            if (oy > 22) oy -= 44; else if (oy < -22) oy += 44;
            if (oz < -0.5) oz = 15.5;
            weatherLineOffsets[oIdx] = ox;
            weatherLineOffsets[oIdx + 1] = oy;
            weatherLineOffsets[oIdx + 2] = oz;

            const vIdx = i * 6;
            const px = sxLocal + ox;
            const py = syLocal + oy;
            const pz = szLocal + oz;
            weatherLinePositions[vIdx] = px;
            weatherLinePositions[vIdx + 1] = py;
            weatherLinePositions[vIdx + 2] = pz;
            weatherLinePositions[vIdx + 3] = px - wDirX * 0.25;
            weatherLinePositions[vIdx + 4] = py - wDirY * 0.25;
            weatherLinePositions[vIdx + 5] = pz + 1.15;
          }
        } else {
          // WIND or SANDSTORM horizontal gust streaks
          weatherLineMat.color.set(weather.condition === 'SANDSTORM' ? '#fbbf24' : '#cbd5e1');
          weatherLineMat.opacity = weather.condition === 'SANDSTORM' ? 0.38 : 0.32 + 0.35 * weather.intensity;
          const gustSpeed = 18 + weather.windSpeedMs * 0.85;
          const streakLen = 1.6 + weather.intensity * 2.2;
          for (let i = 0; i < activeLines; i++) {
            const oIdx = i * 3;
            let ox = weatherLineOffsets[oIdx] + wDirX * gustSpeed * dt;
            let oy = weatherLineOffsets[oIdx + 1] + wDirY * gustSpeed * dt;
            const oz = weatherLineOffsets[oIdx + 2];
            if (ox > 22) ox -= 44; else if (ox < -22) ox += 44;
            if (oy > 22) oy -= 44; else if (oy < -22) oy += 44;
            weatherLineOffsets[oIdx] = ox;
            weatherLineOffsets[oIdx + 1] = oy;

            const vIdx = i * 6;
            const px = sxLocal + ox;
            const py = syLocal + oy;
            const pz = szLocal + Math.min(oz, 12);
            weatherLinePositions[vIdx] = px;
            weatherLinePositions[vIdx + 1] = py;
            weatherLinePositions[vIdx + 2] = pz;
            weatherLinePositions[vIdx + 3] = px - wDirX * streakLen;
            weatherLinePositions[vIdx + 4] = py - wDirY * streakLen;
            weatherLinePositions[vIdx + 5] = pz;
          }
        }
        weatherLineAttr.needsUpdate = true;
      } else {
        weatherLines.visible = false;
      }

      // Animate planetary geyser / fumarole / CO2 plumes (Zero-GC)
      const plumeFeats = m.lab.surfaceFeatures.filter((f) => f.hasPlume);
      if (plumeFeats.length > 0 && layers.showObstacles) {
        plumePoints.visible = true;
        plumeMat.color.set(m.destinationPlanet.name === 'venus' ? '#fde047' : '#bae6fd');
        for (let i = 0; i < PLUME_PT_COUNT; i++) {
          const feat = plumeFeats[i % plumeFeats.length];
          const idx = i * 3;
          let pz = plumeOffsets[idx + 2] + dt * (2.6 + (i % 5) * 0.35);
          if (pz > 5.4) pz = 0.9;
          plumeOffsets[idx + 2] = pz;
          const spread = 0.16 * pz;
          plumePositions[idx] = feat.position[0] + plumeOffsets[idx] * spread + Math.sin(elapsed * 2 + i) * 0.14;
          plumePositions[idx + 1] = feat.position[1] + plumeOffsets[idx + 1] * spread + Math.cos(elapsed * 2 + i) * 0.14;
          plumePositions[idx + 2] = feat.position[2] + pz;
        }
        plumeAttr.needsUpdate = true;
      } else {
        plumePoints.visible = false;
      }

      if (heroRig.scanRing) {
        heroRig.scanRing.visible = scanVisibleRef.current;
        if (heroRig.scanRing.visible) {
          const pulse = 0.88 + 0.16 * Math.sin(elapsed * 3.0);
          heroRig.scanRing.scale.set(pulse, pulse, 1);
        }
      }

      // Camera rendering & presets
      const mode = cameraModeRef.current;
      if (mode === 'eye_cam' && heroRig.eyeCamera) {
        heroRig.group.updateMatrixWorld(true);
        heroRig.eyeCamera.aspect = camera.aspect;
        heroRig.eyeCamera.updateProjectionMatrix();
        if (heroRig.scanRing) heroRig.scanRing.visible = false;
        renderer.render(scene, heroRig.eyeCamera);
      } else if (mode === 'drone_cam' && sd.deployed) {
        scoutDroneRig.group.updateMatrixWorld(true);
        scoutDroneRig.droneCamera.aspect = camera.aspect;
        scoutDroneRig.droneCamera.updateProjectionMatrix();
        const prevCone = scoutDroneRig.scanCone.visible;
        scoutDroneRig.scanCone.visible = false;
        renderer.render(scene, scoutDroneRig.droneCamera);
        scoutDroneRig.scanCone.visible = prevCone;
      } else {
        // Convert ship local (x, y, z) inside worldGroup (-90deg X) to Three.js world (x, z, -y)
        const sx = heroRig.group.position.x;
        const sy = heroRig.group.position.z;
        const sz = -heroRig.group.position.y;

        if (mode === 'follow_ship') {
          // Behind WALL-E along -forward direction
          const fwdX = Math.sin(rig.headingRad);
          const fwdZ = Math.cos(rig.headingRad); // because world Z = -local Y, local fwdY = -cos(h) => world fwdZ = +cos(h)
          _targetCamPos.set(sx - fwdX * 9.5, sy + 5.6, sz - fwdZ * 9.5);
          _targetCtrl.set(sx + fwdX * 3.0, sy + 2.0, sz + fwdZ * 3.0);
          camera.position.x = THREE.MathUtils.damp(camera.position.x, _targetCamPos.x, 7, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, _targetCamPos.y, 7, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, _targetCamPos.z, 7, dt);
          controls.target.x = THREE.MathUtils.damp(controls.target.x, _targetCtrl.x, 9, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, _targetCtrl.y, 9, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, _targetCtrl.z, 9, dt);
        } else if (cameraMoveRef.current.active) {
          const preset = cameraMoveRef.current.preset;
          if (preset === 'orbital') {
            _targetCamPos.set(sx + 18.0, sy + 13.0, sz + 20.0);
            _targetCtrl.set(sx, sy + 1.8, sz);
          } else if (preset === 'slam_top') {
            _targetCamPos.set(sx, sy + 64.0, sz + 10.0);
            _targetCtrl.set(sx, sy, sz);
          }
          camera.position.x = THREE.MathUtils.damp(camera.position.x, _targetCamPos.x, 6, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, _targetCamPos.y, 6, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, _targetCamPos.z, 6, dt);
          controls.target.x = THREE.MathUtils.damp(controls.target.x, _targetCtrl.x, 7, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, _targetCtrl.y, 7, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, _targetCtrl.z, 7, dt);

          if (camera.position.distanceTo(_targetCamPos) < 0.12) {
            cameraMoveRef.current.active = false;
          }
        }

        controls.update();
        renderer.render(scene, camera);
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = entry.contentRect.width;
        const h = entry.contentRect.height;
        if (w > 0 && h > 0) {
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
        }
      }
    });
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', cancelCameraScript);
      controls.dispose();
      envTexture.dispose();
      disposeObject3D(scene);
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneCtxRef.current = null;
    };
  }, []);

  // Expose Eye-Cam photo capture & full viewport PNG export
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;

    if (onExportViewportRef) {
      onExportViewportRef(() => {
        const m = missionRef.current;
        const activeCam =
          cameraModeRef.current === 'eye_cam' && ctx.heroRig.eyeCamera
            ? ctx.heroRig.eyeCamera
            : cameraModeRef.current === 'drone_cam' && m.lab.scoutDrone.deployed
            ? ctx.scoutDroneRig.droneCamera
            : ctx.camera;
        ctx.renderer.render(ctx.scene, activeCam);
        const url = ctx.renderer.domElement.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = url;
        a.download = `wall-e_${m.destinationPlanet.name}_t${m.t}.png`;
        a.click();
      });
    }

    if (onCapturePhotoRef) {
      onCapturePhotoRef((caption?: string): CapturedPhoto | null => {
        const m = missionRef.current;
        const useDroneCam = cameraModeRef.current === 'drone_cam' && m.lab.scoutDrone.deployed;
        const activeCam = useDroneCam ? ctx.scoutDroneRig.droneCamera : ctx.heroRig.eyeCamera;
        if (!activeCam) return null;

        if (useDroneCam) {
          ctx.scoutDroneRig.group.updateMatrixWorld(true);
        } else {
          ctx.heroRig.group.updateMatrixWorld(true);
        }
        activeCam.aspect = ctx.camera.aspect;
        activeCam.updateProjectionMatrix();

        const wasRingVisible = ctx.heroRig.scanRing?.visible ?? false;
        if (ctx.heroRig.scanRing) ctx.heroRig.scanRing.visible = false;

        ctx.renderer.render(ctx.scene, activeCam);
        const dataUrl = ctx.renderer.domElement.toDataURL('image/jpeg', 0.85);

        if (ctx.heroRig.scanRing) ctx.heroRig.scanRing.visible = wasRingVisible;

        const targetInfo = m.nearestTargetInfo();
        const headingDeg = ((m.lab.rig.headingRad * 180) / Math.PI + 360) % 360;
        let nearestFeat: SurfaceFeature | null = null;
        let bestFeatDist = 14;
        for (const f of m.lab.surfaceFeatures) {
          const d = Math.hypot(f.position[0] - m.shipPos[0], f.position[1] - m.shipPos[1]);
          if (d < bestFeatDist) {
            bestFeatDist = d;
            nearestFeat = f;
          }
        }
        const spec = m.getCartPreviewSpectrum();
        return {
          id: `CAM-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          timestamp_t: m.t,
          dataUrl,
          planet: m.destinationPlanet.name,
          x: Number(m.shipPos[0].toFixed(1)),
          y: Number(m.shipPos[1].toFixed(1)),
          z: Number(m.shipPos[2].toFixed(2)),
          headingDeg: Number(headingDeg.toFixed(0)),
          sensorMode: m.lab.sensorMode,
          caption: caption || (useDroneCam
            ? `Vista aérea ${m.lab.scoutDrone.vehicleLabel} · Pendiente ${m.lab.scoutDrone.aheadSlopeDeg}°`
            : `Cerca de ${targetInfo.name} (${targetInfo.distanceM.toFixed(1)} m)`),
          meta: {
            ambientTempC: m.lab.solarThermal.ambientTempC,
            weather: m.lab.weather.condition,
            nearestFeatureName: nearestFeat?.name ?? m.lab.lastDiscovery?.name ?? null,
            nearestFeatureComposition: nearestFeat?.elementComposition ?? m.lab.lastDiscovery?.elementComposition ?? null,
            nearestFeatureNote: nearestFeat?.scientificNote ?? m.lab.lastDiscovery?.scientificNote ?? null,
            dominantMineral: spec.dominantMineral,
            peaks: spec.peaks.map((p) => ({ ...p })),
          },
        };
      });
    }
  }, [onCapturePhotoRef, onExportViewportRef]);

  // Update atmosphere, terrain, landmarks, surface features, obstacles, SLAM cloud, trajectories, and drones
  const collectedCount = mission.lab.obstacles.filter((o) => o.collected).length;
  const featuresSignature = mission.lab.surfaceFeatures
    .map((f) => (f.scanned ? 1 : 0) + (f.sampled ? 2 : 0))
    .join('');
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    const { dynamicGroup, scene, maxAnisotropy } = ctx;

    while (dynamicGroup.children.length > 0) {
      const child = dynamicGroup.children[0];
      dynamicGroup.remove(child);
      disposeObject3D(child);
    }

    const origin = mission.originPlanet;
    const dest = mission.destinationPlanet;

    // Atmosphere & Fog per planet
    const atmo = getPlanetAtmosphere(dest);
    scene.background = new THREE.Color(atmo.sky);
    scene.fog = new THREE.FogExp2(atmo.sky, atmo.fogDensity);

    // 1. Vast continuous planetary terrain
    dynamicGroup.add(buildTerrainMesh(dest, maxAnisotropy, 92));
    if (layers.showRfHeatmap) {
      dynamicGroup.add(buildRfHeatmapMesh(mission));
    }

    // 2. Base Lander Outpost + Scientific Landmarks
    const landerRig = buildBaseLanderOutpost(dest);
    landerRig.rampPivot.rotation.x = mission.lab.habitat.rampOpen
      ? landerRig.deployedRampAngle
      : landerRig.closedRampAngle;
    ctx.landerRigRef.current = landerRig;
    dynamicGroup.add(landerRig.group);
    for (const lm of mission.lab.landmarks) {
      if (lm.kind === 'lander') continue;
      const accent =
        lm.kind === 'mineral_vein'
          ? '#f59e0b'
          : lm.kind === 'ice_deposit'
          ? '#38bdf8'
          : '#a78bfa';

      const pole = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(lm.position[0], lm.position[1], lm.position[2]),
          new THREE.Vector3(lm.position[0], lm.position[1], lm.position[2] + 5.0),
        ]),
        new THREE.LineBasicMaterial({ color: accent })
      );
      dynamicGroup.add(pole);

      const beacon = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.45, 0),
        new THREE.MeshStandardMaterial({
          color: accent,
          emissive: accent,
          emissiveIntensity: 0.75,
        })
      );
      beacon.position.set(lm.position[0], lm.position[1], lm.position[2] + 5.2);
      dynamicGroup.add(beacon);

      const label = makeLabelSprite(lm.name, `${lm.position[0].toFixed(0)}, ${lm.position[1].toFixed(0)}m`, accent);
      label.position.set(lm.position[0], lm.position[1], lm.position[2] + 6.6);
      dynamicGroup.add(label);
    }

    // 2b. Planet-Specific Geological & Scientific Surface Features
    if (layers.showObstacles) {
      for (const feat of mission.lab.surfaceFeatures) {
        dynamicGroup.add(buildSurfaceFeatureMesh(feat));
      }
    }

    // 3. Uncollected Regolith Obstacles & Mineral Veins (InstancedMesh)
    const activeObstacles = mission.lab.obstacles.filter((o) => !o.collected);
    if (layers.showObstacles && activeObstacles.length > 0) {
      const rockGeom = new THREE.DodecahedronGeometry(1, 0);
      const rockMat = new THREE.MeshStandardMaterial({
        roughness: 0.88,
        metalness: 0.12,
      });
      const instancedRocks = new THREE.InstancedMesh(rockGeom, rockMat, activeObstacles.length);
      instancedRocks.castShadow = true;
      instancedRocks.receiveShadow = true;
      const dummy = new THREE.Object3D();
      const color = new THREE.Color();

      activeObstacles.forEach((obs, idx) => {
        dummy.position.set(obs.position[0], obs.position[1], obs.position[2] + obs.radius * 0.45);
        dummy.scale.set(obs.radius, obs.radius * 0.9, obs.radius * obs.scaleY);
        dummy.rotation.set(idx * 0.5, idx * 0.7, idx * 0.3);
        dummy.updateMatrix();
        instancedRocks.setMatrixAt(idx, dummy.matrix);
        color.set(obs.mineralRich ? '#d97706' : '#475569');
        instancedRocks.setColorAt(idx, color);
      });
      instancedRocks.instanceMatrix.needsUpdate = true;
      if (instancedRocks.instanceColor) instancedRocks.instanceColor.needsUpdate = true;
      instancedRocks.computeBoundingSphere();
      dynamicGroup.add(instancedRocks);
    }

    // 4. 3D SLAM Point Cloud
    if (layers.showSlam && mission.lab.slamPoints.length > 0) {
      const pts = mission.lab.slamPoints;
      const positions = new Float32Array(pts.length * 3);
      const colors = new Float32Array(pts.length * 3);
      const cTerrain = new THREE.Color('#06b6d4');
      const cObs = new THREE.Color('#94a3b8');
      const cMineral = new THREE.Color('#f59e0b');

      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        positions[i * 3] = p.x;
        positions[i * 3 + 1] = p.y;
        positions[i * 3 + 2] = p.z;
        const c = p.kind === 'mineral' ? cMineral : p.kind === 'obstacle' ? cObs : cTerrain;
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }
      const pcGeom = new THREE.BufferGeometry();
      pcGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      pcGeom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      dynamicGroup.add(
        new THREE.Points(
          pcGeom,
          new THREE.PointsMaterial({ size: 0.18, vertexColors: true, transparent: true, opacity: 0.85 })
        )
      );
    }

    // 5. Interplanetary transfer arc & SRM spiral
    if (origin.name !== dest.name) {
      const arcPts = buildTransferTrajectory(origin, dest, 40).map(
        (p) => new THREE.Vector3(p[0], p[1], p[2])
      );
      const arcLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(arcPts),
        new THREE.LineDashedMaterial({ color: '#f59e0b', dashSize: 0.45, gapSize: 0.25 })
      );
      arcLine.computeLineDistances();
      dynamicGroup.add(arcLine);
    }

    const spiralPts = buildSrmTrajectory(mission.srm, mission.config.steps).map(
      (p) => new THREE.Vector3(p[0], p[1], p[2])
    );
    const spiralLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(spiralPts),
      new THREE.LineDashedMaterial({ color: '#06b6d4', dashSize: 0.55, gapSize: 0.25 })
    );
    spiralLine.computeLineDistances();
    dynamicGroup.add(spiralLine);

    // 6. Replicated SRAIM drone units + Swarm Mesh Links
    const pos = shipOverridePos ?? mission.shipPos;
    targetShipRef.current = pos;
    targetPitchRollRef.current = {
      pitchRad: -THREE.MathUtils.degToRad(mission.lab.hilFrame.imu_pitch_deg),
      rollRad: THREE.MathUtils.degToRad(mission.lab.hilFrame.imu_roll_deg),
    };

    const relayUnits = mission.sraim.units.filter((u) => u.role === 'RELAY_DRONE');
    for (const unit of mission.sraim.units) {
      const uz = terrainHeightAt(unit.position[0], unit.position[1], dest) + 0.35;
      const droneRig = buildWalleShipGroup(unit.scale, false);
      droneRig.group.position.set(unit.position[0], unit.position[1], uz);
      dynamicGroup.add(droneRig.group);

      const label = makeLabelSprite(unit.unit_id, unit.role);
      label.position.set(unit.position[0], unit.position[1], uz + 1.9);
      dynamicGroup.add(label);

      if (layers.showMeshLinks && !mission.lab.commsBlackout) {
        const anchor =
          relayUnits.length > 0 && unit.role !== 'RELAY_DRONE'
            ? [
                relayUnits[0].position[0],
                relayUnits[0].position[1],
                terrainHeightAt(relayUnits[0].position[0], relayUnits[0].position[1], dest) + 1.1,
              ]
            : [pos[0], pos[1], pos[2] + 1.2];
        const linkGeom = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(anchor[0], anchor[1], anchor[2]),
          new THREE.Vector3(unit.position[0], unit.position[1], uz + 0.9),
        ]);
        const linkColor = unit.role === 'RELAY_DRONE' ? '#22c55e' : '#38bdf8';
        dynamicGroup.add(
          new THREE.Line(
            linkGeom,
            new THREE.LineBasicMaterial({ color: linkColor, transparent: true, opacity: 0.55 })
          )
        );
      }
    }

    if (layers.showMeshLinks && mission.lab.commsBlackout && relayUnits.length > 0) {
      for (const r of relayUnits) {
        const rz = terrainHeightAt(r.position[0], r.position[1], dest) + 0.35;
        const linkGeom = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(pos[0], pos[1], pos[2] + 1.2),
          new THREE.Vector3(r.position[0], r.position[1], rz + 0.9),
        ]);
        dynamicGroup.add(
          new THREE.Line(
            linkGeom,
            new THREE.LineBasicMaterial({ color: '#22c55e', transparent: true, opacity: 0.85 })
          )
        );
      }
    }
  }, [
    mission,
    mission.t,
    mission.phase,
    mission.config.origin,
    mission.config.destination,
    mission.config.steps,
    mission.shipPos[0],
    mission.shipPos[1],
    mission.sraim.units.length,
    mission.lab.slamPoints.length,
    mission.lab.commsBlackout,
    mission.lab.rfVersion,
    mission.lab.weather.condition,
    collectedCount,
    featuresSignature,
    shipOverridePos,
    layers.showSlam,
    layers.showObstacles,
    layers.showMeshLinks,
    layers.showRfHeatmap,
  ]);

  // Keep targetShipRef synced on fast keyboard driving ticks without tearing down world meshes
  useEffect(() => {
    targetShipRef.current = shipOverridePos ?? mission.shipPos;
    targetPitchRollRef.current = {
      pitchRad: -THREE.MathUtils.degToRad(mission.lab.hilFrame.imu_pitch_deg),
      rollRad: THREE.MathUtils.degToRad(mission.lab.hilFrame.imu_roll_deg),
    };
  }, [
    mission.shipPos[0],
    mission.shipPos[1],
    mission.shipPos[2],
    mission.lab.hilFrame.imu_pitch_deg,
    mission.lab.hilFrame.imu_roll_deg,
    shipOverridePos,
  ]);

  return (
    <div
      ref={containerRef}
      style={{ width: '100%', height: '100%', minHeight: '420px', position: 'relative' }}
    />
  );
};
