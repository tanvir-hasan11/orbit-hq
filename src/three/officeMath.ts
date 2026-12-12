import * as THREE from 'three';
import {
  CONFERENCE_ROOM,
  DEPARTMENTS,
  OFFICE_GRID_HEIGHT,
  OFFICE_GRID_WIDTH,
} from '../shared/orgData.ts';
import type { DepartmentId, EmployeeRecord, GridPoint } from '../shared/types.ts';

export const TILE_SIZE = 1.65;
export const OFFICE_WIDTH = OFFICE_GRID_WIDTH * TILE_SIZE;
export const OFFICE_DEPTH = OFFICE_GRID_HEIGHT * TILE_SIZE;

export type CameraPresetId = 'overview' | 'isometric' | 'executive' | 'eyelevel' | 'birdseye';
export type LightingMoodId = 'studio' | 'daylight' | 'golden' | 'midnight';
export type WorkerPosture = 'desk' | 'conference' | 'huddle' | 'standing';

export interface CameraTargetState {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

export interface DestinationContext {
  posture: WorkerPosture;
  seatWorldPos: THREE.Vector3;
  facingYaw: number;
}

// Primary corridor grid lines (between department wings & around glass boardroom)
const CORRIDOR_X_WEST = 14.5;
const CORRIDOR_X_EAST = 26.5;
const CORRIDOR_Y_NORTH = 11.8;
const CORRIDOR_Y_SOUTH = 22.0;
const BOARDROOM_DOOR_X = 20.5;
const BOARDROOM_NORTH_DOOR: GridPoint = { gx: BOARDROOM_DOOR_X, gy: 12.1 };
const BOARDROOM_SOUTH_DOOR: GridPoint = { gx: BOARDROOM_DOOR_X, gy: 21.0 };

export function gridToWorld(gx: number, gy: number, out = new THREE.Vector3()): THREE.Vector3 {
  const x = (gx - (OFFICE_GRID_WIDTH - 1) / 2) * TILE_SIZE;
  const z = (gy - (OFFICE_GRID_HEIGHT - 1) / 2) * TILE_SIZE;
  return out.set(x, 0, z);
}

export function worldToGrid(x: number, z: number): GridPoint {
  return {
    gx: x / TILE_SIZE + (OFFICE_GRID_WIDTH - 1) / 2,
    gy: z / TILE_SIZE + (OFFICE_GRID_HEIGHT - 1) / 2,
  };
}

export function isInsideConferenceRoom(gx: number, gy: number): boolean {
  return (
    gx >= CONFERENCE_ROOM.minX - 0.35 &&
    gx <= CONFERENCE_ROOM.maxX + 0.35 &&
    gy >= CONFERENCE_ROOM.minY - 0.35 &&
    gy <= CONFERENCE_ROOM.maxY + 0.35
  );
}

/**
 * Computes exact seated/standing world position and natural facing direction
 * so workers sit properly on their office chairs facing their monitors,
 * face the conference table center during boardroom meetings,
 * or face colleagues during department huddles.
 */
export function getDestinationContext(emp: EmployeeRecord, destTile: GridPoint): DestinationContext {
  const baseWorld = gridToWorld(destTile.gx, destTile.gy, new THREE.Vector3());

  // 1. Own workstation desk
  const isAtOwnDesk =
    Math.abs(destTile.gx - emp.deskTile.gx) < 0.2 &&
    Math.abs(destTile.gy - emp.deskTile.gy) < 0.2;

  if (isAtOwnDesk) {
    const chairBackOffset = emp.tier === 'ceo' ? -0.32 : -0.22;
    return {
      posture: 'desk',
      seatWorldPos: new THREE.Vector3(baseWorld.x, 0, baseWorld.z + chairBackOffset),
      facingYaw: 0, // Faces +Z directly toward their desk monitors
    };
  }

  // 2. Central Glass Executive Boardroom seat
  if (isInsideConferenceRoom(destTile.gx, destTile.gy)) {
    const crCenter = gridToWorld(
      (CONFERENCE_ROOM.minX + CONFERENCE_ROOM.maxX) / 2,
      (CONFERENCE_ROOM.minY + CONFERENCE_ROOM.maxY) / 2,
      new THREE.Vector3()
    );
    const dx = crCenter.x - baseWorld.x;
    const dz = crCenter.z - baseWorld.z;
    const dist = Math.hypot(dx, dz) || 1;
    // Slight radial pull outward from table rim so legs clear the table gracefully
    const pullOut = dist < 3.6 ? (3.65 - dist) : 0;
    const seatPos = new THREE.Vector3(
      baseWorld.x - (dx / dist) * pullOut,
      0,
      baseWorld.z - (dz / dist) * pullOut
    );
    return {
      posture: 'conference',
      seatWorldPos: seatPos,
      facingYaw: Math.atan2(crCenter.x - seatPos.x, crCenter.z - seatPos.z),
    };
  }

  // 3. Department Huddle Lounge
  for (const dept of DEPARTMENTS) {
    const d = Math.hypot(destTile.gx - dept.huddleTile.gx, destTile.gy - dept.huddleTile.gy);
    if (d <= 1.75) {
      const huddleCenter = gridToWorld(dept.huddleTile.gx, dept.huddleTile.gy, new THREE.Vector3());
      const dx = huddleCenter.x - baseWorld.x;
      const dz = huddleCenter.z - baseWorld.z;
      const facingYaw = Math.hypot(dx, dz) > 0.25 ? Math.atan2(dx, dz) : 0;
      return {
        posture: 'huddle',
        seatWorldPos: baseWorld,
        facingYaw,
      };
    }
  }

  return {
    posture: 'standing',
    seatWorldPos: baseWorld,
    facingYaw: 0,
  };
}

/**
 * Deterministic corridor-aware office waypoint router.
 * Prevents workers from clipping through glass boardroom walls or rows of desks
 * by routing through aisles, open corridors, and the North/South boardroom doorways.
 */
export function computeOfficeWalkPath(
  fromWorld: THREE.Vector3,
  toWorld: THREE.Vector3
): THREE.Vector3[] {
  const fromG = worldToGrid(fromWorld.x, fromWorld.z);
  const toG = worldToGrid(toWorld.x, toWorld.z);

  const straightDist = Math.hypot(toG.gx - fromG.gx, toG.gy - fromG.gy);
  const fromInCR = isInsideConferenceRoom(fromG.gx, fromG.gy);
  const toInCR = isInsideConferenceRoom(toG.gx, toG.gy);

  // Short in-zone hop (not crossing the boardroom enclosure)
  if (straightDist < 2.3 && fromInCR === toInCR) {
    return [toWorld.clone()];
  }

  const gridWaypoints: GridPoint[] = [];
  const pushGrid = (gx: number, gy: number) => {
    const last = gridWaypoints[gridWaypoints.length - 1];
    if (last && Math.hypot(last.gx - gx, last.gy - gy) < 0.45) return;
    gridWaypoints.push({ gx, gy });
  };

  // Helper: pick best corridor access node for a point outside the boardroom
  const getCorridorEntry = (p: GridPoint, targetHint: GridPoint): GridPoint => {
    if (isInsideConferenceRoom(p.gx, p.gy)) {
      return targetHint.gy > 16.5 ? BOARDROOM_SOUTH_DOOR : BOARDROOM_NORTH_DOOR;
    }
    // Left wings (Engineering, AI Research, Sales)
    if (p.gx <= 13.8) {
      if (p.gy <= 11.4 && targetHint.gy > 11.5) return { gx: Math.min(p.gx + 1, CORRIDOR_X_WEST), gy: CORRIDOR_Y_NORTH };
      if (p.gy >= 22.4 && targetHint.gy < 22.0) return { gx: Math.min(p.gx + 1, CORRIDOR_X_WEST), gy: CORRIDOR_Y_SOUTH };
      return { gx: CORRIDOR_X_WEST, gy: p.gy };
    }
    // Right wings (Product, Growth, Operations)
    if (p.gx >= 27.2) {
      if (p.gy <= 11.4 && targetHint.gy > 11.5) return { gx: Math.max(p.gx - 1, CORRIDOR_X_EAST), gy: CORRIDOR_Y_NORTH };
      if (p.gy >= 22.4 && targetHint.gy < 22.0) return { gx: Math.max(p.gx - 1, CORRIDOR_X_EAST), gy: CORRIDOR_Y_SOUTH };
      return { gx: CORRIDOR_X_EAST, gy: p.gy };
    }
    // Center wings (Executive Suite at top, Finance at bottom)
    if (p.gy <= 11.5) {
      return { gx: p.gx, gy: CORRIDOR_Y_NORTH };
    }
    return { gx: p.gx, gy: CORRIDOR_Y_SOUTH };
  };

  // 1. Egress from origin
  if (fromInCR) {
    const exitDoor = toG.gy > 16.5 ? BOARDROOM_SOUTH_DOOR : BOARDROOM_NORTH_DOOR;
    pushGrid(BOARDROOM_DOOR_X, fromG.gy < 16.5 ? 14.2 : 19.0);
    pushGrid(exitDoor.gx, exitDoor.gy);
    pushGrid(exitDoor.gx, exitDoor.gy === BOARDROOM_NORTH_DOOR.gy ? CORRIDOR_Y_NORTH : CORRIDOR_Y_SOUTH);
  } else {
    // Step slightly back from chair before entering corridor
    pushGrid(fromG.gx, fromG.gy - 0.45);
    const egress = getCorridorEntry(fromG, toG);
    pushGrid(egress.gx, egress.gy);
  }

  // 2. Determine ingress corridor point for destination
  const ingress = toInCR
    ? {
        gx: BOARDROOM_DOOR_X,
        gy: fromG.gy > 16.5 ? CORRIDOR_Y_SOUTH : CORRIDOR_Y_NORTH,
      }
    : getCorridorEntry(toG, fromG);

  // 3. Route cleanly from last waypoint to ingress without crossing boardroom box
  const cur = gridWaypoints[gridWaypoints.length - 1] ?? fromG;

  const crossesBoardroomX =
    Math.min(cur.gx, ingress.gx) < CONFERENCE_ROOM.maxX + 0.2 &&
    Math.max(cur.gx, ingress.gx) > CONFERENCE_ROOM.minX - 0.2 &&
    cur.gy > CONFERENCE_ROOM.minY - 0.6 &&
    cur.gy < CONFERENCE_ROOM.maxY + 0.6;

  const crossesBoardroomY =
    Math.min(cur.gy, ingress.gy) < CONFERENCE_ROOM.maxY + 0.2 &&
    Math.max(cur.gy, ingress.gy) > CONFERENCE_ROOM.minY - 0.2 &&
    ingress.gx > CONFERENCE_ROOM.minX - 0.6 &&
    ingress.gx < CONFERENCE_ROOM.maxX + 0.6;

  if (crossesBoardroomX || crossesBoardroomY) {
    const corridorY =
      Math.abs(cur.gy - CORRIDOR_Y_NORTH) + Math.abs(ingress.gy - CORRIDOR_Y_NORTH) <=
      Math.abs(cur.gy - CORRIDOR_Y_SOUTH) + Math.abs(ingress.gy - CORRIDOR_Y_SOUTH)
        ? CORRIDOR_Y_NORTH
        : CORRIDOR_Y_SOUTH;
    const corridorX =
      Math.abs(cur.gx - CORRIDOR_X_WEST) <= Math.abs(cur.gx - CORRIDOR_X_EAST)
        ? CORRIDOR_X_WEST
        : CORRIDOR_X_EAST;

    // Move vertically to open horizontal corridor if currently on a side vertical lane
    if (cur.gx <= CORRIDOR_X_WEST + 0.5 || cur.gx >= CORRIDOR_X_EAST - 0.5) {
      pushGrid(cur.gx, corridorY);
      pushGrid(ingress.gx, corridorY);
    } else {
      pushGrid(corridorX, cur.gy);
      pushGrid(corridorX, corridorY);
      pushGrid(ingress.gx, corridorY);
    }
  } else {
    // Simple orthogonal elbow along open corridors
    const onVerticalLane =
      Math.abs(cur.gx - CORRIDOR_X_WEST) < 0.6 || Math.abs(cur.gx - CORRIDOR_X_EAST) < 0.6;
    if (onVerticalLane) {
      pushGrid(cur.gx, ingress.gy);
    } else {
      pushGrid(ingress.gx, cur.gy);
    }
  }

  pushGrid(ingress.gx, ingress.gy);

  // 4. Enter conference room cleanly through doorway
  if (toInCR) {
    const enterDoor = ingress.gy > 16.5 ? BOARDROOM_SOUTH_DOOR : BOARDROOM_NORTH_DOOR;
    pushGrid(enterDoor.gx, enterDoor.gy);
    pushGrid(toG.gx, enterDoor.gy === BOARDROOM_NORTH_DOOR.gy ? 14.2 : 18.8);
  }

  // Convert grid waypoints to world space and finish at exact seated/standing target
  const worldPath = gridWaypoints.map((pt) => gridToWorld(pt.gx, pt.gy, new THREE.Vector3()));
  worldPath.push(toWorld.clone());

  // Prune redundant very-close nodes
  const cleaned: THREE.Vector3[] = [];
  for (const wp of worldPath) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || prev.distanceToSquared(wp) > 0.16) {
      cleaned.push(wp);
    }
  }
  if (cleaned.length === 0) cleaned.push(toWorld.clone());
  return cleaned;
}

export function getCameraPreset(
  preset: CameraPresetId,
  isNarrowViewport = false
): CameraTargetState {
  const zoomScale = isNarrowViewport ? 1.26 : 1.0;

  switch (preset) {
    case 'isometric':
      return {
        position: new THREE.Vector3(34 * zoomScale, 32 * zoomScale, 34 * zoomScale),
        target: new THREE.Vector3(0, 0.5, 1),
      };
    case 'executive':
      return {
        position: new THREE.Vector3(9.5 * zoomScale, 10.5 * zoomScale, -4.2),
        target: new THREE.Vector3(0, 1.0, -18.5),
      };
    case 'eyelevel':
      return {
        position: new THREE.Vector3(-9.5 * zoomScale, 2.35, 11.2 * zoomScale),
        target: new THREE.Vector3(0.5, 1.45, -10.5),
      };
    case 'birdseye':
      return {
        position: new THREE.Vector3(0, 56 * zoomScale, 11 * zoomScale),
        target: new THREE.Vector3(0, 0, 0),
      };
    case 'overview':
    default:
      return {
        position: new THREE.Vector3(0, 31 * zoomScale, 39 * zoomScale),
        target: new THREE.Vector3(0, 0.4, 2.0),
      };
  }
}

export function getDepartmentCameraTarget(
  deptId: DepartmentId | 'conference' | 'overview',
  isNarrowViewport = false
): CameraTargetState {
  if (deptId === 'overview') {
    return getCameraPreset('overview', isNarrowViewport);
  }

  const distScale = isNarrowViewport ? 1.2 : 1.0;

  if (deptId === 'conference') {
    const center = gridToWorld(CONFERENCE_ROOM.center.gx, CONFERENCE_ROOM.center.gy);
    return {
      position: new THREE.Vector3(
        center.x + 10.5 * distScale,
        10.5 * distScale,
        center.z + 12.0 * distScale
      ),
      target: new THREE.Vector3(center.x, 1.0, center.z),
    };
  }

  const dept = DEPARTMENTS.find((d) => d.id === deptId);
  if (!dept) return getCameraPreset('overview', isNarrowViewport);

  const cx = (dept.zoneBounds.minX + dept.zoneBounds.maxX) / 2;
  const cy = (dept.zoneBounds.minY + dept.zoneBounds.maxY) / 2;
  const center = gridToWorld(cx, cy);

  const offsetX = center.x >= 0 ? -7.5 : 7.5;
  return {
    position: new THREE.Vector3(
      center.x + offsetX * distScale,
      13.2 * distScale,
      center.z + 15.2 * distScale
    ),
    target: new THREE.Vector3(center.x, 0.85, center.z),
  };
}

export function getEmployeeCameraTarget(
  worldPos: THREE.Vector3,
  gentle = false,
  isNarrowViewport = false
): CameraTargetState {
  const scale = (gentle ? 1.3 : 1.0) * (isNarrowViewport ? 1.15 : 1.0);
  return {
    position: new THREE.Vector3(
      worldPos.x + 5.6 * scale,
      6.4 * scale,
      worldPos.z + 7.2 * scale
    ),
    target: new THREE.Vector3(worldPos.x, 1.1, worldPos.z),
  };
}

export function shortestAngleDelta(from: number, to: number): number {
  let diff = (to - from) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}
