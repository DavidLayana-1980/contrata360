interface Contrata360MarkProps {
  className?: string;
}

/**
 * Isotipo geométrico propio de Contrata 360:
 * - Fondo azul oscuro institucional (#071936).
 * - Tres flechas circulares continuas en proporción exacta 2:1:1 (162° amarillo, 81° azul, 81° rojo)
 *   con separaciones uniformes de 12° para trazabilidad 360° del ciclo de contratación pública.
 * - Contorno lineal blanco (sin relleno) de la silueta continental de Ecuador en el núcleo.
 */
export function Contrata360Mark({ className = 'h-8 w-8' }: Contrata360MarkProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      {/* Fondo azul oscuro institucional */}
      <rect
        x="0.75"
        y="0.75"
        width="62.5"
        height="62.5"
        rx="13.25"
        fill="#071936"
        stroke="#154692"
        strokeOpacity="0.45"
        strokeWidth="1.5"
      />

      {/* Flecha circular amarilla (#E5A800) — 50 % del anillo activo (162°, arco superior 189°→351°) */}
      <path
        d="M 7.9 28.18 A 24.4 24.4 0 0 1 54.11 21.69 L 55.93 20.84 L 53.93 28.53 L 48.31 24.39 L 50.13 23.55 A 20 20 0 0 0 12.25 28.87 Z"
        fill="#E5A800"
      />

      {/* Flecha circular azul (#154692) — 25 % del anillo activo (81°, cuadrante inferior derecho 3°→84°) */}
      <path
        d="M 56.37 33.28 A 24.4 24.4 0 0 1 41.14 54.62 L 41.89 56.48 L 34.32 54.08 L 38.74 48.69 L 39.49 50.54 A 20 20 0 0 0 51.97 33.05 Z"
        fill="#154692"
      />

      {/* Flecha circular roja (#CE1126) — 25 % del anillo activo (81°, cuadrante inferior izquierdo 96°→177°, longitud idéntica a la azul) */}
      <path
        d="M 29.45 56.27 A 24.4 24.4 0 0 1 8.93 39.94 L 7.04 40.59 L 9.83 33.16 L 14.98 37.86 L 13.09 38.51 A 20 20 0 0 0 29.91 51.89 Z"
        fill="#CE1126"
      />

      {/* Silueta de Ecuador: únicamente contorno lineal blanco sin relleno */}
      <path
        d="M 27.9 18.7 L 32 19.5 L 36 21.5 L 43 24 L 44 26.1 L 41.6 29.9 L 38.5 33.3 L 35 36.9 L 33.3 41.1 L 30.1 44.7 L 26.9 45.3 L 24.9 42.5 L 25.9 39.3 L 24.1 37.3 L 20.4 35.9 L 21.3 32.7 L 19.9 29.5 L 22.1 25.7 L 24.4 22.3 Z"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}