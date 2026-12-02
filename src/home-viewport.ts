import { useLayoutEffect, useState, type CSSProperties } from 'react';

type HomeViewport = { width: number; height: number; top: number; left: number; keyboardOpen: boolean };

function readViewport(): HomeViewport {
  const viewport = window.visualViewport;
  // Keep browser pinch zoom available; only follow the visual viewport at normal scale.
  const normalScale = !viewport || Math.abs(viewport.scale - 1) < 0.01;
  const height = normalScale && viewport ? viewport.height : window.innerHeight;
  const width = normalScale && viewport ? viewport.width : window.innerWidth;
  const editingName = document.activeElement?.id === 'nickname';
  return {
    width,
    height,
    top: normalScale && viewport ? viewport.offsetTop : 0,
    left: normalScale && viewport ? viewport.offsetLeft : 0,
    keyboardOpen: editingName && normalScale && (height < 420 || window.innerHeight - height > 150),
  };
}

/** Size the entry screen to the usable space without changing in-room scrolling. */
export function useHomeViewport(enabled: boolean) {
  const [viewport, setViewport] = useState(readViewport);

  useLayoutEffect(() => {
    if (!enabled) return;
    const root = document.documentElement;
    root.classList.add('home-active');
    window.scrollTo(0, 0);
    let frame = 0;
    const measure = () => {
      const next = readViewport();
      setViewport(previous => previous.width === next.width && previous.height === next.height &&
        previous.top === next.top && previous.left === next.left &&
        previous.keyboardOpen === next.keyboardOpen ? previous : next);
    };
    const schedule = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('scroll', schedule);
    document.addEventListener('focusin', schedule);
    document.addEventListener('focusout', schedule);
    return () => {
      root.classList.remove('home-active');
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('scroll', schedule);
      document.removeEventListener('focusin', schedule);
      document.removeEventListener('focusout', schedule);
    };
  }, [enabled]);

  return {
    keyboardOpen: enabled && viewport.keyboardOpen,
    tiny: enabled && viewport.height < 250,
    style: {
      '--home-viewport-height': `${viewport.height}px`,
      '--home-viewport-width': `${viewport.width}px`,
      '--home-viewport-top': `${viewport.top}px`,
      '--home-viewport-left': `${viewport.left}px`,
    } as CSSProperties,
  };
}
