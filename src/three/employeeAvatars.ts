import * as THREE from 'three';
import type { DelegationLink, EmployeeRecord, GridPoint } from '../shared/types.ts';
import {
  computeOfficeWalkPath,
  getDestinationContext,
  shortestAngleDelta,
  type WorkerPosture,
} from './officeMath.ts';
import type { OfficeTexturePack } from './proceduralTextures.ts';

export interface AvatarActor {
  id: string;
  record: EmployeeRecord;
  root: THREE.Group;
  bodyPivot: THREE.Group;
  pelvisGroup: THREE.Group;
  spinePivot: THREE.Group;
  headGroup: THREE.Group;
  leftThigh: THREE.Group;
  leftKnee: THREE.Group;
  rightThigh: THREE.Group;
  rightKnee: THREE.Group;
  leftShoulder: THREE.Group;
  leftElbow: THREE.Group;
  rightShoulder: THREE.Group;
  rightElbow: THREE.Group;
  eyes: [THREE.Mesh, THREE.Mesh];
  mouth: THREE.Mesh;
  statusRing: THREE.Mesh;
  statusRingMat: THREE.MeshBasicMaterial;
  workHalo: THREE.Mesh;
  hitProxy: THREE.Mesh;
  worldPos: THREE.Vector3;
  destTileKey: string;
  destWorldPos: THREE.Vector3;
  destPosture: WorkerPosture;
  destFacingYaw: number;
  waypoints: THREE.Vector3[];
  waypointIndex: number;
  yaw: number;
  sitBlend: number;
  phase: number;
  behaviorSeed: number;
}

interface RippleEffect {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
}

interface ArcEffect {
  id: string;
  tubeMesh: THREE.Mesh;
  tubeMat: THREE.MeshBasicMaterial;
  pulseMesh: THREE.Mesh;
  curve: THREE.QuadraticBezierCurve3;
  createdAt: number;
}

export interface EmployeeAvatarSystem {
  group: THREE.Group;
  hitProxies: THREE.Mesh[];
  actors: Map<string, AvatarActor>;
  syncEmployees: (employees: EmployeeRecord[]) => void;
  syncDelegationLinks: (links: DelegationLink[]) => void;
  spawnRipple: (x: number, z: number, colorHex?: number) => void;
  getActorHeadWorldPos: (id: string, out: THREE.Vector3) => boolean;
  update: (
    delta: number,
    elapsed: number,
    selectedId: string | null,
    hoveredId: string | null,
    speakingIds: Set<string>,
    voiceCallEmployeeId?: string | null,
    voiceAgentSpeaking?: boolean
  ) => void;
  dispose: () => void;
}

const _tmpVec = new THREE.Vector3();
const _midVec = new THREE.Vector3();
const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();

const STATUS_COLORS: Record<string, number> = {
  working: 0x6ea0f7,
  walking: 0x5db5aa,
  meeting: 0xd4a95a,
  awaiting_approval: 0xe89c3e,
  selected: 0xf4d48e,
  hovered: 0xe2e8f0,
  ceo: 0xc9a461,
  voiceListening: 0x34d399,
  voiceSpeaking: 0xf6c96e,
};

function tileKey(tile: GridPoint): string {
  return `${tile.gx.toFixed(2)},${tile.gy.toFixed(2)}`;
}

export function createEmployeeAvatarSystem(
  textures: OfficeTexturePack,
  isSoftwareGl = false
): EmployeeAvatarSystem {
  const group = new THREE.Group();
  const actors = new Map<string, AvatarActor>();
  const hitProxies: THREE.Mesh[] = [];
  const ripples: RippleEffect[] = [];
  const arcs = new Map<string, ArcEffect>();

  // --- Shared Articulated Humanoid Geometries (14+ anatomical parts, pooled for 104 workers) ---
  const shadowGeo = new THREE.PlaneGeometry(1.12, 1.12);
  const ringGeo = new THREE.RingGeometry(0.45, 0.56, 28);

  // Pelvis & tailored trousers / legs / knees / shoes
  const pelvisGeo = new THREE.CylinderGeometry(0.185, 0.195, 0.16, 12);
  const beltGeo = new THREE.CylinderGeometry(0.192, 0.192, 0.042, 12);
  const thighGeo = new THREE.CapsuleGeometry(0.072, 0.24, 4, 8);
  const shinGeo = new THREE.CapsuleGeometry(0.058, 0.26, 4, 8);
  const shoeGeo = new THREE.BoxGeometry(0.11, 0.068, 0.2);

  // Tailored blazers: tapered feminine vs structured athletic V-taper masculine
  const torsoGeo = new THREE.CylinderGeometry(0.222, 0.174, 0.49, 12);
  const femaleTorsoGeo = new THREE.CylinderGeometry(0.182, 0.142, 0.48, 12);
  const peplumGeo = new THREE.CylinderGeometry(0.146, 0.188, 0.13, 12);
  const shirtFrontGeo = new THREE.BoxGeometry(0.11, 0.24, 0.06);
  const tieGeo = new THREE.BoxGeometry(0.042, 0.22, 0.03);
  const pocketSquareGeo = new THREE.BoxGeometry(0.048, 0.032, 0.02);
  const necklaceGeo = new THREE.TorusGeometry(0.082, 0.008, 6, 16, Math.PI * 1.1);
  const pendantGemGeo = new THREE.OctahedronGeometry(0.018, 0);

  // Articulated upper arm, forearm & hand + luxury wristwatch
  const shoulderCapGeo = new THREE.SphereGeometry(0.068, 8, 8);
  const upperArmGeo = new THREE.CapsuleGeometry(0.056, 0.18, 4, 8);
  const forearmGeo = new THREE.CapsuleGeometry(0.046, 0.19, 4, 8);
  const handGeo = new THREE.SphereGeometry(0.048, 8, 8);
  const watchGeo = new THREE.CylinderGeometry(0.052, 0.052, 0.028, 12);

  // Sculpted head, neck, facial features, hairstyles, beard, jewelry & glasses
  const neckGeo = new THREE.CylinderGeometry(0.06, 0.07, 0.11, 10);
  const headGeo = new THREE.SphereGeometry(0.185, 16, 14);
  const noseGeo = new THREE.ConeGeometry(0.021, 0.052, 6);
  const earGeo = new THREE.SphereGeometry(0.03, 6, 6);
  const earringGeo = new THREE.SphereGeometry(0.014, 8, 8);
  const scleraGeo = new THREE.SphereGeometry(0.024, 6, 6);
  const eyeGeo = new THREE.SphereGeometry(0.017, 6, 6);
  const lashGeo = new THREE.BoxGeometry(0.036, 0.007, 0.012);
  const mouthGeo = new THREE.BoxGeometry(0.048, 0.012, 0.012);
  const browGeo = new THREE.BoxGeometry(0.046, 0.011, 0.015);
  const beardGeo = new THREE.SphereGeometry(0.188, 12, 10, 0, Math.PI * 2, Math.PI * 0.56, Math.PI * 0.42);
  const hairCapGeo = new THREE.SphereGeometry(0.198, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const hairBobGeo = new THREE.CylinderGeometry(0.192, 0.214, 0.22, 14);
  const hairLongBackGeo = new THREE.CapsuleGeometry(0.145, 0.34, 6, 12);
  const hairSideLockGeo = new THREE.CapsuleGeometry(0.045, 0.24, 4, 8);
  const hairPonytailGeo = new THREE.ConeGeometry(0.072, 0.34, 10);
  const hairBangsGeo = new THREE.SphereGeometry(0.16, 10, 8, 0, Math.PI, 0, Math.PI * 0.42);
  const hairQuiffGeo = new THREE.BoxGeometry(0.15, 0.075, 0.15);
  const hairBunGeo = new THREE.SphereGeometry(0.088, 10, 8);
  const glassesRimGeo = new THREE.TorusGeometry(0.036, 0.006, 6, 12);
  const glassesBridgeGeo = new THREE.BoxGeometry(0.03, 0.008, 0.008);

  // Executive badge, working halo & raycast proxy
  const badgeGeo = new THREE.OctahedronGeometry(0.078, 0);
  const workHaloGeo = new THREE.TorusGeometry(0.3, 0.022, 8, 24);
  const hitProxyGeo = new THREE.CylinderGeometry(0.56, 0.56, 1.95, 10);
  const rippleGeo = new THREE.RingGeometry(0.32, 0.44, 28);
  const pulseGeo = new THREE.SphereGeometry(0.13, 10, 10);

  const sharedGeos: THREE.BufferGeometry[] = [
    shadowGeo,
    ringGeo,
    pelvisGeo,
    beltGeo,
    thighGeo,
    shinGeo,
    shoeGeo,
    torsoGeo,
    femaleTorsoGeo,
    peplumGeo,
    shirtFrontGeo,
    tieGeo,
    pocketSquareGeo,
    necklaceGeo,
    pendantGemGeo,
    upperArmGeo,
    forearmGeo,
    handGeo,
    watchGeo,
    shoulderCapGeo,
    neckGeo,
    headGeo,
    noseGeo,
    earGeo,
    earringGeo,
    scleraGeo,
    eyeGeo,
    lashGeo,
    mouthGeo,
    browGeo,
    beardGeo,
    hairCapGeo,
    hairBobGeo,
    hairLongBackGeo,
    hairSideLockGeo,
    hairPonytailGeo,
    hairBangsGeo,
    hairQuiffGeo,
    hairBunGeo,
    glassesRimGeo,
    glassesBridgeGeo,
    badgeGeo,
    workHaloGeo,
    hitProxyGeo,
    rippleGeo,
    pulseGeo,
  ];

  // --- Cached PBR Materials ---
  const materialCache = new Map<string, THREE.Material>();
  const getCachedStdMat = (
    key: string,
    color: number,
    roughness: number,
    metalness: number,
    emissive = 0x000000,
    emissiveIntensity = 0
  ): THREE.MeshStandardMaterial => {
    const existing = materialCache.get(key);
    if (existing) return existing as THREE.MeshStandardMaterial;
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      emissive: new THREE.Color(emissive),
      emissiveIntensity,
    });
    materialCache.set(key, mat);
    return mat;
  };

  const getCachedClothMat = (key: string, color: number, roughness: number): THREE.Material => {
    const existing = materialCache.get(key);
    if (existing) return existing;
    const mat = isSoftwareGl
      ? new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.04 })
      : new THREE.MeshPhysicalMaterial({
          color,
          roughness,
          metalness: 0.03,
          sheen: 0.28,
          sheenRoughness: 0.72,
          sheenColor: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.3),
        });
    materialCache.set(key, mat);
    return mat;
  };

  const shadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadowMap,
    transparent: true,
    depthWrite: false,
    opacity: 0.42,
  });
  const hitProxyMat = new THREE.MeshBasicMaterial({ visible: false });
  const trousersPalette = [
    getCachedStdMat('pants_0', 0x202736, 0.85, 0.04),
    getCachedStdMat('pants_1', 0x2a3140, 0.84, 0.04),
    getCachedStdMat('pants_2', 0x2c2826, 0.86, 0.04),
    getCachedStdMat('pants_3', 0x1d293b, 0.85, 0.04),
  ];
  const beltMat = getCachedStdMat('belt', 0x161210, 0.42, 0.25);
  const shoeMat = getCachedStdMat('shoe', 0x1a1615, 0.48, 0.14);
  const whiteShirtMat = getCachedStdMat('whiteShirt', 0xf6f8fc, 0.65, 0.03);
  const scleraMat = getCachedStdMat('sclera', 0xf6f8fc, 0.35, 0.02);
  const eyeMat = getCachedStdMat('eye', 0x111622, 0.18, 0.12);
  const mouthMat = getCachedStdMat('mouth', 0x9b5750, 0.62, 0.04);
  const femaleLipPalette = [
    getCachedStdMat('lip_0', 0xc75469, 0.35, 0.08),
    getCachedStdMat('lip_1', 0xb33d54, 0.32, 0.1),
    getCachedStdMat('lip_2', 0xd46d7a, 0.38, 0.08),
  ];
  const pearlMat = getCachedStdMat('pearl', 0xfdf8ef, 0.18, 0.25);
  const glassesMat = getCachedStdMat('glasses', 0x1a202c, 0.28, 0.72);
  const goldAccentMat = getCachedStdMat('gold', 0xe5c074, 0.22, 0.86, 0xc9a461, 0.26);
  const managerAccentMat = getCachedStdMat('mgr', 0x7ca2f0, 0.24, 0.78, 0x5a84d6, 0.22);
  const workHaloMat = getCachedStdMat('workHalo', 0x8cb8ff, 0.18, 0.65, 0x6ea0f7, 0.95);
  const pulseMat = new THREE.MeshBasicMaterial({ color: 0xf9e5b7 });

  const perActorMaterials: THREE.Material[] = [];

  const createActor = (emp: EmployeeRecord, index: number): AvatarActor => {
    const root = new THREE.Group();
    const initialTile = emp.targetTile ?? emp.currentTile;
    const destCtx = getDestinationContext(emp, initialTile);
    const startPos = destCtx.seatWorldPos.clone();
    root.position.set(startPos.x, 0.055, startPos.z);

    // 1. Soft grounding shadow
    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.012;
    root.add(shadow);

    // 2. Dynamic floor ring (selected / hovered / active status)
    const statusRingMat = new THREE.MeshBasicMaterial({
      color: emp.tier === 'ceo' ? STATUS_COLORS.ceo : STATUS_COLORS.working,
      transparent: true,
      opacity: emp.tier === 'ceo' ? 0.52 : 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    perActorMaterials.push(statusRingMat);
    const statusRing = new THREE.Mesh(ringGeo, statusRingMat);
    statusRing.rotation.x = -Math.PI / 2;
    statusRing.position.y = 0.022;
    root.add(statusRing);

    const isFem =
      emp.appearance.style === 'feminine' ||
      (emp.appearance.style !== 'masculine' &&
        /Aria|Nadia|Sophia|Priya|Aiko|Zara|Clara|Mei-Ling|Chloe|Anika|Hannah|Tessa|Yuna|Amara|Freya|Elena|Yuki|Sofia|Leila|Isabelle|Maya|Camille|Minji|Amina|Katerina|Grace|Linnea|Meera|Sienna|Beatriz|Fatima|Hana|Valentina|Nora|Sora|Avery|Rachel|Phoebe|Soo-Jin|Diana|Ananya|Lina|Gabriela|Suki|Divya|Maren|Julia|Valeria|Layla|Claire|Miriam|Kavita|Helena|Yasmine|Keiko|Rebecca|Olivia|Aisha|Natalie|Tunde|Klara|Fiona|Zoe|Lucia|Ingrid/i.test(
          emp.name
        ));

    // Body pivot (orientation & tier proportion)
    const bodyPivot = new THREE.Group();
    const baseHeight = isFem ? 0.96 : 1.01;
    const scaleBoost =
      emp.tier === 'ceo' ? 1.04 : emp.tier === 'manager' ? 1.01 : baseHeight + (index % 3) * 0.015;
    bodyPivot.scale.setScalar(scaleBoost);
    root.add(bodyPivot);

    const jacketMat = getCachedClothMat(`shirt_${emp.appearance.shirtColor}`, emp.appearance.shirtColor, 0.74);
    const skinMat = getCachedStdMat(
      `skin_${emp.appearance.skinColor}`,
      emp.appearance.skinColor,
      0.58,
      0.03
    );
    const hairMat = getCachedStdMat(
      `hair_${emp.appearance.hairColor}`,
      emp.appearance.hairColor,
      0.78,
      0.06
    );
    const pantsMat = trousersPalette[index % trousersPalette.length];

    // 3. Pelvis Root (height blends cleanly between standing 0.78 and seated 0.48)
    const pelvisGroup = new THREE.Group();
    pelvisGroup.position.set(0, 0.48, 0);
    bodyPivot.add(pelvisGroup);

    const pelvisMesh = new THREE.Mesh(pelvisGeo, isFem ? jacketMat : pantsMat);
    pelvisMesh.scale.set(isFem ? 1.02 : 1.06, 1, 0.78);
    pelvisMesh.castShadow = true;
    pelvisGroup.add(pelvisMesh);

    const beltMesh = new THREE.Mesh(beltGeo, isFem ? goldAccentMat : beltMat);
    beltMesh.position.y = 0.065;
    beltMesh.scale.set(isFem ? 1.03 : 1.07, 0.85, 0.8);
    pelvisGroup.add(beltMesh);

    // 4. Articulated Left & Right Legs (Thigh -> Knee -> Shin -> Shoe)
    const buildLeg = (side: -1 | 1) => {
      const thighPivot = new THREE.Group();
      thighPivot.position.set(side * 0.1, -0.02, 0);

      const thighMesh = new THREE.Mesh(thighGeo, pantsMat);
      thighMesh.position.y = -0.17;
      thighMesh.castShadow = true;
      thighPivot.add(thighMesh);

      const kneePivot = new THREE.Group();
      kneePivot.position.set(0, -0.34, 0);

      const shinMesh = new THREE.Mesh(shinGeo, pantsMat);
      shinMesh.position.y = -0.17;
      shinMesh.castShadow = true;
      kneePivot.add(shinMesh);

      const shoeMesh = new THREE.Mesh(shoeGeo, shoeMat);
      shoeMesh.position.set(0, -0.35, 0.045);
      shoeMesh.castShadow = true;
      kneePivot.add(shoeMesh);

      thighPivot.add(kneePivot);
      pelvisGroup.add(thighPivot);
      return { thighPivot, kneePivot };
    };

    const leftLegRig = buildLeg(-1);
    const rightLegRig = buildLeg(1);

    // 5. Spine & Tailored Bespoke Blazer / Silhouette
    const spinePivot = new THREE.Group();
    spinePivot.position.set(0, 0.08, 0);
    pelvisGroup.add(spinePivot);

    const torsoMesh = new THREE.Mesh(isFem ? femaleTorsoGeo : torsoGeo, jacketMat);
    torsoMesh.position.y = 0.25;
    torsoMesh.scale.set(isFem ? 1.02 : 1.08, 1.0, 0.74);
    torsoMesh.castShadow = true;
    torsoMesh.receiveShadow = true;
    spinePivot.add(torsoMesh);

    if (isFem) {
      // Sculpted blazer peplum & delicate gold pendant necklace
      const peplum = new THREE.Mesh(peplumGeo, jacketMat);
      peplum.position.y = 0.04;
      peplum.scale.set(1.02, 1, 0.76);
      spinePivot.add(peplum);

      const necklace = new THREE.Mesh(necklaceGeo, goldAccentMat);
      necklace.position.set(0, 0.455, 0.055);
      necklace.rotation.x = Math.PI * 0.42;
      spinePivot.add(necklace);

      const gem = new THREE.Mesh(pendantGemGeo, emp.tier === 'ceo' ? goldAccentMat : pearlMat);
      gem.position.set(0, 0.415, 0.14);
      spinePivot.add(gem);
    } else {
      // Crisp dress shirt V-insert, silk tie & pocket square
      const shirtFront = new THREE.Mesh(shirtFrontGeo, whiteShirtMat);
      shirtFront.position.set(0, 0.34, 0.135);
      spinePivot.add(shirtFront);

      const tie = new THREE.Mesh(
        tieGeo,
        emp.tier === 'ceo' ? goldAccentMat : emp.tier === 'manager' ? managerAccentMat : beltMat
      );
      tie.position.set(0, 0.32, 0.16);
      spinePivot.add(tie);

      const pocketSq = new THREE.Mesh(pocketSquareGeo, emp.tier === 'manager' ? goldAccentMat : whiteShirtMat);
      pocketSq.position.set(0.11, 0.37, 0.132);
      pocketSq.rotation.z = -0.15;
      spinePivot.add(pocketSq);
    }

    // 6. Articulated Left & Right Arms (Shoulder -> Upper Arm -> Elbow -> Forearm -> Hand)
    const buildArm = (side: -1 | 1) => {
      const shoulderPivot = new THREE.Group();
      shoulderPivot.position.set(side * (isFem ? 0.215 : 0.258), 0.44, 0);

      const shoulderCap = new THREE.Mesh(shoulderCapGeo, jacketMat);
      shoulderCap.scale.setScalar(isFem ? 0.85 : 1.06);
      shoulderPivot.add(shoulderCap);

      const armScale = isFem ? 0.84 : 1.0;
      const upperArmMesh = new THREE.Mesh(upperArmGeo, jacketMat);
      upperArmMesh.position.y = -0.13;
      upperArmMesh.scale.set(armScale, 1, armScale);
      upperArmMesh.castShadow = true;
      shoulderPivot.add(upperArmMesh);

      const elbowPivot = new THREE.Group();
      elbowPivot.position.set(0, -0.25, 0);

      const forearmMesh = new THREE.Mesh(forearmGeo, jacketMat);
      forearmMesh.position.y = -0.125;
      forearmMesh.scale.set(armScale, 1, armScale);
      forearmMesh.castShadow = true;
      elbowPivot.add(forearmMesh);

      if (side === -1) {
        // Luxury gold/steel wristwatch or bracelet on left wrist
        const wrist = new THREE.Mesh(watchGeo, isFem ? goldAccentMat : glassesMat);
        wrist.position.set(0, -0.2, 0);
        wrist.scale.set(isFem ? 0.85 : 1.0, 0.75, isFem ? 0.85 : 1.0);
        elbowPivot.add(wrist);
      }

      const handMesh = new THREE.Mesh(handGeo, skinMat);
      handMesh.position.set(0, -0.25, 0.01);
      handMesh.scale.set(0.85 * armScale, 1.05, 0.65 * armScale);
      elbowPivot.add(handMesh);

      shoulderPivot.add(elbowPivot);
      spinePivot.add(shoulderPivot);
      return { shoulderPivot, elbowPivot };
    };

    const leftArmRig = buildArm(-1);
    const rightArmRig = buildArm(1);

    // 7. Neck & Sculpted Realistic Head (+ facial features, varied hairstyles & glasses)
    const neckMesh = new THREE.Mesh(neckGeo, skinMat);
    neckMesh.position.set(0, 0.53, 0);
    spinePivot.add(neckMesh);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.69, 0.01);
    spinePivot.add(headGroup);

    const headMesh = new THREE.Mesh(headGeo, skinMat);
    headMesh.scale.set(0.93, 1.06, 0.96);
    headMesh.castShadow = true;
    headGroup.add(headMesh);

    // Nose & ears for clear human facial silhouette
    const nose = new THREE.Mesh(noseGeo, skinMat);
    nose.position.set(0, -0.01, 0.18);
    nose.rotation.x = Math.PI / 2;
    headGroup.add(nose);

    const actorEyes: THREE.Mesh[] = [];
    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, skinMat);
      ear.position.set(sx * 0.172, 0.0, -0.01);
      ear.scale.set(0.55, 1.15, 0.8);
      headGroup.add(ear);

      const sclera = new THREE.Mesh(scleraGeo, scleraMat);
      sclera.position.set(sx * 0.064, 0.025, 0.158);
      sclera.scale.set(1.1, 0.9, 0.65);
      headGroup.add(sclera);

      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(sx * 0.064, 0.025, 0.168);
      headGroup.add(eye);
      actorEyes.push(eye);

      const brow = new THREE.Mesh(browGeo, hairMat);
      brow.position.set(sx * 0.064, 0.062, 0.166);
      brow.scale.set(1, isFem ? 0.85 : 1.15, 1);
      brow.rotation.z = isFem ? sx * -0.06 : 0;
      headGroup.add(brow);

      if (isFem) {
        // Subtle eyelash wing + pearl/gold earring stud
        const lash = new THREE.Mesh(lashGeo, eyeMat);
        lash.position.set(sx * 0.072, 0.036, 0.168);
        lash.rotation.z = sx * 0.12;
        headGroup.add(lash);

        const earring = new THREE.Mesh(earringGeo, index % 2 === 0 ? pearlMat : goldAccentMat);
        earring.position.set(sx * 0.175, -0.035, -0.006);
        headGroup.add(earring);
      }
    }

    const mouth = new THREE.Mesh(
      mouthGeo,
      isFem ? femaleLipPalette[index % femaleLipPalette.length] : mouthMat
    );
    mouth.position.set(0, -0.068, 0.165);
    headGroup.add(mouth);

    // Distinct Bespoke Hairstyles & Male Grooming
    const hairCap = new THREE.Mesh(hairCapGeo, hairMat);
    hairCap.position.set(0, 0.032, -0.008);
    hairCap.rotation.x = -0.16;
    hairCap.scale.set(0.96, 1.04, 1.0);
    hairCap.castShadow = true;
    headGroup.add(hairCap);

    if (isFem) {
      const femStyle = index % 5;
      if (femStyle === 0 || femStyle === 4) {
        // Long cascading layered waves + face-framing locks
        const backHair = new THREE.Mesh(hairLongBackGeo, hairMat);
        backHair.position.set(0, -0.16, -0.13);
        backHair.rotation.x = 0.14;
        backHair.scale.set(femStyle === 4 ? 1.12 : 1.0, 1.0, 0.72);
        backHair.castShadow = true;
        headGroup.add(backHair);

        for (const sx of [-1, 1]) {
          const sideLock = new THREE.Mesh(hairSideLockGeo, hairMat);
          sideLock.position.set(sx * 0.15, -0.09, 0.04);
          sideLock.rotation.z = sx * -0.08;
          headGroup.add(sideLock);
        }
      } else if (femStyle === 1) {
        // Sleek high executive ponytail
        const pony = new THREE.Mesh(hairPonytailGeo, hairMat);
        pony.position.set(0, 0.02, -0.22);
        pony.rotation.x = 2.65;
        pony.castShadow = true;
        headGroup.add(pony);
      } else if (femStyle === 2) {
        // Chic Parisian bob + side bangs
        const bob = new THREE.Mesh(hairBobGeo, hairMat);
        bob.position.set(0, -0.04, -0.035);
        bob.scale.set(0.97, 1, 0.92);
        headGroup.add(bob);

        const bangs = new THREE.Mesh(hairBangsGeo, hairMat);
        bangs.position.set(0.03, 0.09, 0.07);
        bangs.rotation.set(0.35, 0.25, -0.15);
        headGroup.add(bangs);
      } else {
        // Royal updo bun with gold hairpin
        const bun = new THREE.Mesh(hairBunGeo, hairMat);
        bun.position.set(0, 0.08, -0.18);
        headGroup.add(bun);

        const pin = new THREE.Mesh(glassesBridgeGeo, goldAccentMat);
        pin.position.set(0, 0.09, -0.22);
        pin.scale.set(2.4, 1.2, 1.2);
        pin.rotation.z = 0.45;
        headGroup.add(pin);
      }
    } else {
      const maleStyle = index % 3;
      if (maleStyle === 0) {
        // Textured executive pompadour volume
        const pomp = new THREE.Mesh(hairQuiffGeo, hairMat);
        pomp.position.set(0, 0.16, 0.04);
        pomp.rotation.x = -0.22;
        headGroup.add(pomp);
      } else if (maleStyle === 1) {
        // Sculpted modern front quiff
        const quiff = new THREE.Mesh(hairQuiffGeo, hairMat);
        quiff.position.set(0.02, 0.145, 0.07);
        quiff.scale.set(0.85, 0.85, 0.72);
        quiff.rotation.set(-0.35, 0, -0.12);
        headGroup.add(quiff);
      }
      // Neat designer trimmed beard on ~45% of male staff
      if (index % 2 === 0) {
        const beard = new THREE.Mesh(beardGeo, hairMat);
        beard.position.set(0, -0.01, 0.008);
        beard.scale.set(0.92, 1.02, 0.96);
        headGroup.add(beard);
      }
    }

    // Sleek glasses on ~25% of workers
    if (index % 4 === 1) {
      for (const sx of [-0.064, 0.064]) {
        const rim = new THREE.Mesh(glassesRimGeo, glassesMat);
        rim.position.set(sx, 0.025, 0.178);
        headGroup.add(rim);
      }
      const bridge = new THREE.Mesh(glassesBridgeGeo, glassesMat);
      bridge.position.set(0, 0.028, 0.18);
      headGroup.add(bridge);
    }

    // Subtle executive / VP rank emblem above head
    if (emp.tier === 'ceo' || emp.tier === 'manager') {
      const badge = new THREE.Mesh(
        badgeGeo,
        emp.tier === 'ceo' ? goldAccentMat : managerAccentMat
      );
      badge.position.y = 0.36;
      badge.scale.setScalar(emp.tier === 'ceo' ? 1.15 : 0.84);
      headGroup.add(badge);
    }

    // Floating holographic work halo (strictly visible ONLY when executing real work/tool)
    const workHalo = new THREE.Mesh(workHaloGeo, workHaloMat);
    workHalo.rotation.x = Math.PI / 2;
    workHalo.position.y = 1.88;
    workHalo.visible = false;
    root.add(workHalo);

    // 8. Dedicated Raycast Hitbox Proxy on Layer 1
    const hitProxy = new THREE.Mesh(hitProxyGeo, hitProxyMat);
    hitProxy.position.y = 0.96;
    hitProxy.layers.set(1);
    hitProxy.userData.employeeId = emp.id;
    root.add(hitProxy);
    hitProxies.push(hitProxy);

    group.add(root);

    const startSeated = destCtx.posture === 'desk' || destCtx.posture === 'conference';

    return {
      id: emp.id,
      record: emp,
      root,
      bodyPivot,
      pelvisGroup,
      spinePivot,
      headGroup,
      leftThigh: leftLegRig.thighPivot,
      leftKnee: leftLegRig.kneePivot,
      rightThigh: rightLegRig.thighPivot,
      rightKnee: rightLegRig.kneePivot,
      leftShoulder: leftArmRig.shoulderPivot,
      leftElbow: leftArmRig.elbowPivot,
      rightShoulder: rightArmRig.shoulderPivot,
      rightElbow: rightArmRig.elbowPivot,
      eyes: [actorEyes[0], actorEyes[1]],
      mouth,
      statusRing,
      statusRingMat,
      workHalo,
      hitProxy,
      worldPos: startPos.clone(),
      destTileKey: tileKey(initialTile),
      destWorldPos: destCtx.seatWorldPos.clone(),
      destPosture: destCtx.posture,
      destFacingYaw: destCtx.facingYaw,
      waypoints: [],
      waypointIndex: 0,
      yaw: destCtx.facingYaw,
      sitBlend: startSeated ? 1 : 0,
      phase: (index * 1.618) % (Math.PI * 2),
      behaviorSeed: ((index * 37 + 13) % 100) / 100,
    };
  };

  const syncEmployees = (employees: EmployeeRecord[]) => {
    employees.forEach((emp, idx) => {
      const existing = actors.get(emp.id);
      const destTile = emp.targetTile ?? emp.currentTile;
      if (!existing) {
        const actor = createActor(emp, idx);
        actors.set(emp.id, actor);
      } else {
        existing.record = emp;
        const nextKey = tileKey(destTile);
        if (nextKey !== existing.destTileKey) {
          existing.destTileKey = nextKey;
          const destCtx = getDestinationContext(emp, destTile);
          existing.destWorldPos.copy(destCtx.seatWorldPos);
          existing.destPosture = destCtx.posture;
          existing.destFacingYaw = destCtx.facingYaw;
          existing.waypoints = computeOfficeWalkPath(existing.worldPos, destCtx.seatWorldPos);
          existing.waypointIndex = 0;
        }
      }
    });
  };

  const syncDelegationLinks = (links: DelegationLink[]) => {
    const activeIds = new Set(links.map((l) => l.id));

    for (const [id, arc] of arcs.entries()) {
      if (!activeIds.has(id)) {
        group.remove(arc.tubeMesh);
        group.remove(arc.pulseMesh);
        arc.tubeMesh.geometry.dispose();
        arc.tubeMat.dispose();
        arcs.delete(id);
      }
    }

    for (const link of links) {
      if (arcs.has(link.id)) continue;
      const fromActor = actors.get(link.fromEmployeeId);
      const toActor = actors.get(link.toEmployeeId);
      if (!fromActor || !toActor) continue;

      _p0.set(fromActor.worldPos.x, 1.75, fromActor.worldPos.z);
      _p1.set(toActor.worldPos.x, 1.75, toActor.worldPos.z);
      const dist = _p0.distanceTo(_p1);
      _midVec
        .addVectors(_p0, _p1)
        .multiplyScalar(0.5)
        .setY(Math.min(8.2, 2.7 + dist * 0.2));

      const curve = new THREE.QuadraticBezierCurve3(_p0.clone(), _midVec.clone(), _p1.clone());
      const tubeGeo = new THREE.TubeGeometry(curve, 28, 0.042, 6, false);
      const tubeMat = new THREE.MeshBasicMaterial({
        color: 0xe3bf72,
        transparent: true,
        opacity: 0.72,
      });
      const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
      group.add(tubeMesh);

      const pulseMesh = new THREE.Mesh(pulseGeo, pulseMat);
      group.add(pulseMesh);

      arcs.set(link.id, {
        id: link.id,
        tubeMesh,
        tubeMat,
        pulseMesh,
        curve,
        createdAt: link.createdAt,
      });
    }
  };

  const spawnRipple = (x: number, z: number, colorHex = 0xe8c47a) => {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(rippleGeo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.08, z);
    group.add(mesh);
    ripples.push({ mesh, mat, age: 0, maxAge: 0.65 });
  };

  const getActorHeadWorldPos = (id: string, out: THREE.Vector3): boolean => {
    const actor = actors.get(id);
    if (!actor) return false;
    const headY = THREE.MathUtils.lerp(2.08, 1.76, actor.sitBlend);
    out.set(actor.worldPos.x, headY, actor.worldPos.z);
    return true;
  };

  const update = (
    delta: number,
    elapsed: number,
    selectedId: string | null,
    hoveredId: string | null,
    speakingIds: Set<string>,
    voiceCallEmployeeId: string | null = null,
    voiceAgentSpeaking = false
  ) => {
    const dt = Math.min(delta, 0.06);
    const walkSpeed = 10.6;
    const lerpFast = Math.min(1, dt * 11);
    const lerpMed = Math.min(1, dt * 7);

    for (const actor of actors.values()) {
      const hasMoreWaypoints = actor.waypointIndex < actor.waypoints.length;
      const isMoving = hasMoreWaypoints;

      if (isMoving) {
        const wp = actor.waypoints[actor.waypointIndex];
        const dx = wp.x - actor.worldPos.x;
        const dz = wp.z - actor.worldPos.z;
        const dist = Math.hypot(dx, dz);

        if (dist <= 0.14) {
          actor.worldPos.x = wp.x;
          actor.worldPos.z = wp.z;
          actor.waypointIndex++;
        } else {
          const step = Math.min(dist, walkSpeed * dt);
          actor.worldPos.x += (dx / dist) * step;
          actor.worldPos.z += (dz / dist) * step;

          const moveYaw = Math.atan2(dx, dz);
          actor.yaw += shortestAngleDelta(actor.yaw, moveYaw) * Math.min(1, dt * 13);
        }

        // Smoothly stand up from chair while walking
        actor.sitBlend = Math.max(0, actor.sitBlend - dt * 5.5);

        // Realistic multi-joint human walk stride kinematics
        const walkCycle = elapsed * 10.2 + actor.phase;
        const stride = Math.sin(walkCycle);
        const oppStride = -stride;

        actor.leftThigh.rotation.x = stride * 0.54;
        actor.rightThigh.rotation.x = oppStride * 0.54;
        // Knees flex naturally during swing-through phase
        actor.leftKnee.rotation.x = Math.max(0, -Math.cos(walkCycle)) * 0.72 + 0.06;
        actor.rightKnee.rotation.x = Math.max(0, Math.cos(walkCycle)) * 0.72 + 0.06;

        // Counter-swinging arms with natural elbow bend
        actor.leftShoulder.rotation.x = oppStride * 0.44;
        actor.rightShoulder.rotation.x = stride * 0.44;
        actor.leftShoulder.rotation.z = 0.06;
        actor.rightShoulder.rotation.z = -0.06;
        actor.leftElbow.rotation.x = -0.22 - Math.max(0, -oppStride) * 0.34;
        actor.rightElbow.rotation.x = -0.22 - Math.max(0, -stride) * 0.34;

        // Subtle torso counter-twist, forward lean & vertical stride bob
        actor.spinePivot.rotation.y = stride * 0.09;
        actor.spinePivot.rotation.x = 0.08;
        actor.headGroup.rotation.y += (0 - actor.headGroup.rotation.y) * lerpFast;
        actor.headGroup.rotation.x += (0 - actor.headGroup.rotation.x) * lerpFast;
        actor.pelvisGroup.position.y =
          THREE.MathUtils.lerp(0.78, 0.48, actor.sitBlend) +
          Math.abs(Math.cos(walkCycle)) * 0.048;
      } else {
        // Arrived at destination — orient accurately toward monitor, conference table, or huddle
        actor.yaw += shortestAngleDelta(actor.yaw, actor.destFacingYaw) * lerpMed;

        const shouldSit = actor.destPosture === 'desk' || actor.destPosture === 'conference';
        const targetSit = shouldSit ? 1 : 0;
        actor.sitBlend += (targetSit - actor.sitBlend) * Math.min(1, dt * 6.5);

        const breath = Math.sin(elapsed * 1.9 + actor.phase) * 0.012;
        actor.pelvisGroup.position.y =
          THREE.MathUtils.lerp(0.78, 0.48, actor.sitBlend) + breath;

        // Seated legs (thighs forward horizontal, knees bent 85 deg) vs standing neutral
        const seatedThighX = -1.48;
        const seatedKneeX = 1.48;
        const targetThighX = seatedThighX * actor.sitBlend;
        const targetKneeX = seatedKneeX * actor.sitBlend;

        actor.leftThigh.rotation.x += (targetThighX - actor.leftThigh.rotation.x) * lerpFast;
        actor.rightThigh.rotation.x += (targetThighX - actor.rightThigh.rotation.x) * lerpFast;
        actor.leftKnee.rotation.x += (targetKneeX - actor.leftKnee.rotation.x) * lerpFast;
        actor.rightKnee.rotation.x += (targetKneeX - actor.rightKnee.rotation.x) * lerpFast;

        const isOnVoiceCall = actor.id === voiceCallEmployeeId;
        const isSpeaking = speakingIds.has(actor.id) || (isOnVoiceCall && voiceAgentSpeaking);
        const isWorking =
          actor.record.status === 'working' || Boolean(actor.record.activeToolName);
        const isMeeting = actor.record.status === 'meeting' || actor.destPosture === 'conference';
        const isApproval = actor.record.status === 'awaiting_approval';

        if (isOnVoiceCall) {
          // Live phone/voice call posture: expressive talking gestures or attentive nodding
          if (voiceAgentSpeaking) {
            const talkGest = Math.sin(elapsed * 6.4 + actor.phase);
            actor.spinePivot.rotation.x += (0.07 - actor.spinePivot.rotation.x) * lerpMed;
            actor.spinePivot.rotation.y += (Math.sin(elapsed * 2.2) * 0.14 - actor.spinePivot.rotation.y) * lerpMed;
            actor.leftShoulder.rotation.x += (-0.58 + talkGest * 0.16 - actor.leftShoulder.rotation.x) * lerpFast;
            actor.rightShoulder.rotation.x += (-0.64 - talkGest * 0.2 - actor.rightShoulder.rotation.x) * lerpFast;
            actor.leftShoulder.rotation.z += (0.14 - actor.leftShoulder.rotation.z) * lerpFast;
            actor.rightShoulder.rotation.z += (-0.14 - actor.rightShoulder.rotation.z) * lerpFast;
            actor.leftElbow.rotation.x += (-1.02 - Math.abs(talkGest) * 0.22 - actor.leftElbow.rotation.x) * lerpFast;
            actor.rightElbow.rotation.x += (-1.08 + talkGest * 0.18 - actor.rightElbow.rotation.x) * lerpFast;
            actor.headGroup.rotation.y += (Math.sin(elapsed * 2.8) * 0.18 - actor.headGroup.rotation.y) * lerpMed;
            actor.headGroup.rotation.x += (Math.sin(elapsed * 5.2) * 0.08 - actor.headGroup.rotation.x) * lerpMed;
            actor.headGroup.rotation.z += (Math.sin(elapsed * 1.9) * 0.05 - actor.headGroup.rotation.z) * lerpMed;
          } else {
            const listenNod = Math.max(0, Math.sin(elapsed * 1.9 + actor.phase)) * 0.12;
            actor.spinePivot.rotation.x += (0.05 - actor.spinePivot.rotation.x) * lerpMed;
            actor.spinePivot.rotation.y += (0 - actor.spinePivot.rotation.y) * lerpMed;
            actor.leftShoulder.rotation.x += (-0.42 - actor.leftShoulder.rotation.x) * lerpMed;
            actor.rightShoulder.rotation.x += (-0.42 - actor.rightShoulder.rotation.x) * lerpMed;
            actor.leftElbow.rotation.x += (-0.94 - actor.leftElbow.rotation.x) * lerpMed;
            actor.rightElbow.rotation.x += (-0.94 - actor.rightElbow.rotation.x) * lerpMed;
            actor.headGroup.rotation.y += (Math.sin(elapsed * 0.9) * 0.1 - actor.headGroup.rotation.y) * lerpMed;
            actor.headGroup.rotation.x += (listenNod - actor.headGroup.rotation.x) * lerpMed;
            actor.headGroup.rotation.z += (0.04 - actor.headGroup.rotation.z) * lerpMed;
          }
        } else if (isMeeting && actor.destPosture !== 'desk') {
          // Boardroom or Huddle meeting animations (speaking gestures vs attentive listening)
          if (isSpeaking || isWorking) {
            const gest = Math.sin(elapsed * 5.2 + actor.phase);
            actor.spinePivot.rotation.x += (0.1 - actor.spinePivot.rotation.x) * lerpMed;
            actor.spinePivot.rotation.y += (Math.sin(elapsed * 1.6 + actor.phase) * 0.14 - actor.spinePivot.rotation.y) * lerpMed;
            actor.leftShoulder.rotation.x += (-0.65 + gest * 0.18 - actor.leftShoulder.rotation.x) * lerpFast;
            actor.rightShoulder.rotation.x += (-0.72 - gest * 0.22 - actor.rightShoulder.rotation.x) * lerpFast;
            actor.leftShoulder.rotation.z += (0.14 - actor.leftShoulder.rotation.z) * lerpFast;
            actor.rightShoulder.rotation.z += (-0.14 - actor.rightShoulder.rotation.z) * lerpFast;
            actor.leftElbow.rotation.x += (-0.95 - Math.abs(gest) * 0.25 - actor.leftElbow.rotation.x) * lerpFast;
            actor.rightElbow.rotation.x += (-1.05 + gest * 0.2 - actor.rightElbow.rotation.x) * lerpFast;
            actor.headGroup.rotation.y += (Math.sin(elapsed * 2.1 + actor.phase) * 0.24 - actor.headGroup.rotation.y) * lerpMed;
            actor.headGroup.rotation.x += (Math.sin(elapsed * 4.2 + actor.phase) * 0.08 - actor.headGroup.rotation.x) * lerpMed;
          } else {
            // Attentive colleague listening & subtly nodding around table
            const nod = Math.max(0, Math.sin(elapsed * 1.1 + actor.phase * 2)) * 0.12;
            actor.spinePivot.rotation.x += (0.06 - actor.spinePivot.rotation.x) * lerpMed;
            actor.spinePivot.rotation.y += (0 - actor.spinePivot.rotation.y) * lerpMed;
            actor.leftShoulder.rotation.x += (-0.42 - actor.leftShoulder.rotation.x) * lerpMed;
            actor.rightShoulder.rotation.x += (-0.42 - actor.rightShoulder.rotation.x) * lerpMed;
            actor.leftShoulder.rotation.z += (0.08 - actor.leftShoulder.rotation.z) * lerpMed;
            actor.rightShoulder.rotation.z += (-0.08 - actor.rightShoulder.rotation.z) * lerpMed;
            actor.leftElbow.rotation.x += (-0.92 - actor.leftElbow.rotation.x) * lerpMed;
            actor.rightElbow.rotation.x += (-0.92 - actor.rightElbow.rotation.x) * lerpMed;
            actor.headGroup.rotation.y += (Math.sin(elapsed * 0.75 + actor.phase) * 0.18 - actor.headGroup.rotation.y) * lerpMed;
            actor.headGroup.rotation.x += (nod - actor.headGroup.rotation.x) * lerpMed;
          }
        } else if (isApproval) {
          // Thoughtful executive review / waiting for human sign-off
          actor.spinePivot.rotation.x += (0.05 - actor.spinePivot.rotation.x) * lerpMed;
          actor.spinePivot.rotation.y += (0 - actor.spinePivot.rotation.y) * lerpMed;
          actor.leftShoulder.rotation.x += (-0.4 - actor.leftShoulder.rotation.x) * lerpMed;
          actor.leftElbow.rotation.x += (-0.85 - actor.leftElbow.rotation.x) * lerpMed;
          actor.rightShoulder.rotation.x += (-0.75 - actor.rightShoulder.rotation.x) * lerpMed;
          actor.rightElbow.rotation.x += (-1.35 - actor.rightElbow.rotation.x) * lerpMed;
          actor.headGroup.rotation.y += (Math.sin(elapsed * 1.2) * 0.15 - actor.headGroup.rotation.y) * lerpMed;
          actor.headGroup.rotation.x += (0.08 - actor.headGroup.rotation.x) * lerpMed;
        } else if (isWorking || isSpeaking) {
          // Active focused workstation typing + rapid dual-monitor scanning
          const typeBurst = Math.sin(elapsed * 15.5 + actor.phase);
          const mouseSweep = Math.sin(elapsed * 3.8 + actor.phase) * 0.12;

          actor.spinePivot.rotation.x += (0.14 - actor.spinePivot.rotation.x) * lerpMed;
          actor.spinePivot.rotation.y += (Math.sin(elapsed * 1.4 + actor.phase) * 0.07 - actor.spinePivot.rotation.y) * lerpMed;

          actor.leftShoulder.rotation.x += (-0.54 + typeBurst * 0.05 - actor.leftShoulder.rotation.x) * lerpFast;
          actor.rightShoulder.rotation.x += (-0.54 - typeBurst * 0.05 - actor.rightShoulder.rotation.x) * lerpFast;
          actor.leftShoulder.rotation.z += (-0.06 - actor.leftShoulder.rotation.z) * lerpFast;
          actor.rightShoulder.rotation.z += (0.06 + mouseSweep - actor.rightShoulder.rotation.z) * lerpFast;

          actor.leftElbow.rotation.x += (-1.04 + typeBurst * 0.14 - actor.leftElbow.rotation.x) * lerpFast;
          actor.rightElbow.rotation.x += (-1.04 - typeBurst * 0.14 - actor.rightElbow.rotation.x) * lerpFast;

          // Glance purposefully between left & right dual monitors
          const monitorGlance = Math.sin(elapsed * 1.85 + actor.phase) > 0 ? 0.22 : -0.22;
          actor.headGroup.rotation.y += (monitorGlance - actor.headGroup.rotation.y) * lerpMed;
          actor.headGroup.rotation.x += (0.08 - actor.headGroup.rotation.x) * lerpMed;
        } else {
          // Natural living office presence at workstation (out-of-phase real human micro-cycles:
          // calm typing, reading dual monitors, reviewing notebook, neighbor glance, coffee sip)
          const cycle = (elapsed * 0.12 + actor.behaviorSeed * 10) % 1;
          const monitorSide = Math.sin(elapsed * 0.52 + actor.phase * 3.1) > 0 ? 0.2 : -0.2;
          const subtleTilt = Math.sin(elapsed * 0.85 + actor.phase) * 0.045;

          if (cycle < 0.5) {
            // Calm steady desk typing & mousing with natural head-tilt rhythm
            const softType = Math.sin(elapsed * 9.2 + actor.phase) * 0.075;
            actor.spinePivot.rotation.x += (0.085 - actor.spinePivot.rotation.x) * lerpMed;
            actor.spinePivot.rotation.y += (monitorSide * 0.16 - actor.spinePivot.rotation.y) * lerpMed;
            actor.leftShoulder.rotation.x += (-0.48 - actor.leftShoulder.rotation.x) * lerpMed;
            actor.rightShoulder.rotation.x += (-0.48 - actor.rightShoulder.rotation.x) * lerpMed;
            actor.leftShoulder.rotation.z += (-0.05 - actor.leftShoulder.rotation.z) * lerpMed;
            actor.rightShoulder.rotation.z += (0.06 + Math.sin(elapsed * 2.2 + actor.phase) * 0.055 - actor.rightShoulder.rotation.z) * lerpMed;
            actor.leftElbow.rotation.x += (-0.98 + softType - actor.leftElbow.rotation.x) * lerpMed;
            actor.rightElbow.rotation.x += (-0.98 - softType - actor.rightElbow.rotation.x) * lerpMed;
            actor.headGroup.rotation.y += (monitorSide - actor.headGroup.rotation.y) * lerpMed;
            actor.headGroup.rotation.x += (0.055 - actor.headGroup.rotation.x) * lerpMed;
            actor.headGroup.rotation.z += (subtleTilt - actor.headGroup.rotation.z) * lerpMed;
          } else if (cycle < 0.72) {
            // Reading monitor intently with relaxed lean-back & subtle nod
            const readNod = Math.sin(elapsed * 1.4 + actor.phase) * 0.045;
            actor.spinePivot.rotation.x += (0.015 - actor.spinePivot.rotation.x) * lerpMed;
            actor.spinePivot.rotation.y += (monitorSide * 0.22 - actor.spinePivot.rotation.y) * lerpMed;
            actor.leftShoulder.rotation.x += (-0.36 - actor.leftShoulder.rotation.x) * lerpMed;
            actor.rightShoulder.rotation.x += (-0.44 - actor.rightShoulder.rotation.x) * lerpMed;
            actor.leftShoulder.rotation.z += (0.06 - actor.leftShoulder.rotation.z) * lerpMed;
            actor.rightShoulder.rotation.z += (0.05 - actor.rightShoulder.rotation.z) * lerpMed;
            actor.leftElbow.rotation.x += (-0.92 - actor.leftElbow.rotation.x) * lerpMed;
            actor.rightElbow.rotation.x += (-0.95 - actor.rightElbow.rotation.x) * lerpMed;
            actor.headGroup.rotation.y += (monitorSide * 1.15 - actor.headGroup.rotation.y) * lerpMed;
            actor.headGroup.rotation.x += (-0.02 + readNod - actor.headGroup.rotation.x) * lerpMed;
            actor.headGroup.rotation.z += (subtleTilt * 0.7 - actor.headGroup.rotation.z) * lerpMed;
          } else if (cycle < 0.86) {
            // Glancing down at left desk notebook or across at neighboring colleague
            const lookLeft = actor.behaviorSeed > 0.5 ? 0.42 : -0.38;
            const glancePhase = Math.sin(((cycle - 0.72) / 0.14) * Math.PI);
            actor.spinePivot.rotation.x += (0.06 * glancePhase - actor.spinePivot.rotation.x) * lerpMed;
            actor.spinePivot.rotation.y += (lookLeft * 0.35 * glancePhase - actor.spinePivot.rotation.y) * lerpMed;
            actor.leftShoulder.rotation.x += (-0.42 - actor.leftShoulder.rotation.x) * lerpMed;
            actor.rightShoulder.rotation.x += (-0.38 - actor.rightShoulder.rotation.x) * lerpMed;
            actor.leftElbow.rotation.x += (-0.95 - actor.leftElbow.rotation.x) * lerpMed;
            actor.rightElbow.rotation.x += (-0.86 - actor.rightElbow.rotation.x) * lerpMed;
            actor.headGroup.rotation.y += (lookLeft * glancePhase - actor.headGroup.rotation.y) * lerpMed;
            actor.headGroup.rotation.x += (0.14 * glancePhase - actor.headGroup.rotation.x) * lerpMed;
            actor.headGroup.rotation.z += (-0.06 * glancePhase - actor.headGroup.rotation.z) * lerpMed;
          } else {
            // Subtle human micro-break (sipping coffee / shoulder relax)
            const sipPhase = Math.sin(((cycle - 0.86) / 0.14) * Math.PI);
            actor.spinePivot.rotation.x += (-0.035 * sipPhase - actor.spinePivot.rotation.x) * lerpMed;
            actor.spinePivot.rotation.y += (0 - actor.spinePivot.rotation.y) * lerpMed;
            actor.leftShoulder.rotation.x += (-0.35 - actor.leftShoulder.rotation.x) * lerpMed;
            actor.leftElbow.rotation.x += (-0.9 - actor.leftElbow.rotation.x) * lerpMed;
            actor.rightShoulder.rotation.x += (-0.45 - sipPhase * 0.48 - actor.rightShoulder.rotation.x) * lerpMed;
            actor.rightElbow.rotation.x += (-0.9 - sipPhase * 0.74 - actor.rightElbow.rotation.x) * lerpMed;
            actor.headGroup.rotation.y += (0.1 * sipPhase - actor.headGroup.rotation.y) * lerpMed;
            actor.headGroup.rotation.x += (-0.08 * sipPhase - actor.headGroup.rotation.x) * lerpMed;
            actor.headGroup.rotation.z += (0.04 * sipPhase - actor.headGroup.rotation.z) * lerpMed;
          }
        }
      }

      actor.root.position.set(actor.worldPos.x, 0.055, actor.worldPos.z);
      actor.bodyPivot.rotation.y = actor.yaw;

      // Natural eye blinking & subtle lip animation while speaking
      const blinkCycle = (elapsed + actor.phase * 1.37) % 3.9;
      const eyeScaleY = blinkCycle > 3.76 ? 0.14 : 1;
      actor.eyes[0].scale.y = eyeScaleY;
      actor.eyes[1].scale.y = eyeScaleY;

      const isCurrentlyTalking =
        (actor.id === voiceCallEmployeeId && voiceAgentSpeaking) || speakingIds.has(actor.id);
      actor.mouth.scale.y = isCurrentlyTalking
        ? 1 + Math.abs(Math.sin(elapsed * 14 + actor.phase)) * 1.45
        : 1;

      // Dynamic floor ring & real-work halo
      const isOnVoiceCall = actor.id === voiceCallEmployeeId;
      const isSelected = actor.id === selectedId;
      const isHovered = actor.id === hoveredId;
      const isActive = actor.record.status !== 'idle';

      if (isOnVoiceCall) {
        actor.statusRingMat.color.setHex(
          voiceAgentSpeaking ? STATUS_COLORS.voiceSpeaking : STATUS_COLORS.voiceListening
        );
        actor.statusRingMat.opacity = 0.96;
        const callWave = voiceAgentSpeaking
          ? 1.18 + Math.sin(elapsed * 9.0) * 0.13
          : 1.12 + Math.sin(elapsed * 4.5) * 0.08;
        actor.statusRing.scale.setScalar(callWave);
      } else if (isSelected) {
        actor.statusRingMat.color.setHex(STATUS_COLORS.selected);
        actor.statusRingMat.opacity = 0.92;
        actor.statusRing.scale.setScalar(1.08 + Math.sin(elapsed * 4.2) * 0.07);
      } else if (isHovered) {
        actor.statusRingMat.color.setHex(STATUS_COLORS.hovered);
        actor.statusRingMat.opacity = 0.68;
        actor.statusRing.scale.setScalar(1.06);
      } else if (isActive) {
        actor.statusRingMat.color.setHex(
          STATUS_COLORS[actor.record.status] ?? STATUS_COLORS.working
        );
        actor.statusRingMat.opacity = 0.74;
        actor.statusRing.scale.setScalar(1.0 + Math.sin(elapsed * 3.5 + actor.phase) * 0.06);
      } else if (actor.record.tier === 'ceo') {
        actor.statusRingMat.color.setHex(STATUS_COLORS.ceo);
        actor.statusRingMat.opacity = 0.42;
        actor.statusRing.scale.setScalar(1.1);
      } else {
        actor.statusRingMat.opacity = 0;
      }

      const showHalo =
        isOnVoiceCall || actor.record.status === 'working' || Boolean(actor.record.activeToolName);
      actor.workHalo.visible = showHalo;
      if (showHalo) {
        const haloBaseY = THREE.MathUtils.lerp(2.04, 1.74, actor.sitBlend);
        actor.workHalo.rotation.z = elapsed * (isOnVoiceCall ? 3.4 : 2.4) + actor.phase;
        actor.workHalo.position.y = haloBaseY + Math.sin(elapsed * 3.4 + actor.phase) * 0.05;
      }
    }

    // Update traveling pulses along active 3D delegation energy arcs
    for (const arc of arcs.values()) {
      const t = (elapsed * 0.75 + (arc.createdAt % 1000) * 0.001) % 1;
      arc.curve.getPoint(t, _tmpVec);
      arc.pulseMesh.position.copy(_tmpVec);
      arc.tubeMat.opacity = 0.55 + Math.sin(elapsed * 4) * 0.18;
    }

    // Update expanding tap ripples
    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i];
      r.age += dt;
      if (r.age >= r.maxAge) {
        group.remove(r.mesh);
        r.mat.dispose();
        ripples.splice(i, 1);
      } else {
        const p = r.age / r.maxAge;
        r.mesh.scale.setScalar(1 + p * 3.2);
        r.mat.opacity = (1 - p) * 0.78;
      }
    }
  };

  const dispose = () => {
    sharedGeos.forEach((g) => g.dispose());
    shadowMat.dispose();
    hitProxyMat.dispose();
    pulseMat.dispose();
    perActorMaterials.forEach((m) => m.dispose());
    for (const mat of materialCache.values()) {
      mat.dispose();
    }
    materialCache.clear();
    for (const arc of arcs.values()) {
      arc.tubeMesh.geometry.dispose();
      arc.tubeMat.dispose();
    }
    arcs.clear();
    ripples.forEach((r) => r.mat.dispose());
    ripples.length = 0;
  };

  return {
    group,
    hitProxies,
    actors,
    syncEmployees,
    syncDelegationLinks,
    spawnRipple,
    getActorHeadWorldPos,
    update,
    dispose,
  };
}
