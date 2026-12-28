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
    <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#141110] via-[#1C1410] to-[#111216] border border-[#FF5A1F]/40 px-4 py-3.5 sm:px-5 sm:py-4 shadow-[0_14px_36px_rgba(0,0,0,0.45)]">
      {/* Subtle warm ribbon glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-10 -top-10 w-36 h-36 rounded-full bg-[#FF5A1F]/22 blur-2xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-10 -bottom-10 w-36 h-36 rounded-full bg-amber-400/15 blur-2xl"
      />

      <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-white font-extrabold text-sm sm:text-[15px] leading-tight tracking-tight">
            <Clock className="w-4 h-4 text-[#FF5A1F] shrink-0" />
            <span>Oferta Especial Plan PRO</span>
          </div>
          <p className="text-[11px] sm:text-xs text-zinc-300 mt-1">
            Válida hasta el{' '}
            <strong className="text-amber-300 font-semibold">{countdown.formattedDeadline}</strong>
            {' · '}Termina en
          </p>
        </div>

        <div
          className="flex items-start gap-1.5 sm:gap-2 tabular-nums shrink-0"
          aria-label={`La oferta termina en ${countdown.days} días, ${countdown.hours} horas, ${countdown.minutes} minutos y ${countdown.seconds} segundos`}
        >
          {showDays && (
            <>
              <div className="flex flex-col items-center">
                <div className="min-w-[40px] sm:min-w-[44px] h-10 sm:h-11 px-1.5 rounded-lg bg-[#242022] border border-white/12 flex items-center justify-center text-lg sm:text-xl font-extrabold text-white shadow-inner">
                  {pad2(countdown.days)}
                </div>
                <span className="text-[10px] font-medium text-zinc-400 mt-1">días</span>
              </div>
              <span className="text-[#FF5A1F] font-black text-base pt-2">:</span>
            </>
          )}

          <div className="flex flex-col items-center">
            <div className="min-w-[40px] sm:min-w-[44px] h-10 sm:h-11 px-1.5 rounded-lg bg-[#242022] border border-white/12 flex items-center justify-center text-lg sm:text-xl font-extrabold text-white shadow-inner">
              {pad2(countdown.hours)}
            </div>
            <span className="text-[10px] font-medium text-zinc-400 mt-1">hrs</span>
          </div>

          <span className="text-[#FF5A1F] font-black text-base pt-2">:</span>

          <div className="flex flex-col items-center">
            <div className="min-w-[40px] sm:min-w-[44px] h-10 sm:h-11 px-1.5 rounded-lg bg-[#242022] border border-white/12 flex items-center justify-center text-lg sm:text-xl font-extrabold text-white shadow-inner">
              {pad2(countdown.minutes)}
            </div>
            <span className="text-[10px] font-medium text-zinc-400 mt-1">min</span>
          </div>

          <span className="text-[#FF5A1F] font-black text-base pt-2">:</span>

          <div className="flex flex-col items-center">
            <div className="min-w-[40px] sm:min-w-[44px] h-10 sm:h-11 px-1.5 rounded-lg bg-[#242022] border border-white/12 flex items-center justify-center text-lg sm:text-xl font-extrabold text-white shadow-inner">
              {pad2(countdown.seconds)}
            </div>
            <span className="text-[10px] font-medium text-zinc-400 mt-1">seg</span>
          </div>
        </div>
      </div>
    </div>
  );
};
