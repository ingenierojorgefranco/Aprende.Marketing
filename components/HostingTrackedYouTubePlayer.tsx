// components/HostingTrackedYouTubePlayer.tsx
// Reproductor YouTube con medición real mediante IFrame Player API y fallback 100% resiliente.
// Si la API de YouTube falla o está bloqueada, el iframe estándar sigue reproduciendo con normalidad.

import React, { useEffect, useId, useMemo, useRef } from 'react';
import {
  HostingVideoPlacement,
  HostingVideoWatchTracker
} from '../services/hostingVideoTracker';
import { hostingAnalytics } from '../services/hostingAnalyticsClient';

interface YouTubePlayerInstance {
  getCurrentTime?: () => number;
  getDuration?: () => number;
  getPlaybackRate?: () => number;
  getPlayerState?: () => number;
  destroy?: () => void;
}

interface YouTubeNamespace {
  Player: new (
    elementId: string,
    options: {
      events?: {
        onReady?: (event: { target: YouTubePlayerInstance }) => void;
        onStateChange?: (event: { data: number; target: YouTubePlayerInstance }) => void;
        onError?: () => void;
      };
    }
  ) => YouTubePlayerInstance;
  PlayerState?: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YouTubeNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const YT_STATE_ENDED = 0;
const YT_STATE_PLAYING = 1;
const YT_STATE_PAUSED = 2;
const YT_STATE_BUFFERING = 3;
const SAMPLE_INTERVAL_MS = 500;
const YT_API_LOAD_TIMEOUT_MS = 8000;

let ytApiPromise: Promise<YouTubeNamespace | null> | null = null;

const loadYouTubeIframeApi = (): Promise<YouTubeNamespace | null> => {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }

  if (window.YT && typeof window.YT.Player === 'function') {
    return Promise.resolve(window.YT);
  }

  if (ytApiPromise) {
    return ytApiPromise;
  }

  ytApiPromise = new Promise<YouTubeNamespace | null>((resolve) => {
    let settled = false;
    const finish = (yt: YouTubeNamespace | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      resolve(yt);
    };

    const timeoutId = window.setTimeout(() => {
      finish(window.YT && typeof window.YT.Player === 'function' ? window.YT : null);
    }, YT_API_LOAD_TIMEOUT_MS);

    const previousReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      try {
        if (typeof previousReady === 'function') {
          previousReady();
        }
      } catch {
        // noop
      }
      finish(window.YT && typeof window.YT.Player === 'function' ? window.YT : null);
    };

    try {
      const existingScript = document.querySelector<HTMLScriptElement>(
        'script[src="https://www.youtube.com/iframe_api"]'
      );
      if (!existingScript) {
        const script = document.createElement('script');
        script.src = 'https://www.youtube.com/iframe_api';
        script.async = true;
        script.onerror = () => finish(null);
        document.head.appendChild(script);
      }
    } catch {
      finish(null);
    }
  });

  return ytApiPromise;
};

export interface HostingTrackedYouTubePlayerProps {
  videoId: string;
  placement: HostingVideoPlacement;
  title: string;
  className?: string;
  autoplay?: boolean;
  trackingEnabled: boolean;
}

export const HostingTrackedYouTubePlayer: React.FC<HostingTrackedYouTubePlayerProps> = ({
  videoId,
  placement,
  title,
  className = 'w-full h-full border-0',
  autoplay = false,
  trackingEnabled
}) => {
  const reactId = useId();
  const iframeId = useMemo(
    () => `am-yt-${placement}-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`,
    [placement, reactId]
  );

  const playerRef = useRef<YouTubePlayerInstance | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const trackerRef = useRef<HostingVideoWatchTracker | null>(null);
  const activeRef = useRef<boolean>(false);
  const trackingEnabledRef = useRef<boolean>(trackingEnabled);

  trackingEnabledRef.current = trackingEnabled;

  const embedSrc = useMemo(() => {
    const params = new URLSearchParams({
      rel: '0',
      modestbranding: '1',
      enablejsapi: '1',
      playsinline: '1'
    });
    if (autoplay) {
      params.set('autoplay', '1');
    }
    if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
      params.set('origin', window.location.origin);
    }
    return `https://www.youtube.com/embed/${videoId}?${params.toString()}`;
  }, [videoId, autoplay]);

  useEffect(() => {
    const clearPolling = () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };

    if (!trackingEnabled) {
      activeRef.current = false;
      trackerRef.current = null;
      clearPolling();
      return;
    }

    let effectCancelled = false;
    activeRef.current = true;

    const tracker = new HostingVideoWatchTracker({
      videoId,
      placement,
      autoplay,
      callbacks: {
        onStart: (payload) => {
          if (!activeRef.current || !trackingEnabledRef.current) return;
          hostingAnalytics.trackVideoStart(payload);
        },
        onProgress: (payload) => {
          if (!activeRef.current || !trackingEnabledRef.current) return;
          hostingAnalytics.trackVideoProgress(payload);
        },
        onComplete: (payload) => {
          if (!activeRef.current || !trackingEnabledRef.current) return;
          hostingAnalytics.trackVideoComplete(payload);
        }
      }
    });
    trackerRef.current = tracker;

    const readPlayerMetrics = (target: YouTubePlayerInstance) => {
      try {
        const currentTime = typeof target.getCurrentTime === 'function' ? target.getCurrentTime() : 0;
        const duration = typeof target.getDuration === 'function' ? target.getDuration() : 0;
        const playbackRate =
          typeof target.getPlaybackRate === 'function' ? target.getPlaybackRate() : 1;
        return {
          currentTime: Number.isFinite(currentTime) ? currentTime : 0,
          duration: Number.isFinite(duration) ? duration : 0,
          playbackRate: Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1
        };
      } catch {
        return { currentTime: 0, duration: 0, playbackRate: 1 };
      }
    };

    const startPolling = (target: YouTubePlayerInstance) => {
      clearPolling();
      pollTimerRef.current = window.setInterval(() => {
        if (!activeRef.current || !trackingEnabledRef.current || !trackerRef.current) {
          clearPolling();
          return;
        }
        try {
          const state = typeof target.getPlayerState === 'function' ? target.getPlayerState() : -1;
          if (state !== YT_STATE_PLAYING) {
            trackerRef.current.onPauseOrBuffer();
            clearPolling();
            return;
          }
          const metrics = readPlayerMetrics(target);
          trackerRef.current.onPlayingSample(metrics.currentTime, metrics.duration, metrics.playbackRate);
        } catch {
          clearPolling();
        }
      }, SAMPLE_INTERVAL_MS);
    };

    const syncIfAlreadyPlaying = (target: YouTubePlayerInstance) => {
      if (!activeRef.current || !trackingEnabledRef.current || !trackerRef.current) return;
      try {
        const state = typeof target.getPlayerState === 'function' ? target.getPlayerState() : -1;
        if (state === YT_STATE_PLAYING) {
          const metrics = readPlayerMetrics(target);
          trackerRef.current.onPlay(metrics.currentTime, metrics.duration);
          startPolling(target);
        }
      } catch {
        // Fallback silencioso: el video sigue funcionando
      }
    };

    if (playerRef.current) {
      syncIfAlreadyPlaying(playerRef.current);
    } else {
      void loadYouTubeIframeApi().then((YT) => {
        if (effectCancelled || !activeRef.current || !trackingEnabledRef.current || !YT || typeof YT.Player !== 'function') {
          return;
        }
        const iframeEl = document.getElementById(iframeId);
        if (!iframeEl || playerRef.current) return;

        try {
          playerRef.current = new YT.Player(iframeId, {
            events: {
              onReady: (event) => {
                syncIfAlreadyPlaying(event.target);
              },
              onStateChange: (event) => {
                if (!activeRef.current || !trackingEnabledRef.current || !trackerRef.current) {
                  clearPolling();
                  return;
                }
                try {
                  const state = event.data;
                  const metrics = readPlayerMetrics(event.target);

                  if (state === YT_STATE_PLAYING) {
                    trackerRef.current.onPlay(metrics.currentTime, metrics.duration);
                    startPolling(event.target);
                  } else if (state === YT_STATE_PAUSED || state === YT_STATE_BUFFERING) {
                    trackerRef.current.onPauseOrBuffer();
                    clearPolling();
                  } else if (state === YT_STATE_ENDED) {
                    clearPolling();
                    trackerRef.current.onEnded(metrics.duration, metrics.playbackRate);
                  }
                } catch {
                  clearPolling();
                }
              },
              onError: () => {
                clearPolling();
              }
            }
          });
        } catch {
          // Si YT.Player falla, el <iframe> sigue intacto y reproducible
          clearPolling();
        }
      });
    }

    return () => {
      effectCancelled = true;
      activeRef.current = false;
      clearPolling();
      // Intencionalmente NO llamamos a player.destroy(): en YouTube IFrame API destroy()
      // reemplaza/elimina el nodo <iframe> gestionado por React, lo que rompería la reproducción
      // al revocar consentimiento o durante el doble montaje de React StrictMode.
    };
  }, [iframeId, videoId, placement, autoplay, trackingEnabled]);

  return (
    <iframe
      id={iframeId}
      src={embedSrc}
      title={title}
      className={className}
      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
      allowFullScreen
    />
  );
};
