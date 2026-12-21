import { useId } from "react";

export const BAND_COLORS: Record<string, string> = {
  "10000": "#182E58",
  "5000": "#3E5995",
  "2500": "#7995C9",
  "1250": "#BFCFE9",
  "0": "#E9F1F0",
};

export function bandLiquidColor(value: bigint | null, unit: string): string | null {
  if (value === null) return null;
  if (unit.trim().toLowerCase() === "bps") {
    const exact = BAND_COLORS[value.toString()];
    if (exact) return exact;
  }
  return "#8fa3a0";
}

export function OysterMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 36 28" width="36" height="28" aria-hidden="true" focusable="false">
      <path
        d="M18 26 V16 M18 16 C12 16 5 13 3 8 C8 4 14 4 18 7 C22 4 28 4 33 8 C31 13 24 16 18 16 Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M18 16 L8 7 M18 16 L12 5.5 M18 16 L16 5 M18 16 L20 5 M18 16 L24 5.5 M18 16 L28 7 M18 16 L5 10.5 M18 16 L31 10.5 M18 22 L13 26 M18 22 L23 26"
        fill="none"
        stroke="currentColor"
        strokeWidth="0.9"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function JarSpecimen({
  shortId,
  liquidColor,
  missing = false,
}: {
  shortId: string;
  liquidColor: string | null;
  missing?: boolean;
}) {
  const uid = useId().replace(/:/g, "");
  const glassId = `glass-${uid}`;
  const shadowId = `shadow-${uid}`;

  return (
    <svg className="jar-svg" viewBox="0 0 90 140" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={glassId}>
          <stop stopColor="#f8ffff" stopOpacity=".54" />
          <stop offset=".08" stopColor="#f8ffff" stopOpacity=".06" />
          <stop offset=".21" stopColor="#f8ffff" stopOpacity=".24" />
          <stop offset=".65" stopColor="#fff" stopOpacity=".03" />
          <stop offset=".89" stopColor="#13202a" stopOpacity=".24" />
          <stop offset="1" stopColor="#fff" stopOpacity=".46" />
        </linearGradient>
        <radialGradient id={shadowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#020f0e" stopOpacity="0.58" />
          <stop offset="70%" stopColor="#020f0e" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#020f0e" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="45" cy="134" rx="42" ry="5.5" fill={`url(#${shadowId})`} />
      <path
        d="M15 22 V29 Q5 34 5 44 V119 Q5 131 15 131 H75 Q85 131 85 119 V44 Q85 34 75 29 V22Z"
        stroke="#c7dacc"
        fill="#b1ceca"
        strokeWidth="1.25"
        strokeDasharray={missing ? "4 3" : undefined}
        opacity={missing ? 0.34 : 0.64}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {!missing && liquidColor && (
        <>
          <path d="M10 55Q45 61 80 55V118Q80 125 73 125H17Q10 125 10 118Z" fill={liquidColor} />
          <ellipse cx="45" cy="55" rx="35" ry="3.8" fill={liquidColor} stroke="#dfede8" opacity="0.92" />
        </>
      )}
      <rect x="6" y="35" width="78" height="94" rx="10" fill={`url(#${glassId})`} opacity={missing ? 0.5 : 1} />
      <path
        d="M15 22 V29 Q5 34 5 44 V119 Q5 131 15 131 H75 Q85 131 85 119 V44 Q85 34 75 29 V22 M11 52v60 Q11 125 18 125 M16 40v52 M78 66v46 M82 46v22 M23 128h43"
        stroke="#edf7ef"
        fill="none"
        strokeWidth="1.5"
        opacity={missing ? 0.45 : 0.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="12" y="9" width="66" height="15" rx="3" fill="#afad91" stroke="#e3dbbf" />
      <ellipse cx="45" cy="9" rx="32" ry="2.1" fill="#e1d7b6" />
      <path
        d="M15 12v8M18.1 12v8M21.2 12v8M24.3 12v8M27.4 12v8M30.5 12v8M33.6 12v8M36.7 12v8M39.8 12v8M42.9 12v8M46 12v8M49.1 12v8M52.2 12v8M55.3 12v8M58.4 12v8M61.5 12v8M64.6 12v8M67.7 12v8M70.8 12v8M73.9 12v8"
        stroke="#3c524d"
        fill="none"
        strokeWidth="1.3"
        opacity="0.67"
        strokeLinecap="round"
      />
      <path d="M14 26h62" stroke="#f5f2d5" fill="none" strokeWidth="1" strokeLinecap="round" />
      <path d="M15 29h60" stroke="#29413e" fill="none" strokeWidth="1" strokeLinecap="round" />
      <rect x="24" y="75" width="42" height="26" rx="2" fill="#fffaf0" opacity="0.96" />
      <text
        x="45"
        y="93"
        textAnchor="middle"
        fill="#102e29"
        fontFamily="ui-monospace, Consolas, monospace"
        fontSize="14"
        fontWeight="700"
      >
        {shortId}
      </text>
    </svg>
  );
}
