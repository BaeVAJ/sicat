import './loadingPage.css';

export default function LoadingPage({ mensaje = 'Cargando...' }) {
  return (
    <div className="loading-page" role="status" aria-live="polite">
      <div className="loading-spinner" aria-hidden="true" />
      <p className="loading-text">{mensaje}</p>
    </div>
  );
}