import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type {
  AgentSpeechBubble,
  DelegationLink,
  DepartmentId,
  EmployeeRecord,
} from '../shared/types.ts';
import {
  Office3DEngine,
  type Office3DOverlayFrame,
} from '../three/Office3DEngine.ts';
import { OfficeAmbienceSynth } from '../three/officeAmbience.ts';
import type { CameraPresetId, LightingMoodId } from '../three/officeMath.ts';

export interface Office3DHandle {
  focusDepartment: (dept: DepartmentId | 'conference' | 'overview') => void;
  focusEmployee: (employeeId: string, gentle?: boolean) => void;
  setCameraPreset: (preset: CameraPresetId) => void;
  setLightingMood: (mood: LightingMoodId) => void;
  setAutoRotate: (enabled: boolean) => void;
  setAmbienceEnabled: (enabled: boolean) => void;
  zoomIn: () => void;
  zoomOut: () => void;
}

interface Office3DCanvasProps {
  employees: EmployeeRecord[];
  selectedEmployeeId: string | null;
  activeCallEmployeeId?: string | null;
  isCallAgentSpeaking?: boolean;
  callSubtitle?: string | null;
  delegationLinks: DelegationLink[];
  speechBubbles: AgentSpeechBubble[];
  conferenceActive: boolean;
  onSelectEmployee: (employeeId: string) => void;
  onSelectLocation?: (location: DepartmentId | 'conference') => void;
}

export const Office3DCanvas = forwardRef<Office3DHandle, Office3DCanvasProps>(
  function Office3DCanvas(
    {
      employees,
      selectedEmployeeId,
      activeCallEmployeeId = null,
      isCallAgentSpeaking = false,
      callSubtitle = null,
      delegationLinks,
      speechBubbles,
      conferenceActive,
      onSelectEmployee,
      onSelectLocation,
    },
    ref
  ) {
    const canvasMountRef = useRef<HTMLDivElement | null>(null);
    const engineRef = useRef<Office3DEngine | null>(null);
    const ambienceRef = useRef<OfficeAmbienceSynth | null>(null);
    const onSelectRef = useRef(onSelectEmployee);
    onSelectRef.current = onSelectEmployee;
    const onSelectLocationRef = useRef(onSelectLocation);
    onSelectLocationRef.current = onSelectLocation;

    const [overlayFrame, setOverlayFrame] = useState<Office3DOverlayFrame>({
      bubbles: [],
      hoveredLabel: null,
      selectedLabel: null,
    });
    const [contextLost, setContextLost] = useState(false);

    useEffect(() => {
      const mountEl = canvasMountRef.current;
      if (!mountEl) return;

      const engine = new Office3DEngine(mountEl, {
        onSelectEmployee: (id) => onSelectRef.current(id),
        onSelectLocation: (loc) => onSelectLocationRef.current?.(loc),
        onOverlayFrame: (frame) => setOverlayFrame(frame),
        onContextLostChange: (lost) => setContextLost(lost),
      });
      engineRef.current = engine;
      ambienceRef.current = new OfficeAmbienceSynth();

      return () => {
        ambienceRef.current?.dispose();
        ambienceRef.current = null;
        engine.dispose();
        engineRef.current = null;
      };
    }, []);

    useEffect(() => {
      engineRef.current?.syncEmployees(employees);
    }, [employees]);

    useEffect(() => {
      engineRef.current?.syncOverlayState({
        selectedEmployeeId,
        activeCallEmployeeId,
        isCallAgentSpeaking,
        callSubtitle,
        delegationLinks,
        speechBubbles,
        conferenceActive,
      });
    }, [
      selectedEmployeeId,
      activeCallEmployeeId,
      isCallAgentSpeaking,
      callSubtitle,
      delegationLinks,
      speechBubbles,
      conferenceActive,
    ]);

    useImperativeHandle(ref, () => ({
      focusDepartment: (dept) => engineRef.current?.focusDepartment(dept),
      focusEmployee: (empId, gentle) => engineRef.current?.focusEmployee(empId, gentle),
      setCameraPreset: (preset) => engineRef.current?.setCameraPreset(preset),
      setLightingMood: (mood) => engineRef.current?.setLightingMood(mood),
      setAutoRotate: (enabled) => engineRef.current?.setAutoRotate(enabled),
      setAmbienceEnabled: (enabled) => ambienceRef.current?.setEnabled(enabled),
      zoomIn: () => engineRef.current?.adjustZoom(1),
      zoomOut: () => engineRef.current?.adjustZoom(-1),
    }));

    return (
      <div
        className="w-full h-full relative select-none overflow-hidden bg-[#090C12] touch-none"
        aria-label="ORBIT HQ Interactive 3D Virtual Office"
      >
        {/* Dedicated Isolated WebGL Mount Container */}
        <div ref={canvasMountRef} className="w-full h-full" />

        {/* Projected 3D Agent Nameplates & Live Speech Bubbles (Zero backdrop-filter over WebGL) */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden z-[5]">
          {overlayFrame.hoveredLabel && (
            <div
              className="absolute top-0 left-0 will-change-transform"
              style={{
                transform: `translate3d(${overlayFrame.hoveredLabel.x}px, ${overlayFrame.hoveredLabel.y - 10}px, 0) translate(-50%, -100%)`,
              }}
            >
              <div className="px-2.5 py-1 rounded-lg bg-[#101319]/95 border border-white/[0.16] shadow-lg shadow-black/70 whitespace-nowrap">
                <p className="text-[11px] font-display font-semibold text-white leading-tight">
                  {overlayFrame.hoveredLabel.name}
                </p>
                <p className="text-[10px] text-zinc-400 leading-tight mt-0.5">
                  {overlayFrame.hoveredLabel.role}
                </p>
              </div>
            </div>
          )}

          {overlayFrame.selectedLabel && (
            <div
              className="absolute top-0 left-0 will-change-transform"
              style={{
                transform: `translate3d(${overlayFrame.selectedLabel.x}px, ${overlayFrame.selectedLabel.y - 12}px, 0) translate(-50%, -100%)`,
              }}
            >
              <div
                className={`px-2.5 py-1 rounded-lg bg-[#141820]/96 border shadow-xl shadow-black/75 whitespace-nowrap ${
                  overlayFrame.selectedLabel.isOnCall
                    ? 'border-emerald-400/75'
                    : 'border-[#C9A461]/65'
                }`}
              >
                <p
                  className={`text-[11px] font-display font-semibold leading-tight ${
                    overlayFrame.selectedLabel.isOnCall ? 'text-emerald-300' : 'text-[#F4D99E]'
                  }`}
                >
                  {overlayFrame.selectedLabel.name}
                </p>
                <p className="text-[10px] text-zinc-300 leading-tight mt-0.5">
                  {overlayFrame.selectedLabel.role}
                </p>
              </div>
            </div>
          )}

          {overlayFrame.bubbles.map((b) => (
            <div
              key={b.id}
              className="absolute top-0 left-0 will-change-transform"
              style={{
                transform: `translate3d(${b.x}px, ${b.y - 24}px, 0) translate(-50%, -100%)`,
              }}
            >
              <div
                className={`max-w-[220px] sm:max-w-[260px] px-3 py-1.5 rounded-xl bg-[#10141D]/96 border shadow-xl shadow-black/75 ${
                  b.isVoiceCall ? 'border-emerald-400/65' : 'border-[#7CA2F0]/45'
                }`}
              >
                <p
                  className={`text-[10px] font-semibold leading-tight ${
                    b.isVoiceCall ? 'text-emerald-300' : 'text-[#9EC0FF]'
                  }`}
                >
                  {b.employeeName}
                </p>
                <p className="text-[11px] text-zinc-100 leading-snug line-clamp-2 mt-0.5">
                  {b.text}
                </p>
              </div>
            </div>
          ))}
        </div>

        {/* Graceful WebGL Context Loss Fallback */}
        {contextLost && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#090C12]/95 px-6 text-center space-y-2">
            <p className="font-display text-sm font-semibold text-zinc-100">
              Restoring 3D Graphics Context
            </p>
            <p className="text-xs text-zinc-400 max-w-sm">
              Your browser paused WebGL rendering. The 3D office will automatically resume in a
              moment, or you can browse all 104 AI employees from the Staff directory.
            </p>
          </div>
        )}
      </div>
    );
  }
);
