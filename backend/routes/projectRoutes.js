import express from 'express';
import pool from '../db.js';
import { authMiddleware } from '../authMiddleware.js';
import { logSystemActivity, DEFAULT_LIMITS, getEffectiveLimits, clearLimitsCache } from './authRoutes.js';
import { generateFullStrategy, analyzeWebsiteContent } from '../geminiService.js';
import {
  recordCommercialMilestone,
  recordFreePlanLimitIfApplicable,
  isGenuineUserContentAction
} from '../commercialActivityService.js';
import https from 'https';

const router = express.Router();

// ======================================================
//  HELPERS DE PROCESAMIENTO
// ======================================================

const DEFAULT_AFFILIATE_LINKS = [
    { label: 'Hotlink_Precio_Full', url: '' },
    { label: 'Hotlink_Precio_Descuento', url: '' }
];

const safeParseJson = (str) => {
    if (!str) return null;
    try {
        let parsed = typeof str === 'string' ? JSON.parse(str) : str;
        if (typeof parsed === 'string') {
            parsed = JSON.parse(parsed);
        }
        return parsed;
    } catch (e) {
        console.error("Error parsing JSON:", e.message);
        return null;
    }
};

const isRowActive = (val) => val !== 0 && val !== false && val !== '0';

router.use(authMiddleware);

// ======================================================
//  BIBLIOTECA MAESTRA
// ======================================================

router.get('/master-library', async (req, res) => {
    try {
        let query = `SELECT p.*, 
             EXISTS(SELECT 1 FROM unlocked_projects up WHERE up.project_id = p.id AND up.user_id = ?) as is_unlocked
             FROM projects p 
             WHERE p.is_master = 1`;
        let params = [req.user.id];

        if (req.user.role !== 'admin') {
            query += ` AND (p.is_active IS NULL OR p.is_active = 1) AND p.user_id != ?`;
            params.push(req.user.id);
        }

        query += ` ORDER BY p.created_at DESC`;

        const [rows] = await pool.query(query, params);
        const projects = rows.map(p => ({
            ...p,
            pain_points: safeParseJson(p.pain_points),
            key_benefits: safeParseJson(p.key_benefits),
            affiliate_links: safeParseJson(p.affiliate_links),
            strategy_json: safeParseJson(p.strategy_json),
            digital_product_url: p.digital_product_url,
            isMaster: !!p.is_master,
            isActive: isRowActive(p.is_active),
            isUnlocked: req.user.role === 'admin' ? true : !!p.is_unlocked
        }));
        res.json(projects);
    } catch (error) {
        res.status(500).json({ error: 'Error cargando biblioteca maestra' });
    }
});

router.post('/unlock/:id', async (req, res) => {
    const projectId = req.params.id;
    const { leadMagnetUrl, leadMagnetType, affiliateLinks } = req.body;

    try {
        // 1. Buscar los datos base del proyecto maestro
        const [projRows] = await pool.query('SELECT * FROM projects WHERE id = ? AND is_master = 1', [projectId]);
        if (projRows.length === 0) {
            return res.status(404).json({ error: 'Proyecto maestro no encontrado.' });
        }
        
        const master = projRows[0];
        
        // 1b. Si el usuario YA tiene un proyecto derivado de este proyecto maestro o ya lo desbloqueó, retornarlo de inmediato
        const [existingUserProject] = await pool.query(
            'SELECT * FROM projects WHERE user_id = ? AND (master_parent_id = ? OR id = ?) AND is_master = 0 ORDER BY id DESC LIMIT 1',
            [req.user.id, projectId, projectId]
        );
        if (existingUserProject.length > 0) {
            return res.json(existingUserProject[0]);
        }

        // 1c. Bloquear desbloqueo para usuarios regulares si el proyecto maestro está oculto/inactivo
        if (req.user.role !== 'admin' && !isRowActive(master.is_active)) {
            return res.status(403).json({ error: 'Este proyecto maestro no está activo para usuarios en este momento.' });
        }
        
        // 2. Verificar límites del usuario de forma dinámica
        const [userProjects] = await pool.query('SELECT id FROM projects WHERE user_id = ? AND is_master = 0', [req.user.id]);
        const effectiveLimits = await getEffectiveLimits(req.user.id);
        const maxProjects = effectiveLimits.maxProjects;
        
        if (req.user.role !== 'admin' && userProjects.length >= maxProjects) {
            await recordFreePlanLimitIfApplicable(req.user.id, effectiveLimits, 'projects');
            return res.status(403).json({ error: `Has alcanzado el límite de ${maxProjects} proyectos en tu plan.` });
        }

        // 3. Obtener el plan Starter para el nuevo proyecto
        const [starterPlan] = await pool.query("SELECT id, slug FROM plans WHERE slug = 'starter' LIMIT 1");
        const planId = starterPlan[0]?.id || null;
        const planSlug = starterPlan[0]?.slug || 'starter';

        // 4. Crear un nuevo proyecto independiente para el usuario (copia física del ADN base)
        // Se asegura que master_parent_id quede registrado para habilitar la visualización de ganchos del padre
        const finalLeadMagnetType = (leadMagnetType && leadMagnetType.trim() !== '') ? leadMagnetType : master.lead_magnet_type;
        
        const finalAffiliateLinks = (affiliateLinks && affiliateLinks.length > 0) ? affiliateLinks : DEFAULT_AFFILIATE_LINKS;

        const [result] = await pool.query(
            `INSERT INTO projects (user_id, name, niche, description, target_audience, brand_tone, product_name, main_goal, pain_points, key_benefits, affiliate_links, full_price, commission_rate, lead_magnet_type, lead_magnet_url, sales_page_url, is_master, master_parent_id, digital_product_url, whatsapp_group_url, plan_id, plan_slug, hotmart_rating, hotmart_temperature, hotmart_blueprint, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
            [
                req.user.id, 
                master.name, 
                master.niche, 
                master.description, 
                master.target_audience, 
                master.brand_tone, 
                master.product_name, 
                master.main_goal, 
                master.pain_points, 
                master.key_benefits, 
                JSON.stringify(finalAffiliateLinks), 
                master.full_price, 
                master.commission_rate, 
                finalLeadMagnetType, 
                '', 
                master.sales_page_url, 
                master.id,
                null, // No guardamos la URL en el duplicado, se heredará dinámicamente
                master.whatsapp_group_url || null,
                planId,
                planSlug,
                master.hotmart_rating,
                master.hotmart_temperature,
                master.hotmart_blueprint
            ]
        );
        const newProjectId = result.insertId;

        // Registrar el desbloqueo para visualización en biblioteca
        await pool.query(
            'INSERT IGNORE INTO unlocked_projects (user_id, project_id, created_at) VALUES (?, ?, NOW())',
            [req.user.id, projectId]
        );
        await recordCommercialMilestone(req.user.id, 'project_unlocked', { mode: 'unlocked' });

        // 4. Invocar internamente a la función generateFullStrategy para que la IA genere avatares y contenidos únicos
        try {
            const strategyJson = await generateFullStrategy(newProjectId);
            
            // Inyectar de manera exacta la configuración manual del Perfil Demográfico que rellenaste en el proyecto maestro
            const masterStrategy = safeParseJson(master.strategy_json);
            if (masterStrategy && masterStrategy.avatars && Array.isArray(masterStrategy.avatars) && masterStrategy.avatars[0]) {
                const masterAvatar = masterStrategy.avatars[0];
                if (!strategyJson.avatars) {
                    strategyJson.avatars = [{}, {}, {}];
                }
                if (!Array.isArray(strategyJson.avatars)) {
                    strategyJson.avatars = [strategyJson.avatars, {}, {}];
                }
                while (strategyJson.avatars.length < 3) {
                    strategyJson.avatars.push({});
                }
                
                strategyJson.avatars[0] = {
                    ...strategyJson.avatars[0],
                    education: masterAvatar.education || masterAvatar.studies || strategyJson.avatars[0].education,
                    studies: masterAvatar.studies || masterAvatar.education || strategyJson.avatars[0].studies,
                    archetype: masterAvatar.archetype || masterAvatar.occupation || strategyJson.avatars[0].archetype,
                    occupation: masterAvatar.occupation || masterAvatar.archetype || strategyJson.avatars[0].occupation,
                    incomeRange: masterAvatar.incomeRange || masterAvatar.income || strategyJson.avatars[0].incomeRange || strategyJson.avatars[0].income,
                    income: masterAvatar.income || masterAvatar.incomeRange || strategyJson.avatars[0].income || strategyJson.avatars[0].incomeRange,
                    location: masterAvatar.location || masterAvatar.geographic || strategyJson.avatars[0].location || strategyJson.avatars[0].geographic,
                    geographic: masterAvatar.geographic || masterAvatar.location || strategyJson.avatars[0].geographic || strategyJson.avatars[0].location,
                    civilStatus: masterAvatar.civilStatus || masterAvatar.marital_status || strategyJson.avatars[0].civilStatus || strategyJson.avatars[0].marital_status || strategyJson.avatars[0].civil_status,
                    marital_status: masterAvatar.marital_status || masterAvatar.civilStatus || strategyJson.avatars[0].marital_status || strategyJson.avatars[0].civilStatus || strategyJson.avatars[0].civil_status,
                    civil_status: masterAvatar.civil_status || strategyJson.avatars[0].civil_status || masterAvatar.civilStatus || masterAvatar.marital_status,
                    devices: masterAvatar.devices || strategyJson.avatars[0].devices
                };
            }

            if (strategyJson.avatars && Array.isArray(strategyJson.avatars)) {
                strategyJson.avatars.forEach((avatar, aIdx) => {
                    const masterAv = masterStrategy?.avatars?.[aIdx];
                    const pains = (masterAv && (masterAv.dolores_ocultos || masterAv.hidden_pains)) 
                        ? (masterAv.dolores_ocultos || masterAv.hidden_pains) 
                        : (avatar.dolores_ocultos || avatar.hidden_pains);
                    if (pains && Array.isArray(pains) && pains.length > 0) {
                        avatar.dolores_ocultos = pains;
                        avatar.hidden_pains = pains;
                    }
                    const desires = (masterAv && (masterAv.deseos_motivaciones || masterAv.hidden_desires))
                        ? (masterAv.deseos_motivaciones || masterAv.hidden_desires)
                        : (avatar.deseos_motivaciones || avatar.hidden_desires);
                    if (desires && Array.isArray(desires) && desires.length > 0) {
                        avatar.deseos_motivaciones = desires;
                        avatar.hidden_desires = desires;
                    }
                    let behaviors = (masterAv && (masterAv.comportamientos || masterAv.behaviors_list))
                        ? (masterAv.comportamientos || masterAv.behaviors_list)
                        : (avatar.comportamientos || avatar.behaviors_list);
                    if (behaviors && Array.isArray(behaviors)) {
                        behaviors = behaviors.map(b => typeof b === 'string' ? b : (b.text || b.title || String(b))).filter(b => b && b.trim() !== "");
                    }
                    if (!behaviors || !Array.isArray(behaviors) || behaviors.length === 0) {
                        behaviors = [
                            "Consume activamente tutoriales, reels y contenido de expertos en Instagram y TikTok buscando mejorar su técnica.",
                            "Busca recomendaciones y opiniones en grupos especializados antes de invertir en nuevos programas.",
                            "Guarda publicaciones y capturas de pantalla de marcas referentes para inspirarse en sus propuestas.",
                            "Suele dudar al comprar por miedo a elegir un método desactualizado o sin soporte personalizado.",
                            "Prefiere canales de comunicación directos como WhatsApp para resolver dudas antes de comprar.",
                            "Compara precios constantemente pero termina eligiendo a quien le transmite mayor seguridad y autoridad."
                        ];
                    }
                    while (behaviors.length < 6) {
                        behaviors.push(behaviors[behaviors.length % behaviors.length]);
                    }
                    avatar.comportamientos = behaviors.slice(0, 6);
                    avatar.behaviors_list = behaviors.slice(0, 6);
                });
            }
            
            await pool.query('UPDATE projects SET strategy_json = ? WHERE id = ?', [JSON.stringify(strategyJson), newProjectId]);
            
            // Registrar actividad de sistema
            await logSystemActivity(req.user.id, req.user.email, 'UNLOCK_MASTER_STRATEGY_GEN', 'project', newProjectId, { masterName: master.name });
            await recordCommercialMilestone(req.user.id, 'strategy_configured', { source: 'unlock_ai_generated' });

            // Retornar el ID del nuevo proyecto generado
            res.json({ id: String(newProjectId), success: true, message: 'Tu Estrategia Maestra única ha sido generada correctamente.' });
        } catch (genError) {
            console.error("⚠️ [Unlock Strategy Gen Error] La generación por IA falló:", genError);
            
            // FALLBACK SEGURO: Copiar la estrategia del proyecto maestro directamente para evitar que el onboarding se interrumpa
            try {
                process.stdout.write(`⚠️ [FALLBACK ACTIVADO] Copiando estrategia maestra pre-diseñada para Proyecto ID: ${newProjectId} debido a fallo de IA: ${genError.message}\n`);
                await pool.query('UPDATE projects SET strategy_json = ? WHERE id = ?', [master.strategy_json, newProjectId]);
                
                await logSystemActivity(req.user.id, req.user.email, 'UNLOCK_MASTER_STRATEGY_FALLBACK', 'project', newProjectId, { masterName: master.name, error: genError.message });
                
                return res.json({ 
                    id: String(newProjectId), 
                    success: true, 
                    warning: 'La generación por IA falló temporalmente, por lo que se aplicó la estrategia maestra pre-generada optimizada.',
                    errorDetails: genError.message || String(genError)
                });
            } catch (fallbackError) {
                console.error("❌ [Unlock Strategy Fallback Error] Error fatal al aplicar estrategia de respaldo:", fallbackError);
                return res.status(500).json({ 
                    error: 'Error al aplicar el plan de respaldo para el proyecto. Puedes reintentar.',
                    details: fallbackError.message
                });
            }
        }
    } catch (error) {
        console.error("[Unlock Error]", error);
        res.status(500).json({ error: error.message || 'Error al generar la estrategia personalizada' });
    }
});

// ======================================================
//  ANALIZADOR INTELIGENTE
// ======================================================

router.post('/analyze-site', async (req, res) => {
    process.stdout.write(`\n[CRITICAL SCRAPE] Solicitud analyze-site recibida para URL a las ${new Date().toISOString()}\n`);
    const { url } = req.body;
    if (!url) return res.status(400).json({ error: 'URL no proporcionada' });

    try {
        const fetchUrl = (targetUrl) => {
            return new Promise((resolve, reject) => {
                const options = {
                    headers: {
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
                        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
                    },
                    timeout: 15000
                };
                https.get(targetUrl, options, (response) => {
                    if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
                        return fetchUrl(new URL(response.headers.location, targetUrl).href).then(resolve).catch(reject);
                    }
                    if (response.statusCode !== 200) return reject(new Error(`Servidor respondió con código ${response.statusCode}`));
                    let data = '';
                    response.on('data', (chunk) => data += chunk);
                    response.on('end', () => resolve(data));
                }).on('error', (err) => reject(err));
            });
        };

        const html = await fetchUrl(url);
        
        // LIMPIEZA PROFUNDA DE HTML
        let cleanText = html
            .replace(/<script\b[^>]*>([\s\S]*?)<\/script>/gim, "") // Quitar scripts
            .replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gim, "")   // Quitar estilos
            .replace(/<!--[\s\S]*?-->/g, "")                      // Quitar comentarios HTML
            .replace(/<svg\b[^>]*>([\s\S]*?)<\/svg>/gim, "")      // Quitar SVGs
            .replace(/<[^+]>+/g, ' ')                             // Quitar tags pero dejar espacio
            .replace(/&nbsp;/g, ' ')
            .replace(/\s+/g, ' ')                                 // Unificar espacios
            .trim();

        process.stdout.write(`[SCRAPER AUDIT] Longitud extraída: ${cleanText.length} caracteres. Llamando a Gemini...\n`);

        if (!cleanText || cleanText.length < 200) {
            return res.status(422).json({ error: 'No se pudo extraer contenido suficiente. El sitio podría estar protegido o cargado dinámicamente.' });
        }

        const analysis = await analyzeWebsiteContent(cleanText);
        res.json(analysis);

    } catch (error) {
        console.error("[Analyze Site Error]", error);
        res.status(500).json({ error: error.message || 'Error analizando el sitio web.' });
    }
});

// ======================================================
//  CRUD DE PROYECTOS
// ======================================================

router.get('/', async (req, res) => {
  try {
    let query = `
      SELECT p.*, parent.name as parent_name, parent.digital_product_url as parent_digital_product_url,
             parent.multimedia_json as parent_multimedia_json,
             parent.lead_magnet_url as parent_lead_magnet_url,
             parent.whatsapp_group_url as parent_whatsapp_group_url,
             (p.user_id = ?) as is_owner,
             EXISTS(SELECT 1 FROM unlocked_projects up WHERE up.project_id = p.id AND up.user_id = ?) as is_unlocked
      FROM projects p 
      LEFT JOIN projects parent ON p.master_parent_id = parent.id
      LEFT JOIN unlocked_projects up ON p.id = up.project_id AND up.user_id = ?
      WHERE p.user_id = ? ${req.user.role === 'admin' ? '' : 'AND p.is_master = 0'} ORDER BY p.updated_at DESC
    `;
    let params = [req.user.id, req.user.id, req.user.id, req.user.id];

    const [rows] = await pool.query(query, params);
    const effectiveLimits = await getEffectiveLimits(req.user.id);
    const projectStatusMap = effectiveLimits.projectStatus || {};

    const projects = rows.map(p => {
        const status = projectStatusMap[p.id] || { planName: p.plan_slug || 'starter', isBlocked: false };
        const childMm = safeParseJson(p.multimedia_json) || {};
        const parentMm = safeParseJson(p.parent_multimedia_json) || {};

        if (p.master_parent_id && parentMm.leadMagnets && Array.isArray(parentMm.leadMagnets) && parentMm.leadMagnets.length > 0) {
            childMm.leadMagnets = parentMm.leadMagnets;
        } else if ((!childMm.leadMagnets || !Array.isArray(childMm.leadMagnets) || childMm.leadMagnets.length === 0) &&
            (parentMm.leadMagnets && Array.isArray(parentMm.leadMagnets) && parentMm.leadMagnets.length > 0)) {
            childMm.leadMagnets = parentMm.leadMagnets;
        }

        if (p.master_parent_id && parentMm.thankYouPage && Object.keys(parentMm.thankYouPage).length > 0) {
            childMm.thankYouPage = {
                ...(childMm.thankYouPage || {}),
                ...parentMm.thankYouPage,
                ...(childMm.thankYouPage?.upsellButtonUrl ? { upsellButtonUrl: childMm.thankYouPage.upsellButtonUrl } : {}),
                ...(childMm.thankYouPage?.ctaLink ? { ctaLink: childMm.thankYouPage.ctaLink } : {})
            };
        } else if ((!childMm.thankYouPage || Object.keys(childMm.thankYouPage).length === 0) &&
            (parentMm.thankYouPage && Object.keys(parentMm.thankYouPage).length > 0)) {
            childMm.thankYouPage = parentMm.thankYouPage;
        }

        const effectiveLeadMagnetUrl = p.master_parent_id ? (p.parent_lead_magnet_url || p.lead_magnet_url) : p.lead_magnet_url;

        return {
            ...p,
            pain_points: safeParseJson(p.pain_points),
            key_benefits: safeParseJson(p.key_benefits),
            affiliate_links: safeParseJson(p.affiliate_links),
            strategy_json: safeParseJson(p.strategy_json),
            multimedia_json: childMm,
            lead_magnet_url: effectiveLeadMagnetUrl,
            digital_product_url: p.master_parent_id ? p.parent_digital_product_url : p.digital_product_url,
            whatsappGroupUrl: p.whatsapp_group_url || (p.master_parent_id ? p.parent_whatsapp_group_url : undefined),
            whatsapp_group_url: p.whatsapp_group_url || (p.master_parent_id ? p.parent_whatsapp_group_url : undefined),
            planId: p.plan_id ? String(p.plan_id) : undefined,
            planSlug: status.planName,
            isBlocked: status.isBlocked,
            isMaster: !!p.is_master,
            isActive: isRowActive(p.is_active),
            isUnlocked: req.user.role === 'admin' ? true : !!p.is_unlocked,
            masterParentId: p.master_parent_id ? String(p.master_parent_id) : undefined,
            masterName: p.master_parent_id ? (p.parent_name || undefined) : undefined
        };
    });
    res.json(projects);
  } catch (error) { res.status(500).json({ error: 'Error cargando proyectos' }); }
});

router.get('/:id', async (req, res) => {
  try {
    const [rows] = await pool.query(`
        SELECT p.*, parent.name as parent_name, parent.digital_product_url as parent_digital_product_url,
               parent.multimedia_json as parent_multimedia_json,
               parent.lead_magnet_url as parent_lead_magnet_url,
               parent.whatsapp_group_url as parent_whatsapp_group_url,
               (p.user_id = ?) as is_owner
        FROM projects p 
        LEFT JOIN projects parent ON p.master_parent_id = parent.id
        LEFT JOIN unlocked_projects up ON p.id = up.project_id AND up.user_id = ?
        WHERE p.id = ? AND (p.user_id = ? OR up.user_id = ? OR ? = 'admin') LIMIT 1
    `, [req.user.id, req.user.id, req.params.id, req.user.id, req.user.id, req.user.role]);
    if (rows.length === 0) return res.status(404).json({ error: 'No encontrado' });
    const project = rows[0];
    
    const effectiveLimits = await getEffectiveLimits(req.user.id);
    const status = (effectiveLimits.projectStatus || {})[project.id] || { planName: project.plan_slug || 'starter', isBlocked: false };

    project.pain_points = safeParseJson(project.pain_points);
    project.key_benefits = safeParseJson(project.key_benefits);
    project.affiliate_links = safeParseJson(project.affiliate_links);
    project.strategy_json = safeParseJson(project.strategy_json);
    project.digital_product_url = project.master_parent_id ? project.parent_digital_product_url : project.digital_product_url;

    // Manejar multimedia_json heredando del proyecto maestro (fuente de verdad)
    const childMm = safeParseJson(project.multimedia_json) || {};
    const parentMm = safeParseJson(project.parent_multimedia_json) || {};
    if (project.master_parent_id && parentMm.leadMagnets && Array.isArray(parentMm.leadMagnets) && parentMm.leadMagnets.length > 0) {
        childMm.leadMagnets = parentMm.leadMagnets;
    } else if ((!childMm.leadMagnets || !Array.isArray(childMm.leadMagnets) || childMm.leadMagnets.length === 0) &&
        (parentMm.leadMagnets && Array.isArray(parentMm.leadMagnets) && parentMm.leadMagnets.length > 0)) {
        childMm.leadMagnets = parentMm.leadMagnets;
    }

    if (project.master_parent_id && parentMm.thankYouPage && Object.keys(parentMm.thankYouPage).length > 0) {
        childMm.thankYouPage = {
            ...(childMm.thankYouPage || {}),
            ...parentMm.thankYouPage,
            ...(childMm.thankYouPage?.upsellButtonUrl ? { upsellButtonUrl: childMm.thankYouPage.upsellButtonUrl } : {}),
            ...(childMm.thankYouPage?.ctaLink ? { ctaLink: childMm.thankYouPage.ctaLink } : {})
        };
    } else if ((!childMm.thankYouPage || Object.keys(childMm.thankYouPage).length === 0) &&
        (parentMm.thankYouPage && Object.keys(parentMm.thankYouPage).length > 0)) {
        childMm.thankYouPage = parentMm.thankYouPage;
    }

    if (project.master_parent_id && project.parent_lead_magnet_url) {
        project.lead_magnet_url = project.parent_lead_magnet_url;
    }
    project.whatsappGroupUrl = project.whatsapp_group_url || (project.master_parent_id ? project.parent_whatsapp_group_url : undefined);
    project.whatsapp_group_url = project.whatsappGroupUrl;
    project.multimedia_json = childMm;

    project.planId = project.plan_id ? String(project.plan_id) : undefined;
    project.planSlug = status.planName;
    project.isBlocked = status.isBlocked;
    project.isMaster = !!project.is_master;
    project.isActive = isRowActive(project.is_active);
    project.masterParentId = project.master_parent_id ? String(project.master_parent_id) : undefined;
    project.masterName = project.master_parent_id ? (project.parent_name || undefined) : undefined;
    res.json(project);
  } catch (error) { res.status(500).json({ error: error.message }); }
});

router.patch('/:id/toggle-active', async (req, res) => {
    const { id } = req.params;
    const { isActive } = req.body;

    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'No autorizado' });
    }

    try {
        const isActiveVal = isActive ? 1 : 0;
        console.log(`[PATCH TOGGLE ACTIVE] Iniciando para proyecto ${id}. Valor solicitado: ${isActive} -> DB: ${isActiveVal}`);
        
        const [result] = await pool.query(
            'UPDATE projects SET is_active = ?, updated_at = NOW() WHERE id = ?',
            [isActiveVal, id]
        );

        if (result.affectedRows === 0) {
            console.error(`[PATCH TOGGLE ACTIVE ERROR] Proyecto ${id} no encontrado o no se pudo actualizar.`);
            return res.status(404).json({ error: 'Proyecto no encontrado' });
        }

        console.log(`[PATCH TOGGLE ACTIVE SUCCESS] Proyecto ${id} actualizado correctamente a is_active=${isActiveVal}`);
        res.json({ success: true, isActive: !!isActiveVal });
    } catch (error) {
        console.error("[PATCH Toggle Active Error]", error);
        res.status(500).json({ error: 'Error al cambiar el estado de activación', details: error.message });
    }
});

router.post('/', async (req, res) => {
  const { name, niche, description, targetAudience, brandTone, productName, mainGoal, painPoints, keyBenefits, affiliateLinks, strategy_json, fullPrice, commissionRate, leadMagnetType, leadMagnetUrl, salesPageUrl, digitalProductUrl, whatsappGroupUrl, whatsapp_group_url, isMaster, isActive, hotmart_rating, hotmart_temperature, hotmart_blueprint, hotmartRating, hotmartTemperature, hotmartBlueprint } = req.body;
  try {
    // Verificar límites del usuario de forma dinámica
    const [userProjects] = await pool.query('SELECT id FROM projects WHERE user_id = ? AND is_master = 0', [req.user.id]);
    const effectiveLimits = await getEffectiveLimits(req.user.id);
    const maxProjects = effectiveLimits.maxProjects;

    if (userProjects.length >= maxProjects && req.user.role !== 'admin') {
        await recordFreePlanLimitIfApplicable(req.user.id, effectiveLimits, 'projects');
        return res.status(403).json({ error: `Has alcanzado el límite de ${maxProjects} proyectos en tu plan.` });
    }

    const isMasterFinal = (req.user.role === 'admin' && isMaster === true) ? 1 : 0;
    const isActiveFinal = (req.user.role === 'admin' && isMasterFinal === 1 && isActive !== undefined) ? (isActive ? 1 : 0) : 1;
    
    // Obtener el plan Starter para el nuevo proyecto
    const [starterPlan] = await pool.query("SELECT id, slug FROM plans WHERE slug = 'starter' LIMIT 1");
    const planId = starterPlan[0]?.id || null;
    const planSlug = starterPlan[0]?.slug || 'starter';

    const finalAffiliateLinks = (affiliateLinks && affiliateLinks.length > 0) ? affiliateLinks : DEFAULT_AFFILIATE_LINKS;
    const finalWhatsappGroupUrl = whatsappGroupUrl !== undefined ? whatsappGroupUrl : (whatsapp_group_url || '');

    const finalRating = hotmart_rating || hotmartRating || null;
    const finalTemperature = hotmart_temperature || hotmartTemperature || null;
    const finalBlueprint = hotmart_blueprint || hotmartBlueprint || null;

    const [result] = await pool.query(
      `INSERT INTO projects (user_id, name, niche, description, target_audience, brand_tone, product_name, main_goal, pain_points, key_benefits, affiliate_links, strategy_json, multimedia_json, full_price, commission_rate, lead_magnet_type, lead_magnet_url, sales_page_url, digital_product_url, whatsapp_group_url, is_master, is_active, plan_id, plan_slug, hotmart_rating, hotmart_temperature, hotmart_blueprint, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
      [req.user.id, name, niche, description, targetAudience, brandTone, productName, mainGoal, JSON.stringify(painPoints || []), JSON.stringify(keyBenefits || []), JSON.stringify(finalAffiliateLinks), strategy_json ? JSON.stringify(strategy_json) : null, req.body.multimedia_json ? JSON.stringify(req.body.multimedia_json) : null, fullPrice || 0, commissionRate || 0, leadMagnetType || '', leadMagnetUrl || '', salesPageUrl || '', digitalProductUrl || '', finalWhatsappGroupUrl, isMasterFinal, isActiveFinal, planId, planSlug, finalRating, finalTemperature, finalBlueprint]
    );
    await logSystemActivity(req.user.id, req.user.email, 'CREATE_PROJECT', 'project', result.insertId, { name });
    if (isMasterFinal === 0) {
      await recordCommercialMilestone(req.user.id, 'project_created', { mode: 'created' });
      if (strategy_json) {
        await recordCommercialMilestone(req.user.id, 'strategy_configured', { source: 'project_created_with_strategy' });
      }
    }
    clearLimitsCache(req.user.id);
    res.json({ id: result.insertId });
  } catch (error) { res.status(500).json({ error: 'Error BD' }); }
});

router.put('/:id', async (req, res) => {
  const { id } = req.params;
  const body = req.body;
  try {
    const [check] = await pool.query('SELECT * FROM projects WHERE id = ?', [id]);
    if (check.length === 0 || (check[0].user_id !== req.user.id && req.user.role !== 'admin')) {
      return res.status(403).json({ error: 'No autorizado' });
    }
    
    const existing = check[0];
    
    // Fusión de datos: Si el campo no viene en el body, mantenemos el valor actual de la DB
    const name = body.name !== undefined ? body.name : existing.name;
    const niche = body.niche !== undefined ? body.niche : existing.niche;
    const description = body.description !== undefined ? body.description : existing.description;
    const targetAudience = body.targetAudience !== undefined ? body.targetAudience : existing.target_audience;
    const brandTone = body.brandTone !== undefined ? body.brandTone : existing.brand_tone;
    const productName = body.productName !== undefined ? body.productName : existing.product_name;
    const mainGoal = body.mainGoal !== undefined ? body.mainGoal : existing.main_goal;
    
    const painPoints = body.painPoints !== undefined ? JSON.stringify(body.painPoints) : existing.pain_points;
    const keyBenefits = body.keyBenefits !== undefined ? JSON.stringify(body.keyBenefits) : existing.key_benefits;
    
    // Proteger y validar enlaces de afiliado: No permitir la eliminación de los dos por defecto
    let affiliateLinks = existing.affiliate_links;
    let parsedAffiliateLinks = [];
    if (body.affiliateLinks !== undefined) {
      let incoming = Array.isArray(body.affiliateLinks) ? body.affiliateLinks : safeParseJson(body.affiliateLinks, []);
      if (!Array.isArray(incoming)) incoming = [];
      const existingParsed = safeParseJson(existing.affiliate_links, []) || [];
      if (incoming.length < 2) {
        if (!incoming[0]) incoming[0] = existingParsed[0] || DEFAULT_AFFILIATE_LINKS[0];
        if (!incoming[1]) incoming[1] = existingParsed[1] || DEFAULT_AFFILIATE_LINKS[1];
      }
      parsedAffiliateLinks = incoming;
      affiliateLinks = JSON.stringify(incoming);
    } else {
      parsedAffiliateLinks = safeParseJson(existing.affiliate_links, []) || [];
    }

    const strategy_json = body.strategy_json !== undefined ? JSON.stringify(body.strategy_json) : existing.strategy_json;
    const multimedia_json = body.multimedia_json !== undefined ? JSON.stringify(body.multimedia_json) : existing.multimedia_json;
    
    const fullPrice = body.fullPrice !== undefined ? body.fullPrice : existing.full_price;
    const commissionRate = body.commissionRate !== undefined ? body.commissionRate : existing.commission_rate;
    const leadMagnetType = body.leadMagnetType !== undefined ? body.leadMagnetType : existing.lead_magnet_type;
    const leadMagnetUrl = body.leadMagnetUrl !== undefined ? body.leadMagnetUrl : existing.lead_magnet_url;
    const salesPageUrl = body.salesPageUrl !== undefined ? body.salesPageUrl : existing.sales_page_url;
    const whatsappGroupUrl = body.whatsappGroupUrl !== undefined 
        ? body.whatsappGroupUrl 
        : (body.whatsapp_group_url !== undefined ? body.whatsapp_group_url : existing.whatsapp_group_url);
    
    const isMasterFinal = (req.user.role === 'admin' && body.isMaster !== undefined) ? (body.isMaster ? 1 : 0) : (existing.is_master ? 1 : 0);
    const isActiveFinal = (req.user.role === 'admin' && body.isActive !== undefined) ? (body.isActive ? 1 : 0) : (isRowActive(existing.is_active) ? 1 : 0);
    const finalDigitalProductUrl = existing.master_parent_id ? null : (body.digitalProductUrl !== undefined ? body.digitalProductUrl : existing.digital_product_url);

    const hotmartRating = body.hotmart_rating !== undefined ? body.hotmart_rating : (body.hotmartRating !== undefined ? body.hotmartRating : existing.hotmart_rating);
    const hotmartTemperature = body.hotmart_temperature !== undefined ? body.hotmart_temperature : (body.hotmartTemperature !== undefined ? body.hotmartTemperature : existing.hotmart_temperature);
    const hotmartBlueprint = body.hotmart_blueprint !== undefined ? body.hotmart_blueprint : (body.hotmartBlueprint !== undefined ? body.hotmartBlueprint : existing.hotmart_blueprint);

    // Log detallado para depuración
    console.log(`[PROJECT UPDATE] ID: ${id}, Role: ${req.user.role}, Incoming isActive: ${body.isActive}, Final is_active: ${isActiveFinal}`);

    await pool.query(
      `UPDATE projects SET name=?, niche=?, description=?, target_audience=?, brand_tone=?, product_name=?, main_goal=?, pain_points=?, key_benefits=?, affiliate_links=?, strategy_json=?, multimedia_json=?, full_price=?, commission_rate=?, lead_magnet_type=?, lead_magnet_url=?, sales_page_url=?, digital_product_url=?, whatsapp_group_url=?, is_master=?, is_active=?, hotmart_rating=?, hotmart_temperature=?, hotmart_blueprint=?, updated_at=NOW() WHERE id=?`,
      [name, niche, description, targetAudience, brandTone, productName, mainGoal, painPoints, keyBenefits, affiliateLinks, strategy_json, multimedia_json, fullPrice || 0, commissionRate || 0, leadMagnetType || '', leadMagnetUrl || '', salesPageUrl || '', finalDigitalProductUrl, whatsappGroupUrl || '', isMasterFinal, isActiveFinal, hotmartRating, hotmartTemperature, hotmartBlueprint, id]
    );

    if (
      body.strategy_json !== undefined &&
      isGenuineUserContentAction({
        isMasterProject: Boolean(isMasterFinal),
        actorUserId: req.user.id,
        ownerUserId: existing.user_id,
        actorRole: req.user.role,
        isGenerated: true
      })
    ) {
      await recordCommercialMilestone(req.user.id, 'strategy_configured', { source: 'user_strategy_edit' });
    }

    // Si se actualizó el enlace de whatsapp, sincronizarlo automáticamente con thankyoupage_json de las páginas del proyecto
    if (whatsappGroupUrl !== undefined && whatsappGroupUrl !== null) {
      try {
        const [lps] = await pool.query('SELECT id, thankyoupage_json FROM landing_pages WHERE project_id = ?', [id]);
        for (const lp of lps) {
          const ty = safeParseJson(lp.thankyoupage_json);
          if (ty) {
            ty.ctaLink = whatsappGroupUrl;
            await pool.query('UPDATE landing_pages SET thankyoupage_json = ? WHERE id = ?', [JSON.stringify(ty), lp.id]);
          }
        }
      } catch (e) {
        console.warn('Error syncing landing_pages thankyoupage_json ctaLink:', e);
      }
    }

    // Si se actualizaron los enlaces de afiliado, sincronizar el primer hotlink (Precio Full) con thankyoupage_json de las páginas
    if (body.affiliateLinks !== undefined && Array.isArray(parsedAffiliateLinks) && parsedAffiliateLinks.length > 0) {
      try {
        const firstFullLink = parsedAffiliateLinks.find(l => l && l.label && (l.label.toLowerCase().includes('full') || l.label.toLowerCase().includes('principal'))) || parsedAffiliateLinks[0];
        if (firstFullLink && firstFullLink.url && firstFullLink.url.trim() !== '') {
          const [lps] = await pool.query('SELECT id, thankyoupage_json FROM landing_pages WHERE project_id = ?', [id]);
          for (const lp of lps) {
            const ty = safeParseJson(lp.thankyoupage_json);
            if (ty) {
              ty.upsellButtonUrl = firstFullLink.url.trim();
              await pool.query('UPDATE landing_pages SET thankyoupage_json = ? WHERE id = ?', [JSON.stringify(ty), lp.id]);
            }
          }
        }
      } catch (e) {
        console.warn('Error syncing landing_pages thankyoupage_json upsellButtonUrl:', e);
      }
    }
    res.json({ message: 'Actualizado' });
  } catch (error) { 
    console.error("[Update Project Error]", error);
    res.status(500).json({ error: 'Error al actualizar el proyecto', details: error.message }); 
  }
});

router.delete('/:id', async (req, res) => {
  try {
    // 1. Obtener user_id y master_parent_id antes de borrar
    const [proj] = await pool.query('SELECT user_id, master_parent_id FROM projects WHERE id = ?', [req.params.id]);
    if (proj.length === 0) return res.status(404).json({ error: 'No encontrado' });
    
    const projectOwnerId = proj[0].user_id;
    const masterParentId = proj[0].master_parent_id;

    // Caso: El usuario NO es dueño ni admin (intento de quitar de biblioteca)
    if (projectOwnerId !== req.user.id && req.user.role !== 'admin') {
        await pool.query('DELETE FROM unlocked_projects WHERE user_id = ? AND project_id = ?', [req.user.id, req.params.id]);
        return res.json({ message: 'Quitado de biblioteca.' });
    }
    
    // 2. Si es un clon de la biblioteca maestra, limpiar el registro de desbloqueo
    if (masterParentId) {
        await pool.query('DELETE FROM unlocked_projects WHERE user_id = ? AND project_id = ?', [projectOwnerId, masterParentId]);
    }

    // 3. Borrar el proyecto
    await pool.query('DELETE FROM projects WHERE id = ?', [req.params.id]);
    
    // 4. Log de actividad (asegurando DELETE_PROJECT)
    await logSystemActivity(req.user.id, req.user.email, 'DELETE_PROJECT', 'project', req.params.id, {});
    
    clearLimitsCache(req.user.id);
    res.json({ message: 'Eliminado.' });
  } catch (error) { 
      res.status(500).json({ error: error.message }); 
  }
});

router.post('/:id/generate-strategy', async (req, res) => {
    // 1. FORZADO DE SALIDA EN CONSOLA (Bypassing buffering)
    process.stdout.write(`\n[CRITICAL AUDIT] Recibida petición POST /generate-strategy para ID: ${req.params.id} a las ${new Date().toISOString()}\n`);
    
    try {
        process.stdout.write(`[DB CHECK] Iniciando verificación para Proyecto ID: ${req.params.id}\n`);
        // 2. Log de seguimiento de conexión BD granular
        const [check] = await pool.query('SELECT user_id, is_master FROM projects WHERE id = ?', [req.params.id]);
        process.stdout.write(`[DB CHECK] Proyecto encontrado: ${check.length > 0}. Iniciando Pipeline...\n`);

        if (check.length === 0 || (check[0].user_id !== req.user.id && req.user.role !== 'admin')) {
            console.warn(`[AUTH WARN] Intento de acceso no autorizado o proyecto inexistente: ${req.params.id}`);
            return res.status(403).json({ error: 'No autorizado' });
        }

        // Verificar si el proyecto está bloqueado por límites de plan
        const effectiveLimits = await getEffectiveLimits(req.user.id);
        const status = (effectiveLimits.projectStatus || {})[req.params.id];
        if (status?.isBlocked && req.user.role !== 'admin') {
            await recordFreePlanLimitIfApplicable(req.user.id, effectiveLimits, 'projects');
            return res.status(403).json({ error: 'Este proyecto está bloqueado. Mejora tu plan para activarlo.' });
        }

        // Call pipeline passing only the ID
        const strategyJson = await generateFullStrategy(req.params.id);
        process.stdout.write(`[PIPELINE SUCCESS] IA devolvió datos para ID: ${req.params.id}. Actualizando BD...\n`);

        await pool.query('UPDATE projects SET strategy_json = ? WHERE id = ?', [JSON.stringify(strategyJson), req.params.id]);
        process.stdout.write(`[DB UPDATE] Estrategia guardada exitosamente para ID: ${req.params.id}\n`);

        if (
            isGenuineUserContentAction({
                isMasterProject: Boolean(check[0].is_master),
                actorUserId: req.user.id,
                ownerUserId: check[0].user_id,
                actorRole: req.user.role,
                isGenerated: true
            })
        ) {
            await recordCommercialMilestone(req.user.id, 'strategy_configured', { source: 'manual_generate' });
        }
        
        res.json(strategyJson);
    } catch (e) { 
        console.error(`[ROUTE ERROR] Fallo crítico en generación para ${req.params.id}:`, e.message);
        res.status(500).json({ error: e.message }); 
    }
});

router.post('/:id/bulk-library-assets', async (req, res) => {
  try {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Solo administradores pueden realizar carga masiva en la biblioteca base.' });
    }

    const projectId = parseInt(req.params.id, 10);
    if (isNaN(projectId) || projectId <= 0) {
      return res.status(400).json({ error: 'ID de proyecto inválido.' });
    }

    const [projRows] = await pool.query(
      'SELECT id, user_id, multimedia_json FROM projects WHERE id = ?',
      [projectId]
    );
    if (projRows.length === 0) {
      return res.status(404).json({ error: 'Proyecto no encontrado.' });
    }
    const project = projRows[0];

    const rawTitles = Array.isArray(req.body?.titles) ? req.body.titles : [];
    const targets = req.body?.targets || {};
    const includeReels = targets.reels === true;
    const includeCarousels = targets.carousels === true;
    const includeArticles = targets.articles === true;

    if (!includeReels && !includeCarousels && !includeArticles) {
      return res.status(400).json({ error: 'Debes seleccionar al menos un destino (Reels, Carruseles o Artículos).' });
    }

    // Limpiar, normalizar espacios/tabs y deduplicar dentro del mismo lote
    const seenInBatch = new Set();
    const cleanedTitles = [];
    for (const item of rawTitles) {
      if (typeof item !== 'string') continue;
      const normalized = item.replace(/\t+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 255);
      if (!normalized) continue;
      const key = normalized.toLowerCase();
      if (seenInBatch.has(key)) continue;
      seenInBatch.add(key);
      cleanedTitles.push(normalized);
      if (cleanedTitles.length >= 500) break;
    }

    if (cleanedTitles.length === 0) {
      return res.status(400).json({ error: 'Ingresa al menos un título válido en la lista.' });
    }

    const cleanCtaCopy = typeof req.body?.ctaCopy === 'string'
      ? req.body.ctaCopy.trim().slice(0, 5000)
      : '';

    const created = { reels: 0, carousels: 0, articles: 0, total: 0 };
    const skipped = { reels: 0, carousels: 0, articles: 0, total: 0 };

    // 1. REELS (project_hooks) — desactivados (is_active = 0) + Copy CTA en Caption y Comentario Fijado
    if (includeReels) {
      const [existingHooks] = await pool.query(
        'SELECT LOWER(TRIM(title)) as norm_title FROM project_hooks WHERE project_id = ?',
        [projectId]
      );
      const existingHookSet = new Set(existingHooks.map(r => r.norm_title));
      const defaultHookStrategy = "Publicar este reel te permite mantener activas tus redes sociales, aportar contenido a tu audiencia y generar oportunidades para que más personas descubran tu negocio.";

      for (const title of cleanedTitles) {
        if (existingHookSet.has(title.toLowerCase())) {
          skipped.reels++;
          continue;
        }
        const contentJson = {
          script: "Aquí ingresa el guion del video persuasivo...",
          reelTitle: title,
          ads: cleanCtaCopy
            ? `${title}\n\n${cleanCtaCopy}`
            : "🔥 Aquí ingresa la descripción para tus anuncios...\n\n✅ Beneficio 1\n✅ Beneficio 2\n\n🔗 [LINK]",
          pinnedComment: cleanCtaCopy || "📌 Comentario fijado sugerido para este video...",
          videoUrl: "",
          downloadUrl: "",
          thumbs: [
            "Diseño Sugerido 1",
            "Diseño Sugerido 2",
            "Diseño Sugerido 3"
          ]
        };

        await pool.query(
          `INSERT INTO project_hooks (project_id, title, psychological_strategy, content_json, is_generated, is_active)
           VALUES (?, ?, ?, ?, 0, 0)`,
          [projectId, title, defaultHookStrategy, JSON.stringify(contentJson)]
        );
        existingHookSet.add(title.toLowerCase());
        created.reels++;
      }
    }

    // 2. CARRUSELES (project_carousels) — desactivados (is_active = 0) + Copy CTA en Caption / FeedCopy
    if (includeCarousels) {
      const [existingCarousels] = await pool.query(
        'SELECT LOWER(TRIM(title)) as norm_title FROM project_carousels WHERE project_id = ?',
        [projectId]
      );
      const existingCarouselSet = new Set(existingCarousels.map(r => r.norm_title));

      for (const title of cleanedTitles) {
        if (existingCarouselSet.has(title.toLowerCase())) {
          skipped.carousels++;
          continue;
        }
        const carouselCaption = cleanCtaCopy
          ? `${title}\n\n${cleanCtaCopy}`
          : "¡Aquí va la descripción o caption para tu post de Instagram/Facebook!";

        const contentJson = {
          slides: [
            {
              slideNumber: 1,
              title: title,
              description: "Descripción del primer slide para retener audiencia.",
              image: ""
            }
          ],
          caption: carouselCaption,
          feedCopy: carouselCaption
        };

        const defaultCarouselStrategy = JSON.stringify([
          "Atrae atención rápido.",
          "Educa y genera confianza.",
          "Convierte vistas en clientes."
        ]);

        await pool.query(
          `INSERT INTO project_carousels (project_id, title, psychological_strategy, content_json, is_generated, is_active)
           VALUES (?, ?, ?, ?, 0, 0)`,
          [projectId, title, defaultCarouselStrategy, JSON.stringify(contentJson)]
        );
        existingCarouselSet.add(title.toLowerCase());
        created.carousels++;
      }
    }

    // 3. ARTÍCULOS (articles) — solo el título en borrador y desactivados (is_active = 0)
    if (includeArticles) {
      const [existingArticles] = await pool.query(
        'SELECT LOWER(TRIM(title)) as norm_title FROM articles WHERE project_id = ?',
        [projectId]
      );
      const existingArticleSet = new Set(existingArticles.map(r => r.norm_title));
      const articleOwnerId = project.user_id || req.user.id;
      const defaultArticleStrategy = JSON.stringify({
        focus: "Describe el enfoque aquí...",
        keyword: "",
        searchVolume: "0",
        targetUrl: ""
      });

      for (const title of cleanedTitles) {
        if (existingArticleSet.has(title.toLowerCase())) {
          skipped.articles++;
          continue;
        }

        await pool.query(
          `INSERT INTO articles (user_id, project_id, title, psychological_strategy, status, is_generated, is_active, created_at)
           VALUES (?, ?, ?, ?, 'draft', 0, 0, NOW())`,
          [articleOwnerId, projectId, title, defaultArticleStrategy]
        );
        existingArticleSet.add(title.toLowerCase());
        created.articles++;
      }
    }

    // Guardar el último Copy CTA Base en multimedia_json del proyecto para comodidad en futuras tandas
    if (cleanCtaCopy) {
      try {
        const currentMm = safeParseJson(project.multimedia_json) || {};
        currentMm.bulkLibraryCtaCopy = cleanCtaCopy;
        await pool.query(
          'UPDATE projects SET multimedia_json = ?, updated_at = NOW() WHERE id = ?',
          [JSON.stringify(currentMm), projectId]
        );
      } catch (mmErr) {
        console.warn('No se pudo guardar bulkLibraryCtaCopy en multimedia_json:', mmErr.message);
      }
    }

    created.total = created.reels + created.carousels + created.articles;
    skipped.total = skipped.reels + skipped.carousels + skipped.articles;

    await logSystemActivity(req.user.id, req.user.email, 'BULK_CREATE_LIBRARY_ASSETS', 'project', projectId, {
      created,
      skipped,
      targets: { reels: includeReels, carousels: includeCarousels, articles: includeArticles }
    });

    res.json({
      success: true,
      created,
      skipped
    });
  } catch (error) {
    console.error('[Bulk Library Assets Error]', error);
    res.status(500).json({ error: 'Error al cargar los activos masivos en la biblioteca.' });
  }
});

export default router;
