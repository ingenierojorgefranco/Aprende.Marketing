import express from 'express';
import pool from '../db.js';
import { authMiddleware, adminMiddleware } from '../authMiddleware.js';

const router = express.Router();

/**
 * Obtener todos los videos maestros de lecciones por paso o de un paso específico
 * Acceso: usuarios autenticados (administradores ven todos; usuarios estándar solo activos)
 */
router.get('/', authMiddleware, async (req, res) => {
    try {
        const { stepNumber } = req.query;
        const isAdmin = req.user?.role === 'admin';
        const conditions = [];
        const params = [];

        if (stepNumber) {
            conditions.push('step_number = ?');
            params.push(stepNumber);
        }
        if (!isAdmin) {
            conditions.push('(is_active = 1 OR is_active IS NULL)');
        }

        const whereClause = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '';
        const query = `SELECT * FROM master_step_videos${whereClause} ORDER BY step_number ASC, position_order ASC, created_at ASC`;

        const [rows] = await pool.query(query, params);

        const videos = rows.map(v => ({
            id: String(v.id),
            stepNumber: Number(v.step_number),
            type: v.type,
            title: v.title,
            subtitle: v.subtitle || '',
            duration: v.duration || '3:00',
            videoUrl: v.video_url,
            posterImage: v.poster_image || 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=1200&h=675',
            positionOrder: v.position_order || 0,
            isActive: v.is_active === undefined || v.is_active === null || v.is_active === 1 || v.is_active === true
        }));

        res.json(videos);
    } catch (error) {
        console.error('Error al obtener master_step_videos:', error);
        res.status(500).json({ error: error.message });
    }
});

/**
 * Obtener lista de IDs de videos vistos por el usuario autenticado
 */
router.get('/watched', authMiddleware, async (req, res) => {
    try {
        await pool.query(`CREATE TABLE IF NOT EXISTS user_watched_step_videos (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NULL,
            video_id VARCHAR(255) NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uq_user_video (user_id, video_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

        const userId = req.user?.id;
        if (!userId) {
            return res.json({ watchedVideoIds: [] });
        }

        const [rows] = await pool.query(
            'SELECT DISTINCT video_id FROM user_watched_step_videos WHERE user_id = ?',
            [userId]
        );
        const watchedVideoIds = rows.map(r => String(r.video_id));
        res.json({ watchedVideoIds });
    } catch (error) {
        console.error('Error al obtener videos vistos:', error);
        res.json({ watchedVideoIds: [] });
    }
});

/**
 * Marcar video como visto para el usuario autenticado
 */
router.post('/watched', authMiddleware, async (req, res) => {
    try {
        const { videoId } = req.body;
        if (!videoId) {
            return res.status(400).json({ error: 'videoId es requerido' });
        }

        await pool.query(`CREATE TABLE IF NOT EXISTS user_watched_step_videos (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NULL,
            video_id VARCHAR(255) NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uq_user_video (user_id, video_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

        const userId = req.user?.id;
        if (!userId) {
            return res.status(401).json({ error: 'Usuario no autenticado' });
        }

        await pool.query(
            'INSERT IGNORE INTO user_watched_step_videos (user_id, video_id) VALUES (?, ?)',
            [userId, videoId]
        );

        const [rows] = await pool.query(
            'SELECT DISTINCT video_id FROM user_watched_step_videos WHERE user_id = ?',
            [userId]
        );
        const watchedVideoIds = rows.map(r => String(r.video_id));
        res.json({ success: true, watchedVideoIds });
    } catch (error) {
        console.error('Error al marcar video como visto:', error);
        res.json({ success: true, watchedVideoIds: [req.body.videoId] });
    }
});

/**
 * Obtener videos para un número de paso específico
 * Acceso: usuarios autenticados (administradores ven todos; usuarios estándar solo activos)
 */
router.get('/step/:stepNumber', authMiddleware, async (req, res) => {
    try {
        const { stepNumber } = req.params;
        const isAdmin = req.user?.role === 'admin';
        const activeFilter = isAdmin ? '' : ' AND (is_active = 1 OR is_active IS NULL)';
        const [rows] = await pool.query(
            `SELECT * FROM master_step_videos WHERE step_number = ?${activeFilter} ORDER BY position_order ASC, created_at ASC`,
            [stepNumber]
        );

        const videos = rows.map(v => ({
            id: String(v.id),
            stepNumber: Number(v.step_number),
            type: v.type,
            title: v.title,
            subtitle: v.subtitle || '',
            duration: v.duration || '3:00',
            videoUrl: v.video_url,
            posterImage: v.poster_image || 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=1200&h=675',
            positionOrder: v.position_order || 0,
            isActive: v.is_active === undefined || v.is_active === null || v.is_active === 1 || v.is_active === true
        }));

        res.json(videos);
    } catch (error) {
        console.error(`Error al obtener videos del paso ${req.params.stepNumber}:`, error);
        res.status(500).json({ error: error.message });
    }
});

/**
 * Crear un nuevo video en master_step_videos (Solo administradores)
 */
router.post('/', authMiddleware, adminMiddleware, async (req, res) => {
    try {
        const {
            id,
            stepNumber = 1,
            type = 'Complementario',
            title,
            subtitle = '',
            duration = '3:00',
            videoUrl,
            posterImage = 'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&q=80&w=1200&h=675',
            positionOrder = 0,
            isActive = true
        } = req.body;

        if (!title || !videoUrl) {
            return res.status(400).json({ error: 'Título y URL del video son requeridos' });
        }

        const videoId = id || `v_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;
        const isActiveVal = (isActive === false || isActive === 0 || req.body.is_active === 0 || req.body.is_active === false) ? 0 : 1;

        await pool.query(
            `INSERT INTO master_step_videos 
            (id, step_number, type, title, subtitle, duration, video_url, poster_image, position_order, is_active) 
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [videoId, stepNumber, type, title, subtitle, duration, videoUrl, posterImage, positionOrder, isActiveVal]
        );

        res.status(201).json({
            id: videoId,
            stepNumber: Number(stepNumber),
            type,
            title,
            subtitle,
            duration,
            videoUrl,
            posterImage,
            positionOrder,
            isActive: isActiveVal === 1
        });
    } catch (error) {
        console.error('Error al crear video en master_step_videos:', error);
        res.status(500).json({ error: error.message });
    }
});

/**
 * Actualizar un video existente en master_step_videos o crearlo si no existe (Solo administradores)
 */
router.put('/:id', authMiddleware, adminMiddleware, async (req, res) => {
    try {
        const { id } = req.params;
        const {
            type,
            title,
            subtitle,
            duration,
            videoUrl,
            posterImage,
            positionOrder,
            stepNumber,
            isActive,
            is_active
        } = req.body;

        const [existing] = await pool.query('SELECT * FROM master_step_videos WHERE id = ?', [id]);
        
        let finalStepNumber = stepNumber;
        let finalType = type;
        let finalTitle = title;
        let finalSubtitle = subtitle;
        let finalDuration = duration;
        let finalVideoUrl = videoUrl;
        let finalPosterImage = posterImage;
        let finalPositionOrder = positionOrder;
        let finalIsActive = (isActive !== undefined ? isActive : is_active);

        if (existing.length === 0) {
            // Si el video no existe (es un video por defecto estático de la UI), lo insertamos para persistirlo
            finalStepNumber = stepNumber !== undefined ? stepNumber : 1;
            finalType = type !== undefined ? type : 'Complementario';
            finalTitle = title || 'Video Tutorial';
            finalSubtitle = subtitle || '';
            finalDuration = duration || '3:00';
            finalVideoUrl = videoUrl || 'https://www.youtube.com/embed/dQw4w9WgXcQ';
            finalPosterImage = posterImage || 'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&q=80&w=1200';
            finalPositionOrder = positionOrder !== undefined ? positionOrder : 0;
            const isActiveNum = (finalIsActive === false || finalIsActive === 0) ? 0 : 1;

            await pool.query(
                `INSERT INTO master_step_videos 
                (id, step_number, type, title, subtitle, duration, video_url, poster_image, position_order, is_active) 
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [id, finalStepNumber, finalType, finalTitle, finalSubtitle, finalDuration, finalVideoUrl, finalPosterImage, finalPositionOrder, isActiveNum]
            );
            finalIsActive = isActiveNum === 1;
        } else {
            // Si ya existe, lo actualizamos normalmente
            const current = existing[0];
            finalType = type !== undefined ? type : current.type;
            finalTitle = title !== undefined ? title : current.title;
            finalSubtitle = subtitle !== undefined ? subtitle : current.subtitle;
            finalDuration = duration !== undefined ? duration : current.duration;
            finalVideoUrl = videoUrl !== undefined ? videoUrl : current.video_url;
            finalPosterImage = posterImage !== undefined ? posterImage : current.poster_image;
            finalPositionOrder = positionOrder !== undefined ? positionOrder : current.position_order;
            finalStepNumber = stepNumber !== undefined ? stepNumber : current.step_number;
            
            const currentIsActive = current.is_active === undefined || current.is_active === null || current.is_active === 1 || current.is_active === true;
            const targetIsActive = finalIsActive !== undefined ? (finalIsActive !== false && finalIsActive !== 0) : currentIsActive;
            const isActiveNum = targetIsActive ? 1 : 0;

            await pool.query(
                `UPDATE master_step_videos SET 
                    type = ?,
                    title = ?,
                    subtitle = ?,
                    duration = ?,
                    video_url = ?,
                    poster_image = ?,
                    position_order = ?,
                    step_number = ?,
                    is_active = ?
                WHERE id = ?`,
                [finalType, finalTitle, finalSubtitle, finalDuration, finalVideoUrl, finalPosterImage, finalPositionOrder, finalStepNumber, isActiveNum, id]
            );
            finalIsActive = targetIsActive;
        }

        res.json({
            id,
            stepNumber: Number(finalStepNumber),
            type: finalType,
            title: finalTitle,
            subtitle: finalSubtitle,
            duration: finalDuration,
            videoUrl: finalVideoUrl,
            posterImage: finalPosterImage,
            positionOrder: finalPositionOrder,
            isActive: finalIsActive !== false && finalIsActive !== 0
        });
    } catch (error) {
        console.error(`Error al actualizar video ${req.params.id}:`, error);
        res.status(500).json({ error: error.message });
    }
});

/**
 * Eliminar un video de master_step_videos (Solo administradores)
 */
router.delete('/:id', authMiddleware, adminMiddleware, async (req, res) => {
    try {
        const { id } = req.params;
        await pool.query('DELETE FROM master_step_videos WHERE id = ?', [id]);
        
        // Retornamos éxito siempre, incluso si no estaba en la BD, para que el frontend complete el borrado local
        res.json({ success: true, id });
    } catch (error) {
        console.error(`Error al eliminar video ${req.params.id}:`, error);
        res.status(500).json({ error: error.message });
    }
});

export default router;
