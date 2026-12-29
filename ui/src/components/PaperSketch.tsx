import { useId } from "react";

/** A small print in the page's own inks. The hatching stays crisp at every zoom level. */
export function PaperSketch() {
  const hatch = useId();
  const shade = `url(#${hatch})`;
  const page = "M19 83 96 24 207 45 130 110Z";
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 268 138"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <defs>
        <pattern id={hatch} width="3" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
          <path d="M1 -1V5" strokeWidth="1" />
        </pattern>
      </defs>
      <path d="M5 96 104 40 218 61 143 128Z" fill={shade} stroke="none" />
      <g fill="var(--paper-raised)">
        <path d={page} transform="translate(3 11) rotate(-4 115 70)" />
        <path d={page} transform="translate(-1 7) rotate(2 115 70)" />
        <path d={page} transform="translate(1 4)" />
        <path d={page} />
      </g>
      <path d="M41 88 116 28" stroke="var(--red)" />
      <path d="m116 39 47 10" strokeWidth="3" />
      <path
        d="m106 47 68 14m-74-9 34 7m5 1 17 4m-63-7 69 15m-81-6 30 7m5 1 31 7m-73-9 54 12m-60-7 61 14"
        strokeWidth="1.6"
      />
      <path d="m81 51 1 4 14-6m-42 23 1 4 14-6" stroke="var(--blue)" strokeWidth="2.2" />
      <path
        d="M142 77q-18 7-17 4c3-6 24-13 20-9-4 5-13 6-11 3 5-6 18-6 21-5"
        stroke="var(--red)"
        strokeWidth="1.5"
      />
      <path d="m155 70 31 2 72-31-2-5-36 4z" fill={shade} stroke="none" />
      <g transform="translate(155 70) rotate(-33)">
        <path d="M0 0 20-7h87q7 7 0 14H20Z" fill="var(--paper-raised)" />
        <path d="M0 0 8-2.8q2 3 0 5.6Z" fill="currentColor" />
        <path d="M20-7h76V7H20l3-4-2-5Z" fill="var(--red)" />
        <path d="M23 3h73v4H20z" fill="currentColor" />
        <path d="M21-2h75M96-7V7m3-14V7m3-14V7" />
        <path d="M26-4.5h64" stroke="var(--paper-raised)" strokeWidth="1" />
        <path d="M103 2h7l-3 5h-4z" fill={shade} />
      </g>
      <path d="m27 56 12 2M35 42l10 9m4-17 3 11m155 38 14 3m-22 2 9 8" strokeWidth="1.6" />
    </svg>
  );
}
