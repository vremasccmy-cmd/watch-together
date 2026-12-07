
const video = document.getElementById('videoPlayer');
const youtubeWrapper = document.getElementById('youtubeWrapper');
const emptyPlayer = document.getElementById('emptyPlayer');

const welcome = document.getElementById('welcome');
const watchSection = document.getElementById('watchSection');

const roomInput = document.getElementById('roomInput');
const connectionStatus = document.getElementById('connectionStatus');
const statusDot = document.getElementById('statusDot');

const participantCount = document.getElementById('participantCount');
const playingTitle = document.getElementById('playingTitle');
const syncLabel = document.getElementById('syncLabel');

let socket = null;
let roomId = null;
let youtubePlayer = null;
let currentMedia = null;

let suppressEvents = false;
let suppressTimer = null;
let previousTime = 0;
let lastControlTime = 0;

const participants = new Set();

function generateRoomId() {
    return Math.random().toString(36).substring(2, 8).toUpperCase();
}

function setSuppression(duration = 1000) {
    suppressEvents = true;

    clearTimeout(suppressTimer);

    suppressTimer = setTimeout(() => {
        suppressEvents = false;
    }, duration);
}

function getYouTubeId(url) {
    try {
        const parsed = new URL(url);

        if (parsed.hostname === 'youtu.be') {
            return parsed.pathname.substring(1).split('/')[0];
        }

        if (parsed.hostname.includes('youtube.com')) {
            if (parsed.pathname === '/watch') {
                return parsed.searchParams.get('v');
            }

            const match = parsed.pathname.match(
                /\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{11})/
            );

            return match ? match[1] : null;
        }
    } catch (error) {
        return null;
    }

    return null;
}

function updateParticipants(count) {
    participantCount.textContent =
        `${count} ${count === 1 ? 'участник' : 'участников'}`;
}

function connectToRoom(id) {
    roomId = id.trim();

    if (!roomId) return;

    if (socket) {
        socket.close();
    }

    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';

    socket = new WebSocket(
        `${protocol}//${location.host}/ws?room=${encodeURIComponent(roomId)}`
    );

    socket.onopen = () => {
        connectionStatus.textContent = 'Подключено';
        statusDot.classList.add('connected');

        welcome.classList.add('hidden');
        watchSection.classList.remove('hidden');

        document.getElementById('roomName').textContent = roomId;

        const url = new URL(location.href);
        url.searchParams.set('room', roomId);
        history.replaceState({}, '', url);

        syncLabel.textContent = 'CONNECTED';
    };

    socket.onmessage = (event) => {
        const message = JSON.parse(event.data);
        handleServerMessage(message);
    };

    socket.onclose = () => {
        connectionStatus.textContent = 'Соединение потеряно';
        statusDot.classList.remove('connected');
        syncLabel.textContent = 'DISCONNECTED';
    };

    socket.onerror = () => {
        connectionStatus.textContent = 'Ошибка соединения';
    };
}

function sendMessage(data) {
    if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(data));
    }
}

function handleServerMessage(message) {
    switch (message.type) {
        case 'init':
            updateParticipants(message.count || 1);

            if (message.state && message.state.media) {
                applyMedia(message.state.media, message.state);
            }
            break;

        case 'participants':
            updateParticipants(message.count);
            break;

        case 'media':
            applyMedia(message.media, message.state);
            break;

        case 'control':
            applyRemoteControl(message);
            break;
    }
}

function createMedia(type, url, title) {
    return {
        type,
        url,
        title
    };
}

function selectMedia(media) {
    currentMedia = media;

    sendMessage({
        type: 'media',
        media
    });

    applyMedia(media);
}

function applyMedia(media, state = null) {
    if (!media) return;

    currentMedia = media;

    setSuppression(1500);

    playingTitle.textContent = media.title;
    emptyPlayer.classList.add('hidden');

    video.pause();
    video.classList.add('hidden');

    youtubeWrapper.classList.add('hidden');

    if (media.type === 'mp4') {
        if (youtubePlayer) {
            youtubePlayer.destroy();
            youtubePlayer = null;
        }

        video.classList.remove('hidden');

        if (video.src !== new URL(media.url, location.href).href) {
            video.src = media.url;
        }

        video.load();

        if (state && Number.isFinite(state.currentTime)) {
            video.addEventListener('loadedmetadata', () => {
                setSuppression();
                video.currentTime = Math.min(
                    state.currentTime,
                    video.duration || state.currentTime
                );

                if (state.paused === false) {
                    video.play().catch(() => {});
                }
            }, { once: true });
        }
    }

    if (media.type === 'youtube') {
        video.pause();
        video.removeAttribute('src');
        video.load();

        youtubeWrapper.classList.remove('hidden');

        if (youtubePlayer) {
            youtubePlayer.destroy();
            youtubePlayer = null;
        }

        if (window.YT && window.YT.Player) {
            createYouTubePlayer(media, state);
        } else {
            window.pendingYouTubeMedia = { media, state };
        }
    }
}

window.onYouTubeIframeAPIReady = function () {
    if (window.pendingYouTubeMedia) {
        const { media, state } = window.pendingYouTubeMedia;
        window.pendingYouTubeMedia = null;
        createYouTubePlayer(media, state);
    }
};

function createYouTubePlayer(media, state = null) {
    youtubePlayer = new YT.Player('youtube-player', {
        width: '100%',
        height: '100%',
        videoId: media.url,

        playerVars: {
            autoplay: 0,
            controls: 1,
            rel: 0,
            playsinline: 1,
            enablejsapi: 1
        },

        events: {
            onReady: (event) => {
                if (state && Number.isFinite(state.currentTime)) {
                    setSuppression(2000);

                    event.target.seekTo(state.currentTime, true);

                    if (state.paused === false) {
                        event.target.playVideo();
                    }
                }
            },

            onStateChange: (event) => {
                if (suppressEvents) return;

                if (event.data === YT.PlayerState.PLAYING) {
                    broadcastControl('play', event.target.getCurrentTime());
                }

                if (event.data === YT.PlayerState.PAUSED) {
                    broadcastControl('pause', event.target.getCurrentTime());
                }
            }
        }
    });
}

function getCurrentTime() {
    if (currentMedia?.type === 'youtube' && youtubePlayer) {
        return youtubePlayer.getCurrentTime() || 0;
    }

    return video.currentTime || 0;
}

function broadcastControl(action, time) {
    if (suppressEvents) return;

    lastControlTime = Date.now();

    sendMessage({
        type: 'control',
        action,
        time
    });
}

function applyRemoteControl(message) {
    if (!currentMedia) return;

    setSuppression(1200);

    const time = Number(message.time) || 0;

    if (currentMedia.type === 'mp4') {
        if (message.action === 'seek') {
            video.currentTime = time;
        }

        if (message.action === 'play') {
            video.currentTime = time;
            video.play().catch(() => {});
        }

        if (message.action === 'pause') {
            video.currentTime = time;
            video.pause();
        }
    }

    if (currentMedia.type === 'youtube' && youtubePlayer) {
        if (message.action === 'seek') {
            youtubePlayer.seekTo(time, true);
        }

        if (message.action === 'play') {
            youtubePlayer.seekTo(time, true);
            youtubePlayer.playVideo();
        }

        if (message.action === 'pause') {
            youtubePlayer.seekTo(time, true);
            youtubePlayer.pauseVideo();
        }
    }

    syncLabel.textContent = 'SYNCHRONIZED';
}

// MP4: синхронизация воспроизведения

video.addEventListener('play', () => {
    broadcastControl('play', video.currentTime);
});

video.addEventListener('pause', () => {
    if (!video.ended) {
        broadcastControl('pause', video.currentTime);
    }
});

video.addEventListener('seeking', () => {
    if (!suppressEvents) {
        broadcastControl('seek', video.currentTime);
    }
});

// Отправка позиции для новых участников
setInterval(() => {
    if (!currentMedia || !socket || socket.readyState !== WebSocket.OPEN) {
        return;
    }

    if (suppressEvents || Date.now() - lastControlTime < 1500) {
        return;
    }

    sendMessage({
        type: 'position',
        time: getCurrentTime(),
        paused: isPaused()
    });
}, 2000);

function isPaused() {
    if (currentMedia?.type === 'youtube' && youtubePlayer) {
        return youtubePlayer.getPlayerState() !== YT.PlayerState.PLAYING;
    }

    return video.paused;
}

// YouTube

document.getElementById('youtubeButton').addEventListener('click', () => {
    const input = document.getElementById('youtubeInput');
    const id = getYouTubeId(input.value.trim());

    if (!id) {
        alert('Проверь ссылку YouTube');
        return;
    }

    selectMedia(
        createMedia('youtube', id, 'YouTube video')
    );
});

// Загрузка MP4

document.getElementById('videoUpload').addEventListener('change', async (event) => {
    const file = event.target.files[0];

    if (!file) return;

    if (file.type !== 'video/mp4' && !file.name.toLowerCase().endsWith('.mp4')) {
        alert('Поддерживаются только MP4 файлы');
        return;
    }

    const progress = document.getElementById('uploadProgress');
    progress.classList.remove('hidden');
    progress.textContent = 'Загрузка видео...';

    try {
        const formData = new FormData();
        formData.append('video', file);

        const response = await fetch('/upload', {
            method: 'POST',
            body: formData
        });

        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.error || 'Ошибка загрузки');
        }

        selectMedia(
            createMedia('mp4', result.url, file.name)
        );

        progress.textContent = 'Видео загружено';

    } catch (error) {
        progress.textContent = 'Ошибка загрузки';
        alert(error.message);
    }

    event.target.value = '';
});

// Создание комнаты

document.getElementById('createButton').addEventListener('click', () => {
    const id = generateRoomId();
    connectToRoom(id);
});

// Вход в комнату

document.getElementById('joinButton').addEventListener('click', () => {
    const id = roomInput.value.trim();

    if (!id) {
        alert('Введи название комнаты');
        return;
    }

    connectToRoom(id);
});

roomInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
        document.getElementById('joinButton').click();
    }
});

// Приглашение

document.getElementById('copyInvite').addEventListener('click', async () => {
    const inviteUrl = `${location.origin}/?room=${encodeURIComponent(roomId)}`;

    try {
        await navigator.clipboard.writeText(inviteUrl);
        alert('Ссылка скопирована!');
    } catch {
        prompt('Скопируй ссылку:', inviteUrl);
    }
});

// Выход

document.getElementById('leaveButton').addEventListener('click', () => {
    if (socket) {
        socket.close();
        socket = null;
    }

    if (youtubePlayer) {
        youtubePlayer.destroy();
        youtubePlayer = null;
    }

    video.pause();
    video.removeAttribute('src');
    video.load();

    currentMedia = null;

    watchSection.classList.add('hidden');
    welcome.classList.remove('hidden');

    connectionStatus.textContent = 'Не подключено';
    statusDot.classList.remove('connected');

    const url = new URL(location.href);
    url.searchParams.delete('room');
    history.replaceState({}, '', url);
});

// Автоматический вход по ссылке-приглашению

const initialRoom = new URLSearchParams(location.search).get('room');

if (initialRoom) {
    roomInput.value = initialRoom;
    connectToRoom(initialRoom);
}
