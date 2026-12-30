/** AP-322：评论置顶图标（实心为已置顶，线框为可置顶）。 */
export function PinIcon({ size = 14, filled = false }: { size?: number; filled?: boolean }) {
  return (
    <svg
      className="ap-pin-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 17v5" />
      <path d="M9 3h6l-1 7 3 3v2H7v-2l3-3L9 3z" />
    </svg>
  );
}
