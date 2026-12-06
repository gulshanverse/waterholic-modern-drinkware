import { useId } from 'react';
import type { Product, ProductFinish } from '../data/products';

interface ARVirtualBottleOverlayProps {
  product: Product;
  finish: ProductFinish;
  heightCm: number;
  diameterCm: number;
  lightAngleDeg: number;
  tiltDeg: number;
  showDimensions: boolean;
  showSurfaceGrid: boolean;
  isDragging: boolean;
  engravingText?: string;
  engravingFont?: 'sans' | 'serif' | 'mono';
  engravingOrientation?: 'vertical' | 'horizontal';
  showBoot?: boolean;
  bootHex?: string;
  /** When true, Three.js WebGL Shadow Catcher renders real cast shadows & surface plane */
  useWebGlShadowCatcher?: boolean;
  /** Detected physical desk roll angle in degrees for subtle perspective alignment */
  surfaceRollDeg?: number;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function adjustHexLuminance(hex: string, factor: number): string {
  const cleaned = hex.replace('#', '').trim();
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((c) => c + c)
          .join('')
      : cleaned;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return '#38bdf8';
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;

  if (factor >= 0) {
    const nr = clampByte(r + (255 - r) * factor);
    const ng = clampByte(g + (255 - g) * factor);
    const nb = clampByte(b + (255 - b) * factor);
    return `rgb(${nr}, ${ng}, ${nb})`;
  }
  const scale = 1 + factor;
  return `rgb(${clampByte(r * scale)}, ${clampByte(g * scale)}, ${clampByte(b * scale)})`;
}

export function getVesselArchetype(
  product: Product
): 'tumbler' | 'carafe' | 'uv-bottle' | 'flask' {
  const corpus = `${product.category} ${product.variety} ${product.name}`.toLowerCase();
  if (product.category === 'tumblers' || /tumbler|mug|cup/.test(corpus)) {
    return 'tumbler';
  }
  if (product.category === 'carafes' || /carafe|pitcher|decanter|dispenser/.test(corpus)) {
    return 'carafe';
  }
  if (product.category === 'filters' || /uv|smart|puri|filter/.test(corpus)) {
    return 'uv-bottle';
  }
  return 'flask';
}

export function ARVirtualBottleOverlay({
  product,
  finish,
  heightCm,
  diameterCm,
  lightAngleDeg,
  tiltDeg,
  showDimensions,
  showSurfaceGrid,
  isDragging,
  engravingText,
  engravingFont = 'serif',
  engravingOrientation = 'vertical',
  showBoot = false,
  bootHex,
  useWebGlShadowCatcher = false,
  surfaceRollDeg = 0,
}: ARVirtualBottleOverlayProps) {
  const uid = useId().replace(/:/g, '');
  const archetype = getVesselArchetype(product);
  const isGlass =
    Boolean(finish.isTransparent) ||
    /glass|borosilicate|crystal/i.test(`${product.material} ${product.name}`);
  const hasTumblerHandle =
    archetype === 'tumbler' &&
    /handle|quench|40|travel|commut|cruiser|mug/i.test(
      `${product.name} ${product.variety} ${product.description}`
    );

  const baseHex = finish.isTransparent ? '#cde9f8' : finish.hex;
  const bodyHighlight = adjustHexLuminance(baseHex, isGlass ? 0.65 : 0.42);
  const bodyMid = baseHex;
  const bodyShade = adjustHexLuminance(baseHex, -0.34);
  const bodyDeep = adjustHexLuminance(baseHex, -0.56);

  // Shift specular highlight & desk shadow dynamically based on room lighting angle
  const normLight = Math.max(-1, Math.min(1, lightAngleDeg / 45));
  const specStop = Math.round(32 + normLight * 18); // 14%..50%
  const shadowOffsetX = Math.round(-normLight * 24);
  const shadowScaleX = 1 + Math.abs(normLight) * 0.16;

  // Determine vertical label contrast
  const cleanHex = baseHex.replace('#', '');
  const hexInt = parseInt(
    cleanHex.length === 3
      ? cleanHex
          .split('')
          .map((c) => c + c)
          .join('')
      : cleanHex,
    16
  );
  const r = Number.isNaN(hexInt) ? 120 : (hexInt >> 16) & 255;
  const g = Number.isNaN(hexInt) ? 160 : (hexInt >> 8) & 255;
  const b = Number.isNaN(hexInt) ? 200 : hexInt & 255;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const engravingColor =
    isGlass || luminance > 0.62
      ? 'rgba(10, 34, 57, 0.52)'
      : 'rgba(240, 249, 255, 0.78)';
  const laserHighlightColor =
    isGlass || luminance > 0.62
      ? 'rgba(10, 34, 57, 0.84)'
      : 'rgba(248, 250, 252, 0.94)';

  const cleanEngraving = (engravingText ?? '').trim().slice(0, 12).toUpperCase();
  const engravingFontFamily =
    engravingFont === 'serif'
      ? 'Georgia, "Times New Roman", serif'
      : engravingFont === 'mono'
        ? '"IBM Plex Mono", ui-monospace, monospace'
        : '"Plus Jakarta Sans", "IBM Plex Sans", sans-serif';
  const resolvedBootBase = bootHex || adjustHexLuminance(baseHex, -0.45);
  const bootHighlight = adjustHexLuminance(resolvedBootBase, 0.25);
  const bootDeep = adjustHexLuminance(resolvedBootBase, -0.35);

  return (
    <div
      className={`ar-virtual-vessel${isDragging ? ' is-dragging' : ''}`}
      style={{
        transform: `perspective(680px) rotateX(${tiltDeg}deg) rotateZ(${(
          surfaceRollDeg * 0.45
        ).toFixed(2)}deg)`,
      }}
    >
      {/* Perspective Desk Surface Anchor Plane (fallback when WebGL Shadow Catcher is off) */}
      {showSurfaceGrid && !useWebGlShadowCatcher && (
        <div className="ar-desk-plane-ring" aria-hidden="true">
          <span className="ar-desk-plane-outer" />
          <span className="ar-desk-plane-inner" />
          <span className="ar-desk-plane-cross-h" />
          <span className="ar-desk-plane-cross-v" />
        </div>
      )}

      {/* Dynamic Ambient Occlusion + Directional Desk Contact Shadow (fallback when WebGL is off) */}
      {!useWebGlShadowCatcher && (
        <>
          <div
            className="ar-vessel-shadow-cast"
            aria-hidden="true"
            style={{
              transform: `translate3d(${shadowOffsetX}px, 0, 0) scaleX(${shadowScaleX.toFixed(2)})`,
            }}
          />
          <div className="ar-vessel-shadow-contact" aria-hidden="true" />
        </>
      )}

      {/* Photorealistic Shaded Virtual Vessel Silhouette */}
      <svg
        viewBox="0 0 180 340"
        className="ar-vessel-svg"
        role="img"
        aria-label={`Virtual ${product.name} in ${finish.name}`}
      >
        <defs>
          <linearGradient id={`body-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor={bodyDeep} stopOpacity={isGlass ? 0.56 : 1} />
            <stop offset="14%" stopColor={bodyShade} stopOpacity={isGlass ? 0.42 : 1} />
            <stop
              offset={`${Math.max(18, specStop - 8)}%`}
              stopColor={bodyMid}
              stopOpacity={isGlass ? 0.34 : 1}
            />
            <stop
              offset={`${specStop}%`}
              stopColor={bodyHighlight}
              stopOpacity={isGlass ? 0.72 : 1}
            />
            <stop
              offset={`${Math.min(82, specStop + 14)}%`}
              stopColor={bodyMid}
              stopOpacity={isGlass ? 0.36 : 1}
            />
            <stop offset="86%" stopColor={bodyShade} stopOpacity={isGlass ? 0.46 : 1} />
            <stop offset="100%" stopColor={bodyDeep} stopOpacity={isGlass ? 0.62 : 1} />
          </linearGradient>

          <linearGradient id={`metal-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#64748b" />
            <stop offset="22%" stopColor="#cbd5e1" />
            <stop offset="38%" stopColor="#f8fafc" />
            <stop offset="65%" stopColor="#94a3b8" />
            <stop offset="88%" stopColor="#e2e8f0" />
            <stop offset="100%" stopColor="#475569" />
          </linearGradient>

          <linearGradient id={`cap-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#0f172a" />
            <stop offset="28%" stopColor="#334155" />
            <stop offset="44%" stopColor="#475569" />
            <stop offset="76%" stopColor="#1e293b" />
            <stop offset="100%" stopColor="#090f1a" />
          </linearGradient>

          <linearGradient id={`gloss-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
            <stop offset="45%" stopColor="#ffffff" stopOpacity={isGlass ? 0.64 : 0.34} />
            <stop offset="55%" stopColor="#ffffff" stopOpacity={isGlass ? 0.35 : 0.14} />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>

          <linearGradient id={`water-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#7dd3fc" stopOpacity="0.46" />
            <stop offset="100%" stopColor="#0284c7" stopOpacity="0.58" />
          </linearGradient>

          <linearGradient id={`boot-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor={bootDeep} />
            <stop offset="30%" stopColor={bootHighlight} />
            <stop offset="68%" stopColor={resolvedBootBase} />
            <stop offset="100%" stopColor={bootDeep} />
          </linearGradient>
        </defs>

        {archetype === 'tumbler' && (
          <g>
            {/* Reusable angled sip straw */}
            <path
              d="M96 18 L108 18 L99 88 L89 88 Z"
              fill="rgba(226, 241, 251, 0.85)"
              stroke="rgba(148, 163, 184, 0.7)"
              strokeWidth="1.2"
            />
            {/* Ergonomic D-handle if applicable */}
            {hasTumblerHandle && (
              <path
                d="M132 114 C158 114 162 126 162 158 C162 190 156 202 128 202"
                fill="none"
                stroke={`url(#body-${uid})`}
                strokeWidth="12"
                strokeLinecap="round"
              />
            )}
            {/* Splash-resistant smoked lid */}
            <path
              d="M44 74 C44 68 50 64 58 64 L122 64 C130 64 136 68 136 74 L136 86 L44 86 Z"
              fill={`url(#cap-${uid})`}
            />
            {/* Brushed steel upper rim */}
            <rect x="44" y="84" width="92" height="10" rx="2" fill={`url(#metal-${uid})`} />
            {/* Tapered cup-holder tumbler body */}
            <path
              d="M44 94 L136 94 L129 214 L123 298 C122 310 112 318 90 318 C68 318 58 310 57 298 L51 214 Z"
              fill={`url(#body-${uid})`}
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="1.2"
            />
            {/* Vertical specular reflection */}
            <path
              d={`M${Math.round(54 + normLight * 14)} 96 L${Math.round(68 + normLight * 14)} 96 L${Math.round(74 + normLight * 12)} 310 L${Math.round(62 + normLight * 12)} 310 Z`}
              fill={`url(#gloss-${uid})`}
            />
          </g>
        )}

        {archetype === 'carafe' && (
          <g>
            {/* Bamboo / steel stopper */}
            <rect x="68" y="34" width="44" height="22" rx="6" fill={`url(#metal-${uid})`} />
            {/* Sculpted carafe neck and flared glass base */}
            <path
              d="M64 56 L116 56 L110 112 C110 128 138 158 140 218 L138 296 C137 311 122 318 90 318 C58 318 43 311 42 296 L40 218 C42 158 70 128 70 112 Z"
              fill={`url(#body-${uid})`}
              stroke="rgba(255,255,255,0.34)"
              strokeWidth="1.4"
            />
            {isGlass && (
              <path
                d="M46 218 C68 212 112 224 134 218 L133 295 C132 308 118 313 90 313 C62 313 48 308 47 295 Z"
                fill={`url(#water-${uid})`}
              />
            )}
            <rect
              x={Math.round(56 + normLight * 12)}
              y="128"
              width="14"
              height="176"
              rx="7"
              fill={`url(#gloss-${uid})`}
            />
          </g>
        )}

        {(archetype === 'flask' || archetype === 'uv-bottle') && (
          <g>
            {/* Matte carry-loop handle */}
            <path
              d="M72 34 C72 18 108 18 108 34"
              fill="none"
              stroke="#1e293b"
              strokeWidth="6.5"
              strokeLinecap="round"
            />
            {/* Insulated chug / smart UV cap */}
            <rect
              x="64"
              y="32"
              width="52"
              height="32"
              rx="8"
              fill={`url(#cap-${uid})`}
            />
            {/* UV-C luminous purifier ring */}
            {archetype === 'uv-bottle' && (
              <rect
                x="63"
                y="56"
                width="54"
                height="4.5"
                rx="2"
                fill="#38bdf8"
              />
            )}
            {/* Brushed stainless neck collar */}
            <rect
              x="66"
              y="64"
              width="48"
              height="12"
              rx="2"
              fill={`url(#metal-${uid})`}
            />
            {/* Iconic Waterholic double-wall cylinder silhouette */}
            <path
              d="M66 76 C56 88 46 102 46 122 L46 296 C46 310 58 318 90 318 C122 318 134 310 134 296 L134 122 C134 102 124 88 114 76 Z"
              fill={`url(#body-${uid})`}
              stroke="rgba(255,255,255,0.24)"
              strokeWidth="1.2"
            />
            {/* Translucent water shimmer if glass */}
            {isGlass && (
              <path
                d="M50 162 C72 156 108 168 130 162 L130 295 C130 307 118 313 90 313 C62 313 50 307 50 295 Z"
                fill={`url(#water-${uid})`}
              />
            )}
            {/* Crisp vertical specular cylinder sheen */}
            <rect
              x={Math.round(62 + normLight * 16)}
              y="104"
              width="16"
              height="204"
              rx="8"
              fill={`url(#gloss-${uid})`}
            />
            {/* Optional Acoustic Silicone Base Boot */}
            {showBoot && (
              <path
                d="M44 268 C58 273 122 273 136 268 L136 297 C136 312 123 320 90 320 C57 320 44 312 44 297 Z"
                fill={`url(#boot-${uid})`}
                stroke="rgba(255,255,255,0.16)"
                strokeWidth="1"
              />
            )}
            {/* Subtle bottom chamfer rim */}
            <ellipse
              cx="90"
              cy="308"
              rx="41"
              ry="5"
              fill="rgba(255,255,255,0.12)"
            />
          </g>
        )}

        {/* Custom Bespoke Laser Engraving + Waterholic Crest */}
        {cleanEngraving ? (
          <g>
            {engravingOrientation === 'horizontal' ? (
              <>
                <line
                  x1="62"
                  y1="172"
                  x2="118"
                  y2="172"
                  stroke={engravingColor}
                  strokeWidth="0.7"
                  strokeOpacity="0.65"
                />
                <text
                  x="90"
                  y="190"
                  textAnchor="middle"
                  fill={laserHighlightColor}
                  fontSize={cleanEngraving.length > 8 ? '10.5' : '12.5'}
                  fontWeight="700"
                  letterSpacing={cleanEngraving.length > 8 ? '1.6' : '2.4'}
                  fontFamily={engravingFontFamily}
                >
                  {cleanEngraving}
                </text>
                <line
                  x1="62"
                  y1="199"
                  x2="118"
                  y2="199"
                  stroke={engravingColor}
                  strokeWidth="0.7"
                  strokeOpacity="0.65"
                />
              </>
            ) : (
              <text
                x="90"
                y="188"
                textAnchor="middle"
                fill={laserHighlightColor}
                fontSize={cleanEngraving.length > 8 ? '10.5' : '12.5'}
                fontWeight="700"
                letterSpacing={cleanEngraving.length > 8 ? '2.2' : '3.2'}
                fontFamily={engravingFontFamily}
                transform="rotate(-90 90 188)"
              >
                {cleanEngraving}
              </text>
            )}
            <text
              x="90"
              y={showBoot ? '254' : '282'}
              textAnchor="middle"
              fill={engravingColor}
              fontSize="6.8"
              fontWeight="700"
              letterSpacing="2.4"
              fontFamily="Plus Jakarta Sans, IBM Plex Sans, sans-serif"
            >
              WATERHOLIC
            </text>
          </g>
        ) : (
          <text
            x="90"
            y="214"
            textAnchor="middle"
            fill={engravingColor}
            fontSize="10"
            fontWeight="700"
            letterSpacing="3.4"
            fontFamily="Plus Jakarta Sans, IBM Plex Sans, sans-serif"
            transform="rotate(-90 90 214)"
          >
            WATERHOLIC
          </text>
        )}
      </svg>

      {/* Optional Live Real-World Dimension Calipers */}
      {showDimensions && (
        <>
          <div className="ar-vessel-caliper-h tabular-nums" aria-hidden="true">
            <span className="ar-caliper-line-v" />
            <span className="ar-caliper-label">{heightCm.toFixed(1)} cm</span>
          </div>
          <div className="ar-vessel-caliper-w tabular-nums" aria-hidden="true">
            <span className="ar-caliper-line-h" />
            <span className="ar-caliper-label">Ø {diameterCm.toFixed(1)} cm</span>
          </div>
        </>
      )}
    </div>
  );
}
