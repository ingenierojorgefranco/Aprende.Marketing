
import express from 'express';
import jwt from 'jsonwebtoken';
import pool from '../db.js';
import { authMiddleware } from '../authMiddleware.js';
import { JWT_SECRET, JWT_ALGORITHM } from '../jwtConfig.js';
import { logSystemActivity, DEFAULT_LIMITS, getEffectiveLimits } from './authRoutes.js';
import * as systemeIoService from '../systemeIoService.js';
import {
  recordCommercialMilestone,
  recordFreePlanLimitIfApplicable
} from '../commercialActivityService.js';

const router = express.Router();

// ======================================================
//  HELPERS INTERNOS
// ======================================================

const shouldRecordVisit = (req, page) => {
    const authHeader = req.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) return true;
    const token = authHeader.replace('Bearer ', '').trim();
    try {
        const decoded = jwt.verify(token, JWT_SECRET, { algorithms: [JWT_ALGORITHM] });
        if (decoded) {
            // Si el usuario logueado es el dueño de la página (afiliado) o un admin, no contamos la visita
            if (String(decoded.id) === String(page.user_id) || decoded.role === 'admin') {
                return false;
            }
        }
    } catch (e) {
        // Token inválido o expirado, contamos la visita por seguridad
    }
    return true;
};

const recordVisit = async (pageId) => {
    try {
        await pool.query('UPDATE landing_pages SET visits = visits + 1 WHERE id = ?', [pageId]);
        const today = new Date().toISOString().split('T')[0];
        await pool.query(
            `INSERT INTO daily_analytics (page_id, date, visits, conversions) 
             VALUES (?, ?, 1, 0) 
             ON DUPLICATE KEY UPDATE visits = visits + 1`,
            [pageId, today]
        );
    } catch (error) {
        console.error(`[Analytics] Error registrando visita para página ${pageId}:`, error.message);
    }
};

const recordThankYouVisit = async (pageId) => {
    try {
        await pool.query('UPDATE landing_pages SET thankyou_visits = thankyou_visits + 1 WHERE id = ?', [pageId]);
        const today = new Date().toISOString().split('T')[0];
        await pool.query(
            `INSERT INTO daily_analytics (page_id, date, thankyou_visits, conversions) 
             VALUES (?, ?, 1, 0) 
             ON DUPLICATE KEY UPDATE thankyou_visits = thankyou_visits + 1`,
            [pageId, today]
        );
    } catch (error) {
        console.error(`[Analytics] Error registrando visita de gracias para página ${pageId}:`, error.message);
    }
};

const logCRMActivity = async (contactId, type, content) => {
    try {
        await pool.query(
            `INSERT INTO crm_activities (contact_id, type, content, created_at) VALUES (?, ?, ?, NOW())`,
            [contactId, type, content]
        );
    } catch (e) {
        console.error("[CRM Log Error]", e.message);
    }
};

const safeParseJson = (str, fallback = null) => {
    if (!str) return fallback;
    if (typeof str === 'object') return str;
    try {
        let parsed = JSON.parse(str);
        if (typeof parsed === 'string') parsed = JSON.parse(parsed);
        return parsed;
    } catch {
        return fallback;
    }
};

const attachProjectData = (page) => {
    if (page.project_strategy || page.project_multimedia || page.master_multimedia || page.master_strategy || page.project_whatsapp_group_url || page.master_whatsapp_group_url || page.project_id || page.project_affiliate_links || page.master_affiliate_links) {
        const projMm = safeParseJson(page.project_multimedia, {}) || {};
        const mastMm = safeParseJson(page.master_multimedia, {}) || {};

        const childLeadMagnets = Array.isArray(projMm.leadMagnets) && projMm.leadMagnets.length > 0 ? projMm.leadMagnets : [];
        const masterLeadMagnets = Array.isArray(mastMm.leadMagnets) && mastMm.leadMagnets.length > 0 ? mastMm.leadMagnets : [];
        // Si existe proyecto maestro, sus Lead Magnets son la fuente de verdad prioritaria
        const leadMagnets = (page.master_parent_id && masterLeadMagnets.length > 0) 
            ? masterLeadMagnets 
            : (masterLeadMagnets.length > 0 ? masterLeadMagnets : childLeadMagnets);
        const resolvedLeadMagnetUrl = (page.master_parent_id && page.master_lead_magnet_url) 
            ? page.master_lead_magnet_url 
            : (page.project_lead_magnet_url || page.master_lead_magnet_url || (leadMagnets[0]?.url || ""));
        const resolvedWhatsappUrl = page.project_whatsapp_group_url || page.master_whatsapp_group_url || projMm.whatsappGroupUrl || mastMm.whatsappGroupUrl || "";

        // Enlaces de afiliado: El proyecto del usuario tiene sus enlaces, con fallback al maestro
        const childAffiliate = safeParseJson(page.project_affiliate_links, []) || [];
        const masterAffiliate = safeParseJson(page.master_affiliate_links, []) || [];
        const rawAffiliate = (Array.isArray(childAffiliate) && childAffiliate.length > 0) 
            ? childAffiliate 
            : (Array.isArray(masterAffiliate) && masterAffiliate.length > 0 ? masterAffiliate : []);
        const affiliateLinks = Array.isArray(rawAffiliate) ? rawAffiliate : [];

        // Obtener el primer hotlink (Precio Full - Ref. Imagen 3)
        const fullPriceHotlink = affiliateLinks.find(l => l && l.label && (l.label.toLowerCase().includes('full') || l.label.toLowerCase().includes('principal'))) || affiliateLinks[0];
        const resolvedHotlinkUrl = (fullPriceHotlink && fullPriceHotlink.url && fullPriceHotlink.url.trim() !== '' && fullPriceHotlink.url.trim() !== '#')
            ? fullPriceHotlink.url.trim()
            : "";

        // En la Página de Gracias, los datos definidos en el Proyecto Maestro (Video, Título, Oferta) tienen máxima prioridad
        const masterTy = mastMm.thankYouPage || {};
        const childTy = projMm.thankYouPage || {};
        const effectiveTy = page.master_parent_id ? {
            ...childTy,
            ...masterTy,
            // Conservar enlaces personales del afiliado si existen
            ...(childTy.upsellButtonUrl ? { upsellButtonUrl: childTy.upsellButtonUrl } : {}),
            ...(childTy.ctaLink ? { ctaLink: childTy.ctaLink } : {})
        } : {
            ...masterTy,
            ...childTy
        };

        page.project = {
            id: page.project_id,
            name: page.project_name || page.master_name || page.name || "",
            masterName: page.master_name || "",
            productName: page.project_product_name || page.master_product_name || "",
            niche: page.project_niche || page.master_niche || page.niche || "",
            masterParentId: page.master_parent_id,
            leadMagnetUrl: resolvedLeadMagnetUrl,
            whatsappGroupUrl: resolvedWhatsappUrl,
            whatsapp_group_url: resolvedWhatsappUrl,
            affiliateLinks: affiliateLinks,
            affiliate_links: affiliateLinks,
            selectedHotlinkUrl: projMm.selectedHotlinkUrl || (childTy.upsellButtonUrl || resolvedHotlinkUrl || ""),
            strategy_json: safeParseJson(page.project_strategy) || safeParseJson(page.master_strategy),
            multimedia_json: {
                ...mastMm,
                ...projMm,
                whatsappGroupUrl: resolvedWhatsappUrl,
                leadMagnets,
                thankYouPage: effectiveTy
            }
        };

        // Sincronizar dinámicamente el contenido de la Página de Gracias para que siempre refleje el Proyecto Maestro
        if (page.content) {
            if (!page.content.thankYouPage) page.content.thankYouPage = {};
            const ty = page.content.thankYouPage;

            // Vincular el primer Hotlink (Precio Full - Ref. Imagen 3) al botón de formación completa (Ref. Imagen 1 y 2)
            if (resolvedHotlinkUrl) {
                ty.upsellButtonUrl = resolvedHotlinkUrl;
            }

            // Sobrescribir video y datos de la clase desde el Proyecto Maestro
            if (effectiveTy.videoUrl) ty.videoUrl = effectiveTy.videoUrl;
            if (effectiveTy.videoTitle) ty.videoTitle = effectiveTy.videoTitle;
            if (effectiveTy.videoSubtitle) ty.videoSubtitle = effectiveTy.videoSubtitle;
            if (effectiveTy.videoNoticeText) ty.videoNoticeText = effectiveTy.videoNoticeText;
            if (effectiveTy.videoPosterUrl) ty.videoPosterUrl = effectiveTy.videoPosterUrl;
            if (effectiveTy.videoBadge) ty.videoBadge = effectiveTy.videoBadge;
            if (effectiveTy.videoDuration) ty.videoDuration = effectiveTy.videoDuration;

            // Sincronizar Lead Magnets (PDFs / Guías)
            if (leadMagnets.length > 0) {
                ty.leadMagnetName = leadMagnets[0].name || ty.leadMagnetName;
                ty.leadMagnetUrl = leadMagnets[0].url || ty.leadMagnetUrl;
                if (leadMagnets[0].imageUrl) ty.leadMagnetImageUrl = leadMagnets[0].imageUrl;
                if (leadMagnets[0].description) ty.leadMagnetDescription = leadMagnets[0].description;
                if (!effectiveTy.whatsappGuideTitle && leadMagnets[0].name) {
                    ty.whatsappGuideTitle = leadMagnets[0].name;
                }
            } else if (resolvedLeadMagnetUrl) {
                ty.leadMagnetUrl = resolvedLeadMagnetUrl;
            }

            if (effectiveTy.whatsappGuideTitle) ty.whatsappGuideTitle = effectiveTy.whatsappGuideTitle;
            if (effectiveTy.whatsappBadge) ty.whatsappBadge = effectiveTy.whatsappBadge;
            if (effectiveTy.whatsappTitle) ty.whatsappTitle = effectiveTy.whatsappTitle;
            if (effectiveTy.whatsappSubtitle) ty.whatsappSubtitle = effectiveTy.whatsappSubtitle;
            if (effectiveTy.whatsappButtonText) ty.whatsappButtonText = effectiveTy.whatsappButtonText;
            if (effectiveTy.whatsappGuideImageUrl) ty.whatsappGuideImageUrl = effectiveTy.whatsappGuideImageUrl;
            if (effectiveTy.whatsappGuideBullets) ty.whatsappGuideBullets = effectiveTy.whatsappGuideBullets;

            if (effectiveTy.upsellTitle) ty.upsellTitle = effectiveTy.upsellTitle;
            if (effectiveTy.upsellSubtitle) ty.upsellSubtitle = effectiveTy.upsellSubtitle;
            if (effectiveTy.upsellBadge) ty.upsellBadge = effectiveTy.upsellBadge;
            if (effectiveTy.upsellFeatures) ty.upsellFeatures = effectiveTy.upsellFeatures;
            if (effectiveTy.upsellPrice) ty.upsellPrice = effectiveTy.upsellPrice;
            if (effectiveTy.upsellOriginalPrice) ty.upsellOriginalPrice = effectiveTy.upsellOriginalPrice;
            if (effectiveTy.upsellButtonText) ty.upsellButtonText = effectiveTy.upsellButtonText;
            if (effectiveTy.upsellImageUrl) ty.upsellImageUrl = effectiveTy.upsellImageUrl;
            if (effectiveTy.upsellInstructorName) ty.upsellInstructorName = effectiveTy.upsellInstructorName;
            if (effectiveTy.upsellInstructorTitle) ty.upsellInstructorTitle = effectiveTy.upsellInstructorTitle;

            if (effectiveTy.stepsTitle) ty.stepsTitle = effectiveTy.stepsTitle;
            if (effectiveTy.stepsSubtitle) ty.stepsSubtitle = effectiveTy.stepsSubtitle;
            if (effectiveTy.footerTagline) ty.footerTagline = effectiveTy.footerTagline;

            if (resolvedWhatsappUrl) {
                ty.ctaLink = resolvedWhatsappUrl;
            }

            // Normalizar subtítulo de la página de gracias
            if (ty.subheadline) {
                const subLower = String(ty.subheadline).toLowerCase();
                if (
                    subLower.includes('únete a nuestro grupo') ||
                    subLower.includes('unete a nuestro grupo') ||
                    subLower.includes('grupo privado de whatsapp') ||
                    subLower.includes('sigue estos 2 pasos')
                ) {
                    const topicName = (page.master_name || page.project?.masterName || page.project?.name || '').trim();
                    ty.subheadline = topicName
                        ? `Ya puedes acceder a tu clase gratuita y descubrir cómo dar tus primeros pasos de forma profesional en el mundo de ${topicName}.`
                        : "Ya puedes acceder a tu clase gratuita y descubrir cómo dar tus primeros pasos de forma profesional.";
                }
            }
        }
    }
};

const sanitizeLandingContent = (content) => {
    if (!content) return content;
    if (content.hero && content.hero.subheadline) {
        const sub = String(content.hero.subheadline).toLowerCase();
        if (
            sub.includes('manicurista profesional') || 
            sub.includes('manicurista premium') || 
            sub.includes('acabados de alta gama sin necesidad')
        ) {
            content.hero.subheadline = "Accede a la clase gratuita y descubre el paso a paso para dominar técnicas profesionales y crear un negocio rentable desde cero.";
        }
    }
    if (content.capture && content.capture.cardDesc) {
        const desc = String(content.capture.cardDesc).toLowerCase();
        if (
            desc.includes('manicurista profesional') || 
            desc.includes('manicurista premium') || 
            desc.includes('acabados de alta gama sin necesidad')
        ) {
            content.capture.cardDesc = "Accede a la clase gratuita y descubre el paso a paso para dominar técnicas profesionales y crear un negocio rentable desde cero.";
        }
    }
    return content;
};

// ======================================================
//  RUTAS PRIVADAS (Gestiòn de Páginas)
// ======================================================

router.get('/pages', authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT lp.*, lp.thankyoupage_json,
             pr.name as project_name,
             pr.multimedia_json as project_multimedia,
             pr.master_parent_id,
             pm.multimedia_json as master_multimedia
      FROM landing_pages lp 
      LEFT JOIN projects pr ON lp.project_id = pr.id
      LEFT JOIN projects pm ON pr.master_parent_id = pm.id
      WHERE lp.user_id = ? 
      ORDER BY lp.created_at DESC
    `, [req.user.id]);
    
    const masterSyncKeys = [
      'videoUrl', 'videoTitle', 'videoSubtitle', 'videoNoticeText', 'videoPosterUrl', 'videoBadge', 'videoDuration',
      'whatsappTitle', 'whatsappSubtitle', 'whatsappButtonText',
      'upsellTitle', 'upsellSubtitle', 'upsellButtonText'
    ];

    rows.forEach(page => {
        if (typeof page.content === 'string') try { page.content = JSON.parse(page.content); } catch {}
        page.content = sanitizeLandingContent(page.content);
        if (!page.content) page.content = {};

        let tyData = {};
        if (page.thankyoupage_json) {
            tyData = typeof page.thankyoupage_json === 'string' ? safeParseJson(page.thankyoupage_json, {}) : page.thankyoupage_json;
        } else if (page.content.thankYouPage) {
            tyData = { ...page.content.thankYouPage };
        }

        const projMm = safeParseJson(page.project_multimedia, {}) || {};
        const mastMm = safeParseJson(page.master_multimedia, {}) || {};
        const sourceTy = page.master_parent_id
            ? { ...(projMm.thankYouPage || {}), ...(mastMm.thankYouPage || {}) }
            : { ...(mastMm.thankYouPage || {}), ...(projMm.thankYouPage || {}) };

        masterSyncKeys.forEach((key) => {
            if (typeof sourceTy[key] === 'string' && sourceTy[key].trim() !== '') {
                tyData[key] = sourceTy[key].trim();
            }
        });

        page.content.thankYouPage = tyData;
        delete page.project_multimedia;
        delete page.master_multimedia;
    });
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/pages', authMiddleware, async (req, res) => {
  const { name, niche, goal, subdomain, content, projectId, shortCode, short_code } = req.body;
  try {
    const effectiveLimits = await getEffectiveLimits(req.user.id);
    const maxLandings = effectiveLimits.maxLandings;
    
    const [count] = await pool.query('SELECT COUNT(*) as c FROM landing_pages WHERE user_id = ?', [req.user.id]);
    if (count[0].c >= maxLandings && req.user.role !== 'admin') {
        await recordFreePlanLimitIfApplicable(req.user.id, effectiveLimits, 'landings');
        return res.status(403).json({ error: `Has alcanzado el límite de almacenamiento de ${maxLandings} páginas.` });
    }

    // Generar código alfanumérico aleatorio de 6 caracteres en mayúsculas
    let code = shortCode || short_code;
    if (!code || typeof code !== 'string' || code.trim().length === 0) {
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
      code = '';
      for (let i = 0; i < 6; i++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
      }
    } else {
      code = code.trim().toUpperCase();
    }
    
    let tyPage = content ? content.thankYouPage : null;
    if (content && content.thankYouPage) { delete content.thankYouPage; }

    // Auto-asignar Lead Magnet y WhatsApp si no está especificado en tyPage
    if (projectId) {
        try {
            const [projRows] = await pool.query(
              `SELECT p.multimedia_json, p.lead_magnet_url, p.master_parent_id, p.whatsapp_group_url,
                      m.multimedia_json as master_multimedia, m.lead_magnet_url as master_lead_magnet_url, m.whatsapp_group_url as master_whatsapp_group_url 
               FROM projects p 
               LEFT JOIN projects m ON p.master_parent_id = m.id 
               WHERE p.id = ?`, 
              [projectId]
            );
            if (projRows.length > 0) {
                const pRow = projRows[0];
                const pMm = safeParseJson(pRow.multimedia_json, {}) || {};
                const mMm = safeParseJson(pRow.master_multimedia, {}) || {};
                const childLMs = Array.isArray(pMm.leadMagnets) && pMm.leadMagnets.length > 0 ? pMm.leadMagnets : [];
                const masterLMs = Array.isArray(mMm.leadMagnets) && mMm.leadMagnets.length > 0 ? mMm.leadMagnets : [];
                let allLMs = childLMs.length > 0 ? childLMs : masterLMs;
                if (allLMs.length === 0 && (pRow.lead_magnet_url || pRow.master_lead_magnet_url)) {
                    allLMs = [{ name: 'Libro Digital', url: pRow.lead_magnet_url || pRow.master_lead_magnet_url }];
                }

                if (!tyPage) tyPage = {};

                // Heredar textos globales de la Página de Gracias desde el Proyecto Maestro (o Proyecto)
                const effectiveTy = pRow.master_parent_id
                    ? { ...(pMm.thankYouPage || {}), ...(mMm.thankYouPage || {}) }
                    : { ...(mMm.thankYouPage || {}), ...(pMm.thankYouPage || {}) };

                [
                    'videoUrl', 'videoTitle', 'videoSubtitle', 'videoNoticeText', 'videoPosterUrl', 'videoBadge', 'videoDuration',
                    'whatsappTitle', 'whatsappSubtitle', 'whatsappButtonText',
                    'upsellTitle', 'upsellSubtitle', 'upsellButtonText'
                ].forEach((key) => {
                    if (typeof effectiveTy[key] === 'string' && effectiveTy[key].trim() !== '') {
                        tyPage[key] = effectiveTy[key].trim();
                    }
                });

                const groupWhatsappUrl = pRow.whatsapp_group_url || pRow.master_whatsapp_group_url || pMm.whatsappGroupUrl || mMm.whatsappGroupUrl;
                if (groupWhatsappUrl && (!tyPage.ctaLink || tyPage.ctaLink === '#' || tyPage.ctaLink === 'https://chat.whatsapp.com/demo')) {
                    tyPage.ctaLink = groupWhatsappUrl;
                }

                if (allLMs.length > 0 && (!tyPage.leadMagnetUrl || !tyPage.leadMagnetName)) {
                    const userPlan = req.user.plan || req.user.planSlug || 'starter';
                    const isBasic = req.user.role !== 'admin' && userPlan === 'starter';
                    let chosenLM = allLMs[0];
                    if (isBasic && allLMs.length > 1) {
                        chosenLM = allLMs[Math.floor(Math.random() * allLMs.length)];
                    }
                    if (!tyPage.leadMagnetName) tyPage.leadMagnetName = chosenLM.name;
                    if (!tyPage.leadMagnetUrl) tyPage.leadMagnetUrl = chosenLM.url;
                    if (!tyPage.leadMagnetImageUrl && chosenLM.imageUrl) tyPage.leadMagnetImageUrl = chosenLM.imageUrl;
                    if (!tyPage.leadMagnetDescription && chosenLM.description) tyPage.leadMagnetDescription = chosenLM.description;
                    if (!tyPage.bookTitle) tyPage.bookTitle = chosenLM.name;
                    if (!tyPage.step2BonusTitle) tyPage.step2BonusTitle = chosenLM.name || 'Libro Digital GRATIS';
                    if (!tyPage.offerHeadline) tyPage.offerHeadline = `Descarga: ${chosenLM.name || 'Libro Digital'}`;
                    if (!tyPage.offerDescription && chosenLM.description) tyPage.offerDescription = chosenLM.description;
                }
            }
        } catch (errLM) {
            console.error('Error auto-asignando lead magnet y whatsapp en POST /pages:', errLM);
        }
    }

    // SE ACTUALIZA IS_PUBLISHED A 1 (PUBLICADA) POR DEFECTO SEGÚN REQUERIMIENTO
    const [resDb] = await pool.query(
      'INSERT INTO landing_pages (user_id, project_id, name, niche, goal, subdomain, short_code, content, thankyoupage_json, is_published, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NOW())',
      [req.user.id, projectId || null, name, niche, goal, subdomain, code, JSON.stringify(content), tyPage ? JSON.stringify(tyPage) : null]
    );

    const pageId = resDb.insertId;
    // NUEVA LÓGICA: Anteponer ID al subdominio para evitar conflictos
    const finalSubdomain = `${pageId}-${subdomain}`;
    await pool.query('UPDATE landing_pages SET subdomain = ? WHERE id = ?', [finalSubdomain, pageId]);

    await logSystemActivity(req.user.id, req.user.email, 'CREATE_PAGE', 'page', pageId, { name, subdomain: finalSubdomain });
    await recordCommercialMilestone(req.user.id, 'landing_created');
    
    res.json({ id: pageId, subdomain: finalSubdomain, shortCode: code, short_code: code, message: 'Página creada correctamente con ID único en URL' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/pages/:id', authMiddleware, async (req, res) => {
  const { content, isPublished, name, niche, projectId, subdomain, customDomain, custom_domain } = req.body;
  const domainVal = customDomain !== undefined ? customDomain : (custom_domain !== undefined ? custom_domain : undefined);
  try {
    const [check] = await pool.query('SELECT id FROM landing_pages WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (check.length === 0) return res.status(403).json({ error: 'No autorizado' });
    
    let tyPage;
    let contentJson = null;
    if (content) {
      tyPage = content.thankYouPage;
      if (tyPage) { delete content.thankYouPage; }
      contentJson = JSON.stringify(content);
    }

    if (domainVal !== undefined) {
      await pool.query(
        'UPDATE landing_pages SET content = COALESCE(?, content), thankyoupage_json = COALESCE(?, thankyoupage_json), is_published = COALESCE(?, is_published), name = COALESCE(?, name), niche = COALESCE(?, niche), project_id = COALESCE(?, project_id), subdomain = COALESCE(?, subdomain), custom_domain = ? WHERE id = ?',
        [contentJson, tyPage ? JSON.stringify(tyPage) : null, isPublished !== undefined ? isPublished : null, name || null, niche || null, projectId !== undefined ? projectId : null, subdomain || null, domainVal, req.params.id]
      );
    } else {
      await pool.query(
        'UPDATE landing_pages SET content = COALESCE(?, content), thankyoupage_json = COALESCE(?, thankyoupage_json), is_published = COALESCE(?, is_published), name = COALESCE(?, name), niche = COALESCE(?, niche), project_id = COALESCE(?, project_id), subdomain = COALESCE(?, subdomain) WHERE id = ?',
        [contentJson, tyPage ? JSON.stringify(tyPage) : null, isPublished !== undefined ? isPublished : null, name || null, niche || null, projectId !== undefined ? projectId : null, subdomain || null, req.params.id]
      );
    }
    res.json({ message: 'Actualizado' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/pages/:id', authMiddleware, async (req, res) => {
  try {
    const [page] = await pool.query('SELECT name, user_id FROM landing_pages WHERE id = ?', [req.params.id]);
    if (page.length === 0) return res.status(404).json({ error: 'No encontrado' });

    if (page[0].user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'No autorizado' });
    }

    await pool.query('DELETE FROM landing_pages WHERE id = ?', [req.params.id]);
    await logSystemActivity(req.user.id, req.user.email, 'DELETE_PAGE', 'page', req.params.id, { name: page[0]?.name });
    res.json({ message: 'Eliminado' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ======================================================
//  ANALYTICS
// ======================================================

router.get('/analytics/weekly', authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.query(`
        SELECT da.date, SUM(da.visits) as visits, SUM(da.conversions) as conversions
        FROM daily_analytics da JOIN landing_pages lp ON da.page_id = lp.id
        WHERE lp.user_id = ? AND da.date >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)
        GROUP BY da.date ORDER BY da.date ASC
    `, [req.user.id]);
    const formatted = rows.map(r => ({
        date: new Date(r.date).toISOString().split('T')[0],
        visits: Number(r.visits),
        conversions: Number(r.conversions)
    }));
    res.json(formatted);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/analytics/summary', authMiddleware, async (req, res) => {
  try {
    const effectiveLimits = await getEffectiveLimits(req.user.id);
    const cycleStartDate = effectiveLimits.cycleStartDate || '1970-01-01 00:00:00';

    const [visitsRes] = await pool.query('SELECT SUM(visits) as v, SUM(conversions) as c FROM landing_pages WHERE user_id = ?', [req.user.id]);
    const [pagesRes] = await pool.query('SELECT COUNT(*) as c FROM landing_pages WHERE user_id = ?', [req.user.id]);
    const [projectsRes] = await pool.query('SELECT COUNT(*) as c FROM projects WHERE user_id = ?', [req.user.id]);

    // Conteo total histórico
    const [allArticlesRes] = await pool.query('SELECT COUNT(*) as c FROM articles WHERE user_id = ?', [req.user.id]);
    const [allHooksRes] = await pool.query(`
        SELECT COUNT(*) as c 
        FROM project_hooks h
        JOIN projects p ON h.project_id = p.id
        WHERE p.user_id = ?
    `, [req.user.id]);
    const [allCarouselsRes] = await pool.query(`
        SELECT COUNT(*) as c 
        FROM project_carousels c
        JOIN projects p ON c.project_id = p.id
        WHERE p.user_id = ?
    `, [req.user.id]);

    // Conteo del ciclo mensual actual (se regenera cada mes)
    const [articlesRes] = await pool.query('SELECT COUNT(*) as c FROM articles WHERE user_id = ? AND created_at >= ?', [req.user.id, cycleStartDate]);
    const [hooksRes] = await pool.query(`
        SELECT COUNT(*) as c 
        FROM project_hooks h
        JOIN projects p ON h.project_id = p.id
        WHERE p.user_id = ? AND h.created_at >= ?
    `, [req.user.id, cycleStartDate]);
    const [carouselsRes] = await pool.query(`
        SELECT COUNT(*) as c 
        FROM project_carousels c
        JOIN projects p ON c.project_id = p.id
        WHERE p.user_id = ? AND c.created_at >= ?
    `, [req.user.id, cycleStartDate]);

    res.json({
        totalVisits: visitsRes[0].v || 0,
        totalConversions: visitsRes[0].c || 0,
        totalPages: pagesRes[0].c || 0,
        totalProjects: projectsRes[0].c || 0,
        // Usados en el ciclo mensual actual:
        totalArticles: articlesRes[0].c || 0,
        totalHooks: hooksRes[0].c || 0,
        totalCarousels: carouselsRes[0].c || 0,
        // Totales históricos:
        allTimeArticles: allArticlesRes[0].c || 0,
        allTimeHooks: allHooksRes[0].c || 0,
        allTimeCarousels: allCarouselsRes[0].c || 0,
        // Información del ciclo:
        isRenewable: effectiveLimits.isRenewable !== false,
        cycleStartDate: effectiveLimits.cycleStartDate,
        renewalDate: effectiveLimits.renewalDate,
        daysUntilRenewal: effectiveLimits.daysUntilRenewal
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ======================================================
//  RUTAS PÚBLICAS
// ======================================================

router.get('/public/pages/by-domain', async (req, res) => {
  let host = req.query.domain || req.hostname || req.headers.host || '';
  if (host.includes(':')) host = host.split(':')[0];
  if (host.startsWith('www.')) host = host.slice(4);
  try {
    const [rows] = await pool.query(
      `SELECT lp.*, lp.thankyoupage_json, 
              pr.name as project_name, pr.product_name as project_product_name, pr.niche as project_niche,
              pr.strategy_json as project_strategy, pr.multimedia_json as project_multimedia, pr.lead_magnet_url as project_lead_magnet_url, pr.whatsapp_group_url as project_whatsapp_group_url, pr.master_parent_id,
              pr.affiliate_links as project_affiliate_links,
              pm.name as master_name, pm.product_name as master_product_name, pm.niche as master_niche,
              pm.strategy_json as master_strategy, pm.multimedia_json as master_multimedia, pm.lead_magnet_url as master_lead_magnet_url, pm.whatsapp_group_url as master_whatsapp_group_url,
              pm.affiliate_links as master_affiliate_links
       FROM landing_pages lp
       LEFT JOIN projects pr ON lp.project_id = pr.id
       LEFT JOIN projects pm ON pr.master_parent_id = pm.id
       WHERE lp.custom_domain = ? AND lp.is_published = 1 LIMIT 1`,
      [host]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Página no encontrada' });
    const page = rows[0];

    // Obtener los límites de plan del dueño para verificar si tiene un plan PRO activo
    const [userRows] = await pool.query(
      `SELECT role, plan_limits FROM users WHERE id = ?`,
      [page.user_id]
    );
    
    let isOwnerPro = false;
    if (userRows.length > 0) {
        const owner = userRows[0];
        let planLimits = {};
        if (owner.plan_limits) {
            planLimits = typeof owner.plan_limits === 'string' ? JSON.parse(owner.plan_limits) : owner.plan_limits;
        }
        const planName = (planLimits.planName || '').toLowerCase();
        isOwnerPro = (owner.role === 'admin' || planName === 'admin' || (planName !== 'starter' && planName !== 'free' && planName !== ''));
    }
    
    if (!isOwnerPro) {
        return res.status(403).json({ 
            error: 'Suscripción suspendida', 
            message: 'El dominio personalizado está suspendido porque el propietario no cuenta con un plan PRO activo.' 
        });
    }

    const skipVisit = req.query.skipVisit !== 'false'; // Por defecto true para evitar visitas dobles al resolver dominio en App.tsx
    if (!skipVisit && shouldRecordVisit(req, page)) { await recordVisit(page.id); }
    if (typeof page.content === 'string') { try { page.content = JSON.parse(page.content); } catch {} }
    page.content = sanitizeLandingContent(page.content);
    if (page.thankyoupage_json) {
        const tyData = typeof page.thankyoupage_json === 'string' ? JSON.parse(page.thankyoupage_json) : page.thankyoupage_json;
        if (!page.content) page.content = {};
        page.content.thankYouPage = tyData;
    }
    
    // Adjuntar datos del proyecto heredando de proyecto maestro si es necesario
    attachProjectData(page);
    
    res.json(page);
  } catch (error) { res.status(500).json({ error: 'Error interno' }); }
});

router.get('/public/pages/by-user/:userSlug/:slug', async (req, res) => {
  const { userSlug, slug } = req.params;
  try {
    const [rows] = await pool.query(
      `SELECT lp.*, lp.thankyoupage_json, 
              pr.name as project_name, pr.product_name as project_product_name, pr.niche as project_niche,
              pr.strategy_json as project_strategy, pr.multimedia_json as project_multimedia, pr.lead_magnet_url as project_lead_magnet_url, pr.whatsapp_group_url as project_whatsapp_group_url, pr.master_parent_id,
              pr.affiliate_links as project_affiliate_links,
              pm.name as master_name, pm.product_name as master_product_name, pm.niche as master_niche,
              pm.strategy_json as master_strategy, pm.multimedia_json as master_multimedia, pm.lead_magnet_url as master_lead_magnet_url, pm.whatsapp_group_url as master_whatsapp_group_url,
              pm.affiliate_links as master_affiliate_links
       FROM landing_pages lp
       INNER JOIN users u ON u.id = lp.user_id
       LEFT JOIN projects pr ON lp.project_id = pr.id
       LEFT JOIN projects pm ON pr.master_parent_id = pm.id
       WHERE u.public_subdomain = ? AND lp.subdomain = ? AND lp.is_published = 1 LIMIT 1`,
      [userSlug, slug]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const page = rows[0];
    const skipVisit = req.query.skipVisit === 'true';
    if (!skipVisit && shouldRecordVisit(req, page)) {
        if (req.query.isThankYou === 'true') {
            await recordThankYouVisit(page.id);
        } else {
            await recordVisit(page.id);
        }
    }
    if (typeof page.content === 'string') try { page.content = JSON.parse(page.content); } catch {}
    page.content = sanitizeLandingContent(page.content);
    if (page.thankyoupage_json) {
        const tyData = typeof page.thankyoupage_json === 'string' ? JSON.parse(page.thankyoupage_json) : page.thankyoupage_json;
        if (!page.content) page.content = {};
        page.content.thankYouPage = tyData;
    }

    // Adjuntar datos del proyecto heredando de proyecto maestro si es necesario
    attachProjectData(page);

    res.json(page);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/public/pages/:slug', async (req, res) => {
  const { slug } = req.params;
  try {
    let rows = [];

    // 1) Búsqueda por índice alfanumérico (short_code, ej. WMN3RS)
    if (slug && slug.length <= 10) {
      [rows] = await pool.query(`
        SELECT lp.*, lp.thankyoupage_json, 
               pr.name as project_name, pr.product_name as project_product_name, pr.niche as project_niche,
               pr.strategy_json as project_strategy, pr.multimedia_json as project_multimedia, pr.lead_magnet_url as project_lead_magnet_url, pr.whatsapp_group_url as project_whatsapp_group_url, pr.master_parent_id,
               pr.affiliate_links as project_affiliate_links,
               pm.name as master_name, pm.product_name as master_product_name, pm.niche as master_niche,
               pm.strategy_json as master_strategy, pm.multimedia_json as master_multimedia, pm.lead_magnet_url as master_lead_magnet_url, pm.whatsapp_group_url as master_whatsapp_group_url,
               pm.affiliate_links as master_affiliate_links
        FROM landing_pages lp 
        LEFT JOIN projects pr ON lp.project_id = pr.id
        LEFT JOIN projects pm ON pr.master_parent_id = pm.id
        WHERE UPPER(lp.short_code) = ? AND lp.is_published = 1 LIMIT 1
      `, [slug.toUpperCase()]);
    }

    // 2) Búsqueda por ID numérico si no se encontró por short_code
    if (rows.length === 0 && /^\d+$/.test(slug)) {
       [rows] = await pool.query(`
         SELECT lp.*, lp.thankyoupage_json, 
                pr.name as project_name, pr.product_name as project_product_name, pr.niche as project_niche,
                pr.strategy_json as project_strategy, pr.multimedia_json as project_multimedia, pr.lead_magnet_url as project_lead_magnet_url, pr.whatsapp_group_url as project_whatsapp_group_url, pr.master_parent_id,
                pr.affiliate_links as project_affiliate_links,
                pm.name as master_name, pm.product_name as master_product_name, pm.niche as master_niche,
                pm.strategy_json as master_strategy, pm.multimedia_json as master_multimedia, pm.lead_magnet_url as master_lead_magnet_url, pm.whatsapp_group_url as master_whatsapp_group_url,
                pm.affiliate_links as master_affiliate_links
         FROM landing_pages lp 
         LEFT JOIN projects pr ON lp.project_id = pr.id
         LEFT JOIN projects pm ON pr.master_parent_id = pm.id
         WHERE lp.id = ? AND lp.is_published = 1 LIMIT 1
       `, [slug]);
    }

    // 3) Búsqueda por subdominio o slug largo
    if (rows.length === 0) {
        [rows] = await pool.query(`
          SELECT lp.*, lp.thankyoupage_json, 
                 pr.name as project_name, pr.product_name as project_product_name, pr.niche as project_niche,
                 pr.strategy_json as project_strategy, pr.multimedia_json as project_multimedia, pr.lead_magnet_url as project_lead_magnet_url, pr.whatsapp_group_url as project_whatsapp_group_url, pr.master_parent_id,
                 pr.affiliate_links as project_affiliate_links,
                 pm.name as master_name, pm.product_name as master_product_name, pm.niche as master_niche,
                 pm.strategy_json as master_strategy, pm.multimedia_json as master_multimedia, pm.lead_magnet_url as master_lead_magnet_url, pm.whatsapp_group_url as master_whatsapp_group_url,
                 pm.affiliate_links as master_affiliate_links
          FROM landing_pages lp 
          LEFT JOIN projects pr ON lp.project_id = pr.id
          LEFT JOIN projects pm ON pr.master_parent_id = pm.id
          WHERE (lp.subdomain = ? OR lp.subdomain LIKE ?) AND lp.is_published = 1 LIMIT 1
        `, [slug, `${slug}.%`]);
    }
    if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const page = rows[0];
    const skipVisit = req.query.skipVisit === 'true';
    if (!skipVisit && shouldRecordVisit(req, page)) {
        if (req.query.isThankYou === 'true') {
            await recordThankYouVisit(page.id);
        } else {
            await recordVisit(page.id);
        }
    }
    if (typeof page.content === 'string') try { page.content = JSON.parse(page.content); } catch {}
    page.content = sanitizeLandingContent(page.content);
    if (page.thankyoupage_json) {
        const tyData = typeof page.thankyoupage_json === 'string' ? JSON.parse(page.thankyoupage_json) : page.thankyoupage_json;
        if (!page.content) page.content = {};
        page.content.thankYouPage = tyData;
    }

    // Adjuntar datos del proyecto heredando de proyecto maestro si es necesario
    attachProjectData(page);

    res.json(page);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/public/leads/submit', async (req, res) => {
    const { pageId, name, email, phone } = req.body;
    if (!pageId || !email) return res.status(400).json({ error: 'Datos incompletos' });
    try {
        const [pageRows] = await pool.query('SELECT user_id, name, subdomain FROM landing_pages WHERE id = ?', [pageId]);
        if (pageRows.length === 0) return res.status(404).json({ error: 'Página no válida' });
        const ownerId = pageRows[0].user_id;
        const pageName = pageRows[0].name;
        const pageSlug = pageRows[0].subdomain;

        await pool.query(
            'INSERT INTO leads (page_id, name, email, captured_at) VALUES (?, ?, ?, NOW())',
            [pageId, name || 'Anónimo', email]
        );
        await pool.query('UPDATE landing_pages SET conversions = conversions + 1 WHERE id = ?', [pageId]);
        const today = new Date().toISOString().split('T')[0];
        await pool.query(
            `INSERT INTO daily_analytics (page_id, date, visits, conversions) 
             VALUES (?, ?, 0, 1) 
             ON DUPLICATE KEY UPDATE conversions = conversions + 1`,
            [pageId, today]
        );

        const [existing] = await pool.query(
            'SELECT id FROM crm_contacts WHERE user_id = ? AND email = ?',
            [ownerId, email]
        );

        const activityPayload = JSON.stringify({ text: "Registro inicial desde:", pageName: pageName, slug: pageSlug });
        const reConversionPayload = JSON.stringify({ text: "Re-conversión en landing:", pageName: pageName, slug: pageSlug });
        
        let contactId;
        if (existing.length > 0) {
            contactId = existing[0].id;
            await pool.query('UPDATE crm_contacts SET updated_at = NOW() WHERE id = ?', [contactId]);
            await logCRMActivity(contactId, 'lead_submission', reConversionPayload);
        } else {
            const [newContact] = await pool.query(
                `INSERT INTO crm_contacts (user_id, page_id, name, email, phone, source, status, interest_level, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, 'new', 'warm', NOW(), NOW())`,
                [ownerId, pageId, name || 'Prospecto', email, phone || '', `Landing: ${pageName}`]
            );
            contactId = newContact.insertId;
            await logCRMActivity(contactId, 'lead_submission', activityPayload);
        }

        ////////// Actualización: Limpieza de código de campañas antiguas y disparador automático Systeme.io simplificado - 17/06/2025 14:30 //////////
        try {
            const [intRows] = await pool.query(
                "SELECT setting_value FROM system_settings WHERE setting_key = ?",
                [`integrations_${ownerId}`]
            );
            if (intRows.length > 0) {
                const settings = JSON.parse(intRows[0].setting_value);
                if (settings.systemeIoKey) {
                    try {
                        // Sincronizar contacto únicamente. Las etiquetas/campañas se manejan manualmente o por automatización interna de Systeme.io
                        await systemeIoService.addContact(settings.systemeIoKey, email, name || 'Prospecto');
                        
                        try {
                            await pool.query('UPDATE leads SET synced = 1 WHERE page_id = ? AND email = ?', [pageId, email]);
                        } catch (dbSyncErr) {
                            console.error("[Systeme.io Local DB Sync Error]:", dbSyncErr.message);
                        }
                    } catch (apiSyncErr) {
                        console.error("[Systeme.io External API Error]:", apiSyncErr.message);
                    }
                }
            }
        } catch (intFetchErr) {
            console.error("[Integration Fetch Error]:", intFetchErr.message);
        }
        ////////// Fin de actualización - 17/06/2025 14:30 //////////

        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: 'Error interno al procesar lead' });
    }
});

router.post('/public/pages/:pageId/whatsapp-click', async (req, res) => {
    const { pageId } = req.params;
    try {
        await pool.query(
            'UPDATE landing_pages SET whatsapp_clicks = COALESCE(whatsapp_clicks, 0) + 1 WHERE id = ?',
            [pageId]
        );
        res.json({ success: true });
    } catch (e) {
        console.error('[Analytics] Error registrando clic WhatsApp:', e.message);
        res.status(500).json({ error: e.message });
    }
});

export default router;
