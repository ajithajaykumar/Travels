import { useEffect } from 'react';
import Lenis from 'lenis';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

let activeLenis: Lenis | null = null;

function getHeaderOffset(): number {
  const header = document.querySelector('header');
  if (!header) return 88;
  const height = Math.round(header.getBoundingClientRect().height);
  return Math.min(Math.max(height + 16, 72), 112);
}

export function scrollToSection(id: string, behavior: ScrollBehavior = 'smooth'): boolean {
  const el = document.getElementById(id);
  if (!el) return false;
  const offset = getHeaderOffset();
  const targetTop = Math.max(0, el.getBoundingClientRect().top + window.scrollY - offset);
  if (activeLenis && !activeLenis.isStopped) {
    activeLenis.resize();
    activeLenis.scrollTo(targetTop, { immediate: behavior === 'auto' });
    return true;
  }
  window.scrollTo({ top: targetTop, behavior });
  return true;
}

export function scrollToTop(behavior: ScrollBehavior = 'smooth') {
  if (activeLenis && !activeLenis.isStopped) {
    activeLenis.resize();
    activeLenis.scrollTo(0, { immediate: behavior === 'auto' });
    return;
  }
  window.scrollTo({ top: 0, behavior });
}

export function pauseSmoothScroll() {
  const lenis = activeLenis;
  if (!lenis || lenis.isStopped) return;
  lenis.stop();
  return () => {
    if (activeLenis === lenis) lenis.start();
  };
}

export function SmoothScroll() {
  useEffect(() => {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const lenis = new Lenis({
      duration: 1.15,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      touchMultiplier: 1.5,
    });
    activeLenis = lenis;

    lenis.on('scroll', ScrollTrigger.update);

    const tick = (time: number) => {
      lenis.raf(time * 1000);
    };
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);

    return () => {
      gsap.ticker.remove(tick);
      lenis.destroy();
      activeLenis = null;
    };
  }, []);

  return null;
}
