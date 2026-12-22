/** Monograma GL/> desenhado em traço único: letras em papel, barra e chevron em coral. */
export function Mark({ className = 'h-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 96 40" className={className} fill="none" strokeWidth="6.5" aria-hidden="true">
      <path d="M29.5 11.5C27.2 8 23.6 6 19.4 6 11.6 6 5.8 12 5.8 20s5.8 14 13.6 14c5.4 0 9.6-2.6 11.2-7V21H19.6" stroke="#F3F0EA" />
      <path d="M41 3v31h14.500" stroke="#F3F0EA" />
      <path d="M72.500 2 60.500 38" stroke="#FA5442" />
      <path d="m76 8.500 13.500 11.500L76 31.500" stroke="#FA5442" />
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
