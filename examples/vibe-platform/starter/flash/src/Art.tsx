import type { Seat } from "./rules";

export function Icon({
  name,
}: {
  name: "people" | "sound" | "mute" | "wand" | "copy" | "back" | "help" | "check";
}) {
  const paths = {
    people:
      "M14 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M12 7.5a4 4 0 1 0-8 0 4 4 0 0 0 8 0M16 4a4 4 0 0 1 0 7.5M17 14a5 5 0 0 1 5 5v1",
    mute: "M11 4 6 9H2v6h4l5 5zM16 10l6 6m0-6-6 6",
    sound: "M11 4 6 9H2v6h4l5 5zM15 8q4 4 0 8M18 5q7 7 0 14",
    wand: "m2 19 3 3 13-13-3-3ZM11 10l3 3M6 3v5m-2.5-2.5h5M20 1v4m-2-2h4M19 15v6m-3-3h6",
    copy: "M9 9h12v12H9zM14 5V3H3v11h2",
    back: "M4 12h16M11 5l-7 7 7 7",
    check: "m4 12 5 5 11-11",
    help: "M7.5 8C7 2 17 2 17 8c0 4-5 3-5 7m0 4v.7",
  };
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={name === "help" ? 3 : 2.3}
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function Racer({ seat, losing }: { seat: Seat; losing: boolean }) {
  return (
    <svg
      className="racer"
      aria-hidden="true"
      viewBox="0 0 180 156"
      fill="none"
      stroke="#162340"
      strokeWidth="5"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      {seat === 0 ? (
        <g transform="rotate(-7 90 85)">
          <path d="M24 65 7 61m20 19-12 2m128-44 19-14m-13 28 17-2" />
          <path
            d="m86 14 49 5-25 44 31 3q9 1 2 9l-78 68q-8 6-5-5l13-44-31-3q-7-1-3-8l39-65q3-5 8-4"
            fill="#fa7e25"
          />
          <path
            d="m82 8 47 4q5 1 2 7l-25 37 32 2q7 0 2 7l-78 72 7-51-31-3q-6 0-2-6l38-65q3-5 8-4Z"
            fill="#ffca26"
          />
          <path d="m47 76 34-59 35 3" stroke="#fff7aa" strokeWidth="7" />
          <path d="M94 81q14-18 36-15l-58 54 5-28Z" fill="#ff9c23" stroke="none" />
          <path d="M63 64q-9 6-3 11m52-2q12-6 14-1" stroke="#ff8130" strokeWidth="7" />
          {losing ? (
            <path d="m69 46 7 5-8 6m28-8-6 5 5 5M76 73q5-5 11-1" />
          ) : (
            <>
              <path d="M73 43v10M93 46v10" strokeWidth="8" />
              <path d="M72 63q14 6 26 1-14 24-26-1Z" fill="#ffe8dc" strokeWidth="4" />
            </>
          )}
        </g>
      ) : (
        <g transform="rotate(6 90 85)">
          <path d="M87 44V22m-4-15L74 1m22 7 9-5" />
          <circle cx="87" cy="16" r="11" fill="#ff786a" />
          <path d="M40 62H27Q16 62 16 82t11 20h14m99-40h12q11 0 11 20t-11 20h-14" fill="#4c7dfa" />
          <rect x="32" y="35" width="115" height="101" rx="36" fill="#4871e5" />
          <rect x="32" y="31" width="115" height="92" rx="33" fill="#8ccdff" />
          <path d="M48 53q3-11 22-12h26" stroke="white" strokeWidth="7" />
          <rect x="43" y="57" width="92" height="52" rx="23" fill="#162340" />
          <path d="M56 88h8m49 0h7" stroke="#fa90a2" strokeWidth="5" />
          <g stroke="#abfff4" strokeWidth="6">
            {losing ? (
              <path d="m64 71 7 5-7 6m47-11-8 5 8 6M82 95q6-5 13 0" />
            ) : (
              <path d="M70 72v9M105 72v9M79 89q8 11 17 0" />
            )}
          </g>
          <path d="M47 128 40 139m94-12 5 11m10-103 8-11m1 21 10-5" />
          <path d="M26 149q1-20 21-12l6 12ZM121 149l5-12q19-7 23 12Z" fill="#6fb2ff" />
        </g>
      )}
    </svg>
  );
}

export function Sky() {
  return (
    <svg className="sky" aria-hidden="true" viewBox="0 0 1440 850" preserveAspectRatio="xMidYMid slice">
      <defs>
        <path id="spark" d="M0-30Q4-4 25 0 4 4 0 30-4 4-25 0-4-4 0-30Z" />
        <path
          id="cloud"
          d="M0 195Q10 50 143 97Q159 -4 267 3Q358 11 369 109Q432 72 471 157Q524 141 557 195Z"
        />
      </defs>
      <g fill="#fffdf2">
        <use href="#cloud" transform="translate(-228 640) scale(1.2)" />
        <use href="#cloud" transform="translate(1040 660) scale(1.3)" />
        <use href="#cloud" transform="translate(-106 152) scale(.55)" />
        <use href="#cloud" transform="translate(1230 196) scale(.48)" />
      </g>
      <g fill="#fffdf2" stroke="#24324a" strokeWidth="3.5" strokeLinejoin="round">
        <use href="#spark" x="379" y="202" />
        <use href="#spark" x="1098" y="178" />
        <use href="#spark" x="1200" y="612" />
        <use href="#spark" x="245" y="662" />
      </g>
      <g fill="#e59a21">
        <use href="#spark" transform="translate(418 173) scale(.42)" />
        <use href="#spark" transform="translate(1067 203) scale(.37)" />
        <use href="#spark" transform="translate(277 636) scale(.5)" />
        <use href="#spark" transform="translate(1235 599) scale(.4)" />
      </g>
    </svg>
  );
}
