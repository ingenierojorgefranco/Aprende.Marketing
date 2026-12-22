import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAdminUserCommercialRowStatus } from '../adminUserRowStatus.js';

const NOW = new Date('2026-12-22T12:00:00Z');

test('usuario con suscripción PRO mensual o anual vigente queda en estado pro (verde)', () => {
  const monthly = resolveAdminUserCommercialRowStatus({
    planLimits: { planName: 'Starter' },
    subscriptionStatus: 'active',
    subscriptions: [
      {
        status: 'active',
        start_date: '2026-12-01T00:00:00Z',
        expires_at: '2027-01-01T00:00:00Z',
        plan_slug: 'pro-monthly',
        plan_name: 'Plan PRO Mensual'
      }
    ],
    hasOpaqueLink: false,
    now: NOW
  });

  assert.deepEqual(monthly, {
    hasProPlan: true,
    hasOpaqueDreamhostLink: false,
    commercialRowStatus: 'pro'
  });

  const annual = resolveAdminUserCommercialRowStatus({
    planLimits: { planName: 'Pro Anual' },
    subscriptionStatus: 'active',
    subscriptions: [
      {
        status: 'active',
        start_date: '2026-06-01T00:00:00Z',
        expires_at: '2027-06-01T00:00:00Z',
        plan_slug: 'pro-annual',
        plan_name: 'Plan PRO Anual'
      }
    ],
    hasOpaqueLink: true,
    now: NOW
  });

  // Prioridad: PRO (verde) prevalece sobre enlace opaco (amarillo)
  assert.deepEqual(annual, {
    hasProPlan: true,
    hasOpaqueDreamhostLink: true,
    commercialRowStatus: 'pro'
  });
});

test('usuario con plan PRO asignado manualmente en plan_limits sin filas en user_subscriptions queda en pro (verde)', () => {
  const manualPro = resolveAdminUserCommercialRowStatus({
    planLimits: { planName: 'Pro', planSlug: 'pro', isCustom: true },
    subscriptionStatus: null,
    subscriptions: [],
    hasOpaqueLink: true,
    now: NOW
  });

  assert.deepEqual(manualPro, {
    hasProPlan: true,
    hasOpaqueDreamhostLink: true,
    commercialRowStatus: 'pro'
  });
});

test('usuario sin PRO pero con enlace opaco generado queda en opaque_link (amarillo)', () => {
  const withOpaque = resolveAdminUserCommercialRowStatus({
    planLimits: { planName: 'Starter' },
    subscriptionStatus: null,
    subscriptions: [],
    hasOpaqueLink: true,
    now: NOW
  });

  assert.deepEqual(withOpaque, {
    hasProPlan: false,
    hasOpaqueDreamhostLink: true,
    commercialRowStatus: 'opaque_link'
  });
});

test('usuario con suscripción PRO vencida cae a opaque_link si tiene enlace opaco o a normal si no tiene', () => {
  const expiredWithOpaque = resolveAdminUserCommercialRowStatus({
    planLimits: { planName: 'Pro' }, // stale plan_limits
    subscriptionStatus: 'active',
    subscriptions: [
      {
        status: 'active',
        start_date: '2025-01-01T00:00:00Z',
        expires_at: '2026-01-01T00:00:00Z',
        plan_slug: 'pro-annual',
        plan_name: 'Plan PRO Anual'
      }
    ],
    hasOpaqueLink: true,
    now: NOW
  });

  assert.deepEqual(expiredWithOpaque, {
    hasProPlan: false,
    hasOpaqueDreamhostLink: true,
    commercialRowStatus: 'opaque_link'
  });

  const expiredNormal = resolveAdminUserCommercialRowStatus({
    planLimits: { planName: 'Pro' },
    subscriptionStatus: 'canceled',
    subscriptions: [],
    hasOpaqueLink: false,
    now: NOW
  });

  assert.deepEqual(expiredNormal, {
    hasProPlan: false,
    hasOpaqueDreamhostLink: false,
    commercialRowStatus: 'normal'
  });
});

test('usuario normal sin PRO y sin enlace opaco queda en normal', () => {
  const normal = resolveAdminUserCommercialRowStatus({
    planLimits: { planName: 'Starter' },
    subscriptionStatus: null,
    subscriptions: [],
    hasOpaqueLink: false,
    now: NOW
  });

  assert.deepEqual(normal, {
    hasProPlan: false,
    hasOpaqueDreamhostLink: false,
    commercialRowStatus: 'normal'
  });
});
