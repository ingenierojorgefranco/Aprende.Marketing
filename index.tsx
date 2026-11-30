import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { BrowserRouter, HashRouter } from 'react-router-dom';

const rootElement = document.getElementById('root');
if (!rootElement) {
throw new Error("Could not find root element to mount to");
}

// Usar HashRouter únicamente en desarrollo local o entornos de preview; todos los dominios reales (incluyendo dominios personalizados) usan BrowserRouter
const hostname = typeof window !== "undefined" ? window.location.hostname : "";
const isLocalOrPreview =
  !hostname ||
  hostname === "localhost" ||
  hostname === "127.0.0.1" ||
  hostname.endsWith(".local") ||
  hostname.includes("run.app");

// Elegir Router dinámicamente
const Router = isLocalOrPreview ? HashRouter : BrowserRouter;

const root = ReactDOM.createRoot(rootElement);
root.render(
<React.StrictMode>
<Router>
<App />
</Router>
</React.StrictMode>
);