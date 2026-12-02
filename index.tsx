import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { BrowserRouter, HashRouter } from 'react-router-dom';

// Protección global contra crashes de React ("NotFoundError: insertBefore / removeChild")
// causados por extensiones del navegador (Grammarly, Traductor de Chrome, etc.) que envuelven nodos de texto en el DOM.
if (typeof Node === 'function' && Node.prototype) {
  const originalRemoveChild = Node.prototype.removeChild;
  Node.prototype.removeChild = function <T extends Node>(child: T): T {
    if (!child || child.parentNode !== this) {
      return child;
    }
    return originalRemoveChild.call(this, child) as T;
  };

  const originalInsertBefore = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function <T extends Node>(newNode: T, referenceNode: Node | null): T {
    if (referenceNode && referenceNode.parentNode !== this) {
      // Si una extensión envolvió referenceNode (ej. <font> del traductor), buscar su ancestro directo hijo de `this`
      let current: Node | null = referenceNode.parentNode;
      while (current && current.parentNode !== this) {
        current = current.parentNode;
      }
      try {
        return originalInsertBefore.call(this, newNode, current || null) as T;
      } catch {
        return newNode;
      }
    }
    return originalInsertBefore.call(this, newNode, referenceNode) as T;
  };
}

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