import Phaser from 'phaser';
import {
  CONFERENCE_ROOM,
  DEPARTMENTS,
  OFFICE_GRID_HEIGHT,
  OFFICE_GRID_WIDTH,
} from '../shared/orgData.ts';
import type {
  AgentSpeechBubble,
  DelegationLink,
  DepartmentConfig,
  DepartmentId,
  EmployeeRecord,
  GridPoint,
} from '../shared/types.ts';

const TILE_W = 48;
const TILE_H = 24;
const ORIGIN_X = 0;
const ORIGIN_Y = 0;

function hexToInt(hex: string): number {
  return parseInt(hex.replace('#', ''), 16);
}

function darkenHex(color: number, factor = 0.72): number {
  const r = Math.max(0, Math.min(255, Math.floor(((color >> 16) & 0xff) * factor)));
  const g = Math.max(0, Math.min(255, Math.floor(((color >> 8) & 0xff) * factor)));
  const b = Math.max(0, Math.min(255, Math.floor((color & 0xff) * factor)));
  return (r << 16) | (g << 8) | b;
}

function lightenHex(color: number, amount = 26): number {
  const r = Math.max(0, Math.min(255, ((color >> 16) & 0xff) + amount));
  const g = Math.max(0, Math.min(255, ((color >> 8) & 0xff) + amount));
  const b = Math.max(0, Math.min(255, (color & 0xff) + amount));
  return (r << 16) | (g << 8) | b;
}

export function gridToIso(gx: number, gy: number): { x: number; y: number } {
  return {
    x: ORIGIN_X + (gx - gy) * (TILE_W / 2),
    y: ORIGIN_Y + (gx + gy) * (TILE_H / 2),
  };
}

interface AgentVisual {
  id: string;
  container: Phaser.GameObjects.Container;
  bodyGroup: Phaser.GameObjects.Container;
  statusHalo: Phaser.GameObjects.Graphics;
  statusTag: Phaser.GameObjects.Text;
  deskGlow: Phaser.GameObjects.Graphics;
  currentIso: { x: number; y: number };
  targetIso: { x: number; y: number };
  employee: EmployeeRecord;
  walkPhase: number;
  breathOffset: number;
  wasMoving: boolean;
  settleBounce: number;
}

interface TapRipple {
  x: number;
  y: number;
  color: number;
  createdAt: number;
  duration: number;
}

export interface OfficeSceneCallbacks {
  onSelectEmployee: (employeeId: string) => void;
}

interface SpeechBubbleVisual {
  id: string;
  employeeId: string;
  container: Phaser.GameObjects.Container;
  createdAt: number;
}

export class OrbitOfficeScene extends Phaser.Scene {
  private callbacks: OfficeSceneCallbacks;
  private agents = new Map<string, AgentVisual>();
  private speechBubbleVisuals = new Map<string, SpeechBubbleVisual>();
  private selectedEmployeeId: string | null = null;
  private hoveredEmployeeId: string | null = null;
  private ambientAnimGraphic!: Phaser.GameObjects.Graphics;
  private selectionGraphic!: Phaser.GameObjects.Graphics;
  private delegationGraphic!: Phaser.GameObjects.Graphics;
  private conferenceGlow!: Phaser.GameObjects.Graphics;
  private rippleGraphic!: Phaser.GameObjects.Graphics;
  private hoverTooltip!: Phaser.GameObjects.Container;
  private hoverTooltipBg!: Phaser.GameObjects.Graphics;
  private hoverTooltipTitle!: Phaser.GameObjects.Text;
  private hoverTooltipSub!: Phaser.GameObjects.Text;

  private activeLinks: DelegationLink[] = [];
  private tapRipples: TapRipple[] = [];
  private conferenceActive = false;
  private isDragging = false;
  private dragStart = { x: 0, y: 0 };
  private dragVelocity = { x: 0, y: 0 };
  private dragDistance = 0;
  private lastTapTime = 0;
  private lastTapPos = { x: 0, y: 0 };
  private pinchStartDist = 0;
  private pinchStartZoom = 0.62;
  private pendingEmployees: EmployeeRecord[] | null = null;
  private sceneReady = false;

  constructor(callbacks: OfficeSceneCallbacks) {
    super({ key: 'OrbitOfficeScene' });
    this.callbacks = callbacks;
  }

  private getResponsiveOverviewZoom(): number {
    const w = this.scale.width || 960;
    const h = this.scale.height || 640;
    const worldW = (OFFICE_GRID_WIDTH + OFFICE_GRID_HEIGHT) * (TILE_W / 2) + 80;
    const worldH = (OFFICE_GRID_WIDTH + OFFICE_GRID_HEIGHT) * (TILE_H / 2) + 120;
    const fitX = w / worldW;
    const fitY = h / worldH;
    const base = Math.min(fitX, fitY) * (w < 640 ? 0.96 : 1.08);
    return Phaser.Math.Clamp(base, 0.30, 0.92);
  }

  public create(): void {
    this.cameras.main.setBackgroundColor('#0A0C10');

    this.drawAmbientBackdrop();
    this.drawOfficeArchitecture();
    this.drawConferenceRoom();

    this.ambientAnimGraphic = this.add.graphics().setDepth(-95);
    this.rippleGraphic = this.add.graphics().setDepth(8950);
    this.selectionGraphic = this.add.graphics().setDepth(9000);
    this.delegationGraphic = this.add.graphics().setDepth(9200);

    // Floating architectural hover tooltip
    this.hoverTooltipBg = this.add.graphics();
    this.hoverTooltipTitle = this.add.text(0, 0, '', {
      fontFamily: '"Plus Jakarta Sans", sans-serif',
      fontSize: '12px',
      fontStyle: '600',
      color: '#F3F4F6',
    });
    this.hoverTooltipSub = this.add.text(0, 16, '', {
      fontFamily: '"DM Sans", sans-serif',
      fontSize: '10px',
      color: '#A1A8B8',
    });
    this.hoverTooltip = this.add
      .container(0, 0, [this.hoverTooltipBg, this.hoverTooltipTitle, this.hoverTooltipSub])
      .setDepth(9950)
      .setVisible(false);

    this.setupCameraControls();

    const center = gridToIso(OFFICE_GRID_WIDTH / 2, OFFICE_GRID_HEIGHT / 2);
    const yOffset = this.scale.width < 640 ? 22 : 8;
    const targetZoom = this.getResponsiveOverviewZoom();
    this.cameras.main.centerOn(center.x, center.y + yOffset);
    this.cameras.main.setZoom(Math.max(0.28, targetZoom * 0.9));
    this.cameras.main.zoomTo(targetZoom, 620, 'Cubic.easeOut');

    this.scale.on('resize', () => {
      if (!this.sceneReady) return;
      const z = this.cameras.main.zoom;
      if (z < 0.30 || z > 2.1) {
        this.cameras.main.setZoom(this.getResponsiveOverviewZoom());
      }
    });

    this.sceneReady = true;
    if (this.pendingEmployees) {
      this.syncEmployees(this.pendingEmployees);
      this.pendingEmployees = null;
    }
  }

  private drawAmbientBackdrop(): void {
    const bg = this.add.graphics().setDepth(-300);
    const center = gridToIso(OFFICE_GRID_WIDTH / 2, OFFICE_GRID_HEIGHT / 2);

    // Subtle architectural studio coordinate grid extending beyond HQ
    bg.lineStyle(1, 0x222733, 0.28);
    for (let gx = -12; gx <= OFFICE_GRID_WIDTH + 12; gx += 4) {
      const a = gridToIso(gx, -12);
      const b = gridToIso(gx, OFFICE_GRID_HEIGHT + 12);
      bg.lineBetween(a.x, a.y, b.x, b.y);
    }
    for (let gy = -12; gy <= OFFICE_GRID_HEIGHT + 12; gy += 4) {
      const a = gridToIso(-12, gy);
      const b = gridToIso(OFFICE_GRID_WIDTH + 12, gy);
      bg.lineBetween(a.x, a.y, b.x, b.y);
    }

    // Restrained studio skylight wash (warm champagne + cool platinum slate)
    bg.fillStyle(0x5a84d6, 0.032);
    bg.fillEllipse(center.x, center.y, 1850, 960);
    bg.fillStyle(0xc9a461, 0.024);
    bg.fillEllipse(center.x + 120, center.y - 36, 1100, 560);

    // Floating ground shadow beneath the 2.5D headquarters plinth
    const top = gridToIso(0, 0);
    const right = gridToIso(OFFICE_GRID_WIDTH, 0);
    const bottom = gridToIso(OFFICE_GRID_WIDTH, OFFICE_GRID_HEIGHT);
    const left = gridToIso(0, OFFICE_GRID_HEIGHT);

    bg.fillStyle(0x030406, 0.82);
    bg.beginPath();
    bg.moveTo(top.x, top.y + 36);
    bg.lineTo(right.x + 16, right.y + 38);
    bg.lineTo(bottom.x, bottom.y + 48);
    bg.lineTo(left.x - 16, left.y + 38);
    bg.closePath();
    bg.fillPath();
  }

  private drawIsoDiamond(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    w: number,
    h: number,
    fillColor: number,
    fillAlpha = 1,
    strokeColor?: number,
    strokeAlpha = 1,
    strokeWidth = 1
  ): void {
    g.fillStyle(fillColor, fillAlpha);
    g.beginPath();
    g.moveTo(cx, cy - h / 2);
    g.lineTo(cx + w / 2, cy);
    g.lineTo(cx, cy + h / 2);
    g.lineTo(cx - w / 2, cy);
    g.closePath();
    g.fillPath();

    if (strokeColor !== undefined) {
      g.lineStyle(strokeWidth, strokeColor, strokeAlpha);
      g.strokePath();
    }
  }

  private drawIsoBox(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    w: number,
    h: number,
    depth: number,
    topColor: number,
    leftColor: number,
    rightColor: number,
    edgeHighlight?: number
  ): void {
    // Top face
    g.fillStyle(topColor, 1);
    g.beginPath();
    g.moveTo(cx, cy - h / 2 - depth);
    g.lineTo(cx + w / 2, cy - depth);
    g.lineTo(cx, cy + h / 2 - depth);
    g.lineTo(cx - w / 2, cy - depth);
    g.closePath();
    g.fillPath();

    // Left face
    g.fillStyle(leftColor, 1);
    g.beginPath();
    g.moveTo(cx - w / 2, cy - depth);
    g.lineTo(cx, cy + h / 2 - depth);
    g.lineTo(cx, cy + h / 2);
    g.lineTo(cx - w / 2, cy);
    g.closePath();
    g.fillPath();

    // Right face
    g.fillStyle(rightColor, 1);
    g.beginPath();
    g.moveTo(cx + w / 2, cy - depth);
    g.lineTo(cx, cy + h / 2 - depth);
    g.lineTo(cx, cy + h / 2);
    g.lineTo(cx + w / 2, cy);
    g.closePath();
    g.fillPath();

    if (edgeHighlight !== undefined) {
      g.lineStyle(0.9, edgeHighlight, 0.55);
      g.lineBetween(cx - w / 2, cy - depth, cx, cy - h / 2 - depth);
      g.lineBetween(cx, cy - h / 2 - depth, cx + w / 2, cy - depth);
    }
  }

  private drawOfficeArchitecture(): void {
    const floor = this.add.graphics().setDepth(-200);

    const top = gridToIso(0, 0);
    const right = gridToIso(OFFICE_GRID_WIDTH, 0);
    const bottom = gridToIso(OFFICE_GRID_WIDTH, OFFICE_GRID_HEIGHT);
    const left = gridToIso(0, OFFICE_GRID_HEIGHT);
    const slabH = 22;

    // 2.5D layered architectural basalt plinth walls
    floor.fillStyle(0x0c0e13, 1);
    floor.beginPath();
    floor.moveTo(left.x, left.y);
    floor.lineTo(bottom.x, bottom.y);
    floor.lineTo(bottom.x, bottom.y + slabH);
    floor.lineTo(left.x, left.y + slabH);
    floor.closePath();
    floor.fillPath();

    floor.fillStyle(0x141821, 1);
    floor.beginPath();
    floor.moveTo(bottom.x, bottom.y);
    floor.lineTo(right.x, right.y);
    floor.lineTo(right.x, right.y + slabH);
    floor.lineTo(bottom.x, bottom.y + slabH);
    floor.closePath();
    floor.fillPath();

    // Brushed champagne-platinum plinth reveal line
    floor.lineStyle(1, 0xc9a461, 0.3);
    floor.lineBetween(left.x, left.y + 6, bottom.x, bottom.y + 6);
    floor.lineBetween(bottom.x, bottom.y + 6, right.x, right.y + 6);

    // Main polished dark limestone corridor surface
    floor.fillStyle(0x11141b, 1);
    floor.beginPath();
    floor.moveTo(top.x, top.y);
    floor.lineTo(right.x, right.y);
    floor.lineTo(bottom.x, bottom.y);
    floor.lineTo(left.x, left.y);
    floor.closePath();
    floor.fillPath();

    // Fine architectural stone tile grid across corridors
    floor.lineStyle(1, 0x1f2430, 0.45);
    for (let gx = 0; gx <= OFFICE_GRID_WIDTH; gx += 1) {
      const a = gridToIso(gx, 0);
      const b = gridToIso(gx, OFFICE_GRID_HEIGHT);
      floor.lineBetween(a.x, a.y, b.x, b.y);
    }
    for (let gy = 0; gy <= OFFICE_GRID_HEIGHT; gy += 1) {
      const a = gridToIso(0, gy);
      const b = gridToIso(OFFICE_GRID_WIDTH, gy);
      floor.lineBetween(a.x, a.y, b.x, b.y);
    }

    // Subtle brass-inlaid central promenade corridors leading to Executive Conference Room
    const cTopA = gridToIso(16, 0);
    const cTopB = gridToIso(16, OFFICE_GRID_HEIGHT);
    const cSideA = gridToIso(0, 12.5);
    const cSideB = gridToIso(OFFICE_GRID_WIDTH, 12.5);
    floor.lineStyle(1.6, 0xc9a461, 0.14);
    floor.lineBetween(cTopA.x, cTopA.y, cTopB.x, cTopB.y);
    floor.lineBetween(cSideA.x, cSideA.y, cSideB.x, cSideB.y);

    // Architectural low perimeter parapet wall along the two back edges
    const wallH = 14;
    floor.fillStyle(0x171b24, 0.95);
    floor.beginPath();
    floor.moveTo(top.x, top.y);
    floor.lineTo(right.x, right.y);
    floor.lineTo(right.x, right.y - wallH);
    floor.lineTo(top.x, top.y - wallH);
    floor.closePath();
    floor.fillPath();

    floor.fillStyle(0x12151d, 0.95);
    floor.beginPath();
    floor.moveTo(top.x, top.y);
    floor.lineTo(left.x, left.y);
    floor.lineTo(left.x, left.y - wallH);
    floor.lineTo(top.x, top.y - wallH);
    floor.closePath();
    floor.fillPath();

    floor.lineStyle(1.2, 0x3b4254, 0.85);
    floor.lineBetween(left.x, left.y - wallH, top.x, top.y - wallH);
    floor.lineBetween(top.x, top.y - wallH, right.x, right.y - wallH);

    // Outer HQ chamfer rim stroke
    floor.lineStyle(1.4, 0x2d3342, 0.95);
    floor.beginPath();
    floor.moveTo(top.x, top.y);
    floor.lineTo(right.x, right.y);
    floor.lineTo(bottom.x, bottom.y);
    floor.lineTo(left.x, left.y);
    floor.closePath();
    floor.strokePath();

    // Draw each of the 8 department wings with bespoke architecture & props
    for (const dept of DEPARTMENTS) {
      this.drawDepartmentWing(floor, dept);
    }
  }

  private drawDepartmentWing(g: Phaser.GameObjects.Graphics, dept: DepartmentConfig): void {
    const { minX, minY, maxX, maxY } = dept.zoneBounds;
    const p1 = gridToIso(minX, minY);
    const p2 = gridToIso(maxX + 1, minY);
    const p3 = gridToIso(maxX + 1, maxY + 1);
    const p4 = gridToIso(minX, maxY + 1);

    const floorColor = hexToInt(dept.floorHex);
    const accentColor = hexToInt(dept.accentHex);

    // Slightly elevated acoustic carpet / hardwood wing deck
    g.fillStyle(floorColor, 0.96);
    g.beginPath();
    g.moveTo(p1.x, p1.y);
    g.lineTo(p2.x, p2.y);
    g.lineTo(p3.x, p3.y);
    g.lineTo(p4.x, p4.y);
    g.closePath();
    g.fillPath();

    // Subtle inlaid architectural carpet tile grid inside each wing
    g.lineStyle(0.8, accentColor, 0.11);
    for (let gx = minX + 1; gx <= maxX; gx += 1) {
      const a = gridToIso(gx, minY);
      const b = gridToIso(gx, maxY + 1);
      g.lineBetween(a.x, a.y, b.x, b.y);
    }
    for (let gy = minY + 1; gy <= maxY; gy += 1) {
      const a = gridToIso(minX, gy);
      const b = gridToIso(maxX + 1, gy);
      g.lineBetween(a.x, a.y, b.x, b.y);
    }

    // Low frosted glass partition wall along upper back edge of the wing
    const partH = 12;
    g.fillStyle(accentColor, 0.08);
    g.beginPath();
    g.moveTo(p1.x, p1.y);
    g.lineTo(p2.x, p2.y);
    g.lineTo(p2.x, p2.y - partH);
    g.lineTo(p1.x, p1.y - partH);
    g.closePath();
    g.fillPath();

    // Glass partition top rail + vertical mullions
    g.lineStyle(1.4, accentColor, 0.65);
    g.lineBetween(p1.x, p1.y - partH, p2.x, p2.y - partH);
    g.lineStyle(1, accentColor, 0.4);
    g.lineBetween(p1.x, p1.y, p1.x, p1.y - partH);
    g.lineBetween(p2.x, p2.y, p2.x, p2.y - partH);
    const midBack = gridToIso((minX + maxX + 1) / 2, minY);
    g.lineBetween(midBack.x, midBack.y, midBack.x, midBack.y - partH);

    // Perimeter hairline border
    g.lineStyle(1.2, accentColor, 0.42);
    g.beginPath();
    g.moveTo(p1.x, p1.y);
    g.lineTo(p2.x, p2.y);
    g.lineTo(p3.x, p3.y);
    g.lineTo(p4.x, p4.y);
    g.closePath();
    g.strokePath();

    // Department architectural huddle pod (circular rug + sleek conference island)
    const huddleIso = gridToIso(dept.huddleTile.gx, dept.huddleTile.gy);
    g.fillStyle(accentColor, 0.08);
    g.fillEllipse(huddleIso.x, huddleIso.y + 2, 52, 26);
    g.lineStyle(0.9, accentColor, 0.25);
    g.strokeEllipse(huddleIso.x, huddleIso.y + 2, 52, 26);
    this.drawIsoBox(
      g,
      huddleIso.x,
      huddleIso.y + 2,
      28,
      14,
      6,
      0x272d3a,
      0x171b24,
      0x1e232f,
      0x525b70
    );

    // Bespoke architectural props per department corner
    this.drawDepartmentProps(g, dept, accentColor);

    // Sculptural indoor architectural planter (muted botanical olive/sage foliage)
    const plantIso = gridToIso(minX + 0.45, maxY + 0.45);
    this.drawIsoBox(g, plantIso.x, plantIso.y + 2, 13, 6.5, 6, 0x2f3542, 0x1a1e26, 0x232833);
    g.fillStyle(0x2d543e, 0.95);
    g.fillCircle(plantIso.x, plantIso.y - 9, 6.2);
    g.fillStyle(0x3f7356, 0.88);
    g.fillCircle(plantIso.x - 2.2, plantIso.y - 11.5, 3.6);
    g.fillStyle(0x5b9473, 0.55);
    g.fillCircle(plantIso.x + 2, plantIso.y - 10.5, 2.4);

    // Clean wing architectural signage anchored neatly above the back glass rail
    const labelAnchor =
      dept.id === 'exec'
        ? gridToIso(maxX + 0.25, minY - 0.3)
        : gridToIso((minX + maxX + 1) / 2, minY - 0.25);
    this.add
      .text(labelAnchor.x, labelAnchor.y - 20, dept.name, {
        fontFamily: '"Plus Jakarta Sans", sans-serif',
        fontSize: '12px',
        fontStyle: '600',
        color: '#E5E7EB',
        backgroundColor: 'rgba(10, 12, 16, 0.92)',
        padding: { left: 8, right: 8, top: 3, bottom: 3 },
      })
      .setOrigin(0.5, 0.5)
      .setDepth(-45);
  }

  private drawDepartmentProps(
    g: Phaser.GameObjects.Graphics,
    dept: DepartmentConfig,
    accentColor: number
  ): void {
    const { maxX, minY, maxY } = dept.zoneBounds;
    const cornerA = gridToIso(maxX + 0.45, minY + 0.55);
    const cornerB = gridToIso(maxX + 0.45, maxY + 0.35);

    if (dept.id === 'eng' || dept.id === 'ai') {
      // Twin isometric server / GPU compute racks with subtle status strips
      for (let i = 0; i < 2; i++) {
        const rx = cornerA.x - i * 16;
        const ry = cornerA.y + i * 8;
        this.drawIsoBox(g, rx, ry + 3, 14, 7, 18, 0x1e293b, 0x0f172a, 0x162033, 0x475569);
        g.fillStyle(accentColor, 0.85);
        g.fillRect(rx + 2, ry - 11, 3, 1.4);
        g.fillRect(rx + 2, ry - 7, 3, 1.4);
        g.fillStyle(0x38bdf8, 0.75);
        g.fillRect(rx + 2, ry - 3, 3, 1.4);
      }
    } else if (dept.id === 'exec') {
      // Warm brass architectural credenza + ambient executive floor lamp
      this.drawIsoBox(g, cornerA.x, cornerA.y + 2, 22, 11, 8, 0x4a3426, 0x2d1e15, 0x3b281c, 0xf59e0b);
      g.fillStyle(0xf59e0b, 0.16);
      g.fillCircle(cornerB.x, cornerB.y - 6, 15);
      g.fillStyle(0xfbbf24, 0.9);
      g.fillCircle(cornerB.x, cornerB.y - 12, 3);
    } else if (dept.id === 'ops') {
      // Lounge espresso & coffee bar counter
      this.drawIsoBox(g, cornerA.x, cornerA.y + 3, 24, 12, 9, 0x3f2e25, 0x241914, 0x2f211a, 0x94a3b8);
      this.drawIsoBox(g, cornerA.x - 4, cornerA.y - 6, 8, 4, 5, 0x94a3b8, 0x475569, 0x64748b);
    } else {
      // Modern lounge credenza / studio display board
      this.drawIsoBox(g, cornerA.x, cornerA.y + 3, 20, 10, 8, 0x263449, 0x162032, 0x1d293e, accentColor);
      // Soft architectural accent floor sofa at lower wing corner
      this.drawIsoBox(g, cornerB.x, cornerB.y + 2, 18, 9, 5, darkenHex(accentColor, 0.55), 0x151e30, 0x1c2840);
    }
  }

  private drawConferenceRoom(): void {
    const g = this.add.graphics().setDepth(-120);
    const { minX, minY, maxX, maxY, center, seats } = CONFERENCE_ROOM;
    const p1 = gridToIso(minX, minY);
    const p2 = gridToIso(maxX + 1, minY);
    const p3 = gridToIso(maxX + 1, maxY + 1);
    const p4 = gridToIso(minX, maxY + 1);

    // Polished dark charcoal & brushed brass executive atrium floor
    g.fillStyle(0x161922, 1);
    g.beginPath();
    g.moveTo(p1.x, p1.y);
    g.lineTo(p2.x, p2.y);
    g.lineTo(p3.x, p3.y);
    g.lineTo(p4.x, p4.y);
    g.closePath();
    g.fillPath();

    // Recessed warm architectural skylight halo over the conference centerpiece
    const tbl = gridToIso(center.gx + 0.5, center.gy + 0.5);
    g.fillStyle(0xc9a461, 0.06);
    g.fillEllipse(tbl.x, tbl.y + 2, 165, 84);
    g.fillStyle(0x94a3b8, 0.04);
    g.fillEllipse(tbl.x, tbl.y + 2, 118, 58);

    // Translucent crystal glass atrium walls with frosted band & bronze-steel mullions
    const wallH = 30;
    g.fillStyle(0xd1d5db, 0.065);
    g.beginPath();
    g.moveTo(p1.x, p1.y);
    g.lineTo(p2.x, p2.y);
    g.lineTo(p2.x, p2.y - wallH);
    g.lineTo(p1.x, p1.y - wallH);
    g.closePath();
    g.fillPath();

    g.fillStyle(0x9ca3af, 0.05);
    g.beginPath();
    g.moveTo(p1.x, p1.y);
    g.lineTo(p4.x, p4.y);
    g.lineTo(p4.x, p4.y - wallH);
    g.lineTo(p1.x, p1.y - wallH);
    g.closePath();
    g.fillPath();

    // Frosted glass mid-strip
    g.lineStyle(4, 0xe5e7eb, 0.1);
    g.lineBetween(p1.x, p1.y - 14, p2.x, p2.y - 14);
    g.lineBetween(p1.x, p1.y - 14, p4.x, p4.y - 14);

    // Brushed satin steel & brass frame rails
    g.lineStyle(1.4, 0xc9a461, 0.55);
    g.lineBetween(p1.x, p1.y - wallH, p2.x, p2.y - wallH);
    g.lineBetween(p1.x, p1.y - wallH, p4.x, p4.y - wallH);
    g.lineBetween(p1.x, p1.y, p1.x, p1.y - wallH);
    g.lineBetween(p2.x, p2.y, p2.x, p2.y - wallH);
    g.lineBetween(p4.x, p4.y, p4.x, p4.y - wallH);

    // Subtle mid mullions
    const mA = gridToIso((minX + maxX + 1) / 2, minY);
    const mB = gridToIso(minX, (minY + maxY + 1) / 2);
    g.lineStyle(1, 0x9ca3af, 0.26);
    g.lineBetween(mA.x, mA.y, mA.x, mA.y - wallH);
    g.lineBetween(mB.x, mB.y, mB.x, mB.y - wallH);

    // Perimeter floor inlay
    g.lineStyle(1.4, 0xc9a461, 0.52);
    g.beginPath();
    g.moveTo(p1.x, p1.y);
    g.lineTo(p2.x, p2.y);
    g.lineTo(p3.x, p3.y);
    g.lineTo(p4.x, p4.y);
    g.closePath();
    g.strokePath();

    // Executive ergonomic seats positioned around the table
    for (const s of seats) {
      const sIso = gridToIso(s.gx, s.gy);
      this.drawIsoBox(g, sIso.x, sIso.y + 4, 12, 6, 4, 0x262b36, 0x151820, 0x1d212b);
    }

    // Executive Boardroom Table (2.5D smoked walnut & satin brass inlay centerpiece)
    this.drawIsoBox(
      g,
      tbl.x,
      tbl.y + 5,
      94,
      47,
      9,
      0x342a23,
      0x1e1814,
      0x27201b,
      0xc9a461
    );
    this.drawIsoDiamond(g, tbl.x, tbl.y - 4, 74, 35, 0x221c18, 0.85, 0xc9a461, 0.34, 1);

    this.conferenceGlow = this.add.graphics().setDepth(-110);

    const labelPos = gridToIso(center.gx + 0.5, minY - 0.1);
    this.add
      .text(labelPos.x, labelPos.y - 26, 'Executive Conference Room', {
        fontFamily: '"Plus Jakarta Sans", sans-serif',
        fontSize: '11px',
        fontStyle: '600',
        color: '#E5CFA0',
        backgroundColor: 'rgba(10, 12, 16, 0.92)',
        padding: { left: 9, right: 9, top: 3, bottom: 3 },
      })
      .setOrigin(0.5, 0.5)
      .setDepth(-40);
  }

  private createDeskAndAgent(emp: EmployeeRecord): AgentVisual {
    const deskIso = gridToIso(emp.deskTile.gx, emp.deskTile.gy);
    const deskGraphic = this.add.graphics().setDepth(deskIso.y - 10);

    const isExec = emp.tier === 'ceo';
    const isMgr = emp.tier === 'manager';
    const deskW = isExec ? 36 : isMgr ? 30 : 26;
    const deskH = deskW / 2;
    const deskTop = isExec ? 0x3d3027 : isMgr ? 0x272d3a : 0x202530;
    const deskLeft = isExec ? 0x241c16 : 0x141820;
    const deskRight = isExec ? 0x2f241d : 0x1a1f2a;
    const edgeAccent = isExec ? 0xc9a461 : isMgr ? 0x6b93e8 : 0x454d5e;

    // Subtle under-desk floor shadow
    deskGraphic.fillStyle(0x030406, 0.5);
    deskGraphic.fillEllipse(deskIso.x, deskIso.y + 8, deskW + 4, deskH + 3);

    // Ergonomic chair backrest slightly behind desk
    deskGraphic.fillStyle(0x1a1e28, 1);
    deskGraphic.fillRoundedRect(deskIso.x - 5, deskIso.y - 3, 10, 8, 2);

    // Sleek 2.5D workstation desk with edge bevel
    this.drawIsoBox(
      deskGraphic,
      deskIso.x,
      deskIso.y + 6,
      deskW,
      deskH,
      6.5,
      deskTop,
      deskLeft,
      deskRight,
      edgeAccent
    );

    // Ultrawide / Dual monitor array with thin metallic bezel
    deskGraphic.fillStyle(0x0b0e14, 1);
    deskGraphic.fillRect(deskIso.x - 8, deskIso.y - 8, 16, 5.5);
    deskGraphic.lineStyle(1, 0x525b70, 0.85);
    deskGraphic.strokeRect(deskIso.x - 8, deskIso.y - 8, 16, 5.5);
    // Tiny monitor stand neck
    deskGraphic.fillStyle(0x3f4654, 1);
    deskGraphic.fillRect(deskIso.x - 1, deskIso.y - 2.5, 2, 2.5);

    // Dynamic monitor glow (lights up strictly when employee status === 'working')
    const deskGlow = this.add.graphics().setDepth(deskIso.y - 8);
    deskGlow.fillStyle(0x6b93e8, 0.92);
    deskGlow.fillRect(deskIso.x - 7, deskIso.y - 7, 14, 3.5);
    deskGlow.fillStyle(0x6b93e8, 0.24);
    deskGlow.fillEllipse(deskIso.x, deskIso.y - 3, 28, 12);
    deskGlow.setVisible(emp.status === 'working');

    // Employee sprite container
    const startIso = gridToIso(emp.currentTile.gx, emp.currentTile.gy);
    const statusHalo = this.add.graphics();
    const bodyGroup = this.add.container(0, 0);

    const charG = this.add.graphics();
    // Grounded contact shadow
    charG.fillStyle(0x030406, 0.62);
    charG.fillEllipse(0, 4.5, 16, 7.5);

    // Subtle tier platform ring for CEO & Department VPs
    if (emp.tier === 'ceo') {
      charG.lineStyle(1.8, 0xc9a461, 0.95);
      charG.strokeEllipse(0, 4.5, 20, 10);
    } else if (emp.tier === 'manager') {
      charG.lineStyle(1.3, 0x6b93e8, 0.8);
      charG.strokeEllipse(0, 4.5, 17.5, 8.5);
    }

    // Trousers / lower silhouette
    charG.fillStyle(0x11141c, 1);
    charG.fillRoundedRect(-4, -1, 8, 5.5, 2);

    // Tailored blazer / shirt torso with 2-tone shading
    const shirtBase = emp.appearance.shirtColor;
    const shirtShade = darkenHex(shirtBase, 0.78);
    const shirtLight = lightenHex(shirtBase, 18);

    charG.fillStyle(shirtBase, 1);
    charG.fillRoundedRect(-6, -10.5, 12, 11.5, 3.5);
    // Right-side torso depth shadow
    charG.fillStyle(shirtShade, 0.85);
    charG.fillRoundedRect(1, -10, 5, 10.5, 2.5);
    // Subtle shoulder top light
    charG.fillStyle(shirtLight, 0.55);
    charG.fillRect(-4.5, -10.5, 9, 1.5);
    // Collar / lapel accent
    charG.fillStyle(emp.appearance.accentColor, 0.92);
    charG.fillRect(-1.8, -10.2, 3.6, 3.2);

    // Neck
    charG.fillStyle(darkenHex(emp.appearance.skinColor, 0.88), 1);
    charG.fillRect(-1.8, -12, 3.6, 2.2);

    // Head with subtle face lighting
    charG.fillStyle(emp.appearance.skinColor, 1);
    charG.fillCircle(0, -15.2, 4.8);

    // Hair silhouette
    charG.fillStyle(emp.appearance.hairColor, 1);
    charG.fillCircle(0, -16.8, 4.5);
    charG.fillStyle(emp.appearance.skinColor, 1);
    charG.fillRect(-3.8, -15.3, 7.6, 3.5);

    bodyGroup.add(charG);

    // Clean label shown only for CEO, active employees, or selected employee
    const statusTag = this.add
      .text(0, -27, emp.tier === 'ceo' ? 'Aria Vance · CEO' : emp.name.split(' ')[0], {
        fontFamily: '"Plus Jakarta Sans", sans-serif',
        fontSize: '9px',
        fontStyle: '600',
        color: '#F3F4F6',
        backgroundColor: 'rgba(10, 12, 16, 0.92)',
        padding: { left: 5, right: 5, top: 2, bottom: 2 },
      })
      .setOrigin(0.5, 1)
      .setVisible(emp.tier === 'ceo' || emp.status !== 'idle');

    const container = this.add.container(startIso.x, startIso.y - 3, [
      statusHalo,
      bodyGroup,
      statusTag,
    ]);
    container.setDepth(startIso.y + 5);
    // Larger forgiving hitbox for touch screens
    const isTouchWidth = (this.scale.width || 960) < 900;
    const hitW = isTouchWidth ? 42 : 32;
    const hitH = isTouchWidth ? 46 : 38;
    container.setSize(hitW, hitH);
    container.setInteractive(
      new Phaser.Geom.Rectangle(0, -6, hitW, hitH),
      Phaser.Geom.Rectangle.Contains
    );

    container.on('pointerover', () => {
      if ((this.scale.width || 960) < 768) return;
      this.hoveredEmployeeId = emp.id;
      this.input.setDefaultCursor('pointer');
      this.showHoverTooltip(emp.id);
    });

    container.on('pointerout', () => {
      if (this.hoveredEmployeeId === emp.id) {
        this.hoveredEmployeeId = null;
        this.hoverTooltip.setVisible(false);
        this.input.setDefaultCursor('grab');
      }
    });

    container.on('pointerup', () => {
      if (this.dragDistance < 12) {
        this.selectedEmployeeId = emp.id;
        this.spawnRipple(container.x, container.y + 4, 0xc9a461, 680);
        this.callbacks.onSelectEmployee(emp.id);
      }
    });

    return {
      id: emp.id,
      container,
      bodyGroup,
      statusHalo,
      statusTag,
      deskGlow,
      currentIso: { x: startIso.x, y: startIso.y - 3 },
      targetIso: { x: startIso.x, y: startIso.y - 3 },
      employee: emp,
      walkPhase: 0,
      breathOffset: ((emp.deskTile.gx * 7 + emp.deskTile.gy * 13) % 100) * 0.063,
      wasMoving: false,
      settleBounce: 0,
    };
  }

  private spawnRipple(x: number, y: number, color = 0xc9a461, duration = 640): void {
    this.tapRipples.push({
      x,
      y,
      color,
      createdAt: performance.now(),
      duration,
    });
    if (this.tapRipples.length > 12) {
      this.tapRipples.shift();
    }
  }

  private showHoverTooltip(empId: string): void {
    const visual = this.agents.get(empId);
    if (!visual) return;
    const emp = visual.employee;
    const dept = DEPARTMENTS.find((d) => d.id === emp.departmentId);
    const statusLabel =
      emp.status === 'idle'
        ? 'Idle'
        : emp.status === 'working'
          ? 'Working'
          : emp.status === 'walking'
            ? 'Moving'
            : emp.status === 'meeting'
              ? 'In Meeting'
              : 'Awaiting Approval';

    this.hoverTooltipTitle.setText(`${emp.name} — ${emp.role}`);
    this.hoverTooltipSub.setText(`${dept?.name ?? emp.departmentId} · ${statusLabel} · Click to Talk`);

    const w = Math.max(this.hoverTooltipTitle.width, this.hoverTooltipSub.width) + 22;
    const h = 42;
    this.hoverTooltipBg.clear();
    this.hoverTooltipBg.fillStyle(0x101319, 0.96);
    this.hoverTooltipBg.fillRoundedRect(-11, -7, w, h, 8);
    this.hoverTooltipBg.lineStyle(1, 0xc9a461, 0.45);
    this.hoverTooltipBg.strokeRoundedRect(-11, -7, w, h, 8);

    this.hoverTooltip.setPosition(visual.container.x - w / 2 + 11, visual.container.y - 66);
    this.hoverTooltip.setVisible(true);
  }

  public syncEmployees(employees: EmployeeRecord[]): void {
    if (!this.sceneReady) {
      this.pendingEmployees = employees;
      return;
    }

    for (const emp of employees) {
      const existing = this.agents.get(emp.id);
      const goalTile: GridPoint = emp.targetTile ?? emp.currentTile;
      const goalIso = gridToIso(goalTile.gx, goalTile.gy);

      if (!existing) {
        const created = this.createDeskAndAgent(emp);
        created.targetIso = { x: goalIso.x, y: goalIso.y - 3 };
        this.agents.set(emp.id, created);
      } else {
        existing.employee = emp;
        existing.targetIso = { x: goalIso.x, y: goalIso.y - 3 };
        existing.deskGlow.setVisible(emp.status === 'working');

        const isActive = emp.status !== 'idle';
        const isSelected = emp.id === this.selectedEmployeeId;
        existing.statusTag.setVisible(emp.tier === 'ceo' || isActive || isSelected);
        if (emp.activeToolName) {
          existing.statusTag.setText(`${emp.name.split(' ')[0]} · ${emp.activeToolName}`);
          existing.statusTag.setColor('#2DD4BF');
        } else if (emp.status === 'working') {
          existing.statusTag.setText(`${emp.name.split(' ')[0]} · Working`);
          existing.statusTag.setColor('#38BDF8');
        } else if (emp.status === 'meeting') {
          existing.statusTag.setText(`${emp.name.split(' ')[0]} · Meeting`);
          existing.statusTag.setColor('#93C5FD');
        } else if (emp.status === 'awaiting_approval') {
          existing.statusTag.setText(`${emp.name.split(' ')[0]} · Approval`);
          existing.statusTag.setColor('#FBBF24');
        } else if (emp.status === 'walking') {
          existing.statusTag.setText(`${emp.name.split(' ')[0]} · Moving`);
          existing.statusTag.setColor('#A5F3FC');
        } else {
          existing.statusTag.setText(emp.tier === 'ceo' ? 'Aria Vance · CEO' : emp.name.split(' ')[0]);
          existing.statusTag.setColor('#F1F5F9');
        }
      }
    }

    if (this.hoveredEmployeeId) {
      this.showHoverTooltip(this.hoveredEmployeeId);
    }
  }

  public syncOverlayState(params: {
    selectedEmployeeId: string | null;
    delegationLinks: DelegationLink[];
    speechBubbles: AgentSpeechBubble[];
    conferenceActive: boolean;
  }): void {
    this.selectedEmployeeId = params.selectedEmployeeId;
    this.activeLinks = params.delegationLinks;
    this.conferenceActive = params.conferenceActive;

    for (const [id, visual] of this.agents) {
      const emp = visual.employee;
      visual.statusTag.setVisible(emp.tier === 'ceo' || emp.status !== 'idle' || id === this.selectedEmployeeId);
    }

    if (this.sceneReady) {
      for (const bubble of params.speechBubbles) {
        const existing = this.speechBubbleVisuals.get(bubble.employeeId);
        if (existing && existing.id === bubble.id) continue;
        if (existing) {
          existing.container.destroy();
          this.speechBubbleVisuals.delete(bubble.employeeId);
        }
        const agent = this.agents.get(bubble.employeeId);
        if (!agent) continue;

        const txt = this.add
          .text(0, 0, bubble.text, {
            fontFamily: '"DM Sans", sans-serif',
            fontSize: '10px',
            color: '#F8FAFC',
            wordWrap: { width: 170 },
          })
          .setOrigin(0.5, 1);

        const padX = 9;
        const padY = 6;
        const bw = Math.max(54, txt.width + padX * 2);
        const bh = txt.height + padY * 2;

        const bg = this.add.graphics();
        bg.fillStyle(0x101319, 0.96);
        bg.fillRoundedRect(-bw / 2, -bh - 6, bw, bh, 8);
        bg.lineStyle(1.1, 0xc9a461, 0.55);
        bg.strokeRoundedRect(-bw / 2, -bh - 6, bw, bh, 8);
        // Little downward pointer tail
        bg.fillStyle(0x101319, 0.96);
        bg.fillTriangle(-4, -6, 4, -6, 0, 0);

        txt.setPosition(0, -padY - 6);

        const c = this.add
          .container(agent.container.x, agent.container.y - 38, [bg, txt])
          .setDepth(9700)
          .setAlpha(0)
          .setScale(0.88);

        this.tweens.add({
          targets: c,
          alpha: 1,
          scale: 1,
          duration: 240,
          ease: 'Cubic.easeOut',
        });

        this.speechBubbleVisuals.set(bubble.employeeId, {
          id: bubble.id,
          employeeId: bubble.employeeId,
          container: c,
          createdAt: bubble.createdAt,
        });
      }
    }
  }

  public focusDepartment(deptId: DepartmentId | 'conference' | 'overview'): void {
    if (!this.sceneReady) return;
    this.dragVelocity = { x: 0, y: 0 };
    const cam = this.cameras.main;
    const isNarrow = (this.scale.width || 960) < 640;

    if (deptId === 'overview') {
      const c = gridToIso(OFFICE_GRID_WIDTH / 2, OFFICE_GRID_HEIGHT / 2);
      cam.pan(c.x, c.y + (isNarrow ? 20 : 8), 440, 'Cubic.easeOut');
      cam.zoomTo(this.getResponsiveOverviewZoom(), 440, 'Cubic.easeOut');
      return;
    }
    if (deptId === 'conference') {
      const c = gridToIso(CONFERENCE_ROOM.center.gx, CONFERENCE_ROOM.center.gy);
      this.spawnRipple(c.x, c.y, 0xc9a461, 820);
      cam.pan(c.x, c.y, 440, 'Cubic.easeOut');
      cam.zoomTo(isNarrow ? 0.96 : 1.32, 440, 'Cubic.easeOut');
      return;
    }
    const dept = DEPARTMENTS.find((d) => d.id === deptId);
    if (!dept) return;
    const cx = (dept.zoneBounds.minX + dept.zoneBounds.maxX) / 2;
    const cy = (dept.zoneBounds.minY + dept.zoneBounds.maxY) / 2;
    const iso = gridToIso(cx, cy);
    this.spawnRipple(iso.x, iso.y, hexToInt(dept.accentHex), 820);
    cam.pan(iso.x, iso.y, 440, 'Cubic.easeOut');
    cam.zoomTo(isNarrow ? 0.88 : 1.18, 440, 'Cubic.easeOut');
  }

  public focusEmployee(employeeId: string, gentle = false): void {
    if (!this.sceneReady) return;
    const visual = this.agents.get(employeeId);
    if (!visual) return;
    this.dragVelocity = { x: 0, y: 0 };
    const isNarrow = (this.scale.width || 960) < 640;
    if (!gentle) {
      this.selectedEmployeeId = employeeId;
      this.spawnRipple(visual.container.x, visual.container.y + 4, 0xc9a461, 760);
    }
    this.cameras.main.pan(visual.container.x, visual.container.y, gentle ? 520 : 380, 'Cubic.easeOut');
    if (!gentle) {
      this.cameras.main.zoomTo(isNarrow ? 1.12 : 1.42, 380, 'Cubic.easeOut');
    } else if (this.cameras.main.zoom < (isNarrow ? 0.72 : 0.85)) {
      this.cameras.main.zoomTo(isNarrow ? 0.84 : 1.05, 520, 'Cubic.easeOut');
    }
  }

  public adjustZoom(delta: number): void {
    if (!this.sceneReady) return;
    const next = Phaser.Math.Clamp(this.cameras.main.zoom + delta, 0.30, 2.05);
    this.cameras.main.zoomTo(next, 180, 'Cubic.easeOut');
  }

  private setupCameraControls(): void {
    // Enable second touch pointer for mobile pinch-to-zoom
    this.input.addPointer(1);
    this.input.setDefaultCursor('grab');

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      const p1 = this.input.pointer1;
      const p2 = this.input.pointer2;
      this.dragVelocity = { x: 0, y: 0 };

      if (p1.isDown && p2.isDown) {
        this.isDragging = false;
        this.pinchStartDist = Phaser.Math.Distance.Between(p1.x, p1.y, p2.x, p2.y);
        this.pinchStartZoom = this.cameras.main.zoom;
        return;
      }
      this.isDragging = true;
      this.dragDistance = 0;
      this.dragStart = { x: pointer.x, y: pointer.y };
      this.input.setDefaultCursor('grabbing');
    });

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      const p1 = this.input.pointer1;
      const p2 = this.input.pointer2;
      if (p1.isDown && p2.isDown && this.pinchStartDist > 0) {
        const dist = Phaser.Math.Distance.Between(p1.x, p1.y, p2.x, p2.y);
        const ratio = dist / this.pinchStartDist;
        const nextZoom = Phaser.Math.Clamp(this.pinchStartZoom * ratio, 0.30, 2.05);
        this.cameras.main.setZoom(nextZoom);
        this.dragDistance = 24;
        return;
      }
      if (!this.isDragging) return;
      const dx = pointer.x - this.dragStart.x;
      const dy = pointer.y - this.dragStart.y;
      this.dragDistance += Math.hypot(dx, dy);
      const zoom = this.cameras.main.zoom || 1;
      this.cameras.main.scrollX -= dx / zoom;
      this.cameras.main.scrollY -= dy / zoom;
      // Record smoothed velocity for natural momentum after release
      this.dragVelocity.x = this.dragVelocity.x * 0.45 + (-dx / zoom) * 0.55;
      this.dragVelocity.y = this.dragVelocity.y * 0.45 + (-dy / zoom) * 0.55;
      this.dragStart = { x: pointer.x, y: pointer.y };
    });

    this.input.on('pointerup', (pointer: Phaser.Input.Pointer) => {
      const wasTap = this.dragDistance < 10 && this.pinchStartDist === 0;
      if (wasTap) {
        const now = performance.now();
        const distFromLast = Math.hypot(pointer.x - this.lastTapPos.x, pointer.y - this.lastTapPos.y);
        if (now - this.lastTapTime < 310 && distFromLast < 34) {
          // Double-tap zooms cleanly in or resets back to overview
          const cam = this.cameras.main;
          const overview = this.getResponsiveOverviewZoom();
          if (cam.zoom > overview + 0.38) {
            this.focusDepartment('overview');
          } else {
            const worldPt = cam.getWorldPoint(pointer.x, pointer.y);
            this.spawnRipple(worldPt.x, worldPt.y, 0x6b93e8, 600);
            cam.pan(worldPt.x, worldPt.y, 340, 'Cubic.easeOut');
            cam.zoomTo(Phaser.Math.Clamp(cam.zoom + 0.46, 0.32, 1.85), 340, 'Cubic.easeOut');
          }
          this.lastTapTime = 0;
        } else {
          this.lastTapTime = now;
          this.lastTapPos = { x: pointer.x, y: pointer.y };
        }
        this.dragVelocity = { x: 0, y: 0 };
      }

      this.isDragging = false;
      this.pinchStartDist = 0;
      this.input.setDefaultCursor(this.hoveredEmployeeId ? 'pointer' : 'grab');
    });

    this.input.on(
      'wheel',
      (_pointer: Phaser.Input.Pointer, _objs: unknown, _dx: number, deltaY: number) => {
        const cam = this.cameras.main;
        const factor = deltaY > 0 ? -0.11 : 0.11;
        cam.setZoom(Phaser.Math.Clamp(cam.zoom + factor, 0.30, 2.05));
      }
    );
  }

  public update(time: number, delta: number): void {
    if (!this.sceneReady) return;
    const dt = Math.min(delta / 1000, 0.05);
    const pulse = (Math.sin(time * 0.0042) + 1) * 0.5;
    const slowWave = (Math.sin(time * 0.0018) + 1) * 0.5;

    // Smooth inertia gliding after touch or mouse pan release
    if (!this.isDragging && (Math.abs(this.dragVelocity.x) > 0.12 || Math.abs(this.dragVelocity.y) > 0.12)) {
      this.cameras.main.scrollX += this.dragVelocity.x;
      this.cameras.main.scrollY += this.dragVelocity.y;
      const friction = Math.pow(0.88, dt * 60);
      this.dragVelocity.x *= friction;
      this.dragVelocity.y *= friction;
      if (Math.abs(this.dragVelocity.x) < 0.12) this.dragVelocity.x = 0;
      if (Math.abs(this.dragVelocity.y) < 0.12) this.dragVelocity.y = 0;
    }

    // Gentle living architectural studio lighting (skylight breath, executive lamp halo, corridor gleam)
    this.ambientAnimGraphic.clear();
    const confTbl = gridToIso(CONFERENCE_ROOM.center.gx + 0.5, CONFERENCE_ROOM.center.gy + 0.5);
    this.ambientAnimGraphic.fillStyle(0xc9a461, 0.025 + slowWave * 0.028);
    this.ambientAnimGraphic.fillEllipse(confTbl.x, confTbl.y - 6, 130 + slowWave * 16, 65 + slowWave * 8);

    // Subtle warm executive lamp glow
    const execDept = DEPARTMENTS.find((d) => d.id === 'exec');
    if (execDept) {
      const lamp = gridToIso(execDept.zoneBounds.maxX + 0.45, execDept.zoneBounds.maxY + 0.35);
      this.ambientAnimGraphic.fillStyle(0xc9a461, 0.07 + slowWave * 0.06);
      this.ambientAnimGraphic.fillCircle(lamp.x, lamp.y - 16, 16 + slowWave * 4);
    }

    // Traveling architectural light pulse along main central promenade
    const promT = (time * 0.00018) % 1;
    const promA = gridToIso(14.5, 1 + promT * (OFFICE_GRID_HEIGHT - 2));
    this.ambientAnimGraphic.fillStyle(0xc9a461, 0.28 * Math.sin(promT * Math.PI));
    this.ambientAnimGraphic.fillCircle(promA.x, promA.y, 4);

    const promB = gridToIso(1 + ((promT + 0.5) % 1) * (OFFICE_GRID_WIDTH - 2), 11.5);
    this.ambientAnimGraphic.fillStyle(0x9ca3af, 0.24 * Math.sin(((promT + 0.5) % 1) * Math.PI));
    this.ambientAnimGraphic.fillCircle(promB.x, promB.y, 4);

    // Conference room active glow strictly bound to real active meeting
    this.conferenceGlow.clear();
    if (this.conferenceActive) {
      this.conferenceGlow.lineStyle(2.2, 0xc9a461, 0.45 + pulse * 0.45);
      this.conferenceGlow.strokeEllipse(confTbl.x, confTbl.y - 2, 126 + pulse * 6, 63 + pulse * 3);
      this.conferenceGlow.lineStyle(1, 0x6b93e8, 0.25 + pulse * 0.3);
      this.conferenceGlow.strokeEllipse(confTbl.x, confTbl.y - 2, 142 + pulse * 10, 71 + pulse * 5);
    }

    // Draw expanding tactile tap/focus ripples on the floor
    this.rippleGraphic.clear();
    const perfNow = performance.now();
    this.tapRipples = this.tapRipples.filter((r) => perfNow - r.createdAt < r.duration);
    for (const r of this.tapRipples) {
      const progress = (perfNow - r.createdAt) / r.duration;
      const eased = 1 - Math.pow(1 - progress, 3);
      const radiusX = 16 + eased * 54;
      const radiusY = radiusX * 0.5;
      const alpha = (1 - progress) * 0.8;
      this.rippleGraphic.lineStyle(2 * (1 - progress * 0.5), r.color, alpha);
      this.rippleGraphic.strokeEllipse(r.x, r.y, radiusX, radiusY);
      this.rippleGraphic.fillStyle(r.color, alpha * 0.12);
      this.rippleGraphic.fillEllipse(r.x, r.y, radiusX * 0.72, radiusY * 0.72);
    }

    // Update all 104 employee sprites strictly from real server state
    for (const visual of this.agents.values()) {
      const dx = visual.targetIso.x - visual.currentIso.x;
      const dy = visual.targetIso.y - visual.currentIso.y;
      const dist = Math.hypot(dx, dy);

      // Smooth hover / selected lift scale
      const isHovered = visual.id === this.hoveredEmployeeId;
      const isSelected = visual.id === this.selectedEmployeeId;
      const desiredScale = isHovered ? 1.12 : isSelected ? 1.07 : 1.0;
      const curScale = visual.bodyGroup.scaleX;
      const nextScale = curScale + (desiredScale - curScale) * Math.min(1, dt * 12);
      visual.bodyGroup.setScale(nextScale);

      if (dist > 1.2) {
        const speed = 168;
        const step = Math.min(dist, speed * dt);
        visual.currentIso.x += (dx / dist) * step;
        visual.currentIso.y += (dy / dist) * step;
        visual.walkPhase += dt * 13;
        visual.bodyGroup.y = -Math.abs(Math.sin(visual.walkPhase)) * 4.6;
        visual.bodyGroup.rotation = Math.sin(visual.walkPhase) * 0.065;
        visual.wasMoving = true;
      } else {
        if (visual.wasMoving) {
          visual.wasMoving = false;
          visual.settleBounce = 1;
        }
        visual.currentIso.x = visual.targetIso.x;
        visual.currentIso.y = visual.targetIso.y;
        visual.bodyGroup.rotation = 0;

        let bounceOffset = 0;
        if (visual.settleBounce > 0.01) {
          bounceOffset = -Math.sin(visual.settleBounce * Math.PI) * 3.2;
          visual.settleBounce = Math.max(0, visual.settleBounce - dt * 3.8);
        }

        if (visual.employee.status === 'working') {
          // Subtle real-time typing cadence while invoking LLM
          visual.bodyGroup.y = bounceOffset + Math.sin(time * 0.014 + visual.breathOffset) * 1.3;
        } else if (visual.employee.status === 'meeting') {
          visual.bodyGroup.y = bounceOffset + Math.sin(time * 0.005 + visual.breathOffset) * 0.9;
        } else {
          // Ultra-subtle staggered idle breathing so the 104 staff feel organically alive
          visual.bodyGroup.y = bounceOffset + Math.sin(time * 0.0022 + visual.breathOffset) * 0.45;
        }
      }

      visual.container.setPosition(visual.currentIso.x, visual.currentIso.y);
      visual.container.setDepth(visual.currentIso.y + 8);

      // Status halo + active orbiting indicators driven exclusively by real non-idle status or tactile hover
      visual.statusHalo.clear();
      const st = visual.employee.status;
      if (st === 'working') {
        visual.statusHalo.fillStyle(0x6b93e8, 0.14 + pulse * 0.1);
        visual.statusHalo.fillEllipse(0, 4.5, 29 + pulse * 5, 14.5 + pulse * 2.5);
        visual.statusHalo.lineStyle(1.9, 0x6b93e8, 0.58 + pulse * 0.4);
        visual.statusHalo.strokeEllipse(0, 4.5, 24 + pulse * 4, 12 + pulse * 2);
        // Subtle orbiting work spark
        const ang = time * 0.0045 + visual.breathOffset;
        const ox = Math.cos(ang) * 13.5;
        const oy = 4.5 + Math.sin(ang) * 6.5;
        visual.statusHalo.fillStyle(visual.employee.activeToolName ? 0x2dd4bf : 0x93c5fd, 0.95);
        visual.statusHalo.fillCircle(ox, oy, 2.2);
      } else if (st === 'meeting') {
        visual.statusHalo.fillStyle(0xc9a461, 0.12 + pulse * 0.08);
        visual.statusHalo.fillEllipse(0, 4.5, 26, 13);
        visual.statusHalo.lineStyle(1.6, 0xc9a461, 0.52 + pulse * 0.4);
        visual.statusHalo.strokeEllipse(0, 4.5, 22, 11);
      } else if (st === 'awaiting_approval') {
        visual.statusHalo.fillStyle(0xd49a3a, 0.14 + pulse * 0.1);
        visual.statusHalo.fillEllipse(0, 4.5, 28 + pulse * 6, 14 + pulse * 3);
        visual.statusHalo.lineStyle(2, 0xd49a3a, 0.62 + pulse * 0.38);
        visual.statusHalo.strokeEllipse(0, 4.5, 26 + pulse * 6, 13 + pulse * 3);
      } else if (st === 'walking') {
        visual.statusHalo.lineStyle(1.4, 0x48a39a, 0.6);
        visual.statusHalo.strokeEllipse(0, 4.5, 21, 10.5);
      } else if (isHovered) {
        visual.statusHalo.lineStyle(1.3, 0xa1a8b8, 0.55);
        visual.statusHalo.strokeEllipse(0, 4.5, 22, 11);
      }
    }

    // Selected employee animated architectural spotlight reticle
    this.selectionGraphic.clear();
    if (this.selectedEmployeeId) {
      const sel = this.agents.get(this.selectedEmployeeId);
      if (sel) {
        const sx = sel.container.x;
        const sy = sel.container.y + 4.5;
        // Soft vertical spotlight glow cone
        this.selectionGraphic.fillStyle(0xc9a461, 0.1 + pulse * 0.06);
        this.selectionGraphic.fillEllipse(sx, sy, 38 + pulse * 6, 19 + pulse * 3);
        // Outer breathing brass ring
        this.selectionGraphic.lineStyle(1.3, 0xc9a461, 0.45 + pulse * 0.42);
        this.selectionGraphic.strokeEllipse(sx, sy, 33 + pulse * 8, 16.5 + pulse * 4);
        // Crisp inner platinum reticle
        this.selectionGraphic.lineStyle(2, 0xf3f4f6, 0.96);
        this.selectionGraphic.strokeEllipse(sx, sy, 25, 12.5);
      }
    }

    // Update floating 2.5D speech bubbles above speaking agents
    const now = Date.now();
    for (const [empId, bubble] of this.speechBubbleVisuals) {
      const age = now - bubble.createdAt;
      if (age > 8500) {
        bubble.container.destroy();
        this.speechBubbleVisuals.delete(empId);
        continue;
      }
      const agent = this.agents.get(empId);
      if (agent) {
        const floatY = Math.sin(time * 0.003) * 2;
        bubble.container.setPosition(agent.container.x, agent.container.y - 38 + floatY);
      }
      if (age > 7000) {
        bubble.container.setAlpha(Math.max(0, 1 - (age - 7000) / 1500));
      }
    }

    // Live real task delegation links + animated luminous data packets traveling along each arc
    this.delegationGraphic.clear();
    for (const link of this.activeLinks) {
      const age = now - link.createdAt;
      if (age > 24_000) continue;
      const from = this.agents.get(link.fromEmployeeId);
      const to = this.agents.get(link.toEmployeeId);
      if (!from || !to) continue;
      const alpha = Math.max(0.1, 1 - age / 24_000) * 0.82;
      const midX = (from.container.x + to.container.x) / 2;
      const midY = (from.container.y + to.container.y) / 2 - 34;
      const curve = new Phaser.Curves.QuadraticBezier(
        new Phaser.Math.Vector2(from.container.x, from.container.y - 10),
        new Phaser.Math.Vector2(midX, midY),
        new Phaser.Math.Vector2(to.container.x, to.container.y - 10)
      );

      // Soft brass-gold under-glow arc + crisp platinum core arc
      this.delegationGraphic.lineStyle(4, 0xc9a461, alpha * 0.22);
      curve.draw(this.delegationGraphic, 22);
      this.delegationGraphic.lineStyle(1.6, 0xe5cfa0, alpha * 0.9);
      curve.draw(this.delegationGraphic, 22);

      // Animated energy packets gliding smoothly from sender to recipient
      for (let i = 0; i < 3; i++) {
        const t = ((time * 0.00055) + i / 3) % 1;
        const pt = curve.getPoint(t);
        this.delegationGraphic.fillStyle(0xc9a461, alpha * 0.48);
        this.delegationGraphic.fillCircle(pt.x, pt.y, 4.5);
        this.delegationGraphic.fillStyle(0xf3f4f6, alpha);
        this.delegationGraphic.fillCircle(pt.x, pt.y, 2.2);
      }
    }
  }
}
