interface BrandProps {
  compact?: boolean;
}

/** Consistent PathWay wordmark used on the landing and authentication screens. */
export function Brand({ compact = false }: BrandProps) {
  return (
    <span
      className={`inline-flex w-fit items-center gap-2 rounded-full border border-zinc-200 bg-white/80 shadow-sm dark:border-zinc-700 dark:bg-zinc-900/80 ${
        compact ? "px-2.5 py-1" : "px-3 py-1.5"
      }`}
    >
      <svg
        viewBox="0 0 32 32"
        className="size-6 shrink-0"
        role="img"
        aria-hidden="true"
      >
        <rect width="32" height="32" rx="9" fill="#047857" />
        <path
          d="M9 23c0-5 14-3 14-9s-8-2-8-6"
          fill="none"
          stroke="#ffffff"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <circle cx="9" cy="23" r="2" fill="#ffffff" />
        <circle cx="23" cy="8" r="2" fill="#ffffff" />
      </svg>
      <span className="text-sm font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
        PathWay
      </span>
    </span>
  );
}
