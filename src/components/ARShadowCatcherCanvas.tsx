import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { GroundPlaneEstimate } from '../utils/groundPlaneDetector';

export type ShadowVesselArchetype = 'tumbler' | 'carafe' | 'uv-bottle' | 'flask';

interface ARShadowCatcherCanvasProps {
  /** Normalized horizontal placement of the bottle base on the stage (0..100%) */
  posX: number;
  /** Normalized vertical placement of the bottle base on the stage (0..100%) */
  posY: number;
  /** Effective visual scale of the placed bottle */
  visualScale: number;
  /** Vessel archetype for matching 3D shadow silhouette geometry */
  archetype: ShadowVesselArchetype;
  /** Real-world height in cm */
  heightCm: number;
  /** Real-world base diameter in cm */
  diameterCm: number;
  /** Active directional light angle (-45..45 deg) */
  lightAngleDeg: number;
  /** Active camera tilt angle (0..22 deg) */
  tiltDeg: number;
  /** Detected ground-plane telemetry */
  groundPlane: GroundPlaneEstimate;
  /** Show perspective surface detection mesh & lock reticle */
  showSurfaceGrid: boolean;
  /** Lift bottle proxy off the plane while user drags it */
  isDragging: boolean;
  /** Incremented whenever a fresh surface lock or drop occurs to trigger reticle pulse */
  lockPulseKey: number;
  /** Optional ref to expose the WebGL canvas for AR photo snapshots */
  canvasRef?: React.RefObject<HTMLCanvasElement | null>;
  /** Notify parent if WebGL succeeded or fell back */
  onWebGlStateChange?: (ready: boolean) => void;
}

function createContactAoTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.08,
      size / 2,
      size / 2,
      size * 0.5
    );
    grad.addColorStop(0, 'rgba(2, 8, 18, 0.72)');
    grad.addColorStop(0.55, 'rgba(2, 8, 18, 0.34)');
    grad.addColorStop(0.84, 'rgba(2, 8, 18, 0.08)');
    grad.addColorStop(1, 'rgba(2, 8, 18, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createVesselCasterGeometry(
  archetype: ShadowVesselArchetype,
  heightCm: number,
  diameterCm: number
): THREE.BufferGeometry {
  // Normalize physical cm into Three.js world units (~2.2 units tall for 25cm flask)
  const h = Math.max(1.2, Math.min(3.4, (heightCm / 25) * 2.2));
  const r = Math.max(0.24, Math.min(0.68, (diameterCm / 7.8) * 0.38));

  const points: THREE.Vector2[] = [];
  if (archetype === 'tumbler') {
    points.push(
      new THREE.Vector2(0.01, 0),
      new THREE.Vector2(r * 0.8, 0),
      new THREE.Vector2(r * 0.88, h * 0.35),
      new THREE.Vector2(r * 1.12, h * 0.88),
      new THREE.Vector2(r * 1.14, h * 0.96),
      new THREE.Vector2(r * 0.25, h * 0.96),
      new THREE.Vector2(r * 0.14, h * 1.18),
      new THREE.Vector2(0.01, h * 1.18)
    );
  } else if (archetype === 'carafe') {
    points.push(
      new THREE.Vector2(0.01, 0),
      new THREE.Vector2(r * 1.1, 0),
      new THREE.Vector2(r * 1.24, h * 0.36),
      new THREE.Vector2(r * 0.72, h * 0.7),
      new THREE.Vector2(r * 0.78, h * 0.9),
      new THREE.Vector2(r * 0.56, h),
      new THREE.Vector2(0.01, h)
    );
  } else {
    // Flask & UV bottle silhouette with tapered shoulder & cap
    points.push(
      new THREE.Vector2(0.01, 0),
      new THREE.Vector2(r * 0.95, 0),
      new THREE.Vector2(r, h * 0.08),
      new THREE.Vector2(r, h * 0.72),
      new THREE.Vector2(r * 0.68, h * 0.84),
      new THREE.Vector2(r * 0.64, h * 0.9),
      new THREE.Vector2(r * 0.68, h),
      new THREE.Vector2(0.01, h)
    );
  }
  return new THREE.LatheGeometry(points, 24);
}

/**
 * Real-time Three.js WebGL Ground-Plane Shadow Catcher.
 * Uses a transparent THREE.ShadowMaterial plane aligned to the detected physical
 * desk pitch/roll, raycasting the placed bottle's screen coordinates directly onto
 * the 3D ground plane so real soft silhouette shadows, ambient occlusion, and
 * surface-lock reticles stay pixel-locked to the user's tabletop in real time.
 */
export function ARShadowCatcherCanvas({
  posX,
  posY,
  visualScale,
  archetype,
  heightCm,
  diameterCm,
  lightAngleDeg,
  tiltDeg,
  groundPlane,
  showSurfaceGrid,
  isDragging,
  lockPulseKey,
  canvasRef,
  onWebGlStateChange,
}: ARShadowCatcherCanvasProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const localCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [webglReady, setWebglReady] = useState(true);

  const latestPropsRef = useRef({
    posX,
    posY,
    visualScale,
    archetype,
    heightCm,
    diameterCm,
    lightAngleDeg,
    tiltDeg,
    groundPlane,
    showSurfaceGrid,
    isDragging,
  });
  latestPropsRef.current = {
    posX,
    posY,
    visualScale,
    archetype,
    heightCm,
    diameterCm,
    lightAngleDeg,
    tiltDeg,
    groundPlane,
    showSurfaceGrid,
    isDragging,
  };

  const pulseStartRef = useRef<number>(performance.now());
  useEffect(() => {
    pulseStartRef.current = performance.now();
  }, [lockPulseKey]);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = localCanvasRef.current;
    if (!host || !canvas) return;

    if (canvasRef && 'current' in canvasRef) {
      (canvasRef as React.MutableRefObject<HTMLCanvasElement | null>).current = canvas;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true,
      });
    } catch {
      setWebglReady(false);
      onWebGlStateChange?.(false);
      return;
    }

    setWebglReady(true);
    onWebGlStateChange?.(true);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 60);

    // Shadow-casting Directional Light driven by live room light & manual angle
    const dirLight = new THREE.DirectionalLight(0xffffff, 1.35);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.width = 512;
    dirLight.shadow.mapSize.height = 512;
    dirLight.shadow.camera.near = 0.5;
    dirLight.shadow.camera.far = 28;
    dirLight.shadow.camera.left = -4.5;
    dirLight.shadow.camera.right = 4.5;
    dirLight.shadow.camera.top = 4.5;
    dirLight.shadow.camera.bottom = -4.5;
    dirLight.shadow.bias = -0.0006;
    dirLight.shadow.radius = 4.2;
    scene.add(dirLight);
    scene.add(dirLight.target);

    // Ground-plane group rotated subtly by detected surface roll
    const planeGroup = new THREE.Group();
    scene.add(planeGroup);

    // 1. Real Three.js Shadow Catcher Plane (ShadowMaterial renders ONLY shadows on alpha=0!)
    const shadowMaterial = new THREE.ShadowMaterial({
      color: new THREE.Color(0x071422),
      opacity: 0.46,
    });
    const shadowPlaneGeo = new THREE.PlaneGeometry(36, 36);
    const shadowPlane = new THREE.Mesh(shadowPlaneGeo, shadowMaterial);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.receiveShadow = true;
    planeGroup.add(shadowPlane);

    // 2. Anchor Sub-Group positioned dynamically at the raycasted ground point
    const anchorGroup = new THREE.Group();
    planeGroup.add(anchorGroup);

    // Soft contact Ambient Occlusion disc right beneath bottle base
    const aoTexture = createContactAoTexture();
    const aoMat = new THREE.MeshBasicMaterial({
      map: aoTexture,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    const aoGeo = new THREE.PlaneGeometry(1.18, 1.18);
    const aoMesh = new THREE.Mesh(aoGeo, aoMat);
    aoMesh.rotation.x = -Math.PI / 2;
    aoMesh.position.y = 0.004;
    anchorGroup.add(aoMesh);

    // 3. Invisible 3D Vessel Proxy that casts a physically accurate silhouette shadow
    const casterMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
    });
    let currentArchKey = '';
    let casterGeo = createVesselCasterGeometry(
      latestPropsRef.current.archetype,
      latestPropsRef.current.heightCm,
      latestPropsRef.current.diameterCm
    );
    const casterMesh = new THREE.Mesh(casterGeo, casterMat);
    casterMesh.castShadow = true;
    casterMesh.receiveShadow = false;
    anchorGroup.add(casterMesh);

    // 4. Detected Ground-Plane Perspective Grid & Lock-On Reticle
    const gridGroup = new THREE.Group();
    anchorGroup.add(gridGroup);

    const gridHelper = new THREE.GridHelper(3.8, 12, 0x38bdf8, 0x7dd3fc);
    const gridMats = Array.isArray(gridHelper.material)
      ? gridHelper.material
      : [gridHelper.material];
    gridMats.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.24;
      m.depthWrite = false;
    });
    gridHelper.position.y = 0.006;
    gridGroup.add(gridHelper);

    const ringGeo = new THREE.RingGeometry(0.56, 0.61, 48);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const reticleRing = new THREE.Mesh(ringGeo, ringMat);
    reticleRing.rotation.x = -Math.PI / 2;
    reticleRing.position.y = 0.009;
    gridGroup.add(reticleRing);

    const pulseGeo = new THREE.RingGeometry(0.6, 0.66, 48);
    const pulseMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const pulseRing = new THREE.Mesh(pulseGeo, pulseMat);
    pulseRing.rotation.x = -Math.PI / 2;
    pulseRing.position.y = 0.011;
    gridGroup.add(pulseRing);

    const raycaster = new THREE.Raycaster();
    const groundMathPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hitPoint = new THREE.Vector3();
    const ndcVec = new THREE.Vector2();

    const resize = () => {
      const rect = host.getBoundingClientRect();
      const w = Math.max(2, Math.round(rect.width));
      const h = Math.max(2, Math.round(rect.height));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    resizeObserver?.observe(host);

    let smoothedLift = 0;
    let rafId = 0;
    let disposed = false;

    const renderLoop = (now: number) => {
      if (disposed) return;
      rafId = window.requestAnimationFrame(renderLoop);

      const p = latestPropsRef.current;

      // Rebuild caster proxy if product silhouette changed
      const archKey = `${p.archetype}:${p.heightCm.toFixed(1)}:${p.diameterCm.toFixed(1)}`;
      if (archKey !== currentArchKey) {
        currentArchKey = archKey;
        const nextGeo = createVesselCasterGeometry(
          p.archetype,
          p.heightCm,
          p.diameterCm
        );
        casterMesh.geometry = nextGeo;
        casterGeo.dispose();
        casterGeo = nextGeo;
      }

      // Align camera pitch to the detected ground plane + user tilt calibration
      const combinedPitchDeg = Math.max(
        10,
        Math.min(34, p.groundPlane.surfacePitchDeg * 0.65 + p.tiltDeg * 0.55)
      );
      const pitchRad = THREE.MathUtils.degToRad(combinedPitchDeg);
      const camDist = 7.4;
      camera.position.set(
        0,
        Math.sin(pitchRad) * camDist,
        Math.cos(pitchRad) * camDist
      );
      camera.lookAt(0, 0, 0);
      camera.rotation.z = THREE.MathUtils.degToRad(-p.groundPlane.surfaceRollDeg * 0.6);
      camera.updateMatrixWorld();

      // Raycast exact bottle anchor pixel (posX%, posY%) onto the 3D ground plane y=0
      ndcVec.set((p.posX / 100) * 2 - 1, -((p.posY / 100) * 2 - 1));
      raycaster.setFromCamera(ndcVec, camera);
      const hit = raycaster.ray.intersectPlane(groundMathPlane, hitPoint);
      if (hit) {
        hitPoint.x = THREE.MathUtils.clamp(hitPoint.x, -4.5, 4.5);
        hitPoint.z = THREE.MathUtils.clamp(hitPoint.z, -5.5, 3.8);
        anchorGroup.position.set(hitPoint.x, 0, hitPoint.z);
      }

      // Scale caster & AO footprint proportionally to the bottle's visual scale
      const worldScale = Math.max(0.5, Math.min(1.8, p.visualScale));
      casterMesh.scale.setScalar(worldScale);

      // Smooth mid-air lift while dragging so cast shadow separates & softens realistically
      const targetLift = p.isDragging ? 0.34 : 0;
      smoothedLift += (targetLift - smoothedLift) * 0.22;
      casterMesh.position.y = smoothedLift;

      const aoScale = worldScale * (1 + smoothedLift * 0.55);
      aoMesh.scale.set(aoScale, aoScale, 1);
      aoMat.opacity = Math.max(0.24, (0.76 - smoothedLift * 1.1) * (p.groundPlane.shadowOpacity / 0.45));

      // Tint ShadowMaterial subtly using the real physical surface RGB under the bottle
      const [sr, sg, sb] = p.groundPlane.surfaceRgb;
      shadowMaterial.color.setRGB(
        (sr / 255) * 0.14,
        (sg / 255) * 0.14,
        (sb / 255) * 0.18
      );
      shadowMaterial.opacity = Math.max(
        0.22,
        p.groundPlane.shadowOpacity * (1 - smoothedLift * 0.48)
      );

      // Position directional shadow-casting light relative to the placed bottle
      const azRad = THREE.MathUtils.degToRad(p.lightAngleDeg);
      const elRad = THREE.MathUtils.degToRad(p.groundPlane.lightElevationDeg);
      const lightDist = 7.5;
      const horiz = Math.cos(elRad) * lightDist;
      dirLight.position.set(
        anchorGroup.position.x + Math.sin(azRad) * horiz,
        Math.sin(elRad) * lightDist,
        anchorGroup.position.z + Math.cos(azRad) * horiz * 0.65
      );
      dirLight.target.position.copy(anchorGroup.position);
      dirLight.target.updateMatrixWorld();

      // Update perspective ground-plane mesh grid & lock-on pulse ring
      gridGroup.visible = p.showSurfaceGrid;
      if (p.showSurfaceGrid) {
        const ringColor = p.groundPlane.locked ? 0x34d399 : 0x38bdf8;
        ringMat.color.setHex(ringColor);
        reticleRing.scale.setScalar(worldScale * (p.isDragging ? 1.08 : 1));

        const elapsedSec = (now - pulseStartRef.current) / 1000;
        if (elapsedSec >= 0 && elapsedSec < 1.15) {
          const t = elapsedSec / 1.15;
          pulseRing.visible = true;
          pulseRing.scale.setScalar(worldScale * (1 + t * 1.65));
          pulseMat.opacity = (1 - t) * 0.68;
          pulseMat.color.setHex(ringColor);
        } else {
          pulseRing.visible = false;
        }
      }

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(renderLoop);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      if (canvasRef && 'current' in canvasRef && canvasRef.current === canvas) {
        (canvasRef as React.MutableRefObject<HTMLCanvasElement | null>).current = null;
      }
      shadowPlaneGeo.dispose();
      shadowMaterial.dispose();
      aoGeo.dispose();
      aoMat.dispose();
      aoTexture.dispose();
      casterGeo.dispose();
      casterMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      pulseGeo.dispose();
      pulseMat.dispose();
      gridHelper.geometry.dispose();
      gridMats.forEach((m) => m.dispose());
      renderer.dispose();
    };
  }, [canvasRef, onWebGlStateChange]);

  if (!webglReady) return null;

  return (
    <div
      ref={hostRef}
      className="ar-shadow-catcher-layer"
      data-testid="ar-shadow-catcher-layer"
      aria-hidden="true"
    >
      <canvas ref={localCanvasRef} className="ar-shadow-catcher-canvas" />
    </div>
  );
}
