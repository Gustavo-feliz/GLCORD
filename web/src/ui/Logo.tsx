/** Monograma GL/> desenhado em traço único: letras em papel, barra e chevron em coral. */
export function Mark({ className = 'h-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 99 40" className={className} fill="none" strokeWidth="6.5" aria-hidden="true">
      <path d="M29.5 11.5C27.2 8 23.6 6 19.4 6 11.6 6 5.8 12 5.8 20s5.8 14 13.6 14c5.4 0 9.6-2.6 11.2-7V21H19.6" stroke="var(--color-papel)" />
      <path d="M41 3v31h13.500" stroke="var(--color-papel)" />
      <path d="M74 2 62 38" stroke="var(--color-coral)" />
      <path d="m79 8.500 13 11.500L79 31.500" stroke="var(--color-coral)" />
    </svg>
  );
}

export function Logo({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-3 ${className}`}>
      <Mark className="h-6" />
      <span className="text-[17px] font-bold tracking-[0.02em]">GLCORD</span>
    </span>
  );
}
