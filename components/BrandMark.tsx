type BrandMarkProps = { className?: string };

export default function BrandMark({ className = "" }: BrandMarkProps) {
  return (
    <img
      className={`brand-mark ${className}`}
      src="/brand/snow-leopard.webp"
      alt="THE BANKSTER snow leopard"
      width={128}
      height={120}
      decoding="async"
      fetchPriority="high"
    />
  );
}
