import React, { useEffect, useMemo, useState } from 'react';
import { Clock } from 'lucide-react';
import { getCountdownParts, getOfferDeadline } from '../config/hostingOfferContent';

const pad2 = (value: number): string => String(Math.max(0, value)).padStart(2, '0');

export const HostingOfferCountdownBanner: React.FC = () => {
  const deadline = useMemo(() => getOfferDeadline(), []);
  const [countdown, setCountdown] = useState(() => getCountdownParts(deadline));

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = new Date();
      const target = deadline.getTime() > now.getTime() ? deadline : getOfferDeadline(now);
      setCountdown(getCountdownParts(target, now));
    }, 1000);

    return () => window.clearInterval(timer);
  }, [deadline]);

  const showDays = countdown.days > 0;

  return (
    <div className="w-full relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#141110] via-[#1C1410] to-[#111216] border border-[#FF5A1F]/40 px-5 py-4 sm:px-6 sm:py-5 shadow-[0_14px_36px_rgba(0,0,0,0.45)]">
      {/* Subtle warm ribbon glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-10 -top-10 w-40 h-40 rounded-full bg-[#FF5A1F]/22 blur-2xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-10 -bottom-10 w-40 h-40 rounded-full bg-amber-400/15 blur-2xl"
      />

      <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-white font-extrabold text-lg sm:text-xl leading-tight tracking-tight">
            <Clock className="w-5 h-5 text-[#FF5A1F] shrink-0" />
            <span>Oferta Especial Plan PRO</span>
          </div>
          <p className="text-sm text-zinc-200 mt-1 leading-snug">
            Válida hasta el{' '}
            <strong className="text-amber-300 font-bold whitespace-nowrap">{countdown.formattedDeadline}</strong>
            {' · '}
            <span className="whitespace-nowrap">Termina en</span>
          </p>
        </div>

        <div
          className="flex items-start gap-2 tabular-nums shrink-0"
          aria-label={`La oferta termina en ${countdown.days} días, ${countdown.hours} horas, ${countdown.minutes} minutos y ${countdown.seconds} segundos`}
        >
          {showDays && (
            <>
              <div className="flex flex-col items-center">
                <div className="min-w-[46px] sm:min-w-[52px] h-12 sm:h-[3.25rem] px-2 rounded-xl bg-[#242022] border border-white/15 flex items-center justify-center text-xl sm:text-2xl font-extrabold text-white shadow-inner">
                  {pad2(countdown.days)}
                </div>
                <span className="text-xs font-medium text-zinc-300 mt-1">días</span>
              </div>
              <span className="text-[#FF5A1F] font-black text-xl pt-2.5">:</span>
            </>
          )}

          <div className="flex flex-col items-center">
            <div className="min-w-[46px] sm:min-w-[52px] h-12 sm:h-[3.25rem] px-2 rounded-xl bg-[#242022] border border-white/15 flex items-center justify-center text-xl sm:text-2xl font-extrabold text-white shadow-inner">
              {pad2(countdown.hours)}
            </div>
            <span className="text-xs font-medium text-zinc-300 mt-1">hrs</span>
          </div>

          <span className="text-[#FF5A1F] font-black text-xl pt-2.5">:</span>

          <div className="flex flex-col items-center">
            <div className="min-w-[46px] sm:min-w-[52px] h-12 sm:h-[3.25rem] px-2 rounded-xl bg-[#242022] border border-white/15 flex items-center justify-center text-xl sm:text-2xl font-extrabold text-white shadow-inner">
              {pad2(countdown.minutes)}
            </div>
            <span className="text-xs font-medium text-zinc-300 mt-1">min</span>
          </div>

          <span className="text-[#FF5A1F] font-black text-xl pt-2.5">:</span>

          <div className="flex flex-col items-center">
            <div className="min-w-[46px] sm:min-w-[52px] h-12 sm:h-[3.25rem] px-2 rounded-xl bg-[#242022] border border-white/15 flex items-center justify-center text-xl sm:text-2xl font-extrabold text-white shadow-inner">
              {pad2(countdown.seconds)}
            </div>
            <span className="text-xs font-medium text-zinc-300 mt-1">seg</span>
          </div>
        </div>
      </div>
    </div>
  );
};
