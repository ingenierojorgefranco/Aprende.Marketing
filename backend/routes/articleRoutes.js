
import express from 'express';
import pool from '../db.js';
import { authMiddleware } from '../authMiddleware.js';
import { logSystemActivity, DEFAULT_LIMITS, getEffectiveLimits } from './authRoutes.js';
import {
    recordCommercialMilestone,
    recordFreePlanLimitIfApplicable,
    isGenuineUserContentAction
} from '../commercialActivityService.js';

const router = express.Router();

// ======================================================
//  RUTAS PRIVADAS (Gestión de Artículos)
// ======================================================

router.get('/articles', authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.query(
        `SELECT a.*, lp.subdomain as page_subdomain, lp.name as page_name, p.name as project_name
         FROM articles a 
         LEFT JOIN landing_pages lp ON a.page_id = lp.id 
         LEFT JOIN projects p ON a.project_id = p.id
         WHERE a.user_id = ? 
         ORDER BY COALESCE(a.published_at, a.created_at) DESC, a.id DESC`, 
        [req.user.id]
    );
    const mapped = rows.map(a => ({
        ...a,
        projectId: a.project_id ? String(a.project_id) : undefined,
        masterArticleId: a.master_article_id ? String(a.master_article_id) : undefined,
        projectName: a.project_name,
        pageId: a.page_id ? String(a.page_id) : undefined,
        pageName: a.page_name,
        pageSubdomain: a.page_subdomain,
        isGenerated: !!a.is_generated,
        isActive: !!a.is_active,
        createdAt: a.created_at,
        published_at: a.published_at || a.created_at,
        publishedAt: a.published_at || a.created_at,
        updatedAt: a.updated_at || a.published_at || a.created_at,
        psychologicalStrategy: typeof a.psychological_strategy === 'string' ? JSON.parse(a.psychological_strategy) : a.psychological_strategy
    }));
    res.json(mapped);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

/**
 * Obtiene artículos vinculados a un proyecto (incluyendo los del proyecto maestro padre)
 */
router.get('/articles/project/:projectId', authMiddleware, async (req, res) => {
    const { projectId } = req.params;
    try {
        const isAdmin = req.user.role === 'admin' && req.query.simulateUser !== 'true';
        const activeCondition = isAdmin ? '' : 'AND a.is_active = 1';

        // 1. Obtener el master_parent_id del proyecto
        const [proj] = await pool.query('SELECT master_parent_id FROM projects WHERE id = ?', [projectId]);
        const masterParentId = proj[0]?.master_parent_id;

        let articles = [];
        if (masterParentId) {
            // Traer artículos reales del usuario (clonados o manuales) ordenados por fecha de publicación/redacción más reciente
            const [userRows] = await pool.query(
                `SELECT a.*, lp.subdomain as page_subdomain, lp.name as page_name, p.name as project_name
                 FROM articles a 
                 LEFT JOIN landing_pages lp ON a.page_id = lp.id 
                 LEFT JOIN projects p ON a.project_id = p.id
                 WHERE a.project_id = ? 
                 ORDER BY COALESCE(a.published_at, a.created_at) DESC, a.id DESC`,
                [projectId]
            );

            // Traer artículos del maestro que no han sido clonados todavía (con soporte para search, skipMaster y limitMaster aleatorio)
            let masterRows = [];
            if (req.query.search && req.query.search.trim()) {
                const searchPattern = `%${req.query.search.trim()}%`;
                const [sRows] = await pool.query(
                    `SELECT a.*, lp.subdomain as page_subdomain, lp.name as page_name, p.name as project_name
                     FROM articles a
                     LEFT JOIN landing_pages lp ON a.page_id = lp.id
                     LEFT JOIN projects p ON a.project_id = p.id
                     WHERE a.project_id = ? 
                     ${activeCondition}
                     AND a.id NOT IN (SELECT master_article_id FROM articles WHERE project_id = ? AND master_article_id IS NOT NULL)
                     AND (a.title LIKE ? OR a.slug LIKE ? OR a.keyword LIKE ? OR a.description LIKE ?)
                     ORDER BY a.title ASC
                     LIMIT 100`,
                    [masterParentId, projectId, searchPattern, searchPattern, searchPattern, searchPattern]
                );
                masterRows = sRows;
            } else if (req.query.skipMaster === 'true') {
                masterRows = [];
            } else if (req.query.limitMaster) {
                const limitNum = Math.min(Math.max(parseInt(req.query.limitMaster) || 15, 1), 100);
                const [mRows] = await pool.query(
                    `SELECT a.*, lp.subdomain as page_subdomain, lp.name as page_name, p.name as project_name
                     FROM articles a
                     LEFT JOIN landing_pages lp ON a.page_id = lp.id
                     LEFT JOIN projects p ON a.project_id = p.id
                     WHERE a.project_id = ? 
                     ${activeCondition}
                     AND a.id NOT IN (SELECT master_article_id FROM articles WHERE project_id = ? AND master_article_id IS NOT NULL)
                     ORDER BY RAND()
                     LIMIT ?`,
                    [masterParentId, projectId, limitNum]
                );
                masterRows = mRows;
            } else {
                const [mRows] = await pool.query(
                    `SELECT a.*, lp.subdomain as page_subdomain, lp.name as page_name, p.name as project_name
                     FROM articles a
                     LEFT JOIN landing_pages lp ON a.page_id = lp.id
                     LEFT JOIN projects p ON a.project_id = p.id
                     WHERE a.project_id = ? 
                     ${activeCondition}
                     AND a.id NOT IN (SELECT master_article_id FROM articles WHERE project_id = ? AND master_article_id IS NOT NULL)
                     ORDER BY COALESCE(a.published_at, a.created_at) DESC, a.id DESC`,
                    [masterParentId, projectId]
                );
                masterRows = mRows;
            }

            const userArticles = userRows.map(a => ({
                ...a,
                id: String(a.id),
                projectId: String(projectId),
                masterArticleId: a.master_article_id ? String(a.master_article_id) : undefined,
                projectName: a.project_name,
                pageId: a.page_id ? String(a.page_id) : undefined,
                pageName: a.page_name,
                pageSubdomain: a.page_subdomain,
                isUnlocked: true,
                isGenerated: !!a.is_generated,
                isActive: !!a.is_active,
                unlockedAt: a.unlocked_at,
                createdAt: a.created_at,
                published_at: a.published_at || a.created_at,
                publishedAt: a.published_at || a.created_at,
                updatedAt: a.updated_at || a.published_at || a.created_at,
                psychologicalStrategy: typeof a.psychological_strategy === 'string' ? JSON.parse(a.psychological_strategy) : a.psychological_strategy
            }));

            const availableArticles = masterRows.map(a => ({
                ...a,
                id: `available-${a.id}`,
                masterArticleId: String(a.id),
                projectId: String(projectId),
                projectName: a.project_name,
                pageId: undefined,
                pageName: undefined,
                pageSubdomain: undefined,
                isUnlocked: false,
                isGenerated: false,
                isActive: !!a.is_active,
                unlockedAt: null,
                createdAt: a.created_at,
                published_at: a.published_at,
                publishedAt: a.published_at,
                updatedAt: a.updated_at || a.created_at,
                psychologicalStrategy: typeof a.psychological_strategy === 'string' ? JSON.parse(a.psychological_strategy) : a.psychological_strategy,
                content_html: null // No enviamos el contenido hasta que se desbloquee
            }));

            articles = [...userArticles, ...availableArticles];
        } else {
            const [rows] = await pool.query(
                `SELECT a.*, lp.subdomain as page_subdomain, lp.name as page_name, p.name as project_name
                 FROM articles a 
                 LEFT JOIN landing_pages lp ON a.page_id = lp.id 
                 LEFT JOIN projects p ON a.project_id = p.id
                 WHERE a.project_id = ? 
                 ${activeCondition}
                 ORDER BY COALESCE(a.published_at, a.created_at) DESC, a.id DESC`,
                [projectId]
            );
            articles = rows.map(a => ({
                ...a,
                id: String(a.id),
                projectId: String(a.project_id),
                masterArticleId: a.master_article_id ? String(a.master_article_id) : undefined,
                projectName: a.project_name,
                pageId: a.page_id ? String(a.page_id) : undefined,
                pageName: a.page_name,
                pageSubdomain: a.page_subdomain,
                isUnlocked: !!a.is_generated,
                isGenerated: !!a.is_generated,
                isActive: !!a.is_active,
                unlockedAt: a.unlocked_at,
                createdAt: a.created_at,
                published_at: a.published_at || a.created_at,
                publishedAt: a.published_at || a.created_at,
                updatedAt: a.updated_at || a.published_at || a.created_at,
                psychologicalStrategy: typeof a.psychological_strategy === 'string' ? JSON.parse(a.psychological_strategy) : a.psychological_strategy
            }));
        }

        res.json(articles);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/**
 * Desbloquea un artículo individual desde la biblioteca maestra (Copia física)
 */
router.post('/articles/unlock-article', authMiddleware, async (req, res) => {
    const { projectId, masterArticleId } = req.body;
    if (!projectId || !masterArticleId) return res.status(400).json({ error: "Faltan parámetros" });

    try {
        const effectiveLimits = await getEffectiveLimits(req.user.id);
        const limit = effectiveLimits.maxArticles;

        if (req.user.role !== 'admin') {
            const cycleStartDate = effectiveLimits.cycleStartDate || '1970-01-01 00:00:00';
            const [countRows] = await pool.query('SELECT COUNT(*) as total FROM articles WHERE user_id = ? AND created_at >= ?', [req.user.id, cycleStartDate]);
            if (countRows[0].total >= limit) {
                await recordFreePlanLimitIfApplicable(req.user.id, effectiveLimits, 'articles');
                const msg = effectiveLimits.isRenewable === false
                    ? `Has alcanzado el límite de ${limit} artículos de tu plan.`
                    : `Has alcanzado el límite mensual de ${limit} artículos de tu plan para este ciclo.`;
                return res.status(403).json({ error: msg });
            }
        }

        const [masterRows] = await pool.query('SELECT * FROM articles WHERE id = ?', [masterArticleId]);
        if (masterRows.length === 0) return res.status(404).json({ error: "Artículo maestro no encontrado" });
        const master = masterRows[0];

        const fields = ['user_id', 'project_id', 'master_article_id', 'created_at', 'unlocked_at', 'status', 'is_generated', 'is_active'];
        const placeholders = ['?', '?', '?', 'NOW()', 'NOW()', '?', '?', '?'];
        const values = [req.user.id, projectId, master.id, 'draft', 0, 1];

        const allowedFields = [
            'psychological_strategy', 'title', 'slug', 'description', 'content_html', 
            'featured_image', 'keyword', 'seo_score', 'meta_title', 'meta_description', 
            'email_subject', 'email_body'
        ];

        for (const field of allowedFields) {
            if (master[field] !== null && master[field] !== undefined) {
                fields.push(field);
                placeholders.push('?');
                let val = master[field];
                if (field === 'psychological_strategy' && typeof val === 'object') {
                    val = JSON.stringify(val);
                }
                values.push(val);
            }
        }

        const [result] = await pool.query(
            `INSERT INTO articles (${fields.join(', ')}) VALUES (${placeholders.join(', ')})`,
            values
        );

        await logSystemActivity(req.user.id, req.user.email, 'UNLOCK_ARTICLE', 'article', result.insertId, { title: master.title });
        res.json({ id: String(result.insertId), success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.get('/articles/:id', authMiddleware, async (req, res) => {
    try {
        const [rows] = await pool.query(
            `SELECT a.*, p.name as project_name 
             FROM articles a
             LEFT JOIN projects p ON a.project_id = p.id
             WHERE a.id = ? AND a.user_id = ?`, 
            [req.params.id, req.user.id]
        );
        if (rows.length === 0) return res.status(404).json({ error: 'Artículo no encontrado' });
        const a = rows[0];
        const mapped = {
            ...a,
            projectId: a.project_id ? String(a.project_id) : undefined,
            masterArticleId: a.master_article_id ? String(a.master_article_id) : undefined,
            projectName: a.project_name,
            pageId: a.page_id ? String(a.page_id) : undefined,
            isGenerated: !!a.is_generated,
            isActive: !!a.is_active,
            psychologicalStrategy: typeof a.psychological_strategy === 'string' ? JSON.parse(a.psychological_strategy) : a.psychological_strategy
        };
        res.json(mapped);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/articles', authMiddleware, async (req, res) => {
  const body = req.body;
  try {
    const effectiveLimits = await getEffectiveLimits(req.user.id);
    const limit = effectiveLimits.maxArticles;

    if (req.user.role !== 'admin') {
        const cycleStartDate = effectiveLimits.cycleStartDate || '1970-01-01 00:00:00';
        const [countRows] = await pool.query('SELECT COUNT(*) as total FROM articles WHERE user_id = ? AND created_at >= ?', [req.user.id, cycleStartDate]);
        if (countRows[0].total >= limit) {
            await recordFreePlanLimitIfApplicable(req.user.id, effectiveLimits, 'articles');
            const msg = effectiveLimits.isRenewable === false
                ? `Has alcanzado el límite de ${limit} artículos de tu plan.`
                : `Has alcanzado el límite mensual de ${limit} artículos de tu plan para este ciclo.`;
            return res.status(403).json({ error: msg });
        }
    }

    const fields = ['user_id', 'created_at'];
    const placeholders = ['?', 'NOW()'];
    const values = [req.user.id];

    const allowedFields = [
      'page_id', 'project_id', 'is_generated', 'psychological_strategy', 
      'title', 'slug', 'description', 'content_html', 'featured_image', 
      'keyword', 'seo_score', 'meta_title', 'meta_description', 
      'email_subject', 'email_body', 'status', 'published_at', 'is_active',
      'master_article_id'
    ];

    for (const field of allowedFields) {
      const bodyKey = field === 'master_article_id' ? 'masterArticleId' : field;
      if (body.hasOwnProperty(field) || body.hasOwnProperty(bodyKey)) {
        fields.push(field);
        placeholders.push('?');
        let val = body.hasOwnProperty(field) ? body[field] : body[bodyKey];
        if (field === 'is_generated' || field === 'is_active') val = val ? 1 : 0;
        if (field === 'psychological_strategy' && typeof val === 'object') val = JSON.stringify(val);
        if (field === 'published_at' && val) val = new Date(val);
        values.push(val);
      }
    }

    // Default status if not provided
    if (!body.hasOwnProperty('status')) {
      fields.push('status');
      placeholders.push('?');
      values.push('published');
    }

    const [resDb] = await pool.query(
      `INSERT INTO articles (${fields.join(', ')}) VALUES (${placeholders.join(', ')})`,
      values
    );
    
    await logSystemActivity(req.user.id, req.user.email, 'CREATE_ARTICLE', 'article', resDb.insertId, { title: body.title || 'Sin título' });

    const createdIsGenerated = body.is_generated === true || body.is_generated === 1 || body.isGenerated === true || (body.is_generated === undefined && body.isGenerated === undefined && Boolean(body.content_html) && !body.master_article_id && !body.masterArticleId);
    if (createdIsGenerated) {
      let isMasterProj = false;
      const targetProjectId = body.project_id || body.projectId || null;
      if (targetProjectId) {
        const [pRows] = await pool.query('SELECT is_master FROM projects WHERE id = ? LIMIT 1', [targetProjectId]);
        isMasterProj = Boolean(pRows[0]?.is_master);
      }
      if (!isMasterProj) {
        await recordCommercialMilestone(req.user.id, 'article_generated');
      }
    }

    res.json({ id: resDb.insertId });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/articles/:id', authMiddleware, async (req, res) => {
  let { id } = req.params;
  const body = req.body;
  
  if (id && String(id).startsWith('available-')) {
    id = String(id).replace('available-', '');
  }

  try {
    const [check] = await pool.query(
      `SELECT a.id, a.user_id, p.is_master AS project_is_master
       FROM articles a
       LEFT JOIN projects p ON a.project_id = p.id
       WHERE a.id = ?`,
      [id]
    );
    if (check.length === 0) return res.status(404).json({ error: 'Artículo no encontrado' });

    if (check[0].user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'No autorizado' });
    }

    const updates = [];
    const values = [];

    const fieldMap = {
      page_id: ['page_id', 'pageId'],
      project_id: ['project_id', 'projectId'],
      is_generated: ['is_generated', 'isGenerated'],
      psychological_strategy: ['psychological_strategy', 'psychologicalStrategy'],
      title: ['title'],
      slug: ['slug'],
      description: ['description'],
      content_html: ['content_html', 'contentHtml'],
      featured_image: ['featured_image', 'featuredImage'],
      keyword: ['keyword'],
      seo_score: ['seo_score', 'seoScore'],
      meta_title: ['meta_title', 'metaTitle'],
      meta_description: ['meta_description', 'metaDescription'],
      email_subject: ['email_subject', 'emailSubject'],
      email_body: ['email_body', 'emailBody'],
      status: ['status'],
      published_at: ['published_at', 'publishedAt'],
      is_active: ['is_active', 'isActive'],
      master_article_id: ['master_article_id', 'masterArticleId']
    };

    let hasPublishedAt = false;

    for (const [dbCol, aliases] of Object.entries(fieldMap)) {
      const foundKey = aliases.find(key => body.hasOwnProperty(key));
      if (foundKey) {
        let val = body[foundKey];
        if (dbCol === 'is_generated' || dbCol === 'is_active') val = val ? 1 : 0;
        if (dbCol === 'psychological_strategy' && typeof val === 'object') val = JSON.stringify(val);
        if (dbCol === 'published_at') {
          hasPublishedAt = true;
          const parsedD = val ? new Date(val) : new Date();
          val = isNaN(parsedD.getTime()) ? new Date() : parsedD;
        }
        updates.push(`${dbCol} = ?`);
        values.push(val);
      }
    }

    // Si se está marcando como generado (isGenerated: true) o status es published y no se envió published_at explícito, actualizar published_at a NOW()
    const isNowGenerated = body.isGenerated === true || body.is_generated === 1 || body.is_generated === true;
    if (isNowGenerated && !hasPublishedAt) {
      updates.push(`published_at = NOW()`);
    }

    if (updates.length === 0) return res.json({ message: 'Nada que actualizar' });

    if (req.user.role === 'admin') {
      values.push(id);
      await pool.query(
        `UPDATE articles SET ${updates.join(', ')} WHERE id = ?`,
        values
      );
    } else {
      values.push(id, req.user.id, req.user.id);
      await pool.query(
        `UPDATE articles SET ${updates.join(', ')} WHERE id = ? AND (user_id = ? OR project_id IN (SELECT id FROM projects WHERE user_id = ?))`,
        values
      );
    }
    if (
      isNowGenerated &&
      isGenuineUserContentAction({
        isMasterProject: Boolean(check[0].project_is_master),
        actorUserId: req.user.id,
        ownerUserId: check[0].user_id,
        actorRole: req.user.role,
        isGenerated: true
      })
    ) {
      await recordCommercialMilestone(req.user.id, 'article_generated');
    }

    res.json({ message: 'Artículo actualizado' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/articles/:id', authMiddleware, async (req, res) => {
  try {
    const [art] = await pool.query('SELECT title, user_id FROM articles WHERE id = ?', [req.params.id]);
    if (art.length === 0) return res.status(404).json({ error: 'Artículo no encontrado' });

    if (art[0].user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'No autorizado' });
    }

    await pool.query('DELETE FROM articles WHERE id = ?', [req.params.id]);
    await logSystemActivity(req.user.id, req.user.email, 'DELETE_ARTICLE', 'article', req.params.id, { title: art[0]?.title });
    res.json({ message: 'Artículo eliminado' });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// ======================================================
//  RUTAS PÚBLICAS (Blog)
// ======================================================

router.get('/public/pages/:pageId/blog', async (req, res) => {
    const { pageId } = req.params;
    try {
        const [rows] = await pool.query(
            `SELECT id, title, slug, description, meta_description, featured_image, published_at 
             FROM articles 
             WHERE (page_id = ? OR (page_id IS NULL AND project_id = (SELECT project_id FROM landing_pages WHERE id = ? AND project_id IS NOT NULL))) 
               AND status = 'published' AND published_at <= NOW()
             ORDER BY published_at DESC`,
            [pageId, pageId]
        );
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.get('/public/articles/:slug', async (req, res) => {
    const { slug } = req.params;
    try {
        const [rows] = await pool.query(`SELECT * FROM articles WHERE slug = ? AND status = 'published' LIMIT 1`, [slug]);
        if(rows.length === 0) return res.status(404).json({ error: "Artículo no encontrado" });
        res.json(rows[0]);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

export default router;
