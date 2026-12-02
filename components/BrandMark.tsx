"use client";
type BrandMarkProps = { className?: string };
export default function BrandMark({ className = "" }: BrandMarkProps) {
  return <svg className={`brand-mark ${className}`} viewBox="0 0 128 112" role="img" aria-label="THE BANKSTER snow leopard">
    <defs>
      <linearGradient id="leopard-silver" x1="20%" y1="0%" x2="85%" y2="100%"><stop offset="0%" stopColor="#f4f4f7"/><stop offset="52%" stopColor="#bfc2cc"/><stop offset="100%" stopColor="#777b88"/></linearGradient>
      <linearGradient id="leopard-violet" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stopColor="#b2a7ff"/><stop offset="100%" stopColor="#7164c8"/></linearGradient>
    </defs>
    <path d="M17 39 27 9 49 25Q65 15 83 25L104 13 111 43Q121 57 115 73L103 84 92 103 80 91 61 96 48 88 30 92 34 78Q17 69 17 53Z" fill="#17181e" stroke="url(#leopard-silver)" strokeWidth="3.2" strokeLinejoin="round"/>
    <path d="M27 16 45 30 37 47 23 48Z M104 20 86 31 94 48 111 49Z" fill="#343640" stroke="#bfc2cc" strokeWidth="2"/>
    <path d="M39 37Q54 22 76 29Q97 35 103 53L115 65 104 76 96 88 80 84 65 91 49 82 32 84 25 68Q25 48 39 37Z" fill="url(#leopard-silver)" stroke="#f0f0f4" strokeWidth="1.5" strokeLinejoin="round"/>
    <path d="M40 43Q51 31 64 34L55 47 44 54Z M78 34Q93 39 98 51L85 48Z M31 60Q40 52 50 58L43 70 33 72Z M91 59Q103 55 110 67L99 74 90 70Z" fill="#252630"/>
    <path d="M52 56Q61 47 73 52L68 62Q59 64 52 56Z M78 54Q89 48 98 57L90 64 79 62Z" fill="#17181e"/>
    <path d="M71 58Q80 52 88 58Q82 68 72 65Z" fill="url(#leopard-violet)"/><path d="M76 59Q81 56 85 59" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round"/>
    <path d="M99 70Q109 69 114 76L104 82 94 79Z" fill="#e2e2e8"/><path d="M97 77Q104 81 109 79L105 87 94 86Z" fill="#777b88"/>
    <path d="M46 78Q61 85 78 79L86 91 74 100 59 92 49 96 37 88Z" fill="#292a33"/>
    <path d="M27 54 18 61 23 73 34 78" fill="none" stroke="#8f84ed" strokeWidth="3" strokeLinecap="round"/><path d="M27 16 32 33M104 20 99 34" stroke="#8f84ed" strokeWidth="2" strokeLinecap="round"/>
    <g fill="#282932"><ellipse cx="46" cy="39" rx="4" ry="2.6" transform="rotate(-25 46 39)"/><ellipse cx="59" cy="34" rx="4" ry="2.6" transform="rotate(-12 59 34)"/><ellipse cx="75" cy="37" rx="4.5" ry="2.7" transform="rotate(18 75 37)"/><ellipse cx="88" cy="45" rx="4" ry="2.5" transform="rotate(28 88 45)"/><ellipse cx="39" cy="71" rx="4" ry="2.5" transform="rotate(-12 39 71)"/><ellipse cx="55" cy="77" rx="4.5" ry="2.7" transform="rotate(8 55 77)"/></g>
  </svg>;
}
