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
        className={`${sizeClass} rounded-full bg-[#FF5A1F]/15 text-[#C2410C] font-bold text-xs flex items-center justify-center shrink-0 border border-gray-200`}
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
  const iconClass = size === 'md' ? 'w-5 h-5' : 'w-4 h-4';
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
    <section id="resenas" className="scroll-mt-24 space-y-6">
      {/* Header matching Reference Image 3: Reseñas de clientes + 4,9 ★★★★★ + total */}
      <div className="text-center space-y-2.5">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#FF5A1F]">
          Opiniones reales de nuestra comunidad
        </p>
        <h2 className="text-2xl sm:text-4xl font-black tracking-tight text-white">
          Reseñas de clientes
        </h2>
        <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3 pt-1 tabular-nums">
          <span className="text-3xl sm:text-4xl font-black text-white leading-none">
            {OFFER_RATING_SUMMARY.score}
          </span>
          <StarRow rating={5} size="md" />
          <span className="text-sm sm:text-base text-zinc-300 font-medium">
            {OFFER_RATING_SUMMARY.totalReviewsCount} reseñas verificadas
          </span>
        </div>
      </div>

      {/* Facebook-style Reviews Container with 5-star cards */}
      <div className="w-full bg-white text-[#1C1E21] rounded-2xl border border-gray-200 shadow-2xl p-4 sm:p-7 text-left">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-3.5 mb-5">
          <div className="flex items-center gap-2">
            <span className="font-bold text-sm sm:text-base text-[#1C1E21] tabular-nums">
              {OFFER_RATING_SUMMARY.totalReviewsCount} reseñas verificadas
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-gray-500 font-semibold">
            <Facebook className="w-3.5 h-3.5 text-[#1877F2]" />
            <span>Reseñas destacadas de miembros PRO</span>
          </div>
        </div>

        {/* Review Cards Grid */}
        <div className="space-y-5">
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
                className="rounded-2xl border border-gray-200/90 bg-[#FAFBFD] p-4 sm:p-5 transition-colors hover:border-gray-300"
              >
                {/* Top row: 5 stars + timestamp */}
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <StarRow rating={review.rating} size="sm" />
                  <span className="text-xs text-[#65676B]">{review.time}</span>
                </div>

                {/* Bold headline + body (Reference Image 3 rhythm) */}
                <h3 className="text-[15px] sm:text-base font-extrabold text-[#1C1E21] leading-snug">
                  {review.title}
                </h3>
                <p className="text-[13.5px] sm:text-sm text-[#2D3035] leading-relaxed mt-1.5">
                  {review.comment}
                </p>

                {/* Author + Verified Buyer + Facebook Reaction row */}
                <div className="mt-4 pt-3 border-t border-gray-200/80 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <AvatarWithFallback
                      src={review.avatar}
                      name={review.name}
                      sizeClass="w-10 h-10 sm:w-11 sm:h-11"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-[13px] sm:text-sm text-[#385898]">
                          {review.name}
                        </span>
                        <span className="text-xs text-gray-400">·</span>
                        <span className="text-xs text-[#65676B] truncate">{review.location}</span>
                      </div>
                      <div className="flex items-center gap-1 mt-0.5 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>{review.verifiedLabel}</span>
                      </div>
                    </div>
                  </div>

                  {/* Facebook-style Like bar */}
                  <div className="flex items-center gap-2.5 text-xs text-[#65676B] tabular-nums">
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
                    <span className="inline-flex items-center gap-1 text-[#65676B]">
                      <span className="w-4 h-4 rounded-full bg-[#1877F2] inline-flex items-center justify-center text-white">
                        <ThumbsUp className="w-2.5 h-2.5 fill-white" />
                      </span>
                      <span>{reviewLikesCount}</span>
                    </span>
                  </div>
                </div>

                {/* Optional Author Reply (exact Facebook thread style from SocialCommentsBlock) */}
                {review.reply && (
                  <div className="mt-3.5 pl-3 sm:pl-4 border-l-2 border-gray-200 flex items-start gap-2.5">
                    <AvatarWithFallback
                      src={review.reply.avatar}
                      name={review.reply.name}
                      sizeClass="w-8 h-8 sm:w-9 sm:h-9"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="bg-[#F0F2F5] rounded-2xl px-3.5 py-2.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-[13px] sm:text-sm text-[#385898]">
                            {review.reply.name}
                          </span>
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#1877F2]/10 text-[#1877F2]">
                            {review.reply.role}
                          </span>
                        </div>
                        <p className="text-[13px] sm:text-sm text-[#1C1E21] leading-snug mt-0.5">
                          {review.reply.text}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 mt-1 px-2 text-xs text-[#65676B] tabular-nums">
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
                        <span className="inline-flex items-center gap-1">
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
          <div className="mt-6 text-center">
            <button
              type="button"
              onClick={() => setShowAll((prev) => !prev)}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 text-[#1C1E21] font-bold text-sm transition-colors cursor-pointer"
            >
              {showAll ? (
                <>
                  <span>Mostrar menos reseñas</span>
                  <ChevronUp className="w-4 h-4" />
                </>
              ) : (
                <>
                  <span>Ver más reseñas ({remainingCount} más)</span>
                  <ChevronDown className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        )}

        {/* Footer attribution matching SocialCommentsBlock */}
        <div className="mt-6 pt-3.5 border-t border-gray-200 flex items-center justify-between text-[11px] text-gray-500">
          <span className="flex items-center gap-1.5">
            <Facebook className="w-3.5 h-3.5 text-[#1877F2]" />
            Opiniones verificadas de la comunidad
          </span>
          <span>Aprende.Marketing</span>
        </div>
      </div>
    </section>
  );
};
