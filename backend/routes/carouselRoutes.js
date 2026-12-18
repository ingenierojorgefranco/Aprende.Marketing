import express from 'express';
import pool from '../db.js';
import { authMiddleware } from '../authMiddleware.js';
import { DEFAULT_LIMITS, getEffectiveLimits } from './authRoutes.js';
import { Storage } from '@google-cloud/storage';
import {
    recordCommercialMilestone,
    recordFreePlanLimitIfApplicable,
    isGenuineUserContentAction
} from '../commercialActivityService.js';

const router = express.Router();
const storage = new Storage();
const bucketName = process.env.GCS_BUCKET_NAME || 'am-multimedia-assets';
router.use(authMiddleware);

const safeParseJson = (data) => {
    if (!data) return null;
    try {
        let p = typeof data === 'string' ? JSON.parse(data) : data;
        if (typeof p === 'string') p = JSON.parse(p);
        return p;
    } catch (e) {
        return null;
    }
};

const resolveAuthorizedProject = async (projectId, user, { allowMasterRead = false } = {}) => {
    const [rows] = await pool.query(
        'SELECT id, user_id, is_master, master_parent_id FROM projects WHERE id = ?',
        [projectId]
    );
    if (rows.length === 0) {
        return { allowed: false, status: 404, error: 'Proyecto no encontrado' };
    }
    const project = rows[0];
    const isAdmin = user && user.role === 'admin';
    const isOwner = user && String(project.user_id) === String(user.id);
    const isMaster = Boolean(project.is_master);

    if (isAdmin) return { allowed: true, project };
    if (isOwner && !isMaster) return { allowed: true, project };
    if (allowMasterRead && isMaster) return { allowed: true, project };

    return { allowed: false, status: 403, error: 'No tienes permiso para acceder o modificar recursos de este proyecto' };
};

/**
 * Obtiene los carruseles asignados a un proyecto
 */
router.get('/project/:projectId', async (req, res) => {
    const { projectId } = req.params;
    try {
        const access = await resolveAuthorizedProject(projectId, req.user, { allowMasterRead: true });
        if (!access.allowed) {
            return res.status(access.status).json({ error: access.error });
        }
        const masterParentId = access.project.master_parent_id;
        const isMaster = Boolean(access.project.is_master);
        const isAdmin = req.user && req.user.role === 'admin';

        let effectiveMasterParentId = masterParentId;
        if (!effectiveMasterParentId && !isMaster) {
            const [masterProjects] = await pool.query('SELECT id FROM projects WHERE is_master = 1 ORDER BY id ASC LIMIT 1');
            if (masterProjects.length > 0) {
                effectiveMasterParentId = masterProjects[0].id;
            }
        }

        let carousels = [];
        if (effectiveMasterParentId) {
            const effectiveLimits = await getEffectiveLimits(req.user.id);
            const isStarter = !isAdmin && effectiveLimits.planName === 'starter';

            // Traer carruseles reales del usuario (clonados o manuales)
            const [userRows] = await pool.query(
                `SELECT * FROM project_carousels WHERE project_id = ? ORDER BY ${isAdmin ? 'id ASC' : 'created_at ASC'}`,
                [projectId]
            );

            // Traer carruseles del maestro que no han sido clonados todavía (con soporte para search, skipMaster y limitMaster)
            const activeCondition = isAdmin ? '' : 'AND is_active = 1';
            let masterRows = [];
            if (req.query.search && req.query.search.trim()) {
                const searchPattern = `%${req.query.search.trim()}%`;
                const [sMaster] = await pool.query(
                    `SELECT * FROM project_carousels 
                     WHERE project_id = ? 
                     ${activeCondition}
                     AND id NOT IN (SELECT master_carousel_id FROM project_carousels WHERE project_id = ? AND master_carousel_id IS NOT NULL)
                     AND (title LIKE ? OR psychological_strategy LIKE ?)
                     ORDER BY title ASC LIMIT 100`,
                    [effectiveMasterParentId, projectId, searchPattern, searchPattern]
                );
                masterRows = sMaster;
            } else if (req.query.skipMaster === 'true') {
                masterRows = [];
            } else if (req.query.limitMaster) {
                const limitNum = Math.max(1, Math.min(100, parseInt(req.query.limitMaster) || 7));
                const [limitedMaster] = await pool.query(
                    `SELECT * FROM project_carousels 
                     WHERE project_id = ? 
                     ${activeCondition}
                     AND id NOT IN (SELECT master_carousel_id FROM project_carousels WHERE project_id = ? AND master_carousel_id IS NOT NULL)
                     ORDER BY RAND() LIMIT ?`,
                    [effectiveMasterParentId, projectId, limitNum]
                );
                masterRows = limitedMaster;
            } else {
                const masterQuery = `SELECT * FROM project_carousels 
                     WHERE project_id = ? 
                     ${activeCondition}
                     AND id NOT IN (SELECT master_carousel_id FROM project_carousels WHERE project_id = ? AND master_carousel_id IS NOT NULL)
                     ORDER BY id ASC`;
                const [allMaster] = await pool.query(masterQuery, [effectiveMasterParentId, projectId]);
                masterRows = allMaster;
            }
            
            const userCarousels = userRows.map(c => ({
                id: String(c.id),
                masterCarouselId: c.master_carousel_id ? String(c.master_carousel_id) : undefined,
                projectId: String(projectId),
                title: c.title,
                psychologicalStrategy: c.psychological_strategy,
                contentJson: safeParseJson(c.content_json),
                isUnlocked: true,
                isActive: !!c.is_active,
                isGenerated: !!c.is_generated,
                createdAt: c.created_at,
                updatedAt: c.updated_at
            }));

            const availableCarousels = masterRows.map(c => ({
                id: `available-${c.id}`,
                masterCarouselId: String(c.id),
                projectId: String(projectId),
                title: c.title,
                psychologicalStrategy: c.psychological_strategy,
                contentJson: safeParseJson(c.content_json),
                isUnlocked: false,
                isActive: !!c.is_active,
                isGenerated: false,
                createdAt: c.created_at,
                updatedAt: c.updated_at
            }));

            carousels = [...userCarousels, ...availableCarousels];
        } else {
            const activeCondition = isAdmin ? '' : 'AND is_active = 1';
            const [rows] = await pool.query(
                `SELECT * FROM project_carousels WHERE project_id = ? ${activeCondition} ORDER BY ${isAdmin ? 'id ASC' : 'created_at ASC'}`,
                [projectId]
            );
            carousels = rows.map(c => ({
                ...c,
                id: String(c.id),
                projectId: String(c.project_id),
                masterCarouselId: c.master_carousel_id ? String(c.master_carousel_id) : undefined,
                psychologicalStrategy: c.psychological_strategy,
                landingPageUrl: c.landing_page_url,
                contentJson: safeParseJson(c.content_json),
                isUnlocked: true,
                isActive: !!c.is_active,
                isGenerated: !!c.is_generated,
                createdAt: c.created_at,
                updatedAt: c.updated_at
            }));
        }

        res.json(carousels);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/**
 * Obtiene la biblioteca de carruseles maestros
 */
router.get('/library', async (req, res) => {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 5;
    const masterProjectId = req.query.masterProjectId;
    const projectId = req.query.projectId;
    const offset = (page - 1) * limit;

    try {
        const isAdmin = req.user && req.user.role === 'admin';
        const activeCondition = isAdmin ? '' : 'AND pc.is_active = 1';

        let effectiveMasterProjectId = masterProjectId;

        if (projectId && !isAdmin) {
            const access = await resolveAuthorizedProject(projectId, req.user, { allowMasterRead: true });
            if (!access.allowed) {
                return res.status(access.status).json({ error: access.error });
            }
            if (!effectiveMasterProjectId) {
                if (access.project.master_parent_id) {
                    effectiveMasterProjectId = access.project.master_parent_id;
                } else if (access.project.is_master) {
                    effectiveMasterProjectId = projectId;
                }
            }
        } else if (!effectiveMasterProjectId && projectId) {
            const [projRows] = await pool.query('SELECT master_parent_id, is_master FROM projects WHERE id = ?', [projectId]);
            if (projRows.length > 0) {
                if (projRows[0].master_parent_id) {
                    effectiveMasterProjectId = projRows[0].master_parent_id;
                } else if (projRows[0].is_master) {
                    effectiveMasterProjectId = projectId;
                }
            }
        }

        if (!effectiveMasterProjectId && !isAdmin) {
            effectiveMasterProjectId = -1;
        }

        let countQuery = `
            SELECT COUNT(*) as total 
            FROM project_carousels pc
            JOIN projects p ON pc.project_id = p.id
            WHERE p.is_master = 1 ${activeCondition}
        `;
        let dataQuery = `
            SELECT pc.*, p.name as project_name 
            FROM project_carousels pc
            JOIN projects p ON pc.project_id = p.id
            WHERE p.is_master = 1 ${activeCondition}
        `;
        const params = [];

        if (effectiveMasterProjectId) {
            countQuery += ` AND p.id = ?`;
            dataQuery += ` AND p.id = ?`;
            params.push(effectiveMasterProjectId);
        }

        if (projectId && !isAdmin) {
            const filterClause = ` AND pc.id NOT IN (SELECT master_carousel_id FROM project_carousels WHERE project_id = ? AND master_carousel_id IS NOT NULL)`;
            countQuery += filterClause;
            dataQuery += filterClause;
            params.push(projectId);
        }

        const orderClause = isAdmin ? 'ORDER BY pc.id ASC' : 'ORDER BY pc.created_at DESC';
        dataQuery += ` ${orderClause} LIMIT ? OFFSET ?`;
        const dataParams = [...params, limit, offset];

        // Contar total de carruseles maestros filtrados
        const [countRows] = await pool.query(countQuery, params);
        const total = countRows[0].total;

        // Obtener carruseles maestros paginados
        const [rows] = await pool.query(dataQuery, dataParams);

        const carousels = rows.map(c => ({
            id: String(c.id),
            masterCarouselId: String(c.id),
            title: c.title,
            psychologicalStrategy: c.psychological_strategy,
            projectName: c.project_name,
            contentJson: safeParseJson(c.content_json),
            isUnlocked: false,
            isActive: !!c.is_active,
            isGenerated: !!c.is_generated,
            createdAt: c.created_at,
            updatedAt: c.updated_at
        }));

        res.json({ carousels, total, data: carousels });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/**
 * Desbloquea un carrusel individual desde la biblioteca maestra (Copia física)
 */
router.post('/unlock-single', async (req, res) => {
    let { projectId, masterCarouselId, isGenerated } = req.body;
    if (!projectId || !masterCarouselId) return res.status(400).json({ error: "Faltan parámetros" });

    if (typeof masterCarouselId === 'string' && masterCarouselId.startsWith('available-')) {
        masterCarouselId = masterCarouselId.replace('available-', '');
    }
    const cleanMasterCarouselId = parseInt(masterCarouselId, 10);
    if (isNaN(cleanMasterCarouselId)) {
        return res.status(400).json({ error: "ID de carrusel maestro inválido" });
    }

    try {
        const access = await resolveAuthorizedProject(projectId, req.user, { allowMasterRead: false });
        if (!access.allowed) {
            return res.status(access.status).json({ error: access.error });
        }

        const effectiveLimits = await getEffectiveLimits(req.user.id);
        const maxAllowed = effectiveLimits.maxCarousels;
        
        if (req.user.role !== 'admin') {
            const cycleStartDate = effectiveLimits.cycleStartDate || '1970-01-01 00:00:00';
            const [countRows] = await pool.query(`
                SELECT COUNT(*) as total 
                FROM project_carousels c
                JOIN projects p ON c.project_id = p.id
                WHERE p.user_id = ? AND c.created_at >= ?
            `, [req.user.id, cycleStartDate]);
            
            if (countRows[0].total >= maxAllowed) {
                await recordFreePlanLimitIfApplicable(req.user.id, effectiveLimits, 'carousels');
                const msg = effectiveLimits.isRenewable === false
                    ? `Has alcanzado el límite de ${maxAllowed} carruseles de tu plan.`
                    : `Has alcanzado el límite mensual de ${maxAllowed} carruseles de tu plan para este ciclo.`;
                return res.status(403).json({ error: msg });
            }
        }

        let masterRows = [];
        if (req.user.role === 'admin') {
            [masterRows] = await pool.query('SELECT * FROM project_carousels WHERE id = ?', [cleanMasterCarouselId]);
        } else {
            [masterRows] = await pool.query(
                `SELECT pc.* FROM project_carousels pc
                 JOIN projects p ON pc.project_id = p.id
                 WHERE pc.id = ? AND p.is_master = 1`,
                [cleanMasterCarouselId]
            );
        }
        if (masterRows.length === 0) return res.status(404).json({ error: "Carrusel maestro no encontrado" });
        const master = masterRows[0];

        const clonedContent = master.content_json ? (typeof master.content_json === 'string' ? master.content_json : JSON.stringify(master.content_json)) : null;

        const [result] = await pool.query(
            `INSERT INTO project_carousels (project_id, master_carousel_id, title, psychological_strategy, content_json, is_generated)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [projectId, master.id, master.title, master.psychological_strategy, clonedContent, isGenerated ? 1 : 0]
        );

        if (
            isGenuineUserContentAction({
                isMasterProject: Boolean(access.project.is_master),
                actorUserId: req.user.id,
                ownerUserId: access.project.user_id,
                actorRole: req.user.role,
                isGenerated: Boolean(isGenerated)
            })
        ) {
            await recordCommercialMilestone(req.user.id, 'carousel_generated');
        }

        res.json({ id: String(result.insertId), success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/**
 * Desbloquea múltiples carruseles desde una lista de IDs maestros
 */
router.post('/unlock-multiple', async (req, res) => {
    const { projectId, masterCarouselIds, isGenerated } = req.body;
    if (!projectId || !masterCarouselIds || !Array.isArray(masterCarouselIds)) {
        return res.status(400).json({ error: "Faltan parámetros o formato inválido" });
    }

    const cleanMasterCarouselIds = masterCarouselIds.map(id => {
        if (typeof id === 'string' && id.startsWith('available-')) {
            return parseInt(id.replace('available-', ''), 10);
        }
        return parseInt(id, 10);
    }).filter(id => !isNaN(id));

    if (cleanMasterCarouselIds.length === 0) {
        return res.status(400).json({ error: "No hay IDs válidos para desbloquear" });
    }

    try {
        const access = await resolveAuthorizedProject(projectId, req.user, { allowMasterRead: false });
        if (!access.allowed) {
            return res.status(access.status).json({ error: access.error });
        }

        const effectiveLimits = await getEffectiveLimits(req.user.id);
        const maxAllowed = effectiveLimits.maxCarousels;
        
        if (req.user.role !== 'admin') {
            const cycleStartDate = effectiveLimits.cycleStartDate || '1970-01-01 00:00:00';
            const [countRows] = await pool.query(`
                SELECT COUNT(*) as total 
                FROM project_carousels c
                JOIN projects p ON c.project_id = p.id
                WHERE p.user_id = ? AND c.created_at >= ?
            `, [req.user.id, cycleStartDate]);
            
            if (countRows[0].total + cleanMasterCarouselIds.length > maxAllowed) {
                await recordFreePlanLimitIfApplicable(req.user.id, effectiveLimits, 'carousels');
                const msg = effectiveLimits.isRenewable === false
                    ? `Esta acción superaría el límite de ${maxAllowed} carruseles de tu plan.`
                    : `Esta acción superaría tu límite mensual de ${maxAllowed} carruseles para este ciclo.`;
                return res.status(403).json({ error: msg });
            }
        }

        let masterRows = [];
        if (req.user.role === 'admin') {
            [masterRows] = await pool.query('SELECT * FROM project_carousels WHERE id IN (?)', [cleanMasterCarouselIds]);
        } else {
            [masterRows] = await pool.query(
                `SELECT pc.* FROM project_carousels pc
                 JOIN projects p ON pc.project_id = p.id
                 WHERE pc.id IN (?) AND p.is_master = 1`,
                [cleanMasterCarouselIds]
            );
        }
        if (masterRows.length === 0) return res.status(404).json({ error: "Carruseles maestros no encontrados" });

        const results = [];
        for (const master of masterRows) {
            const clonedContent = master.content_json ? (typeof master.content_json === 'string' ? master.content_json : JSON.stringify(master.content_json)) : null;
            const [result] = await pool.query(
                `INSERT INTO project_carousels (project_id, master_carousel_id, title, psychological_strategy, content_json, is_generated)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [projectId, master.id, master.title, master.psychological_strategy, clonedContent, isGenerated ? 1 : 0]
            );
            results.push({ masterId: master.id, id: String(result.insertId), newId: result.insertId });
        }

        if (
            results.length > 0 &&
            isGenuineUserContentAction({
                isMasterProject: Boolean(access.project.is_master),
                actorUserId: req.user.id,
                ownerUserId: access.project.user_id,
                actorRole: req.user.role,
                isGenerated: Boolean(isGenerated)
            })
        ) {
            await recordCommercialMilestone(req.user.id, 'carousel_generated');
        }

        res.json({ success: true, results });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/**
 * Desbloquea carruseles para el usuario desde el proyecto maestro padre (Máximo 10)
 */
router.post('/unlock-more/:projectId', async (req, res) => {
    const { projectId } = req.params;
    try {
        const access = await resolveAuthorizedProject(projectId, req.user, { allowMasterRead: false });
        if (!access.allowed) {
            return res.status(access.status).json({ error: access.error });
        }
        
        const masterParentId = access.project.master_parent_id;
        if (!masterParentId) return res.status(400).json({ error: "Este proyecto no está vinculado a una biblioteca maestra." });

        const effectiveLimits = await getEffectiveLimits(req.user.id);
        const maxAllowed = effectiveLimits.maxCarousels;
        
        let maxToLoad = 10;
        if (req.user.role !== 'admin') {
            const cycleStartDate = effectiveLimits.cycleStartDate || '1970-01-01 00:00:00';
            const [countRows] = await pool.query(`
                SELECT COUNT(*) as total 
                FROM project_carousels c
                JOIN projects p ON c.project_id = p.id
                WHERE p.user_id = ? AND c.created_at >= ?
            `, [req.user.id, cycleStartDate]);
            
            const remaining = maxAllowed - countRows[0].total;
            
            if (remaining <= 0) {
                await recordFreePlanLimitIfApplicable(req.user.id, effectiveLimits, 'carousels');
                const msg = effectiveLimits.isRenewable === false
                    ? `Has alcanzado el límite de ${maxAllowed} carruseles de tu plan.`
                    : `Has alcanzado el límite mensual de ${maxAllowed} carruseles de tu plan para este ciclo.`;
                return res.status(403).json({ error: msg });
            }
            maxToLoad = Math.min(10, remaining);
        }

        const [availableCarousels] = await pool.query(
            `SELECT * FROM project_carousels 
             WHERE project_id = ? 
             AND id NOT IN (SELECT master_carousel_id FROM project_carousels WHERE project_id = ? AND master_carousel_id IS NOT NULL)
             LIMIT ?`,
            [masterParentId, projectId, maxToLoad]
        );

        if (availableCarousels.length === 0) {
            return res.status(404).json({ error: "No hay más carruseles disponibles en la biblioteca para este nicho." });
        }

        for (const carousel of availableCarousels) {
            const clonedContent = carousel.content_json ? (typeof carousel.content_json === 'string' ? carousel.content_json : JSON.stringify(carousel.content_json)) : null;
            await pool.query(
                `INSERT INTO project_carousels (project_id, master_carousel_id, title, psychological_strategy, content_json, is_generated)
                 VALUES (?, ?, ?, ?, ?, 0)`,
                [projectId, carousel.id, carousel.title, carousel.psychological_strategy, clonedContent]
            );
        }

        res.json({ success: true, count: availableCarousels.length });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/**
 * Actualiza la información de un carrusel
 */
router.put('/:id', async (req, res) => {
    let { id } = req.params;
    if (typeof id === 'string' && id.startsWith('available-')) {
        id = id.replace('available-', '');
    }
    const cleanId = parseInt(id, 10);
    if (isNaN(cleanId)) {
        return res.status(400).json({ error: "ID de carrusel inválido" });
    }

    const { landingPageUrl, isGenerated, contentJson, title, psychologicalStrategy, psychological_strategy, isActive } = req.body;
    const finalStrategy = psychological_strategy || psychologicalStrategy;
    
    // Normalizar valores booleanos para MySQL
    const normalizedIsActive = typeof isActive === 'boolean' 
        ? (isActive ? 1 : 0) 
        : (isActive !== undefined && isActive !== null ? (Number(isActive) ? 1 : 0) : undefined);

    const normalizedIsGenerated = typeof isGenerated === 'boolean'
        ? (isGenerated ? 1 : 0)
        : (isGenerated !== undefined && isGenerated !== null ? (Number(isGenerated) ? 1 : 0) : undefined);

    try {
        const fields = [];
        const values = [];

        if (landingPageUrl !== undefined) {
            fields.push('landing_page_url = ?');
            values.push(landingPageUrl || null);
        }
        if (normalizedIsGenerated !== undefined) {
            fields.push('is_generated = ?');
            values.push(normalizedIsGenerated);
        }
        if (contentJson !== undefined) {
            fields.push('content_json = ?');
            values.push(contentJson ? (typeof contentJson === 'string' ? contentJson : JSON.stringify(contentJson)) : null);
        }
        if (title !== undefined) {
            fields.push('title = ?');
            values.push(title || null);
        }
        if (finalStrategy !== undefined) {
            fields.push('psychological_strategy = ?');
            values.push(finalStrategy || null);
        }
        if (normalizedIsActive !== undefined) {
            fields.push('is_active = ?');
            values.push(normalizedIsActive);
        }

        const [existing] = await pool.query(
            `SELECT c.id, c.project_id, c.master_carousel_id, p.user_id AS project_owner_id, p.is_master AS project_is_master
             FROM project_carousels c
             JOIN projects p ON c.project_id = p.id
             WHERE c.id = ?`,
            [cleanId]
        );
        if (existing.length === 0) {
            return res.status(404).json({ error: `Carrusel con ID ${cleanId} no encontrado en la base de datos` });
        }

        const targetCarousel = existing[0];
        const isAdmin = req.user && req.user.role === 'admin';
        const isOwner = req.user && String(targetCarousel.project_owner_id) === String(req.user.id);
        const isMasterResource = Boolean(targetCarousel.project_is_master);

        if (!isAdmin && (!isOwner || isMasterResource)) {
            return res.status(403).json({ error: 'No tienes permiso para modificar este carrusel' });
        }

        if (fields.length > 0) {
            if (isAdmin) {
                // Solo los administradores propagan cambios entre carrusel maestro y clones
                if (targetCarousel.master_carousel_id) {
                    await pool.query(
                        `UPDATE project_carousels SET ${fields.join(', ')} WHERE id = ? OR id = ? OR master_carousel_id = ?`,
                        [...values, cleanId, targetCarousel.master_carousel_id, targetCarousel.master_carousel_id]
                    );
                } else if (isMasterResource) {
                    await pool.query(
                        `UPDATE project_carousels SET ${fields.join(', ')} WHERE id = ? OR master_carousel_id = ?`,
                        [...values, cleanId, cleanId]
                    );
                } else {
                    await pool.query(
                        `UPDATE project_carousels SET ${fields.join(', ')} WHERE id = ?`,
                        [...values, cleanId]
                    );
                }
            } else {
                // Usuarios estándar únicamente modifican su propio registro aislado
                await pool.query(
                    `UPDATE project_carousels SET ${fields.join(', ')} WHERE id = ?`,
                    [...values, cleanId]
                );
            }
        }
        if (
            normalizedIsGenerated === 1 &&
            isGenuineUserContentAction({
                isMasterProject: isMasterResource,
                actorUserId: req.user.id,
                ownerUserId: targetCarousel.project_owner_id,
                actorRole: req.user.role,
                isGenerated: true
            })
        ) {
            await recordCommercialMilestone(req.user.id, 'carousel_generated');
        }
        
        res.json({ success: true, id: cleanId, isActive: normalizedIsActive });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/**
 * Crea un nuevo carrusel manualmente
 */
router.post('/', async (req, res) => {
    const { projectId, title, psychologicalStrategy, contentJson } = req.body;
    if (!projectId) {
        return res.status(400).json({ error: 'Falta el ID del proyecto (projectId)' });
    }
    try {
        const access = await resolveAuthorizedProject(projectId, req.user, { allowMasterRead: false });
        if (!access.allowed) {
            return res.status(access.status).json({ error: access.error });
        }

        const effectiveLimits = await getEffectiveLimits(req.user.id);
        const maxAllowed = effectiveLimits.maxCarousels;
        
        if (req.user.role !== 'admin') {
            const cycleStartDate = effectiveLimits.cycleStartDate || '1970-01-01 00:00:00';
            const [countRows] = await pool.query(`
                SELECT COUNT(*) as total 
                FROM project_carousels c
                JOIN projects p ON c.project_id = p.id
                WHERE p.user_id = ? AND c.created_at >= ?
            `, [req.user.id, cycleStartDate]);
            
            if (countRows[0].total >= maxAllowed) {
                await recordFreePlanLimitIfApplicable(req.user.id, effectiveLimits, 'carousels');
                const msg = effectiveLimits.isRenewable === false
                    ? `Has alcanzado el límite de ${maxAllowed} carruseles de tu plan.`
                    : `Has alcanzado el límite mensual de ${maxAllowed} carruseles de tu plan para este ciclo.`;
                return res.status(403).json({ error: msg });
            }
        }

        const [result] = await pool.query(
            `INSERT INTO project_carousels (project_id, title, psychological_strategy, content_json, is_generated, is_active)
             VALUES (?, ?, ?, ?, 0, 1)`,
            [projectId, title, psychologicalStrategy, contentJson ? (typeof contentJson === 'string' ? contentJson : JSON.stringify(contentJson)) : null]
        );
        res.json({ id: result.insertId, success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/**
 * Elimina un carrusel
 */
router.delete('/:id', async (req, res) => {
    let { id } = req.params;
    if (typeof id === 'string' && id.startsWith('available-')) {
        id = id.replace('available-', '');
    }
    const cleanId = parseInt(id, 10);
    if (isNaN(cleanId)) {
        return res.status(400).json({ error: "ID de carrusel inválido" });
    }
    try {
        // 1. Obtener el carrusel y su proyecto propietario para verificar autorización ANTES de tocar GCS o BD
        const [rows] = await pool.query(
            `SELECT c.id, c.project_id, p.user_id AS project_owner_id, p.is_master AS project_is_master
             FROM project_carousels c
             JOIN projects p ON c.project_id = p.id
             WHERE c.id = ?`,
            [cleanId]
        );
        if (rows.length === 0) {
            return res.status(404).json({ error: `Carrusel con ID ${cleanId} no encontrado` });
        }

        const targetCarousel = rows[0];
        const isAdmin = req.user && req.user.role === 'admin';
        const isOwner = req.user && String(targetCarousel.project_owner_id) === String(req.user.id);
        const isMasterResource = Boolean(targetCarousel.project_is_master);

        if (!isAdmin && (!isOwner || isMasterResource)) {
            return res.status(403).json({ error: 'No tienes permiso para eliminar este carrusel' });
        }

        const projectId = targetCarousel.project_id;
        
        // 2. Eliminar físicamente todos los archivos subidos al bucket bajo la subcarpeta del carrusel específico
        try {
            const prefix = `Proyect/${projectId}/carrouseles/${cleanId}/`;
            const bucket = storage.bucket(bucketName);
            await bucket.deleteFiles({ prefix });
            console.log(`[GCS Clean] Eliminados todos los archivos bajo el prefijo del carrusel: ${prefix}`);
        } catch (gcsError) {
            // No detenemos el flujo si falla GCS para evitar que se bloquee el borrado del carrusel
            console.error('[GCS Clean Error] Error al eliminar archivos del bucket:', gcsError);
        }

        // 3. Eliminar el registro de la base de datos
        await pool.query('DELETE FROM project_carousels WHERE id = ?', [cleanId]);
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

export default router;
