type BrandMarkProps = { className?: string };

const LEOPARD_IMAGE = "https://chatgpt.com/backend-api/estuary/public_content/enc/eyJpZCI6InBfOTY5YTRjMjYzOTQ0ODE5MWEyZTExNWE3ZDk0MjVhYzA6ZmlsZV8wMDAwMDAwMDcyZjg4MjEwYmQwY2U0OTAwOTViZTYwZiIsImdpem1vX2lkIjpudWxsLCJ3aWQiOm51bGwsIm9pZCI6bnVsbCwic2lkIjpudWxsLCJjcyI6bnVsbCwiZm4iOm51bGwsImNkIjpudWxsLCJ0cyI6IjIwNzkwIiwicCI6InB5aSIsImNpZCI6IjEiLCJzaWciOiJhZmJmMTRmOGE1MmU0MjFiYjRiYTIyYzUyMzdjN2NkNGE3NjJiZjc5YTgzOWU4ZDVlZDkzODNmMWM1ZjkxYjRiIiwidiI6IjAiLCJjZG4iOm51bGwsImNwIjpudWxsfQ==";

export default function BrandMark({ className = "" }: BrandMarkProps) {
  return (
    <img
      className={`brand-mark ${className}`}
      src={LEOPARD_IMAGE}
      alt="THE BANKSTER snow leopard"
      width={128}
      height={112}
      decoding="async"
      fetchPriority="high"
    />
  );
}
