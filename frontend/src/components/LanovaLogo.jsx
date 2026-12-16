/**
 * LanovaLogo — Brand icon component for LANOVA rendered from public/logo.png.
 */
export default function LanovaLogo({ size = 28, className = '' }) {
  return (
    <img
      src="/logo.png"
      alt="LANOVA"
      width={size}
      height={size}
      className={className}
      style={{
        borderRadius: '22%',
        objectFit: 'cover',
        display: 'block',
      }}
    />
  );
}
