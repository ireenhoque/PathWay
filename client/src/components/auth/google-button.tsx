interface GoogleButtonProps {
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
}

export function GoogleButton({ onClick, disabled, loading }: GoogleButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex w-full items-center justify-center gap-3 rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-sm font-medium text-zinc-800 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
    >
      <span
        aria-hidden="true"
        className="flex size-5 items-center justify-center rounded-full bg-zinc-900 text-[11px] font-bold text-white dark:bg-white dark:text-zinc-900"
      >
        G
      </span>
      {loading ? "Connecting to Google…" : "Continue with Google"}
    </button>
  );
}
