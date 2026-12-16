export default function Loading() {
  return (
    <div className="page-stack" role="status" aria-live="polite" aria-busy="true">
      <p className="eyebrow">SOYA SYSTEM MANAGER</p>
      <h1>Loading section...</h1>
      <p className="muted-copy">Preparing your data. Please wait.</p>
    </div>
  );
}
