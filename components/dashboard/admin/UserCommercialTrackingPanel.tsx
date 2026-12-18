import React, { useEffect, useMemo, useState } from 'react';
import {
  UserCommercialTracking,
  DreamhostOperation,
  DreamhostVerificationStatus,
  DreamhostCommissionStatus
} from '../../../types';
import { api } from '../../../services/api';
import {
  buildDreamhostAffiliateLink,
  DREAMHOST_WHATSAPP_PARAM,
  DREAMHOST_OPAQUE_CODE_PARAM,
  DREAMHOST_WHATSAPP_PENDING_VALUE
} from '../../../shared/dreamhostAffiliateLink';
import {
  AlertTriangle,
  Briefcase,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  DollarSign,
  Edit3,
  ExternalLink,
  Info,
  Link2,
  Loader2,
  Megaphone,
  MessageCircle,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  X
} from 'lucide-react';

interface UserCommercialTrackingPanelProps {
  userId: string;
  tracking: UserCommercialTracking | null;
  loading: boolean;
  error?: string | null;
  onRefresh: () => void;
  onTrackingUpdated: (next: UserCommercialTracking) => void;
}

const formatDate = (val?: string | null) => {
  if (!val) return '—';
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(val) ? `${val}T00:00:00Z` : val;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC'
  });
};

const toDateInputVal = (val?: string | null) => {
  if (!val) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
};

const formatMoney = (val: number | null | undefined, currency = 'USD') => {
  if (val === null || val === undefined) return '—';
  return `${Number(val).toFixed(2)} ${currency}`;
};

const getVerificationBadgeClasses = (status: DreamhostVerificationStatus) => {
  switch (status) {
    case 'verified':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
    case 'rejected':
      return 'bg-red-500/15 text-red-300 border-red-500/35';
    default:
      return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  }
};

const getCommissionBadgeClasses = (status: DreamhostCommissionStatus) => {
  switch (status) {
    case 'paid':
      return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
    case 'approved':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/35';
    case 'cancelled':
      return 'bg-zinc-700/40 text-zinc-400 border-zinc-600/50';
    default:
      return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  }
};

interface OperationFormState {
  referralCode: string;
  reportedPurchaseDate: string;
  externalTransactionId: string;
  estimatedCommission: string;
  actualCommission: string;
  currency: string;
  purchaseVerificationStatus: DreamhostVerificationStatus;
  commissionStatus: DreamhostCommissionStatus;
  approvedAt: string;
  paidAt: string;
  proActivationLinked: boolean;
  proSubscriptionId: string;
  proActivationNote: string;
  notes: string;
}

const emptyForm = (defaultReferralCode = ''): OperationFormState => ({
  referralCode: defaultReferralCode,
  reportedPurchaseDate: new Date().toISOString().slice(0, 10),
  externalTransactionId: '',
  estimatedCommission: '',
  actualCommission: '',
  currency: 'USD',
  purchaseVerificationStatus: 'unverified',
  commissionStatus: 'pending',
  approvedAt: '',
  paidAt: '',
  proActivationLinked: false,
  proSubscriptionId: '',
  proActivationNote: '',
  notes: ''
});

const operationToForm = (op: DreamhostOperation): OperationFormState => ({
  referralCode: op.referralCode || '',
  reportedPurchaseDate: toDateInputVal(op.reportedPurchaseDate),
  externalTransactionId: op.externalTransactionId || '',
  estimatedCommission:
    op.estimatedCommission !== null && op.estimatedCommission !== undefined
      ? String(op.estimatedCommission)
      : '',
  actualCommission:
    op.actualCommission !== null && op.actualCommission !== undefined
      ? String(op.actualCommission)
      : '',
  currency: op.currency || 'USD',
  purchaseVerificationStatus: op.purchaseVerificationStatus,
  commissionStatus: op.commissionStatus,
  approvedAt: toDateInputVal(op.approvedAt),
  paidAt: toDateInputVal(op.paidAt),
  proActivationLinked: Boolean(op.proActivationLinked),
  proSubscriptionId: op.proSubscriptionId ? String(op.proSubscriptionId) : '',
  proActivationNote: op.proActivationNote || '',
  notes: op.notes || ''
});

export const UserCommercialTrackingPanel: React.FC<UserCommercialTrackingPanelProps> = ({
  userId,
  tracking,
  loading,
  error,
  onRefresh,
  onTrackingUpdated
}) => {
  // WhatsApp contact form state
  const [whatsappInput, setWhatsappInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [savingContact, setSavingContact] = useState(false);
  const [contactFeedback, setContactFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Affiliate link state
  const [generatingLink, setGeneratingLink] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<'link' | 'code' | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);

  // DreamHost operation modal/inline form state
  const [showOpForm, setShowOpForm] = useState(false);
  const [editingOpId, setEditingOpId] = useState<number | null>(null);
  const [opForm, setOpForm] = useState<OperationFormState>(emptyForm());
  const [savingOp, setSavingOp] = useState(false);
  const [opError, setOpError] = useState<string | null>(null);
  const [opSuccess, setOpSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (tracking) {
      setWhatsappInput(tracking.profile.whatsappExternalId || '');
      setNoteInput(tracking.profile.commercialNote || '');
    }
  }, [tracking?.userId, tracking?.profile.whatsappExternalId, tracking?.profile.commercialNote]);

  // Construcción centralizada idéntica al backend (aff_sub=WhatsApp/asignar, aff_sub2=código opaco)
  const resolvedAffiliateLink = useMemo(() => {
    if (!tracking?.profile.referralCode) return null;
    try {
      return buildDreamhostAffiliateLink({
        referralCode: tracking.profile.referralCode,
        whatsappExternalId: tracking.profile.whatsappExternalId,
        baseUrl: tracking.profile.affiliateBaseUrl
      });
    } catch {
      return tracking.profile.affiliateLink || null;
    }
  }, [
    tracking?.profile.referralCode,
    tracking?.profile.whatsappExternalId,
    tracking?.profile.affiliateBaseUrl,
    tracking?.profile.affiliateLink
  ]);

  useEffect(() => {
    setCopiedTarget(null);
  }, [resolvedAffiliateLink]);

  const handleCopyText = async (text: string, target: 'link' | 'code') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(target);
      setTimeout(() => setCopiedTarget(null), 2000);
    } catch {
      setLinkError('No se pudo copiar automáticamente; selecciona y copia el texto manualmente.');
    }
  };

  const handleSaveContact = async () => {
    setSavingContact(true);
    setContactFeedback(null);
    try {
      const res = await api.updateAdminUserWhatsappContact(userId, {
        whatsappExternalId: whatsappInput.trim() || null,
        commercialNote: noteInput.trim() || null
      });
      if (res.tracking) {
        onTrackingUpdated(res.tracking);
      }
      setContactFeedback({
        type: 'ok',
        msg: res.tracking?.profile.referralCode
          ? 'Identificador de WhatsApp actualizado. Se actualizó aff_sub conservando aff_sub2 intacto.'
          : 'Identificador de WhatsApp actualizado.'
      });
    } catch (e: any) {
      setContactFeedback({
        type: 'err',
        msg: e?.message || 'No se pudo guardar el identificador de WhatsApp.'
      });
    } finally {
      setSavingContact(false);
    }
  };

  const handleGenerateReferralLink = async (regenerate = false) => {
    setGeneratingLink(true);
    setLinkError(null);
    try {
      const res = await api.generateAdminUserDreamhostReferralLink(userId, regenerate);
      if (res.tracking) {
        onTrackingUpdated(res.tracking);
      }
      setConfirmRegenerate(false);
    } catch (e: any) {
      setLinkError(e?.message || 'No se pudo generar el enlace personalizado.');
    } finally {
      setGeneratingLink(false);
    }
  };

  const openCreateOperationForm = () => {
    setEditingOpId(null);
    setOpError(null);
    setOpSuccess(null);
    setOpForm(emptyForm(tracking?.profile.referralCode || ''));
    setShowOpForm(true);
  };

  const openEditOperationForm = (op: DreamhostOperation) => {
    setEditingOpId(op.id);
    setOpError(null);
    setOpSuccess(null);
    setOpForm(operationToForm(op));
    setShowOpForm(true);
  };

  const handleSaveOperation = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingOp(true);
    setOpError(null);
    setOpSuccess(null);

    const payload = {
      referralCode: opForm.referralCode.trim() || undefined,
      reportedPurchaseDate: opForm.reportedPurchaseDate || null,
      externalTransactionId: opForm.externalTransactionId.trim() || null,
      estimatedCommission: opForm.estimatedCommission === '' ? null : Number(opForm.estimatedCommission),
      actualCommission: opForm.actualCommission === '' ? null : Number(opForm.actualCommission),
      currency: opForm.currency,
      purchaseVerificationStatus: opForm.purchaseVerificationStatus,
      commissionStatus: opForm.commissionStatus,
      approvedAt: opForm.approvedAt || null,
      paidAt: opForm.paidAt || null,
      proActivationLinked: opForm.proActivationLinked,
      proSubscriptionId:
        opForm.proActivationLinked && opForm.proSubscriptionId
          ? Number(opForm.proSubscriptionId)
          : null,
      proActivationNote: opForm.proActivationLinked ? opForm.proActivationNote.trim() || null : null,
      notes: opForm.notes.trim() || null
    };

    try {
      const res = editingOpId
        ? await api.updateAdminUserDreamhostOperation(userId, editingOpId, payload)
        : await api.createAdminUserDreamhostOperation(userId, payload);

      if (res.tracking) {
        onTrackingUpdated(res.tracking);
      }
      setShowOpForm(false);
      setEditingOpId(null);
      setOpSuccess(
        editingOpId
          ? 'Operación DreamHost actualizada correctamente.'
          : 'Operación DreamHost registrada correctamente.'
      );
    } catch (err: any) {
      setOpError(err?.message || 'Error al guardar la operación DreamHost.');
    } finally {
      setSavingOp(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-10 text-gray-400 gap-2 text-sm">
        <Loader2 className="w-5 h-5 animate-spin text-[#FF5A1F]" />
        <span>Cargando seguimiento comercial...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 rounded-xl bg-red-900/20 border border-red-800/60 text-red-300 text-xs flex items-center justify-between gap-3">
        <span>{error}</span>
        <button
          type="button"
          onClick={onRefresh}
          className="px-2.5 py-1 rounded bg-red-900/40 hover:bg-red-900/60 text-red-200 font-semibold shrink-0"
        >
          Reintentar
        </button>
      </div>
    );
  }

  if (!tracking) {
    return (
      <div className="p-6 rounded-xl bg-gray-900/50 border border-gray-800 border-dashed text-center space-y-2">
        <Briefcase className="w-7 h-7 text-gray-600 mx-auto" />
        <p className="text-sm font-semibold text-gray-300">Sin datos de seguimiento comercial</p>
        <p className="text-xs text-gray-500">No se encontró información disponible para este usuario.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 0. Encabezado + Conexión Atribución (Fase 1A) y PRO (Fase 1B) */}
      <div className="bg-gray-900/80 border border-gray-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Briefcase className="w-4 h-4 text-[#FF5A1F]" />
            <span className="text-xs font-bold uppercase tracking-wider text-gray-200">
              Seguimiento Comercial · WhatsApp &amp; DreamHost
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono text-gray-400 bg-black/50 border border-gray-800 px-2 py-0.5 rounded">
              users.id = {tracking.userId}
            </span>
            <button
              type="button"
              onClick={onRefresh}
              className="p-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-300 transition"
              title="Actualizar seguimiento comercial"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {/* Origen publicitario (Fase 1A) */}
          <div className="bg-black/40 border border-gray-800 rounded-lg p-3 space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-gray-500 font-bold flex items-center gap-1">
              <Megaphone className="w-3 h-3 text-[#FF5A1F]" /> Origen publicitario vinculado (Fase 1A)
            </span>
            <p className="text-gray-100 font-semibold">
              {tracking.attributionSummary.acquisitionChannelLabel}
              {tracking.attributionSummary.lastPaidTouchChannelLabel &&
              tracking.attributionSummary.lastPaidTouchChannelLabel !==
                tracking.attributionSummary.acquisitionChannelLabel
                ? ` · Last Paid: ${tracking.attributionSummary.lastPaidTouchChannelLabel}`
                : ''}
            </p>
            {(tracking.attributionSummary.campaign || tracking.attributionSummary.adIdentifier) && (
              <p className="text-[11px] text-gray-400 font-mono truncate">
                {tracking.attributionSummary.campaign ? `Campaña: ${tracking.attributionSummary.campaign}` : ''}
                {tracking.attributionSummary.campaign && tracking.attributionSummary.adIdentifier ? ' · ' : ''}
                {tracking.attributionSummary.adIdentifier ? `Anuncio: ${tracking.attributionSummary.adIdentifier}` : ''}
              </p>
            )}
          </div>

          {/* Estado PRO actual (Fase 1B) */}
          <div className="bg-black/40 border border-gray-800 rounded-lg p-3 space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-gray-500 font-bold flex items-center gap-1">
              <Crown className="w-3 h-3 text-amber-400" /> Estado Plan PRO actual (Solo referencia)
            </span>
            <p className="text-gray-100 font-semibold">
              {tracking.proContext.isActivePro
                ? `PRO Activo (${tracking.proContext.planSlug || 'pro'})`
                : tracking.proContext.activatedAt
                  ? `Activado previamente (${formatDate(tracking.proContext.activatedAt)})`
                  : 'Sin plan PRO activo'}
            </p>
            <p className="text-[11px] text-gray-400">
              {tracking.proContext.sourceLabel || 'Registrar comisiones no activa PRO automáticamente.'}
            </p>
          </div>
        </div>
      </div>

      {/* 1. Identificación de contacto WhatsApp (Opcional) */}
      <div className="bg-gray-900/70 border border-gray-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-800">
          <h5 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
            <MessageCircle className="w-3.5 h-3.5 text-emerald-400" />
            Identificación de Contacto WhatsApp (Opcional)
          </h5>
          <div className="flex items-center gap-2">
            {tracking.profile.whatsappExternalId ? (
              <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                {DREAMHOST_WHATSAPP_PARAM}={tracking.profile.whatsappExternalId}
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30">
                Pendiente de asignación ({DREAMHOST_WHATSAPP_PARAM}={DREAMHOST_WHATSAPP_PENDING_VALUE})
              </span>
            )}
            {tracking.profile.whatsappLinkedAt && (
              <span className="text-[11px] text-gray-500">
                Vinculado el {formatDate(tracking.profile.whatsappLinkedAt)}
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-[11px] font-semibold text-gray-400 mb-1">
              Identificador externo de WhatsApp ({DREAMHOST_WHATSAPP_PARAM})
            </label>
            <input
              type="text"
              value={whatsappInput}
              onChange={(e) => setWhatsappInput(e.target.value)}
              placeholder="Ej: 132 (identificador interno del contacto, sin teléfono)"
              className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-white font-mono text-xs focus:border-emerald-500 outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-gray-400 mb-1">
              Nota comercial breve (Opcional)
            </label>
            <input
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              maxLength={255}
              placeholder="Ej: Interesado en convenio DreamHost vía sesión 1-a-1"
              className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-white text-xs focus:border-emerald-500 outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px]">
            {contactFeedback && (
              <span className={contactFeedback.type === 'ok' ? 'text-emerald-400' : 'text-red-400'}>
                {contactFeedback.msg}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleSaveContact}
            disabled={savingContact}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold transition"
          >
            {savingContact ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Guardar contacto
          </button>
        </div>
      </div>

      {/* 2. Enlace personalizado de afiliación DreamHost (aff_sub=WhatsApp/asignar · aff_sub2=Código opaco) */}
      <div className="bg-gray-900/70 border border-gray-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-800">
          <h5 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
            <Link2 className="w-3.5 h-3.5 text-[#FF5A1F]" />
            Enlace Personalizado de Afiliación DreamHost
          </h5>
          <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-orange-500/15 text-orange-300 border border-orange-500/30">
            {tracking.profile.affiliateSubParam || DREAMHOST_WHATSAPP_PARAM}: WhatsApp ·{' '}
            {tracking.profile.affiliateOpaqueParam || DREAMHOST_OPAQUE_CODE_PARAM}: Código opaco
          </span>
        </div>

        {!tracking.profile.referralCode ? (
          <div className="p-4 rounded-lg bg-black/40 border border-gray-800 border-dashed flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-gray-400 space-y-0.5">
              <p>Este usuario aún no tiene un código opaco ({DREAMHOST_OPAQUE_CODE_PARAM}) asignado para DreamHost.</p>
              {!tracking.profile.whatsappExternalId && (
                <p className="text-[11px] text-amber-300/90">
                  Identificador de WhatsApp pendiente de asignación: se generará con{' '}
                  <code className="font-mono">{DREAMHOST_WHATSAPP_PARAM}={DREAMHOST_WHATSAPP_PENDING_VALUE}</code>{' '}
                  hasta que lo asignes arriba.
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => handleGenerateReferralLink(false)}
              disabled={generatingLink}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FF5A1F] hover:bg-[#FF6D2E] disabled:opacity-50 text-white text-xs font-bold transition shrink-0"
            >
              {generatingLink ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
              Generar enlace opaco
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div className="bg-black/50 border border-gray-800 rounded-lg p-2.5">
                <span className="text-[10px] uppercase tracking-wider text-gray-500 block">
                  {DREAMHOST_WHATSAPP_PARAM}: identificador externo de WhatsApp
                </span>
                {tracking.profile.whatsappExternalId ? (
                  <code className="text-emerald-300 font-mono font-bold text-xs break-all">
                    {tracking.profile.whatsappExternalId}
                  </code>
                ) : (
                  <span className="text-amber-300 text-xs font-medium">
                    Pendiente de asignación (<code className="font-mono">{DREAMHOST_WHATSAPP_PENDING_VALUE}</code>)
                  </span>
                )}
              </div>

              <div className="bg-black/50 border border-gray-800 rounded-lg p-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[10px] uppercase tracking-wider text-gray-500 block">
                    {DREAMHOST_OPAQUE_CODE_PARAM}: código opaco de Aprende.Marketing
                  </span>
                  <code className="text-orange-300 font-mono font-bold text-xs break-all">
                    {tracking.profile.referralCode}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyText(tracking.profile.referralCode!, 'code')}
                  className="p-1.5 rounded bg-gray-800 hover:bg-gray-700 text-gray-200 shrink-0"
                  title="Copiar código opaco (aff_sub2)"
                >
                  {copiedTarget === 'code' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div className="bg-black/50 border border-gray-800 rounded-lg p-2.5 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <span className="text-[10px] uppercase tracking-wider text-gray-500 block">
                  Enlace personalizado listo para compartir
                </span>
                <p className="text-gray-200 font-mono text-[11px] break-all">
                  {resolvedAffiliateLink}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => resolvedAffiliateLink && handleCopyText(resolvedAffiliateLink, 'link')}
                  disabled={!resolvedAffiliateLink}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FF5A1F] hover:bg-[#FF6D2E] disabled:opacity-50 text-white text-xs font-bold transition"
                >
                  {copiedTarget === 'link' ? (
                    <>
                      <Check className="w-3.5 h-3.5" /> Copiado
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" /> Copiar
                    </>
                  )}
                </button>
                <a
                  href={resolvedAffiliateLink || '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-300"
                  title="Abrir enlace en nueva pestaña"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>

            {Array.isArray(tracking.profile.previousReferralCodes) &&
              tracking.profile.previousReferralCodes.length > 0 && (
                <div className="text-[11px] text-gray-400 bg-black/30 border border-gray-800/80 rounded-lg px-2.5 py-1.5">
                  <span className="text-gray-500">Códigos anteriores conservados para conciliación: </span>
                  <span className="font-mono text-gray-300">
                    {tracking.profile.previousReferralCodes.join(', ')}
                  </span>
                </div>
              )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-500">
              <span>Generado el {formatDate(tracking.profile.referralCreatedAt)}</span>
              {!confirmRegenerate ? (
                <button
                  type="button"
                  onClick={() => setConfirmRegenerate(true)}
                  className="text-gray-400 hover:text-amber-300 underline"
                >
                  Rotar código opaco
                </button>
              ) : (
                <div className="flex items-center gap-2 bg-amber-950/40 border border-amber-700/50 rounded-lg px-2.5 py-1 text-amber-200">
                  <span>¿Generar nuevo código? El código anterior seguirá siendo reconocible para conciliar enlaces ya compartidos.</span>
                  <button
                    type="button"
                    onClick={() => handleGenerateReferralLink(true)}
                    disabled={generatingLink}
                    className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-white font-bold"
                  >
                    Confirmar
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRegenerate(false)}
                    className="px-2 py-0.5 rounded bg-gray-800 text-gray-300"
                  >
                    Cancelar
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {linkError && <p className="text-xs text-red-400">{linkError}</p>}

        <div className="flex items-start gap-2 text-[11px] text-gray-400 bg-black/35 border border-gray-800 rounded-lg px-3 py-2">
          <Info className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
          <span>{tracking.profile.affiliateCompatibilityNote}</span>
        </div>
      </div>

      {/* 3. Resumen financiero estricto */}
      <div className="bg-gray-900/70 border border-gray-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-800">
          <h5 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
            <DollarSign className="w-3.5 h-3.5 text-emerald-400" />
            Resumen de Comisiones DreamHost
          </h5>
          <span className="text-[11px] text-gray-400">
            {tracking.summary.counts.total} operación(es) · {tracking.summary.counts.verified} verificada(s) ·{' '}
            {tracking.summary.counts.paid} pagada(s)
          </span>
        </div>

        {tracking.summary.byCurrency.length === 0 ? (
          <p className="text-xs text-gray-500">Sin operaciones DreamHost registradas para este usuario.</p>
        ) : (
          <div className="space-y-2">
            {tracking.summary.byCurrency.map((row) => (
              <div key={row.currency} className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="bg-emerald-950/30 border border-emerald-700/40 rounded-lg p-2.5">
                  <span className="text-[10px] uppercase text-emerald-400 font-bold block">
                    Ingresos cobrados ({row.currency})
                  </span>
                  <span className="text-sm font-bold text-emerald-200 font-mono">
                    {formatMoney(row.collectedRevenue, row.currency)}
                  </span>
                </div>
                <div className="bg-sky-950/25 border border-sky-800/40 rounded-lg p-2.5">
                  <span className="text-[10px] uppercase text-sky-400 font-bold block">
                    Aprobadas sin cobrar
                  </span>
                  <span className="text-sm font-bold text-sky-200 font-mono">
                    {formatMoney(row.approvedPendingPayout, row.currency)}
                  </span>
                </div>
                <div className="bg-black/40 border border-gray-800 rounded-lg p-2.5">
                  <span className="text-[10px] uppercase text-amber-400 font-bold block">
                    Estimado pendiente
                  </span>
                  <span className="text-sm font-bold text-gray-200 font-mono">
                    {formatMoney(row.pendingEstimated, row.currency)}
                  </span>
                </div>
                <div className="bg-black/40 border border-gray-800 rounded-lg p-2.5">
                  <span className="text-[10px] uppercase text-gray-500 font-bold block">
                    Cancelado / rechazado
                  </span>
                  <span className="text-sm font-bold text-gray-400 font-mono">
                    {formatMoney(row.cancelledEstimated, row.currency)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-start gap-2 text-[11px] text-amber-200/85 bg-amber-950/30 border border-amber-800/40 rounded-lg px-3 py-2">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
          <span>{tracking.summary.revenuePolicyNote}</span>
        </div>
      </div>

      {/* 4. Registro y listado de operaciones DreamHost */}
      <div className="bg-gray-900/70 border border-gray-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-800">
          <h5 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#FF5A1F]" />
            Operaciones DreamHost ({tracking.operations.length})
          </h5>
          <button
            type="button"
            onClick={openCreateOperationForm}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FF5A1F] hover:bg-[#FF6D2E] text-white text-xs font-bold transition"
          >
            <Plus className="w-3.5 h-3.5" /> Registrar operación
          </button>
        </div>

        {opSuccess && (
          <div className="p-2.5 rounded-lg bg-emerald-950/40 border border-emerald-700/50 text-emerald-300 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{opSuccess}</span>
          </div>
        )}

        {/* Formulario inline de creación / edición */}
        {showOpForm && (
          <form
            onSubmit={handleSaveOperation}
            className="bg-black/60 border border-gray-700 rounded-xl p-4 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between pb-2 border-b border-gray-800">
              <span className="font-bold text-white">
                {editingOpId ? `Editar operación #${editingOpId}` : 'Nueva operación DreamHost'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setShowOpForm(false);
                  setEditingOpId(null);
                  setOpError(null);
                }}
                className="text-gray-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {opError && (
              <div className="p-2.5 rounded-lg bg-red-950/50 border border-red-800/60 text-red-300 text-xs">
                {opError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-gray-400 mb-1">
                  Identificador del referido (opaco)
                </label>
                <input
                  type="text"
                  value={opForm.referralCode}
                  onChange={(e) => setOpForm({ ...opForm, referralCode: e.target.value })}
                  placeholder="Automático (amref_...)"
                  className="w-full bg-gray-900 border border-gray-700 rounded-lg px-2.5 py-2 text-white font-mono text-xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-400 mb-1">
                  Fecha de compra comunicada
                </label>
                <input
                  type="date"
                  value={opForm.reportedPurchaseDate}
                  onChange={(e) => setOpForm({ ...opForm, reportedPurchaseDate: e.target.value })}
                  className="w-full bg-gray-900 border border-gray-700 rounded-lg px-2.5 py-2 text-white text-xs"
                  style={{ colorScheme: 'dark' }}
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-400 mb-1">
                  ID externo de transacción (único)
                </label>
                <input
                  type="text"
                  value={opForm.externalTransactionId}
                  onChange={(e) => setOpForm({ ...opForm, externalTransactionId: e.target.value })}
                  placeholder="Ej: DH-TX-90281"
                  className="w-full bg-gray-900 border border-gray-700 rounded-lg px-2.5 py-2 text-white font-mono text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-gray-400 mb-1">
                  Comisión estimada
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={opForm.estimatedCommission}
                  onChange={(e) => setOpForm({ ...opForm, estimatedCommission: e.target.value })}
                  placeholder="Ej: 133.33"
                  className="w-full bg-gray-900 border border-gray-700 rounded-lg px-2.5 py-2 text-white font-mono text-xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-400 mb-1">
                  Comisión real
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={opForm.actualCommission}
                  onChange={(e) => setOpForm({ ...opForm, actualCommission: e.target.value })}
                  placeholder="Requerida si estado = Pagada"
                  className="w-full bg-gray-900 border border-gray-700 rounded-lg px-2.5 py-2 text-white font-mono text-xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-400 mb-1">
                  Moneda
                </label>
                <select
                  value={opForm.currency}
                  onChange={(e) => setOpForm({ ...opForm, currency: e.target.value })}
                  className="w-full bg-gray-900 border border-gray-700 rounded-lg px-2.5 py-2 text-white text-xs"
                >
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                  <option value="COP">COP</option>
                  <option value="MXN">MXN</option>
                  <option value="GBP">GBP</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-gray-400 mb-1">
                  Verificación de compra
                </label>
                <select
                  value={opForm.purchaseVerificationStatus}
                  onChange={(e) =>
                    setOpForm({
                      ...opForm,
                      purchaseVerificationStatus: e.target.value as DreamhostVerificationStatus
                    })
                  }
                  className="w-full bg-gray-900 border border-gray-700 rounded-lg px-2.5 py-2 text-white text-xs"
                >
                  <option value="unverified">Pendiente de verificación</option>
                  <option value="verified">Compra verificada</option>
                  <option value="rejected">Compra rechazada</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-400 mb-1">
                  Estado de comisión
                </label>
                <select
                  value={opForm.commissionStatus}
                  onChange={(e) =>
                    setOpForm({
                      ...opForm,
                      commissionStatus: e.target.value as DreamhostCommissionStatus
                    })
                  }
                  className="w-full bg-gray-900 border border-gray-700 rounded-lg px-2.5 py-2 text-white text-xs"
                >
                  <option value="pending">Pendiente</option>
                  <option value="approved">Aprobada</option>
                  <option value="paid">Pagada</option>
                  <option value="cancelled">Cancelada</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-400 mb-1">
                  Fecha de aprobación
                </label>
                <input
                  type="date"
                  value={opForm.approvedAt}
                  onChange={(e) => setOpForm({ ...opForm, approvedAt: e.target.value })}
                  className="w-full bg-gray-900 border border-gray-700 rounded-lg px-2.5 py-2 text-white text-xs"
                  style={{ colorScheme: 'dark' }}
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-400 mb-1">
                  Fecha de cobro
                </label>
                <input
                  type="date"
                  value={opForm.paidAt}
                  onChange={(e) => setOpForm({ ...opForm, paidAt: e.target.value })}
                  className="w-full bg-gray-900 border border-gray-700 rounded-lg px-2.5 py-2 text-white text-xs"
                  style={{ colorScheme: 'dark' }}
                />
              </div>
            </div>

            {/* Relación con activación PRO (manual, sin auto-activación) */}
            <div className="bg-gray-900/70 border border-gray-800 rounded-lg p-3 space-y-2.5">
              <label className="flex items-center gap-2 cursor-pointer text-gray-200 font-semibold">
                <input
                  type="checkbox"
                  checked={opForm.proActivationLinked}
                  onChange={(e) => setOpForm({ ...opForm, proActivationLinked: e.target.checked })}
                  className="rounded border-gray-600 bg-black text-[#FF5A1F]"
                />
                <span>Relacionar esta operación con una activación PRO existente (no activa PRO automáticamente)</span>
              </label>

              {opForm.proActivationLinked && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] text-gray-400 mb-1">
                      Suscripción PRO del usuario (si existe registro)
                    </label>
                    <select
                      value={opForm.proSubscriptionId}
                      onChange={(e) => setOpForm({ ...opForm, proSubscriptionId: e.target.value })}
                      className="w-full bg-black border border-gray-700 rounded-lg px-2.5 py-2 text-white text-xs"
                    >
                      <option value="">Sin registro específico / Activación manual en perfil</option>
                      {tracking.proContext.subscriptions.map((sub) => (
                        <option key={sub.id} value={String(sub.id)}>
                          #{sub.id} · {sub.planName} ({sub.status}) · {formatDate(sub.startDate)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-gray-400 mb-1">
                      Referencia de activación PRO
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={opForm.proActivationNote}
                      onChange={(e) => setOpForm({ ...opForm, proActivationNote: e.target.value })}
                      placeholder="Ej: 12 meses PRO activados manualmente tras comprobante"
                      className="w-full bg-black border border-gray-700 rounded-lg px-2.5 py-2 text-white text-xs"
                    />
                  </div>
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-gray-400 mb-1">
                Observaciones internas (Opcional)
              </label>
              <input
                type="text"
                maxLength={255}
                value={opForm.notes}
                onChange={(e) => setOpForm({ ...opForm, notes: e.target.value })}
                placeholder="Ej: Pago DreamHost confirmado en panel de afiliados, cobro a 90 días"
                className="w-full bg-gray-900 border border-gray-700 rounded-lg px-2.5 py-2 text-white text-xs"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowOpForm(false);
                  setEditingOpId(null);
                  setOpError(null);
                }}
                className="px-3 py-1.5 rounded-lg border border-gray-700 text-gray-300 hover:text-white text-xs"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingOp}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#FF5A1F] hover:bg-[#FF6D2E] disabled:opacity-50 text-white font-bold text-xs transition"
              >
                {savingOp ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                {editingOpId ? 'Guardar cambios' : 'Guardar operación'}
              </button>
            </div>
          </form>
        )}

        {/* Listado de operaciones existentes */}
        {tracking.operations.length === 0 ? (
          <div className="p-5 rounded-lg bg-black/35 border border-gray-800 border-dashed text-center text-xs text-gray-500">
            No hay operaciones DreamHost registradas todavía para este usuario.
          </div>
        ) : (
          <div className="space-y-2.5">
            {tracking.operations.map((op) => (
              <div
                key={op.id}
                className="bg-black/45 border border-gray-800 rounded-xl p-3.5 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[11px] text-gray-400">#{op.id}</span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${getVerificationBadgeClasses(op.purchaseVerificationStatus)}`}>
                      {op.purchaseVerificationLabel}
                    </span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${getCommissionBadgeClasses(op.commissionStatus)}`}>
                      {op.commissionStatusLabel}
                    </span>
                    {op.isCountedAsCollectedRevenue ? (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        Contabilizado como ingreso cobrado
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-zinc-800 text-zinc-400 border border-zinc-700">
                        No contabilizado como cobro
                      </span>
                    )}
                    {op.proActivationLinked && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/35">
                        <Crown className="w-3 h-3" /> Vinculada a PRO
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => openEditOperationForm(op)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-200 text-[11px] font-semibold transition"
                  >
                    <Edit3 className="w-3 h-3" /> Editar
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px]">
                  <div>
                    <span className="text-gray-500 block">Ref. opaco / Transacción</span>
                    <span className="text-gray-200 font-mono break-all">
                      {op.referralCode}
                      {op.externalTransactionId ? ` · ${op.externalTransactionId}` : ''}
                    </span>
                  </div>
                  <div>
                    <span className="text-gray-500 block">Comisión est. / real</span>
                    <span className="text-gray-200 font-mono">
                      Est: {formatMoney(op.estimatedCommission, op.currency)} · Real:{' '}
                      {formatMoney(op.actualCommission, op.currency)}
                    </span>
                  </div>
                  <div>
                    <span className="text-gray-500 block">Compra comunicada</span>
                    <span className="text-gray-200">{formatDate(op.reportedPurchaseDate)}</span>
                  </div>
                  <div>
                    <span className="text-gray-500 block">Aprobación / Cobro</span>
                    <span className="text-gray-200">
                      {formatDate(op.approvedAt)} / {formatDate(op.paidAt)}
                    </span>
                  </div>
                </div>

                {(op.proActivationNote || op.notes) && (
                  <div className="pt-1.5 border-t border-gray-800/70 text-[11px] text-gray-400 space-y-0.5">
                    {op.proActivationNote && (
                      <p>
                        <span className="text-amber-300 font-semibold">Relación PRO:</span> {op.proActivationNote}
                        {op.proSubscriptionId ? ` (Suscripción #${op.proSubscriptionId})` : ''}
                      </p>
                    )}
                    {op.notes && <p>{op.notes}</p>}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
