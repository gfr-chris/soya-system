export default function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none">
        <path
          d="M5.2 18.8C4.3 11.1 11.1 4.3 18.8 5.2C19.7 12.9 12.9 19.7 5.2 18.8Z"
          fill="currentColor"
          fillOpacity="0.2"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M18.5 5.5C19.3 4.4 20.3 3.8 21.3 3.7"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <circle cx="9.75" cy="14.25" r="2.25" fill="currentColor" />
        <circle cx="14.25" cy="9.75" r="2.25" fill="currentColor" />
      </svg>
    </span>
  );
}
