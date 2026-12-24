
const $ = id => document.getElementById(id);
const canvas = $('game');
const ctx = canvas.getContext('2d');

const GAME_WIDTH = 800;
const GAME_HEIGHT = 450;

function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(GAME_WIDTH * dpr);
    canvas.height = Math.round(GAME_HEIGHT * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

resizeCanvas();
window.addEventListener('resize', resizeCanvas);

const WALK_LEVEL = 0.02, JUMP_LEVEL = 0.12;
const W = 40, H = 54;

let audio, analyser, data;
let effectsOn = true, musicOn = false;
let state = 'menu';
let player, platforms, particles, score, lives, safe, frame = 0;
let best = 0;
try {
    best = Number(localStorage.getItem('santaBest')) || 0;
} catch (e) { }

const keys = {};

const snow = Array.from({ length: 90 }, () => ({
    x: Math.random() * GAME_WIDTH,
    y: Math.random() * GAME_HEIGHT,
    r: 1 + Math.random() * 2.5,
    speed: 0.4 + Math.random()
}));

function tone(freq, length, type = 'sine', volume = 0.1, endFreq = freq) {
    if (!audio) return;

    const osc = audio.createOscillator();
    const gain = audio.createGain();
    const now = audio.currentTime;

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + length);

    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + length);

    osc.connect(gain).connect(audio.destination);
    osc.start(now);
    osc.stop(now + length);
}

const sounds = {
    jump: () => tone(330, 0.18, 'square', 0.04, 700),

    gift: () => {
        tone(988, 0.1);
        setTimeout(() => tone(1319, 0.18), 80);
    },

    hurt: () => tone(300, 0.4, 'sawtooth', 0.08, 70),

    over: () => [523, 415, 349, 262].forEach((f, i) =>
        setTimeout(() => tone(f, 0.3, 'triangle', 0.12), i * 200))
};

function play(name) {
    if (effectsOn) sounds[name]();
}

const E = 659, G = 784, C = 523, D = 587, F = 698;

const tune = [
    E, E, E, 0, E, E, E, 0,
    E, G, C, D, E, 0, 0, 0,
    F, F, F, F, F, E, E, E,
    E, D, D, E, D, 0, G, 0
];

let note = 0;

setInterval(() => {
    const wanted =
        state === 'menu' ||
        state === 'over' ||
        (state === 'play' && musicOn);

    if (!wanted || !effectsOn) return;

    const f = tune[note++ % tune.length];

    if (f) tone(f, 0.2, 'triangle', 0.04);
}, 230);

async function startAudio() {
    if (!audio) audio = new AudioContext();

    await audio.resume();

    if (analyser) return;

    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
                echoCancellation: true,
                noiseSuppression: false,
                autoGainControl: false
            }
        });

        analyser = audio.createAnalyser();
        analyser.fftSize = 1024;

        data = new Float32Array(analyser.fftSize);

        audio.createMediaStreamSource(stream).connect(analyser);

        $('micStatus').textContent = '';

    } catch (e) {
        analyser = null;

        $('micStatus').textContent =
            'Mic is not available. Use the buttons or keyboard.';
    }
}

function loudness() {
    if (!analyser) return 0;

    analyser.getFloatTimeDomainData(data);

    let sum = 0;

    for (const s of data) {
        sum += s * s;
    }

    return Math.sqrt(sum / data.length) * $('sens').value;
}

function reset() {
    player = {
        x: 100,
        y: 340 - H,
        vy: 0,
        grounded: true,
        walk: 0,
        safeTime: 0
    };

    platforms = [{
        x: 0,
        y: 340,
        width: 500,
        gifts: [],
        snowman: null
    }];

    safe = platforms[0];
    particles = [];
    score = 0;
    lives = 3;

    addPlatforms();
}

function addPlatforms() {
    let last = platforms[platforms.length - 1];

    while (last.x < player.x + 1200) {
        const x = last.x + last.width + 60 + Math.random() * 80;
        const y = 300 + Math.random() * 70;
        const width = 180 + Math.random() * 220;
        const gifts = [];

        for (let gx = x + 40; gx < x + width - 30; gx += 70) {
            if (Math.random() < 0.6) {
                gifts.push({
                    x: gx,
                    y: y - 40 - Math.random() * 60
                });
            }
        }

        const snowman =
            width > 300 && Math.random() < 0.6
                ? { x: x + width * 0.6 }
                : null;

        last = { x, y, width, gifts, snowman };
        platforms.push(last);
    }

    platforms = platforms.filter(
        p => p.x + p.width > player.x - 400
    );
}

function burst(x, y, color) {
    for (let i = 0; i < 14; i++) {
        particles.push({
            x,
            y,
            color,
            life: 35,
            vx: Math.random() * 6 - 3,
            vy: Math.random() * 6 - 4
        });
    }
}

function loseLife(fell) {
    lives--;
    play('hurt');
    player.safeTime = 100;

    if (lives <= 0) return gameOver();

    if (fell) {
        player.x = safe.x + 10;
        player.y = safe.y - H;
        player.vy = 0;
        safe.snowman = null;
    }
}

function gameOver() {
    state = 'over';
    play('over');

    best = Math.max(best, score);

    try {
        localStorage.setItem('santaBest', best);
    } catch (e) { }

    showScreen(
        'Game Over 🎁',
        'Score: ' + score + ' · Best: ' + best,
        '↻ Play again'
    );
}

function update(voice) {
    const jump =
        voice > JUMP_LEVEL ||
        keys.Space ||
        keys.ArrowUp;

    const move =
        voice > WALK_LEVEL ||
        keys.ArrowRight ||
        jump ||
        !player.grounded;

    const speed = 4 + Math.min(score / 100, 1.5);
    const oldBottom = player.y + H;

    if (jump && player.grounded) {
        player.vy = -13;

        play('jump');

        burst(
            player.x + W / 2,
            oldBottom,
            '#ffffff'
        );
    }

    if (move) {
        player.x += speed;
        player.walk += 0.3;
    }

    player.vy += 0.6;
    player.y += player.vy;
    player.grounded = false;

    if (player.safeTime > 0) {
        player.safeTime--;
    }

    for (const p of platforms) {
        if (
            player.x + W > p.x &&
            player.x < p.x + p.width
        ) {
            if (
                oldBottom <= p.y &&
                player.y + H >= p.y
            ) {
                player.y = p.y - H;
                player.vy = 0;
                player.grounded = true;
                safe = p;

            } else if (
                oldBottom > p.y &&
                player.y + H > p.y &&
                player.x + W - speed <= p.x
            ) {
                player.x = p.x - W;
            }
        }

        p.gifts = p.gifts.filter(g => {
            const hit =
                g.x > player.x - 14 &&
                g.x < player.x + W + 14 &&
                g.y > player.y - 14 &&
                g.y < player.y + H + 14;

            if (hit) {
                score += 5;
                play('gift');
                burst(g.x, g.y, '#ffd60a');
            }

            return !hit;
        });

        const s = p.snowman;

        if (
            s &&
            player.safeTime === 0 &&
            Math.abs(player.x + W / 2 - s.x) < 30 &&
            player.y + H > p.y - 45
        ) {
            p.snowman = null;

            burst(s.x, p.y - 25, '#ffffff');

            loseLife(false);

            if (state !== 'play') return;
        }
    }

    addPlatforms();

    if (player.y > GAME_HEIGHT) {
        loseLife(true);
    }
}

function circle(x, y, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
}

function rect(x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
}

function triangle(x1, y1, x2, y2, x3, y3, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x3, y3);
    ctx.fill();
}

function drawBackground(camera) {
    const sky = ctx.createLinearGradient(
        0, 0, 0, GAME_HEIGHT
    );

    sky.addColorStop(0, '#0b1d3a');
    sky.addColorStop(1, '#4a7fb5');

    rect(0, 0, GAME_WIDTH, GAME_HEIGHT, sky);

    circle(690, 75, 34, '#fff3b0');

    for (let i = 0; i < 6; i++) {
        circle(
            i * 180 - (camera * 0.15) % 180,
            470,
            150,
            '#b8d4ea'
        );
    }

    for (let i = 0; i < 7; i++) {
        const x = i * 160 - (camera * 0.4) % 160;

        for (let j = 0; j < 3; j++) {
            const y = 260 + j * 35;

            triangle(
                x - 30 - j * 8,
                y + 45,
                x,
                y,
                x + 30 + j * 8,
                y + 45,
                '#14532d'
            );
        }

        circle(
            x,
            258,
            5,
            frame % 40 < 20 ? '#ffd60a' : '#ff5d5d'
        );
    }
}

function drawPlatform(p, camera) {
    const x = p.x - camera;

    rect(
        x,
        p.y,
        p.width,
        GAME_HEIGHT - p.y,
        '#8d2f23'
    );

    for (let y = p.y + 24; y < GAME_HEIGHT; y += 24) {
        rect(x, y, p.width, 3, '#6b1f17');
    }

    rect(x, p.y, p.width, 14, '#fff');

    for (let i = 10; i < p.width - 5; i += 22) {
        circle(x + i, p.y + 13, 9, '#fff');

        const on =
            (Math.floor(frame / 20) + Math.floor(i / 22)) % 2;

        circle(
            x + i,
            p.y + 30,
            4,
            on ? '#ffd60a' : '#2dd4bf'
        );
    }

    for (const g of p.gifts) {
        const gx = g.x - camera;
        const gy = g.y + Math.sin(frame / 10 + g.x) * 4;

        rect(gx - 11, gy - 10, 22, 20, '#2a9d4b');
        rect(gx - 3, gy - 10, 6, 20, '#ffd60a');
        rect(gx - 11, gy - 3, 22, 5, '#ffd60a');

        circle(gx - 5, gy - 13, 4, '#ffd60a');
        circle(gx + 5, gy - 13, 4, '#ffd60a');
    }

    if (p.snowman) {
        const sx = p.snowman.x - camera;

        circle(sx, p.y - 13, 16, '#fff');
        circle(sx, p.y - 36, 11, '#fff');

        rect(sx - 10, p.y - 58, 20, 13, '#222');
        rect(sx - 14, p.y - 47, 28, 4, '#222');

        circle(sx - 4, p.y - 39, 2, '#222');
        circle(sx + 4, p.y - 39, 2, '#222');

        triangle(
            sx, p.y - 36,
            sx - 14, p.y - 33,
            sx, p.y - 31,
            '#f77f00'
        );
    }
}

function drawSanta(camera) {
    if (player.safeTime % 10 > 5) return;

    const x = player.x - camera;
    const y = player.y;

    const air = !player.grounded && state === 'play';

    const swing = air ? 8 : Math.sin(player.walk) * 8;

    const bob = player.grounded
        ? Math.abs(Math.sin(player.walk || frame / 20)) * 2
        : 0;

    rect(x + 8 + swing, y + 42, 10, 12, '#222');
    rect(x + 22 - swing, y + 42, 10, 12, '#222');

    circle(x + 2, y + 24 - bob, 13, '#8b5a2b');

    rect(x + 5, y + 22 - bob, 30, 24, '#d62828');
    rect(x + 5, y + 35 - bob, 30, 5, '#222');
    rect(x + 17, y + 34 - bob, 8, 7, '#ffd60a');

    circle(x + 22, y + 17 - bob, 11, '#ffcfa8');
    circle(x + 27, y + 14 - bob, 2, '#222');
    circle(x + 33, y + 19 - bob, 3, '#ff8a8a');

    circle(x + 22, y + 27 - bob, 9, '#fff');
    circle(x + 30, y + 24 - bob, 6, '#fff');

    const flap = air ? -8 : Math.sin(frame / 8) * 3;

    triangle(
        x + 10, y + 9 - bob,
        x + 34, y + 9 - bob,
        x + 2, y - 8 - bob + flap,
        '#d62828'
    );

    rect(x + 9, y + 6 - bob, 27, 6, '#fff');

    circle(
        x + 2,
        y - 8 - bob + flap,
        5,
        '#fff'
    );

    rect(
        x + 20 - swing / 2,
        y + 27 - bob - (air ? 10 : 0),
        18,
        7,
        '#d62828'
    );

    circle(
        x + 39 - swing / 2,
        y + 30 - bob - (air ? 10 : 0),
        5,
        '#1b7a3d'
    );
}



function drawBrandHUD() {
    ctx.save();


    ctx.fillStyle = 'rgba(7, 22, 41, 0.72)';
    ctx.beginPath();
    ctx.roundRect(605, 12, 180, 40, 12);
    ctx.fill();


    ctx.fillStyle = '#f4c95d';
    ctx.beginPath();
    ctx.roundRect(617, 20, 12, 19, 6);
    ctx.fill();


    ctx.fillStyle = '#d62828';
    ctx.beginPath();
    ctx.moveTo(615, 21);
    ctx.lineTo(625, 21);
    ctx.lineTo(623, 13);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(623, 13, 3, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#7de3ba';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(628, 29, 8, -0.8, 0.8);
    ctx.stroke();

    ctx.fillStyle = '#ffe27a';
    ctx.font = 'bold 13px Trebuchet MS';
    ctx.fillText('SANTA SHOUT RUN', 640, 36);

    ctx.restore();
}

function draw() {
    const camera = player.x - 180;

    drawBackground(camera);

    platforms.forEach(p => drawPlatform(p, camera));

    drawSanta(camera);

    particles.forEach(q => {
        q.x += q.vx;
        q.y += q.vy;
        q.vy += 0.2;
        q.life--;

        circle(q.x - camera, q.y, 3, q.color);
    });

    particles = particles.filter(q => q.life > 0);

    snow.forEach(f => {
        f.y = (f.y + f.speed) % GAME_HEIGHT;
        f.x = (f.x - 0.3 + GAME_WIDTH) % GAME_WIDTH;

        circle(
            f.x,
            f.y,
            f.r,
            'rgba(255,255,255,0.8)'
        );
    });

    ctx.fillStyle = '#fff';
    ctx.font = 'bold 22px Trebuchet MS';

    ctx.fillText(
        '🎁 ' + score + '   🏆 ' + best,
        16,
        32
    );

    ctx.fillText(
        '❤️'.repeat(Math.max(lives, 0)),
        16,
        62
    );

    drawBrandHUD();
}

function showScreen(title, message, button) {
    $('title').textContent = title;
    $('message').textContent = message;
    $('start').textContent = button;
    $('screen').hidden = false;
}

$('start').onclick = async () => {
    $('start').disabled = true;

    await startAudio();

    $('start').disabled = false;
    $('start').blur();

    if (state !== 'pause') {
        reset();
    }

    state = 'play';
    $('screen').hidden = true;
};

function pause() {
    if (state !== 'play') return;

    state = 'pause';

    showScreen(
        'Paused ❄️',
        'Take a hot chocolate break',
        '▶️ Resume'
    );
}

$('pause').onclick = e => {
    pause();
    e.target.blur();
};

$('sound').onclick = e => {
    effectsOn = !effectsOn;

    e.target.textContent = effectsOn
        ? '🔊 Effects: On'
        : '🔇 Effects: Off';

    e.target.blur();
};

$('music').onclick = e => {
    musicOn = !musicOn;

    e.target.textContent = musicOn
        ? '🎵 Game music: On'
        : '🎵 Music: Off';

    e.target.blur();
};

function holdButton(id, key) {
    const button = $(id);

    button.addEventListener('pointerdown', e => {
        e.preventDefault();
        keys[key] = true;
    });

    ['pointerup', 'pointercancel', 'pointerleave'].forEach(type =>
        button.addEventListener(type, () => {
            keys[key] = false;
        })
    );

    button.addEventListener('contextmenu', e => {
        e.preventDefault();
    });
}

holdButton('walkBtn', 'ArrowRight');
holdButton('jumpBtn', 'Space');

addEventListener('keydown', e => {
    if (
        state === 'play' &&
        (e.code === 'Space' || e.code.startsWith('Arrow'))
    ) {
        e.preventDefault();
    }

    keys[e.code] = true;
});

addEventListener('keyup', e => {
    keys[e.code] = false;
});

document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
});

let previous = 0;
let waiting = 0;

function loop(time) {
    const voice = loudness();

    $('level').value = voice;

    waiting += Math.min(time - previous, 100);
    previous = time;

    while (waiting >= 1000 / 60) {
        if (state === 'play') {
            update(voice);
        }

        frame++;

        waiting -= 1000 / 60;
    }

    draw();

    requestAnimationFrame(loop);
}

reset();
requestAnimationFrame(loop);
