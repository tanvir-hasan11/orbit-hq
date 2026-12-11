import type { EmployeeRecord } from '../shared/types.ts';

interface EmployeePortraitProps {
  employee: EmployeeRecord;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

function intToHex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

function hashSeed(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) {
    h = (h * 31 + id.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

const FEM_NAME_RE =
  /Aria|Nadia|Sophia|Priya|Aiko|Zara|Clara|Mei-Ling|Chloe|Anika|Hannah|Tessa|Yuna|Amara|Freya|Elena|Yuki|Sofia|Leila|Isabelle|Maya|Camille|Minji|Amina|Katerina|Grace|Linnea|Meera|Sienna|Beatriz|Fatima|Hana|Valentina|Nora|Sora|Avery|Rachel|Phoebe|Soo-Jin|Diana|Ananya|Lina|Gabriela|Suki|Divya|Maren|Julia|Valeria|Layla|Claire|Miriam|Kavita|Helena|Yasmine|Keiko|Rebecca|Olivia|Aisha|Natalie|Tunde|Klara|Fiona|Zoe|Lucia|Ingrid/i;

export function EmployeePortrait({ employee, size = 'md', className = '' }: EmployeePortraitProps) {
  const seed = hashSeed(employee.id);
  const isFem =
    employee.appearance.style === 'feminine' ||
    (employee.appearance.style !== 'masculine' && FEM_NAME_RE.test(employee.name));

  const skin = intToHex(employee.appearance.skinColor);
  const hair = intToHex(employee.appearance.hairColor);
  const outfit = intToHex(employee.appearance.shirtColor);

  const sizeClass =
    size === 'xl'
      ? 'w-16 h-16 rounded-full'
      : size === 'lg'
        ? 'w-10 h-10 rounded-xl'
        : size === 'sm'
          ? 'w-7 h-7 rounded-lg'
          : size === 'xs'
            ? 'w-6 h-6 rounded-md'
            : 'w-8 h-8 rounded-lg';

  const ringClass =
    employee.tier === 'ceo'
      ? 'ring-2 ring-[#C9A461]/90 shadow-md shadow-[#C9A461]/20'
      : employee.tier === 'manager'
        ? 'ring-1 ring-[#6B93E8]/80'
        : 'ring-1 ring-white/15';

  const hasGlasses = seed % 5 === 1;
  const femHairStyle = seed % 4;
  const hasBeard = !isFem && seed % 2 === 0;

  return (
    <span
      className={`${sizeClass} ${ringClass} shrink-0 overflow-hidden inline-flex items-center justify-center bg-gradient-to-b from-[#1B2230] to-[#10141D] ${className}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 64 64" className="w-full h-full">
        <defs>
          <radialGradient id={`bg-${employee.id}`} cx="50%" cy="32%" r="70%">
            <stop offset="0%" stopColor={outfit} stopOpacity="0.32" />
            <stop offset="100%" stopColor="#0E121B" stopOpacity="1" />
          </radialGradient>
        </defs>
        <rect width="64" height="64" fill={`url(#bg-${employee.id})`} />

        {/* Back hair layer for long / wavy styles */}
        {isFem && (femHairStyle === 0 || femHairStyle === 2) && (
          <path
            d="M15 28 C14 44, 15 58, 22 62 L42 62 C49 58, 50 44, 49 28 C49 14, 15 14, 15 28 Z"
            fill={hair}
          />
        )}
        {isFem && femHairStyle === 1 && (
          <circle cx="32" cy="11" r="7.5" fill={hair} />
        )}
        {isFem && femHairStyle === 3 && (
          <path d="M17 27 C17 42, 20 48, 24 50 L40 50 C44 48, 47 42, 47 27 Z" fill={hair} />
        )}

        {/* Shoulders & tailored blazer */}
        <path
          d={
            isFem
              ? 'M12 64 C13 51, 20 46, 32 46 C44 46, 51 51, 52 64 Z'
              : 'M8 64 C10 49, 18 44, 32 44 C46 44, 54 49, 56 64 Z'
          }
          fill={outfit}
        />

        {/* Shirt V-neck / silk neckline */}
        <path
          d={isFem ? 'M25 46 L32 56 L39 46 Z' : 'M24 44 L32 58 L40 44 Z'}
          fill="#F4F6FA"
        />
        {!isFem ? (
          <path
            d="M30.5 47 L33.5 47 L33 60 L32 62 L31 60 Z"
            fill={employee.tier === 'ceo' ? '#D4AF6A' : '#3B4C6B'}
          />
        ) : (
          <>
            <path d="M26 48 Q32 54 38 48" stroke="#E5C174" strokeWidth="1.2" fill="none" />
            <circle cx="32" cy="52" r="1.6" fill="#FAF4E8" />
          </>
        )}

        {/* Neck */}
        <rect x="27.5" y="38" width="9" height="10" rx="4" fill={skin} />

        {/* Ears & Earrings */}
        <circle cx="19" cy="30" r="2.6" fill={skin} />
        <circle cx="45" cy="30" r="2.6" fill={skin} />
        {isFem && (
          <>
            <circle cx="19" cy="33" r="1.4" fill="#F6E6C2" />
            <circle cx="45" cy="33" r="1.4" fill="#F6E6C2" />
          </>
        )}

        {/* Head */}
        <ellipse
          cx="32"
          cy="28"
          rx={isFem ? 12.2 : 12.8}
          ry={isFem ? 14.5 : 14.8}
          fill={skin}
        />

        {/* Neat male designer beard */}
        {hasBeard && (
          <path
            d="M20.5 31 C21 40, 26 43, 32 43 C38 43, 43 40, 43.5 31 C41 36, 37 38, 32 38 C27 38, 23 36, 20.5 31 Z"
            fill={hair}
            opacity="0.88"
          />
        )}

        {/* Eyes & Eyebrows */}
        <path
          d="M23.5 24 Q26.5 22.4 29.2 24"
          stroke={hair}
          strokeWidth="1.4"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M34.8 24 Q37.5 22.4 40.5 24"
          stroke={hair}
          strokeWidth="1.4"
          strokeLinecap="round"
          fill="none"
        />
        <ellipse cx="26.5" cy="27" rx="2.1" ry="1.6" fill="#FFFFFF" />
        <ellipse cx="37.5" cy="27" rx="2.1" ry="1.6" fill="#FFFFFF" />
        <circle cx="26.5" cy="27" r="1.25" fill="#171C28" />
        <circle cx="37.5" cy="27" r="1.25" fill="#171C28" />

        {/* Subtle feminine eyelashes */}
        {isFem && (
          <>
            <path d="M24 26 L28.8 25.8" stroke="#151923" strokeWidth="1.1" strokeLinecap="round" />
            <path d="M35.2 25.8 L40 26" stroke="#151923" strokeWidth="1.1" strokeLinecap="round" />
          </>
        )}

        {/* Nose & Lips */}
        <path d="M32 27.5 L31 32 L33 32.3" stroke="rgba(0,0,0,0.18)" strokeWidth="1.1" fill="none" />
        <path
          d="M28.5 35.5 Q32 37.8 35.5 35.5"
          stroke={isFem ? '#C9566C' : '#9B5E54'}
          strokeWidth={isFem ? '1.8' : '1.4'}
          strokeLinecap="round"
          fill="none"
        />

        {/* Glasses */}
        {hasGlasses && (
          <g stroke="#1E293B" strokeWidth="1.2" fill="none">
            <circle cx="26.5" cy="27" r="3.6" />
            <circle cx="37.5" cy="27" r="3.6" />
            <line x1="30.1" y1="27" x2="33.9" y2="27" />
          </g>
        )}

        {/* Front Hair Styling */}
        {isFem ? (
          <path
            d="M19 26 C19 15, 25 11, 32 11 C39 11, 45 15, 45 26 C42 19, 36 17, 32 19 C26 17, 21 20, 19 26 Z"
            fill={hair}
          />
        ) : (
          <path
            d="M19 25 C19 14, 25 10.5, 32 10.5 C40 10.5, 45 15, 45 25 C43 18, 37 16, 31 17 C25 18, 21 20, 19 25 Z"
            fill={hair}
          />
        )}
      </svg>
    </span>
  );
}
