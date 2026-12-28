import React, { useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Play,
  CheckCircle2,
  Globe,
  Sparkles,
  Users,
  Video,
  ShieldCheck,
} from 'lucide-react';
import { HostingOfferSlide, JORGE_AVATAR_URL } from '../config/hostingOfferContent';

interface HostingOfferMediaSliderProps {
  slides: HostingOfferSlide[];
}

const FallbackVisualSlide: React.FC<{ slide: HostingOfferSlide }> = ({ slide }) => {
  const renderVisualBadge = () => {
    switch (slide.visualKey) {
      case 'savings':
        return (
          <div className="flex items-center gap-4 sm:gap-5 tabular-nums">
            <div className="rounded-xl bg-white/[0.04] border border-white/10 px-4 py-3 text-left">
              <p className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-zinc-400">
                Plan PRO anual
              </p>
              <p className="text-xl sm:text-3xl font-extrabold text-zinc-500 line-through decoration-zinc-500">
                $297
              </p>
            </div>
            <div className="rounded-xl bg-[#FF5A1F]/15 border border-[#FF5A1F]/50 px-4 py-3 text-left shadow-lg shadow-[#FF5A1F]/10">
              <p className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-[#FF8A5B]">
                Alianza DreamHost
              </p>
              <p className="text-2xl sm:text-4xl font-black text-white leading-none mt-0.5">
                ~$87 <span className="text-xs sm:text-sm font-semibold text-zinc-300">USD</span>
              </p>
            </div>
          </div>
        );

      case 'session':
        return (
          <div className="flex items-center gap-3.5 rounded-xl bg-white/[0.04] border border-white/10 px-4 py-3 w-fit">
            <img
              src={JORGE_AVATAR_URL}
              alt="Jorge Franco"
              referrerPolicy="no-referrer"
              className="w-12 h-12 sm:w-14 sm:h-14 rounded-full object-cover border-2 border-[#FF5A1F]/70 shrink-0"
            />
            <div className="text-left">
              <p className="text-sm sm:text-base font-bold text-white leading-tight">Jorge Franco</p>
              <p className="text-xs text-zinc-300">Fundador · Sesión 1-a-1 incluida</p>
            </div>
          </div>
        );

      case 'domain':
        return (
          <div className="inline-flex items-center gap-2.5 rounded-xl bg-[#0D1612] border border-emerald-500/35 px-4 py-2.5 text-left">
            <Globe className="w-5 h-5 text-[#00DF8F] shrink-0" />
            <span className="font-mono text-sm sm:text-base font-semibold text-white">
              https://www.tunegocio.com
            </span>
          </div>
        );

      case 'platform':
        return (
          <div className="inline-flex items-center gap-2.5 rounded-xl bg-[#FF5A1F]/12 border border-[#FF5A1F]/35 px-4 py-2.5 text-left">
            <Sparkles className="w-5 h-5 text-[#FF5A1F] shrink-0" />
            <span className="text-xs sm:text-sm font-bold text-white">
              Plan PRO desbloqueado · 12 meses sin costo extra
            </span>
          </div>
        );

      case 'community':
      default:
        return (
          <div className="inline-flex items-center gap-2.5 rounded-xl bg-emerald-500/12 border border-emerald-500/35 px-4 py-2.5 text-left">
            <Users className="w-5 h-5 text-[#00DF8F] shrink-0" />
            <span className="text-xs sm:text-sm font-bold text-white">
              Soporte directo + Comunidad privada Aprende.Marketing
            </span>
          </div>
        );
    }
  };

  return (
    <div className="relative w-full h-full bg-gradient-to-br from-[#161820] via-[#101218] to-[#0B0C10] p-6 sm:p-8 lg:p-10 flex flex-col justify-between overflow-hidden select-none">
      {/* Subtle editorial radial accent */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-20 -right-20 w-72 h-72 rounded-full bg-[#FF5A1F]/16 blur-[90px]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -left-16 w-64 h-64 rounded-full bg-emerald-500/10 blur-[90px]"
      />

      <div className="relative z-10 flex items-center justify-between gap-3">
        <span className="text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.18em] text-[#FF5A1F]">
          {slide.eyebrow || 'Aprende.Marketing PRO'}
        </span>
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-400">
          <ShieldCheck className="w-3.5 h-3.5 text-[#00DF8F]" />
          <span>Oferta oficial</span>
        </span>
      </div>

      <div className="relative z-10 my-auto py-3 space-y-3 sm:space-y-4 max-w-xl">
        <h3 className="text-xl sm:text-2xl lg:text-[1.75rem] font-black text-white leading-[1.16] tracking-tight text-balance">
          {slide.headline}
        </h3>
        {slide.subcopy && (
          <p className="text-xs sm:text-sm lg:text-[0.95rem] text-zinc-300 leading-relaxed max-w-lg">
            {slide.subcopy}
          </p>
        )}
        <div className="pt-1">{renderVisualBadge()}</div>
      </div>

      {slide.highlights && slide.highlights.length > 0 && (
        <div className="relative z-10 flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-3 border-t border-white/[0.08]">
          {slide.highlights.map((item, idx) => (
            <div key={idx} className="inline-flex items-center gap-1.5 text-xs sm:text-[13px] text-zinc-200 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#00DF8F] shrink-0" />
              <span>{item}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const HostingOfferMediaSlider: React.FC<HostingOfferMediaSliderProps> = ({ slides }) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [isVideoPlaying, setIsVideoPlaying] = useState(false);
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>({});
  const [ytThumbFallback, setYtThumbFallback] = useState(false);
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);

  const activeSlide = slides[activeIndex] || slides[0];
  const totalSlides = slides.length;

  const goToSlide = (nextIndex: number) => {
    const normalized = (nextIndex + totalSlides) % totalSlides;
    if (normalized !== activeIndex) {
      setIsVideoPlaying(false);
      setActiveIndex(normalized);
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (touchStartX.current === null || touchStartY.current === null) return;
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    const dy = e.changedTouches[0].clientY - touchStartY.current;
    touchStartX.current = null;
    touchStartY.current = null;

    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) {
        goToSlide(activeIndex + 1);
      } else {
        goToSlide(activeIndex - 1);
      }
    }
  };

  const youtubePosterUrl = activeSlide.youtubeId
    ? ytThumbFallback
      ? `https://i.ytimg.com/vi/${activeSlide.youtubeId}/hqdefault.jpg`
      : `https://i.ytimg.com/vi/${activeSlide.youtubeId}/maxresdefault.jpg`
    : '';

  const hasCustomImage =
    activeSlide.type === 'image' &&
    Boolean(activeSlide.imageUrl && activeSlide.imageUrl.trim().length > 0) &&
    !failedThumbIds[activeSlide.id];

  return (
    <div className="w-full space-y-3">
      {/* Main Media Stage */}
      <div
        className="relative w-full aspect-video rounded-2xl overflow-hidden bg-[#121318] border border-white/12 shadow-[0_24px_70px_rgba(0,0,0,0.65)] group"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        {activeSlide.type === 'video' && activeSlide.youtubeId ? (
          isVideoPlaying ? (
            <iframe
              src={`https://www.youtube.com/embed/${activeSlide.youtubeId}?autoplay=1&rel=0&modestbranding=1`}
              title="¡Hagamos realidad tu negocio digital! - Aprende.Marketing"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
              className="w-full h-full border-0"
            />
          ) : (
            <button
              type="button"
              onClick={() => setIsVideoPlaying(true)}
              aria-label="Reproducir video explicativo de la oferta"
              className="relative w-full h-full block text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F]"
            >
              <img
                src={youtubePosterUrl}
                alt="Video explicativo de la oferta Plan PRO + Hosting DreamHost"
                referrerPolicy="no-referrer"
                onError={() => setYtThumbFallback(true)}
                className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-black/20" />

              {/* Center Play Affordance */}
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-[#FF5A1F] hover:bg-[#FF6D2E] text-white flex items-center justify-center shadow-[0_14px_40px_rgba(255,90,31,0.55)] ring-4 ring-white/20 transition-transform duration-200 group-hover:scale-105">
                  <Play className="w-7 h-7 sm:w-8 sm:h-8 fill-white ml-1" />
                </span>
              </div>

              {/* Bottom Video Caption */}
              <div className="absolute bottom-3.5 left-4 right-14 flex items-center justify-between gap-3">
                <div className="text-xs sm:text-sm font-semibold text-white drop-shadow">
                  Mira primero cómo funciona esta oferta en video
                </div>
              </div>
            </button>
          )
        ) : hasCustomImage ? (
          <img
            src={activeSlide.imageUrl}
            alt={activeSlide.imageAlt || activeSlide.label}
            referrerPolicy="no-referrer"
            onError={() =>
              setFailedThumbIds((prev) => ({
                ...prev,
                [activeSlide.id]: true,
              }))
            }
            className="w-full h-full object-cover"
          />
        ) : (
          <FallbackVisualSlide slide={activeSlide} />
        )}

        {/* Slide Position Counter (subtle corner indicator when video isn't actively playing) */}
        {!isVideoPlaying && (
          <div className="pointer-events-none absolute top-3 right-3 px-2.5 py-1 rounded-md bg-black/65 backdrop-blur-sm text-[11px] font-bold text-zinc-200 tabular-nums border border-white/10">
            {activeIndex + 1} / {totalSlides}
          </div>
        )}

        {/* Left / Right Arrow Navigation */}
        <button
          type="button"
          onClick={() => goToSlide(activeIndex - 1)}
          aria-label="Slide anterior"
          className="absolute left-2.5 top-1/2 -translate-y-1/2 z-20 w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-black/65 hover:bg-black/85 border border-white/15 text-white flex items-center justify-center transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F]"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={() => goToSlide(activeIndex + 1)}
          aria-label="Siguiente slide"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 z-20 w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-black/65 hover:bg-black/85 border border-white/15 text-white flex items-center justify-center transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F]"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>

      {/* Thumbnail Strip (matching Reference Images 1 & 4) */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => goToSlide(activeIndex - 1)}
          aria-label="Anterior miniatura"
          className="hidden sm:flex w-8 h-8 rounded-lg border border-white/10 hover:border-white/25 bg-white/[0.02] hover:bg-white/[0.06] text-zinc-300 hover:text-white items-center justify-center shrink-0 transition-colors cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <div className="flex-1 flex items-center gap-2 overflow-x-auto pb-1 scrollbar-thin">
          {slides.map((slide, index) => {
            const isActive = index === activeIndex;
            const slideHasImage =
              slide.type === 'image' &&
              Boolean(slide.imageUrl && slide.imageUrl.trim().length > 0) &&
              !failedThumbIds[slide.id];
            const thumbYtUrl = slide.youtubeId
              ? `https://i.ytimg.com/vi/${slide.youtubeId}/mqdefault.jpg`
              : '';

            return (
              <button
                key={slide.id}
                type="button"
                onClick={() => goToSlide(index)}
                aria-label={`Ver ${slide.label}`}
                aria-current={isActive ? 'true' : undefined}
                className={`relative shrink-0 w-[88px] sm:w-[100px] h-[56px] sm:h-[62px] rounded-xl overflow-hidden border-2 transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] ${
                  isActive
                    ? 'border-[#FF5A1F] ring-2 ring-[#FF5A1F]/25 opacity-100'
                    : 'border-white/12 hover:border-white/30 opacity-75 hover:opacity-100'
                }`}
              >
                {slide.type === 'video' && thumbYtUrl ? (
                  <>
                    <img
                      src={thumbYtUrl}
                      alt={slide.label}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-black/40 flex flex-col items-center justify-center gap-0.5">
                      <span className="w-6 h-6 rounded-full bg-[#FF5A1F] text-white flex items-center justify-center shadow">
                        <Play className="w-3 h-3 fill-white ml-0.5" />
                      </span>
                      <span className="text-[10px] font-bold text-white leading-none">
                        {slide.thumbLabel}
                      </span>
                    </div>
                  </>
                ) : slideHasImage ? (
                  <img
                    src={slide.imageUrl}
                    alt={slide.imageAlt || slide.label}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full bg-gradient-to-br from-[#1A1C26] to-[#0E1016] px-2 flex flex-col items-center justify-center text-center gap-1">
                    {slide.visualKey === 'savings' && (
                      <span className="text-[11px] font-black text-[#FF5A1F] tabular-nums leading-none">
                        ~$87
                      </span>
                    )}
                    {slide.visualKey === 'platform' && (
                      <Sparkles className="w-3.5 h-3.5 text-[#FF5A1F]" />
                    )}
                    {slide.visualKey === 'session' && (
                      <Video className="w-3.5 h-3.5 text-[#FF5A1F]" />
                    )}
                    {slide.visualKey === 'domain' && (
                      <Globe className="w-3.5 h-3.5 text-[#00DF8F]" />
                    )}
                    {slide.visualKey === 'community' && (
                      <Users className="w-3.5 h-3.5 text-[#00DF8F]" />
                    )}
                    <span className="text-[10px] font-bold text-zinc-200 leading-tight line-clamp-1">
                      {slide.thumbLabel}
                    </span>
                  </div>
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => goToSlide(activeIndex + 1)}
          aria-label="Siguiente miniatura"
          className="hidden sm:flex w-8 h-8 rounded-lg border border-white/10 hover:border-white/25 bg-white/[0.02] hover:bg-white/[0.06] text-zinc-300 hover:text-white items-center justify-center shrink-0 transition-colors cursor-pointer"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
