export declare const DREAMHOST_AFFILIATE_ORIGIN: string;
export declare const DREAMHOST_AFFILIATE_PATH: string;
export declare const DREAMHOST_SOURCES: Readonly<{
  ADMIN: 'AprendeMark';
  HOSTING_PAGE: 'paginahosting';
}>;
export declare const DREAMHOST_FIXED_PARAMS: Readonly<{
  offer_id: string;
  aff_id: string;
  source: string;
  url_id: string;
}>;
export declare const DEFAULT_DREAMHOST_AFFILIATE_BASE_URL: string;
export declare const DEFAULT_DREAMHOST_HOSTING_GENERIC_URL: string;
export declare const DREAMHOST_WHATSAPP_PARAM: 'aff_sub';
export declare const DREAMHOST_OPAQUE_CODE_PARAM: 'aff_sub2';
export declare const DREAMHOST_WHATSAPP_PENDING_VALUE: 'asignar';
export declare const DREAMHOST_LINK_COMPATIBILITY_NOTE: string;
export declare const OPAQUE_REFERRAL_REGEX: RegExp;

export type DreamhostTrackingFormat =
  | 'v2_dual_param'
  | 'legacy_opaque_in_aff_sub'
  | 'legacy_whatsapp_only'
  | 'placeholder_only'
  | 'ambiguous'
  | 'unrecognized';

export interface ParsedDreamhostTrackingParams {
  format: DreamhostTrackingFormat;
  opaqueCode: string | null;
  whatsappExternalId: string | null;
  whatsappPending: boolean;
  requiresManualReconciliation: boolean;
  reason: string | null;
}

export interface BuildDreamhostAffiliateLinkInput {
  referralCode: string;
  whatsappExternalId?: string | null;
  source?: string | null;
  baseUrl?: string | null;
}

export interface BuildDreamhostGenericAffiliateLinkInput {
  source?: string | null;
  baseUrl?: string | null;
}

export declare function isPhoneLikeValue(rawVal: string): boolean;
export declare function isSystemOpaqueReferralCode(val: string): boolean;
export declare function validateOpaqueReferralCode(rawCode: string): string;
export declare function sanitizeWhatsappExternalId(rawVal: string | null | undefined): string | null;
export declare function sanitizeDreamhostSource(rawSource: string | null | undefined): string | null;
export declare function resolveSafeDreamhostBaseUrl(
  configuredBaseUrl?: string | null,
  sourceOverride?: string | null
): URL;
export declare function buildDreamhostGenericAffiliateLink(
  input?: BuildDreamhostGenericAffiliateLinkInput
): string;
export declare function buildDreamhostAffiliateLink(
  input: BuildDreamhostAffiliateLinkInput | string,
  positionalWhatsappId?: string | null,
  positionalBaseUrl?: string | null
): string;
export declare function parseDreamhostTrackingParams(
  input: string | { affSub?: string | null; affSub2?: string | null; aff_sub?: string | null; aff_sub2?: string | null }
): ParsedDreamhostTrackingParams;
