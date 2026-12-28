type MotionGlobals = {
  gsap?: {
    registerPlugin: (...plugins: unknown[]) => void;
    fromTo: (target: unknown, from: Record<string, unknown>, to: Record<string, unknown>) => unknown;
    to: (target: unknown, vars: Record<string, unknown>) => unknown;
    utils: { toArray: (selector: string) => Element[] };
    ticker: { add: (callback: (time: number) => void) => void; remove: (callback: (time: number) => void) => void; lagSmoothing: (threshold: number) => void };
  };
  ScrollTrigger?: { refresh: () => void };
  Lenis?: new (options: Record<string, unknown>) => { raf: (time: number) => void; on: (event: string, callback: () => void) => void; destroy: () => void; scrollTo: (target: number | string | Element, options?: Record<string, unknown>) => void };
  SplitType?: new (target: Element, options?: Record<string, unknown>) => { chars?: Element[]; lines?: Element[]; revert: () => void };
};

declare global { interface Window extends MotionGlobals {} }

export function startNexoviraMotion(): () => void {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const gsap = window.gsap;
  const ScrollTrigger = window.ScrollTrigger;
  const Lenis = window.Lenis;
  const SplitType = window.SplitType;
  if (reducedMotion) return () => undefined;

  let lenis: InstanceType<NonNullable<typeof window.Lenis>> | undefined;
  let rafCallback: ((time: number) => void) | undefined;
  const splits: Array<{ revert: () => void }> = [];

  if (gsap && ScrollTrigger && Lenis) {
    gsap.registerPlugin(ScrollTrigger);
    lenis = new Lenis({ duration: 1.05, smoothWheel: true, wheelMultiplier: 0.9, touchMultiplier: 1.4 });
    lenis.on('scroll', () => ScrollTrigger.refresh());
    rafCallback = (time: number) => lenis?.raf(time * 1000);
    gsap.ticker.add(rafCallback);
    gsap.ticker.lagSmoothing(0);
  }

  const headings = Array.from(document.querySelectorAll<HTMLElement>('[data-nexo-split]'));
  headings.forEach((heading) => {
    if (SplitType && gsap) {
      const split = new SplitType(heading, { types: 'lines,words,chars' });
      splits.push(split);
      const chars = split.chars ?? [];
      if (chars.length) {
        gsap.fromTo(chars, { yPercent: 110, opacity: 0, rotate: 2 }, {
          yPercent: 0, opacity: 1, rotate: 0, duration: 0.85, stagger: 0.018,
          ease: 'power3.out', scrollTrigger: { trigger: heading, start: 'top 88%', once: true },
        });
      }
    }
  });

  if (gsap) {
    gsap.utils.toArray('[data-nexo-reveal]').forEach((element) => {
      gsap.fromTo(element, { y: 28, opacity: 0 }, {
        y: 0, opacity: 1, duration: 0.75, ease: 'power3.out',
        scrollTrigger: { trigger: element, start: 'top 92%', once: true },
      });
    });
  } else {
    document.querySelectorAll('[data-nexo-reveal]').forEach((element) => element.classList.add('is-visible'));
  }

  return () => {
    splits.forEach((split) => split.revert());
    if (gsap && rafCallback) gsap.ticker.remove(rafCallback);
    lenis?.destroy();
    if (ScrollTrigger) {
      // GSAP instances created by this bootstrap are reverted with the route root.
      ScrollTrigger.refresh();
    }
  };
}
