import { useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useDragControls, type PanInfo } from 'motion/react';
import { Maximize2, Minimize2, X } from 'lucide-react';

interface MobileBottomSheetProps {
  open: boolean;
  onClose: () => void;
  headerTabs: ReactNode;
  children: ReactNode;
}

export function MobileBottomSheet({
  open,
  onClose,
  headerTabs,
  children,
}: MobileBottomSheetProps) {
  const [expanded, setExpanded] = useState(false);
  const dragControls = useDragControls();

  const handleDragEnd = (_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (info.offset.y > 110 || info.velocity.y > 520) {
      if (expanded && info.offset.y < 240 && info.velocity.y < 800) {
        setExpanded(false);
      } else {
        setExpanded(false);
        onClose();
      }
      return;
    }
    if (info.offset.y < -75 || info.velocity.y < -450) {
      setExpanded(true);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="mobile-sheet-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          className="lg:hidden fixed inset-0 z-[60] flex flex-col justify-end"
        >
          <button
            type="button"
            aria-label="Close drawer backdrop"
            onClick={() => {
              setExpanded(false);
              onClose();
            }}
            className="absolute inset-0 bg-black/68 backdrop-blur-[3px]"
          />

          <motion.div
            key="mobile-sheet-panel"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 420, damping: 38, mass: 0.85 }}
            drag="y"
            dragControls={dragControls}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.08, bottom: 0.45 }}
            onDragEnd={handleDragEnd}
            className={`relative z-10 w-full bg-[#141820] border-t border-white/[0.14] rounded-t-3xl flex flex-col overflow-hidden shadow-2xl shadow-black/80 transition-[height] duration-200 ease-out max-h-[95dvh] ${
              expanded ? 'h-[94dvh]' : 'h-[82dvh]'
            }`}
          >
            {/* Swipe Handle Zone + Sheet Controls */}
            <div
              onPointerDown={(e) => dragControls.start(e)}
              className="shrink-0 pt-2.5 pb-2 px-3.5 border-b border-white/[0.08] bg-[#101319] touch-none select-none cursor-grab active:cursor-grabbing"
            >
              <div className="w-11 h-1.5 bg-zinc-600/85 rounded-full mx-auto mb-2.5" />
              <div className="flex items-center justify-between gap-2">
                <div
                  className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0 flex-1"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  {headerTabs}
                </div>
                <div
                  className="flex items-center gap-0.5 shrink-0"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => setExpanded((prev) => !prev)}
                    aria-label={expanded ? 'Compact sheet height' : 'Expand sheet height'}
                    className="w-10 h-10 flex items-center justify-center rounded-xl text-zinc-400 hover:text-white active:bg-white/[0.08] transition-colors"
                  >
                    {expanded ? (
                      <Minimize2 className="w-4 h-4" />
                    ) : (
                      <Maximize2 className="w-4 h-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExpanded(false);
                      onClose();
                    }}
                    aria-label="Close panel"
                    className="w-10 h-10 flex items-center justify-center rounded-xl text-zinc-400 hover:text-white active:bg-white/[0.08] transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* Sheet Content (Full vertical space, safe-area padded, no bottom nav clash) */}
            <div className="flex-1 min-h-0 overflow-hidden pb-safe">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
