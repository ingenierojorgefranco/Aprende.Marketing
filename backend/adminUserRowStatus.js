import { isProPlanSlug, isProSubscriptionCurrentlyActive } from './commercialActivityService.js';

const CANCELLED_OR_INACTIVE_SUB_STATUSES = new Set([
  'canceled',
  'cancelled',
  'expired',
  'replaced',
  'refunded',
  'revoked',
  'inactive'
]);

const toValidDate = (val) => {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * Clasifica el estado comercial visual ("semáforo") de un usuario para la tabla
 * de Usuarios Registrados en AdminPanel.
 *
 * Prioridad:
 * 1. 'pro' (verde): cualquier usuario con plan PRO vigente (mensual o anual,
 *    por suscripción activa o asignación directa vigente en plan_limits).
 * 2. 'opaque_link' (amarillo): usuario sin plan PRO vigente al que ya se le
 *    ha generado un enlace opaco de afiliado de DreamHost.
 * 3. 'normal' (estilo por defecto): resto de usuarios.
 */
export const resolveAdminUserCommercialRowStatus = ({
  planLimits = null,
  subscriptionStatus = null,
  subscriptions = [],
  hasOpaqueLink = false,
  now = new Date()
} = {}) => {
  const nowDate = toValidDate(now) || new Date();
  const normalizedUserSubStatus = String(subscriptionStatus || '').toLowerCase().trim();
  const isUserStatusCancelled = CANCELLED_OR_INACTIVE_SUB_STATUSES.has(normalizedUserSubStatus);

  const proSubs = (Array.isArray(subscriptions) ? subscriptions : []).filter((s) =>
    isProPlanSlug(s?.plan_slug || s?.plan_name)
  );

  let hasProPlan = false;
  if (proSubs.length > 0) {
    // Coherente con commercialActivityService: si existen suscripciones PRO en user_subscriptions,
    // su estado + vigencia/vencimiento prevalece sobre plan_limits desactualizado.
    hasProPlan = !isUserStatusCancelled && proSubs.some((s) => isProSubscriptionCurrentlyActive(s, nowDate));
  } else {
    const directPlanSlug =
      planLimits?.planSlug || planLimits?.planName || planLimits?.plan || null;
    const directIsPro = isProPlanSlug(directPlanSlug);
    const limitsStartAt = toValidDate(
      planLimits?.startDate ||
        planLimits?.start_date ||
        planLimits?.subscriptionDetails?.startDate ||
        planLimits?.subscriptionDetails?.start_date
    );
    const limitsExpiresAt = toValidDate(
      planLimits?.expiresAt ||
        planLimits?.expires_at ||
        planLimits?.subscriptionDetails?.expiresAt ||
        planLimits?.subscriptionDetails?.expires_at
    );

    hasProPlan =
      directIsPro &&
      !isUserStatusCancelled &&
      !(limitsStartAt && limitsStartAt.getTime() > nowDate.getTime()) &&
      !(limitsExpiresAt && limitsExpiresAt.getTime() < nowDate.getTime());
  }

  const hasOpaqueDreamhostLink = Boolean(hasOpaqueLink);
  const commercialRowStatus = hasProPlan
    ? 'pro'
    : hasOpaqueDreamhostLink
      ? 'opaque_link'
      : 'normal';

  return {
    hasProPlan,
    hasOpaqueDreamhostLink,
    commercialRowStatus
  };
};
