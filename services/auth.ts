// services/auth.ts
import { clearStoredAttribution, consumeAttributionAfterRegistration } from './attributionTracker';
import {
  clearHostingAnalyticsSessionOnLogout,
  getPendingHostingSessionForAuth,
  markHostingSessionStitched,
} from './hostingAnalyticsClient';

// Helper robusto para obtener la URL base del backend
const getApiBaseUrl = (): string => {
  // import.meta puede no estar definido en algunos entornos
  const anyImportMeta = import.meta as any;
  const envUrl = anyImportMeta?.env?.VITE_API_URL;

  if (envUrl) {
    // Asegurar que no termine en slash
    const cleanUrl = envUrl.replace(/\/$/, '');
    // Si ya termina en /api, devolverlo tal cual
    if (cleanUrl.endsWith('/api')) return cleanUrl;
    // Si no, agregar /api
    return `${cleanUrl}/api`;
  }

  // fallback razonable: mismo host + /api
  if (typeof window !== 'undefined') {
    return `${window.location.origin}/api`;
  }

  return '/api';
};

const API_URL = getApiBaseUrl();

// -----------------------------
// Manejo del token en localStorage
// -----------------------------
const TOKEN_KEY = 'plataformadeventacom_token';

export const authStorage = {
  getToken: (): string | null => localStorage.getItem(TOKEN_KEY),
  setToken: (token: string) => localStorage.setItem(TOKEN_KEY, token),
  clearToken: () => localStorage.removeItem(TOKEN_KEY),
};

// -----------------------------
// Tipos
// -----------------------------
export interface AuthUser {
  id: number;
  name: string;
  email: string;
  phone?: string;
  role: string;
}

export interface LoginResponse {
  user: AuthUser;
  token: string;
}

export interface LoginCredentials {
  email: string;
  password: string;
}

// -----------------------------
// LOGIN REAL
// -----------------------------
export const login = async (
  credentials: LoginCredentials
): Promise<LoginResponse> => {
  const hostingSession = getPendingHostingSessionForAuth();
  const res = await fetch(`${API_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...credentials,
      ...(hostingSession ? { hostingSession } : {}),
    }),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || 'Error de login');
  }

  const data = (await res.json()) as LoginResponse;

  // Guardar token en localStorage y limpiar atribución residual del navegador compartido
  authStorage.setToken(data.token);
  if (hostingSession && data?.user?.id) {
    markHostingSessionStitched(data.user.id);
  }
  clearStoredAttribution();

  return data;
};

// -----------------------------
// REGISTRO REAL (opcional)
// -----------------------------
export const register = async (payload: {
  name: string;
  email: string;
  password: string;
  role?: string;
}): Promise<LoginResponse> => {
  const hostingSession = getPendingHostingSessionForAuth();
  const res = await fetch(`${API_URL}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      ...(hostingSession ? { hostingSession } : {}),
    }),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || 'Error creando usuario');
  }

  const data = (await res.json()) as LoginResponse;

  authStorage.setToken(data.token);
  if (hostingSession && data?.user?.id) {
    markHostingSessionStitched(data.user.id);
  }
  consumeAttributionAfterRegistration();

  return data;
};

// -----------------------------
// OBTENER SESIÓN ACTIVA
// -----------------------------
export const getCurrentUser = async (): Promise<AuthUser | null> => {
  const token = authStorage.getToken();
  if (!token) return null;

  const res = await fetch(`${API_URL}/auth/me?_t=${Date.now()}`, {
    headers: { 
      Authorization: `Bearer ${token}`,
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Pragma': 'no-cache'
    },
  });

  if (!res.ok) {
    authStorage.clearToken();
    return null;
  }

  return (await res.json()) as AuthUser;
};

// -----------------------------
// LOGOUT
// -----------------------------
export const logout = () => {
  authStorage.clearToken();
  clearStoredAttribution();
  clearHostingAnalyticsSessionOnLogout();
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (
        key &&
        (key.startsWith('session_library_articles_') ||
          key.startsWith('session_library_carousels_') ||
          key.startsWith('session_library_hooks_') ||
          key.startsWith('whatsapp_prompt_dismissed_'))
      ) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach(k => sessionStorage.removeItem(k));
  } catch {}
};

// -----------------------------
// Header helper
// -----------------------------
export const getAuthHeader = () => {
  const token = authStorage.getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
};