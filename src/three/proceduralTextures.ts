import * as THREE from 'three';

export interface OfficeTexturePack {
  slateFloorMap: THREE.CanvasTexture;
  slateFloorBumpMap: THREE.CanvasTexture;
  slateFloorNormalMap: THREE.CanvasTexture;
  slateFloorRoughnessMap: THREE.CanvasTexture;
  walnutFloorMap: THREE.CanvasTexture;
  walnutFloorBumpMap: THREE.CanvasTexture;
  walnutFloorNormalMap: THREE.CanvasTexture;
  walnutFloorRoughnessMap: THREE.CanvasTexture;
  carpetTileMap: THREE.CanvasTexture;
  carpetTileBumpMap: THREE.CanvasTexture;
  carpetTileNormalMap: THREE.CanvasTexture;
  oakDeskMap: THREE.CanvasTexture;
  oakDeskBumpMap: THREE.CanvasTexture;
  oakDeskNormalMap: THREE.CanvasTexture;
  mossWallMap: THREE.CanvasTexture;
  mossWallBumpMap: THREE.CanvasTexture;
  mossWallNormalMap: THREE.CanvasTexture;
  skylineFacadeMap: THREE.CanvasTexture;
  skylineEmissiveMap: THREE.CanvasTexture;
  kpiWallMap: THREE.CanvasTexture;
  monitorScreens: THREE.CanvasTexture[];
  whiteboardMap: THREE.CanvasTexture;
  contactShadowMap: THREE.CanvasTexture;
  dustParticleMap: THREE.CanvasTexture;
  signTextures: Map<string, THREE.CanvasTexture>;
  updateAnimatedScreens: (elapsed: number, hasActiveWork: boolean) => void;
  dispose: () => void;
}

/**
 * Generates a tileable tangent-space RGB normal map from a grayscale height/bump canvas via Sobel gradients.
 */
function createNormalCanvasFromHeight(
  heightCanvas: HTMLCanvasElement,
  strength = 2.2
): HTMLCanvasElement {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d')!;
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  const sample = (x: number, y: number): number => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return src[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

function configureColorTexture(
  canvas: HTMLCanvasElement,
  maxAnisotropy: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  if (repeatX !== 1 || repeatY !== 1) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Linear-space data texture (bump / roughness) — deliberately kept in NoColorSpace per PBR spec.
 */
function configureDataTexture(
  canvas: HTMLCanvasElement,
  maxAnisotropy: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = Math.min(8, maxAnisotropy);
  if (repeatX !== 1 || repeatY !== 1) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Warm contemporary architectural limestone-terrazzo tile floor (albedo + bump + roughness).
 * Bright warm travertine tones create natural interior bounce & crisp luxury contrast.
 */
function createTerrazzoFloorCanvases(): {
  albedo: HTMLCanvasElement;
  bump: HTMLCanvasElement;
  roughness: HTMLCanvasElement;
} {
  const size = 512;
  const albedo = document.createElement('canvas');
  const bump = document.createElement('canvas');
  const roughness = document.createElement('canvas');
  albedo.width = bump.width = roughness.width = size;
  albedo.height = bump.height = roughness.height = size;

  const ctx = albedo.getContext('2d')!;
  const bCtx = bump.getContext('2d')!;
  const rCtx = roughness.getContext('2d')!;

  // Base smoked stone grout
  ctx.fillStyle = '#33312E';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#383838';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#DEDEDE'; // Grout is matte/rough
  rCtx.fillRect(0, 0, size, size);

  const step = size / 4;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const shade = ((row * 7 + col * 13) % 5) * 3 - 6;
      const r = 82 + shade;
      const g = 79 + shade;
      const b = 75 + shade;
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(col * step + 2, row * step + 2, step - 4, step - 4);

      // Polished stone height & balanced satin-matte specular tile surface
      const bumpVal = 205 + ((row + col) % 3) * 6;
      bCtx.fillStyle = `rgb(${bumpVal},${bumpVal},${bumpVal})`;
      bCtx.fillRect(col * step + 2, row * step + 2, step - 4, step - 4);

      const roughVal = 128 + ((row * 3 + col * 5) % 4) * 10;
      rCtx.fillStyle = `rgb(${roughVal},${roughVal},${roughVal})`;
      rCtx.fillRect(col * step + 2, row * step + 2, step - 4, step - 4);

      // Subtle architectural mineral sheen across tile
      const tileGrad = ctx.createLinearGradient(
        col * step,
        row * step,
        (col + 1) * step,
        (row + 1) * step
      );
      tileGrad.addColorStop(0, 'rgba(255,250,242,0.08)');
      tileGrad.addColorStop(0.5, 'rgba(255,255,255,0.01)');
      tileGrad.addColorStop(1, 'rgba(42,36,30,0.08)');
      ctx.fillStyle = tileGrad;
      ctx.fillRect(col * step + 2, row * step + 2, step - 4, step - 4);
    }
  }

  // Fine mineral veins & architectural terrazzo aggregate chips
  for (let i = 0; i < 1200; i++) {
    const x = (i * 197 + 13) % size;
    const y = (i * 313 + 29) % size;
    const w = (i % 3) + 1;
    const h = ((i * 7) % 3) + 1;
    ctx.fillStyle =
      i % 4 === 0
        ? 'rgba(248,242,232,0.14)'
        : i % 4 === 1
          ? 'rgba(196,178,150,0.12)'
          : i % 4 === 2
            ? 'rgba(92,98,108,0.12)'
            : 'rgba(54,48,42,0.14)';
    ctx.fillRect(x, y, w, h);

    bCtx.fillStyle = i % 2 === 0 ? 'rgba(245,245,245,0.16)' : 'rgba(130,130,130,0.16)';
    bCtx.fillRect(x, y, w, h);

    rCtx.fillStyle = i % 3 === 0 ? 'rgba(60,60,60,0.18)' : 'rgba(150,150,150,0.12)';
    rCtx.fillRect(x, y, w, h);
  }

  // Crisp recessed grout seams
  ctx.strokeStyle = 'rgba(42,38,34,0.48)';
  ctx.lineWidth = 2.5;
  bCtx.strokeStyle = '#222222';
  bCtx.lineWidth = 3;
  rCtx.strokeStyle = '#EAEAEA';
  rCtx.lineWidth = 3;
  for (let i = 0; i <= 4; i++) {
    const p = i * step;
    for (const c of [ctx, bCtx, rCtx]) {
      c.beginPath();
      c.moveTo(p, 0);
      c.lineTo(p, size);
      c.stroke();
      c.beginPath();
      c.moveTo(0, p);
      c.lineTo(size, p);
      c.stroke();
    }
  }

  return { albedo, bump, roughness };
}

/**
 * Rich architectural honey-walnut hardwood planks (albedo + bump + roughness)
 * for Executive Suite, Boardroom & luxury timber panels.
 */
function createWalnutFloorCanvases(): {
  albedo: HTMLCanvasElement;
  bump: HTMLCanvasElement;
  roughness: HTMLCanvasElement;
} {
  const size = 512;
  const albedo = document.createElement('canvas');
  const bump = document.createElement('canvas');
  const roughness = document.createElement('canvas');
  albedo.width = bump.width = roughness.width = size;
  albedo.height = bump.height = roughness.height = size;

  const ctx = albedo.getContext('2d')!;
  const bCtx = bump.getContext('2d')!;
  const rCtx = roughness.getContext('2d')!;

  ctx.fillStyle = '#5D402C';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#B8B8B8';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#7E7E7E';
  rCtx.fillRect(0, 0, size, size);

  const plankH = 32;
  for (let row = 0; row < size / plankH; row++) {
    const offset = (row % 2) * 128 + ((row * 37) % 48);
    for (let col = -1; col < 3; col++) {
      const x = col * 256 + offset;
      const y = row * plankH;
      const tone = ((row * 5 + col * 11 + 10) % 7) - 3;
      const r = 114 + tone * 7;
      const g = 79 + tone * 5;
      const b = 52 + tone * 4;
      ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      ctx.fillRect(x + 1, y + 1, 254, plankH - 2);

      const roughTone = 96 + ((row * 7 + col * 3 + 12) % 5) * 10;
      rCtx.fillStyle = `rgb(${roughTone},${roughTone},${roughTone})`;
      rCtx.fillRect(x + 1, y + 1, 254, plankH - 2);

      bCtx.fillStyle = `rgb(${198 + tone * 4},${198 + tone * 4},${198 + tone * 4})`;
      bCtx.fillRect(x + 1, y + 1, 254, plankH - 2);

      // Organic flowing wood grain fibers
      for (let gLine = 0; gLine < 6; gLine++) {
        ctx.fillStyle =
          gLine % 2 === 0 ? 'rgba(255,224,182,0.08)' : 'rgba(32,18,9,0.13)';
        ctx.fillRect(x + 4, y + 3 + gLine * 5, 246, 1.8);

        bCtx.fillStyle = gLine % 2 === 0 ? 'rgba(235,235,235,0.22)' : 'rgba(130,130,130,0.24)';
        bCtx.fillRect(x + 4, y + 3 + gLine * 5, 246, 1.5);

        rCtx.fillStyle = gLine % 2 === 0 ? 'rgba(72,72,72,0.2)' : 'rgba(145,145,145,0.18)';
        rCtx.fillRect(x + 4, y + 3 + gLine * 5, 246, 1.5);
      }

      // Plank bevel joints
      ctx.fillStyle = 'rgba(22,12,6,0.34)';
      ctx.fillRect(x, y + plankH - 2, 256, 2);
      ctx.fillRect(x, y, 2, plankH);

      bCtx.fillStyle = '#2B2B2B';
      bCtx.fillRect(x, y + plankH - 2, 256, 2);
      bCtx.fillRect(x, y, 2, plankH);

      rCtx.fillStyle = '#DFDFDF';
      rCtx.fillRect(x, y + plankH - 2, 256, 2);
    }
  }

  return { albedo, bump, roughness };
}

/**
 * Woven architectural acoustic carpet tile texture (albedo + bump)
 */
function createCarpetTileCanvases(): {
  albedo: HTMLCanvasElement;
  bump: HTMLCanvasElement;
} {
  const size = 256;
  const albedo = document.createElement('canvas');
  const bump = document.createElement('canvas');
  albedo.width = bump.width = size;
  albedo.height = bump.height = size;

  const ctx = albedo.getContext('2d')!;
  const bCtx = bump.getContext('2d')!;

  ctx.fillStyle = '#C6CBD4';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#888888';
  bCtx.fillRect(0, 0, size, size);

  const half = size / 2;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 2; c++) {
      const horiz = (r + c) % 2 === 0;
      ctx.fillStyle = horiz ? '#CFD4DD' : '#C2C8D2';
      ctx.fillRect(c * half, r * half, half, half);

      for (let k = 0; k < half; k += 3) {
        const bright = k % 6 === 0;
        ctx.fillStyle = bright ? 'rgba(255,255,255,0.09)' : 'rgba(20,24,32,0.07)';
        bCtx.fillStyle = bright ? '#B4B4B4' : '#6A6A6A';
        if (horiz) {
          ctx.fillRect(c * half, r * half + k, half, 1);
          bCtx.fillRect(c * half, r * half + k, half, 1);
        } else {
          ctx.fillRect(c * half + k, r * half, 1, half);
          bCtx.fillRect(c * half + k, r * half, 1, half);
        }
      }
    }
  }

  ctx.strokeStyle = 'rgba(28,32,42,0.18)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(0, 0, half, half);
  ctx.strokeRect(half, half, half, half);

  bCtx.strokeStyle = '#383838';
  bCtx.lineWidth = 2;
  bCtx.strokeRect(0, 0, half, half);
  bCtx.strokeRect(half, half, half, half);

  return { albedo, bump };
}

/**
 * Warm architectural rift-cut white oak desktop grain (albedo + bump)
 */
function createOakDeskCanvases(): {
  albedo: HTMLCanvasElement;
  bump: HTMLCanvasElement;
} {
  const w = 256;
  const h = 128;
  const albedo = document.createElement('canvas');
  const bump = document.createElement('canvas');
  albedo.width = bump.width = w;
  albedo.height = bump.height = h;

  const ctx = albedo.getContext('2d')!;
  const bCtx = bump.getContext('2d')!;

  ctx.fillStyle = '#D9C3A3';
  ctx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#9E9E9E';
  bCtx.fillRect(0, 0, w, h);

  for (let y = 0; y < h; y += 2) {
    const alpha = 0.045 + ((y * 17) % 10) * 0.008;
    const dark = y % 6 === 0;
    ctx.fillStyle = dark ? `rgba(116,80,48,${alpha})` : `rgba(255,248,234,${alpha})`;
    ctx.fillRect(0, y, w, 1.6);

    bCtx.fillStyle = dark ? 'rgba(95,95,95,0.45)' : 'rgba(220,220,220,0.35)';
    bCtx.fillRect(0, y, w, 1.6);
  }
  return { albedo, bump };
}

/**
 * Biophilic preserved moss acoustic feature wall texture (albedo + bump)
 */
function createMossWallCanvases(): {
  albedo: HTMLCanvasElement;
  bump: HTMLCanvasElement;
} {
  const size = 256;
  const albedo = document.createElement('canvas');
  const bump = document.createElement('canvas');
  albedo.width = bump.width = size;
  albedo.height = bump.height = size;

  const ctx = albedo.getContext('2d')!;
  const bCtx = bump.getContext('2d')!;

  ctx.fillStyle = '#25422B';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#555555';
  bCtx.fillRect(0, 0, size, size);

  const greens = ['#2C5535', '#3A6B40', '#4A7D49', '#1F3B24', '#568B4E', '#315C38'];
  for (let i = 0; i < 620; i++) {
    const x = (i * 73 + 19) % size;
    const y = (i * 139 + 41) % size;
    const rad = 4 + (i % 9);
    ctx.fillStyle = greens[i % greens.length];
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();

    const lum = 90 + (i % 7) * 22;
    bCtx.fillStyle = `rgb(${lum},${lum},${lum})`;
    bCtx.beginPath();
    bCtx.arc(x, y, rad, 0, Math.PI * 2);
    bCtx.fill();
  }

  return { albedo, bump };
}

/**
 * Procedural luxury skyscraper glass facade + glowing office window bands
 * Used by the 360-degree skyline surrounding the ORBIT HQ penthouse.
 */
function createSkylineFacadeCanvases(): {
  albedo: HTMLCanvasElement;
  emissive: HTMLCanvasElement;
} {
  const w = 256;
  const h = 512;
  const albedo = document.createElement('canvas');
  const emissive = document.createElement('canvas');
  albedo.width = emissive.width = w;
  albedo.height = emissive.height = h;

  const ctx = albedo.getContext('2d')!;
  const eCtx = emissive.getContext('2d')!;

  // Dark architectural steel/curtain-wall mullions
  ctx.fillStyle = '#1B2433';
  ctx.fillRect(0, 0, w, h);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, h);

  const floors = 32;
  const cols = 8;
  const floorH = h / floors;
  const colW = w / cols;

  for (let f = 0; f < floors; f++) {
    // Mechanical dark floor band every 10th story
    const isMechFloor = f % 10 === 4;
    for (let c = 0; c < cols; c++) {
      const hash = ((f * 31 + c * 17 + f * c * 7) % 100) / 100;
      const wx = c * colW + 3;
      const wy = f * floorH + 3;
      const ww = colW - 6;
      const wh = floorH - 5;

      // Reflective tinted curtain-wall glass pane
      ctx.fillStyle = isMechFloor
        ? '#141B26'
        : hash > 0.52
          ? '#32445C'
          : '#253347';
      ctx.fillRect(wx, wy, ww, wh);

      // Lit interior office rooms (warm tungsten, soft amber, crisp daylight white)
      if (!isMechFloor && hash > 0.56) {
        const warmTone =
          hash > 0.84
            ? '#FFE6B8'
            : hash > 0.72
              ? '#F7C986'
              : hash > 0.64
                ? '#C9DEFF'
                : '#E3C39B';
        eCtx.fillStyle = warmTone;
        eCtx.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);

        // Subtle interior ceiling blind / desk silhouette stripe
        eCtx.fillStyle = 'rgba(15,20,30,0.28)';
        eCtx.fillRect(wx + 1, wy + wh * 0.58, ww - 2, wh * 0.42 - 1);
      }
    }
  }

  return { albedo, emissive };
}

/**
 * Large Executive KPI Wall Display Texture (supports subtle live animation ticks)
 */
function drawKpiWallCanvas(canvas: HTMLCanvasElement, elapsed = 0, hasActiveWork = false): void {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#0C1424');
  grad.addColorStop(1, '#12213A');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Header bar + live pulse indicator dot
  ctx.fillStyle = 'rgba(201,164,97,0.16)';
  ctx.fillRect(0, 0, w, 38);
  ctx.fillStyle = '#E8C47A';
  ctx.font = '700 16px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('ORBIT HQ · LIVE OPERATIONS TELEMETRY', 18, 24);

  const pulse = 0.55 + 0.45 * Math.sin(elapsed * (hasActiveWork ? 5.0 : 2.2));
  ctx.fillStyle = `rgba(52,211,153,${pulse.toFixed(2)})`;
  ctx.beginPath();
  ctx.arc(w - 22, 19, 5, 0, Math.PI * 2);
  ctx.fill();

  // 3 KPI metric cards
  const metrics = [
    { label: 'ACTIVE AGENTS', value: hasActiveWork ? 'EXECUTING' : '104 ONLINE', accent: '#34D399' },
    { label: 'Q4 VELOCITY', value: '+38.4%', accent: '#60A5FA' },
    { label: 'SLA UPTIME', value: '99.98%', accent: '#E8C47A' },
  ];
  metrics.forEach((m, i) => {
    const x = 18 + i * 162;
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.fillRect(x, 52, 150, 62);
    ctx.fillStyle = m.accent;
    ctx.fillRect(x, 52, 4, 62);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 10px sans-serif';
    ctx.fillText(m.label, x + 12, 72);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 20px sans-serif';
    ctx.fillText(m.value, x + 12, 99);
  });

  // Lower live trend chart panel
  ctx.fillStyle = 'rgba(9,15,27,0.72)';
  ctx.fillRect(18, 128, w - 36, 110);

  const barCols = ['#5A84D6', '#48A39A', '#C9A461', '#7CA2F0', '#34D399'];
  for (let i = 0; i < 18; i++) {
    const wave = Math.sin(elapsed * 1.4 + i * 0.55) * (hasActiveWork ? 10 : 4);
    const bh = Math.max(14, Math.min(82, 22 + ((i * 23 + 17) % 62) + wave));
    ctx.fillStyle = barCols[i % barCols.length];
    ctx.fillRect(32 + i * 25, 224 - bh, 14, bh);
  }

  ctx.strokeStyle = '#FDE68A';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (let i = 0; i < 18; i++) {
    const px = 39 + i * 25;
    const py = 205 - ((i * 19 + 11) % 64) - Math.cos(elapsed * 1.1 + i * 0.4) * 3;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
}

function createKpiWallCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  drawKpiWallCanvas(canvas, 0, false);
  return canvas;
}

/**
 * Draws or updates one of four department-realistic live monitor displays:
 * 0: Code IDE, 1: Analytics Dashboard, 2: Product/UX Design Canvas, 3: AI Orchestration Graph
 */
function drawMonitorScreenVariant(
  canvas: HTMLCanvasElement,
  variant: 0 | 1 | 2 | 3,
  elapsed = 0
): void {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d')!;

  const bgGrad = ctx.createLinearGradient(0, 0, w, h);
  bgGrad.addColorStop(0, '#0D1729');
  bgGrad.addColorStop(1, '#122238');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Top macOS/App window chrome
  ctx.fillStyle = '#18263D';
  ctx.fillRect(0, 0, w, 16);
  ctx.fillStyle = '#EF6C6C';
  ctx.fillRect(8, 6, 4, 4);
  ctx.fillStyle = '#EAB308';
  ctx.fillRect(16, 6, 4, 4);
  ctx.fillStyle = '#34D399';
  ctx.fillRect(24, 6, 4, 4);

  if (variant === 0) {
    // Code IDE (Engineering) with scrolling active line highlight & blinking cursor
    ctx.fillStyle = '#0B1322';
    ctx.fillRect(0, 16, 52, h - 16);
    const activeRow = Math.floor(elapsed * 1.4) % 10;
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i === activeRow % 8 ? '#60A5FA' : 'rgba(148,163,184,0.35)';
      ctx.fillRect(8, 24 + i * 13, 30 + (i % 3) * 5, 4);
    }
    ctx.fillStyle = 'rgba(96,165,250,0.12)';
    ctx.fillRect(54, 21 + activeRow * 11, w - 62, 9);
    const syntax = ['#60A5FA', '#34D399', '#FBBF24', '#C084FC', '#E2E8F0'];
    for (let row = 0; row < 10; row++) {
      const indent = (row % 3) * 12;
      let cx = 62 + indent;
      for (let tok = 0; tok < 4; tok++) {
        const tw = 16 + ((row * 7 + tok * 13) % 32);
        if (cx + tw > w - 12) break;
        ctx.fillStyle = syntax[(row + tok) % syntax.length];
        ctx.fillRect(cx, 24 + row * 11, tw, 4);
        cx += tw + 6;
      }
      if (row === activeRow && Math.floor(elapsed * 2.5) % 2 === 0) {
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(Math.min(cx, w - 16), 22 + row * 11, 3, 8);
      }
    }
  } else if (variant === 1) {
    // Executive / Finance / Sales Analytics Dashboard with gently breathing chart bars
    for (let k = 0; k < 3; k++) {
      ctx.fillStyle = 'rgba(30,48,74,0.9)';
      ctx.fillRect(10 + k * 80, 22, 74, 28);
      ctx.fillStyle = k === 0 ? '#34D399' : k === 1 ? '#60A5FA' : '#F59E0B';
      ctx.fillRect(16 + k * 80, 36, 40 + Math.sin(elapsed + k) * 6, 7);
    }
    ctx.fillStyle = 'rgba(15,26,44,0.85)';
    ctx.fillRect(10, 56, 236, 78);
    const cols = ['#5A84D6', '#48A39A', '#C9A461', '#7CA2F0', '#34B37E'];
    for (let i = 0; i < 12; i++) {
      const bh = Math.max(10, Math.min(62, 16 + ((i * 19 + 11) % 48) + Math.sin(elapsed * 1.5 + i * 0.6) * 6));
      ctx.fillStyle = cols[i % cols.length];
      ctx.fillRect(20 + i * 18, 126 - bh, 11, bh);
    }
    ctx.strokeStyle = '#FDE68A';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 12; i++) {
      const px = 25 + i * 18;
      const py = 112 - ((i * 17 + 15) % 44);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  } else if (variant === 2) {
    // Product & UX Design Canvas with active selection bounding box
    ctx.fillStyle = '#141A29';
    ctx.fillRect(0, 16, w, h - 16);
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(22, 26, 94, 106);
    ctx.fillRect(132, 26, 102, 106);
    ctx.fillStyle = '#8B5CF6';
    ctx.fillRect(30, 34, 78, 26);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(30, 68, 36, 24);
    ctx.fillStyle = '#F472B6';
    ctx.fillRect(72, 68, 36, 24);
    ctx.fillStyle = '#E2E8F0';
    ctx.fillRect(30, 100, 66, 6);
    ctx.fillStyle = '#334155';
    ctx.fillRect(142, 36, 82, 42);
    ctx.fillStyle = '#C9A461';
    ctx.fillRect(142, 86, 54, 14);
    ctx.fillStyle = '#64748B';
    ctx.fillRect(142, 108, 76, 8);
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 1.5;
    const focusLeft = Math.floor(elapsed * 0.6) % 2 === 0;
    ctx.strokeRect(focusLeft ? 28 : 140, focusLeft ? 32 : 34, focusLeft ? 82 : 86, focusLeft ? 30 : 46);
  } else {
    // AI Research / Orchestration Node Graph with traveling signal packet
    const nodes: Array<[number, number, string]> = [
      [48, 78, '#C9A461'],
      [112, 46, '#38BDF8'],
      [112, 108, '#34D399'],
      [182, 64, '#A78BFA'],
      [224, 96, '#F59E0B'],
    ];
    ctx.strokeStyle = 'rgba(124,162,240,0.65)';
    ctx.lineWidth = 2;
    const edges = [
      [0, 1],
      [0, 2],
      [1, 3],
      [2, 3],
      [3, 4],
    ];
    for (const [a, b] of edges) {
      ctx.beginPath();
      ctx.moveTo(nodes[a][0], nodes[a][1]);
      ctx.lineTo(nodes[b][0], nodes[b][1]);
      ctx.stroke();
    }
    const edgeIdx = Math.floor(elapsed * 1.6) % edges.length;
    const t = (elapsed * 1.6) % 1;
    const [ea, eb] = edges[edgeIdx];
    const px = nodes[ea][0] + (nodes[eb][0] - nodes[ea][0]) * t;
    const py = nodes[ea][1] + (nodes[eb][1] - nodes[ea][1]) * t;
    ctx.fillStyle = '#F8FAFC';
    ctx.beginPath();
    ctx.arc(px, py, 3.5, 0, Math.PI * 2);
    ctx.fill();

    for (const [nx, ny, col] of nodes) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(nx, ny, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(nx, ny, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function createMonitorScreenVariant(variant: 0 | 1 | 2 | 3): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 144;
  drawMonitorScreenVariant(canvas, variant, 0);
  return canvas;
}

function createDustParticleCanvas(): HTMLCanvasElement {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, 'rgba(255, 246, 224, 0.95)');
  grad.addColorStop(0.35, 'rgba(255, 232, 188, 0.45)');
  grad.addColorStop(1, 'rgba(255, 232, 188, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return canvas;
}

/**
 * Realistic sprint whiteboard with Kanban sticky notes & architecture flowchart
 */
function createWhiteboardCanvas(): HTMLCanvasElement {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#F3F6FA';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = 'rgba(100,116,139,0.2)';
  for (let x = 24; x < w; x += 24) {
    for (let y = 24; y < h; y += 24) {
      ctx.fillRect(x, y, 2, 2);
    }
  }

  const colHeaders = ['BACKLOG', 'IN PROGRESS', 'SHIPPED'];
  const stickies = ['#FDE047', '#93C5FD', '#86EFAC', '#FDBA74', '#DDD6FE'];
  for (let c = 0; c < 3; c++) {
    const cx = 18 + c * 82;
    ctx.fillStyle = '#334155';
    ctx.fillRect(cx, 18, 72, 14);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 8px sans-serif';
    ctx.fillText(colHeaders[c], cx + 5, 28);

    const count = 3 - (c % 2);
    for (let r = 0; r < count; r++) {
      ctx.fillStyle = stickies[(c * 3 + r) % stickies.length];
      ctx.fillRect(cx + 4, 42 + r * 52, 62, 40);
      ctx.fillStyle = 'rgba(30,41,59,0.55)';
      ctx.fillRect(cx + 10, 52 + r * 52, 42, 4);
      ctx.fillRect(cx + 10, 62 + r * 52, 30, 4);
    }
  }

  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = 3;
  ctx.strokeRect(284, 34, 84, 46);
  ctx.strokeStyle = '#0D9488';
  ctx.strokeRect(402, 34, 84, 46);
  ctx.strokeStyle = '#D97706';
  ctx.strokeRect(342, 136, 92, 54);

  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(368, 57);
  ctx.lineTo(402, 57);
  ctx.moveTo(326, 80);
  ctx.lineTo(372, 136);
  ctx.moveTo(444, 80);
  ctx.lineTo(402, 136);
  ctx.stroke();

  return canvas;
}

function createContactShadowCanvas(): HTMLCanvasElement {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 4, half, half, half);
  grad.addColorStop(0, 'rgba(12, 10, 8, 0.48)');
  grad.addColorStop(0.55, 'rgba(12, 10, 8, 0.2)');
  grad.addColorStop(1, 'rgba(12, 10, 8, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return canvas;
}

export function createSignTexture(
  title: string,
  subtitle: string,
  accentHex: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const w = 512;
  const h = 112;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#151B24';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(220,192,135,0.28)';
  ctx.lineWidth = 3;
  ctx.strokeRect(4, 4, w - 8, h - 8);

  ctx.fillStyle = accentHex;
  ctx.fillRect(18, 16, 9, h - 32);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 32px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 44, 44);

  ctx.fillStyle = '#B8C2D1';
  ctx.font = '500 20px "DM Sans", system-ui, sans-serif';
  ctx.fillText(subtitle, 44, 80);

  return configureColorTexture(canvas, maxAnisotropy, 1, 1);
}

export function createOfficeTexturePack(maxAnisotropy: number): OfficeTexturePack {
  const terrazzo = createTerrazzoFloorCanvases();
  const slateFloorMap = configureColorTexture(terrazzo.albedo, maxAnisotropy, 14, 11);
  const slateFloorBumpMap = configureDataTexture(terrazzo.bump, maxAnisotropy, 14, 11);
  const slateFloorNormalMap = configureDataTexture(
    createNormalCanvasFromHeight(terrazzo.bump, 2.2),
    maxAnisotropy,
    14,
    11
  );
  const slateFloorRoughnessMap = configureDataTexture(terrazzo.roughness, maxAnisotropy, 14, 11);

  const walnut = createWalnutFloorCanvases();
  const walnutFloorMap = configureColorTexture(walnut.albedo, maxAnisotropy, 4, 4);
  const walnutFloorBumpMap = configureDataTexture(walnut.bump, maxAnisotropy, 4, 4);
  const walnutFloorNormalMap = configureDataTexture(
    createNormalCanvasFromHeight(walnut.bump, 2.4),
    maxAnisotropy,
    4,
    4
  );
  const walnutFloorRoughnessMap = configureDataTexture(walnut.roughness, maxAnisotropy, 4, 4);

  const carpet = createCarpetTileCanvases();
  const carpetTileMap = configureColorTexture(carpet.albedo, maxAnisotropy, 6, 5);
  const carpetTileBumpMap = configureDataTexture(carpet.bump, maxAnisotropy, 6, 5);
  const carpetTileNormalMap = configureDataTexture(
    createNormalCanvasFromHeight(carpet.bump, 1.9),
    maxAnisotropy,
    6,
    5
  );

  const oak = createOakDeskCanvases();
  const oakDeskMap = configureColorTexture(oak.albedo, maxAnisotropy, 1, 1);
  const oakDeskBumpMap = configureDataTexture(oak.bump, maxAnisotropy, 1, 1);
  const oakDeskNormalMap = configureDataTexture(
    createNormalCanvasFromHeight(oak.bump, 1.6),
    maxAnisotropy,
    1,
    1
  );

  const moss = createMossWallCanvases();
  const mossWallMap = configureColorTexture(moss.albedo, maxAnisotropy, 3, 1);
  const mossWallBumpMap = configureDataTexture(moss.bump, maxAnisotropy, 3, 1);
  const mossWallNormalMap = configureDataTexture(
    createNormalCanvasFromHeight(moss.bump, 3.0),
    maxAnisotropy,
    3,
    1
  );

  const skyline = createSkylineFacadeCanvases();
  const skylineFacadeMap = configureColorTexture(skyline.albedo, maxAnisotropy, 1, 2);
  const skylineEmissiveMap = configureColorTexture(skyline.emissive, maxAnisotropy, 1, 2);

  const kpiCanvas = createKpiWallCanvas();
  const kpiWallMap = configureColorTexture(kpiCanvas, maxAnisotropy, 1, 1);
  const whiteboardMap = configureColorTexture(createWhiteboardCanvas(), maxAnisotropy, 1, 1);

  const monitorCanvases = [
    createMonitorScreenVariant(0),
    createMonitorScreenVariant(1),
    createMonitorScreenVariant(2),
    createMonitorScreenVariant(3),
  ];
  const monitorScreens: THREE.CanvasTexture[] = monitorCanvases.map((c) =>
    configureColorTexture(c, maxAnisotropy, 1, 1)
  );

  const contactShadowMap = new THREE.CanvasTexture(createContactShadowCanvas());
  contactShadowMap.needsUpdate = true;

  const dustParticleMap = new THREE.CanvasTexture(createDustParticleCanvas());
  dustParticleMap.needsUpdate = true;

  const signTextures = new Map<string, THREE.CanvasTexture>();
  let lastScreenStep = -1;

  const updateAnimatedScreens = (elapsed: number, hasActiveWork: boolean) => {
    const step = Math.floor(elapsed / 0.35);
    if (step === lastScreenStep) return;
    lastScreenStep = step;

    const slot = step % 5;
    if (slot < 4) {
      drawMonitorScreenVariant(monitorCanvases[slot], slot as 0 | 1 | 2 | 3, elapsed);
      monitorScreens[slot].needsUpdate = true;
    } else {
      drawKpiWallCanvas(kpiCanvas, elapsed, hasActiveWork);
      kpiWallMap.needsUpdate = true;
    }
  };

  return {
    slateFloorMap,
    slateFloorBumpMap,
    slateFloorNormalMap,
    slateFloorRoughnessMap,
    walnutFloorMap,
    walnutFloorBumpMap,
    walnutFloorNormalMap,
    walnutFloorRoughnessMap,
    carpetTileMap,
    carpetTileBumpMap,
    carpetTileNormalMap,
    oakDeskMap,
    oakDeskBumpMap,
    oakDeskNormalMap,
    mossWallMap,
    mossWallBumpMap,
    mossWallNormalMap,
    skylineFacadeMap,
    skylineEmissiveMap,
    kpiWallMap,
    monitorScreens,
    whiteboardMap,
    contactShadowMap,
    dustParticleMap,
    signTextures,
    updateAnimatedScreens,
    dispose: () => {
      slateFloorMap.dispose();
      slateFloorBumpMap.dispose();
      slateFloorNormalMap.dispose();
      slateFloorRoughnessMap.dispose();
      walnutFloorMap.dispose();
      walnutFloorBumpMap.dispose();
      walnutFloorNormalMap.dispose();
      walnutFloorRoughnessMap.dispose();
      carpetTileMap.dispose();
      carpetTileBumpMap.dispose();
      carpetTileNormalMap.dispose();
      oakDeskMap.dispose();
      oakDeskBumpMap.dispose();
      oakDeskNormalMap.dispose();
      mossWallMap.dispose();
      mossWallBumpMap.dispose();
      mossWallNormalMap.dispose();
      skylineFacadeMap.dispose();
      skylineEmissiveMap.dispose();
      kpiWallMap.dispose();
      whiteboardMap.dispose();
      monitorScreens.forEach((t) => t.dispose());
      contactShadowMap.dispose();
      dustParticleMap.dispose();
      for (const tex of signTextures.values()) {
        tex.dispose();
      }
      signTextures.clear();
    },
  };
}
