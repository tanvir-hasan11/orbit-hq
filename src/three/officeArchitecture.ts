import * as THREE from 'three';
import { CONFERENCE_ROOM, DEPARTMENTS } from '../shared/orgData.ts';
import type { DepartmentId, EmployeeRecord } from '../shared/types.ts';
import {
  getDestinationContext,
  gridToWorld,
  type LightingMoodId,
  OFFICE_DEPTH,
  OFFICE_WIDTH,
} from './officeMath.ts';
import { createSignTexture, type OfficeTexturePack } from './proceduralTextures.ts';

export interface OfficeArchitectureHandle {
  group: THREE.Group;
  holoCoreGroup: THREE.Group;
  holoRingMesh: THREE.Mesh;
  interactiveHotspots: THREE.Object3D[];
  setMood: (mood: LightingMoodId) => void;
  update: (elapsed: number, conferenceActive: boolean, hasActiveWork?: boolean) => void;
  dispose: () => void;
}

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _v = new THREE.Vector3();

function getDepartmentMonitorVariant(dept: DepartmentId): 0 | 1 | 2 | 3 {
  switch (dept) {
    case 'eng':
      return 0; // Code IDE
    case 'product':
      return 2; // Design / UX Canvas
    case 'ai':
    case 'ops':
      return 3; // AI Orchestration Graph
    default:
      return 1; // Executive / Finance / Sales / Growth Analytics Dashboard
  }
}

interface SkyMoodUniforms {
  top: number;
  mid: number;
  horizon: number;
  bottom: number;
  sunDir: [number, number, number];
  sunColor: number;
  sunStrength: number;
  skylineWindowEmissive: number;
  skylineTint: number;
  sunbeamColor: number;
  sunbeamOpacity: number;
  pendantEmissive: number;
  ceilingEmissive: number;
  outerApronColor: number;
}

const ARCHITECTURE_MOODS: Record<LightingMoodId, SkyMoodUniforms> = {
  studio: {
    top: 0x16253b,
    mid: 0x334b6b,
    horizon: 0x8d8c8b,
    bottom: 0x141a24,
    sunDir: [0.46, 0.42, -0.78],
    sunColor: 0xffe4bc,
    sunStrength: 0.42,
    skylineWindowEmissive: 0.55,
    skylineTint: 0x5c6e85,
    sunbeamColor: 0xffe6bd,
    sunbeamOpacity: 0.032,
    pendantEmissive: 0.85,
    ceilingEmissive: 0.72,
    outerApronColor: 0x18202c,
  },
  daylight: {
    top: 0x204d8c,
    mid: 0x5282b8,
    horizon: 0xb7c9db,
    bottom: 0x2a384a,
    sunDir: [0.35, 0.65, -0.66],
    sunColor: 0xfff3de,
    sunStrength: 0.58,
    skylineWindowEmissive: 0.16,
    skylineTint: 0x859bb5,
    sunbeamColor: 0xfff0d4,
    sunbeamOpacity: 0.048,
    pendantEmissive: 0.55,
    ceilingEmissive: 0.68,
    outerApronColor: 0x314054,
  },
  golden: {
    top: 0x1b1d3b,
    mid: 0x6b3e4a,
    horizon: 0xd1814c,
    bottom: 0x19121c,
    sunDir: [0.58, 0.18, -0.79],
    sunColor: 0xffa854,
    sunStrength: 0.88,
    skylineWindowEmissive: 0.92,
    skylineTint: 0x7a6260,
    sunbeamColor: 0xffa452,
    sunbeamOpacity: 0.075,
    pendantEmissive: 1.15,
    ceilingEmissive: 0.78,
    outerApronColor: 0x1d1620,
  },
  midnight: {
    top: 0x040710,
    mid: 0x0a1324,
    horizon: 0x16243d,
    bottom: 0x04070e,
    sunDir: [-0.4, 0.34, -0.84],
    sunColor: 0x8cadde,
    sunStrength: 0.22,
    skylineWindowEmissive: 1.25,
    skylineTint: 0x3a4a63,
    sunbeamColor: 0x6c96db,
    sunbeamOpacity: 0.025,
    pendantEmissive: 1.45,
    ceilingEmissive: 0.92,
    outerApronColor: 0x070b14,
  },
};

export function buildOfficeArchitecture(
  employees: EmployeeRecord[],
  textures: OfficeTexturePack,
  maxAnisotropy: number,
  isSoftwareGl: boolean
): OfficeArchitectureHandle {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const interactiveHotspots: THREE.Object3D[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // =========================================================================
  // 0. ATMOSPHERIC 360-DEGREE GRADIENT SKY DOME (SHADER)
  // =========================================================================
  const initMood = ARCHITECTURE_MOODS.studio;
  const skyMat = trackMat(
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTopColor: { value: new THREE.Color(initMood.top) },
        uMidColor: { value: new THREE.Color(initMood.mid) },
        uHorizonColor: { value: new THREE.Color(initMood.horizon) },
        uBottomColor: { value: new THREE.Color(initMood.bottom) },
        uSunDir: { value: new THREE.Vector3(...initMood.sunDir).normalize() },
        uSunColor: { value: new THREE.Color(initMood.sunColor) },
        uSunStrength: { value: initMood.sunStrength },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uMidColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uBottomColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uSunStrength;
        varying vec3 vWorldDir;

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = dir.y;
          vec3 sky;
          if (h >= 0.0) {
            float midMix = smoothstep(0.0, 0.24, h);
            float topMix = smoothstep(0.20, 0.85, h);
            sky = mix(uHorizonColor, uMidColor, midMix);
            sky = mix(sky, uTopColor, topMix);
          } else {
            sky = mix(uHorizonColor, uBottomColor, smoothstep(0.0, -0.32, h));
          }

          // Atmospheric sun halo + crisp solar disc glow
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float softGlow = pow(sunDot, 7.0) * 0.36 * uSunStrength;
          float tightGlow = pow(sunDot, 96.0) * 0.85 * uSunStrength;
          sky += uSunColor * (softGlow + tightGlow);

          gl_FragColor = vec4(sky, 1.0);
        }
      `,
    })
  );

  const skyDome = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(195, 32, 20)), skyMat);
  skyDome.renderOrder = -10;
  group.add(skyDome);

  // Soft drifting penthouse skyline clouds
  const cloudGroup = new THREE.Group();
  const cloudMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xdbe6f6,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    })
  );
  const cloudPuffGeo = trackGeo(new THREE.SphereGeometry(6.5, 10, 8));
  for (let c = 0; c < 10; c++) {
    const angle = (c / 10) * Math.PI * 2;
    const radius = 128 + (c % 3) * 14;
    const y = 32 + (c % 4) * 4.5;
    for (let p = 0; p < 3; p++) {
      const puff = new THREE.Mesh(cloudPuffGeo, cloudMat);
      puff.position.set(
        Math.cos(angle) * radius + (p - 1) * 6.8,
        y + (p === 1 ? 1.8 : 0),
        Math.sin(angle) * radius + (p - 1) * 3.4
      );
      puff.scale.set(2.4 - Math.abs(p - 1) * 0.5, 0.42, 1.3);
      cloudGroup.add(puff);
    }
  }
  group.add(cloudGroup);

  // =========================================================================
  // SHARED WARM LUXURY ARCHITECTURAL PBR MATERIALS (WITH BUMP + ROUGHNESS MAPS)
  // =========================================================================
  const baseSlabMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x383430,
      roughness: 0.72,
      metalness: 0.14,
    })
  );

  const mainFloorMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      map: textures.slateFloorMap,
      normalMap: textures.slateFloorNormalMap,
      normalScale: new THREE.Vector2(0.42, 0.42),
      roughnessMap: textures.slateFloorRoughnessMap,
      roughness: 0.44,
      metalness: 0.08,
      clearcoat: isSoftwareGl ? 0 : 0.54,
      clearcoatRoughness: 0.16,
      envMapIntensity: 1.05,
    })
  );

  const walnutFloorMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      map: textures.walnutFloorMap,
      normalMap: textures.walnutFloorNormalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: textures.walnutFloorRoughnessMap,
      roughness: 0.36,
      metalness: 0.06,
      clearcoat: isSoftwareGl ? 0 : 0.62,
      clearcoatRoughness: 0.14,
      envMapIntensity: 1.1,
    })
  );

  const brassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xdab670,
      roughness: 0.22,
      metalness: 0.9,
      clearcoat: 0.25,
    })
  );

  const brushedAlumMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xb0b8c5,
      roughness: 0.26,
      metalness: 0.85,
    })
  );

  const darkSteelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2c3038,
      roughness: 0.34,
      metalness: 0.76,
    })
  );

  const wallPlasterMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x625d56,
      roughness: 0.78,
      metalness: 0.05,
    })
  );

  const glassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xd8ecff,
      roughness: 0.04,
      metalness: 0.05,
      ior: 1.52,
      reflectivity: 1.0,
      transparent: true,
      opacity: isSoftwareGl ? 0.18 : 0.22,
      depthWrite: false,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.85,
    })
  );

  const oakDeskMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.oakDeskMap,
      normalMap: textures.oakDeskNormalMap,
      normalScale: new THREE.Vector2(0.35, 0.35),
      color: 0xffffff,
      roughness: 0.38,
      metalness: 0.04,
      envMapIntensity: 0.62,
    })
  );

  const walnutFurnitureMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      map: textures.walnutFloorMap,
      normalMap: textures.walnutFloorNormalMap,
      normalScale: new THREE.Vector2(0.4, 0.4),
      color: 0x9c7455,
      roughness: 0.32,
      metalness: 0.06,
      clearcoat: isSoftwareGl ? 0 : 0.28,
      clearcoatRoughness: 0.26,
    })
  );

  const quartzMarbleMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xf2eee7,
      roughness: 0.14,
      metalness: 0.04,
      clearcoat: 0.75,
      clearcoatRoughness: 0.12,
    })
  );

  const mossWallMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.mossWallMap,
      normalMap: textures.mossWallNormalMap,
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughness: 0.92,
      metalness: 0.02,
    })
  );

  const chairFabricMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x343d4e,
      roughness: 0.84,
      metalness: 0.03,
      sheen: isSoftwareGl ? 0 : 0.35,
      sheenRoughness: 0.78,
      sheenColor: new THREE.Color(0x64748b),
    })
  );

  const execLeatherMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x4b3428,
      roughness: 0.4,
      metalness: 0.06,
      clearcoat: isSoftwareGl ? 0 : 0.35,
      clearcoatRoughness: 0.38,
    })
  );

  const sofaFabricMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x4b5669,
      roughness: 0.88,
      metalness: 0.02,
      sheen: isSoftwareGl ? 0 : 0.4,
      sheenRoughness: 0.82,
      sheenColor: new THREE.Color(0x8b9bb4),
    })
  );

  const deskMatPadMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x222731,
      roughness: 0.86,
      metalness: 0.04,
    })
  );

  const keyboardMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b4252,
      roughness: 0.46,
      metalness: 0.28,
    })
  );

  const ceramicMugMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.24,
      metalness: 0.06,
    })
  );

  const paperMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf2f0ea,
      roughness: 0.86,
      metalness: 0.02,
    })
  );

  const monitorFrameMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x181c24,
      roughness: 0.3,
      metalness: 0.65,
    })
  );

  const monitorScreenMats = textures.monitorScreens.map((screenTex) =>
    trackMat(
      new THREE.MeshStandardMaterial({
        map: screenTex,
        emissive: new THREE.Color(0x6b9bf0),
        emissiveMap: screenTex,
        emissiveIntensity: 0.68,
        roughness: 0.14,
        metalness: 0.08,
      })
    )
  );

  const ceilingLightEmissiveMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfff8eb,
      emissive: new THREE.Color(0xffe7c2),
      emissiveIntensity: initMood.ceilingEmissive,
      roughness: 0.2,
      metalness: 0.05,
    })
  );

  const warmPendantMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfff5e0,
      emissive: new THREE.Color(0xffc978),
      emissiveIntensity: initMood.pendantEmissive,
      roughness: 0.18,
      metalness: 0.12,
    })
  );

  const whiteboardFaceMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.whiteboardMap,
      roughness: 0.2,
      metalness: 0.05,
    })
  );

  const kpiScreenMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.kpiWallMap,
      emissive: new THREE.Color(0x88b4ff),
      emissiveMap: textures.kpiWallMap,
      emissiveIntensity: 0.62,
      roughness: 0.15,
      metalness: 0.08,
    })
  );

  // =========================================================================
  // 1. ARCHITECTURAL PENTHOUSE PLATFORM, FLOORPLATE & 360° CITY SKYLINE
  // =========================================================================
  const padMargin = 3.2;
  const slabW = OFFICE_WIDTH + padMargin * 2;
  const slabD = OFFICE_DEPTH + padMargin * 2;

  const foundationSlab = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(slabW, 1.3, slabD)),
    baseSlabMat
  );
  foundationSlab.position.set(0, -0.66, 0);
  foundationSlab.receiveShadow = true;
  group.add(foundationSlab);

  const lowerPlinth = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(slabW - 2.4, 0.72, slabD - 2.4)),
    darkSteelMat
  );
  lowerPlinth.position.set(0, -1.66, 0);
  group.add(lowerPlinth);

  // Brushed brass perimeter trim inlay
  const trimThickness = 0.16;
  const trimH = 0.1;
  const trimFrontBackGeo = trackGeo(new THREE.BoxGeometry(slabW + 0.08, trimH, trimThickness));
  const trimLeftRightGeo = trackGeo(new THREE.BoxGeometry(trimThickness, trimH, slabD + 0.08));
  for (const zSign of [-1, 1]) {
    const m = new THREE.Mesh(trimFrontBackGeo, brassMat);
    m.position.set(0, -0.02, zSign * (slabD / 2));
    group.add(m);
  }
  for (const xSign of [-1, 1]) {
    const m = new THREE.Mesh(trimLeftRightGeo, brassMat);
    m.position.set(xSign * (slabW / 2), -0.02, 0);
    group.add(m);
  }

  // Main warm travertine/terrazzo floor surface
  const mainFloor = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(OFFICE_WIDTH + 3.4, OFFICE_DEPTH + 3.4)),
    mainFloorMat
  );
  mainFloor.rotation.x = -Math.PI / 2;
  mainFloor.position.y = 0.002;
  mainFloor.receiveShadow = true;
  group.add(mainFloor);

  // Distant metropolitan floor/city deck far below penthouse (elevated skyscraper feeling!)
  const outerApronMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: initMood.outerApronColor,
      roughness: 0.9,
      metalness: 0.08,
    })
  );
  const outerApron = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(420, 420)),
    outerApronMat
  );
  outerApron.rotation.x = -Math.PI / 2;
  outerApron.position.y = -24;
  group.add(outerApron);

  // 360-degree Metropolitan Skyline Ring (38 architectural skyscrapers with lit glass facades)
  const skylineMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: initMood.skylineTint,
      map: textures.skylineFacadeMap,
      emissive: new THREE.Color(0xffdfa8),
      emissiveMap: textures.skylineEmissiveMap,
      emissiveIntensity: initMood.skylineWindowEmissive,
      roughness: 0.34,
      metalness: 0.56,
    })
  );

  const towerCrownMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2a3547,
      roughness: 0.45,
      metalness: 0.72,
    })
  );

  const beaconMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff5a5a,
      emissive: new THREE.Color(0xff3b3b),
      emissiveIntensity: 1.8,
      roughness: 0.2,
    })
  );

  const towerSpecs: Array<{ x: number; z: number; w: number; h: number; d: number; hasSpire: boolean }> = [];
  // Dense dramatic north skyline right outside the panoramic glass curtain wall
  const northHeroTowers: Array<[number, number, number, number, number, boolean]> = [
    [-68, -62, 13, 56, 12, true],
    [-50, -68, 11, 44, 10, false],
    [-34, -58, 14, 68, 12, true],
    [-16, -72, 12, 52, 11, false],
    [2, -64, 15, 76, 13, true],
    [20, -60, 11, 48, 10, false],
    [36, -68, 14, 64, 12, true],
    [54, -58, 12, 50, 11, false],
    [72, -66, 15, 60, 13, true],
    [-24, -88, 16, 82, 14, true],
    [14, -92, 18, 88, 15, true],
    [48, -86, 15, 70, 13, false],
  ];
  for (const [x, z, w, h, d, hasSpire] of northHeroTowers) {
    towerSpecs.push({ x, z, w, h, d, hasSpire });
  }

  // Surrounding 360° skyline ring on East, West, and distant South horizons
  const ringCount = 26;
  for (let i = 0; i < ringCount; i++) {
    const angle = (i / ringCount) * Math.PI * 2;
    // Skip direct north sector already filled with hero towers
    if (Math.sin(angle) < -0.58 && Math.abs(Math.cos(angle)) < 0.72) continue;
    const radius = 84 + ((i * 23) % 34);
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const w = 10 + ((i * 7) % 8);
    const d = 10 + ((i * 11) % 7);
    const h = 34 + ((i * 19) % 44);
    towerSpecs.push({ x, z, w, h, d, hasSpire: i % 3 === 0 });
  }

  const unitBoxGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const spireGeo = trackGeo(new THREE.CylinderGeometry(0.12, 0.4, 8.5, 6));
  const beaconGeo = trackGeo(new THREE.SphereGeometry(0.32, 8, 8));

  const towerMesh = new THREE.InstancedMesh(unitBoxGeo, skylineMat, towerSpecs.length);
  const crownMesh = new THREE.InstancedMesh(unitBoxGeo, towerCrownMat, towerSpecs.length);
  const spireTowers = towerSpecs.filter((t) => t.hasSpire);
  const spireMesh = new THREE.InstancedMesh(spireGeo, brushedAlumMat, Math.max(spireTowers.length, 1));
  const beaconMesh = new THREE.InstancedMesh(beaconGeo, beaconMat, Math.max(spireTowers.length, 1));

  let spireIdx = 0;
  towerSpecs.forEach((t, i) => {
    const baseY = -24;
    _dummy.position.set(t.x, baseY + t.h / 2, t.z);
    _dummy.rotation.set(0, ((i * 17) % 5) * 0.08, 0);
    _dummy.scale.set(t.w, t.h, t.d);
    _dummy.updateMatrix();
    towerMesh.setMatrixAt(i, _dummy.matrix);

    // Stepped penthouse parapet crown
    const crownH = 2.4;
    _dummy.position.set(t.x, baseY + t.h + crownH / 2, t.z);
    _dummy.scale.set(t.w * 0.74, crownH, t.d * 0.74);
    _dummy.updateMatrix();
    crownMesh.setMatrixAt(i, _dummy.matrix);

    if (t.hasSpire) {
      const spireBase = baseY + t.h + crownH;
      _dummy.position.set(t.x, spireBase + 4.25, t.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      spireMesh.setMatrixAt(spireIdx, _dummy.matrix);

      _dummy.position.set(t.x, spireBase + 8.6, t.z);
      _dummy.updateMatrix();
      beaconMesh.setMatrixAt(spireIdx, _dummy.matrix);
      spireIdx++;
    }
  });

  [towerMesh, crownMesh, spireMesh, beaconMesh].forEach((im) => {
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    group.add(im);
  });

  // =========================================================================
  // 2. NORTH GLASS CURTAIN FACADE, ACOUSTIC OAK SLATS, MOSS WALL & SUNBEAMS
  // =========================================================================
  const backZ = -(OFFICE_DEPTH / 2 + 1.3);
  const northParapet = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(OFFICE_WIDTH + 2.8, 0.72, 0.42)),
    wallPlasterMat
  );
  northParapet.position.set(0, 0.36, backZ);
  northParapet.castShadow = true;
  northParapet.receiveShadow = true;
  group.add(northParapet);

  const northParapetCap = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(OFFICE_WIDTH + 2.85, 0.06, 0.46)),
    brassMat
  );
  northParapetCap.position.set(0, 0.74, backZ);
  group.add(northParapetCap);

  const northGlass = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(OFFICE_WIDTH + 2.4, 3.35, 0.08)),
    glassMat
  );
  northGlass.position.set(0, 2.42, backZ);
  northGlass.renderOrder = 4;
  group.add(northGlass);

  const northHeaderBeam = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(OFFICE_WIDTH + 3.0, 0.28, 0.52)),
    darkSteelMat
  );
  northHeaderBeam.position.set(0, 4.18, backZ);
  northHeaderBeam.castShadow = true;
  group.add(northHeaderBeam);

  // Subtle warm architectural cove light strip along the North header beam
  const northCoveStrip = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(OFFICE_WIDTH + 2.2, 0.05, 0.12)),
    ceilingLightEmissiveMat
  );
  northCoveStrip.position.set(0, 4.02, backZ + 0.24);
  group.add(northCoveStrip);

  // Structural anodized bronze/steel vertical mullions
  const mullionCount = 13;
  const mullionGeo = trackGeo(new THREE.BoxGeometry(0.18, 4.1, 0.34));
  const mullions = new THREE.InstancedMesh(mullionGeo, darkSteelMat, mullionCount);
  mullions.castShadow = true;
  for (let i = 0; i < mullionCount; i++) {
    const t = i / (mullionCount - 1);
    const x = THREE.MathUtils.lerp(-OFFICE_WIDTH / 2 - 1.2, OFFICE_WIDTH / 2 + 1.2, t);
    _dummy.position.set(x, 2.05, backZ);
    _dummy.rotation.set(0, 0, 0);
    _dummy.scale.set(1, 1, 1);
    _dummy.updateMatrix();
    mullions.setMatrixAt(i, _dummy.matrix);
  }
  mullions.instanceMatrix.needsUpdate = true;
  mullions.computeBoundingSphere();
  group.add(mullions);

  // Architectural walnut vertical acoustic slat wall behind Executive Suite
  const slatCount = 26;
  const slatGeo = trackGeo(new THREE.BoxGeometry(0.14, 3.15, 0.14));
  const slats = new THREE.InstancedMesh(slatGeo, walnutFurnitureMat, slatCount);
  for (let i = 0; i < slatCount; i++) {
    const x = THREE.MathUtils.lerp(-6.2, 6.2, i / (slatCount - 1));
    _dummy.position.set(x, 2.3, backZ + 0.35);
    _dummy.rotation.set(0, 0, 0);
    _dummy.scale.set(1, 1, 1);
    _dummy.updateMatrix();
    slats.setMatrixAt(i, _dummy.matrix);
  }
  slats.instanceMatrix.needsUpdate = true;
  slats.computeBoundingSphere();
  group.add(slats);

  // Biophilic Preserved Moss Acoustic Feature Walls flanking the Executive Slat Wall
  const mossFrameGeo = trackGeo(new THREE.BoxGeometry(4.4, 2.6, 0.18));
  const mossFaceGeo = trackGeo(new THREE.PlaneGeometry(4.1, 2.32));
  for (const sx of [-1, 1]) {
    const mx = sx * 9.4;
    const mossFrame = new THREE.Mesh(mossFrameGeo, darkSteelMat);
    mossFrame.position.set(mx, 2.2, backZ + 0.32);
    mossFrame.castShadow = true;
    group.add(mossFrame);

    const mossFace = new THREE.Mesh(mossFaceGeo, mossWallMat);
    mossFace.position.set(mx, 2.2, backZ + 0.42);
    group.add(mossFace);

    // Subtle brass picture-light bar above each moss wall
    const mossBar = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(2.6, 0.05, 0.14)),
      brassMat
    );
    mossBar.position.set(mx, 3.55, backZ + 0.44);
    group.add(mossBar);
  }

  // Two Large Wall-Mounted Live KPI Telemetry TV Screens on North facade pillars
  const kpiFrameGeo = trackGeo(new THREE.BoxGeometry(4.1, 2.1, 0.14));
  const kpiFaceGeo = trackGeo(new THREE.PlaneGeometry(3.86, 1.88));
  for (const sx of [-1, 1]) {
    const kx = sx * 22.8;
    const kpiFrame = new THREE.Mesh(kpiFrameGeo, monitorFrameMat);
    kpiFrame.position.set(kx, 2.38, backZ + 0.34);
    kpiFrame.castShadow = true;
    group.add(kpiFrame);

    const kpiFace = new THREE.Mesh(kpiFaceGeo, kpiScreenMat);
    kpiFace.position.set(kx, 2.38, backZ + 0.42);
    group.add(kpiFace);
  }

  // Side low architectural limestone knee walls with satin brass cap rail + glass balustrade
  const sideWallGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.62, OFFICE_DEPTH + 2.4));
  const sideRailGeo = trackGeo(new THREE.BoxGeometry(0.36, 0.06, OFFICE_DEPTH + 2.5));
  const sideGlassGeo = trackGeo(new THREE.BoxGeometry(0.06, 0.85, OFFICE_DEPTH + 2.2));
  for (const xSign of [-1, 1]) {
    const xPos = xSign * (OFFICE_WIDTH / 2 + 1.35);
    const wall = new THREE.Mesh(sideWallGeo, wallPlasterMat);
    wall.position.set(xPos, 0.31, 0);
    wall.receiveShadow = true;
    wall.castShadow = true;
    group.add(wall);

    const rail = new THREE.Mesh(sideRailGeo, brassMat);
    rail.position.set(xPos, 0.65, 0);
    group.add(rail);

    const balustrade = new THREE.Mesh(sideGlassGeo, glassMat);
    balustrade.position.set(xPos, 1.1, 0);
    balustrade.renderOrder = 3;
    group.add(balustrade);
  }

  // Volumetric Architectural Window Sunbeam Shafts (Custom Shader, mood-reactive)
  const sunbeamMat = trackMat(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color(initMood.sunbeamColor) },
        uOpacity: { value: initMood.sunbeamOpacity },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          // Soft horizontal beam feathering + vertical dissipation near floor
          float edgeX = sin(vUv.x * 3.14159265);
          edgeX = pow(max(edgeX, 0.0), 1.6);
          float fadeY = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.12, vUv.y);
          float alpha = edgeX * fadeY * uOpacity;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
    })
  );

  const sunbeamGeo = trackGeo(new THREE.PlaneGeometry(7.2, 13.5));
  const sunbeamXs = [-23, -11, 2, 14, 25];
  for (const bx of sunbeamXs) {
    const beam = new THREE.Mesh(sunbeamGeo, sunbeamMat);
    beam.position.set(bx - 1.5, 2.25, backZ + 5.6);
    beam.rotation.set(-0.98, 0.22, -0.18);
    beam.renderOrder = 5;
    group.add(beam);
  }

  // =========================================================================
  // 3. EIGHT DEPARTMENT WINGS (CARPET/WALNUT DECKS, WHITEBOARDS, LOUNGES & PENDANTS)
  // =========================================================================
  const lightBarHousingGeo = trackGeo(new THREE.BoxGeometry(6.8, 0.1, 0.24));
  const lightBarDiffuserGeo = trackGeo(new THREE.BoxGeometry(6.6, 0.04, 0.18));
  const pendantCordGeo = trackGeo(new THREE.CylinderGeometry(0.015, 0.015, 1.2, 6));
  const pendantGlobeGeo = trackGeo(new THREE.SphereGeometry(0.18, 12, 10));

  for (const dept of DEPARTMENTS) {
    const minW = gridToWorld(dept.zoneBounds.minX - 0.5, dept.zoneBounds.minY - 0.5, new THREE.Vector3());
    const maxW = gridToWorld(dept.zoneBounds.maxX + 0.5, dept.zoneBounds.maxY + 0.5, new THREE.Vector3());
    const w = Math.abs(maxW.x - minW.x);
    const d = Math.abs(maxW.z - minW.z);
    const cx = (minW.x + maxW.x) / 2;
    const cz = (minW.z + maxW.z) / 2;

    const isExec = dept.id === 'exec';

    // Wing floor deck (Executive gets honey-walnut hardwood; departments get warm acoustic woven carpet)
    const padMat = isExec
      ? walnutFloorMat
      : trackMat(
          new THREE.MeshStandardMaterial({
            map: textures.carpetTileMap,
            normalMap: textures.carpetTileNormalMap,
            normalScale: new THREE.Vector2(0.32, 0.32),
            color: new THREE.Color(dept.accentHex).lerp(new THREE.Color(0x525b6b), 0.78),
            roughness: 0.88,
            metalness: 0.02,
            polygonOffset: true,
            polygonOffsetFactor: -1,
            polygonOffsetUnits: -1,
          })
        );

    const pad = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.05, d)), padMat);
    pad.position.set(cx, 0.025, cz);
    pad.receiveShadow = true;
    group.add(pad);

    // Architectural department accent edge trim
    const accentMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: dept.accentHex,
        emissive: new THREE.Color(dept.accentHex),
        emissiveIntensity: 0.4,
        roughness: 0.3,
        metalness: 0.35,
      })
    );
    const frontStrip = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(w - 0.5, 0.032, 0.12)),
      accentMat
    );
    frontStrip.position.set(cx, 0.056, maxW.z - 0.08);
    group.add(frontStrip);

    // Suspended overhead architectural linear LED light fixture
    const lightY = 4.65;
    const barHousing = new THREE.Mesh(lightBarHousingGeo, darkSteelMat);
    barHousing.position.set(cx, lightY, cz);
    group.add(barHousing);
    const barDiffuser = new THREE.Mesh(lightBarDiffuserGeo, ceilingLightEmissiveMat);
    barDiffuser.position.set(cx, lightY - 0.055, cz);
    group.add(barDiffuser);

    // Glass partition divider + mounted sprint whiteboard along wing back edge
    if (!isExec) {
      const dividerGlass = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(w - 1.2, 1.48, 0.06)),
        glassMat
      );
      dividerGlass.position.set(cx, 0.79, minW.z + 0.08);
      dividerGlass.renderOrder = 3;
      group.add(dividerGlass);

      // Slim satin brass top cap along glass divider
      const dividerCap = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(w - 1.18, 0.04, 0.08)),
        brassMat
      );
      dividerCap.position.set(cx, 1.54, minW.z + 0.08);
      group.add(dividerCap);

      const postGeo = trackGeo(new THREE.BoxGeometry(0.12, 1.56, 0.12));
      for (const sx of [-1, 1]) {
        const post = new THREE.Mesh(postGeo, darkSteelMat);
        post.position.set(cx + sx * (w / 2 - 0.55), 0.8, minW.z + 0.08);
        post.castShadow = true;
        group.add(post);
      }

      // Realistic department Sprint Whiteboard with Kanban & architecture diagrams
      const wbW = Math.min(3.6, w * 0.28);
      const wbH = 1.45;
      const wbFrame = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(wbW + 0.12, wbH + 0.12, 0.08)),
        brushedAlumMat
      );
      wbFrame.position.set(cx + w * 0.26, 1.42, minW.z + 0.15);
      wbFrame.castShadow = true;
      group.add(wbFrame);

      const wbFace = new THREE.Mesh(
        trackGeo(new THREE.PlaneGeometry(wbW, wbH)),
        whiteboardFaceMat
      );
      wbFace.position.set(cx + w * 0.26, 1.42, minW.z + 0.2);
      group.add(wbFace);
    }

    // Floating 3D Architectural Wing Sign
    const count = employees.filter((e) => e.departmentId === dept.id).length;
    const signTex = createSignTexture(
      dept.name,
      `${count} AI Specialists`,
      dept.accentHex,
      maxAnisotropy
    );
    textures.signTextures.set(dept.id, signTex);

    const signBackingMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1a202c,
        roughness: 0.36,
        metalness: 0.65,
      })
    );
    const signFaceMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: signTex,
        emissive: new THREE.Color(0xffffff),
        emissiveMap: signTex,
        emissiveIntensity: 0.24,
        roughness: 0.32,
        metalness: 0.1,
      })
    );

    const signW = Math.min(w * 0.52, 6.8);
    const signH = signW * (112 / 512);
    const signGroup = new THREE.Group();
    const signBoard = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(signW, signH, 0.14)),
      [signBackingMat, signBackingMat, signBackingMat, signBackingMat, signFaceMat, signFaceMat]
    );
    signBoard.userData.focusTarget = dept.id;
    signBoard.layers.enable(1);
    interactiveHotspots.push(signBoard);
    signGroup.add(signBoard);

    const rodGeo = trackGeo(new THREE.CylinderGeometry(0.028, 0.028, 1.55, 8));
    for (const sx of [-1, 1]) {
      const rod = new THREE.Mesh(rodGeo, brassMat);
      rod.position.set(sx * (signW * 0.36), -signH / 2 - 0.78, 0);
      signGroup.add(rod);
    }

    signGroup.position.set(cx - (isExec ? 0 : w * 0.1), 3.15, minW.z + 0.12);
    group.add(signGroup);

    // Department Huddle Lounge (area rug + walnut coffee table + architectural sofa + warm pendant globe)
    const huddlePos = gridToWorld(dept.huddleTile.gx, dept.huddleTile.gy, new THREE.Vector3());
    const rugMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(dept.accentHex).lerp(new THREE.Color(0x3a3f4d), 0.7),
        roughness: 0.94,
        metalness: 0.02,
      })
    );
    const rug = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.9, 0.025, 2.2)), rugMat);
    rug.position.set(huddlePos.x, 0.06, huddlePos.z);
    rug.receiveShadow = true;
    group.add(rug);

    const coffeeTableTop = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.56, 0.56, 0.06, 20)),
      walnutFurnitureMat
    );
    coffeeTableTop.position.set(huddlePos.x, 0.42, huddlePos.z);
    coffeeTableTop.castShadow = true;
    coffeeTableTop.receiveShadow = true;
    group.add(coffeeTableTop);

    const coffeeTableLeg = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.08, 0.24, 0.38, 12)),
      brassMat
    );
    coffeeTableLeg.position.set(huddlePos.x, 0.21, huddlePos.z);
    group.add(coffeeTableLeg);

    // Warm glass globe pendant suspended over each huddle lounge
    const cord = new THREE.Mesh(pendantCordGeo, brassMat);
    cord.position.set(huddlePos.x, 4.05, huddlePos.z);
    group.add(cord);
    const globe = new THREE.Mesh(pendantGlobeGeo, warmPendantMat);
    globe.position.set(huddlePos.x, 3.42, huddlePos.z);
    group.add(globe);

    const sofaZOffset = dept.zoneBounds.minY > 18 ? 0.88 : -0.88;
    const sofaBase = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.75, 0.34, 0.64)),
      sofaFabricMat
    );
    sofaBase.position.set(huddlePos.x, 0.24, huddlePos.z + sofaZOffset);
    sofaBase.castShadow = true;
    sofaBase.receiveShadow = true;
    group.add(sofaBase);

    const sofaBack = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.75, 0.44, 0.16)),
      sofaFabricMat
    );
    sofaBack.position.set(
      huddlePos.x,
      0.56,
      huddlePos.z + sofaZOffset + (sofaZOffset > 0 ? 0.24 : -0.24)
    );
    sofaBack.castShadow = true;
    group.add(sofaBack);
  }

  // =========================================================================
  // 3B. REAL OFFICE PROPS: SERVER RACKS & LUXURY ARTISAN ESPRESSO LOUNGE BAR
  // =========================================================================
  const serverCabinetGeo = trackGeo(new THREE.BoxGeometry(0.85, 2.15, 0.78));
  const serverLedGeo = trackGeo(new THREE.BoxGeometry(0.64, 0.045, 0.03));
  const serverLedMatA = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: new THREE.Color(0x38bdf8),
      emissiveIntensity: 1.4,
    })
  );
  const serverLedMatB = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: new THREE.Color(0x34d399),
      emissiveIntensity: 1.3,
    })
  );

  const serverCoords: Array<[number, number]> = [
    [1.2, 2.0],
    [1.2, 3.2],
    [1.2, 14.0],
    [1.2, 15.2],
  ];
  for (const [gx, gy] of serverCoords) {
    const p = gridToWorld(gx, gy, new THREE.Vector3());
    const rack = new THREE.Mesh(serverCabinetGeo, darkSteelMat);
    rack.position.set(p.x - 0.45, 1.12, p.z);
    rack.castShadow = true;
    rack.receiveShadow = true;
    group.add(rack);

    for (let row = 0; row < 5; row++) {
      const led = new THREE.Mesh(serverLedGeo, row % 2 === 0 ? serverLedMatA : serverLedMatB);
      led.position.set(p.x - 0.02, 0.55 + row * 0.34, p.z);
      led.rotation.y = Math.PI / 2;
      group.add(led);
    }
  }

  // Upgraded Artisan Espresso / Coffee Bar counter along the West-Center break alcove
  const cafePos = gridToWorld(14.5, 16.5, new THREE.Vector3());
  const cafeCounter = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.18, 0.96, 3.4)),
    walnutFurnitureMat
  );
  cafeCounter.position.set(cafePos.x - 0.35, 0.5, cafePos.z);
  cafeCounter.castShadow = true;
  cafeCounter.receiveShadow = true;
  group.add(cafeCounter);

  // Fluted brass kickplate along bar counter base
  const cafeKick = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.2, 0.14, 3.42)),
    brassMat
  );
  cafeKick.position.set(cafePos.x - 0.35, 0.09, cafePos.z);
  group.add(cafeKick);

  // Polished quartz marble bar countertop
  const cafeTop = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.32, 0.08, 3.55)),
    quartzMarbleMat
  );
  cafeTop.position.set(cafePos.x - 0.35, 1.01, cafePos.z);
  cafeTop.castShadow = true;
  cafeTop.receiveShadow = true;
  group.add(cafeTop);

  // Commercial dual-group stainless espresso machine + brass trim + ceramic cup stack
  const espressoBody = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.56, 0.46, 0.8)),
    brushedAlumMat
  );
  espressoBody.position.set(cafePos.x - 0.36, 1.28, cafePos.z - 0.85);
  espressoBody.castShadow = true;
  group.add(espressoBody);

  const espressoHead = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.24, 0.14, 0.68)),
    brassMat
  );
  espressoHead.position.set(cafePos.x - 0.04, 1.38, cafePos.z - 0.85);
  group.add(espressoHead);

  // Glass pastry cloche dome on wooden cake stand
  const pastryBase = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.24, 0.24, 0.04, 16)),
    walnutFurnitureMat
  );
  pastryBase.position.set(cafePos.x - 0.25, 1.07, cafePos.z + 0.35);
  group.add(pastryBase);
  const pastryDome = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.22, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2)),
    glassMat
  );
  pastryDome.position.set(cafePos.x - 0.25, 1.09, cafePos.z + 0.35);
  pastryDome.renderOrder = 4;
  group.add(pastryDome);

  // Ceramic espresso cups lined on bar counter
  const barCupGeo = trackGeo(new THREE.CylinderGeometry(0.042, 0.036, 0.085, 10));
  for (let c = 0; c < 4; c++) {
    const cup = new THREE.Mesh(barCupGeo, ceramicMugMat);
    cup.position.set(cafePos.x - 0.3, 1.09, cafePos.z + 0.92 + c * 0.14);
    group.add(cup);
  }

  // Three warm brass/leather bar stools + trio of warm pendant globes over espresso bar
  const stoolSeatGeo = trackGeo(new THREE.CylinderGeometry(0.2, 0.18, 0.07, 14));
  const stoolLegGeo = trackGeo(new THREE.CylinderGeometry(0.035, 0.05, 0.68, 8));
  const stoolFootGeo = trackGeo(new THREE.TorusGeometry(0.17, 0.015, 6, 18));
  for (const dz of [-1.0, 0, 1.0]) {
    const sx = cafePos.x + 0.56;
    const sz = cafePos.z + dz;
    const sLeg = new THREE.Mesh(stoolLegGeo, darkSteelMat);
    sLeg.position.set(sx, 0.36, sz);
    group.add(sLeg);
    const sFoot = new THREE.Mesh(stoolFootGeo, brassMat);
    sFoot.rotation.x = Math.PI / 2;
    sFoot.position.set(sx, 0.22, sz);
    group.add(sFoot);
    const sSeat = new THREE.Mesh(stoolSeatGeo, execLeatherMat);
    sSeat.position.set(sx, 0.72, sz);
    sSeat.castShadow = true;
    group.add(sSeat);

    // Overhead warm pendant globe above bar
    const bCord = new THREE.Mesh(pendantCordGeo, brassMat);
    bCord.position.set(cafePos.x - 0.3, 3.65, sz);
    group.add(bCord);
    const bGlobe = new THREE.Mesh(pendantGlobeGeo, warmPendantMat);
    bGlobe.position.set(cafePos.x - 0.3, 3.02, sz);
    group.add(bGlobe);
  }

  // =========================================================================
  // 4. CENTRAL GLASS EXECUTIVE BOARDROOM (HERO FEATURE + 10 REAL CHAIRS)
  // =========================================================================
  const crMin = gridToWorld(CONFERENCE_ROOM.minX - 0.5, CONFERENCE_ROOM.minY - 0.5, new THREE.Vector3());
  const crMax = gridToWorld(CONFERENCE_ROOM.maxX + 0.5, CONFERENCE_ROOM.maxY + 0.5, new THREE.Vector3());
  const crW = Math.abs(crMax.x - crMin.x);
  const crD = Math.abs(crMax.z - crMin.z);
  const crCx = (crMin.x + crMax.x) / 2;
  const crCz = (crMin.z + crMax.z) / 2;

  const boardroomDeck = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(crW, 0.08, crD)),
    walnutFloorMat
  );
  boardroomDeck.position.set(crCx, 0.04, crCz);
  boardroomDeck.receiveShadow = true;
  group.add(boardroomDeck);

  // Brass floor frame
  const crTrimH = 0.095;
  const crTrimTB = trackGeo(new THREE.BoxGeometry(crW + 0.14, crTrimH, 0.1));
  const crTrimLR = trackGeo(new THREE.BoxGeometry(0.1, crTrimH, crD + 0.14));
  for (const s of [-1, 1]) {
    const tb = new THREE.Mesh(crTrimTB, brassMat);
    tb.position.set(crCx, 0.045, crCz + s * (crD / 2));
    group.add(tb);
    const lr = new THREE.Mesh(crTrimLR, brassMat);
    lr.position.set(crCx + s * (crW / 2), 0.045, crCz);
    group.add(lr);
  }

  // Glass enclosure with open North & South doorways (aligned with pathfinding doors)
  const crWallH = 2.75;
  const crGlassSideGeo = trackGeo(new THREE.BoxGeometry(0.08, crWallH, crD - 0.4));
  for (const s of [-1, 1]) {
    const gSide = new THREE.Mesh(crGlassSideGeo, glassMat);
    gSide.position.set(crCx + s * (crW / 2), crWallH / 2 + 0.08, crCz);
    gSide.renderOrder = 4;
    group.add(gSide);
  }

  const crGlassFrontSegment = trackGeo(new THREE.BoxGeometry(crW * 0.34, crWallH, 0.08));
  const doorPostGeo = trackGeo(new THREE.CylinderGeometry(0.065, 0.065, crWallH + 0.1, 10));
  for (const sz of [-1, 1]) {
    for (const sx of [-1, 1]) {
      const seg = new THREE.Mesh(crGlassFrontSegment, glassMat);
      seg.position.set(crCx + sx * (crW * 0.33), crWallH / 2 + 0.08, crCz + sz * (crD / 2));
      seg.renderOrder = 4;
      group.add(seg);

      const jamb = new THREE.Mesh(doorPostGeo, brassMat);
      jamb.position.set(crCx + sx * (crW * 0.16), crWallH / 2 + 0.08, crCz + sz * (crD / 2));
      group.add(jamb);
    }
  }

  // Four corner columns & canopy frame
  const crColGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.11, crWallH + 0.25, 14));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const col = new THREE.Mesh(crColGeo, brassMat);
      col.position.set(crCx + sx * (crW / 2), (crWallH + 0.25) / 2 + 0.08, crCz + sz * (crD / 2));
      col.castShadow = true;
      group.add(col);
    }
  }

  const canopyTB = trackGeo(new THREE.BoxGeometry(crW + 0.24, 0.14, 0.16));
  const canopyLR = trackGeo(new THREE.BoxGeometry(0.16, 0.14, crD + 0.24));
  for (const s of [-1, 1]) {
    const tb = new THREE.Mesh(canopyTB, darkSteelMat);
    tb.position.set(crCx, crWallH + 0.28, crCz + s * (crD / 2));
    group.add(tb);
    const lr = new THREE.Mesh(canopyLR, darkSteelMat);
    lr.position.set(crCx + s * (crW / 2), crWallH + 0.28, crCz);
    group.add(lr);
  }

  // Boardroom Floating Sign
  const crSignTex = createSignTexture(
    'Executive Boardroom',
    'Multi-Agent Strategy Chamber',
    '#C9A461',
    maxAnisotropy
  );
  textures.signTextures.set('conference', crSignTex);
  const crSignMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: crSignTex,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: crSignTex,
      emissiveIntensity: 0.26,
      roughness: 0.32,
      metalness: 0.1,
    })
  );
  const crSign = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(6.4, 1.4, 0.14)),
    [darkSteelMat, darkSteelMat, darkSteelMat, darkSteelMat, crSignMat, crSignMat]
  );
  crSign.position.set(crCx, crWallH + 1.05, crCz - crD / 2);
  crSign.userData.focusTarget = 'conference';
  crSign.layers.enable(1);
  interactiveHotspots.push(crSign);
  group.add(crSign);

  // Hero Elliptical Walnut Conference Table
  const tableGroup = new THREE.Group();
  const tableTop = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(3.25, 3.12, 0.14, 36)),
    walnutFurnitureMat
  );
  tableTop.scale.set(1.22, 1, 0.82);
  tableTop.position.y = 0.8;
  tableTop.castShadow = true;
  tableTop.receiveShadow = true;
  tableGroup.add(tableTop);

  const tableRim = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(3.23, 0.045, 10, 48)),
    brassMat
  );
  tableRim.rotation.x = Math.PI / 2;
  tableRim.scale.set(1.22, 0.82, 1);
  tableRim.position.y = 0.8;
  tableGroup.add(tableRim);

  const pedGeo = trackGeo(new THREE.CylinderGeometry(0.42, 0.68, 0.74, 18));
  for (const sx of [-1.5, 1.5]) {
    const ped = new THREE.Mesh(pedGeo, darkSteelMat);
    ped.position.set(sx, 0.38, 0);
    ped.castShadow = true;
    tableGroup.add(ped);
  }

  // Suspended golden chandelier ring above boardroom table
  const haloChandelier = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(2.55, 0.06, 12, 48)),
    warmPendantMat
  );
  haloChandelier.rotation.x = Math.PI / 2;
  haloChandelier.scale.set(1.18, 0.82, 1);
  haloChandelier.position.y = 3.2;
  tableGroup.add(haloChandelier);

  // Holographic Strategy Core hovering at center of boardroom table
  const holoCoreGroup = new THREE.Group();
  holoCoreGroup.position.set(0, 1.38, 0);

  const holoCoreMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x7ca2f0,
      emissive: new THREE.Color(0x5a84d6),
      emissiveIntensity: 0.95,
      roughness: 0.15,
      metalness: 0.85,
      wireframe: true,
    })
  );
  const holoCore = new THREE.Mesh(trackGeo(new THREE.IcosahedronGeometry(0.46, 1)), holoCoreMat);
  holoCoreGroup.add(holoCore);

  const holoRingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe8c47a,
      emissive: new THREE.Color(0xc9a461),
      emissiveIntensity: 0.85,
      roughness: 0.25,
      metalness: 0.8,
    })
  );
  const holoRingMesh = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.74, 0.025, 10, 36)),
    holoRingMat
  );
  holoRingMesh.rotation.x = Math.PI / 2.6;
  holoCoreGroup.add(holoRingMesh);
  tableGroup.add(holoCoreGroup);

  tableGroup.position.set(crCx, 0.06, crCz);
  group.add(tableGroup);

  const boardroomTableShadow = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(8.2, 5.6)),
    trackMat(
      new THREE.MeshBasicMaterial({
        map: textures.contactShadowMap,
        transparent: true,
        depthWrite: false,
        opacity: 0.44,
      })
    )
  );
  boardroomTableShadow.rotation.x = -Math.PI / 2;
  boardroomTableShadow.position.set(crCx, 0.085, crCz);
  group.add(boardroomTableShadow);

  // 10 Real Executive Leather Chairs around the Conference Table
  const dummyCeo = employees[0];
  if (dummyCeo) {
    const crChairSeatGeo = trackGeo(new THREE.BoxGeometry(0.58, 0.1, 0.56));
    const crChairBackGeo = trackGeo(new THREE.BoxGeometry(0.56, 0.64, 0.1));
    const crChairStemGeo = trackGeo(new THREE.CylinderGeometry(0.05, 0.05, 0.4, 8));
    const crChairBaseGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.36, 0.05, 10));

    for (const seatTile of CONFERENCE_ROOM.seats) {
      const ctx = getDestinationContext(
        { ...dummyCeo, deskTile: { gx: -99, gy: -99 } },
        seatTile
      );
      const chairGrp = new THREE.Group();
      chairGrp.position.set(ctx.seatWorldPos.x, 0.08, ctx.seatWorldPos.z);
      chairGrp.rotation.y = ctx.facingYaw;

      const base = new THREE.Mesh(crChairBaseGeo, brushedAlumMat);
      base.position.y = 0.03;
      chairGrp.add(base);

      const stem = new THREE.Mesh(crChairStemGeo, darkSteelMat);
      stem.position.y = 0.23;
      chairGrp.add(stem);

      const seat = new THREE.Mesh(crChairSeatGeo, execLeatherMat);
      seat.position.y = 0.44;
      seat.castShadow = true;
      chairGrp.add(seat);

      const back = new THREE.Mesh(crChairBackGeo, execLeatherMat);
      back.position.set(0, 0.78, -0.25);
      back.castShadow = true;
      chairGrp.add(back);

      group.add(chairGrp);
    }
  }

  // =========================================================================
  // 5. HERO EXECUTIVE CEO DESK (ARIA VANCE) + EXECUTIVE CREDENZA
  // =========================================================================
  const ceo = employees.find((e) => e.tier === 'ceo');
  const regularEmployees = employees.filter((e) => e.tier !== 'ceo');

  if (ceo) {
    const ceoPos = gridToWorld(ceo.deskTile.gx, ceo.deskTile.gy, new THREE.Vector3());
    const ceoDeskShadow = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(4.4, 2.4)),
      trackMat(
        new THREE.MeshBasicMaterial({
          map: textures.contactShadowMap,
          transparent: true,
          depthWrite: false,
          opacity: 0.44,
        })
      )
    );
    ceoDeskShadow.rotation.x = -Math.PI / 2;
    ceoDeskShadow.position.set(ceoPos.x, 0.065, ceoPos.z + 0.4);
    group.add(ceoDeskShadow);

    const ceoDeskGroup = new THREE.Group();
    ceoDeskGroup.position.set(ceoPos.x, 0.05, ceoPos.z);

    const execTop = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(3.5, 0.12, 1.38)),
      walnutFurnitureMat
    );
    execTop.position.set(0, 0.8, 0.44);
    execTop.castShadow = true;
    execTop.receiveShadow = true;
    ceoDeskGroup.add(execTop);

    const execPanel = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(3.2, 0.68, 0.08)),
      darkSteelMat
    );
    execPanel.position.set(0, 0.41, 0.98);
    execPanel.castShadow = true;
    ceoDeskGroup.add(execPanel);

    const execBrassBar = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(2.7, 0.06, 0.1)),
      brassMat
    );
    execBrassBar.position.set(0, 0.66, 0.99);
    ceoDeskGroup.add(execBrassBar);

    const execMonitor = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.85, 0.56, 0.05)),
      [
        monitorFrameMat,
        monitorFrameMat,
        monitorFrameMat,
        monitorFrameMat,
        monitorFrameMat,
        monitorScreenMats[1],
      ]
    );
    execMonitor.position.set(0, 1.24, 0.68);
    execMonitor.castShadow = true;
    ceoDeskGroup.add(execMonitor);

    const execStand = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.14, 0.36, 0.1)),
      brassMat
    );
    execStand.position.set(0, 1.0, 0.74);
    ceoDeskGroup.add(execStand);

    const execBlotter = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.15, 0.02, 0.45)),
      deskMatPadMat
    );
    execBlotter.position.set(0, 0.87, 0.16);
    ceoDeskGroup.add(execBlotter);

    const execKb = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.62, 0.03, 0.2)),
      keyboardMat
    );
    execKb.position.set(-0.08, 0.89, 0.18);
    ceoDeskGroup.add(execKb);

    const lampStem = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.03, 0.08, 0.48, 10)),
      brassMat
    );
    lampStem.position.set(-1.35, 1.1, 0.56);
    ceoDeskGroup.add(lampStem);

    const lampShade = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.16, 0.25, 0.15, 14)),
      warmPendantMat
    );
    lampShade.position.set(-1.35, 1.36, 0.56);
    ceoDeskGroup.add(lampShade);

    const ceoChairBase = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.38, 0.42, 0.06, 12)),
      brassMat
    );
    ceoChairBase.position.set(0, 0.04, -0.32);
    ceoDeskGroup.add(ceoChairBase);

    const ceoChairStem = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.4, 10)),
      darkSteelMat
    );
    ceoChairStem.position.set(0, 0.24, -0.32);
    ceoDeskGroup.add(ceoChairStem);

    const ceoChairSeat = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.74, 0.11, 0.68)),
      execLeatherMat
    );
    ceoChairSeat.position.set(0, 0.46, -0.32);
    ceoDeskGroup.add(ceoChairSeat);

    const ceoChairBack = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.72, 0.94, 0.12)),
      execLeatherMat
    );
    ceoChairBack.position.set(0, 0.96, -0.62);
    ceoChairBack.castShadow = true;
    ceoDeskGroup.add(ceoChairBack);

    const credenza = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(4.2, 0.84, 0.65)),
      walnutFurnitureMat
    );
    credenza.position.set(0, 0.42, -1.95);
    credenza.castShadow = true;
    credenza.receiveShadow = true;
    ceoDeskGroup.add(credenza);

    group.add(ceoDeskGroup);
  }

  // =========================================================================
  // 6. 103 MULTI-PART REALISTIC WORKSTATIONS (+ MANAGER BRASS TASK LAMPS)
  // =========================================================================
  const deskCount = regularEmployees.length;
  const managerEmployees = regularEmployees.filter((e) => e.tier === 'manager');

  const deskTopGeo = trackGeo(new THREE.BoxGeometry(1.54, 0.075, 0.82));
  const deskLegFrameGeo = trackGeo(new THREE.BoxGeometry(0.07, 0.72, 0.7));
  const pedestalGeo = trackGeo(new THREE.BoxGeometry(0.38, 0.64, 0.62));
  const deskMatGeo = trackGeo(new THREE.BoxGeometry(0.84, 0.015, 0.36));
  const kbGeo = trackGeo(new THREE.BoxGeometry(0.46, 0.025, 0.16));
  const mouseGeo = trackGeo(new THREE.BoxGeometry(0.08, 0.024, 0.12));
  const mugGeo = trackGeo(new THREE.CylinderGeometry(0.048, 0.044, 0.11, 10));
  const notebookGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.022, 0.3));
  const monStandGeo = trackGeo(new THREE.BoxGeometry(0.07, 0.32, 0.07));
  const monBodyGeo = trackGeo(new THREE.BoxGeometry(0.62, 0.38, 0.045));
  const monScreenGeo = trackGeo(new THREE.PlaneGeometry(0.57, 0.33));
  const chairBaseGeo = trackGeo(new THREE.CylinderGeometry(0.28, 0.32, 0.045, 10));
  const chairStemGeo = trackGeo(new THREE.CylinderGeometry(0.04, 0.04, 0.38, 8));
  const chairSeatGeo = trackGeo(new THREE.BoxGeometry(0.56, 0.08, 0.52));
  const chairBackGeo = trackGeo(new THREE.BoxGeometry(0.52, 0.56, 0.075));
  const chairArmGeo = trackGeo(new THREE.BoxGeometry(0.06, 0.24, 0.38));
  const deskShadowGeo = trackGeo(new THREE.PlaneGeometry(2.2, 1.65));

  const deskTops = new THREE.InstancedMesh(deskTopGeo, oakDeskMat, deskCount);
  const deskLegs = new THREE.InstancedMesh(deskLegFrameGeo, darkSteelMat, deskCount * 2);
  const pedestals = new THREE.InstancedMesh(pedestalGeo, darkSteelMat, deskCount);
  const deskMats = new THREE.InstancedMesh(deskMatGeo, deskMatPadMat, deskCount);
  const keyboards = new THREE.InstancedMesh(kbGeo, keyboardMat, deskCount);
  const mice = new THREE.InstancedMesh(mouseGeo, keyboardMat, deskCount);
  const mugs = new THREE.InstancedMesh(mugGeo, ceramicMugMat, deskCount);
  const notebooks = new THREE.InstancedMesh(notebookGeo, paperMat, deskCount);
  const monStands = new THREE.InstancedMesh(monStandGeo, brushedAlumMat, deskCount);
  const monBodies = new THREE.InstancedMesh(monBodyGeo, monitorFrameMat, deskCount * 2);
  const chairBases = new THREE.InstancedMesh(chairBaseGeo, brushedAlumMat, deskCount);
  const chairStems = new THREE.InstancedMesh(chairStemGeo, darkSteelMat, deskCount);
  const chairSeats = new THREE.InstancedMesh(chairSeatGeo, chairFabricMat, deskCount);
  const chairBacks = new THREE.InstancedMesh(chairBackGeo, chairFabricMat, deskCount);
  const chairArms = new THREE.InstancedMesh(chairArmGeo, darkSteelMat, deskCount * 2);
  const deskShadows = new THREE.InstancedMesh(
    deskShadowGeo,
    trackMat(
      new THREE.MeshBasicMaterial({
        map: textures.contactShadowMap,
        transparent: true,
        depthWrite: false,
        opacity: 0.46,
      })
    ),
    deskCount
  );

  // Warm brass task lamps on Manager / VP desks for architectural glow rhythm
  const taskLampStemGeo = trackGeo(new THREE.CylinderGeometry(0.018, 0.05, 0.34, 8));
  const taskLampHeadGeo = trackGeo(new THREE.ConeGeometry(0.11, 0.1, 10));
  const taskLampStems = new THREE.InstancedMesh(
    taskLampStemGeo,
    brassMat,
    Math.max(managerEmployees.length, 1)
  );
  const taskLampHeads = new THREE.InstancedMesh(
    taskLampHeadGeo,
    warmPendantMat,
    Math.max(managerEmployees.length, 1)
  );

  const screensByVariant: Array<Array<{ x: number; y: number; z: number; rotY: number }>> = [
    [],
    [],
    [],
    [],
  ];

  deskTops.castShadow = true;
  deskTops.receiveShadow = true;
  monBodies.castShadow = true;
  chairBacks.castShadow = true;

  const mugPalette = [0xf4f6fa, 0xd97757, 0x3b6ca8, 0xe8c47a, 0x48a39a, 0xc97b84];
  let mgrIdx = 0;

  regularEmployees.forEach((emp, i) => {
    const pos = gridToWorld(emp.deskTile.gx, emp.deskTile.gy, _v);
    const deskZ = pos.z + 0.44;
    const variant = getDepartmentMonitorVariant(emp.departmentId);

    _dummy.position.set(pos.x, 0.056, pos.z + 0.15);
    _dummy.rotation.set(-Math.PI / 2, 0, 0);
    _dummy.scale.set(1, 1, 1);
    _dummy.updateMatrix();
    deskShadows.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(pos.x, 0.77, deskZ);
    _dummy.rotation.set(0, 0, 0);
    _dummy.scale.set(1, 1, 1);
    _dummy.updateMatrix();
    deskTops.setMatrixAt(i, _dummy.matrix);
    _color.setHex(emp.tier === 'manager' ? 0x997052 : 0xe5d3b8);
    deskTops.setColorAt(i, _color);

    _dummy.position.set(pos.x - 0.68, 0.38, deskZ);
    _dummy.updateMatrix();
    deskLegs.setMatrixAt(i * 2, _dummy.matrix);
    _dummy.position.set(pos.x + 0.68, 0.38, deskZ);
    _dummy.updateMatrix();
    deskLegs.setMatrixAt(i * 2 + 1, _dummy.matrix);

    _dummy.position.set(pos.x + 0.47, 0.37, deskZ + 0.04);
    _dummy.updateMatrix();
    pedestals.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(pos.x - 0.04, 0.815, deskZ - 0.14);
    _dummy.updateMatrix();
    deskMats.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(pos.x - 0.1, 0.828, deskZ - 0.14);
    _dummy.updateMatrix();
    keyboards.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(pos.x + 0.25, 0.826, deskZ - 0.14);
    _dummy.updateMatrix();
    mice.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(pos.x + 0.56, 0.86, deskZ - 0.08 + ((i % 3) - 1) * 0.06);
    _dummy.updateMatrix();
    mugs.setMatrixAt(i, _dummy.matrix);
    _color.setHex(mugPalette[i % mugPalette.length]);
    mugs.setColorAt(i, _color);

    _dummy.position.set(pos.x - 0.54, 0.82, deskZ - 0.06);
    _dummy.rotation.set(0, ((i % 5) - 2) * 0.08, 0);
    _dummy.updateMatrix();
    notebooks.setMatrixAt(i, _dummy.matrix);

    if (emp.tier === 'manager' && mgrIdx < managerEmployees.length) {
      _dummy.position.set(pos.x - 0.64, 0.98, deskZ + 0.24);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      taskLampStems.setMatrixAt(mgrIdx, _dummy.matrix);

      _dummy.position.set(pos.x - 0.6, 1.18, deskZ + 0.2);
      _dummy.rotation.set(0.25, 0, -0.2);
      _dummy.updateMatrix();
      taskLampHeads.setMatrixAt(mgrIdx, _dummy.matrix);
      mgrIdx++;
    }

    _dummy.position.set(pos.x, 0.96, deskZ + 0.24);
    _dummy.rotation.set(0, 0, 0);
    _dummy.scale.set(1, 1, 1);
    _dummy.updateMatrix();
    monStands.setMatrixAt(i, _dummy.matrix);

    const monSpecs: Array<[number, number, number]> = [
      [-0.33, deskZ + 0.2, 0.18],
      [0.33, deskZ + 0.2, -0.18],
    ];
    monSpecs.forEach(([ox, mz, yaw], mIdx) => {
      _dummy.position.set(pos.x + ox, 1.12, mz);
      _dummy.rotation.set(0, yaw, 0);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      monBodies.setMatrixAt(i * 2 + mIdx, _dummy.matrix);

      const normalX = -Math.sin(yaw) * 0.026;
      const normalZ = -Math.cos(yaw) * 0.026;
      const screenVar = mIdx === 0 ? variant : (((variant + 1) % 4) as 0 | 1 | 2 | 3);
      screensByVariant[screenVar].push({
        x: pos.x + ox + normalX,
        y: 1.12,
        z: mz + normalZ,
        rotY: Math.PI + yaw,
      });
    });

    const chairZ = pos.z - 0.22;
    _dummy.position.set(pos.x, 0.08, chairZ);
    _dummy.rotation.set(0, 0, 0);
    _dummy.scale.set(1, 1, 1);
    _dummy.updateMatrix();
    chairBases.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(pos.x, 0.27, chairZ);
    _dummy.updateMatrix();
    chairStems.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(pos.x, 0.45, chairZ);
    _dummy.updateMatrix();
    chairSeats.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(pos.x, 0.76, chairZ - 0.25);
    _dummy.updateMatrix();
    chairBacks.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(pos.x - 0.28, 0.58, chairZ - 0.02);
    _dummy.updateMatrix();
    chairArms.setMatrixAt(i * 2, _dummy.matrix);
    _dummy.position.set(pos.x + 0.28, 0.58, chairZ - 0.02);
    _dummy.updateMatrix();
    chairArms.setMatrixAt(i * 2 + 1, _dummy.matrix);
  });

  [
    deskTops,
    deskLegs,
    pedestals,
    deskMats,
    keyboards,
    mice,
    mugs,
    notebooks,
    monStands,
    monBodies,
    chairBases,
    chairStems,
    chairSeats,
    chairBacks,
    chairArms,
    deskShadows,
    ...(managerEmployees.length > 0 ? [taskLampStems, taskLampHeads] : []),
  ].forEach((im) => {
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    group.add(im);
  });

  screensByVariant.forEach((items, vIdx) => {
    if (items.length === 0) return;
    const im = new THREE.InstancedMesh(monScreenGeo, monitorScreenMats[vIdx], items.length);
    items.forEach((it, idx) => {
      _dummy.position.set(it.x, it.y, it.z);
      _dummy.rotation.set(0, it.rotY, 0);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      im.setMatrixAt(idx, _dummy.matrix);
    });
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    group.add(im);
  });

  // =========================================================================
  // 7. BIOPHILIC ARCHITECTURAL PLANTERS (3-TIER SCULPTED FOLIAGE)
  // =========================================================================
  const planterCoords: Array<[number, number]> = [
    [14.5, 1.8], [26.5, 1.8], [14.5, 10.2], [26.5, 10.2],
    [14.5, 13.6], [26.5, 13.6], [14.5, 20.4], [26.5, 20.4],
    [14.5, 23.6], [26.5, 23.6], [14.5, 31.8], [26.5, 31.8],
    [1.6, 12.0], [12.5, 12.0], [28.5, 12.0], [39.5, 12.0],
    [1.6, 22.0], [12.5, 22.0], [28.5, 22.0], [39.5, 22.0],
    [16.8, 1.6], [24.2, 1.6], [16.8, 9.2], [24.2, 9.2],
  ];

  const potMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe6e0d5,
      roughness: 0.65,
      metalness: 0.05,
    })
  );
  const soilMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x33271e,
      roughness: 0.96,
      metalness: 0.0,
    })
  );
  const trunkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c4230,
      roughness: 0.9,
      metalness: 0.02,
    })
  );
  const leafMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x4c9466,
      roughness: 0.68,
      metalness: 0.02,
    })
  );

  const potGeo = trackGeo(new THREE.CylinderGeometry(0.42, 0.34, 0.64, 14));
  const soilGeo = trackGeo(new THREE.CylinderGeometry(0.38, 0.38, 0.04, 12));
  const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.05, 0.082, 0.94, 8));
  const canopyGeo = trackGeo(new THREE.DodecahedronGeometry(0.52, 1));

  const pots = new THREE.InstancedMesh(potGeo, potMat, planterCoords.length);
  const soils = new THREE.InstancedMesh(soilGeo, soilMat, planterCoords.length);
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, planterCoords.length);
  const canopiesA = new THREE.InstancedMesh(canopyGeo, leafMat, planterCoords.length);
  const canopiesB = new THREE.InstancedMesh(canopyGeo, leafMat, planterCoords.length);
  const canopiesC = new THREE.InstancedMesh(canopyGeo, leafMat, planterCoords.length);
  pots.castShadow = true;
  canopiesA.castShadow = true;

  planterCoords.forEach(([gx, gy], i) => {
    const pos = gridToWorld(gx, gy, _v);
    const s = 0.88 + ((i * 19) % 10) * 0.028;

    _dummy.position.set(pos.x, 0.32 * s, pos.z);
    _dummy.rotation.set(0, (i * 1.1) % Math.PI, 0);
    _dummy.scale.set(s, s, s);
    _dummy.updateMatrix();
    pots.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(pos.x, 0.62 * s, pos.z);
    _dummy.updateMatrix();
    soils.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(pos.x, 0.96 * s, pos.z);
    _dummy.scale.set(s, s, s);
    _dummy.updateMatrix();
    trunks.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(pos.x, 1.52 * s, pos.z);
    _dummy.rotation.set(0.2 * i, 0.7 * i, 0);
    _dummy.scale.set(1.06 * s, 0.86 * s, 1.06 * s);
    _dummy.updateMatrix();
    canopiesA.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(pos.x + 0.24 * s, 1.88 * s, pos.z - 0.14 * s);
    _dummy.scale.set(0.74 * s, 0.68 * s, 0.74 * s);
    _dummy.updateMatrix();
    canopiesB.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(pos.x - 0.2 * s, 1.72 * s, pos.z + 0.18 * s);
    _dummy.scale.set(0.62 * s, 0.58 * s, 0.62 * s);
    _dummy.updateMatrix();
    canopiesC.setMatrixAt(i, _dummy.matrix);

    _color.setHSL(0.37 + ((i % 4) - 1.5) * 0.018, 0.42, 0.34 + (i % 3) * 0.04);
    canopiesA.setColorAt(i, _color);
    _color.offsetHSL(0.018, 0.05, 0.06);
    canopiesB.setColorAt(i, _color);
    _color.offsetHSL(-0.015, -0.04, -0.03);
    canopiesC.setColorAt(i, _color);
  });

  [pots, soils, trunks, canopiesA, canopiesB, canopiesC].forEach((im) => {
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    group.add(im);
  });

  // =========================================================================
  // 8. CORRIDOR BRASS & WARM COVE INLAY STRIPS + FOYER GALLERY SCULPTURE
  // =========================================================================
  const vCorridorGeo = trackGeo(new THREE.BoxGeometry(0.085, 0.014, OFFICE_DEPTH - 4));
  const vGlowStripGeo = trackGeo(new THREE.BoxGeometry(0.035, 0.018, OFFICE_DEPTH - 4.4));
  const warmCoveMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf7dca3,
      emissive: new THREE.Color(0xdcb464),
      emissiveIntensity: 0.72,
      roughness: 0.25,
      metalness: 0.3,
    })
  );
  for (const gx of [14.5, 26.5]) {
    const p = gridToWorld(gx, 16, _v);
    const strip = new THREE.Mesh(vCorridorGeo, brassMat);
    strip.position.set(p.x, 0.015, 0);
    group.add(strip);

    const glow = new THREE.Mesh(vGlowStripGeo, warmCoveMat);
    glow.position.set(p.x, 0.017, 0);
    group.add(glow);
  }

  // Boutique Calacatta marble pedestal & brass kinetic sculpture at East-Center foyer
  const galleryPos = gridToWorld(26.5, 16.5, new THREE.Vector3());
  const plinthBase = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.68, 0.74, 0.88, 24)),
    quartzMarbleMat
  );
  plinthBase.position.set(galleryPos.x + 0.15, 0.46, galleryPos.z);
  plinthBase.castShadow = true;
  plinthBase.receiveShadow = true;
  group.add(plinthBase);

  const plinthCap = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.7, 0.7, 0.06, 24)),
    brassMat
  );
  plinthCap.position.set(galleryPos.x + 0.15, 0.92, galleryPos.z);
  group.add(plinthCap);

  const sculptureOuter = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.42, 0.045, 14, 36)),
    brassMat
  );
  sculptureOuter.position.set(galleryPos.x + 0.15, 1.46, galleryPos.z);
  sculptureOuter.rotation.set(0.25, 0.5, 0);
  sculptureOuter.castShadow = true;
  group.add(sculptureOuter);

  const sculptureInner = new THREE.Mesh(
    trackGeo(new THREE.OctahedronGeometry(0.2, 1)),
    warmCoveMat
  );
  sculptureInner.position.set(galleryPos.x + 0.15, 1.46, galleryPos.z);
  group.add(sculptureInner);

  // Subtle floating architectural sunlight dust motes (skipped on software WebGL)
  const dustCount = isSoftwareGl ? 0 : 140;
  let dustPoints: THREE.Points | null = null;
  let dustMat: THREE.PointsMaterial | null = null;
  let dustBasePositions: Float32Array | null = null;
  if (dustCount > 0) {
    const dustGeo = trackGeo(new THREE.BufferGeometry());
    const posArr = new Float32Array(dustCount * 3);
    dustBasePositions = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      const px = (((i * 73) % 100) / 100 - 0.5) * (OFFICE_WIDTH * 0.88);
      const py = 0.65 + (((i * 41) % 100) / 100) * 3.6;
      const pz = (((i * 97) % 100) / 100 - 0.5) * (OFFICE_DEPTH * 0.85);
      posArr[i * 3] = px;
      posArr[i * 3 + 1] = py;
      posArr[i * 3 + 2] = pz;
      dustBasePositions[i * 3] = px;
      dustBasePositions[i * 3 + 1] = py;
      dustBasePositions[i * 3 + 2] = pz;
    }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    dustMat = trackMat(
      new THREE.PointsMaterial({
        map: textures.dustParticleMap,
        color: 0xffe8c2,
        size: 0.16,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      })
    );
    dustPoints = new THREE.Points(dustGeo, dustMat);
    dustPoints.renderOrder = 6;
    group.add(dustPoints);
  }

  const setMood = (mood: LightingMoodId) => {
    const m = ARCHITECTURE_MOODS[mood];
    skyMat.uniforms.uTopColor.value.setHex(m.top);
    skyMat.uniforms.uMidColor.value.setHex(m.mid);
    skyMat.uniforms.uHorizonColor.value.setHex(m.horizon);
    skyMat.uniforms.uBottomColor.value.setHex(m.bottom);
    skyMat.uniforms.uSunDir.value.set(...m.sunDir).normalize();
    skyMat.uniforms.uSunColor.value.setHex(m.sunColor);
    skyMat.uniforms.uSunStrength.value = m.sunStrength;

    skylineMat.emissiveIntensity = m.skylineWindowEmissive;
    skylineMat.color.setHex(m.skylineTint);
    outerApronMat.color.setHex(m.outerApronColor);

    sunbeamMat.uniforms.uColor.value.setHex(m.sunbeamColor);
    sunbeamMat.uniforms.uOpacity.value = m.sunbeamOpacity;

    warmPendantMat.emissiveIntensity = m.pendantEmissive;
    ceilingLightEmissiveMat.emissiveIntensity = m.ceilingEmissive;
    if (dustMat) {
      dustMat.color.setHex(m.sunbeamColor);
      dustMat.opacity = mood === 'golden' ? 0.34 : mood === 'midnight' ? 0.16 : 0.22;
    }
    cloudMat.color.setHex(m.sunColor);
    cloudMat.opacity = mood === 'midnight' ? 0.06 : mood === 'daylight' ? 0.18 : 0.13;
  };

  return {
    group,
    holoCoreGroup,
    holoRingMesh,
    interactiveHotspots,
    setMood,
    update: (elapsed: number, conferenceActive: boolean, hasActiveWork = false) => {
      textures.updateAnimatedScreens(elapsed, hasActiveWork);
      cloudGroup.rotation.y = elapsed * 0.008;

      const spinSpeed = conferenceActive ? 1.65 : 0.45;
      holoCore.rotation.y = elapsed * spinSpeed;
      holoCore.rotation.x = Math.sin(elapsed * 0.8) * 0.25;
      holoRingMesh.rotation.z = -elapsed * (conferenceActive ? 2.1 : 0.6);
      const targetY = conferenceActive
        ? 1.62 + Math.sin(elapsed * 2.6) * 0.1
        : 1.32 + Math.sin(elapsed * 1.4) * 0.04;
      holoCoreGroup.position.y += (targetY - holoCoreGroup.position.y) * 0.08;
      holoCoreMat.emissiveIntensity = conferenceActive
        ? 1.35 + Math.sin(elapsed * 4.5) * 0.25
        : 0.6;

      // Subtle aviation beacon pulse on tall surrounding skyscrapers
      beaconMat.emissiveIntensity = 1.2 + Math.sin(elapsed * 2.2) * 0.8;
      sculptureOuter.rotation.y = elapsed * 0.35;
      sculptureInner.rotation.y = -elapsed * 0.55;

      if (dustPoints && dustBasePositions) {
        const attr = dustPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
        const arr = attr.array as Float32Array;
        for (let i = 0; i < dustCount; i++) {
          const phase = i * 0.73;
          arr[i * 3] = dustBasePositions[i * 3] + Math.sin(elapsed * 0.28 + phase) * 0.35;
          arr[i * 3 + 1] =
            dustBasePositions[i * 3 + 1] + Math.cos(elapsed * 0.34 + phase * 1.3) * 0.22;
          arr[i * 3 + 2] =
            dustBasePositions[i * 3 + 2] + Math.sin(elapsed * 0.22 + phase * 0.8) * 0.3;
        }
        attr.needsUpdate = true;
      }
    },
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
