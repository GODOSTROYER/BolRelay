/** Voice bars forming a V, closed by a danda (।), the mark that ends a sentence. Decorative: pair it with the name. */
export function VakyaMark() {
  return (
    <svg className="vakya-mark" viewBox="0 0 79 64" width="40" aria-hidden="true" focusable="false">
      <g fill="currentColor">
        <rect x="0" y="0" width="8" height="38" rx="4" />
        <rect x="13" y="14" width="8" height="36" rx="4" />
        <rect x="26" y="28" width="8" height="36" rx="4" />
        <rect x="39" y="14" width="8" height="36" rx="4" />
        <rect x="52" y="0" width="8" height="38" rx="4" />
      </g>
      <rect className="vakya-mark-danda" x="71" y="0" width="8" height="64" rx="4" />
    </svg>
  );
}
