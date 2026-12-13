interface SpeciesGraphicProps {
  species: string;
  className?: string;
}

export function SpeciesGraphic({ species, className = 'w-10 h-10' }: SpeciesGraphicProps) {
  const normalized = species.toLowerCase();

  if (normalized === 'cat') {
    return (
      <svg
        viewBox="0 0 48 48"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <rect width="48" height="48" rx="10" className="fill-amber-50" />
        <path
          d="M14 17L16.5 11L21 15.5C22.8 15 25.2 15 27 15.5L31.5 11L34 17C35.8 19.5 36.5 22.8 36 26.2C35.2 32.1 30.3 36 24 36C17.7 36 12.8 32.1 12 26.2C11.5 22.8 12.2 19.5 14 17Z"
          className="stroke-amber-700"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="19.5" cy="23.5" r="1.5" className="fill-amber-800" />
        <circle cx="28.5" cy="23.5" r="1.5" className="fill-amber-800" />
        <path
          d="M22.5 27.5L24 29L25.5 27.5"
          className="stroke-amber-700"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M11 25H15M11.5 28H15.5M37 25H33M36.5 28H32.5"
          className="stroke-amber-600/70"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (normalized === 'dog') {
    return (
      <svg
        viewBox="0 0 48 48"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <rect width="48" height="48" rx="10" className="fill-teal-50" />
        <path
          d="M16 15.5C13 15.5 11 18.2 11 21.5C11 24 12.2 26 14 26.5C14.8 32.2 18.8 36 24 36C29.2 36 33.2 32.2 34 26.5C35.8 26 37 24 37 21.5C37 18.2 35 15.5 32 15.5C29.5 13.8 26.8 13 24 13C21.2 13 18.5 13.8 16 15.5Z"
          className="stroke-teal-700"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="19.5" cy="22.5" r="1.5" className="fill-teal-800" />
        <circle cx="28.5" cy="22.5" r="1.5" className="fill-teal-800" />
        <path
          d="M22 27C22 26.2 22.9 25.5 24 25.5C25.1 25.5 26 26.2 26 27C26 28 24.9 29 24 29C23.1 29 22 28 22 27Z"
          className="fill-teal-800"
        />
        <path
          d="M21 31C22 32 23 32.4 24 32.4C25 32.4 26 32 27 31"
          className="stroke-teal-700"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="48" height="48" rx="10" className="fill-slate-100" />
      <circle cx="24" cy="26" r="10" className="stroke-slate-700" strokeWidth="2" />
      <path
        d="M19 17C18 13.5 19.5 11 21 11C22.2 11 23 13 23 16M29 17C30 13.5 28.5 11 27 11C25.8 11 25 13 25 16"
        className="stroke-slate-700"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="20.5" cy="24.5" r="1.4" className="fill-slate-800" />
      <circle cx="27.5" cy="24.5" r="1.4" className="fill-slate-800" />
      <path d="M22.5 28.5H25.5" className="stroke-slate-700" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
