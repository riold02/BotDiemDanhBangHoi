require('dotenv').config();
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const ExcelJS = require('exceljs');

const {
    db,
    getSetting,
    setSetting,
    getAllSettings,
    getGuildLeads,
    setGuildLeads,
    bindIngameNameToDiscord,
    createDefaultTeamsForPreset
} = require('./src/db');

const {
    initDiscordBot,
    getBotStatus,
    getGuildTextChannels,
    postOrUpdateSessionOnDiscord,
    summonRegisteredMembersOnDiscord,
    sendLineupImageToDiscord,
    previewSyncMembersFromDiscord,
    syncMembersFromDiscord
} = require('./src/discordBot');

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

app.set('trust proxy', 1);
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
});
app.use(express.static(path.join(__dirname, 'public'), {
    setHeaders: (res, filePath) => {
        if (/\.(js|css|html)$/i.test(filePath)) {
            res.setHeader('Cache-Control', 'no-cache');
        }
    }
}));

// ======================== TIMEZONE & ADMIN AUTHENTICATION ========================

function getVietnamNowIsoMinute() {
    return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 16);
}

function getAuthSecret() {
    const envSecret = (process.env.AUTH_SECRET || '').trim();
    if (envSecret) return envSecret;
    let dbSecret = getSetting('auth_secret', '').trim();
    if (!dbSecret) {
        dbSecret = crypto.randomBytes(32).toString('hex');
        setSetting('auth_secret', dbSecret);
    }
    return dbSecret;
}

const AUTH_SECRET = getAuthSecret();

function getAuthTokenVersion() {
    let ver = getSetting('auth_token_version', '').trim();
    if (!ver) {
        ver = '1';
        setSetting('auth_token_version', ver);
    }
    return ver;
}

function hashPassword(plainPassword) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(String(plainPassword), salt, 32).toString('hex');
    return `scrypt$${salt}$${derived}`;
}

function safeStringEqual(a, b) {
    const ha = crypto.createHash('sha256').update(String(a)).digest();
    const hb = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(ha, hb);
}

function verifyPassword(plainPassword, storedPassword) {
    const stored = String(storedPassword || '');
    const input = String(plainPassword || '');
    if (stored.startsWith('scrypt$')) {
        const parts = stored.split('$');
        if (parts.length !== 3) return false;
        try {
            const derived = crypto.scryptSync(input, parts[1], 32);
            const expected = Buffer.from(parts[2], 'hex');
            return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
        } catch (_) {
            return false;
        }
    }
    return safeStringEqual(input, stored);
}

function isUsingDefaultPassword() {
    const stored = getSetting('admin_password', 'admin123');
    return verifyPassword('admin123', stored);
}

function isHttpsRequest(req) {
    if (req.secure) return true;
    const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    return xfProto === 'https';
}

function buildCookieOptions(req, maxAgeMs) {
    return {
        httpOnly: true,
        sameSite: 'lax',
        secure: isHttpsRequest(req),
        maxAge: maxAgeMs
    };
}

// Chống brute-force mật khẩu Admin theo IP (tối đa 10 lần sai / 15 phút)
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;
const loginFailuresByIp = new Map();

function getClientIp(req) {
    const cfIp = String(req.headers['cf-connecting-ip'] || '').trim();
    if (cfIp) return cfIp;
    const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    return xff || req.ip || 'unknown';
}

function checkLoginRateLimit(ip) {
    const now = Date.now();
    const rec = loginFailuresByIp.get(ip);
    if (!rec) return { blocked: false, retryAfterMin: 0 };
    if (now > rec.resetAt) {
        loginFailuresByIp.delete(ip);
        return { blocked: false, retryAfterMin: 0 };
    }
    if (rec.count >= LOGIN_MAX_FAILURES) {
        return { blocked: true, retryAfterMin: Math.max(1, Math.ceil((rec.resetAt - now) / 60000)) };
    }
    return { blocked: false, retryAfterMin: 0 };
}

function recordLoginFailure(ip) {
    const now = Date.now();
    if (loginFailuresByIp.size > 500) {
        for (const [k, v] of loginFailuresByIp) {
            if (now > v.resetAt) loginFailuresByIp.delete(k);
        }
    }
    const cur = loginFailuresByIp.get(ip);
    if (!cur || now > cur.resetAt) {
        loginFailuresByIp.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    } else {
        cur.count += 1;
    }
}

function createAdminToken(username, ttlMs = 30 * 24 * 3600 * 1000) {
    const now = Date.now();
    const exp = now + ttlMs;
    const ver = getAuthTokenVersion();
    const payload = `${username}:${now}:${exp}:${ver}`;
    const sig = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('hex');
    return Buffer.from(`${payload}:${sig}`).toString('base64url');
}

function verifyAdminToken(token) {
    if (!token) return null;
    try {
        const decoded = Buffer.from(token, 'base64url').toString('utf8');
        const parts = decoded.split(':');
        if (parts.length !== 5) return null;
        const [username, tsStr, expStr, ver, sig] = parts;
        const exp = Number(expStr);
        if (!Number.isFinite(exp) || Date.now() > exp) return null;
        if (ver !== getAuthTokenVersion()) return null;
        const expectedSig = crypto.createHmac('sha256', AUTH_SECRET).update(`${username}:${tsStr}:${expStr}:${ver}`).digest('hex');
        const sigBuf = Buffer.from(sig, 'hex');
        const expBuf = Buffer.from(expectedSig, 'hex');
        if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
        const expectedUser = getSetting('admin_username', 'admin');
        if (!safeStringEqual(username, expectedUser)) return null;
        return { username };
    } catch (_) {
        return null;
    }
}

app.get('/api/auth/status', (req, res) => {
    const token = req.cookies?.nth_admin_token;
    const session = verifyAdminToken(token);
    res.json({
        authenticated: Boolean(session),
        username: session ? session.username : '',
        guildName: getSetting('guild_name', 'Luyện Hồn Tông'),
        guildSlogan: getSetting('guild_slogan', 'Bảng Chiến Thuật Trụ & DEF'),
        guildLogoUrl: '/images/guild-logo.png'
    });
});

app.post('/api/auth/login', (req, res) => {
    const ip = getClientIp(req);
    const rate = checkLoginRateLimit(ip);
    if (rate.blocked) {
        return res.status(429).json({
            error: `Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ${rate.retryAfterMin} phút.`
        });
    }

    const { username, password, remember } = req.body || {};
    const validUser = getSetting('admin_username', 'admin');
    const validPass = getSetting('admin_password', 'admin123');

    if (!safeStringEqual((username || '').trim(), validUser) || !verifyPassword(password || '', validPass)) {
        recordLoginFailure(ip);
        return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu Admin không chính xác!' });
    }

    loginFailuresByIp.delete(ip);
    // Tự động nâng cấp mật khẩu plaintext cũ sang dạng hash scrypt khi đăng nhập thành công
    if (!String(validPass).startsWith('scrypt$')) {
        setSetting('admin_password', hashPassword(password));
    }

    const maxAgeMs = remember !== false ? 30 * 24 * 3600 * 1000 : 24 * 3600 * 1000;
    const token = createAdminToken(validUser, maxAgeMs);
    res.cookie('nth_admin_token', token, buildCookieOptions(req, maxAgeMs));

    res.json({ success: true, username: validUser, usingDefaultPassword: isUsingDefaultPassword() });
});

app.post('/api/auth/logout', (req, res) => {
    res.clearCookie('nth_admin_token', { httpOnly: true, sameSite: 'lax', secure: isHttpsRequest(req) });
    res.json({ success: true });
});

// Middleware bảo vệ toàn bộ API quản trị
app.use('/api', (req, res, next) => {
    if (req.path === '/auth/login' || req.path === '/auth/status' || req.path === '/auth/logout') {
        return next();
    }
    const session = verifyAdminToken(req.cookies?.nth_admin_token);
    if (!session) {
        return res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập Admin.' });
    }
    req.adminUser = session.username;
    next();
});

app.post('/api/auth/change-credentials', (req, res) => {
    const { currentPassword, newUsername, newPassword } = req.body || {};
    const validPass = getSetting('admin_password', 'admin123');
    if (!verifyPassword(currentPassword || '', validPass)) {
        return res.status(400).json({ error: 'Mật khẩu hiện tại không đúng!' });
    }
    if (!newUsername || !newUsername.trim()) {
        return res.status(400).json({ error: 'Tên đăng nhập mới không được để trống.' });
    }
    if (!newPassword || newPassword.length < 6) {
        return res.status(400).json({ error: 'Mật khẩu mới phải có ít nhất 6 ký tự.' });
    }

    const cleanUser = newUsername.trim();
    const nextVer = String((Number(getAuthTokenVersion()) || 1) + 1);
    setSetting('admin_username', cleanUser);
    setSetting('admin_password', hashPassword(newPassword));
    setSetting('auth_token_version', nextVer);

    const maxAgeMs = 30 * 24 * 3600 * 1000;
    const token = createAdminToken(cleanUser, maxAgeMs);
    res.cookie('nth_admin_token', token, buildCookieOptions(req, maxAgeMs));

    res.json({ success: true, username: cleanUser, message: 'Đã đổi thông tin tài khoản Admin (và đăng xuất mọi phiên cũ) thành công!' });
});

// ======================== HELPER FUNCTIONS ========================

// Lấy Combo mặc định đúng theo Bảng Cấu Hình Hệ Phái (nếu để trống thì trả về rỗng, KHÔNG tự bịa combo cũ)
function suggestComboForMember(classCode) {
    if (!classCode) return '';
    const row = db.prepare('SELECT default_combo FROM classes WHERE code = ?').get(String(classCode));
    return (row?.default_combo || '').trim();
}

function getFullLineupBoard(presetId) {
    let preset = presetId
        ? db.prepare('SELECT * FROM lineup_presets WHERE id = ?').get(presetId)
        : db.prepare('SELECT * FROM lineup_presets ORDER BY id DESC LIMIT 1').get();

    if (!preset) {
        const res = db.prepare(`
            INSERT INTO lineup_presets (name, subtitle, include_sub_teams, notes)
            VALUES ('Đội Hình Chiến Thuật 60vs60', '26/11/2026: Thứ Năm (Scrim)', 1, 'Yêu cầu tất cả mọi người trong danh sách và dự bị đều onl đầy đủ từ 19h20')
        `).run();
        const newId = Number(res.lastInsertRowid);
        createDefaultTeamsForPreset(newId);
        preset = db.prepare('SELECT * FROM lineup_presets WHERE id = ?').get(newId);
    }

    const teams = db.prepare('SELECT * FROM lineup_teams WHERE preset_id = ? ORDER BY team_number').all(preset.id);
    const slotsRaw = db.prepare(`
        SELECT
            s.*,
            m.ign AS member_ign,
            m.combat_power AS member_cp,
            m.default_combo AS member_default_combo,
            m.role_in_guild AS member_guild_role,
            c.id AS cls_id,
            c.code AS class_code,
            c.name AS class_name,
            c.role AS class_role,
            c.icon_url AS class_icon_url,
            c.hex_color AS class_hex_color,
            c.bg_hex AS class_bg_hex,
            c.text_hex AS class_text_hex,
            c.default_combo AS class_default_combo,
            ec.code AS ext_class_code,
            ec.name AS ext_class_name,
            ec.role AS ext_class_role,
            ec.icon_url AS ext_class_icon_url,
            ec.hex_color AS ext_class_hex_color,
            ec.bg_hex AS ext_class_bg_hex,
            ec.text_hex AS ext_class_text_hex,
            sk.name AS skill_name,
            sk.short_name AS skill_short_name,
            sk.hex_color AS skill_hex_color,
            sk.icon_url AS skill_icon_url
        FROM lineup_slots s
        JOIN lineup_teams t ON s.team_id = t.id
        LEFT JOIN members m ON s.member_id = m.id
        LEFT JOIN classes c ON m.class_id = c.id
        LEFT JOIN classes ec ON s.ext_class_id = ec.id
        LEFT JOIN skills sk ON s.skill_id = sk.id
        WHERE t.preset_id = ?
        ORDER BY t.team_number, s.slot_index
    `).all(preset.id);

    const assignedMemberIds = new Set();
    let mainFilled = 0;
    let subFilled = 0;
    let roleCounts = { Tank: 0, DPS: 0, Heal: 0 };

    const teamMap = new Map();
    for (const t of teams) {
        teamMap.set(t.id, {
            teamId: t.id,
            teamNumber: t.team_number,
            zoneLabel: t.zone_label || `Tổ ${t.team_number}`,
            zoneColor: t.zone_color || (t.is_sub ? 'sub' : 'def'),
            zoneLead: t.zone_lead || '',
            teamName: t.team_name,
            isSub: Boolean(t.is_sub),
            maxSlots: t.max_slots || 6,
            occupiedCount: 0,
            slots: []
        });
    }

    for (const s of slotsRaw) {
        const tObj = teamMap.get(s.team_id);
        if (!tObj) continue;

        const isOccupied = Boolean(s.member_id || (s.is_external && s.ext_name));
        if (s.member_id) assignedMemberIds.add(s.member_id);

        const role = s.is_external ? (s.ext_class_role || 'DPS') : (s.class_role || 'DPS');
        if (isOccupied) {
            tObj.occupiedCount++;
            if (tObj.isSub) {
                subFilled++;
            } else {
                mainFilled++;
                if (roleCounts[role] !== undefined) roleCounts[role]++;
            }
        }

        tObj.slots.push({
            slotId: s.id,
            teamId: s.team_id,
            slotIndex: s.slot_index,
            isOccupied,
            memberId: s.member_id,
            displayName: s.is_external ? s.ext_name : (s.member_ign || ''),
            combatPower: s.member_cp || '',
            classId: s.is_external ? s.ext_class_id : s.cls_id,
            classCode: s.is_external ? (s.ext_class_code || 'dps') : (s.class_code || 'dps'),
            className: s.is_external ? (s.ext_class_name || 'Ngoại Binh') : (s.class_name || ''),
            classRole: role,
            classIconUrl: s.is_external ? (s.ext_class_icon_url || '/icons/dps.png') : (s.class_icon_url || '/icons/dps.png'),
            classHexColor: s.is_external ? (s.ext_class_hex_color || '#6d28d9') : (s.class_hex_color || '#0d9488'),
            classBgHex: s.is_external ? (s.ext_class_bg_hex || '#e9d5ff') : (s.class_bg_hex || '#f1f5f9'),
            classTextHex: s.is_external ? (s.ext_class_text_hex || '#3b0764') : (s.class_text_hex || '#0f172a'),
            isExternal: Boolean(s.is_external),
            isTeamLeader: Boolean(s.is_team_leader),
            isOverallLeader: Boolean(s.is_overall_leader),
            skillId: s.skill_id,
            skillName: s.skill_name || '',
            skillShortName: s.skill_short_name || '',
            skillHexColor: s.skill_hex_color || '#6366f1',
            skillIconUrl: s.skill_icon_url || '',
            roleTask: s.role_task || ''
        });
    }

    const allTeams = Array.from(teamMap.values());
    const mainTeams = allTeams.filter(t => !t.isSub);
    const subTeams = allTeams.filter(t => t.isSub);

    const linkedSessionId = preset.session_id || null;
    const linkedSession = linkedSessionId
        ? db.prepare('SELECT id, title, event_type, status, start_time, close_time FROM sessions WHERE id = ?').get(linkedSessionId)
        : null;
    const isPoolSessionActive = Boolean(linkedSession && linkedSession.status === 'open');
    const autoReserveSummary = computeBoardReserveAndOffSummary(preset.id, linkedSessionId, { fallbackLatest: false });

    let poolMembers = [];
    if (linkedSessionId) {
        poolMembers = db.prepare(`
            SELECT
                m.*,
                c.code AS class_code,
                c.name AS class_name,
                c.role AS class_role,
                c.icon_url AS class_icon_url,
                c.hex_color AS class_hex_color,
                c.bg_hex AS class_bg_hex,
                c.text_hex AS class_text_hex,
                COALESCE(a.status, 'unregistered') AS attendance_status,
                COALESCE(a.note, '') AS attendance_note
            FROM members m
            JOIN classes c ON m.class_id = c.id
            LEFT JOIN attendances a ON a.member_id = m.id AND a.session_id = ?
            WHERE m.is_active = 1
            ORDER BY
                CASE COALESCE(a.status, 'unregistered')
                    WHEN 'going' THEN 1
                    WHEN 'late' THEN 2
                    WHEN 'sub' THEN 3
                    WHEN 'unregistered' THEN 4
                    ELSE 5
                END,
                c.sort_order,
                m.ign
        `).all(linkedSessionId);
    } else {
        poolMembers = db.prepare(`
            SELECT
                m.*,
                c.code AS class_code,
                c.name AS class_name,
                c.role AS class_role,
                c.icon_url AS class_icon_url,
                c.hex_color AS class_hex_color,
                c.bg_hex AS class_bg_hex,
                c.text_hex AS class_text_hex,
                'going' AS attendance_status,
                '' AS attendance_note
            FROM members m
            JOIN classes c ON m.class_id = c.id
            WHERE m.is_active = 1
            ORDER BY c.sort_order, m.ign
        `).all();
    }

    const pool = poolMembers.map(m => ({
        ...m,
        isAssigned: assignedMemberIds.has(m.id)
    }));

    const nowStr = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

    // Tính danh sách Đoàn/Nhóm động thực tế trên Bảng (Hàng 1: Team 1-5, Hàng 2: Team 6-10) để gắn Lead chuẩn 100% theo đoàn
    const buildDynamicGroupsForRow = (slice, rowIndex) => {
        const runs = [];
        for (const t of slice) {
            const label = String(t.zoneLabel || t.teamName || 'Nhóm').trim();
            const last = runs[runs.length - 1];
            if (last && last.zoneLabel === label) {
                last.teamIds.push(t.teamId);
                last.occupiedCount += t.occupiedCount;
                last.capacity += (t.maxSlots || 6);
                if (!last.leadName && t.zoneLead) last.leadName = t.zoneLead;
            } else {
                runs.push({
                    rowIndex,
                    zoneLabel: label,
                    zoneColor: t.zoneColor || 'def',
                    teamIds: [t.teamId],
                    leadName: t.zoneLead || '',
                    occupiedCount: t.occupiedCount,
                    capacity: t.maxSlots || 6
                });
            }
        }
        return runs;
    };
    const dynamicGroups = [
        ...buildDynamicGroupsForRow(mainTeams.slice(0, 5), 1),
        ...buildDynamicGroupsForRow(mainTeams.slice(5, 10), 2)
    ];

    return {
        presetId: preset.id,
        presetName: preset.name,
        guildName: getSetting('guild_name', 'Luyện Hồn Tông'),
        guildSlogan: getSetting('guild_slogan', 'Bảng Chiến Thuật Trụ & DEF'),
        guildLogoUrl: '/images/guild-logo.png',
        guildLeads: getGuildLeads(),
        autoReserveSummary,
        dynamicGroups,
        subtitle: preset.subtitle || '',
        sessionId: linkedSessionId,
        effectiveSessionId: linkedSessionId,
        effectiveSessionTitle: linkedSession?.title || '',
        effectiveSessionStatus: linkedSession?.status || '',
        isPoolSessionActive,
        overallLeaderMemberId: preset.overall_leader_member_id,
        overallLeaderName: preset.overall_leader_name || '',
        leadTru1: preset.lead_tru_1 || '',
        leadTru2: preset.lead_tru_2 || '',
        leadTru3: preset.lead_tru_3 || '',
        leadTru4: preset.lead_tru_4 || '',
        leadDef1: preset.lead_def_1 || '',
        leadDef2: preset.lead_def_2 || '',
        contactNote: preset.contact_note || '',
        dateLabel: preset.date_label || '',
        includeSubTeams: Boolean(preset.include_sub_teams),
        notes: preset.notes || '',
        mainFilled,
        mainCapacity: 60,
        subFilled,
        roleCounts,
        mainTeams,
        subTeams,
        pool,
        timestampText: nowStr,
        fileName: `bang-chien-thuat-60vs60-${preset.id}.png`
    };
}

// ======================== REST API ENDPOINTS ========================

app.get('/api/bootstrap', async (req, res) => {
    const settings = getAllSettings();
    const safeSettings = { ...settings };
    delete safeSettings.admin_password;
    delete safeSettings.auth_secret;
    delete safeSettings.auth_token_version;
    delete safeSettings.discord_bot_token; // Tuyệt đối không bao giờ trả Bot Token hay Secret ra client!

    const classes = db.prepare('SELECT * FROM classes ORDER BY sort_order, id').all();
    const skills = db.prepare('SELECT * FROM skills ORDER BY id').all();
    const leadKeySet = getGuildLeadKeySet();
    const roleRank = (m) => {
        const r = normalizeNameKey(m.role_in_guild || '');
        if (r.includes('đương gia') || r.includes('duong gia') || isGuildLeadMember(m, leadKeySet)) return 0;
        if (r.includes('cán bộ') || r.includes('can bo') || r.includes('bang chủ') || r.includes('phó bang') || r.includes('lead')) return 1;
        return 2;
    };

    const members = db.prepare(`
        SELECT m.*, c.code AS class_code, c.name AS class_name, c.role AS class_role, c.icon_url AS class_icon_url, c.hex_color AS class_hex_color, c.bg_hex AS class_bg_hex, c.text_hex AS class_text_hex, c.emoji AS class_emoji, c.sort_order AS class_sort_order
        FROM members m
        JOIN classes c ON m.class_id = c.id
        ORDER BY m.is_active DESC, c.sort_order, m.ign
    `).all().map(m => {
        const isLead = isGuildLeadMember(m, leadKeySet);
        const effectiveRole = (isLead && (!m.role_in_guild || m.role_in_guild === 'Thành Viên')) ? 'Đương Gia' : (m.role_in_guild || 'Thành Viên');
        return { ...m, role_in_guild: effectiveRole, is_lead: isLead };
    }).sort((a, b) =>
        (b.is_active - a.is_active) ||
        (roleRank(a) - roleRank(b)) ||
        ((a.class_sort_order || 0) - (b.class_sort_order || 0)) ||
        String(a.ingame_name || a.ign).localeCompare(String(b.ingame_name || b.ign), 'vi')
    );

    const mergedLeads = Array.from(new Set([
        ...getGuildLeads(),
        ...members.filter(m => m.is_active && normalizeNameKey(m.role_in_guild).includes('đương gia')).map(m => (m.ingame_name || m.ign || '').trim()).filter(Boolean)
    ]));

    const sessions = db.prepare('SELECT * FROM sessions ORDER BY start_time DESC, id DESC').all().map(s => {
        const counts = db.prepare(`
            SELECT
                SUM(CASE WHEN a.status = 'going' THEN 1 ELSE 0 END) AS going_count,
                SUM(CASE WHEN a.status = 'sub' THEN 1 ELSE 0 END) AS sub_count,
                SUM(CASE WHEN a.status = 'late' THEN 1 ELSE 0 END) AS late_count,
                SUM(CASE WHEN a.status = 'absent' THEN 1 ELSE 0 END) AS absent_count,
                SUM(CASE WHEN a.status = 'going' AND c.role = 'Tank' THEN 1 ELSE 0 END) AS tank_count,
                SUM(CASE WHEN a.status = 'going' AND c.role = 'DPS' THEN 1 ELSE 0 END) AS dps_count,
                SUM(CASE WHEN a.status = 'going' AND c.role = 'Heal' THEN 1 ELSE 0 END) AS heal_count
            FROM attendances a
            JOIN classes c ON a.class_id = c.id
            WHERE a.session_id = ?
        `).get(s.id);
        return {
            ...s,
            going_count: counts?.going_count || 0,
            sub_count: counts?.sub_count || 0,
            late_count: counts?.late_count || 0,
            absent_count: counts?.absent_count || 0,
            tank_count: counts?.tank_count || 0,
            dps_count: counts?.dps_count || 0,
            heal_count: counts?.heal_count || 0
        };
    });

    const presets = db.prepare('SELECT * FROM lineup_presets ORDER BY id DESC').all();
    const activeBoard = getFullLineupBoard(presets[0]?.id);

    const totalSessions = sessions.length || 1;
    const memberStats = db.prepare(`
        SELECT
            m.id,
            m.ign,
            m.discord_username,
            m.role_in_guild,
            c.name AS class_name,
            c.role AS class_role,
            c.icon_url AS class_icon_url,
            c.hex_color AS class_hex_color,
            c.bg_hex AS class_bg_hex,
            c.text_hex AS class_text_hex,
            SUM(CASE WHEN a.status = 'going' THEN 1 ELSE 0 END) AS going_cnt,
            SUM(CASE WHEN a.status = 'sub' THEN 1 ELSE 0 END) AS sub_cnt,
            SUM(CASE WHEN a.status = 'late' THEN 1 ELSE 0 END) AS late_cnt,
            SUM(CASE WHEN a.status = 'absent' THEN 1 ELSE 0 END) AS absent_cnt
        FROM members m
        JOIN classes c ON m.class_id = c.id
        LEFT JOIN attendances a ON a.member_id = m.id
        WHERE m.is_active = 1
        GROUP BY m.id
        ORDER BY going_cnt DESC, sub_cnt DESC, m.ign ASC
    `).all().map(st => {
        const attended = (st.going_cnt || 0) + (st.sub_cnt || 0) + (st.late_cnt || 0) * 0.5;
        const rate = Math.min(100, Math.round((attended / totalSessions) * 100));
        return { ...st, rate };
    });

    const channels = await getGuildTextChannels().catch(() => []);

    res.json({
        settings: safeSettings,
        usingDefaultPassword: isUsingDefaultPassword(),
        guildLeads: mergedLeads,
        botStatus: getBotStatus(),
        channels,
        classes,
        skills,
        members,
        sessions,
        presets,
        activeBoard,
        analytics: {
            totalSessions: sessions.length,
            avgAttendanceRate: memberStats.length
                ? Math.round(memberStats.reduce((acc, r) => acc + r.rate, 0) / memberStats.length)
                : 0,
            memberStats
        }
    });
});

// ---- Sessions & Attendance ----
app.get('/api/sessions/:id', (req, res) => {
    const sessionId = Number(req.params.id);
    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
    if (!session) return res.status(404).json({ error: 'Không tìm thấy phiên' });

    const attendances = db.prepare(`
        SELECT a.*, m.ign, m.discord_username, m.role_in_guild, c.name AS class_name, c.role AS class_role, c.icon_url AS class_icon_url, c.hex_color AS class_hex_color, c.bg_hex AS class_bg_hex
        FROM attendances a
        JOIN members m ON a.member_id = m.id
        JOIN classes c ON a.class_id = c.id
        WHERE a.session_id = ?
        ORDER BY c.sort_order, m.ign
    `).all(sessionId);

    res.json({ session, attendances });
});

app.post('/api/sessions', (req, res) => {
    const { title, event_type, start_time, close_time, channel_id, status, auto_post, auto_close, auto_ping, notes, ping_message, seed_all_members } = req.body;
    if (!title) return res.status(400).json({ error: 'Vui lòng nhập tên phiên hoạt động' });

    const isScrim = /scrim/i.test(event_type || '');
    const defaultChByType = isScrim
        ? (getSetting('scrim_channel_id', '') || getSetting('default_attendance_channel_id', ''))
        : (getSetting('bangchien_channel_id', '') || getSetting('default_attendance_channel_id', ''));

    const info = db.prepare(`
        INSERT INTO sessions (title, event_type, start_time, close_time, channel_id, status, auto_post, auto_close, auto_ping, notes, ping_message)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        title.trim(),
        event_type || 'Bang Chiến',
        start_time || '',
        close_time || '',
        channel_id || defaultChByType,
        status || 'open',
        auto_post ? 1 : 0,
        auto_close !== undefined ? (auto_close ? 1 : 0) : 1,
        auto_ping !== undefined ? (auto_ping ? 1 : 0) : 1,
        notes || '',
        ping_message || ''
    );

    const sessionId = Number(info.lastInsertRowid);
    if (seed_all_members) {
        const activeMembers = db.prepare('SELECT id, class_id FROM members WHERE is_active = 1').all();
        const ins = db.prepare('INSERT OR IGNORE INTO attendances (session_id, member_id, class_id, status) VALUES (?, ?, ?, ?)');
        for (const m of activeMembers) {
            ins.run(sessionId, m.id, m.class_id, 'going');
        }
    }

    res.json({ success: true, sessionId });
});

app.put('/api/sessions/:id', async (req, res) => {
    const sessionId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
    if (!existing) return res.status(404).json({ error: 'Không tìm thấy phiên hoạt động' });

    const {
        title,
        event_type,
        start_time,
        close_time,
        channel_id,
        status,
        auto_post,
        auto_close,
        auto_ping,
        notes,
        ping_message,
        sync_discord
    } = req.body || {};

    const cleanTitle = (title !== undefined ? String(title) : existing.title).trim();
    if (!cleanTitle) return res.status(400).json({ error: 'Vui lòng nhập tiêu đề phiên hoạt động' });

    const nextEventType = event_type || existing.event_type || 'Bang Chiến';
    const nextStartTime = start_time !== undefined ? String(start_time).trim() : existing.start_time;
    const nextCloseTime = close_time !== undefined ? String(close_time).trim() : existing.close_time;
    const nextChannelId = channel_id !== undefined ? String(channel_id).trim() : (existing.channel_id || '');
    const nextStatus = status || existing.status || 'open';
    const nextAutoPost = auto_post !== undefined ? (auto_post ? 1 : 0) : existing.auto_post;
    const nextAutoClose = auto_close !== undefined ? (auto_close ? 1 : 0) : existing.auto_close;
    const nextAutoPing = auto_ping !== undefined ? (auto_ping ? 1 : 0) : existing.auto_ping;
    const nextNotes = notes !== undefined ? String(notes).trim() : (existing.notes || '');
    const nextPingMessage = ping_message !== undefined ? String(ping_message).trim() : (existing.ping_message || '');

    db.prepare(`
        UPDATE sessions
        SET title = ?, event_type = ?, start_time = ?, close_time = ?, channel_id = ?, status = ?, auto_post = ?, auto_close = ?, auto_ping = ?, notes = ?, ping_message = ?
        WHERE id = ?
    `).run(
        cleanTitle,
        nextEventType,
        nextStartTime,
        nextCloseTime,
        nextChannelId,
        nextStatus,
        nextAutoPost,
        nextAutoClose,
        nextAutoPing,
        nextNotes,
        nextPingMessage,
        sessionId
    );

    let discordSynced = false;
    let discordSyncError = '';
    if (sync_discord && existing.discord_message_id) {
        try {
            await postOrUpdateSessionOnDiscord(sessionId);
            discordSynced = true;
        } catch (err) {
            discordSyncError = err.message || 'Không thể đồng bộ lên Discord';
        }
    }

    res.json({
        success: true,
        discordSynced,
        message: discordSynced
            ? 'Đã cập nhật lịch phiên và đồng bộ lại Form trên Discord!'
            : (discordSyncError ? `Đã lưu lịch phiên! (Chưa cập nhật được Discord: ${discordSyncError})` : 'Đã lưu thay đổi lịch phiên!')
    });
});

app.delete('/api/sessions/:id', (req, res) => {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(Number(req.params.id));
    res.json({ success: true });
});

app.post('/api/sessions/:id/attendance', (req, res) => {
    const sessionId = Number(req.params.id);
    const { member_id, class_id, status, note } = req.body;
    const member = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(member_id));
    if (!member) return res.status(404).json({ error: 'Không tìm thấy thành viên' });

    if (status === 'remove') {
        db.prepare('DELETE FROM attendances WHERE session_id = ? AND member_id = ?').run(sessionId, member.id);
    } else {
        db.prepare(`
            INSERT INTO attendances (session_id, member_id, class_id, status, note, updated_at)
            VALUES (?, ?, ?, ?, ?, datetime('now', 'localtime'))
            ON CONFLICT(session_id, member_id) DO UPDATE SET
                class_id = excluded.class_id,
                status = excluded.status,
                note = excluded.note,
                updated_at = datetime('now', 'localtime')
        `).run(sessionId, member.id, Number(class_id) || member.class_id, status || 'going', note || '');
    }

    res.json({ success: true });
});

app.post('/api/sessions/:id/post-discord', async (req, res) => {
    try {
        const { customMessage, pingRole, channelId } = req.body || {};
        const result = await postOrUpdateSessionOnDiscord(Number(req.params.id), {
            customMessage,
            pingRole,
            channelId
        });
        res.json({ success: true, ...result, message: result.updated ? 'Đã cập nhật Form điểm danh trên Discord!' : 'Đã đăng Form điểm danh lên kênh Discord!' });
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
});

app.post('/api/sessions/:id/summon-discord', async (req, res) => {
    try {
        const { customMessage, pingRole, channelId, statuses } = req.body || {};
        const result = await summonRegisteredMembersOnDiscord(Number(req.params.id), {
            customMessage,
            pingRole,
            channelId,
            statuses
        });
        res.json({ success: true, message: `Đã gửi thông báo Ping triệu tập (${result.count} thành viên) lên Discord!` });
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
});

// ---- Lineup 60vs60 Tactical Matrix Builder ----
app.get('/api/lineup/:id', (req, res) => {
    const board = getFullLineupBoard(Number(req.params.id));
    res.json(board);
});

function formatDateLabelFromSession(session) {
    if (!session) return '';
    const raw = String(session.start_time || '').trim();
    const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    const eventType = String(session.event_type || 'Bang Chiến').trim();
    if (m) {
        const year = Number(m[1]);
        const month = Number(m[2]);
        const day = Number(m[3]);
        const dt = new Date(Date.UTC(year, month - 1, day));
        const weekdays = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
        const wd = weekdays[dt.getUTCDay()] || '';
        const dd = String(day).padStart(2, '0');
        const mm = String(month).padStart(2, '0');
        return `${dd}/${mm}/${year}: ${wd} (${eventType})`;
    }
    return session.title ? `${session.title} (${eventType})` : eventType;
}

app.post('/api/lineup/presets', (req, res) => {
    const { name, subtitle, session_id, clone_from_id, date_label, filter_unregistered } = req.body;
    const presetName = (name || 'Đội Hình Chiến Thuật 60vs60').trim();
    const targetSessionId = session_id ? Number(session_id) : null;
    const targetSession = targetSessionId
        ? db.prepare('SELECT id, title, event_type, start_time FROM sessions WHERE id = ?').get(targetSessionId)
        : null;
    const autoDateLabel = formatDateLabelFromSession(targetSession);
    const explicitDateLabel = date_label !== undefined ? String(date_label).trim() : '';
    const initialDateLabel = explicitDateLabel || autoDateLabel;
    const initialSubtitle = (subtitle !== undefined ? String(subtitle).trim() : '') || initialDateLabel;

    const info = db.prepare(`
        INSERT INTO lineup_presets (name, subtitle, session_id, date_label, include_sub_teams, notes)
        VALUES (?, ?, ?, COALESCE(NULLIF(?, ''), '26/11/2026: Thứ Năm (Scrim)'), 1, 'Yêu cầu tất cả mọi người trong danh sách và dự bị đều onl đầy đủ từ 19h20')
    `).run(presetName, initialSubtitle, targetSessionId, initialDateLabel);

    const newPresetId = Number(info.lastInsertRowid);

    if (clone_from_id) {
        const srcPreset = db.prepare('SELECT * FROM lineup_presets WHERE id = ?').get(Number(clone_from_id));
        if (srcPreset) {
            const finalDateLabel = explicitDateLabel || autoDateLabel || srcPreset.date_label || '';
            const finalSubtitle = (subtitle !== undefined && String(subtitle).trim())
                ? String(subtitle).trim()
                : (finalDateLabel || srcPreset.subtitle || '');

            db.prepare(`
                UPDATE lineup_presets
                SET overall_leader_member_id = ?, overall_leader_name = ?,
                    lead_tru_1 = ?, lead_tru_2 = ?, lead_tru_3 = ?, lead_tru_4 = ?, lead_def_1 = ?, lead_def_2 = ?,
                    contact_note = ?, date_label = ?, subtitle = ?, notes = ?
                WHERE id = ?
            `).run(
                srcPreset.overall_leader_member_id, srcPreset.overall_leader_name,
                srcPreset.lead_tru_1, srcPreset.lead_tru_2, srcPreset.lead_tru_3, srcPreset.lead_tru_4, srcPreset.lead_def_1, srcPreset.lead_def_2,
                srcPreset.contact_note, finalDateLabel, finalSubtitle, srcPreset.notes,
                newPresetId
            );

            const absentSet = new Set();
            const registeredSet = new Set();
            if (targetSessionId) {
                const attRows = db.prepare('SELECT member_id, status FROM attendances WHERE session_id = ?').all(targetSessionId);
                for (const a of attRows) {
                    if (a.status === 'absent') absentSet.add(a.member_id);
                    else if (a.status === 'going' || a.status === 'late' || a.status === 'sub') registeredSet.add(a.member_id);
                }
            }
            const shouldFilterUnregistered = Boolean(targetSessionId && filter_unregistered !== false && registeredSet.size > 0);
            const shouldDropOnClone = (mid) => Boolean(mid && (absentSet.has(mid) || (shouldFilterUnregistered && !registeredSet.has(mid))));

            if (shouldDropOnClone(srcPreset.overall_leader_member_id)) {
                db.prepare("UPDATE lineup_presets SET overall_leader_member_id = NULL, overall_leader_name = '' WHERE id = ?").run(newPresetId);
            }

            const srcTeams = db.prepare('SELECT * FROM lineup_teams WHERE preset_id = ? ORDER BY team_number').all(srcPreset.id);
            const insTeam = db.prepare('INSERT INTO lineup_teams (preset_id, team_number, zone_label, zone_color, zone_lead, team_name, is_sub, max_slots) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
            const insSlot = db.prepare(`
                INSERT INTO lineup_slots (team_id, slot_index, member_id, is_external, ext_name, ext_class_id, is_team_leader, is_overall_leader, skill_id, role_task)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);

            for (const st of srcTeams) {
                const tRes = insTeam.run(newPresetId, st.team_number, st.zone_label, st.zone_color, st.zone_lead || '', st.team_name, st.is_sub, st.max_slots);
                const newTeamId = Number(tRes.lastInsertRowid);
                const srcSlots = db.prepare('SELECT * FROM lineup_slots WHERE team_id = ? ORDER BY slot_index').all(st.id);
                for (const sl of srcSlots) {
                    const isDropped = shouldDropOnClone(sl.member_id);
                    insSlot.run(
                        newTeamId,
                        sl.slot_index,
                        isDropped ? null : sl.member_id,
                        isDropped ? 0 : sl.is_external,
                        isDropped ? '' : sl.ext_name,
                        isDropped ? null : sl.ext_class_id,
                        isDropped ? 0 : sl.is_team_leader,
                        isDropped ? 0 : sl.is_overall_leader,
                        isDropped ? null : sl.skill_id,
                        sl.role_task || ''
                    );
                }
            }
        } else {
            createDefaultTeamsForPreset(newPresetId);
        }
    } else {
        createDefaultTeamsForPreset(newPresetId);
    }

    res.json({ success: true, board: getFullLineupBoard(newPresetId) });
});

app.put('/api/lineup/:id/meta', (req, res) => {
    const presetId = Number(req.params.id);
    const {
        name, subtitle, session_id, overall_leader_name, include_sub_teams, notes,
        lead_tru_1, lead_tru_2, lead_tru_3, lead_tru_4, lead_def_1, lead_def_2,
        contact_note, date_label, auto_sync_date, remove_off_and_unregistered
    } = req.body;

    const cur = db.prepare('SELECT * FROM lineup_presets WHERE id = ?').get(presetId);
    if (!cur) return res.status(404).json({ error: 'Không tìm thấy bộ đội hình' });

    const nextSessionId = session_id !== undefined ? (session_id ? Number(session_id) : null) : cur.session_id;
    let nextDateLabel = date_label !== undefined ? String(date_label).trim() : cur.date_label;
    let nextSubtitle = subtitle !== undefined ? String(subtitle).trim() : cur.subtitle;

    if (date_label === undefined && session_id !== undefined && nextSessionId && nextSessionId !== cur.session_id && auto_sync_date !== false) {
        const linkedSess = db.prepare('SELECT id, title, event_type, start_time FROM sessions WHERE id = ?').get(nextSessionId);
        const autoLbl = formatDateLabelFromSession(linkedSess);
        if (autoLbl) {
            nextDateLabel = autoLbl;
            if (subtitle === undefined) nextSubtitle = autoLbl;
        }
    }

    let removedCount = 0;
    db.exec('BEGIN');
    try {
        db.prepare(`
            UPDATE lineup_presets
            SET name = ?, subtitle = ?, session_id = ?, overall_leader_name = ?, include_sub_teams = ?, notes = ?,
                lead_tru_1 = ?, lead_tru_2 = ?, lead_tru_3 = ?, lead_tru_4 = ?, lead_def_1 = ?, lead_def_2 = ?,
                contact_note = ?, date_label = ?, updated_at = datetime('now', 'localtime')
            WHERE id = ?
        `).run(
            name !== undefined ? String(name).trim() || cur.name : cur.name,
            nextSubtitle,
            nextSessionId,
            overall_leader_name !== undefined ? overall_leader_name : cur.overall_leader_name,
            include_sub_teams !== undefined ? (include_sub_teams ? 1 : 0) : cur.include_sub_teams,
            notes !== undefined ? notes : cur.notes,
            lead_tru_1 !== undefined ? lead_tru_1 : cur.lead_tru_1,
            lead_tru_2 !== undefined ? lead_tru_2 : cur.lead_tru_2,
            lead_tru_3 !== undefined ? lead_tru_3 : cur.lead_tru_3,
            lead_tru_4 !== undefined ? lead_tru_4 : cur.lead_tru_4,
            lead_def_1 !== undefined ? lead_def_1 : cur.lead_def_1,
            lead_def_2 !== undefined ? lead_def_2 : cur.lead_def_2,
            contact_note !== undefined ? contact_note : cur.contact_note,
            nextDateLabel,
            presetId
        );

        if (remove_off_and_unregistered && nextSessionId) {
            const attRows = db.prepare('SELECT member_id, status FROM attendances WHERE session_id = ?').all(nextSessionId);
            const hasRegs = attRows.some(a => a.status === 'going' || a.status === 'late' || a.status === 'sub');
            const toRemove = db.prepare(`
                SELECT DISTINCT ls.member_id
                FROM lineup_slots ls
                JOIN lineup_teams lt ON ls.team_id = lt.id
                LEFT JOIN attendances a ON a.member_id = ls.member_id AND a.session_id = ?
                WHERE lt.preset_id = ?
                  AND ls.member_id IS NOT NULL
                  AND (a.status = 'absent' OR (? = 1 AND a.status IS NULL))
            `).all(nextSessionId, presetId, hasRegs ? 1 : 0);

            const clearSlotStmt = db.prepare(`
                UPDATE lineup_slots
                SET member_id = NULL, is_team_leader = 0, is_overall_leader = 0
                WHERE member_id = ? AND team_id IN (SELECT id FROM lineup_teams WHERE preset_id = ?)
            `);
            const clearLeaderStmt = db.prepare(`
                UPDATE lineup_presets
                SET overall_leader_member_id = NULL, overall_leader_name = ''
                WHERE id = ? AND overall_leader_member_id = ?
            `);
            for (const row of toRemove) {
                clearSlotStmt.run(row.member_id, presetId);
                clearLeaderStmt.run(presetId, row.member_id);
            }
            removedCount = toRemove.length;
        }
        db.exec('COMMIT');
    } catch (err) {
        db.exec('ROLLBACK');
        return res.status(500).json({ error: 'Lỗi cập nhật thông tin bảng: ' + err.message });
    }

    const presets = db.prepare('SELECT * FROM lineup_presets ORDER BY id DESC').all();
    res.json({ success: true, removedCount, presets, board: getFullLineupBoard(presetId) });
});

app.put('/api/lineup/teams/:teamId', (req, res) => {
    const teamId = Number(req.params.teamId);
    const { team_name, zone_label, zone_color } = req.body;
    const team = db.prepare('SELECT * FROM lineup_teams WHERE id = ?').get(teamId);
    if (!team) return res.status(404).json({ error: 'Không tìm thấy tổ' });

    db.prepare('UPDATE lineup_teams SET team_name = ?, zone_label = ?, zone_color = ? WHERE id = ?')
        .run(
            (team_name ?? team.team_name).trim(),
            (zone_label ?? team.zone_label).trim(),
            (zone_color ?? team.zone_color).trim(),
            teamId
        );
    res.json({ success: true, board: getFullLineupBoard(team.preset_id) });
});

// Gộp (Merge), Tách (Split), hoặc Gắn Lead cho từng Đoàn/Nhóm động trên bảng
app.post('/api/lineup/:id/group-layout', (req, res) => {
    const presetId = Number(req.params.id);
    const { action, teamIds, zoneLabel, zoneColor, layoutPreset, leadName } = req.body;
    const teams = db.prepare('SELECT * FROM lineup_teams WHERE preset_id = ? AND is_sub = 0 ORDER BY team_number').all(presetId);

    if (action === 'set_lead' && Array.isArray(teamIds) && teamIds.length > 0) {
        const cleanLead = String(leadName || '').trim();
        const stmt = db.prepare('UPDATE lineup_teams SET zone_lead = ? WHERE id = ? AND preset_id = ?');
        for (const tid of teamIds) {
            stmt.run(cleanLead, Number(tid), presetId);
        }
    } else if (action === 'merge' && Array.isArray(teamIds) && teamIds.length > 0) {
        const label = (zoneLabel || 'NHÓM GỘP').trim();
        const color = zoneColor || 'def';
        // Giữ lại Lead của đoàn đầu tiên (nếu có) khi gộp đoàn
        const inheritedLead = teamIds
            .map(tid => teams.find(x => x.id === Number(tid))?.zone_lead || '')
            .find(Boolean) || '';
        const stmt = db.prepare('UPDATE lineup_teams SET zone_label = ?, zone_color = ?, zone_lead = ? WHERE id = ? AND preset_id = ?');
        for (const tid of teamIds) {
            stmt.run(label, color, inheritedLead, Number(tid), presetId);
        }
    } else if (action === 'split' && Array.isArray(teamIds)) {
        const stmt = db.prepare('UPDATE lineup_teams SET zone_label = ?, zone_color = ?, zone_lead = ? WHERE id = ? AND preset_id = ?');
        teamIds.forEach((tid, idx) => {
            const t = teams.find(x => x.id === Number(tid));
            if (t) {
                const defaultZone = t.team_number <= 2 ? `Trụ ${t.team_number}` : t.team_number <= 5 ? `Nhóm ${t.team_number}` : t.team_number <= 7 ? `Trụ ${t.team_number - 3}` : `Nhóm ${t.team_number - 5}`;
                const defaultColor = (t.team_number <= 2 || (t.team_number >= 6 && t.team_number <= 7)) ? 'tru' : 'custom';
                stmt.run(defaultZone, defaultColor, idx === 0 ? (t.zone_lead || '') : '', t.id, presetId);
            }
        });
    } else if (action === 'preset') {
        const stmt = db.prepare('UPDATE lineup_teams SET zone_label = ?, zone_color = ?, team_name = ? WHERE id = ?');
        if (layoutPreset === '1-1-3') {
            // Chuẩn Trụ 1 | Trụ 2 | DEF 1 (3 team) và Trụ 3 | Trụ 4 | DEF 2 (3 team)
            const cfg = [
                ['Trụ 1', 'tru', 'Team Trụ 1'],
                ['Trụ 2', 'tru', 'Team Trụ 2'],
                ['DEF 1', 'def', 'Team 3'],
                ['DEF 1', 'def', 'Team 4'],
                ['DEF 1', 'def', 'Team 5'],
                ['Trụ 3', 'tru', 'Team Trụ 1'],
                ['Trụ 4', 'tru', 'Team Trụ 2'],
                ['DEF 2', 'def', 'Team 3'],
                ['DEF 2', 'def', 'Team 4'],
                ['DEF 2', 'def', 'Team 5']
            ];
            teams.forEach((t, i) => { if (cfg[i]) stmt.run(cfg[i][0], cfg[i][1], cfg[i][2], t.id); });
        } else if (layoutPreset === '2-3') {
            // Gộp Cụm Công Trụ (2 team) | Cụm Phòng Thủ DEF (3 team)
            const cfg = [
                ['CỤM TRỤ 1 & 2', 'tru', 'Team Trụ 1'],
                ['CỤM TRỤ 1 & 2', 'tru', 'Team Trụ 2'],
                ['CỤM DEF 1', 'def', 'Team 3'],
                ['CỤM DEF 1', 'def', 'Team 4'],
                ['CỤM DEF 1', 'def', 'Team 5'],
                ['CỤM TRỤ 3 & 4', 'tru', 'Team Trụ 3'],
                ['CỤM TRỤ 3 & 4', 'tru', 'Team Trụ 4'],
                ['CỤM DEF 2', 'def', 'Team 3'],
                ['CỤM DEF 2', 'def', 'Team 4'],
                ['CỤM DEF 2', 'def', 'Team 5']
            ];
            teams.forEach((t, i) => { if (cfg[i]) stmt.run(cfg[i][0], cfg[i][1], cfg[i][2], t.id); });
        } else if (layoutPreset === '1-1-1-1-1') {
            // Tách rời cả 10 Team thành 10 nhóm độc lập
            const cfg = [
                ['Trụ 1', 'tru', 'Team Trụ 1'],
                ['Trụ 2', 'tru', 'Team Trụ 2'],
                ['Cơ Động 3', 'custom', 'Team 3'],
                ['Chủ Lực 4', 'def', 'Team 4'],
                ['Hậu Tuyến 5', 'def', 'Team 5'],
                ['Trụ 3', 'tru', 'Team Trụ 3'],
                ['Trụ 4', 'tru', 'Team Trụ 4'],
                ['Cơ Động 8', 'custom', 'Team 8'],
                ['Chủ Lực 9', 'def', 'Team 9'],
                ['Hậu Tuyến 10', 'def', 'Team 10']
            ];
            teams.forEach((t, i) => { if (cfg[i]) stmt.run(cfg[i][0], cfg[i][1], cfg[i][2], t.id); });
        }
    }

    res.json({ success: true, board: getFullLineupBoard(presetId) });
});

app.delete('/api/lineup/:id', (req, res) => {
    const presetId = Number(req.params.id);
    const existing = db.prepare('SELECT id, name FROM lineup_presets WHERE id = ?').get(presetId);
    if (!existing) {
        return res.status(404).json({ error: 'Không tìm thấy bảng đội hình cần xóa.' });
    }
    const count = db.prepare('SELECT COUNT(*) AS cnt FROM lineup_presets').get().cnt;
    if (count <= 1) {
        return res.status(400).json({ error: 'Phải giữ lại ít nhất 1 bộ đội hình.' });
    }
    db.prepare('DELETE FROM lineup_presets WHERE id = ?').run(presetId);
    const presets = db.prepare('SELECT * FROM lineup_presets ORDER BY id DESC').all();
    res.json({
        success: true,
        deletedId: presetId,
        deletedName: existing.name,
        presets,
        board: getFullLineupBoard(null),
        message: `🗑️ Đã xóa bảng "${existing.name}"!`
    });
});

// Cập nhật nhanh Combo Kỹ năng / Nhiệm vụ (role_task) inline như Excel
app.put('/api/lineup/:id/slot-task', (req, res) => {
    const presetId = Number(req.params.id);
    const { teamId, slotIndex, roleTask } = req.body;
    db.prepare('UPDATE lineup_slots SET role_task = ? WHERE team_id = ? AND slot_index = ?')
        .run(String(roleTask ?? '').trim(), Number(teamId), Number(slotIndex));
    res.json({ success: true, board: getFullLineupBoard(presetId) });
});

// Kéo-thả vào Slot
app.post('/api/lineup/:id/drop-slot', (req, res) => {
    const presetId = Number(req.params.id);
    const { payload, targetTeamId, targetSlotIndex } = req.body;

    const targetSlot = db.prepare('SELECT * FROM lineup_slots WHERE team_id = ? AND slot_index = ?')
        .get(Number(targetTeamId), Number(targetSlotIndex));
    if (!targetSlot) return res.status(404).json({ error: 'Không tìm thấy vị trí slot' });

    const targetTeam = db.prepare('SELECT * FROM lineup_teams WHERE id = ?').get(Number(targetTeamId));

    if (payload.type === 'pool-member' && payload.memberId) {
        const memberId = Number(payload.memberId);
        const mem = db.prepare('SELECT m.*, c.code AS class_code, c.default_combo AS class_default_combo FROM members m JOIN classes c ON m.class_id = c.id WHERE m.id = ?').get(memberId);

        db.prepare(`
            UPDATE lineup_slots
            SET member_id = NULL, is_external = 0, ext_name = '', ext_class_id = NULL, is_team_leader = 0, is_overall_leader = 0, skill_id = NULL, role_task = ''
            WHERE member_id = ? AND team_id IN (SELECT id FROM lineup_teams WHERE preset_id = ?)
        `).run(memberId, presetId);

        // Chỉ điền Combo nếu slot đang có sẵn, hoặc thành viên có combo riêng, hoặc Hệ phái có cấu hình combo mặc định (nếu để trống thì giữ trống!)
        const autoTask = (targetSlot.role_task || '').trim()
            || (mem?.default_combo || '').trim()
            || (mem?.class_default_combo || '').trim()
            || '';

        db.prepare(`
            UPDATE lineup_slots
            SET member_id = ?, is_external = 0, ext_name = '', ext_class_id = ?, role_task = ?
            WHERE id = ?
        `).run(memberId, null, autoTask, targetSlot.id);
    } else if (payload.type === 'external') {
        const cls = db.prepare('SELECT code, default_combo FROM classes WHERE id = ?').get(Number(payload.extClass) || 1);
        const autoTask = (payload.roleTask || '').trim()
            || (targetSlot.role_task || '').trim()
            || (cls?.default_combo || '').trim()
            || '';
        db.prepare(`
            UPDATE lineup_slots
            SET member_id = NULL, is_external = 1, ext_name = ?, ext_class_id = ?, role_task = ?
            WHERE id = ?
        `).run((payload.extName || 'Ngoại Binh').trim(), Number(payload.extClass) || 1, autoTask, targetSlot.id);
    } else if (payload.type === 'team-slot') {
        const srcSlot = db.prepare('SELECT * FROM lineup_slots WHERE team_id = ? AND slot_index = ?')
            .get(Number(payload.teamId), Number(payload.slotIndex));
        if (srcSlot && srcSlot.id !== targetSlot.id) {
            const upd = db.prepare(`
                UPDATE lineup_slots
                SET member_id = ?, is_external = ?, ext_name = ?, ext_class_id = ?, is_team_leader = ?, is_overall_leader = ?, skill_id = ?, role_task = ?
                WHERE id = ?
            `);
            upd.run(
                srcSlot.member_id, srcSlot.is_external, srcSlot.ext_name, srcSlot.ext_class_id,
                srcSlot.is_team_leader, srcSlot.is_overall_leader, srcSlot.skill_id, srcSlot.role_task,
                targetSlot.id
            );
            upd.run(
                targetSlot.member_id, targetSlot.is_external, targetSlot.ext_name, targetSlot.ext_class_id,
                targetSlot.is_team_leader, targetSlot.is_overall_leader, targetSlot.skill_id, targetSlot.role_task,
                srcSlot.id
            );
        }
    }

    res.json({ success: true, board: getFullLineupBoard(presetId) });
});

app.post('/api/lineup/:id/drop-pool', (req, res) => {
    const presetId = Number(req.params.id);
    const { sourceTeamId, sourceSlotIndex } = req.body;
    db.prepare(`
        UPDATE lineup_slots
        SET member_id = NULL, is_external = 0, ext_name = '', ext_class_id = NULL, is_team_leader = 0, is_overall_leader = 0, skill_id = NULL, role_task = ''
        WHERE team_id = ? AND slot_index = ?
    `).run(Number(sourceTeamId), Number(sourceSlotIndex));

    res.json({ success: true, board: getFullLineupBoard(presetId) });
});

app.post('/api/lineup/:id/slot-action', (req, res) => {
    const presetId = Number(req.params.id);
    const { teamId, slotIndex, action, skillId, roleTask } = req.body;
    const slot = db.prepare('SELECT * FROM lineup_slots WHERE team_id = ? AND slot_index = ?').get(Number(teamId), Number(slotIndex));
    if (!slot) return res.status(404).json({ error: 'Slot không tồn tại' });

    if (action === 'toggle-team-leader') {
        const newVal = slot.is_team_leader ? 0 : 1;
        if (newVal === 1) {
            db.prepare('UPDATE lineup_slots SET is_team_leader = 0 WHERE team_id = ?').run(slot.team_id);
        }
        db.prepare('UPDATE lineup_slots SET is_team_leader = ? WHERE id = ?').run(newVal, slot.id);
    } else if (action === 'toggle-overall-leader') {
        const newVal = slot.is_overall_leader ? 0 : 1;
        db.prepare('UPDATE lineup_slots SET is_overall_leader = 0 WHERE team_id IN (SELECT id FROM lineup_teams WHERE preset_id = ?)').run(presetId);
        db.prepare('UPDATE lineup_slots SET is_overall_leader = ? WHERE id = ?').run(newVal, slot.id);

        let leaderName = '';
        if (newVal === 1) {
            if (slot.is_external) leaderName = slot.ext_name;
            else if (slot.member_id) {
                const m = db.prepare('SELECT ign FROM members WHERE id = ?').get(slot.member_id);
                leaderName = m ? m.ign : '';
            }
        }
        db.prepare('UPDATE lineup_presets SET overall_leader_member_id = ?, overall_leader_name = ? WHERE id = ?')
            .run(newVal === 1 ? slot.member_id : null, leaderName, presetId);
    } else if (action === 'set-skill') {
        db.prepare('UPDATE lineup_slots SET skill_id = ? WHERE id = ?').run(skillId ? Number(skillId) : null, slot.id);
    } else if (action === 'set-task') {
        db.prepare('UPDATE lineup_slots SET role_task = ? WHERE id = ?').run(String(roleTask ?? '').trim(), slot.id);
    } else if (action === 'clear') {
        db.prepare(`
            UPDATE lineup_slots
            SET member_id = NULL, is_external = 0, ext_name = '', ext_class_id = NULL, is_team_leader = 0, is_overall_leader = 0, skill_id = NULL, role_task = ''
            WHERE id = ?
        `).run(slot.id);
    }

    res.json({ success: true, board: getFullLineupBoard(presetId) });
});

// Tự động điền Combo Kỹ năng & Nhiệm vụ chuẩn theo Hệ phái + Khu vực (Trụ / DEF)
app.post('/api/lineup/:id/auto-combo', (req, res) => {
    const presetId = Number(req.params.id);
    const board = getFullLineupBoard(presetId);
    const upd = db.prepare('UPDATE lineup_slots SET role_task = ? WHERE id = ?');

    for (const t of [...board.mainTeams, ...board.subTeams]) {
        for (const s of t.slots) {
            if (!s.isOccupied) continue;
            const combo = suggestComboForMember(s.classCode);
            upd.run(combo, s.slotId);
        }
    }

    res.json({ success: true, board: getFullLineupBoard(presetId) });
});

// Tự động xếp 60vs60: Mỗi Team có 2 Tố Vấn (Slot 1 & 2) + 4 Tank/DPS kèm Combo chuẩn!
app.post('/api/lineup/:id/auto-arrange', (req, res) => {
    const presetId = Number(req.params.id);
    const board = getFullLineupBoard(presetId);

    db.prepare(`
        UPDATE lineup_slots
        SET member_id = NULL, is_external = 0, ext_name = '', ext_class_id = NULL, is_team_leader = 0, is_overall_leader = 0, skill_id = NULL, role_task = ''
        WHERE team_id IN (SELECT id FROM lineup_teams WHERE preset_id = ?)
    `).run(presetId);

    const eligible = board.pool.filter(m => m.attendance_status === 'going' || m.attendance_status === 'late' || !board.isPoolSessionActive);
    const subsPool = board.pool.filter(m => m.attendance_status === 'sub');

    const heals = eligible.filter(m => m.class_role === 'Heal');
    const tanks = eligible.filter(m => m.class_role === 'Tank');
    const dps = eligible.filter(m => m.class_role === 'DPS');

    const teams = db.prepare('SELECT * FROM lineup_teams WHERE preset_id = ? ORDER BY team_number').all(presetId);
    const mainTeams = teams.filter(t => t.is_sub === 0);
    const subTeams = teams.filter(t => t.is_sub === 1);

    const updateSlot = db.prepare('UPDATE lineup_slots SET member_id = ?, is_team_leader = ?, is_overall_leader = ?, role_task = ? WHERE team_id = ? AND slot_index = ?');

    let hIdx = 0, tIdx = 0, dIdx = 0;

    mainTeams.forEach((team, teamIdx) => {
        const picks = [];
        // Ưu tiên 2 Tố Vấn ở đầu mỗi Team giống hệt bảng chiến thuật thực tế
        if (hIdx < heals.length) picks.push(heals[hIdx++]);
        if (hIdx < heals.length) picks.push(heals[hIdx++]);
        if (tIdx < tanks.length) picks.push(tanks[tIdx++]);
        while (picks.length < 6 && dIdx < dps.length) picks.push(dps[dIdx++]);
        while (picks.length < 6 && tIdx < tanks.length) picks.push(tanks[tIdx++]);
        while (picks.length < 6 && hIdx < heals.length) picks.push(heals[hIdx++]);

        picks.forEach((m, sIdx) => {
            const combo = m.default_combo || suggestComboForMember(m.class_code, team.zone_color, sIdx);
            updateSlot.run(m.id, sIdx === 0 ? 1 : 0, (teamIdx === 0 && sIdx === 0) ? 1 : 0, combo, team.id, sIdx);
        });
    });

    const leftover = [
        ...heals.slice(hIdx),
        ...tanks.slice(tIdx),
        ...dps.slice(dIdx),
        ...subsPool
    ];

    let lIdx = 0;
    subTeams.forEach((team) => {
        for (let sIdx = 0; sIdx < 6 && lIdx < leftover.length; sIdx++) {
            const m = leftover[lIdx++];
            const combo = m.default_combo || suggestComboForMember(m.class_code, 'def', sIdx);
            updateSlot.run(m.id, 0, 0, combo, team.id, sIdx);
        }
    });

    res.json({ success: true, board: getFullLineupBoard(presetId) });
});

// ---- Helper nhận diện Đương Gia (không tính chuyên cần & không port vào bảng chuyên cần) ----
function normalizeNameKey(str) {
    return String(str || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function getGuildLeadKeySet() {
    return new Set(getGuildLeads().map(normalizeNameKey).filter(Boolean));
}

function isGuildLeadMember(member, leadKeySet = getGuildLeadKeySet()) {
    if (!member) return false;
    const names = [member.ingame_name, member.ingameName, member.ign].map(normalizeNameKey).filter(Boolean);
    if (names.some(n => leadKeySet.has(n))) return true;
    const roleStr = normalizeNameKey(member.role_in_guild || member.roleInGuild || '');
    if (roleStr.includes('đương gia') || roleStr.includes('duong gia')) return true;
    return false;
}

// ---- Helper tính tự động: 60 Chính thức / Dự Bị (ngoài 60 slot chính & không Báo Off) / Báo Off & Chưa ĐK trên bảng ----
function computeBoardReserveAndOffSummary(presetId, overrideSessionId = null, options = {}) {
    const preset = db.prepare('SELECT * FROM lineup_presets WHERE id = ?').get(presetId);
    if (!preset) {
        return {
            presetId: null, presetName: '', sessionId: null, sessionTitle: '', sessionStatus: '',
            isSessionLinked: false,
            mainCount: 0, reserveCount: 0, offCount: 0,
            offInMainCount: 0, offOnBoardCount: 0,
            unregisteredOnBoardCount: 0, removableOnBoardCount: 0,
            mainPortCount: 0, reservePortCount: 0, skippedLeadCount: 0,
            mainMembers: [], reserves: [], offMembers: [], unregisteredOnBoardMembers: []
        };
    }

    const fallbackLatest = options.fallbackLatest !== false;
    let effectiveSessionId = overrideSessionId || preset.session_id || null;
    if (!effectiveSessionId && fallbackLatest) {
        const latestSess = db.prepare("SELECT id FROM sessions ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, start_time DESC, id DESC LIMIT 1").get();
        effectiveSessionId = latestSess?.id || null;
    }

    const sessionRow = effectiveSessionId
        ? db.prepare('SELECT id, title, event_type, status FROM sessions WHERE id = ?').get(effectiveSessionId)
        : null;

    const occupiedSlotRows = db.prepare(`
        SELECT ls.id AS slot_id, ls.team_id, ls.slot_index, ls.member_id,
               lt.team_name, lt.zone_label, lt.is_sub
        FROM lineup_slots ls
        JOIN lineup_teams lt ON ls.team_id = lt.id
        WHERE lt.preset_id = ? AND ls.member_id IS NOT NULL
        ORDER BY lt.is_sub ASC, lt.team_number ASC, ls.slot_index ASC
    `).all(presetId);

    const mainMemberIds = new Set();
    const boardSlotMap = new Map();
    for (const r of occupiedSlotRows) {
        const isSub = Boolean(r.is_sub);
        if (!isSub) mainMemberIds.add(r.member_id);
        if (!boardSlotMap.has(r.member_id)) boardSlotMap.set(r.member_id, []);
        boardSlotMap.get(r.member_id).push({
            slotId: r.slot_id,
            teamId: r.team_id,
            slotIndex: r.slot_index,
            teamName: r.team_name || '',
            zoneLabel: r.zone_label || '',
            isSub
        });
    }

    const formatSlotLocation = (slot) => {
        if (!slot) return '';
        const zone = (slot.zoneLabel || '').trim();
        const team = (slot.teamName || '').trim();
        const base = zone && team && zone.toLowerCase() !== team.toLowerCase()
            ? `${zone} · ${team}`
            : (team || zone || 'Tổ');
        return `${slot.isSub ? '[Dự bị] ' : ''}${base} #${slot.slotIndex + 1}`;
    };

    const offMap = new Map();
    const registeredSet = new Set();
    if (effectiveSessionId) {
        const attRows = db.prepare(`
            SELECT member_id, status, note FROM attendances
            WHERE session_id = ?
        `).all(effectiveSessionId);
        for (const r of attRows) {
            if (r.status === 'absent') offMap.set(r.member_id, r.note || '');
            else if (r.status === 'going' || r.status === 'late' || r.status === 'sub') registeredSet.add(r.member_id);
        }
    }

    const allActive = db.prepare(`
        SELECT m.id, m.ign, m.ingame_name, m.discord_id, m.discord_username, m.class_id, m.role_in_guild, m.default_combo,
               c.name AS class_name, c.code AS class_code, c.role AS class_role, c.icon_url AS class_icon_url
        FROM members m
        JOIN classes c ON m.class_id = c.id
        WHERE m.is_active = 1
        ORDER BY c.sort_order, m.ign
    `).all();

    const leadKeySet = getGuildLeadKeySet();
    const mainMembers = [];
    const reserves = [];
    const offMembers = [];
    const unregisteredOnBoardMembers = [];

    for (const m of allActive) {
        const isLead = isGuildLeadMember(m, leadKeySet);
        const item = {
            memberId: m.id,
            ign: m.ingame_name || m.ign,
            ingameName: m.ingame_name || m.ign,
            discordId: m.discord_id || '',
            classId: m.class_id,
            className: m.class_name,
            classCode: m.class_code,
            classRole: m.class_role,
            classIconUrl: m.class_icon_url,
            defaultCombo: m.default_combo || '',
            isLead
        };
        const slots = boardSlotMap.get(m.id) || [];
        const isOnMainBoard = mainMemberIds.has(m.id);
        const isOnBoard = slots.length > 0;
        const boardLocation = isOnBoard ? slots.map(formatSlotLocation).join(', ') : '';

        if (offMap.has(m.id)) {
            offMembers.push({
                ...item,
                offReason: offMap.get(m.id) || '',
                isOnMainBoard,
                isOnBoard,
                boardSlots: slots,
                boardLocation
            });
        } else {
            if (effectiveSessionId && isOnBoard && !registeredSet.has(m.id)) {
                unregisteredOnBoardMembers.push({
                    ...item,
                    isOnMainBoard,
                    isOnBoard,
                    boardSlots: slots,
                    boardLocation
                });
            }
            if (isOnMainBoard) {
                mainMembers.push(item);
            } else {
                reserves.push(item);
            }
        }
    }

    // Ưu tiên đưa những người Báo Off nhưng vẫn còn nằm trên bảng lên đầu danh sách để dễ kiểm soát & rút nhanh
    offMembers.sort((a, b) =>
        (Number(b.isOnMainBoard) - Number(a.isOnMainBoard)) ||
        (Number(b.isOnBoard) - Number(a.isOnBoard))
    );
    unregisteredOnBoardMembers.sort((a, b) =>
        (Number(b.isOnMainBoard) - Number(a.isOnMainBoard))
    );

    const offInMainCount = offMembers.filter(m => m.isOnMainBoard).length;
    const offOnBoardCount = offMembers.filter(m => m.isOnBoard).length;
    const unregisteredOnBoardCount = unregisteredOnBoardMembers.length;
    const removableOnBoardCount = offOnBoardCount + unregisteredOnBoardCount;
    const mainPortCount = mainMembers.filter(m => !m.isLead).length;
    const reservePortCount = reserves.filter(m => !m.isLead).length;
    const skippedLeadCount = mainMembers.filter(m => m.isLead).length + reserves.filter(m => m.isLead).length;

    return {
        presetId: preset.id,
        presetName: preset.name,
        sessionId: effectiveSessionId,
        sessionTitle: sessionRow?.title || '',
        sessionStatus: sessionRow?.status || '',
        isSessionLinked: Boolean(preset.session_id),
        mainCount: mainMembers.length,
        reserveCount: reserves.length,
        offCount: offMembers.length,
        offInMainCount,
        offOnBoardCount,
        unregisteredOnBoardCount,
        removableOnBoardCount,
        mainPortCount,
        reservePortCount,
        skippedLeadCount,
        mainMembers,
        reserves,
        offMembers,
        unregisteredOnBoardMembers
    };
}

// ---- Lấy danh sách Báo Off & người chưa đăng ký đang nằm trên bảng theo phiên chọn ----
app.get('/api/lineup/:id/off-summary', (req, res) => {
    const presetId = Number(req.params.id);
    const preset = db.prepare('SELECT id FROM lineup_presets WHERE id = ?').get(presetId);
    if (!preset) return res.status(404).json({ error: 'Không tìm thấy bảng đội hình.' });
    const sessionId = req.query.session_id ? Number(req.query.session_id) : null;
    const summary = computeBoardReserveAndOffSummary(presetId, sessionId);
    res.json({ success: true, summary });
});

// ---- Rút toàn bộ (hoặc 1 cá nhân trong) danh sách Báo Off + Không đăng ký của phiên ra khỏi bảng đội hình đang mở ----
app.post('/api/lineup/:id/remove-off-members', (req, res) => {
    try {
        const presetId = Number(req.params.id);
        const { session_id, member_id, include_sub, include_unregistered } = req.body || {};
        const preset = db.prepare('SELECT * FROM lineup_presets WHERE id = ?').get(presetId);
        if (!preset) return res.status(404).json({ error: 'Không tìm thấy bảng đội hình.' });

        let targetSessionId = Number(session_id) || preset.session_id || null;
        if (!targetSessionId) {
            const latest = db.prepare("SELECT id FROM sessions ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, start_time DESC, id DESC LIMIT 1").get();
            targetSessionId = latest?.id || null;
        }
        if (!targetSessionId) {
            return res.status(400).json({ error: 'Chưa có phiên hoạt động nào được chọn để lọc danh sách Báo Off & Không đăng ký.' });
        }

        const includeSubFlag = include_sub !== false ? 1 : 0;
        const includeUnregFlag = include_unregistered !== false ? 1 : 0;
        const targetMemberId = member_id ? Number(member_id) : null;

        const onBoardRemovableRows = targetMemberId
            ? db.prepare(`
                SELECT DISTINCT m.id,
                       COALESCE(NULLIF(m.ingame_name, ''), m.ign) AS display_name,
                       COALESCE(a.status, 'unregistered') AS att_status
                FROM lineup_slots ls
                JOIN lineup_teams lt ON ls.team_id = lt.id
                JOIN members m ON ls.member_id = m.id
                LEFT JOIN attendances a ON a.member_id = m.id AND a.session_id = ?
                WHERE lt.preset_id = ?
                  AND (? = 1 OR lt.is_sub = 0)
                  AND ls.member_id = ?
                  AND (a.status = 'absent' OR (? = 1 AND a.status IS NULL))
            `).all(targetSessionId, presetId, includeSubFlag, targetMemberId, includeUnregFlag)
            : db.prepare(`
                SELECT DISTINCT m.id,
                       COALESCE(NULLIF(m.ingame_name, ''), m.ign) AS display_name,
                       COALESCE(a.status, 'unregistered') AS att_status
                FROM lineup_slots ls
                JOIN lineup_teams lt ON ls.team_id = lt.id
                JOIN members m ON ls.member_id = m.id
                LEFT JOIN attendances a ON a.member_id = m.id AND a.session_id = ?
                WHERE lt.preset_id = ?
                  AND (? = 1 OR lt.is_sub = 0)
                  AND (a.status = 'absent' OR (? = 1 AND a.status IS NULL))
            `).all(targetSessionId, presetId, includeSubFlag, includeUnregFlag);

        if (onBoardRemovableRows.length === 0) {
            return res.json({
                success: true,
                removedCount: 0,
                removedOffCount: 0,
                removedUnregisteredCount: 0,
                removedSlotCount: 0,
                removedNames: [],
                board: getFullLineupBoard(presetId),
                summary: computeBoardReserveAndOffSummary(presetId, targetSessionId),
                message: includeUnregFlag
                    ? `Không có thành viên Báo Off hoặc Không đăng ký nào đang nằm trong "${preset.name}".`
                    : `Không có thành viên Báo Off nào đang nằm trong "${preset.name}".`
            });
        }

        const removedIds = onBoardRemovableRows.map(r => r.id);
        const removedNames = onBoardRemovableRows.map(r => r.display_name);
        const removedOffCount = onBoardRemovableRows.filter(r => r.att_status === 'absent').length;
        const removedUnregisteredCount = onBoardRemovableRows.filter(r => r.att_status === 'unregistered').length;
        let removedSlotCount = 0;

        db.exec('BEGIN');
        try {
            const clearSlotStmt = db.prepare(`
                UPDATE lineup_slots
                SET member_id = NULL, is_team_leader = 0, is_overall_leader = 0
                WHERE member_id = ?
                  AND team_id IN (
                      SELECT id FROM lineup_teams
                      WHERE preset_id = ? AND (? = 1 OR is_sub = 0)
                  )
            `);
            const clearOverallLeaderStmt = db.prepare(`
                UPDATE lineup_presets
                SET overall_leader_member_id = NULL, overall_leader_name = ''
                WHERE id = ? AND overall_leader_member_id = ?
            `);
            for (const mid of removedIds) {
                const info = clearSlotStmt.run(mid, presetId, includeSubFlag);
                removedSlotCount += Number(info.changes || 0);
                clearOverallLeaderStmt.run(presetId, mid);
            }
            db.prepare("UPDATE lineup_presets SET updated_at = datetime('now', 'localtime') WHERE id = ?").run(presetId);
            db.exec('COMMIT');
        } catch (err) {
            db.exec('ROLLBACK');
            throw err;
        }

        const previewNames = removedNames.length <= 5
            ? removedNames.join(', ')
            : `${removedNames.slice(0, 5).join(', ')} và ${removedNames.length - 5} người khác`;

        const reasonBreakdown = (removedOffCount > 0 && removedUnregisteredCount > 0)
            ? ` (${removedOffCount} Báo Off + ${removedUnregisteredCount} Không ĐK)`
            : (removedUnregisteredCount > 0 ? ' Không đăng ký' : ' Báo Off');

        res.json({
            success: true,
            removedCount: removedIds.length,
            removedOffCount,
            removedUnregisteredCount,
            removedSlotCount,
            removedNames,
            board: getFullLineupBoard(presetId),
            summary: computeBoardReserveAndOffSummary(presetId, targetSessionId),
            message: `🧹 Đã rút ${removedIds.length} người${reasonBreakdown} khỏi "${preset.name}": ${previewNames}!`
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// ---- Hàm Báo Off & Hủy Báo Off ----
app.post('/api/attendance/report-off', async (req, res) => {
    try {
        const { session_id, member_id, preset_id, reason, remove_from_lineup } = req.body || {};
        const member = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(member_id));
        if (!member) return res.status(404).json({ error: 'Không tìm thấy thành viên.' });

        let targetSessionId = Number(session_id) || null;
        if (!targetSessionId && preset_id) {
            const p = db.prepare('SELECT session_id FROM lineup_presets WHERE id = ?').get(Number(preset_id));
            targetSessionId = p?.session_id || null;
        }
        if (!targetSessionId) {
            const latest = db.prepare("SELECT id FROM sessions ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, start_time DESC, id DESC LIMIT 1").get();
            targetSessionId = latest?.id || null;
        }
        if (!targetSessionId) {
            return res.status(400).json({ error: 'Chưa có phiên hoạt động nào để ghi nhận Báo Off. Hãy tạo 1 phiên trước!' });
        }

        const cleanReason = String(reason || '').trim();
        db.prepare(`
            INSERT INTO attendances (session_id, member_id, class_id, status, note, updated_at)
            VALUES (?, ?, ?, 'absent', ?, datetime('now', 'localtime'))
            ON CONFLICT(session_id, member_id) DO UPDATE SET
                status = 'absent',
                note = excluded.note,
                updated_at = datetime('now', 'localtime')
        `).run(targetSessionId, member.id, member.class_id || 1, cleanReason);

        if (remove_from_lineup !== false) {
            if (preset_id) {
                db.prepare(`
                    UPDATE lineup_slots
                    SET member_id = NULL, is_team_leader = 0, is_overall_leader = 0
                    WHERE member_id = ? AND team_id IN (SELECT id FROM lineup_teams WHERE preset_id = ?)
                `).run(member.id, Number(preset_id));
                db.prepare(`
                    UPDATE lineup_presets
                    SET overall_leader_member_id = NULL, overall_leader_name = ''
                    WHERE id = ? AND overall_leader_member_id = ?
                `).run(Number(preset_id), member.id);
            } else {
                db.prepare(`
                    UPDATE lineup_slots
                    SET member_id = NULL, is_team_leader = 0, is_overall_leader = 0
                    WHERE member_id = ? AND team_id IN (
                        SELECT lt.id FROM lineup_teams lt
                        JOIN lineup_presets lp ON lt.preset_id = lp.id
                        WHERE lp.session_id = ?
                    )
                `).run(member.id, targetSessionId);
            }
        }

        const sess = db.prepare('SELECT discord_message_id FROM sessions WHERE id = ?').get(targetSessionId);
        if (sess?.discord_message_id && getBotStatus().connected) {
            await postOrUpdateSessionOnDiscord(targetSessionId).catch(() => { });
        }

        const board = preset_id ? getFullLineupBoard(Number(preset_id)) : null;
        const summary = preset_id ? computeBoardReserveAndOffSummary(Number(preset_id), targetSessionId) : null;
        res.json({
            success: true,
            board,
            summary,
            message: `🚫 Đã Báo Off cho ${member.ingame_name || member.ign}${cleanReason ? ` (${cleanReason})` : ''}!`
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.post('/api/attendance/cancel-off', async (req, res) => {
    try {
        const { session_id, member_id, preset_id } = req.body || {};
        const member = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(member_id));
        if (!member) return res.status(404).json({ error: 'Không tìm thấy thành viên.' });

        let targetSessionId = Number(session_id) || null;
        if (!targetSessionId && preset_id) {
            const p = db.prepare('SELECT session_id FROM lineup_presets WHERE id = ?').get(Number(preset_id));
            targetSessionId = p?.session_id || null;
        }
        if (!targetSessionId) {
            const latest = db.prepare("SELECT id FROM sessions ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, start_time DESC, id DESC LIMIT 1").get();
            targetSessionId = latest?.id || null;
        }
        if (targetSessionId) {
            db.prepare("DELETE FROM attendances WHERE session_id = ? AND member_id = ? AND status = 'absent'")
                .run(targetSessionId, member.id);
            const sess = db.prepare('SELECT discord_message_id FROM sessions WHERE id = ?').get(targetSessionId);
            if (sess?.discord_message_id && getBotStatus().connected) {
                await postOrUpdateSessionOnDiscord(targetSessionId).catch(() => { });
            }
        }
        const board = preset_id ? getFullLineupBoard(Number(preset_id)) : null;
        const summary = preset_id ? computeBoardReserveAndOffSummary(Number(preset_id), targetSessionId) : null;
        res.json({
            success: true,
            board,
            summary,
            message: `✅ Đã hủy Báo Off cho ${member.ingame_name || member.ign} (tự động trở lại Dự bị sẵn sàng)!`
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// ---- Hàm Dự Bị Tự Động: ai không nằm trong 60 slot chính và không Báo Off => Dự Bị ----
app.post('/api/lineup/:id/sync-reserves', (req, res) => {
    const presetId = Number(req.params.id);
    const { session_id } = req.body || {};
    const summary = computeBoardReserveAndOffSummary(presetId, Number(session_id) || null);
    const reserves = summary.reserves || [];

    const neededSubTeams = Math.max(2, Math.ceil(reserves.length / 6));
    let subTeams = db.prepare('SELECT * FROM lineup_teams WHERE preset_id = ? AND is_sub = 1 ORDER BY team_number').all(presetId);

    if (subTeams.length < neededSubTeams) {
        const maxNum = db.prepare('SELECT COALESCE(MAX(team_number), 10) AS m FROM lineup_teams WHERE preset_id = ?').get(presetId).m;
        const insTeam = db.prepare('INSERT INTO lineup_teams (preset_id, team_number, zone_label, zone_color, team_name, is_sub) VALUES (?, ?, ?, ?, ?, 1)');
        const insSlot = db.prepare('INSERT INTO lineup_slots (team_id, slot_index, role_task) VALUES (?, ?, ?)');
        for (let k = subTeams.length + 1; k <= neededSubTeams; k++) {
            const info = insTeam.run(presetId, maxNum + (k - subTeams.length), `DỰ BỊ ${k}`, 'sub', `Team Dự Bị ${k}`);
            const newTid = Number(info.lastInsertRowid);
            for (let s = 0; s < 6; s++) insSlot.run(newTid, s, '');
        }
        subTeams = db.prepare('SELECT * FROM lineup_teams WHERE preset_id = ? AND is_sub = 1 ORDER BY team_number').all(presetId);
    }

    db.exec('BEGIN');
    try {
        db.prepare(`
            UPDATE lineup_slots
            SET member_id = NULL, is_external = 0, ext_name = '', ext_class_id = NULL, is_team_leader = 0, is_overall_leader = 0, role_task = ''
            WHERE team_id IN (SELECT id FROM lineup_teams WHERE preset_id = ? AND is_sub = 1)
        `).run(presetId);

        const putSlot = db.prepare('UPDATE lineup_slots SET member_id = ?, role_task = ? WHERE team_id = ? AND slot_index = ?');
        reserves.forEach((m, idx) => {
            const team = subTeams[Math.floor(idx / 6)];
            if (team) {
                putSlot.run(m.memberId, m.defaultCombo || 'Dự bị', team.id, idx % 6);
            }
        });

        if (summary.sessionId) {
            const upsertSub = db.prepare(`
                INSERT INTO attendances (session_id, member_id, class_id, status, updated_at)
                VALUES (?, ?, ?, 'sub', datetime('now', 'localtime'))
                ON CONFLICT(session_id, member_id) DO UPDATE SET
                    status = CASE WHEN attendances.status = 'absent' THEN 'absent' ELSE 'sub' END,
                    updated_at = datetime('now', 'localtime')
            `);
            for (const m of reserves) {
                if (!m.isLead) upsertSub.run(summary.sessionId, m.memberId, m.classId || 1);
            }
        }
        db.exec('COMMIT');
    } catch (err) {
        db.exec('ROLLBACK');
        return res.status(500).json({ error: 'Lỗi xếp dự bị: ' + err.message });
    }

    res.json({
        success: true,
        board: getFullLineupBoard(presetId),
        reserveCount: reserves.length,
        offCount: summary.offCount,
        message: `🔄 Đã tự động xếp ${reserves.length} thành viên Dự Bị (ngoài 60 slot chính & không Báo Off, bỏ qua ${summary.offCount} người Báo Off)!`
    });
});

// ---- Hàm Port hết 60 người chính + Dự bị sang Bảng Chuyên Cần (LOẠI TRỪ ĐƯƠNG GIA) ----
app.post('/api/lineup/:id/port-attendance', (req, res) => {
    const presetId = Number(req.params.id);
    const { session_id, create_new_session, title, event_type, start_time, include_reserves } = req.body || {};

    let targetSessionId = Number(session_id) || null;
    let targetSession = null;

    if (create_new_session) {
        const cleanTitle = String(title || '').trim();
        if (!cleanTitle) return res.status(400).json({ error: 'Vui lòng nhập tên phiên mới để Port chuyên cần.' });
        const cleanType = event_type || 'Bang Chiến';
        const cleanStart = start_time || getVietnamNowIsoMinute();
        const isScrim = /scrim/i.test(cleanType);
        const chId = isScrim
            ? (getSetting('scrim_channel_id', '') || getSetting('default_attendance_channel_id', ''))
            : (getSetting('bangchien_channel_id', '') || getSetting('default_attendance_channel_id', ''));

        const info = db.prepare(`
            INSERT INTO sessions (title, event_type, start_time, close_time, channel_id, status, auto_post, auto_close, auto_ping, notes)
            VALUES (?, ?, ?, ?, ?, 'closed', 0, 0, 0, 'Tạo tự động khi Port từ Bảng Chiến Thuật 60vs60')
        `).run(cleanTitle, cleanType, cleanStart, cleanStart, chId);
        targetSessionId = Number(info.lastInsertRowid);
    }

    if (!targetSessionId) {
        const p = db.prepare('SELECT session_id FROM lineup_presets WHERE id = ?').get(presetId);
        targetSessionId = p?.session_id || null;
    }
    if (!targetSessionId) {
        return res.status(400).json({ error: 'Vui lòng chọn một phiên có sẵn hoặc tạo phiên mới để Port chuyên cần.' });
    }

    targetSession = db.prepare('SELECT * FROM sessions WHERE id = ?').get(targetSessionId);
    if (!targetSession) return res.status(404).json({ error: 'Không tìm thấy phiên đã chọn.' });

    const summary = computeBoardReserveAndOffSummary(presetId, targetSessionId);
    const portReserves = include_reserves !== false;
    const mainToPort = summary.mainMembers.filter(m => !m.isLead);
    const reservesToPort = portReserves ? summary.reserves.filter(m => !m.isLead) : [];
    const skippedLeads = summary.mainMembers.filter(m => m.isLead).length + (portReserves ? summary.reserves.filter(m => m.isLead).length : 0);

    const upsertAtt = db.prepare(`
        INSERT INTO attendances (session_id, member_id, class_id, status, updated_at)
        VALUES (?, ?, ?, ?, datetime('now', 'localtime'))
        ON CONFLICT(session_id, member_id) DO UPDATE SET
            class_id = excluded.class_id,
            status = excluded.status,
            updated_at = datetime('now', 'localtime')
    `);

    db.exec('BEGIN');
    try {
        for (const m of mainToPort) {
            upsertAtt.run(targetSessionId, m.memberId, m.classId || 1, 'going');
        }
        for (const m of reservesToPort) {
            upsertAtt.run(targetSessionId, m.memberId, m.classId || 1, 'sub');
        }
        db.prepare('UPDATE lineup_presets SET session_id = ? WHERE id = ?').run(targetSessionId, presetId);
        db.exec('COMMIT');
    } catch (err) {
        db.exec('ROLLBACK');
        return res.status(500).json({ error: 'Lỗi khi Port sang Chuyên Cần: ' + err.message });
    }

    const monthStr = (targetSession.start_time || '').slice(0, 7);
    res.json({
        success: true,
        sessionId: targetSessionId,
        sessionTitle: targetSession.title,
        eventType: targetSession.event_type,
        month: monthStr,
        mainPorted: mainToPort.length,
        reservePorted: reservesToPort.length,
        skippedLeads,
        offKept: summary.offMembers.length,
        message: `📊 Đã Port ${mainToPort.length} Chính thức + ${reservesToPort.length} Dự bị vào "${targetSession.title}" (bỏ qua ${skippedLeads} Đương Gia, giữ nguyên ${summary.offMembers.length} Báo Off)!`
    });
});

app.post('/api/lineup/:id/clear-all', (req, res) => {
    const presetId = Number(req.params.id);
    db.prepare(`
        UPDATE lineup_slots
        SET member_id = NULL, is_external = 0, ext_name = '', ext_class_id = NULL, is_team_leader = 0, is_overall_leader = 0, skill_id = NULL, role_task = ''
        WHERE team_id IN (SELECT id FROM lineup_teams WHERE preset_id = ?)
    `).run(presetId);
    res.json({ success: true, board: getFullLineupBoard(presetId) });
});

// Xuất file Excel Bảng Chiến Thuật 60vs60 giống 100% ảnh mẫu của người dùng!
app.get('/api/lineup/:id/export-tactical.xlsx', async (req, res) => {
    const board = getFullLineupBoard(Number(req.params.id));
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Đội Hình Chiến Thuật 60vs60');

    // 10 cột (5 Team x 2 cột [Tên | Combo Kỹ Năng])
    sheet.columns = [
        { width: 20 }, { width: 28 },
        { width: 20 }, { width: 28 },
        { width: 20 }, { width: 28 },
        { width: 20 }, { width: 28 },
        { width: 20 }, { width: 28 }
    ];

    const borderThin = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
    };

    const renderBlock = (teamsSlice, startRow) => {
        // Dòng 1: Zone Banners động theo đúng trạng thái Gộp / Tách nhóm (runs)
        const rZone = sheet.getRow(startRow);
        rZone.height = 22;

        const runs = [];
        for (const t of teamsSlice) {
            const label = (t.zoneLabel || t.teamName || 'Nhóm').trim();
            const last = runs[runs.length - 1];
            if (last && last.zoneLabel === label) {
                last.span++;
            } else {
                runs.push({
                    zoneLabel: label,
                    zoneColor: t.zoneColor || 'def',
                    span: 1
                });
            }
        }

        let colCursor = 1;
        for (const run of runs) {
            const colSpan = run.span * 2;
            const endCol = colCursor + colSpan - 1;
            sheet.mergeCells(startRow, colCursor, startRow, endCol);
            const cell = sheet.getCell(startRow, colCursor);
            cell.value = run.zoneLabel;
            const fgArgb = run.zoneColor === 'tru' ? 'FFFDE68A' : run.zoneColor === 'custom' ? 'FFE0E7FF' : 'FFA7F3D0';
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fgArgb } };
            cell.font = { bold: true, size: 11, color: { argb: 'FF0F172A' } };
            cell.alignment = { horizontal: 'center', vertical: 'middle' };
            cell.border = borderThin;
            colCursor = endCol + 1;
        }

        // Dòng 2: Tên từng Team
        const rTeam = sheet.getRow(startRow + 1);
        rTeam.height = 20;
        for (let i = 0; i < 5; i++) {
            const t = teamsSlice[i];
            const colName = i * 2 + 1;
            const colTask = i * 2 + 2;
            const cellName = sheet.getCell(startRow + 1, colName);
            const cellTask = sheet.getCell(startRow + 1, colTask);
            cellName.value = t ? t.teamName : `Team ${i + 1}`;
            cellName.font = { bold: true, size: 10 };
            cellName.alignment = { horizontal: 'center', vertical: 'middle' };
            cellName.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: i < 2 ? 'FFD9E1F2' : 'FFF8FAFC' } };
            cellName.border = borderThin;
            cellTask.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
            cellTask.border = borderThin;
        }

        // 6 Dòng thành viên
        for (let sIdx = 0; sIdx < 6; sIdx++) {
            const rowNum = startRow + 2 + sIdx;
            const row = sheet.getRow(rowNum);
            row.height = 20;

            for (let i = 0; i < 5; i++) {
                const t = teamsSlice[i];
                const slot = t?.slots[sIdx];
                const colName = i * 2 + 1;
                const colTask = i * 2 + 2;
                const cellName = sheet.getCell(rowNum, colName);
                const cellTask = sheet.getCell(rowNum, colTask);

                if (slot && slot.isOccupied) {
                    const bgArgb = 'FF' + (slot.classBgHex || '#ffffff').replace('#', '').toUpperCase();
                    const txtArgb = 'FF' + (slot.classTextHex || '#000000').replace('#', '').toUpperCase();
                    cellName.value = slot.displayName;
                    cellName.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgArgb } };
                    cellName.font = { bold: true, size: 10, color: { argb: txtArgb } };
                    cellName.alignment = { horizontal: 'center', vertical: 'middle' };

                    cellTask.value = slot.roleTask || '';
                    cellTask.font = { size: 10, color: { argb: 'FF0F172A' } };
                    cellTask.alignment = { horizontal: 'center', vertical: 'middle' };
                } else {
                    cellName.value = '';
                    cellTask.value = '';
                }
                cellName.border = borderThin;
                cellTask.border = borderThin;
            }
        }
    };

    renderBlock(board.mainTeams.slice(0, 5), 1, true);
    renderBlock(board.mainTeams.slice(5, 10), 10, false);

    // Khung Footer Thông Báo Nhắc Nhở Chi Tiết & Lead Động Theo Đoàn (Dòng 19-22)
    sheet.mergeCells(19, 1, 20, 8);
    const noteCell = sheet.getCell(19, 1);
    noteCell.value = '📢 ' + (board.notes || 'Yêu cầu tất cả mọi người trong danh sách và dự bị đều onl đầy đủ từ 19h20');
    noteCell.font = { bold: true, size: 11, color: { argb: 'FF0F172A' } };
    noteCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFBEB' } };
    noteCell.alignment = { vertical: 'middle', wrapText: true };
    noteCell.border = borderThin;
    sheet.getRow(19).height = 24;
    sheet.getRow(20).height = 24;

    const contactCell = sheet.getCell(21, 1);
    contactCell.value = board.contactNote || 'Cần Gì IB Yang';
    contactCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00FF00' } };
    contactCell.font = { bold: true, size: 10 };

    const dateCell = sheet.getCell(22, 1);
    dateCell.value = board.dateLabel || '26/11/2026: Thứ Năm (Scrim)';
    dateCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } };
    dateCell.font = { size: 10 };

    const dynGroups = board.dynamicGroups || [];
    dynGroups.forEach((g, idx) => {
        const r = 19 + Math.floor(idx / 2);
        const c = 9 + (idx % 2);
        const cl = sheet.getCell(r, c);
        cl.value = `Lead ${g.zoneLabel} : ${g.leadName || '-'}`;
        const fillArgb = g.zoneColor === 'tru' ? 'FFFEF3C7' : g.zoneColor === 'custom' ? 'FFE0E7FF' : 'FFD1FAE5';
        cl.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
        cl.font = { bold: true, size: 10 };
        cl.border = borderThin;
    });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="BangChienThuat_60vs60.xlsx"`);
    await workbook.xlsx.write(res);
    res.end();
});

app.post('/api/lineup/send-discord-image', upload.single('image'), async (req, res) => {
    try {
        if (!req.file || !req.file.buffer) {
            return res.status(400).json({ success: false, message: 'Không nhận được file hình ảnh đội hình.' });
        }
        const { channelId, presetId, includeSubTeams, pingEventRole, customMessage } = req.body;
        const preset = presetId ? db.prepare('SELECT * FROM lineup_presets WHERE id = ?').get(Number(presetId)) : null;

        await sendLineupImageToDiscord({
            channelId,
            imageBuffer: req.file.buffer,
            fileName: req.file.originalname || 'bang-chien-thuat-60vs60.png',
            preset,
            includeSubTeams: includeSubTeams === 'true',
            pingEventRole: pingEventRole === 'true',
            customMessage
        });

        res.json({ success: true, message: 'Đã bắn ảnh Bảng Chiến Thuật 60vs60 (2× PNG) vào kênh Discord thành công!' });
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
});

// ---- Members Management ----
app.post('/api/members', (req, res) => {
    const { ign, ingame_name, discord_id, discord_username, class_id, role_in_guild, default_combo, combat_power, note } = req.body;
    const cleanIgn = (ingame_name || ign || '').trim();
    if (!cleanIgn) return res.status(400).json({ error: 'Vui lòng nhập Tên Ingame (IGN)' });

    const info = db.prepare(`
        INSERT INTO members (ign, ingame_name, discord_id, discord_username, class_id, role_in_guild, default_combo, combat_power, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        cleanIgn,
        cleanIgn,
        (discord_id || '').trim(),
        (discord_username || '').trim(),
        Number(class_id) || 1,
        role_in_guild || 'Thành Viên',
        (default_combo || '').trim(),
        (combat_power || '').trim(),
        (note || '').trim()
    );
    res.json({ success: true, id: Number(info.lastInsertRowid) });
});

// Hàm gắn biến Tên Ingame trực tiếp vào ID Discord
app.post('/api/members/bind-ingame', (req, res) => {
    try {
        const { member_id, discord_id, ingame_name, discord_username, class_id } = req.body || {};
        const cleanIngame = String(ingame_name || '').trim();
        const cleanDiscordId = String(discord_id || '').trim();
        if (!cleanIngame) return res.status(400).json({ error: 'Vui lòng nhập Tên Ingame.' });

        if (member_id) {
            db.prepare(`
                UPDATE members
                SET ign = ?, ingame_name = ?, discord_id = ?, discord_username = COALESCE(NULLIF(?, ''), discord_username)
                WHERE id = ?
            `).run(cleanIngame, cleanIngame, cleanDiscordId, (discord_username || '').trim(), Number(member_id));
            const updated = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(member_id));
            return res.json({ success: true, member: updated, message: `✅ Đã gắn Tên Ingame "${cleanIngame}" ↔ ID Discord ${cleanDiscordId || '(trống)'}!` });
        }

        const bound = bindIngameNameToDiscord(cleanDiscordId, cleanIngame, {
            discordUsername: (discord_username || '').trim(),
            classId: class_id ? Number(class_id) : null
        });
        res.json({ success: true, member: bound, message: `✅ Đã gắn Tên Ingame "${cleanIngame}" vào ID Discord ${cleanDiscordId}!` });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.put('/api/members/:id/role', (req, res) => {
    const id = Number(req.params.id);
    const role = String(req.body?.role_in_guild || 'Thành Viên').trim() || 'Thành Viên';
    const member = db.prepare('SELECT * FROM members WHERE id = ?').get(id);
    if (!member) return res.status(404).json({ error: 'Không tìm thấy thành viên.' });

    db.prepare('UPDATE members SET role_in_guild = ? WHERE id = ?').run(role, id);

    // Tự đồng bộ danh sách Đương Gia khi gắn/gỡ vai trò Đương Gia
    const mName = (member.ingame_name || member.ign || '').trim();
    const curLeads = getGuildLeads();
    const isNowLead = normalizeNameKey(role).includes('đương gia') || normalizeNameKey(role).includes('duong gia');
    if (mName) {
        if (isNowLead && !curLeads.some(l => normalizeNameKey(l) === normalizeNameKey(mName))) {
            setGuildLeads([...curLeads, mName]);
        } else if (!isNowLead && curLeads.some(l => normalizeNameKey(l) === normalizeNameKey(mName))) {
            setGuildLeads(curLeads.filter(l => normalizeNameKey(l) !== normalizeNameKey(mName)));
        }
    }

    res.json({
        success: true,
        role_in_guild: role,
        message: `Đã gắn vai trò "${role}" cho ${mName || 'thành viên'}!`
    });
});

app.put('/api/members/:id', (req, res) => {
    const id = Number(req.params.id);
    const { ign, ingame_name, discord_id, discord_username, class_id, role_in_guild, default_combo, combat_power, note, is_active } = req.body;
    const cleanIgn = (ingame_name || ign || '').trim();
    db.prepare(`
        UPDATE members
        SET ign = ?, ingame_name = ?, discord_id = ?, discord_username = ?, class_id = ?, role_in_guild = ?, default_combo = ?, combat_power = ?, note = ?, is_active = ?
        WHERE id = ?
    `).run(
        cleanIgn,
        cleanIgn,
        (discord_id || '').trim(),
        (discord_username || '').trim(),
        Number(class_id) || 1,
        role_in_guild || 'Thành Viên',
        (default_combo || '').trim(),
        (combat_power || '').trim(),
        (note || '').trim(),
        is_active !== undefined ? (is_active ? 1 : 0) : 1,
        id
    );
    res.json({ success: true });
});

// Xóa nhanh hàng loạt thành viên: mode = all | unlinked | ids
app.post('/api/members/bulk-delete', (req, res) => {
    const { mode, ids } = req.body || {};
    let targetIds = [];
    if (mode === 'all') {
        targetIds = db.prepare('SELECT id FROM members').all().map(r => r.id);
    } else if (mode === 'unlinked') {
        targetIds = db.prepare(`SELECT id FROM members WHERE discord_id IS NULL OR discord_id = '' OR discord_id LIKE '1000000000000000%'`).all().map(r => r.id);
    } else if (mode === 'ids' && Array.isArray(ids)) {
        targetIds = ids.map(Number).filter(Number.isFinite);
    } else {
        return res.status(400).json({ error: 'Chế độ xóa không hợp lệ.' });
    }

    const clearSlot = db.prepare("UPDATE lineup_slots SET member_id = NULL, is_team_leader = 0, is_overall_leader = 0 WHERE member_id = ?");
    const delAtt = db.prepare('DELETE FROM attendances WHERE member_id = ?');
    const delMem = db.prepare('DELETE FROM members WHERE id = ?');
    db.exec('BEGIN');
    try {
        for (const id of targetIds) {
            clearSlot.run(id);
            delAtt.run(id);
            delMem.run(id);
        }
        db.exec('COMMIT');
    } catch (err) {
        db.exec('ROLLBACK');
        return res.status(500).json({ error: 'Lỗi khi xóa: ' + err.message });
    }
    res.json({ success: true, deleted: targetIds.length, message: 'Đã xóa ' + targetIds.length + ' thành viên.' });
});

app.delete('/api/members/:id', (req, res) => {
    db.prepare('DELETE FROM members WHERE id = ?').run(Number(req.params.id));
    res.json({ success: true });
});

// ---- Classes & Skills Customization ----
app.post('/api/classes', (req, res) => {
    const { name, role, icon_url, hex_color, bg_hex, text_hex, default_combo, emoji, discord_role_id } = req.body;
    if (!name) return res.status(400).json({ error: 'Vui lòng nhập tên hệ phái' });
    const code = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '') + '_' + Date.now().toString().slice(-3);
    const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM classes').get().m;

    db.prepare(`
        INSERT INTO classes (code, name, role, icon_url, hex_color, bg_hex, text_hex, default_combo, emoji, discord_role_id, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        code,
        name.trim(),
        role || 'DPS',
        icon_url || '/icons/dps.png',
        hex_color || '#0d9488',
        bg_hex || '#ccfbf1',
        text_hex || '#0f172a',
        (default_combo || '').trim(),
        emoji || '⚔️',
        discord_role_id || '',
        maxOrder + 1
    );

    res.json({ success: true });
});

app.put('/api/classes/:id', (req, res) => {
    const { name, role, icon_url, hex_color, bg_hex, text_hex, default_combo, emoji, discord_role_id } = req.body;
    db.prepare(`
        UPDATE classes SET name = ?, role = ?, icon_url = ?, hex_color = ?, bg_hex = ?, text_hex = ?, default_combo = ?, emoji = ?, discord_role_id = ? WHERE id = ?
    `).run(
        name.trim(),
        role || 'DPS',
        icon_url || '/icons/dps.png',
        hex_color || '#0d9488',
        bg_hex || '#ccfbf1',
        text_hex || '#0f172a',
        default_combo || '',
        emoji || '⚔️',
        discord_role_id || '',
        Number(req.params.id)
    );
    res.json({ success: true });
});

app.delete('/api/classes/:id', (req, res) => {
    const id = Number(req.params.id);
    const inUse = db.prepare('SELECT COUNT(*) AS cnt FROM members WHERE class_id = ?').get(id).cnt;
    if (inUse > 0) return res.status(400).json({ error: `Đang có ${inUse} thành viên thuộc hệ phái này. Hãy chuyển hệ phái của họ trước.` });
    db.prepare('DELETE FROM classes WHERE id = ?').run(id);
    res.json({ success: true });
});

app.post('/api/skills', (req, res) => {
    const { name, short_name, category, hex_color, icon_url } = req.body;
    if (!name) return res.status(400).json({ error: 'Vui lòng nhập tên Combo / Tuyệt kỹ' });
    db.prepare('INSERT INTO skills (name, short_name, category, hex_color, icon_url) VALUES (?, ?, ?, ?, ?)')
        .run(name.trim(), (short_name || name.slice(0, 3)).toUpperCase(), category || 'Chung', hex_color || '#6366f1', icon_url || '');
    res.json({ success: true });
});

app.delete('/api/skills/:id', (req, res) => {
    db.prepare('DELETE FROM skills WHERE id = ?').run(Number(req.params.id));
    res.json({ success: true });
});

// ---- Settings & Discord Bot Connection ----
app.post('/api/settings', async (req, res) => {
    const allowed = [
        'guild_name',
        'guild_slogan',
        'guild_logo_url',
        'discord_guild_id',
        'bangchien_channel_id',
        'scrim_channel_id',
        'default_attendance_channel_id',
        'default_lineup_channel_id',
        'event_role_id',
        'member_role_id',
        'officer_role_id'
    ];
    for (const k of allowed) {
        if (req.body[k] !== undefined) {
            setSetting(k, req.body[k]);
        }
    }

    res.json({ success: true, botStatus: getBotStatus() });
});

// Quản lý danh sách Đương Gia / Lead chọn nhanh bằng Dropdown
app.post('/api/settings/leads', (req, res) => {
    const { leads } = req.body || {};
    const updated = setGuildLeads(leads);
    res.json({ success: true, guildLeads: updated, message: `Đã lưu danh sách ${updated.length} Đương Gia / Lead!` });
});

// Upload Logo Bang Hội Riêng (PNG / JPG / SVG / WEBP)
app.post('/api/settings/upload-logo', upload.single('logo'), (req, res) => {
    return res.status(403).json({ error: 'Logo Luyện Hồn Tông đã được cố định mặc định, không thể thay đổi.' });
    // eslint-disable-next-line no-unreachable
    try {
        if (!req.file || !req.file.buffer) {
            return res.status(400).json({ error: 'Vui lòng chọn file ảnh Logo.' });
        }
        const orig = (req.file.originalname || 'logo.png').toLowerCase();
        let ext = '.png';
        if (orig.endsWith('.svg')) ext = '.svg';
        else if (orig.endsWith('.jpg') || orig.endsWith('.jpeg')) ext = '.jpg';
        else if (orig.endsWith('.webp')) ext = '.webp';

        const fileName = `custom-guild-logo-${Date.now()}${ext}`;
        const outPath = path.join(__dirname, 'public', 'images', fileName);
        fs.writeFileSync(outPath, req.file.buffer);

        const logoUrl = `/images/${fileName}`;
        setSetting('guild_logo_url', logoUrl);
        res.json({ success: true, logoUrl, message: 'Đã cập nhật Logo Bang Hội thành công!' });
    } catch (err) {
        res.status(500).json({ error: 'Lỗi tải lên Logo: ' + err.message });
    }
});

app.post('/api/settings/reset-logo', (req, res) => {
    const logoUrl = '/images/guild-logo.png';
    setSetting('guild_logo_url', logoUrl);
    res.json({ success: true, logoUrl, message: 'Đang sử dụng Logo Luyện Hồn Tông mặc định!' });
});

app.post('/api/bot/reconnect', async (req, res) => {
    const status = await initDiscordBot();
    res.json({ success: status.connected, botStatus: status });
});

app.get('/api/bot/sync-members/preview', async (req, res) => {
    try {
        const scope = req.query.scope === 'all' ? 'all' : 'role';
        const preview = await previewSyncMembersFromDiscord({ scope });
        res.json({ success: true, ...preview });
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
});

app.post('/api/bot/sync-members/import', (req, res) => {
    try {
        const membersToAdd = Array.isArray(req.body?.members) ? req.body.members : [];
        const linksToApply = Array.isArray(req.body?.links) ? req.body.links : [];

        if (membersToAdd.length === 0 && linksToApply.length === 0) {
            return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất 1 thành viên để đồng bộ.' });
        }

        const validClasses = db.prepare('SELECT id FROM classes ORDER BY sort_order').all();
        const validClassSet = new Set(validClasses.map(c => Number(c.id)));
        const fallbackClassId = validClasses[0]?.id || 1;

        let added = 0;
        let linked = 0;
        let skipped = 0;

        db.exec('BEGIN');
        try {
            const checkByDiscord = db.prepare('SELECT id FROM members WHERE discord_id = ?');
            const insertMember = db.prepare(`
                INSERT INTO members (discord_id, ign, ingame_name, discord_username, class_id, role_in_guild)
                VALUES (?, ?, ?, ?, ?, ?)
            `);
            const updateLinkOnly = db.prepare(`
                UPDATE members
                SET discord_id = ?, discord_username = COALESCE(NULLIF(?, ''), discord_username)
                WHERE id = ?
            `);

            // 1. Chỉ THÊM MỚI những người được chọn — KHÔNG bao giờ ghi đè danh sách đang có
            for (const item of membersToAdd) {
                const discordId = String(item?.discord_id || '').trim();
                const ign = String(item?.ign || item?.suggested_ign || '').trim();
                const discordUsername = String(item?.discord_username || '').trim();
                const reqClassId = Number(item?.class_id);
                const classId = validClassSet.has(reqClassId) ? reqClassId : fallbackClassId;

                if (!discordId || !ign) {
                    skipped++;
                    continue;
                }
                if (checkByDiscord.get(discordId)) {
                    skipped++;
                    continue;
                }
                insertMember.run(discordId, ign, ign, discordUsername, classId, 'Thành Viên');
                added++;
            }

            // 2. Ghép ID Discord cho thành viên cũ chưa có ID (chỉ gắn ID + username, giữ nguyên IGN/phái/vai trò/combo)
            for (const link of linksToApply) {
                const memberId = Number(link?.member_id);
                const discordId = String(link?.discord_id || '').trim();
                const discordUsername = String(link?.discord_username || '').trim();
                if (!memberId || !discordId) {
                    skipped++;
                    continue;
                }
                const conflict = checkByDiscord.get(discordId);
                if (conflict && Number(conflict.id) !== memberId) {
                    skipped++;
                    continue;
                }
                const info = updateLinkOnly.run(discordId, discordUsername, memberId);
                if (info.changes > 0) linked++;
                else skipped++;
            }

            db.exec('COMMIT');
        } catch (innerErr) {
            db.exec('ROLLBACK');
            throw innerErr;
        }

        const parts = [];
        if (added > 0) parts.push(`thêm mới ${added} thành viên`);
        if (linked > 0) parts.push(`ghép ID Discord cho ${linked} thành viên`);
        const summary = parts.length > 0
            ? `Đồng bộ chọn lọc thành công: ${parts.join(', ')} (giữ nguyên toàn bộ danh sách đang có)!`
            : 'Không có thay đổi mới (các thành viên chọn đã tồn tại trong danh sách).';

        res.json({ success: true, added, linked, skipped, message: summary });
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
});

app.post('/api/bot/sync-members', async (req, res) => {
    try {
        const result = await syncMembersFromDiscord();
        res.json({
            success: true,
            message: `Đồng bộ thành công từ Server "${result.guildName}" (${result.filterLabel}): Thêm mới ${result.added} thành viên, cập nhật ${result.updated} thành viên!`
        });
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
});

// ---- Excel (.xlsx) 2-Sheet Attendance Exporter ----
app.get('/api/analytics/export-all.xlsx', async (req, res) => {
    const guildName = getSetting('guild_name', 'BangHoi');
    const sessions = db.prepare('SELECT * FROM sessions ORDER BY start_time ASC, id ASC').all();
    const members = db.prepare(`
        SELECT m.*, c.name AS class_name, c.role AS class_role, c.bg_hex AS class_bg_hex
        FROM members m
        JOIN classes c ON m.class_id = c.id
        WHERE m.is_active = 1
        ORDER BY c.sort_order, m.ign
    `).all();
    const allAtt = db.prepare('SELECT * FROM attendances').all();
    const attMap = new Map();
    for (const a of allAtt) {
        attMap.set(`${a.member_id}_${a.session_id}`, a.status);
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'CapyHub Guild Management';
    workbook.created = new Date();

    const sheet1 = workbook.addWorksheet('Tổng Hợp Chuyên Cần');
    sheet1.columns = [
        { header: 'Hạng', key: 'rank', width: 8 },
        { header: 'Tên Nhân Vật (IGN)', key: 'ign', width: 24 },
        { header: 'Hệ Phái', key: 'class_name', width: 16 },
        { header: 'Combo Mặc Định', key: 'default_combo', width: 28 },
        { header: 'Vai Trò', key: 'class_role', width: 12 },
        { header: 'Tham Gia Chính', key: 'going', width: 16 },
        { header: 'Dự Bị', key: 'sub', width: 12 },
        { header: 'Online Trễ', key: 'late', width: 14 },
        { header: 'Vắng Mặt', key: 'absent', width: 14 },
        { header: 'Tỷ Lệ Chuyên Cần (%)', key: 'rate', width: 22 }
    ];

    sheet1.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet1.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };

    const totalSess = sessions.length || 1;
    const summaryRows = members.map(m => {
        let going = 0, sub = 0, late = 0, absent = 0;
        for (const s of sessions) {
            const st = attMap.get(`${m.id}_${s.id}`);
            if (st === 'going') going++;
            else if (st === 'sub') sub++;
            else if (st === 'late') late++;
            else if (st === 'absent') absent++;
        }
        const rate = Math.min(100, Math.round(((going + sub + late * 0.5) / totalSess) * 100));
        return {
            ign: m.ign,
            class_name: m.class_name,
            default_combo: m.default_combo || '',
            class_role: m.class_role,
            going,
            sub,
            late,
            absent,
            rate
        };
    }).sort((a, b) => b.rate - a.rate || b.going - a.going);

    summaryRows.forEach((r, idx) => {
        sheet1.addRow({ rank: idx + 1, ...r, rate: `${r.rate}%` });
    });

    const sheet2 = workbook.addWorksheet('Chi Tiết Theo Phiên');
    const s2Cols = [
        { header: 'Tên Nhân Vật (IGN)', key: 'ign', width: 24 },
        { header: 'Hệ Phái', key: 'class_name', width: 15 },
        { header: 'Combo Kỹ Năng', key: 'combo', width: 28 }
    ];
    sessions.forEach(s => {
        s2Cols.push({
            header: `${s.title} (${s.start_time.slice(0, 10)})`,
            key: `sess_${s.id}`,
            width: 24
        });
    });
    sheet2.columns = s2Cols;
    sheet2.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet2.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };

    const statusLabels = {
        going: '✓ Tham gia',
        sub: '🔄 Dự bị',
        late: '⏰ Trễ',
        absent: '✕ Vắng'
    };

    for (const m of members) {
        const rowData = {
            ign: m.ign,
            class_name: m.class_name,
            combo: m.default_combo || ''
        };
        for (const s of sessions) {
            const st = attMap.get(`${m.id}_${s.id}`);
            rowData[`sess_${s.id}`] = statusLabels[st] || '-';
        }
        sheet2.addRow(rowData);
    }

    const safeAsciiName = guildName
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .replace(/[^a-zA-Z0-9_-]/g, '_');

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="ChuyenCan_${safeAsciiName}.xlsx"; filename*=UTF-8''${encodeURIComponent(`ChuyenCan_${guildName}.xlsx`)}`);
    await workbook.xlsx.write(res);
    res.end();
});


// ---- Báo cáo chuyên cần THEO THÁNG (Scrim + Bang Chiến) ----
function normalizeMonthParam(raw) {
    const m = String(raw || '').trim();
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) return m;
    return getVietnamNowIsoMinute().slice(0, 7);
}

function isScrimType(t) {
    return /scrim/i.test(String(t || ''));
}

function buildMonthlyReport(month) {
    const sessions = db.prepare(
        "SELECT * FROM sessions WHERE substr(start_time, 1, 7) = ? ORDER BY start_time ASC, id ASC"
    ).all(month);
    const scrimSessions = sessions.filter(x => isScrimType(x.event_type));
    const warSessions = sessions.filter(x => !isScrimType(x.event_type));

    const allMembers = db.prepare(`
        SELECT m.id, m.ign, m.ingame_name, m.role_in_guild, m.default_combo, c.name AS class_name, c.role AS class_role, c.icon_url AS class_icon_url, c.code AS class_code
        FROM members m JOIN classes c ON m.class_id = c.id
        WHERE m.is_active = 1
        ORDER BY c.sort_order, m.ign
    `).all();
    const leadKeySet = getGuildLeadKeySet();
    const excludedLeads = allMembers.filter(m => isGuildLeadMember(m, leadKeySet));
    const members = allMembers.filter(m => !isGuildLeadMember(m, leadKeySet));

    const attMap = new Map();
    if (sessions.length > 0) {
        const ph = sessions.map(() => '?').join(',');
        const rows = db.prepare(`SELECT member_id, session_id, status FROM attendances WHERE session_id IN (${ph})`).all(...sessions.map(x => x.id));
        for (const r of rows) attMap.set(r.member_id + '_' + r.session_id, r.status);
    }

    // "Chuyên cần (Tham gia)" = 60 Chính thức (going/late) + Dự bị (sub). Đương Gia được loại trừ, Báo Off không tính.
    const count = (memberId, list) => {
        let main = 0, sub = 0, absent = 0;
        for (const x of list) {
            const st = attMap.get(memberId + '_' + x.id);
            if (st === 'going' || st === 'late') main++;
            else if (st === 'sub') sub++;
            else if (st === 'absent') absent++;
        }
        return { main, sub, joined: main + sub, absent, total: list.length };
    };

    const rows = members.map(m => {
        const scrim = count(m.id, scrimSessions);
        const war = count(m.id, warSessions);
        const totalAll = sessions.length;
        const mainAll = scrim.main + war.main;
        const subAll = scrim.sub + war.sub;
        const joinedAll = mainAll + subAll;
        return {
            member_id: m.id,
            ign: m.ingame_name || m.ign,
            ingame_name: m.ingame_name || m.ign,
            class_name: m.class_name,
            class_code: m.class_code,
            class_role: m.class_role,
            class_icon_url: m.class_icon_url,
            default_combo: m.default_combo || '',
            scrim_joined: scrim.joined, scrim_main: scrim.main, scrim_sub: scrim.sub, scrim_total: scrim.total,
            war_joined: war.joined, war_main: war.main, war_sub: war.sub, war_total: war.total,
            main_cnt: mainAll,
            sub_cnt: subAll,
            absent_cnt: scrim.absent + war.absent,
            joined_total: joinedAll,
            rate: totalAll > 0 ? Math.round((joinedAll / totalAll) * 100) : 0
        };
    }).sort((a, b) => b.joined_total - a.joined_total || b.main_cnt - a.main_cnt || a.ign.localeCompare(b.ign, 'vi'));

    return {
        month,
        scrimTotal: scrimSessions.length,
        warTotal: warSessions.length,
        excludedLeadsCount: excludedLeads.length,
        guildLeads: getGuildLeads(),
        sessions: sessions.map(x => ({ id: x.id, title: x.title, event_type: x.event_type, start_time: x.start_time })),
        rows,
        avgRate: rows.length ? Math.round(rows.reduce((a, r) => a + r.rate, 0) / rows.length) : 0
    };
}

app.get('/api/analytics/monthly', (req, res) => {
    res.json(buildMonthlyReport(normalizeMonthParam(req.query.month)));
});

app.get('/api/analytics/export.xlsx', async (req, res) => {
    const month = normalizeMonthParam(req.query.month);
    const report = buildMonthlyReport(month);
    const guildName = getSetting('guild_name', 'Luyện Hồn Tông');
    const [yy, mm] = month.split('-');

    const workbook = new ExcelJS.Workbook();
    workbook.creator = guildName;
    workbook.created = new Date();

    const sheet1 = workbook.addWorksheet('Tổng Hợp Tháng ' + mm + '-' + yy);
    sheet1.mergeCells('A1:K1');
    sheet1.getCell('A1').value = guildName.toUpperCase() + ' — BÁO CÁO CHUYÊN CẦN THÁNG ' + mm + '/' + yy;
    sheet1.getCell('A1').font = { bold: true, size: 15, color: { argb: 'FF1E1B4B' } };
    sheet1.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
    sheet1.getRow(1).height = 28;
    sheet1.mergeCells('A2:K2');
    sheet1.getCell('A2').value = 'Tổng số trận trong tháng: ' + report.scrimTotal + ' Scrim + ' + report.warTotal + ' Bang Chiến = ' + (report.scrimTotal + report.warTotal) + ' trận (Tính cả 60 Chính thức + Dự bị · Loại trừ Đương Gia)';
    sheet1.getCell('A2').alignment = { horizontal: 'center' };
    sheet1.getCell('A2').font = { italic: true, color: { argb: 'FF475569' } };

    const headers = ['Hạng', 'Tên Ingame', 'Hệ Phái', 'Scrim (tham gia/tổng)', 'Bang Chiến (tham gia/tổng)', 'Chính thức', 'Dự bị', 'Tổng chuyên cần', 'Báo Off', 'Tỷ lệ (%)', 'Đánh giá'];
    const widths = [8, 24, 16, 22, 26, 13, 10, 18, 10, 12, 16];
    sheet1.getRow(4).values = headers;
    sheet1.columns.forEach((col, i) => { col.width = widths[i]; });
    const hr = sheet1.getRow(4);
    hr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hr.alignment = { horizontal: 'center', vertical: 'middle' };
    hr.height = 24;
    hr.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF312E81' } }; });

    report.rows.forEach((r, idx) => {
        const grade = r.rate >= 80 ? 'Rất tốt' : r.rate >= 50 ? 'Đạt' : 'Cần nhắc nhở';
        const row = sheet1.addRow([
            idx + 1, r.ingame_name || r.ign, r.class_name,
            r.scrim_joined + '/' + r.scrim_total,
            r.war_joined + '/' + r.war_total,
            r.main_cnt || 0, r.sub_cnt || 0, r.joined_total, r.absent_cnt, r.rate + '%', grade
        ]);
        row.alignment = { horizontal: 'center' };
        row.getCell(2).alignment = { horizontal: 'left' };
        const color = r.rate >= 80 ? 'FFD1FAE5' : r.rate >= 50 ? 'FFFEF3C7' : 'FFFEE2E2';
        row.getCell(11).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
        row.getCell(10).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
    });

    const sheet2 = workbook.addWorksheet('Chi Tiết Từng Trận');
    const cols = [
        { header: 'Tên Nhân Vật', key: 'ign', width: 24 },
        { header: 'Hệ Phái', key: 'class_name', width: 15 }
    ];
    report.sessions.forEach(x => {
        cols.push({ header: '[' + (isScrimType(x.event_type) ? 'Scrim' : 'Bang Chiến') + '] ' + x.title + ' (' + x.start_time.slice(5, 10).replace('-', '/') + ')', key: 'sess_' + x.id, width: 26 });
    });
    sheet2.columns = cols;
    sheet2.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet2.getRow(1).alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
    sheet2.getRow(1).height = 36;
    sheet2.getRow(1).eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } }; });

    const attRows = report.sessions.length > 0
        ? db.prepare('SELECT member_id, session_id, status FROM attendances WHERE session_id IN (' + report.sessions.map(() => '?').join(',') + ')').all(...report.sessions.map(x => x.id))
        : [];
    const attMap = new Map(attRows.map(a => [a.member_id + '_' + a.session_id, a.status]));
    const labels = { going: 'Tham gia', sub: 'Dự bị', late: 'Online trễ', absent: 'Vắng' };
    for (const r of report.rows) {
        const data = { ign: r.ign, class_name: r.class_name };
        for (const x of report.sessions) data['sess_' + x.id] = labels[attMap.get(r.member_id + '_' + x.id)] || '-';
        sheet2.addRow(data).alignment = { horizontal: 'center' };
    }

    const safe = guildName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^a-zA-Z0-9_-]/g, '_');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="ChuyenCan_' + safe + '_' + month + '.xlsx"; filename*=UTF-8\'\'' + encodeURIComponent('ChuyenCan_' + guildName + '_' + month + '.xlsx'));
    await workbook.xlsx.write(res);
    res.end();
});

const PORT = process.env.PORT || 3000;
const server = app.listen(PORT, async () => {
    console.log(`🚀 Luyện Hồn Tông — Hệ Thống Điều Binh 60vs60 đang chạy tại: http://localhost:${PORT}`);
    await initDiscordBot();
});

function gracefulShutdown(signal) {
    console.log(`Received ${signal}, checkpointing SQLite WAL and shutting down cleanly...`);
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch (_) { }
    server.close(() => {
        try { db.close(); } catch (_) { }
        process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
