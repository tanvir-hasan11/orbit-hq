import { Compass, Users } from 'lucide-react';
import { CONFERENCE_ROOM, OFFICE_GRID_HEIGHT, OFFICE_GRID_WIDTH } from '../shared/orgData.ts';
import type { DepartmentConfig, DepartmentId, EmployeeRecord } from '../shared/types.ts';

interface CampusRadarMinimapProps {
  departments: DepartmentConfig[];
  employees: EmployeeRecord[];
  selectedDepartment: DepartmentId | 'all';
  selectedEmployeeId: string | null;
  conferenceActive: boolean;
  onFocusDepartment: (dept: DepartmentId | 'conference' | 'overview') => void;
}

export function CampusRadarMinimap({
  departments,
  employees,
  selectedDepartment,
  selectedEmployeeId,
  conferenceActive,
  onFocusDepartment,
}: CampusRadarMinimapProps) {
  const activeCount = employees.filter((e) => e.status !== 'idle').length;

  return (
    <div className="hidden lg:flex flex-col gap-1.5 absolute bottom-3 left-3 z-10 w-[186px] rounded-xl bg-[#0D1017]/92 border border-white/[0.12] p-2 shadow-2xl shadow-black/75 pointer-events-auto">
      <div className="flex items-center justify-between gap-1 px-0.5">
        <button
          type="button"
          onClick={() => onFocusDepartment('overview')}
          className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#E8D2A3] hover:text-white transition-colors"
          title="Reset camera to full campus overview"
        >
          <Compass className="w-3 h-3 text-[#C9A461]" />
          <span>Campus Radar</span>
        </button>
        <span className="inline-flex items-center gap-1 text-[10px] font-mono tabular-nums text-zinc-400">
          <Users className="w-2.5 h-2.5 text-[#7CA2F0]" />
          {activeCount}/{employees.length}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${OFFICE_GRID_WIDTH} ${OFFICE_GRID_HEIGHT}`}
        className="w-full h-[112px] rounded-lg bg-[#080A0E] border border-white/[0.06]"
        role="img"
        aria-label="Interactive ORBIT HQ campus radar minimap"
      >
        {departments.map((dept) => {
          const { minX, minY, maxX, maxY } = dept.zoneBounds;
          const isSelected = selectedDepartment === dept.id;
          const deptActive = employees.some(
            (e) => e.departmentId === dept.id && e.status !== 'idle'
          );
          return (
            <g
              key={dept.id}
              onClick={() => onFocusDepartment(dept.id)}
              className="cursor-pointer"
            >
              <rect
                x={minX}
                y={minY}
                width={maxX - minX + 1}
                height={maxY - minY + 1}
                rx={1.1}
                fill={dept.floorHex}
                fillOpacity={isSelected ? 0.95 : 0.72}
                stroke={dept.accentHex}
                strokeWidth={isSelected ? 0.65 : deptActive ? 0.45 : 0.25}
                strokeOpacity={isSelected ? 1 : deptActive ? 0.85 : 0.45}
              />
              <text
                x={(minX + maxX + 1) / 2}
                y={minY + 2.3}
                textAnchor="middle"
                fill={dept.accentHex}
                fontSize="1.65"
                fontFamily="monospace"
                fontWeight="700"
              >
                {dept.id.toUpperCase()}
              </text>
            </g>
          );
        })}

        {/* Central Boardroom */}
        <g onClick={() => onFocusDepartment('conference')} className="cursor-pointer">
          <rect
            x={CONFERENCE_ROOM.minX}
            y={CONFERENCE_ROOM.minY}
            width={CONFERENCE_ROOM.maxX - CONFERENCE_ROOM.minX + 1}
            height={CONFERENCE_ROOM.maxY - CONFERENCE_ROOM.minY + 1}
            rx={1.2}
            fill="#141824"
            stroke={conferenceActive ? '#C9A461' : '#7CA2F0'}
            strokeWidth={conferenceActive ? 0.7 : 0.35}
          />
          <text
            x={(CONFERENCE_ROOM.minX + CONFERENCE_ROOM.maxX + 1) / 2}
            y={(CONFERENCE_ROOM.minY + CONFERENCE_ROOM.maxY + 1) / 2 + 0.5}
            textAnchor="middle"
            fill="#E8D2A3"
            fontSize="1.5"
            fontFamily="monospace"
            fontWeight="700"
          >
            BOARD
          </text>
        </g>

        {/* Live Employee Positions */}
        {employees.map((emp) => {
          const isSelected = emp.id === selectedEmployeeId;
          const isActive = emp.status !== 'idle';
          return (
            <circle
              key={emp.id}
              cx={emp.currentTile.gx + 0.5}
              cy={emp.currentTile.gy + 0.5}
              r={isSelected ? 0.85 : isActive ? 0.58 : 0.32}
              fill={
                isSelected
                  ? '#FFFFFF'
                  : emp.status === 'walking'
                    ? '#F2D399'
                    : emp.status === 'working'
                      ? '#34B37E'
                      : emp.status === 'meeting'
                        ? '#7CA2F0'
                        : '#52525B'
              }
              pointerEvents="none"
            />
          );
        })}
      </svg>
    </div>
  );
}
