import React, { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';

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
  showHotmartDisclaimer?: boolean;
  finalCtaTitle?: string;
  finalCtaLabel?: string;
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
  showHotmartDisclaimer = false,
  finalCtaTitle,
  finalCtaLabel,
  children,
}) => {
  const location = useLocation();
  const preservedSearch = location.search || '';
  const resolvedCtaHref =
    ctaHref.startsWith('/') && !ctaHref.includes('?') ? `${ctaHref}${preservedSearch}` : ctaHref;
  const resolvedLoginHref = `/login${preservedSearch}`;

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

  return (
    <div className="min-h-screen bg-[#0E0E10] text-white font-sans antialiased selection:bg-[#FF5A1F]/30 selection:text-white">
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#0E0E10]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-6 px-4 py-3.5 sm:px-6">
          <Link
            to={`/${preservedSearch}`}
            aria-label="Aprende.Marketing Inicio"
            className="shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] rounded-lg"
          >
            <EmpiezaBrandMark />
          </Link>

          {navLinks.length > 0 && (
            <nav
              aria-label="Navegación de sección"
              className="hidden items-center gap-6 text-sm font-medium text-neutral-300 md:flex"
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
          <div className="mx-auto max-w-4xl px-4 py-14 text-center sm:px-6 sm:py-16">
            <h2 className="text-balance text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
              {finalCtaTitle}
            </h2>
            <div className="mt-7 flex justify-center">
              <Link
                to={resolvedCtaHref}
                className="inline-flex min-h-[48px] items-center justify-center whitespace-nowrap rounded-xl bg-[#FF5A1F] px-8 py-3.5 text-base font-bold text-white shadow-[0_8px_24px_rgba(255,90,31,0.28)] transition-colors duration-150 hover:bg-[#E04E18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0E0E10]"
              >
                {finalCtaLabel || ctaLabel}
              </Link>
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
              </nav>
            </div>

            {showHotmartDisclaimer && (
              <p className="mt-5 border-t border-white/5 pt-4 text-center text-[11px] leading-relaxed text-neutral-500 sm:text-left">
                Aprende.Marketing es una plataforma educativa y tecnológica independiente. No está
                afiliada, respaldada ni administrada oficialmente por Hotmart. Los resultados
                dependen de la implementación y el esfuerzo de cada persona.
              </p>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
};

export default EmpiezaLayout;
