export function BrandLogo({
  collapsed = false,
  light = true,
  logoUrl,
  name = 'EXPERT DIGITAL',
}: {
  collapsed?: boolean;
  light?: boolean;
  logoUrl?: string | null;
  name?: string;
}) {
  return (
    <div className="flex items-center gap-3 min-w-0">
      {logoUrl ? (
        <img
          src={logoUrl}
          alt={name}
          referrerPolicy="no-referrer"
          className="w-9 h-9 rounded-lg object-cover shrink-0 bg-white/10"
        />
      ) : (
        <svg
          width="36"
          height="36"
          viewBox="0 0 36 36"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="shrink-0"
          aria-hidden="true"
        >
          <rect width="36" height="36" rx="9" fill="#2563EB" />
          <path d="M10 11H26V14.8H14.2V16.6H23.2V20.2H14.2V21.8H26V25.5H10V11Z" fill="white" />
          <path d="M21 11H26L23 25.5H19L21 11Z" fill="#93C5FD" fillOpacity="0.45" />
        </svg>
      )}
      {!collapsed && (
        <span
          className={`font-display font-bold text-[15px] tracking-tight truncate whitespace-nowrap ${
            light ? 'text-white' : 'text-[#111827] dark:text-white'
          }`}
        >
          {name}
        </span>
      )}
    </div>
  );
}
