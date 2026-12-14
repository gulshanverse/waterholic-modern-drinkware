// Interactive 3D Rotating Architectural Wireframe & Double-Wall Cross-Section of Waterholic Flask
export function initSpecsCanvas(canvas: HTMLCanvasElement | null): () => void {
  if (!canvas) return () => {};
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let angle = 0;
  const targetSpeed = 0.008;
  let hoverBoost = 0;
  let isVisible = true;
  let rafId = 0;

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(canvas.clientWidth * dpr);
    const h = Math.floor(canvas.clientHeight * dpr);
    if (w > 0 && h > 0 && (canvas.width !== w || canvas.height !== h)) {
      canvas.width = w;
      canvas.height = h;
    }
  };

  const onEnter = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    hoverBoost = 0.018;
  };
  const onLeave = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    hoverBoost = 0;
  };

  const parent = canvas.parentElement;
  parent?.addEventListener('pointerenter', onEnter);
  parent?.addEventListener('pointerleave', onLeave);
  window.addEventListener('resize', resize, { passive: true });

  const resizeObserver =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => resize())
      : null;
  resizeObserver?.observe(canvas);
  resize();

  const rings = [
    { y: -0.92, r: 0.44 },
    { y: -0.82, r: 0.48 },
    { y: 0.25, r: 0.48 },
    { y: 0.44, r: 0.36 },
    { y: 0.56, r: 0.34 },
    { y: 0.62, r: 0.37 },
    { y: 0.74, r: 0.37 },
    { y: 0.86, r: 0.24 },
    { y: 0.98, r: 0.24 },
  ];

  const draw = () => {
    rafId = 0;
    const w = canvas.width;
    const h = canvas.height;
    if (w === 0 || h === 0) {
      resize();
      if (isVisible && !prefersReduced) {
        rafId = requestAnimationFrame(draw);
      }
      return;
    }
    ctx.clearRect(0, 0, w, h);

    const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
    const strokeMain = isDark
      ? 'rgba(186, 224, 255, 0.28)'
      : 'rgba(10, 34, 57, 0.22)';
    const strokeAccent = isDark
      ? 'rgba(56, 189, 248, 0.90)'
      : 'rgba(2, 132, 199, 0.88)';

    const cx = w * 0.68;
    const cy = h * 0.46;
    const scaleY = Math.min(w, h) * 0.36;
    const scaleX = scaleY * 0.82;

    if (!prefersReduced) {
      angle += targetSpeed + hoverBoost;
    }

    ctx.lineWidth = Math.max(1.2, w / 420);
    for (let i = 0; i < rings.length; i++) {
      const { y, r } = rings[i];
      ctx.beginPath();
      ctx.strokeStyle = i === 4 || i === 5 ? strokeAccent : strokeMain;
      const rx = r * scaleX;
      const ry = r * scaleX * 0.22;
      const py = cy - y * scaleY;
      ctx.ellipse(cx, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    const meridians = 12;
    for (let m = 0; m < meridians; m++) {
      const theta = angle + (m * Math.PI * 2) / meridians;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      ctx.beginPath();
      ctx.strokeStyle = m % 3 === 0 ? strokeAccent : strokeMain;
      for (let i = 0; i < rings.length; i++) {
        const { y, r } = rings[i];
        const px = cx + cosT * r * scaleX;
        const py = cy - y * scaleY + sinT * r * scaleX * 0.22;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    if (!prefersReduced && isVisible) {
      rafId = requestAnimationFrame(draw);
    }
  };

  const intersectionObserver =
    typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(
          (entries) => {
            const visible = entries.some((entry) => entry.isIntersecting);
            isVisible = visible;
            if (visible && !prefersReduced && rafId === 0) {
              resize();
              rafId = requestAnimationFrame(draw);
            } else if (!visible && rafId !== 0) {
              cancelAnimationFrame(rafId);
              rafId = 0;
            }
          },
          { rootMargin: '120px 0px' }
        )
      : null;

  intersectionObserver?.observe(canvas);
  rafId = requestAnimationFrame(draw);

  return () => {
    if (rafId !== 0) cancelAnimationFrame(rafId);
    resizeObserver?.disconnect();
    intersectionObserver?.disconnect();
    parent?.removeEventListener('pointerenter', onEnter);
    parent?.removeEventListener('pointerleave', onLeave);
    window.removeEventListener('resize', resize);
  };
}
