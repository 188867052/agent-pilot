/** AP-109: 导出按钮使用的 Excel 图标（绿色表格文件 + X 标识）。 */
export default function ExcelIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      className="excel-icon"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4.5 2.5h7l4 4v11a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1v-14a1 1 0 0 1 1-1Z" fill="#e8f5ec" stroke="#1e7e43" strokeWidth="1.3" />
      <path d="M11.5 2.5v4h4" fill="none" stroke="#1e7e43" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="M6.6 10.5h6.8M6.6 13.2h6.8M10 8.2v7.4" fill="none" stroke="#1e7e43" strokeWidth="1" opacity=".55" />
      <path d="m8.1 11.4 3.8 4M11.9 11.4l-3.8 4" fill="none" stroke="#1e7e43" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
