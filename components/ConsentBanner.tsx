import React, { useEffect, useState } from 'react';
import { Shield, SlidersHorizontal, X } from 'lucide-react';
import {
  ConsentPreferences,
  OPEN_CONSENT_MODAL_EVENT,
  getConsentPreferences,
  saveConsentPreferences,
  subscribeConsentChange
} from '../services/consentManager';

/**
 * Aviso de consentimiento de privacidad (Fase 1A).
 * - Privacidad por defecto (opt-in): no persiste identificadores publicitarios ni dispara tags sin aceptación.
 * - Nunca bloquea la navegación ni el registro de usuarios.
 */
export const ConsentBanner: React.FC = () => {
  const [prefs, setPrefs] = useState<ConsentPreferences>(() => getConsentPreferences());
  const [showBanner, setShowBanner] = useState<boolean>(() => getConsentPreferences().status === 'pending');
  const [showCustomize, setShowCustomize] = useState<boolean>(false);
  const [analyticsChecked, setAnalyticsChecked] = useState<boolean>(() => getConsentPreferences().analytics);
  const [marketingChecked, setMarketingChecked] = useState<boolean>(() => getConsentPreferences().marketing);

  useEffect(() => {
    const unsubscribe = subscribeConsentChange((updated) => {
      setPrefs(updated);
      setAnalyticsChecked(updated.analytics);
      setMarketingChecked(updated.marketing);
      if (updated.status !== 'pending') {
        setShowBanner(false);
        setShowCustomize(false);
      }
    });

    const handleOpenPreferences = () => {
      const current = getConsentPreferences();
      setPrefs(current);
      setAnalyticsChecked(current.analytics);
      setMarketingChecked(current.marketing);
      setShowCustomize(true);
      setShowBanner(true);
    };

    window.addEventListener(OPEN_CONSENT_MODAL_EVENT, handleOpenPreferences);
    return () => {
      unsubscribe();
      window.removeEventListener(OPEN_CONSENT_MODAL_EVENT, handleOpenPreferences);
    };
  }, []);

  if (!showBanner) return null;

  const handleAcceptAll = () => {
    saveConsentPreferences({ analytics: true, marketing: true });
    setShowBanner(false);
    setShowCustomize(false);
  };

  const handleRejectAll = () => {
    saveConsentPreferences({ analytics: false, marketing: false });
    setShowBanner(false);
    setShowCustomize(false);
  };

  const handleSaveCustom = () => {
    saveConsentPreferences({
      analytics: analyticsChecked,
      marketing: marketingChecked
    });
    setShowBanner(false);
    setShowCustomize(false);
  };

  return (
    <div
      role="region"
      aria-label="Preferencias de privacidad y cookies"
      className="fixed bottom-4 left-4 right-4 z-[90] max-w-2xl mx-auto pointer-events-auto"
    >
      <div className="bg-[#0E1117]/95 backdrop-blur-xl border border-white/15 rounded-2xl shadow-2xl p-4 sm:p-5 text-white">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#FF5A1F]/15 border border-[#FF5A1F]/30 flex items-center justify-center shrink-0 mt-0.5">
              <Shield className="w-4 h-4 text-[#FF5A1F]" />
            </div>
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-white">
                Tu privacidad en Aprende.Marketing
              </h2>
              <p className="text-xs text-zinc-300 leading-relaxed">
                Usamos cookies esenciales para el funcionamiento de la plataforma. Con tu permiso,
                también medimos analítica y el origen de nuestras campañas publicitarias para mejorar el servicio.
                Puedes rechazarlo y seguir registrándote con normalidad.{' '}
                <a
                  href="/privacidad"
                  className="text-[#FF5A1F] underline hover:text-orange-400 transition-colors"
                >
                  Política de Privacidad
                </a>
                .
              </p>
            </div>
          </div>

          {prefs.status !== 'pending' && (
            <button
              type="button"
              onClick={() => {
                setShowBanner(false);
                setShowCustomize(false);
              }}
              aria-label="Cerrar preferencias de privacidad"
              className="text-zinc-400 hover:text-white p-1 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {showCustomize && (
          <div className="mt-4 pt-4 border-t border-white/10 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-4 p-2.5 rounded-xl bg-white/[0.03] border border-white/10">
              <div>
                <p className="font-semibold text-white">Esenciales</p>
                <p className="text-zinc-400">Necesarias para autenticación, seguridad y recordar esta elección.</p>
              </div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 shrink-0">
                Siempre activas
              </span>
            </div>

            <label className="flex items-center justify-between gap-4 p-2.5 rounded-xl bg-white/[0.03] border border-white/10 cursor-pointer">
              <div>
                <p className="font-semibold text-white">Analítica de uso</p>
                <p className="text-zinc-400">Nos ayuda a entender qué secciones de la plataforma son más útiles.</p>
              </div>
              <input
                type="checkbox"
                checked={analyticsChecked}
                onChange={(e) => setAnalyticsChecked(e.target.checked)}
                className="w-4 h-4 accent-[#FF5A1F] cursor-pointer shrink-0"
              />
            </label>

            <label className="flex items-center justify-between gap-4 p-2.5 rounded-xl bg-white/[0.03] border border-white/10 cursor-pointer">
              <div>
                <p className="font-semibold text-white">Publicidad y atribución de campañas</p>
                <p className="text-zinc-400">Permite recordar desde qué campaña o red nos conociste (Google/YouTube, Meta) y medir resultados.</p>
              </div>
              <input
                type="checkbox"
                checked={marketingChecked}
                onChange={(e) => setMarketingChecked(e.target.checked)}
                className="w-4 h-4 accent-[#FF5A1F] cursor-pointer shrink-0"
              />
            </label>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          {!showCustomize ? (
            <button
              type="button"
              onClick={() => setShowCustomize(true)}
              className="px-3.5 py-2 rounded-xl border border-white/15 text-xs font-semibold text-zinc-300 hover:text-white hover:bg-white/5 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Personalizar
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSaveCustom}
              className="px-3.5 py-2 rounded-xl border border-[#FF5A1F]/50 bg-[#FF5A1F]/15 text-xs font-bold text-[#FF5A1F] hover:bg-[#FF5A1F]/25 transition-colors cursor-pointer"
            >
              Guardar selección
            </button>
          )}

          <button
            type="button"
            onClick={handleRejectAll}
            className="px-3.5 py-2 rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] text-xs font-bold text-zinc-200 transition-colors cursor-pointer"
          >
            Rechazar
          </button>

          <button
            type="button"
            onClick={handleAcceptAll}
            className="px-4 py-2 rounded-xl bg-[#FF5A1F] hover:bg-[#e04a14] text-xs font-bold text-white shadow-md shadow-[#FF5A1F]/20 transition-colors cursor-pointer"
          >
            Aceptar
          </button>
        </div>
      </div>
    </div>
  );
};
