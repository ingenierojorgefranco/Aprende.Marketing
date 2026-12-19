import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, ChevronDown, Clock, ShieldCheck, X } from 'lucide-react';
import { SocialCommentsBlock } from '../../shared/SocialCommentsBlock';

export interface ComparisonContrastProps {
  id?: string;
  eyebrow: string;
  title: string;
  subtitle: string;
  withoutTitle: string;
  withoutPoints: string[];
  withTitle: string;
  withPoints: string[];
  ctaHref: string;
  ctaLabel: string;
  ctaNote?: string;
  surface?: 'white' | 'gray';
}

export const ComparisonContrastSection: React.FC<ComparisonContrastProps> = ({
  id,
  eyebrow,
  title,
  subtitle,
  withoutTitle,
  withoutPoints,
  withTitle,
  withPoints,
  ctaHref,
  ctaLabel,
  ctaNote = 'Empieza gratis hoy · Sin tarjeta de crédito',
  surface = 'gray',
}) => {
  const bgClass = surface === 'white' ? 'bg-white' : 'bg-[#F4F5F7]';

  return (
    <section id={id} className={`${bgClass} py-16 text-neutral-950 sm:py-20`}>
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-sm font-semibold text-[#FF5A1F]">{eyebrow}</p>
          <h2 className="mt-2.5 text-balance text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
            {title}
          </h2>
          <p className="mt-3 text-base leading-relaxed text-neutral-600">{subtitle}</p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Columna izquierda: seguir improvisando / solo */}
          <div className="rounded-2xl border border-neutral-200 bg-white p-6 sm:p-8">
            <h3 className="text-lg font-extrabold tracking-tight text-neutral-700 sm:text-xl">
              {withoutTitle}
            </h3>
            <ul className="mt-5 space-y-3.5">
              {withoutPoints.map((point) => (
                <li key={point} className="flex items-start gap-3 text-sm leading-relaxed text-neutral-600 sm:text-[15px]">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-500">
                    <X className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
                  </span>
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Columna derecha: con Aprende.Marketing */}
          <div className="rounded-2xl border border-[#FF5A1F]/35 bg-white p-6 shadow-[0_6px_28px_rgba(255,90,31,0.08)] sm:p-8">
            <h3 className="text-lg font-extrabold tracking-tight text-neutral-950 sm:text-xl">
              {withTitle}
            </h3>
            <ul className="mt-5 space-y-3.5">
              {withPoints.map((point) => (
                <li key={point} className="flex items-start gap-3 text-sm leading-relaxed text-neutral-800 sm:text-[15px]">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#FFF2EC] text-[#FF5A1F]">
                    <Check className="h-3.5 w-3.5" strokeWidth={2.6} aria-hidden="true" />
                  </span>
                  <span className="font-medium">{point}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-9 flex flex-col items-center text-center">
          <Link
            to={ctaHref}
            className="inline-flex min-h-[50px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#FF5A1F] px-7 py-3.5 text-base font-bold text-white shadow-[0_8px_24px_rgba(255,90,31,0.24)] transition-colors duration-150 hover:bg-[#E04E18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] focus-visible:ring-offset-2"
          >
            <span>{ctaLabel}</span>
            <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </Link>
          <p className="mt-2.5 text-xs text-neutral-500 sm:text-sm">{ctaNote}</p>
        </div>
      </div>
    </section>
  );
};

export interface ScarcityCohortSectionProps {
  spotsRemaining: number;
  totalSpots: number;
  headline: string;
  reasonWhy: string;
  ctaHref: string;
  ctaLabel: string;
  guaranteeNote?: string;
  surface?: 'white' | 'gray';
}

export const ScarcityCohortSection: React.FC<ScarcityCohortSectionProps> = ({
  spotsRemaining,
  totalSpots,
  headline,
  reasonWhy,
  ctaHref,
  ctaLabel,
  guaranteeNote = 'Sin tarjeta de crédito · Empieza gratis y decide a tu ritmo',
  surface = 'white',
}) => {
  const occupied = Math.max(0, totalSpots - spotsRemaining);
  const progressPct = Math.min(96, Math.max(10, Math.round((occupied / totalSpots) * 100)));
  const bgClass = surface === 'white' ? 'bg-white' : 'bg-[#F4F5F7]';

  return (
    <section className={`${bgClass} py-12 text-neutral-950 sm:py-16`}>
      <div className="mx-auto max-w-4xl px-4 sm:px-6">
        <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-[0_6px_28px_rgba(0,0,0,0.04)] sm:p-8">
          <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between md:gap-8">
            <div className="flex-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#FF5A1F] sm:text-sm">
                <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="tabular-nums">
                  Cupos de acompañamiento semanal · Quedan {spotsRemaining} de {totalSpots}
                </span>
              </div>

              <h2 className="mt-2.5 text-balance text-2xl font-extrabold tracking-tight text-neutral-950 sm:text-3xl">
                {headline}
              </h2>

              <p className="mt-2.5 text-sm leading-relaxed text-neutral-600 sm:text-[15px]">
                {reasonWhy}
              </p>

              {/* Barra de ocupación honesta con cifras tabulares */}
              <div className="mt-5">
                <div className="flex items-center justify-between text-xs font-semibold text-neutral-600 tabular-nums">
                  <span>{occupied} lugares asignados esta semana</span>
                  <span className="text-[#FF5A1F]">{spotsRemaining} disponibles</span>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={progressPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Cupos semanales de acompañamiento ocupados"
                  className="mt-2 h-2 w-full overflow-hidden rounded-full bg-neutral-200"
                >
                  <div
                    className="h-full rounded-full bg-[#FF5A1F]"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="flex shrink-0 flex-col items-stretch sm:items-center md:w-64">
              <Link
                to={ctaHref}
                className="inline-flex min-h-[50px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#FF5A1F] px-6 py-3.5 text-sm font-bold text-white shadow-[0_8px_24px_rgba(255,90,31,0.25)] transition-colors duration-150 hover:bg-[#E04E18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] focus-visible:ring-offset-2 sm:text-base"
              >
                <span>{ctaLabel}</span>
                <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </Link>
              <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-xs text-neutral-500">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-neutral-400" aria-hidden="true" />
                <span>{guaranteeNote}</span>
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export interface CommunityProofSectionProps {
  id?: string;
  eyebrow: string;
  title: string;
  subtitle: string;
  ctaHref: string;
  ctaLabel: string;
  surface?: 'white' | 'gray';
}

export const CommunityProofSection: React.FC<CommunityProofSectionProps> = ({
  id = 'opiniones',
  eyebrow,
  title,
  subtitle,
  ctaHref,
  ctaLabel,
  surface = 'gray',
}) => {
  const bgClass = surface === 'white' ? 'bg-white' : 'bg-[#F4F5F7]';

  return (
    <section id={id} className={`${bgClass} py-16 text-neutral-950 sm:py-20`}>
      <div className="mx-auto max-w-5xl px-4 sm:px-6">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-sm font-semibold text-[#FF5A1F]">{eyebrow}</p>
          <h2 className="mt-2.5 text-balance text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
            {title}
          </h2>
          <p className="mt-3 text-base leading-relaxed text-neutral-600">{subtitle}</p>
        </div>

        {/* Bloque oficial de comentarios estilo Facebook de Aprende.Marketing */}
        <SocialCommentsBlock className="mt-10 shadow-lg" />

        <div className="mt-9 flex flex-col items-center text-center">
          <Link
            to={ctaHref}
            className="inline-flex min-h-[50px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#FF5A1F] px-7 py-3.5 text-base font-bold text-white shadow-[0_8px_24px_rgba(255,90,31,0.24)] transition-colors duration-150 hover:bg-[#E04E18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] focus-visible:ring-offset-2"
          >
            <span>{ctaLabel}</span>
            <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </Link>
          <p className="mt-2.5 text-xs text-neutral-500 sm:text-sm">
            Registro en menos de 1 minuto · Sin tarjeta de crédito
          </p>
        </div>
      </div>
    </section>
  );
};

export interface QualificationSectionProps {
  title: string;
  subtitle: string;
  yesTitle: string;
  yesItems: string[];
  noTitle: string;
  noItems: string[];
  surface?: 'white' | 'gray';
}

export const QualificationSection: React.FC<QualificationSectionProps> = ({
  title,
  subtitle,
  yesTitle,
  yesItems,
  noTitle,
  noItems,
  surface = 'white',
}) => {
  const bgClass = surface === 'white' ? 'bg-white' : 'bg-[#F4F5F7]';

  return (
    <section className={`${bgClass} py-16 text-neutral-950 sm:py-20`}>
      <div className="mx-auto max-w-5xl px-4 sm:px-6">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-balance text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
            {title}
          </h2>
          <p className="mt-3 text-base leading-relaxed text-neutral-600">{subtitle}</p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="rounded-2xl border border-neutral-200 bg-white p-6 sm:p-7">
            <h3 className="text-lg font-extrabold text-neutral-950">{yesTitle}</h3>
            <ul className="mt-4 space-y-3">
              {yesItems.map((item) => (
                <li key={item} className="flex items-start gap-2.5 text-sm leading-relaxed text-neutral-700">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#FF5A1F]" strokeWidth={2.6} aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl border border-neutral-200 bg-neutral-50/70 p-6 sm:p-7">
            <h3 className="text-lg font-extrabold text-neutral-700">{noTitle}</h3>
            <ul className="mt-4 space-y-3">
              {noItems.map((item) => (
                <li key={item} className="flex items-start gap-2.5 text-sm leading-relaxed text-neutral-600">
                  <X className="mt-0.5 h-4 w-4 shrink-0 text-neutral-400" strokeWidth={2.4} aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
};

export interface ConversionFaqItem {
  id: string;
  question: string;
  shortAnswer: string;
  detail: string;
}

export interface ConversionFaqSectionProps {
  id?: string;
  title?: string;
  subtitle?: string;
  items: ConversionFaqItem[];
  surface?: 'white' | 'gray';
}

export const ConversionFaqSection: React.FC<ConversionFaqSectionProps> = ({
  id = 'preguntas',
  title = 'Resuelve tus dudas antes de empezar',
  subtitle,
  items,
  surface = 'white',
}) => {
  const [openId, setOpenId] = useState<string | null>(items[0]?.id ?? null);
  const bgClass = surface === 'white' ? 'bg-white' : 'bg-[#F4F5F7]';

  return (
    <section id={id} className={`${bgClass} py-16 text-neutral-950 sm:py-20`}>
      <div className="mx-auto max-w-4xl px-4 sm:px-6">
        <div className="text-center">
          <h2 className="text-balance text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
            {title}
          </h2>
          {subtitle && (
            <p className="mt-3 text-base leading-relaxed text-neutral-600">{subtitle}</p>
          )}
        </div>

        <div className="mt-10 divide-y divide-neutral-200 border-y border-neutral-200 bg-white rounded-2xl border px-4 sm:px-6">
          {items.map((faq) => {
            const isOpen = openId === faq.id;
            return (
              <div key={faq.id}>
                <button
                  type="button"
                  onClick={() => setOpenId((prev) => (prev === faq.id ? null : faq.id))}
                  aria-expanded={isOpen}
                  className="flex w-full cursor-pointer items-center justify-between gap-4 py-5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#FF5A1F]"
                >
                  <div className="flex flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-0">
                    <span className="text-base font-bold text-neutral-950 sm:w-[44%] sm:pr-5">
                      {faq.question}
                    </span>
                    <span className="text-sm text-neutral-600 sm:flex-1 sm:border-l sm:border-neutral-200 sm:pl-5 sm:text-[15px]">
                      {faq.shortAnswer}
                    </span>
                  </div>
                  <ChevronDown
                    className={`h-5 w-5 shrink-0 text-neutral-500 transition-transform duration-150 ${
                      isOpen ? 'rotate-180 text-[#FF5A1F]' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {isOpen && (
                  <div className="pb-5 pr-6 text-sm leading-relaxed text-neutral-600 sm:pl-[calc(44%+1.25rem)]">
                    {faq.detail}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
