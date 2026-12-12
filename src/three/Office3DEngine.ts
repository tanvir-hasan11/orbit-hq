import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type {
  AgentSpeechBubble,
  DelegationLink,
  DepartmentId,
  EmployeeRecord,
} from '../shared/types.ts';
import {
  buildOfficeArchitecture,
  type OfficeArchitectureHandle,
} from './officeArchitecture.ts';
import {
  createEmployeeAvatarSystem,
  type EmployeeAvatarSystem,
} from './employeeAvatars.ts';
import {
  type CameraPresetId,
  getCameraPreset,
  getDepartmentCameraTarget,
  getEmployeeCameraTarget,
  type LightingMoodId,
} from './officeMath.ts';
import {
  createOfficeTexturePack,
  type OfficeTexturePack,
} from './proceduralTextures.ts';

export interface ProjectedBubble {
  id: string;
  employeeId: string;
  employeeName: string;
  text: string;
  x: number;
  y: number;
  visible: boolean;
  isVoiceCall?: boolean;
}

export interface ProjectedAgentLabel {
  employeeId: string;
  name: string;
  role: string;
  status: string;
  x: number;
  y: number;
  isSelected: boolean;
  isOnCall?: boolean;
}

export interface Office3DOverlayFrame {
  bubbles: ProjectedBubble[];
  hoveredLabel: ProjectedAgentLabel | null;
  selectedLabel: ProjectedAgentLabel | null;
}

interface Office3DEngineCallbacks {
  onSelectEmployee: (employeeId: string) => void;
  onSelectLocation?: (location: DepartmentId | 'conference') => void;
  onOverlayFrame: (frame: Office3DOverlayFrame) => void;
  onContextLostChange?: (lost: boolean) => void;
}

const _projVec = new THREE.Vector3();
const _rayMouse = new THREE.Vector2();
const _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _groundHit = new THREE.Vector3();
const _zoomDir = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

interface MoodPalette {
  bg: number;
  fogColor: number;
  fogDensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  keyColor: number;
  keyIntensity: number;
  keyPos: [number, number, number];
  rimColor: number;
  rimIntensity: number;
  boardroomColor: number;
  boardroomGlow: number;
  cafeGlow: number;
  rectIntensity: number;
  rectColor: number;
  bloomStrength: number;
  exposure: number;
}

const MOOD_PALETTES: Record<LightingMoodId, MoodPalette> = {
  studio: {
    bg: 0x1b293e,
    fogColor: 0x364a66,
    fogDensity: 0.0024,
    hemiSky: 0xbcd4f2,
    hemiGround: 0x352e27,
    hemiIntensity: 0.72,
    keyColor: 0xfff0d6,
    keyIntensity: 1.58,
    keyPos: [30, 38, -28],
    rimColor: 0x89b3f0,
    rimIntensity: 0.46,
    boardroomColor: 0xffd18c,
    boardroomGlow: 1.55,
    cafeGlow: 1.12,
    rectIntensity: 0.56,
    rectColor: 0xffecc9,
    bloomStrength: 0.16,
    exposure: 0.98,
  },
  daylight: {
    bg: 0x3c6699,
    fogColor: 0x7997b8,
    fogDensity: 0.0022,
    hemiSky: 0xd4e6fa,
    hemiGround: 0x45403a,
    hemiIntensity: 0.86,
    keyColor: 0xfff5e4,
    keyIntensity: 1.75,
    keyPos: [24, 50, -24],
    rimColor: 0x99bef0,
    rimIntensity: 0.38,
    boardroomColor: 0xffdeb0,
    boardroomGlow: 0.65,
    cafeGlow: 0.45,
    rectIntensity: 0.28,
    rectColor: 0xfff4e0,
    bloomStrength: 0.11,
    exposure: 0.96,
  },
  golden: {
    bg: 0x362436,
    fogColor: 0x734d47,
    fogDensity: 0.0029,
    hemiSky: 0xe6a87c,
    hemiGround: 0x2a1f1c,
    hemiIntensity: 0.56,
    keyColor: 0xffa654,
    keyIntensity: 1.85,
    keyPos: [44, 16, -38],
    rimColor: 0x627ab8,
    rimIntensity: 0.42,
    boardroomColor: 0xffbe66,
    boardroomGlow: 1.45,
    cafeGlow: 1.1,
    rectIntensity: 0.48,
    rectColor: 0xffc882,
    bloomStrength: 0.18,
    exposure: 0.9,
  },
  midnight: {
    bg: 0x060b16,
    fogColor: 0x0b1324,
    fogDensity: 0.0038,
    hemiSky: 0x4a6ba3,
    hemiGround: 0x141212,
    hemiIntensity: 0.42,
    keyColor: 0x8da9de,
    keyIntensity: 0.68,
    keyPos: [-28, 34, -32],
    rimColor: 0x4973c4,
    rimIntensity: 0.48,
    boardroomColor: 0xffc168,
    boardroomGlow: 1.95,
    cafeGlow: 1.35,
    rectIntensity: 0.62,
    rectColor: 0xffd28f,
    bloomStrength: 0.22,
    exposure: 0.86,
  },
};

export class Office3DEngine {
  private container: HTMLElement;
  private callbacks: Office3DEngineCallbacks;
  private isSoftwareGl: boolean;

  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private composerTarget: THREE.WebGLRenderTarget | null = null;

  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private clock = new THREE.Clock();
  private raycaster = new THREE.Raycaster();

  private envTex: THREE.Texture | null = null;
  private textures: OfficeTexturePack;
  private architecture: OfficeArchitectureHandle | null = null;
  private avatarSystem: EmployeeAvatarSystem;

  // Lighting rig
  private hemiLight: THREE.HemisphereLight;
  private keyLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private boardroomLight: THREE.PointLight;
  private cafeLight: THREE.PointLight;
  private rectLights: THREE.RectAreaLight[] = [];
  private fog: THREE.FogExp2;
  private currentMood: LightingMoodId = 'studio';

  // Interactive & sync state
  private selectedEmployeeId: string | null = null;
  private hoveredEmployeeId: string | null = null;
  private activeCallEmployeeId: string | null = null;
  private isCallAgentSpeaking = false;
  private callSubtitle: string | null = null;
  private speechBubbles: AgentSpeechBubble[] = [];
  private speakingIds = new Set<string>();
  private conferenceActive = false;
  private hasActiveWork = false;
  private architectureBuilt = false;

  // Smooth damped camera transition state
  private cameraGoalPos: THREE.Vector3 | null = null;
  private cameraGoalTarget: THREE.Vector3 | null = null;

  // Pointer gesture tracking
  private pointerDownX = 0;
  private pointerDownY = 0;
  private pointerDownTime = 0;
  private lastTapTime = 0;
  private lastHoverCheck = 0;
  private lastOverlayEmit = 0;

  // Lifecycle
  private frameId = 0;
  private disposed = false;
  private contextLost = false;
  private resizeObserver: ResizeObserver;
  private reducedMotion = false;

  constructor(container: HTMLElement, callbacks: Office3DEngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();
    this.reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const width = Math.max(container.clientWidth || 960, 1);
    const height = Math.max(container.clientHeight || 560, 1);
    const isNarrow = width < 768;
    const isCoarsePointer =
      typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
    const isMobileTier = isNarrow || isCoarsePointer;

    // 1. Renderer setup (Three.js r160+ PBR + Software WebGL & mobile GPU safe)
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = MOOD_PALETTES.studio.exposure;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, isMobileTier ? 1.5 : 2)
    );
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    // 2. Scene, Horizon-Matched Fog & Procedural Studio IBL Environment (RoomEnvironment)
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(MOOD_PALETTES.studio.bg);
    this.fog = new THREE.FogExp2(MOOD_PALETTES.studio.fogColor, MOOD_PALETTES.studio.fogDensity);
    this.scene.fog = this.fog;

    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envTex = pmremGenerator.fromScene(roomEnv, 0.04).texture;
    this.scene.environment = this.envTex;
    this.scene.environmentIntensity = 0.52;
    roomEnv.dispose();
    pmremGenerator.dispose();

    // 3. Perspective Camera & Smooth OrbitControls (Desktop + Mobile Touch)
    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.35, 360);
    const initialCam = getCameraPreset('overview', isNarrow);
    this.camera.position.copy(initialCam.position);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(initialCam.target);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.07;
    this.controls.rotateSpeed = 0.72;
    this.controls.panSpeed = 0.9;
    this.controls.zoomSpeed = 1.05;
    this.controls.screenSpacePanning = false;
    this.controls.minPolarAngle = 0.22;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.04;
    this.controls.minDistance = 4.5;
    this.controls.maxDistance = 98;
    this.controls.autoRotate = false;
    this.controls.autoRotateSpeed = 0.5;
    this.controls.update();

    this.controls.addEventListener('start', () => {
      this.cameraGoalPos = null;
      this.cameraGoalTarget = null;
    });

    // 4. Balanced Architectural Lighting Rig (1 crisp shadow caster + warm bounce + GPU RectAreaLight softboxes)
    const init = MOOD_PALETTES.studio;
    this.hemiLight = new THREE.HemisphereLight(
      init.hemiSky,
      init.hemiGround,
      init.hemiIntensity
    );
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(init.keyColor, init.keyIntensity);
    this.keyLight.position.set(...init.keyPos);
    this.keyLight.castShadow = !this.isSoftwareGl;
    this.keyLight.shadow.mapSize.width = isMobileTier ? 1024 : 2048;
    this.keyLight.shadow.mapSize.height = isMobileTier ? 1024 : 2048;
    this.keyLight.shadow.camera.near = 6;
    this.keyLight.shadow.camera.far = 135;
    const shadowBound = 40;
    this.keyLight.shadow.camera.left = -shadowBound;
    this.keyLight.shadow.camera.right = shadowBound;
    this.keyLight.shadow.camera.top = shadowBound;
    this.keyLight.shadow.camera.bottom = -shadowBound;
    this.keyLight.shadow.bias = -0.00035;
    this.keyLight.shadow.normalBias = 0.025;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(init.rimColor, init.rimIntensity);
    this.rimLight.position.set(-34, 24, 34);
    this.scene.add(this.rimLight);

    this.boardroomLight = new THREE.PointLight(
      init.boardroomColor,
      init.boardroomGlow,
      28,
      1.5
    );
    this.boardroomLight.position.set(0, 4.3, 0);
    this.scene.add(this.boardroomLight);

    this.cafeLight = new THREE.PointLight(0xffcf87, init.cafeGlow, 18, 1.6);
    this.cafeLight.position.set(-10.5, 3.6, 0.8);
    this.scene.add(this.cafeLight);

    // GPU-only architectural overhead linear softbox area lights (skipped on software WebGL)
    if (!this.isSoftwareGl) {
      RectAreaLightUniformsLib.init();
      const areaSpecs: Array<[number, number, number, number, number]> = [
        [0, 5.2, -16, 12, 2.2],  // Executive Suite overhead softbox
        [0, 5.2, 0, 11, 3.4],    // Central Glass Boardroom canopy
        [0, 5.2, 16, 12, 2.2],   // South Finance/Sales corridor
        [-21, 5.2, 0, 10, 2.4],  // West Engineering/AI/Sales wing softbox
        [21, 5.2, 0, 10, 2.4],   // East Product/Growth/Ops wing softbox
      ];
      for (const [rx, ry, rz, rw, rh] of areaSpecs) {
        const area = new THREE.RectAreaLight(init.rectColor, init.rectIntensity, rw, rh);
        area.position.set(rx, ry, rz);
        area.lookAt(rx, 0, rz);
        this.scene.add(area);
        this.rectLights.push(area);
      }

      // GPU-only subtle selective-threshold HDR bloom + ACES Filmic OutputPass
      const pixelRatio = this.renderer.getPixelRatio();
      this.composerTarget = new THREE.WebGLRenderTarget(
        Math.max(Math.floor(width * pixelRatio), 1),
        Math.max(Math.floor(height * pixelRatio), 1),
        {
          type: THREE.HalfFloatType,
          samples: 4,
        }
      );
      this.composer = new EffectComposer(this.renderer, this.composerTarget);
      this.composer.addPass(new RenderPass(this.scene, this.camera));

      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(Math.max(width / 2, 1), Math.max(height / 2, 1)),
        init.bloomStrength,
        0.38,
        0.94
      );
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(new OutputPass());
    }

    // 5. Procedural Textures & Avatar System
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createOfficeTexturePack(maxAniso);
    this.avatarSystem = createEmployeeAvatarSystem(this.textures, this.isSoftwareGl);
    this.scene.add(this.avatarSystem.group);

    this.raycaster.layers.set(1);

    // 6. Bind DOM listeners & ResizeObserver
    this.bindEvents();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.clock.start();
    this.scheduleNextFrame();
  }

  public syncEmployees(employees: EmployeeRecord[]): void {
    if (!this.architectureBuilt && employees.length > 0) {
      this.architectureBuilt = true;
      const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
      this.architecture = buildOfficeArchitecture(
        employees,
        this.textures,
        maxAniso,
        this.isSoftwareGl
      );
      this.architecture.setMood(this.currentMood);
      this.scene.add(this.architecture.group);
      if (!this.isSoftwareGl) {
        this.renderer.compile(this.scene, this.camera);
      }
    }

    this.hasActiveWork = employees.some((e) => e.status !== 'idle');
    this.avatarSystem.syncEmployees(employees);
  }

  public syncOverlayState(params: {
    selectedEmployeeId: string | null;
    delegationLinks: DelegationLink[];
    speechBubbles: AgentSpeechBubble[];
    conferenceActive: boolean;
    activeCallEmployeeId?: string | null;
    isCallAgentSpeaking?: boolean;
    callSubtitle?: string | null;
  }): void {
    this.selectedEmployeeId = params.selectedEmployeeId;
    this.activeCallEmployeeId = params.activeCallEmployeeId ?? null;
    this.isCallAgentSpeaking = Boolean(params.isCallAgentSpeaking);
    this.callSubtitle = params.callSubtitle ?? null;
    this.speechBubbles = params.speechBubbles;
    this.speakingIds.clear();
    for (const b of params.speechBubbles) {
      this.speakingIds.add(b.employeeId);
    }
    this.conferenceActive = params.conferenceActive;
    this.avatarSystem.syncDelegationLinks(params.delegationLinks);
  }

  public setCameraPreset(preset: CameraPresetId): void {
    const isNarrow = this.container.clientWidth < 768;
    const goal = getCameraPreset(preset, isNarrow);
    this.glideTo(goal.position, goal.target);
  }

  public focusDepartment(dept: DepartmentId | 'conference' | 'overview'): void {
    const isNarrow = this.container.clientWidth < 768;
    const goal = getDepartmentCameraTarget(dept, isNarrow);
    this.glideTo(goal.position, goal.target);
  }

  public focusEmployee(employeeId: string, gentle = false): void {
    const actor = this.avatarSystem.actors.get(employeeId);
    if (!actor) return;
    const isNarrow = this.container.clientWidth < 768;
    const goal = getEmployeeCameraTarget(actor.worldPos, gentle, isNarrow);
    this.glideTo(goal.position, goal.target);
    if (!gentle) {
      this.avatarSystem.spawnRipple(actor.worldPos.x, actor.worldPos.z, 0xe8c47a);
    }
  }

  public adjustZoom(deltaFactor: number): void {
    const target = this.cameraGoalTarget ?? this.controls.target;
    const pos = this.cameraGoalPos ?? this.camera.position;
    _zoomDir.subVectors(pos, target);
    const currentDist = _zoomDir.length();
    const scale = deltaFactor > 0 ? 0.78 : 1.28;
    const nextDist = THREE.MathUtils.clamp(
      currentDist * scale,
      this.controls.minDistance,
      this.controls.maxDistance
    );
    _zoomDir.normalize().multiplyScalar(nextDist).add(target);
    this.glideTo(_zoomDir.clone(), target.clone());
  }

  public setLightingMood(mood: LightingMoodId): void {
    this.currentMood = mood;
    const p = MOOD_PALETTES[mood];
    this.scene.background = new THREE.Color(p.bg);
    this.fog.color.setHex(p.fogColor);
    this.fog.density = p.fogDensity;
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity;
    this.keyLight.color.setHex(p.keyColor);
    this.keyLight.intensity = p.keyIntensity;
    this.keyLight.position.set(...p.keyPos);
    this.rimLight.color.setHex(p.rimColor);
    this.rimLight.intensity = p.rimIntensity;
    this.boardroomLight.color.setHex(p.boardroomColor);
    this.boardroomLight.intensity = p.boardroomGlow;
    this.cafeLight.intensity = p.cafeGlow;
    for (const area of this.rectLights) {
      area.color.setHex(p.rectColor);
      area.intensity = p.rectIntensity;
    }
    if (this.bloomPass) {
      this.bloomPass.strength = p.bloomStrength;
    }
    this.renderer.toneMappingExposure = p.exposure;
    this.architecture?.setMood(mood);
  }

  public setAutoRotate(enabled: boolean): void {
    this.controls.autoRotate = !this.isSoftwareGl && enabled;
  }

  private glideTo(position: THREE.Vector3, target: THREE.Vector3): void {
    if (this.reducedMotion) {
      this.camera.position.copy(position);
      this.controls.target.copy(target);
      this.controls.update();
      this.cameraGoalPos = null;
      this.cameraGoalTarget = null;
      return;
    }
    this.cameraGoalPos = position.clone();
    this.cameraGoalTarget = target.clone();
  }

  private updateMouseNDC(clientX: number, clientY: number): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    _rayMouse.x = ((clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
    _rayMouse.y = -((clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1;
  }

  private pickEmployeeAt(clientX: number, clientY: number): string | null {
    if (this.avatarSystem.hitProxies.length === 0) return null;
    this.updateMouseNDC(clientX, clientY);
    this.raycaster.setFromCamera(_rayMouse, this.camera);
    const hits = this.raycaster.intersectObjects(this.avatarSystem.hitProxies, false);
    if (hits.length > 0) {
      const empId = hits[0].object.userData.employeeId as string | undefined;
      return empId ?? null;
    }
    return null;
  }

  private pickHotspotAt(clientX: number, clientY: number): DepartmentId | 'conference' | null {
    const spots = this.architecture?.interactiveHotspots;
    if (!spots || spots.length === 0) return null;
    this.updateMouseNDC(clientX, clientY);
    this.raycaster.setFromCamera(_rayMouse, this.camera);
    const hits = this.raycaster.intersectObjects(spots, false);
    if (hits.length > 0) {
      const target = hits[0].object.userData.focusTarget as DepartmentId | 'conference' | undefined;
      return target ?? null;
    }
    return null;
  }

  private handlePointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.pointerDownX = e.clientX;
    this.pointerDownY = e.clientY;
    this.pointerDownTime = performance.now();
  };

  private handlePointerMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const now = performance.now();
    if (now - this.lastHoverCheck < 45) return;
    this.lastHoverCheck = now;

    const hitId = this.pickEmployeeAt(e.clientX, e.clientY);
    if (hitId !== this.hoveredEmployeeId) {
      this.hoveredEmployeeId = hitId;
    }
    const overInteractive = Boolean(hitId || this.pickHotspotAt(e.clientX, e.clientY));
    this.renderer.domElement.style.cursor = overInteractive ? 'pointer' : 'grab';
  };

  private handlePointerUp = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const dist = Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY);
    const duration = performance.now() - this.pointerDownTime;
    if (dist > 10 || duration > 420) return;

    const hitId = this.pickEmployeeAt(e.clientX, e.clientY);
    if (hitId) {
      const actor = this.avatarSystem.actors.get(hitId);
      if (actor) {
        this.avatarSystem.spawnRipple(actor.worldPos.x, actor.worldPos.z, 0xe8c47a);
      }
      this.callbacks.onSelectEmployee(hitId);
      return;
    }

    const hotspot = this.pickHotspotAt(e.clientX, e.clientY);
    if (hotspot) {
      this.focusDepartment(hotspot);
      this.callbacks.onSelectLocation?.(hotspot);
      return;
    }

    const now = performance.now();
    if (now - this.lastTapTime < 310) {
      this.lastTapTime = 0;
      this.updateMouseNDC(e.clientX, e.clientY);
      this.raycaster.setFromCamera(_rayMouse, this.camera);
      if (this.raycaster.ray.intersectPlane(_groundPlane, _groundHit)) {
        const clampedX = THREE.MathUtils.clamp(_groundHit.x, -34, 34);
        const clampedZ = THREE.MathUtils.clamp(_groundHit.z, -28, 28);
        this.avatarSystem.spawnRipple(clampedX, clampedZ, 0x7ca2f0);
        const currentDist = this.camera.position.distanceTo(this.controls.target);
        if (currentDist > 24) {
          this.glideTo(
            new THREE.Vector3(clampedX + 10, 13, clampedZ + 14),
            new THREE.Vector3(clampedX, 0.8, clampedZ)
          );
        } else {
          this.setCameraPreset('overview');
        }
      }
    } else {
      this.lastTapTime = now;
    }
  };

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.callbacks.onContextLostChange?.(true);
  };

  private handleContextRestored = () => {
    this.contextLost = false;
    this.callbacks.onContextLostChange?.(false);
    this.scheduleNextFrame();
  };

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.style.cursor = 'grab';
    dom.addEventListener('pointerdown', this.handlePointerDown);
    dom.addEventListener('pointermove', this.handlePointerMove);
    dom.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('webglcontextlost', this.handleContextLost);
    dom.addEventListener('webglcontextrestored', this.handleContextRestored);
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    if (this.composer) {
      this.composer.setSize(width, height);
    }
    if (this.bloomPass) {
      this.bloomPass.resolution.set(Math.max(width / 2, 1), Math.max(height / 2, 1));
    }
  }

  private projectToScreen(
    worldPos: THREE.Vector3
  ): { x: number; y: number; visible: boolean } {
    _projVec.copy(worldPos).project(this.camera);
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    const visible = _projVec.z >= -1 && _projVec.z <= 1;
    return {
      x: ((_projVec.x + 1) / 2) * width,
      y: ((-_projVec.y + 1) / 2) * height,
      visible,
    };
  }

  private emitProjectedOverlays(): void {
    const bubbles: ProjectedBubble[] = [];
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;

    for (const bubble of this.speechBubbles.slice(-5)) {
      if (this.activeCallEmployeeId && bubble.employeeId === this.activeCallEmployeeId && this.callSubtitle) {
        continue;
      }
      if (!this.avatarSystem.getActorHeadWorldPos(bubble.employeeId, _projVec)) continue;
      _projVec.y += 0.32;
      const p = this.projectToScreen(_projVec);
      if (p.visible && p.x > -40 && p.x < width + 40 && p.y > -20 && p.y < height + 20) {
        const actor = this.avatarSystem.actors.get(bubble.employeeId);
        bubbles.push({
          id: bubble.id,
          employeeId: bubble.employeeId,
          employeeName: actor?.record.name.split(' ')[0] ?? 'Agent',
          text: bubble.text,
          x: p.x,
          y: p.y,
          visible: true,
        });
      }
    }

    // Live Voice Call subtitle bubble anchored cleanly above the active caller's 3D head
    if (this.activeCallEmployeeId && this.callSubtitle) {
      if (this.avatarSystem.getActorHeadWorldPos(this.activeCallEmployeeId, _projVec)) {
        _projVec.y += 0.42;
        const p = this.projectToScreen(_projVec);
        if (p.visible && p.x > -40 && p.x < width + 40 && p.y > -20 && p.y < height + 20) {
          const actor = this.avatarSystem.actors.get(this.activeCallEmployeeId);
          bubbles.push({
            id: `live_call_${this.activeCallEmployeeId}`,
            employeeId: this.activeCallEmployeeId,
            employeeName: `${actor?.record.name.split(' ')[0] ?? 'Agent'} · Live Call`,
            text: this.callSubtitle,
            x: p.x,
            y: p.y,
            visible: true,
            isVoiceCall: true,
          });
        }
      }
    }

    const buildLabel = (empId: string | null, isSelected: boolean): ProjectedAgentLabel | null => {
      if (!empId) return null;
      const actor = this.avatarSystem.actors.get(empId);
      if (!actor) return null;
      _projVec.set(actor.worldPos.x, 2.38, actor.worldPos.z);
      const p = this.projectToScreen(_projVec);
      if (!p.visible || p.x < 10 || p.x > width - 10 || p.y < 10 || p.y > height - 10) return null;
      const isOnCall = empId === this.activeCallEmployeeId;
      return {
        employeeId: empId,
        name: actor.record.name,
        role: isOnCall
          ? this.isCallAgentSpeaking
            ? 'Speaking on live call'
            : 'Listening on live call'
          : actor.record.role,
        status: actor.record.activeToolName
          ? `Tool: ${actor.record.activeToolName}`
          : actor.record.status,
        x: p.x,
        y: p.y,
        isSelected,
        isOnCall,
      };
    };

    const highlightId = this.activeCallEmployeeId ?? this.selectedEmployeeId;
    const hoveredLabel =
      this.hoveredEmployeeId && this.hoveredEmployeeId !== highlightId
        ? buildLabel(this.hoveredEmployeeId, false)
        : null;
    const selectedLabel = buildLabel(highlightId, true);

    this.callbacks.onOverlayFrame({
      bubbles,
      hoveredLabel,
      selectedLabel,
    });
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private scheduleNextFrame(): void {
    if (this.disposed || this.contextLost) return;
    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = window.requestAnimationFrame(this.tick);
    }
  }

  private tick = (): void => {
    if (this.disposed || this.contextLost) return;

    const delta = Math.min(this.clock.getDelta(), 0.08);
    const elapsed = this.clock.getElapsedTime();

    // Smooth exponential damping for camera focus transitions
    if (this.cameraGoalPos && this.cameraGoalTarget) {
      const lambda = 6.0;
      this.camera.position.x = THREE.MathUtils.damp(
        this.camera.position.x,
        this.cameraGoalPos.x,
        lambda,
        delta
      );
      this.camera.position.y = THREE.MathUtils.damp(
        this.camera.position.y,
        this.cameraGoalPos.y,
        lambda,
        delta
      );
      this.camera.position.z = THREE.MathUtils.damp(
        this.camera.position.z,
        this.cameraGoalPos.z,
        lambda,
        delta
      );
      this.controls.target.x = THREE.MathUtils.damp(
        this.controls.target.x,
        this.cameraGoalTarget.x,
        lambda,
        delta
      );
      this.controls.target.y = THREE.MathUtils.damp(
        this.controls.target.y,
        this.cameraGoalTarget.y,
        lambda,
        delta
      );
      this.controls.target.z = THREE.MathUtils.damp(
        this.controls.target.z,
        this.cameraGoalTarget.z,
        lambda,
        delta
      );

      if (
        this.camera.position.distanceToSquared(this.cameraGoalPos) < 0.015 &&
        this.controls.target.distanceToSquared(this.cameraGoalTarget) < 0.015
      ) {
        this.cameraGoalPos = null;
        this.cameraGoalTarget = null;
      }
    }

    // Keep pan target within reasonable campus bounds
    this.controls.target.x = THREE.MathUtils.clamp(this.controls.target.x, -36, 36);
    this.controls.target.z = THREE.MathUtils.clamp(this.controls.target.z, -30, 30);
    this.controls.target.y = THREE.MathUtils.clamp(this.controls.target.y, 0, 5);
    this.controls.update();

    // Animate architecture & 104 articulated 3D employees
    this.architecture?.update(elapsed, this.conferenceActive, this.hasActiveWork);
    this.avatarSystem.update(
      delta,
      elapsed,
      this.selectedEmployeeId,
      this.hoveredEmployeeId,
      this.speakingIds,
      this.activeCallEmployeeId,
      this.isCallAgentSpeaking
    );

    // Render 3D scene (GPU EffectComposer with subtle HDR bloom vs direct render on software WebGL)
    if (this.composer && !this.isSoftwareGl) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    // Emit crisp screen-space projected overlays at ~30Hz (zero React thrash)
    const now = performance.now();
    if (now - this.lastOverlayEmit >= 33) {
      this.lastOverlayEmit = now;
      this.emitProjectedOverlays();
    }

    this.scheduleNextFrame();
  };

  public dispose(): void {
    this.disposed = true;
    window.cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.resizeObserver.disconnect();

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    dom.removeEventListener('pointermove', this.handlePointerMove);
    dom.removeEventListener('pointerup', this.handlePointerUp);
    dom.removeEventListener('webglcontextlost', this.handleContextLost);
    dom.removeEventListener('webglcontextrestored', this.handleContextRestored);

    this.controls.dispose();
    this.composer?.dispose();
    this.composerTarget?.dispose();
    this.bloomPass?.dispose();
    this.architecture?.dispose();
    this.avatarSystem.dispose();
    this.textures.dispose();
    this.envTex?.dispose();
    this.renderer.dispose();
    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }
}
