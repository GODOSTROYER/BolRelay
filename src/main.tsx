// First: later modules may create identifiers.
import './lib/cryptoPolyfill';
import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/manrope';
import '@fontsource-variable/noto-sans-devanagari';
import App from './App';
import './styles.css';

class AppBoundary extends React.Component<React.PropsWithChildren, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <main
          style={{
            maxWidth: 600,
            margin: '12vh auto',
            padding: 24,
            fontFamily: '"Manrope Variable", sans-serif',
          }}
        >
          <h1>Vakya could not open this view.</h1>
          <p>Your saved handovers have not been deleted. Reload to try again.</p>
          <button onClick={() => window.location.reload()}>Reload Vakya</button>
        </main>
      );
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppBoundary>
      <App />
    </AppBoundary>
  </React.StrictMode>,
);
