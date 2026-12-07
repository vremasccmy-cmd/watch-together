
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: '/ws' });

const PORT = process.env.PORT || 3000;

const uploadDir = path.join(__dirname, 'uploads');

if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

app.use(express.static(__dirname));
app.use('/uploads', express.static(uploadDir));

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadDir);
    },

    filename: (req, file, cb) => {
        const extension = path.extname(file.originalname).toLowerCase();
        const filename = `${Date.now()}-${Math.random()
            .toString(36).substring(2, 10)}${extension}`;

        cb(null, filename);
    }
});

const upload = multer({
    storage,
    limits: {
        fileSize: 2 * 1024 * 1024 * 1024
    },
    fileFilter: (req, file, cb) => {
        const isMp4 =
            file.mimetype === 'video/mp4' ||
            path.extname(file.originalname).toLowerCase() === '.mp4';

        if (!isMp4) {
            return cb(new Error('Разрешены только MP4 файлы'));
        }

        cb(null, true);
    }
});

app.post('/upload', (req, res) => {
    upload.single('video')(req, res, (error) => {
        if (error) {
            return res.status(400).json({
                error: error.message
            });
        }

        if (!req.file) {
            return res.status(400).json({
                error: 'Файл не получен'
            });
        }

        res.json({
            url: `/uploads/${req.file.filename}`,
            filename: req.file.filename
        });
    });
});

// Состояние комнат
const rooms = new Map();

function getRoom(id) {
    if (!rooms.has(id)) {
        rooms.set(id, {
            clients: new Set(),
            state: {
                media: null,
                currentTime: 0,
                paused: true
            }
        });
    }

    return rooms.get(id);
}

function broadcast(room, message, excludedClient = null) {
    const data = JSON.stringify(message);

    room.clients.forEach(client => {
        if (
            client !== excludedClient &&
            client.readyState === WebSocket.OPEN
        ) {
            client.send(data);
        }
    });
}

wss.on('connection', (ws, req) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const roomId = url.searchParams.get('room');

    if (!roomId || roomId.length > 40) {
        ws.close(1008, 'Invalid room');
        return;
    }

    const room = getRoom(roomId);

    room.clients.add(ws);

    // Отправляем новому участнику текущее состояние
    ws.send(JSON.stringify({
        type: 'init',
        count: room.clients.size,
        state: room.state
    }));

    // Обновляем количество участников
    broadcast(room, {
        type: 'participants',
        count: room.clients.size
    });

    ws.on('message', raw => {
        let message;

        try {
            message = JSON.parse(raw.toString());
        } catch {
            return;
        }

        if (message.type === 'media') {
            const media = message.media;

            if (
                !media ||
                !['youtube', 'mp4'].includes(media.type) ||
                typeof media.url !== 'string'
            ) {
                return;
            }

            if (media.type === 'youtube') {
                const validId = /^[a-zA-Z0-9_-]{11}$/.test(media.url);

                if (!validId) return;
            }

            if (
                media.type === 'mp4' &&
                !/^\/uploads\/[a-zA-Z0-9._-]+\.mp4$/i.test(media.url)
            ) {
                return;
            }

            room.state = {
                media,
                currentTime: 0,
                paused: true
            };

            broadcast(room, {
                type: 'media',
                media,
                state: room.state
            }, ws);
        }

        if (message.type === 'control') {
            const allowedActions = ['play', 'pause', 'seek'];

            if (!allowedActions.includes(message.action)) return;

            const time = Number(message.time);

            if (!Number.isFinite(time) || time < 0 || time > 86400 * 7) {
                return;
            }

            room.state.currentTime = time;

            if (message.action === 'play') {
                room.state.paused = false;
            }

            if (message.action === 'pause') {
                room.state.paused = true;
            }

            broadcast(room, message, ws);
        }

        // Обновляем позицию для новых участников,
        // не рассылая каждое обновление всем клиентам.
        if (message.type === 'position') {
            const time = Number(message.time);

            if (
                !Number.isFinite(time) ||
                time < 0 ||
                time > 86400 * 7
            ) {
                return;
            }

            room.state.currentTime = time;
            room.state.paused = Boolean(message.paused);
        }
    });

    ws.on('close', () => {
        room.clients.delete(ws);

        broadcast(room, {
            type: 'participants',
            count: room.clients.size
        });

        if (room.clients.size === 0) {
            setTimeout(() => {
                if (room.clients.size === 0) {
                    rooms.delete(roomId);
                }
            }, 60000);
        }
    });
});

server.listen(PORT, () => {
    console.log(`Watch Together is running: http://localhost:${PORT}`);
});
