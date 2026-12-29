// services/hostingVideoTracker.ts
// Motor puro y testeable de medición de reproducción efectiva de video para /hosting y /oferta.
// Evita contabilizar saltos manuales (scrubbing/seeking) como tiempo visto o hitos completados.

export type HostingVideoPlacement = 'hero_main_video' | 'purchase_guide_modal_video';
export type HostingVideoMilestone = 25 | 50 | 75;

export interface HostingVideoStartPayload {
  videoId: string;
  placement: HostingVideoPlacement;
  durationSec: number;
  autoplay: boolean;
}

export interface HostingVideoProgressPayload {
  videoId: string;
  placement: HostingVideoPlacement;
  milestonePct: HostingVideoMilestone;
  maxPositionPct: number;
  maxPositionSec: number;
  effectiveWatchSec: number;
  durationSec: number;
}

export interface HostingVideoCompletePayload {
  videoId: string;
  placement: HostingVideoPlacement;
  maxPositionPct: number;
  maxPositionSec: number;
  effectiveWatchSec: number;
  durationSec: number;
}

export interface HostingVideoTrackerCallbacks {
  onStart: (payload: HostingVideoStartPayload) => void;
  onProgress: (payload: HostingVideoProgressPayload) => void;
  onComplete: (payload: HostingVideoCompletePayload) => void;
}

export interface HostingVideoTrackerOptions {
  videoId: string;
  placement: HostingVideoPlacement;
  autoplay?: boolean;
  callbacks: HostingVideoTrackerCallbacks;
}

export interface HostingVideoSnapshot {
  videoId: string;
  placement: HostingVideoPlacement;
  started: boolean;
  completed: boolean;
  durationSec: number;
  effectiveWatchSec: number;
  uniqueWatchedSec: number;
  maxWatchedPositionSec: number;
  effectiveCoveragePct: number;
  emittedMilestones: HostingVideoMilestone[];
}

const MILESTONES: readonly HostingVideoMilestone[] = [25, 50, 75];
const MIN_COMPLETE_COVERAGE_PCT_ON_END = 85;
const AUTO_COMPLETE_COVERAGE_PCT = 95;
const MIN_ALLOWED_DELTA_SEC = 1.75;
const JITTER_ALLOWANCE_SEC = 1.25;

/**
 * Combina un nuevo segmento [start, end] dentro de una lista ordenada y disjunta de intervalos vistos.
 */
export const mergeWatchedSegment = (
  segments: Array<[number, number]>,
  startSec: number,
  endSec: number
): Array<[number, number]> => {
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) {
    return segments;
  }

  const normalizedStart = Math.max(0, startSec);
  const normalizedEnd = Math.max(normalizedStart, endSec);
  if (normalizedEnd <= normalizedStart) return segments;

  const combined = [...segments, [normalizedStart, normalizedEnd] as [number, number]].sort(
    (a, b) => a[0] - b[0]
  );

  const merged: Array<[number, number]> = [];
  for (const [segStart, segEnd] of combined) {
    if (merged.length === 0) {
      merged.push([segStart, segEnd]);
      continue;
    }
    const last = merged[merged.length - 1];
    // Tolerancia de 0.35s para pequeños redondeos de muestreo entre ticks
    if (segStart <= last[1] + 0.35) {
      last[1] = Math.max(last[1], segEnd);
    } else {
      merged.push([segStart, segEnd]);
    }
  }

  return merged;
};

export const sumWatchedSegments = (segments: Array<[number, number]>): number =>
  segments.reduce((acc, [s, e]) => acc + Math.max(0, e - s), 0);

const clampInt = (value: number, min: number, max: number): number => {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
};

export class HostingVideoWatchTracker {
  private readonly videoId: string;
  private readonly placement: HostingVideoPlacement;
  private readonly autoplay: boolean;
  private readonly callbacks: HostingVideoTrackerCallbacks;

  private started = false;
  private completed = false;
  private durationSec = 0;
  private effectiveWatchSec = 0;
  private maxWatchedPositionSec = 0;
  private watchedSegments: Array<[number, number]> = [];
  private emittedMilestones = new Set<HostingVideoMilestone>();

  private lastSampleMediaSec: number | null = null;
  private lastSampleWallMs: number | null = null;

  constructor(options: HostingVideoTrackerOptions) {
    this.videoId = options.videoId;
    this.placement = options.placement;
    this.autoplay = Boolean(options.autoplay);
    this.callbacks = options.callbacks;
  }

  public onPlay(currentTimeSec: number, durationSec: number, nowMs: number = Date.now()): void {
    this.updateDuration(durationSec);

    if (!this.started) {
      this.started = true;
      this.callbacks.onStart({
        videoId: this.videoId,
        placement: this.placement,
        durationSec: clampInt(this.durationSec, 0, 7200),
        autoplay: this.autoplay
      });
    }

    const safeTime = this.clampMediaTime(currentTimeSec);
    this.lastSampleMediaSec = safeTime;
    this.lastSampleWallMs = nowMs;
  }

  /**
   * Llamar periódicamente (~500ms) únicamente mientras el reproductor está en estado PLAYING.
   * Rechaza saltos manuales (adelante o atrás) para no inflar `effectiveWatchSec` ni disparar hitos falsos.
   */
  public onPlayingSample(
    currentTimeSec: number,
    durationSec: number,
    playbackRate: number = 1,
    nowMs: number = Date.now()
  ): void {
    this.updateDuration(durationSec);

    if (!this.started) {
      this.onPlay(currentTimeSec, durationSec, nowMs);
      return;
    }

    const safeTime = this.clampMediaTime(currentTimeSec);
    const safeRate =
      Number.isFinite(playbackRate) && playbackRate > 0
        ? Math.max(0.25, Math.min(4, playbackRate))
        : 1;

    if (this.lastSampleMediaSec === null || this.lastSampleWallMs === null) {
      this.lastSampleMediaSec = safeTime;
      this.lastSampleWallMs = nowMs;
      return;
    }

    const wallElapsedSec = Math.max(0, (nowMs - this.lastSampleWallMs) / 1000);
    const mediaDeltaSec = safeTime - this.lastSampleMediaSec;

    // Si el tab estuvo inactivo o hubo salto manual (mediaDelta > tiempo real esperado * velocidad + jitter),
    // NO se contabiliza el salto como tiempo visto.
    const maxAllowedMediaDelta = Math.max(
      MIN_ALLOWED_DELTA_SEC,
      wallElapsedSec * safeRate + JITTER_ALLOWANCE_SEC
    );

    if (mediaDeltaSec > 0 && mediaDeltaSec <= maxAllowedMediaDelta) {
      this.effectiveWatchSec += mediaDeltaSec;
      this.watchedSegments = mergeWatchedSegment(
        this.watchedSegments,
        this.lastSampleMediaSec,
        safeTime
      );
      if (safeTime > this.maxWatchedPositionSec) {
        this.maxWatchedPositionSec = safeTime;
      }
      this.evaluateMilestonesAndCompletion(false);
    }

    // Siempre actualizamos el ancla de muestreo para continuar midiendo tras un seek o pausa
    this.lastSampleMediaSec = safeTime;
    this.lastSampleWallMs = nowMs;
  }

  /**
   * Detiene el ancla de muestreo al pausar o entrar en buffering para que el tiempo pausado
   * no permita absorber saltos posteriores.
   */
  public onPauseOrBuffer(): void {
    this.lastSampleMediaSec = null;
    this.lastSampleWallMs = null;
  }

  /**
   * Maneja el evento ENDED del reproductor.
   * Completa el último fragmento legítimo si el usuario estaba llegando al final sin saltar,
   * pero NO emite `hosting_video_complete` si el usuario saltó casi todo el video.
   */
  public onEnded(durationSec: number, playbackRate: number = 1, nowMs: number = Date.now()): void {
    this.updateDuration(durationSec);

    if (
      this.started &&
      this.durationSec > 0 &&
      this.lastSampleMediaSec !== null &&
      this.lastSampleWallMs !== null
    ) {
      const remainingDelta = this.durationSec - this.lastSampleMediaSec;
      const wallElapsedSec = Math.max(0, (nowMs - this.lastSampleWallMs) / 1000);
      const safeRate =
        Number.isFinite(playbackRate) && playbackRate > 0
          ? Math.max(0.25, Math.min(4, playbackRate))
          : 1;
      const maxAllowedMediaDelta = Math.max(
        MIN_ALLOWED_DELTA_SEC,
        wallElapsedSec * safeRate + JITTER_ALLOWANCE_SEC
      );

      if (remainingDelta > 0 && remainingDelta <= maxAllowedMediaDelta) {
        this.effectiveWatchSec += remainingDelta;
        this.watchedSegments = mergeWatchedSegment(
          this.watchedSegments,
          this.lastSampleMediaSec,
          this.durationSec
        );
        this.maxWatchedPositionSec = Math.max(this.maxWatchedPositionSec, this.durationSec);
      }
    }

    this.lastSampleMediaSec = null;
    this.lastSampleWallMs = null;

    this.evaluateMilestonesAndCompletion(true);
  }

  public getSnapshot(): HostingVideoSnapshot {
    const uniqueWatchedSec = sumWatchedSegments(this.watchedSegments);
    const effectiveCoveragePct =
      this.durationSec > 0 ? Math.min(100, Math.round((uniqueWatchedSec / this.durationSec) * 100)) : 0;

    return {
      videoId: this.videoId,
      placement: this.placement,
      started: this.started,
      completed: this.completed,
      durationSec: clampInt(this.durationSec, 0, 7200),
      effectiveWatchSec: clampInt(this.effectiveWatchSec, 0, 14400),
      uniqueWatchedSec: clampInt(uniqueWatchedSec, 0, 7200),
      maxWatchedPositionSec: clampInt(this.maxWatchedPositionSec, 0, 7200),
      effectiveCoveragePct,
      emittedMilestones: Array.from(this.emittedMilestones).sort((a, b) => a - b)
    };
  }

  private updateDuration(durationSec: number): void {
    if (Number.isFinite(durationSec) && durationSec > 0) {
      this.durationSec = Math.min(7200, durationSec);
    }
  }

  private clampMediaTime(currentTimeSec: number): number {
    if (!Number.isFinite(currentTimeSec) || currentTimeSec < 0) return 0;
    if (this.durationSec > 0) {
      return Math.min(this.durationSec, currentTimeSec);
    }
    return Math.min(7200, currentTimeSec);
  }

  private evaluateMilestonesAndCompletion(isEnded: boolean): void {
    if (!this.started || this.durationSec <= 0) return;

    const uniqueWatchedSec = sumWatchedSegments(this.watchedSegments);
    const effectiveCoveragePct = Math.min(100, (uniqueWatchedSec / this.durationSec) * 100);
    const rawMaxPosPct = Math.min(100, (this.maxWatchedPositionSec / this.durationSec) * 100);

    const roundedDuration = clampInt(this.durationSec, 1, 7200);
    const roundedMaxPosSec = clampInt(this.maxWatchedPositionSec, 0, roundedDuration);
    const roundedEffectiveWatchSec = clampInt(this.effectiveWatchSec, 0, 14400);

    for (const milestone of MILESTONES) {
      if (this.emittedMilestones.has(milestone)) continue;
      // Exige cobertura real >= hito (evita que saltar directo al 80% dispare 25/50/75)
      if (effectiveCoveragePct >= milestone && rawMaxPosPct >= milestone) {
        this.emittedMilestones.add(milestone);
        const reportedMaxPosPct = clampInt(Math.max(milestone, rawMaxPosPct), milestone, 100);
        this.callbacks.onProgress({
          videoId: this.videoId,
          placement: this.placement,
          milestonePct: milestone,
          maxPositionPct: reportedMaxPosPct,
          maxPositionSec: roundedMaxPosSec,
          effectiveWatchSec: roundedEffectiveWatchSec,
          durationSec: roundedDuration
        });
      }
    }

    if (!this.completed) {
      const qualifiesOnEnd = isEnded && effectiveCoveragePct >= MIN_COMPLETE_COVERAGE_PCT_ON_END;
      const qualifiesByCoverage = effectiveCoveragePct >= AUTO_COMPLETE_COVERAGE_PCT;

      if (qualifiesOnEnd || qualifiesByCoverage) {
        this.completed = true;
        const reportedMaxPosPct = clampInt(Math.max(90, rawMaxPosPct), 90, 100);
        this.callbacks.onComplete({
          videoId: this.videoId,
          placement: this.placement,
          maxPositionPct: reportedMaxPosPct,
          maxPositionSec: roundedMaxPosSec,
          effectiveWatchSec: roundedEffectiveWatchSec,
          durationSec: roundedDuration
        });
      }
    }
  }
}
