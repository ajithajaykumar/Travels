import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState } from 'react';

export function Preloader() {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = setTimeout(() => setVisible(false), prefersReduced ? 40 : 450);
    return () => clearTimeout(timer);
  }, []);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.35 } }}
          className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-white"
          aria-hidden="true"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-700 text-xs font-bold tracking-wider text-white">
              KGR
            </span>
            <span className="text-xl font-bold tracking-tight text-slate-900">KGR Travels</span>
          </div>
          <motion.div
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: 0.4, ease: 'easeInOut' }}
            className="mt-4 h-1 w-32 origin-left rounded-full bg-orange-500"
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
