import express from 'express';
import pool from '../db.js';
import { authMiddleware } from '../authMiddleware.js';
import { DEFAULT_LIMITS, getEffectiveLimits } from './authRoutes.js';
import {
    recordCommercialMilestone,
    recordFreePlanLimitIfApplicable,
    isGenuineUserContentAction
} from '../commercialActivityService.js';

const router = express.Router();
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
 * Obtiene los ganchos asignados a un proyecto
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

        let hooks = [];
        if (effectiveMasterParentId) {
            const effectiveLimits = await getEffectiveLimits(req.user.id);
            const isStarter = !isAdmin && effectiveLimits.planName === 'starter';

            // Traer ganchos reales del usuario (clonados o manuales)
            const [userRows] = await pool.query(
                `SELECT * FROM project_hooks WHERE project_id = ? ORDER BY ${isAdmin ? 'id ASC' : 'created_at ASC'}`,
                [projectId]
            );

            // Traer ganchos del maestro que no han sido clonados todavía (con soporte para search, skipMaster y limitMaster)
            const activeCondition = isAdmin ? '' : 'AND is_active = 1';
            let masterRows = [];
            if (req.query.search && req.query.search.trim()) {
                const searchPattern = `%${req.query.search.trim()}%`;
                const [sMaster] = await pool.query(
                    `SELECT * FROM project_hooks 
                     WHERE project_id = ? 
                     ${activeCondition}
                     AND id NOT IN (SELECT master_hook_id FROM project_hooks WHERE project_id = ? AND master_hook_id IS NOT NULL)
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
                    `SELECT * FROM project_hooks 
                     WHERE project_id = ? 
                     ${activeCondition}
                     AND id NOT IN (SELECT master_hook_id FROM project_hooks WHERE project_id = ? AND master_hook_id IS NOT NULL)
                     ORDER BY RAND() LIMIT ?`,
                    [effectiveMasterParentId, projectId, limitNum]
                );
                masterRows = limitedMaster;
            } else {
                const masterQuery = `SELECT * FROM project_hooks 
                     WHERE project_id = ? 
                     ${activeCondition}
                     AND id NOT IN (SELECT master_hook_id FROM project_hooks WHERE project_id = ? AND master_hook_id IS NOT NULL)
                     ORDER BY id ASC`;
                const [allMaster] = await pool.query(masterQuery, [effectiveMasterParentId, projectId]);
                masterRows = allMaster;
            }
            
            const userHooks = userRows.map(h => ({
                id: String(h.id),
                masterHookId: h.master_hook_id ? String(h.master_hook_id) : undefined,
                projectId: String(projectId),
                title: h.title,
                psychologicalStrategy: h.psychological_strategy,
                contentJson: safeParseJson(h.content_json),
                isUnlocked: true,
                isActive: !!h.is_active,
                isGenerated: !!h.is_generated,
                createdAt: h.created_at,
                updatedAt: h.updated_at
            }));

            const availableHooks = masterRows.map(h => ({
                id: `available-${h.id}`,
                masterHookId: String(h.id),
                projectId: String(projectId),
                title: h.title,
                psychologicalStrategy: h.psychological_strategy,
                contentJson: safeParseJson(h.content_json),
                isUnlocked: false,
                isActive: !!h.is_active,
                isGenerated: false,
                createdAt: h.created_at,
                updatedAt: h.updated_at
            }));

            hooks = [...userHooks, ...availableHooks];
        } else {
            const activeCondition = isAdmin ? '' : 'AND is_active = 1';
            const [rows] = await pool.query(
                `SELECT * FROM project_hooks WHERE project_id = ? ${activeCondition} ORDER BY ${isAdmin ? 'id ASC' : 'created_at ASC'}`,
                [projectId]
            );
            hooks = rows.map(h => ({
                ...h,
                id: String(h.id),
                projectId: String(h.project_id),
                masterHookId: h.master_hook_id ? String(h.master_hook_id) : undefined,
                psychologicalStrategy: h.psychological_strategy,
                landingPageUrl: h.landing_page_url,
                contentJson: safeParseJson(h.content_json),
                isUnlocked: true,
                isActive: !!h.is_active,
                isGenerated: !!h.is_generated,
                createdAt: h.created_at,
                updatedAt: h.updated_at
            }));
        }

        res.json(hooks);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/**
 * Obtiene la biblioteca de ganchos maestros
 */
router.get('/library', async (req, res) => {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 5;
    const masterProjectId = req.query.masterProjectId;
    const projectId = req.query.projectId; // Nuevo parámetro para filtrar
    const offset = (page - 1) * limit;

    try {
        const isAdmin = req.user && req.user.role === 'admin';
        const activeCondition = isAdmin ? '' : 'AND ph.is_active = 1';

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

        // Si no es admin y no se resolvió ningún masterProjectId, limitamos a un id inexistente (-1)
        // para que no mezcle ganchos de otros proyectos de la base de datos.
        if (!effectiveMasterProjectId && !isAdmin) {
            effectiveMasterProjectId = -1;
        }

        let countQuery = `
            SELECT COUNT(*) as total 
            FROM project_hooks ph
            JOIN projects p ON ph.project_id = p.id
            WHERE p.is_master = 1 ${activeCondition}
        `;
        let dataQuery = `
            SELECT ph.*, p.name as project_name 
            FROM project_hooks ph
            JOIN projects p ON ph.project_id = p.id
            WHERE p.is_master = 1 ${activeCondition}
        `;
        const params = [];

        if (effectiveMasterProjectId) {
            countQuery += ` AND p.id = ?`;
            dataQuery += ` AND p.id = ?`;
            params.push(effectiveMasterProjectId);
        }

        if (projectId && !isAdmin) {
            const filterClause = ` AND ph.id NOT IN (SELECT master_hook_id FROM project_hooks WHERE project_id = ? AND master_hook_id IS NOT NULL)`;
            countQuery += filterClause;
            dataQuery += filterClause;
            params.push(projectId);
        }

        const orderClause = isAdmin ? 'ORDER BY ph.id ASC' : 'ORDER BY ph.created_at DESC';
        dataQuery += ` ${orderClause} LIMIT ? OFFSET ?`;
        const dataParams = [...params, limit, offset];

        // Contar total de ganchos maestros filtrados
        const [countRows] = await pool.query(countQuery, params);
        const total = countRows[0].total;

        // Obtener ganchos maestros paginados
        const [rows] = await pool.query(dataQuery, dataParams);

        const hooks = rows.map(h => ({
            id: String(h.id),
            masterHookId: String(h.id),
            title: h.title,
            psychologicalStrategy: h.psychological_strategy,
            projectName: h.project_name,
            contentJson: safeParseJson(h.content_json),
            isUnlocked: false,
            isActive: !!h.is_active,
            isGenerated: !!h.is_generated,
            createdAt: h.created_at,
            updatedAt: h.updated_at
        }));

        res.json({ hooks, total, data: hooks });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/**
 * Desbloquea un gancho individual desde la biblioteca maestra (Copia física)
 */
router.post('/unlock-single', async (req, res) => {
    let { projectId, masterHookId, isGenerated } = req.body;
    if (!projectId || !masterHookId) return res.status(400).json({ error: "Faltan parámetros" });

    if (typeof masterHookId === 'string' && masterHookId.startsWith('available-')) {
        masterHookId = masterHookId.replace('available-', '');
    }
    const cleanMasterHookId = String(masterHookId || '').trim();
    if (!cleanMasterHookId) {
        return res.status(400).json({ error: "ID de gancho maestro inválido" });
    }

    try {
        const access = await resolveAuthorizedProject(projectId, req.user, { allowMasterRead: false });
        if (!access.allowed) {
            return res.status(access.status).json({ error: access.error });
        }

        const effectiveLimits = await getEffectiveLimits(req.user.id);
        const maxAllowed = effectiveLimits.maxHooks;
        
        if (req.user.role !== 'admin') {
            const cycleStartDate = effectiveLimits.cycleStartDate || '1970-01-01 00:00:00';
            const [countRows] = await pool.query(`
                SELECT COUNT(*) as total 
                FROM project_hooks h
                JOIN projects p ON h.project_id = p.id
                WHERE p.user_id = ? AND h.created_at >= ?
            `, [req.user.id, cycleStartDate]);
            
            if (countRows[0].total >= maxAllowed) {
                await recordFreePlanLimitIfApplicable(req.user.id, effectiveLimits, 'reels');
                const msg = effectiveLimits.isRenewable === false
                    ? `Has alcanzado el límite de ${maxAllowed} ganchos de tu plan.`
                    : `Has alcanzado el límite mensual de ${maxAllowed} ganchos de tu plan para este ciclo.`;
                return res.status(403).json({ error: msg });
            }
        }

        const isNumeric = !isNaN(parseInt(cleanMasterHookId, 10));
        let master = null;
        if (isNumeric) {
            const numericMasterId = parseInt(cleanMasterHookId, 10);
            if (req.user.role === 'admin') {
                const [masterRows] = await pool.query('SELECT * FROM project_hooks WHERE id = ?', [numericMasterId]);
                if (masterRows.length > 0) master = masterRows[0];
            } else {
                const [masterRows] = await pool.query(
                    `SELECT ph.* FROM project_hooks ph
                     JOIN projects p ON ph.project_id = p.id
                     WHERE ph.id = ? AND p.is_master = 1`,
                    [numericMasterId]
                );
                if (masterRows.length > 0) master = masterRows[0];
            }
        }

        let insertId = null;
        if (master) {
            const clonedContent = master.content_json ? (typeof master.content_json === 'string' ? master.content_json : JSON.stringify(master.content_json)) : null;
            const [result] = await pool.query(
                `INSERT INTO project_hooks (project_id, master_hook_id, title, psychological_strategy, content_json, is_generated)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [projectId, master.id, master.title, master.psychological_strategy, clonedContent, isGenerated ? 1 : 0]
            );
            insertId = result.insertId;
        } else {
            const [result] = await pool.query(
                `INSERT INTO project_hooks (project_id, title, psychological_strategy, content_json, is_generated)
                 VALUES (?, ?, ?, ?, ?)`,
                [projectId, `Gancho ${cleanMasterHookId}`, 'Atracción directa', null, isGenerated ? 1 : 0]
            );
            insertId = result.insertId;
        }

        if (
            isGenuineUserContentAction({
                isMasterProject: Boolean(access.project.is_master),
                actorUserId: req.user.id,
                ownerUserId: access.project.user_id,
                actorRole: req.user.role,
                isGenerated: Boolean(isGenerated)
            })
        ) {
            await recordCommercialMilestone(req.user.id, 'reel_generated');
        }

        res.json({ id: String(insertId), success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/**
 * Desbloquea múltiples ganchos desde una lista de IDs maestros
 */
router.post('/unlock-multiple', async (req, res) => {
    const { projectId, masterHookIds, hooks, isGenerated, count } = req.body;
    if (!projectId) {
        return res.status(400).json({ error: "Falta el ID del proyecto (projectId)" });
    }

    try {
        const access = await resolveAuthorizedProject(projectId, req.user, { allowMasterRead: false });
        if (!access.allowed) {
            return res.status(access.status).json({ error: access.error });
        }

        const countToUnlock = parseInt(count, 10) || 3;

        // 1. Verificar límites del plan del usuario
        const effectiveLimits = await getEffectiveLimits(req.user.id);
        const maxAllowed = effectiveLimits.maxHooks;
        
        if (req.user.role !== 'admin') {
            const cycleStartDate = effectiveLimits.cycleStartDate || '1970-01-01 00:00:00';
            const [countRows] = await pool.query(`
                SELECT COUNT(*) as total 
                FROM project_hooks h
                JOIN projects p ON h.project_id = p.id
                WHERE p.user_id = ? AND h.created_at >= ?
            `, [req.user.id, cycleStartDate]);
            
            if (countRows[0].total + countToUnlock > maxAllowed) {
                await recordFreePlanLimitIfApplicable(req.user.id, effectiveLimits, 'reels');
                const msg = effectiveLimits.isRenewable === false
                    ? `Esta acción superaría el límite de ${maxAllowed} ganchos de tu plan.`
                    : `Esta acción superaría tu límite mensual de ${maxAllowed} ganchos para este ciclo.`;
                return res.status(403).json({ error: msg });
            }
        }

        // 2. Determinar el proyecto maestro (masterParentId)
        let masterParentId = access.project.master_parent_id;
        if (!masterParentId && access.project.is_master) {
            masterParentId = access.project.id;
        }

        // 3. Extraer ganchos maestros reales desde la base de datos
        let masterHooksToUnlock = [];

        // Si el cliente envió IDs numéricos válidos
        const rawList = masterHookIds || hooks || [];
        const numericIds = (Array.isArray(rawList) ? rawList : [])
            .map(idOrObj => {
                const id = typeof idOrObj === 'object' && idOrObj !== null ? (idOrObj.id || idOrObj.masterHookId) : idOrObj;
                return parseInt(String(id || '').replace('available-', ''), 10);
            })
            .filter(id => !isNaN(id));

        if (numericIds.length > 0) {
            if (req.user.role === 'admin') {
                const [rows] = await pool.query('SELECT * FROM project_hooks WHERE id IN (?)', [numericIds]);
                masterHooksToUnlock = rows;
            } else {
                const [rows] = await pool.query(
                    `SELECT ph.* FROM project_hooks ph
                     JOIN projects p ON ph.project_id = p.id
                     WHERE ph.id IN (?) AND p.is_master = 1`,
                    [numericIds]
                );
                masterHooksToUnlock = rows;
            }
        }

        // Si no se pasaron IDs numéricos válidos, consultar directamente la biblioteca maestra en BD
        if (masterHooksToUnlock.length === 0) {
            if (masterParentId) {
                const [rows] = await pool.query(
                    `SELECT * FROM project_hooks 
                     WHERE project_id = ? 
                     AND is_active = 1
                     AND id NOT IN (SELECT master_hook_id FROM project_hooks WHERE project_id = ? AND master_hook_id IS NOT NULL)
                     ORDER BY RAND() LIMIT ?`,
                    [masterParentId, projectId, countToUnlock]
                );
                masterHooksToUnlock = rows;
            }

            // Fallback global de la biblioteca de ganchos maestros si no hay en el parent directo
            if (masterHooksToUnlock.length === 0) {
                const [rows] = await pool.query(
                    `SELECT ph.* FROM project_hooks ph
                     JOIN projects p ON ph.project_id = p.id
                     WHERE p.is_master = 1 AND ph.is_active = 1
                     AND ph.id NOT IN (SELECT master_hook_id FROM project_hooks WHERE project_id = ? AND master_hook_id IS NOT NULL)
                     ORDER BY RAND() LIMIT ?`,
                    [projectId, countToUnlock]
                );
                masterHooksToUnlock = rows;
            }
        }

        if (masterHooksToUnlock.length === 0) {
            return res.status(404).json({ error: "No se encontraron ganchos en la biblioteca maestra para desbloquear." });
        }

        // 4. Clonar e insertar los ganchos reales extraídos de BD en una sola transacción atómica
        //    para que ninguna consulta concurrente (ej. /analytics/summary) observe un conteo parcial intermedio.
        const results = [];
        const conn = await pool.getConnection();
        try {
            await conn.beginTransaction();
            for (const master of masterHooksToUnlock) {
                const clonedContent = master.content_json ? (typeof master.content_json === 'string' ? master.content_json : JSON.stringify(master.content_json)) : null;
                const [result] = await conn.query(
                    `INSERT INTO project_hooks (project_id, master_hook_id, title, psychological_strategy, content_json, is_generated)
                     VALUES (?, ?, ?, ?, ?, ?)`,
                    [projectId, master.id, master.title, master.psychological_strategy, clonedContent, isGenerated ? 1 : 0]
                );

                let parsedContent = null;
                try {
                    parsedContent = master.content_json ? (typeof master.content_json === 'string' ? JSON.parse(master.content_json) : master.content_json) : null;
                } catch (e) {
                    parsedContent = master.content_json;
                }

                results.push({
                    masterId: master.id,
                    id: String(result.insertId),
                    title: master.title,
                    psychological_strategy: master.psychological_strategy,
                    content_json: parsedContent,
                    contentJson: parsedContent,
                    isGenerated: true
                });
            }
            await conn.commit();
        } catch (txErr) {
            await conn.rollback();
            throw txErr;
        } finally {
            conn.release();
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
            await recordCommercialMilestone(req.user.id, 'reel_generated');
        }

        res.json({ success: true, results });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/**
 * Desbloquea ganchos para el usuario desde el proyecto maestro padre (Máximo 10)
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
        const maxAllowed = effectiveLimits.maxHooks;
        
        let maxToLoad = 10;
        if (req.user.role !== 'admin') {
            const cycleStartDate = effectiveLimits.cycleStartDate || '1970-01-01 00:00:00';
            const [countRows] = await pool.query(`
                SELECT COUNT(*) as total 
                FROM project_hooks h
                JOIN projects p ON h.project_id = p.id
                WHERE p.user_id = ? AND h.created_at >= ?
            `, [req.user.id, cycleStartDate]);
            
            const remaining = maxAllowed - countRows[0].total;
            
            if (remaining <= 0) {
                await recordFreePlanLimitIfApplicable(req.user.id, effectiveLimits, 'reels');
                const msg = effectiveLimits.isRenewable === false
                    ? `Has alcanzado el límite de ${maxAllowed} ganchos de tu plan.`
                    : `Has alcanzado el límite mensual de ${maxAllowed} ganchos de tu plan para este ciclo.`;
                return res.status(403).json({ error: msg });
            }
            maxToLoad = Math.min(10, remaining);
        }

        const [availableHooks] = await pool.query(
            `SELECT * FROM project_hooks 
             WHERE project_id = ? 
             AND id NOT IN (SELECT master_hook_id FROM project_hooks WHERE project_id = ? AND master_hook_id IS NOT NULL)
             LIMIT ?`,
            [masterParentId, projectId, maxToLoad]
        );

        if (availableHooks.length === 0) {
            return res.status(404).json({ error: "No hay más ganchos disponibles en la biblioteca para este nicho." });
        }

        for (const hook of availableHooks) {
            const clonedContent = hook.content_json ? (typeof hook.content_json === 'string' ? hook.content_json : JSON.stringify(hook.content_json)) : null;
            await pool.query(
                `INSERT INTO project_hooks (project_id, master_hook_id, title, psychological_strategy, content_json, is_generated)
                 VALUES (?, ?, ?, ?, ?, 0)`,
                [projectId, hook.id, hook.title, hook.psychological_strategy, clonedContent]
            );
        }

        res.json({ success: true, count: availableHooks.length });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/**
 * Actualiza la información de un gancho
 */
router.put('/:id', async (req, res) => {
    let { id } = req.params;
    if (typeof id === 'string' && id.startsWith('available-')) {
        id = id.replace('available-', '');
    }
    const cleanId = parseInt(id, 10);
    if (isNaN(cleanId)) {
        return res.status(400).json({ error: "ID de gancho inválido" });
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
            `SELECT h.id, h.project_id, h.master_hook_id, p.user_id AS project_owner_id, p.is_master AS project_is_master
             FROM project_hooks h
             JOIN projects p ON h.project_id = p.id
             WHERE h.id = ?`,
            [cleanId]
        );
        if (existing.length === 0) {
            return res.status(404).json({ error: `Gancho con ID ${cleanId} no encontrado en la base de datos` });
        }

        const targetHook = existing[0];
        const isAdmin = req.user && req.user.role === 'admin';
        const isOwner = req.user && String(targetHook.project_owner_id) === String(req.user.id);
        const isMasterResource = Boolean(targetHook.project_is_master);

        if (!isAdmin && (!isOwner || isMasterResource)) {
            return res.status(403).json({ error: 'No tienes permiso para modificar este gancho' });
        }

        if (fields.length > 0) {
            if (isAdmin) {
                // Solo los administradores propagan cambios entre gancho maestro y clones
                if (targetHook.master_hook_id) {
                    await pool.query(
                        `UPDATE project_hooks SET ${fields.join(', ')} WHERE id = ? OR id = ? OR master_hook_id = ?`,
                        [...values, cleanId, targetHook.master_hook_id, targetHook.master_hook_id]
                    );
                } else if (isMasterResource) {
                    await pool.query(
                        `UPDATE project_hooks SET ${fields.join(', ')} WHERE id = ? OR master_hook_id = ?`,
                        [...values, cleanId, cleanId]
                    );
                } else {
                    await pool.query(
                        `UPDATE project_hooks SET ${fields.join(', ')} WHERE id = ?`,
                        [...values, cleanId]
                    );
                }
            } else {
                // Usuarios estándar únicamente modifican su propio registro aislado
                await pool.query(
                    `UPDATE project_hooks SET ${fields.join(', ')} WHERE id = ?`,
                    [...values, cleanId]
                );
            }
        }
        if (
            normalizedIsGenerated === 1 &&
            isGenuineUserContentAction({
                isMasterProject: isMasterResource,
                actorUserId: req.user.id,
                ownerUserId: targetHook.project_owner_id,
                actorRole: req.user.role,
                isGenerated: true
            })
        ) {
            await recordCommercialMilestone(req.user.id, 'reel_generated');
        }
        
        res.json({ success: true, id: cleanId, isActive: normalizedIsActive });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/**
 * Crea un nuevo gancho manualmente (Acepta peticiones de usuarios estándar dentro de límites)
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
        const maxAllowed = effectiveLimits.maxHooks;
        
        if (req.user.role !== 'admin') {
            const cycleStartDate = effectiveLimits.cycleStartDate || '1970-01-01 00:00:00';
            const [countRows] = await pool.query(`
                SELECT COUNT(*) as total 
                FROM project_hooks h
                JOIN projects p ON h.project_id = p.id
                WHERE p.user_id = ? AND h.created_at >= ?
            `, [req.user.id, cycleStartDate]);
            
            if (countRows[0].total >= maxAllowed) {
                await recordFreePlanLimitIfApplicable(req.user.id, effectiveLimits, 'reels');
                const msg = effectiveLimits.isRenewable === false
                    ? `Has alcanzado el límite de ${maxAllowed} ganchos de tu plan.`
                    : `Has alcanzado el límite mensual de ${maxAllowed} ganchos de tu plan para este ciclo.`;
                return res.status(403).json({ error: msg });
            }
        }

        // Se cambia is_generated a 0 para que el usuario pueda editar y generar el kit después
        const [result] = await pool.query(
            `INSERT INTO project_hooks (project_id, title, psychological_strategy, content_json, is_generated)
             VALUES (?, ?, ?, ?, 0)`,
            [projectId, title, psychologicalStrategy, contentJson ? (typeof contentJson === 'string' ? contentJson : JSON.stringify(contentJson)) : null]
        );
        res.json({ id: result.insertId, success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/**
 * Elimina un gancho
 */
router.delete('/:id', async (req, res) => {
    let { id } = req.params;
    if (typeof id === 'string' && id.startsWith('available-')) {
        id = id.replace('available-', '');
    }
    const cleanId = parseInt(id, 10);
    if (isNaN(cleanId)) {
        return res.status(400).json({ error: "ID de gancho inválido" });
    }
    try {
        const [existing] = await pool.query(
            `SELECT h.id, h.project_id, p.user_id AS project_owner_id, p.is_master AS project_is_master
             FROM project_hooks h
             JOIN projects p ON h.project_id = p.id
             WHERE h.id = ?`,
            [cleanId]
        );
        if (existing.length === 0) {
            return res.status(404).json({ error: `Gancho con ID ${cleanId} no encontrado` });
        }

        const targetHook = existing[0];
        const isAdmin = req.user && req.user.role === 'admin';
        const isOwner = req.user && String(targetHook.project_owner_id) === String(req.user.id);
        const isMasterResource = Boolean(targetHook.project_is_master);

        if (!isAdmin && (!isOwner || isMasterResource)) {
            return res.status(403).json({ error: 'No tienes permiso para eliminar este gancho' });
        }

        await pool.query('DELETE FROM project_hooks WHERE id = ?', [cleanId]);
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

export default router;
