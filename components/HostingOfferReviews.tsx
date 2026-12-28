import React, { useState } from 'react';
import { Star, ThumbsUp, CheckCircle2, Facebook, ChevronDown, ChevronUp } from 'lucide-react';
import {
  HostingOfferReview,
  OFFER_RATING_SUMMARY,
} from '../config/hostingOfferContent';

interface HostingOfferReviewsProps {
  reviews: HostingOfferReview[];
}

const INITIAL_VISIBLE_COUNT = 6;

const AvatarWithFallback: React.FC<{
  src: string;
  name: string;
  sizeClass: string;
}> = ({ src, name, sizeClass }) => {
  const [failed, setFailed] = useState(false);

  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  if (failed || !src) {
    return (
      <div
        aria-hidden="true"
        className={`${sizeClass} rounded-full bg-[#FF5A1F]/15 text-[#C2410C] font-bold text-sm flex items-center justify-center shrink-0 border border-gray-200`}
      >
        {initials}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${sizeClass} rounded-full object-cover shrink-0 border border-gray-200`}
    />
  );
};

const StarRow: React.FC<{ rating: number; size?: 'sm' | 'md' }> = ({ rating, size = 'sm' }) => {
  const iconClass = size === 'md' ? 'w-5 h-5' : 'w-4 h-4 sm:w-5 sm:h-5';
  return (
    <div className="inline-flex items-center gap-0.5" aria-label={`${rating} de 5 estrellas`}>
      {[1, 2, 3, 4, 5].map((starIndex) => (
        <Star
          key={starIndex}
          className={`${iconClass} ${
            starIndex <= rating
              ? 'text-[#F59E0B] fill-[#F59E0B]'
              : 'text-gray-300 fill-gray-200'
          }`}
        />
      ))}
    </div>
  );
};

export const HostingOfferReviews: React.FC<HostingOfferReviewsProps> = ({ reviews }) => {
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});
  const [showAll, setShowAll] = useState(false);

  const toggleLike = (id: string) => {
    setLikedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const visibleReviews = showAll ? reviews : reviews.slice(0, INITIAL_VISIBLE_COUNT);
  const remainingCount = Math.max(0, reviews.length - INITIAL_VISIBLE_COUNT);

  return (
    <section id="resenas" className="scroll-mt-24 space-y-8">
      {/* Editorial Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
        <div className="space-y-3 max-w-2xl">
          <p className="text-sm font-extrabold uppercase tracking-[0.18em] text-[#FF5A1F]">
            Experiencias reales
          </p>
          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-white leading-[1.1]">
            Opiniones de la comunidad
          </h2>
          <p className="text-lg sm:text-xl text-zinc-300 leading-relaxed">
            Personas que activaron su Plan PRO con esta alianza y ya están aplicando el método en
            sus proyectos.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-white/[0.04] border border-white/10 px-5 py-4 tabular-nums shrink-0">
          <span className="text-4xl sm:text-5xl font-black text-white leading-none">
            {OFFER_RATING_SUMMARY.score}
          </span>
          <div className="space-y-1">
            <StarRow rating={5} size="md" />
            <p className="text-sm sm:text-base text-zinc-200 font-semibold">
              {OFFER_RATING_SUMMARY.totalReviewsCount} reseñas verificadas
            </p>
          </div>
        </div>
      </div>

      {/* Facebook-style Reviews Container with 5-star cards */}
      <div className="w-full bg-white text-[#1C1E21] rounded-2xl border border-gray-200 shadow-2xl p-5 sm:p-8 text-left">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-4 mb-6">
          <span className="font-bold text-base sm:text-lg text-[#1C1E21] tabular-nums">
            {OFFER_RATING_SUMMARY.totalReviewsCount} reseñas verificadas
          </span>
          <div className="flex items-center gap-2 text-sm text-gray-600 font-semibold">
            <Facebook className="w-4 h-4 text-[#1877F2]" />
            <span>Reseñas destacadas de miembros PRO</span>
          </div>
        </div>

        {/* Review Cards */}
        <div className="space-y-6">
          {visibleReviews.map((review) => {
            const isReviewLiked = !!likedIds[review.id];
            const reviewLikesCount = review.likes + (isReviewLiked ? 1 : 0);
            const isReplyLiked = review.reply ? !!likedIds[review.reply.id] : false;
            const replyLikesCount = review.reply
              ? review.reply.likes + (isReplyLiked ? 1 : 0)
              : 0;

            return (
              <article
                key={review.id}
                className="rounded-2xl border border-gray-200/90 bg-[#FAFBFD] p-5 sm:p-6 transition-colors hover:border-gray-300"
              >
                {/* Top row: 5 stars + timestamp */}
                <div className="flex items-center justify-between gap-2 mb-3">
                  <StarRow rating={review.rating} size="sm" />
                  <span className="text-sm text-[#65676B]">{review.time}</span>
                </div>

                {/* Bold headline + body */}
                <h3 className="text-lg sm:text-xl font-extrabold text-[#1C1E21] leading-snug">
                  {review.title}
                </h3>
                <p className="text-base sm:text-[1.0625rem] text-[#26292E] leading-relaxed mt-2">
                  {review.comment}
                </p>

                {/* Author + Verified Buyer + Facebook Reaction row */}
                <div className="mt-5 pt-4 border-t border-gray-200/80 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <AvatarWithFallback
                      src={review.avatar}
                      name={review.name}
                      sizeClass="w-12 h-12"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-base text-[#385898]">{review.name}</span>
                        <span className="text-sm text-gray-400">·</span>
                        <span className="text-sm sm:text-[15px] text-[#65676B] truncate">
                          {review.location}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 text-sm font-semibold text-emerald-700">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>{review.verifiedLabel}</span>
                      </div>
                    </div>
                  </div>

                  {/* Facebook-style Like bar */}
                  <div className="flex items-center gap-2.5 text-sm text-[#65676B] tabular-nums">
                    <button
                      type="button"
                      onClick={() => toggleLike(review.id)}
                      className={`font-semibold hover:underline cursor-pointer ${
                        isReviewLiked ? 'text-[#1877F2]' : 'text-[#385898]'
                      }`}
                    >
                      {isReviewLiked ? 'Te gusta' : 'Me gusta'}
                    </button>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1.5 text-[#65676B]">
                      <span className="w-5 h-5 rounded-full bg-[#1877F2] inline-flex items-center justify-center text-white">
                        <ThumbsUp className="w-3 h-3 fill-white" />
                      </span>
                      <span className="font-medium">{reviewLikesCount}</span>
                    </span>
                  </div>
                </div>

                {/* Optional Author Reply */}
                {review.reply && (
                  <div className="mt-4 pl-3.5 sm:pl-5 border-l-2 border-gray-200 flex items-start gap-3">
                    <AvatarWithFallback
                      src={review.reply.avatar}
                      name={review.reply.name}
                      sizeClass="w-10 h-10"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="bg-[#F0F2F5] rounded-2xl px-4 py-3.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-[15px] text-[#385898]">
                            {review.reply.name}
                          </span>
                          <span className="text-xs font-bold px-2 py-0.5 rounded bg-[#1877F2]/10 text-[#1877F2]">
                            {review.reply.role}
                          </span>
                        </div>
                        <p className="text-[15px] sm:text-base text-[#1C1E21] leading-relaxed mt-1">
                          {review.reply.text}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 mt-1.5 px-2 text-sm text-[#65676B] tabular-nums">
                        <button
                          type="button"
                          onClick={() => toggleLike(review.reply!.id)}
                          className={`font-semibold hover:underline cursor-pointer ${
                            isReplyLiked ? 'text-[#1877F2]' : 'text-[#385898]'
                          }`}
                        >
                          Me gusta
                        </button>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-4 h-4 rounded-full bg-[#1877F2] inline-flex items-center justify-center text-white">
                            <ThumbsUp className="w-2.5 h-2.5 fill-white" />
                          </span>
                          <span>{replyLikesCount}</span>
                        </span>
                        <span>·</span>
                        <span>{review.reply.time}</span>
                      </div>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>

        {/* Progressive Expand / Collapse Control */}
        {remainingCount > 0 && (
          <div className="mt-7 text-center">
            <button
              type="button"
              onClick={() => setShowAll((prev) => !prev)}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 text-[#1C1E21] font-bold text-base transition-colors cursor-pointer"
            >
              {showAll ? (
                <>
                  <span>Mostrar menos reseñas</span>
                  <ChevronUp className="w-5 h-5" />
                </>
              ) : (
                <>
                  <span>Ver más reseñas ({remainingCount} más)</span>
                  <ChevronDown className="w-5 h-5" />
                </>
              )}
            </button>
          </div>
        )}

        {/* Footer attribution */}
        <div className="mt-7 pt-4 border-t border-gray-200 flex items-center justify-between text-xs sm:text-sm text-gray-500">
          <span className="flex items-center gap-1.5">
            <Facebook className="w-4 h-4 text-[#1877F2]" />
            Opiniones verificadas de la comunidad
          </span>
          <span>Aprende.Marketing</span>
        </div>
      </div>
    </section>
  );
};
