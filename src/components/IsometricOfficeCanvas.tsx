import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import Phaser from 'phaser';
import { OrbitOfficeScene } from '../phaser/OfficeScene.ts';
import type {
  AgentSpeechBubble,
  DelegationLink,
  DepartmentId,
  EmployeeRecord,
} from '../shared/types.ts';

export interface IsometricOfficeHandle {
  focusDepartment: (dept: DepartmentId | 'conference' | 'overview') => void;
  focusEmployee: (employeeId: string, gentle?: boolean) => void;
  zoomIn: () => void;
  zoomOut: () => void;
}

interface IsometricOfficeCanvasProps {
  employees: EmployeeRecord[];
  selectedEmployeeId: string | null;
  delegationLinks: DelegationLink[];
  speechBubbles: AgentSpeechBubble[];
  conferenceActive: boolean;
  onSelectEmployee: (employeeId: string) => void;
}

export const IsometricOfficeCanvas = forwardRef<IsometricOfficeHandle, IsometricOfficeCanvasProps>(
  function IsometricOfficeCanvas(
    {
      employees,
      selectedEmployeeId,
      delegationLinks,
      speechBubbles,
      conferenceActive,
      onSelectEmployee,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const gameRef = useRef<Phaser.Game | null>(null);
    const sceneRef = useRef<OrbitOfficeScene | null>(null);
    const onSelectRef = useRef(onSelectEmployee);
    onSelectRef.current = onSelectEmployee;

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const scene = new OrbitOfficeScene({
        onSelectEmployee: (id) => onSelectRef.current(id),
      });
      sceneRef.current = scene;

      const game = new Phaser.Game({
        type: Phaser.AUTO,
        parent: container,
        width: container.clientWidth || 960,
        height: container.clientHeight || 560,
        backgroundColor: '#0A0C10',
        antialias: true,
        scale: {
          mode: Phaser.Scale.RESIZE,
          autoCenter: Phaser.Scale.NO_CENTER,
        },
        scene: [scene],
      });
      gameRef.current = game;

      return () => {
        game.destroy(true);
        gameRef.current = null;
        sceneRef.current = null;
      };
    }, []);

    useEffect(() => {
      sceneRef.current?.syncEmployees(employees);
    }, [employees]);

    useEffect(() => {
      sceneRef.current?.syncOverlayState({
        selectedEmployeeId,
        delegationLinks,
        speechBubbles,
        conferenceActive,
      });
    }, [selectedEmployeeId, delegationLinks, speechBubbles, conferenceActive]);

    useImperativeHandle(ref, () => ({
      focusDepartment: (dept) => sceneRef.current?.focusDepartment(dept),
      focusEmployee: (empId, gentle) => sceneRef.current?.focusEmployee(empId, gentle),
      zoomIn: () => sceneRef.current?.adjustZoom(0.22),
      zoomOut: () => sceneRef.current?.adjustZoom(-0.22),
    }));

    return (
      <div
        ref={containerRef}
        className="w-full h-full relative select-none overflow-hidden bg-[#0A0C10] touch-none"
        aria-label="ORBIT HQ Isometric 2.5D Virtual Office"
      />
    );
  }
);
