export default function Loading() {
  return (
    <div className="page-stack loading-skeleton" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Loading section… Preparing your data.</span>
      <div className="page-heading">
        <div className="skeleton-heading-group">
          <div className="skeleton-line skeleton-eyebrow" />
          <div className="skeleton-line skeleton-title" />
        </div>
      </div>
      <div className="dashboard-grid" aria-hidden="true">
        <div className="card skeleton-metric" />
        <div className="card skeleton-metric" />
        <div className="card skeleton-metric" />
      </div>
      <div className="card skeleton-panel" aria-hidden="true">
        <div className="skeleton-line skeleton-row-lg" />
        <div className="skeleton-line skeleton-row" />
        <div className="skeleton-line skeleton-row" />
        <div className="skeleton-line skeleton-row-sm" />
      </div>
    </div>
  );
}
