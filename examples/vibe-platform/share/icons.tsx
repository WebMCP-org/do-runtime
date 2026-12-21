const icons = {
  phone: "M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2M11 18h2",
  monitor: "M4 3h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V5q0-2 2-2M12 17v4m-4 0h8",
  mail: "M2 5h20v14H2zM2 5l10 8 10-8",
  reset: "M3 4v6h6M3 10a9 9 0 1 1 1 7",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  right: "M4 12h16m-7-7 7 7-7 7",
  left: "M20 12H4m7 7-7-7 7-7",
  edit: "m4 16 12-12q1-1 2 0l2 2q1 1 0 2L8 20l-5 1zM14 6l4 4",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M6 18 18 6",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 018 0v3M12 15v2",
  people: "M3 20v-1a6 6 0 0112 0v1M9 3a4 4 0 100 8 4 4 0 000-8M16 4a4 4 0 010 7M17 14a6 6 0 014 6",
  link: "M10 13a5 5 0 007 0l3-3a5 5 0 00-7-7l-1 1M14 11a5 5 0 00-7 0l-3 3a5 5 0 007 7l1-1",
  calendar: "M4 5h16v16H4zM8 3v4M16 3v4M4 10h16",
  pin: "M12 22s8-8 8-13a8 8 0 10-16 0c0 5 8 13 8 13M12 6a3 3 0 100 6 3 3 0 000-6",
  check: "m4 12 5 5L20 6",
  info: "M12 2a10 10 0 100 20 10 10 0 000-20M12 11v5M12 7v.1",
  live: "M12 10a2 2 0 100 4 2 2 0 000-4M7 7a7 7 0 000 10M17 7a7 7 0 010 10M4 4a11 11 0 000 16M20 4a11 11 0 010 16",
};

export function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}

export function Brand() {
  return (
    <a className="brand" href="#" aria-label="Fern blueprints">
      <svg viewBox="0 0 36 36" aria-hidden="true" fill="currentColor">
        <path d="M4 33 26 9" fill="none" stroke="currentColor" strokeWidth="2.4" />
        <path d="M8 28C2 23 1 17 3 12c6 3 7 9 5 16M14 21C9 17 8 10 11 6c4 3 6 9 3 15M20 15c-2-6-2-10 1-14 4 3 4 8-1 14M23 12C24 5 27 2 34 2c0 6-5 10-11 10M20 16c6-2 11-2 15 1-4 5-11 4-15-1M14 22c6-2 12-2 16 2-5 4-12 3-16-2M8 28c7-1 13 0 16 4-6 4-12 2-16-4" />
      </svg>
      Fern
    </a>
  );
}
