import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, Check, Lock } from 'lucide-react';
import {
  getConsentPreferences,
  openConsentPreferencesModal,
  subscribeConsentChange
} from '../../../services/consentManager';
import { stripAttributionParamsFromSearch } from '../../../services/attributionTracker';

export interface EmpiezaNavLink {
  label: string;
  href: string;
}

export interface EmpiezaLayoutProps {
  pageTitle: string;
  metaDescription: string;
  ctaLabel?: string;
  ctaHref?: string;
  loginLabel?: string;
  navLinks?: EmpiezaNavLink[];
  topBarNotice?: string;
  mobileStickyLabel?: string;
  showHotmartDisclaimer?: boolean;
  finalCtaTitle?: string;
  finalCtaSubtitle?: string;
  finalCtaBullets?: string[];
  finalCtaLabel?: string;
  finalCtaMicrocopy?: string;
  children: React.ReactNode;
}

export const EmpiezaBrandMark: React.FC = () => (
  <span className="inline-flex shrink-0 items-center gap-2.5 whitespace-nowrap">
    <span
      aria-hidden="true"
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#FF5A1F] text-sm font-extrabold tracking-tight text-white"
    >
      AM
    </span>
    <span className="text-lg tracking-tight text-white">
      <strong className="font-bold">Aprende.</strong>
      <span className="font-light text-neutral-200">Marketing</span>
    </span>
  </span>
);

export const EmpiezaLayout: React.FC<EmpiezaLayoutProps> = ({
  pageTitle,
  metaDescription,
  ctaLabel = 'Crear mi cuenta gratuita',
  ctaHref = '/register',
  loginLabel = 'Iniciar sesión',
  navLinks = [],
  topBarNotice,
  mobileStickyLabel = 'Plan gratuito · Sin tarjeta',
  showHotmartDisclaimer = false,
  finalCtaTitle,
  finalCtaSubtitle,
  finalCtaBullets = [],
  finalCtaLabel,
  finalCtaMicrocopy = 'Sin tarjeta de crédito · Acceso inmediato al plan gratuito',
  children,
}) => {
  const location = useLocation();
  const [consentPrefs, setConsentPrefs] = useState(() => getConsentPreferences());
  useEffect(() => subscribeConsentChange(setConsentPrefs), []);

  const rawSearch = location.search || '';
  const preservedSearch =
    consentPrefs.status !== 'pending' && !consentPrefs.marketing
      ? stripAttributionParamsFromSearch(rawSearch)
      : rawSearch;
  const resolvedCtaHref =
    ctaHref.startsWith('/') && !ctaHref.includes('?') ? `${ctaHref}${preservedSearch}` : ctaHref;
  const resolvedLoginHref = `/login${preservedSearch}`;

  const [showMobileSticky, setShowMobileSticky] = useState(false);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = pageTitle;

    let metaEl = document.querySelector('meta[name="description"]') as HTMLMetaElement | null;
    const previousDescription = metaEl?.getAttribute('content') ?? null;

    if (!metaEl) {
      metaEl = document.createElement('meta');
      metaEl.name = 'description';
      document.head.appendChild(metaEl);
    }
    metaEl.setAttribute('content', metaDescription);

    return () => {
      document.title = previousTitle;
      if (metaEl && previousDescription !== null) {
        metaEl.setAttribute('content', previousDescription);
      }
    };
  }, [pageTitle, metaDescription]);

  useEffect(() => {
    const onScroll = () => {
      setShowMobileSticky(window.scrollY > 520);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <div className="min-h-screen bg-[#0E0E10] text-white font-sans antialiased selection:bg-[#FF5A1F]/30 selection:text-white pb-16 sm:pb-0">
      {topBarNotice && (
        <div className="border-b border-white/10 bg-[#17171B] px-4 py-2 text-center text-xs font-medium text-neutral-200 sm:text-[13px]">
          <p className="mx-auto max-w-6xl leading-snug tabular-nums">{topBarNotice}</p>
        </div>
      )}

      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#0E0E10]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-6 px-4 py-3 sm:px-6">
          <Link
            to={`/${preservedSearch}`}
            aria-label="Aprende.Marketing Inicio"
            className="shrink-0 whitespace-nowrap rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F]"
          >
            <EmpiezaBrandMark />
          </Link>

          {navLinks.length > 0 && (
            <nav
              aria-label="Navegación de sección"
              className="hidden items-center gap-6 text-sm font-medium text-neutral-300 lg:flex"
            >
              {navLinks.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className="shrink-0 whitespace-nowrap transition-colors duration-150 hover:text-white"
                >
                  {item.label}
                </a>
              ))}
            </nav>
          )}

          <div className="flex shrink-0 items-center gap-4 sm:gap-6">
            <Link
              to={resolvedLoginHref}
              className="hidden shrink-0 whitespace-nowrap text-sm font-semibold text-neutral-200 transition-colors duration-150 hover:text-white sm:inline-block"
            >
              {loginLabel}
            </Link>
            <Link
              to={resolvedCtaHref}
              className="inline-flex min-h-[40px] shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-[#FF5A1F] px-4 py-2 text-sm font-bold text-white transition-colors duration-150 hover:bg-[#E04E18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0E0E10]"
            >
              {ctaLabel}
            </Link>
          </div>
        </div>
      </header>

      <main>{children}</main>

      <footer className="bg-[#0E0E10] text-neutral-400">
        {finalCtaTitle && (
          <div className="mx-auto max-w-4xl px-4 py-16 text-center sm:px-6 sm:py-20">
            <h2 className="text-balance text-3xl font-extrabold tracking-tight text-white sm:text-4xl lg:text-[2.65rem] lg:leading-[1.12]">
              {finalCtaTitle}
            </h2>

            {finalCtaSubtitle && (
              <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-neutral-300 sm:text-lg">
                {finalCtaSubtitle}
              </p>
            )}

            {finalCtaBullets.length > 0 && (
              <ul className="mx-auto mt-7 flex max-w-2xl flex-wrap items-center justify-center gap-x-6 gap-y-2.5 text-sm text-neutral-200">
                {finalCtaBullets.map((item) => (
                  <li key={item} className="inline-flex items-center gap-2">
                    <Check className="h-4 w-4 shrink-0 text-[#FF5A1F]" strokeWidth={2.5} aria-hidden="true" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-8 flex flex-col items-center justify-center">
              <Link
                to={resolvedCtaHref}
                className="inline-flex min-h-[52px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#FF5A1F] px-8 py-3.5 text-base font-bold text-white shadow-[0_10px_30px_rgba(255,90,31,0.32)] transition-colors duration-150 hover:bg-[#E04E18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0E0E10]"
              >
                <span>{finalCtaLabel || ctaLabel}</span>
                <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </Link>
              {finalCtaMicrocopy && (
                <p className="mt-3.5 inline-flex items-center gap-1.5 text-xs text-neutral-400 sm:text-sm">
                  <Lock className="h-3.5 w-3.5 shrink-0 text-neutral-500" aria-hidden="true" />
                  <span>{finalCtaMicrocopy}</span>
                </p>
              )}
            </div>
          </div>
        )}

        <div className="border-t border-white/10">
          <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
            <div className="flex flex-col items-center justify-between gap-4 sm:flex-row">
              <Link
                to={`/${preservedSearch}`}
                aria-label="Aprende.Marketing"
                className="shrink-0 whitespace-nowrap"
              >
                <EmpiezaBrandMark />
              </Link>

              <nav
                aria-label="Enlaces legales"
                className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs font-medium text-neutral-400 sm:text-sm"
              >
                <Link
                  to="/privacidad"
                  className="whitespace-nowrap transition-colors duration-150 hover:text-white"
                >
                  Privacidad
                </Link>
                <span aria-hidden="true" className="text-neutral-600">
                  ·
                </span>
                <Link
                  to="/terminos"
                  className="whitespace-nowrap transition-colors duration-150 hover:text-white"
                >
                  Términos
                </Link>
                <span aria-hidden="true" className="text-neutral-600">
                  ·
                </span>
                <Link
                  to="/contacto"
                  className="whitespace-nowrap transition-colors duration-150 hover:text-white"
                >
                  Contacto
                </Link>
                <span aria-hidden="true" className="text-neutral-600">
                  ·
                </span>
                <button
                  type="button"
                  onClick={() => openConsentPreferencesModal()}
                  className="cursor-pointer whitespace-nowrap transition-colors duration-150 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] rounded"
                >
                  Preferencias de cookies
                </button>
              </nav>
            </div>

            {showHotmartDisclaimer && (
              <p className="mt-5 border-t border-white/5 pt-4 text-center text-[11px] leading-relaxed text-neutral-500 sm:text-left">
                Aprende.Marketing es una plataforma educativa y tecnológica independiente. No está
                afiliada, respaldada ni administrada oficialmente por Hotmart ni por Meta/Facebook.
                Los resultados dependen de la implementación, constancia y estrategia comercial de
                cada persona.
              </p>
            )}

            <p className="mt-3 text-center text-[11px] text-neutral-500 sm:text-left">
              © {new Date().getFullYear()} Aprende.Marketing. Todos los derechos reservados.
            </p>
          </div>
        </div>
      </footer>

      {/* Barra móvil discreta tras superar el hero (< 60px alto, cumple cap <= 15% móvil) */}
      {showMobileSticky && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-white/15 bg-[#0E0E10]/95 px-4 py-2.5 backdrop-blur-md sm:hidden">
          <div className="mx-auto flex max-w-md items-center justify-between gap-3">
            <span className="truncate text-xs font-medium text-neutral-200 tabular-nums">
              {mobileStickyLabel}
            </span>
            <Link
              to={resolvedCtaHref}
              className="inline-flex min-h-[40px] shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-[#FF5A1F] px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-[#E04E18]"
            >
              {ctaLabel}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};

export default EmpiezaLayout;
