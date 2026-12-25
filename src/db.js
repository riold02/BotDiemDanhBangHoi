const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const dataDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'capyhub_v2.sqlite');
const db = new DatabaseSync(dbPath);

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA wal_autocheckpoint = 1000;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS classes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'DPS', -- Tank | DPS | Heal
    icon_url TEXT NOT NULL,
    hex_color TEXT NOT NULL,      -- Màu đậm cho badge/border
    bg_hex TEXT NOT NULL,         -- Màu nền ô tên nhân vật (chuẩn bảng Excel chiến thuật)
    text_hex TEXT NOT NULL,       -- Màu chữ trên nền bg_hex
    default_combo TEXT DEFAULT '',
    emoji TEXT NOT NULL DEFAULT '⚔️',
    discord_role_id TEXT DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS skills (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    short_name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Chung', -- Tố Vấn | Trụ | Def | DPS
    hex_color TEXT NOT NULL DEFAULT '#6366f1',
    icon_url TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    discord_id TEXT DEFAULT '',
    ign TEXT NOT NULL,
    discord_username TEXT DEFAULT '',
    class_id INTEGER NOT NULL,
    role_in_guild TEXT NOT NULL DEFAULT 'Thành Viên',
    default_combo TEXT DEFAULT '',
    combat_power TEXT DEFAULT '',
    note TEXT DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (class_id) REFERENCES classes(id)
);

CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    event_type TEXT NOT NULL DEFAULT 'Bang Chiến',
    start_time TEXT NOT NULL,
    close_time TEXT NOT NULL,
    channel_id TEXT DEFAULT '',
    discord_message_id TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open',
    auto_post INTEGER NOT NULL DEFAULT 0,
    auto_close INTEGER NOT NULL DEFAULT 1,
    auto_ping INTEGER NOT NULL DEFAULT 1,
    pinged INTEGER NOT NULL DEFAULT 0,
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS attendances (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    member_id INTEGER NOT NULL,
    class_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'going',
    note TEXT DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    UNIQUE(session_id, member_id),
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
    FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE,
    FOREIGN KEY (class_id) REFERENCES classes(id)
);

CREATE TABLE IF NOT EXISTS lineup_presets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    subtitle TEXT DEFAULT '',
    session_id INTEGER DEFAULT NULL,
    overall_leader_member_id INTEGER DEFAULT NULL,
    overall_leader_name TEXT DEFAULT '',
    lead_tru_1 TEXT DEFAULT 'Khánh',
    lead_tru_2 TEXT DEFAULT 'quạc quạc',
    lead_tru_3 TEXT DEFAULT 'July',
    lead_tru_4 TEXT DEFAULT 'HTT',
    lead_def_1 TEXT DEFAULT 'Dec',
    lead_def_2 TEXT DEFAULT 'badbie',
    contact_note TEXT DEFAULT 'Cần Gì IB Yang',
    date_label TEXT DEFAULT '26/11/2026: Thứ Năm (Scrim)',
    include_sub_teams INTEGER NOT NULL DEFAULT 1,
    notes TEXT DEFAULT 'Yêu cầu tất cả mọi người trong danh sách và dự bị đều onl đầy đủ từ 19h20',
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS lineup_teams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    preset_id INTEGER NOT NULL,
    team_number INTEGER NOT NULL,
    zone_label TEXT NOT NULL DEFAULT '', -- Trụ 1 | Trụ 2 | DEF 1 | Trụ 3 | Trụ 4 | DEF 2
    zone_color TEXT NOT NULL DEFAULT 'tru', -- tru (vàng cam) | def (xanh lá) | sub (xám)
    team_name TEXT NOT NULL,
    is_sub INTEGER NOT NULL DEFAULT 0,
    max_slots INTEGER NOT NULL DEFAULT 6,
    FOREIGN KEY (preset_id) REFERENCES lineup_presets(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS lineup_slots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER NOT NULL,
    slot_index INTEGER NOT NULL,
    member_id INTEGER DEFAULT NULL,
    is_external INTEGER NOT NULL DEFAULT 0,
    ext_name TEXT DEFAULT '',
    ext_class_id INTEGER DEFAULT NULL,
    is_team_leader INTEGER NOT NULL DEFAULT 0,
    is_overall_leader INTEGER NOT NULL DEFAULT 0,
    skill_id INTEGER DEFAULT NULL,
    role_task TEXT DEFAULT '', -- Chuỗi Combo Kỹ năng / Nhiệm vụ (VD: TC - Thủy - Dây - Bình, Quân Thiên Trái, Kiếm Phá / VKQ)
    UNIQUE(team_id, slot_index),
    FOREIGN KEY (team_id) REFERENCES lineup_teams(id) ON DELETE CASCADE,
    FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE SET NULL,
    FOREIGN KEY (skill_id) REFERENCES skills(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_attendances_session_status ON attendances(session_id, status);
CREATE INDEX IF NOT EXISTS idx_attendances_member ON attendances(member_id);
CREATE INDEX IF NOT EXISTS idx_lineup_teams_preset ON lineup_teams(preset_id, is_sub, team_number);
CREATE INDEX IF NOT EXISTS idx_lineup_slots_team ON lineup_slots(team_id, slot_index);
CREATE INDEX IF NOT EXISTS idx_lineup_slots_member ON lineup_slots(member_id);
CREATE INDEX IF NOT EXISTS idx_members_discord ON members(discord_id);
CREATE INDEX IF NOT EXISTS idx_members_active ON members(is_active);
`);

// Bổ sung cột ping_message lưu lời nhắn triệu tập tùy chỉnh cho từng phiên hoạt động
try {
    db.exec(`ALTER TABLE sessions ADD COLUMN ping_message TEXT DEFAULT ''`);
} catch (_) { }

// Bổ sung cột ingame_name gắn trực tiếp vào thành viên / ID Discord
try {
    db.exec(`ALTER TABLE members ADD COLUMN ingame_name TEXT DEFAULT ''`);
} catch (_) { }
try {
    db.exec(`UPDATE members SET ingame_name = ign WHERE (ingame_name IS NULL OR ingame_name = '') AND ign != ''`);
} catch (_) { }

// Bổ sung cột zone_lead lưu Lead động theo từng Đoàn / Nhóm đã Gộp hoặc Tách
try {
    db.exec(`ALTER TABLE lineup_teams ADD COLUMN zone_lead TEXT DEFAULT ''`);
    db.exec(`
        UPDATE lineup_teams SET zone_lead = COALESCE((
            SELECT CASE UPPER(TRIM(lineup_teams.zone_label))
                WHEN 'TRỤ 1' THEN lp.lead_tru_1
                WHEN 'TRỤ 2' THEN lp.lead_tru_2
                WHEN 'DEF 1' THEN lp.lead_def_1
                WHEN 'TRỤ 3' THEN lp.lead_tru_3
                WHEN 'TRỤ 4' THEN lp.lead_tru_4
                WHEN 'DEF 2' THEN lp.lead_def_2
                ELSE ''
            END
            FROM lineup_presets lp WHERE lp.id = lineup_teams.preset_id
        ), '')
        WHERE is_sub = 0 AND (zone_lead IS NULL OR zone_lead = '')
    `);
} catch (_) { }

const DEFAULT_GUILD_LEADS = [
    'Hana',
    'Yang',
    'Edric',
    'Emih',
    'Dung Công Chúa',
    'Bé Bão',
    'Bé Băng',
    'Khánh'
];

function getGuildLeads() {
    const raw = getSetting('guild_leads', '');
    if (!raw) return [...DEFAULT_GUILD_LEADS];
    try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed.map(x => String(x || '').trim()).filter(Boolean);
        }
    } catch (_) { }
    return [...DEFAULT_GUILD_LEADS];
}

function setGuildLeads(leadsArray) {
    const cleaned = Array.from(new Set(
        (Array.isArray(leadsArray) ? leadsArray : [])
            .map(x => String(x || '').trim())
            .filter(Boolean)
    ));
    setSetting('guild_leads', JSON.stringify(cleaned.length > 0 ? cleaned : DEFAULT_GUILD_LEADS));
    return getGuildLeads();
}

// Hàm gắn biến Tên Ingame trực tiếp vào ID Discord
function bindIngameNameToDiscord(discordId, ingameName, extra = {}) {
    const cleanDiscordId = String(discordId || '').trim();
    const cleanIngame = String(ingameName || '').trim();
    if (!cleanDiscordId) throw new Error('Thiếu Discord User ID.');
    if (!cleanIngame) throw new Error('Vui lòng nhập Tên Ingame.');

    const existing = db.prepare('SELECT * FROM members WHERE discord_id = ?').get(cleanDiscordId);
    if (existing) {
        db.prepare(`
            UPDATE members
            SET ign = ?, ingame_name = ?, discord_username = COALESCE(NULLIF(?, ''), discord_username),
                class_id = COALESCE(?, class_id)
            WHERE id = ?
        `).run(
            cleanIngame,
            cleanIngame,
            extra.discordUsername || '',
            extra.classId ? Number(extra.classId) : null,
            existing.id
        );
        return db.prepare('SELECT * FROM members WHERE id = ?').get(existing.id);
    }

    const defaultClassId = Number(extra.classId) || (db.prepare('SELECT id FROM classes ORDER BY sort_order, id LIMIT 1').get()?.id || 1);
    const info = db.prepare(`
        INSERT INTO members (discord_id, ign, ingame_name, discord_username, class_id, role_in_guild)
        VALUES (?, ?, ?, ?, ?, ?)
    `).run(
        cleanDiscordId,
        cleanIngame,
        cleanIngame,
        extra.discordUsername || '',
        defaultClassId,
        extra.roleInGuild || 'Thành Viên'
    );
    return db.prepare('SELECT * FROM members WHERE id = ?').get(Number(info.lastInsertRowid));
}

function getSetting(key, defaultValue = '') {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? row.value : defaultValue;
}

function setSetting(key, value) {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value ?? ''));
}

function getAllSettings() {
    const rows = db.prepare('SELECT key, value FROM settings').all();
    const map = {};
    for (const r of rows) map[r.key] = r.value;
    return map;
}

function createDefaultTeamsForPreset(presetId) {
    const defaultDefs = [
        // Hàng 1: Trụ 1, Trụ 2, DEF 1 (Team 3, 4, 5)
        { num: 1, zone: 'Trụ 1', color: 'tru', name: 'Team Trụ 1', sub: 0 },
        { num: 2, zone: 'Trụ 2', color: 'tru', name: 'Team Trụ 2', sub: 0 },
        { num: 3, zone: 'DEF 1', color: 'def', name: 'Team 3', sub: 0 },
        { num: 4, zone: 'DEF 1', color: 'def', name: 'Team 4', sub: 0 },
        { num: 5, zone: 'DEF 1', color: 'def', name: 'Team 5', sub: 0 },
        // Hàng 2: Trụ 3, Trụ 4, DEF 2 (Team 3, 4, 5)
        { num: 6, zone: 'Trụ 3', color: 'tru', name: 'Team Trụ 1', sub: 0 },
        { num: 7, zone: 'Trụ 4', color: 'tru', name: 'Team Trụ 2', sub: 0 },
        { num: 8, zone: 'DEF 2', color: 'def', name: 'Team 3', sub: 0 },
        { num: 9, zone: 'DEF 2', color: 'def', name: 'Team 4', sub: 0 },
        { num: 10, zone: 'DEF 2', color: 'def', name: 'Team 5', sub: 0 },
        // Hàng 3: Dự bị
        { num: 11, zone: 'DỰ BỊ 1', color: 'sub', name: 'Team Dự Bị 1', sub: 1 },
        { num: 12, zone: 'DỰ BỊ 2', color: 'sub', name: 'Team Dự Bị 2', sub: 1 }
    ];

    const insertTeam = db.prepare(`
        INSERT INTO lineup_teams (preset_id, team_number, zone_label, zone_color, team_name, is_sub, max_slots)
        VALUES (?, ?, ?, ?, ?, ?, 6)
    `);
    const insertSlot = db.prepare('INSERT INTO lineup_slots (team_id, slot_index, role_task) VALUES (?, ?, ?)');

    for (const d of defaultDefs) {
        const res = insertTeam.run(presetId, d.num, d.zone, d.color, d.name, d.sub);
        const teamId = Number(res.lastInsertRowid);
        for (let s = 0; s < 6; s++) {
            insertSlot.run(teamId, s, '');
        }
    }
}

function seedIfEmpty() {
    // Chỉ chuẩn hóa các mã màu neon/chữ trắng cũ nếu còn tồn tại, giữ nguyên màu tùy chỉnh mới của Admin
    const cleanClassColors = [
        { code: 'tovan', hex_color: '#ec4899', bg_hex: '#fce7f3', text_hex: '#831843' },
        { code: 'thiety', hex_color: '#d97706', bg_hex: '#fef3c7', text_hex: '#78350f' },
        { code: 'huyetha', hex_color: '#dc2626', bg_hex: '#fee2e2', text_hex: '#7f1d1d' },
        { code: 'thantuong', hex_color: '#2563eb', bg_hex: '#dbeafe', text_hex: '#1e3a8a' },
        { code: 'toaimong', hex_color: '#0284c7', bg_hex: '#e0f2fe', text_hex: '#0c4a6e' },
        { code: 'cuulinh', hex_color: '#9333ea', bg_hex: '#f3e8ff', text_hex: '#581c87' },
        { code: 'longngam', hex_color: '#0d9488', bg_hex: '#ccfbf1', text_hex: '#134e4a' },
        { code: 'huyenco', hex_color: '#ea580c', bg_hex: '#ffedd5', text_hex: '#7c2d12' }
    ];
    const updColorStmt = db.prepare(`
        UPDATE classes
        SET hex_color = ?, bg_hex = ?, text_hex = ?
        WHERE code = ? AND (bg_hex IN ('#f4cccc', '#e06666', '#00ffff', '#ffff00', '#00ff00') OR text_hex = '#ffffff')
    `);
    for (const c of cleanClassColors) {
        updColorStmt.run(c.hex_color, c.bg_hex, c.text_hex, c.code);
    }

    const curGuildName = getSetting('guild_name', '');
    if (!curGuildName || curGuildName === 'Bang Hội 60vs60' || curGuildName === 'CapyHub Bang') {
        setSetting('guild_name', 'Luyện Hồn Tông');
    }
    const defaultSettings = {
        guild_name: 'Luyện Hồn Tông',
        guild_slogan: 'Bảng Chiến Thuật Trụ & DEF · 60vs60',
        discord_guild_id: process.env.DISCORD_GUILD_ID || '',
        discord_bot_token: process.env.DISCORD_BOT_TOKEN || '',
        default_attendance_channel_id: process.env.DISCORD_ATTENDANCE_CHANNEL_ID || '',
        default_lineup_channel_id: process.env.DISCORD_LINEUP_CHANNEL_ID || '',
        event_role_id: '',
        member_role_id: '',
        officer_role_id: '',
        admin_username: process.env.ADMIN_USERNAME || 'admin',
        admin_password: process.env.ADMIN_PASSWORD || 'admin123'
    };
    for (const [k, v] of Object.entries(defaultSettings)) {
        if (getSetting(k, null) === null) {
            setSetting(k, v);
        }
    }

    const classCount = db.prepare('SELECT COUNT(*) AS cnt FROM classes').get().cnt;
    if (classCount === 0) {
        // Màu nền (bg_hex) khớp 100% với bảng Excel chiến thuật của người dùng!
        const defaultClasses = [
            {
                code: 'tovan',
                name: 'Tố Vấn',
                role: 'Heal',
                icon_url: '/icons/tovan.png',
                hex_color: '#ec4899',
                bg_hex: '#f4cccc',
                text_hex: '#4a1525',
                default_combo: 'TC - Thủy - Dây - Bình',
                emoji: '🌿',
                sort_order: 1
            },
            {
                code: 'thiety',
                name: 'Thiết Y',
                role: 'Tank',
                icon_url: '/icons/thiety.png',
                hex_color: '#d97706',
                bg_hex: '#ffe599',
                text_hex: '#451a03',
                default_combo: 'Bích Lân + Đằng Long + Cờ',
                emoji: '🛡️',
                sort_order: 2
            },
            {
                code: 'huyetha',
                name: 'Huyết Hà',
                role: 'DPS',
                icon_url: '/icons/huyetha.png',
                hex_color: '#dc2626',
                bg_hex: '#e06666',
                text_hex: '#ffffff',
                default_combo: 'Bích Lân + Đằng Long + Cờ',
                emoji: '🩸',
                sort_order: 3
            },
            {
                code: 'thantuong',
                name: 'Thần Tương',
                role: 'DPS',
                icon_url: '/icons/thantuong.png',
                hex_color: '#2563eb',
                bg_hex: '#6fa8dc',
                text_hex: '#0f172a',
                default_combo: 'Kiếm Phá / VKQ',
                emoji: '🎵',
                sort_order: 4
            },
            {
                code: 'toaimong',
                name: 'Toái Mộng',
                role: 'DPS',
                icon_url: '/icons/toaimong.png',
                hex_color: '#06b6d4',
                bg_hex: '#00ffff',
                text_hex: '#083344',
                default_combo: 'Kiếm Phá / VKQ',
                emoji: '⚔️',
                sort_order: 5
            },
            {
                code: 'cuulinh',
                name: 'Cửu Linh',
                role: 'DPS',
                icon_url: '/icons/cuulinh.png',
                hex_color: '#7c3aed',
                bg_hex: '#b4a7d6',
                text_hex: '#1e1b4b',
                default_combo: 'Cửu Thiên / VKQ',
                emoji: '🔮',
                sort_order: 6
            },
            {
                code: 'longngam',
                name: 'Long Ngâm',
                role: 'DPS',
                icon_url: '/icons/longngam.png',
                hex_color: '#ca8a04',
                bg_hex: '#ffff00',
                text_hex: '#1e293b',
                default_combo: 'TCĐ + T Băng',
                emoji: '⚡',
                sort_order: 7
            },
            {
                code: 'huyenco',
                name: 'Huyền Cơ',
                role: 'DPS',
                icon_url: '/icons/huyenco.png',
                hex_color: '#ea580c',
                bg_hex: '#f9cb9c',
                text_hex: '#431407',
                default_combo: 'Cửu Thiên / VKQ',
                emoji: '⚙️',
                sort_order: 8
            }
        ];
        const stmt = db.prepare(`
            INSERT INTO classes (code, name, role, icon_url, hex_color, bg_hex, text_hex, default_combo, emoji, sort_order)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const c of defaultClasses) {
            stmt.run(c.code, c.name, c.role, c.icon_url, c.hex_color, c.bg_hex, c.text_hex, c.default_combo, c.emoji, c.sort_order);
        }
    }

    const skillCount = db.prepare('SELECT COUNT(*) AS cnt FROM skills').get().cnt;
    if (skillCount === 0) {
        // Toàn bộ các Combo Kỹ năng & Nhiệm vụ chuẩn từ bảng Excel thực tế của người dùng
        const defaultCombos = [
            { name: 'TC - Thủy - Dây - Bình', short_name: 'TV1', category: 'Tố Vấn', hex_color: '#ec4899' },
            { name: 'TC - ĐPK - Nhẫn - Bình', short_name: 'TV2', category: 'Tố Vấn', hex_color: '#db2777' },
            { name: 'TC+Thủy+Pocket+Bình+Dây', short_name: 'TV3', category: 'Tố Vấn', hex_color: '#be185d' },
            { name: 'LSS - TBăng - Lưu Phong - Khiên', short_name: 'TV4', category: 'Tố Vấn', hex_color: '#f43f5e' },
            { name: 'Lưu Phong - DSH - Thủy - khiên', short_name: 'TV5', category: 'Tố Vấn', hex_color: '#e11d48' },
            { name: 'Trụ', short_name: 'TRỤ', category: 'Team Trụ', hex_color: '#d97706' },
            { name: 'Quân Thiên Trái', short_name: 'QTT', category: 'Team Trụ', hex_color: '#b45309' },
            { name: 'Quân Thiên Phải', short_name: 'QTP', category: 'Team Trụ', hex_color: '#92400e' },
            { name: 'Spy', short_name: 'SPY', category: 'Team Trụ', hex_color: '#eab308' },
            { name: 'Bích Lân + Đằng Long + Cờ', short_name: 'CỜ', category: 'Team DEF', hex_color: '#dc2626' },
            { name: 'Kiếm Phá / VKQ', short_name: 'KP', category: 'Team DEF', hex_color: '#2563eb' },
            { name: 'Cửu Thiên / VKQ', short_name: 'CT', category: 'Team DEF', hex_color: '#7c3aed' },
            { name: 'Kiếm Phá', short_name: 'KP1', category: 'Team DEF', hex_color: '#0284c7' },
            { name: 'TCĐ + T Băng', short_name: 'TCĐ', category: 'Team DEF', hex_color: '#ca8a04' },
            { name: 'Vật Tư', short_name: 'VT', category: 'Team DEF', hex_color: '#059669' }
        ];
        const stmt = db.prepare('INSERT INTO skills (name, short_name, category, hex_color) VALUES (?, ?, ?, ?)');
        for (const sk of defaultCombos) {
            stmt.run(sk.name, sk.short_name, sk.category, sk.hex_color);
        }
    }

    const memberCount = db.prepare('SELECT COUNT(*) AS cnt FROM members').get().cnt;
    if (memberCount === 0) {
        const classes = db.prepare('SELECT id, code FROM classes ORDER BY sort_order').all();
        const byCode = Object.fromEntries(classes.map(c => [c.code, c.id]));

        // Chính xác 60 thành viên + combo nhiệm vụ từ ảnh Excel của người dùng (10 Team x 6 người)
        const exactTeamsData = [
            // Team 1: Trụ 1
            [
                ['Umine', 'tovan', 'TC - ĐPK - Nhẫn - Bình'],
                ['Pùn Pò', 'tovan', 'Lưu Phong - DSH - Thủy - khiên'],
                ['IT', 'thiety', 'Trụ'],
                ['RUSH RUSH RUSH', 'thiety', 'Trụ'],
                ['cant see you', 'cuulinh', 'Quân Thiên Trái'],
                ['Bé Nhật', 'longngam', 'Spy']
            ],
            // Team 2: Trụ 2
            [
                ['Bé Chanie', 'tovan', 'TC - ĐPK - Nhẫn - Bình'],
                ['Burri', 'tovan', 'Lưu Phong - DSH - Thủy - khiên'],
                ['Vua Lì Đòn', 'longngam', 'Trụ'],
                ['JIN', 'thantuong', 'Trụ'],
                ['quạc quạc', 'thiety', 'Quân Thiên Phải'],
                ['Cam Đấy', 'huyetha', 'Trụ']
            ],
            // Team 3: DEF 1 - Team 3
            [
                ['Bé Emih', 'tovan', 'TC+Thủy+Pocket+Bình+Dây'],
                ['Bé Mei', 'tovan', 'LSS - TBăng - Lưu Phong - Khiên'],
                ['Bé Bibii', 'thiety', 'Bích Lân + Đằng Long + Cờ'],
                ['Bé Edric', 'thantuong', 'Kiếm Phá / VKQ'],
                ['Lena', 'toaimong', 'Kiếm Phá / VKQ'],
                ['Ronfarmer', 'thiety', 'Kiếm Phá / VKQ']
            ],
            // Team 4: DEF 1 - Team 4
            [
                ['Sina', 'tovan', 'TC - Thủy - Dây - Bình'],
                ['Ảo', 'tovan', 'LSS - TBăng - Lưu Phong - Khiên'],
                ['Dec Ko Scrim', 'huyetha', 'Bích Lân + Đằng Long + Cờ'],
                ['Mye Ngoan', 'thantuong', 'Cửu Thiên / VKQ'],
                ['Siva', 'toaimong', 'Kiếm Phá'],
                ['Trump', 'thantuong', 'Kiếm Phá / VKQ']
            ],
            // Team 5: DEF 1 - Team 5
            [
                ['Bé Đát Kỷ', 'tovan', 'TC - Thủy - Dây - Bình'],
                ['Viên Tranh', 'tovan', 'LSS - TBăng - Lưu Phong - Khiên'],
                ['Lý Tín', 'thiety', 'Kiếm Phá / VKQ'],
                ['Pinggg', 'cuulinh', 'Cửu Thiên / VKQ'],
                ['Yuri Baby', 'huyetha', 'Bích Lân + Đằng Long + Cờ'],
                ['LỐP', 'longngam', 'TCĐ + T Băng']
            ],
            // Team 6: Trụ 3 - Team Trụ 1
            [
                ['Hana', 'tovan', 'TC - Thủy - Dây - Bình'],
                ['Bối Nhất Thế', 'tovan', 'LSS - TBăng - Lưu Phong - Khiên'],
                ['1', 'thiety', 'Trụ'],
                ['AnhBa', 'cuulinh', 'Trụ'],
                ['Yang', 'thiety', 'Quân Thiên Trái'],
                ['Linh', 'huyetha', 'Trụ']
            ],
            // Team 7: Trụ 4 - Team Trụ 2
            [
                ['Thiên Băng', 'tovan', 'TC - Thủy - Dây - Bình'],
                ['T L I N H', 'tovan', 'LSS - TBăng - Lưu Phong - Khiên'],
                ['2', 'thiety', 'Trụ'],
                ['Bánh Bao Tofu', 'cuulinh', 'Trụ'],
                ['Hoàng Thần Thiên', 'thiety', 'Quân Thiên Phải'],
                ['DraiG', 'longngam', 'Trụ']
            ],
            // Team 8: DEF 2 - Team 3
            [
                ['A Qing', 'tovan', 'TC - Thủy - Dây - Bình'],
                ['BadBie', 'tovan', 'LSS - TBăng - Lưu Phong - Khiên'],
                ['Bối Trác Ngọc', 'huyetha', 'Bích Lân + Đằng Long + Cờ'],
                ['Triệu Tú Linh', 'toaimong', 'Kiếm Phá'],
                ['Huyết Dạ Hồ', 'thiety', 'Kiếm Phá / VKQ'],
                ['xLy', 'longngam', 'TCĐ + T Băng']
            ],
            // Team 9: DEF 2 - Team 4
            [
                ['Thư Linh', 'tovan', 'TC - Thủy - Dây - Bình'],
                ['Yuka', 'tovan', 'LSS - TBăng - Lưu Phong - Khiên'],
                ['Nhất Hĩ Chi Em', 'huyetha', 'Bích Lân + Đằng Long + Cờ'],
                ['SaDThu36', 'cuulinh', 'Cửu Thiên / VKQ'],
                ['Mayuid', 'thiety', 'Vật Tư'],
                ['Segg Pow', 'toaimong', 'Kiếm Phá / VKQ']
            ],
            // Team 10: DEF 2 - Team 5
            [
                ['Tuyết Trì', 'tovan', 'TC - Thủy - Dây - Bình'],
                ['Duyệt Nhã', 'tovan', 'LSS - TBăng - Lưu Phong - Khiên'],
                ['ZnT', 'huyetha', 'Bích Lân + Đằng Long + Cờ'],
                ['ASLgod', 'cuulinh', 'Cửu Thiên / VKQ'],
                ['KEVIN THE NPC', 'thantuong', 'Kiếm Phá / VKQ'],
                ['Trĩ Bạch', 'longngam', 'TCĐ + T Băng']
            ]
        ];

        const insertMember = db.prepare(`
            INSERT INTO members (discord_id, ign, discord_username, class_id, role_in_guild, default_combo)
            VALUES (?, ?, ?, ?, ?, ?)
        `);

        const createdMemberSlots = [];
        let mCounter = 1;
        const leadersSet = new Set(['Yang', 'quạc quạc', 'Dec Ko Scrim', 'BadBie', 'Hoàng Thần Thiên', 'Umine']);

        exactTeamsData.forEach((teamArr, tIdx) => {
            const teamInserted = [];
            teamArr.forEach((row) => {
                const [ign, clsCode, combo] = row;
                const roleInGuild = ign === 'Yang' ? 'Bang Chủ' : leadersSet.has(ign) ? 'Sĩ Quan' : 'Thành Viên';
                const res = insertMember.run(
                    `1000000000000000${String(mCounter).padStart(2, '0')}`,
                    ign,
                    `${ign.toLowerCase().replace(/\s+/g, '')}#${1000 + mCounter}`,
                    byCode[clsCode],
                    roleInGuild,
                    combo
                );
                mCounter++;
                teamInserted.push({ memberId: Number(res.lastInsertRowid), ign, combo });
            });
            createdMemberSlots.push(teamInserted);
        });

        // Thêm 4 thành viên Dự bị
        const subSample = [
            ['Khánh', 'thiety', 'Lead Trụ 1 / Dự bị', 'Sĩ Quan'],
            ['July', 'tovan', 'Lead Trụ 3 / Dự bị', 'Sĩ Quan'],
            ['Hàn Phong', 'huyenco', 'Cửu Thiên / VKQ', 'Thành Viên'],
            ['Bạch Tuyết', 'tovan', 'TC - Thủy - Dây - Bình', 'Thành Viên']
        ];
        const subInserted = [];
        for (const [ign, clsCode, combo, gRole] of subSample) {
            const res = insertMember.run(
                `1000000000000000${String(mCounter).padStart(2, '0')}`,
                ign,
                `${ign.toLowerCase().replace(/\s+/g, '')}#${1000 + mCounter}`,
                byCode[clsCode],
                gRole,
                combo
            );
            mCounter++;
            subInserted.push({ memberId: Number(res.lastInsertRowid), ign, combo });
        }

        // Tạo Phiên Điểm Danh khớp với ảnh
        const insertSession = db.prepare(`
            INSERT INTO sessions (title, event_type, start_time, close_time, status, auto_post, auto_close, auto_ping, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        const s1 = insertSession.run(
            '26/11/2026: Thứ Năm (Scrim 60vs60)',
            'Scrim',
            '2026-11-26T19:20',
            '2026-11-26T19:00',
            'open',
            1, 1, 1,
            'Yêu cầu tất cả mọi người trong danh sách và dự bị đều onl đầy đủ từ 19h20 · Cần Gì IB Yang'
        );
        const s2 = insertSession.run(
            'Bang Chiến Liên Server — Tối Thứ Bảy',
            'Bang Chiến',
            '2026-11-28T20:00',
            '2026-11-28T19:20',
            'open',
            1, 1, 1,
            'Yêu cầu tất cả mọi người trong danh sách và dự bị đều onl đầy đủ từ 19h20'
        );

        const s1Id = Number(s1.lastInsertRowid);
        const s2Id = Number(s2.lastInsertRowid);
        const allMembers = db.prepare('SELECT id, class_id FROM members ORDER BY id').all();
        const insertAtt = db.prepare('INSERT INTO attendances (session_id, member_id, class_id, status, note) VALUES (?, ?, ?, ?, ?)');

        allMembers.forEach((m, idx) => {
            const st = idx < 60 ? 'going' : 'sub';
            insertAtt.run(s1Id, m.id, m.class_id, st, '');
            insertAtt.run(s2Id, m.id, m.class_id, st, '');
        });

        // Tạo Preset Đội hình khớp 100% ảnh Excel của người dùng
        const presetRes = db.prepare(`
            INSERT INTO lineup_presets (
                name, subtitle, session_id, overall_leader_name,
                lead_tru_1, lead_tru_2, lead_tru_3, lead_tru_4, lead_def_1, lead_def_2,
                contact_note, date_label, include_sub_teams, notes
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        `).run(
            'Đội Hình Chiến Thuật 60vs60 (Trụ 1-4 & DEF 1-2)',
            '26/11/2026: Thứ Năm (Scrim) · Onl đầy đủ từ 19h20',
            s1Id,
            'Yang',
            'Khánh',
            'quạc quạc',
            'July',
            'HTT',
            'Dec',
            'badbie',
            'Cần Gì IB Yang',
            '26/11/2026: Thứ Năm (Scrim)',
            'Yêu cầu tất cả mọi người trong danh sách và dự bị đều onl đầy đủ từ 19h20'
        );

        const presetId = Number(presetRes.lastInsertRowid);
        createDefaultTeamsForPreset(presetId);

        const teams = db.prepare('SELECT id, team_number, is_sub FROM lineup_teams WHERE preset_id = ? ORDER BY team_number').all(presetId);
        const updateSlot = db.prepare(`
            UPDATE lineup_slots
            SET member_id = ?, is_team_leader = ?, is_overall_leader = ?, role_task = ?
            WHERE team_id = ? AND slot_index = ?
        `);

        const mainTeams = teams.filter(t => t.is_sub === 0);
        mainTeams.forEach((team, tIdx) => {
            const slotsArr = createdMemberSlots[tIdx] || [];
            slotsArr.forEach((item, sIdx) => {
                updateSlot.run(
                    item.memberId,
                    sIdx === 0 ? 1 : 0,
                    item.ign === 'Yang' ? 1 : 0,
                    item.combo,
                    team.id,
                    sIdx
                );
            });
        });

        const subTeam1 = teams.find(t => t.is_sub === 1);
        if (subTeam1) {
            subInserted.forEach((item, sIdx) => {
                updateSlot.run(item.memberId, 0, 0, item.combo, subTeam1.id, sIdx);
            });
        }
    }
}

seedIfEmpty();

// Khởi tạo danh sách Đương Gia (Lead) mặc định nếu chưa có trong DB
if (!getSetting('guild_leads', '')) {
    setGuildLeads(DEFAULT_GUILD_LEADS);
}

module.exports = {
    db,
    getSetting,
    setSetting,
    getAllSettings,
    DEFAULT_GUILD_LEADS,
    getGuildLeads,
    setGuildLeads,
    bindIngameNameToDiscord,
    createDefaultTeamsForPreset,
    seedIfEmpty
};
